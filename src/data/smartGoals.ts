import { GoalStatus, SMART_REQUIRED_FIELDS, type SmartGoal } from '../domain/smart';
import {
  RecordProvenance,
  RecordType,
  RelationKind,
  RelationTargetType,
  type RecordRelation,
} from '../domain/record';
import { STRATEGY_PILLARS } from './strategyClaims';
import type { SourceRef } from '../domain/claims';

export { SMART_REQUIRED_FIELDS };

const strategic = (ref: string): SourceRef => ({
  system: '_strategic.json',
  ref,
  retrievedAt: '2026-07-15',
  verified: true,
});

const model = (ref: string): SourceRef => ({
  system: 'Masterplan v16 (JSON dönüşümü)',
  ref,
  retrievedAt: '2026-07-15',
  verified: false,
});

/** Tohum deterministiktir: zaman damgası da sabittir, açılışa göre değişmez. */
const SEED_STAMP = '2026-07-15T00:00:00.000Z';

/** Kanonik sütuna bağ — hedefi yerel veride GERÇEKTEN vardır, doğrulanabilir. */
const pillar = (no: string): RecordRelation => {
  const p = STRATEGY_PILLARS.find((x) => x.no === no);
  return {
    targetType: RelationTargetType.STRATEGY_PILLAR,
    targetId: no,
    label: p ? `${p.no} · ${p.title}` : no,
    kind: RelationKind.ALIGNS_WITH,
    source: strategic(`pillars[${no}]`),
    verified: true,
  };
};

/**
 * KPI ve inisiyatif bağları açık DIŞ referanslardır: kararlı kimlik ve Türkçe
 * etiket taşırlar ama yerel kanonik karşılıkları olmadığı için doğrulanmış
 * sayılmazlar ve arayüzde bu şekilde görünürler.
 */
const kpi = (id: string, label: string): RecordRelation => ({
  targetType: RelationTargetType.KPI,
  targetId: id,
  label,
  kind: RelationKind.MEASURED_BY,
  source: null,
  verified: false,
});

const initiative = (id: string, label: string): RecordRelation => ({
  targetType: RelationTargetType.INITIATIVE,
  targetId: id,
  label,
  kind: RelationKind.DELIVERED_BY,
  source: null,
  verified: false,
});

const budgetRef = (id: string, label: string, source: SourceRef | null): RecordRelation => ({
  targetType: RelationTargetType.BUDGET,
  targetId: id,
  label,
  kind: RelationKind.FUNDED_BY,
  source,
  verified: false,
});

const envelope = {
  recordType: RecordType.SMART_GOAL,
  provenance: RecordProvenance.SEED,
  verified: false,
  createdAt: SEED_STAMP,
  updatedAt: SEED_STAMP,
} as const;

/**
 * SMART hedefler — kanonik strateji sütunları ve 90 gün KPI’larından türetildi.
 * Kaynağı/baseline’ı olmayan alanlar UYDURULMAZ: null bırakılır ve UI'da "eksik"
 * olarak görünür (bkz. smartCompleteness).
 *
 * Bu liste YALNIZCA deterministik ilk açılış tohumudur. Canlı okuma yolu
 * smartGoalStore'dur; ürün sayfaları bu sabiti doğrudan okumaz.
 */
