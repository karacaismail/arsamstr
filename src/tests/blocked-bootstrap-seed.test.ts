import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';

/**
 * Engelli başlangıçta tohum (seed) yazılmamalıdır.
 *
 * Taşıma engelli ya da hiç çalışmamışken store modülü değerlendirilirse,
 * repository'ler "hiç veri yok" görüp seed yazar. Bu, kullanıcının henüz
 * taşınmamış/kurtarılmamış durumunun üzerine geçerli görünen boş bir başlangıç
 * koyar: panel dolu görünür, engel görünmez olur ve gerçek durum gizlenir.
 *
 * Bu dosya MOCK KULLANMAZ. Gerçek `runStorageMigration` çıktısı, gerçek
 * `runtimeReadiness` ve gerçek `store` modülü `vi.resetModules()` ile taze
 * kurulup üretimdeki değerlendirme sırası birebir yeniden üretilir.
 */

const ITEMS_KEY = 'arsam.items.v1';
const DECISIONS_KEY = 'arsam.decisions.v1';
const VERSION_KEY = 'arsam.storageVersion';
/** P3: SMART hedeflerin bağımsız ad alanı — aynı tohum sözleşmesine tabidir. */
const SMART_KEY = 'arsam.smartGoals.v1';
/** P4A: kullanıcının ELLE girdiği, yeniden üretilemeyen finans varsayımları. */
const FINANCE_KEY = 'arsam.finance.assumptions.v1';

/** JSON olarak bile ayrıştırılamayan varsayım yükü — gerçek `corrupt-payload`. */
const CORRUPT_ASSUMPTIONS_RAW = '{"12-isletme-sermayesi": {"dso": {"value": "45"';

/** Yazma reddedilebilen depo taklidi — GERÇEK engel sonucu üretmek için. */
class FakeStorage {
  private m = new Map<string, string>();
  constructor(init: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(init)) this.m.set(k, v);
  }
  getItem(k: string): string | null {
    return this.m.has(k) ? (this.m.get(k) as string) : null;
  }
  setItem(k: string, v: string): void {
    this.m.set(k, v);
  }
  removeItem(k: string): void {
    this.m.delete(k);
  }
}

/** localStorage'ın tam anlık görüntüsü — testler sıradan bağımsız kalmalı. */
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

type Scenario = 'blocked' | 'ready';

/**
 * Üretim sırasını birebir kurar: taze runtime modülü → hazırlık belirlenir →
 * SONRA store modülü değerlendirilir (repository constructor'ları burada koşar).
 */
async function bootFreshStore(scenario: Scenario) {
  vi.resetModules();
  window.localStorage.clear();

  const migration = await import('../services/migration');
  const runtime = await import('../services/runtimeReadiness');

  if (scenario === 'blocked') {
    // GERÇEK taşıma yolundan üretilmiş engel: bozuk kaynak, hiç yazma yok.
    const source = new FakeStorage({
      [ITEMS_KEY]: '{bozuk',
      [DECISIONS_KEY]: '[]',
      [VERSION_KEY]: '1',
    });
    const outcome = migration.runStorageMigration(source as unknown as Storage);
    expect(outcome.status, 'senaryo ön koşulu: gerçek engel üretilmeli').toBe('blocked');
    runtime.setMigrationOutcome(outcome);
  } else {
    runtime.declareTestRuntimeReady();
  }

  // Store BURADA değerlendirilir — üretimde de bootstrap'tan sonra yüklenir.
  const store = await import('../services/store');
  return { runtime, store };
}

/**
 * Taşıma HAZIR, ama finans varsayımı yükü okunamıyor.
 *
 * Üretim sırası birebir kurulur: hazırlık belirlenir → bozuk ham veri yerinde →
 * SONRA çekirdek store değerlendirilir. Tohum izni (`isRuntimeWritable`) tam da
 * o değerlendirme sırasında sorulduğu için, finans varsayımı katmanının küresel
 * hazırlığa NE ZAMAN bağlandığı belirleyicidir.
 */
async function bootFreshStoreWithCorruptAssumptions() {
  vi.resetModules();
  window.localStorage.clear();

  const runtime = await import('../services/runtimeReadiness');
  runtime.declareTestRuntimeReady();

  // Kanonik anahtar bozuk; kalemler/kararlar ad alanları ise HİÇ yok.
  window.localStorage.setItem(FINANCE_KEY, CORRUPT_ASSUMPTIONS_RAW);

  const store = await import('../services/store');
  return { runtime, store };
}

let baseline: Array<[string, string]> = [];

beforeAll(() => {
  baseline = snapshotLocalStorage();
});

