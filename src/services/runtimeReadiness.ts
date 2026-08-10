import { useSyncExternalStore } from 'react';
import {
  runStorageMigration,
  storageUnavailableOutcome,
  STORAGE_VERSION,
  type MigrationRollback,
  type MigrationStage,
  type StorageMigrationOutcome,
} from './migration';
import type { RepositoryReadiness } from '../repositories/repository';

/**
 * Küresel çalışma zamanı hazırlığı.
 *
 * Yazma yetkisi tek bir yerden doğar: sürüm taşıması VE her iki kalıcı
 * repository hazır olmalıdır. Herhangi biri engelliyse — ya da başlangıç hiç
 * çalışmadıysa — uygulama düzenlemeye kapanır. Görsel gizleme yeterli değildir;
 * mutasyonlar programatik olarak tipli hatayla reddedilir.
 *
 * Bu katman yalnızca tarayıcı içi kalıcılığın durumunu bildirir. Sunucu tarafı
 * işlem (transaction), RBAC veya değiştirilemez denetim kaydı İDDİA ETMEZ.
 */

export type RuntimeLayer =
  | 'migration'
  | 'items'
  | 'decisions'
  | 'smartGoals'
  | 'financeAssumptions'
  | 'approvals'
  | 'governanceRecords'
  | 'budgetLines'
  | 'frameworkDecisions'
  | 'enterpriseGateDecisions'
  | 'founderTermDecisions'
  | 'questionResolutions'
  | 'strategyClaimDecisions';
export type RepositoryLayer = Exclude<RuntimeLayer, 'migration'>;

/**
 * `getRepositoryReadinessSnapshot()` yüzeyinin SABİT katman kümesi.
 *
 * Bu numaralandırma yayımlanmış bir sözleşmedir ve mevcut çağıranlar tam olarak
 * bu üç anahtarı sayar. Yeni kalıcı katmanlar buraya EKLENMEZ; çünkü yüzeyi
 * genişletmek, anahtar kümesini birebir bekleyen çağıranları sessizce kırar.
 * Yeni katmanlar küresel hazırlığa (`getRuntimeReadiness`) eklenir — yetki ve
 * engel kararının verildiği yer zaten orasıdır.
 */
export type LegacyRepositoryLayer = Exclude<
  RepositoryLayer,
  | 'financeAssumptions'
  | 'approvals'
  | 'governanceRecords'
  | 'budgetLines'
  | 'frameworkDecisions'
  | 'enterpriseGateDecisions'
  | 'founderTermDecisions'
  | 'questionResolutions'
  | 'strategyClaimDecisions'
>;

const LAYER_LABEL: Record<RuntimeLayer, string> = {
  migration: 'Veri sürüm taşıması',
  items: 'Kalemler veri katmanı',
  decisions: 'Ortak kararlar veri katmanı',
  smartGoals: 'SMART hedefler veri katmanı',
  financeAssumptions: 'Finans varsayımları veri katmanı',
  approvals: 'Harcama onayları veri katmanı',
  governanceRecords: 'RACI ve kurumsal soru kayıtları veri katmanı',
  budgetLines: 'Bütçe kalemleri veri katmanı',
  frameworkDecisions: 'Stratejik çerçeve kararları veri katmanı',
  enterpriseGateDecisions: 'Kurumsal kapı kararları veri katmanı',
  founderTermDecisions: 'Kurucu–yönetici şart kararları veri katmanı',
  questionResolutions: 'Kurumsal soru çözüm ve kanıt veri katmanı',
  strategyClaimDecisions: 'Stratejik iddia doğrulama veri katmanı',
};

