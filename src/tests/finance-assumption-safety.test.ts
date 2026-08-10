import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * Finans varsayımı deposu — kayıpsız emniyet sözleşmesi (P4A).
 *
 * Bu depo kullanıcının ELLE girdiği tek veri kaynağıdır; kanonik finans
 * kaynağının aksine yeniden üretilemez. Bu yüzden sözleşme tek cümleye iner:
 * okunamayan ham bayt'ların ÜZERİNE hiçbir koşulda yazılmaz ve hiçbir başarısız
 * yazma başarılı gibi gösterilmez.
 *
 * Testler henüz var olmayan bir modülü STATİK import ETMEZ; hizmet modülleri
 * tembel `import.meta.glob` üzerinden çözülür (runtime-readiness.test.tsx ile
 * aynı desen). Böylece RED, "modül bulunamadı" gürültüsü yerine anlamlı bir
 * sözleşme ihlali olarak okunur.
 *
 * KORUNAN DEĞİŞMEZLER (bu paket bunları DEĞİŞTİRMEZ):
 *  - anahtar birebir `arsam.finance.assumptions.v1`,
 *  - yük (payload) iç içe nesnedir; diziye ÇEVRİLMEZ,
 *  - geçerli eski (legacy) veri okunurken/aktarılırken yeniden yazılmaz.
 */

const SERVICE_MODULES = import.meta.glob('../services/*.ts');
const ASSUMPTION_PATH = '../services/assumptionStore.ts';
const RUNTIME_PATH = '../services/runtimeReadiness.ts';

/** Kanonik anahtar — bu paket boyunca DEĞİŞMEZ. */
const KEY = 'arsam.finance.assumptions.v1';
/** Pilot modül: 12 İşletme Sermayesi (kanonik kaynağı yok). */
const MODULE = '12-isletme-sermayesi';

type Entry = { value: string; updatedAt: string; enteredBy: string };
type State = Record<string, Record<string, Entry>>;

type QuarantineOutcome = { status?: string; key?: string; error?: unknown };
type StoreReadiness = {
  status?: string;
  reason?: string;
  quarantineKey?: string;
  quarantine?: QuarantineOutcome;
};

type AssumptionApi = {
  ASSUMPTIONS_STORAGE_KEY?: string;
  readAssumptions?: () => State;
  getModuleAssumptions?: (moduleId: string) => Record<string, Entry>;
  saveModuleAssumptions?: (
    moduleId: string,
    values: Record<string, string>,
    enteredBy?: string,
  ) => void;
  resetModuleAssumptions?: (moduleId: string) => void;
  refreshAssumptions?: () => void;
  /**
   * Deponun dışa açık hazırlık durumu. Bozuk/erişilemez veri sessizce boş
   * duruma düşürülemez — nedeni buradan incelenebilir olmalıdır.
   */
  getAssumptionsReadiness?: () => StoreReadiness;
};

type RuntimeApi = {
  declareTestRuntimeReady?: () => void;
  resetRuntimeReadiness?: () => void;
  registerRepositoryReadiness?: (layer: string, read: () => unknown) => () => void;
  getRuntimeReadiness?: () => { status?: string };
};

async function load<T>(path: string, label: string): Promise<T> {
  const loader = SERVICE_MODULES[path];
  expect(typeof loader, `${label} yok — sözleşme yayımlanmıyor`).toBe('function');
  return (await loader!()) as T;
}

const assumptions = (): Promise<AssumptionApi> =>
  load<AssumptionApi>(ASSUMPTION_PATH, 'src/services/assumptionStore.ts');
const runtime = (): Promise<RuntimeApi> =>
  load<RuntimeApi>(RUNTIME_PATH, 'src/services/runtimeReadiness.ts');

function api<T, K extends keyof T>(mod: T, k: K): NonNullable<T[K]> {
  expect(typeof mod[k], `assumptionStore.${String(k)} dışa açılmalı`).toBe('function');
  return mod[k] as NonNullable<T[K]>;
}

