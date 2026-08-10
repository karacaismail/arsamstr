import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../app/App';
import {
  ASSUMPTIONS_STORAGE_KEY,
  refreshAssumptions,
  saveModuleAssumptions,
} from '../services/assumptionStore';
import { moduleById } from '../data/financeModules';
import { derivedBlocked } from '../services/financeService';
import { ReadinessStatus } from '../domain/enterprise';

/**
 * GAP 1 — 12/13/14/17/20 modülleri KULLANILABİLİR kullanıcı-varsayımı modeli olmalı.
 *
 * Gereksinim dayanağı: orijinal istek satır 14 — 14 finans modülünün tamamı
 * tablolar, KPI göstergeleri ve grafiklerle gelmeli. Bu beş modül bugün yalnızca
 * "katalog / kaynak yok" yüzeyidir: girilen varsayım hiçbir hesaba girmez.
 *
 * Bu koşum, DÜZELTME ÖNCESİ mevcut 80 yollu uygulamaya karşı KIRMIZI olmalıdır.
 *
 * DÜRÜSTLÜK SÖZLEŞMESİ (burada da sınanır)
 *  - Kullanıcı girdisinden türeyen her çıktı "Kullanıcı varsayımı" olarak
 *    etiketlenir; kanonik/gerçekleşen/yasal/denetlenmiş sayılmaz.
 *  - Kanonik KAYNAK türevi (derivedBlocked) bu düzeltmeyle AÇILMAZ; modülün
 *    kanonik hazırlığı ve kaynak eşlemesi aynen korunur.
 *  - Eksik/bozuk/etki alanı dışı girdi kapalı devre başarısız olur: NaN/Infinity
 *    veya yarı yanıltıcı çıktı sızmaz.
 */

vi.mock('echarts', () => ({
  init: () => ({ setOption() {}, resize() {}, dispose() {}, on() {} }),
  graphic: { clipRectByRect: () => ({}) },
}));

/**
 * Ürün modülü henüz yokken koşum TOPLAMA hatasıyla değil, DAVRANIŞ iddiasıyla
 * kırılmalıdır: yol değişkende tutulur, böylece Vite'ın statik import analizi
 * çözümlemeyi teste bırakır ve her eksik davranış kendi başına raporlanır.
 */
const MODELS_PATH = '../domain/financeModels';

type ModelsApi = Record<string, unknown>;

async function models(): Promise<ModelsApi> {
  try {
    return (await import(/* @vite-ignore */ MODELS_PATH)) as ModelsApi;
  } catch (err) {
    return { __missing: `src/domain/financeModels.ts yüklenemedi: ${String(err)}` };
  }
}

/**
 * Türkçe duyarlı küçültme. JS'in `i` bayrağı ASCII katlaması yapar: "VARSAYIMIDIR"
 * → "varsayimidir" olur ve noktasız "ı" taşıyan "varsayım" ile EŞLEŞMEZ. Metin
 * iddialarını sınamadan önce İ/I eşlemesi elle düzeltilir.
 */
const trLower = (s: string): string => s.replace(/İ/g, 'i').replace(/I/g, 'ı').toLowerCase();

function fn(api: ModelsApi, name: string): (...args: never[]) => unknown {
  expect(
    typeof api[name],
    `${name} dışa aktarılmıyor (${String(api.__missing ?? 'modül yüklendi ama yüzey eksik')})`,
  ).toBe('function');
  return api[name] as (...args: never[]) => unknown;
}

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
interface Model {
  moduleId: string;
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
}
type Result = { ok: true; model: Model } | { ok: false; issues: Array<{ key: string; message: string }> };

async function compute(moduleId: string, values: Record<string, string>): Promise<Result> {
  const api = await models();
  return fn(api, 'computeModuleModel')(moduleId as never, values as never) as Result;
}

function ok(r: Result): Model {
  expect(r.ok, `model hesaplanamadı: ${r.ok ? '' : JSON.stringify((r as { issues: unknown }).issues)}`).toBe(
    true,
  );
  return (r as { ok: true; model: Model }).model;
}

function metric(m: Model, key: string): Metric {
  const found = m.metrics.find((x) => x.key === key);
  expect(found, `"${key}" KPI'sı üretilmedi (mevcut: ${m.metrics.map((x) => x.key).join(', ')})`).toBeTruthy();
  return found as Metric;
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
  }
}

// ---------------------------------------------------------------------------
// Kanonik girdi kümeleri — her modül için etki alanı içinde, elle doğrulanabilir.
// ---------------------------------------------------------------------------

const WC_INPUTS = {
  dio: '30',
  dso: '45',
  dpo: '60',
  deferred_revenue: '100000',
  annual_revenue_base: '3650000',
  annual_cogs_base: '1825000',
  period_days: '365',
};

const TAX_INPUTS = { tax_base: '1000000', tax_rate: '25', tax_period_count: '4' };

/**
 * 14 Finansman girdileri.
 *
 * `periodic_payment` ZORUNLU kullanıcı girdisidir: panel taksiti kendi seçmez.
 * Seçilen 120.000 ₺ dönemsel ödeme, %24 yıllık nominal (dönemsel %2) ve 12 aylık
 * vade ile anaparayı tam 12. dönemde kapatır; son taksit kalan anaparaya göre
 * sınırlandırılır (32.439,39 ₺). Değerler elle doğrulanabilir.
 */
const FIN_INPUTS = {
  principal: '1200000',
  interest_rate: '24',
  term_periods: '12',
  periodic_payment: '120000',
};

/** Faizsiz, elle sayılabilir plan: 1.000 ₺ / 4 dönem / 300 ₺ ödeme → 300+300+300+100. */
const FIN_ZERO_CAP = {
  principal: '1000',
  interest_rate: '0',
  term_periods: '4',
  periodic_payment: '300',
};

const BS_INPUTS = { total_assets: '5000000', total_liabilities: '3000000', total_equity: '2000000' };

const BVA_INPUTS = {
  budget_actual_lines: '2026-Q1;OPEX;100000;120000\n2026-Q2;CAPEX;0;50000',
};

