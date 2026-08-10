import { useSyncExternalStore } from 'react';
import { LocalStorageRepository, type RepositoryReadiness } from '../repositories/repository';
import {
  approvalEventArraySchema,
  approvalEventSchema,
  delegationArraySchema,
  delegationSchema,
  spendRequestArraySchema,
  spendRequestSchema,
} from '../schemas/approvalRecord';
import {
  APPROVAL_POLICY,
  RequestStatus,
  type Actor,
  type ApprovalEvent,
  type Delegation,
  type SpendRequest,
} from '../domain/approvals';
import {
  ApprovalTransitionError,
  applyTransition,
  type TransitionCommand,
  type WorkflowState,
} from '../domain/approvalWorkflow';
import { APPROVAL_LOG, DELEGATIONS, SPEND_REQUESTS } from '../data/approvals';
import {
  assertRuntimeWritable,
  isRuntimeWritable,
  registerRepositoryReadiness,
} from './runtimeReadiness';
// Finans varsayımı katmanı, aşağıdaki depo constructor'ları tohum izni sormadan
// ÖNCE küresel hazırlığa bağlanmış olmalıdır (bkz. smartGoalStore'daki aynı
// gerekçe): aksi hâlde okunamayan finans verisi varken onay tohumu yazılır ve
// panel dolu görünürken engel görünmez olur.
import './assumptionStore';
// Bütçe katmanı bu deponun repository constructor'larından ÖNCE bağlanmalıdır:
// tohum izni (`isRuntimeWritable`) tam da o constructor'larda sorulur ve bütçe
// verisi okunamazken onay tohumu yazılırsa panel dolu görünürken engel görünmez
// olur. Onay geçişi kalan bakiyeyi bu depodan okur.
import {
  budgetStore,
  registerBudgetRequestSource,
  subscribeBudgetLines,
} from './budgetStore';

/**
 * Harcama/onay yaşam döngüsünün KALICI sahibi.
 *
 * Projeksiyon yönü tek yönlüdür:
 *   data/approvals (yalnız ilk tohum) → LocalStorageRepository → bu depo →
 *   /onay-yetki route'u.
 *
 * Sayfa artık statik dizileri okumaz; okusaydı kullanıcının oluşturduğu talep ve
 * uyguladığı geçiş görünmez kalırdı.
 *
 * DÜRÜSTLÜK SINIRI: bu katman YALNIZCA tarayıcı içi kalıcılığı yönetir. Sunucu
 * tarafı işlem (transaction), güvenli yetkilendirme, üretim RBAC'ı, gerçek ödeme
 * icrası veya değiştirilemez sunucu denetim kaydı SAĞLAMAZ ve İDDİA ETMEZ.
 */

export const APPROVAL_REQUESTS_KEY = 'arsam.approvals.requests.v1';
export const APPROVAL_EVENTS_KEY = 'arsam.approvals.events.v1';
export const APPROVAL_DELEGATIONS_KEY = 'arsam.approvals.delegations.v1';

// Tohum yazma izni çalışma zamanı hazırlığına bağlıdır: engelli ya da hiç
// başlatılmamış durumda anahtarlar YOK kalır ve hiçbir yazma yapılmaz.
const requestsRepo = new LocalStorageRepository<SpendRequest>(
  APPROVAL_REQUESTS_KEY,
  spendRequestArraySchema as never,
  () => SPEND_REQUESTS.map((r) => ({ ...r })),
  spendRequestSchema as never,
  isRuntimeWritable,
);

const eventsRepo = new LocalStorageRepository<ApprovalEvent>(
  APPROVAL_EVENTS_KEY,
  approvalEventArraySchema as never,
  () => APPROVAL_LOG.map((e) => ({ ...e })),
  approvalEventSchema as never,
  isRuntimeWritable,
);

const delegationsRepo = new LocalStorageRepository<Delegation>(
  APPROVAL_DELEGATIONS_KEY,
  delegationArraySchema as never,
  () => DELEGATIONS.map((d) => ({ ...d })),
  delegationSchema as never,
  isRuntimeWritable,
);

/**
 * Katmanın dışa açık hazırlığı — üç deponun EN KÖTÜ durumu.
 *
 * Biri bile okunamıyorsa katman engellidir: talepleri okuyup olay defterini
 * okuyamamak, "onaylayan kim" sorusunu cevaplayamamak demektir ve bu hâlde
 * geçiş uygulamak, denetlenemeyen bir onay üretirdi.
 */
const READY: RepositoryReadiness<unknown> = { status: 'ready' };

/**
 * Bileşik sonuç NESNE KİMLİĞİ olarak kararlı olmalıdır.
 *
 * `getRuntimeReadiness()` girdilerini kimlikle (===) önbelleğe alır ve sonucu
 * `useSyncExternalStore` ile yayınlar. Her çağrıda taze bir `{status:'ready'}`
 * döndürmek, önbelleği hiç tutturmaz; React her denetimde yeni bir anlık görüntü
 * görür ve "Maximum update depth exceeded" ile sonsuz döngüye girer. Bu yüzden
 * engel yoksa DAİMA aynı `READY` nesnesi, engel varsa alt deponun kendi
 * (önbelleklenmiş) nesnesi döner.
 */
