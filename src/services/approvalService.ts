import {
  APPROVAL_POLICY,
  ApprovalAction,
  ApprovalBand,
  RequestStatus,
  bandFor,
  type Actor,
  type ApprovalEvent,
  type ApprovalPolicy,
  type SpendRequest,
} from '../domain/approvals';
import { RoleScope } from '../domain/enums';

/**
 * FRONTEND SİMÜLASYONU. Bu servis, sunucu tarafı yetkilendirme veya değiştirilemez
 * denetim kaydı SAĞLAMAZ; yalnızca kuralları görünür ve test edilebilir kılar.
 */

export interface ApprovalContext {
  log: ApprovalEvent[];
  requests: SpendRequest[];
  policy?: ApprovalPolicy;
}

export interface Guard {
  ok: boolean;
  reasons: string[];
}

/** Bant → onaylayan rol. >250k patron onayı ister (kanonik). */
export function requiredApproverRole(band: ApprovalBand): RoleScope {
  return band === ApprovalBand.OVER_250K ? RoleScope.INVESTOR_OWNER : RoleScope.EXECUTIVE_MANAGER;
}

export interface SplitDetection {
  split: boolean;
  reasons: string[];
  relatedIds: string[];
  combinedAmount: number;
}

const dayDiff = (a: string, b: string): number =>
  Math.abs((Date.parse(a) - Date.parse(b)) / 86_400_000);

/**
 * Bölünmüş satın alma: aynı tedarikçi + aynı kategori, politika penceresi içinde,
 * tek tek eşiğin altında ama toplamda üst banda taşan talepler.
 */
export function detectSplitPurchase(
  req: SpendRequest,
  all: SpendRequest[],
  policy: ApprovalPolicy = APPROVAL_POLICY,
): SplitDetection {
  const siblings = all.filter(
    (r) =>
      r.id !== req.id &&
      r.status !== RequestStatus.REJECTED &&
      r.status !== RequestStatus.CANCELLED &&
      r.vendor === req.vendor &&
      r.category === req.category &&
      dayDiff(r.requestedAt, req.requestedAt) <= policy.splitWindowDays,
  );
  if (siblings.length === 0) {
    return { split: false, reasons: [], relatedIds: [], combinedAmount: req.amount };
  }
  const combined = siblings.reduce((s, r) => s + r.amount, req.amount);
  const ownBand = bandFor(req.amount, policy);
  const combinedBand = bandFor(combined, policy);
  const reasons: string[] = [];
  if (combinedBand !== ownBand) {
    reasons.push(
      `Bölünmüş satın alma şüphesi: aynı tedarikçi (${req.vendor}) ve kategori (${req.category}) ` +
        `için ${policy.splitWindowDays} gün içinde toplam ${combined.toLocaleString('tr-TR')} ₺ ` +
        `— tek talep bandı ${ownBand}, birleşik bant ${combinedBand}. Üst eşik onayı atlanamaz.`,
    );
  }
  return {
    split: reasons.length > 0,
    reasons,
    relatedIds: siblings.map((r) => r.id),
    combinedAmount: combined,
  };
}

function approversOf(requestId: string, log: ApprovalEvent[]): ApprovalEvent[] {
  return log.filter((e) => e.requestId === requestId && e.action === ApprovalAction.APPROVE);
}

/**
 * Onay değişmezleri: yetki bandı + kanıt + görevler ayrılığı + bölünme.
 *
 * BÜTÇE bu saf guard'ın DIŞINDADIR: kalan bakiye ancak canlı bütçe deposuyla
 * hesaplanabilir ve o karar geçiş katmanında verilir.
 */