beforeEach(() => {
  window.localStorage.removeItem(ASSUMPTIONS_STORAGE_KEY);
  window.localStorage.removeItem(`${ASSUMPTIONS_STORAGE_KEY}.quarantine`);
  refreshAssumptions();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.removeItem(ASSUMPTIONS_STORAGE_KEY);
  window.localStorage.removeItem(`${ASSUMPTIONS_STORAGE_KEY}.quarantine`);
  refreshAssumptions();
});

// ---------------------------------------------------------------------------
// FM1–FM5 · Beş modülün hesabı ve formülü
// ---------------------------------------------------------------------------

describe('FM · 12 İşletme Sermayesi — nakit dönüşüm döngüsü ve işletme sermayesi ihtiyacı', () => {
  it('FM1. DIO/DSO/DPO + operasyon tabanı → NDD ve İSİ hesaplanır, birim ve formül açıktır', async () => {
    const m = ok(await compute('12-isletme-sermayesi', WC_INPUTS));

    // NDD = DIO + DSO − DPO = 30 + 45 − 60 = 15 gün
    const ccc = metric(m, 'ccc');
    expect(ccc.value, 'nakit dönüşüm döngüsü DIO+DSO−DPO olmalı').toBe(15);
    expect(ccc.unit, 'NDD birimi gün olmalı').toMatch(/gün/i);
    expect(ccc.formula, 'formül açıkça yazılmalı').toMatch(/DIO/i);
    expect(ccc.formula).toMatch(/DSO/i);
    expect(ccc.formula).toMatch(/DPO/i);

    // Günlük gelir = 3.650.000/365 = 10.000 ; günlük SMM = 1.825.000/365 = 5.000
    expect(metric(m, 'dailyRevenue').value).toBe(10_000);
    expect(metric(m, 'dailyCogs').value).toBe(5_000);

    // Alacak = 45×10.000 ; Stok = 30×5.000 ; Borç = 60×5.000
    expect(metric(m, 'receivables').value).toBe(450_000);
    expect(metric(m, 'inventory').value).toBe(150_000);
    expect(metric(m, 'payables').value).toBe(300_000);

    // İSİ = 450.000 + 150.000 − 300.000 − 100.000 = 200.000 ₺
    const wcr = metric(m, 'workingCapitalRequirement');
    expect(wcr.value, 'işletme sermayesi ihtiyacı').toBe(200_000);
    expect(wcr.unit, 'tutar birimi ₺ olmalı').toMatch(/₺/);

    expect(m.rows.length, 'görünür hesap satırı üretilmeli').toBeGreaterThan(0);
    assertFinite(m);
  });

  it('FM2. eksik ve etki alanı dışı girdi kapalı devre engellenir — NaN/Infinity sızmaz', async () => {
    const missing = await compute('12-isletme-sermayesi', { dio: '30', dso: '45' });
    expect(missing.ok, 'eksik girdiyle model üretilmemeli').toBe(false);
    expect((missing as { issues: unknown[] }).issues.length).toBeGreaterThan(0);

    // period_days = 0 → sıfıra bölme; sonuç Infinity olarak SIZMAMALI
    const zeroPeriod = await compute('12-isletme-sermayesi', { ...WC_INPUTS, period_days: '0' });
    expect(zeroPeriod.ok, 'dönem gün sayısı 0 iken hesap yapılmamalı').toBe(false);

    // FU8'in eski "123456" değeri dönem gün sayısı için etki alanı DIŞIDIR
    const absurdPeriod = await compute('12-isletme-sermayesi', { ...WC_INPUTS, period_days: '123456' });
    expect(absurdPeriod.ok, '123456 gün geçerli bir dönem uzunluğu değil').toBe(false);

    const negativeDays = await compute('12-isletme-sermayesi', { ...WC_INPUTS, dso: '-5' });
    expect(negativeDays.ok, 'negatif gün sayısı kabul edilemez').toBe(false);

    const notNumber = await compute('12-isletme-sermayesi', { ...WC_INPUTS, dso: 'kırk beş' });
    expect(notNumber.ok, 'sayı olmayan girdi kabul edilemez').toBe(false);
    const issues = (notNumber as { issues: Array<{ key: string; message: string }> }).issues;
    expect(issues.some((i) => i.key === 'dso'), 'hangi alanın hatalı olduğu söylenmeli').toBe(true);
    expect(issues[0].message.length, 'gerekçe Türkçe ve somut olmalı').toBeGreaterThan(10);
  });

  it('FM3. senaryo değişikliği belirlenimci yayılır ve gizli sabit/saat kullanılmaz', async () => {
    const base = ok(await compute('12-isletme-sermayesi', WC_INPUTS));
    const again = ok(await compute('12-isletme-sermayesi', WC_INPUTS));
    expect(again.metrics, 'aynı girdi aynı çıktıyı vermeli (belirlenimci)').toEqual(base.metrics);

    const shifted = ok(await compute('12-isletme-sermayesi', { ...WC_INPUTS, dso: '75' }));
    expect(
      metric(shifted, 'ccc').value - metric(base, 'ccc').value,
      'DSO +30 gün → NDD tam +30 gün',
    ).toBe(30);
    expect(
      metric(shifted, 'workingCapitalRequirement').value -
        metric(base, 'workingCapitalRequirement').value,
      'DSO +30 gün → İSİ tam +30×günlük gelir',
    ).toBe(300_000);
  });
});

