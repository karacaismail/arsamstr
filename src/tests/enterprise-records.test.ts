import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { STRATEGY_PILLARS, STRATEGY_CLAIMS } from '../data/strategyClaims';

/**
 * Yeniden kullanılabilir kurumsal kayıt zarfı (P3 sözleşmesi).
 *
 * Bu dosya HENÜZ VAR OLMAYAN modülleri STATİK import ETMEZ; hepsi tembel
 * `import.meta.glob` üzerinden aranır. Böylece RED, "modül bulunamadı"
 * gürültüsü yerine okunabilir bir sözleşme ihlali olarak görünür ve toplama
 * (collection) aşaması çökmez.
 *
 * Sözleşme, GREEN aşamasının karşılaması gereken dışa açık yüzeydir:
 *   src/domain/record.ts            → RecordType, RelationTargetType,
 *                                     RelationKind, RecordProvenance,
 *                                     ENTERPRISE_RECORD_FIELDS
 *   src/schemas/enterpriseRecord.ts → recordRelationSchema,
 *                                     enterpriseRecordSchema,
 *                                     smartGoalRecordSchema,
 *                                     smartGoalRecordArraySchema
 *   src/services/smartGoalStore.ts  → SMART_GOALS_KEY, smartGoalStore
 *
 * Mock KULLANILMAZ: gerçek repository, gerçek runtimeReadiness ve gerçek
 * localStorage yolu koşar. Yalnızca tarayıcı yazma hatası (kota/izin)
 * gerçekçi biçimde tetiklenir.
 */

const DOMAIN_MODULES = import.meta.glob('../domain/*.ts');
const SCHEMA_MODULES = import.meta.glob('../schemas/*.ts');
const SERVICE_MODULES = import.meta.glob('../services/*.ts');

const RECORD_PATH = '../domain/record.ts';
const SCHEMA_PATH = '../schemas/enterpriseRecord.ts';
const STORE_PATH = '../services/smartGoalStore.ts';

const SMART_KEY = 'arsam.smartGoals.v1';
const ITEMS_KEY = 'arsam.items.v1';
const DECISIONS_KEY = 'arsam.decisions.v1';

const MISSING_RECORD =
  'src/domain/record.ts yok — yeniden kullanılabilir kurumsal kayıt zarfı yayımlanmıyor';
const MISSING_SCHEMA =
  'src/schemas/enterpriseRecord.ts yok — kayıt zarfı için doğrulama şeması yayımlanmıyor';
const MISSING_STORE =
  'src/services/smartGoalStore.ts yok — SMART hedeflerin kanonik sahibi bir depo değil';

type Exports = Record<string, unknown>;

async function loadModule(
  map: Record<string, () => Promise<unknown>>,
  path: string,
  why: string,
): Promise<Exports> {
  const loader = map[path];
  expect(typeof loader, why).toBe('function');
  return (await loader!()) as Exports;
}

const recordModule = (): Promise<Exports> =>
  loadModule(DOMAIN_MODULES, RECORD_PATH, MISSING_RECORD);
const schemaModule = (): Promise<Exports> =>
  loadModule(SCHEMA_MODULES, SCHEMA_PATH, MISSING_SCHEMA);

/** Zod benzeri en küçük yüzey — şema nesnelerini tipe bağlamadan kullanmak için. */
interface ParserLike {
  safeParse: (v: unknown) => { success: boolean };
  parse: (v: unknown) => unknown;
}

function parser(mod: Exports, name: string): ParserLike {
  const s = mod[name] as ParserLike | undefined;
  expect(
    typeof s?.safeParse,
    `${name} bir doğrulama şeması olarak dışa açılmalı (safeParse)`,
  ).toBe('function');
  return s as ParserLike;
}

const values = (v: unknown): string[] =>
  v && typeof v === 'object' ? Object.values(v as Record<string, unknown>).map(String) : [];

const pillarNo = STRATEGY_PILLARS[0].no;
const claimId = STRATEGY_CLAIMS[0].id;

interface Relation {
  targetType: string;
  targetId: string;
  label: string;
  kind: string;
  source: unknown;
  verified: boolean;
}

function relation(over: Partial<Relation> = {}): Relation {
  return {
    targetType: 'STRATEGY_PILLAR',
    targetId: pillarNo,
    label: STRATEGY_PILLARS[0].title,
    kind: 'ALIGNS_WITH',
    source: null,
    verified: true,
    ...over,
  };
}

