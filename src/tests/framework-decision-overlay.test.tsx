import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { render, screen, cleanup, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../app/App';
import {
  FRAMEWORKS,
  FRAMEWORK_STATUS_LABELS,
  FrameworkStatus,
  frameworkViolations,
} from '../data/frameworks';

vi.mock('echarts', () => ({
  init: () => ({ setOption() {}, resize() {}, dispose() {}, on() {} }),
  graphic: { clipRectByRect: () => ({}) },
}));

/**
 * W4 — Stratejik çerçeve KARAR YAŞAM DÖNGÜSÜ (karar overlay'i).
 *
 * Kanonik 60 çerçeve kataloğu SALT-OKUNUR kalır; kullanıcı kararı
 * (status, evidenceRefs, decisionId, assertedAsStrategy, karar notu) ayrı bir
 * kalıcı overlay'de yaşar ve Çerçeve Zinciri raporu ile model kontrolleri bu
 * CANLI birleşik (effective) listeyi okur. Bu dosya tam olarak bu sözleşmeyi
 * ölçer:
 *
 *  - overlay tohumu katalog kimliklerini/sırasını değiştirmeden yazılır ve
 *    katalog alanlarını (name/sourceSection/stageKey…) KOPYALAMAZ;
 *  - kanıtsız ya da karar kimliksiz "Karar Verildi" ATOMİK reddedilir — depoya
 *    kısmi yazım sızmaz;
 *  - assertedAsStrategy yalnız DECIDED + en az bir kanıt + decisionId ile
 *    true olabilir; elenmiş (REJECTED) çerçeve strateji ilan edilemez;
 *  - geçerli karar kalıcıdır: remount ve TAZE modül alanı sonrası raporda
 *    görünür;
 *  - bozuk/uyumsuz localStorage yükü sessizce güvenilir veri sayılmaz
 *    (fail-closed + kullanıcıya görünür Türkçe hata);
 *  - hatalar Türkçe ve ALAN BAZLIDIR.
 *
 * Henüz var olmayan servis/şema modülleri STATİK import EDİLMEZ; `import.meta.glob`
 * üzerinden aranır ki RED, toplama çökmesi değil okunabilir sözleşme ihlali olsun.
 */

const KEY = 'arsam.strategyFrameworkDecisions.v1';
const PAGE_PATH = '/strateji/cerceve-zinciri';

const SERVICE_MODULES = import.meta.glob('../services/*.ts');
const SCHEMA_MODULES = import.meta.glob('../schemas/*.ts');
const STORE_PATH = '../services/frameworkDecisionStore.ts';
const SCHEMA_PATH = '../schemas/frameworkDecision.ts';

/** Overlay kaydının SÖZLEŞME şekli — katalog içeriği alanları BULUNMAZ. */
const OVERLAY_FIELDS = [
  'id',
  'status',
  'evidenceRefs',
  'decisionId',
  'assertedAsStrategy',
  'decisionNote',
  'provenance',
  'createdAt',
  'updatedAt',
] as const;
const CATALOG_ONLY_FIELDS = ['name', 'sourceSection', 'stageKey', 'idea', 'whenToUse', 'variants', 'arsamNote'];

interface OverlayRecord {
  id: string;
  status: FrameworkStatus;
  evidenceRefs: string[];
  decisionId: string | null;
  assertedAsStrategy: boolean;
  decisionNote: string | null;
  provenance: string;
  createdAt: string;
  updatedAt: string;
}

interface DecisionInput {
  frameworkId: string;
  status: FrameworkStatus;
  evidenceRefs: string[];
  decisionId: string | null;
  assertedAsStrategy: boolean;
  decisionNote: string | null;
}

interface EffectiveRow {
  id: string;
  status: FrameworkStatus;
  evidenceRefs: string[];
  decisionId: string | null;
  assertedAsStrategy: boolean;
}

interface StoreLike {
  all?: () => OverlayRecord[];
  get?: (id: string) => OverlayRecord | undefined;
  decide?: (input: DecisionInput) => OverlayRecord;
  reset?: (seed: OverlayRecord[]) => void;
}

interface StoreModule {
  STRATEGY_FRAMEWORK_DECISIONS_KEY?: string;
  frameworkDecisionStore?: StoreLike;
  effectiveFrameworks?: () => EffectiveRow[];
}

interface SchemaModule {
  seedFrameworkDecisions?: () => OverlayRecord[];
}

/** Paylaşılan modül alanındaki depo — temizlik için hatırlanır. */
let sharedStore: StoreModule | null = null;

async function storeModule(): Promise<StoreModule> {
  const loader = SERVICE_MODULES[STORE_PATH];
  expect(
    typeof loader,
    'src/services/frameworkDecisionStore.ts yok — karar overlay deposu kurulmamış',
  ).toBe('function');
  const mod = (await loader!()) as StoreModule;
  expect(typeof mod.frameworkDecisionStore, 'frameworkDecisionStore dışa açılmalı').toBe('object');
  sharedStore = mod;
  return mod;
}

/** Taze modül alanından depo modülü — yokluğu okunabilir ihlal olarak durur. */
async function freshStoreModule(): Promise<StoreModule> {
  const loader = SERVICE_MODULES[STORE_PATH];
  expect(
    typeof loader,
    'src/services/frameworkDecisionStore.ts yok — karar overlay deposu kurulmamış',
  ).toBe('function');
  return (await loader!()) as StoreModule;
}

function api<K extends keyof StoreLike>(s: StoreLike, k: K): NonNullable<StoreLike[K]> {
  expect(typeof s[k], `frameworkDecisionStore.${String(k)} dışa açılmalı`).toBe('function');
  return s[k] as NonNullable<StoreLike[K]>;
}

/** Depo mutasyonları useSyncExternalStore aboneliklerini senkron bildirir. */
function mutate<T>(fn: () => T): T {
  let out!: T;
  act(() => {
    out = fn();
  });
  return out;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

async function renderChainPage() {
  const view = renderAt(PAGE_PATH);
  const h1 = await within(view.container).findByRole('heading', { level: 1 });
  expect(h1.textContent ?? '', 'Çerçeve Zinciri sayfası açılmıyor').toMatch(/Çerçeve Zinciri/i);
  return view;
}

function snapshotLocalStorage(): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const k = window.localStorage.key(i);
    if (k !== null) out.push([k, window.localStorage.getItem(k) as string]);
  }
  return out;
}

