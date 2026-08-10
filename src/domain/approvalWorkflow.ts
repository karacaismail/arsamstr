import {
  APPROVAL_POLICY,
  ApprovalAction,
  ApprovalBand,
  RequestStatus,
  bandFor,
  type Actor,
  type ApprovalEvent,
  type ApprovalPolicy,
  type Delegation,
  type SpendRequest,
} from './approvals';
import { budgetApprovalIssues, type BudgetLine } from './budget';
import { RoleScope } from './enums';
import {
  appendEvent,
  canApprove,
  canPay,
  requiredApproverRole,
} from '../services/approvalService';

/**
 * Harcama talebi yaşam döngüsü — SAF geçiş katmanı.
 *
 * DRAFT → REQUESTED → APPROVED → PAID.
 *
 * TASARIM
 *  - Bu katman saftır: depolama, React ve saat BİLMEZ. Değerlendirme tarihi
 *    (`asOf`) çağıran tarafından AÇIKÇA verilir; gizli `Date.now()` yoktur, çünkü
 *    vekâlet geçerliliği tarihe bağlıdır ve gizli bir saat kararı denetlenemez.
 *  - Kurallar geçiş İŞLEMİNİN KENDİSİNDE uygulanır; arayüzde düğme gizlemek
 *    yeterli değildir. Reddedilen bir geçiş hiçbir durum/olay üretmez.
 *  - Olay defteri EKLEMELİDİR: var olan olay nesneleri yerinde değiştirilmez,
 *    yeniden yazılmaz ve sırası bozulmaz. Yeni durum yeni dizilerle döner;
 *    çağıranın verdiği diziler mutasyona uğramaz.
 *
 * DÜRÜSTLÜK SINIRI: bu bir YEREL FRONTEND kontrol düzlemi prototipidir. Sunucu
 * tarafı güvenli yetkilendirme, üretim RBAC'ı, gerçek ödeme icrası ve
 * değiştirilemez sunucu denetim kaydı YOKTUR ve İDDİA EDİLMEZ.
 */

export interface WorkflowState {
  requests: SpendRequest[];
  events: ApprovalEvent[];
  delegations: Delegation[];
  /**
   * Kayıtlı bütçe kalemleri. ONAY kararı bu listeden okunur — arayüzden gelen
   * bir bayrağa ya da çağıranın verdiği bir boolean'a değil. Alan verilmezse
   * kalem çözülemez ve onay kapalı devre reddedilir; "liste yoksa serbest"
   * davranışı, denetimi olmayan bir onayı denetlenmiş gibi gösterirdi.
   */
  budgetLines?: BudgetLine[];
}

export const TransitionKind = {
  SUBMIT: 'SUBMIT',
  APPROVE: 'APPROVE',
  PAY: 'PAY',
  /** REQUESTED → REJECTED. Talebi RESMEN kapatır; gerekçe zorunludur. */
  REJECT: 'REJECT',
  /** PAID → PAID. Ödeme sonrası kanıt kaydı EKLER; talebi yeniden yazmaz. */
  EVIDENCE: 'EVIDENCE',
} as const;
export type TransitionKind = (typeof TransitionKind)[keyof typeof TransitionKind];

export const TRANSITION_LABELS: Record<TransitionKind, string> = {
  SUBMIT: 'Gönder',
  APPROVE: 'Onayla',
  PAY: 'Öde',
  REJECT: 'Reddet',
  EVIDENCE: 'Kanıt ekle',
};

export interface TransitionCommand {
  kind: TransitionKind;
  requestId: string;
  actor: Actor;
  /** Değerlendirme tarihi (YYYY-AA-GG). Vekâlet geçerliliği buna göre ölçülür. */
  asOf: string;
  note?: string | null;
  /**
   * RET için ZORUNLU insan gerekçesi. Boş bırakılamaz: gerekçesiz bir ret,
   * talep sahibine "hayır" demenin nedenini kaydetmeden kapatmak olurdu.
   */
  reason?: string | null;
  /**
   * KANIT için ZORUNLU ödeme sonrası referans (dekont/makbuz/banka referansı).
   * Talebin onay öncesi `evidenceRefs` listesinden AYRI bir kayıttır.
   */
  evidenceRef?: string | null;
  policy?: ApprovalPolicy;
}

