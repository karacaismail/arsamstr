import { z } from 'zod';
import { FOUNDER_TERMS } from '../data/founderTerms';
import { RecordProvenance } from '../domain/record';
import {
  TERM_STATUS_LABELS,
  TermDecisionStatus,
  type FounderTerm,
} from '../domain/founder';

/**
 * KURUCU–YÖNETİCİ ŞART KARAR OVERLAY'İ — kayıt şekli, ilk tohum ve birleştirme.
 *
 * Kanonik 16 maddelik katalog (`src/data/founderTerms.ts` → `FOUNDER_TERMS`)
 * SALT-OKUNURDUR ve `title`, `topic`, `positionText`, `source`, `year`,
 * `conditional`, `questionIds` ile `legalOrFinancial`/`requiresExpert` uzman-uyarısı
 * semantiğinin TEK sahibi olarak kalır. Bu overlay yalnızca kullanıcının MÜZAKERE
 * ve KARAR YAŞAM DÖNGÜSÜNÜ taşır: talep/alt sınır/güncel teklif, alt sınır teyidi,
 * EKLEME-YALNIZ teklif turları, kırmızı çizgi değerlendirmesi, kanıt referansları,
 * hukuk ve mali uzman görüşleri, sahip/onaylayan, karar durumu ve gerekçeleri.
 *
 * İKİNCİ KAYNAK YASAĞI: katalog İÇERİĞİ (başlık, konu, pozisyon metni, kaynak
 * künyesi, yıl/koşul, bağlı soru kimlikleri, sözlük ve kontrol listeleri) overlay
 * yüküne KOPYALANMAZ. Kopyalansaydı aynı gerçek iki yerde yaşar, katalog
 * güncellemesi kalıcı kopyayı sessizce yalanlar ve hangisinin doğru olduğu karar
 * verilemez olurdu. Kayıttaki `id` içerik kopyası DEĞİL, katalog satırına BAĞ
 * ANAHTARIDIR.
 *
 * DÜRÜSTLÜK SINIRI: bu katman YALNIZCA tarayıcı içi kalıcılığı yönetir. Sunucu
 * tarafı işlem (transaction), RBAC yetkilendirme, çok kullanıcılı eşzamanlılık,
 * kriptografik kanıt, HUKUKİ GEÇERLİLİK ya da değiştirilemez denetim kaydı
 * SAĞLAMAZ ve İDDİA ETMEZ. Kanıt referansı ve uzman kimliği kullanıcı girdisidir;
 * dış sistemde doğrulanmış bir gerçek sayılmaz.
 */

// ---------------------------------------------------------------------------
// Numaralandırmalar
// ---------------------------------------------------------------------------

/**
 * Kırmızı çizginin DEĞERLENDİRME durumu.
 *
 * Katalogdaki `redLine` bayrağı "bu madde bir kırmızı çizgi konusudur" der;
 * müzakere sırasında asıl soru o çizginin şu anda AÇIK mı, İHLAL mi edildiği,
 * yoksa kanıtla KAPATILMIŞ mı olduğudur. `NONE` dışındaki her durum maddeyi
 * kırmızı çizgi konusu olarak GÖSTERMEYİ sürdürür; kapatma rozeti düşürmez.
 */
export const RedLineState = {
  NONE: 'NONE',
  ACTIVE: 'ACTIVE',
  BREACHED: 'BREACHED',
  CLEARED: 'CLEARED',
} as const;
export type RedLineState = (typeof RedLineState)[keyof typeof RedLineState];

export const RED_LINE_STATE_LABELS: Record<RedLineState, string> = {
  NONE: 'Kırmızı çizgi yok',
  ACTIVE: 'Aktif — bağlayıcı',
  BREACHED: 'İhlal edildi',
  CLEARED: 'Kanıtla kapatıldı',
};

/** Uzman görüşünün ALINMA durumu. Yalnız `RECEIVED` bir görüşün var olduğunu söyler. */
export const ExpertOpinionStatus = {
  NOT_REQUESTED: 'NOT_REQUESTED',
  REQUESTED: 'REQUESTED',
  RECEIVED: 'RECEIVED',
} as const;
export type ExpertOpinionStatus =
  (typeof ExpertOpinionStatus)[keyof typeof ExpertOpinionStatus];

