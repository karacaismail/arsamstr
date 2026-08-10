/**
 * 60 stratejik pazarlama çerçevesi — KATALOG DEĞİL, kanıt kapılı 10 aşamalı zincir.
 *
 * Kaynak: /Users/karaca/.codex/attachments/9893b2af-.../pasted-text.txt (salt-okunur).
 * Kaynağın kendi numaralandırması (1–60) `sourceSection` alanında korunur; sonundaki
 * "Büyük resmi tek bir stratejik haritada toplarsak" bölümündeki 10 aşama zinciri
 * `FRAMEWORK_STAGES` olarak birebir alınmıştır.
 *
 * KURAL: Bir çerçeve ARSAM stratejisi olarak İDDİA EDİLEMEZ — kanıt + karar kaydı
 * olmadan yalnızca seçenek (OPTION) veya hipotez (HYPOTHESIS) olabilir.
 */

export const FrameworkStatus = {
  OPTION: 'OPTION',
  HYPOTHESIS: 'HYPOTHESIS',
  DECIDED: 'DECIDED',
  REJECTED: 'REJECTED',
} as const;
export type FrameworkStatus = (typeof FrameworkStatus)[keyof typeof FrameworkStatus];

export const FRAMEWORK_STATUS_LABELS: Record<FrameworkStatus, string> = {
  OPTION: 'Seçenek',
  HYPOTHESIS: 'Hipotez',
  DECIDED: 'Karar Verildi',
  REJECTED: 'Elendi',
};

export interface FrameworkStage {
  key: string;
  order: number;
  title: string;
  question: string;
  /** Bu aşamadan çıkabilmek için gereken kanıt türü. */
  evidenceGate: string;
}

/** Kaynaktaki 10 aşamalı sıra — değiştirilemez. */
export const FRAMEWORK_STAGES: FrameworkStage[] = [
  {
    key: 'market-structure',
    order: 1,
    title: '1. Pazar Yapısı',
    question: 'Bu sektör yapısal olarak ne kadar kârlı ve rekabet nasıl kurulu?',
    evidenceGate: 'Dış pazar verisi (EXTERNAL_DATA) — rakip, ikame, tedarikçi/müşteri gücü ölçümü.',
  },
  {
    key: 'market-creation',
    order: 2,
    title: '2. Pazar Yaratımı',
    question: 'Kategorinin sınırlarını değiştirebilir miyiz?',
    evidenceGate: 'Tüketmeyen segment gözlemi + değer inovasyonu testi.',
  },
  {
    key: 'customer-icp-jtbd',
    order: 3,
    title: '3. Müşteri / ICP / JTBD',
    question: 'Kim, hangi işi yaptırmak için bizi işe alır?',
    evidenceGate: 'Gerçek görüşme kayıtları (BEHAVIORAL_EVIDENCE) — beyan değil davranış.',
  },
  {
    key: 'positioning',
    order: 4,
    title: '4. Konumlanma',
    question: 'Müşterinin zihninde hangi kelimeyi sahipleniyoruz?',
    evidenceGate: 'Konumlanma testi / mesaj testi sonucu.',
  },
  {
    key: 'business-model',
    order: 5,
    title: '5. İş Modeli',
    question: 'Değeri nasıl üretip nasıl paraya çeviriyoruz?',
    evidenceGate: 'Birim ekonomisi (FINANCIAL_EVIDENCE) — kaynak modelde doğrulanmış.',
  },
  {
    key: 'gtm',
    order: 6,
    title: '6. Go-to-Market',
    question: 'Hangi motorla dağıtıyoruz?',
    evidenceGate: 'Kanal başına CAC/dönüşüm ölçümü.',
  },
  {
    key: 'growth',
    order: 7,
    title: '7. Büyüme',
    question: 'Hangi yönde büyüyoruz (pazar/ürün)?',
    evidenceGate: 'Beachhead segmentinde kazanım kanıtı.',
  },
  {
    key: 'growth-engine',
    order: 8,
    title: '8. Büyüme Motoru',
    question: 'Büyüme kendi kendini besliyor mu?',
    evidenceGate: 'Ölçülmüş döngü katsayısı / ağ etkisi kanıtı.',
  },
  {
    key: 'portfolio',
    order: 9,
    title: '9. Portföy',
    question: 'Sermayeyi hangi iş birimine yatırıyoruz?',
    evidenceGate: 'İş birimi bazında pazar payı ve büyüme verisi.',
  },
  {
    key: 'defensibility',
    order: 10,
    title: '10. Savunulabilirlik',
    question: 'Kazandığımızı ne koruyor?',
    evidenceGate: 'Hendek (moat) kanıtı: ağ etkisi, geçiş maliyeti, veri, ekosistem.',
  },
];

