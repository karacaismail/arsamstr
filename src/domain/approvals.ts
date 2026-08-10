import type { RoleScope } from './enums';

/**
 * Harcama talebi → onay → ödeme → kanıt akışı.
 *
 * UYARI: Bu bir FRONTEND SİMÜLASYONUDUR. Gerçek sunucu tarafı yetkilendirme,
 * RBAC ve değiştirilemez (immutable) denetim kaydı YOKTUR. Kayıt yalnızca
 * "append-only sunum" olarak modellenmiştir.
 */

export const ApprovalBand = {
  UNDER_50K: 'UNDER_50K',
  BETWEEN_50K_250K: 'BETWEEN_50K_250K',
  OVER_250K: 'OVER_250K',
} as const;
export type ApprovalBand = (typeof ApprovalBand)[keyof typeof ApprovalBand];

export const BAND_LABELS: Record<ApprovalBand, string> = {
  UNDER_50K: '< 50.000 ₺',
  BETWEEN_50K_250K: '50.000 – 250.000 ₺',
  OVER_250K: '> 250.000 ₺',
};

export const RequestStatus = {
  DRAFT: 'DRAFT',
  REQUESTED: 'REQUESTED',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  PAID: 'PAID',
  CANCELLED: 'CANCELLED',
} as const;
export type RequestStatus = (typeof RequestStatus)[keyof typeof RequestStatus];

export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  DRAFT: 'Taslak',
  REQUESTED: 'Talep Edildi',
  APPROVED: 'Onaylandı',
  REJECTED: 'Reddedildi',
  PAID: 'Ödendi',
  CANCELLED: 'İptal',
};

export const ApprovalAction = {
  REQUEST: 'REQUEST',
  APPROVE: 'APPROVE',
  REJECT: 'REJECT',
  PAY: 'PAY',
  EVIDENCE: 'EVIDENCE',
  DELEGATE: 'DELEGATE',
} as const;
export type ApprovalAction = (typeof ApprovalAction)[keyof typeof ApprovalAction];

export const ACTION_LABELS: Record<ApprovalAction, string> = {
  REQUEST: 'Talep',
  APPROVE: 'Onay',
  REJECT: 'Ret',
  PAY: 'Ödeme',
  EVIDENCE: 'Kanıt',
  DELEGATE: 'Vekâlet',
};

export interface ApprovalPolicy {
  version: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  currency: 'TRY';
  /** Kanonik eşik: bunun altı yöneticide kalır. */
  lowerThreshold: number;
  /** Kanonik eşik: bunun üstü patron onayı ister. */
  upperThreshold: number;
  /** Bölünmüş satın alma penceresi (gün). */
  splitWindowDays: number;
  emergencyPath: string;
  segregationRule: string;
  evidenceRule: string;
  source: string;
}

/**
 * Kanonik eşikler _strategic.json → authority.decisionTable "Harcama" satırından
 * birebir alınmıştır: "< 50.000 ₺ / 50k–250k / > 250k ₺".
 */
export const APPROVAL_POLICY: ApprovalPolicy = {
  version: 'AP-2026.1',
  effectiveFrom: '2026-07-01',
  effectiveTo: null,
  currency: 'TRY',
  lowerThreshold: 50_000,
  upperThreshold: 250_000,
  splitWindowDays: 30,
  emergencyPath:
    'Acil yol: yönetici geçici onay verebilir; 48 saat içinde kanıt + patron bilgilendirmesi ' +
    'zorunludur. Acil olması kanıt ve bütçe koşulunu ortadan kaldırmaz.',
  segregationRule:
    'Görevler ayrılığı: talep eden ≠ onaylayan ≠ ödeyen. Aynı kişi iki rolü üstlenemez.',
  evidenceRule:
    'Onay için en az bir kanıt (teklif/sözleşme/fatura referansı) ve bütçe uygunluğu zorunludur.',
  source: '_strategic.json → authority.decisionTable (Harcama)',
};

export interface SpendRequest {
  id: string;
  title: string;
  amount: number;
  currency: 'TRY';
  category: string;
  vendor: string;
  /**
   * ESKİ serbest metin bütçe etiketi. Kayıpsızlık için korunur ve gösterilir;
   * ONAY YETKİSİ TAŞIMAZ — hangi kalemden harcandığı `budgetLineId` ile belirlenir.
   */
  budgetLine: string;
  /**
   * ESKİ, TALEP EDENİN kendi beyanı olan bayrak. Kullanıcının yeniden
   * üretilemeyen kaydı olduğu için düşürülmez, ama onay kararında HİÇ okunmaz:
   * talep sahibinin "bütçe uygun" demesi bütçe denetimi değildir.
   */
  budgetAvailable: boolean;
  /**
   * Birinci sınıf bütçe kalemi kimliği. Onay anında canlı bütçe deposundan
   * çözülür; `null` ise onay kapalı devre reddedilir. Eski kayıtlarda alan hiç
   * bulunmayabilir — bu da çözülemeyen kalem sayılır. Alan bu yüzden İSTEĞE
   * BAĞLIDIR: tohum ve eski kayıtları zorla "kalemli" göstermek, hiç verilmemiş
   * bir bütçe kararını varmış gibi sunmak olurdu.
   */
  budgetLineId?: string | null;
  requestedBy: string;
  requestedByRole: RoleScope;
  requestedAt: string;
  needBy: string | null;
  evidenceRefs: string[];
  status: RequestStatus;
  emergency: boolean;
  policyVersion: string;
  relatedRequestIds: string[];
  notes: string | null;
}

export interface ApprovalEvent {
  id: string;
  requestId: string;
  at: string;
  actor: string;
  role: RoleScope;
  action: ApprovalAction;
  note: string | null;
  policyVersion: string;
  /**
   * ÖDEME SONRASI kanıt referansı — yalnızca `EVIDENCE` olaylarında bulunur.
   *
   * İSTEĞE BAĞLIDIR ve bu bilinçlidir: alan bu dalgada eklendi, daha önce
   * saklanmış olayların hiçbirinde yoktur. Zorunlu kılmak, kullanıcının
   * hâlihazırda kayıtlı defterini bir anda "okunamaz" ilan ederdi. Diğer
   * eylemlerin olaylarına da YAZILMAZ: her olaya `null` eklemek, hiç verilmemiş
   * bir kanıt kaydını varmış gibi gösteren gürültü olurdu.
   *
   * Ayrı bir ALAN olması da bilinçlidir: referans serbest metin notun içine
   * gömülseydi, tüketicinin onu düz yazıdan ayrıştırması gerekirdi.
   */
  evidenceRef?: string | null;
}

export interface Delegation {
  id: string;
  fromRole: RoleScope;
  fromName: string;
  toRole: RoleScope;
  toName: string;
  maxAmount: number;
  validFrom: string;
  validTo: string | null;
  reason: string;
  substitute: boolean;
}

export interface Actor {
  name: string;
  role: RoleScope;
}

/** Kanonik bant sınırları: <50k · 50k–250k (dahil) · >250k. */
export function bandFor(amount: number, policy: ApprovalPolicy = APPROVAL_POLICY): ApprovalBand {
  if (amount < policy.lowerThreshold) return ApprovalBand.UNDER_50K;
  if (amount <= policy.upperThreshold) return ApprovalBand.BETWEEN_50K_250K;
  return ApprovalBand.OVER_250K;
}