export interface TransitionDenied {
  ok: false;
  reasons: string[];
}

export interface TransitionApplied {
  ok: true;
  state: WorkflowState;
  event: ApprovalEvent;
  request: SpendRequest;
}

export type TransitionResult = TransitionApplied | TransitionDenied;

/** Reddedilen geçiş — tipli hata; depo katmanı bunu yazmadan yükseltir. */
export class ApprovalTransitionError extends Error {
  readonly name = 'ApprovalTransitionError';
  readonly reasons: string[];

  constructor(kind: TransitionKind, reasons: string[]) {
    super(`${TRANSITION_LABELS[kind]} işlemi reddedildi: ${reasons.join(' | ')}`);
    this.reasons = reasons;
  }
}

// ---------------------------------------------------------------------------
// Taslak doğrulama
// ---------------------------------------------------------------------------

const blank = (s: string | null | undefined): boolean => (s ?? '').trim() === '';

/**
 * Gönderim öncesi zorunlu taslak alanları. Eksik alan sessizce varsayılana
 * çevrilmez: bütçe kalemi olmayan bir talebin bütçe uygunluğu denetlenemez.
 */
export function validateDraft(req: SpendRequest): string[] {
  const issues: string[] = [];
  if (blank(req.title)) issues.push('Talep başlığı zorunludur.');
  if (!Number.isFinite(req.amount) || req.amount <= 0) {
    issues.push('Talep tutarı sıfırdan büyük ve geçerli bir sayı olmalıdır.');
  }
  if (blank(req.category)) issues.push('Kategori zorunludur.');
  if (blank(req.vendor)) issues.push('Tedarikçi zorunludur.');
  if (blank(req.budgetLine)) issues.push('Bütçe kalemi zorunludur.');
  if (blank(req.requestedBy)) issues.push('Talep sahibi zorunludur.');
  return issues;
}

// ---------------------------------------------------------------------------
// Yetki bandı ve vekâlet (DoA)
// ---------------------------------------------------------------------------

/** Rolün, gereken onay rolünü KENDİ yetkisiyle karşılayıp karşılamadığı. */
export function roleSatisfies(role: RoleScope, need: RoleScope): boolean {
  if (need === RoleScope.INVESTOR_OWNER) return role === RoleScope.INVESTOR_OWNER;
  return role === RoleScope.EXECUTIVE_MANAGER || role === RoleScope.INVESTOR_OWNER;
}

/**
 * Aktöre gereken rol için verilmiş vekâlet kayıtları.
 *
 * Eşleşme KİMLİK VE ROL ister: vekâlet devralanın adına ve rolüne yazılır.
 * Başkasına verilmiş ya da farklı role yazılmış bir vekâlet kullanılamaz —
 * aksi hâlde "vekâlet var" demek, herkesin o yetkiyi kullanabilmesi olurdu.
 */
export function matchingDelegations(
  delegations: Delegation[],
  actor: Actor,
  need: RoleScope,
): Delegation[] {
  return delegations.filter(
    (d) => d.toName === actor.name && d.toRole === actor.role && d.fromRole === need,
  );
}

/** Bir vekâletin bu tutar ve tarih için geçerlilik gerekçeleri (boşsa geçerli). */
export function delegationIssues(d: Delegation, amount: number, asOf: string): string[] {
  const issues: string[] = [];
  if (asOf < d.validFrom) {
    issues.push(
      `Vekâlet henüz yürürlükte değil: geçerlilik ${d.validFrom} tarihinde başlar (değerlendirme ${asOf}).`,
    );
  }
  if (d.validTo != null && asOf > d.validTo) {
    issues.push(
      `Vekâlet süresi dolmuş: geçerlilik ${d.validTo} tarihinde sona erdi (değerlendirme ${asOf}).`,
    );
  }
  if (amount > d.maxAmount) {
    issues.push(
      `Vekâlet üst limiti aşıldı: talep ${amount.toLocaleString('tr-TR')} ₺, vekâlet limiti ` +
        `${d.maxAmount.toLocaleString('tr-TR')} ₺.`,
    );
  }
  return issues;
}