describe('FM · 13 Vergiler — matrah × oran ve ödeme takvimi', () => {
  it('FM4. vergi tutarı ve dönem takvimi hesaplanır; referans oran yasal gerçek sayılmaz', async () => {
    const m = ok(await compute('13-vergiler', TAX_INPUTS));

    const amount = metric(m, 'taxAmount');
    expect(amount.value, '1.000.000 × %25 = 250.000 ₺').toBe(250_000);
    expect(amount.formula, 'matrah × oran formülü yazılmalı').toMatch(/matrah|taban/i);

    expect(m.rows.length, '4 dönemlik ödeme takvimi satırı üretilmeli').toBe(4);
    const paid = m.rows.map((r) => {
      const cell = r.cells.find((c) => /ödeme|taksit/i.test(c.label));
      expect(cell, `${r.key} satırında ödeme tutarı yok`).toBeTruthy();
      return Number(cell!.value);
    });
    expect(paid, 'dönem ödemeleri eşit bölünmeli').toEqual([62_500, 62_500, 62_500, 62_500]);
    expect(
      paid.reduce((a, b) => a + b, 0),
      'takvim toplamı vergi tutarına birebir eşit olmalı',
    ).toBe(250_000);

    // Dürüstlük: hiçbir çıktı yasal/kanonik vergi gerçeği olarak sunulmaz.
    expect(m.provenanceLabel, 'çıktı kullanıcı varsayımı olarak etiketlenmeli').toMatch(
      /kullanıcı varsayımı/i,
    );
    expect(JSON.stringify(m), 'model çıktısı yasal/denetlenmiş gerçek iddia edemez').not.toMatch(
      /yasal gerçek|denetlenmiş|resmî beyan/i,
    );
    assertFinite(m);
  });

  it('FM5. geçersiz oran/dönem kombinasyonu reddedilir', async () => {
    expect((await compute('13-vergiler', { ...TAX_INPUTS, tax_rate: '-1' })).ok).toBe(false);
    expect((await compute('13-vergiler', { ...TAX_INPUTS, tax_rate: '250' })).ok).toBe(false);
    expect((await compute('13-vergiler', { ...TAX_INPUTS, tax_period_count: '0' })).ok).toBe(false);
    expect(
      (await compute('13-vergiler', { ...TAX_INPUTS, tax_period_count: '2,5' })).ok,
      'dönem sayısı tam sayı olmalı',
    ).toBe(false);
    expect((await compute('13-vergiler', { tax_base: '1000000' })).ok, 'eksik oran').toBe(false);
  });
});

/** 14 Finansman satırlarından sayısal hücre okur. */
const finCell = (r: Row, re: RegExp): number => {
  const c = r.cells.find((x) => re.test(x.label));
  expect(c, `${r.key} satırında ${re} sütunu yok`).toBeTruthy();
  return Number(c!.value);
};

/** Bir sonucun BAŞARISIZ olduğunu ve gerekçesinin belirli alanı gösterdiğini doğrular. */
function rejected(r: Result, why: string, key?: string): Array<{ key: string; message: string }> {
  expect(r.ok, `${why}: model üretilMEMELİydi`).toBe(false);
  const issues = (r as { ok: false; issues: Array<{ key: string; message: string }> }).issues;
  expect(issues.length, `${why}: gerekçe verilmedi`).toBeGreaterThan(0);
  if (key) {
    expect(
      issues.some((i) => i.key === key),
      `${why}: gerekçe "${key}" alanını göstermeli (verilen: ${issues.map((i) => i.key).join(', ')})`,
    ).toBe(true);
  }
  for (const i of issues) {
    expect(i.message.length, `${why}: gerekçe somut olmalı`).toBeGreaterThan(10);
    /**
     * Kullanıcının YAZDIĞI ham metin tırnak içinde dürüstçe geri gösterilebilir
     * (“Infinity” yazan kişi bunu görmelidir). Yasak olan, PANELİN kendi ürettiği
     * sonlu olmayan bir sayıyı gerekçeye sızdırmasıdır; bu yüzden denetim ham
     * alıntılar çıkarıldıktan SONRA yapılır.
     */
    const panelText = i.message.replace(/“[^”]*”/g, '“…”');
    expect(panelText, `${why}: panel kendi NaN/Infinity değerini sızdırmamalı`).not.toMatch(
      /NaN|Infinity/,
    );
  }
  return issues;
}