export interface RuntimeBlockage {
  layer: RuntimeLayer;
  /** Kullanıcıya gösterilen katman adı. */
  layerLabel: string;
  /** Makine okunur sebep kodu — arayüzde de görünür kalır. */
  reason: string;
  /** Türkçe, somut ve yalnızca gerçekten yapılabilecekleri anlatan açıklama. */
  detail: string;
  /** Taşıma engelinde hangi adımda durulduğu. */
  stage?: MigrationStage;
  /**
   * Kısmi yazmanın geri alınma sonucu. Arayüz metni bu üç durumu birbirinden
   * AYIRMAK zorundadır; `failed` durumunda bütünlük doğrulanmış değildir.
   */
  rollback?: MigrationRollback['status'];
}

interface RuntimeReadinessBase {
  migration: StorageMigrationOutcome | null;
  blockages: RuntimeBlockage[];
}

/**
 * Üç durum ayırt edilir. `uninitialized` üretimde de yazma yetkisi VERMEZ:
 * başlangıç akışı çalışmadan hiçbir mutasyon meşru değildir.
 */
export type RuntimeReadiness =
  | (RuntimeReadinessBase & { status: 'uninitialized' })
  | (RuntimeReadinessBase & { status: 'ready' })
  | (RuntimeReadinessBase & { status: 'blocked' });

/** Engelli/başlatılmamış çalışma zamanında yazma girişimi — sessizce geçmez. */
export class RuntimeBlockedError extends Error {
  readonly name = 'RuntimeBlockedError';
  readonly action: string;
  readonly layers: RuntimeLayer[];
  readonly readinessStatus: 'uninitialized' | 'blocked';

  constructor(action: string, readiness: RuntimeReadiness) {
    super(
      `Veri katmanı korumada; "${action}" işlemi kapalı (${readiness.blockages
        .map((b) => `${b.layer}:${b.reason}`)
        .join(', ')})`,
    );
    this.action = action;
    this.layers = readiness.blockages.map((b) => b.layer);
    this.readinessStatus = readiness.status === 'ready' ? 'blocked' : readiness.status;
  }
}

type RepositoryReader = () => RepositoryReadiness<unknown>;

let migrationOutcome: StorageMigrationOutcome | null = null;
const repositoryReaders = new Map<RepositoryLayer, RepositoryReader>();
const listeners = new Set<() => void>();

/** useSyncExternalStore kararlı bir anlık görüntü ister; girdi değişmedikçe aynı nesne döner. */
let cache: { inputs: unknown[]; value: RuntimeReadiness } | null = null;

function invalidate(): void {
  cache = null;
  listeners.forEach((l) => l());
}

/**
 * Metin, gözlemlenen geri alma sonucunu OLDUĞU GİBİ anlatır. Üç durum asla
 * aynı cümleye indirgenmez: yazma hiç başlamadıysa geri alma iddia edilmez,
 * geri alma kırıldıysa bütünlük "doğrulanmış değildir" denir.
 */
function migrationDetail(outcome: StorageMigrationOutcome): string {
  if (outcome.status !== 'blocked') return '';
  const head = `Sürüm taşıması "${outcome.stage}" adımında durduruldu.`;
  switch (outcome.rollback.status) {
    case 'not-needed':
      return (
        `${head} Hiçbir yazma başlamadı; ham kaynak veri yerinde duruyor ve ` +
        'depo sürümü ilerletilmedi.'
      );
    case 'restored':
      return (
        `${head} Yazılan anahtarlar önceki ham bayt'larına birebir geri yüklendi ` +
        `(${outcome.rollback.keys.join(', ')}); depo sürümü ilerletilmedi.`
      );
    case 'failed':
      return (
        `${head} Kısmi yazma sonrası bazı anahtarlar önceki hâline döndürülemedi; ` +
        'verinin bütünlüğü doğrulanmış değildir. Düzenleme kapalıdır ve depo ' +
        'sürümü ilerletilmedi.'
      );
  }
}

