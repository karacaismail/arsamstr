import { describe, it, expect } from 'vitest';
import {
  ClaimType,
  Confidence,
  isFactualClaim,
  claimCompleteness,
  type StrategicClaim,
} from '../domain/claims';
import {
  STRATEGY_VISION,
  STRATEGY_MISSION,
  STRATEGY_PILLARS,
  STRATEGY_VALUES,
  STRATEGY_CLAIMS,
} from '../data/strategyClaims';
import {
  FRAMEWORK_STAGES,
  FRAMEWORKS,
  FrameworkStatus,
  frameworkViolations,
} from '../data/frameworks';
import { ENTERPRISE_GATES } from '../data/enterpriseGates';
import {
  Maturity,
  ReadinessStatus,
  ENTERPRISE_GATE_FIELDS,
} from '../domain/enterprise';
import {
  gateFieldCompleteness,
  enterprisePassable,
  formationReadinessOf,
} from '../services/enterpriseGateService';
import { hasCycle } from '../services/gateService';
import { SMART_GOALS, SMART_REQUIRED_FIELDS } from '../data/smartGoals';
import { smartCompleteness } from '../domain/smart';
import { CriterionStatus, EvidenceType } from '../domain/governance';

describe('Gerçek strateji — iddia tipleme ve kanonik içerik', () => {
  it('S1. kanonik vizyon/misyon/değerler/sütunlar _strategic.json’dan korunur', () => {
    expect(STRATEGY_VISION.statement).toMatch(/lider dijital pazar yeri olmak/);
    expect(STRATEGY_MISSION.statement).toMatch(/yapay zekâ destekli araçlarla/);
    expect(STRATEGY_VALUES.map((v) => v.key)).toEqual([
      'Şeffaflık',
      'Veri-Odaklılık',
      'AI-First Verimlilik',
      'Sahiplik & Hesap Verebilirlik',
      'Aidiyet & İnsan',
    ]);
    expect(STRATEGY_PILLARS.length).toBe(5);
    expect(STRATEGY_PILLARS.map((p) => p.no)).toEqual(['01', '02', '03', '04', '05']);
    expect(STRATEGY_PILLARS[0].title).toMatch(/Pazar Liderliği/);
  });

  it('S2. her iddia tip + güven + kaynak taşır; eksik olan görünür şekilde eksiktir', () => {
    expect(STRATEGY_CLAIMS.length).toBeGreaterThanOrEqual(12);
    for (const c of STRATEGY_CLAIMS) {
      expect(Object.values(ClaimType), `tip yok: ${c.id}`).toContain(c.claimType);
      expect(Object.values(Confidence), `güven yok: ${c.id}`).toContain(c.confidence);
      expect(c.source, `kaynak yok: ${c.id}`).toBeTruthy();
      expect(typeof c.source.ref, `kaynak ref yok: ${c.id}`).toBe('string');
      expect(c.source.ref.length, `kaynak ref boş: ${c.id}`).toBeGreaterThan(0);
    }
  });

  it('S3. hedef/tahmin/varsayım gerçek (fact) olarak geçemez', () => {
    expect(isFactualClaim(ClaimType.TARGET)).toBe(false);
    expect(isFactualClaim(ClaimType.FORECAST)).toBe(false);
    expect(isFactualClaim(ClaimType.ASSUMPTION)).toBe(false);
    expect(isFactualClaim(ClaimType.FACT)).toBe(true);

    // "2027'de %10 arsa pazar payı" bir hedeftir, gerçek değil.
    const share = STRATEGY_CLAIMS.find((c) => /%10 arsa pazar payı/.test(c.statement));
    expect(share, 'pazar payı hedefi iddia olarak yok').toBeDefined();
    expect(share!.claimType).toBe(ClaimType.TARGET);

    // Doğrulanmamış bir kaynakla FACT iddiası eksik sayılmalı.
    const bad: StrategicClaim = {
      id: 'x', statement: 'test', claimType: ClaimType.FACT, confidence: Confidence.HIGH,
      source: { system: 'manual', ref: 'yok', retrievedAt: null, verified: false },
      pillarNo: null, owner: 'Yönetici', reviewDate: null, evidenceRef: null, notes: null,
    };
    const res = claimCompleteness(bad);
    expect(res.complete).toBe(false);
    expect(res.missing.join(' ')).toMatch(/doğrulan|kanıt/i);
  });
});