export interface Framework {
  id: string;
  sourceSection: number;
  name: string;
  stageKey: string;
  idea: string;
  whenToUse: string;
  status: FrameworkStatus;
  evidenceRefs: string[];
  decisionId: string | null;
  /** ARSAM stratejisi olarak iddia ediliyor mu — kanıt+karar olmadan true olamaz. */
  assertedAsStrategy: boolean;
  variants: string[];
  arsamNote: string | null;
}

const f = (
  sourceSection: number,
  name: string,
  stageKey: string,
  idea: string,
  whenToUse: string,
  extra: Partial<Framework> = {},
): Framework => ({
  id: `fw_${sourceSection}`,
  sourceSection,
  name,
  stageKey,
  idea,
  whenToUse,
  status: FrameworkStatus.OPTION,
  evidenceRefs: [],
  decisionId: null,
  assertedAsStrategy: false,
  variants: [],
  arsamNote: null,
  ...extra,
});

export const FRAMEWORKS: Framework[] = [
  f(1, 'Pazar Alanı / Rekabet Paradigması', 'market-creation',
    'Pazarın "rengi": mevcut pazarda pay kapmak mı, yeni değer alanı yaratmak mı?',
    'Kategori sınırlarının değişip değişmeyeceğine karar verirken.',
    {
      variants: ['Red Ocean Strategy', 'Blue Ocean Strategy', 'Value Innovation', 'White Space Strategy',
        'Category Creation', 'Market Shaping', 'Nonconsumption Strategy', 'Disruptive Innovation'],
      arsamNote: 'Arsa/arazi kategorisi mevcut ama zayıf hizmet ediliyor — Red/Blue ayrımı henüz kanıtsız.',
    }),
  f(2, 'Porter Generic Strategies + Five Forces', 'market-structure',
    'Maliyet liderliği / farklılaşma / odak; ve sektörün yapısal kârlılığı.',
    'Sektörde avantajın nereden geleceğini belirlerken.',
    { variants: ['Cost Leadership', 'Differentiation', 'Cost Focus', 'Differentiation Focus', 'Five Forces'] }),
  f(3, 'STP — Segmentation / Targeting / Positioning', 'customer-icp-jtbd',
    'Pazarı böl, hedefle, zihinde konumlan.', 'Segment netliği yokken.'),
  f(4, 'Positioning Strategy (Ries & Trout)', 'positioning',
    'Ürünler pazarda değil, müşterinin zihninde konumlanır.',
    'Sahiplenilecek kelimeyi seçerken.',
    { variants: ['Category leader', 'Premium', 'Value', 'Specialist', 'Challenger', 'Convenience', 'Performance', 'Safety', 'Luxury', 'Simplicity', 'Speed'] }),
  f(5, 'Jobs to Be Done', 'customer-icp-jtbd',
    'Müşteri ürün satın almaz; bir işi yaptırmak için ürünü işe alır.',
    'Gerçek problemi keşfederken (G3).'),
  f(6, 'Product-Market Fit', 'business-model',
    'İyi bir pazarda, pazarı tatmin eden ürün. Market × Product × Distribution.',
    'Ölçeklemeden önce.'),
  f(7, 'Go-to-Market Strategy', 'gtm',
    'ICP → positioning → offer → pricing → channel → sales → onboarding → retention.',
    'PMF sonrası dağıtım kurarken.',
    { variants: ['Sales-led', 'Product-led', 'Marketing-led', 'Community-led', 'Partner-led', 'Channel-led', 'Founder-led', 'Developer-led'] }),
  f(8, 'Product-Led Growth', 'gtm',
    'Ürünün kendisi acquisition/activation/conversion/retention/referral motorudur.',
    'Self-service ürünlerde.'),
  f(9, 'Sales-Led Growth', 'gtm',
    'Yüksek ACV/enterprise ürünlerde satış ekibi üzerinden büyüme.',
    'Kurumsal satışta.'),
  f(10, 'Account-Based Marketing (ABM)', 'gtm',
    'Kitle yerine seçilmiş hedef hesaplar.', 'B2B enterprise satışta.'),
  f(11, 'Challenger Strategy', 'positioning',
    'Challenger Brand (statükoyu sorgula) ve Challenger Sale (Teach → Tailor → Take Control).',
    'Lidere karşı alternatif kimlik kurarken.'),
  f(12, 'Category Design / Category King', 'market-creation',
    'Problem → Category → Point of View → Solution → Ecosystem.',
    'Yeni kategori tanımlarken.'),
  f(13, 'Ansoff Growth Matrix', 'growth',
    'Market penetration / market development / product development / diversification.',
    'Büyüme yönünü seçerken.'),
  f(14, 'BCG Growth-Share Matrix', 'portfolio',
    'Stars / Cash Cows / Question Marks / Dogs.', 'Sermayeyi iş birimlerine dağıtırken.'),
  f(15, 'GE–McKinsey Matrix', 'portfolio',
    'Sektör çekiciliği × iş birimi rekabet gücü → Invest / Selectivity / Harvest.',
    'Çok iş birimli portföyde.'),
  f(16, 'Market Penetration Strategy', 'growth',
    'Mevcut pazarda daha fazla pay almak.', 'Kategori yaratmadan büyürken.'),
  f(17, 'Market Development Strategy', 'growth',
    'Mevcut ürünü yeni pazara götürmek.', 'Coğrafi/segment genişlemede.'),
  f(18, 'Beachhead Strategy', 'growth',
    'Dar ama ele geçirilebilir ilk segment; önce hâkimiyet, sonra genişleme.',
    'Startup girişinde.'),
  f(19, 'Bowling Alley Strategy', 'growth',
    'Bir niche kazanıldıktan sonra yan segmentlere geçmek.', 'Referansla ilerlerken.'),
  f(20, 'Crossing the Chasm', 'gtm',
    'Early adopters ile early majority arasındaki uçurumu geçmek.',
    'Teknoloji ürününü ana akıma taşırken.'),
  f(21, 'Diffusion of Innovations', 'customer-icp-jtbd',
    'Innovators %2.5 · Early adopters %13.5 · Early majority %34 · Late majority %34 · Laggards %16.',
    'Pazarın hangi aşamada olduğunu okurken.'),
  f(22, 'Demand Generation vs Demand Capture', 'gtm',
    'Var olan talebi yakalamak ile talebi yaratmak farklıdır.',
    'Yeni kategoride talep kurarken.'),
  f(23, 'Inbound Marketing', 'gtm',
    'Attract → Engage → Delight; içerik/SEO ile müşterinin seni bulması.',
    'Organik trafik motorunda.',
    { arsamNote: 'Kaynakta DİJİTAL PAZARLAMA sayfasında SEO içerik kalemi bütçelenmiştir.' }),
  f(24, 'Outbound Strategy', 'gtm',
    'Cold email/call, LinkedIn, SDR, hedefli reklam.', 'B2B talep yaratmada.'),
  f(25, 'Ecosystem Strategy', 'defensibility',
    'Developer/partner/agency/integrator ekosistemi.', 'Tek başına değer üretilemediğinde.'),
  f(26, 'Platform Strategy', 'business-model',
    'İki veya daha fazla kullanıcı grubunu bağlamak (buyer ↔ platform ↔ seller).',
    'Pazar yeri kurarken.',
    { status: FrameworkStatus.HYPOTHESIS, arsamNote: 'ARSAM bir pazar yeri olarak tasarlanıyor; iki taraflı likidite kanıtı henüz yok.' }),
  f(27, 'Network Effects Strategy', 'growth-engine',
    'Kullanıcı arttıkça ürün değerlenir (direct/indirect/two-sided/data).',
    'Pazar yeri ve platformlarda.',
    { status: FrameworkStatus.HYPOTHESIS }),
  f(28, 'Flywheel Strategy', 'growth-engine',
    'Customer → Experience → Referral → New Customer → More Data → Better Product.',
    'Funnel yerine döngü kurarken.'),
  f(29, 'Growth Loops', 'growth-engine',
    'Kullanıcı içerik üretir → içerik sıralanır → yeni ziyaretçi → yeni kullanıcı.',
    'İçerik/UGC ürünlerinde.',
    { status: FrameworkStatus.HYPOTHESIS, arsamNote: 'İlan = kullanıcı üretimi içerik; SEO döngüsü hipotezi kanıt bekliyor.' }),
  f(30, 'Viral Growth Strategy', 'growth-engine',
    'Davet/paylaşım/referans ile K katsayısı.', 'Viral mekanik varsa.'),
  f(31, 'Freemium Strategy', 'business-model',
    'Free → Activation → Habit → Paid → Expansion.', 'Ücretsiz katman kalıcı olduğunda.'),
  f(32, 'Land and Expand', 'growth',
    'Tek ekiple gir, hesap içinde genişle.', 'Enterprise SaaS gelirinde.'),
  f(33, 'Razor-and-Blades', 'business-model',
    'Ana ürün düşük marj, sarf/işlem geliri yüksek.', 'Cihaz/işlem modellerinde.'),
  f(34, 'Loss Leader Strategy', 'business-model',
    'Düşük/zararına ürünle müşteri kazan, sonra monetize et.', 'Sepet genişletmede.'),
  f(35, 'Premiumization', 'positioning',
    'Aynı kategoride daha premium versiyon yaratmak.', 'Yukarı taşımada.'),
  f(36, 'Luxury Strategy', 'positioning',
    'Talebi sınırla, indirim yapma, kıtlık ve miras yarat.', 'Lüks kategorilerde.'),
  f(37, 'Mass Market Strategy', 'customer-icp-jtbd',
    'En geniş kitleyi hedeflemek.', 'Parçalanmamış medya ortamında.'),
  f(38, 'Niche Strategy', 'customer-icp-jtbd',
    'Dar pazarda yüksek uzmanlaşma; net positioning, ucuz CAC.', 'Başlangıçta.',
    { status: FrameworkStatus.HYPOTHESIS, arsamNote: 'Arsa/arazi = niş odak hipotezi.' }),
  f(39, 'Long Tail Strategy', 'business-model',
    'Az sayıda bestseller yerine çok sayıda niş ürünün toplam hacmi.',
    'Pazar yerlerinde ve e-ticarette.'),
  f(40, 'Localization Strategy', 'growth',
    'Internationalization → Localization → Transcreation.', 'Yeni ülkeye girerken.'),
  f(41, 'Standardization Strategy', 'growth',
    'Tek ürün/marka/kampanya global.', 'Ölçek ekonomisi ararken.'),
  f(42, 'Glocalization', 'growth',
    'Think global, act local.', 'Global marka + yerel operasyon.'),
  f(43, 'Relationship Marketing', 'growth-engine',
    'Tek satış değil, müşteri yaşam boyu değeri.', 'Retention odağında.'),
  f(44, 'Customer Lifetime Value Strategy', 'business-model',
    'LTV / CAC üzerinden karar vermek.', 'SaaS ve pazar yerlerinde.',
    { arsamNote: 'Kaynak modelde LTV/CAC hesabı YOKTUR — birim ekonomisi girdisi eksiktir.' }),
  f(45, 'Customer Centricity', 'customer-icp-jtbd',
    'Bütün müşteriler eşit değildir; en değerli kümeye yatırım yap.', 'Segment önceliklendirmede.'),
  f(46, 'Experience Economy', 'positioning',
    'Commodity → Goods → Services → Experiences → Transformations.', 'Değer merdiveninde.'),
  f(47, 'Service-Dominant Logic', 'business-model',
    'Değer müşteriyle birlikte oluşturulur (co-creation).', 'Hizmet tasarımında.'),
  f(48, 'Permission Marketing', 'gtm',
    'Müşterinin izniyle iletişim (abonelik, liste, topluluk).', 'İzinli pazarlamada.'),
  f(49, 'Tribal Marketing', 'defensibility',
    'Kitle değil kabile: kimlik, semboller, ritüeller.', 'Marka topluluğunda.'),
  f(50, 'Community-Led Growth', 'gtm',
    'Community: acquisition + education + retention + advocacy.', 'Topluluk motorunda.'),
  f(51, 'Brand-Led Growth', 'defensibility',
    'Marka stratejik büyüme motorudur; mental availability + distinctive assets.',
    'Performance pazarlamanın karşısında.'),
  f(52, 'Mental / Physical Availability (Byron Sharp)', 'defensibility',
    'Satın alma anında akla gelmek ve bulunabilir olmak.', 'Marka büyümesinde.'),
  f(53, 'Share of Mind', 'positioning',
    'Kategoriyle özdeşleşmek (Search → Google).', 'Kategori liderliğinde.'),
  f(54, 'Share of Voice Strategy', 'gtm',
    'SOV > SOM uzun dönemde pazar payı kazanımıyla ilişkilendirilir.', 'İletişim bütçesi kurarken.'),
  f(55, 'Penetration vs Loyalty', 'growth',
    'Büyük markalar esas olarak penetrasyon artırarak büyür (tartışmalı).',
    'Büyüme kaynağını seçerken.'),
  f(56, '4P / 7P Marketing Mix', 'business-model',
    'Product, Price, Place, Promotion (+ People, Process, Physical Evidence).',
    'Operasyonel pazarlama karmasında.'),
  f(57, '4C', 'customer-icp-jtbd',
    '4P’yi müşteri perspektifinden okumak: solution, cost, convenience, communication.',
    'Müşteri gözüyle kontrol ederken.'),
  f(58, 'Value Proposition Strategy', 'positioning',
    'Jobs / Pains / Gains ↔ Products / Pain relievers / Gain creators.',
    'Değer önerisi tuvalinde (G5).'),
  f(59, 'Business Model Innovation', 'business-model',
    'Avantaj üründen değil iş modelinden gelebilir (satış → abonelik, sahiplik → erişim).',
    'Model değiştirirken.'),
  f(60, 'Pricing Strategy', 'business-model',
    'Cost-plus, competitor-based, value-based, dynamic, usage-based, bundling, good-better-best.',
    'Fiyat mimarisi kurarken.',
    {
      variants: ['Cost-plus', 'Competitor-based', 'Value-based', 'Premium', 'Penetration', 'Skimming',
        'Dynamic', 'Usage-based', 'Subscription', 'Freemium', 'Bundling', 'Good-Better-Best'],
      arsamNote:
        'Kaynak modelde fiyat parametreleri vardır (Premium abonelik 90.000 ₺/yıl, Vitrin 3.000 ₺/ay, ' +
        'Doping 500 ₺/sefer) — bunlar model varsayımıdır, doğrulanmış fiyat kabulü değildir.',
    }),
];

/**
 * Zincir değişmezleri:
 *  - Kanıtsız veya kararsız hiçbir çerçeve "karar verildi" olamaz.
 *  - Kanıtsız hiçbir çerçeve ARSAM stratejisi olarak iddia edilemez.
 */
export function frameworkViolations(list: Framework[]): string[] {
  const out: string[] = [];
  for (const fw of list) {
    if (fw.status === FrameworkStatus.DECIDED) {
      if (fw.evidenceRefs.length === 0) out.push(`${fw.name}: kanıt olmadan "karar verildi" olamaz.`);
      if (!fw.decisionId) out.push(`${fw.name}: karar kaydı (decisionId) olmadan "karar verildi" olamaz.`);
    }
    if (fw.assertedAsStrategy) {
      if (fw.evidenceRefs.length === 0)
        out.push(`${fw.name}: kanıt olmadan ARSAM stratejisi olarak iddia edilemez.`);
      if (fw.status !== FrameworkStatus.DECIDED)
        out.push(`${fw.name}: karar durumu olmadan ARSAM stratejisi olarak iddia edilemez.`);
    }
  }
  return out;
}

export function frameworksByStage(stageKey: string): Framework[] {
  return FRAMEWORKS.filter((x) => x.stageKey === stageKey);
}