describe('FM · 14 Finansman — ZORUNLU kullanıcı ödemesi, kapanış ve mutabakat', () => {
  it('FM6. taksit KULLANICININ girdiği ödemedir; panel annüite seçmez', async () => {
    const m = ok(await compute('14-finansman', FIN_INPUTS));

    // Ödeme kullanıcıdan gelir: panelin türettiği annüite tutarı DEĞİLDİR.
    // 1.200.000 ₺ / %2 dönemsel / 12 dönem için annüite 113.471,52 ₺ olurdu.
    const payment = metric(m, 'periodicPayment');
    expect(payment.value, 'taksit kullanıcının girdiği 120.000 ₺ olmalı').toBe(120_000);
    expect(
      payment.value,
      'panel kendi annüite taksitini seçmemeli (113.471,52 ₺ türetilmiş olurdu)',
    ).not.toBeCloseTo(113_471.52, 1);
    expect(trLower(payment.formula), 'formül ödemenin kullanıcı girdisi olduğunu söylemeli').toMatch(
      /kullanıcı/,
    );

    // Annüite/eşit taksit SEÇİMİ iddiası kaldırılmalı; not ödeme temelli olmalı.
    expect(trLower(m.formulaNote), 'annüite seçimi iddiası kalmamalı').not.toMatch(
      /annüite|annuite/,
    );
    expect(trLower(m.formulaNote), 'not kullanıcı ödemesini anlatmalı').toMatch(/ödeme|taksit/);
    expect(trLower(m.formulaNote), 'not faiz ve anapara payını anlatmalı').toMatch(/anapara pay/);
    expect(trLower(m.formulaNote), 'not son taksit sınırlandırmasını anlatmalı').toMatch(
      /son taksit/,
    );
    expect(trLower(m.formulaNote), 'not kapanış kuralını anlatmalı').toMatch(/kapan/);

    // Dönemsel faiz = %24/12 = %2 → 1. dönem faizi = 1.200.000 × 0,02 = 24.000 ₺
    expect(m.rows.length, '120.000 ₺ ödeme anaparayı tam 12. dönemde kapatır').toBe(12);
    expect(finCell(m.rows[0], /^Taksit/i), '1. taksit kullanıcının ödemesi').toBe(120_000);
    expect(finCell(m.rows[0], /faiz/i), '1. dönem faizi = açılış × dönemsel oran').toBeCloseTo(
      24_000,
      6,
    );
    expect(finCell(m.rows[0], /anapara pay/i), 'anapara payı = ödeme − faiz').toBeCloseTo(96_000, 6);
    expect(finCell(m.rows[0], /kapanış/i), '1. dönem kapanışı').toBeCloseTo(1_104_000, 6);

    // Son taksit kalan anapara + dönem faizi ile SINIRLANIR ve bakiye sıfırlanır.
    const last = m.rows[m.rows.length - 1];
    expect(finCell(last, /^Taksit/i), 'son taksit kalan anaparaya göre sınırlanmalı').toBeCloseTo(
      32_439.39,
      2,
    );
    expect(finCell(last, /kapanış/i), 'vade sonunda bakiye sıfırlanmalı').toBe(0);
    expect(metric(m, 'closingBalance').value, 'kapanış bakiyesi sıfır').toBe(0);

    // Sınırlandırma AÇIKLANMALI: sessizce farklı bir tutar ödenmiş gibi gösterilemez.
    const lastText = last.cells.map((c) => String(c.value)).join(' ');
    expect(trLower(`${last.label} ${lastText}`), 'son taksit sınırlaması satırda açıklanmalı').toMatch(
      /sınırland|kalan anapara/,
    );

    // Mutabakat: satır taksitleri toplamı = toplam geri ödeme = faiz + anapara.
    const paidSum = m.rows.reduce((s, r) => s + finCell(r, /^Taksit/i), 0);
    const interestSum = m.rows.reduce((s, r) => s + finCell(r, /faiz/i), 0);
    const principalSum = m.rows.reduce((s, r) => s + finCell(r, /anapara pay/i), 0);
    expect(principalSum, 'anapara payları toplamı anaparaya birebir eşit').toBeCloseTo(1_200_000, 2);
    expect(metric(m, 'totalPaid').value, 'toplam geri ödeme satırlarla mutabık').toBeCloseTo(
      paidSum,
      2,
    );
    expect(metric(m, 'totalInterest').value, 'toplam faiz satırlarla mutabık').toBeCloseTo(
      interestSum,
      2,
    );
    expect(metric(m, 'totalPrincipalPaid').value, 'ödenen anapara satırlarla mutabık').toBeCloseTo(
      principalSum,
      2,
    );
    expect(
      metric(m, 'totalPaid').value,
      'toplam geri ödeme = toplam faiz + ödenen anapara',
    ).toBeCloseTo(metric(m, 'totalInterest').value + metric(m, 'totalPrincipalPaid').value, 2);
    expect(metric(m, 'totalInterest').value, 'toplam faiz 152.439,39 ₺').toBeCloseTo(152_439.39, 2);
    expect(metric(m, 'totalPaid').value, 'toplam geri ödeme 1.352.439,39 ₺').toBeCloseTo(
      1_352_439.39,
      2,
    );

    // Hiçbir çıktı imzalı kredi/kanonik finansman iddiası taşımaz.
    expect(trLower(JSON.stringify(m)), 'imzalı kredi/denetlenmiş iddia olamaz').not.toMatch(
      /imzalanmış kredi sözleşmesi kurulmuştur|denetlenmiş kredi|yasal gerçek/,
    );
    assertFinite(m);
  });

  it('FM6b. ödeme değişince takvim BELİRLENİMCİ olarak değişir', async () => {
    const base = ok(await compute('14-finansman', FIN_INPUTS));
    const again = ok(await compute('14-finansman', FIN_INPUTS));
    expect(again.metrics, 'aynı girdi aynı çıktıyı vermeli').toEqual(base.metrics);

    const higher = ok(await compute('14-finansman', { ...FIN_INPUTS, periodic_payment: '150000' }));
    expect(metric(higher, 'periodicPayment').value, 'taksit kullanıcıyı izlemeli').toBe(150_000);
    expect(finCell(higher.rows[0], /^Taksit/i), '1. satır taksiti değişmeli').toBe(150_000);
    expect(
      finCell(higher.rows[0], /anapara pay/i),
      'yüksek ödeme → daha yüksek anapara payı (150.000 − 24.000)',
    ).toBeCloseTo(126_000, 6);
    expect(
      finCell(higher.rows[0], /kapanış/i),
      'yüksek ödeme → daha düşük kapanış bakiyesi',
    ).toBeCloseTo(1_074_000, 6);
    expect(
      metric(higher, 'totalInterest').value,
      'daha hızlı kapanan planın toplam faizi DAHA DÜŞÜK olmalı',
    ).toBeLessThan(metric(base, 'totalInterest').value);
    expect(
      metric(higher, 'totalPaid').value,
      'toplam nakit çıkışı da değişmeli',
    ).not.toBeCloseTo(metric(base, 'totalPaid').value, 2);
    expect(higher.rows.length, 'yüksek ödeme planı vadeden ÖNCE kapanmalı').toBeLessThan(
      base.rows.length,
    );
    expect(higher.series!.points.length, 'seri satırlarla aynı uzunlukta olmalı').toBe(
      higher.rows.length,
    );
  });

  it('FM6c. faizsiz planda son taksit kalan anaparaya sınırlanır ve mutabakat korunur', async () => {
    const m = ok(await compute('14-finansman', FIN_ZERO_CAP));
    expect(m.rows.length, '1.000 ₺ / 300 ₺ ödeme → 4 dönem').toBe(4);
    expect(
      m.rows.map((r) => finCell(r, /^Taksit/i)),
      'son taksit 100 ₺’ye sınırlanmalı; 300 ₺ tahsil edilmiş gibi gösterilemez',
    ).toEqual([300, 300, 300, 100]);
    expect(m.rows.map((r) => finCell(r, /kapanış/i))).toEqual([700, 400, 100, 0]);
    expect(metric(m, 'totalInterest').value, 'faizsiz planda faiz sıfır').toBe(0);
    expect(metric(m, 'totalPaid').value, 'toplam ödeme anaparaya eşit').toBe(1000);
    expect(metric(m, 'totalPrincipalPaid').value).toBe(1000);
    expect(metric(m, 'closingBalance').value).toBe(0);
    assertFinite(m);
  });

  it('FM6d. anapara vadeden ÖNCE kapanırsa takvim orada durur ve bu açıklanır', async () => {
    const m = ok(await compute('14-finansman', { ...FIN_ZERO_CAP, periodic_payment: '500' }));
    expect(m.rows.length, '500 ₺ ödeme 4 dönemlik vadeyi 2 dönemde kapatır').toBe(2);
    expect(metric(m, 'periodsUsed').value, 'kullanılan dönem sayısı raporlanmalı').toBe(2);
    expect(metric(m, 'closingBalance').value).toBe(0);
    expect(metric(m, 'totalPaid').value, 'toplam ödeme 2 × 500').toBe(1000);
    expect(
      trLower(`${m.formulaNote} ${JSON.stringify(m.rows)} ${JSON.stringify(m.metrics)}`),
      'erken kapanış açıkça anlatılmalı',
    ).toMatch(/erken kapan|vadeden önce/);
    expect(m.series!.points.length, 'seri fiilen hesaplanan dönem kadar olmalı').toBe(2);
  });

  it('FM7. ödeme yoksa, bozuksa, ≤0 ise, faizi karşılamıyorsa veya kapatmıyorsa model ÜRETİLMEZ', async () => {
    const { periodic_payment: _omit, ...withoutPayment } = FIN_INPUTS;
    void _omit;

    // 1) Ödeme HİÇ girilmemiş: eski uygulama kendi annüitesini seçip başarı dönerdi.
    rejected(
      await compute('14-finansman', withoutPayment),
      'ödeme girilmeden model üretilemez',
      'periodic_payment',
    );
    rejected(
      await compute('14-finansman', { ...FIN_INPUTS, periodic_payment: '   ' }),
      'boşluktan ibaret ödeme',
      'periodic_payment',
    );

    // 2) Sayı olmayan / sonlu olmayan girdi
    rejected(
      await compute('14-finansman', { ...FIN_INPUTS, periodic_payment: 'yüz bin' }),
      'sayı olmayan ödeme',
      'periodic_payment',
    );
    rejected(
      await compute('14-finansman', { ...FIN_INPUTS, periodic_payment: 'Infinity' }),
      'sonlu olmayan ödeme',
      'periodic_payment',
    );
    rejected(
      await compute('14-finansman', { ...FIN_INPUTS, periodic_payment: 'NaN' }),
      'NaN ödeme',
      'periodic_payment',
    );
    rejected(
      await compute('14-finansman', { ...FIN_INPUTS, periodic_payment: '1e9' }),
      'bilimsel gösterim belirsizdir',
      'periodic_payment',
    );

    // 3) Sıfır ve negatif ödeme
    rejected(
      await compute('14-finansman', { ...FIN_INPUTS, periodic_payment: '0' }),
      'sıfır ödeme',
      'periodic_payment',
    );
    rejected(
      await compute('14-finansman', { ...FIN_INPUTS, periodic_payment: '-1000' }),
      'negatif ödeme',
      'periodic_payment',
    );

    // 4) Ödeme dönem faizini KARŞILAMIYOR → bakiye hiç azalmaz (sonsuz plan)
    const notCovering = rejected(
      await compute('14-finansman', { ...FIN_INPUTS, periodic_payment: '24000' }),
      'ödeme = dönem faizi; anapara hiç azalmaz',
      'periodic_payment',
    );
    expect(
      notCovering.map((i) => i.message).join(' '),
      'gerekçe faizin karşılanmadığını söylemeli',
    ).toMatch(/faiz/i);
    rejected(
      await compute('14-finansman', { ...FIN_INPUTS, periodic_payment: '1000' }),
      'ödeme dönem faizinin altında',
      'periodic_payment',
    );

    // 5) Ödeme vade içinde anaparayı KAPATMIYOR → kısmi takvim başarı sayılmaz
    const notClosing = rejected(
      await compute('14-finansman', { ...FIN_INPUTS, periodic_payment: '30000' }),
      '12 dönemde anapara kapanmıyor',
      'periodic_payment',
    );
    expect(
      notClosing.map((i) => i.message).join(' '),
      'gerekçe vade içinde kapanmadığını söylemeli',
    ).toMatch(/vade|kapan/i);
    rejected(
      await compute('14-finansman', { ...FIN_ZERO_CAP, periodic_payment: '200' }),
      'faizsiz planda 4 × 200 < 1.000',
      'periodic_payment',
    );

    // 6) Diğer alanların kapalı devre davranışı korunur.
    rejected(await compute('14-finansman', { ...FIN_INPUTS, principal: '0' }), 'sıfır anapara');
    rejected(await compute('14-finansman', { ...FIN_INPUTS, principal: '-5000' }), 'negatif anapara');
    rejected(await compute('14-finansman', { ...FIN_INPUTS, term_periods: '0' }), 'sıfır vade');
    rejected(
      await compute('14-finansman', { ...FIN_INPUTS, term_periods: '18,5' }),
      'vade tam dönem sayısı olmalı',
    );
    rejected(await compute('14-finansman', { ...FIN_INPUTS, interest_rate: '-3' }), 'negatif faiz');
  });
});

