import {
  ClaimType,
  Confidence,
  type SourceRef,
  type StrategicClaim,
} from '../domain/claims';

/**
 * Kanonik strateji içeriği — /Users/karaca/DEV/arsam_xls_json/_strategic.json
 * (salt-okunur) kaynağından birebir alınmıştır. Metinler değiştirilmemiştir;
 * yalnızca her ifadenin TİPİ (gerçek / varsayım / hedef / tahmin / karar),
 * güveni ve kaynağı açıkça eklenmiştir.
 */

const S = (ref: string, verified = true): SourceRef => ({
  system: '_strategic.json',
  ref,
  retrievedAt: '2026-07-15',
  verified,
});

const M = (ref: string, verified = false): SourceRef => ({
  system: 'Masterplan v16 (JSON dönüşümü)',
  ref,
  retrievedAt: '2026-07-15',
  verified,
});

export const STRATEGY_VISION: StrategicClaim = {
  id: 'claim_vision',
  statement:
    "Türkiye'nin arsa ve arazi ekonomisini şeffaf, veri-odaklı ve güvenilir hale getiren; " +
    'alıcı, satıcı ve yatırımcıyı aynı akıllı platformda buluşturan lider dijital pazar yeri olmak.',
  claimType: ClaimType.DECISION,
  confidence: Confidence.HIGH,
  source: S('vision'),
  pillarNo: null,
  owner: 'Patron / Yatırımcı',
  reviewDate: '2027-03-05',
  evidenceRef: '_strategic.json#vision',
  notes: 'Kimlik kararı (G8). Pazar liderliği bir hedeftir, kanıtlanmış durum değildir.',
};

export const STRATEGY_MISSION: StrategicClaim = {
  id: 'claim_mission',
  statement:
    'Arsa/arazi ilanlarını yapay zekâ destekli araçlarla doğrulayıp zenginleştirerek; ' +
    'kullanıcıya doğru fiyat, doğru konum ve doğru zaman kararını veren; emlak kategorisiyle de ' +
    'doğal trafikten ek gelir üreten sürdürülebilir bir platform işletmek.',
  claimType: ClaimType.DECISION,
  confidence: Confidence.HIGH,
  source: S('mission'),
  pillarNo: null,
  owner: 'Yönetici',
  reviewDate: '2027-03-05',
  evidenceRef: '_strategic.json#mission',
  notes: 'Misyon kararı (G8).',
};

export interface StrategyValue {
  key: string;
  desc: string;
}

/** _strategic.json → values (5 adet, sırası korunmuştur). */
export const STRATEGY_VALUES: StrategyValue[] = [
  { key: 'Şeffaflık', desc: 'Her karar veriyle açıklanır; fiyat, süreç ve performans görünürdür.' },
  { key: 'Veri-Odaklılık', desc: 'Sezgi değil ölçüm yönetir. Tek kaynaklı gerçek (single source of truth).' },
  { key: 'AI-First Verimlilik', desc: 'Her departman yapay zekâyla kaldıraçlanır; az kişiyle çok iş.' },
  { key: 'Sahiplik & Hesap Verebilirlik', desc: 'Yetki nerede, sorumluluk orada. Sonuçtan sorumlu olan karar da verir.' },
  { key: 'Aidiyet & İnsan', desc: 'Kültür stratejiyi besler; insan eklemek değil, ekip kurmak.' },
];

export interface StrategyPillar {
  no: string;
  title: string;
  goal: string;
  desc: string;
  metric: string;
  dataRef: string;
  claimIds: string[];
}