export const EXPERT_OPINION_STATUS_LABELS: Record<ExpertOpinionStatus, string> = {
  NOT_REQUESTED: 'Talep edilmedi',
  REQUESTED: 'Talep edildi',
  RECEIVED: 'Alındı',
};

/** Teklifi ORTAYA KOYAN taraf — turun kime ait olduğu geçmişte kaybolmaz. */
export const OfferParty = {
  MANAGER: 'MANAGER',
  INVESTOR: 'INVESTOR',
} as const;
export type OfferParty = (typeof OfferParty)[keyof typeof OfferParty];

export const OFFER_PARTY_LABELS: Record<OfferParty, string> = {
  MANAGER: 'Yönetici',
  INVESTOR: 'Patron / Yatırımcı',
};

// ---------------------------------------------------------------------------
// Kayıt şekli
// ---------------------------------------------------------------------------

/**
 * Tek bir teklif turu. Geçmiş EKLEME-YALNIZDIR: `round` numarası ve `at` damgası
 * uygulama tarafından atanır, girdi yüzeyinden gelmez.
 */
export interface FounderOfferRound {
  /** 1'den başlayan sıra; yeni tur her zaman önceki en büyük + 1'dir. */
  round: number;
  offer: string;
  proposedBy: OfferParty;
  at: string;
  evidenceRefs: string[];
  note: string | null;
}

export interface FounderExpertOpinion {
  status: ExpertOpinionStatus;
  /** Görüşü veren uzmanın kimliği — kullanıcı girdisidir, doğrulanmış değildir. */
  reviewer: string | null;
  evidenceRef: string | null;
  note: string | null;
}

export interface FounderTermDecisionRecord {
  /** Kanonik şart kimliği (`ft_*`) — bağ anahtarı, içerik kopyası değil. */
  id: string;
  requestedValue: string;
  minimumValue: string;
  currentOffer: string;
  /** Alt sınırın karşılandığına dair KULLANICI TEYİDİ; türetilmez. */
  minimumSatisfied: boolean;
  offerRounds: FounderOfferRound[];
  redLineState: RedLineState;
  redLineRationale: string | null;
  evidenceRefs: string[];
  legalOpinion: FounderExpertOpinion;
  financialOpinion: FounderExpertOpinion;
  owner: string;
  approver: string;
  decisionStatus: TermDecisionStatus;
  rejectionRationale: string | null;
  decisionRationale: string | null;
  reopenRationale: string | null;
  provenance: RecordProvenance;
  createdAt: string;
  updatedAt: string;
}

/** Yeni teklif turu girdisi — numara ve zaman damgası uygulama tarafından atanır. */
export interface FounderOfferRoundInput {
  offer: string;
  proposedBy: OfferParty;
  evidenceRefs: string[];
  note: string | null;
}

/**
 * Form ve servis yüzeyinin paylaştığı kullanıcı girdisi.
 *
 * DİKKAT: `offerRounds` BİLEREK YOKTUR. Girdi mevcut turları taşısaydı, bir
 * gönderim geçmişi yeniden yazabilir, silebilir ya da yeniden numaralandırabilirdi;
 * "ekleme-yalnız" bir sözleşme yalnız UI nezaketine kalırdı. Geçmişe tek erişim
 * `newRound` üzerinden EKLEMEDİR.
 */
export interface FounderTermDecisionInput {
  termId: string;
  requestedValue: string;
  minimumValue: string;
  currentOffer: string;
  minimumSatisfied: boolean;
  newRound: FounderOfferRoundInput | null;
  redLineState: RedLineState;
  redLineRationale: string | null;
  evidenceRefs: string[];
  legalOpinion: FounderExpertOpinion;
  financialOpinion: FounderExpertOpinion;
  owner: string;
  approver: string;
  decisionStatus: TermDecisionStatus;
  rejectionRationale: string | null;
  decisionRationale: string | null;
  reopenRationale: string | null;
}

// ---------------------------------------------------------------------------
// Kanonik kimlik evreni — katalogdan TÜRETİLİR (kopyalanmaz)
// ---------------------------------------------------------------------------

export const FOUNDER_TERM_BY_ID: ReadonlyMap<string, FounderTerm> = new Map(
  FOUNDER_TERMS.map((t) => [t.id, t]),
);

