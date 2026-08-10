import { ReadinessStatus } from '../domain/enterprise';
import { FINANCE_MODULE_IDS } from './financeModuleIds';

export { FINANCE_MODULE_IDS };

/**
 * 14 zorunlu finans modülü.
 *
 * `sourceMapping` yalnızca GERÇEKTEN var olan kanonik sayfalara işaret eder.
 * Kaynağı olmayan modüller boş eşleme + eksik alan listesi + boş (null) değerli
 * varsayım şeması taşır. Hiçbir tutar, oran veya vergi oranı UYDURULMAZ.
 */

/** Değerlerin doğası — proxy veya model çıktısı asla "gerçekleşen" sayılmaz. */
export const ValueNature = {
  ACTUAL: 'ACTUAL',
  SOURCE_MODEL_OUTPUT: 'SOURCE_MODEL_OUTPUT',
  FORECAST: 'FORECAST',
  PROXY: 'PROXY',
  NONE: 'NONE',
} as const;
export type ValueNature = (typeof ValueNature)[keyof typeof ValueNature];

export const VALUE_NATURE_LABELS: Record<ValueNature, string> = {
  ACTUAL: 'Gerçekleşen',
  SOURCE_MODEL_OUTPUT: 'Kaynak model çıktısı',
  FORECAST: 'Tahmin / projeksiyon',
  PROXY: 'Proxy (vekil değer)',
  NONE: 'Değer yok',
};

/** Kapalı seçenek kümesi olan girdiler için tek seçenek. */
export interface AssumptionOption {
  /** Saklanan MAKİNE değeri — kalıcı katmanda ham metin olarak durur. */
  value: string;
  /** Arayüzde görünen Türkçe etiket. */
  label: string;
}

/** Kaynağı olmayan modüller için düzenlenebilir girdi şeması — değerler NULL. */
export interface AssumptionInput {
  key: string;
  label: string;
  unit: string;
  /** Kaynak olmadığı için daima null; kullanıcı girer. Uydurma değer konmaz. */
  value: null;
  owner: string;
  note: string;
  /**
   * Çok satırlı girdi (ör. dönem/kategori tablosu). Yalnızca SUNUM biçimini
   * etkiler: kalıcı katman her iki hâlde de ham METİN saklar, dolayısıyla
   * `arsam.finance.assumptions.v1` şeması ve mevcut kullanıcı verisi değişmez.
   */
  multiline?: boolean;
  /**
   * Kapalı seçenek kümesi (ör. senaryo). Yalnızca SUNUM biçimini etkiler:
   * kalıcı katman yine ham METİN saklar, şema değişmez. Seçenek listesi boş bir
   * ilk seçimle sunulur — panel hiçbir seçeneği KENDİ seçmez; seçilmemiş bir
   * alan modelin eksik olduğunu söyler.
   */
  options?: AssumptionOption[];
}

export interface FinanceModule {
  id: string;
  code: string;
  title: string;
  purpose: string;
  readiness: ReadinessStatus;
  /** Kanonik kaynak sayfaları. Kaynağı yoksa boş dizi. */
  sourceMapping: string[];
  /**
   * KANONİK OLMAYAN referans model parametreleri. Kaynak çalışma kitabında
   * bulunan ama modülün kanonik kaynağı SAYILMAYAN, doğrulanmamış hücreler.
   * Bunlar hukuki/mali gerçek değildir ve sourceMapping yerine geçmez.
   */
  referenceParameters: string[];
  referenceNote: string | null;
  missingFields: string[];
  assumptions: AssumptionInput[];
  owner: string;
  reviewDate: string;
  dependsOn: string[];
  produces: string[];
  valueNature: ValueNature;
  actualEvidenceRef: string | null;
  usesProxy: boolean;
  proxyNote: string | null;
  dataQualityNotes: string[];
  chartAvailable: boolean;
  note: string;
}

const M = 'Yönetici';
const F = 'Finans';

const input = (key: string, label: string, unit: string, owner: string, note: string): AssumptionInput => ({
  key,
  label,
  unit,
  value: null,
  owner,
  note,
});