/** _strategic.json → pillars (5 adet, sırası ve metni korunmuştur). */
export const STRATEGY_PILLARS: StrategyPillar[] = [
  {
    no: '01',
    title: 'Pazar Liderliği (Arsa/Arazi)',
    goal: "2027'de %10 arsa pazar payı",
    desc: "Sahibinden'in zayıf olduğu arsa/arazi kategorisinde hâkim konum. TAM 7,4 T₺ pazarda odaklı segment stratejisi.",
    metric: 'SOM 34,6 Milyar ₺',
    dataRef: 'market',
    claimIds: ['claim_p1_goal', 'claim_p1_som'],
  },
  {
    no: '02',
    title: 'AI-First Operasyon',
    goal: '36 FTE eşdeğeri tasarruf',
    desc: '13 departmanda yapay zekâ kaldıracı; 74 kişilik işi 38 kişiyle. Yıllık ~21 M₺ verimlilik.',
    metric: '%86 net marj',
    dataRef: 'aiEfficiency',
    claimIds: ['claim_p2_fte', 'claim_p2_margin'],
  },
  {
    no: '03',
    title: 'Nakit Disiplini & Sürdürülebilir Büyüme',
    goal: 'Şub 2027 operasyonel başabaş',
    desc: "40 M₺ başlangıç sermayesiyle nakit dibi 33,8 M₺'nin altına düşürmeden büyüme. Kârlı görünüp nakitsiz batmama.",
    metric: 'Nakit dip 33,8 M₺',
    dataRef: 'yearly',
    claimIds: ['claim_p3_breakeven', 'claim_p3_capital', 'claim_p3_cashlow'],
  },
  {
    no: '04',
    title: 'Ölçeklenen İnsan & Kültür',
    goal: '16 → 149 kişi, aidiyetle',
    desc: 'SAFe tabanlı takım mimarisi; hoşgeldin paketi, sosyal ritüeller ve ödül sistemiyle düşük devir, yüksek aidiyet.',
    metric: '78 ayda 59,5 M₺ kültür yatırımı',
    dataRef: 'culture',
    claimIds: ['claim_p4_headcount'],
  },
  {
    no: '05',
    title: 'Operasyonel Mükemmellik & Yönetişim',
    goal: 'Tek-kaynak veri + net yetki',
    desc: 'Süreçler yazılı, kararlar eşikli, raporlama ritmik. Bu panel bu sütunun kendisidir.',
    metric: 'Haftalık yönetim ritmi',
    dataRef: 'authority',
    claimIds: ['claim_p5_authority'],
  },
];

/**
 * Sütun hedefleri ve model çıktıları — her biri açıkça HEDEF / TAHMİN /
 * VARSAYIM olarak tiplenmiştir. Hiçbiri "gerçek" değildir.
 */