const CANONICAL_TERM_IDS: ReadonlySet<string> = new Set(FOUNDER_TERMS.map((t) => t.id));

// ---------------------------------------------------------------------------
// Şemalar
// ---------------------------------------------------------------------------

const offerRoundShape = z
  .object({
    round: z.number().int().min(1, 'Teklif turu numarası 1 ve üzeri olmalıdır'),
    offer: z.string(),
    proposedBy: z.nativeEnum(OfferParty),
    at: z.string().min(1, 'Teklif turu zaman damgası boş bırakılamaz'),
    evidenceRefs: z.array(z.string()),
    note: z.string().nullable(),
  })
  .strict();

const expertOpinionShape = z
  .object({
    status: z.nativeEnum(ExpertOpinionStatus),
    reviewer: z.string().nullable(),
    evidenceRef: z.string().nullable(),
    note: z.string().nullable(),
  })
  .strict();

/**
 * YAPISAL şema — İÇ (dışa açılmaz).
 *
 * İş kuralları (mutabakat önkoşulları, geçiş yasallığı, ret/yeniden açma gerekçesi,
 * kırmızı çizgi kapatma kuralı) burada bilerek ZORUNLU KILINMAZ: bunlar depo yazma
 * yolunda Türkçe alan bazlı hatayla reddedilir. Kuralı kalıcılık şemasına koymak,
 * dışarıdan gelmiş ihlalli ama yapısal olarak sağlam bir yükü "bozuk" ilan edip TÜM
 * uygulamayı kapatırdı; oysa böyle bir kayıt okunabilir kalmalı ve ihlali model
 * kontrolünde GÖRÜNÜR olmalıdır.
 *
 * KİMLİK ise iş kuralı DEĞİL, kaydın var olma koşuludur: `id` katalogdaki şarta BAĞ
 * ANAHTARIDIR. Karşılığı olmayan bir kimlik hiçbir maddenin kararı değildir — hangi
 * satıra ait olduğu belirlenemez, ihlal olarak bile raporlanamaz.
 *
 * Turların İÇ TUTARLILIĞI (1..n, tekrarsız, artan) da yapısaldır: numarası
 * belirsiz bir geçmiş "kısmen doğru" değildir, hangi turun hangi sırada geldiği
 * kanıtlanamaz.
 */
const founderTermDecisionStructuralSchema = z
  .object({
    id: z
      .string()
      .min(1, 'Şart kimliği boş bırakılamaz')
      .refine((id) => CANONICAL_TERM_IDS.has(id), {
        message: 'Şart kimliği kanonik katalogda bulunamadı',
      }),
    requestedValue: z.string(),
    minimumValue: z.string(),
    currentOffer: z.string(),
    minimumSatisfied: z.boolean(),
    offerRounds: z.array(offerRoundShape),
    redLineState: z.nativeEnum(RedLineState),
    redLineRationale: z.string().nullable(),
    evidenceRefs: z.array(z.string()),
    legalOpinion: expertOpinionShape,
    financialOpinion: expertOpinionShape,
    owner: z.string(),
    approver: z.string(),
    decisionStatus: z.nativeEnum(TermDecisionStatus),
    rejectionRationale: z.string().nullable(),
    decisionRationale: z.string().nullable(),
    reopenRationale: z.string().nullable(),
    provenance: z.nativeEnum(RecordProvenance),
    createdAt: z.string().min(1),
    updatedAt: z.string().min(1),
  })
  .strict()
  .superRefine((record, ctx) => {
    const expected = record.offerRounds.map((_r, i) => i + 1);
    const observed = record.offerRounds.map((r) => r.round);
    if (expected.join(',') !== observed.join(',')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['offerRounds'],
        message:
          `Teklif turu numaraları 1'den başlayarak kesintisiz artmalıdır; ` +
          `beklenen [${expected.join(', ')}], bulunan [${observed.join(', ')}].`,
      });
    }
  });

