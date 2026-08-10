import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { AdminLayout } from '../layouts/AdminLayout';
import { itemsStore, decisionsStore } from '../services/store';
import { runStorageMigration } from '../services/migration';

/**
 * Küresel çalışma zamanı hazırlığı sözleşmesi (P2).
 *
 * Testler henüz var olmayan bir modülü STATİK import etmez; hizmet modülleri
 * tembel `import.meta.glob` üzerinden aranır. Böylece RED, "modül bulunamadı"
 * gürültüsü yerine anlamlı bir sözleşme ihlali olarak okunur.
 */
const SERVICE_MODULES = import.meta.glob('../services/*.ts');
const RUNTIME_PATH = '../services/runtimeReadiness.ts';

type Blockage = {
  layer?: string;
  layerLabel?: string;
  reason?: string;
  detail?: string;
  stage?: string;
};
type Readiness = {
  status?: string;
  blockages?: Blockage[];
  migration?: unknown;
};
type RuntimeApi = {
  bootstrapAndLoad?: (
    storage: unknown,
    load: (readiness: Readiness) => unknown,
  ) => Promise<Readiness>;
  getRuntimeReadiness?: () => Readiness;
  setMigrationOutcome?: (outcome: unknown) => void;
  resetRuntimeReadiness?: () => void;
  declareTestRuntimeReady?: () => void;
  registerRepositoryReadiness?: (layer: string, read: () => unknown) => () => void;
  getRepositoryReadinessSnapshot?: () => Record<string, { status?: string } | null>;
};

async function runtime(): Promise<RuntimeApi> {
  const loader = SERVICE_MODULES[RUNTIME_PATH];
  expect(
    typeof loader,
    'src/services/runtimeReadiness.ts yok — küresel çalışma zamanı hazırlığı yayımlanmıyor',
  ).toBe('function');
  return (await loader!()) as RuntimeApi;
}

function api<K extends keyof RuntimeApi>(mod: RuntimeApi, k: K): NonNullable<RuntimeApi[K]> {
  expect(typeof mod[k], `runtimeReadiness.${String(k)} dışa açılmalı`).toBe('function');
  return mod[k] as NonNullable<RuntimeApi[K]>;
}

/** Finans varsayımı deposu — GERÇEK kaynak; taklit reader kullanılmaz. */
const ASSUMPTION_PATH = '../services/assumptionStore.ts';
const ASSUMPTIONS_KEY = 'arsam.finance.assumptions.v1';

type AssumptionApi = { refreshAssumptions?: () => void };

async function assumptionStore(): Promise<AssumptionApi> {
  const loader = SERVICE_MODULES[ASSUMPTION_PATH];
  expect(typeof loader, 'src/services/assumptionStore.ts yok').toBe('function');
  return (await loader!()) as AssumptionApi;
}

/** Yazma/okuma reddedilebilen depo taklidi; çağrı sırası gözlemlenebilir. */
class FakeStorage {
  private m = new Map<string, string>();
  private setCalls = new Map<string, number>();
  /** anahtar → bu (1-tabanlı) çağrıdan itibaren setItem reddedilir */
  failSetFrom: Record<string, number> = {};
  readonly ops: string[] = [];
  constructor(init: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(init)) this.m.set(k, v);
  }
  getItem(k: string): string | null {
    this.ops.push(`get:${k}`);
    return this.m.has(k) ? (this.m.get(k) as string) : null;
  }
  setItem(k: string, v: string): void {
    const n = (this.setCalls.get(k) ?? 0) + 1;
    this.setCalls.set(k, n);
    this.ops.push(`set:${k}`);
    const from = this.failSetFrom[k];
    if (from !== undefined && n >= from) throw new Error(`yazma reddedildi: ${k}`);
    this.m.set(k, v);
  }
  removeItem(k: string): void {
    this.ops.push(`remove:${k}`);
    this.m.delete(k);
  }
}

const ITEMS_RAW = '[\n  {\n    "checked": true,\n    "id": "x1"\n  }\n]';
const DECISIONS_RAW = '[\n  { "finalDecision": "onay", "id": "d1" }\n]';

/**
 * Aşağıdaki üç sonuç GERÇEK `runStorageMigration` yolundan üretilir — elle
 * uydurulmuş nesne yoktur. Arayüzün üçünü birbirinden ayırması gerekir.
 */

/** rollback: not-needed — hiçbir yazma başlamadan bozuk kaynakta durur. */
function notNeededOutcome(): unknown {
  const s = new FakeStorage({
    'arsam.items.v1': '{bozuk',
    'arsam.decisions.v1': DECISIONS_RAW,
    'arsam.storageVersion': '1',
  });
  return runStorageMigration(s as unknown as Storage);
}