describe('FM · 17 Bilanço — aktif = pasif denklik kontrolü', () => {
  it('FM8. denk bilanço HAZIR, denksiz bilanço fark tutarıyla BLOKE bildirilir', async () => {
    const balanced = ok(await compute('17-bilanco', BS_INPUTS));
    expect(metric(balanced, 'liabilitiesPlusEquity').value).toBe(5_000_000);
    expect(metric(balanced, 'difference').value, 'denk bilançoda fark sıfır').toBe(0);
    const state = balanced.rows.concat().map((r) => r.cells.map((c) => String(c.value)).join(' ')).join(' ');
    expect(`${JSON.stringify(balanced.metrics)} ${state}`, 'denklik durumu görünür olmalı').toMatch(
      /hazır|denk/i,
    );

    const off = ok(await compute('17-bilanco', { ...BS_INPUTS, total_equity: '1500000' }));
    expect(metric(off, 'difference').value, 'aktif − (pasif + öz kaynak)').toBe(500_000);
    expect(
      JSON.stringify(off).toLowerCase(),
      'denksiz bilanço açıkça bloke/denksiz olarak bildirilmeli',
    ).toMatch(/bloke|denksiz|tutmuyor/);
    assertFinite(off);
  });

  it('FM9. eksik veya sayı olmayan bilanço girdisi reddedilir', async () => {
    expect((await compute('17-bilanco', { total_assets: '5000000' })).ok).toBe(false);
    expect((await compute('17-bilanco', { ...BS_INPUTS, total_liabilities: 'abc' })).ok).toBe(false);
  });
});