/**
 * KOLEKSİYON şeması — kimlik evreni sözleşmesi.
 *
 * Overlay, kanonik katalogla BİREBİR örtüşen bir karar evrenidir: tam 16 kayıt,
 * 16 benzersiz kimlik ve kimlik kümesi katalogla aynı. Tek tek alanları geçerli
 * olsa bile eksik, aynı kimliği iki kez taşıyan ya da katalog dışı kimlik içeren
 * bir yük kabul edilmez: eksik/uyumsuz overlay'i kullanıcının gerçek kararıymış
 * gibi göstermek olurdu.
 *
 * Kapı fail-closed'dır: yük reddedilir, ham bayt'lar depo katmanında korunur ve
 * hazırlık `corrupt-payload` olarak engellenir. Sessiz onarım (eksiği tohumla
 * tamamlamak, fazlayı düşürmek) YAPILMAZ — kullanıcının bayt'ları kanoniktir.
 */
export const founderTermDecisionArraySchema: z.ZodType<FounderTermDecisionRecord[]> = z
  .array(founderTermDecisionStructuralSchema)
  .superRefine((records, ctx) => {
    if (records.length !== CANONICAL_TERM_IDS.size) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          `Kurucu şart karar overlay'i kanonik katalogdaki ${CANONICAL_TERM_IDS.size} maddenin ` +
          `tamamını taşımalıdır; ${records.length} kayıt bulundu.`,
      });
    }

    const seen = new Set<string>();
    const duplicated = new Set<string>();
    for (const record of records) {
      if (seen.has(record.id)) duplicated.add(record.id);
      seen.add(record.id);
    }
    if (duplicated.size > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Aynı şart kimliği birden çok karar kaydı taşıyor: ${[...duplicated].join(', ')}`,
      });
    }

    const missing = [...CANONICAL_TERM_IDS].filter((id) => !seen.has(id));
    if (missing.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Kanonik şart kimlikleri karar overlay'inde eksik: ${missing.join(', ')}`,
      });
    }
  });

/**
 * TEKİL KAYIT yüzeyi — kalıcılık katmanına öğe/kurtarma (salvage) şeması olarak
 * verilir ve BİLEREK fail-closed'dır.
 *
 * NEDEN: kimlik bütünlüğü BÖLÜNEMEZ bir koleksiyon özelliğidir. Bir şart karar
 * kaydının eksik mi, kopya mı, yoksa yerinde mi olduğu YALNIZ koleksiyon
 * bağlamında kanıtlanabilir; kaydın kendisine bakarak bu soru cevaplanamaz —
 * eksik bir yükte kalan kayıtların her biri, tam ve geçerli bir yüktekiyle
 * birebir aynıdır.
 *
 * Tekil kayıt "kendi başına kurtarılabilir" SAYILSAYDI, genel depo yolu koleksiyon
 * şemasının reddini atlardı: kalıcılık katmanı bir yükü, koleksiyon kapısı onu
 * reddetmiş olsa bile "her kayıt tek tek geçerli" gerekçesiyle yeniden güvenilir
 * ilan ederdi. Bu ret KÜRESEL ya da DEĞİŞKEN bir doğrulama durumuna değil,
 * şemanın kendi sabit tanımına dayanır.
 */
export const founderTermDecisionRecordSchema: z.ZodType<FounderTermDecisionRecord> =
  founderTermDecisionStructuralSchema.superRefine((_record, ctx) => {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        'Tekil kurucu şart karar kaydı kendi başına kurtarılamaz: eksik veya kopya ' +
        "kimlik yalnız tam karar overlay'i bağlamında kanıtlanabilir. Kayıt, kanonik " +
        '16 kimlikli koleksiyonun parçası olarak doğrulanmalıdır.',
    });
  });

// ---------------------------------------------------------------------------
// Tohum
// ---------------------------------------------------------------------------

/**
 * Tohum zaman damgası SABİTTİR: ilk açılışta yazılan bayt'lar her kurulumda
 * aynıdır ve kalıcı katman incelenebilir kalır. Kullanıcı kararı damgayı gerçek
 * zamanla günceller.
 */
export const FOUNDER_TERM_DECISION_SEED_STAMP = '2026-08-10T00:00:00.000Z';

const emptyOpinion = (): FounderExpertOpinion => ({
  status: ExpertOpinionStatus.NOT_REQUESTED,
  reviewer: null,
  evidenceRef: null,
  note: null,
});