/**
 * Hazırlık yüzeyi — repository'deki `getReadiness()` ile aynı rolü oynar.
 * Yoksa bu bir sözleşme ihlalidir: bozuk veri sessizce yutulmuş demektir.
 */
function readinessOf(mod: AssumptionApi): StoreReadiness {
  expect(
    typeof mod.getAssumptionsReadiness,
    'varsayım deposu incelenebilir hazırlık durumu sunmalı (getAssumptionsReadiness)',
  ).toBe('function');
  return mod.getAssumptionsReadiness!();
}

/**
 * Hazırlık yüzeyi HENÜZ yoksa null döner. Bugün de doğru olan davranışı sınayan
 * testler yalnızca eksik bir sembol yüzünden kırmızıya düşmemelidir; yüzeyin
 * kendisi FA0'da ayrıca ve açıkça talep edilir.
 */
function softReadiness(mod: AssumptionApi): StoreReadiness | null {
  return typeof mod.getAssumptionsReadiness === 'function' ? mod.getAssumptionsReadiness() : null;
}

/** Fırlatılan hatayı döndürür; hiç fırlatılmadıysa null (sahte başarı işareti). */
function thrown(fn: () => unknown): Error | null {
  try {
    fn();
    return null;
  } catch (e) {
    return e as Error;
  }
}

/** Bu paketin kabul ettiği tipli hata adları — çıplak/`Error` kabul edilmez. */
const TYPED_FAILURES = ['RuntimeBlockedError', 'RepositoryBlockedError', 'RepositoryWriteError'];

function expectTypedFailure(err: Error | null, label: string): void {
  expect(err, `${label} sessizce başarılı olmamalı`).toBeInstanceOf(Error);
  expect(TYPED_FAILURES, `${label} tipli hata fırlatmalı (görülen: ${err?.name})`).toContain(
    err?.name,
  );
}

/** Geçerli ESKİ (legacy) iç içe yük — girintili ve alan sırası ters ama geçerli. */
const LEGACY_RAW = [
  '{',
  `  "${MODULE}": {`,
  '    "dso": {',
  '      "enteredBy": "Finans",',
  '      "updatedAt": "2026-01-02T03:04:05.000Z",',
  '      "value": "45"',
  '    }',
  '  }',
  '}',
].join('\n');

/** JSON olarak bile ayrıştırılamayan ham veri. */
const MALFORMED_RAW = '{"12-isletme-sermayesi": {"dso": {"value": "45"';

/**
 * JSON geçerli ama şema dışı: girdiler nesne değil. Mevcut okuyucu bunu sessizce
 * boş duruma düşürür — ham bayt'lar yine de korunmalıdır.
 */
const SCHEMA_INVALID_RAW = '{"12-isletme-sermayesi": ["dso", "dpo"]}';

function rawBytes(): string | null {
  return window.localStorage.getItem(KEY);
}

/** Kalıcı katmandaki GERÇEK yük — sunum katmanının indirgemesinden bağımsız. */
function persistedPayload(): Record<string, Record<string, Record<string, unknown>>> {
  const raw = rawBytes();
  expect(raw, 'kalıcı yük okunabilmeli').not.toBeNull();
  return JSON.parse(raw as string) as Record<string, Record<string, Record<string, unknown>>>;
}

/** Dokunulmayan modül. Zengin eski (legacy) girdiler burada yaşar. */
const KEPT_MODULE = MODULE;
/** Kaydın yapıldığı modül — komşusunu etkilememelidir. */
const EDITED_MODULE = '17-bilanco';

/**
 * ŞEMA AÇISINDAN GEÇERLİ eski yük.
 *
 * İki tür kırılganlık bilinçli olarak birlikte bulunur:
 *  - `sourceNote` / `currency`: şemanın passthrough'u sayesinde doğrulamadan
 *    geçen, bu katmanın YÖNETMEDİĞİ eski alanlar,
 *  - `dpo`: değeri boş olan ama şemaya UYAN, kullanıcının bilerek bıraktığı girdi.
 *
 * Hiçbiri uydurulmuş varsayılan, gerçekleşen (actual), kur/oran/tutar ya da
 * kanonik değer DEĞİLDİR; hepsi zaten depoda duran kullanıcı verisidir.
 */
