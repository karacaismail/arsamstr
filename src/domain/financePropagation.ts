import { moduleById } from '../data/financeModules';

/**
 * MODÜLLER ARASI YAYILIM ÇEKİRDEĞİ — 06 (+13) → 15 → 16 → 18.
 *
 * NEDEN AYRI BİR DOSYA
 * `domain/financeModels.ts` her modülü KENDİ girdilerinden hesaplayan izole
 * hesaplayıcılar tutar; sözleşmesi "hesap yalnızca verilen girdilerin işlevidir"
 * biçimindedir. Buradaki iş farklı bir şekildedir: bir aşamanın çıktısı bir
 * sonrakinin girdisidir. İkisini aynı dosyada karıştırmak, izole modellerin
 * okunması kolay tek-girdi sözleşmesini görünmez biçimde bozardı. Bu dosya
 * yalnızca SAF ARİTMETİK tutar: metin ayrıştırma, sunum, depo okuma ve React
 * BURADA YOKTUR; her fonksiyon aldığı sayıların işlevidir.
 *
 * DÜRÜSTLÜK SÖZLEŞMESİ — buradaki hiçbir sayı kanonik çalışma kitabı verisi,
 * gerçekleşen (actual) veri, denetlenmiş kayıt veya hukuki/mali gerçek DEĞİLDİR.
 * Zincirin tamamı `USER_ASSUMPTION` kaynaklıdır. Bu katman modüllerin KANONİK
 * hazırlığını, kaynak eşlemesini, PROXY uyarılarını ve kaynak türevi blokesini
 * ne okur ne de değiştirir (bkz. `services/financeService.derivedBlocked`).
 *
 * BAĞIMLILIK YÖNÜ (döngü yok)
 *   data/financeModules  ←  domain/financePropagation  ←  domain/financeModels
 * Bu dosya `financeModels`'ı İTHAL ETMEZ; ters yön tek yönlüdür.
 *
 * KANONİK `dependsOn` İLE KARIŞTIRILMAMALIDIR
 * Kanonik künyede 13 ↔ 15 karşılıklı bağımlıdır (13 matrahını K/Z'den, 15 vergi
 * satırını 13'ten bekler) — bu, kaynak çalışma kitabının gerçeğidir ve olduğu
 * gibi korunur. VARSAYIM katmanındaki zincir bundan AYRIDIR ve bilinçli olarak
 * ÇEVRİMSİZDİR: 13'ün matrahı 15'in vergi öncesi sonucundan TÜRETİLMEZ, ayrı ve
 * açık bir kullanıcı varsayımı olarak kalır. Çevrim tam da burada kırılır.
 */

// ---------------------------------------------------------------------------
// Ortak kuruş yuvarlaması
// ---------------------------------------------------------------------------

/**
 * Para tutarlarını kuruşa yuvarlar — kayan nokta artığı ekrana sızmaz.
 *
 * TEK TANIM: hem izole modeller hem de yayılım zinciri bunu kullanır. İki ayrı
 * yuvarlama kuralı, 15'in net sonucu 16'nın nakit girdisi olduğunda zincirin
 * kendi içinde mutabık kalmaması demek olurdu.
 */
export const money = (n: number): number => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------
// Senaryo boyutu — 06 sahibidir
// ---------------------------------------------------------------------------

/** Makine değerleri. Sıra KARARLIDIR: kötümser → medyan → iyimser. */
export const SCENARIO_IDS = ['kotumser', 'medyan', 'iyimser'] as const;
export type ScenarioId = (typeof SCENARIO_IDS)[number];

/** Arayüzde görünen Türkçe etiketler. */
export const SCENARIO_LABELS: Record<ScenarioId, string> = {
  kotumser: 'Kötümser',
  medyan: 'Medyan',
  iyimser: 'İyimser',
};

/** 06'nın senaryo seçimi girdisi. */
export const SCENARIO_KEY = 'revenue_scenario';

/** 06'nın taban gelir girdisi — kanonik/proxy değil, kullanıcı varsayımıdır. */
export const SCENARIO_BASE_KEY = 'scenario_base_revenue';