/**
 * İlk açılış tohumu — MEKANİK ve NÖTR projeksiyon. Katalogdaki MÜZAKERE alanları
 * (ve yalnız onlar) zarfa sarılır: 16 kayıt, katalog sırasında, içerik alanı yok.
 *
 * Nötrlük şu demektir: tohum hiçbir müzakere iddiası ÜRETMEZ. Teklif turu yoktur,
 * güncel teklif boştur, alt sınır teyidi verilmemiştir ve uzman görüşü talep
 * edilmemiştir. Birleşik satırlar tohum durumunda statik sayfayla SEMANTİK olarak
 * ayırt edilemez.
 */
export function seedFounderTermDecisions(): FounderTermDecisionRecord[] {
  return FOUNDER_TERMS.map((t) => ({
    id: t.id,
    requestedValue: t.requestedValue,
    minimumValue: t.fallback ?? '',
    currentOffer: '',
    minimumSatisfied: false,
    offerRounds: [],
    redLineState: t.redLine ? RedLineState.ACTIVE : RedLineState.NONE,
    redLineRationale: null,
    evidenceRefs: t.evidenceRef ? [t.evidenceRef] : [],
    legalOpinion: emptyOpinion(),
    financialOpinion: emptyOpinion(),
    owner: t.owner,
    approver: t.approver,
    decisionStatus: t.decisionStatus,
    rejectionRationale: null,
    decisionRationale: null,
    reopenRationale: null,
    provenance: RecordProvenance.SEED,
    createdAt: FOUNDER_TERM_DECISION_SEED_STAMP,
    updatedAt: FOUNDER_TERM_DECISION_SEED_STAMP,
  }));
}

// ---------------------------------------------------------------------------
// Birleşik (effective) şart
// ---------------------------------------------------------------------------

/**
 * Birleşik satır: katalog içeriği + kullanıcı müzakeresi. Ekran, KPI/filtre/tablo/
 * detay ve model kontrolleri BU listeyi okur — statik katalogu değil.
 *
 * `fallback`/`evidenceRef` katalog alanları burada YER ALMAZ: karşılıkları
 * `minimumValue` ve `evidenceRefs`'tir. İki adın aynı anda yaşaması, hangisinin
 * güncel olduğu belirsiz bir ikinci kaynak yaratırdı.
 */
export interface EffectiveFounderTerm
  extends Omit<
    FounderTerm,
    'requestedValue' | 'fallback' | 'redLine' | 'owner' | 'approver' | 'evidenceRef' | 'decisionStatus'
  > {
  requestedValue: string;
  minimumValue: string;
  currentOffer: string;
  minimumSatisfied: boolean;
  offerRounds: FounderOfferRound[];
  /** Maddenin kırmızı çizgi KONUSU olup olmadığı — durumdan TÜRETİLİR. */
  redLine: boolean;
  redLineState: RedLineState;
  redLineRationale: string | null;
  evidenceRefs: string[];
  legalOpinion: FounderExpertOpinion;
  financialOpinion: FounderExpertOpinion;
  owner: string;
  approver: string;
  decisionStatus: TermDecisionStatus;
  rejectionRationale: string | null;
  decisionRationale: string | null;
  reopenRationale: string | null;
  decisionProvenance: RecordProvenance;
  decisionUpdatedAt: string;
}

const copyRound = (r: FounderOfferRound): FounderOfferRound => ({
  ...r,
  evidenceRefs: [...r.evidenceRefs],
});

/**
 * Katalog satırı + overlay kaydı → birleşik satır.
 *
 * Overlay okunamıyor/yoksa katalog müzakere alanları OLDUĞU GİBİ kullanılır ve
 * satır TOHUM kaynaklı işaretlenir — kullanıcı kararı gibi sunulmaz.
 */