export function getApprovalsReadiness(): RepositoryReadiness<unknown> {
  const blocked = [
    requestsRepo.getReadiness(),
    eventsRepo.getReadiness(),
    delegationsRepo.getReadiness(),
  ].find((r) => r.status === 'blocked');
  return blocked ?? READY;
}

registerRepositoryReadiness('approvals', getApprovalsReadiness);

// ---------------------------------------------------------------------------
// Reaktif koleksiyon
// ---------------------------------------------------------------------------

export interface DraftInput {
  title: string;
  amount: number;
  category: string;
  vendor: string;
  /** Eski serbest metin etiketi — kayıpsızlık için taşınır, yetki taşımaz. */
  budgetLine: string;
  /** Seçilen GERÇEK bütçe kalemi kimliği. Onay bunu canlı depodan çözer. */
  budgetLineId: string | null;
  /**
   * Eski, talep edenin kendi beyanı. Artık arayüzden gelmez ve onay kararında
   * okunmaz; yalnızca çağıran açıkça verirse kayıpsızca saklanır.
   */
  budgetAvailable?: boolean;
  evidenceRefs: string[];
  needBy: string | null;
  emergency: boolean;
  notes: string | null;
}

const listeners = new Set<() => void>();

let snapshot: WorkflowState = read();

function read(): WorkflowState {
  return {
    requests: requestsRepo.list(),
    events: eventsRepo.list(),
    delegations: delegationsRepo.list(),
    // CANLI bütçe kalemleri. Onay geçişi kalan bakiyeyi buradan hesaplar;
    // arayüzün gönderdiği hiçbir değer bu okumanın yerine geçemez.
    budgetLines: budgetStore.listLines(),
  };
}

function emit(): void {
  snapshot = read();
  listeners.forEach((l) => l());
}

/** Kullanıcı taslakları için kararlı ve çakışmasız kimlik. */
function nextRequestId(existing: SpendRequest[]): string {
  const used = new Set(existing.map((r) => r.id));
  let n = existing.length + 1;
  let id = `req_u_${n}`;
  while (used.has(id)) {
    n += 1;
    id = `req_u_${n}`;
  }
  return id;
}

class ApprovalCollection {
  subscribe = (l: () => void): (() => void) => {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  };

  getSnapshot = (): WorkflowState => snapshot;

  listRequests = (): SpendRequest[] => snapshot.requests;
  listEvents = (): ApprovalEvent[] => snapshot.events;
  listDelegations = (): Delegation[] => snapshot.delegations;

  getRequest = (id: string): SpendRequest | undefined =>
    snapshot.requests.find((r) => r.id === id);

  /**
   * Yeni TASLAK oluşturur. Taslak henüz hiçbir yetki iddiası taşımaz; zorunlu
   * alan doğrulaması GÖNDERİM anında (`validateDraft`) uygulanır, böylece
   * kullanıcı yarım bir taslağı kaydedip sonra tamamlayabilir.
   */
  createDraft = (input: DraftInput, actor: Actor): SpendRequest => {
    assertRuntimeWritable('harcama taslağı oluştur');
    const current = requestsRepo.list();
    const record: SpendRequest = {
      id: nextRequestId(current),
      title: input.title,
      amount: input.amount,
      currency: 'TRY',
      category: input.category,
      vendor: input.vendor,
      budgetLine: input.budgetLine,
      budgetLineId: input.budgetLineId,
      // Eski alan kayıpsızca taşınır; verilmediyse HİÇBİR uygunluk beyanı
      // üretilmez. Varsayılanı "true" yapmak, kullanıcının vermediği bir beyanı
      // uydurmak olurdu.
      budgetAvailable: input.budgetAvailable ?? false,
      requestedBy: actor.name,
      requestedByRole: actor.role,
      // Talep tarihi çağıranın verdiği taslak alanından türetilir; bölünmüş
      // satın alma penceresi bu tarihe göre ölçülür.
      requestedAt: input.needBy ?? APPROVAL_POLICY.effectiveFrom,
      needBy: input.needBy,
      evidenceRefs: input.evidenceRefs,
      status: RequestStatus.DRAFT,
      emergency: input.emergency,
      policyVersion: APPROVAL_POLICY.version,
      relatedRequestIds: [],
      notes: input.notes,
    };
    requestsRepo.create(record);
    emit();
    return record;
  };