describe('FM · 20 Bütçe/Gerçekleşen — sapma tutarı, sapma yüzdesi ve sıfır bütçe kuralı', () => {
  it('FM10. dönem/kategori bazında sapma hesaplanır; sıfır bütçede yüzde TANIMSIZ kalır', async () => {
    const m = ok(await compute('20-butce-gerceklesen', BVA_INPUTS));

    const cell = (r: Row, re: RegExp) => {
      const c = r.cells.find((x) => re.test(x.label));
      expect(c, `${r.key} satırında ${re} sütunu yok`).toBeTruthy();
      return c!.value;
    };

    // İki veri satırı + bir TOPLAM satırı; toplam satırı veri satırı sayılmaz.
    const dataRows = m.rows.filter((r) => !/TOPLAM/i.test(r.label));
    const totalRows = m.rows.filter((r) => /TOPLAM/i.test(r.label));
    expect(dataRows.length, 'iki veri satırı girildi').toBe(2);
    expect(totalRows.length, 'tek bir TOPLAM satırı olmalı').toBe(1);
    expect(dataRows[0].label, 'satır dönem ve kategori ile etiketlenmeli').toMatch(
      /2026-Q1.*OPEX/,
    );
    expect(dataRows[1].label).toMatch(/2026-Q2.*CAPEX/);

    // TOPLAM satırı satır toplamlarıyla tutarlı olmalı (uydurma toplam yok).
    expect(Number(cell(totalRows[0], /bütçe/i)), 'toplam bütçe = 100.000 + 0').toBe(100_000);
    expect(Number(cell(totalRows[0], /gerçekleşen/i)), 'toplam gerçekleşen = 120.000 + 50.000').toBe(
      170_000,
    );
    expect(Number(cell(totalRows[0], /sapma tutar/i)), 'toplam sapma = 170.000 − 100.000').toBe(
      70_000,
    );

    // 120.000 − 100.000 = +20.000 ; %20
    expect(Number(cell(dataRows[0], /sapma tutar/i))).toBe(20_000);
    expect(Number(cell(dataRows[0], /sapma %|sapma yüzde/i))).toBeCloseTo(20, 9);

    // Bütçe = 0 → yüzde HESAPLANMAZ (Infinity/NaN üretilmez), açıkça TANIMSIZ
    expect(Number(cell(dataRows[1], /sapma tutar/i))).toBe(50_000);
    const pct = cell(dataRows[1], /sapma %|sapma yüzde/i);
    expect(typeof pct, 'sıfır bütçede yüzde sayı olarak verilemez').toBe('string');
    // Türkçe noktasız "ı" ASCII katlamayla eşleşmez; iki yazım da açıkça kabul edilir.
    expect(String(pct), 'sıfır bütçe kuralı açıkça yazılmalı').toMatch(/TANIMSIZ|tanımsız/);
    expect(String(pct), 'gerekçe bütçenin sıfır olduğunu söylemeli').toMatch(/bütçe\s*=\s*0/);

    expect(trLower(m.formulaNote), 'sıfır bütçe kuralı model notunda açıklanmalı').toMatch(
      /sıfır bütçe/,
    );
    assertFinite(m);
  });

  it('FM11. bozuk satır biçimi ve boş girdi kapalı devre reddedilir', async () => {
    expect((await compute('20-butce-gerceklesen', { budget_actual_lines: '' })).ok).toBe(false);
    expect(
      (await compute('20-butce-gerceklesen', { budget_actual_lines: '2026-Q1;OPEX;abc;120000' })).ok,
      'sayı olmayan bütçe reddedilmeli',
    ).toBe(false);
    expect(
      (await compute('20-butce-gerceklesen', { budget_actual_lines: '2026-Q1;OPEX;100000' })).ok,
      'eksik sütunlu satır reddedilmeli',
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// FM12–FM14 · Provenance, kapsam ve grafik davranışı
// ---------------------------------------------------------------------------

describe('FM · provenance, kapsam ve grafik', () => {
  it('FM12. beş modülün tamamı varsayım modeline sahiptir ve çıktı kullanıcı varsayımıdır', async () => {
    const api = await models();
    const has = fn(api, 'hasAssumptionModel');
    for (const id of [
      '12-isletme-sermayesi',
      '13-vergiler',
      '14-finansman',
      '17-bilanco',
      '20-butce-gerceklesen',
    ]) {
      expect(has(id as never), `${id} için varsayım modeli tanımlı değil`).toBe(true);
    }

    const cases: Array<[string, Record<string, string>]> = [
      ['12-isletme-sermayesi', WC_INPUTS],
      ['13-vergiler', TAX_INPUTS],
      ['14-finansman', FIN_INPUTS],
      ['17-bilanco', BS_INPUTS],
      ['20-butce-gerceklesen', BVA_INPUTS],
    ];
    for (const [id, values] of cases) {
      const m = ok(await compute(id, values));
      expect(m.provenance, `${id} kaynağı kullanıcı varsayımı olmalı`).toBe('USER_ASSUMPTION');
      expect(m.provenanceLabel, `${id} etiketi`).toMatch(/kullanıcı varsayımı/i);
      expect(m.metrics.length, `${id} en az bir KPI üretmeli`).toBeGreaterThan(0);
      expect(m.rows.length, `${id} en az bir hesap satırı üretmeli`).toBeGreaterThan(0);

      /**
       * Dürüstlük denetimi İDDİA yüzeyinde yapılır (etiketler ve hücre değerleri),
       * açıklama notunda değil: `formulaNote` bilinçli olarak "…doğrulanmış
       * gerçekleşen veri DEĞİLDİR" gibi REDDEDİCİ cümleler taşır ve bunları
       * yasaklamak, dürüstlüğü cezalandırmak olurdu.
       */
      const claims = [
        m.provenanceLabel,
        ...m.metrics.map((k) => k.label),
        ...m.rows.flatMap((r) => [r.label, ...r.cells.map((c) => String(c.value))]),
        ...(m.series?.measures.map((s) => s.label) ?? []),
      ].join(' | ');
      expect(trLower(claims), `${id} çıktısı kanonik/gerçekleşen/yasal gibi sunulamaz`).not.toMatch(
        /kanonik kaynak|yasal gerçek|denetlenmiş|resmî beyan|onaylanmış kayıt/,
      );
      // "Gerçekleşen" sözcüğü yalnızca kullanıcı varsayımı olduğu belirtilerek geçebilir.
      for (const k of m.metrics) {
        if (/gerçekleşen/.test(trLower(k.label))) {
          expect(trLower(k.label), `${id}: "${k.label}" varsayım olduğunu söylemeli`).toMatch(
            /varsayım/,
          );
        }
      }
      expect(trLower(m.formulaNote), `${id} notu kanonik olmadığını açıkça söylemeli`).toMatch(
        /varsayım|değildir|doğrulanmamış|kullanıcı/,
      );
    }
  });

  it('FM13. grafik yalnızca gerçek hesaplanmış seriyi temsil ettiği yerde üretilir', async () => {
    const wc = ok(await compute('12-isletme-sermayesi', WC_INPUTS));
    expect(wc.series, '12 için hesaplanmış bileşen serisi olmalı').toBeTruthy();
    expect(wc.series!.points.length, 'seri gerçek noktalar taşımalı').toBeGreaterThan(1);
    for (const p of wc.series!.points) {
      for (const v of Object.values(p.values)) {
        expect(Number.isFinite(v), `seri noktası sonlu değil: ${p.label}`).toBe(true);
      }
    }

    const tax = ok(await compute('13-vergiler', TAX_INPUTS));
    expect(tax.series!.points.length, 'vergi takvimi serisi dönem sayısı kadar').toBe(4);

    const fin = ok(await compute('14-finansman', FIN_INPUTS));
    expect(fin.series!.points.length, 'finansman takvimi serisi vade kadar').toBe(12);

    const bva = ok(await compute('20-butce-gerceklesen', BVA_INPUTS));
    expect(bva.series!.points.length, 'bütçe/gerçekleşen serisi satır kadar').toBe(2);

    // 17 tek noktalı denklik kontrolüdür: sahte grafik kapsamı üretilmez.
    const bs = ok(await compute('17-bilanco', BS_INPUTS));
    expect(bs.series, '17 için uydurma seri üretilmemeli').toBeNull();
  });

  it('FM14. kanonik kaynak türevi bu düzeltmeyle AÇILMAZ', async () => {
    for (const id of [
      '12-isletme-sermayesi',
      '13-vergiler',
      '14-finansman',
      '17-bilanco',
      '20-butce-gerceklesen',
    ]) {
      const mod = moduleById(id)!;
      expect(mod.sourceMapping, `${id} kanonik kaynağı yok kalmalı`).toEqual([]);
      expect(derivedBlocked(mod).blocked, `${id} kanonik türevi bloke kalmalı`).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// FM15–FM18 · Arayüz: görünür tablo/KPI, kalıcılık ve yeniden yükleme
// ---------------------------------------------------------------------------

const norm = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

function renderModule(id: string) {
  return render(
    <MemoryRouter initialEntries={[`/finans/${id}`]}>
      <App />
    </MemoryRouter>,
  );
}

describe('FM · arayüz — hesaplanan tablo/KPI görünür ve kalıcı', () => {
  it('FM15. 12 modülünde girdi kaydedilince hesaplanan KPI ve satırlar EKRANDA görünür', async () => {
    const { container } = renderModule('12-isletme-sermayesi');
    await within(container).findByRole('heading', { level: 1 });

    // Yeni girdi alanları arayüzde bulunmalı ve doldurulabilmeli
    const labels: Record<string, RegExp> = {
      dio: /Stok gün sayısı/i,
      dso: /Alacak tahsil süresi/i,
      dpo: /Borç ödeme süresi/i,
      deferred_revenue: /Ertelenmiş gelir/i,
      annual_revenue_base: /Yıllık operasyon geliri tabanı/i,
      annual_cogs_base: /Yıllık satılan hizmet\/ürün maliyeti tabanı/i,
      period_days: /Dönem gün sayısı/i,
    };
    for (const [key, re] of Object.entries(labels)) {
      const input = within(container).getByLabelText(re) as HTMLInputElement;
      fireEvent.change(input, { target: { value: WC_INPUTS[key as keyof typeof WC_INPUTS] } });
    }
    fireEvent.click(within(container).getByRole('button', { name: /Varsayımları kaydet/i }));

    const text = norm(container.textContent);
    expect(text, 'nakit dönüşüm döngüsü ekranda görünmeli').toMatch(/Nakit dönüşüm döngüsü/i);
    expect(text, 'hesaplanan 15 gün görünmeli').toMatch(/15\s*gün/i);
    expect(text, 'işletme sermayesi ihtiyacı görünmeli').toMatch(/İşletme sermayesi ihtiyacı/i);
    expect(text, 'hesaplanan 200.000 ₺ görünmeli').toMatch(/200\.000/);
    expect(text, 'çıktı kullanıcı varsayımı olarak etiketlenmeli').toMatch(/Kullanıcı varsayımı/i);
    expect(text, 'çıktı gerçekleşen veri gibi sunulmamalı').not.toMatch(
      /gerçekleşen sonuç|kanonik sonuç/i,
    );
  });

  it('FM16. kaydedilen varsayımlar yeniden yüklemede kayıpsız geri gelir ve model yeniden hesaplanır', async () => {
    saveModuleAssumptions('12-isletme-sermayesi', WC_INPUTS, 'Kullanıcı (panel)');
    refreshAssumptions();

    const { container, unmount } = renderModule('12-isletme-sermayesi');
    await within(container).findByRole('heading', { level: 1 });
    expect(norm(container.textContent)).toMatch(/200\.000/);
    unmount();

    // Yeniden yükleme benzetimi: depo aynı kalır, bileşen sıfırdan kurulur.
    refreshAssumptions();
    const second = renderModule('12-isletme-sermayesi');
    await within(second.container).findByRole('heading', { level: 1 });
    const text = norm(second.container.textContent);
    expect(text, 'yeniden yüklemede hesaplanan çıktı korunmalı').toMatch(/200\.000/);
    expect(
      (within(second.container).getByLabelText(/Dönem gün sayısı/i) as HTMLInputElement).value,
      'girdiler kayıpsız geri yüklenmeli',
    ).toBe('365');
  });

  it('FM17. eksik girdide sayfa uydurma sayı göstermez, gerekçeyi yazar', async () => {
    saveModuleAssumptions('12-isletme-sermayesi', { dio: '30' }, 'Kullanıcı (panel)');
    refreshAssumptions();

    const { container } = renderModule('12-isletme-sermayesi');
    await within(container).findByRole('heading', { level: 1 });
    const text = norm(container.textContent);
    expect(text, 'eksik girdide model hesaplanamadığı söylenmeli').toMatch(
      /hesaplanamadı|eksik girdi|girdi bekleniyor/i,
    );
    expect(text, 'eksik girdiyle NaN gösterilemez').not.toMatch(/NaN|Infinity/);
  });

  it('FM18. 13/14/17/20 modülleri de arayüzde hesaplanmış çıktı gösterir', async () => {
    const cases: Array<[string, Record<string, string>, RegExp]> = [
      ['13-vergiler', TAX_INPUTS, /250\.000/],
      ['14-finansman', FIN_INPUTS, /Toplam faiz/i],
      ['17-bilanco', BS_INPUTS, /Aktif\s*=\s*Pasif|denklik/i],
      ['20-butce-gerceklesen', BVA_INPUTS, /20\.000/],
    ];
    for (const [id, values, expected] of cases) {
      saveModuleAssumptions(id, values, 'Kullanıcı (panel)');
      refreshAssumptions();
      const { container, unmount } = renderModule(id);
      await within(container).findByRole('heading', { level: 1 });
      const text = norm(container.textContent);
      expect(text, `${id} hesaplanmış çıktı göstermiyor`).toMatch(expected);
      expect(text, `${id} kullanıcı varsayımı etiketi taşımıyor`).toMatch(/Kullanıcı varsayımı/i);
      unmount();
    }
  });

  it('FM18b. 14 Finansman ödeme alanı ZORUNLU girdi olarak görünür, saklanır ve çıktıyı sürükler', async () => {
    const { container, unmount } = renderModule('14-finansman');
    await within(container).findByRole('heading', { level: 1 });

    // Alan görünür ve düzenlenebilir olmalı.
    const paymentField = within(container).getByLabelText(
      /Dönemsel ödeme \(taksit\) tutarı/i,
    ) as HTMLInputElement;
    expect(paymentField.value, 'ödeme alanı boş başlamalı — panel varsayılan taksit önermez').toBe(
      '',
    );

    // Ödeme girilmeden hesap YAPILMAZ; uydurma taksit gösterilmez.
    for (const [key, re] of [
      ['principal', /^Anapara$/i],
      ['interest_rate', /Faiz oranı/i],
      ['term_periods', /Vade \(dönem sayısı\)/i],
    ] as Array<[keyof typeof FIN_INPUTS, RegExp]>) {
      fireEvent.change(within(container).getByLabelText(re), {
        target: { value: FIN_INPUTS[key] },
      });
    }
    fireEvent.click(within(container).getByRole('button', { name: /Varsayımları kaydet/i }));
    const withoutPayment = norm(container.textContent);
    expect(withoutPayment, 'ödeme yokken model hesaplanamadığı söylenmeli').toMatch(
      /hesaplanamadı|girilmedi|girdi bekleniyor/i,
    );
    expect(withoutPayment, 'ödeme yokken uydurma taksit gösterilemez').not.toMatch(/113\.471/);
    expect(withoutPayment, 'NaN/Infinity sızmamalı').not.toMatch(/NaN|Infinity/);

    // Ödeme girilince çıktı KULLANICININ tutarını yansıtır.
    fireEvent.change(
      within(container).getByLabelText(/Dönemsel ödeme \(taksit\) tutarı/i),
      { target: { value: FIN_INPUTS.periodic_payment } },
    );
    fireEvent.click(within(container).getByRole('button', { name: /Varsayımları kaydet/i }));
    const withPayment = norm(container.textContent);
    expect(withPayment, 'kullanıcının 120.000 ₺ taksiti ekranda görünmeli').toMatch(/120\.000/);
    expect(withPayment, 'hesaplanan toplam faiz ekranda görünmeli').toMatch(/152\.439/);
    expect(withPayment, 'çıktı kullanıcı varsayımı olarak etiketlenmeli').toMatch(
      /Kullanıcı varsayımı/i,
    );
    unmount();

    // Yeniden yükleme benzetimi: ödeme kayıpsız geri gelir ve model yeniden hesaplanır.
    refreshAssumptions();
    const second = renderModule('14-finansman');
    await within(second.container).findByRole('heading', { level: 1 });
    expect(
      (
        within(second.container).getByLabelText(
          /Dönemsel ödeme \(taksit\) tutarı/i,
        ) as HTMLInputElement
      ).value,
      'ödeme yeniden yüklemede korunmalı',
    ).toBe('120000');
    expect(norm(second.container.textContent), 'çıktı yeniden yüklemede korunmalı').toMatch(
      /152\.439/,
    );
  });

  it('FM19. modül hazırlığı ve kaynak dürüstlüğü arayüzde korunur', async () => {
    saveModuleAssumptions('12-isletme-sermayesi', WC_INPUTS, 'Kullanıcı (panel)');
    refreshAssumptions();
    const { container } = renderModule('12-isletme-sermayesi');
    await within(container).findByRole('heading', { level: 1 });
    const text = norm(container.textContent);

    expect(moduleById('12-isletme-sermayesi')!.readiness, 'kanonik hazırlık değişmemeli').toBe(
      ReadinessStatus.UNREADY,
    );
    expect(text, 'kanonik kaynağın olmadığı hâlâ söylenmeli').toMatch(
      /kanonik kaynak|Kaynak yok|Hazır Değil/i,
    );
    expect(text, 'kullanıcı varsayımı uyarısı korunmalı').toMatch(/doğrulanmamış/i);
  });
});
