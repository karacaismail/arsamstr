import type { SourceRef } from './claims';
import {
  RelationKind,
  RelationTargetType,
  type EnterpriseRecord,
  type RecordRelation,
} from './record';

export const GoalStatus = {
  NOT_STARTED: 'NOT_STARTED',
  ON_TRACK: 'ON_TRACK',
  AT_RISK: 'AT_RISK',
  BLOCKED: 'BLOCKED',
  ACHIEVED: 'ACHIEVED',
} as const;
export type GoalStatus = (typeof GoalStatus)[keyof typeof GoalStatus];

export const GOAL_STATUS_LABELS: Record<GoalStatus, string> = {
  NOT_STARTED: 'Başlamadı',
  ON_TRACK: 'Yolunda',
  AT_RISK: 'Riskli',
  BLOCKED: 'Bloke',
  ACHIEVED: 'Ulaşıldı',
};

export interface GoalMilestone {
  title: string;
  due: string | null;
  status: GoalStatus;
}

export interface MeasuredValue {
  value: number | null;
  unit: string | null;
  source: SourceRef | null;
}

/**
 * SMART hedef — ortak kurumsal kayıt zarfının üzerine kurulur.
 *
 * Stratejik sütun, KPI ve inisiyatif artık serbest metin görüntüleme alanı
 * DEĞİLDİR: `relations` içinde tipli, hedefi kararlı bağlar olarak yaşarlar.
 * Aynı bağ için ikinci bir kanonik alan tutulmaz.
 */
export interface SmartGoal extends EnterpriseRecord {
  title: string;
  specific: string;
  baseline: MeasuredValue;
  target: MeasuredValue;
  unit: string | null;
  deadline: string | null;
  owner: string;
  source: SourceRef | null;
  cadence: string | null;
  milestones: GoalMilestone[];
  risks: string[];
  status: GoalStatus;
  budget: { amount: number | null; currency: string; source: SourceRef | null };
}

/** SMART hedefin zorunlu alan seti — sayı değil, alan bütünlüğü kabul ölçütüdür. */
export const SMART_REQUIRED_FIELDS = [
  'baseline',
  'target',
  'unit',
  'deadline',
  'owner',
  'source',
  'cadence',
  'milestones',
  'risks',
  'status',
  'relations',
  'budget',
] as const;

export function relationsOfType(g: SmartGoal, t: RelationTargetType): RecordRelation[] {
  return g.relations.filter((r) => r.targetType === t);
}

export function relationsOfKind(g: SmartGoal, k: RelationKind): RecordRelation[] {
  return g.relations.filter((r) => r.kind === k);
}

/**
 * Eksik baseline/kaynak sessizce doldurulmaz; eksik listesi döner ve UI bunu
 * "eksik" rozetiyle gösterir. Tipli bağların yokluğu da bir eksikliktir.
 */
export function smartCompleteness(g: SmartGoal): { complete: boolean; missing: string[] } {
  const missing: string[] = [];
  if (g.baseline.value == null) missing.push('baseline (başlangıç değeri)');
  if (!g.baseline.source) missing.push('baseline kaynağı');
  if (g.target.value == null) missing.push('hedef değeri');
  if (!g.unit) missing.push('birim');
  if (!g.deadline) missing.push('son tarih');
  if (!g.owner.trim()) missing.push('sahip');
  if (!g.source) missing.push('kaynak');
  if (!g.cadence) missing.push('takip ritmi');
  if (g.milestones.length === 0) missing.push('kilometre taşları');
  if (g.risks.length === 0) missing.push('riskler');
  if (relationsOfType(g, RelationTargetType.STRATEGY_PILLAR).length === 0) {
    missing.push('bağlı stratejik sütun');
  }
  if (relationsOfType(g, RelationTargetType.KPI).length === 0) missing.push('KPI');
  if (relationsOfType(g, RelationTargetType.INITIATIVE).length === 0) missing.push('inisiyatif');
  if (g.budget.amount == null) missing.push('bütçe');
  else if (!g.budget.source) missing.push('bütçe kaynağı');
  return { complete: missing.length === 0, missing };
}