export function canApprove(req: SpendRequest, actor: Actor, ctx: ApprovalContext): Guard {
  const policy = ctx.policy ?? APPROVAL_POLICY;
  const reasons: string[] = [];

  if (req.policyVersion !== policy.version) {
    reasons.push(
      `Politika sürümü uyuşmuyor: talep ${req.policyVersion}, yürürlükteki ${policy.version}.`,
    );
  }
  if (req.status === RequestStatus.REJECTED || req.status === RequestStatus.CANCELLED) {
    reasons.push('Reddedilmiş/iptal edilmiş talep onaylanamaz.');
  }
  if (req.status === RequestStatus.PAID) reasons.push('Ödenmiş talep yeniden onaylanamaz.');

  // Görevler ayrılığı — talep eden kendi talebini onaylayamaz
  if (actor.name === req.requestedBy) {
    reasons.push('Görevler ayrılığı: talebi eden kişi kendi talebini onaylayamaz.');
  }

  // Kanıt zorunlu (acil yol dahil)
  if (req.evidenceRefs.length === 0) {
    reasons.push('Kanıt yok: onay için en az bir teklif/sözleşme/fatura referansı zorunludur.');
  }

  // BÜTÇE BURADA DENETLENMEZ — ve bu bilinçlidir.
  //
  // Eskiden burada `req.budgetAvailable` okunurdu: TALEP EDENİN kendi
  // işaretlediği bir kutu. Talep sahibinin beyanını bütçe denetimi saymak,
  // hiç yapılmamış bir kontrolü yapılmış gibi göstermekti. Gerçek denetim —
  // kalemin çözülmesi ve kalan bakiyenin hesaplanması — canlı bütçe deposunu
  // gören GEÇİŞ katmanında yapılır (bkz. approvalWorkflow → budgetApprovalIssues).
  // Bu saf guard depoyu bilmez; burada bir bütçe kararı vermek, arayüzden
  // gelen bir boolean'a yeniden güvenmek olurdu.

  // Yetki bandı
  const band = bandFor(req.amount, policy);
  const need = requiredApproverRole(band);
  if (need === RoleScope.INVESTOR_OWNER && actor.role !== RoleScope.INVESTOR_OWNER) {
    reasons.push(
      `Yetki aşımı: ${req.amount.toLocaleString('tr-TR')} ₺ tutar 250.000 ₺ üstüdür, patron onayı gereklidir.`,
    );
  }
  if (
    need === RoleScope.EXECUTIVE_MANAGER &&
    actor.role !== RoleScope.EXECUTIVE_MANAGER &&
    actor.role !== RoleScope.INVESTOR_OWNER
  ) {
    reasons.push('Yetki yok: bu rol harcama onayı veremez.');
  }

  // Bölünmüş satın alma
  const split = detectSplitPurchase(req, ctx.requests, policy);
  if (split.split) reasons.push(...split.reasons);

  return { ok: reasons.length === 0, reasons };
}

/** Ödeme değişmezleri: onaylanmış olmalı, onaylayan ödeyemez, kanıt olmalı. */
export function canPay(req: SpendRequest, actor: Actor, ctx: ApprovalContext): Guard {
  const reasons: string[] = [];
  if (req.status !== RequestStatus.APPROVED) {
    reasons.push('Ödeme için talebin onaylanmış olması zorunludur.');
  }
  if (actor.name === req.requestedBy) {
    reasons.push('Görevler ayrılığı: talebi eden kişi ödemeyi gerçekleştiremez.');
  }
  const approvers = approversOf(req.id, ctx.log).map((e) => e.actor);
  if (approvers.includes(actor.name)) {
    reasons.push('Görevler ayrılığı: onaylayan kişi aynı talebin ödemesini yapamaz.');
  }
  if (req.evidenceRefs.length === 0) {
    reasons.push('Kanıt yok: ödeme için kanıt referansı zorunludur.');
  }
  return { ok: reasons.length === 0, reasons };
}

/**
 * Append-only sunum: mevcut kayıt mutasyona uğramaz, var olan id yeniden yazılamaz.
 * (Gerçek değiştirilemezlik sunucu tarafında değildir — bu bir simülasyondur.)
 */
export function appendEvent(log: ApprovalEvent[], ev: ApprovalEvent): ApprovalEvent[] {
  if (log.some((e) => e.id === ev.id)) {
    throw new Error(`Denetim kaydı append-only: ${ev.id} zaten mevcut, üzerine yazılamaz.`);
  }
  return [...log, ev];
}

export function logFor(requestId: string, log: ApprovalEvent[]): ApprovalEvent[] {
  return log.filter((e) => e.requestId === requestId);
}

/** Bir talebin akıştaki bir sonraki adımı (UI rehberi). */
export function nextStep(req: SpendRequest): string {
  switch (req.status) {
    case RequestStatus.DRAFT:
      return 'Talebi gönder';
    case RequestStatus.REQUESTED:
      return `Onay bekliyor — ${bandFor(req.amount) === ApprovalBand.OVER_250K ? 'Patron' : 'Yönetici'}`;
    case RequestStatus.APPROVED:
      return 'Ödeme bekliyor (farklı kişi)';
    case RequestStatus.PAID:
      return 'Kanıt/mutabakat arşivi';
    default:
      return 'Kapalı';
  }
}