/** Zarf + dürüst SMART alanları — GREEN'in kabul etmesi gereken kanonik kayıt. */
function goalRecord(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'sg_test_kayit',
    recordType: 'SMART_GOAL',
    provenance: 'SEED',
    verified: false,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    relations: [relation()],
    title: 'Test hedefi',
    specific: 'Ölçülebilir test hedefi tanımı.',
    baseline: { value: 0, unit: 'ilan', source: null },
    target: { value: 10, unit: 'ilan', source: null },
    unit: 'ilan',
    deadline: '2027-12-31',
    owner: 'Yönetici',
    source: null,
    cadence: 'Aylık',
    milestones: [],
    risks: [],
    status: 'NOT_STARTED',
    budget: { amount: null, currency: 'TRY', source: null },
    ...over,
  };
}

interface StoreLike {
  all?: () => unknown[];
  get?: (id: string) => unknown;
  create?: (x: unknown) => unknown;
  update?: (id: string, patch: unknown) => unknown;
  remove?: (id: string) => void;
  reset?: (seed: unknown[]) => void;
  subscribe?: (l: () => void) => () => void;
  getSnapshot?: () => unknown[];
}

interface StoreApi extends Exports {
  SMART_GOALS_KEY?: string;
  smartGoalStore?: StoreLike;
}

/** Üretim sırası: taze modül grafiği → hazırlık → SONRA depo değerlendirilir. */
async function bootStore(scenario: 'ready' | 'uninitialized' = 'ready'): Promise<{
  runtime: typeof import('../services/runtimeReadiness');
  store: StoreApi;
}> {
  vi.resetModules();
  window.localStorage.clear();
  const runtime = (await import(
    '../services/runtimeReadiness'
  )) as typeof import('../services/runtimeReadiness');
  if (scenario === 'ready') runtime.declareTestRuntimeReady();
  const loader = SERVICE_MODULES[STORE_PATH];
  expect(typeof loader, MISSING_STORE).toBe('function');
  const store = (await loader!()) as StoreApi;
  return { runtime, store };
}

function api(store: StoreApi): StoreLike {
  const s = store.smartGoalStore;
  expect(typeof s, 'smartGoalStore dışa açılmalı').toBe('object');
  return s as StoreLike;
}