/** Her senaryonun ZORUNLU katsayı girdisi. Üçü de görünür ve gereklidir. */
export const SCENARIO_FACTOR_KEYS: Record<ScenarioId, string> = {
  kotumser: 'scenario_factor_kotumser',
  medyan: 'scenario_factor_medyan',
  iyimser: 'scenario_factor_iyimser',
};

/**
 * Seçim doğrulaması KAPALI DEVREdir: yalnızca tam eşleşen üç makine değeri
 * kabul edilir. Büyük/küçük harf katlaması, kırpma veya "en yakın" eşleme
 * YAPILMAZ — kullanıcının seçmediği bir senaryoyu sessizce seçmiş saymak,
 * modelin tamamını sahte kılardı.
 */
export function isScenarioId(value: string): value is ScenarioId {
  return (SCENARIO_IDS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Omurga künyesi ve ilan edilmiş kenarlar
// ---------------------------------------------------------------------------

export interface SpineModuleRef {
  id: string;
  code: string;
  title: string;
}

/** Künye kanonik modül kaydından okunur; kod/başlık burada YENİDEN yazılmaz. */
function ref(id: string): SpineModuleRef {
  const m = moduleById(id);
  return { id, code: m?.code ?? id, title: m?.title ?? id };
}

export const SPINE = {
  revenue: ref('06-gelir-modelleri'),
  tax: ref('13-vergiler'),
  pnl: ref('15-gelir-tablosu'),
  cash: ref('16-nakit-akisi'),
  runway: ref('18-runway'),
} as const;

/**
 * Varsayım katmanının İLAN EDİLMİŞ kenarları. Yönlü ve çevrimsizdir; her
 * modülün yukarı akışı sonludur ve kendisini içermez.
 */
export const SPINE_UPSTREAM: Record<string, readonly SpineModuleRef[]> = {
  [SPINE.revenue.id]: [],
  [SPINE.tax.id]: [],
  [SPINE.pnl.id]: [SPINE.revenue, SPINE.tax],
  [SPINE.cash.id]: [SPINE.pnl, SPINE.tax],
  [SPINE.runway.id]: [SPINE.cash],
};

/** Hesap sırası — yukarıdan aşağıya, kararlı. */
export const SPINE_ORDER: readonly string[] = [
  SPINE.revenue.id,
  SPINE.tax.id,
  SPINE.pnl.id,
  SPINE.cash.id,
  SPINE.runway.id,
];

/** Bu modül varsayım yayılım zincirinin bir aşaması mı. */
export function isSpineModule(moduleId: string): boolean {
  return Object.prototype.hasOwnProperty.call(SPINE_UPSTREAM, moduleId);
}

// ---------------------------------------------------------------------------
// Aşama 06 — senaryo geliri
// ---------------------------------------------------------------------------

export interface ScenarioRevenueInput {
  baseRevenue: number;
  factors: Record<ScenarioId, number>;
  scenario: ScenarioId;
}

export interface ScenarioRevenueOutput {
  scenario: ScenarioId;
  scenarioLabel: string;
  appliedFactor: number;
  baseRevenue: number;
  revenue: number;
  /**
   * Kullanıcının girdiği üç katsayı — sonuçtan GERİ ÇIKARILMAZ. Katsayıyı
   * gelir ÷ taban ile yeniden türetmek, taban sıfırken sıfıra bölme demek olurdu.
   */
  factors: Record<ScenarioId, number>;
  /** Üç senaryonun tamamı — kullanıcı seçmediğini de görebilmelidir. */
  byScenario: Record<ScenarioId, number>;
}

export function scenarioRevenue(input: ScenarioRevenueInput): ScenarioRevenueOutput {
  const base = money(input.baseRevenue);
  const byScenario = {
    kotumser: money(base * input.factors.kotumser),
    medyan: money(base * input.factors.medyan),
    iyimser: money(base * input.factors.iyimser),
  };
  return {
    scenario: input.scenario,
    scenarioLabel: SCENARIO_LABELS[input.scenario],
    appliedFactor: input.factors[input.scenario],
    baseRevenue: base,
    revenue: byScenario[input.scenario],
    factors: { ...input.factors },
    byScenario,
  };
}

// ---------------------------------------------------------------------------
// Aşama 15 — tek dönemlik kâr/zarar
// ---------------------------------------------------------------------------

export interface IncomeStatementInput {
  /** 06'dan gelen senaryo geliri. */
  revenue: number;
  cogs: number;
  opex: number;
  /** 13'ten gelen vergi tutarı (tahakkuk). */
  taxExpense: number;
  /** 13'ün KULLANICI tarafından girilen matrahı — mutabakat için taşınır. */
  taxBase: number;
}

export interface IncomeStatementOutput {
  revenue: number;
  cogs: number;
  opex: number;
  grossProfit: number;
  pretaxResult: number;
  taxExpense: number;
  netResult: number;
  /**
   * 13'ün matrahı ile 15'in vergi öncesi sonucu arasındaki fark.
   *
   * Panel bu farkı KAPATMAZ: matrahı 15'ten türetmek 13 ↔ 15 çevrimi kurardı ve
   * kullanıcının açık vergi varsayımını sessizce ezerdi. Fark yalnızca GÖRÜNÜR
   * kılınır, böylece iki sayının ayrıştığı fark edilmeden kalmaz.
   */
  taxBaseGap: number;
}

export function incomeStatement(input: IncomeStatementInput): IncomeStatementOutput {
  const revenue = money(input.revenue);
  const cogs = money(input.cogs);
  const opex = money(input.opex);
  const grossProfit = money(revenue - cogs);
  const pretaxResult = money(grossProfit - opex);
  const taxExpense = money(input.taxExpense);
  return {
    revenue,
    cogs,
    opex,
    grossProfit,
    pretaxResult,
    taxExpense,
    netResult: money(pretaxResult - taxExpense),
    taxBaseGap: money(money(input.taxBase) - pretaxResult),
  };
}

// ---------------------------------------------------------------------------
// Aşama 16 — nakit akışı (dolaylı yöntem)
// ---------------------------------------------------------------------------

export interface CashFlowInput {
  /** 15'ten gelen net sonuç — vergi tahakkuku BUNUN İÇİNDE zaten düşülmüştür. */
  netResult: number;
  /** 13'ten gelen vergi tahakkuku. */
  taxExpense: number;
  /** Dönemde FİİLEN ödenen vergi (kullanıcı varsayımı). */
  taxPaid: number;
  nonCashAdjustments: number;
  /** İşletme sermayesindeki ARTIŞ nakdi azaltır (pozitif değer = nakit çıkışı). */
  workingCapitalChange: number;
  financingFlow: number;
  openingCash: number;
}

export interface CashFlowOutput {
  netResult: number;
  /** Net sonuçta düşülmüş tahakkuk — nakit tablosunda GERİ EKLENİR. */
  taxAccrualAddBack: number;
  /** Dönemde ödenen verginin nakit çıkışı (negatif). */
  taxCashOut: number;
  nonCashAdjustments: number;
  workingCapitalChange: number;
  financingFlow: number;
  openingCash: number;
  periodCashChange: number;
  endingCash: number;
}

/**
 * ÇİFT SAYIM YASAĞI — bu fonksiyonun varlık sebebi.
 *
 * 15'in net sonucu vergi TAHAKKUKUNU zaten düşmüştür. Nakit tablosunu net
 * sonuçtan başlatıp üzerine bir de vergiyi çıkarmak, vergiyi İKİ KEZ saymak
 * olurdu. Bu yüzden tahakkuk önce GERİ EKLENİR (+taxExpense), sonra dönemde
 * FİİLEN ödenen tutar nakit çıkışı olarak düşülür (−taxPaid). İkisi eşitse net
 * etki tam olarak sıfırdır ve vergi bir kez sayılmış olur; eşit değilse aradaki
 * fark açıkça nakitte kalır. Hiçbir aşamada gizli düzeltme uygulanmaz.
 */
export function cashFlow(input: CashFlowInput): CashFlowOutput {
  const netResult = money(input.netResult);
  const taxAccrualAddBack = money(input.taxExpense);
  const taxCashOut = money(-input.taxPaid);
  const nonCashAdjustments = money(input.nonCashAdjustments);
  const workingCapitalChange = money(input.workingCapitalChange);
  const financingFlow = money(input.financingFlow);
  const openingCash = money(input.openingCash);

  const periodCashChange = money(
    netResult +
      taxAccrualAddBack +
      taxCashOut +
      nonCashAdjustments -
      workingCapitalChange +
      financingFlow,
  );

  return {
    netResult,
    taxAccrualAddBack,
    taxCashOut,
    nonCashAdjustments,
    workingCapitalChange,
    financingFlow,
    openingCash,
    periodCashChange,
    endingCash: money(openingCash + periodCashChange),
  };
}

// ---------------------------------------------------------------------------
// Aşama 18 — runway ve finansman ihtiyacı
// ---------------------------------------------------------------------------

/** Yakım yokken gösterilen açık durum — sahte ay sayısı ve Infinity yerine. */
export const RUNWAY_NO_BURN_LABEL =
  'TANIMSIZ (seçili varsayımlarla modellenmiş nakit yakımı yok)';

/** Nakit zaten tükenmişken gösterilen açık durum. */
export const RUNWAY_DEPLETED_LABEL =
  'TANIMSIZ (dönem sonu nakit sıfır veya altında — modellenen nakit tükenmiş)';

export interface RunwayInput {
  /** 16'dan gelen dönem sonu nakit. */
  endingCash: number;
  /** 16'dan gelen dönem nakit değişimi; yakım bundan TÜRETİLİR. */
  periodCashChange: number;
  /** 16'nın döneminin kaç ayı kapsadığı (kullanıcı varsayımı, tam sayı ≥ 1). */
  periodMonths: number;
  /** Finansman ihtiyacının hesaplanacağı AÇIK ufuk (ay). */
  horizonMonths: number;
  /** Kullanıcının AÇIK minimum nakit tabanı. */
  cashFloor: number;
}

export type RunwayOutcome =
  | {
      kind: 'burn';
      periodBurn: number;
      monthlyBurn: number;
      runwayMonths: number;
      fundingNeed: number;
    }
  | { kind: 'no-burn'; periodBurn: 0; monthlyBurn: 0; fundingNeed: number }
  | { kind: 'depleted'; periodBurn: number; monthlyBurn: number; fundingNeed: number }
  | { kind: 'unresolved'; reason: 'burn-below-resolution' };

/** İhtiyaç = nakit tabanı + aylık yakım × ufuk − dönem sonu nakit (negatifse 0). */
function need(cashFloor: number, monthlyBurn: number, horizonMonths: number, endingCash: number): number {
  return Math.max(0, money(money(cashFloor) + money(monthlyBurn * horizonMonths) - money(endingCash)));
}

/**
 * KAPALI DEVRE: sonsuz veya sahte sonlu bir ay sayısı ÜRETİLMEZ.
 *
 *  - nakit değişimi ≥ 0  → yakım yok; runway ay sayısı TANIMSIZDIR (Infinity değil).
 *  - dönem sonu nakit ≤ 0 → nakit tükenmiş; negatif "kalan ay" üretilmez.
 *  - aylık yakım kuruş çözünürlüğünün altına düşerse → çözümlenemez, tipli
 *    gerekçe döner; sıfıra bölme YAPILMAZ.
 */
export function runway(input: RunwayInput): RunwayOutcome {
  const endingCash = money(input.endingCash);
  const change = money(input.periodCashChange);

  if (change >= 0) {
    return { kind: 'no-burn', periodBurn: 0, monthlyBurn: 0, fundingNeed: need(input.cashFloor, 0, input.horizonMonths, endingCash) };
  }

  const periodBurn = money(-change);
  const monthlyBurn = money(periodBurn / input.periodMonths);
  if (monthlyBurn <= 0) return { kind: 'unresolved', reason: 'burn-below-resolution' };

  const fundingNeed = need(input.cashFloor, monthlyBurn, input.horizonMonths, endingCash);
  if (endingCash <= 0) return { kind: 'depleted', periodBurn, monthlyBurn, fundingNeed };

  return {
    kind: 'burn',
    periodBurn,
    monthlyBurn,
    runwayMonths: money(endingCash / monthlyBurn),
    fundingNeed,
  };
}
