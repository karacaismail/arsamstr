import { describe, it, expect } from 'vitest';
import {
  APPROVAL_POLICY,
  ApprovalBand,
  ApprovalAction,
  bandFor,
  type SpendRequest,
  type ApprovalEvent,
} from '../domain/approvals';
import {
  canApprove,
  canPay,
  detectSplitPurchase,
  appendEvent,
  requiredApproverRole,
} from '../services/approvalService';
import { applyTransition } from '../domain/approvalWorkflow';
import { BudgetOrigin, BudgetProvenance, type BudgetLine } from '../domain/budget';
import { SPEND_REQUESTS, APPROVAL_LOG, DELEGATIONS } from '../data/approvals';
import { RACI_ROWS } from '../data/raci';
import { raciViolations } from '../services/raciService';
import { FOUNDER_TERMS, FOUNDER_TOPICS } from '../data/founderTerms';
import { ENTERPRISE_QUESTIONS, QUESTION_CATEGORIES, questionCompleteness } from '../data/enterpriseQuestions';
import { RoleScope } from '../domain/enums';

const req = (over: Partial<SpendRequest> = {}): SpendRequest => ({
  id: over.id ?? 'req_test',
  title: over.title ?? 'Test talebi',
  amount: over.amount ?? 10_000,
  currency: over.currency ?? 'TRY',
  category: over.category ?? 'OPEX',
  vendor: over.vendor ?? 'Tedarikçi A',
  budgetLine: over.budgetLine ?? 'OPEX/Ofis',
  budgetAvailable: over.budgetAvailable ?? true,
  budgetLineId: over.budgetLineId ?? null,
  requestedBy: over.requestedBy ?? 'Yönetici',
  requestedByRole: over.requestedByRole ?? RoleScope.EXECUTIVE_MANAGER,
  requestedAt: over.requestedAt ?? '2026-08-01',
  needBy: over.needBy ?? '2026-08-20',
  evidenceRefs: over.evidenceRefs ?? ['teklif-1.pdf'],
  status: over.status ?? 'REQUESTED',
  emergency: over.emergency ?? false,
  policyVersion: over.policyVersion ?? APPROVAL_POLICY.version,
  relatedRequestIds: over.relatedRequestIds ?? [],
  notes: over.notes ?? null,
});