function restoreLocalStorage(entries: Array<[string, string]>): void {
  window.localStorage.clear();
  for (const [k, v] of entries) window.localStorage.setItem(k, v);
}

/**
 * Temizlik ASSERTION İÇERMEZ: paylaşılan depo varsa tohum durumuna döndürülür.
 * RED aşamasında modüller yokken temizlik sessizce atlanır — bu bir ürün
 * doğrulaması değil, testler arası izolasyondur.
 */
async function resetSharedOverlay(): Promise<void> {
  const seedLoader = SCHEMA_MODULES[SCHEMA_PATH];
  const store = sharedStore?.frameworkDecisionStore;
  if (!seedLoader || !store?.reset) return;
  const schema = (await seedLoader()) as SchemaModule;
  if (!schema.seedFrameworkDecisions) return;
  mutate(() => store.reset!(schema.seedFrameworkDecisions!()));
}

const CATALOG_IDS = Array.from({ length: 60 }, (_, i) => `fw_${i + 1}`);

/** Geçerli bir karar örneği — birden çok testte aynı bayt'lar kullanılır. */
const VALID_DECISION: DecisionInput = {
  frameworkId: 'fw_38',
  status: FrameworkStatus.DECIDED,
  evidenceRefs: ['GORUSME-2026-001'],
  decisionId: 'KARAR-2026-04',
  assertedAsStrategy: true,
  decisionNote: 'Arsa/arazi niş odağı ilk 20 gerçek görüşme kaydıyla doğrulandı.',
};