export interface AuthorityDecision {
  /** Onay yetkisi var mı (kendi rolüyle ya da geçerli vekâletle). */
  authorized: boolean;
  /** Kullanılan vekâlet — yoksa null. */
  delegation: Delegation | null;
  reasons: string[];
}

/**
 * Yetki kararı: önce aktörün KENDİ rolü, o yetmiyorsa geçerli bir vekâlet.
 *
 * Eşleşen ama geçersiz (süresi dolmuş / limiti aşan) vekâletin gerekçeleri
 * yüzeye çıkar: "yetkiniz yok" demek, kullanıcının elindeki vekâletin NEDEN
 * işe yaramadığını gizlerdi.
 */
export function authorityFor(
  req: SpendRequest,
  actor: Actor,
  delegations: Delegation[],
  asOf: string,
  policy: ApprovalPolicy = APPROVAL_POLICY,
): AuthorityDecision {
  const need = requiredApproverRole(bandFor(req.amount, policy));
  if (roleSatisfies(actor.role, need)) {
    return { authorized: true, delegation: null, reasons: [] };
  }

  const candidates = matchingDelegations(delegations, actor, need);
  const reasons: string[] = [];
  for (const d of candidates) {
    const issues = delegationIssues(d, req.amount, asOf);
    if (issues.length === 0) return { authorized: true, delegation: d, reasons: [] };
    reasons.push(...issues.map((i) => `${d.id}: ${i}`));
  }

  if (candidates.length === 0) {
    reasons.push(
      need === RoleScope.INVESTOR_OWNER
        ? `Yetki aşımı: ${req.amount.toLocaleString('tr-TR')} ₺ tutar ` +
          `${policy.upperThreshold.toLocaleString('tr-TR')} ₺ üstüdür; patron onayı ya da ` +
          'patron adına geçerli bir vekâlet gereklidir.'
        : 'Yetki yok: bu rol harcama onayı veremez ve adınıza geçerli bir vekâlet bulunmuyor.',
    );
  }
  return { authorized: false, delegation: null, reasons };
}

// ---------------------------------------------------------------------------
// Geçiş değerlendirmesi
// ---------------------------------------------------------------------------

const ctxOf = (state: WorkflowState, policy: ApprovalPolicy) => ({
  log: state.events,
  requests: state.requests,
  policy,
});

/** Bir talebe ait olayların benzersiz ve kararlı bir sonraki kimliği. */
export function nextEventId(requestId: string, events: ApprovalEvent[]): string {
  const used = new Set(events.map((e) => e.id));
  let n = events.filter((e) => e.requestId === requestId).length + 1;
  let id = `ev_${requestId}_${n}`;
  while (used.has(id)) {
    n += 1;
    id = `ev_${requestId}_${n}`;
  }
  return id;
}

const ACTION_OF: Record<TransitionKind, ApprovalAction> = {
  SUBMIT: ApprovalAction.REQUEST,
  APPROVE: ApprovalAction.APPROVE,
  PAY: ApprovalAction.PAY,
  REJECT: ApprovalAction.REJECT,
  EVIDENCE: ApprovalAction.EVIDENCE,
};

const NEXT_STATUS: Record<TransitionKind, RequestStatus> = {
  SUBMIT: RequestStatus.REQUESTED,
  APPROVE: RequestStatus.APPROVED,
  PAY: RequestStatus.PAID,
  REJECT: RequestStatus.REJECTED,
  /** KANIT durumu İLERLETMEZ: ödenmiş talep ödenmiş kalır. */
  EVIDENCE: RequestStatus.PAID,
};

const REQUIRED_STATUS: Record<TransitionKind, RequestStatus> = {
  SUBMIT: RequestStatus.DRAFT,
  APPROVE: RequestStatus.REQUESTED,
  PAY: RequestStatus.APPROVED,
  REJECT: RequestStatus.REQUESTED,
  EVIDENCE: RequestStatus.PAID,
};