describe('Harcama onayı ve yetki devri — kanonik eşikler', () => {
  it('A1. eşikler kanonik: <50k · 50k–250k · >250k TRY', () => {
    expect(APPROVAL_POLICY.currency).toBe('TRY');
    expect(APPROVAL_POLICY.lowerThreshold).toBe(50_000);
    expect(APPROVAL_POLICY.upperThreshold).toBe(250_000);
    expect(APPROVAL_POLICY.version.length).toBeGreaterThan(0);
    expect(APPROVAL_POLICY.effectiveFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('A2. eşik sınır değerleri doğru banda düşer', () => {
    expect(bandFor(0)).toBe(ApprovalBand.UNDER_50K);
    expect(bandFor(49_999.99)).toBe(ApprovalBand.UNDER_50K);
    expect(bandFor(50_000)).toBe(ApprovalBand.BETWEEN_50K_250K);
    expect(bandFor(250_000)).toBe(ApprovalBand.BETWEEN_50K_250K);
    expect(bandFor(250_000.01)).toBe(ApprovalBand.OVER_250K);
    expect(bandFor(1_000_000)).toBe(ApprovalBand.OVER_250K);
  });

  it('A3. >250k patron onayı gerektirir; <50k yöneticide kalır', () => {
    expect(requiredApproverRole(bandFor(600_000))).toBe(RoleScope.INVESTOR_OWNER);
    expect(requiredApproverRole(bandFor(10_000))).toBe(RoleScope.EXECUTIVE_MANAGER);

    const big = req({ id: 'r_big', amount: 600_000 });
    const byManager = canApprove(big, { name: 'Yönetici', role: RoleScope.EXECUTIVE_MANAGER }, { log: [], requests: [big] });
    expect(byManager.ok).toBe(false);
    expect(byManager.reasons.join(' ')).toMatch(/patron|yetki/i);

    const byOwner = canApprove(big, { name: 'Patron', role: RoleScope.INVESTOR_OWNER }, { log: [], requests: [big] });
    expect(byOwner.ok).toBe(true);
  });

  it('A4. görevler ayrılığı: talep eden kendi talebini onaylayamaz / ödeyemez', () => {
    const r = req({ id: 'r_sod', amount: 20_000, requestedBy: 'Ayşe', requestedByRole: RoleScope.EXECUTIVE_MANAGER });
    const self = canApprove(r, { name: 'Ayşe', role: RoleScope.EXECUTIVE_MANAGER }, { log: [], requests: [r] });
    expect(self.ok).toBe(false);
    expect(self.reasons.join(' ')).toMatch(/ayrıl|kendi/i);

    const approved = { ...r, status: 'APPROVED' as const };
    const log: ApprovalEvent[] = [
      { id: 'e1', requestId: r.id, at: '2026-08-02', actor: 'Mehmet', role: RoleScope.EXECUTIVE_MANAGER, action: ApprovalAction.APPROVE, note: null, policyVersion: APPROVAL_POLICY.version },
    ];
    const payBySameApprover = canPay(approved, { name: 'Mehmet', role: RoleScope.EXECUTIVE_MANAGER }, { log, requests: [approved] });
    expect(payBySameApprover.ok).toBe(false);
    expect(payBySameApprover.reasons.join(' ')).toMatch(/ayrıl|onaylayan/i);

    const payByFinance = canPay(approved, { name: 'Finans', role: RoleScope.MANAGER_ONLY }, { log, requests: [approved] });
    expect(payByFinance.ok).toBe(true);
  });

  it('A5. kanıt olmadan onay verilemez; bütçe GERÇEK kalemden denetlenir', () => {
    const noEvidence = req({ id: 'r_ne', amount: 20_000, evidenceRefs: [] });
    const a = canApprove(noEvidence, { name: 'Mehmet', role: RoleScope.EXECUTIVE_MANAGER }, { log: [], requests: [noEvidence] });
    expect(a.ok).toBe(false);
    expect(a.reasons.join(' ')).toMatch(/kanıt/i);

    /**
     * BÜTÇE DENETİMİ — gereksinim düzeltmesi.
     *
     * Bu iddia eskiden `budgetAvailable: false` boolean'ına bakıyordu; yani
     * TALEP EDENİN kendi beyanına. Beyanın kendisi bir denetim değildir, bu
     * yüzden aynı iddia artık GERÇEK bütçe kalemi ve kalan bakiye üzerinden
     * kurulur. İddia zayıflatılmaz: bütçesiz onay yine reddedilir — ama artık
     * gerçekten bütçe olduğu için.
     */
    const MEHMET = { name: 'Mehmet', role: RoleScope.EXECUTIVE_MANAGER };
    const line: BudgetLine = {
      id: 'bl_a5',
      name: 'A5 Bütçesi',
      category: 'OPEX',
      period: '2026-Q3',
      allocated: 50_000,
      currency: 'TRY',
      note: null,
      provenance: BudgetProvenance.USER_ASSUMPTION,
      origin: BudgetOrigin.BROWSER_LOCAL,
      createdAt: '2026-08-01',
    };

    // Kalanı aşan talep: `budgetAvailable: true` beyanı onu YETKİLENDİRMEZ.
    const overspend = req({
      id: 'r_nb',
      amount: 60_000,
      budgetAvailable: true,
      budgetLineId: 'bl_a5',
      status: 'REQUESTED',
    });
    const b = applyTransition(
      { requests: [overspend], events: [], delegations: [], budgetLines: [line] },
      { kind: 'APPROVE', requestId: 'r_nb', actor: MEHMET, asOf: '2026-08-05' },
    );
    expect(b.ok, 'kalanı aşan talep onaylanamaz').toBe(false);
    expect((b as { reasons: string[] }).reasons.join(' ')).toMatch(/bütçe/i);
    expect(
      (b as { reasons: string[] }).reasons.join(' '),
      'aşım tutarı somut yazılmalı',
    ).toMatch(/10\.000/);

    // Kalem hiç seçilmemişse de onay kapalı devre reddedilir.
    const noLine = req({
      id: 'r_nl',
      amount: 20_000,
      budgetAvailable: true,
      status: 'REQUESTED',
    });
    const c = applyTransition(
      { requests: [noLine], events: [], delegations: [], budgetLines: [line] },
      { kind: 'APPROVE', requestId: 'r_nl', actor: MEHMET, asOf: '2026-08-05' },
    );
    expect(c.ok, 'bütçe kalemi seçilmemiş talep onaylanamaz').toBe(false);
    expect((c as { reasons: string[] }).reasons.join(' ')).toMatch(/bütçe/i);

    // Kalan yeterliyse onay geçer: kural bütçeyi kapatmaz, doğru ölçer.
    const within = req({
      id: 'r_ok',
      amount: 20_000,
      budgetAvailable: false,
      budgetLineId: 'bl_a5',
      status: 'REQUESTED',
    });
    const d = applyTransition(
      { requests: [within], events: [], delegations: [], budgetLines: [line] },
      { kind: 'APPROVE', requestId: 'r_ok', actor: MEHMET, asOf: '2026-08-05' },
    );
    expect(d.ok, 'kalan yeterliyken onay verilebilmeli').toBe(true);
  });

  it('A6. bölünmüş satın alma (split purchase) engellenir', () => {
    const a = req({ id: 'sp1', amount: 45_000, vendor: 'Tedarikçi X', category: 'CAPEX', requestedAt: '2026-08-01' });
    const b = req({ id: 'sp2', amount: 40_000, vendor: 'Tedarikçi X', category: 'CAPEX', requestedAt: '2026-08-10' });
    const det = detectSplitPurchase(b, [a, b]);
    expect(det.split).toBe(true);
    expect(det.relatedIds).toContain('sp1');
    expect(det.reasons.join(' ')).toMatch(/bölünmüş|eşik/i);

    const guard = canApprove(b, { name: 'Mehmet', role: RoleScope.EXECUTIVE_MANAGER }, { log: [], requests: [a, b] });
    expect(guard.ok).toBe(false);
    expect(guard.reasons.join(' ')).toMatch(/bölünmüş/i);

    // farklı tedarikçi + farklı kategori bölünme sayılmaz
    const c = req({ id: 'sp3', amount: 40_000, vendor: 'Tedarikçi Y', category: 'OPEX', requestedAt: '2026-08-10' });
    expect(detectSplitPurchase(c, [a, c]).split).toBe(false);
  });

  it('A7. onay kaydı append-only sunulur (geçmiş silinmez/değişmez)', () => {
    const log: ApprovalEvent[] = [
      { id: 'e1', requestId: 'r1', at: '2026-08-01', actor: 'Ayşe', role: RoleScope.EXECUTIVE_MANAGER, action: ApprovalAction.REQUEST, note: null, policyVersion: APPROVAL_POLICY.version },
    ];
    const next = appendEvent(log, {
      id: 'e2', requestId: 'r1', at: '2026-08-02', actor: 'Mehmet', role: RoleScope.EXECUTIVE_MANAGER,
      action: ApprovalAction.APPROVE, note: 'ok', policyVersion: APPROVAL_POLICY.version,
    });
    expect(next.length).toBe(2);
    expect(next[0]).toEqual(log[0]);
    expect(log.length).toBe(1); // orijinal mutasyona uğramaz
    expect(() => appendEvent(next, { ...next[0] })).toThrow(); // aynı id yeniden yazılamaz
  });

  it('A8. acil yol ve vekâlet devri politikada tanımlı ve izlenebilir', () => {
    expect(APPROVAL_POLICY.emergencyPath.length).toBeGreaterThan(10);
    expect(DELEGATIONS.length).toBeGreaterThan(0);
    for (const d of DELEGATIONS) {
      expect(d.fromRole).toBeTruthy();
      expect(d.toRole).toBeTruthy();
      expect(d.validFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(d.maxAmount).toBeGreaterThan(0);
      expect(d.reason.length).toBeGreaterThan(3);
    }
    // acil talep bile kanıt ve gerekçe olmadan onaylanamaz
    const emg = req({ id: 'r_emg', amount: 300_000, emergency: true, evidenceRefs: [] });
    const r = canApprove(emg, { name: 'Patron', role: RoleScope.INVESTOR_OWNER }, { log: [], requests: [emg] });
    expect(r.ok).toBe(false);
    expect(r.reasons.join(' ')).toMatch(/kanıt/i);
  });

  it('A9. tohum onay verisi kendi değişmezlerini ihlal etmez', () => {
    expect(SPEND_REQUESTS.length).toBeGreaterThan(0);
    expect(APPROVAL_LOG.length).toBeGreaterThan(0);
    const ids = new Set(SPEND_REQUESTS.map((r) => r.id));
    for (const e of APPROVAL_LOG) {
      expect(ids.has(e.requestId), `kayıtsız olay: ${e.id}`).toBe(true);
      expect(e.policyVersion).toBe(APPROVAL_POLICY.version);
    }
    for (const r of SPEND_REQUESTS) {
      if (r.status === 'APPROVED' || r.status === 'PAID') {
        expect(r.evidenceRefs.length, `kanıtsız onay: ${r.id}`).toBeGreaterThan(0);
        expect(r.budgetAvailable, `bütçesiz onay: ${r.id}`).toBe(true);
      }
    }
  });
});

describe('RACI / sorumluluk mimarisi', () => {
  it('A10. her satırda tam olarak bir Accountable vardır', () => {
    expect(RACI_ROWS.length).toBeGreaterThanOrEqual(11);
    for (const r of RACI_ROWS) {
      expect(r.accountable.length, `${r.area} accountable sayısı`).toBe(1);
    }
    expect(raciViolations(RACI_ROWS)).toEqual([]);

    const broken = RACI_ROWS.map((r, i) => (i === 0 ? { ...r, accountable: [...r.accountable, 'Patron'] } : r));
    expect(raciViolations(broken).join(' ')).toMatch(/Accountable/i);

    const none = RACI_ROWS.map((r, i) => (i === 0 ? { ...r, accountable: [] } : r));
    expect(raciViolations(none).join(' ')).toMatch(/Accountable/i);
  });

  it('A11. karar sahibi ve onaylayan her satırda tanımlı; R/C/I dolu', () => {
    for (const r of RACI_ROWS) {
      expect(r.decisionOwner.length, `${r.area} karar sahibi`).toBeGreaterThan(0);
      expect(r.approver.length, `${r.area} onaylayan`).toBeGreaterThan(0);
      expect(r.responsible.length, `${r.area} responsible`).toBeGreaterThan(0);
      expect(r.escalation.length, `${r.area} eskalasyon`).toBeGreaterThan(0);
      expect(Array.isArray(r.consulted)).toBe(true);
      expect(Array.isArray(r.informed)).toBe(true);
    }
    const badOwner = RACI_ROWS.map((r, i) => (i === 0 ? { ...r, decisionOwner: '' } : r));
    expect(raciViolations(badOwner).join(' ')).toMatch(/karar sahibi/i);
    const badApprover = RACI_ROWS.map((r, i) => (i === 0 ? { ...r, approver: '' } : r));
    expect(raciViolations(badApprover).join(' ')).toMatch(/onaylayan/i);
  });
});

describe('Kurucu–yönetici şartları ve kurumsal sorular', () => {
  it('A12. yanhak başlıklarının tamamı şart olarak modellenmiştir', () => {
    for (const t of [
      'ROLE_STATUS', 'EQUITY', 'VESTING', 'BUDGET_COMMITMENT_24M', 'AUTHORITY',
      'TERMINATION_EXIT_PROTECTION', 'PAY', 'BONUS', 'HOUSING', 'VEHICLE',
      'HEALTH', 'LEAVE', 'DANDO', 'NO_PERSONAL_GUARANTEE', 'NON_COMPETE', 'EXIT_BONUS',
    ]) {
      expect(FOUNDER_TOPICS, `konu yok: ${t}`).toContain(t);
      expect(FOUNDER_TERMS.some((x) => x.topic === t), `şart kaydı yok: ${t}`).toBe(true);
    }
    for (const term of FOUNDER_TERMS) {
      expect(term.owner.length).toBeGreaterThan(0);
      expect(term.approver.length).toBeGreaterThan(0);
      expect(term.source.ref.length).toBeGreaterThan(0);
      expect(term.decisionStatus.length).toBeGreaterThan(0);
    }
  });

  it('A13. hukuki/mali şartlar gerçek değil, karar gereksinimi olarak işaretlenir', () => {
    const legal = FOUNDER_TERMS.filter((t) => t.legalOrFinancial);
    expect(legal.length).toBeGreaterThan(0);
    for (const t of legal) {
      expect(t.decisionStatus, `${t.id} hukuki şart kanıtsız gerçek sayılmış`).not.toBe('FACT');
      expect(t.requiresExpert, `${t.id} uzman gereksinimi yok`).toBe(true);
    }
  });

  it('A14. kurumsal soru setleri tüm zorunlu kategorileri kapsar ve alan bütünlüğü taşır', () => {
    for (const c of [
      'STRATEGY', 'ICP_JTBD', 'COMPANY_FORMATION', 'FINANCE_MODEL_ASSUMPTIONS', 'REVENUE',
      'PEOPLE', 'OPEX', 'CAPEX', 'WORKING_CAPITAL', 'TAXES', 'FINANCING', 'THREE_STATEMENTS',
      'RUNWAY', 'KPI', 'BUDGET_VARIANCE', 'GOVERNANCE', 'APPROVALS', 'SECURITY_DATA',
      'EXECUTIVE_BENEFITS', 'FOUNDER_MANAGER_TERMS',
    ]) {
      expect(QUESTION_CATEGORIES, `kategori yok: ${c}`).toContain(c);
      expect(
        ENTERPRISE_QUESTIONS.some((q) => q.category === c),
        `kategoride soru yok: ${c}`,
      ).toBe(true);
    }
    // sayı tek başına kabul değil: her kaydın alan bütünlüğü doğrulanır
    for (const q of ENTERPRISE_QUESTIONS) {
      const res = questionCompleteness(q);
      expect(res.missing, `${q.id} eksik: ${res.missing.join(', ')}`).toEqual([]);
    }
  });
});