const LEGACY_RICH_PAYLOAD = {
  [KEPT_MODULE]: {
    dso: {
      value: '45',
      updatedAt: '2026-01-02T03:04:05.000Z',
      enteredBy: 'Finans',
      sourceNote: 'Eski panelden taşındı',
      currency: 'TRY',
    },
    dpo: {
      value: '',
      updatedAt: '2026-01-02T03:04:05.000Z',
      enteredBy: 'Finans',
      sourceNote: 'Alan bilerek boş bırakıldı',
    },
  },
  [EDITED_MODULE]: {
    ort_tahsilat: {
      value: '30',
      updatedAt: '2026-01-02T03:04:05.000Z',
      enteredBy: 'Finans',
      sourceNote: 'Eski panelden taşındı',
    },
  },
} as const;

const LEGACY_RICH_RAW = JSON.stringify(LEGACY_RICH_PAYLOAD, null, 2);

/** Fikstürün ön koşulu: yük GERÇEKTEN şemaya uymalı — RED "bozuk veri" olmasın. */
async function seedLegacyRich(mod: AssumptionApi): Promise<void> {
  window.localStorage.setItem(KEY, LEGACY_RICH_RAW);
  api(mod, 'refreshAssumptions')();
  expect(
    softReadiness(mod)?.status ?? 'ready',
    'fikstür ön koşulu: zengin eski yük şemaya UYGUN olmalı',
  ).toBe('ready');
}

beforeEach(async () => {
  window.localStorage.removeItem(KEY);
  window.localStorage.removeItem(`${KEY}.quarantine`);
  const mod = await assumptions();
  mod.refreshAssumptions?.();
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.removeItem(KEY);
  window.localStorage.removeItem(`${KEY}.quarantine`);
  (await runtime()).declareTestRuntimeReady?.();
  (await assumptions()).refreshAssumptions?.();
});