/**
 * Bu geçiş, komutun YÜKÜNDEN (ret gerekçesi / kanıt referansı) gelen bir
 * zorunluluk taşıyor mu?
 *
 * Arayüz, yükü SORMADAN ÖNCE eylemin açılabilir olup olmadığını bilmek zorundadır:
 * "Reddet" düğmesini gerekçe boş diye kapatmak, kullanıcıya gerekçe yazacağı
 * alanı hiç göstermemek olurdu. Bu yüzden uygunluk (durum + yetki + görevler
 * ayrılığı) ile yük doğrulaması AYRI değerlendirilir — ama `applyTransition`
 * DAİMA yükü de denetleyen tam kontrolü kullanır.
 */
const PAYLOAD_KINDS: TransitionKind[] = [TransitionKind.REJECT, TransitionKind.EVIDENCE];

export function transitionNeedsPayload(kind: TransitionKind): boolean {
  return PAYLOAD_KINDS.includes(kind);
}

/** Bir talebe daha önce eklenmiş ödeme sonrası kanıt referansları. */
export function evidenceRefsFor(requestId: string, events: ApprovalEvent[]): string[] {
  return events
    .filter((e) => e.requestId === requestId && e.action === ApprovalAction.EVIDENCE)
    .map((e) => (e.evidenceRef ?? '').trim())
    .filter((ref) => ref !== '');
}

export interface TransitionCheck {
  ok: boolean;
  reasons: string[];
  delegation: Delegation | null;
}

/**
 * Geçişin yasal olup olmadığını söyler — HİÇBİR yan etki üretmez.
 *
 * Arayüz bunu düğme durumu ve gerekçe metni için kullanır; `applyTransition`
 * aynı denetimi tekrar çalıştırır, böylece arayüzü atlayan bir çağrı da aynı
 * kuralla karşılaşır.
 */
export function canTransition(state: WorkflowState, cmd: TransitionCommand): TransitionCheck {
  return evaluateTransition(state, cmd, true);
}

/**
 * Yük (ret gerekçesi / kanıt referansı) DIŞINDAKİ uygunluk.
 *
 * YALNIZCA arayüzün "bu eylemin formunu açabilir miyim?" sorusu içindir.
 * Yazma yolu bunu HİÇ kullanmaz: `applyTransition` tam denetimden geçer, bu
 * yüzden buradan geçen ama gerekçesi boş bir çağrı yine reddedilir.
 */
export function canOpenTransition(state: WorkflowState, cmd: TransitionCommand): TransitionCheck {
  return evaluateTransition(state, cmd, false);
}