describe('60 çerçeve — kanıt kapılı 10 aşamalı zincir', () => {
  it('S4. tam olarak 10 aşama, kanonik sırayla', () => {
    expect(FRAMEWORK_STAGES.map((s) => s.key)).toEqual([
      'market-structure',
      'market-creation',
      'customer-icp-jtbd',
      'positioning',
      'business-model',
      'gtm',
      'growth',
      'growth-engine',
      'portfolio',
      'defensibility',
    ]);
    FRAMEWORK_STAGES.forEach((s, i) => expect(s.order).toBe(i + 1));
  });

  it('S5. 60 çerçevenin tamamı bir aşamaya bağlı (katalog değil, zincir)', () => {
    expect(FRAMEWORKS.length).toBe(60);
    const keys = new Set(FRAMEWORK_STAGES.map((s) => s.key));
    for (const f of FRAMEWORKS) {
      expect(keys.has(f.stageKey), `aşamasız çerçeve: ${f.name}`).toBe(true);
    }
    const sections = FRAMEWORKS.map((f) => f.sourceSection).sort((a, b) => a - b);
    expect(sections[0]).toBe(1);
    expect(sections[59]).toBe(60);
    expect(new Set(sections).size).toBe(60);
    // her aşamada en az bir çerçeve olmalı
    for (const s of FRAMEWORK_STAGES) {
      expect(FRAMEWORKS.some((f) => f.stageKey === s.key), `boş aşama: ${s.key}`).toBe(true);
    }
  });

  it('S6. çerçeve kanıtsız ARSAM stratejisi olarak iddia edilemez', () => {
    // Tohum veride hiçbir çerçeve kanıtsız "karar verildi" olamaz.
    expect(frameworkViolations(FRAMEWORKS)).toEqual([]);
    const forged = FRAMEWORKS.map((f, i) =>
      i === 0
        ? { ...f, status: FrameworkStatus.DECIDED, assertedAsStrategy: true, evidenceRefs: [], decisionId: null }
        : f,
    );
    const v = frameworkViolations(forged);
    expect(v.length).toBeGreaterThan(0);
    expect(v.join(' ')).toMatch(/kanıt|karar/i);
  });
});

