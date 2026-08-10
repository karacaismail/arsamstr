import type { CriterionStatus, GovernanceGate } from './governance';

/** Modül/veri hazırlık durumu — "hazır değil" hâli üründe görünür kalır. */
export const ReadinessStatus = {
  READY: 'READY',
  PARTIAL: 'PARTIAL',
  UNREADY: 'UNREADY',
  BLOCKED: 'BLOCKED',
} as const;
export type ReadinessStatus = (typeof ReadinessStatus)[keyof typeof ReadinessStatus];

export const READINESS_LABELS: Record<ReadinessStatus, string> = {
  READY: 'Hazır',
  PARTIAL: 'Kısmi',
  UNREADY: 'Hazır Değil',
  BLOCKED: 'Bloke',
};

/** Kapı olgunluk ölçeği M0–M5. */
export const Maturity = {
  M0: 'M0',
  M1: 'M1',
  M2: 'M2',
  M3: 'M3',
  M4: 'M4',
  M5: 'M5',
} as const;
export type Maturity = (typeof Maturity)[keyof typeof Maturity];

export const MATURITY_LABELS: Record<Maturity, string> = {
  M0: 'M0 — Tanımsız',
  M1: 'M1 — Başlangıç',
  M2: 'M2 — Tekrarlanabilir',
  M3: 'M3 — Tanımlı',
  M4: 'M4 — Ölçülen',
  M5: 'M5 — Optimize',
};

export interface FormationItem {
  title: string;
  status: ReadinessStatus;
  evidenceRef: string | null;
  owner: string;
  note: string | null;
}

export interface CompanyFormationReadiness {
  /** Bu kapı için şirket kuruluş hazırlığı zorunlu mu — açıkça modellenir. */
  required: boolean;
  status: ReadinessStatus;
  items: FormationItem[];
  note: string;
}

export interface EnterpriseCriterion {
  id: string;
  gateId: string;
  title: string;
  required: boolean;
  status: CriterionStatus;
  evidenceId: string | null;
  notes: string | null;
}

export interface GateBlockingRule {
  id: string;
  rule: string;
  blocks: boolean;
  rationale: string;
}

/**
 * Mevcut G0–G12 GovernanceGate kaydını bozmadan genişletir. Eski tip ve eski
 * testler aynen çalışmaya devam eder; kurumsal alanlar bunun üstüne biner.
 */
export interface EnterpriseGate extends GovernanceGate {
  companyFormationReadiness: CompanyFormationReadiness;
  entranceCriteria: EnterpriseCriterion[];
  exitCriteria: EnterpriseCriterion[];
  dependencies: string[];
  maturity: Maturity;
  blockingRules: GateBlockingRule[];
  ownerName: string;
  approverName: string;
  dueDate: string | null;
  evidenceSummary: string;
  deliverableSummary: string[];
}

/** Her kapıda görünür olması zorunlu kurumsal alanlar. */
export const ENTERPRISE_GATE_FIELDS = [
  'companyFormationReadiness',
  'entranceCriteria',
  'exitCriteria',
  'dependencies',
  'deliverableSummary',
  'evidenceSummary',
  'ownerName',
  'approverName',
  'dueDate',
  'reviewDate',
  'maturity',
  'blockingRules',
] as const;
export type EnterpriseGateField = (typeof ENTERPRISE_GATE_FIELDS)[number];

/** Bir değerin sayısal olup olmadığı (kaynak hata metinleri sayı değildir). */
export function isNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}
