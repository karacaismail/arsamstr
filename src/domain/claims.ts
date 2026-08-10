/**
 * Stratejik iddia tipleme — bir cümlenin ne olduğunu (gerçek / varsayım / hedef /
 * tahmin / karar) açıkça taşır. Amaç: doğrulanmamış bir hedefin "gerçek" gibi
 * sunulmasını yapısal olarak imkânsız kılmak.
 */

export const ClaimType = {
  FACT: 'FACT',
  ASSUMPTION: 'ASSUMPTION',
  TARGET: 'TARGET',
  FORECAST: 'FORECAST',
  DECISION: 'DECISION',
} as const;
export type ClaimType = (typeof ClaimType)[keyof typeof ClaimType];

export const Confidence = {
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH',
} as const;
export type Confidence = (typeof Confidence)[keyof typeof Confidence];

export interface SourceRef {
  /** Kaynak sistem: _strategic.json, Masterplan v16, yanhak, manuel… */
  system: string;
  /** Kaynak içindeki adres/alan. Boş bırakılamaz. */
  ref: string;
  retrievedAt: string | null;
  /** Kaynağın doğrulanıp doğrulanmadığı. Doğrulanmamış kaynak FACT taşıyamaz. */
  verified: boolean;
}

export interface StrategicClaim {
  id: string;
  statement: string;
  claimType: ClaimType;
  confidence: Confidence;
  source: SourceRef;
  pillarNo: string | null;
  owner: string;
  reviewDate: string | null;
  evidenceRef: string | null;
  notes: string | null;
}

const NON_FACTUAL = new Set<string>([ClaimType.ASSUMPTION, ClaimType.TARGET, ClaimType.FORECAST]);

/** Varsayım / hedef / tahmin gerçek kanıt yerine geçemez. */
export function isFactualClaim(t: ClaimType): boolean {
  return !NON_FACTUAL.has(t);
}

/** Eksik alanları gizlemek yerine listeler — UI bunu görünür kılar. */
export function claimCompleteness(c: StrategicClaim): { complete: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!c.statement.trim()) missing.push('ifade');
  if (!c.source.ref.trim()) missing.push('kaynak referansı');
  if (!c.owner.trim()) missing.push('sahip');
  if (!c.reviewDate) missing.push('gözden geçirme tarihi');
  if (c.claimType === ClaimType.FACT) {
    if (!c.source.verified) missing.push('doğrulanmış kaynak (FACT için zorunlu)');
    if (!c.evidenceRef) missing.push('kanıt referansı (FACT için zorunlu)');
  }
  if (c.claimType === ClaimType.DECISION && !c.evidenceRef) {
    missing.push('kanıt referansı (DECISION için zorunlu)');
  }
  return { complete: missing.length === 0, missing };
}

export const CLAIM_LABELS: Record<ClaimType, string> = {
  FACT: 'Gerçek',
  ASSUMPTION: 'Varsayım',
  TARGET: 'Hedef',
  FORECAST: 'Tahmin',
  DECISION: 'Karar',
};

export const CONFIDENCE_LABELS: Record<Confidence, string> = {
  LOW: 'Düşük',
  MEDIUM: 'Orta',
  HIGH: 'Yüksek',
};

/** Rozet renk sınıfı — gerçek dışı iddialar görsel olarak da ayrışır. */
export function claimBadgeClass(t: ClaimType): string {
  switch (t) {
    case ClaimType.FACT:
      return 'g';
    case ClaimType.DECISION:
      return 'n';
    case ClaimType.TARGET:
      return 'y';
    case ClaimType.FORECAST:
      return 'y';
    default:
      return 's';
  }
}