describe('Varsayım deposu — kanonik ham veri korunur', () => {
  it('FA0. depo incelenebilir bir hazırlık durumu YAYIMLAR', async () => {
    const mod = await assumptions();
    // Bozuk/erişilemez veri sessizce boş duruma düşürülemez. Nedeni okunabilir
    // olmalı ki hem küresel hazırlık hem de arayüz gerçeği söyleyebilsin.
    const ready = readinessOf(mod);
    expect(ready.status, 'temiz depoda durum hazır olmalı').toBe('ready');
  });

  it('FA1. geçerli eski (legacy) iç içe yük okuma/aktarma yüzünden YENİDEN YAZILMAZ', async () => {
    const mod = await assumptions();
    window.localStorage.setItem(KEY, LEGACY_RAW);
    api(mod, 'refreshAssumptions')();

    const state = api(mod, 'readAssumptions')();
    expect(state[MODULE].dso.value, 'geçerli eski veri okunabilmeli').toBe('45');
    expect(state[MODULE].dso.enteredBy).toBe('Finans');
    expect(api(mod, 'getModuleAssumptions')(MODULE).dso.value).toBe('45');

    expect(rawBytes(), 'geçerli ham bayt okuma yüzünden değişmemeli').toBe(LEGACY_RAW);
    expect(softReadiness(mod)?.status ?? 'ready', 'geçerli veride depo hazır olmalı').toBe('ready');
  });

  it('FA2. bozuk JSON: SONRAKİ kayıt kanonik ham bayt’ları EZMEZ, karantina birebir saklar', async () => {
    const mod = await assumptions();
    window.localStorage.setItem(KEY, MALFORMED_RAW);
    api(mod, 'refreshAssumptions')();

    // Asıl kayıp senaryosu ÖNCE sınanır: kullanıcı yeni bir değer kaydeder ve
    // okunamayan (ama kurtarılabilir) ham verisi sessizce silinir.
    const err = thrown(() => api(mod, 'saveModuleAssumptions')(MODULE, { dso: '90' }, 'Finans'));
    expectTypedFailure(err, 'bozuk yük üzerine kayıt');
    expect(rawBytes(), 'bozuk ham veri kayıt yüzünden EZİLMEMELİ').toBe(MALFORMED_RAW);

    // Sıfırlama da yıkıcı bir kaçış yolu değildir.
    const resetErr = thrown(() => api(mod, 'resetModuleAssumptions')(MODULE));
    expectTypedFailure(resetErr, 'bozuk yük üzerinde sıfırlama');
    expect(rawBytes(), 'bozuk ham veri sıfırlama yüzünden EZİLMEMELİ').toBe(MALFORMED_RAW);

    const state = readinessOf(mod);
    expect(state.status, 'okunamayan yük engel olmalı').toBe('blocked');
    expect(state.reason).toBe('corrupt-payload');
    expect(state.quarantineKey).toBe(`${KEY}.quarantine`);
    expect(state.quarantine?.status, 'ham veri yedeklenmeli').toBe('stored');
    expect(
      window.localStorage.getItem(`${KEY}.quarantine`),
      'karantina ham bayt’ları BİREBİR saklamalı',
    ).toBe(MALFORMED_RAW);
  });

  it('FA3. şema dışı iç içe yük de aynı korumayı görür', async () => {
    const mod = await assumptions();
    window.localStorage.setItem(KEY, SCHEMA_INVALID_RAW);
    api(mod, 'refreshAssumptions')();

    const state = readinessOf(mod);
    expect(state.status, 'şema dışı yük engel olmalı').toBe('blocked');
    expect(state.reason).toBe('corrupt-payload');

    const err = thrown(() => api(mod, 'saveModuleAssumptions')(MODULE, { dso: '90' }));
    expectTypedFailure(err, 'şema dışı yük üzerine kayıt');
    expect(rawBytes(), 'şema dışı ham veri EZİLMEMELİ').toBe(SCHEMA_INVALID_RAW);

    // Okuma yolu hata fırlatmaz ama bozuk veriyi geçerliymiş gibi de SUNMAZ.
    expect(api(mod, 'getModuleAssumptions')(MODULE)).toEqual({});
  });

  it('FA4. karantina yazılamazsa readiness bunu DÜRÜSTÇE bildirir', async () => {
    const mod = await assumptions();
    window.localStorage.setItem(KEY, MALFORMED_RAW);
    api(mod, 'refreshAssumptions')();

    const original = Storage.prototype.setItem;
    const spy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(function (this: Storage, k: string, v: string): void {
        if (k === `${KEY}.quarantine`) throw new DOMException('kota doldu', 'QuotaExceededError');
        original.call(this, k, v);
      });
    const state = readinessOf(mod);
    spy.mockRestore();

    expect(state.status).toBe('blocked');
    expect(state.reason).toBe('corrupt-payload');
    expect(state.quarantine?.status, 'başarısız yedek başarılı gibi bildirilemez').toBe('failed');
    expect(state.quarantine?.key).toBe(`${KEY}.quarantine`);
    expect(state.quarantine?.error, 'başarısız karantina tipli hata taşımalı').toBeInstanceOf(Error);
    expect((state.quarantine?.error as Error | undefined)?.name).toBe('RepositoryWriteError');

    expect(rawBytes(), 'karantina başarısız olsa da kanonik ham veri korunur').toBe(MALFORMED_RAW);
    expect(window.localStorage.getItem(`${KEY}.quarantine`)).toBeNull();
  });
});