function fn<K extends keyof StoreLike>(s: StoreLike, k: K): NonNullable<StoreLike[K]> {
  expect(typeof s[k], `smartGoalStore.${String(k)} dışa açılmalı`).toBe('function');
  return s[k] as NonNullable<StoreLike[K]>;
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

let baseline: Array<[string, string]> = [];

beforeAll(() => {
  baseline = snapshotLocalStorage();
});

afterEach(() => {
  vi.restoreAllMocks();
  restoreLocalStorage(baseline);
});

afterAll(async () => {
  vi.resetModules();
  restoreLocalStorage(baseline);
  const runtime = await import('../services/runtimeReadiness');
  runtime.declareTestRuntimeReady();
});

describe('Kurumsal kayıt zarfı — ortak sözleşme', () => {
  it('N1. zarf modülü kimlik, tip, ilişki, provenance ve zaman damgalarını yayımlar', async () => {
    const mod = await recordModule();

    for (const name of [
      'RecordType',
      'RelationTargetType',
      'RelationKind',
      'RecordProvenance',
      'ENTERPRISE_RECORD_FIELDS',
    ]) {
      expect(mod[name], `record.ts ${name} dışa açmalı`).toBeDefined();
    }

    const fields = mod.ENTERPRISE_RECORD_FIELDS as unknown[];
    expect(Array.isArray(fields), 'ENTERPRISE_RECORD_FIELDS bir liste olmalı').toBe(true);
    for (const f of ['id', 'recordType', 'relations', 'provenance', 'createdAt', 'updatedAt']) {
      expect(fields.map(String), `zarf alanı eksik: ${f}`).toContain(f);
    }

    expect(values(mod.RecordProvenance).sort(), 'provenance yalnızca SEED/USER olabilir').toEqual([
      'SEED',
      'USER',
    ]);
  });

  it('N2. ilişki hedef tipleri ve türleri kanonik kümedir', async () => {
    const mod = await recordModule();

    expect(values(mod.RelationTargetType).sort(), 'ilişki hedef tipi kümesi sözleşme dışı').toEqual(
      ['BUDGET', 'INITIATIVE', 'KPI', 'STRATEGY_CLAIM', 'STRATEGY_PILLAR'],
    );

    // Türler hizalanma / ölçüm / teslim / finansman anlamlarını AYRI AYRI taşımalı.
    const kinds = values(mod.RelationKind).join(' ');
    for (const [what, re] of [
      ['hizalanma', /ALIGN/i],
      ['ölçüm', /MEASURE/i],
      ['teslim', /DELIVER/i],
      ['finansman', /FUND/i],
    ] as Array<[string, RegExp]>) {
      expect(re.test(kinds), `ilişki türü ${what} anlamını taşımıyor: ${kinds}`).toBe(true);
    }
  });

  it('N3. şema zarfı doğrular; kimlik/tip/zaman damgası olmayan kayıt reddedilir', async () => {
    const mod = await schemaModule();
    const record = parser(mod, 'enterpriseRecordSchema');
    const goal = parser(mod, 'smartGoalRecordSchema');
    parser(mod, 'smartGoalRecordArraySchema');
    parser(mod, 'recordRelationSchema');

    expect(record.safeParse(goalRecord()).success, 'geçerli zarf reddedildi').toBe(true);
    expect(goal.safeParse(goalRecord()).success, 'geçerli SMART kaydı reddedildi').toBe(true);

    for (const missing of ['id', 'recordType', 'provenance', 'createdAt', 'updatedAt']) {
      const broken = goalRecord();
      delete broken[missing];
      expect(
        record.safeParse(broken).success,
        `zarf ${missing} olmadan geçerli sayılıyor`,
      ).toBe(false);
    }

    // Boş kimlik kararlı değildir; sessizce kabul edilemez.
    expect(record.safeParse(goalRecord({ id: '' })).success, 'boş id kabul edildi').toBe(false);
  });

  it('N4. tipli ilişki kararlı hedef kimliği + Türkçe etiket ister', async () => {
    const mod = await schemaModule();
    const rel = parser(mod, 'recordRelationSchema');

    expect(rel.safeParse(relation()).success, 'geçerli ilişki reddedildi').toBe(true);
    expect(rel.safeParse(relation({ targetId: '' })).success, 'boş hedef kimliği kabul edildi').toBe(
      false,
    );
    expect(rel.safeParse(relation({ label: '' })).success, 'boş etiket kabul edildi').toBe(false);
    expect(
      rel.safeParse(relation({ targetType: 'PILLAR_NO' })).success,
      'sözleşme dışı hedef tipi kabul edildi',
    ).toBe(false);
    expect(
      rel.safeParse(relation({ kind: 'RELATED' })).success,
      'anlamsız ilişki türü kabul edildi',
    ).toBe(false);
  });
});

describe('SMART hedef deposu — kanonik sahiplik', () => {
  it('N5. depo kendi bağımsız anahtarını ve CRUD yüzeyini yayımlar', async () => {
    const { store } = await bootStore('ready');
    expect(store.SMART_GOALS_KEY, 'SMART hedefler bağımsız bir ad alanında yaşamalı').toBe(
      SMART_KEY,
    );
    const s = api(store);
    for (const k of ['all', 'get', 'create', 'update', 'remove', 'reset', 'subscribe', 'getSnapshot'] as Array<
      keyof StoreLike
    >) {
      expect(typeof s[k], `smartGoalStore.${String(k)} yok`).toBe('function');
    }
  });

  it('N6. tohum BİR KEZ yazılır: var olan geçerli veri yeniden değerlendirmede birebir korunur', async () => {
    const { store } = await bootStore('ready');
    const s = api(store);

    const raw = window.localStorage.getItem(SMART_KEY);
    expect(raw, 'hazır durumda SMART tohumu yazılmalı').not.toBeNull();
    const persisted = JSON.parse(raw as string) as Array<Record<string, unknown>>;
    expect(persisted.length, 'tohum boş').toBeGreaterThan(0);

    const listed = fn(s, 'all')() as Array<Record<string, unknown>>;
    expect(listed.length, 'depo kalıcı veriyi okumuyor').toBe(persisted.length);
    expect(listed.map((g) => g.id)).toEqual(persisted.map((g) => g.id));

    /*
     * "Bir kez tohumlama" iddiası ancak var olan veri üzerinde ölçülebilir.
     * Yerine GEÇERLİ ama kullanıcı tarafından düzenlenmiş bir yük konur ve
     * bilerek FARKLI biçimlendirilir (girintili JSON): modül yeniden
     * değerlendirildiğinde herhangi bir yeniden yazma — yeniden tohumlama,
     * normalizasyon ya da "onarım" — bayt düzeyinde görünür olur.
     */
    const edited = JSON.stringify(
      persisted.map((g, i) => (i === 0 ? { ...g, title: 'Kullanıcı düzenlemesi' } : g)),
      null,
      2,
    );
    window.localStorage.setItem(SMART_KEY, edited);

    vi.resetModules();
    const runtime = (await import(
      '../services/runtimeReadiness'
    )) as typeof import('../services/runtimeReadiness');
    runtime.declareTestRuntimeReady();
    const loader = SERVICE_MODULES[STORE_PATH];
    expect(typeof loader, MISSING_STORE).toBe('function');
    const reloaded = (await loader!()) as StoreApi;

    expect(
      window.localStorage.getItem(SMART_KEY),
      'var olan geçerli veri yeniden yazıldı — tohum her açılışta uygulanıyor',
    ).toBe(edited);

    const afterReload = fn(api(reloaded), 'all')() as Array<{ id: string; title: string }>;
    expect(afterReload.map((g) => g.id), 'yeniden değerlendirme kullanıcı verisini kaybetti').toEqual(
      persisted.map((g) => g.id),
    );
    expect(afterReload[0]?.title, 'depo tohumu okuyor, kullanıcı düzenlemesini değil').toBe(
      'Kullanıcı düzenlemesi',
    );
  });

  it('N7. hazırlık kaydı çekirdek depo değerlendirmesinde EAGER kurulur', async () => {
    vi.resetModules();
    window.localStorage.clear();
    const runtime = (await import(
      '../services/runtimeReadiness'
    )) as typeof import('../services/runtimeReadiness');
    runtime.declareTestRuntimeReady();

    // Yalnızca çekirdek depo modülü yüklenir; hiçbir route/sayfa gezilmez.
    await import('../services/store');

    const snapshot = runtime.getRepositoryReadinessSnapshot() as Record<
      string,
      { status?: string } | null
    >;
    expect(
      Object.keys(snapshot).sort(),
      'smartGoals hazırlık katmanı gezinmeye bağlı — eager kaydedilmiyor',
    ).toEqual(['decisions', 'items', 'smartGoals']);
    expect(snapshot.smartGoals?.status).toBe('ready');
  });
});

describe('İlişkisel bütünlük — uydurma bağ kurulmaz', () => {
  it('N8. var olmayan sütun/iddia hedefi create ve update ile REDDEDİLİR', async () => {
    const { store } = await bootStore('ready');
    const s = api(store);
    const create = fn(s, 'create');
    const update = fn(s, 'update');

    const before = window.localStorage.getItem(SMART_KEY);

    expect(
      () => create(goalRecord({ id: 'sg_bad_pillar', relations: [relation({ targetId: '99' })] })),
      'var olmayan sütun kimliği kabul edildi',
    ).toThrow();
    expect(
      () =>
        create(
          goalRecord({
            id: 'sg_bad_claim',
            relations: [
              relation({
                targetType: 'STRATEGY_CLAIM',
                targetId: 'claim_yok',
                kind: 'MEASURED_BY',
              }),
            ],
          }),
        ),
      'var olmayan iddia kimliği kabul edildi',
    ).toThrow();

    // Aynı hedefe iki kez bağlanmak ikinci kanonik bağ üretir — reddedilmeli.
    expect(
      () => create(goalRecord({ id: 'sg_dup', relations: [relation(), relation()] })),
      'yinelenen ilişki kabul edildi',
    ).toThrow();

    expect(
      window.localStorage.getItem(SMART_KEY),
      'reddedilen yazma ham bayt’ları değiştirdi',
    ).toBe(before);

    // Geçerli kayıt kurulup GEÇERSİZ ilişkiyle güncellenirse de reddedilir.
    create(goalRecord({ id: 'sg_ok', relations: [relation({ targetId: pillarNo })] }));
    const afterCreate = window.localStorage.getItem(SMART_KEY);
    expect(
      () => update('sg_ok', { relations: [relation({ targetId: 'yok-boyle-sutun' })] }),
      'güncellemede geçersiz ilişki kabul edildi',
    ).toThrow();
    expect(window.localStorage.getItem(SMART_KEY), 'reddedilen güncelleme veriyi değiştirdi').toBe(
      afterCreate,
    );
  });

  it('N9. yerel karşılığı olmayan KPI/inisiyatif/bütçe bağı GÖRÜNÜR biçimde doğrulanmamıştır', async () => {
    const { store } = await bootStore('ready');
    const s = api(store);
    const create = fn(s, 'create');

    const external = create(
      goalRecord({
        id: 'sg_dis_referans',
        relations: [
          relation({ targetType: 'KPI', targetId: 'kpi_aktif_ilan', label: 'Aktif ilan sayısı', kind: 'MEASURED_BY', verified: false }),
          relation({ targetType: 'INITIATIVE', targetId: 'ini_ilan_arzi', label: 'İlan arzı büyütme', kind: 'DELIVERED_BY', verified: false }),
          relation({ targetType: 'BUDGET', targetId: 'btc_2027_pazarlama', label: '2027 pazarlama bütçesi', kind: 'FUNDED_BY', verified: false }),
        ],
      }),
    ) as { relations: Relation[] };

    for (const r of external.relations) {
      expect(r.targetId.length, `dış referansın kararlı kimliği yok: ${r.targetType}`).toBeGreaterThan(0);
      expect(r.label.trim().length, `dış referansın etiketi yok: ${r.targetType}`).toBeGreaterThan(0);
      expect(r.verified, `yerel karşılığı olmayan bağ doğrulanmış gösteriliyor: ${r.targetType}`).toBe(
        false,
      );
    }

    // Yerel karşılığı OLAN sütun/iddia bağı doğrulanabilir kalır.
    const local = create(
      goalRecord({
        id: 'sg_yerel_referans',
        relations: [relation({ targetId: pillarNo }), relation({ targetType: 'STRATEGY_CLAIM', targetId: claimId, label: 'Kanonik iddia', kind: 'MEASURED_BY' })],
      }),
    ) as { relations: Relation[] };
    expect(local.relations.every((r) => r.verified), 'kanonik hedefe bağlı ilişki doğrulanmamış').toBe(
      true,
    );
  });

  it('N10. hedef silmek kaskad üretmez — ilişkiler dışa yöneliktir', async () => {
    const { store } = await bootStore('ready');
    const s = api(store);
    fn(s, 'create')(goalRecord({ id: 'sg_silinecek' }));
    fn(s, 'create')(goalRecord({ id: 'sg_kalacak' }));

    const pillarsBefore = STRATEGY_PILLARS.map((p) => p.no);
    fn(s, 'remove')('sg_silinecek');

    const ids = (fn(s, 'all')() as Array<{ id: string }>).map((g) => g.id);
    expect(ids, 'silinen kayıt hâlâ listede').not.toContain('sg_silinecek');
    expect(ids, 'silme başka kaydı da götürdü').toContain('sg_kalacak');
    expect(STRATEGY_PILLARS.map((p) => p.no), 'silme kanonik hedefi de sildi').toEqual(pillarsBefore);
  });
});

describe('Yazma yolu — sahte başarı yok', () => {
  it('N11. kullanıcı düzenlemesi provenance’ı USER yapar ve doğrulamayı düşürür', async () => {
    const { store } = await bootStore('ready');
    const s = api(store);
    const created = fn(s, 'create')(
      goalRecord({ id: 'sg_provenance', provenance: 'SEED', verified: true }),
    ) as { provenance: string; updatedAt: string };

    const updated = fn(s, 'update')('sg_provenance', { title: 'Kullanıcı düzenledi' }) as {
      provenance: string;
      verified: boolean;
      title: string;
      updatedAt: string;
    };

    expect(updated.title).toBe('Kullanıcı düzenledi');
    expect(updated.provenance, 'kullanıcı düzenlemesi SEED olarak kalıyor').toBe('USER');
    expect(updated.verified, 'kullanıcı düzenlemesi doğrulanmış sayılıyor').toBe(false);
    expect(updated.updatedAt >= created.updatedAt, 'updatedAt ilerlemedi').toBe(true);

    // Kalıcı katmana da aynen yansımalı — yalnızca bellekte kalmamalı.
    const persisted = JSON.parse(window.localStorage.getItem(SMART_KEY) as string) as Array<{
      id: string;
      provenance: string;
    }>;
    expect(persisted.find((g) => g.id === 'sg_provenance')?.provenance).toBe('USER');
  });

  it('N12. tarayıcı yazma hatası tipli hatayla kapanır; ham bayt’lar korunur', async () => {
    const { store } = await bootStore('ready');
    const s = api(store);
    const before = window.localStorage.getItem(SMART_KEY);
    expect(before, 'ön koşul: tohum yazılmış olmalı').not.toBeNull();

    const original = window.localStorage.setItem.bind(window.localStorage);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === SMART_KEY) throw new Error('kota aşıldı');
      original(k, v);
    });

    let err: Error | null = null;
    try {
      fn(s, 'create')(goalRecord({ id: 'sg_yazilamaz' }));
    } catch (e) {
      err = e as Error;
    }

    expect(err, 'yazma başarısızken sessizce başarılı olundu').not.toBeNull();
    expect(err?.name, 'yazma hatası tipli değil').toBe('RepositoryWriteError');

    vi.restoreAllMocks();
    expect(window.localStorage.getItem(SMART_KEY), 'başarısız yazma ham veriyi bozdu').toBe(before);
    expect(
      (fn(s, 'all')() as Array<{ id: string }>).map((g) => g.id),
      'iyimser (optimistic) satır bellekte kaldı',
    ).not.toContain('sg_yazilamaz');
  });

  it('N13. hazırlık belirlenmemişken her mutasyon reddedilir ve anahtar YOK kalır', async () => {
    const { runtime, store } = await bootStore('uninitialized');
    expect(runtime.getRuntimeReadiness().status).toBe('uninitialized');
    expect(
      window.localStorage.getItem(SMART_KEY),
      'başlatılmamış durumda SMART tohumu yazılmamalı',
    ).toBeNull();

    const s = api(store);
    for (const [name, call] of [
      ['create', () => fn(s, 'create')(goalRecord({ id: 'sg_engelli' }))],
      ['update', () => fn(s, 'update')('sg_engelli', { title: 'x' })],
      ['remove', () => fn(s, 'remove')('sg_engelli')],
      ['reset', () => fn(s, 'reset')([])],
    ] as Array<[string, () => unknown]>) {
      let err: Error | null = null;
      try {
        call();
      } catch (e) {
        err = e as Error;
      }
      expect(err, `${name} engelli çalışma zamanında sessizce geçti`).not.toBeNull();
      expect(err?.name, `${name} tipli çalışma zamanı hatası fırlatmadı`).toBe(
        'RuntimeBlockedError',
      );
    }

    expect(window.localStorage.getItem(SMART_KEY), 'reddedilen mutasyon anahtarı yarattı').toBeNull();
  });
});