function repositoryDetail(readiness: RepositoryReadiness<unknown>): string {
  if (readiness.status !== 'blocked') return '';
  return readiness.reason === 'storage-unavailable'
    ? 'Tarayıcı kalıcı deposu şu anda kullanılamıyor; hiçbir kayıt değiştirilmedi.'
    : 'Depolanan veri okunamıyor; ham kayıtlar olduğu gibi yerinde bırakıldı.';
}

/**
 * Küresel hazırlığa giren kalıcılık katmanlarının SIRASI.
 *
 * Liste tek yerde durur: okuma, önbellek girdileri ve engel sıralaması aynı
 * kaynaktan türer. Yeni bir katman eklemek için tek satır yeter; katmanı
 * okumayı unutmak diye bir hata sınıfı kalmaz. Bu liste, geriye dönük uyumlu
 * `getRepositoryReadinessSnapshot()` yüzeyinden AYRIDIR — orası bilerek üç
 * anahtarda dondurulmuştur.
 */
const COMPOSED_LAYERS: RepositoryLayer[] = [
  'items',
  'decisions',
  'smartGoals',
  'financeAssumptions',
  'approvals',
  'governanceRecords',
  'budgetLines',
  'frameworkDecisions',
  'enterpriseGateDecisions',
  'founderTermDecisions',
  'questionResolutions',
  'strategyClaimDecisions',
];

function compose(
  migration: StorageMigrationOutcome | null,
  readings: Array<RepositoryReadiness<unknown> | null>,
): RuntimeReadiness {
  if (migration === null) {
    return {
      status: 'uninitialized',
      migration: null,
      blockages: [
        {
          layer: 'migration',
          layerLabel: LAYER_LABEL.migration,
          reason: 'not-bootstrapped',
          detail:
            'Sürüm taşıması henüz çalıştırılmadı. Hazırlık doğrulanmadan yazma yetkisi verilmez.',
        },
      ],
    };
  }

  const blockages: RuntimeBlockage[] = [];

  if (migration.status === 'blocked') {
    blockages.push({
      layer: 'migration',
      layerLabel: LAYER_LABEL.migration,
      reason: migration.reason,
      stage: migration.stage,
      rollback: migration.rollback.status,
      detail: migrationDetail(migration),
    });
  }

  for (const [i, layer] of COMPOSED_LAYERS.entries()) {
    const readiness = readings[i] ?? null;
    if (readiness && readiness.status === 'blocked') {
      blockages.push({
        layer,
        layerLabel: LAYER_LABEL[layer],
        reason: readiness.reason,
        detail: repositoryDetail(readiness),
      });
    }
  }

  return blockages.length > 0
    ? { status: 'blocked', migration, blockages }
    : { status: 'ready', migration, blockages: [] };
}

/** Küresel hazırlık — taşıma + BAĞLI TÜM repository durumlarının birleşimi. */
export function getRuntimeReadiness(): RuntimeReadiness {
  const readings = COMPOSED_LAYERS.map((layer) => repositoryReaders.get(layer)?.() ?? null);
  const inputs: unknown[] = [migrationOutcome, ...readings];
  if (
    cache &&
    inputs.length === cache.inputs.length &&
    inputs.every((v, i) => v === cache!.inputs[i])
  ) {
    return cache.value;
  }
  const value = compose(migrationOutcome, readings);
  cache = { inputs, value };
  return value;
}

/** Repository hazırlık kaynağını bağlar; dönen fonksiyon önceki kaydı geri yükler. */
export function registerRepositoryReadiness(
  layer: RepositoryLayer,
  read: RepositoryReader,
): () => void {
  const previous = repositoryReaders.get(layer);
  repositoryReaders.set(layer, read);
  invalidate();
  return () => {
    if (previous) repositoryReaders.set(layer, previous);
    else repositoryReaders.delete(layer);
    invalidate();
  };
}