describe('Varsayım deposu — engelli / başlatılmamış çalışma zamanı', () => {
  it('FA5. engelli çalışma zamanında kayıt/sıfırlama RuntimeBlockedError ile kapanır', async () => {
    const mod = await assumptions();
    const rt = await runtime();
    window.localStorage.setItem(KEY, LEGACY_RAW);
    api(mod, 'refreshAssumptions')();

    const restore = api(rt, 'registerRepositoryReadiness')('items', () => ({
      status: 'blocked',
      reason: 'corrupt-payload',
      quarantineKey: 'arsam.items.v1.quarantine',
      quarantine: { status: 'not-attempted' },
      salvageable: [],
    }));
    try {
      expect(api(rt, 'getRuntimeReadiness')().status, 'ön koşul: çalışma zamanı engelli').toBe(
        'blocked',
      );

      const saveErr = thrown(() => api(mod, 'saveModuleAssumptions')(MODULE, { dso: '90' }));
      expect(saveErr?.name, 'engelde kayıt tipli çalışma zamanı hatası fırlatmalı').toBe(
        'RuntimeBlockedError',
      );

      const resetErr = thrown(() => api(mod, 'resetModuleAssumptions')(MODULE));
      expect(resetErr?.name, 'engelde sıfırlama tipli çalışma zamanı hatası fırlatmalı').toBe(
        'RuntimeBlockedError',
      );

      expect(rawBytes(), 'engelde ham bayt’lar birebir kalmalı').toBe(LEGACY_RAW);
    } finally {
      restore();
    }
  });

  it('FA6. başlatılmamış çalışma zamanı da yazma yetkisi VERMEZ', async () => {
    const mod = await assumptions();
    const rt = await runtime();
    window.localStorage.setItem(KEY, LEGACY_RAW);
    api(mod, 'refreshAssumptions')();

    api(rt, 'resetRuntimeReadiness')();
    expect(api(rt, 'getRuntimeReadiness')().status).not.toBe('ready');

    const saveErr = thrown(() => api(mod, 'saveModuleAssumptions')(MODULE, { dso: '90' }));
    expect(saveErr?.name, 'başlatılmamış durumda kayıt kapalı olmalı').toBe('RuntimeBlockedError');
    const resetErr = thrown(() => api(mod, 'resetModuleAssumptions')(MODULE));
    expect(resetErr?.name, 'başlatılmamış durumda sıfırlama kapalı olmalı').toBe(
      'RuntimeBlockedError',
    );

    expect(rawBytes(), 'başlatılmamış durumda ham bayt’lar birebir kalmalı').toBe(LEGACY_RAW);
  });
});

