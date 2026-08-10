import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../app/App';
import {
  ASSUMPTIONS_STORAGE_KEY,
  getModuleAssumptions,
  refreshAssumptions,
  saveModuleAssumptions,
} from '../services/assumptionStore';
import { moduleById, type FinanceModule } from '../data/financeModules';
import { derivedBlocked } from '../services/financeService';

/**
 * W3 — FİNANS YAYILIM OMURGASI: 06 (+13) → 15 → 16 → 18.
 *
 * NEDEN BU KOŞUM VAR
 * Ürün boşluk denetimi topolojik bir kusur saptadı: mevcut beş model (12/13/14/
 * 17/20) tek başına iyi çalışan İZOLE hesaplayıcılardır; hiçbiri bir diğerine
 * girdi vermez. 15/16/18 ise yalnızca bozuk kanonik kaynak ve PROXY yüzeyi
 * gösterir, ayrı bir kullanıcı-varsayımı modeli YOKTUR. Senaryo boyutu hiç
 * yoktur. Bu koşum tam olarak bir planlama omurgasını davranışla sınar.
 *
 * BU KOŞUMUN SINAMADIĞI ŞEY (bilinçli sınır)
 * Kanonik çalışma kitabının onarımı DEĞİLDİR. 13 UNREADY, 15/16/18 BLOKE kalır;
 * `usesProxy`, `proxyNote`, `netProxy`/`cashProxy` ve `derivedBlocked()`
 * gerekçeleri birebir korunur (P10). Buradaki hiçbir sayı gerçekleşen, kanonik,
 * denetlenmiş, yasal ya da mali müşavir teyitli DEĞİLDİR.
 *
 * KIRMIZILIK GEREKÇESİ
 * İddiaların tamamı DAVRANIŞSALdır: mevcut yüzeyler (`computeModuleModel`,
 * `moduleById`, route arayüzü) zaten vardır, bu yüzden koşum toplama/çözümleme
 * hatasıyla değil, eksik davranışla kırılır.
 */

vi.mock('echarts', () => ({
  init: () => ({ setOption() {}, resize() {}, dispose() {}, on() {} }),
  graphic: { clipRectByRect: () => ({}) },
}));

/** Ürün modülü yüzeyi genişlemeden de yüklenebilsin diye yol değişkende tutulur. */
const MODELS_PATH = '../domain/financeModels';

type ModelsApi = Record<string, unknown>;

async function models(): Promise<ModelsApi> {
  try {
    return (await import(/* @vite-ignore */ MODELS_PATH)) as ModelsApi;
  } catch (err) {
    return { __missing: `src/domain/financeModels.ts yüklenemedi: ${String(err)}` };
  }
}

function fn(api: ModelsApi, name: string): (...args: never[]) => unknown {
  expect(
    typeof api[name],
    `${name} dışa aktarılmıyor (${String(api.__missing ?? 'modül yüklendi ama yüzey eksik')})`,
  ).toBe('function');
  return api[name] as (...args: never[]) => unknown;
}

/**
 * Türkçe duyarlı küçültme. JS'in `i` bayrağı ASCII katlaması yapar ve noktasız
 * "ı" ile eşleşmez; metin iddialarından önce İ/I eşlemesi elle düzeltilir.
 */
const trLower = (s: string): string => s.replace(/İ/g, 'i').replace(/I/g, 'ı').toLowerCase();

interface Metric {
  key: string;
  label: string;
  value: number;
  unit: string;
  formula: string;
}
interface Row {
  key: string;
  label: string;
  cells: Array<{ label: string; value: number | string }>;
}
interface Upstream {
  moduleId: string;
  label: string;
  note: string;
}
interface Model {
  moduleId: string;
  title: string;
  provenance: string;
  provenanceLabel: string;
  formulaNote: string;
  metrics: Metric[];
  rows: Row[];
  series: {
    kind: string;
    xLabel: string;
    measures: Array<{ key: string; label: string }>;
    points: Array<{ label: string; values: Record<string, number> }>;
  } | null;
  upstream?: Upstream[];
}
interface Issue {
  key: string;
  label: string;
  message: string;
  moduleId?: string;
}
type Result = { ok: true; model: Model } | { ok: false; issues: Issue[] };

type Snapshot = Record<string, Record<string, string>>;

async function compute(
  moduleId: string,
  values: Record<string, string>,
  snapshot?: Snapshot,
): Promise<Result> {
  const api = await models();
  return fn(api, 'computeModuleModel')(
    moduleId as never,
    values as never,
    snapshot as never,
  ) as Result;
}

/** Anlık görüntünün tamamıyla hesaplar — modülün kendi girdileri de oradan gelir. */
async function fromSnapshot(moduleId: string, snap: Snapshot): Promise<Result> {
  return compute(moduleId, snap[moduleId] ?? {}, snap);
}

function ok(r: Result, why = 'model hesaplanamadı'): Model {
  expect(r.ok, `${why}: ${r.ok ? '' : JSON.stringify((r as { issues: Issue[] }).issues)}`).toBe(true);
  return (r as { ok: true; model: Model }).model;
}

function metric(m: Model, key: string): Metric {
  const found = m.metrics.find((x) => x.key === key);
  expect(
    found,
    `"${key}" KPI'sı üretilmedi (mevcut: ${m.metrics.map((x) => x.key).join(', ')})`,
  ).toBeTruthy();
  return found as Metric;
}

function row(m: Model, re: RegExp): Row {
  const found = m.rows.find((r) => re.test(r.label));
  expect(found, `${re} satırı yok (mevcut: ${m.rows.map((r) => r.label).join(' | ')})`).toBeTruthy();
  return found as Row;
}

function cell(r: Row, re: RegExp): number | string {
  const c = r.cells.find((x) => re.test(x.label));
  expect(c, `${r.key} satırında ${re} sütunu yok`).toBeTruthy();
  return (c as { value: number | string }).value;
}

/** Hiçbir sayısal çıktı NaN/Infinity olamaz. */
function assertFinite(m: Model): void {
  for (const k of m.metrics) {
    expect(Number.isFinite(k.value), `${k.key} sonlu değil: ${k.value}`).toBe(true);
  }
  for (const r of m.rows) {
    for (const c of r.cells) {
      if (typeof c.value === 'number') {
        expect(Number.isFinite(c.value), `${r.key}/${c.label} sonlu değil: ${c.value}`).toBe(true);
      }
    }
    for (const c of r.cells) {
      if (typeof c.value === 'string') {
        expect(c.value, `${r.key}/${c.label} metin olarak NaN/Infinity taşıyor`).not.toMatch(
          /NaN|Infinity/,
        );
      }
    }
  }
  for (const p of m.series?.points ?? []) {
    for (const [k, v] of Object.entries(p.values)) {
      expect(Number.isFinite(v), `seri ${p.label}/${k} sonlu değil: ${v}`).toBe(true);
    }
  }
}