/**
 * Eski (P2/P3) anlık görüntü yüzeyi — geriye dönük uyumluluk için ÜÇ katman.
 *
 * DİKKAT: Bu, bağlı TÜM kaynakların listesi DEĞİLDİR. `financeAssumptions`,
 * `approvals`, `governanceRecords`, `budgetLines`, `frameworkDecisions`,
 * `enterpriseGateDecisions`, `founderTermDecisions`, `questionResolutions` ve
 * `strategyClaimDecisions` katmanları da kayıtlıdır ve
 * küresel hazırlıkta tam yetkiyle rol alır; yalnızca bu yayımlanmış numaralandırmayı
 * genişletmemek için burada listelenmez — anahtar kümesini birebir sayan
 * çağıranlar sessizce kırılmaz. Bağlı
 * kaynakların tamamının etkisini görmek için `getRuntimeReadiness()` kullanın —
 * yazma yetkisi ve engeller zaten oradan doğar.
 */
export function getRepositoryReadinessSnapshot(): Record<
  LegacyRepositoryLayer,
  RepositoryReadiness<unknown> | null
> {
  return {
    items: repositoryReaders.get('items')?.() ?? null,
    decisions: repositoryReaders.get('decisions')?.() ?? null,
    smartGoals: repositoryReaders.get('smartGoals')?.() ?? null,
  };
}

export function setMigrationOutcome(outcome: StorageMigrationOutcome): void {
  migrationOutcome = outcome;
  invalidate();
}

/** Hazırlığı başlatılmamış hâle döndürür — yazma yetkisi kalkar. */
export function resetRuntimeReadiness(): void {
  migrationOutcome = null;
  invalidate();
}

/**
 * Testler App/AdminLayout'u doğrudan import eder ve üretimdeki başlangıç akışı
 * çalışmaz. Hazırlık bu durumda AÇIKÇA bildirilir; örtük yazma yetkisi yoktur.
 */
export function declareTestRuntimeReady(): void {
  setMigrationOutcome({
    status: 'current',
    errors: [],
    currentVersion: STORAGE_VERSION,
    sourceVersion: STORAGE_VERSION,
    targetVersion: STORAGE_VERSION,
  });
}

export function subscribeRuntimeReadiness(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useRuntimeReadiness(): RuntimeReadiness {
  return useSyncExternalStore(subscribeRuntimeReadiness, getRuntimeReadiness, getRuntimeReadiness);
}

export function isRuntimeWritable(): boolean {
  return getRuntimeReadiness().status === 'ready';
}

/** Her mutasyonun zorunlu kapısı. Hazır değilse tipli hata fırlatır. */
export function assertRuntimeWritable(action: string): void {
  const readiness = getRuntimeReadiness();
  if (readiness.status === 'ready') return;
  throw new RuntimeBlockedError(action, readiness);
}

/** Tarayıcı deposu — erişimin kendisi reddedilirse sessizce belleğe DÜŞÜLMEZ. */
export function browserStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Başlangıç sırası: ÖNCE taşıma, SONRA uygulama modülleri.
 *
 * `load` yalnızca hazırlık belirlendikten sonra çağrılır — sonuç current,
 * migrated veya blocked olsun fark etmez; engel durumunda da çağrılır, çünkü
 * kullanıcıya kurtarma panelini gösterecek olan da aynı uygulamadır.
 *
 * DÖNEN değer yüklemeden ÖNCEKİ anlık görüntü değildir: repository katmanları
 * tam da `load` sırasında (store modülü değerlendirilirken) bağlanır ve orada
 * engel doğabilir. Bayat bir "ready" döndürmek çağırana yanlış güven verirdi.
 */
export async function bootstrapAndLoad(
  storage: Storage | null,
  load: (readiness: RuntimeReadiness) => unknown,
): Promise<RuntimeReadiness> {
  setMigrationOutcome(
    storage
      ? runStorageMigration(storage)
      : storageUnavailableOutcome(new Error('Tarayıcı kalıcı deposu kullanılamıyor')),
  );
  await load(getRuntimeReadiness());
  return getRuntimeReadiness();
}