describe('Kurumsal şelale kapıları — G0–G12 genişletilmiş', () => {
  it('S7. 13 kapı korunur ve her kapı zorunlu kurumsal alanların tamamını taşır', () => {
    expect(ENTERPRISE_GATES.length).toBe(13);
    expect(ENTERPRISE_GATES.map((g) => g.code)).toEqual(
      Array.from({ length: 13 }, (_, i) => `G${i}`),
    );
    for (const g of ENTERPRISE_GATES) {
      const res = gateFieldCompleteness(g);
      expect(res.missing, `${g.code} eksik alan: ${res.missing.join(', ')}`).toEqual([]);
      expect(res.complete).toBe(true);
    }
    expect(ENTERPRISE_GATE_FIELDS).toContain('companyFormationReadiness');
    expect(ENTERPRISE_GATE_FIELDS).toContain('entranceCriteria');
    expect(ENTERPRISE_GATE_FIELDS).toContain('exitCriteria');
    expect(ENTERPRISE_GATE_FIELDS).toContain('maturity');
    expect(ENTERPRISE_GATE_FIELDS).toContain('blockingRules');
  });

  it('S8. şirket kuruluş hazırlığı açıkça (implicit değil) modellenir', () => {
    for (const g of ENTERPRISE_GATES) {
      const f = g.companyFormationReadiness;
      expect(typeof f.required, `${g.code}`).toBe('boolean');
      expect(Object.values(ReadinessStatus)).toContain(f.status);
      expect(Array.isArray(f.items)).toBe(true);
    }
    // en az bir kapı kuruluş hazırlığını zorunlu kılmalı ve maddeleri olmalı
    const required = ENTERPRISE_GATES.filter((g) => g.companyFormationReadiness.required);
    expect(required.length).toBeGreaterThan(0);
    for (const g of required) expect(g.companyFormationReadiness.items.length).toBeGreaterThan(0);

    const r = formationReadinessOf(ENTERPRISE_GATES);
    expect(Object.values(ReadinessStatus)).toContain(r.status);
    expect(r.openItems.length + r.readyItems.length).toBeGreaterThan(0);
  });

  it('S9. olgunluk M0–M5 ölçeğinde', () => {
    expect(Object.keys(Maturity)).toEqual(['M0', 'M1', 'M2', 'M3', 'M4', 'M5']);
    for (const g of ENTERPRISE_GATES) {
      expect(Object.values(Maturity), `${g.code} olgunluk`).toContain(g.maturity);
    }
  });

  it('S10. kapı grafiği hâlâ döngüsüz ve kanıt kapısı korunur', () => {
    expect(hasCycle(ENTERPRISE_GATES)).toBe(false);

    const g = ENTERPRISE_GATES[1];
    // varsayım kanıtıyla çıkış kriteri geçirilemez
    const res = enterprisePassable(g, {
      criteria: [
        { id: 'c', gateId: g.id, title: 'kriter', required: true, status: CriterionStatus.MET, evidenceId: 'e', notes: null },
      ],
      evidence: [
        {
          id: 'e', title: 'varsayım', type: EvidenceType.ASSUMPTION, strength: 'STRONG',
          source: 'model', sourceDate: null, collectedDate: null, owner: 'Yönetici',
          gateId: g.id, criterionId: 'c', supportsClaim: null, refutesClaim: null,
          validUntil: null, ref: null, verificationStatus: 'UNVERIFIED',
        },
      ],
      risks: [],
      passedGateIds: new Set(ENTERPRISE_GATES.map((x) => x.id)),
    });
    expect(res.ok).toBe(false);
    expect(res.reasons.join(' ')).toMatch(/varsayım|kanıt/i);
  });

  it('S11. bloke kuralları kapı başına tanımlı ve gerekçelidir', () => {
    for (const g of ENTERPRISE_GATES) {
      expect(g.blockingRules.length, `${g.code} bloke kuralı yok`).toBeGreaterThan(0);
      for (const b of g.blockingRules) {
        expect(b.rule.length).toBeGreaterThan(8);
        expect(typeof b.blocks).toBe('boolean');
      }
    }
  });
});