describe('W4-A. Karar overlay deposu — sözleşme ve atomiklik (paylaşılan alan)', () => {
  afterEach(async () => {
    cleanup();
    await resetSharedOverlay();
  });

  it('A1. overlay tohumu: katalog 60/sıra/kimlik değişmez, yük YALNIZ karar alanlarını taşır', async () => {
    const mod = await storeModule();
    expect(
      mod.STRATEGY_FRAMEWORK_DECISIONS_KEY,
      'depolama anahtarı sözleşmesi (arsam.strategyFrameworkDecisions.v1) dışa açılmalı',
    ).toBe(KEY);

    // Kanonik katalog dokunulmamış: 60 kayıt, kimlikler ve kaynak sırası aynen.
    expect(FRAMEWORKS.length).toBe(60);
    expect(FRAMEWORKS.map((f) => f.id)).toEqual(CATALOG_IDS);
    expect(FRAMEWORKS.map((f) => f.sourceSection)).toEqual(
      Array.from({ length: 60 }, (_, i) => i + 1),
    );

    const store = mod.frameworkDecisionStore!;
    const all = api(store, 'all')();
    expect(all.length, 'overlay 60 çerçevenin tamamı için tohumlanmalı').toBe(60);
    expect(all.map((r) => r.id), 'overlay sırası katalog sırasını izlemeli').toEqual(CATALOG_IDS);
    all.forEach((r, i) => {
      expect(r.status, `tohum durumu katalogla aynı olmalı: ${r.id}`).toBe(FRAMEWORKS[i].status);
    });

    // Kalıcı yük gerçekten yazılmış ve İKİNCİ KAYNAK yaratmıyor: katalog
    // alanları (name/sourceSection/stageKey…) localStorage kanonuna KOPYALANMAZ.
    const raw = window.localStorage.getItem(KEY);
    expect(raw, 'overlay tohumu kalıcı katmana yazılmalı').not.toBeNull();
    const parsed = JSON.parse(raw as string) as Array<Record<string, unknown>>;
    expect(parsed.length).toBe(60);
    for (const rec of parsed) {
      for (const banned of CATALOG_ONLY_FIELDS) {
        expect(
          banned in rec,
          `katalog alanı overlay yüküne kopyalanmış: ${String(rec.id)}.${banned}`,
        ).toBe(false);
      }
      for (const k of Object.keys(rec)) {
        expect(
          (OVERLAY_FIELDS as readonly string[]).includes(k),
          `sözleşme dışı overlay alanı: ${String(rec.id)}.${k}`,
        ).toBe(true);
      }
    }
  });

  it('A2. kanıtsız/karar kimliksiz DECIDED atomik reddedilir — depoya kısmi yazım yok', async () => {
    const mod = await storeModule();
    const store = mod.frameworkDecisionStore!;
    const decide = api(store, 'decide');
    const rawBefore = window.localStorage.getItem(KEY);
    const allBefore = api(store, 'all')();

    let thrown: unknown = null;
    try {
      mutate(() =>
        decide({
          frameworkId: 'fw_1',
          status: FrameworkStatus.DECIDED,
          evidenceRefs: [],
          decisionId: null,
          assertedAsStrategy: false,
          decisionNote: null,
        }),
      );
    } catch (err) {
      thrown = err;
    }
    expect(thrown, 'kanıtsız DECIDED kabul edildi — kanıt kapısı yok').toBeTruthy();
    const issues = (thrown as { issues?: string[] }).issues ?? [
      (thrown as Error).message ?? '',
    ];
    expect(issues.join(' | ')).toMatch(/kanıt/i);
    expect(issues.join(' | ')).toMatch(/karar kimliği/i);

    // ATOMİKLİK: ham bayt'lar ve koleksiyon birebir aynı kalır.
    expect(window.localStorage.getItem(KEY), 'geçersiz kayıt ham yükü değiştirdi').toBe(rawBefore);
    expect(api(store, 'all')()).toEqual(allBefore);
  });

  it('A3. assertedAsStrategy yalnız DECIDED + kanıt + decisionId ile true olabilir', async () => {
    const mod = await storeModule();
    const store = mod.frameworkDecisionStore!;
    const decide = api(store, 'decide');
    const rawBefore = window.localStorage.getItem(KEY);

    for (const status of [FrameworkStatus.OPTION, FrameworkStatus.HYPOTHESIS]) {
      let thrown: unknown = null;
      try {
        mutate(() =>
          decide({
            frameworkId: 'fw_26',
            status,
            evidenceRefs: ['KANIT-1'],
            decisionId: 'KARAR-9',
            assertedAsStrategy: true,
            decisionNote: null,
          }),
        );
      } catch (err) {
        thrown = err;
      }
      expect(thrown, `${status} durumunda strateji iddiası kabul edildi`).toBeTruthy();
      expect(window.localStorage.getItem(KEY)).toBe(rawBefore);
    }

    // Geçerli yol: DECIDED + kanıt + karar kimliği → iddia kalıcı olur.
    mutate(() => decide(VALID_DECISION));
    const saved = api(store, 'get')('fw_38');
    expect(saved).toBeTruthy();
    expect(saved!.status).toBe(FrameworkStatus.DECIDED);
    expect(saved!.assertedAsStrategy).toBe(true);
    expect(saved!.evidenceRefs).toEqual(['GORUSME-2026-001']);
    expect(saved!.decisionId).toBe('KARAR-2026-04');
    expect(saved!.provenance, 'kullanıcı kararı USER kaynaklı işaretlenmeli').toBe('USER');
    expect(window.localStorage.getItem(KEY) ?? '').toContain('KARAR-2026-04');
  });

  it('A4. elenmiş (REJECTED) çerçeve strateji olarak işaretlenemez', async () => {
    const mod = await storeModule();
    const store = mod.frameworkDecisionStore!;
    const decide = api(store, 'decide');
    const rawBefore = window.localStorage.getItem(KEY);

    let thrown: unknown = null;
    try {
      mutate(() =>
        decide({
          frameworkId: 'fw_36',
          status: FrameworkStatus.REJECTED,
          evidenceRefs: ['KANIT-1'],
          decisionId: 'KARAR-9',
          assertedAsStrategy: true,
          decisionNote: null,
        }),
      );
    } catch (err) {
      thrown = err;
    }
    expect(thrown, 'REJECTED + strateji iddiası kabul edildi').toBeTruthy();
    const issues = (thrown as { issues?: string[] }).issues ?? [(thrown as Error).message ?? ''];
    expect(issues.join(' | ')).toMatch(/elen/i);
    expect(window.localStorage.getItem(KEY)).toBe(rawBefore);

    // İddiasız eleme meşrudur: kullanıcı bir çerçeveyi gerekçeyle eleyebilir.
    mutate(() =>
      decide({
        frameworkId: 'fw_36',
        status: FrameworkStatus.REJECTED,
        evidenceRefs: [],
        decisionId: null,
        assertedAsStrategy: false,
        decisionNote: 'Lüks stratejisi arsa pazar yeri modeliyle uyumsuz.',
      }),
    );
    expect(api(store, 'get')('fw_36')!.status).toBe(FrameworkStatus.REJECTED);
  });

  it('A5. kanonik katalogda olmayan çerçeve kimliği reddedilir', async () => {
    const mod = await storeModule();
    const store = mod.frameworkDecisionStore!;
    const decide = api(store, 'decide');
    const rawBefore = window.localStorage.getItem(KEY);

    let thrown: unknown = null;
    try {
      mutate(() =>
        decide({
          frameworkId: 'fw_999',
          status: FrameworkStatus.OPTION,
          evidenceRefs: [],
          decisionId: null,
          assertedAsStrategy: false,
          decisionNote: null,
        }),
      );
    } catch (err) {
      thrown = err;
    }
    expect(thrown, 'katalog dışı kimlik kabul edildi').toBeTruthy();
    const issues = (thrown as { issues?: string[] }).issues ?? [(thrown as Error).message ?? ''];
    expect(issues.join(' | ')).toMatch(/bulunamadı/i);
    expect(window.localStorage.getItem(KEY)).toBe(rawBefore);
  });
});