/**
 * İDDİA YÜZEYİ — dürüstlük denetimi burada yapılır.
 *
 * `formulaNote` bilinçli olarak "…kanonik kaynak DEĞİLDİR" gibi REDDEDİCİ
 * cümleler taşır; onu yasaklamak dürüstlüğü cezalandırmak olurdu. Bu yüzden
 * denetim etiketler, formüller ve hücre değerleri üzerinde yürür.
 */
function claimSurface(m: Model): string {
  return [
    m.provenanceLabel,
    ...m.metrics.map((k) => `${k.label} :: ${k.formula}`),
    ...m.rows.flatMap((r) => [r.label, ...r.cells.map((c) => String(c.value))]),
    ...(m.series?.measures.map((s) => s.label) ?? []),
    ...(m.upstream ?? []).map((u) => `${u.label} :: ${u.note}`),
  ].join(' | ');
}

function assertHonest(m: Model, id: string): void {
  expect(m.provenance, `${id} kaynağı kullanıcı varsayımı olmalı`).toBe('USER_ASSUMPTION');
  expect(trLower(m.provenanceLabel), `${id} etiketi`).toMatch(/kullanıcı varsayımı/);
  expect(
    trLower(claimSurface(m)),
    `${id} çıktısı kanonik/gerçekleşen/yasal/denetlenmiş gibi sunulamaz`,
  ).not.toMatch(
    /kanonik kaynak|kanonik veri|yasal gerçek|yasal oran|denetlenmiş|resmî beyan|onaylanmış kayıt|mali müşavir onaylı|gerçekleşen veri/,
  );
  expect(
    trLower(m.formulaNote),
    `${id} notu doğrulanmamış kullanıcı varsayımı olduğunu söylemeli`,
  ).toMatch(/varsayım/);
  expect(trLower(m.formulaNote), `${id} notu kanonik olmadığını söylemeli`).toMatch(/değildir/);
}

// ---------------------------------------------------------------------------
// Omurga kimlikleri ve elle doğrulanabilir kanonik girdi kümesi
// ---------------------------------------------------------------------------

const SPINE = {
  revenue: '06-gelir-modelleri',
  tax: '13-vergiler',
  pnl: '15-gelir-tablosu',
  cash: '16-nakit-akisi',
  runway: '18-runway',
} as const;

const SCENARIO_KEY = 'revenue_scenario';
const SCENARIO_VALUES = ['kotumser', 'medyan', 'iyimser'] as const;
type ScenarioId = (typeof SCENARIO_VALUES)[number];

/**
 * 06 girdileri. Taban gelir ve ÜÇ senaryo katsayısının tamamı görünür ZORUNLU
 * kullanıcı varsayımıdır: panel katsayı türetmez, kanonik/proxy değer okumaz.
 */
const revenueInputs = (scenario: string): Record<string, string> => ({
  [SCENARIO_KEY]: scenario,
  scenario_base_revenue: '1000000',
  scenario_factor_kotumser: '0.6',
  scenario_factor_medyan: '1',
  scenario_factor_iyimser: '1.4',
});

/** 13 mevcut sözleşmesiyle aynen kalır: matrah × oran ÷ 100 = 100.000 ₺. */
const TAX_INPUTS = { tax_base: '400000', tax_rate: '25', tax_period_count: '4' };

/** 15'in KENDİ asgari girdileri. */
const PNL_INPUTS = { pnl_cogs: '300000', pnl_opex: '400000' };

/** 16'nın KENDİ asgari girdileri — hiçbiri gizli değer veya cashProxy değildir. */
const CASH_INPUTS = {
  cash_opening: '500000',
  cash_noncash_adjustments: '50000',
  cash_working_capital_change: '150000',
  cash_financing_flow: '0',
  cash_tax_paid: '100000',
};

/** 18'in KENDİ asgari girdileri — ufuk ve nakit tabanı AÇIKÇA kullanıcıdan. */
const RUNWAY_INPUTS = {
  runway_period_months: '3',
  funding_horizon_months: '6',
  cash_floor: '100000',
};

function snapshotFor(scenario: string, over: Snapshot = {}): Snapshot {
  return {
    [SPINE.revenue]: revenueInputs(scenario),
    [SPINE.tax]: { ...TAX_INPUTS },
    [SPINE.pnl]: { ...PNL_INPUTS },
    [SPINE.cash]: { ...CASH_INPUTS },
    [SPINE.runway]: { ...RUNWAY_INPUTS },
    ...over,
  };
}

/**
 * Elle doğrulanmış beklenen değerler.
 *
 *   gelir(s)  = 1.000.000 × katsayı(s)
 *   brüt      = gelir − 300.000
 *   vergi ÖNCESİ = gelir − 300.000 − 400.000
 *   vergi (13) = 400.000 × %25 = 100.000  (matrah AYRI kullanıcı varsayımıdır)
 *   net       = vergi öncesi − 100.000
 *   nakit değişimi = net + 100.000 (vergi gideri geri ekleme)
 *                        − 100.000 (dönemde ödenen vergi)
 *                        + 50.000  (nakit dışı)
 *                        − 150.000 (işletme sermayesi artışı)
 *                        + 0       (finansman)
 *                  = net − 100.000
 *   dönem sonu nakit = 500.000 + nakit değişimi
 */
const EXPECTED: Record<ScenarioId, { revenue: number; pretax: number; net: number; change: number; ending: number }> = {
  kotumser: { revenue: 600_000, pretax: -100_000, net: -200_000, change: -300_000, ending: 200_000 },
  medyan: { revenue: 1_000_000, pretax: 300_000, net: 200_000, change: 100_000, ending: 600_000 },
  iyimser: { revenue: 1_400_000, pretax: 700_000, net: 600_000, change: 500_000, ending: 1_000_000 },
};

const TAX_AMOUNT = 100_000;

function clearStorage(): void {
  window.localStorage.removeItem(ASSUMPTIONS_STORAGE_KEY);
  window.localStorage.removeItem(`${ASSUMPTIONS_STORAGE_KEY}.quarantine`);
  refreshAssumptions();
}

beforeEach(clearStorage);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearStorage();
});

// ---------------------------------------------------------------------------
// P1–P3 · Senaryo boyutu 06'da doğar
// ---------------------------------------------------------------------------

