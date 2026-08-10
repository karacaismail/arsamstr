import {
  ENTERPRISE_GATE_FIELDS,
  ReadinessStatus,
  type EnterpriseGate,
  type FormationItem,
} from '../domain/enterprise';
import { CriterionStatus } from '../domain/governance';
import { gatePassable, isFactualEvidence, type PassContext, type PassResult } from './gateService';

/** Kapının zorunlu kurumsal alanları eksiksiz mi — eksikler UI'da görünür. */
export function gateFieldCompleteness(g: EnterpriseGate): {
  complete: boolean;
  missing: string[];
} {
  const missing: string[] = [];
  for (const field of ENTERPRISE_GATE_FIELDS) {
    const v = (g as unknown as Record<string, unknown>)[field];
    if (v == null) {
      missing.push(field);
      continue;
    }
    if (Array.isArray(v) && v.length === 0) {
      // dependencies (G0) ve formationItems boş olabilir; diğer diziler dolu olmalı
      if (field !== 'dependencies') missing.push(field);
      continue;
    }
    if (typeof v === 'string' && v.trim() === '') missing.push(field);
  }
  const f = g.companyFormationReadiness;
  if (!f || typeof f.required !== 'boolean') missing.push('companyFormationReadiness.required');
  if (f && f.required && f.items.length === 0) missing.push('companyFormationReadiness.items');
  if (f && !f.note.trim()) missing.push('companyFormationReadiness.note');
  return { complete: missing.length === 0, missing };
}

/**
 * Kurumsal geçiş kuralı = mevcut domain kuralları (ön koşul + zorunlu kriter +
 * gerçek kanıt + açık bloke risk) ÜSTÜNE:
 *  - giriş kriterleri karşılanmalı,
 *  - çıkış kriterleri gerçek kanıtla karşılanmalı,
 *  - şirket kuruluş hazırlığı zorunluysa hazır olmalı,
 *  - aktif bloke kuralı kalmamalı.
 */
export function enterprisePassable(g: EnterpriseGate, ctx: PassContext): PassResult {
  const base = gatePassable(g, ctx);
  const reasons = [...base.reasons];

  for (const c of g.entranceCriteria) {
    if (c.required && c.status !== CriterionStatus.MET) {
      reasons.push(`Giriş kriteri karşılanmadı: ${c.title}`);
    }
  }

  for (const c of g.exitCriteria) {
    if (!c.required) continue;
    if (c.status !== CriterionStatus.MET) {
      reasons.push(`Çıkış kriteri karşılanmadı: ${c.title}`);
      continue;
    }
    if (!c.evidenceId) {
      reasons.push(`Çıkış kriteri için kanıt eklenmedi: ${c.title}`);
      continue;
    }
    const e = ctx.evidence.find((x) => x.id === c.evidenceId);
    if (!e) reasons.push(`Çıkış kriteri kanıtı bulunamadı: ${c.title}`);
    else if (!isFactualEvidence(e.type)) {
      reasons.push(
        `Çıkış kriteri varsayım/tahmin/hedef ile geçirilemez, gerçek kanıt gerekli: ${c.title}`,
      );
    }
  }

  const f = g.companyFormationReadiness;
  if (f.required && f.status !== ReadinessStatus.READY) {
    reasons.push(
      `Şirket kuruluş hazırlığı tamamlanmadı (${f.status}): ${
        f.items.filter((i) => i.status !== ReadinessStatus.READY).map((i) => i.title).join(', ') ||
        'madde tanımlı değil'
      }`,
    );
  }

  for (const b of g.blockingRules) {
    if (b.blocks) reasons.push(`Bloke kuralı aktif: ${b.rule}`);
  }

  return { ok: reasons.length === 0, reasons };
}

export interface FormationRollup {
  status: ReadinessStatus;
  readyItems: FormationItem[];
  openItems: FormationItem[];
  blockedItems: FormationItem[];
  requiredGateCodes: string[];
}

/** Ürün genelinde şirket kuruluş hazırlığı — açıkça özetlenir, ima edilmez. */
export function formationReadinessOf(gates: EnterpriseGate[]): FormationRollup {
  const all = gates.flatMap((g) => g.companyFormationReadiness.items);
  const readyItems = all.filter((i) => i.status === ReadinessStatus.READY);
  const blockedItems = all.filter((i) => i.status === ReadinessStatus.BLOCKED);
  const openItems = all.filter(
    (i) => i.status === ReadinessStatus.UNREADY || i.status === ReadinessStatus.PARTIAL,
  );
  let status: ReadinessStatus;
  if (blockedItems.length > 0) status = ReadinessStatus.BLOCKED;
  else if (openItems.length === 0 && readyItems.length > 0) status = ReadinessStatus.READY;
  else if (readyItems.length > 0) status = ReadinessStatus.PARTIAL;
  else status = ReadinessStatus.UNREADY;

  return {
    status,
    readyItems,
    openItems,
    blockedItems,
    requiredGateCodes: gates
      .filter((g) => g.companyFormationReadiness.required)
      .map((g) => g.code),
  };
}

/** Kapı ilerleme özeti (dashboard/kart gösterimi için). */
export function gateProgressSummary(gates: EnterpriseGate[]): {
  total: number;
  passed: number;
  blocked: number;
  formationRequired: number;
} {
  return {
    total: gates.length,
    passed: gates.filter((g) => g.status === 'PASSED').length,
    blocked: gates.filter((g) => g.blockingRules.some((b) => b.blocks)).length,
    formationRequired: gates.filter((g) => g.companyFormationReadiness.required).length,
  };
}