export const STRATEGY_CLAIMS: StrategicClaim[] = [
  STRATEGY_VISION,
  STRATEGY_MISSION,
  {
    id: 'claim_p1_goal',
    statement: "2027'de %10 arsa pazar payı",
    claimType: ClaimType.TARGET,
    confidence: Confidence.LOW,
    source: S('pillars[0].goal'),
    pillarNo: '01',
    owner: 'Yönetici',
    reviewDate: '2027-01-31',
    evidenceRef: null,
    notes: 'Pazar payı hedefi; gerçekleşme kanıtı yok. Kanıt için pazar ölçüm yöntemi tanımlanmalı.',
  },
  {
    id: 'claim_p1_som',
    statement: 'SOM 34,6 Milyar ₺ (TAM 7,4 T₺ içinde odaklı segment)',
    claimType: ClaimType.FORECAST,
    confidence: Confidence.LOW,
    source: M('TAM_SAM_SOM sayfası → tam_sam_som__metrik_t1'),
    pillarNo: '01',
    owner: 'Yönetici',
    reviewDate: '2027-01-31',
    evidenceRef: null,
    notes: 'Kaynak model çıktısı; bağımsız pazar araştırmasıyla doğrulanmamıştır.',
  },
  {
    id: 'claim_p2_fte',
    statement: '36 FTE eşdeğeri AI tasarrufu (74 kişilik işi 38 kişiyle)',
    claimType: ClaimType.ASSUMPTION,
    confidence: Confidence.LOW,
    source: M('AI VERİMLİLİK sayfası → ai_verimlilik__departman_t1'),
    pillarNo: '02',
    owner: 'Yönetici',
    reviewDate: '2027-06-30',
    evidenceRef: null,
    notes: 'AI kaldıraç varsayımı; ölçülmüş verimlilik kanıtı yok.',
  },
  {
    id: 'claim_p2_margin',
    statement: '%86 net marj',
    claimType: ClaimType.FORECAST,
    confidence: Confidence.LOW,
    source: M('DASHBOARD v2 → yıllık P&L özeti (IFERROR sarmalı)'),
    pillarNo: '02',
    owner: 'Yönetici',
    reviewDate: '2027-03-31',
    evidenceRef: null,
    notes:
      'Kaynak modelin çıktısıdır. Aylık K/Z satırları kaynakta #VALUE! ile bozuktur; ' +
      'bu oran gerçekleşen değildir.',
  },
  {
    id: 'claim_p3_breakeven',
    statement: 'Şub 2027 operasyonel başabaş',
    claimType: ClaimType.FORECAST,
    confidence: Confidence.LOW,
    source: M('NAKİT AKIŞI → "İlk Operasyonel Başabaş Ayı"'),
    pillarNo: '03',
    owner: 'Yönetici',
    reviewDate: '2027-03-31',
    evidenceRef: null,
    notes: 'Model tahmini; nakit satırları kaynakta #REF! ile bozuk olduğundan doğrulanamaz.',
  },
  {
    id: 'claim_p3_capital',
    statement: 'Başlangıç sermayesi 40.000.000 ₺',
    claimType: ClaimType.ASSUMPTION,
    confidence: Confidence.MEDIUM,
    source: M('PARAMETRELER → YATIRIM / Başlangıç Sermayesi'),
    pillarNo: '03',
    owner: 'Patron / Yatırımcı',
    reviewDate: '2026-09-30',
    evidenceRef: null,
    notes:
      'Model parametresidir. Sermayenin fiilen konulduğuna dair banka/şirket kaydı kanıtı ' +
      'panelde yoktur.',
  },
  {
    id: 'claim_p3_cashlow',
    statement: 'Nakit dibi 33,8 M₺',
    claimType: ClaimType.FORECAST,
    confidence: Confidence.LOW,
    source: M('panelData.kpis.cashLow (proxy türevli)'),
    pillarNo: '03',
    owner: 'Yönetici',
    reviewDate: '2027-03-31',
    evidenceRef: null,
    notes: 'cashProxy üzerinden türetilmiştir — gerçekleşen nakit değildir.',
  },
  {
    id: 'claim_p4_headcount',
    statement: '16 → 149 kişi kadro ölçeklenmesi',
    claimType: ClaimType.FORECAST,
    confidence: Confidence.MEDIUM,
    source: M('İK PLANI → ik_plani__rol_kodu_t1 (167 rol kaydı)'),
    pillarNo: '04',
    owner: 'Yönetici',
    reviewDate: '2027-06-30',
    evidenceRef: null,
    notes: 'Plan çıktısıdır; gerçekleşen kadro değildir.',
  },
  {
    id: 'claim_p5_authority',
    statement:
      'Yetki eşikleri: < 50.000 ₺ yönetici · 50k–250k ₺ yönetici + bilgilendirme · > 250.000 ₺ patron onayı',
    claimType: ClaimType.DECISION,
    confidence: Confidence.HIGH,
    source: S('authority.decisionTable[0]'),
    pillarNo: '05',
    owner: 'Patron / Yatırımcı',
    reviewDate: '2027-02-10',
    evidenceRef: '_strategic.json#authority.decisionTable',
    notes: 'Kanonik yetki kararı; panelde eşik değişmezleri olarak test edilir.',
  },
  {
    id: 'claim_authority_test',
    statement:
      'Bu karar geri alınabilir mi, ve geri alınamazsa bedelini kim öder? ' +
      'Geri alınamaz / sermaye-hisse-kimlik değiştiren → Patron. Geri alınabilir / onaylı bütçe içinde → Yönetmen.',
    claimType: ClaimType.DECISION,
    confidence: Confidence.HIGH,
    source: S('authority.test'),
    pillarNo: '05',
    owner: 'Ortak Karar',
    reviewDate: '2027-02-10',
    evidenceRef: '_strategic.json#authority.test',
    notes: 'Yetki ayrımının kanonik testi.',
  },
  {
    id: 'claim_positioning',
    statement:
      'Algılanan rol "Yazılım Ekip Lideri", fiili rol "Stratejik Yönetmen (Sistem Kurucu)".',
    claimType: ClaimType.ASSUMPTION,
    confidence: Confidence.MEDIUM,
    source: S('positioning'),
    pillarNo: '05',
    owner: 'Yönetici',
    reviewDate: '2026-12-31',
    evidenceRef: null,
    notes: 'Konumlanma tezi; karşı taraf mutabakatıyla doğrulanmalıdır.',
  },
  {
    id: 'claim_redflag',
    statement:
      'En tehlikeli kurgu: "Her şeyden sen sorumlusun ama bütün kararları önce bana soracaksın." ' +
      '→ Sorumluluk sende, yetki patronda.',
    claimType: ClaimType.ASSUMPTION,
    confidence: Confidence.HIGH,
    source: S('authority.redFlag'),
    pillarNo: '05',
    owner: 'Ortak Karar',
    reviewDate: '2026-12-31',
    evidenceRef: null,
    notes: 'Yönetişim riski tezi; yazılı yetki matrisiyle kapatılmalıdır.',
  },
];