export const FINANCE_MODULES: FinanceModule[] = [
  {
    id: '03-takvim',
    code: '03',
    title: 'Takvim',
    purpose: '78 aylık kanonik zaman ekseni; tüm finans modüllerinin ortak dönem tanımı.',
    readiness: ReadinessStatus.READY,
    sourceMapping: ['periods.json (canonicalMonthly)', 'GELİR SENARYOSU (dönem kolonları)'],
    referenceParameters: [],
    referenceNote: null,
    missingFields: [],
    assumptions: [],
    owner: M,
    reviewDate: '2026-09-30',
    dependsOn: [],
    produces: ['Aylık eksen', 'Çeyrek/yıl grupları'],
    valueNature: ValueNature.SOURCE_MODEL_OUTPUT,
    actualEvidenceRef: null,
    usesProxy: false,
    proxyNote: null,
    dataQualityNotes: ['78 ay eksiksiz: 2026-07 … 2032-12.'],
    chartAvailable: true,
    note: 'Takvim tam ve doğrulanmıştır; diğer modüllerin dönem referansıdır.',
  },
  {
    id: '06-gelir-modelleri',
    code: '06',
    title: 'Gelir Modelleri',
    purpose: 'Arsa/emlak gelir kalemleri, ilan hacmi ve SOM pazar payı takibi.',
    readiness: ReadinessStatus.PARTIAL,
    sourceMapping: ['GELİR SENARYOSU (gelir_senaryosu__metrik_t1)', 'PARAMETRELER → GELİR PARAMETRELERİ'],
    referenceParameters: [],
    referenceNote: null,
    missingFields: [
      'Fiyat doğrulaması (ödeme isteği kanıtı)',
      'Gerçekleşen dönüşüm oranı',
      'Tahsilat vadesi (nakit etkisi için)',
    ],
    assumptions: [
      {
        ...input(
          'revenue_scenario',
          'Gelir senaryosu',
          'senaryo',
          M,
          'ZORUNLU AÇIK SEÇİM. Panel hiçbir senaryoyu kendi seçmez ve sessiz varsayılan ' +
            'kullanmaz; seçilmeden 15/16/18 zinciri hesaplanmaz. Seçim yalnızca aşağıdaki ' +
            'kullanıcı varsayımı modelini yönlendirir; kanonik kaynak hazırlığını, PROXY ' +
            'uyarılarını veya kaynak türevi blokesini DEĞİŞTİRMEZ.',
        ),
        options: [
          { value: 'kotumser', label: 'Kötümser' },
          { value: 'medyan', label: 'Medyan' },
          { value: 'iyimser', label: 'İyimser' },
        ],
      },
      input(
        'scenario_base_revenue',
        'Taban dönem geliri (senaryo öncesi)',
        '₺',
        M,
        'ZORUNLU sayısal kullanıcı varsayımı. Kaynak GELİR SENARYOSU satırlarından ' +
          'OKUNMAZ ve proxy değerden türetilmez; senaryo katsayısı bu tabana uygulanır.',
      ),
      input(
        'scenario_factor_kotumser',
        'Kötümser senaryo katsayısı',
        'katsayı',
        M,
        'ZORUNLU. Taban gelirle çarpılır (ör. 0,6 = tabanın %60’ı). Üç katsayının ÜÇÜ DE ' +
          'girilmelidir: panel eksik senaryoyu kendi tamamlamaz.',
      ),
      input(
        'scenario_factor_medyan',
        'Medyan senaryo katsayısı',
        'katsayı',
        M,
        'ZORUNLU. Taban gelirle çarpılır (ör. 1 = taban gelirin kendisi).',
      ),
      input(
        'scenario_factor_iyimser',
        'İyimser senaryo katsayısı',
        'katsayı',
        M,
        'ZORUNLU. Taban gelirle çarpılır (ör. 1,4 = tabanın %140’ı).',
      ),
      input('conversion_actual', 'Gerçekleşen premium dönüşüm', '%', M, 'Kaynakta yalnız varsayım (%0,3) var; gerçekleşen yok. Bilgi amaçlıdır; senaryo hesabına girmez.'),
      input('collection_terms', 'Tahsilat vadesi', 'gün', F, 'İşletme sermayesi bağlantısı için gerekli. Bilgi amaçlıdır; senaryo hesabına girmez.'),
    ],
    owner: M,
    reviewDate: '2027-01-31',
    dependsOn: ['03-takvim'],
    produces: ['Aylık gelir', 'Kümülatif gelir', 'SOM pazar payı'],
    valueNature: ValueNature.FORECAST,
    actualEvidenceRef: null,
    usesProxy: false,
    proxyNote: null,
    dataQualityNotes: [
      'GELİR SENARYOSU satırlarında formül hatası YOK (78/78 hücre sayısal).',
      'Değerler projeksiyondur; gerçekleşen gelir kanıtı bulunmamaktadır.',
    ],
    chartAvailable: true,
    note: 'Kaynak eksiksiz; ancak tüm değerler projeksiyondur.',
  },
  {
    id: '09-personel-plani',
    code: '09',
    title: 'Personel Planı',
    purpose: 'Rol bazlı kadro planı, kademe dağılımı ve bordro maliyeti.',
    readiness: ReadinessStatus.PARTIAL,
    sourceMapping: ['İK PLANI (ik_plani__rol_kodu_t1)', 'MAAŞ PARAMETRELERİ', 'OPEX → İK PERSONEL GİDERLERİ'],
    referenceParameters: [],
    referenceNote: null,
    missingFields: [
      'Gerçekleşen işe alım tarihleri',
      'İşten ayrılma (turnover) varsayımı',
      'Kıdem/ihbar karşılığı hesabı',
    ],
    assumptions: [
      input('turnover', 'Yıllık devir oranı', '%', M, 'Kaynakta devir varsayımı yok.'),
      input('severance_accrual', 'Kıdem tazminatı karşılığı', '₺', F, 'Bilanço için gerekli; kaynakta yok.'),
    ],
    owner: M,
    reviewDate: '2026-09-30',
    dependsOn: ['03-takvim'],
    produces: ['Kadro eğrisi', 'Bordro maliyeti'],
    valueNature: ValueNature.FORECAST,
    actualEvidenceRef: null,
    usesProxy: false,
    proxyNote: null,
    dataQualityNotes: [
      'RAPOR.md §7.1: İK PLANI 176–375 satırlarında 205 orphan "N/A" hücresi vardır; role tablosuna alınmamıştır.',
      'TAKIMLAR/İK bazı hücrelerde COUNTIFS argümanı hatalı → #VALUE!.',
    ],
    chartAvailable: true,
    note: '167 rol kaydı mevcut; gerçekleşen kadro verisi yoktur.',
  },
  {
    id: '10-opex',
    code: '10',
    title: 'OPEX',
    purpose: 'İşletme giderleri: ofis, altyapı, AI/yazılım, agile araçlar, hukuk/idari.',
    readiness: ReadinessStatus.PARTIAL,
    sourceMapping: ['OPEX (opex__gider_kalemi_t1)', 'DİJİTAL PAZARLAMA (dijital_pazarlama__kanal_kalem_t1)'],
    referenceParameters: [],
    referenceNote: null,
    missingFields: ['Gerçekleşen gider (actual)', 'Tedarikçi sözleşme referansları'],
    assumptions: [
      input('actual_opex', 'Gerçekleşen aylık OPEX', '₺/ay', F, 'Muhasebe entegrasyonu yok.'),
    ],
    owner: M,
    reviewDate: '2026-12-31',
    dependsOn: ['03-takvim', '09-personel-plani'],
    produces: ['Aylık OPEX', 'Kalem bazlı yıllık gider'],
    valueNature: ValueNature.SOURCE_MODEL_OUTPUT,
    actualEvidenceRef: null,
    usesProxy: false,
    proxyNote: null,
    dataQualityNotes: [
      'RAPOR.md §7.2: Tem/Ağu 2026 OPEX bağlantıları kaynakta #REF! hatalıdır.',
      'Kalem detayı 38 satır; toplam satırı ayrıca izlenir.',
    ],
    chartAvailable: true,
    note: 'Kalem detayı mevcut; gerçekleşen gider verisi yoktur.',
  },
  {
    id: '11-capex-amortisman',
    code: '11',
    title: 'CAPEX ve Amortisman',
    purpose: 'Sermaye harcamaları ve bunların amortisman planı.',
    readiness: ReadinessStatus.PARTIAL,
    sourceMapping: ['CAPEX (capex__kalem_t1)', 'PARAMETRELER → CAPEX BİRİM FİYATLARI'],
    referenceParameters: [],
    referenceNote: null,
    missingFields: [
      'Amortisman süreleri (faydalı ömür)',
      'Amortisman yöntemi (normal/azalan bakiye)',
      'Aktifleştirme tarihi',
      'Birikmiş amortisman',
    ],
    assumptions: [
      input('useful_life', 'Faydalı ömür', 'yıl', F, 'Kaynakta amortisman tablosu YOK; mali müşavir görüşü gerekli.'),
      input('depreciation_method', 'Amortisman yöntemi', 'yöntem', F, 'Kaynakta tanımlı değil.'),
      input('capitalization_date', 'Aktifleştirme tarihi', 'tarih', F, 'Kaynakta tanımlı değil.'),
    ],
    owner: F,
    reviewDate: '2026-10-31',
    dependsOn: ['03-takvim'],
    produces: ['CAPEX kalem listesi', 'Amortisman gideri (girdi bekliyor)'],
    valueNature: ValueNature.SOURCE_MODEL_OUTPUT,
    actualEvidenceRef: null,
    usesProxy: false,
    proxyNote: null,
    dataQualityNotes: [
      'CAPEX tutarları kaynakta mevcuttur (43 kalem).',
      'AMORTİSMAN kaynakta YOKTUR — modülün amortisman yarısı hazır değildir.',
    ],
    chartAvailable: true,
    note: 'CAPEX hazır, amortisman girdisi eksik → modül kısmi.',
  },
  {
    id: '12-isletme-sermayesi',
    code: '12',
    title: 'İşletme Sermayesi',
    purpose: 'Alacak, borç, stok ve ertelenmiş gelirin nakit döngüsüne etkisi.',
    readiness: ReadinessStatus.UNREADY,
    sourceMapping: [],
    referenceParameters: [],
    referenceNote: null,
    missingFields: [
      'Ticari alacaklar (DSO)',
      'Ticari borçlar (DPO)',
      'Stok gün sayısı',
      'Ertelenmiş gelir (peşin abonelik)',
      'Peşin ödenmiş giderler',
      'Nakit dönüşüm döngüsü',
    ],
    assumptions: [
      input('dso', 'Alacak tahsil süresi (DSO)', 'gün', F, 'Kanonik kaynak yok. NDD ve işletme sermayesi hesabına girer.'),
      input('dpo', 'Borç ödeme süresi (DPO)', 'gün', F, 'Kanonik kaynak yok. NDD ve işletme sermayesi hesabına girer.'),
      input('dio', 'Stok gün sayısı (DIO)', 'gün', F, 'Platform iş modelinde stok olmayabilir — karar gerekli. Stoksuz modelde 0 girin.'),
      input('deferred_revenue', 'Ertelenmiş gelir', '₺', F, 'Peşin tahsilatlı abonelik varsa zorunlu. İşletme sermayesi ihtiyacını AZALTIR.'),
      input(
        'annual_revenue_base',
        'Yıllık operasyon geliri tabanı',
        '₺',
        F,
        'Günlük gelir tabanı için zorunlu. Kanonik kaynak yok — kullanıcı varsayımıdır.',
      ),
      input(
        'annual_cogs_base',
        'Yıllık satılan hizmet/ürün maliyeti tabanı',
        '₺',
        F,
        'Stok ve ticari borç tabanı için zorunlu. Kanonik kaynak yok — kullanıcı varsayımıdır.',
      ),
      input(
        'period_days',
        'Dönem gün sayısı',
        'gün',
        F,
        'Günlük tabanların böleni (ör. 365). 1–366 arası tam sayı olmalıdır.',
      ),
    ],
    owner: F,
    reviewDate: '2026-12-31',
    dependsOn: ['06-gelir-modelleri', '10-opex'],
    produces: ['Nakit dönüşüm döngüsü'],
    valueNature: ValueNature.NONE,
    actualEvidenceRef: null,
    usesProxy: false,
    proxyNote: null,
    dataQualityNotes: [
      'Masterplan v16 içinde işletme sermayesi tablosu BULUNMAMAKTADIR.',
      'Bu modül girdi alınmadan hiçbir türev çıktı üretmez.',
    ],
    chartAvailable: false,
    note: 'Kanonik kaynak yok — grafik ve türev çıktı üretilmez.',
  },
  {
    id: '13-vergiler',
    code: '13',
    title: 'Vergiler ve Vergi Yönetimi',
    purpose: 'Kurumlar vergisi, KDV ve stopaj yükümlülüklerinin modele yansıması.',
    readiness: ReadinessStatus.UNREADY,
    // Kullanıcı sözleşmesi: vergi modülünün KANONİK KAYNAĞI YOKTUR.
    // PARAMETRELER'deki oran hücreleri kanonik vergi kaynağı sayılmaz.
    sourceMapping: [],
    referenceParameters: [
      'PARAMETRELER → MAKROEKONOMİK / Kurumlar Vergisi = 0,25 (referans, doğrulanmamış)',
      'PARAMETRELER → MAKROEKONOMİK / KDV = 0,20 (referans, doğrulanmamış)',
    ],
    referenceNote:
      'Referans model parametreleri — DOĞRULANMAMIŞ, kanonik vergi kaynağı DEĞİLDİR. ' +
      'Bu hücreler kaynak çalışma kitabının kendi model varsayımlarıdır; hukuki veya mali ' +
      'gerçek değildir ve mali müşavir teyidi olmadan kullanılamaz. Modülün kanonik kaynağı yoktur.',
    missingFields: [
      'Kanonik vergi kaynağı (mali müşavir onaylı vergi tablosu)',
      'Vergi hesap tablosu (matrah → tahakkuk → ödeme)',
      'KDV devri / iade takibi',
      'Stopaj ve muhtasar yükümlülükleri',
      'Geçici vergi dönemleri',
      'Ar-Ge / teknoloji teşvik etkisi',
      'Mali müşavir teyidi',
    ],
    assumptions: [
      input('tax_base', 'Vergi matrahı', '₺', F, 'K/Z bozuk olduğu için matrah kaynaktan hesaplanamıyor; kullanıcı varsayımı olarak girilir.'),
      input(
        'tax_rate',
        'Vergi oranı',
        '%',
        F,
        'KULLANICI VARSAYIMI. Kaynaktaki %25/%20 doğrulanmamış referans parametredir; hukuki/mali gerçek değildir ve mali müşavir teyidi gerektirir.',
      ),
      input(
        'tax_period_count',
        'Ödeme dönemi sayısı',
        'dönem',
        F,
        'Ödeme takviminin bölüneceği dönem adedi (1–60 arası tam sayı).',
      ),
      input('vat_position', 'KDV pozisyonu (devir/iade)', '₺', F, 'Kaynakta KDV hesabı yok. Bilgi amaçlıdır; vergi hesabına girmez.'),
      input('advance_tax_schedule', 'Geçici vergi takvimi (not)', 'serbest metin', F, 'Kaynakta yok. Bilgi amaçlıdır; hesaba girmez.'),
    ],
    owner: F,
    reviewDate: '2026-09-30',
    dependsOn: ['15-gelir-tablosu'],
    produces: ['Vergi gideri', 'Vergi nakit çıkışı'],
    valueNature: ValueNature.NONE,
    actualEvidenceRef: null,
    usesProxy: false,
    proxyNote: null,
    dataQualityNotes: [
      'Bu modülün KANONİK KAYNAĞI YOKTUR — Masterplan v16 içinde vergi hesap tablosu bulunmamaktadır.',
      'Kurumlar vergisi %25 ve KDV %20, PARAMETRELER sayfasındaki DOĞRULANMAMIŞ REFERANS model parametreleridir; kanonik vergi kaynağı ve hukuki gerçek değildir.',
      'KÂR ZARAR sayfasındaki "Kurumlar Vergisi (%25)" satırı 78 ayın 76’sında #VALUE! hatalıdır.',
      'Vergi oranları mali müşavir teyidi olmadan hiçbir şekilde gerçek kabul edilemez.',
    ],
    chartAvailable: false,
    note: 'Kanonik vergi kaynağı yok; yalnız doğrulanmamış referans oranlar gösterilir, hesap üretilmez.',
  },
  {
    id: '14-finansman',
    code: '14',
    title: 'Finansman',
    purpose: 'Öz sermaye, borç ve ortak kredisi yapısının nakit ve bilançoya etkisi.',
    readiness: ReadinessStatus.UNREADY,
    sourceMapping: [],
    referenceParameters: [],
    referenceNote: null,
    missingFields: [
      'Borç anapara ve faiz takvimi',
      'Ortak kredisi (shareholder loan) koşulları',
      'Sermaye dilim ödeme tarihleri',
      'Faiz gideri',
      'Teminat / kefalet durumu',
    ],
    assumptions: [
      input('principal', 'Anapara', '₺', F, 'Kredi/borç anaparası. Kanonik kaynak yok — kullanıcı varsayımıdır.'),
      input(
        'interest_rate',
        'Faiz oranı (yıllık nominal)',
        '%',
        F,
        'Kaynakta yok — uydurulmadı. Dönemsel faiz = yıllık nominal ÷ 12 (basit bölme).',
      ),
      input(
        'term_periods',
        'Vade (dönem sayısı)',
        'dönem',
        F,
        'Aylık dönem adedi (1–600 arası tam sayı). Ödeme planı bu vade içinde kapanmalıdır.',
      ),
      input(
        'periodic_payment',
        'Dönemsel ödeme (taksit) tutarı',
        '₺',
        F,
        'ZORUNLU kullanıcı girdisi — doğrulanmamış. Her dönem ödenecek tutarı SİZ girersiniz; ' +
          'panel taksit türetmez, annüite hesaplamaz ve varsayılan önermez. Boş, sayı olmayan, ' +
          'sıfır/negatif, dönem faizini karşılamayan veya vade içinde anaparayı kapatmayan ' +
          'ödemede hiçbir sayısal çıktı üretilmez. Kalan anapara ödemeden küçükse son taksit ' +
          'kalan anapara + dönem faizi ile sınırlandırılır ve bu satırda açıklanır.',
      ),
      input('debt_schedule', 'Borç geri ödeme takvimi (not)', 'serbest metin', F, 'Kaynakta finansman tablosu yok. Bilgi amaçlıdır; hesaba girmez.'),
      input('equity_tranches', 'Sermaye dilim tarihleri', 'tarih', 'Patron / Yatırımcı', 'Yalnız toplam 40 M₺ parametresi var. Bilgi amaçlıdır; hesaba girmez.'),
    ],
    owner: F,
    reviewDate: '2026-12-31',
    dependsOn: [],
    produces: ['Faiz gideri', 'Finansman nakit akışı'],
    valueNature: ValueNature.NONE,
    actualEvidenceRef: null,
    usesProxy: false,
    proxyNote: null,
    dataQualityNotes: [
      'Kaynakta yalnız "Başlangıç Sermayesi = 40.000.000 ₺" parametresi vardır.',
      'Borç, faiz, kredi veya dilim takvimi BULUNMAMAKTADIR.',
    ],
    chartAvailable: false,
    note: 'Kanonik finansman tablosu yok.',
  },
  {
    id: '15-gelir-tablosu',
    code: '15',
    title: 'Gelir Tablosu',
    purpose: 'Aylık ve yıllık kâr/zarar tablosu.',
    readiness: ReadinessStatus.BLOCKED,
    sourceMapping: ['KÂR ZARAR (kar_zarar__kalem_t1)', 'DASHBOARD v2 (yıllık P&L özeti)'],
    referenceParameters: [],
    referenceNote: null,
    missingFields: [
      'Kırık formüllerden arındırılmış aylık K/Z',
      'Amortisman gideri (11 numaralı modülden)',
      'Vergi hesabı (13 numaralı modülden)',
    ],
    assumptions: [
      input(
        'pnl_cogs',
        'Dönem satış/hizmet maliyeti (SMM)',
        '₺',
        F,
        'ZORUNLU sayısal kullanıcı varsayımı. Gelir 06’nın senaryo gelirinden, vergi 13’ün ' +
          'tutarından gelir; brüt kâr için bu maliyet AÇIKÇA girilmelidir. Kaynak K/Z ' +
          'satırlarından okunmaz (76/78 hücresi #VALUE!).',
      ),
      input(
        'pnl_opex',
        'Dönem işletme gideri (OPEX)',
        '₺',
        F,
        'ZORUNLU sayısal kullanıcı varsayımı. Vergi öncesi sonuç = gelir − SMM − OPEX. ' +
          'Kaynak OPEX modülünden OKUNMAZ; bu ayrı ve açık bir varsayımdır.',
      ),
      input('repaired_monthly_pnl', 'Onarılmış aylık K/Z', '₺/ay', M, 'Kaynak satırların 76/78 hücresi #VALUE!. Bilgi amaçlıdır; kullanıcı varsayımı modeline girmez.'),
    ],
    owner: M,
    reviewDate: '2026-10-31',
    dependsOn: ['06-gelir-modelleri', '10-opex', '11-capex-amortisman', '13-vergiler'],
    produces: ['Net kâr/zarar', 'Kâr marjı'],
    valueNature: ValueNature.PROXY,
    actualEvidenceRef: null,
    usesProxy: true,
    proxyNote:
      'panelData.monthly.netProxy bir PROXY’dir: gelir − (bordro + pazarlama + capex). ' +
      'Gerçekleşen net kâr DEĞİLDİR ve öyle etiketlenemez.',
    dataQualityNotes: [
      'KÂR ZARAR sayfasında 684 hücre #VALUE! hatası taşır.',
      'NET KÂR / ZARAR, KÜMÜLATİF KÂR, KÂR MARJI ve Kurumlar Vergisi satırları 76/78 hatalıdır.',
      'Yıllık P&L özeti DASHBOARD v2’de IFERROR ile sarmalanmıştır — hatayı gizler.',
    ],
    chartAvailable: true,
    note: 'Aylık tablo bozuk; yalnız proxy ve yıllık özet gösterilebilir.',
  },
  {
    id: '16-nakit-akisi',
    code: '16',
    title: 'Nakit Akışı',
    purpose: 'Dönem başı/sonu nakit, nakit çıkışları ve burn rate.',
    readiness: ReadinessStatus.BLOCKED,
    sourceMapping: ['NAKİT AKIŞI (nakit_akisi__kalem_t1)'],
    referenceParameters: [],
    referenceNote: null,
    missingFields: [
      'Kırık formüllerden arındırılmış nakit tablosu',
      'İşletme sermayesi etkisi (12 numaralı modül)',
      'Finansman nakit akışı (14 numaralı modül)',
      'Vergi nakit çıkışı (13 numaralı modül)',
    ],
    assumptions: [
      input(
        'cash_opening',
        'Dönem başı nakit',
        '₺',
        F,
        'ZORUNLU sayısal kullanıcı varsayımı. `panelData.monthly.cashProxy` bir PROXY’dir ve ' +
          'bu alana KAYNAK OLARAK KULLANILMAZ; açılış nakdini kullanıcı girer.',
      ),
      input(
        'cash_noncash_adjustments',
        'Nakit dışı düzeltmeler (amortisman vb.)',
        '₺',
        F,
        'ZORUNLU. Net sonuca geri eklenen nakit çıkışı olmayan giderler. Kaynakta ' +
          'amortisman tablosu YOKTUR; gizli değer üretilmez.',
      ),
      input(
        'cash_working_capital_change',
        'İşletme sermayesi değişimi (artış pozitif)',
        '₺',
        F,
        'ZORUNLU. Pozitif değer nakdi AZALTIR. 12 numaralı modülden otomatik OKUNMAZ; ' +
          'iki modül arasında sessiz bağ kurulmaz.',
      ),
      input(
        'cash_financing_flow',
        'Finansman nakit akışı (net)',
        '₺',
        F,
        'ZORUNLU. Giriş pozitif, çıkış negatif. 14 numaralı modülden otomatik OKUNMAZ.',
      ),
      input(
        'cash_tax_paid',
        'Dönemde ödenen vergi (nakit çıkışı)',
        '₺',
        F,
        'ZORUNLU. 13’ün TAHAKKUKU 15’in net sonucunda zaten düşülmüştür; nakit tablosunda ' +
          'tahakkuk geri eklenir ve yalnızca bu FİİLEN ödenen tutar düşülür. Böylece vergi ' +
          'tam bir kez sayılır. İkisi eşit değilse fark açıkça nakitte kalır.',
      ),
      input('repaired_cashflow', 'Onarılmış aylık nakit akışı', '₺/ay', F, 'Kaynak satırların 77/78 hücresi hatalı. Bilgi amaçlıdır; kullanıcı varsayımı modeline girmez.'),
    ],
    owner: F,
    reviewDate: '2026-10-31',
    dependsOn: ['15-gelir-tablosu', '12-isletme-sermayesi', '14-finansman'],
    produces: ['Dönem sonu nakit', 'Burn rate'],
    valueNature: ValueNature.PROXY,
    actualEvidenceRef: null,
    usesProxy: true,
    proxyNote:
      'panelData.monthly.cashProxy bir PROXY’dir: 40 M₺ + kümülatif netProxy. ' +
      'Gerçekleşen nakit bakiyesi DEĞİLDİR.',
    dataQualityNotes: [
      'NAKİT AKIŞI sayfasında 235 adet #REF! ve 380 adet #VALUE! hatası vardır.',
      'DÖNEM SONU NAKİT ve Burn Rate satırları 77/78 hatalıdır.',
      'Yalnız "Dijital Pazarlama" ve "TOPLAM GELİR" satırları hatasızdır.',
    ],
    chartAvailable: true,
    note: 'Kaynak nakit tablosu kullanılamaz durumda; yalnız proxy gösterilir.',
  },
  {
    id: '17-bilanco',
    code: '17',
    title: 'Bilanço',
    purpose: 'Varlık, yükümlülük ve öz kaynak tablosu.',
    readiness: ReadinessStatus.UNREADY,
    sourceMapping: [],
    referenceParameters: [],
    referenceNote: null,
    missingFields: [
      'Dönen varlıklar (nakit, alacak, peşin giderler)',
      'Duran varlıklar (CAPEX − birikmiş amortisman)',
      'Kısa vadeli yükümlülükler (borç, vergi, personel)',
      'Uzun vadeli yükümlülükler (kredi, kıdem karşılığı)',
      'Öz kaynaklar (sermaye, geçmiş yıl kârları)',
      'Aktif = Pasif denklik kontrolü',
    ],
    assumptions: [
      input('total_assets', 'Toplam varlıklar', '₺', F, 'Aktif toplamı. Kanonik kaynak yok — kullanıcı varsayımıdır.'),
      input('total_liabilities', 'Toplam yükümlülükler', '₺', F, 'Kısa + uzun vadeli yükümlülük toplamı.'),
      input('total_equity', 'Toplam öz kaynak', '₺', F, 'Sermaye + geçmiş dönem sonuçları. Birikmiş zararda negatif olabilir.'),
      input('opening_balance', 'Açılış bilançosu (not)', 'serbest metin', F, 'Kanonik kaynak yok. Bilgi amaçlıdır; denklik hesabına girmez.'),
      input('accumulated_depreciation', 'Birikmiş amortisman', '₺', F, '11 numaralı modül girdisi bekliyor. Bilgi amaçlıdır; denklik hesabına girmez.'),
      input('equity_rollforward', 'Öz kaynak hareket tablosu (not)', 'serbest metin', F, 'Kanonik kaynak yok. Bilgi amaçlıdır; denklik hesabına girmez.'),
    ],
    owner: F,
    reviewDate: '2027-01-31',
    dependsOn: ['11-capex-amortisman', '12-isletme-sermayesi', '13-vergiler', '14-finansman', '15-gelir-tablosu', '16-nakit-akisi'],
    produces: ['Aktif/Pasif', 'Öz kaynak'],
    valueNature: ValueNature.NONE,
    actualEvidenceRef: null,
    usesProxy: false,
    proxyNote: null,
    dataQualityNotes: [
      'Masterplan v16’nın 19 sayfasında BİLANÇO tablosu bulunmamaktadır.',
      'Bağımlı olduğu 6 modülün 4’ü hazır değil veya bloke.',
    ],
    chartAvailable: false,
    note: 'Kanonik kaynak yok — hiçbir bilanço değeri üretilmez.',
  },
  {
    id: '18-runway',
    code: '18',
    title: 'Runway ve Finansman İhtiyacı',
    purpose: 'Mevcut nakitle kaç ay devam edilebileceği ve ek finansman ihtiyacı.',
    readiness: ReadinessStatus.BLOCKED,
    sourceMapping: ['NAKİT AKIŞI (Burn Rate satırı — bozuk)', 'panelData.monthly.cashProxy (proxy)'],
    referenceParameters: [],
    referenceNote: null,
    missingFields: [
      'Doğrulanmış aylık burn rate',
      'Doğrulanmış nakit bakiyesi',
      'Finansman tetikleme eşiği',
    ],
    assumptions: [
      input(
        'runway_period_months',
        'Nakit akışı döneminin uzunluğu',
        'ay',
        F,
        'ZORUNLU tam sayı (1–120). 16 numaralı modülün dönemi kaç ayı kapsıyorsa odur; ' +
          'aylık yakım = dönem yakımı ÷ bu sayı. Panel dönem uzunluğunu VARSAYMAZ.',
      ),
      input(
        'funding_horizon_months',
        'Finansman ihtiyacı ufku',
        'ay',
        'Patron / Yatırımcı',
        'ZORUNLU tam sayı (1–120). Finansman ihtiyacı yalnızca AÇIK bir ufukla anlamlıdır; ' +
          'panel kendi ufkunu seçmez.',
      ),
      input(
        'cash_floor',
        'Minimum nakit tabanı',
        '₺',
        'Patron / Yatırımcı',
        'ZORUNLU. Risk iştahı kararıdır ve finansman ihtiyacı eşiği olarak KULLANILIR: ' +
          'ihtiyaç = taban + aylık yakım × ufuk − dönem sonu nakit.',
      ),
      input(
        'verified_burn',
        'Doğrulanmış aylık burn rate',
        '₺/ay',
        F,
        'Kaynak Burn Rate satırı 77/78 hatalı. Bilgi amaçlıdır; runway hesabına GİRMEZ — ' +
          'yakım 16 numaralı modülün nakit değişiminden türetilir, doğrulanmış bir kaynak ' +
          'olduğu iddia edilmez.',
      ),
    ],
    owner: F,
    reviewDate: '2026-11-30',
    dependsOn: ['16-nakit-akisi', '14-finansman'],
    produces: ['Runway (ay)', 'Finansman ihtiyacı'],
    valueNature: ValueNature.PROXY,
    actualEvidenceRef: null,
    usesProxy: true,
    proxyNote:
      'Runway yalnız cashProxy üzerinden gösterilebilir; bu bir PROXY’dir ve ' +
      'gerçekleşen nakit runway’i değildir.',
    dataQualityNotes: [
      'Burn rate kaynağı bozuk olduğu için runway hesabı BLOKE edilmiştir.',
      'Türev çıktı, girdi hazır olmadan üretilmez.',
    ],
    chartAvailable: true,
    note: 'Girdi bozuk → runway türevi bloke; yalnız proxy eğrisi ve gerekçe gösterilir.',
  },
  {
    id: '19-kpi-dashboard',
    code: '19',
    title: 'KPI Dashboard',
    purpose: 'Yıllık P&L özeti, kadro ve nakit KPI’ları.',
    readiness: ReadinessStatus.PARTIAL,
    sourceMapping: ['DASHBOARD v2 (dashboard_v2__3_yillik_p_l_ozet_gelir_bord_t1)', 'DASHBOARD (gizli/eski)'],
    referenceParameters: [],
    referenceNote: null,
    missingFields: ['Gerçekleşen KPI değerleri', 'KPI hedef-gerçekleşen karşılaştırması'],
    assumptions: [
      input('actual_kpi', 'Gerçekleşen KPI değerleri', 'çeşitli', M, 'Gerçekleşen veri kaynağı yok.'),
    ],
    owner: M,
    reviewDate: '2026-09-30',
    dependsOn: ['15-gelir-tablosu', '16-nakit-akisi', '09-personel-plani'],
    produces: ['Yıllık KPI özeti'],
    valueNature: ValueNature.SOURCE_MODEL_OUTPUT,
    actualEvidenceRef: null,
    usesProxy: false,
    proxyNote: null,
    dataQualityNotes: [
      'DASHBOARD v2 hücreleri IFERROR ile sarmalanmıştır — altta yatan hatayı gizler.',
      'Eski/gizli DASHBOARD sayfası kırık referanslar içerir ve güvenilir değildir.',
      'Yıllık değerler kaynak-model çıktısıdır, gerçekleşen değildir.',
    ],
    chartAvailable: true,
    note: 'IFERROR çıktıları ile güvenilir gerçekleşen ayrıştırılarak gösterilir.',
  },
  {
    id: '20-butce-gerceklesen',
    code: '20',
    title: 'Bütçe / Gerçekleşen',
    purpose: 'Bütçe ile gerçekleşen arasındaki sapmanın izlenmesi.',
    readiness: ReadinessStatus.UNREADY,
    sourceMapping: [],
    referenceParameters: [],
    referenceNote: null,
    missingFields: [
      'Gerçekleşen gelir (actual)',
      'Gerçekleşen gider (actual)',
      'Onaylı bütçe sürümü ve dondurma tarihi',
      'Sapma toleransı ve eskalasyon eşiği',
      'Sapma gerekçe alanı',
    ],
    assumptions: [
      {
        ...input(
          'budget_actual_lines',
          'Bütçe/gerçekleşen satırları',
          'dönem;kategori;bütçe;gerçekleşen',
          F,
          'Her satır bir dönem/kategori kaydıdır. Örnek: 2026-Q1;OPEX;100000;120000 — sapma ve sapma yüzdesi buradan hesaplanır.',
        ),
        multiline: true,
      },
      input('actual_revenue', 'Gerçekleşen gelir (not)', '₺/ay', F, 'Muhasebe/ERP kaynağı yok. Bilgi amaçlıdır; sapma hesabına girmez.'),
      input('actual_expense', 'Gerçekleşen gider (not)', '₺/ay', F, 'Muhasebe/ERP kaynağı yok. Bilgi amaçlıdır; sapma hesabına girmez.'),
      input('budget_version', 'Onaylı bütçe sürümü', 'sürüm', M, 'Bütçe dondurma süreci tanımlı değil.'),
      input('variance_tolerance', 'Sapma toleransı', '%', M, 'Politika kararı bekleniyor. Bilgi amaçlıdır; sapma hesabına girmez.'),
    ],
    owner: F,
    reviewDate: '2027-01-31',
    dependsOn: ['15-gelir-tablosu', '10-opex'],
    produces: ['Bütçe sapması'],
    valueNature: ValueNature.NONE,
    actualEvidenceRef: null,
    usesProxy: false,
    proxyNote: null,
    dataQualityNotes: [
      'Kaynakta GERÇEKLEŞEN (actual) veri BULUNMAMAKTADIR — yalnız plan/projeksiyon vardır.',
      'Gerçekleşen olmadan sapma hesaplanamaz; uydurma karşılaştırma üretilmez.',
    ],
    chartAvailable: false,
    note: 'Gerçekleşen veri yok — sapma hesabı üretilmez.',
  },
];

export function moduleById(id: string): FinanceModule | undefined {
  return FINANCE_MODULES.find((m) => m.id === id);
}