/** rollback: restored — ilk anahtar yazıldı, ikincisi kırıldı, geri alma başarılı. */
function restoredOutcome(): unknown {
  const s = new FakeStorage({
    'arsam.items.v1': ITEMS_RAW,
    'arsam.decisions.v1': DECISIONS_RAW,
    'arsam.storageVersion': '1',
  });
  s.failSetFrom['arsam.decisions.v1'] = 1;
  return runStorageMigration(s as unknown as Storage);
}

/** rollback: failed — geri almanın kendisi de kırıldı; bütünlük doğrulanmadı. */
function rollbackFailedOutcome(): unknown {
  const s = new FakeStorage({
    'arsam.items.v1': ITEMS_RAW,
    'arsam.decisions.v1': DECISIONS_RAW,
    'arsam.storageVersion': '1',
  });
  s.failSetFrom['arsam.decisions.v1'] = 1;
  s.failSetFrom['arsam.items.v1'] = 2;
  return runStorageMigration(s as unknown as Storage);
}

/** Geriye dönük ad — bozuk kaynak (not-needed) engeli. */
const blockedMigrationOutcome = notNeededOutcome;

function thrown(fn: () => unknown): Error | null {
  try {
    fn();
    return null;
  } catch (e) {
    return e as Error;
  }
}

const norm = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

/** Ürün kapsam uyarısı — HER hazırlık durumunda birebir korunmalıdır. */
const PLANE_WARNING =
  'Bu bir frontend kontrol düzlemidir. Gerçek sunucu tarafı kimlik doğrulama, ' +
  'RBAC yetkilendirme ve değiştirilemez (immutable) denetim kaydı devreye alınana kadar ' +
  'buradaki onay, ödeme ve denetim akışları bir simülasyondur; hukuki veya mali ' +
  'kanıt değeri taşımaz. Proxy ve tahmin değerleri gerçekleşen veri değildir.';

const CONTENT_MARKER = 'ICERIK-MARKER';
const CRUD_LABEL = 'Yeni kayıt oluştur';