function evaluateTransition(
  state: WorkflowState,
  cmd: TransitionCommand,
  includePayload: boolean,
): TransitionCheck {
  const policy = cmd.policy ?? APPROVAL_POLICY;
  const req = state.requests.find((r) => r.id === cmd.requestId);
  if (!req) {
    return { ok: false, reasons: [`Talep bulunamadı: ${cmd.requestId}.`], delegation: null };
  }

  const reasons: string[] = [];
  const need = REQUIRED_STATUS[cmd.kind];
  if (req.status !== need) {
    reasons.push(
      `Geçiş yasal değil: “${TRANSITION_LABELS[cmd.kind]}” için talebin durumu ` +
        `${need} olmalıdır, şu an ${req.status}.`,
    );
    // Durum yanlışsa alt denetimlerin gerekçesi yanıltıcı olur; burada durulur.
    return { ok: false, reasons, delegation: null };
  }

  let delegation: Delegation | null = null;

  if (cmd.kind === TransitionKind.SUBMIT) {
    reasons.push(...validateDraft(req));
    if (req.requestedBy !== cmd.actor.name) {
      reasons.push(
        `Talebi yalnızca talep sahibi gönderebilir (talep sahibi: ${req.requestedBy}).`,
      );
    }
    if (req.policyVersion !== policy.version) {
      reasons.push(
        `Politika sürümü uyuşmuyor: talep ${req.policyVersion}, yürürlükteki ${policy.version}.`,
      );
    }
  }

  if (cmd.kind === TransitionKind.APPROVE) {
    const authority = authorityFor(req, cmd.actor, state.delegations, cmd.asOf, policy);
    delegation = authority.delegation;
    reasons.push(...authority.reasons);
    // Yetki kararı verildikten sonra kalan değişmezler (SoD, kanıt, bütçe,
    // politika sürümü, bölünmüş satın alma) mevcut kanonik guard'dan gelir.
    // Vekâlet geçerliyse guard, devralınan rolle değerlendirilir.
    const effective: Actor = authority.delegation
      ? { name: cmd.actor.name, role: requiredApproverRole(bandFor(req.amount, policy)) }
      : cmd.actor;
    reasons.push(...canApprove(req, effective, ctxOf(state, policy)).reasons);
    // GERÇEK bütçe denetimi: kalem canlı listeden çözülür ve kalan bakiye
    // deterministik olarak hesaplanır. Yetki geçerli olsa bile kalanı aşan bir
    // talep onaylanamaz — yetki, parayı var etmez.
    reasons.push(...budgetApprovalIssues(req, state.budgetLines ?? [], state.requests));
  }

  if (cmd.kind === TransitionKind.PAY) {
    reasons.push(...canPay(req, cmd.actor, ctxOf(state, policy)).reasons);
  }

  if (cmd.kind === TransitionKind.REJECT) {
    /**
     * RET, ONAYIN AYNASI DEĞİLDİR.
     *
     * Reddin var olma sebebi tam da onaylanamayan taleplerdir: bütçesi
     * çözülemeyen, kanıtı eksik, bölünmüş satın alma şüphesi taşıyan bir talep
     * ONAYLANAMAZ ama mutlaka KAPATILABİLMELİDİR. Bu yüzden `canApprove` ve
     * `budgetApprovalIssues` burada ÇAĞRILMAZ: çağrılsaydı, "onaylanamaz"
     * talepler sonsuza kadar açık kalır ve talep sahibi hiçbir zaman
     * gerekçeli bir cevap almazdı.
     *
     * Buna karşılık kararın KİM tarafından verildiği aynı sıkılıkta denetlenir:
     * ret de bir harcama kararıdır, dolayısıyla aynı tutar bandının yetkisini
     * (kendi rolü ya da geçerli vekâlet) ve görevler ayrılığını ister.
     */
    const authority = authorityFor(req, cmd.actor, state.delegations, cmd.asOf, policy);
    delegation = authority.delegation;
    reasons.push(...authority.reasons);

    if (cmd.actor.name === req.requestedBy) {
      reasons.push(
        'Görevler ayrılığı: talebi eden kişi kendi talebini reddedemez; ret de bir ' +
          'harcama kararıdır ve karar mercii talep sahibinden başkası olmalıdır.',
      );
    }

    if (includePayload && blank(cmd.reason)) {
      reasons.push(
        'Ret gerekçesi zorunludur: talebin neden reddedildiği yazılmadan ret ' +
          'uygulanamaz. Gerekçesiz bir ret, kararın nedenini kayda geçirmeden ' +
          'talebi kapatmak olurdu.',
      );
    }
  }

  if (cmd.kind === TransitionKind.EVIDENCE && includePayload) {
    const ref = (cmd.evidenceRef ?? '').trim();
    if (ref === '') {
      reasons.push(
        'Ödeme sonrası kanıt referansı zorunludur: eklenecek dekont/makbuz ' +
          'referansı boş bırakılamaz. Referanssız bir kanıt kaydı, hiçbir belgeye ' +
          'işaret etmeyen bir satır olurdu.',
      );
    } else if (evidenceRefsFor(req.id, state.events).includes(ref)) {
      reasons.push(
        `Bu kanıt referansı bu talep için zaten eklenmiş: “${ref}”. Aynı belgeyi ` +
          'ikinci kez eklemek, defterde tek bir ödemeyi iki kanıtmış gibi gösterirdi.',
      );
    }
  }

  const unique = Array.from(new Set(reasons));
  return { ok: unique.length === 0, reasons: unique, delegation };
}

/**
 * Geçişi uygular.
 *
 * Reddedilirse SADECE gerekçe döner: yeni durum üretilmez, hiçbir dizi
 * değiştirilmez ve BAŞARI OLAYI EKLENMEZ. Kabul edilirse yeni diziler ve yeni
 * talep nesnesi döner; var olan olay nesneleri aynen taşınır.
 */