describe('P · 06 Gelir Modelleri — açık senaryo boyutu', () => {
  it('P1. 06 üç değerli AÇIK senaryo seçicisi ve zorunlu taban/katsayı girdileri taşır', () => {
    const m = moduleById(SPINE.revenue) as FinanceModule;
    const keys = m.assumptions.map((a) => a.key);

    for (const k of [
      SCENARIO_KEY,
      'scenario_base_revenue',
      'scenario_factor_kotumser',
      'scenario_factor_medyan',
      'scenario_factor_iyimser',
    ]) {
      expect(keys, `06 girdi şemasında "${k}" yok`).toContain(k);
    }

    const scenario = m.assumptions.find((a) => a.key === SCENARIO_KEY) as
      | (FinanceModule['assumptions'][number] & {
          options?: Array<{ value: string; label: string }>;
        })
      | undefined;
    expect(scenario, 'senaryo girdisi tanımlı değil').toBeTruthy();
    expect(scenario!.value, 'senaryo kanonik değeri uydurulmuş').toBeNull();
    expect(
      scenario!.options,
      'senaryo AÇIK bir seçenek kümesi taşımalı (serbest metin değil)',
    ).toBeTruthy();
    expect(
      scenario!.options!.map((o) => o.value),
      'senaryo makine değerleri tam olarak kotumser/medyan/iyimser olmalı',
    ).toEqual([...SCENARIO_VALUES]);
    expect(
      scenario!.options!.map((o) => o.label),
      'senaryo görünen etiketleri Türkçe olmalı',
    ).toEqual(['Kötümser', 'Medyan', 'İyimser']);

    // Taban gelir ve üç katsayı da uydurma değer taşımaz.
    for (const a of m.assumptions) {
      expect(a.value, `${a.key} kanonik değer uydurmuş`).toBeNull();
      expect(a.unit.length, `${a.key} birimsiz`).toBeGreaterThan(0);
    }
  });

  it('P2. senaryo seçilmeden ya da geçersiz seçimle 06 modeli ÜRETİLMEZ', async () => {
    const empty = await fromSnapshot(SPINE.revenue, snapshotFor(''));
    expect(empty.ok, 'senaryo seçilmeden model üretilemez — sessiz varsayılan yok').toBe(false);
    const emptyIssues = (empty as { ok: false; issues: Issue[] }).issues;
    expect(
      emptyIssues.some((i) => i.key === SCENARIO_KEY),
      `gerekçe senaryo alanını göstermeli (verilen: ${emptyIssues.map((i) => i.key).join(', ')})`,
    ).toBe(true);

    for (const bad of ['orta', 'KOTUMSER', 'medyan ', '1']) {
      const r = await fromSnapshot(SPINE.revenue, snapshotFor(bad));
      expect(r.ok, `geçersiz senaryo değeri kabul edilemez: "${bad}"`).toBe(false);
    }

    // Katsayılardan biri eksikse de model üretilmez: üçü de zorunludur.
    for (const missing of [
      'scenario_factor_kotumser',
      'scenario_factor_medyan',
      'scenario_factor_iyimser',
      'scenario_base_revenue',
    ]) {
      const values = revenueInputs('medyan');
      delete values[missing];
      const r = await fromSnapshot(SPINE.revenue, snapshotFor('medyan', { [SPINE.revenue]: values }));
      expect(r.ok, `${missing} eksikken model üretilemez`).toBe(false);
      const issues = (r as { ok: false; issues: Issue[] }).issues;
      expect(
        issues.some((i) => i.key === missing),
        `gerekçe "${missing}" alanını göstermeli`,
      ).toBe(true);
    }
  });

  it('P3. üç senaryo AYRI ve belirlenimci gelir üretir; seçim ve katsayı görünür', async () => {
    for (const s of SCENARIO_VALUES) {
      const m = ok(await fromSnapshot(SPINE.revenue, snapshotFor(s)), `06/${s}`);
      expect(metric(m, 'scenarioRevenue').value, `${s} senaryo geliri`).toBe(EXPECTED[s].revenue);
      expect(metric(m, 'baseRevenue').value, 'taban gelir kullanıcı girdisidir').toBe(1_000_000);

      const factor = metric(m, 'appliedFactor');
      expect(factor.value, `${s} katsayısı`).toBe({ kotumser: 0.6, medyan: 1, iyimser: 1.4 }[s]);

      // Seçilen senaryo ADI çıktıda ve formülde görünür olmalı.
      const label = { kotumser: 'Kötümser', medyan: 'Medyan', iyimser: 'İyimser' }[s];
      const visible = `${metric(m, 'scenarioRevenue').formula} ${factor.formula} ${claimSurface(m)}`;
      expect(trLower(visible), `${s}: seçili senaryo adı görünmüyor`).toContain(trLower(label));
      expect(trLower(visible), `${s}: makine değeri görünmüyor`).toContain(s);

      assertHonest(m, `06/${s}`);
      assertFinite(m);
    }

    // Üç sonuç birbirinden FARKLI olmalı; senaryo boyutu sahte olamaz.
    const revenues = await Promise.all(
      SCENARIO_VALUES.map(async (s) => metric(ok(await fromSnapshot(SPINE.revenue, snapshotFor(s))), 'scenarioRevenue').value),
    );
    expect(new Set(revenues).size, 'üç senaryo aynı sayıyı veriyor').toBe(3);
    expect(revenues[0], 'kötümser < medyan').toBeLessThan(revenues[1]);
    expect(revenues[1], 'medyan < iyimser').toBeLessThan(revenues[2]);

    // Belirlenimcilik: aynı anlık görüntü aynı çıktıyı verir.
    const a = ok(await fromSnapshot(SPINE.revenue, snapshotFor('medyan')));
    const b = ok(await fromSnapshot(SPINE.revenue, snapshotFor('medyan')));
    expect(b.metrics, 'aynı girdi aynı çıktıyı vermeli').toEqual(a.metrics);
    expect(b.rows).toEqual(a.rows);
  });
});

// ---------------------------------------------------------------------------
// P4–P6 · Zincir: 13 → 15 → 16 → 18
// ---------------------------------------------------------------------------