describe('W4-B. Çerçeve Zinciri sayfası — canlı liste ve erişilebilir karar formu', () => {
  afterEach(async () => {
    cleanup();
    await resetSharedOverlay();
  });

  it('B1. yönetim formu gerçek etiketli ve klavye erişilebilir alanlar taşır', async () => {
    await renderChainPage();
    expect(
      await screen.findByRole('heading', { level: 2, name: /Karar yönetimi/i }),
      'sayfada karar yönetimi bölümü yok',
    ).toBeTruthy();

    const fw = screen.getByLabelText<HTMLSelectElement>(/^Çerçeve$/i);
    expect(fw.tagName).toBe('SELECT');
    // Yer tutucu + 60 kanonik çerçeve — katalog eksiksiz sunulmalı.
    expect(fw.querySelectorAll('option').length).toBe(61);

    const status = screen.getByLabelText<HTMLSelectElement>(/^Durum$/i);
    const statusLabels = Array.from(status.querySelectorAll('option')).map(
      (o) => o.textContent ?? '',
    );
    for (const label of Object.values(FRAMEWORK_STATUS_LABELS)) {
      expect(statusLabels, `durum seçeneği eksik: ${label}`).toContain(label);
    }

    expect(screen.getByLabelText(/Kanıt referansları/i).tagName).toBe('TEXTAREA');
    expect(screen.getByLabelText(/Karar kimliği/i).tagName).toBe('INPUT');
    const asserted = screen.getByLabelText<HTMLInputElement>(/ARSAM stratejisi iddiası/i);
    expect(asserted.type).toBe('checkbox');
    expect(screen.getByLabelText(/Karar notu/i).tagName).toBe('TEXTAREA');
    expect(screen.getByRole('button', { name: /Kararı kaydet/i })).toBeTruthy();
  });

  it('B2. geçersiz form Türkçe ALAN BAZLI hata özetiyle reddedilir; liste/KPI/depo değişmez', async () => {
    const user = userEvent.setup();
    await renderChainPage();
    const rawBefore = window.localStorage.getItem(KEY);

    await user.selectOptions(screen.getByLabelText(/^Çerçeve$/i), 'fw_1');
    await user.selectOptions(screen.getByLabelText(/^Durum$/i), FrameworkStatus.DECIDED);
    await user.click(screen.getByRole('button', { name: /Kararı kaydet/i }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent ?? '').toMatch(/Kanıt referansları:/);
    expect(alert.textContent ?? '').toMatch(/Karar kimliği:/);

    // İyimser satır YOK: karar sayacı ve kalıcı yük olduğu gibi durur.
    expect(screen.getByRole('group', { name: 'Karar verilmiş: 0' })).toBeTruthy();
    expect(window.localStorage.getItem(KEY)).toBe(rawBefore);
  });

  it('B3. geçerli karar: kayıt duyurulur, KPI/durum rozeti/kanıt hücresi ANINDA güncellenir', async () => {
    const user = userEvent.setup();
    await renderChainPage();
    expect(screen.getByRole('group', { name: 'Karar verilmiş: 0' })).toBeTruthy();

    await user.selectOptions(screen.getByLabelText(/^Çerçeve$/i), 'fw_38');
    await user.selectOptions(screen.getByLabelText(/^Durum$/i), FrameworkStatus.DECIDED);
    await user.clear(screen.getByLabelText(/Kanıt referansları/i));
    await user.type(screen.getByLabelText(/Kanıt referansları/i), 'GORUSME-2026-001');
    await user.type(screen.getByLabelText(/Karar kimliği/i), 'KARAR-2026-04');
    await user.click(screen.getByLabelText(/ARSAM stratejisi iddiası/i));
    await user.type(screen.getByLabelText(/Karar notu/i), 'Niş odak görüşme kayıtlarıyla doğrulandı.');
    await user.click(screen.getByRole('button', { name: /Kararı kaydet/i }));

    // Uygulama kabuğunun kalıcı "Veri durumu" bölgesi de role=status taşır;
    // duyuru, İÇERİĞİYLE bulunur ve bir status bölgesinde yaşamak zorundadır.
    const announcement = await screen.findByText(/kaydedildi/i);
    expect(
      announcement.closest('[role="status"]'),
      'kayıt duyurusu erişilebilir status bölgesinde yapılmalı',
    ).toBeTruthy();

    // Rapor CANLI listeyi okur: sayaç, kanıt/karar hücresi ve ihlal kutusu.
    // Kanıt metni formda da yaşadığı için hücre, kanıt+karar BİRLEŞİMİYLE bulunur.
    expect(screen.getByRole('group', { name: 'Karar verilmiş: 1' })).toBeTruthy();
    const cell = screen.getByText(/GORUSME-2026-001 KARAR-2026-04/);
    expect(cell.tagName, 'kanıt/karar bilgisi tablo hücresinde görünmeli').toBe('TD');
    expect(
      screen.queryByText(/Zincir ihlali/i),
      'geçerli karar ihlal üretmemeli',
    ).toBeNull();

    // Kalıcı katmanda da aynı karar durur — görsel yanılsama değil.
    expect(window.localStorage.getItem(KEY) ?? '').toContain('KARAR-2026-04');
  });

  it('B4. karar remount sonrası rapor ekranında görünmeye devam eder', async () => {
    const mod = await storeModule();
    const decide = api(mod.frameworkDecisionStore!, 'decide');
    mutate(() => decide(VALID_DECISION));

    const first = await renderChainPage();
    expect(screen.getByRole('group', { name: 'Karar verilmiş: 1' })).toBeTruthy();
    first.unmount();

    await renderChainPage();
    expect(
      screen.getByRole('group', { name: 'Karar verilmiş: 1' }),
      'remount kararı kaybetti',
    ).toBeTruthy();
    expect(screen.getByText(/KARAR-2026-04/)).toBeTruthy();
  });
});

describe('W4-C. Kalıcılık ve fail-closed — TAZE modül alanı', () => {
  let baseline: Array<[string, string]> = [];

  /**
   * Üretim sırası birebir: taze runtime → hazırlık → (isteğe bağlı ham yük) →
   * ÇEKİRDEK store değerlendirmesi. Overlay katmanı çekirdek değerlendirmede
   * kaydolmalıdır; gezinmeye bağlı kayıt, hiç ziyaret edilmeyen sayfanın
   * engelini sonsuza dek gizlerdi.
   */
  async function bootFresh(opts: {
    ready: boolean;
    keepStorage?: boolean;
    prepare?: () => void;
  }) {
    vi.resetModules();
    if (!opts.keepStorage) window.localStorage.clear();
    const runtime = await import('../services/runtimeReadiness');
    if (opts.ready) runtime.declareTestRuntimeReady();
    opts.prepare?.();
    await import('../services/store');
    return runtime;
  }

  beforeAll(() => {
    baseline = snapshotLocalStorage();
  });

  afterEach(() => {
    cleanup();
    restoreLocalStorage(baseline);
  });

  afterAll(async () => {
    vi.resetModules();
    restoreLocalStorage(baseline);
    const runtime = await import('../services/runtimeReadiness');
    runtime.declareTestRuntimeReady();
  });

  it('C1. HAZIR açılışta overlay tohumu ÇEKİRDEK store değerlendirmesiyle bir kez yazılır', async () => {
    await bootFresh({ ready: true });
    const raw = window.localStorage.getItem(KEY);
    expect(raw, 'çekirdek değerlendirme overlay tohumunu yazmalı').not.toBeNull();
    const parsed = JSON.parse(raw as string) as Array<{ id: string }>;
    expect(parsed.length).toBe(60);
    expect(new Set(parsed.map((r) => r.id)).size).toBe(60);
  });

  it('C2. hazırlık belirlenmemişken overlay tohumu yazılmaz', async () => {
    const runtime = await bootFresh({ ready: false });
    expect(runtime.getRuntimeReadiness().status).toBe('uninitialized');
    expect(
      window.localStorage.getItem(KEY),
      'başlatılmamış çalışma zamanında tohum yazılmamalı',
    ).toBeNull();
  });

  it('C3. geçerli karar taze modül alanında da kalıcıdır (gerçek persist yolu)', async () => {
    await bootFresh({ ready: true });
    const store1 = await freshStoreModule();
    api(store1.frameworkDecisionStore!, 'decide')(VALID_DECISION);
    expect(window.localStorage.getItem(KEY) ?? '').toContain('KARAR-2026-04');

    // İkinci "oturum": modül alanı sıfırlanır, ham bayt'lar korunur.
    await bootFresh({ ready: true, keepStorage: true });
    const store2 = await freshStoreModule();
    const effective = store2.effectiveFrameworks;
    expect(typeof effective, 'effectiveFrameworks dışa açılmalı').toBe('function');
    const fw38 = effective!().find((f) => f.id === 'fw_38');
    expect(fw38, 'birleşik listede fw_38 yok').toBeTruthy();
    expect(fw38!.status).toBe(FrameworkStatus.DECIDED);
    expect(fw38!.evidenceRefs).toEqual(['GORUSME-2026-001']);
    expect(fw38!.decisionId).toBe('KARAR-2026-04');
    expect(fw38!.assertedAsStrategy).toBe(true);
  });

  it('C4. bozuk yük fail-closed: katman engellenir, ham bayt korunur, yazma tipli hatayla reddedilir', async () => {
    const CORRUPT = '{"strategy": "bozuk';
    const runtime = await bootFresh({
      ready: true,
      prepare: () => window.localStorage.setItem(KEY, CORRUPT),
    });

    const readiness = runtime.getRuntimeReadiness();
    expect(readiness.status, 'okunamayan overlay yükü küresel engel doğurmalı').toBe('blocked');
    const layer = readiness.blockages.find((b) => b.layer === 'frameworkDecisions');
    expect(layer, 'frameworkDecisions katmanı küresel hazırlığa bağlanmamış').toBeTruthy();
    expect(layer!.reason).toBe('corrupt-payload');

    // Ham bayt'lar birebir yerinde; sessiz onarım/ezme yok.
    expect(window.localStorage.getItem(KEY)).toBe(CORRUPT);

    // Bozuk yük GÜVENİLİR VERİ GİBİ sunulmaz ve mutasyon programatik reddedilir.
    const store = await freshStoreModule();
    expect(api(store.frameworkDecisionStore!, 'all')()).toEqual([]);
    let thrown: unknown = null;
    try {
      api(store.frameworkDecisionStore!, 'decide')(VALID_DECISION);
    } catch (err) {
      thrown = err;
    }
    expect(thrown, 'engelli katmanda yazma sessizce geçti').toBeTruthy();

    // Küresel fail-closed: diğer ad alanlarına da tohum sızmaz.
    expect(window.localStorage.getItem('arsam.items.v1')).toBeNull();
    expect(window.localStorage.getItem('arsam.smartGoals.v1')).toBeNull();
  });

  it('C5. bozuk yük kullanıcıya GÖRÜNÜR Türkçe koruma ekranı üretir', async () => {
    await bootFresh({
      ready: true,
      prepare: () => window.localStorage.setItem(KEY, '[{"id": bozuk]'),
    });

    const { App: FreshApp } = await import('../app/App');
    render(
      <MemoryRouter initialEntries={[PAGE_PATH]}>
        <FreshApp />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/Koruma modu/i)).toBeTruthy();
    expect(
      screen.getByText(/Stratejik çerçeve kararları veri katmanı/i),
      'engelin HANGİ katmandan doğduğu kullanıcıya söylenmeli',
    ).toBeTruthy();
  });

  it('C6. kural ihlalli DIŞ yük temiz strateji gibi sunulmaz: ihlal raporda ve model kontrolünde görünür', async () => {
    // Yapısal olarak GEÇERLİ ama iş kuralını çiğneyen dış müdahale: fw_1
    // kanıtsız/karar kimliksiz DECIDED + strateji iddiası taşıyor.
    const stamp = '2026-08-10T00:00:00.000Z';
    const tampered = FRAMEWORKS.map((f) => ({
      id: f.id,
      status: f.id === 'fw_1' ? FrameworkStatus.DECIDED : f.status,
      evidenceRefs: [] as string[],
      decisionId: null,
      assertedAsStrategy: f.id === 'fw_1',
      decisionNote: null,
      provenance: 'SEED',
      createdAt: stamp,
      updatedAt: stamp,
    }));

    const runtime = await bootFresh({
      ready: true,
      prepare: () => window.localStorage.setItem(KEY, JSON.stringify(tampered)),
    });
    // Yapısal bozukluk YOK: uygulama kapanmaz, ihlal görünür kılınır.
    expect(runtime.getRuntimeReadiness().status).toBe('ready');

    const store = await freshStoreModule();
    expect(typeof store.effectiveFrameworks, 'effectiveFrameworks dışa açılmalı').toBe('function');
    const effective = store.effectiveFrameworks!();
    const violations = frameworkViolations(
      effective as unknown as Parameters<typeof frameworkViolations>[0],
    );
    expect(violations.length, 'canlı listedeki ihlal denetime yansımıyor').toBeGreaterThan(0);

    // Model kontrolü CANLI birleşik listeyi okur — statik tohumu değil.
    const checks = await import('../services/modelCheckService');
    const fwCheck = checks.runModelChecks().find((c) => c.id === 'chk_framework_evidence');
    expect(fwCheck, 'chk_framework_evidence kontrolü kayıp').toBeTruthy();
    expect(fwCheck!.status, 'ihlalli canlı veriye rağmen kontrol geçti').toBe('FAIL');

    // Aynı ihlal Çerçeve Zinciri raporunda da kullanıcıya görünür.
    const lazy = await import('../routes/lazyPages');
    await lazy.preloadAllPages();
    const { App: FreshApp } = await import('../app/App');
    render(
      <MemoryRouter initialEntries={[PAGE_PATH]}>
        <FreshApp />
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { level: 1 });
    expect(await screen.findByText(/Zincir ihlali/i)).toBeTruthy();
  });

  /**
   * C7-C9 — KATALOG KİMLİK EVRENİ sözleşmesi.
   *
   * C6 alan bazında geçerli VE katalogla tam örtüşen bir yükün "bozuk" sayılmaması
   * gerektiğini ölçer. Aşağıdaki üç vaka bunun KARŞI tarafıdır: her kayıt tek tek
   * geçerlidir, ama KOLEKSİYON kanonik 60 kimlikli evreni artık temsil etmez.
   * Böyle bir yük "kısmen doğru veri" değildir — hangi çerçevenin kararı olduğu
   * belirsizdir. Sessizce kabul edilirse panel eksik/uyumsuz overlay'i kullanıcının
   * gerçek kararıymış gibi gösterir. Sözleşme: fail-closed.
   *
   * Ölçülen gerçek davranış yolu (kaynak metni değil): dışarıdan yazılmış HAM
   * localStorage bayt'ları → taze runtime + çekirdek store boot'u → küresel
   * hazırlık → depo okuma yüzeyi → yazma kapısı.
   */
  const IDENTITY_STAMP = '2026-08-10T00:00:00.000Z';
  /** Yükte iz bırakan karar kimliği: sızarsa effective listede YAKALANIR. */
  const LEAK_MARKER = 'KARAR-SIZINTI-1';

  function overlayRecord(id: string, status: FrameworkStatus): OverlayRecord {
    return {
      id,
      status,
      evidenceRefs: [],
      decisionId: null,
      assertedAsStrategy: false,
      decisionNote: null,
      provenance: 'SEED',
      createdAt: IDENTITY_STAMP,
      updatedAt: IDENTITY_STAMP,
    };
  }

  /** Katalogdan türetilmiş, ALAN BAZINDA tümüyle geçerli 60'lık taban yük. */
  function baseOverlay(): OverlayRecord[] {
    return FRAMEWORKS.map((f) => overlayRecord(f.id, f.status));
  }

  /** İlk kayda ayırt edici bir karar iz'i basar — sızıntı kanıtlanabilir olsun. */
  function withLeakMarker(records: OverlayRecord[]): OverlayRecord[] {
    const out = records.map((r) => ({ ...r }));
    out[0] = {
      ...out[0],
      status: FrameworkStatus.DECIDED,
      evidenceRefs: ['KANIT-SIZINTI-1'],
      decisionId: LEAK_MARKER,
    };
    return out;
  }

  /**
   * Tek ölçüm gövdesi: üç vaka aynı fail-closed sözleşmesini paylaşır, yalnız
   * yük şekli değişir. Her assertion gözlemlenen davranışa bakar.
   */
  async function expectCatalogIdentityFailClosed(
    records: OverlayRecord[],
    label: string,
  ): Promise<void> {
    const rawPayload = JSON.stringify(withLeakMarker(records), null, 2);
    const runtime = await bootFresh({
      ready: true,
      prepare: () => window.localStorage.setItem(KEY, rawPayload),
    });

    // 1) Küresel hazırlık fail-closed: katman engeli 'corrupt-payload'.
    const readiness = runtime.getRuntimeReadiness();
    expect(
      readiness.status,
      `${label}: kanonik kimlik evrenini temsil etmeyen yük hazır sayıldı`,
    ).toBe('blocked');
    const layer = readiness.blockages.find((b) => b.layer === 'frameworkDecisions');
    expect(layer, `${label}: engel frameworkDecisions katmanından doğmadı`).toBeTruthy();
    expect(layer!.reason, `${label}: engel sebebi corrupt-payload olmalı`).toBe('corrupt-payload');

    // 2) Kullanıcının ham bayt'ları AYNEN korunur: sessiz tohum/ezme yok.
    expect(
      window.localStorage.getItem(KEY),
      `${label}: ham localStorage yükü değiştirildi`,
    ).toBe(rawPayload);

    // 3) Yük kısmi/uyumlu veri gibi SUNULMAZ: ne depo listesinde ne de birleşik
    //    listede sızıntı görünür; effective satırlar katalog+SEED'e düşer.
    const store = await freshStoreModule();
    expect(
      api(store.frameworkDecisionStore!, 'all')(),
      `${label}: bozuk yük depo listesinde güvenilir veri gibi sunuldu`,
    ).toEqual([]);
    const effective = store.effectiveFrameworks!();
    expect(effective.length, `${label}: birleşik liste 60 satır olmalı`).toBe(60);
    expect(
      effective.some((r) => r.decisionId === LEAK_MARKER),
      `${label}: reddedilen yükün kararı birleşik listeye sızdı`,
    ).toBe(false);

    // 4) Yazma kapısı AÇILMAZ: mutasyon tipli hatayla reddedilir.
    let thrown: unknown = null;
    try {
      api(store.frameworkDecisionStore!, 'decide')(VALID_DECISION);
    } catch (err) {
      thrown = err;
    }
    expect(thrown, `${label}: engelli katmanda yazma sessizce geçti`).toBeTruthy();

    // 5) Küresel fail-closed: komşu ad alanlarına tohum sızmaz.
    expect(
      window.localStorage.getItem('arsam.items.v1'),
      `${label}: engelli açılışta komşu katman tohumlandı`,
    ).toBeNull();
  }

  it('C7. EKSİK katalog: 60 kanonik kimlikten biri yok — fail-closed, ham yük korunur', async () => {
    const records = baseOverlay().filter((r) => r.id !== 'fw_17');
    expect(records.length, 'vaka kurulumu: yük 59 kayıt olmalı').toBe(59);
    await expectCatalogIdentityFailClosed(records, 'C7 eksik katalog');
  });

  it('C8. DUPLICATE + MISSING: uzunluk 60 ama bir kimlik iki kez, biri hiç yok', async () => {
    const records = baseOverlay().filter((r) => r.id !== 'fw_44');
    records.push(overlayRecord('fw_3', FrameworkStatus.OPTION));
    expect(records.length, 'vaka kurulumu: yük yine 60 kayıt olmalı').toBe(60);
    expect(new Set(records.map((r) => r.id)).size, 'vaka kurulumu: 59 benzersiz kimlik').toBe(59);
    expect(records.some((r) => r.id === 'fw_44'), 'vaka kurulumu: fw_44 eksik olmalı').toBe(false);
    await expectCatalogIdentityFailClosed(records, 'C8 duplicate+missing');
  });

  it('C9. UNKNOWN kimlik: uzunluk 60 ama bir kayıt katalogda olmayan kimlik taşıyor', async () => {
    const records = baseOverlay().map((r) =>
      r.id === 'fw_52' ? overlayRecord('fw_61', FrameworkStatus.OPTION) : r,
    );
    expect(records.length, 'vaka kurulumu: yük 60 kayıt olmalı').toBe(60);
    expect(new Set(records.map((r) => r.id)).size, 'vaka kurulumu: 60 benzersiz kimlik').toBe(60);
    expect(
      records.some((r) => r.id === 'fw_61'),
      'vaka kurulumu: katalog dışı kimlik yükte olmalı',
    ).toBe(true);
    await expectCatalogIdentityFailClosed(records, 'C9 unknown kimlik');
  });
});