export function applyTransition(
  state: WorkflowState,
  cmd: TransitionCommand,
): TransitionResult {
  const policy = cmd.policy ?? APPROVAL_POLICY;
  const check = canTransition(state, cmd);
  if (!check.ok) return { ok: false, reasons: check.reasons };

  const req = state.requests.find((r) => r.id === cmd.requestId) as SpendRequest;
  const nextStatus = NEXT_STATUS[cmd.kind];

  const delegationNote = check.delegation
    ? `Vekâlet ile ${TRANSITION_LABELS[cmd.kind].toLocaleLowerCase('tr-TR')} işlemi ` +
      `uygulandı: ${check.delegation.id} — ${check.delegation.fromName} ` +
      `adına, üst limit ${check.delegation.maxAmount.toLocaleString('tr-TR')} ₺, ` +
      `geçerlilik ${check.delegation.validFrom} → ${check.delegation.validTo ?? 'süresiz'}.`
    : null;

  /**
   * Ret gerekçesi notun BAŞINA gelir: defteri okuyan kişi önce kararın nedenini
   * görmelidir, vekâlet dipnotunu değil.
   */
  const reason = cmd.kind === TransitionKind.REJECT ? cmd.reason?.trim() || null : null;
  const note =
    [reason, cmd.note?.trim() || null, delegationNote].filter(Boolean).join(' ') || null;

  const evidenceRef =
    cmd.kind === TransitionKind.EVIDENCE ? (cmd.evidenceRef ?? '').trim() : '';

  const event: ApprovalEvent = {
    id: nextEventId(cmd.requestId, state.events),
    requestId: cmd.requestId,
    at: cmd.asOf,
    actor: cmd.actor.name,
    role: cmd.actor.role,
    action: ACTION_OF[cmd.kind],
    note,
    policyVersion: policy.version,
    // Alan YALNIZCA gerçekten bir referans varken yazılır; bkz. ApprovalEvent.
    ...(evidenceRef !== '' ? { evidenceRef } : {}),
  };

  /**
   * Durum İLERLEMİYORSA talep nesnesi de dizisi de AYNEN taşınır (KANIT ekleme).
   * Aynı alanlarla yeni bir nesne üretmek bayt olarak eşdeğer olurdu ama kayıt
   * kimliğini sessizce değiştirirdi: "ödenmiş talep yeniden yazılmaz" güvencesi
   * o zaman yalnızca serileştirmenin tesadüfüne dayanırdı.
   */
  const statusAdvances = req.status !== nextStatus;
  const request: SpendRequest = statusAdvances ? { ...req, status: nextStatus } : req;

  return {
    ok: true,
    request,
    event,
    state: {
      // Yeni dizi; dokunulmayan talepler AYNI nesne olarak taşınır.
      requests: statusAdvances
        ? state.requests.map((r) => (r.id === cmd.requestId ? request : r))
        : state.requests,
      // appendEvent yinelenen kimliği reddeder ve yeni dizi döndürür.
      events: appendEvent(state.events, event),
      delegations: state.delegations,
      // Bütçe kalemleri bu geçişin konusu değildir; AYNEN taşınır. Düşürülseydi
      // zincirlenen bir sonraki geçiş kalemi çözemez ve onay sessizce kapanırdı.
      budgetLines: state.budgetLines,
    },
  };
}

/** Arayüz rehberi: bu talebin sıradaki adımı. */
export function workflowNextStep(req: SpendRequest, policy: ApprovalPolicy = APPROVAL_POLICY): string {
  switch (req.status) {
    case RequestStatus.DRAFT:
      return 'Taslak — talep sahibi göndermeli';
    case RequestStatus.REQUESTED:
      return `Onay bekliyor — ${
        bandFor(req.amount, policy) === ApprovalBand.OVER_250K ? 'Patron' : 'Yönetici'
      }`;
    case RequestStatus.APPROVED:
      return 'Ödeme bekliyor — talep eden ve onaylayan dışında biri';
    case RequestStatus.PAID:
      return 'Ödendi — ödeme sonrası kanıt eklenebilir';
    case RequestStatus.REJECTED:
      return 'Reddedildi — kapalı; gerekçe olay defterinde';
    default:
      return 'Kapalı';
  }
}