describe('Varsayım deposu — kullanılamayan tarayıcı deposu belleğe DÜŞMEZ', () => {
  it('FA7. pencere var ama localStorage API yoksa bellek sahte başarı üretmez', async () => {
    const mod = await assumptions();
    const realLS = window.localStorage;
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    expect(original?.configurable, 'jsdom localStorage tanımı yapılandırılabilir olmalı').toBe(true);

    Object.defineProperty(window, 'localStorage', { configurable: true, get: () => undefined });
    let state: StoreReadiness;
    let err: Error | null;
    let visible: Record<string, Entry>;
    try {
      state = readinessOf(mod);
      err = thrown(() => api(mod, 'saveModuleAssumptions')(MODULE, { dso: '90' }));
      visible = api(mod, 'getModuleAssumptions')(MODULE);
    } finally {
      Object.defineProperty(window, 'localStorage', original!);
    }

    expect(state.status, 'tarayıcıda depo API yoksa engel olmalı').toBe('blocked');
    expect(state.reason).toBe('storage-unavailable');
    expectTypedFailure(err, 'depo API yokken kayıt');
    expect(visible, 'bellek içi sahte başarı sunulmamalı').toEqual({});
    expect(realLS.getItem(KEY), 'tarayıcı deposuna hiçbir şey yazılmamalı').toBeNull();
  });

  it('FA8. localStorage erişimi hata fırlatıyorsa belleğe düşülmez', async () => {
    const mod = await assumptions();
    const realLS = window.localStorage;
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');

    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('erişim reddedildi', 'SecurityError');
      },
    });
    let state: StoreReadiness;
    let err: Error | null;
    let visible: Record<string, Entry>;
    try {
      state = readinessOf(mod);
      err = thrown(() => api(mod, 'saveModuleAssumptions')(MODULE, { dso: '90' }));
      visible = api(mod, 'getModuleAssumptions')(MODULE);
    } finally {
      Object.defineProperty(window, 'localStorage', original!);
    }

    expect(state.status, 'erişim reddinde engel olmalı').toBe('blocked');
    expect(state.reason).toBe('storage-unavailable');
    expectTypedFailure(err, 'erişim reddedilmişken kayıt');
    expect(visible, 'bellek içi sahte başarı sunulmamalı').toEqual({});
    expect(realLS.getItem(KEY)).toBeNull();
  });

  it('FA9. depo yazmayı tümden reddediyorsa (probe/API hatası) engel raporlanır', async () => {
    const mod = await assumptions();
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('yazma reddedildi', 'QuotaExceededError');
    });
    const state = readinessOf(mod);
    const err = thrown(() => api(mod, 'saveModuleAssumptions')(MODULE, { dso: '90' }));
    const visible = api(mod, 'getModuleAssumptions')(MODULE);
    spy.mockRestore();

    expect(state.status, 'kullanılamayan depo engel olmalı').toBe('blocked');
    expect(state.reason).toBe('storage-unavailable');
    expectTypedFailure(err, 'yazma reddedilmişken kayıt');
    expect(visible, 'reddedilen yazma bellekte başarılı gibi görünmemeli').toEqual({});
    expect(rawBytes(), 'tarayıcı deposuna hiçbir şey yazılmamalı').toBeNull();
  });

  it('FA10. kota hatası tiplidir; önbellek/durum başarılıymış gibi güncellenmez', async () => {
    const mod = await assumptions();
    window.localStorage.setItem(KEY, LEGACY_RAW);
    api(mod, 'refreshAssumptions')();

    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('kota doldu', 'QuotaExceededError');
    });
    const err = thrown(() => api(mod, 'saveModuleAssumptions')(MODULE, { dso: '90' }, 'Finans'));
    spy.mockRestore();

    expect(err, 'kota hatasında kayıt sessizce başarılı olmamalı').toBeInstanceOf(Error);
    expect(err?.name, 'yazma hatası tipli olmalı').toBe('RepositoryWriteError');

    // Sahte başarı yok: ne ham veride, ne okunan durumda, ne de React anlık görüntüsünde.
    expect(rawBytes(), 'başarısız kayıt ham veriyi değiştirmemeli').toBe(LEGACY_RAW);
    expect(api(mod, 'readAssumptions')()[MODULE].dso.value, 'eski değer korunmalı').toBe('45');
    expect(api(mod, 'getModuleAssumptions')(MODULE).dso.value, 'önbellek ezilmemeli').toBe('45');
  });

  it('FA11. removeItem hatası tiplidir ve sahte silme başarısı üretmez', async () => {
    const mod = await assumptions();
    window.localStorage.setItem(KEY, LEGACY_RAW);
    api(mod, 'refreshAssumptions')();

    // Son girdinin silinmesi removeItem yoluna girer; bu yol da kırılabilir.
    const spy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('silme reddedildi', 'SecurityError');
    });
    const err = thrown(() => api(mod, 'resetModuleAssumptions')(MODULE));
    spy.mockRestore();

    expect(err, 'silme reddinde sıfırlama sessizce başarılı olmamalı').toBeInstanceOf(Error);
    expect(err?.name, 'silme hatası tipli olmalı').toBe('RepositoryWriteError');
    expect(rawBytes(), 'başarısız silme ham veriyi değiştirmemeli').toBe(LEGACY_RAW);
    expect(
      api(mod, 'getModuleAssumptions')(MODULE).dso?.value,
      'silinmemiş veri silinmiş gibi sunulmamalı',
    ).toBe('45');
  });

  it('FA12. pencere YOKSA (SSR) bellek içi depo meşrudur ve uyumlu kalır', async () => {
    const mod = await assumptions();
    const realLS = window.localStorage;

    // Sözleşme: pencere GERÇEKTEN yoksa bellek fallback meşrudur — engel
    // raporlanmaz ve tarayıcı deposu kirletilmez. Bellek fallback'inin çağrılar
    // arası kalıcılığı bu paketin kapsamı DEĞİLDİR; burada iddia edilmez.
    vi.stubGlobal('window', undefined);
    let err: Error | null;
    let state: StoreReadiness | null;
    try {
      api(mod, 'refreshAssumptions')();
      err = thrown(() => api(mod, 'saveModuleAssumptions')(MODULE, { dso: '45' }, 'Finans'));
      state = softReadiness(mod);
    } finally {
      vi.unstubAllGlobals();
      api(mod, 'refreshAssumptions')();
    }

    expect(err, 'SSR’de kayıt engellenmemeli').toBeNull();
    expect(state?.status ?? 'ready', 'gerçekten pencere yoksa bellek fallback meşrudur').toBe(
      'ready',
    );
    expect(realLS.getItem(KEY), 'bellek içi depo tarayıcı deposunu kirletmez').toBeNull();
  });
});