afterEach(() => {
  restoreLocalStorage(baseline);
});

afterAll(async () => {
  // Modül kaydını ve hazırlık durumunu kurulum dosyasının bıraktığı hâle döndür.
  vi.resetModules();
  restoreLocalStorage(baseline);
  const runtime = await import('../services/runtimeReadiness');
  runtime.declareTestRuntimeReady();
});

describe('Engelli başlangıç — tohum yazılmaz', () => {
  it('B1. taşıma ENGELLİYKEN store yüklenirse iki kanonik anahtar da YOK kalır', async () => {
    const { runtime } = await bootFreshStore('blocked');

    expect(
      window.localStorage.getItem(ITEMS_KEY),
      'engelli başlangıçta items seed’i yazılmamalı',
    ).toBeNull();
    expect(
      window.localStorage.getItem(DECISIONS_KEY),
      'engelli başlangıçta decisions seed’i yazılmamalı',
    ).toBeNull();

    const readiness = runtime.getRuntimeReadiness();
    expect(readiness.status, 'engel store yüklendikten sonra da görünür kalmalı').toBe('blocked');
    expect(readiness.blockages.map((b) => b.layer)).toContain('migration');
    expect(readiness.blockages.find((b) => b.layer === 'migration')?.reason).toBe('corrupt-source');
  });

  it('B2. hazırlık HİÇ belirlenmemişken (uninitialized) de tohum yazılmaz', async () => {
    vi.resetModules();
    window.localStorage.clear();

    // Bilerek setMigrationOutcome ÇAĞRILMAZ: üretimde bootstrap koşmadan
    // modül değerlendirilirse durum budur ve yazma yetkisi yoktur.
    const runtime = await import('../services/runtimeReadiness');
    expect(runtime.getRuntimeReadiness().status).toBe('uninitialized');

    await import('../services/store');

    expect(
      window.localStorage.getItem(ITEMS_KEY),
      'başlatılmamış durumda items seed’i yazılmamalı',
    ).toBeNull();
    expect(
      window.localStorage.getItem(DECISIONS_KEY),
      'başlatılmamış durumda decisions seed’i yazılmamalı',
    ).toBeNull();
    expect(runtime.getRuntimeReadiness().status).not.toBe('ready');
  });

  it('B3. hazırlık READY iken ilk açılış tohumlaması AYNEN korunur', async () => {
    const { runtime, store } = await bootFreshStore('ready');

    expect(runtime.getRuntimeReadiness().status, 'ready senaryosu gerçekten hazır olmalı').toBe(
      'ready',
    );

    const itemsRaw = window.localStorage.getItem(ITEMS_KEY);
    const decisionsRaw = window.localStorage.getItem(DECISIONS_KEY);
    expect(itemsRaw, 'hazır durumda items seed’i yazılmalı').not.toBeNull();
    expect(decisionsRaw, 'hazır durumda decisions seed’i yazılmalı').not.toBeNull();
    expect(JSON.parse(itemsRaw as string).length).toBeGreaterThan(0);
    expect(JSON.parse(decisionsRaw as string).length).toBeGreaterThan(0);

    // Seed gerçek store üzerinden de görünür (davranış korunuyor).
    expect(store.itemsStore.all().length).toBeGreaterThan(0);
    expect(store.decisionsStore.all().length).toBeGreaterThan(0);
  });

  it('B4. engelli açılıştan sonra kullanıcı verisi hâlâ yoktur — üzerine yazılmamıştır', async () => {
    await bootFreshStore('blocked');

    // Engelli açılış hiçbir kanonik anahtar üretmediği için, sonraki hazır
    // açılışta seed hâlâ meşru şekilde yazılabilir: veri kaybı da doğmaz.
    const { runtime } = await bootFreshStore('ready');
    expect(runtime.getRuntimeReadiness().status).toBe('ready');
    expect(window.localStorage.getItem(ITEMS_KEY)).not.toBeNull();
    expect(window.localStorage.getItem(DECISIONS_KEY)).not.toBeNull();
  });

  it('B5. taşıma ENGELLİYKEN SMART hedef anahtarı da YOK kalır — ama katman sahiplenilmiştir', async () => {
    const { runtime } = await bootFreshStore('blocked');

    expect(
      window.localStorage.getItem(SMART_KEY),
      'engelli başlangıçta SMART hedef tohumu yazılmamalı',
    ).toBeNull();
    expect(
      window.localStorage.getItem(`${SMART_KEY}.quarantine`),
      'engelli başlangıçta karantina anahtarı da üretilmemeli',
    ).toBeNull();

    // Anahtarın "yok" olması tek başına kanıt değildir: ad alanı gerçekten
    // sahiplenilmiş ve tohum izni SORULMUŞ olmalıdır.
    expect(
      Object.keys(runtime.getRepositoryReadinessSnapshot()),
      'smartGoals katmanı hiç kaydedilmemiş — anahtarın yokluğu tesadüf',
    ).toContain('smartGoals');
  });

  it('B6. hazırlık HİÇ belirlenmemişken SMART hedef anahtarı yazılmaz', async () => {
    vi.resetModules();
    window.localStorage.clear();

    const runtime = await import('../services/runtimeReadiness');
    expect(runtime.getRuntimeReadiness().status).toBe('uninitialized');

    await import('../services/store');

    expect(
      window.localStorage.getItem(SMART_KEY),
      'başlatılmamış durumda SMART hedef tohumu yazılmamalı',
    ).toBeNull();
    expect(
      Object.keys(runtime.getRepositoryReadinessSnapshot()),
      'smartGoals katmanı çekirdek depo değerlendirmesinde kaydedilmiyor',
    ).toContain('smartGoals');
  });

  it('B7. hazırlık READY iken SMART hedef tohumu bir kez yazılır', async () => {
    const { runtime } = await bootFreshStore('ready');
    expect(runtime.getRuntimeReadiness().status).toBe('ready');

    const raw = window.localStorage.getItem(SMART_KEY);
    expect(raw, 'hazır durumda SMART hedef tohumu yazılmalı').not.toBeNull();
    const seeded = JSON.parse(raw as string) as Array<{ id: string }>;
    expect(seeded.length, 'SMART tohumu boş').toBeGreaterThan(0);
    expect(
      new Set(seeded.map((g) => g.id)).size,
      'tohum aynı kaydı birden çok kez yazmış',
    ).toBe(seeded.length);
  });

  it('B8. finans varsayımı yükü BOZUKKEN kalemler/kararlar tohumu yazılmaz', async () => {
    const { runtime } = await bootFreshStoreWithCorruptAssumptions();

    // Ön koşul: engel gerçekten bu katmandan doğmalı — anahtarın yokluğu ya da
    // varlığı tesadüf olmasın. Katman küresel hazırlıkta sahiplenilmiş olmalıdır.
    const readiness = runtime.getRuntimeReadiness();
    expect(readiness.status, 'okunamayan varsayım yükü küresel engel doğurmalı').toBe('blocked');
    expect(
      readiness.blockages.map((b) => b.layer),
      'finans varsayımı katmanı küresel hazırlığa bağlanmamış',
    ).toContain('financeAssumptions');
    expect(readiness.blockages.find((b) => b.layer === 'financeAssumptions')?.reason).toBe(
      'corrupt-payload',
    );

    // Kullanıcının yeniden üretilemeyen ham verisi birebir yerinde kalır.
    expect(
      window.localStorage.getItem(FINANCE_KEY),
      'bozuk ham varsayım bayt’ları açılış yüzünden değişmemeli',
    ).toBe(CORRUPT_ASSUMPTIONS_RAW);

    // ASIL SÖZLEŞME: engel bu katmandan doğsa bile HİÇBİR tohum yazılamaz.
    // Aksi hâlde panel dolu görünür, kullanıcı kurtarılabilir verisi
    // engellenmişken uygulamayı hazır sanır.
    //
    // Üç kalıcı ad alanı da AYNI küresel fail-closed değişmezine tabidir. Sert
    // (hard) doğrulama ilk ihlalde durduğu için, hangi anahtarların gerçekten
    // yazıldığı önce topluca toplanır ve mesaja konur: tek bir kırmızı satır
    // ihlalin tam kapsamını okunur biçimde bildirir.
    const seededKeys = [ITEMS_KEY, DECISIONS_KEY, SMART_KEY].filter(
      (k) => window.localStorage.getItem(k) !== null,
    );

    expect(
      window.localStorage.getItem(SMART_KEY),
      `varsayım katmanı engelliyken SMART hedef tohumu yazılmamalı ` +
        `(tohumlanan anahtarlar: ${seededKeys.join(', ') || 'yok'})`,
    ).toBeNull();

    expect(
      window.localStorage.getItem(ITEMS_KEY),
      'varsayım katmanı engelliyken items seed’i yazılmamalı',
    ).toBeNull();
    expect(
      window.localStorage.getItem(DECISIONS_KEY),
      'varsayım katmanı engelliyken decisions seed’i yazılmamalı',
    ).toBeNull();
  });
});