function renderLayout() {
  return render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <Routes>
        <Route element={<AdminLayout />}>
          <Route
            path="/dashboard"
            element={
              <div>
                <span>{CONTENT_MARKER}</span>
                <button type="button">{CRUD_LABEL}</button>
              </div>
            }
          />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(async () => {
  cleanup();
  const mod = SERVICE_MODULES[RUNTIME_PATH] ? await runtime() : null;
  mod?.declareTestRuntimeReady?.();
});

describe('Başlangıç sırası — önce taşıma, sonra uygulama modülleri', () => {
  it('R1. loader yalnızca taşıma hazırlığı belirlendikten SONRA çağrılır', async () => {
    const mod = await runtime();
    const bootstrap = api(mod, 'bootstrapAndLoad');
    const s = new FakeStorage({
      'arsam.items.v1': JSON.stringify([{ id: 'x1', checked: true }]),
      'arsam.decisions.v1': '[]',
      'arsam.storageVersion': '1',
    });

    let versionAtLoad: string | null = null;
    let readinessAtLoad: Readiness | null = null;
    let loadCalls = 0;
    const opsAtLoad: string[] = [];

    const readiness = await bootstrap(s as unknown as Storage, (r) => {
      loadCalls += 1;
      readinessAtLoad = r;
      opsAtLoad.push(...s.ops);
      versionAtLoad = s.getItem('arsam.storageVersion');
    });

    expect(loadCalls, 'loader tam bir kez çağrılmalı').toBe(1);
    expect(versionAtLoad, 'loader çağrıldığında sürüm çoktan güncel olmalı').toBe('3');
    expect(
      opsAtLoad.includes('set:arsam.storageVersion'),
      'loader’dan ÖNCE sürüm yazması tamamlanmış olmalı',
    ).toBe(true);
    expect((readinessAtLoad as Readiness | null)?.status).toBe('ready');
    expect(readiness.status).toBe('ready');
  });

  it('R2. loader zaten güncel depoda da çağrılır ve hazırlık "ready" olur', async () => {
    const mod = await runtime();
    const bootstrap = api(mod, 'bootstrapAndLoad');
    const s = new FakeStorage({
      'arsam.items.v1': '[]',
      'arsam.decisions.v1': '[]',
      'arsam.storageVersion': '3',
    });

    let called = 0;
    const readiness = await bootstrap(s as unknown as Storage, () => {
      called += 1;
    });
    expect(called).toBe(1);
    expect(readiness.status).toBe('ready');
  });

  it('R3. taşıma engellendiğinde de loader çağrılır ve hazırlık "blocked" olur', async () => {
    const mod = await runtime();
    const bootstrap = api(mod, 'bootstrapAndLoad');
    const s = new FakeStorage({
      'arsam.items.v1': '{bozuk',
      'arsam.decisions.v1': '[]',
      'arsam.storageVersion': '1',
    });

    let seen: Readiness | null = null;
    const readiness = await bootstrap(s as unknown as Storage, (r) => {
      seen = r;
    });

    expect(seen, 'engel durumunda da loader çağrılmalı').not.toBeNull();
    expect((seen as Readiness | null)?.status).toBe('blocked');
    expect(readiness.status).toBe('blocked');
    expect(s.getItem('arsam.storageVersion'), 'engelde sürüm ilerlememeli').toBe('1');
  });

  it('R19. bootstrapAndLoad dönen hazırlığı loader SONRASI yeniden hesaplar', async () => {
    const mod = await runtime();
    const bootstrap = api(mod, 'bootstrapAndLoad');
    const register = api(mod, 'registerRepositoryReadiness');
    const s = new FakeStorage({
      'arsam.items.v1': '[]',
      'arsam.decisions.v1': '[]',
      'arsam.storageVersion': '1',
    });

    const restores: Array<() => void> = [];
    let readinessAtLoad: Readiness | null = null;
    let versionAtLoad: string | null = null;

    const returned = await bootstrap(s as unknown as Storage, (r) => {
      readinessAtLoad = r;
      versionAtLoad = s.getItem('arsam.storageVersion');
      // Uygulama modülleri değerlendirilirken bir repository engelli çıkıyor.
      restores.push(
        register('items', () => ({
          status: 'blocked',
          reason: 'corrupt-payload',
          quarantineKey: 'arsam.items.v1.quarantine',
          quarantine: { status: 'not-attempted' },
          salvageable: [],
        })),
      );
    });

    try {
      // Sıra bozulmaz: loader yine taşıma hazırlığı belirlendikten SONRA çalışır.
      expect(versionAtLoad, 'loader çağrıldığında sürüm güncel olmalı').toBe('3');
      expect((readinessAtLoad as Readiness | null)?.status).toBe('ready');

      // Ama dönen değer bayat olamaz: yükleme sırasında doğan engel görünmeli.
      expect(returned.status, 'dönen hazırlık loader sonrası yeniden hesaplanmalı').toBe('blocked');
      const layers = (returned.blockages ?? []).map((b) => b.layer);
      expect(layers, 'engelli repository katmanı dönen değerde görünmeli').toContain('items');
      expect((returned.blockages ?? []).find((b) => b.layer === 'items')?.reason).toBe(
        'corrupt-payload',
      );
    } finally {
      restores.forEach((r) => r());
    }
  });

  it('R4. main.tsx App’i statik import ETMEZ — store erken değerlendirilmez', () => {
    const src = readFileSync('src/main.tsx', 'utf8');
    expect(
      /^\s*import\s[^;]*from\s+['"][^'"]*app\/App['"]/m.test(src),
      'main.tsx App’i statik import ediyor — store taşımadan önce değerlendirilir',
    ).toBe(false);
    expect(src, 'App yalnızca hazırlık belirlendikten sonra dinamik yüklenmeli').toMatch(
      /import\(\s*['"][^'"]*app\/App['"]\s*\)/,
    );
    expect(src, 'başlangıç açık bir bootstrap adımından geçmeli').toMatch(/bootstrapAndLoad/);
  });

  it('R5. loader, App/store modülleri değerlendirilmeden ÖNCE çalışır', async () => {
    const mod = await runtime();
    const bootstrap = api(mod, 'bootstrapAndLoad');
    const s = new FakeStorage({
      'arsam.items.v1': '[]',
      'arsam.decisions.v1': '[]',
      'arsam.storageVersion': '1',
    });

    const order: string[] = [];
    await bootstrap(s as unknown as Storage, async () => {
      order.push('loader');
      await import('../app/App');
      order.push('app-modulu');
    });
    expect(order).toEqual(['loader', 'app-modulu']);
  });
});

describe('Küresel hazırlık, taşıma + iki repository durumunu birleştirir', () => {
  it('R6. eski anlık görüntü yüzeyi ÜÇ katman olarak geriye dönük uyumlu kalır', async () => {
    const mod = await runtime();
    const snapshot = api(mod, 'getRepositoryReadinessSnapshot')();
    // P3: SMART hedefler kendi kalıcı ad alanında yaşar; hazırlığı da küresel
    // hazırlığın okuduğu GERÇEK kaynaklardan biri olmalıdır.
    //
    // P4A UYUMLULUK SÖZLEŞMESİ: `getRepositoryReadinessSnapshot()` YAYIMLANMIŞ
    // bir yüzeydir ve mevcut çağıranlar tam olarak bu üç anahtarı sayar. Yeni
    // katmanlar bu numaralandırmayı GENİŞLETEREK eklenmez; küresel hazırlığa
    // (getRuntimeReadiness) eklenir. financeAssumptions katmanının gerçekten
    // kayıtlı ve gözlemlenebilir olduğu R21/R22/R23'te kanıtlanır.
    expect(
      Object.keys(snapshot).sort(),
      'eski üç katmanlı anlık görüntü yüzeyi genişletilmemeli',
    ).toEqual(['decisions', 'items', 'smartGoals']);
    expect(snapshot.items?.status).toBe('ready');
    expect(snapshot.decisions?.status).toBe('ready');
    expect(snapshot.smartGoals?.status).toBe('ready');
  });

  it('R7. repository engeli küresel hazırlığı engeller', async () => {
    const mod = await runtime();
    api(mod, 'declareTestRuntimeReady')();
    const restore = api(mod, 'registerRepositoryReadiness')('items', () => ({
      status: 'blocked',
      reason: 'corrupt-payload',
      quarantineKey: 'arsam.items.v1.quarantine',
      quarantine: { status: 'not-attempted' },
      salvageable: [],
    }));
    try {
      const r = api(mod, 'getRuntimeReadiness')();
      expect(r.status).toBe('blocked');
      expect((r.blockages ?? []).map((b) => b.layer)).toContain('items');
      expect((r.blockages ?? [])[0]?.reason).toBeTruthy();
    } finally {
      restore();
    }
  });

  it('R20. smartGoals katmanının engeli de küresel hazırlığı engeller', async () => {
    const mod = await runtime();
    api(mod, 'declareTestRuntimeReady')();
    const restore = api(mod, 'registerRepositoryReadiness')('smartGoals', () => ({
      status: 'blocked',
      reason: 'corrupt-payload',
      quarantineKey: 'arsam.smartGoals.v1.quarantine',
      quarantine: { status: 'not-attempted' },
      salvageable: [],
    }));
    try {
      const r = api(mod, 'getRuntimeReadiness')();
      expect(r.status, 'SMART hedef katmanının engeli küresel hazırlığa yansımıyor').toBe('blocked');
      const smart = (r.blockages ?? []).find((b) => b.layer === 'smartGoals');
      expect(smart, 'smartGoals engeli görünür bir katman olarak listelenmiyor').toBeTruthy();
      expect((smart?.layerLabel ?? '').length, 'katmanın Türkçe adı yok').toBeGreaterThan(3);
      expect(smart?.reason).toBe('corrupt-payload');
      expect((smart?.detail ?? '').length, 'engel gerekçesi anlatılmıyor').toBeGreaterThan(10);
    } finally {
      restore();
    }
  });

  it('R21. financeAssumptions katmanının engeli de küresel hazırlığı engeller', async () => {
    const mod = await runtime();
    api(mod, 'declareTestRuntimeReady')();
    const restore = api(mod, 'registerRepositoryReadiness')('financeAssumptions', () => ({
      status: 'blocked',
      reason: 'corrupt-payload',
      quarantineKey: 'arsam.finance.assumptions.v1.quarantine',
      quarantine: { status: 'not-attempted' },
      salvageable: [],
    }));
    try {
      const r = api(mod, 'getRuntimeReadiness')();
      expect(r.status, 'varsayım katmanının engeli küresel hazırlığa yansımıyor').toBe('blocked');
      const asm = (r.blockages ?? []).find((b) => b.layer === 'financeAssumptions');
      expect(asm, 'financeAssumptions engeli görünür bir katman olarak listelenmiyor').toBeTruthy();
      expect((asm?.layerLabel ?? '').length, 'katmanın Türkçe adı yok').toBeGreaterThan(3);
      expect(asm?.reason).toBe('corrupt-payload');
      expect((asm?.detail ?? '').length, 'engel gerekçesi anlatılmıyor').toBeGreaterThan(10);
    } finally {
      restore();
    }
  });

  it('R23. çekirdek store’un KAYITLI GERÇEK financeAssumptions kaynağı engeli yansıtır', async () => {
    // R21 taklit bir reader kaydeder; burada hiçbir şey kaydedilmez. Yalnızca
    // çekirdek store'un zaten bağladığı GERÇEK kaynak kullanılır: bozuk ham yük
    // yazılır, depo tazelenir ve engelin küresel hazırlığa kendiliğinden
    // düştüğü doğrulanır. Kayıt gezinmeye bağlı olsaydı bu test göremezdi.
    const mod = await runtime();
    const store = await assumptionStore();
    api(mod, 'declareTestRuntimeReady')();

    const previous = window.localStorage.getItem(ASSUMPTIONS_KEY);
    const raw = '{"12-isletme-sermayesi": {"dso": {"value": "45"';

    try {
      window.localStorage.setItem(ASSUMPTIONS_KEY, raw);
      store.refreshAssumptions?.();

      const r = api(mod, 'getRuntimeReadiness')();
      expect(r.status, 'gerçek varsayım kaynağının engeli küresel hazırlığa yansımıyor').toBe(
        'blocked',
      );
      const asm = (r.blockages ?? []).find((b) => b.layer === 'financeAssumptions');
      expect(asm, 'financeAssumptions engeli görünür bir katman olarak listelenmiyor').toBeTruthy();
      expect(asm?.reason).toBe('corrupt-payload');
      expect((asm?.layerLabel ?? '').length, 'katmanın Türkçe adı yok').toBeGreaterThan(3);
      expect((asm?.detail ?? '').length, 'engel gerekçesi anlatılmıyor').toBeGreaterThan(10);

      // Engel raporlanırken kullanıcının ham verisi olduğu gibi durmalıdır.
      expect(window.localStorage.getItem(ASSUMPTIONS_KEY), 'ham yük korunmalı').toBe(raw);
    } finally {
      // TEMİZLİK: sonraki testler engelli bir çalışma zamanı devralmamalı.
      if (previous == null) window.localStorage.removeItem(ASSUMPTIONS_KEY);
      else window.localStorage.setItem(ASSUMPTIONS_KEY, previous);
      window.localStorage.removeItem(`${ASSUMPTIONS_KEY}.quarantine`);
      store.refreshAssumptions?.();
    }

    expect(
      api(mod, 'getRuntimeReadiness')().status,
      'temizlik sonrası engel kalkmalı — test sızdırmamalı',
    ).toBe('ready');
  });

  it('R22. financeAssumptions ÇEKİRDEK store değerlendirmesinde kaydolur (gezinmeye bağlı değil)', () => {
    // Katman yalnızca finans sayfasına gezildiğinde bağlanırsa, kullanıcı o
    // sayfayı açana dek varsayım kaybı küresel hazırlıkta GÖRÜNMEZ kalır.
    //
    // Kaydın YERİ üslup değil davranış meselesidir: tohum izni
    // (`isRuntimeWritable`) depo constructor'larında sorulur ve statik
    // import'lar modül GÖVDESİNDEN önce değerlendirilir. Bu yüzden kayıt,
    // çekirdek store'un gövdesinde değil, veriyi tutan modülün kendisinde
    // yapılır; gövdeye yazılan bir çağrı, hoisting nedeniyle SMART hedef deposu
    // için çoktan GEÇ kalmış olurdu. Çalışma zamanı davranışının kendisi R23'te
    // ve engelli açılış tohumlaması B8'de kanıtlanır — burada yalnızca o
    // davranışı mümkün kılan bağlanma sırası sabitlenir.

    // 1) Sahiplik: katmanı, veriyi tutan modül kendi değerlendirmesinde kaydeder.
    const assumptionSrc = readFileSync('src/services/assumptionStore.ts', 'utf8');
    expect(assumptionSrc, 'katmanın sahipliği varsayım deposunda olmalı').toMatch(
      /registerRepositoryReadiness\(\s*['"]financeAssumptions['"]\s*,\s*getAssumptionsReadiness\s*\)/,
    );

    // 2) Çekirdek store katmanı zincire sokar — gezinmeye bağlı değildir.
    const storeSrc = readFileSync('src/services/store.ts', 'utf8');
    expect(storeSrc, 'hazırlık kaynağı varsayım deposundan okunmalı').toMatch(/assumptionStore/);

    const assumptionImport = storeSrc.search(/^import\s+['"]\.\/assumptionStore['"];?$/m);
    const smartImport = storeSrc.search(/^import\s+['"]\.\/smartGoalStore['"];?$/m);
    expect(
      assumptionImport,
      'çekirdek store varsayım deposunu yan etkili olarak yüklemeli',
    ).toBeGreaterThanOrEqual(0);
    expect(
      smartImport,
      'çekirdek store SMART hedef deposunu yan etkili olarak yüklemeli',
    ).toBeGreaterThanOrEqual(0);
    // SIRA: kayıt, aşağı akıştaki depo değerlendirmelerinden ÖNCE gelmelidir.
    expect(
      assumptionImport,
      'varsayım deposu SMART hedef deposundan ÖNCE yüklenmeli — sonra yüklenirse tohum izni engeli göremez',
    ).toBeLessThan(smartImport);

    // 3) Doğrudan giriş de fail-closed kalır: SMART hedef deposu, kendi deposunu
    // kurmadan önce varsayım katmanını KENDİSİ zincire sokar. Böylece sıra,
    // modüle hangi giriş noktasından ulaşıldığına bağlı olmaz.
    const smartSrc = readFileSync('src/services/smartGoalStore.ts', 'utf8');
    expect(smartSrc, 'SMART hedef deposu varsayım katmanını kendisi yüklemeli').toMatch(
      /^import\s+['"]\.\/assumptionStore['"];?$/m,
    );
  });

  it('R24. governanceRecords katmanının engeli de küresel hazırlığı engeller', async () => {
    // RACI ve kurumsal soru kayıtları kendi bağımsız ad alanında
    // (arsam.governanceRecords.v1) yaşar. Yayımlanmış üç katmanlı anlık görüntü
    // yüzeyi GENİŞLETİLMEZ; katman yetkinin gerçekten doğduğu yere — küresel
    // hazırlığa — eklenir.
    const mod = await runtime();
    api(mod, 'declareTestRuntimeReady')();
    const restore = api(mod, 'registerRepositoryReadiness')('governanceRecords', () => ({
      status: 'blocked',
      reason: 'corrupt-payload',
      quarantineKey: 'arsam.governanceRecords.v1.quarantine',
      quarantine: { status: 'not-attempted' },
      salvageable: [],
    }));
    try {
      const r = api(mod, 'getRuntimeReadiness')();
      expect(r.status, 'yönetişim katmanının engeli küresel hazırlığa yansımıyor').toBe('blocked');
      const gov = (r.blockages ?? []).find((b) => b.layer === 'governanceRecords');
      expect(gov, 'governanceRecords engeli görünür bir katman olarak listelenmiyor').toBeTruthy();
      expect((gov?.layerLabel ?? '').length, 'katmanın Türkçe adı yok').toBeGreaterThan(3);
      expect(gov?.reason).toBe('corrupt-payload');
      expect((gov?.detail ?? '').length, 'engel gerekçesi anlatılmıyor').toBeGreaterThan(10);

      // Eski yüzey engel altında da genişlemez.
      expect(
        Object.keys(api(mod, 'getRepositoryReadinessSnapshot')()).sort(),
        'eski üç katmanlı yüzey yönetişim katmanıyla genişletilmiş',
      ).toEqual(['decisions', 'items', 'smartGoals']);
    } finally {
      restore();
    }
  });

  it('R25. governanceRecords ÇEKİRDEK store değerlendirmesinde kaydolur (gezinmeye bağlı değil)', () => {
    // Katman yalnızca yönetim/rapor sayfasına gezildiğinde bağlanırsa, kullanıcı
    // o sayfayı açana dek okunamayan RACI/soru verisi küresel hazırlıkta
    // GÖRÜNMEZ kalır ve diğer depoların tohumu engel yokmuş gibi yazılır.
    const govSrc = readFileSync('src/services/governanceRecordStore.ts', 'utf8');
    expect(govSrc, 'katmanın sahipliği yönetişim deposunda olmalı').toMatch(
      /registerRepositoryReadiness\(\s*['"]governanceRecords['"]\s*,\s*getGovernanceRecordsReadiness\s*\)/,
    );
    expect(govSrc, 'yönetişim kayıtları kendi bağımsız anahtarında yaşamalı').toMatch(
      /arsam\.governanceRecords\.v1/,
    );

    const storeSrc = readFileSync('src/services/store.ts', 'utf8');
    const assumptionImport = storeSrc.search(/^import\s+['"]\.\/assumptionStore['"];?$/m);
    const govImport = storeSrc.search(/^import\s+['"]\.\/governanceRecordStore['"];?$/m);
    const smartImport = storeSrc.search(/^import\s+['"]\.\/smartGoalStore['"];?$/m);
    expect(
      govImport,
      'çekirdek store yönetişim deposunu yan etkili olarak yüklemeli',
    ).toBeGreaterThanOrEqual(0);
    // SIRA: varsayım katmanı önce, ardından yönetişim; ikisi de aşağı akıştaki
    // depo constructor'larından (tohum izni sorgusu) ÖNCE gelmelidir.
    expect(
      assumptionImport,
      'varsayım deposu yönetişim deposundan ÖNCE yüklenmeli',
    ).toBeLessThan(govImport);
    expect(
      govImport,
      'yönetişim deposu SMART hedef deposundan ÖNCE yüklenmeli — sonra yüklenirse tohum izni engeli göremez',
    ).toBeLessThan(smartImport);

    // Doğrudan giriş de fail-closed kalır: yönetişim deposu varsayım katmanını
    // KENDİSİ zincire sokar; sıra giriş noktasına bağlı değildir.
    expect(govSrc, 'yönetişim deposu varsayım katmanını kendisi yüklemeli').toMatch(
      /^import\s+['"]\.\/assumptionStore['"];?$/m,
    );
  });
});

describe('AdminLayout — engelde düzenleme kapalı, veri korunuyor', () => {
  it('R8. engelde Outlet ve CRUD render EDİLMEZ; role=alert kurtarma paneli görünür', async () => {
    const mod = await runtime();
    api(mod, 'setMigrationOutcome')(blockedMigrationOutcome());
    renderLayout();

    const alert = screen.getByRole('alert');
    const text = norm(alert.textContent);
    expect(text, 'koruma modunda olunduğu söylenmeli').toMatch(/koruma modu/i);
    expect(text, 'düzenlemenin kapalı olduğu söylenmeli').toMatch(/düzenleme/i);
    expect(text).toMatch(/kapal/i);
    // Koşulsuz "her şey korunuyor" garantisi verilmez; sonuç ne ise o söylenir.
    expect(
      /hiçbir veri silinmedi|üzerine yazılmadı/i.test(text),
      'panel koşulsuz koruma garantisi vermemeli',
    ).toBe(false);

    expect(screen.queryByText(CONTENT_MARKER), 'engelde Outlet render edilmemeli').toBeNull();
    expect(
      screen.queryByRole('button', { name: CRUD_LABEL }),
      'engelde CRUD akışı render edilmemeli',
    ).toBeNull();
  });

  it('R9. kurtarma paneli sebep ve etkilenen katmanı gösterir', async () => {
    const mod = await runtime();
    api(mod, 'setMigrationOutcome')(blockedMigrationOutcome());
    renderLayout();

    const text = norm(screen.getByRole('alert').textContent);
    expect(text, 'etkilenen katman görünmeli').toMatch(/taşıma/i);
    expect(text, 'makine okunur sebep görünmeli').toMatch(/corrupt-source/);
  });

  it('R10. kurtarma metni gelecekte export paketi VAAT ETMEZ', async () => {
    const mod = await runtime();
    api(mod, 'setMigrationOutcome')(blockedMigrationOutcome());
    renderLayout();

    const text = norm(screen.getByRole('alert').textContent);
    expect(
      /export|dışa aktar|indir|yedek paketi|yakında|ilerleyen sürüm|sunulacak/i.test(text),
      'kurtarma metni var olmayan bir yetenek vaat etmemeli',
    ).toBe(false);
  });

  it('R16. rollback "not-needed": hiçbir yazma başlamadı denir, geri alma İDDİA EDİLMEZ', async () => {
    const mod = await runtime();
    api(mod, 'setMigrationOutcome')(notNeededOutcome());
    renderLayout();

    const text = norm(screen.getByRole('alert').textContent);
    expect(text, 'hiçbir yazmanın başlamadığı söylenmeli').toMatch(/yazma başlamadı/i);
    expect(text, 'ham kaynağın yerinde olduğu söylenmeli').toMatch(/yerinde/i);
    expect(
      /geri (alındı|yüklendi)|geri alınd/i.test(text),
      'yazma olmadığı hâlde geri alma iddia edilmemeli',
    ).toBe(false);
  });

  it('R17. rollback "restored": yazılan anahtarların birebir geri yüklendiği söylenir', async () => {
    const mod = await runtime();
    api(mod, 'setMigrationOutcome')(restoredOutcome());
    renderLayout();

    const text = norm(screen.getByRole('alert').textContent);
    expect(text, 'geri yükleme açıkça söylenmeli').toMatch(/geri yüklendi/i);
    expect(text, 'birebir/önceki ham bayt vurgusu olmalı').toMatch(/birebir/i);
    expect(
      /döndürülemedi|doğrulanmış değildir/i.test(text),
      'başarılı geri almada bütünlük şüphesi bildirilmemeli',
    ).toBe(false);
  });

  it('R18. rollback "failed": bütünlük doğrulanmadı denir, koruma garantisi VERİLMEZ', async () => {
    const mod = await runtime();
    api(mod, 'setMigrationOutcome')(rollbackFailedOutcome());
    renderLayout();

    const text = norm(screen.getByRole('alert').textContent);

    expect(text, 'bazı anahtarların geri alınamadığı söylenmeli').toMatch(/döndürülemedi/i);
    expect(text, 'bütünlüğün doğrulanmadığı söylenmeli').toMatch(/bütünlü/i);
    expect(text).toMatch(/doğrulanmış değildir|doğrulanmadı/i);
    expect(text, 'düzenlemenin kapalı olduğu söylenmeli').toMatch(/düzenleme/i);
    expect(text).toMatch(/kapal/i);

    // Yanlış güven veren toptan koruma ifadeleri yasaktır.
    expect(
      /olduğu gibi korunuyor|hiçbir veri (silinmedi|üzerine yazılmadı)|üzerine yazılmadı/i.test(
        text,
      ),
      'geri alma başarısızken toptan koruma garantisi verilemez',
    ).toBe(false);

    // Bu durumda hiçbir onarım/yıkım adımı önerilemez.
    expect(
      /yenile|temizle|sıfırla|kapat|export|dışa aktar/i.test(text),
      'geri alma başarısızken yenile/temizle/sıfırla/kapat/export önerilemez',
    ).toBe(false);

    // Güvenli, somut yönlendirme: profili/sekme verisini olduğu hâlde bırak, sorumluya bildir.
    expect(text, 'tarayıcı profili/sekme verisi korunmalı denmeli').toMatch(/profil/i);
    expect(text, 'teknik sorumluya bildirim istenmeli').toMatch(/teknik sorumlu/i);
    expect(text, 'neden/adım kodu görünür olmalı').toMatch(/rollback-failed/);
    expect(text).toMatch(/adım: rollback/);
  });

  it('R11. hazır durumda kompakt role=status veri durumu ve Outlet görünür', async () => {
    const mod = await runtime();
    api(mod, 'declareTestRuntimeReady')();
    renderLayout();

    const status = screen.getByRole('status');
    expect(norm(status.textContent)).toMatch(/veri durumu/i);
    expect(screen.getByText(CONTENT_MARKER)).toBeTruthy();
    expect(screen.getByRole('button', { name: CRUD_LABEL })).toBeTruthy();
    expect(screen.queryByRole('alert'), 'hazır durumda engel paneli olmamalı').toBeNull();
  });

  it('R12. frontend-only / RBAC / immutable denetim uyarısı her iki durumda birebir korunur', async () => {
    const mod = await runtime();

    api(mod, 'declareTestRuntimeReady')();
    const ready = renderLayout();
    expect(norm(ready.container.querySelector('.plane-banner')?.textContent)).toBe(PLANE_WARNING);
    cleanup();

    api(mod, 'setMigrationOutcome')(blockedMigrationOutcome());
    const blocked = renderLayout();
    expect(norm(blocked.container.querySelector('.plane-banner')?.textContent)).toBe(PLANE_WARNING);
  });
});

describe('Store yazma yetkisi — görsel gizleme yetmez', () => {
  const mutations = (): Array<[string, () => unknown]> => {
    const base = itemsStore.all()[0];
    return [
      ['create', () => itemsStore.create({ ...base, id: 'p2-runtime-create' })],
      ['update', () => itemsStore.update(base.id, { notes: 'engelde yazılmamalı' } as never)],
      ['remove', () => itemsStore.remove(base.id)],
      ['reset', () => itemsStore.reset([])],
      ['decisions.reset', () => decisionsStore.reset([])],
    ];
  };

  it('R13. engelde store mutasyonları tipli hata FIRLATIR', async () => {
    const mod = await runtime();
    api(mod, 'setMigrationOutcome')(blockedMigrationOutcome());

    for (const [label, run] of mutations()) {
      const err = thrown(run);
      expect(err, `${label} engelde sessizce başarılı olmamalı`).toBeInstanceOf(Error);
      expect(err?.name, `${label} tipli çalışma zamanı engeli fırlatmalı`).toBe(
        'RuntimeBlockedError',
      );
    }
  });

  it('R14. üretimde başlatılmamış durum yazma yetkisi VERMEZ', async () => {
    const mod = await runtime();
    api(mod, 'resetRuntimeReadiness')();

    expect(api(mod, 'getRuntimeReadiness')().status).not.toBe('ready');
    for (const [label, run] of mutations()) {
      const err = thrown(run);
      expect(err, `${label} başlatılmamış durumda başarılı olmamalı`).toBeInstanceOf(Error);
      expect(err?.name).toBe('RuntimeBlockedError');
    }
  });

  it('R15. açık test-hazır durumunda CRUD davranışı korunur', async () => {
    const mod = await runtime();
    api(mod, 'declareTestRuntimeReady')();

    const base = itemsStore.all()[0];
    expect(base, 'seed verisi okunabilmeli').toBeTruthy();

    const created = itemsStore.create({ ...base, id: 'p2-runtime-ok' });
    expect(created.id).toBe('p2-runtime-ok');
    expect(itemsStore.get('p2-runtime-ok')).toBeTruthy();

    const updated = itemsStore.update('p2-runtime-ok', { notes: 'güncellendi' } as never);
    expect((updated as { notes?: string }).notes).toBe('güncellendi');

    itemsStore.remove('p2-runtime-ok');
    expect(itemsStore.get('p2-runtime-ok')).toBeUndefined();
  });
});