describe('Varsayım deposu — mevcut geçerli davranış korunur', () => {
  it('FA13. geçerli veride kaydet / oku / sıfırla akışı aynen çalışır', async () => {
    const mod = await assumptions();

    api(mod, 'saveModuleAssumptions')(MODULE, { dso: '  45  ' }, 'Finans');
    const after = api(mod, 'readAssumptions')();
    expect(after[MODULE].dso.value, 'değer kırpılarak saklanmalı').toBe('45');
    expect(after[MODULE].dso.enteredBy).toBe('Finans');
    expect(after[MODULE].dso.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}/);
    expect(softReadiness(mod)?.status ?? 'ready').toBe('ready');

    // Boş değer girdiyi siler; sessizce varsayılan üretilmez.
    api(mod, 'saveModuleAssumptions')(MODULE, { dso: '45', dpo: '   ' });
    expect(api(mod, 'getModuleAssumptions')(MODULE).dpo).toBeUndefined();

    // Diğer modüller etkilenmez.
    api(mod, 'saveModuleAssumptions')('17-bilanco', { any_key: '7' });
    api(mod, 'resetModuleAssumptions')(MODULE);
    expect(api(mod, 'getModuleAssumptions')(MODULE)).toEqual({});
    expect(api(mod, 'getModuleAssumptions')('17-bilanco').any_key.value).toBe('7');

    api(mod, 'resetModuleAssumptions')('17-bilanco');
    expect(rawBytes(), 'tüm girdiler silinince anahtar da temizlenir').toBeNull();
  });

  it('FA14. anahtar ve İÇ İÇE yük biçimi DEĞİŞMEZ (diziye çevrilmez)', async () => {
    const mod = await assumptions();
    expect(mod.ASSUMPTIONS_STORAGE_KEY, 'depolama anahtarı değiştirilemez').toBe(KEY);

    api(mod, 'saveModuleAssumptions')(MODULE, { dso: '45' }, 'Finans');
    const parsed: unknown = JSON.parse(rawBytes()!);
    expect(Array.isArray(parsed), 'yük diziye ÇEVRİLMEMELİ').toBe(false);
    expect(typeof parsed).toBe('object');

    const nested = parsed as State;
    expect(Object.keys(nested), 'modül kimliği en üst seviyede kalmalı').toEqual([MODULE]);
    expect(Object.keys(nested[MODULE])).toEqual(['dso']);
    expect(nested[MODULE].dso).toEqual({
      value: '45',
      updatedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}/) as unknown as string,
      enteredBy: 'Finans',
    });
  });
});