describe('P · 13 → 15 → 16 → 18 yayılımı', () => {
  it('P4. 13 vergi tutarı 15 vergi satırına geçer ve net sonucu değiştirir', async () => {
    const snap = snapshotFor('medyan');
    const m = ok(await fromSnapshot(SPINE.pnl, snap), '15');

    expect(metric(m, 'revenue').value, '15 geliri 06 senaryo gelirinden gelir').toBe(
      EXPECTED.medyan.revenue,
    );
    expect(metric(m, 'pretaxResult').value, 'vergi öncesi sonuç').toBe(EXPECTED.medyan.pretax);
    expect(metric(m, 'taxExpense').value, '13 modülünün vergi tutarı').toBe(TAX_AMOUNT);
    expect(metric(m, 'netResult').value, 'net sonuç = vergi öncesi − vergi').toBe(EXPECTED.medyan.net);

    // Yukarı akış modülleri ADIYLA gösterilmeli.
    const upstreamIds = (m.upstream ?? []).map((u) => u.moduleId);
    expect(upstreamIds, '15 yukarı akışı 06’yı bildirmeli').toContain(SPINE.revenue);
    expect(upstreamIds, '15 yukarı akışı 13’ü bildirmeli').toContain(SPINE.tax);

    const taxFormula = metric(m, 'taxExpense').formula;
    expect(taxFormula, 'vergi satırının formülü 13 modülünü adıyla anmalı').toMatch(/13/);
    expect(trLower(taxFormula), 'vergi satırı vergi olduğunu söylemeli').toMatch(/vergi/);
    const revenueFormula = metric(m, 'revenue').formula;
    expect(revenueFormula, 'gelir satırının formülü 06 modülünü adıyla anmalı').toMatch(/06/);

    // Vergi oranı ASLA kanonik/yasal diye sunulmaz; not mali müşavir teyidini ister.
    assertHonest(m, '15');
    expect(trLower(m.formulaNote), '15 notu vergi oranının doğrulanmadığını söylemeli').toMatch(
      /mali müşavir|doğrulanmamış/,
    );

    // Vergi DEĞİŞİNCE net sonuç değişir — satır gerçekten bağlıdır.
    const higherTax = snapshotFor('medyan', {
      [SPINE.tax]: { ...TAX_INPUTS, tax_rate: '50' },
    });
    const m2 = ok(await fromSnapshot(SPINE.pnl, higherTax), '15/%50');
    expect(metric(m2, 'taxExpense').value, '%50 oran → 200.000 ₺ vergi').toBe(200_000);
    expect(metric(m2, 'pretaxResult').value, 'vergi öncesi sonuç DEĞİŞMEMELİ').toBe(
      EXPECTED.medyan.pretax,
    );
    expect(metric(m2, 'netResult').value, 'net sonuç vergi kadar düşmeli').toBe(100_000);

    // 13'ün KENDİ modeli bu paketle değişmez.
    const tax = ok(await compute(SPINE.tax, TAX_INPUTS), '13');
    expect(metric(tax, 'taxAmount').value).toBe(TAX_AMOUNT);
    expect(tax.rows.length, '13 ödeme takvimi 4 dönem').toBe(4);
    assertFinite(m);
    assertFinite(m2);
  });

  it('P5. 15 çıktısı 16’ya geçer; vergi TAM BİR KEZ sayılır, nakit açık girdilerden çıkar', async () => {
    const snap = snapshotFor('medyan');
    const m = ok(await fromSnapshot(SPINE.cash, snap), '16');

    expect(metric(m, 'netResultFromPnl').value, '16 net sonucu 15’ten alır').toBe(
      EXPECTED.medyan.net,
    );
    expect(metric(m, 'openingCash').value, 'açılış nakdi AÇIK kullanıcı girdisidir').toBe(500_000);
    expect(metric(m, 'periodCashChange').value, 'dönem nakit değişimi').toBe(EXPECTED.medyan.change);
    expect(metric(m, 'endingCash').value, 'dönem sonu nakit = açılış + değişim').toBe(
      EXPECTED.medyan.ending,
    );

    // ÇİFT SAYIM YOK — mutabakat kimliği:
    //   değişim = net + vergi gideri geri ekleme − ödenen vergi + nakit dışı
    //             − işletme sermayesi değişimi + finansman
    const identity =
      EXPECTED.medyan.net + TAX_AMOUNT - TAX_AMOUNT + 50_000 - 150_000 + 0;
    expect(metric(m, 'periodCashChange').value, 'mutabakat kimliği tutmalı').toBe(identity);
    expect(
      metric(m, 'periodCashChange').value,
      'vergi ikinci kez düşülmüş (çift sayım)',
    ).not.toBe(identity - TAX_AMOUNT);

    // Vergi ADIYLA anılan bir nakit satırı olarak görünür, ama net sonuçtaki
    // tahakkuk geri eklenerek tam bir kez sayılır.
    const addBack = row(m, /geri ekle/i);
    expect(Number(cell(addBack, /tutar/i)), 'vergi gideri geri eklemesi +100.000').toBe(TAX_AMOUNT);
    const paid = row(m, /ödenen vergi|vergi ödeme/i);
    expect(Number(cell(paid, /tutar/i)), 'dönemde ödenen vergi nakit çıkışıdır').toBe(-TAX_AMOUNT);
    expect(
      trLower(`${addBack.label} ${addBack.cells.map((c) => c.value).join(' ')}`),
      'geri ekleme 15 net sonucuna atıf yapmalı',
    ).toMatch(/15|net sonuç/);

    expect((m.upstream ?? []).map((u) => u.moduleId), '16 yukarı akışı 15’i bildirmeli').toContain(
      SPINE.pnl,
    );
    expect((m.upstream ?? []).map((u) => u.moduleId), '16 yukarı akışı 13’ü bildirmeli').toContain(
      SPINE.tax,
    );

    // Tahakkuk ≠ ödeme durumunda fark AÇIKÇA nakde yansır (gizli düzeltme yok).
    const partial = snapshotFor('medyan', {
      [SPINE.cash]: { ...CASH_INPUTS, cash_tax_paid: '40000' },
    });
    const m2 = ok(await fromSnapshot(SPINE.cash, partial), '16/kısmi ödeme');
    expect(
      metric(m2, 'periodCashChange').value,
      'ödenmeyen 60.000 ₺ vergi nakitte KALIR',
    ).toBe(EXPECTED.medyan.change + 60_000);

    assertHonest(m, '16');
    assertFinite(m);
    assertFinite(m2);
  });

  it('P6. 16 nakit/burn 18’e geçer: yakım varsa SONLU runway, yoksa dürüst TANIMSIZ', async () => {
    // (a) Yakım VAR — kötümser senaryoda nakit değişimi negatiftir.
    const burn = ok(await fromSnapshot(SPINE.runway, snapshotFor('kotumser')), '18/kotumser');
    expect(metric(burn, 'endingCash').value, '18 nakdi 16’dan alır').toBe(
      EXPECTED.kotumser.ending,
    );
    expect(metric(burn, 'periodBurn').value, 'dönem yakımı = −nakit değişimi').toBe(300_000);
    expect(metric(burn, 'monthlyBurn').value, 'aylık yakım = dönem yakımı ÷ dönem ayı').toBe(
      100_000,
    );
    const runway = metric(burn, 'runwayMonths');
    expect(runway.value, 'runway = dönem sonu nakit ÷ aylık yakım').toBe(2);
    expect(Number.isFinite(runway.value), 'runway sonlu olmalı').toBe(true);
    expect(runway.formula, 'runway formülü açık olmalı').toMatch(/÷|\//);

    // Finansman ihtiyacı AÇIK ufuk ve AÇIK nakit tabanı ile hesaplanır.
    const need = metric(burn, 'fundingNeed');
    expect(need.value, 'ihtiyaç = taban + aylık yakım × ufuk − dönem sonu nakit').toBe(500_000);
    expect(need.formula, 'ufuk formülde görünmeli').toMatch(/6|ufuk/i);
    expect((burn.upstream ?? []).map((u) => u.moduleId), '18 yukarı akışı 16’yı bildirmeli').toContain(
      SPINE.cash,
    );
    assertHonest(burn, '18/kotumser');
    assertFinite(burn);

    // (b) Yakım YOK — pozitif nakit değişiminde Infinity veya sahte ay sayısı YOK.
    const noBurn = ok(await fromSnapshot(SPINE.runway, snapshotFor('medyan')), '18/medyan');
    expect(
      noBurn.metrics.some((k) => k.key === 'runwayMonths'),
      'yakım yokken sahte bir runway ay sayısı üretilemez',
    ).toBe(false);
    const runwayRow = row(noBurn, /runway/i);
    const runwayCell = cell(runwayRow, /runway|ay/i);
    expect(typeof runwayCell, 'yakım yokken runway sayı olarak verilemez').toBe('string');
    expect(String(runwayCell), 'durum açıkça TANIMSIZ olmalı').toMatch(/TANIMSIZ|tanımsız/);
    expect(String(runwayCell), 'gerekçe nakit yakımı olmadığını söylemeli').toMatch(
      /yakım yok|yakımı yok/i,
    );
    expect(JSON.stringify(noBurn), 'Infinity/NaN sızmamalı').not.toMatch(/Infinity|NaN|null,"unit"/);
    expect(metric(noBurn, 'periodBurn').value, 'yakım yokken dönem yakımı 0').toBe(0);
    expect(metric(noBurn, 'fundingNeed').value, 'nakit tabanın üstündeyken ihtiyaç 0').toBe(0);
    assertFinite(noBurn);

    // (c) Nakit değişimi TAM SIFIR — sınır durumu da Infinity üretmez.
    const flat = snapshotFor('medyan', {
      [SPINE.cash]: { ...CASH_INPUTS, cash_working_capital_change: '250000' },
    });
    const zero = ok(await fromSnapshot(SPINE.cash, flat), '16/sıfır değişim');
    expect(metric(zero, 'periodCashChange').value, 'nakit değişimi tam sıfır').toBe(0);
    const zeroRunway = ok(await fromSnapshot(SPINE.runway, flat), '18/sıfır değişim');
    expect(
      zeroRunway.metrics.some((k) => k.key === 'runwayMonths'),
      'sıfır değişimde runway ay sayısı üretilemez',
    ).toBe(false);
    expect(JSON.stringify(zeroRunway)).not.toMatch(/Infinity|NaN/);
    assertFinite(zeroRunway);
  });
});

// ---------------------------------------------------------------------------
// P7 · Tek senaryo değişikliği tüm zinciri yeniden hesaplar
// ---------------------------------------------------------------------------

describe('P · senaryo değişimi tek anlık görüntüden yayılır', () => {
  it('P7. YALNIZ 06 senaryosu değişince 15/16/18 beklenen yönde değişir, diğer girdiler bayt-birebir kalır', async () => {
    // Tam anlık görüntü depoya kaydedilir.
    saveModuleAssumptions(SPINE.revenue, revenueInputs('kotumser'), 'Kullanıcı (panel)');
    saveModuleAssumptions(SPINE.tax, TAX_INPUTS, 'Kullanıcı (panel)');
    saveModuleAssumptions(SPINE.pnl, PNL_INPUTS, 'Kullanıcı (panel)');
    saveModuleAssumptions(SPINE.cash, CASH_INPUTS, 'Kullanıcı (panel)');
    saveModuleAssumptions(SPINE.runway, RUNWAY_INPUTS, 'Kullanıcı (panel)');
    refreshAssumptions();

    const rawBefore = window.localStorage.getItem(ASSUMPTIONS_STORAGE_KEY) ?? '';
    expect(rawBefore.length, 'anlık görüntü saklanmadı').toBeGreaterThan(0);

    const readSnapshot = (): Snapshot =>
      Object.fromEntries(
        Object.values(SPINE).map((id) => [
          id,
          Object.fromEntries(
            Object.entries(getModuleAssumptions(id)).map(([k, v]) => [k, v.value]),
          ),
        ]),
      );

    const before = readSnapshot();
    const pnl0 = ok(await fromSnapshot(SPINE.pnl, before), '15/kotumser');
    const cash0 = ok(await fromSnapshot(SPINE.cash, before), '16/kotumser');
    const rw0 = ok(await fromSnapshot(SPINE.runway, before), '18/kotumser');
    expect(metric(pnl0, 'netResult').value).toBe(EXPECTED.kotumser.net);
    expect(metric(cash0, 'endingCash').value).toBe(EXPECTED.kotumser.ending);
    expect(metric(rw0, 'runwayMonths').value).toBe(2);

    // YALNIZCA senaryo değişir.
    saveModuleAssumptions(SPINE.revenue, { [SCENARIO_KEY]: 'iyimser' }, 'Kullanıcı (panel)');
    refreshAssumptions();

    const parsedBefore = JSON.parse(rawBefore) as Record<
      string,
      Record<string, { value: string; updatedAt?: string; enteredBy?: string }>
    >;
    const parsedAfter = JSON.parse(
      window.localStorage.getItem(ASSUMPTIONS_STORAGE_KEY) ?? '',
    ) as typeof parsedBefore;

    expect(Object.keys(parsedAfter).sort(), 'modül kümesi değişmemeli').toEqual(
      Object.keys(parsedBefore).sort(),
    );
    for (const [moduleId, entries] of Object.entries(parsedBefore)) {
      for (const [key, entry] of Object.entries(entries)) {
        if (moduleId === SPINE.revenue && key === SCENARIO_KEY) continue;
        expect(
          JSON.stringify(parsedAfter[moduleId]?.[key]),
          `senaryo kaydı ${moduleId}/${key} kaydını yeniden yazdı`,
        ).toBe(JSON.stringify(entry));
      }
    }
    expect(parsedAfter[SPINE.revenue][SCENARIO_KEY].value, 'senaryo güncellenmeli').toBe('iyimser');

    const after = readSnapshot();
    const pnl1 = ok(await fromSnapshot(SPINE.pnl, after), '15/iyimser');
    const cash1 = ok(await fromSnapshot(SPINE.cash, after), '16/iyimser');
    const rw1 = ok(await fromSnapshot(SPINE.runway, after), '18/iyimser');

    expect(metric(pnl1, 'revenue').value, '06 geliri artmalı').toBe(EXPECTED.iyimser.revenue);
    expect(metric(pnl1, 'netResult').value, '15 net sonucu artmalı').toBe(EXPECTED.iyimser.net);
    expect(metric(pnl1, 'netResult').value).toBeGreaterThan(metric(pnl0, 'netResult').value);
    expect(metric(cash1, 'endingCash').value, '16 dönem sonu nakdi artmalı').toBe(
      EXPECTED.iyimser.ending,
    );
    expect(metric(cash1, 'endingCash').value).toBeGreaterThan(metric(cash0, 'endingCash').value);
    expect(metric(pnl1, 'taxExpense').value, 'vergi girdisi değişmediği için sabit kalmalı').toBe(
      TAX_AMOUNT,
    );
    expect(
      rw1.metrics.some((k) => k.key === 'runwayMonths'),
      'iyimser senaryoda yakım kalmaz — sahte runway üretilemez',
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// P8–P9 · Kapalı devre ve saf alan (domain) sözleşmesi
// ---------------------------------------------------------------------------

describe('P · kapalı devre yayılım', () => {
  it('P8. eksik/geçersiz yukarı akış TÜM aşağı akışları adıyla kapatır; kısmi sayı üretilmez', async () => {
    const cases: Array<{ why: string; snap: Snapshot; origin: string; key: string; affected: string[] }> = [
      {
        why: 'senaryo seçilmedi',
        snap: snapshotFor(''),
        origin: SPINE.revenue,
        key: SCENARIO_KEY,
        affected: [SPINE.revenue, SPINE.pnl, SPINE.cash, SPINE.runway],
      },
      {
        why: 'senaryo katsayısı geçersiz',
        snap: snapshotFor('medyan', {
          [SPINE.revenue]: { ...revenueInputs('medyan'), scenario_factor_medyan: 'bir buçuk' },
        }),
        origin: SPINE.revenue,
        key: 'scenario_factor_medyan',
        affected: [SPINE.revenue, SPINE.pnl, SPINE.cash, SPINE.runway],
      },
      {
        why: '13 vergi oranı eksik',
        snap: snapshotFor('medyan', { [SPINE.tax]: { tax_base: '400000', tax_period_count: '4' } }),
        origin: SPINE.tax,
        key: 'tax_rate',
        affected: [SPINE.pnl, SPINE.cash, SPINE.runway],
      },
      {
        why: '15 OPEX girdisi eksik',
        snap: snapshotFor('medyan', { [SPINE.pnl]: { pnl_cogs: '300000' } }),
        origin: SPINE.pnl,
        key: 'pnl_opex',
        affected: [SPINE.pnl, SPINE.cash, SPINE.runway],
      },
      {
        why: '16 açılış nakdi eksik',
        snap: snapshotFor('medyan', {
          [SPINE.cash]: { ...CASH_INPUTS, cash_opening: '' },
        }),
        origin: SPINE.cash,
        key: 'cash_opening',
        affected: [SPINE.cash, SPINE.runway],
      },
      {
        why: '18 dönem uzunluğu sıfır',
        snap: snapshotFor('kotumser', {
          [SPINE.runway]: { ...RUNWAY_INPUTS, runway_period_months: '0' },
        }),
        origin: SPINE.runway,
        key: 'runway_period_months',
        affected: [SPINE.runway],
      },
    ];

    for (const c of cases) {
      for (const id of c.affected) {
        const r = await fromSnapshot(id, c.snap);
        expect(r.ok, `${c.why}: ${id} kısmi sonuç üretti`).toBe(false);
        const issues = (r as { ok: false; issues: Issue[] }).issues;
        expect(issues.length, `${c.why}: ${id} gerekçe vermedi`).toBeGreaterThan(0);
        expect(
          issues.some((i) => i.key === c.key),
          `${c.why}: ${id} gerekçesi "${c.key}" alanını göstermeli (verilen: ${issues
            .map((i) => i.key)
            .join(', ')})`,
        ).toBe(true);

        const originModule = moduleById(c.origin) as FinanceModule;
        const text = issues.map((i) => i.message).join(' ');
        if (id !== c.origin) {
          expect(
            issues.some((i) => i.moduleId === c.origin),
            `${c.why}: ${id} gerekçesi kaynak modülü tiplenmiş olarak bildirmeli`,
          ).toBe(true);
          expect(text, `${c.why}: ${id} gerekçesi kaynak modülü adıyla anmalı`).toMatch(
            new RegExp(originModule.code),
          );
        }
        for (const i of issues) {
          expect(i.message.length, `${c.why}: gerekçe somut olmalı`).toBeGreaterThan(10);
          const panelText = i.message.replace(/“[^”]*”/g, '“…”');
          expect(panelText, `${c.why}: panel kendi NaN/Infinity değerini sızdıramaz`).not.toMatch(
            /NaN|Infinity/,
          );
        }
      }

      // Yukarı akışın SAĞLAM kalan kısmı hâlâ hesaplanabilmelidir: kapanma
      // zinciri aşağı doğrudur, yukarı doğru DEĞİL.
      if (c.origin !== SPINE.revenue) {
        expect((await fromSnapshot(SPINE.revenue, c.snap)).ok, `${c.why}: 06 gereksiz yere kapandı`).toBe(
          true,
        );
      }
    }
  });

  it('P9. alan katmanı SAFtır: depo okumaz, anlık görüntüden hesaplar, tekrarlanabilir', async () => {
    // (a) Depo BOŞ ama anlık görüntü tam → hesap yapılır (gizli depo okuması yok).
    clearStorage();
    expect(getModuleAssumptions(SPINE.pnl), 'depo boş olmalı').toEqual({});
    const fromArg = ok(await fromSnapshot(SPINE.pnl, snapshotFor('medyan')), '15/argümandan');
    expect(metric(fromArg, 'netResult').value).toBe(EXPECTED.medyan.net);

    // (b) Depo DOLU ama anlık görüntü boş → hesap YAPILMAZ.
    saveModuleAssumptions(SPINE.revenue, revenueInputs('medyan'), 'Kullanıcı (panel)');
    saveModuleAssumptions(SPINE.tax, TAX_INPUTS, 'Kullanıcı (panel)');
    refreshAssumptions();
    const fromStore = await compute(SPINE.pnl, PNL_INPUTS, {});
    expect(
      fromStore.ok,
      'saf alan fonksiyonu depoyu örtük okuyor — yayılım anlık görüntüye bağlı değil',
    ).toBe(false);

    // (c) Aynı anlık görüntü her çağrıda aynı sonucu verir (saat/rastgelelik yok).
    const snap = snapshotFor('kotumser');
    for (const id of [SPINE.pnl, SPINE.cash, SPINE.runway]) {
      const first = ok(await fromSnapshot(id, snap), `${id}/1`);
      const second = ok(await fromSnapshot(id, snap), `${id}/2`);
      expect(second.metrics, `${id} belirlenimci değil`).toEqual(first.metrics);
      expect(second.rows, `${id} satırları belirlenimci değil`).toEqual(first.rows);
      expect(second.series, `${id} serisi belirlenimci değil`).toEqual(first.series);
    }
  });
});

// ---------------------------------------------------------------------------
// P10 · Kanonik/PROXY dürüstlüğü hiç oynamaz
// ---------------------------------------------------------------------------

describe('P · kanonik hazırlık ve PROXY dürüstlüğü korunur', () => {
  it('P10. 13/15/16/18 hazırlık, kaynak, proxy ve bloke gerekçeleri kayıt ÖNCESİ ve SONRASI aynıdır', async () => {
    const watched = [SPINE.tax, SPINE.pnl, SPINE.cash, SPINE.runway];
    const snapshotFacts = () =>
      watched.map((id) => {
        const m = moduleById(id) as FinanceModule;
        return JSON.stringify({
          id,
          readiness: m.readiness,
          sourceMapping: m.sourceMapping,
          valueNature: m.valueNature,
          usesProxy: m.usesProxy,
          proxyNote: m.proxyNote,
          dataQualityNotes: m.dataQualityNotes,
          chartAvailable: m.chartAvailable,
          dependsOn: m.dependsOn,
          missingFields: m.missingFields,
          blocked: derivedBlocked(m),
        });
      });

    const before = snapshotFacts();

    // Sözleşmenin kendisi: 13 UNREADY ve kaynaksız; 15/16/18 BLOKE ve proxy'li.
    const tax = moduleById(SPINE.tax) as FinanceModule;
    expect(tax.readiness, '13 hazırlığı değişmemeli').toBe('UNREADY');
    expect(tax.sourceMapping, '13 kanonik kaynak iddia edemez').toEqual([]);
    for (const id of [SPINE.pnl, SPINE.cash, SPINE.runway]) {
      const m = moduleById(id) as FinanceModule;
      expect(m.readiness, `${id} BLOKE kalmalı`).toBe('BLOCKED');
      expect(m.usesProxy, `${id} proxy uyarısını kaybetti`).toBe(true);
      expect(m.proxyNote, `${id} proxy notunu kaybetti`).toBeTruthy();
      expect(derivedBlocked(m).blocked, `${id} kaynak türevi bloke kalmalı`).toBe(true);
    }

    // Tam anlık görüntü kaydedilir ve yayılım başarıyla hesaplanır.
    saveModuleAssumptions(SPINE.revenue, revenueInputs('iyimser'), 'Kullanıcı (panel)');
    saveModuleAssumptions(SPINE.tax, TAX_INPUTS, 'Kullanıcı (panel)');
    saveModuleAssumptions(SPINE.pnl, PNL_INPUTS, 'Kullanıcı (panel)');
    saveModuleAssumptions(SPINE.cash, CASH_INPUTS, 'Kullanıcı (panel)');
    saveModuleAssumptions(SPINE.runway, RUNWAY_INPUTS, 'Kullanıcı (panel)');
    refreshAssumptions();
    ok(await fromSnapshot(SPINE.cash, snapshotFor('iyimser')), '16 yayılımı');

    expect(snapshotFacts(), 'kayıt/yayılım kanonik gerçekleri değiştirdi').toEqual(before);
    for (const a of (moduleById(SPINE.pnl) as FinanceModule).assumptions) {
      expect(a.value, `${a.key} kanonik değeri doldurulmuş`).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------
// P11–P12 · Arayüz: seçici, kalıcılık, türetme ve korunan uyarılar
// ---------------------------------------------------------------------------

const norm = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

function renderModule(id: string) {
  return render(
    <MemoryRouter initialEntries={[`/finans/${id}`]}>
      <App />
    </MemoryRouter>,
  );
}

describe('P · arayüz — erişilebilir senaryo seçimi ve görünür türetme', () => {
  it('P11. 06 sayfasında erişilebilir senaryo seçicisi vardır, saklanır ve geliri yeniden hesaplar', async () => {
    const { container, unmount } = renderModule(SPINE.revenue);
    await within(container).findByRole('heading', { level: 1 });

    const select = within(container).getByLabelText(/Gelir senaryosu/i) as HTMLSelectElement;
    expect(select.tagName, 'senaryo bir seçim kontrolü olmalı').toBe('SELECT');
    expect(select.value, 'senaryo sessiz varsayılanla dolu başlamamalı').toBe('');
    expect(
      Array.from(select.options).map((o) => o.value),
      'boş seçim + üç senaryo sunulmalı',
    ).toEqual(['', ...SCENARIO_VALUES]);
    expect(
      Array.from(select.options)
        .map((o) => o.textContent ?? '')
        .join(' '),
      'Türkçe senaryo etiketleri görünmeli',
    ).toMatch(/Kötümser[\s\S]*Medyan[\s\S]*İyimser/);

    for (const [re, value] of [
      [/Taban dönem geliri/i, '1000000'],
      [/Kötümser senaryo katsayısı/i, '0.6'],
      [/Medyan senaryo katsayısı/i, '1'],
      [/İyimser senaryo katsayısı/i, '1.4'],
    ] as Array<[RegExp, string]>) {
      fireEvent.change(within(container).getByLabelText(re), { target: { value } });
    }
    fireEvent.change(select, { target: { value: 'iyimser' } });
    fireEvent.click(within(container).getByRole('button', { name: /Varsayımları kaydet/i }));

    expect(getModuleAssumptions(SPINE.revenue)[SCENARIO_KEY]?.value, 'senaryo saklanmalı').toBe(
      'iyimser',
    );
    const text = norm(container.textContent);
    expect(text, 'seçilen senaryonun geliri ekranda görünmeli').toMatch(/1\.400\.000/);
    expect(text, 'seçili senaryo adı ekranda görünmeli').toMatch(/İyimser/);
    expect(text, 'çıktı kullanıcı varsayımı olarak etiketlenmeli').toMatch(/Kullanıcı varsayımı/i);
    expect(text, 'NaN/Infinity sızmamalı').not.toMatch(/NaN|Infinity/);
    unmount();

    // Yeniden yükleme benzetimi: seçim kayıpsız geri gelir.
    refreshAssumptions();
    const second = renderModule(SPINE.revenue);
    await within(second.container).findByRole('heading', { level: 1 });
    expect(
      (within(second.container).getByLabelText(/Gelir senaryosu/i) as HTMLSelectElement).value,
      'senaryo yeniden yüklemede korunmalı',
    ).toBe('iyimser');
    expect(norm(second.container.textContent), 'çıktı yeniden yüklemede korunmalı').toMatch(
      /1\.400\.000/,
    );
  });

  it('P12. 15/16/18 sayfaları hesaplanan modeli ve türetmeyi gösterirken BLOKE/PROXY uyarısını KORUR', async () => {
    saveModuleAssumptions(SPINE.revenue, revenueInputs('kotumser'), 'Kullanıcı (panel)');
    saveModuleAssumptions(SPINE.tax, TAX_INPUTS, 'Kullanıcı (panel)');
    saveModuleAssumptions(SPINE.pnl, PNL_INPUTS, 'Kullanıcı (panel)');
    saveModuleAssumptions(SPINE.cash, CASH_INPUTS, 'Kullanıcı (panel)');
    saveModuleAssumptions(SPINE.runway, RUNWAY_INPUTS, 'Kullanıcı (panel)');
    refreshAssumptions();

    const expectations: Array<[string, RegExp, RegExp[]]> = [
      [SPINE.pnl, /-?200\.000/, [/06/, /13/]],
      [SPINE.cash, /200\.000/, [/15/, /13/]],
      [SPINE.runway, /\b2\b/, [/16/]],
    ];

    for (const [id, computed, upstreamRefs] of expectations) {
      const { container, unmount } = renderModule(id);
      await within(container).findByRole('heading', { level: 1 });
      const text = norm(container.textContent);

      // Kanonik dürüstlük yüzeyi KORUNUR.
      expect(text, `${id}: PROXY uyarısı kayboldu`).toMatch(/PROXY/);
      expect(text, `${id}: bloke gerekçesi kayboldu`).toMatch(/bloke|Bloke/);

      // Kullanıcı varsayımı modeli AYRI bölümde ve hesaplanmış olmalı.
      const section = container.querySelector('section.ent-asmmodel');
      expect(section, `${id}: kullanıcı varsayımı modeli bölümü yok`).toBeTruthy();
      const sectionText = norm(section!.textContent);
      expect(sectionText, `${id}: model hesaplanamamış görünüyor`).not.toMatch(/hesaplanamadı/);
      expect(sectionText, `${id}: hesaplanan değer görünmüyor`).toMatch(computed);
      expect(sectionText, `${id}: kullanıcı varsayımı etiketi yok`).toMatch(/Kullanıcı varsayımı/i);
      for (const ref of upstreamRefs) {
        expect(sectionText, `${id}: yukarı akış türetmesi ${ref} görünmüyor`).toMatch(ref);
      }
      expect(sectionText, `${id}: NaN/Infinity sızdı`).not.toMatch(/NaN|Infinity/);
      unmount();
    }
  });
});

// ---------------------------------------------------------------------------
// P13–P14 · Mevcut sözleşmeler ve kalıcılık uyumu
// ---------------------------------------------------------------------------

describe('P · mevcut modeller ve depo uyumu bozulmaz', () => {
  it('P13. 12/13/14/17/20 hesap sözleşmeleri anlık görüntü OLMADAN aynen çalışır', async () => {
    const wc = ok(
      await compute('12-isletme-sermayesi', {
        dio: '30',
        dso: '45',
        dpo: '60',
        deferred_revenue: '100000',
        annual_revenue_base: '3650000',
        annual_cogs_base: '1825000',
        period_days: '365',
      }),
      '12',
    );
    expect(metric(wc, 'ccc').value).toBe(15);
    expect(metric(wc, 'workingCapitalRequirement').value).toBe(200_000);

    const tax = ok(
      await compute('13-vergiler', { tax_base: '1000000', tax_rate: '25', tax_period_count: '4' }),
      '13',
    );
    expect(metric(tax, 'taxAmount').value).toBe(250_000);
    expect(tax.rows.length).toBe(4);

    const fin = ok(
      await compute('14-finansman', {
        principal: '1200000',
        interest_rate: '24',
        term_periods: '12',
        periodic_payment: '120000',
      }),
      '14',
    );
    expect(metric(fin, 'totalInterest').value).toBeCloseTo(152_439.39, 2);

    const bs = ok(
      await compute('17-bilanco', {
        total_assets: '5000000',
        total_liabilities: '3000000',
        total_equity: '2000000',
      }),
      '17',
    );
    expect(metric(bs, 'difference').value).toBe(0);
    expect(bs.series, '17 sahte seri üretemez').toBeNull();

    const bva = ok(
      await compute('20-butce-gerceklesen', {
        budget_actual_lines: '2026-Q1;OPEX;100000;120000\n2026-Q2;CAPEX;0;50000',
      }),
      '20',
    );
    expect(bva.rows.length, '2 veri satırı + TOPLAM').toBe(3);
  });

  it('P14. depo anahtarı, iç içe biçim ve bilinmeyen alanlar omurga kaydından sonra da korunur', async () => {
    // Eski (legacy) yük: bilinmeyen alan + omurga DIŞI modül.
    const legacy = {
      '12-isletme-sermayesi': {
        dso: { value: '45', updatedAt: '2026-01-01T00:00:00.000Z', enteredBy: 'Finans', kaynakNotu: 'eski alan' },
      },
      '20-butce-gerceklesen': {
        budget_actual_lines: { value: '2026-Q1;OPEX;1;2' },
      },
    };
    window.localStorage.setItem(ASSUMPTIONS_STORAGE_KEY, JSON.stringify(legacy));
    refreshAssumptions();

    saveModuleAssumptions(SPINE.revenue, revenueInputs('medyan'), 'Kullanıcı (panel)');
    saveModuleAssumptions(SPINE.cash, CASH_INPUTS, 'Kullanıcı (panel)');
    refreshAssumptions();

    const raw = window.localStorage.getItem(ASSUMPTIONS_STORAGE_KEY) ?? '';
    const parsed = JSON.parse(raw) as Record<string, Record<string, Record<string, unknown>>>;

    expect(Array.isArray(parsed), 'yük diziye çevrilemez').toBe(false);
    expect(
      JSON.stringify(parsed['12-isletme-sermayesi'].dso),
      'dokunulmayan modülün kaydı bayt anlamıyla korunmalı',
    ).toBe(JSON.stringify(legacy['12-isletme-sermayesi'].dso));
    expect(parsed['12-isletme-sermayesi'].dso.kaynakNotu, 'bilinmeyen alan düşürülmüş').toBe(
      'eski alan',
    );
    expect(parsed['20-butce-gerceklesen'].budget_actual_lines.value).toBe('2026-Q1;OPEX;1;2');
    expect(parsed[SPINE.revenue][SCENARIO_KEY].value, 'senaryo iç içe biçimde saklanmalı').toBe(
      'medyan',
    );
    expect(parsed[SPINE.cash].cash_opening.value).toBe('500000');

    // 12'nin mevcut modeli hâlâ kendi girdisiyle çalışır (omurga onu etkilemez).
    expect(getModuleAssumptions('12-isletme-sermayesi').dso.value).toBe('45');
  });
});