describe('SMART hedefler', () => {
  it('S12. SMART hedefler zorunlu alan setini taşır', () => {
    expect(SMART_GOALS.length).toBeGreaterThanOrEqual(8);
    for (const f of [
      'baseline', 'target', 'unit', 'deadline', 'owner', 'source', 'cadence',
      'milestones', 'risks', 'status', 'relations', 'budget',
    ]) {
      expect(SMART_REQUIRED_FIELDS, `alan tanımlı değil: ${f}`).toContain(f);
    }
    // P3: sütun/KPI/inisiyatif artık serbest metin değil, tipli ilişkidir.
    // Aynı bağ için ikinci bir kanonik görüntüleme alanı tutulmaz.
    for (const legacy of ['pillarNo', 'kpi', 'initiative']) {
      expect(
        SMART_REQUIRED_FIELDS,
        `${legacy} ikinci kanonik bağ olarak duruyor — ilişkiler tiplenmeli`,
      ).not.toContain(legacy);
    }
  });

  it('S13. eksik kaynak/baseline sessizce doldurulmaz, görünür şekilde eksik kalır', () => {
    const incomplete = SMART_GOALS.filter((g) => !smartCompleteness(g).complete);
    // Kanonik kaynağı olmayan hedefler vardır ve bunlar eksik işaretlenmelidir.
    expect(incomplete.length, 'hiç eksik hedef yok — eksikler sessizce dolduruluyor olabilir')
      .toBeGreaterThan(0);
    for (const g of incomplete) {
      expect(smartCompleteness(g).missing.length).toBeGreaterThan(0);
    }
    // baseline'ı olmayan hedef "eksik" listesinde baseline'ı raporlamalı
    const noBaseline = SMART_GOALS.find((g) => g.baseline.value == null);
    if (noBaseline) {
      expect(smartCompleteness(noBaseline).missing.join(' ')).toMatch(/baseline|başlangıç/i);
    }
    // tamamlanmış hedeflerde eksik listesi boş olmalı
    for (const g of SMART_GOALS.filter((x) => smartCompleteness(x).complete)) {
      expect(smartCompleteness(g).missing).toEqual([]);
    }
  });

  it('S14. her hedef TİPLİ dışa yönelik ilişkiler taşır ve hedefleri gerçekten vardır', () => {
    const pillarIds = new Set(STRATEGY_PILLARS.map((p) => p.no));
    const claimIds = new Set(STRATEGY_CLAIMS.map((c) => c.id));
    const LOCAL = new Set(['STRATEGY_PILLAR', 'STRATEGY_CLAIM']);
    const TARGET_TYPES = new Set([
      'STRATEGY_CLAIM',
      'STRATEGY_PILLAR',
      'KPI',
      'INITIATIVE',
      'BUDGET',
    ]);

    for (const g of SMART_GOALS as unknown as Array<{
      id: string;
      relations?: Array<{
        targetType?: string;
        targetId?: string;
        label?: string;
        kind?: string;
        verified?: boolean;
      }>;
    }>) {
      const relations = g.relations;
      expect(Array.isArray(relations), `${g.id}: tipli ilişki listesi yok`).toBe(true);
      expect((relations ?? []).length, `${g.id}: hiçbir stratejik bağ tanımlı değil`).toBeGreaterThan(
        0,
      );

      const seen = new Set<string>();
      for (const r of relations ?? []) {
        expect(TARGET_TYPES, `${g.id}: sözleşme dışı hedef tipi ${r.targetType}`).toContain(
          r.targetType,
        );
        expect((r.targetId ?? '').length, `${g.id}: kararlı hedef kimliği yok`).toBeGreaterThan(0);
        expect((r.label ?? '').trim().length, `${g.id}: Türkçe etiket yok`).toBeGreaterThan(0);
        expect((r.kind ?? '').length, `${g.id}: ilişki türü yok`).toBeGreaterThan(0);

        const key = `${r.targetType}:${r.targetId}`;
        expect(seen.has(key), `${g.id}: yinelenen ilişki ${key}`).toBe(false);
        seen.add(key);

        // Yerel hedefler GERÇEKTEN var olmalı; olmayan bağ uydurulmaz.
        if (r.targetType === 'STRATEGY_PILLAR') {
          expect(pillarIds.has(r.targetId as string), `${g.id}: olmayan sütun ${r.targetId}`).toBe(
            true,
          );
        }
        if (r.targetType === 'STRATEGY_CLAIM') {
          expect(claimIds.has(r.targetId as string), `${g.id}: olmayan iddia ${r.targetId}`).toBe(
            true,
          );
        }
        // Yerel karşılığı olmayan dış referans doğrulanmış GÖSTERİLEMEZ.
        if (!LOCAL.has(r.targetType as string)) {
          expect(r.verified, `${g.id}: dış referans doğrulanmış gösteriliyor`).toBe(false);
        }
      }
    }
  });
});