describe('Ad alanı bağımsızlığı ve canlı okuyucu sınırı', () => {
  it('N14. taşıma sürümü 3 kalır ve yeni anahtar taşımaya karışmaz', async () => {
    const migration = await import('../services/migration');
    expect(migration.STORAGE_VERSION, 'depo sürümü P3 ile değişmemeli').toBe(3);

    const src = readFileSync('src/services/migration.ts', 'utf8');
    expect(src.includes('smartGoals'), 'taşıma yeni ad alanına dokunuyor').toBe(false);
    expect(src.includes(SMART_KEY), 'taşıma yeni anahtarı yeniden adlandırıyor/onarıyor').toBe(false);
  });

  it('N15. yeni anahtar mevcut kanonik anahtarları etkilemez', async () => {
    const { store } = await bootStore('ready');
    const itemsBefore = window.localStorage.getItem(ITEMS_KEY);
    const decisionsBefore = window.localStorage.getItem(DECISIONS_KEY);

    fn(api(store), 'create')(goalRecord({ id: 'sg_izole' }));

    expect(window.localStorage.getItem(ITEMS_KEY), 'items anahtarı değişti').toBe(itemsBefore);
    expect(window.localStorage.getItem(DECISIONS_KEY), 'decisions anahtarı değişti').toBe(
      decisionsBefore,
    );
    expect(window.localStorage.getItem(`${SMART_KEY}.quarantine`), 'gereksiz karantina yazıldı').toBeNull();
  });

  it('N16. canlı ürün okuyucuları statik SMART_GOALS/görsel sabitleri import ETMEZ', async () => {
    const productSources = {
      ...(import.meta.glob('../features/**/*.{ts,tsx}', {
        query: '?raw',
        import: 'default',
        eager: true,
      }) as Record<string, string>),
      ...(import.meta.glob('../services/*.ts', {
        query: '?raw',
        import: 'default',
        eager: true,
      }) as Record<string, string>),
    };

    // Tohumu yalnızca kanonik sahip (depo) okuyabilir.
    const allowed = /smartGoalStore\.ts$/;
    const offenders: string[] = [];
    for (const [file, src] of Object.entries(productSources)) {
      if (allowed.test(file)) continue;
      if (/from\s+['"][^'"]*data\/smartGoals['"]/.test(src)) offenders.push(file);
    }

    expect(
      offenders.sort(),
      'canlı okuyucu tohumu doğrudan okuyor — kullanıcı düzenlemesi görünmez kalır',
    ).toEqual([]);
  });
});