export function mergeFounderTermDecision(
  term: FounderTerm,
  decision: FounderTermDecisionRecord | undefined,
): EffectiveFounderTerm {
  const {
    requestedValue: _rv,
    fallback,
    redLine,
    owner,
    approver,
    evidenceRef,
    decisionStatus,
    ...catalog
  } = term;

  if (!decision) {
    return {
      ...catalog,
      requestedValue: term.requestedValue,
      minimumValue: fallback ?? '',
      currentOffer: '',
      minimumSatisfied: false,
      offerRounds: [],
      redLine,
      redLineState: redLine ? RedLineState.ACTIVE : RedLineState.NONE,
      redLineRationale: null,
      evidenceRefs: evidenceRef ? [evidenceRef] : [],
      legalOpinion: emptyOpinion(),
      financialOpinion: emptyOpinion(),
      owner,
      approver,
      decisionStatus,
      rejectionRationale: null,
      decisionRationale: null,
      reopenRationale: null,
      decisionProvenance: RecordProvenance.SEED,
      decisionUpdatedAt: FOUNDER_TERM_DECISION_SEED_STAMP,
    };
  }

  return {
    ...catalog,
    requestedValue: decision.requestedValue,
    minimumValue: decision.minimumValue,
    currentOffer: decision.currentOffer,
    minimumSatisfied: decision.minimumSatisfied,
    offerRounds: decision.offerRounds.map(copyRound),
    redLine: decision.redLineState !== RedLineState.NONE,
    redLineState: decision.redLineState,
    redLineRationale: decision.redLineRationale,
    evidenceRefs: [...decision.evidenceRefs],
    legalOpinion: { ...decision.legalOpinion },
    financialOpinion: { ...decision.financialOpinion },
    owner: decision.owner,
    approver: decision.approver,
    decisionStatus: decision.decisionStatus,
    rejectionRationale: decision.rejectionRationale,
    decisionRationale: decision.decisionRationale,
    reopenRationale: decision.reopenRationale,
    decisionProvenance: decision.provenance,
    decisionUpdatedAt: decision.updatedAt,
  };
}

/**
 * Birleşik satırdan TAM karar girdisi. Form ve çağıranlar mevcut CANLI kararı bu
 * yüzeyden alır ve yalnız değiştirmek istedikleri alanı düzenler; kısmi yama
 * yoktur, çünkü hangi alanın gönderilmediği belirsiz kalırdı.
 *
 * `newRound` HER ZAMAN `null` döner: geçmiş okunabilir ama girdiyle yeniden
 * yazılamaz; tur eklemek çağıranın AÇIK bir eylemidir.
 */
export function founderTermDecisionInputOf(
  term: EffectiveFounderTerm,
): FounderTermDecisionInput {
  return {
    termId: term.id,
    requestedValue: term.requestedValue,
    minimumValue: term.minimumValue,
    currentOffer: term.currentOffer,
    minimumSatisfied: term.minimumSatisfied,
    newRound: null,
    redLineState: term.redLineState,
    redLineRationale: term.redLineRationale,
    evidenceRefs: [...term.evidenceRefs],
    legalOpinion: { ...term.legalOpinion },
    financialOpinion: { ...term.financialOpinion },
    owner: term.owner,
    approver: term.approver,
    decisionStatus: term.decisionStatus,
    rejectionRationale: term.rejectionRationale,
    decisionRationale: term.decisionRationale,
    reopenRationale: term.reopenRationale,
  };
}

// ---------------------------------------------------------------------------
// İhlal projeksiyonu — dışarıdan sızmış/eski kayıtlar GÖRÜNÜR kalır
// ---------------------------------------------------------------------------

const blank = (v: string | null): boolean => (v ?? '').trim() === '';

const opinionComplete = (o: FounderExpertOpinion): boolean =>
  o.status === ExpertOpinionStatus.RECEIVED && !blank(o.reviewer) && !blank(o.evidenceRef);

const anyEvidence = (t: EffectiveFounderTerm): boolean =>
  t.evidenceRefs.some((r) => !blank(r)) ||
  t.offerRounds.some((r) => r.evidenceRefs.some((e) => !blank(e)));

/**
 * CANLI birleşik listeden türeyen müzakere ihlalleri.
 *
 * Bu fonksiyon depo yazma yolundaki kuralın AYNASI değil, TAMAMLAYICISIDIR: yazma
 * yolu yeni ihlalleri engeller, bu projeksiyon ise dışarıdan sızmış ya da kural
 * devreye girmeden önce yazılmış kayıtları GÖRÜNÜR kılar. Yapısal olarak sağlam
 * ama iş kuralına aykırı bir kayıt "bozuk" ilan edilip gizlenmez; ekranda ihlal
 * olarak sayılır.
 */