/** _strategic.json → authority (yetki kümeleri, gri alan ve karar tablosu). */
export const AUTHORITY = {
  principle:
    'Patron: "Nereye gidiyoruz, ne kadar risk ve kaynak?" — Yönetmen: "Kimlerle, hangi süreç ve bütçeyle, ne zaman?"',
  test:
    'Bu karar geri alınabilir mi, ve geri alınamazsa bedelini kim öder? ' +
    'Geri alınamaz / sermaye-hisse-kimlik değiştiren → Patron. Geri alınabilir / onaylı bütçe içinde → Yönetmen.',
  kume1: {
    title: 'Küme 1 — Patronun Alanı (Sahiplik & Yön)',
    items: [
      'Sermaye, hisse yapısı, kâr dağıtımı, yeni ortak',
      'Vizyon, pazar seçimi, pivot kararı, risk iştahı',
      'Yıllık toplam bütçe tavanının onayı',
      'Üst düzey (C-level) organizasyon ve işe alım',
      'Ücret & yan hak politikasının maliyet sınırı',
      'Büyük/uzun vadeli sözleşme, kredi, kefalet',
      'Hukuki & itibari riskler, stratejik ortaklıklar',
      'Belirli tutar üstü nihai imza yetkisi',
      'Yönetmenin unvanı, ücreti, primi, hissesi, yetki sınırı',
    ],
  },
  kume2: {
    title: 'Küme 2 — Senin Alanın (İcra & Sistem)',
    items: [
      'Hedefleri aylık/haftalık çalışma planına çevirmek',
      'Organizasyon şeması, roller, görev tanımları',
      'C-level altı tüm işe alım/işten çıkarma (onaylı bantta)',
      'Performans, terfi, zam dağıtımı (toplam bütçe içinde)',
      'İK sistemleri: çalışma modeli, izin, mesai, yan hak',
      'Bütçeyi hazırlamak, takip etmek, raporlamak',
      'Ofis kurulumu ve işletimi (büyük taahhüt hariç)',
      'Tedarikçi seçimi, satın alma (limit içinde)',
      'Teknoloji, altyapı, erişim ve veri düzeni',
      'Operasyonel süreçler, ritimler, kriz yönetimi',
    ],
  },
  grayZone: [
    'Yıllık bütçe (sen hazırlarsın, patron onaylar)',
    'İlk 5-10 kritik işe alım (sen seçersin, patron tanışır)',
    'Eşik üstü müşteri/ortaklık sözleşmesi',
    'Fiyat mimarisi (günlük fiyat senin, model ortak)',
    'Kıdemli/kritik işten çıkarma',
    'Kriz: veri ihlali, dava, basın, büyük müşteri kaybı',
  ],
  decisionTable: [
    { type: 'Harcama', threshold: '< 50.000 ₺ / 50k–250k / > 250k ₺', decider: 'Sen / Sen+bilgi / Patron onayı', consult: 'Finans', inform: 'Patron' },
    { type: 'İşe alım (C-level altı)', threshold: 'Onaylı bant içi', decider: 'Sen', consult: 'İK', inform: 'Patron' },
    { type: 'İşten çıkarma', threshold: 'IC/Mid → Sen · Kıdemli → ortak', decider: 'Sen / Ortak', consult: 'Hukuk/İK', inform: 'Patron' },
    { type: 'Ücret / zam', threshold: 'Toplam zam bütçesi içinde', decider: 'Sen', consult: 'İK', inform: 'Patron' },
    { type: 'Müşteri sözleşmesi', threshold: 'Standart şablon / eşik üstü', decider: 'Sen / Patron', consult: 'Hukuk', inform: 'Patron' },
    { type: 'İndirim', threshold: 'Tanımlı aralık içinde', decider: 'Sen', consult: '—', inform: 'Finans' },
    { type: 'Tedarikçi seçimi', threshold: 'Bütçe & limit içinde', decider: 'Sen', consult: '—', inform: 'Patron' },
    { type: 'Ürün yol haritası', threshold: 'Stratejik yön çerçevesinde', decider: 'Sen', consult: 'Patron', inform: 'Ekip' },
    { type: 'Teknoloji / altyapı', threshold: 'Mimari kararlar', decider: 'Sen', consult: '—', inform: 'Patron' },
    { type: 'Bütçe değişikliği', threshold: 'Kalemler arası / tavan değişimi', decider: 'Sen / Patron', consult: 'Finans', inform: 'Patron' },
  ],
  redFlag:
    'En tehlikeli kurgu: "Her şeyden sen sorumlusun ama bütün kararları önce bana soracaksın." ' +
    '→ Sorumluluk sende, yetki patronda. Panelin amacı bu çizgiyi yazılı ve veriyle net kılmaktır.',
} as const;