export const SMART_GOALS: SmartGoal[] = [
  {
    ...envelope,
    id: 'sg_market_share',
    title: "2027 sonunda arsa kategorisinde %10 pazar payı",
    specific: 'Arsa/arazi ilan kategorisinde ölçülen pazar payı.',
    baseline: { value: null, unit: '%', source: null },
    target: { value: 10, unit: '%', source: strategic('pillars[0].goal') },
    unit: '%',
    deadline: '2027-12-31',
    owner: 'Yönetici',
    source: strategic('pillars[0].goal'),
    cadence: 'Çeyreklik',
    milestones: [
      { title: 'Pazar payı ölçüm yöntemi tanımlandı', due: '2026-10-31', status: GoalStatus.NOT_STARTED },
      { title: 'İlk bağımsız pazar ölçümü', due: '2027-03-31', status: GoalStatus.NOT_STARTED },
    ],
    risks: ['Ölçüm yöntemi yok — baseline kurulamıyor', 'Rakip veri erişimi sınırlı'],
    status: GoalStatus.AT_RISK,
    relations: [
      pillar('01'),
      kpi('kpi_arsa_pazar_payi', 'Arsa pazar payı (%)'),
      initiative('ini_arsa_hakimiyeti', 'Arsa kategorisi hâkimiyeti'),
    ],
    budget: { amount: null, currency: 'TRY', source: null },
  },
  {
    ...envelope,
    id: 'sg_listings',
    title: '2032 sonunda 6.743 aktif ilan',
    specific: 'Platformdaki toplam aktif arsa ilanı sayısı.',
    baseline: { value: 0, unit: 'ilan', source: model('GELİR SENARYOSU → Toplam İlan Sayısı (Arsa), Tem 26 = 0') },
    target: { value: 6743, unit: 'ilan', source: model('panelData.kpis.finalListings') },
    unit: 'ilan',
    deadline: '2032-12-31',
    owner: 'Yönetici',
    source: model('GELİR SENARYOSU → gelir_senaryosu__metrik_t1'),
    cadence: 'Aylık',
    milestones: [
      { title: '2027 sonu ilan hedefi', due: '2027-12-31', status: GoalStatus.NOT_STARTED },
      { title: '2029 sonu ilan hedefi', due: '2029-12-31', status: GoalStatus.NOT_STARTED },
    ],
    risks: ['%25 aylık büyüme varsayımı doğrulanmadı'],
    status: GoalStatus.NOT_STARTED,
    relations: [
      pillar('01'),
      kpi('kpi_aktif_ilan', 'Aktif ilan sayısı'),
      initiative('ini_ilan_arzi', 'İlan arzı büyütme'),
    ],
    budget: { amount: null, currency: 'TRY', source: null },
  },
  {
    ...envelope,
    id: 'sg_breakeven',
    title: 'Şubat 2027’de operasyonel başabaş',
    specific: 'Aylık gelir ≥ aylık toplam gider olan ilk ay.',
    baseline: { value: null, unit: '₺/ay net', source: null },
    target: { value: 0, unit: '₺/ay net', source: model('NAKİT AKIŞI → İlk Operasyonel Başabaş Ayı') },
    unit: '₺/ay net',
    deadline: '2027-02-28',
    owner: 'Yönetici',
    source: model('panelData.kpis.breakevenMonth'),
    cadence: 'Aylık',
    milestones: [
      { title: 'Aylık K/Z tablosu kırık formüllerden arındırıldı', due: '2026-09-30', status: GoalStatus.BLOCKED },
      { title: 'İlk pozitif aylık net', due: '2027-02-28', status: GoalStatus.NOT_STARTED },
    ],
    risks: [
      'Kaynak aylık K/Z satırları #VALUE! ile bozuk — ölçüm yapılamıyor',
      'netProxy gerçekleşen değildir',
    ],
    status: GoalStatus.BLOCKED,
    relations: [
      pillar('03'),
      kpi('kpi_aylik_net', 'Aylık net kâr/zarar'),
      initiative('ini_nakit_disiplini', 'Nakit disiplini'),
    ],
    budget: { amount: null, currency: 'TRY', source: null },
  },
  {
    ...envelope,
    id: 'sg_cash_floor',
    title: 'Nakit dibi 33,8 M₺’nin altına düşmemek',
    specific: 'Dönem sonu nakit bakiyesinin minimum seviyesi.',
    baseline: { value: 40_000_000, unit: '₺', source: model('PARAMETRELER → YATIRIM / Başlangıç Sermayesi = 40.000.000') },
    target: { value: 33_762_683, unit: '₺', source: model('panelData.kpis.cashLow (cashProxy türevi)') },
    unit: '₺',
    deadline: '2027-12-31',
    owner: 'Yönetici',
    source: model('panelData.monthly.cashProxy'),
    cadence: 'Aylık',
    milestones: [
      { title: 'Doğrulanabilir nakit tablosu kurulumu', due: '2026-10-31', status: GoalStatus.BLOCKED },
    ],
    risks: ['cashProxy proxy’dir; gerçekleşen nakit kanıtı yok', 'NAKİT AKIŞI kaynağı #REF! ile bozuk'],
    status: GoalStatus.AT_RISK,
    relations: [
      pillar('03'),
      kpi('kpi_donem_sonu_nakit', 'Dönem sonu nakit'),
      initiative('ini_nakit_disiplini', 'Nakit disiplini'),
    ],
    budget: { amount: null, currency: 'TRY', source: null },
  },
  {
    ...envelope,
    id: 'sg_headcount',
    title: '2032 sonunda 149 kişilik kadro',
    specific: 'İK planındaki toplam aktif kadro.',
    baseline: { value: 16, unit: 'kişi', source: model('DASHBOARD v2 → 2026 (H2) kadro = 16') },
    target: { value: 149, unit: 'kişi', source: model('panelData.kpis.peakHeadcount') },
    unit: 'kişi',
    deadline: '2032-12-31',
    owner: 'Yönetici',
    source: model('İK PLANI → ik_plani__rol_kodu_t1'),
    cadence: 'Aylık',
    milestones: [
      { title: '2027 sonu 73 kişi', due: '2027-12-31', status: GoalStatus.NOT_STARTED },
      { title: '2029 sonu 101 kişi', due: '2029-12-31', status: GoalStatus.NOT_STARTED },
    ],
    risks: ['İşe alım hızı gelir eğrisine bağlı', 'Bordro maliyeti enflasyon varsayımına duyarlı'],
    status: GoalStatus.ON_TRACK,
    relations: [
      pillar('04'),
      kpi('kpi_kadro_sayisi', 'Kadro sayısı'),
      initiative('ini_safe_takim', 'SAFe takım mimarisi'),
    ],
    budget: { amount: null, currency: 'TRY', source: null },
  },
  {
    ...envelope,
    id: 'sg_ai_leverage',
    title: 'AI kaldıracıyla 36 FTE eşdeğeri tasarruf',
    specific: '13 departmanda AI ile azaltılan insan-iş yükü.',
    baseline: { value: null, unit: 'FTE', source: null },
    target: { value: 36, unit: 'FTE', source: model('AI VERİMLİLİK → ai_verimlilik__departman_t1') },
    unit: 'FTE',
    deadline: '2031-12-31',
    owner: 'Yönetici',
    source: model('panelData.kpis.totalAiSavedFte'),
    cadence: 'Çeyreklik',
    milestones: [
      { title: 'Departman bazında AI verimlilik ölçüm yöntemi', due: '2027-03-31', status: GoalStatus.NOT_STARTED },
    ],
    risks: ['Varsayım; ölçülmüş verimlilik kanıtı yok'],
    status: GoalStatus.AT_RISK,
    relations: [
      pillar('02'),
      kpi('kpi_ai_fte', 'AI ile kazanılan FTE'),
      initiative('ini_ai_first', 'AI-First operasyon'),
    ],
    budget: { amount: null, currency: 'TRY', source: null },
  },
  {
    ...envelope,
    id: 'sg_authority_matrix',
    title: '2027 Şubat’a kadar imzalı yetki matrisi',
    specific: 'Harcama eşikleri, imza limitleri ve eskalasyon kuralları imzalı belge.',
    baseline: { value: 0, unit: 'imzalı belge', source: strategic('authority.decisionTable') },
    target: { value: 1, unit: 'imzalı belge', source: strategic('authority.decisionTable') },
    unit: 'imzalı belge',
    deadline: '2027-02-10',
    owner: 'Yönetici',
    source: strategic('authority'),
    cadence: 'Aylık',
    milestones: [
      { title: 'Yetki matrisi taslağı', due: '2026-07-10', status: GoalStatus.NOT_STARTED },
      { title: 'Patron onayı', due: '2027-02-10', status: GoalStatus.NOT_STARTED },
    ],
    risks: ['Sorumluluk-yetki asimetrisi riski (authority.redFlag)'],
    status: GoalStatus.NOT_STARTED,
    relations: [
      pillar('05'),
      kpi('kpi_imzali_yonetisim', 'İmzalı yönetişim belgesi'),
      initiative('ini_yonetisim_g7', 'Yönetişim mimarisi (G7)'),
      budgetRef('btc_yonetisim', 'Yönetişim belgeleri bütçesi', strategic('authority')),
    ],
    budget: { amount: 0, currency: 'TRY', source: strategic('authority') },
  },
  {
    ...envelope,
    id: 'sg_three_statements',
    title: 'Üç tablo (K/Z · Nakit · Bilanço) doğrulanabilir hale gelsin',
    specific: 'Kırık formül içermeyen, bilanço ile kapanan finansal model.',
    baseline: { value: null, unit: 'tablo', source: null },
    target: { value: 3, unit: 'tablo', source: null },
    unit: 'tablo',
    deadline: null,
    owner: 'Yönetici',
    source: null,
    cadence: 'Aylık',
    milestones: [],
    risks: [
      'Bilanço ve işletme sermayesi için kanonik kaynak YOK',
      'K/Z ve nakit satırları #VALUE!/#REF! ile bozuk',
    ],
    status: GoalStatus.BLOCKED,
    relations: [pillar('03'), initiative('ini_finans_kontrol', 'Finans kontrol düzlemi')],
    budget: { amount: null, currency: 'TRY', source: null },
  },
  {
    ...envelope,
    id: 'sg_budget_actual',
    title: 'Bütçe–gerçekleşen sapma takibi kurulsun',
    specific: 'Aylık bütçe ile gerçekleşen arasındaki sapmanın raporlanması.',
    baseline: { value: null, unit: '% sapma', source: null },
    target: { value: null, unit: '% sapma', source: null },
    unit: null,
    deadline: null,
    owner: 'Yönetici',
    source: null,
    cadence: null,
    milestones: [],
    risks: ['Gerçekleşen (actual) veri kaynağı yok — muhasebe entegrasyonu gerekli'],
    status: GoalStatus.BLOCKED,
    relations: [pillar('05')],
    budget: { amount: null, currency: 'TRY', source: null },
  },
  {
    ...envelope,
    id: 'sg_formation',
    title: 'Şirket kuruluşu tamamlansın (tüzel kişilik + SHA)',
    specific: 'Kuruluş, esas sözleşme ve pay sahipleri sözleşmesinin imzalanması.',
    baseline: { value: 0, unit: 'imzalı belge', source: null },
    target: { value: 4, unit: 'imzalı belge', source: null },
    unit: 'imzalı belge',
    deadline: '2026-07-31',
    owner: 'Patron / Yatırımcı',
    source: null,
    cadence: 'Aylık',
    milestones: [
      { title: 'Şirket türü kararı', due: '2026-07-15', status: GoalStatus.NOT_STARTED },
      { title: 'SHA imzası', due: '2026-07-31', status: GoalStatus.NOT_STARTED },
    ],
    risks: ['Hukuki/mali müşavir görüşü olmadan ilerlenemez'],
    status: GoalStatus.AT_RISK,
    relations: [
      pillar('05'),
      kpi('kpi_kurulus_belgesi', 'Kuruluş belgesi sayısı'),
      initiative('ini_sirket_kurulusu', 'Şirket kuruluşu (G0)'),
    ],
    budget: { amount: null, currency: 'TRY', source: null },
  },
];
