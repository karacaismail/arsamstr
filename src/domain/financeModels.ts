import {
  RUNWAY_DEPLETED_LABEL,
  RUNWAY_NO_BURN_LABEL,
  SCENARIO_BASE_KEY,
  SCENARIO_FACTOR_KEYS,
  SCENARIO_IDS,
  SCENARIO_KEY,
  SCENARIO_LABELS,
  SPINE,
  cashFlow,
  incomeStatement,
  isScenarioId,
  money,
  runway,
  scenarioRevenue,
  type CashFlowOutput,
  type IncomeStatementOutput,
  type ScenarioId,
  type ScenarioRevenueOutput,
  type SpineModuleRef,
} from './financePropagation';

/**
 * Kullanıcı varsayımlarından türeyen BELİRLENİMCİ finans modelleri.
 *
 * KAPSAM — İKİ AYRI ŞEKİL
 *  1. İZOLE modeller: 12 İşletme Sermayesi, 13 Vergiler, 14 Finansman,
 *     17 Bilanço, 20 Bütçe/Gerçekleşen. Her biri YALNIZ kendi girdilerinin
 *     işlevidir; başka bir modülün çıktısını okumaz.
 *  2. YAYILIM omurgası: 06 Gelir Modelleri (+13) → 15 Gelir Tablosu →
 *     16 Nakit Akışı → 18 Runway. Bu aşamalar bir ANLIK GÖRÜNTÜ (snapshot)
 *     alır; saf aritmetiği `domain/financePropagation.ts` tutar.
 * Orijinal gereksinim (satır 14) 14 finans modülünün tamamının tablo, KPI ve
 * grafikle gelmesini ister; girdi alan ama hiçbir şey hesaplamayan bir modül bu
 * gereksinimi karşılamaz.
 *
 * DÜRÜSTLÜK SÖZLEŞMESİ — burada üretilen HİÇBİR değer:
 *  - kanonik çalışma kitabı verisi,
 *  - gerçekleşen (actual) veri,
 *  - yasal/hukuki/mali gerçek,
 *  - denetlenmiş veya onaylanmış kayıt
 * DEĞİLDİR. Her çıktı `USER_ASSUMPTION` kaynaklıdır ve `Kullanıcı varsayımı`
 * olarak etiketlenir. Kanonik KAYNAK türevi (bkz. `financeService.derivedBlocked`)
 * bu katmanla AÇILMAZ: modülün kanonik hazırlığı, kaynak eşlemesi ve bloke
 * gerekçeleri birebir korunur. Burada eklenen şey, kaynağın yerine geçen bir çıktı
 * değil, kullanıcının kendi varsayımlarıyla kurduğu AYRI ve açıkça etiketli bir
 * modeldir.
 *
 * KAPALI DEVRE: eksik, sayı olmayan, sonlu olmayan veya etki alanı dışındaki her
 * girdi tipli bir gerekçe listesiyle reddedilir. NaN/Infinity ya da yarı yanıltıcı
 * kısmi çıktı ÜRETİLMEZ.
 *
 * BELİRLENİMCİLİK: hesap yalnızca verilen girdilerin (ve yayılım aşamalarında
 * verilen anlık görüntünün) işlevidir. Gizli sabit, `Date.now()`, rastgelelik,
 * çevre değişkeni veya ÖRTÜK DEPO OKUMASI KULLANILMAZ; aynı girdi her zaman aynı
 * çıktıyı verir. Anlık görüntüyü okuyup buraya veren taraf servis katmanıdır
 * (bkz. `services/financePropagationService.ts`).
 */

/** Bu katmanın ürettiği her çıktının kaynağı. */
export const MODEL_PROVENANCE = 'USER_ASSUMPTION' as const;

/** Arayüzde ve çıktıda görünen kaynak etiketi. */
export const ASSUMPTION_PROVENANCE_LABEL = 'Kullanıcı varsayımı — doğrulanmamış';

export interface ModelIssue {
  /** Sorunlu girdi anahtarı (`*` modül geneli). */
  key: string;
  label: string;
  message: string;
  /**
   * Sorunun KAYNAKLANDIĞI modül. Yayılım zincirinde bir aşama, kendisinden
   * ÖNCEKİ bir modülün eksik girdisi yüzünden kapanabilir; o zaman aşağı akış
   * "kim yüzünden" sorusunu tipli olarak yanıtlayabilmelidir. İzole modeller bu
   * alanı doldurmaz (geriye uyumluluk: alan isteğe bağlıdır).
   */
  moduleId?: string;
}

export interface ModelMetric {
  key: string;
  label: string;
  value: number;
  unit: string;
  /** Hesabın açık formülü — kullanıcı sayının nereden geldiğini görebilmelidir. */
  formula: string;
}

export interface ModelCell {
  label: string;
  value: number | string;
}

export interface ModelTableRow {
  key: string;
  label: string;
  cells: ModelCell[];
}

export interface ModelSeriesPoint {
  label: string;
  values: Record<string, number>;
}

export interface ModelSeries {
  kind: string;
  xLabel: string;
  /** Seride çizilecek ölçüt anahtarları ve Türkçe adları. */
  measures: Array<{ key: string; label: string }>;
  points: ModelSeriesPoint[];
}

/** Bir aşamanın beslendiği YUKARI AKIŞ modülü — arayüzde adıyla gösterilir. */
export interface ModelUpstreamRef {
  moduleId: string;
  label: string;
  note: string;
}

export interface ModuleModel {
  moduleId: string;
  title: string;
  provenance: typeof MODEL_PROVENANCE;
  provenanceLabel: string;
  /** Konvansiyon + formül açıklaması; arayüzde olduğu gibi gösterilir. */
  formulaNote: string;
  metrics: ModelMetric[];
  rows: ModelTableRow[];
  /** Yalnızca gerçekten hesaplanmış bir seri varsa dolu; sahte kapsam üretilmez. */
  series: ModelSeries | null;
  /**
   * Seri YOKKEN gösterilecek modüle özgü gerekçe. Boş bırakılırsa arayüz genel
   * gerekçeyi gösterir; her modül kendi eksikliğini kendi diliyle söylemelidir.
   */
  seriesNote?: string;
  /** İzole modellerde boştur; yayılım aşamalarında beslendiği modülleri sayar. */
  upstream: ModelUpstreamRef[];
}

export type ModuleModelResult =
  | { ok: true; model: ModuleModel }
  | { ok: false; issues: ModelIssue[] };

// ---------------------------------------------------------------------------
// Girdi ayrıştırma — kapalı devre
// ---------------------------------------------------------------------------

interface FieldSpec {
  key: string;
  label: string;
  unit: string;
  min?: number;
  max?: number;
  integer?: boolean;
  /** `true` ise değer kesinlikle sıfırdan büyük olmalıdır. */
  positive?: boolean;
}

/**
 * Ham metni sayıya çevirir.
 *
 * Kabul edilen biçim bilinçli olarak DARdır: isteğe bağlı işaret, rakamlar ve tek
 * bir ondalık ayırıcı (`.` veya `,`). Binlik ayırıcı KABUL EDİLMEZ — "1.234"
 * ifadesinin bin iki yüz otuz dört mü yoksa 1,234 mü olduğu belirsizdir ve
 * belirsiz bir tutarı sessizce yorumlamak, kullanıcının parasal girdisini
 * sessizce değiştirmek demektir.
 */