  /**
   * Yalnızca TASLAK düzenlenebilir: gönderilmiş talep geriye dönük değişmez.
   *
   * `needBy` düzenlendiğinde `requestedAt` de OLUŞTURMADAKİ kuralla yeniden
   * türetilir (`createDraft` ile birebir aynı ifade). Aksi hâlde düzenlenen
   * taslak, oluşturma değişmezini bozan bir kayıt hâline gelirdi: bölünmüş
   * satın alma penceresi `requestedAt` üzerinden ölçüldüğü için eskimiş bir
   * talep tarihi, bölünme denetimini sessizce yanlış pencerede çalıştırırdı.
   */
  updateDraft = (id: string, patch: Partial<DraftInput>): SpendRequest => {
    assertRuntimeWritable('harcama taslağı güncelle');
    const current = requestsRepo.get(id);
    if (!current) throw new ApprovalTransitionError('SUBMIT', [`Talep bulunamadı: ${id}.`]);
    if (current.status !== RequestStatus.DRAFT) {
      throw new ApprovalTransitionError('SUBMIT', [
        `Yalnızca taslak düzenlenebilir; bu talebin durumu ${current.status}. ` +
          'Gönderilmiş bir talep geriye dönük değiştirilemez.',
      ]);
    }
    const derived: Partial<SpendRequest> = Object.prototype.hasOwnProperty.call(patch, 'needBy')
      ? { requestedAt: patch.needBy ?? APPROVAL_POLICY.effectiveFrom }
      : {};
    const next = requestsRepo.update(id, {
      ...(patch as Partial<SpendRequest>),
      ...derived,
    });
    emit();
    return next;
  };

  /**
   * Geçişi uygular ve KALICI hâle getirir.
   *
   * Reddedilen geçiş tipli hataya çevrilir ve HİÇBİR yazma yapılmaz: durum ve
   * defter bayt eşdeğer kalır.
   *
   * İki anahtar yazıldığı için kısmi yazma riski vardır. Talepler önce, olaylar
   * sonra yazılır; olay yazımı kırılırsa talepler ÖNCEKİ hâline geri alınmaya
   * çalışılır ve hata yükseltilir. Bu bir sunucu işlemi (transaction) DEĞİLDİR;
   * geri alma da başarısız olursa hata bunu gizlemeden yüzeye çıkar.
   */
  transition = (cmd: TransitionCommand): SpendRequest => {
    assertRuntimeWritable(`harcama talebi: ${cmd.kind}`);
    const state = read();
    const result = applyTransition(state, cmd);
    if (!result.ok) throw new ApprovalTransitionError(cmd.kind, result.reasons);

    const previousRequests = state.requests;
    requestsRepo.replaceAll(result.state.requests);
    try {
      eventsRepo.replaceAll(result.state.events);
    } catch (err) {
      try {
        requestsRepo.replaceAll(previousRequests);
      } catch {
        /* geri alma da kırıldı; asıl hata aşağıda yükseltilir ve gizlenmez */
      }
      emit();
      throw err;
    }
    emit();
    return result.request;
  };
}

export const approvalStore = new ApprovalCollection();

/**
 * Bütçe kuralları (tahsisatı taahhüdün altına indirme, referanslı kalemi silme)
 * TALEPLERİ bilmek zorundadır. Bütçe deposu bu modülü import edemez — döngü
 * olurdu — bu yüzden kaynak buradan kaydedilir. Kaydedilmezse bütçe katmanı
 * kapalı devre davranır ve mutasyonu reddeder.
 *
 * Kaynak KALICI depodan okur, bellek içi anlık görüntüden değil: bayat bir
 * görüntü, taahhüt altındaki bir kalemin küçültülmesine izin verirdi.
 */
registerBudgetRequestSource(() => requestsRepo.list());

/**
 * Bütçe değiştiğinde onay anlık görüntüsü de tazelenir: geçiş denetimleri ve
 * arayüzdeki gerekçeler kalan bakiyeye bağlıdır. Tazelenmeseydi kullanıcı, yeni
 * eklediği kalemi seçemez ya da kapanmış bir engeli açık görürdü.
 */
subscribeBudgetLines(() => {
  emit();
});

/**
 * Depo dışı değişikliklerden (ve testlerden) sonra anlık görüntüyü tazeler.
 *
 * Eksik anahtarlar için tohumlama da yeniden denenir: kurulum anında katman
 * engelliyken ya da anahtar dışarıdan silindiğinde koleksiyon aksi hâlde kalıcı
 * olarak boş kalır ve vekâlet kayıtları sessizce yok olurdu — bu, yetki devrini
 * görünmez biçimde kaldırmak demektir. Tohumlama YALNIZCA anahtar yoksa yazar;
 * mevcut kullanıcı verisi hiçbir koşulda ezilmez.
 */
export function refreshApprovals(): void {
  requestsRepo.ensureSeeded();
  eventsRepo.ensureSeeded();
  delegationsRepo.ensureSeeded();
  emit();
}

export function useApprovalState(): WorkflowState {
  return useSyncExternalStore(
    approvalStore.subscribe,
    approvalStore.getSnapshot,
    approvalStore.getSnapshot,
  );
}