describe('Varsayım deposu — geçerli eski veri KAYIPSIZ taşınır', () => {
  it('FA15. bir modülü kaydetmek DOKUNULMAYAN modülü ham anlamıyla korur', async () => {
    const mod = await assumptions();
    await seedLegacyRich(mod);

    // Kullanıcı yalnızca komşu modülü düzenler.
    api(mod, 'saveModuleAssumptions')(EDITED_MODULE, { ort_tahsilat: '31' }, 'Finans');

    const after = persistedPayload();
    expect(
      after[KEPT_MODULE],
      'dokunulmayan modül, yönetilmeyen eski alanlarıyla birlikte AYNEN kalmalı',
    ).toEqual(LEGACY_RICH_PAYLOAD[KEPT_MODULE]);

    // Düzenlenen modülde yalnızca istenen alan değişti; komşu modül ezilmedi.
    expect(after[EDITED_MODULE].ort_tahsilat.value, 'düzenlenen değer yazılmalı').toBe('31');
  });

  it('FA16. bir kaydı düzenlemek o kaydın YÖNETİLMEYEN eski alanlarını korur', async () => {
    const mod = await assumptions();
    await seedLegacyRich(mod);

    api(mod, 'saveModuleAssumptions')(KEPT_MODULE, { dso: '90' }, 'Finans');

    const entry = persistedPayload()[KEPT_MODULE].dso;

    // Yönetilen alanlar KASITLI olarak değişir.
    expect(entry.value, 'kullanıcının girdiği yeni değer yazılmalı').toBe('90');
    expect(entry.enteredBy).toBe('Finans');
    expect(entry.updatedAt, 'düzenleme damgası tazelenmeli').not.toBe(
      LEGACY_RICH_PAYLOAD[KEPT_MODULE].dso.updatedAt,
    );

    // Bu katmanın YÖNETMEDİĞİ alanlar düzenleme yüzünden düşürülemez; bunlar da
    // kullanıcının yeniden üretilemeyen verisidir.
    expect(entry.sourceNote, 'yönetilmeyen eski alan düzenleme sırasında düşürüldü').toBe(
      LEGACY_RICH_PAYLOAD[KEPT_MODULE].dso.sourceNote,
    );
    expect(entry.currency, 'yönetilmeyen eski alan düzenleme sırasında düşürüldü').toBe(
      LEGACY_RICH_PAYLOAD[KEPT_MODULE].dso.currency,
    );

    // Aynı modüldeki, HİÇ dokunulmayan boş değerli girdi de yerinde kalır.
    expect(
      persistedPayload()[KEPT_MODULE].dpo,
      'dokunulmayan boş değerli girdi kayıt sırasında silinemez',
    ).toEqual(LEGACY_RICH_PAYLOAD[KEPT_MODULE].dpo);
  });

  it('FA17. AÇIK boş girdi hâlâ siler; dokunulmayan boş girdi silinmez', async () => {
    const mod = await assumptions();
    await seedLegacyRich(mod);

    // Mevcut davranış korunur: kullanıcı alanı bilerek boşaltırsa girdi SİLİNİR.
    api(mod, 'saveModuleAssumptions')(KEPT_MODULE, { dso: '   ' }, 'Finans');

    const payload = persistedPayload();
    expect(
      payload[KEPT_MODULE],
      'dokunulmayan girdisi olan modül tümden düşürülemez',
    ).toBeDefined();

    const kept = payload[KEPT_MODULE] ?? {};
    expect(kept.dso, 'açıkça boşaltılan girdi silinmeli (mevcut davranış)').toBeUndefined();

    // Silme yalnızca AÇIKÇA gönderilen anahtara aittir; gönderilmeyen girdiye
    // dokunulmaz — boş değerli olması onu silinebilir yapmaz.
    expect(
      kept.dpo,
      'gönderilmeyen boş değerli girdi, açık silme sanılarak düşürülemez',
    ).toEqual(LEGACY_RICH_PAYLOAD[KEPT_MODULE].dpo);
  });
});