function toNumber(raw: string): number | null {
  const s = raw.trim();
  if (s === '') return null;
  if (!/^[+-]?\d+(?:[.,]\d+)?$/.test(s)) return null;
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

const fmtNum = (n: number): string => n.toLocaleString('tr-TR', { maximumFractionDigits: 6 });

/**
 * Alan kümesini okur. TÜM sorunlar tek seferde toplanır: kullanıcı hatalarını
 * teker teker keşfetmek zorunda kalmaz.
 */
function readFields(
  values: Record<string, string>,
  specs: FieldSpec[],
): { ok: true; v: Record<string, number> } | { ok: false; issues: ModelIssue[] } {
  const issues: ModelIssue[] = [];
  const v: Record<string, number> = {};

  for (const spec of specs) {
    const raw = values[spec.key];
    if (raw == null || raw.trim() === '') {
      issues.push({
        key: spec.key,
        label: spec.label,
        message: `“${spec.label}” girilmedi. Bu alan olmadan hesap yapılmaz; panel varsayılan sayı üretmez.`,
      });
      continue;
    }
    const n = toNumber(raw);
    if (n === null) {
      issues.push({
        key: spec.key,
        label: spec.label,
        message: `“${spec.label}” sayıya çevrilemedi (“${raw.trim()}”). Ondalık ayırıcı olarak virgül veya nokta kullanın; binlik ayırıcı kullanmayın.`,
      });
      continue;
    }
    if (spec.integer && !Number.isInteger(n)) {
      issues.push({
        key: spec.key,
        label: spec.label,
        message: `“${spec.label}” tam sayı olmalıdır (girilen: ${fmtNum(n)} ${spec.unit}).`,
      });
      continue;
    }
    if (spec.positive && n <= 0) {
      issues.push({
        key: spec.key,
        label: spec.label,
        message: `“${spec.label}” sıfırdan büyük olmalıdır (girilen: ${fmtNum(n)} ${spec.unit}).`,
      });
      continue;
    }
    if (spec.min != null && n < spec.min) {
      issues.push({
        key: spec.key,
        label: spec.label,
        message: `“${spec.label}” en az ${fmtNum(spec.min)} ${spec.unit} olmalıdır (girilen: ${fmtNum(n)}).`,
      });
      continue;
    }
    if (spec.max != null && n > spec.max) {
      issues.push({
        key: spec.key,
        label: spec.label,
        message: `“${spec.label}” en çok ${fmtNum(spec.max)} ${spec.unit} olabilir (girilen: ${fmtNum(n)}).`,
      });
      continue;
    }
    v[spec.key] = n;
  }

  return issues.length > 0 ? { ok: false, issues } : { ok: true, v };
}

// NOT: `money` (kuruş yuvarlaması) artık `domain/financePropagation.ts` içinde
// TEK yerde tanımlıdır ve yukarıda ithal edilir. İki ayrı yuvarlama kuralı,
// 15'in net sonucu 16'nın nakit girdisi olduğunda zincirin kendi içinde mutabık
// kalmaması demek olurdu.

/**
 * Son çare emniyeti: hesaplanmış hiçbir sayı sonsuz/NaN olarak DÖNMEZ. Bir
 * formül beklenmedik biçimde sonlu olmayan bir değer üretirse model bütünüyle
 * reddedilir; yarı doğru bir tablo göstermek, hiç göstermemekten kötüdür.
 */
function guardFinite(metrics: ModelMetric[], rows: ModelTableRow[]): ModelIssue | null {
  for (const m of metrics) {
    if (!Number.isFinite(m.value)) {
      return {
        key: m.key,
        label: m.label,
        message: `“${m.label}” hesabı sonlu bir sayı üretmedi; girdiler bu haliyle kullanılamaz.`,
      };
    }
  }
  for (const r of rows) {
    for (const c of r.cells) {
      if (typeof c.value === 'number' && !Number.isFinite(c.value)) {
        return {
          key: r.key,
          label: r.label,
          message: `“${r.label} · ${c.label}” hesabı sonlu bir sayı üretmedi; girdiler bu haliyle kullanılamaz.`,
        };
      }
    }
  }
  return null;
}

const TRY = '₺';
const DAY = 'gün';

// ---------------------------------------------------------------------------
// 12 — İşletme Sermayesi
// ---------------------------------------------------------------------------

const WC_FIELDS: FieldSpec[] = [
  { key: 'dio', label: 'Stok gün sayısı (DIO)', unit: DAY, min: 0, max: 3650 },
  { key: 'dso', label: 'Alacak tahsil süresi (DSO)', unit: DAY, min: 0, max: 3650 },
  { key: 'dpo', label: 'Borç ödeme süresi (DPO)', unit: DAY, min: 0, max: 3650 },
  { key: 'annual_revenue_base', label: 'Yıllık operasyon geliri tabanı', unit: TRY, min: 0, max: 1e15 },
  {
    key: 'annual_cogs_base',
    label: 'Yıllık satılan hizmet/ürün maliyeti tabanı',
    unit: TRY,
    min: 0,
    max: 1e15,
  },
  { key: 'deferred_revenue', label: 'Ertelenmiş gelir', unit: TRY, min: 0, max: 1e15 },
  { key: 'period_days', label: 'Dönem gün sayısı', unit: DAY, min: 1, max: 366, integer: true },
];

const WC_NOTE =
  'Konvansiyon: 360/365 gün yerine KULLANICININ girdiği dönem gün sayısı esas alınır. ' +
  'Günlük gelir = yıllık gelir tabanı ÷ dönem gün sayısı; günlük maliyet = yıllık maliyet ' +
  'tabanı ÷ dönem gün sayısı. Nakit dönüşüm döngüsü (NDD) = DIO + DSO − DPO (gün). ' +
  'Ticari alacak = DSO × günlük gelir; stok = DIO × günlük maliyet; ticari borç = DPO × ' +
  'günlük maliyet. İşletme sermayesi ihtiyacı (İSİ) = ticari alacak + stok − ticari borç − ' +
  'ertelenmiş gelir (₺). Ertelenmiş gelir peşin tahsil edildiği için ihtiyacı AZALTIR. ' +
  'Tüm girdiler KULLANICI VARSAYIMIDIR; kanonik çalışma kitabı verisi veya gerçekleşen ' +
  'veri DEĞİLDİR.';

function workingCapitalModel(values: Record<string, string>): ModuleModelResult {
  const read = readFields(values, WC_FIELDS);
  if (!read.ok) return read;
  const { dio, dso, dpo, annual_revenue_base, annual_cogs_base, deferred_revenue, period_days } =
    read.v;

  const dailyRevenue = money(annual_revenue_base / period_days);
  const dailyCogs = money(annual_cogs_base / period_days);
  const receivables = money(dso * dailyRevenue);
  const inventory = money(dio * dailyCogs);
  const payables = money(dpo * dailyCogs);
  const ccc = dio + dso - dpo;
  const wcr = money(receivables + inventory - payables - deferred_revenue);

  const metrics: ModelMetric[] = [
    {
      key: 'ccc',
      label: 'Nakit dönüşüm döngüsü (NDD)',
      value: ccc,
      unit: DAY,
      formula: 'NDD = DIO + DSO − DPO',
    },
    {
      key: 'workingCapitalRequirement',
      label: 'İşletme sermayesi ihtiyacı (İSİ)',
      value: wcr,
      unit: TRY,
      formula: 'İSİ = ticari alacak + stok − ticari borç − ertelenmiş gelir',
    },
    {
      key: 'dailyRevenue',
      label: 'Günlük gelir',
      value: dailyRevenue,
      unit: `${TRY}/gün`,
      formula: 'Günlük gelir = yıllık gelir tabanı ÷ dönem gün sayısı',
    },
    {
      key: 'dailyCogs',
      label: 'Günlük maliyet',
      value: dailyCogs,
      unit: `${TRY}/gün`,
      formula: 'Günlük maliyet = yıllık maliyet tabanı ÷ dönem gün sayısı',
    },
    {
      key: 'receivables',
      label: 'Ticari alacak',
      value: receivables,
      unit: TRY,
      formula: 'Ticari alacak = DSO × günlük gelir',
    },
    {
      key: 'inventory',
      label: 'Stok',
      value: inventory,
      unit: TRY,
      formula: 'Stok = DIO × günlük maliyet',
    },
    {
      key: 'payables',
      label: 'Ticari borç',
      value: payables,
      unit: TRY,
      formula: 'Ticari borç = DPO × günlük maliyet',
    },
  ];

  const rows: ModelTableRow[] = [
    {
      key: 'wc_receivables',
      label: 'Ticari alacak',
      cells: [
        { label: 'Gün', value: dso },
        { label: 'Günlük taban (₺)', value: dailyRevenue },
        { label: 'Tutar (₺)', value: receivables },
        { label: 'Formül', value: 'DSO × günlük gelir' },
      ],
    },
    {
      key: 'wc_inventory',
      label: 'Stok',
      cells: [
        { label: 'Gün', value: dio },
        { label: 'Günlük taban (₺)', value: dailyCogs },
        { label: 'Tutar (₺)', value: inventory },
        { label: 'Formül', value: 'DIO × günlük maliyet' },
      ],
    },
    {
      key: 'wc_payables',
      label: 'Ticari borç (−)',
      cells: [
        { label: 'Gün', value: dpo },
        { label: 'Günlük taban (₺)', value: dailyCogs },
        { label: 'Tutar (₺)', value: -payables },
        { label: 'Formül', value: '− (DPO × günlük maliyet)' },
      ],
    },
    {
      key: 'wc_deferred',
      label: 'Ertelenmiş gelir (−)',
      cells: [
        { label: 'Gün', value: '—' },
        { label: 'Günlük taban (₺)', value: '—' },
        { label: 'Tutar (₺)', value: -money(deferred_revenue) },
        { label: 'Formül', value: '− ertelenmiş gelir (peşin tahsilat)' },
      ],
    },
    {
      key: 'wc_total',
      label: 'İşletme sermayesi ihtiyacı',
      cells: [
        { label: 'Gün', value: ccc },
        { label: 'Günlük taban (₺)', value: '—' },
        { label: 'Tutar (₺)', value: wcr },
        { label: 'Formül', value: 'alacak + stok − borç − ertelenmiş gelir' },
      ],
    },
  ];

  const series: ModelSeries = {
    kind: 'bar',
    xLabel: 'İşletme sermayesi bileşeni',
    measures: [{ key: 'tutar', label: 'Tutar (₺) — kullanıcı varsayımı' }],
    points: [
      { label: 'Ticari alacak', values: { tutar: receivables } },
      { label: 'Stok', values: { tutar: inventory } },
      { label: 'Ticari borç', values: { tutar: -payables } },
      { label: 'Ertelenmiş gelir', values: { tutar: -money(deferred_revenue) } },
      { label: 'İSİ (net)', values: { tutar: wcr } },
    ],
  };

  return finish('12-isletme-sermayesi', 'İşletme Sermayesi', WC_NOTE, metrics, rows, series);
}

// ---------------------------------------------------------------------------
// 13 — Vergiler
// ---------------------------------------------------------------------------

const TAX_FIELDS: FieldSpec[] = [
  { key: 'tax_base', label: 'Vergi matrahı', unit: TRY, min: 0, max: 1e15 },
  { key: 'tax_rate', label: 'Vergi oranı', unit: '%', min: 0, max: 100 },
  {
    key: 'tax_period_count',
    label: 'Ödeme dönemi sayısı',
    unit: 'dönem',
    min: 1,
    max: 60,
    integer: true,
  },
];

const TAX_NOTE =
  'Konvansiyon: vergi tutarı = matrah × oran ÷ 100. Ödeme takvimi, tutarı eşit ' +
  'dönemlere böler; kuruş yuvarlama artığı SON döneme yazılır, böylece takvim toplamı ' +
  'vergi tutarına birebir eşit kalır. Dönemler “Dönem 1…N” olarak numaralandırılır; ' +
  'takvim kullanıcı girdisinden türetilir, takvim yılı veya beyan tarihi VARSAYILMAZ. ' +
  'UYARI: buradaki oran KULLANICININ girdiği varsayımdır. Kaynak çalışma kitabındaki ' +
  'oranlar doğrulanmamış referans parametrelerdir; hiçbiri hukuki veya mali gerçek ' +
  'değildir ve mali müşavir teyidi olmadan kullanılamaz.';

function taxModel(values: Record<string, string>): ModuleModelResult {
  const read = readFields(values, TAX_FIELDS);
  if (!read.ok) return read;
  const { tax_base, tax_rate, tax_period_count } = read.v;

  const taxAmount = money((tax_base * tax_rate) / 100);
  const n = tax_period_count;
  const per = money(taxAmount / n);

  const rows: ModelTableRow[] = [];
  const points: ModelSeriesPoint[] = [];
  let paid = 0;
  for (let i = 1; i <= n; i += 1) {
    // Son dönem yuvarlama artığını üstlenir: toplam matematiksel olarak korunur.
    const amount = i === n ? money(taxAmount - paid) : per;
    paid = money(paid + amount);
    rows.push({
      key: `tax_p${i}`,
      label: `Dönem ${i}`,
      cells: [
        { label: 'Ödeme tutarı (₺)', value: amount },
        { label: 'Kümülatif ödeme (₺)', value: paid },
        { label: 'Kalan yükümlülük (₺)', value: money(taxAmount - paid) },
      ],
    });
    points.push({ label: `Dönem ${i}`, values: { odeme: amount } });
  }

  const metrics: ModelMetric[] = [
    {
      key: 'taxAmount',
      label: 'Hesaplanan vergi tutarı',
      value: taxAmount,
      unit: TRY,
      formula: 'Vergi = matrah × oran ÷ 100',
    },
    {
      key: 'effectiveRate',
      label: 'Uygulanan oran',
      value: tax_rate,
      unit: '%',
      formula: 'Kullanıcının girdiği oran (kanonik/yasal oran değildir)',
    },
    {
      key: 'periodCount',
      label: 'Ödeme dönemi sayısı',
      value: n,
      unit: 'dönem',
      formula: 'Kullanıcının girdiği dönem sayısı',
    },
    {
      key: 'periodAmount',
      label: 'Dönem başına ödeme',
      value: per,
      unit: TRY,
      formula: 'Dönem ödemesi = vergi ÷ dönem sayısı (artık son döneme)',
    },
  ];

  const series: ModelSeries = {
    kind: 'bar',
    xLabel: 'Ödeme dönemi',
    measures: [{ key: 'odeme', label: 'Dönem ödemesi (₺) — kullanıcı varsayımı' }],
    points,
  };

  return finish('13-vergiler', 'Vergiler ve Vergi Yönetimi', TAX_NOTE, metrics, rows, series);
}

// ---------------------------------------------------------------------------
// 14 — Finansman
// ---------------------------------------------------------------------------

/** Modül 14'ün ZORUNLU kullanıcı ödemesi — panel bu tutarı türetmez. */
export const FINANCING_PAYMENT_KEY = 'periodic_payment';

export const FINANCING_PAYMENT_LABEL = 'Dönemsel ödeme (taksit) tutarı';

const FIN_FIELDS: FieldSpec[] = [
  { key: 'principal', label: 'Anapara', unit: TRY, positive: true, max: 1e15 },
  { key: 'interest_rate', label: 'Faiz oranı (yıllık nominal)', unit: '%', min: 0, max: 200 },
  {
    key: 'term_periods',
    label: 'Vade (dönem sayısı)',
    unit: 'dönem',
    min: 1,
    max: 600,
    integer: true,
  },
  {
    key: FINANCING_PAYMENT_KEY,
    label: FINANCING_PAYMENT_LABEL,
    unit: TRY,
    positive: true,
    max: 1e15,
  },
];

const FIN_NOTE =
  'Geri ödeme konvansiyonu: dönemsel ödeme tutarı KULLANICI TARAFINDAN GİRİLİR. Panel ' +
  'taksit tutarını kendi seçmez, türetmez ve varsayılan önermez; boş bırakılırsa hesap ' +
  'YAPILMAZ. Dönem AYLIKtır ve dönemsel faiz i = yıllık nominal oran ÷ 100 ÷ 12 (basit ' +
  'bölme; efektif/bileşik yıllık orana çevrilmez). Her dönem: faiz = açılış bakiyesi × i, ' +
  'anapara payı = girilen ödeme − faiz, kapanış = açılış − anapara payı. ' +
  'SON TAKSİT SINIRI: kalan anapara girilen ödemeden küçükse son taksit, kalan anapara + ' +
  'o dönemin faizi ile SINIRLANIR; bu satır “son taksit kalan anaparaya göre ' +
  'sınırlandırıldı” olarak etiketlenir ve tam ödeme tahsil edilmiş gibi gösterilmez. ' +
  'ERKEN KAPANIŞ: anapara vadeden önce kapanırsa takvim o dönemde durur ve kalan dönemler ' +
  'için satır üretilmez. KAPALI DEVRE: ödeme girilmemişse, sayıya çevrilemiyorsa, sonlu ' +
  'değilse, sıfır veya negatifse, dönem faizini karşılamıyorsa (bakiye hiç azalmaz) ya da ' +
  'girilen vade içinde anaparayı kapatmıyorsa hiçbir sayısal çıktı üretilmez; kısmi takvim ' +
  'başarı sayılmaz. Toplam geri ödeme, satır taksitleri toplamı ile birebir mutabıktır ve ' +
  'toplam faiz + ödenen anaparaya eşittir. Anapara, oran, vade ve ödeme KULLANICI ' +
  'VARSAYIMIDIR; imzalanmış bir kredi sözleşmesi, kanonik finansman tablosu veya mali ' +
  'tavsiye DEĞİLDİR.';

/** Takvim satırının hangi kuralla kapandığını anlatan açık etiketler. */
const FIN_ROW_NORMAL = 'Girilen ödeme uygulandı';
const FIN_ROW_CAPPED = 'Son taksit kalan anaparaya göre sınırlandırıldı';
const FIN_ROW_EARLY = 'Anapara vadeden önce kapandı — erken kapanış';
const FIN_ROW_CAPPED_EARLY = `${FIN_ROW_CAPPED}; anapara vadeden önce kapandı (erken kapanış)`;

function financingModel(values: Record<string, string>): ModuleModelResult {
  const read = readFields(values, FIN_FIELDS);
  if (!read.ok) return read;
  const { principal, interest_rate, term_periods } = read.v;
  const payment = money(read.v[FINANCING_PAYMENT_KEY]);

  const n = term_periods;
  const i = interest_rate / 100 / 12;

  const reject = (message: string): ModuleModelResult => ({
    ok: false,
    issues: [{ key: FINANCING_PAYMENT_KEY, label: FINANCING_PAYMENT_LABEL, message }],
  });

  const rows: ModelTableRow[] = [];
  const points: ModelSeriesPoint[] = [];
  let balance = money(principal);
  let totalInterest = 0;
  let totalPaid = 0;
  let totalPrincipalPaid = 0;
  let cappedFinal = false;

  for (let p = 1; p <= n; p += 1) {
    const opening = balance;
    const interest = money(opening * i);

    // Ödeme dönem faizini karşılamıyorsa bakiye hiç azalmaz: plan kapanmaz ve
    // sonsuza kadar süren bir borç, "geçerli takvim" gibi gösterilemez.
    if (payment <= interest) {
      return reject(
        `Girilen dönemsel ödeme (${fmtNum(payment)} ${TRY}) ${p}. dönemin faizini ` +
          `(${fmtNum(interest)} ${TRY}) karşılamıyor. Ödeme faizden büyük olmalıdır; aksi ` +
          'hâlde anapara hiç azalmaz ve plan kapanmaz. Hesap yapılmadı.',
      );
    }

    let principalPart = money(payment - interest);
    let instalment = payment;
    // Kalan anaparadan fazlası tahsil edilmiş gibi gösterilmez: son taksit
    // kalan anapara + dönem faizi ile SINIRLANIR.
    if (principalPart >= opening) {
      principalPart = opening;
      instalment = money(opening + interest);
      if (instalment < payment) cappedFinal = true;
    }
    const closing = money(opening - principalPart);

    totalInterest = money(totalInterest + interest);
    totalPaid = money(totalPaid + instalment);
    totalPrincipalPaid = money(totalPrincipalPaid + principalPart);
    balance = closing;

    const closed = closing <= 0;
    const early = closed && p < n;
    const note = closed
      ? cappedFinal && early
        ? FIN_ROW_CAPPED_EARLY
        : cappedFinal
          ? FIN_ROW_CAPPED
          : early
            ? FIN_ROW_EARLY
            : FIN_ROW_NORMAL
      : FIN_ROW_NORMAL;

    rows.push({
      key: `fin_p${p}`,
      label: `Dönem ${p}`,
      cells: [
        { label: 'Açılış bakiyesi (₺)', value: opening },
        { label: 'Taksit (₺)', value: instalment },
        { label: 'Faiz (₺)', value: interest },
        { label: 'Anapara payı (₺)', value: principalPart },
        { label: 'Kapanış bakiyesi (₺)', value: closing },
        { label: 'Açıklama', value: note },
      ],
    });
    points.push({
      label: `Dönem ${p}`,
      values: { faiz: interest, anapara: principalPart },
    });

    // Anapara kapandı: kalan dönemler için sahte satır üretilmez.
    if (closed) break;
  }

  // Vade içinde kapanmayan plan KISMİ takvim olarak başarı sayılmaz.
  if (balance > 0) {
    return reject(
      `Girilen dönemsel ödeme (${fmtNum(payment)} ${TRY}) anaparayı ${fmtNum(n)} dönemlik ` +
        `vade içinde kapatmıyor; ${fmtNum(n)}. dönem sonunda ${fmtNum(balance)} ${TRY} bakiye ` +
        'kalıyor. Ödemeyi artırın veya vadeyi uzatın. Kısmi takvim üretilmedi.',
    );
  }

  const periodsUsed = rows.length;
  const earlyClosure = periodsUsed < n;

  // MUTABAKAT: toplam geri ödeme, satır taksitleriyle ve faiz + anapara ile
  // birebir tutmalıdır. Tutmuyorsa sayı gösterilmez.
  const rowPaidSum = rows.reduce(
    (s, r) => money(s + Number(r.cells.find((c) => c.label === 'Taksit (₺)')!.value)),
    0,
  );
  if (rowPaidSum !== totalPaid || money(totalInterest + totalPrincipalPaid) !== totalPaid) {
    return reject(
      'Ödeme planının nakit akışı satırlarla mutabık kalmadı (toplam geri ödeme ' +
        `${fmtNum(totalPaid)} ${TRY}, satır toplamı ${fmtNum(rowPaidSum)} ${TRY}). ` +
        'Mutabık olmayan tablo gösterilmez.',
    );
  }
  if (totalPrincipalPaid !== money(principal)) {
    return reject(
      `Ödenen anapara toplamı (${fmtNum(totalPrincipalPaid)} ${TRY}) girilen anaparaya ` +
        `(${fmtNum(money(principal))} ${TRY}) eşit çıkmadı. Mutabık olmayan tablo gösterilmez.`,
    );
  }

  const closureNote = earlyClosure
    ? `Anapara ${periodsUsed}. dönemde, ${fmtNum(n)} dönemlik vadeden ÖNCE kapandı (erken ` +
      'kapanış); kalan dönemler için satır üretilmedi.'
    : `Anapara vade sonunda (${periodsUsed}. dönem) kapandı.`;

  const metrics: ModelMetric[] = [
    {
      key: 'periodicPayment',
      label: 'Dönemsel ödeme (kullanıcı girdisi)',
      value: payment,
      unit: TRY,
      formula:
        'Kullanıcının girdiği dönemsel ödeme tutarı — panel taksit türetmez, ' +
        'annüite veya başka bir tutar seçmez.',
    },
    {
      key: 'periodicRate',
      label: 'Dönemsel faiz oranı',
      value: money(i * 100 * 1000) / 1000,
      unit: '%',
      formula: 'i = yıllık nominal oran ÷ 12',
    },
    {
      key: 'periodsUsed',
      label: 'Kapanışa kadar kullanılan dönem',
      value: periodsUsed,
      unit: 'dönem',
      formula: closureNote,
    },
    {
      key: 'finalInstalment',
      label: cappedFinal ? 'Son taksit (kalan anaparaya sınırlandı)' : 'Son taksit',
      value: Number(rows[rows.length - 1].cells.find((c) => c.label === 'Taksit (₺)')!.value),
      unit: TRY,
      formula: cappedFinal
        ? 'Son taksit = kalan anapara + o dönemin faizi (girilen ödemeden küçüktür)'
        : 'Son taksit = girilen dönemsel ödeme',
    },
    {
      key: 'totalInterest',
      label: 'Toplam faiz',
      value: totalInterest,
      unit: TRY,
      formula: 'Toplam faiz = Σ dönem faizleri',
    },
    {
      key: 'totalPrincipalPaid',
      label: 'Ödenen anapara',
      value: totalPrincipalPaid,
      unit: TRY,
      formula: 'Ödenen anapara = Σ anapara payları (girilen anaparaya eşit olmalıdır)',
    },
    {
      key: 'totalPaid',
      label: 'Toplam geri ödeme',
      value: totalPaid,
      unit: TRY,
      formula: 'Toplam geri ödeme = Σ satır taksitleri = toplam faiz + ödenen anapara',
    },
    {
      key: 'closingBalance',
      label: 'Kapanış bakiyesi',
      value: balance,
      unit: TRY,
      formula: 'Son dönem kapanış bakiyesi (geçerli planda sıfırdır)',
    },
  ];

  const series: ModelSeries = {
    kind: 'bar',
    xLabel: 'Dönem',
    measures: [
      { key: 'faiz', label: 'Faiz (₺) — kullanıcı varsayımı' },
      { key: 'anapara', label: 'Anapara payı (₺) — kullanıcı varsayımı' },
    ],
    points,
  };

  return finish(
    '14-finansman',
    'Finansman',
    `${FIN_NOTE} ${closureNote}`,
    metrics,
    rows,
    series,
  );
}

// ---------------------------------------------------------------------------
// 17 — Bilanço
// ---------------------------------------------------------------------------

const BS_FIELDS: FieldSpec[] = [
  { key: 'total_assets', label: 'Toplam varlıklar', unit: TRY, min: -1e15, max: 1e15 },
  { key: 'total_liabilities', label: 'Toplam yükümlülükler', unit: TRY, min: -1e15, max: 1e15 },
  { key: 'total_equity', label: 'Toplam öz kaynak', unit: TRY, min: -1e15, max: 1e15 },
];

/** Kuruş yuvarlamasından doğabilecek fark için açık tolerans. */
export const BALANCE_TOLERANCE = 0.01;

const BS_NOTE =
  'Konvansiyon: Aktif = Pasif + Öz kaynak. Fark = toplam varlıklar − (toplam ' +
  'yükümlülükler + toplam öz kaynak). Farkın mutlak değeri ' +
  `${BALANCE_TOLERANCE} ₺ toleransını aşmıyorsa denklik HAZIR, aşıyorsa BLOKE ` +
  'bildirilir. Öz kaynak negatif olabilir (birikmiş zarar), bu yüzden negatif değer ' +
  'reddedilmez. Denksiz bir bilanço asla “denk” gibi gösterilmez ve fark gizlenmez. ' +
  'Girilen tutarlar KULLANICI VARSAYIMIDIR; muhasebe kaynaklı veya denetlenmiş bilanço ' +
  'DEĞİLDİR.';

function balanceSheetModel(values: Record<string, string>): ModuleModelResult {
  const read = readFields(values, BS_FIELDS);
  if (!read.ok) return read;
  const { total_assets, total_liabilities, total_equity } = read.v;

  const liabilitiesPlusEquity = money(total_liabilities + total_equity);
  const difference = money(total_assets - liabilitiesPlusEquity);
  const balanced = Math.abs(difference) <= BALANCE_TOLERANCE;
  const stateLabel = balanced
    ? 'HAZIR — Aktif = Pasif denkliği sağlanıyor'
    : 'BLOKE — Aktif = Pasif denkliği tutmuyor (denksiz)';

  const metrics: ModelMetric[] = [
    {
      key: 'totalAssets',
      label: 'Toplam varlıklar (aktif)',
      value: money(total_assets),
      unit: TRY,
      formula: 'Kullanıcının girdiği toplam varlık',
    },
    {
      key: 'liabilitiesPlusEquity',
      label: 'Pasif + öz kaynak',
      value: liabilitiesPlusEquity,
      unit: TRY,
      formula: 'Pasif toplamı = yükümlülükler + öz kaynak',
    },
    {
      key: 'difference',
      label: 'Denklik farkı',
      value: difference,
      unit: TRY,
      formula: 'Fark = aktif − (yükümlülükler + öz kaynak)',
    },
  ];

  const rows: ModelTableRow[] = [
    {
      key: 'bs_assets',
      label: 'Aktif toplamı',
      cells: [
        { label: 'Tutar (₺)', value: money(total_assets) },
        { label: 'Açıklama', value: 'Kullanıcının girdiği toplam varlık' },
      ],
    },
    {
      key: 'bs_liabilities',
      label: 'Yükümlülükler',
      cells: [
        { label: 'Tutar (₺)', value: money(total_liabilities) },
        { label: 'Açıklama', value: 'Kısa + uzun vadeli yükümlülük toplamı' },
      ],
    },
    {
      key: 'bs_equity',
      label: 'Öz kaynak',
      cells: [
        { label: 'Tutar (₺)', value: money(total_equity) },
        { label: 'Açıklama', value: 'Sermaye + geçmiş dönem sonuçları' },
      ],
    },
    {
      key: 'bs_check',
      label: 'Aktif = Pasif kontrolü',
      cells: [
        { label: 'Tutar (₺)', value: difference },
        { label: 'Açıklama', value: stateLabel },
      ],
    },
  ];

  // 17 tek noktalı bir denklik kontrolüdür; zaman/dönem serisi YOKTUR. Sahte
  // grafik kapsamı üretmemek için seri bilinçli olarak boş bırakılır.
  return finish('17-bilanco', 'Bilanço', BS_NOTE, metrics, rows, null);
}

// ---------------------------------------------------------------------------
// 20 — Bütçe / Gerçekleşen
// ---------------------------------------------------------------------------

export const BUDGET_LINES_KEY = 'budget_actual_lines';

const BVA_NOTE =
  'Biçim: her satır “dönem;kategori;bütçe;gerçekleşen”. Sapma tutarı = gerçekleşen − ' +
  'bütçe. Sapma yüzdesi = (gerçekleşen − bütçe) ÷ |bütçe| × 100. ' +
  'SIFIR BÜTÇE KURALI: bütçe 0 ise yüzde HESAPLANMAZ — bölme yapılmaz ve sonuç ' +
  '“TANIMSIZ (bütçe = 0)” olarak yazılır; Infinity/NaN üretilmez. Sapma TUTARI bu ' +
  'durumda da hesaplanır. Girilen gerçekleşen değerler kullanıcı varsayımıdır; ' +
  'muhasebe/ERP kaynağından doğrulanmış gerçekleşen veri DEĞİLDİR.';

export const ZERO_BUDGET_PCT_LABEL = 'TANIMSIZ (bütçe = 0)';

function budgetVarianceModel(values: Record<string, string>): ModuleModelResult {
  const raw = values[BUDGET_LINES_KEY];
  const issues: ModelIssue[] = [];

  if (raw == null || raw.trim() === '') {
    return {
      ok: false,
      issues: [
        {
          key: BUDGET_LINES_KEY,
          label: 'Bütçe/gerçekleşen satırları',
          message:
            '“Bütçe/gerçekleşen satırları” girilmedi. Her satır “dönem;kategori;bütçe;gerçekleşen” ' +
            'biçiminde olmalıdır; panel varsayılan bütçe üretmez.',
        },
      ],
    };
  }

  const rows: ModelTableRow[] = [];
  const points: ModelSeriesPoint[] = [];
  let totalBudget = 0;
  let totalActual = 0;

  const lines = raw
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');

  lines.forEach((line, idx) => {
    const parts = line.split(';').map((p) => p.trim());
    const at = `Satır ${idx + 1}`;
    if (parts.length !== 4) {
      issues.push({
        key: BUDGET_LINES_KEY,
        label: at,
        message: `${at} dört alan içermeli (“dönem;kategori;bütçe;gerçekleşen”), ${parts.length} alan bulundu: “${line}”.`,
      });
      return;
    }
    const [period, category, budgetRaw, actualRaw] = parts;
    if (period === '' || category === '') {
      issues.push({
        key: BUDGET_LINES_KEY,
        label: at,
        message: `${at} için dönem ve kategori boş olamaz: “${line}”.`,
      });
      return;
    }
    const budget = toNumber(budgetRaw);
    const actual = toNumber(actualRaw);
    if (budget === null) {
      issues.push({
        key: BUDGET_LINES_KEY,
        label: at,
        message: `${at} bütçe değeri sayıya çevrilemedi (“${budgetRaw}”).`,
      });
      return;
    }
    if (actual === null) {
      issues.push({
        key: BUDGET_LINES_KEY,
        label: at,
        message: `${at} gerçekleşen değeri sayıya çevrilemedi (“${actualRaw}”).`,
      });
      return;
    }

    const variance = money(actual - budget);
    // SIFIR BÜTÇE KURALI: bölme YAPILMAZ; yüzde metin olarak TANIMSIZ döner.
    const pct: number | string =
      budget === 0 ? ZERO_BUDGET_PCT_LABEL : money((variance / Math.abs(budget)) * 100);

    totalBudget = money(totalBudget + budget);
    totalActual = money(totalActual + actual);

    rows.push({
      key: `bva_${idx}`,
      label: `${period} · ${category}`,
      cells: [
        { label: 'Bütçe (₺)', value: money(budget) },
        { label: 'Gerçekleşen (₺)', value: money(actual) },
        { label: 'Sapma tutarı (₺)', value: variance },
        { label: 'Sapma %', value: pct },
      ],
    });
    points.push({
      label: `${period} · ${category}`,
      values: { butce: money(budget), gerceklesen: money(actual) },
    });
  });

  if (issues.length > 0) return { ok: false, issues };
  if (rows.length === 0) {
    return {
      ok: false,
      issues: [
        {
          key: BUDGET_LINES_KEY,
          label: 'Bütçe/gerçekleşen satırları',
          message: 'Geçerli hiçbir bütçe/gerçekleşen satırı okunamadı.',
        },
      ],
    };
  }

  const totalVariance = money(totalActual - totalBudget);
  const totalPct: number | string =
    totalBudget === 0 ? ZERO_BUDGET_PCT_LABEL : money((totalVariance / Math.abs(totalBudget)) * 100);

  rows.push({
    key: 'bva_total',
    label: 'TOPLAM',
    cells: [
      { label: 'Bütçe (₺)', value: totalBudget },
      { label: 'Gerçekleşen (₺)', value: totalActual },
      { label: 'Sapma tutarı (₺)', value: totalVariance },
      { label: 'Sapma %', value: totalPct },
    ],
  });

  const metrics: ModelMetric[] = [
    {
      key: 'totalBudget',
      label: 'Toplam bütçe',
      value: totalBudget,
      unit: TRY,
      formula: 'Σ satır bütçeleri',
    },
    {
      key: 'totalActual',
      label: 'Toplam gerçekleşen (kullanıcı varsayımı)',
      value: totalActual,
      unit: TRY,
      formula: 'Σ satır gerçekleşenleri',
    },
    {
      key: 'totalVariance',
      label: 'Toplam sapma tutarı',
      value: totalVariance,
      unit: TRY,
      formula: 'Sapma = gerçekleşen − bütçe',
    },
    {
      key: 'lineCount',
      label: 'Satır sayısı',
      value: rows.length - 1,
      unit: 'satır',
      formula: 'Girilen geçerli satır adedi',
    },
  ];

  const series: ModelSeries = {
    kind: 'bar',
    xLabel: 'Dönem · kategori',
    measures: [
      { key: 'butce', label: 'Bütçe (₺) — kullanıcı varsayımı' },
      { key: 'gerceklesen', label: 'Gerçekleşen (₺) — kullanıcı varsayımı' },
    ],
    points,
  };

  return finish('20-butce-gerceklesen', 'Bütçe / Gerçekleşen', BVA_NOTE, metrics, rows, series);
}

// ---------------------------------------------------------------------------
// YAYILIM OMURGASI — 06 (+13) → 15 → 16 → 18
//
// Bu bölümdeki aşamalar tek bir ANLIK GÖRÜNTÜ üzerinden hesaplanır. Aritmetik
// `domain/financePropagation.ts` içindedir; burada yalnızca ayrıştırma, tipli
// gerekçe üretimi ve sunum modeli kurulur.
//
// KAPALI DEVRE ZİNCİRİ: bir aşama kapanırsa ondan BESLENEN her aşama da kapanır
// ve gerekçe, sorunun KAYNAKLANDIĞI modülü hem `moduleId` alanıyla hem de
// metnin içinde adıyla bildirir. Kısmi tablo, kısmi KPI veya kısmi seri
// ÜRETİLMEZ.
// ---------------------------------------------------------------------------

/** Modül kimliği → o modülün ham kullanıcı girdileri. */
export type AssumptionSnapshot = Record<string, Record<string, string>>;

type StageResult<T> = { ok: true; v: T } | { ok: false; issues: ModelIssue[] };

const MONTH = 'ay';
const FACTOR = 'katsayı';

const named = (r: SpineModuleRef): string => `«${r.code} ${r.title}»`;

/**
 * Bir aşamanın KENDİ alanlarını anlık görüntüden okur.
 *
 * Gerekçeler doğdukları anda modül adıyla etiketlenir. Sonradan "yukarı akış
 * sarmalaması" yapılmaz: iki kademe aşağıda bir gerekçenin iki kez sarmalanıp
 * sarmalanmadığını takip etmek gerekir ve o defter tutma sessizce yanlış
 * etiketlenmiş gerekçeler üretirdi. Her gerekçe kendini bir kez tanıtır.
 */
function readStage(
  ref: SpineModuleRef,
  snapshot: AssumptionSnapshot,
  specs: FieldSpec[],
): StageResult<Record<string, number>> {
  const read = readFields(snapshot[ref.id] ?? {}, specs);
  if (read.ok) return { ok: true, v: read.v };
  return {
    ok: false,
    issues: read.issues.map((i) => ({
      ...i,
      moduleId: ref.id,
      message: `${named(ref)} girdisi eksik veya geçersiz: ${i.message}`,
    })),
  };
}

const stageIssue = (ref: SpineModuleRef, key: string, label: string, message: string): ModelIssue => ({
  key,
  label,
  moduleId: ref.id,
  message: `${named(ref)} girdisi eksik veya geçersiz: ${message}`,
});

// ---- Aşama 06 --------------------------------------------------------------

const SCENARIO_FIELDS: FieldSpec[] = [
  {
    key: SCENARIO_BASE_KEY,
    label: 'Taban dönem geliri (senaryo öncesi)',
    unit: TRY,
    min: 0,
    max: 1e15,
  },
  { key: SCENARIO_FACTOR_KEYS.kotumser, label: 'Kötümser senaryo katsayısı', unit: FACTOR, min: 0, max: 1000 },
  { key: SCENARIO_FACTOR_KEYS.medyan, label: 'Medyan senaryo katsayısı', unit: FACTOR, min: 0, max: 1000 },
  { key: SCENARIO_FACTOR_KEYS.iyimser, label: 'İyimser senaryo katsayısı', unit: FACTOR, min: 0, max: 1000 },
];

const SCENARIO_NOTE =
  'Konvansiyon: senaryo geliri = taban dönem geliri × SEÇİLİ senaryo katsayısı. ' +
  'Senaryo boyutunun sahibi 06’dır ve seçim ZORUNLUDUR: panel hiçbir senaryoyu kendi ' +
  'seçmez, sessiz varsayılan kullanmaz ve seçim yapılmadan hesap üretmez. Taban gelir ' +
  'ile kötümser/medyan/iyimser katsayılarının ÜÇÜ DE görünür ve zorunlu kullanıcı ' +
  'varsayımıdır; hiçbiri kaynak GELİR SENARYOSU satırlarından, PROXY seriden veya gizli ' +
  'bir sabitten türetilmez. Seçilen senaryo 15 → 16 → 18 zincirine yayılır ve zincirin ' +
  'tamamı tek bir kayıtlı anlık görüntüden yeniden hesaplanır. Buradaki hiçbir tutar ' +
  'kanonik çalışma kitabı verisi, gerçekleşen (actual) veri, denetlenmiş kayıt ya da ' +
  'mali tavsiye DEĞİLDİR ve modülün kaynak hazırlığını değiştirmez.';

/**
 * Senaryo seçimi KAPALI DEVREdir: boş, tanınmayan, harf katlaması gereken veya
 * kırpılması gereken bir değer kabul EDİLMEZ. Seçilmemiş bir senaryoyu sessizce
 * "medyan" saymak, kullanıcının hiç vermediği bir kararı ona atfetmek olurdu.
 */
function readScenario(snapshot: AssumptionSnapshot): StageResult<ScenarioId> {
  const raw = snapshot[SPINE.revenue.id]?.[SCENARIO_KEY];
  const label = 'Gelir senaryosu';
  const allowed = SCENARIO_IDS.map((s) => `${s} (${SCENARIO_LABELS[s]})`).join(' · ');

  if (raw == null || raw.trim() === '') {
    return {
      ok: false,
      issues: [
        stageIssue(
          SPINE.revenue,
          SCENARIO_KEY,
          label,
          `“${label}” seçilmedi. Zincirin tamamı bu seçime bağlıdır; panel varsayılan ` +
            `senaryo seçmez. Seçenekler: ${allowed}.`,
        ),
      ],
    };
  }
  if (!isScenarioId(raw)) {
    return {
      ok: false,
      issues: [
        stageIssue(
          SPINE.revenue,
          SCENARIO_KEY,
          label,
          `“${label}” tanınmadı (“${raw}”). Yalnızca şu değerler geçerlidir: ${allowed}. ` +
            'Yaklaşık eşleme yapılmaz.',
        ),
      ],
    };
  }
  return { ok: true, v: raw };
}

function revenueStage(snapshot: AssumptionSnapshot): StageResult<ScenarioRevenueOutput> {
  const scenario = readScenario(snapshot);
  const fields = readStage(SPINE.revenue, snapshot, SCENARIO_FIELDS);
  if (!scenario.ok || !fields.ok) {
    return {
      ok: false,
      issues: [...(scenario.ok ? [] : scenario.issues), ...(fields.ok ? [] : fields.issues)],
    };
  }
  return {
    ok: true,
    v: scenarioRevenue({
      baseRevenue: fields.v[SCENARIO_BASE_KEY],
      factors: {
        kotumser: fields.v[SCENARIO_FACTOR_KEYS.kotumser],
        medyan: fields.v[SCENARIO_FACTOR_KEYS.medyan],
        iyimser: fields.v[SCENARIO_FACTOR_KEYS.iyimser],
      },
      scenario: scenario.v,
    }),
  };
}

function scenarioRevenueModel(
  _values: Record<string, string>,
  snapshot: AssumptionSnapshot,
): ModuleModelResult {
  const stage = revenueStage(snapshot);
  if (!stage.ok) return { ok: false, issues: stage.issues };
  const s = stage.v;
  const pick = `${s.scenarioLabel} · ${s.scenario}`;

  const metrics: ModelMetric[] = [
    {
      key: 'scenarioRevenue',
      label: `Senaryo geliri (${pick})`,
      value: s.revenue,
      unit: TRY,
      formula: `Senaryo geliri = taban dönem geliri × seçili senaryo katsayısı (${pick})`,
    },
    {
      key: 'appliedFactor',
      label: `Uygulanan senaryo katsayısı (${pick})`,
      value: s.appliedFactor,
      unit: FACTOR,
      formula: `Kullanıcının ${pick} için girdiği katsayı — panel katsayı türetmez`,
    },
    {
      key: 'baseRevenue',
      label: 'Taban dönem geliri',
      value: s.baseRevenue,
      unit: TRY,
      formula: 'Kullanıcının girdiği taban gelir (proxy ya da kaynak satırı değildir)',
    },
  ];

  const rows: ModelTableRow[] = SCENARIO_IDS.map((id) => ({
    key: `rev_${id}`,
    label: `${SCENARIO_LABELS[id]} (${id})`,
    cells: [
      { label: 'Katsayı', value: s.factors[id] },
      { label: 'Senaryo geliri (₺)', value: s.byScenario[id] },
      { label: 'Durum', value: id === s.scenario ? 'SEÇİLİ' : 'seçili değil' },
    ],
  }));

  const series: ModelSeries = {
    kind: 'bar',
    xLabel: 'Senaryo',
    measures: [{ key: 'gelir', label: 'Senaryo geliri (₺) — kullanıcı varsayımı' }],
    points: SCENARIO_IDS.map((id) => ({
      label: SCENARIO_LABELS[id],
      values: { gelir: s.byScenario[id] },
    })),
  };

  return finish(SPINE.revenue.id, SPINE.revenue.title, SCENARIO_NOTE, metrics, rows, series);
}

// ---- Aşama 13 (yalnız yayılım girdisi olarak okunur) ------------------------

interface TaxStageOutput {
  taxAmount: number;
  taxBase: number;
  taxRate: number;
}

/**
 * 13'ün KENDİ modeli değişmemiştir; burada yalnızca aynı alanlar zincir için
 * yeniden okunur ve gerekçeler 13 adıyla etiketlenir. Matrah 15'ten TÜRETİLMEZ:
 * türetilseydi 13 ↔ 15 çevrimi kurulur ve kullanıcının açık vergi varsayımı
 * sessizce ezilirdi.
 */
function taxStage(snapshot: AssumptionSnapshot): StageResult<TaxStageOutput> {
  const read = readStage(SPINE.tax, snapshot, TAX_FIELDS);
  if (!read.ok) return read;
  return {
    ok: true,
    v: {
      taxAmount: money((read.v.tax_base * read.v.tax_rate) / 100),
      taxBase: read.v.tax_base,
      taxRate: read.v.tax_rate,
    },
  };
}

// ---- Aşama 15 --------------------------------------------------------------

const PNL_FIELDS: FieldSpec[] = [
  { key: 'pnl_cogs', label: 'Dönem satış/hizmet maliyeti (SMM)', unit: TRY, min: 0, max: 1e15 },
  { key: 'pnl_opex', label: 'Dönem işletme gideri (OPEX)', unit: TRY, min: 0, max: 1e15 },
];

const PNL_NOTE =
  'Konvansiyon (tek dönemlik kâr/zarar): brüt kâr = gelir − SMM; vergi öncesi sonuç = ' +
  'brüt kâr − OPEX; net sonuç = vergi öncesi sonuç − vergi gideri. GELİR 06 Gelir ' +
  'Modelleri’nin SEÇİLİ senaryo gelirinden, VERGİ GİDERİ 13 Vergiler modülünün ' +
  '(matrah × oran ÷ 100) tutarından gelir; SMM ve OPEX bu modülün kendi zorunlu ' +
  'kullanıcı varsayımlarıdır. MATRAH BAĞIMSIZDIR: 13’ün matrahı buradaki vergi öncesi ' +
  'sonuçtan TÜRETİLMEZ — türetilseydi 13 ile 15 birbirini besleyen bir çevrim kurar ve ' +
  'kullanıcının açık vergi varsayımı sessizce ezilirdi; aradaki fark ayrı bir satırda ' +
  'GÖRÜNÜR kılınır, kapatılmaz. UYARI: vergi oranı kullanıcının girdiği DOĞRULANMAMIŞ ' +
  'varsayımdır; kaynaktaki %25/%20 doğrulanmamış referans parametrelerdir, hiçbiri ' +
  'hukuki veya mali gerçek değildir ve mali müşavir teyidi olmadan kullanılamaz. Bu ' +
  'tablo kanonik K/Z sayfasının onarımı DEĞİLDİR: modülün kaynak hazırlığı, PROXY ' +
  'uyarısı (netProxy) ve kaynak türevi blokesi aynen sürer.';

interface PnlStageOutput extends IncomeStatementOutput {
  scenario: ScenarioRevenueOutput;
  tax: TaxStageOutput;
}

function pnlStage(snapshot: AssumptionSnapshot): StageResult<PnlStageOutput> {
  const revenue = revenueStage(snapshot);
  const tax = taxStage(snapshot);
  const own = readStage(SPINE.pnl, snapshot, PNL_FIELDS);
  if (!revenue.ok || !tax.ok || !own.ok) {
    return {
      ok: false,
      issues: [
        ...(revenue.ok ? [] : revenue.issues),
        ...(tax.ok ? [] : tax.issues),
        ...(own.ok ? [] : own.issues),
      ],
    };
  }
  return {
    ok: true,
    v: {
      ...incomeStatement({
        revenue: revenue.v.revenue,
        cogs: own.v.pnl_cogs,
        opex: own.v.pnl_opex,
        taxExpense: tax.v.taxAmount,
        taxBase: tax.v.taxBase,
      }),
      scenario: revenue.v,
      tax: tax.v,
    },
  };
}

const UPSTREAM_REVENUE = (s: ScenarioRevenueOutput): ModelUpstreamRef => ({
  moduleId: SPINE.revenue.id,
  label: `${SPINE.revenue.code} ${SPINE.revenue.title}`,
  note: `Senaryo geliri (${s.scenarioLabel} · ${s.scenario}) buradan gelir — kullanıcı varsayımıdır.`,
});

const UPSTREAM_TAX: ModelUpstreamRef = {
  moduleId: SPINE.tax.id,
  label: `${SPINE.tax.code} ${SPINE.tax.title}`,
  note: 'Vergi tutarı buradan gelir — doğrulanmamış kullanıcı varsayımıdır, mali müşavir teyidi gerektirir.',
};

const UPSTREAM_PNL: ModelUpstreamRef = {
  moduleId: SPINE.pnl.id,
  label: `${SPINE.pnl.code} ${SPINE.pnl.title}`,
  note: 'Net sonuç buradan gelir — vergi tahakkuku bu sonuçta zaten düşülmüştür.',
};

const UPSTREAM_CASH: ModelUpstreamRef = {
  moduleId: SPINE.cash.id,
  label: `${SPINE.cash.code} ${SPINE.cash.title}`,
  note: 'Dönem sonu nakit ve dönem nakit değişimi buradan gelir; yakım değişimden türetilir.',
};

function incomeStatementModel(
  _values: Record<string, string>,
  snapshot: AssumptionSnapshot,
): ModuleModelResult {
  const stage = pnlStage(snapshot);
  if (!stage.ok) return { ok: false, issues: stage.issues };
  const p = stage.v;
  const pick = `${p.scenario.scenarioLabel} · ${p.scenario.scenario}`;

  const metrics: ModelMetric[] = [
    {
      key: 'revenue',
      label: 'Gelir',
      value: p.revenue,
      unit: TRY,
      formula: `Gelir = ${named(SPINE.revenue)} senaryo geliri (${pick})`,
    },
    {
      key: 'grossProfit',
      label: 'Brüt kâr',
      value: p.grossProfit,
      unit: TRY,
      formula: 'Brüt kâr = gelir − SMM (SMM bu modülün kullanıcı varsayımıdır)',
    },
    {
      key: 'pretaxResult',
      label: 'Vergi öncesi sonuç',
      value: p.pretaxResult,
      unit: TRY,
      formula: 'Vergi öncesi sonuç = brüt kâr − OPEX',
    },
    {
      key: 'taxExpense',
      label: 'Vergi gideri',
      value: p.taxExpense,
      unit: TRY,
      formula: `Vergi gideri = ${named(SPINE.tax)} tutarı (matrah × oran ÷ 100) — doğrulanmamış kullanıcı varsayımı`,
    },
    {
      key: 'netResult',
      label: 'Net sonuç',
      value: p.netResult,
      unit: TRY,
      formula: `Net sonuç = vergi öncesi sonuç − ${named(SPINE.tax)} vergi gideri`,
    },
    {
      key: 'taxBaseGap',
      label: 'Matrah farkı (13 matrahı − 15 vergi öncesi sonucu)',
      value: p.taxBaseGap,
      unit: TRY,
      formula: `Fark = ${named(SPINE.tax)} matrahı − vergi öncesi sonuç; panel bu farkı KAPATMAZ, yalnız gösterir`,
    },
  ];

  const rows: ModelTableRow[] = [
    {
      key: 'pnl_revenue',
      label: 'Gelir',
      cells: [
        { label: 'Tutar (₺)', value: p.revenue },
        { label: 'Kaynak / formül', value: `${named(SPINE.revenue)} senaryo geliri (${pick})` },
      ],
    },
    {
      key: 'pnl_cogs',
      label: 'Satış/hizmet maliyeti (−)',
      cells: [
        { label: 'Tutar (₺)', value: -p.cogs },
        { label: 'Kaynak / formül', value: 'Bu modülün kullanıcı varsayımı' },
      ],
    },
    {
      key: 'pnl_gross',
      label: 'Brüt kâr',
      cells: [
        { label: 'Tutar (₺)', value: p.grossProfit },
        { label: 'Kaynak / formül', value: 'gelir − SMM' },
      ],
    },
    {
      key: 'pnl_opex',
      label: 'İşletme gideri OPEX (−)',
      cells: [
        { label: 'Tutar (₺)', value: -p.opex },
        { label: 'Kaynak / formül', value: 'Bu modülün kullanıcı varsayımı' },
      ],
    },
    {
      key: 'pnl_pretax',
      label: 'Vergi öncesi sonuç',
      cells: [
        { label: 'Tutar (₺)', value: p.pretaxResult },
        { label: 'Kaynak / formül', value: 'brüt kâr − OPEX' },
      ],
    },
    {
      key: 'pnl_tax',
      label: 'Vergi gideri (−)',
      cells: [
        { label: 'Tutar (₺)', value: -p.taxExpense },
        { label: 'Kaynak / formül', value: `${named(SPINE.tax)} — doğrulanmamış kullanıcı varsayımı` },
      ],
    },
    {
      key: 'pnl_net',
      label: 'Net sonuç',
      cells: [
        { label: 'Tutar (₺)', value: p.netResult },
        { label: 'Kaynak / formül', value: 'vergi öncesi sonuç − vergi gideri' },
      ],
    },
    {
      key: 'pnl_taxbase_gap',
      label: 'Matrah farkı (bilgi)',
      cells: [
        { label: 'Tutar (₺)', value: p.taxBaseGap },
        {
          label: 'Kaynak / formül',
          value: `${named(SPINE.tax)} matrahı − vergi öncesi sonuç (kapatılmaz)`,
        },
      ],
    },
  ];

  const series: ModelSeries = {
    kind: 'bar',
    xLabel: 'Kâr/zarar kalemi',
    measures: [{ key: 'tutar', label: 'Tutar (₺) — kullanıcı varsayımı' }],
    points: [
      { label: 'Gelir', values: { tutar: p.revenue } },
      { label: 'SMM', values: { tutar: -p.cogs } },
      { label: 'OPEX', values: { tutar: -p.opex } },
      { label: 'Vergi gideri', values: { tutar: -p.taxExpense } },
      { label: 'Net sonuç', values: { tutar: p.netResult } },
    ],
  };

  return finish(SPINE.pnl.id, SPINE.pnl.title, PNL_NOTE, metrics, rows, series, {
    upstream: [UPSTREAM_REVENUE(p.scenario), UPSTREAM_TAX],
  });
}

// ---- Aşama 16 --------------------------------------------------------------

const CASH_FIELDS: FieldSpec[] = [
  { key: 'cash_opening', label: 'Dönem başı nakit', unit: TRY, min: -1e15, max: 1e15 },
  {
    key: 'cash_noncash_adjustments',
    label: 'Nakit dışı düzeltmeler (amortisman vb.)',
    unit: TRY,
    min: -1e15,
    max: 1e15,
  },
  {
    key: 'cash_working_capital_change',
    label: 'İşletme sermayesi değişimi (artış pozitif)',
    unit: TRY,
    min: -1e15,
    max: 1e15,
  },
  { key: 'cash_financing_flow', label: 'Finansman nakit akışı (net)', unit: TRY, min: -1e15, max: 1e15 },
  { key: 'cash_tax_paid', label: 'Dönemde ödenen vergi (nakit çıkışı)', unit: TRY, min: 0, max: 1e15 },
];

const CASH_NOTE =
  'Konvansiyon (dolaylı yöntem, tek dönem): dönem nakit değişimi = 15 net sonucu ' +
  '+ vergi tahakkuku geri eklemesi − dönemde ödenen vergi + nakit dışı düzeltmeler ' +
  '− işletme sermayesi değişimi + finansman nakit akışı. Dönem sonu nakit = dönem başı ' +
  'nakit + dönem nakit değişimi. VERGİ ÇİFT SAYILMAZ: 13’ün tahakkuku 15’in net ' +
  'sonucunda ZATEN düşülmüştür, bu yüzden önce geri eklenir, sonra yalnız dönemde ' +
  'FİİLEN ödenen tutar nakit çıkışı olarak düşülür; ikisi eşitse net etki tam olarak ' +
  'sıfırdır, eşit değilse fark açıkça nakitte kalır ve gizli düzeltme uygulanmaz. ' +
  'Dönem başı nakit, nakit dışı düzeltme, işletme sermayesi değişimi ve finansman ' +
  'akışı bu modülün ZORUNLU kullanıcı varsayımlarıdır; hiçbiri gizli sabitten, ' +
  '12/14 numaralı modülden ya da `cashProxy` PROXY serisinden okunmaz. Bu tablo ' +
  'kanonik NAKİT AKIŞI sayfasının onarımı DEĞİLDİR: kaynak hazırlığı, PROXY uyarısı ' +
  've kaynak türevi blokesi aynen sürer.';

interface CashStageOutput extends CashFlowOutput {
  pnl: PnlStageOutput;
  taxPaid: number;
}

function cashStage(snapshot: AssumptionSnapshot): StageResult<CashStageOutput> {
  const pnl = pnlStage(snapshot);
  const own = readStage(SPINE.cash, snapshot, CASH_FIELDS);
  if (!pnl.ok || !own.ok) {
    return { ok: false, issues: [...(pnl.ok ? [] : pnl.issues), ...(own.ok ? [] : own.issues)] };
  }
  return {
    ok: true,
    v: {
      ...cashFlow({
        netResult: pnl.v.netResult,
        taxExpense: pnl.v.taxExpense,
        taxPaid: own.v.cash_tax_paid,
        nonCashAdjustments: own.v.cash_noncash_adjustments,
        workingCapitalChange: own.v.cash_working_capital_change,
        financingFlow: own.v.cash_financing_flow,
        openingCash: own.v.cash_opening,
      }),
      pnl: pnl.v,
      taxPaid: own.v.cash_tax_paid,
    },
  };
}

function cashFlowModel(
  _values: Record<string, string>,
  snapshot: AssumptionSnapshot,
): ModuleModelResult {
  const stage = cashStage(snapshot);
  if (!stage.ok) return { ok: false, issues: stage.issues };
  const c = stage.v;

  const metrics: ModelMetric[] = [
    {
      key: 'netResultFromPnl',
      label: 'Net sonuç (15’ten)',
      value: c.netResult,
      unit: TRY,
      formula: `${named(SPINE.pnl)} net sonucu — vergi tahakkuku bu sonuçta zaten düşülmüştür`,
    },
    {
      key: 'taxAccrualAddBack',
      label: 'Vergi tahakkuku geri eklemesi',
      value: c.taxAccrualAddBack,
      unit: TRY,
      formula: `+ ${named(SPINE.tax)} tahakkuku (15 net sonucunda düşülmüştü; nakitte tekrar düşülmez)`,
    },
    {
      key: 'taxPaid',
      label: 'Dönemde ödenen vergi',
      value: c.taxPaid,
      unit: TRY,
      formula: 'Kullanıcının girdiği fiilî vergi ödemesi — nakit çıkışı olarak bir kez düşülür',
    },
    {
      key: 'openingCash',
      label: 'Dönem başı nakit',
      value: c.openingCash,
      unit: TRY,
      formula: 'Kullanıcının girdiği açılış nakdi (PROXY seriden okunmaz)',
    },
    {
      key: 'periodCashChange',
      label: 'Dönem nakit değişimi',
      value: c.periodCashChange,
      unit: TRY,
      formula:
        'net sonuç + vergi tahakkuku geri eklemesi − ödenen vergi + nakit dışı düzeltmeler ' +
        '− işletme sermayesi değişimi + finansman akışı',
    },
    {
      key: 'endingCash',
      label: 'Dönem sonu nakit',
      value: c.endingCash,
      unit: TRY,
      formula: 'Dönem sonu nakit = dönem başı nakit + dönem nakit değişimi',
    },
  ];

  const line = (key: string, label: string, value: number, note: string): ModelTableRow => ({
    key,
    label,
    cells: [
      { label: 'Tutar (₺)', value },
      { label: 'Kaynak / formül', value: note },
    ],
  });

  const rows: ModelTableRow[] = [
    line('cf_net', `Net sonuç (${SPINE.pnl.code} ${SPINE.pnl.title})`, c.netResult, `${named(SPINE.pnl)} çıktısı`),
    line(
      'cf_tax_addback',
      `Vergi tahakkuku geri eklemesi (${SPINE.pnl.code} net sonucunda düşülmüştü — ${SPINE.tax.code})`,
      c.taxAccrualAddBack,
      'Çift sayımı önler: tahakkuk 15’te bir kez düşüldü, burada geri eklenir',
    ),
    line(
      'cf_tax_paid',
      `Dönemde ödenen vergi (${SPINE.tax.code} — nakit çıkışı)`,
      c.taxCashOut,
      'Kullanıcının girdiği fiilî ödeme — verginin TEK nakit etkisi',
    ),
    line('cf_noncash', 'Nakit dışı düzeltmeler', c.nonCashAdjustments, 'Bu modülün kullanıcı varsayımı'),
    line(
      'cf_wc',
      'İşletme sermayesi değişimi (artış nakdi azaltır)',
      -c.workingCapitalChange,
      'Bu modülün kullanıcı varsayımı (12 numaralı modülden okunmaz)',
    ),
    line(
      'cf_fin',
      'Finansman nakit akışı (net)',
      c.financingFlow,
      'Bu modülün kullanıcı varsayımı (14 numaralı modülden okunmaz)',
    ),
    line('cf_change', 'Dönem nakit değişimi', c.periodCashChange, 'Yukarıdaki satırların toplamı'),
    line('cf_opening', 'Dönem başı nakit', c.openingCash, 'Bu modülün kullanıcı varsayımı'),
    line('cf_ending', 'Dönem sonu nakit', c.endingCash, 'dönem başı nakit + dönem nakit değişimi'),
  ];

  const series: ModelSeries = {
    kind: 'bar',
    xLabel: 'Nakit mutabakat kalemi',
    measures: [{ key: 'tutar', label: 'Tutar (₺) — kullanıcı varsayımı' }],
    points: [
      { label: 'Net sonuç', values: { tutar: c.netResult } },
      { label: 'Vergi geri ekleme', values: { tutar: c.taxAccrualAddBack } },
      { label: 'Ödenen vergi', values: { tutar: c.taxCashOut } },
      { label: 'Nakit dışı', values: { tutar: c.nonCashAdjustments } },
      { label: 'İşletme sermayesi', values: { tutar: -c.workingCapitalChange } },
      { label: 'Finansman', values: { tutar: c.financingFlow } },
      { label: 'Dönem değişimi', values: { tutar: c.periodCashChange } },
    ],
  };

  return finish(SPINE.cash.id, SPINE.cash.title, CASH_NOTE, metrics, rows, series, {
    upstream: [UPSTREAM_PNL, UPSTREAM_TAX],
  });
}

// ---- Aşama 18 --------------------------------------------------------------

const RUNWAY_FIELDS: FieldSpec[] = [
  {
    key: 'runway_period_months',
    label: 'Nakit akışı döneminin uzunluğu',
    unit: MONTH,
    min: 1,
    max: 120,
    integer: true,
  },
  {
    key: 'funding_horizon_months',
    label: 'Finansman ihtiyacı ufku',
    unit: MONTH,
    min: 1,
    max: 120,
    integer: true,
  },
  { key: 'cash_floor', label: 'Minimum nakit tabanı', unit: TRY, min: 0, max: 1e15 },
];

const RUNWAY_NOTE =
  'Konvansiyon: yakım 16 Nakit Akışı’nın DÖNEM NAKİT DEĞİŞİMİNDEN türetilir — dönem ' +
  'yakımı = −(dönem nakit değişimi), aylık yakım = dönem yakımı ÷ dönem uzunluğu (ay). ' +
  'Runway = dönem sonu nakit ÷ aylık yakım. Finansman ihtiyacı = minimum nakit tabanı ' +
  '+ aylık yakım × ufuk − dönem sonu nakit (negatifse sıfır). Dönem uzunluğu, ufuk ve ' +
  'nakit tabanı ZORUNLU kullanıcı varsayımlarıdır; panel dönem uzunluğu veya ufuk ' +
  'VARSAYMAZ. KAPALI DEVRE: nakit değişimi sıfır ya da pozitifse modellenmiş bir yakım ' +
  'yoktur ve runway TANIMSIZ bildirilir — sonsuz (∞) bir değer ya da uydurma bir ay ' +
  'sayısı ÜRETİLMEZ; dönem sonu nakit sıfır ya da altındaysa negatif “kalan ay” yerine ' +
  'nakdin tükendiği açıkça yazılır. “Doğrulanmış aylık burn rate” alanı bilgi amaçlıdır ve bu ' +
  'hesaba GİRMEZ. Buradaki hiçbir sayı gerçekleşen nakit runway’i, kanonik çalışma ' +
  'kitabı verisi veya mali tavsiye DEĞİLDİR; modülün PROXY uyarısı ve kaynak türevi ' +
  'blokesi aynen sürer.';

function runwayModel(
  _values: Record<string, string>,
  snapshot: AssumptionSnapshot,
): ModuleModelResult {
  const cash = cashStage(snapshot);
  const own = readStage(SPINE.runway, snapshot, RUNWAY_FIELDS);
  if (!cash.ok || !own.ok) {
    return { ok: false, issues: [...(cash.ok ? [] : cash.issues), ...(own.ok ? [] : own.issues)] };
  }

  const periodMonths = own.v.runway_period_months;
  const horizonMonths = own.v.funding_horizon_months;
  const cashFloor = own.v.cash_floor;
  const c = cash.v;

  const outcome = runway({
    endingCash: c.endingCash,
    periodCashChange: c.periodCashChange,
    periodMonths,
    horizonMonths,
    cashFloor,
  });

  if (outcome.kind === 'unresolved') {
    return {
      ok: false,
      issues: [
        stageIssue(
          SPINE.runway,
          'runway_period_months',
          'Nakit akışı döneminin uzunluğu',
          'Dönem yakımı, girilen dönem uzunluğuna bölündüğünde kuruş çözünürlüğünün ' +
            'altına düşüyor; aylık yakım sıfır çıkıyor ve runway oranı hesaplanamaz. ' +
            'Dönem uzunluğunu küçültün veya nakit varsayımlarını gözden geçirin. ' +
            'Sıfıra bölme yapılmadı, sayı üretilmedi.',
        ),
      ],
    };
  }

  const hasRunway = outcome.kind === 'burn';
  const runwayCell: number | string = hasRunway
    ? outcome.runwayMonths
    : outcome.kind === 'no-burn'
      ? RUNWAY_NO_BURN_LABEL
      : RUNWAY_DEPLETED_LABEL;

  const metrics: ModelMetric[] = [
    {
      key: 'endingCash',
      label: 'Dönem sonu nakit (16’dan)',
      value: c.endingCash,
      unit: TRY,
      formula: `${named(SPINE.cash)} dönem sonu nakdi`,
    },
    {
      key: 'periodCashChange',
      label: 'Dönem nakit değişimi (16’dan)',
      value: c.periodCashChange,
      unit: TRY,
      formula: `${named(SPINE.cash)} dönem nakit değişimi — yakım bundan türetilir`,
    },
    {
      key: 'periodBurn',
      label: 'Dönem yakımı',
      value: outcome.periodBurn,
      unit: TRY,
      formula: 'Dönem yakımı = −(dönem nakit değişimi); değişim negatif değilse sıfırdır',
    },
    {
      key: 'monthlyBurn',
      label: 'Aylık yakım',
      value: outcome.monthlyBurn,
      unit: `${TRY}/${MONTH}`,
      formula: 'Aylık yakım = dönem yakımı ÷ dönem uzunluğu (ay)',
    },
    ...(hasRunway
      ? [
          {
            key: 'runwayMonths',
            label: 'Runway',
            value: outcome.runwayMonths,
            unit: MONTH,
            formula: 'Runway = dönem sonu nakit ÷ aylık yakım',
          },
        ]
      : []),
    {
      key: 'fundingNeed',
      label: 'Finansman ihtiyacı',
      value: outcome.fundingNeed,
      unit: TRY,
      formula: `İhtiyaç = minimum nakit tabanı + aylık yakım × ufuk (${horizonMonths} ${MONTH}) − dönem sonu nakit; negatifse sıfır`,
    },
  ];

  const line = (key: string, label: string, value: number | string, note: string): ModelTableRow => ({
    key,
    label,
    cells: [
      { label: `Sonuç (${TRY} / ${MONTH})`, value },
      { label: 'Formül', value: note },
    ],
  });

  const rows: ModelTableRow[] = [
    line('rw_ending', `Dönem sonu nakit (${SPINE.cash.code} ${SPINE.cash.title})`, c.endingCash, `${named(SPINE.cash)} çıktısı`),
    line('rw_change', `Dönem nakit değişimi (${SPINE.cash.code})`, c.periodCashChange, `${named(SPINE.cash)} çıktısı`),
    line('rw_period_burn', 'Dönem yakımı', outcome.periodBurn, '−(dönem nakit değişimi), negatif değilse 0'),
    line('rw_monthly_burn', 'Aylık yakım', outcome.monthlyBurn, `dönem yakımı ÷ ${periodMonths} ${MONTH}`),
    line(
      'rw_runway',
      'Runway (kalan ay)',
      runwayCell,
      hasRunway ? 'dönem sonu nakit ÷ aylık yakım' : 'Yakım olmadan oran tanımsızdır; sayı üretilmez',
    ),
    line(
      'rw_need',
      'Finansman ihtiyacı',
      outcome.fundingNeed,
      `nakit tabanı + aylık yakım × ${horizonMonths} ${MONTH} ufuk − dönem sonu nakit (negatifse 0)`,
    ),
  ];

  return finish(SPINE.runway.id, SPINE.runway.title, RUNWAY_NOTE, metrics, rows, null, {
    upstream: [UPSTREAM_CASH],
    seriesNote:
      'Runway tek dönemlik nakit büyüklüklerinden türeyen tek noktalı bir orandır; ' +
      'çizilecek gerçek bir zaman serisi yoktur. Aylık bir yakım eğrisi çizmek, tek ' +
      'dönemlik varsayımdan üretilmiş uydurma bir kapsam olurdu.',
  });
}

// ---------------------------------------------------------------------------
// Ortak kapanış + dağıtım
// ---------------------------------------------------------------------------

function finish(
  moduleId: string,
  title: string,
  formulaNote: string,
  metrics: ModelMetric[],
  rows: ModelTableRow[],
  series: ModelSeries | null,
  extra: { upstream?: ModelUpstreamRef[]; seriesNote?: string } = {},
): ModuleModelResult {
  const bad = guardFinite(metrics, rows);
  if (bad) return { ok: false, issues: [bad] };
  return {
    ok: true,
    model: {
      moduleId,
      title,
      provenance: MODEL_PROVENANCE,
      provenanceLabel: ASSUMPTION_PROVENANCE_LABEL,
      formulaNote,
      metrics,
      rows,
      series,
      ...(extra.seriesNote == null ? {} : { seriesNote: extra.seriesNote }),
      upstream: extra.upstream ?? [],
    },
  };
}

/**
 * Modeller iki imza şeklini paylaşır: izole modeller yalnız kendi `values`
 * girdisini kullanır ve ikinci argümanı GÖRMEZDEN GELİR; yayılım aşamaları
 * anlık görüntüyü okur. Tek bir kayıt defteri tutmak, çağıranın hangi modülün
 * hangi şekilde hesaplandığını bilmek zorunda kalmamasını sağlar.
 */
type ModelFn = (
  values: Record<string, string>,
  snapshot: AssumptionSnapshot,
) => ModuleModelResult;

const MODELS: Record<string, ModelFn> = {
  '06-gelir-modelleri': scenarioRevenueModel,
  '12-isletme-sermayesi': workingCapitalModel,
  '13-vergiler': taxModel,
  '14-finansman': financingModel,
  '15-gelir-tablosu': incomeStatementModel,
  '16-nakit-akisi': cashFlowModel,
  '17-bilanco': balanceSheetModel,
  '18-runway': runwayModel,
  '20-butce-gerceklesen': budgetVarianceModel,
};

/** Bu modül kullanıcı varsayımı modeline sahip mi. */
export function hasAssumptionModel(moduleId: string): boolean {
  return Object.prototype.hasOwnProperty.call(MODELS, moduleId);
}

/** Modeli olan modüllerin kimlikleri (kararlı sıra). */
export const ASSUMPTION_MODEL_IDS: string[] = Object.keys(MODELS);

/**
 * Kullanıcı varsayımlarından modeli hesaplar.
 *
 * `snapshot` YALNIZCA yayılım aşamaları (06/15/16/18) için anlamlıdır ve
 * isteğe bağlıdır: izole modeller onu görmezden gelir, dolayısıyla iki
 * argümanlı mevcut çağrılar aynen çalışmaya devam eder.
 *
 * Modülün KENDİ `values` girdisi anlık görüntüdeki karşılığını EZER. Böylece
 * arayüz, o modülün formunda düzenlenen taslağı anlık görüntünün geri kalanıyla
 * birlikte tek bir belirlenimci çağrıya verebilir.
 *
 * Modeli olmayan modül için tipli bir gerekçe döner — sessizce boş model
 * üretilmez, böylece çağıran "hesaplandı ama boş" ile "modeli yok" hâllerini
 * karıştıramaz.
 */
export function computeModuleModel(
  moduleId: string,
  values: Record<string, string>,
  snapshot: AssumptionSnapshot = {},
): ModuleModelResult {
  const model = MODELS[moduleId];
  if (!model) {
    return {
      ok: false,
      issues: [
        {
          key: '*',
          label: moduleId,
          message: `Bu modül için kullanıcı varsayımı modeli tanımlı değil: ${moduleId}.`,
        },
      ],
    };
  }
  return model(values, { ...snapshot, [moduleId]: values });
}