export function founderNegotiationViolations(terms: EffectiveFounderTerm[]): string[] {
  const out: string[] = [];
  for (const t of terms) {
    const name = `${t.id} (${t.title})`;

    if (t.decisionStatus === TermDecisionStatus.AGREED) {
      const missing: string[] = [];
      if (t.offerRounds.length === 0) missing.push('teklif turu yok');
      else if (t.offerRounds[t.offerRounds.length - 1].offer !== t.currentOffer) {
        missing.push('güncel teklif son turla uyuşmuyor');
      }
      if (blank(t.requestedValue)) missing.push('talep pozisyonu boş');
      if (blank(t.minimumValue)) missing.push('alt sınır boş');
      if (blank(t.currentOffer)) missing.push('güncel teklif boş');
      if (!t.minimumSatisfied) missing.push('alt sınır teyidi yok');
      if (!anyEvidence(t)) missing.push('kanıt referansı yok');
      if (!opinionComplete(t.legalOpinion)) missing.push('hukuk görüşü eksik');
      if (!opinionComplete(t.financialOpinion)) missing.push('mali görüş eksik');
      if (blank(t.owner)) missing.push('sahip yok');
      if (blank(t.approver)) missing.push('onaylayan yok');
      if (blank(t.decisionRationale)) missing.push('karar gerekçesi yok');
      if (missing.length > 0) {
        out.push(`${name}: MUTABIK ama mutabakat önkoşulları eksik — ${missing.join(', ')}`);
      }
    }

    if (t.decisionStatus === TermDecisionStatus.REJECTED && blank(t.rejectionRationale)) {
      out.push(`${name}: ${TERM_STATUS_LABELS.REJECTED} ama ret gerekçesi yok`);
    }

    if (t.redLineState === RedLineState.BREACHED) {
      out.push(
        `${name}: kırmızı çizgi İHLAL edilmiş${
          blank(t.redLineRationale) ? ' ve gerekçe yazılmamış' : ''
        }`,
      );
      if (t.decisionStatus === TermDecisionStatus.AGREED) {
        out.push(`${name}: kırmızı çizgi ihlali MUTABIK olarak kaydedilmiş`);
      }
    }
    if (t.redLineState === RedLineState.CLEARED && blank(t.redLineRationale)) {
      out.push(`${name}: kırmızı çizgi gerekçesiz kapatılmış`);
    }

    // Uzman görüşü gerektiren maddede müzakere ilerlemişken görüş boşluğu.
    const advanced =
      t.decisionStatus === TermDecisionStatus.NEGOTIATING ||
      t.decisionStatus === TermDecisionStatus.AGREED;
    if (t.requiresExpert && advanced) {
      if (t.legalOpinion.status !== ExpertOpinionStatus.RECEIVED) {
        out.push(`${name}: hukuk görüşü alınmadan müzakere ilerletilmiş`);
      }
      if (t.financialOpinion.status !== ExpertOpinionStatus.RECEIVED) {
        out.push(`${name}: mali görüş alınmadan müzakere ilerletilmiş`);
      }
    }
  }
  return out;
}

/** Model kontrolü ve KPI'ların paylaştığı CANLI sayaçlar. */
export interface FounderNegotiationCounts {
  total: number;
  agreed: number;
  rejected: number;
  negotiating: number;
  openQuestions: number;
  redLineTopics: number;
  redLineBreaches: number;
  expertGaps: number;
  evidenceGaps: number;
}

export function founderNegotiationCounts(
  terms: EffectiveFounderTerm[],
): FounderNegotiationCounts {
  return {
    total: terms.length,
    agreed: terms.filter((t) => t.decisionStatus === TermDecisionStatus.AGREED).length,
    rejected: terms.filter((t) => t.decisionStatus === TermDecisionStatus.REJECTED).length,
    negotiating: terms.filter((t) => t.decisionStatus === TermDecisionStatus.NEGOTIATING).length,
    openQuestions: terms.filter((t) => t.decisionStatus === TermDecisionStatus.OPEN_QUESTION)
      .length,
    redLineTopics: terms.filter((t) => t.redLine).length,
    redLineBreaches: terms.filter((t) => t.redLineState === RedLineState.BREACHED).length,
    expertGaps: terms.filter(
      (t) => !opinionComplete(t.legalOpinion) || !opinionComplete(t.financialOpinion),
    ).length,
    evidenceGaps: terms.filter((t) => !anyEvidence(t)).length,
  };
}
