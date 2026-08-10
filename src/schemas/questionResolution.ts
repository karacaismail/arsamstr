import { z } from 'zod';
import { RecordProvenance } from '../domain/record';
import {
  ANSWER_TYPE_LABELS,
  AnswerType,
  REVIEW_STATUS_LABELS,
  ReviewStatus,
  type EnterpriseQuestion,
} from '../domain/questions';

/**
 * KURUMSAL SORU ÇÖZÜM OVERLAY'İ — kayıt şekli, ilk tohum ve birleştirme.
 *
 * Kurumsal soru KAYDI (`arsam.governanceRecords.v1` içindeki `QUESTION` türü)
 * sorunun İÇERİĞİNİN tek sahibidir: kategori, soru metni, sahip, hesap veren,
 * onaylayan, cevap tipi, kanıt gereksinimi, karar etkisi, son tarih, kaynak
 * künyesi, hukuki/mali işareti ve kapı kodu orada yaşar ve oradan düzenlenir.
 *
 * Bu overlay yalnızca ÇÖZÜM YAŞAM DÖNGÜSÜNÜ taşır: EKLEME-YALNIZ cevap
 * gönderimleri, EKLEME-YALNIZ inceleme/karar geçmişi, kanıt referansları,
 * inceleyen kimliği, çözüm durumu ile kabul ve yeniden açma gerekçeleri.
 *
 * İKİNCİ KAYNAK YASAĞI: soru İÇERİĞİ overlay yüküne KOPYALANMAZ. Kopyalansaydı
 * aynı gerçek iki yerde yaşar, CRUD ekranından yapılan bir soru güncellemesi
 * kalıcı kopyayı sessizce yalanlar ve hangisinin doğru olduğu karar verilemez
 * olurdu. Kayıttaki `id` içerik kopyası DEĞİL, soru kaydına BAĞ ANAHTARIDIR.
 *
 * W6'DAN AYRILAN NOKTA — KİMLİK EVRENİ DİNAMİKTİR. Kurucu şart katalogu 16
 * satırlık salt-okunur bir modüldür; kurumsal soru kayıtları ise kullanıcının
 * oluşturup silebildiği CANLI bir koleksiyondur. Bu yüzden koleksiyon şeması
 * "tam olarak N kayıt / kimlik kümesi katalogla aynı" sözleşmesi KURAMAZ:
 * kurallı bir soru silme işlemi, geride kalan overlay kaydını "bozuk yük" ilan
 * edip TÜM uygulamayı kapatırdı. Kimlik bütünlüğü şu üç kapıya bölünür:
 *   · yapısal bozukluk ve KOPYA kimlik → burada, fail-closed,
 *   · canlı soru kaydı olmayan kimliğe YAZMA → depo yazma yolunda, fail-closed,
 *   · yetim (sorusu silinmiş) overlay kaydı → SESSİZCE SİLİNMEZ; ihlal olarak
 *     GÖRÜNÜR kalır (bkz. `questionResolutionViolations`).
 *
 * DÜRÜSTLÜK SINIRI: bu katman YALNIZCA tarayıcı içi kalıcılığı yönetir. Sunucu
 * tarafı işlem (transaction), RBAC yetkilendirme, çok kullanıcılı eşzamanlılık,
 * kriptografik kanıt ya da değiştirilemez denetim kaydı SAĞLAMAZ ve İDDİA ETMEZ.
 * Kanıt referansı, cevaplayan ve inceleyen kimliği kullanıcı girdisidir; dış
 * sistemde doğrulanmış bir gerçek sayılmaz.
 */

// ---------------------------------------------------------------------------
// Kayıt şekli
// ---------------------------------------------------------------------------

/**
 * Tek bir cevap gönderimi. Geçmiş EKLEME-YALNIZDIR: `seq` sırası ve `at`
 * damgası uygulama tarafından atanır, girdi yüzeyinden gelmez.
 *
 * `answerType` gönderim anındaki cevap tipini DONDURUR. Soru kaydının cevap
 * tipi sonradan değiştirilirse, eski gönderimin hangi sözleşmeye göre
 * doğrulandığı kaybolmaz — aksi hâlde geçmiş bir cevap, hiç uygulanmamış bir
 * kurala göre doğrulanmış gibi görünürdü.
 */
export interface QuestionAnswerSubmission {
  /** 1'den başlayan kesintisiz sıra. */
  seq: number;
  answer: string;
  answerType: AnswerType;
  /** Cevabı veren — kullanıcı girdisidir, doğrulanmış kimlik değildir. */
  answeredBy: string;
  at: string;
  evidenceRefs: string[];
  note: string | null;
}

/** Tek bir durum geçişi. Yalnız GERÇEK geçişler yazılır; aynı-durum güncellemesi geçmişe girmez. */
export interface QuestionReviewEvent {
  seq: number;
  from: ReviewStatus;
  to: ReviewStatus;
  at: string;
  /** Geçişi yapan — kullanıcı girdisidir, doğrulanmış kimlik değildir. */
  actor: string;
  rationale: string | null;
  note: string | null;
}

export interface QuestionResolutionRecord {
  /** Kurumsal soru kaydının kimliği — bağ anahtarı, içerik kopyası değil. */
  id: string;
  resolutionStatus: ReviewStatus;
  answerSubmissions: QuestionAnswerSubmission[];
  reviewEvents: QuestionReviewEvent[];
  evidenceRefs: string[];
  reviewer: string;
  acceptanceRationale: string | null;
  reopenRationale: string | null;
  provenance: RecordProvenance;
  createdAt: string;
  updatedAt: string;
}

/** Yeni cevap gönderimi girdisi — sıra ve zaman damgası uygulama tarafından atanır. */
export interface QuestionAnswerSubmissionInput {
  answer: string;
  answeredBy: string;
  evidenceRefs: string[];
  note: string | null;
}

/**
 * Form ve servis yüzeyinin paylaştığı kullanıcı girdisi.
 *
 * DİKKAT: `answerSubmissions` ve `reviewEvents` BİLEREK YOKTUR. Girdi mevcut
 * geçmişi taşısaydı, bir gönderim onu yeniden yazabilir, silebilir ya da
 * yeniden numaralandırabilirdi; "ekleme-yalnız" bir sözleşme yalnız UI
 * nezaketine kalırdı. Geçmişe tek erişim `newSubmission` üzerinden EKLEMEDİR;
 * inceleme geçmişi ise yalnız GERÇEK bir durum geçişiyle uzar.
 */
export interface QuestionResolutionInput {
  questionId: string;
  newSubmission: QuestionAnswerSubmissionInput | null;
  evidenceRefs: string[];
  reviewer: string;
  resolutionStatus: ReviewStatus;
  /** Durum DEĞİŞTİĞİNDE zorunlu: geçişi kimin yaptığı geçmişte kaybolmaz. */
  transitionActor: string;
  transitionNote: string | null;
  acceptanceRationale: string | null;
  reopenRationale: string | null;
}

// ---------------------------------------------------------------------------
// Şemalar
// ---------------------------------------------------------------------------

const submissionShape = z
  .object({
    seq: z.number().int().min(1, 'Cevap gönderimi sırası 1 ve üzeri olmalıdır'),
    answer: z.string(),
    answerType: z.nativeEnum(AnswerType),
    answeredBy: z.string(),
    at: z.string().min(1, 'Cevap gönderimi zaman damgası boş bırakılamaz'),
    evidenceRefs: z.array(z.string()),
    note: z.string().nullable(),
  })
  .strict();

const reviewEventShape = z
  .object({
    seq: z.number().int().min(1, 'İnceleme olayı sırası 1 ve üzeri olmalıdır'),
    from: z.nativeEnum(ReviewStatus),
    to: z.nativeEnum(ReviewStatus),
    at: z.string().min(1, 'İnceleme olayı zaman damgası boş bırakılamaz'),
    actor: z.string(),
    rationale: z.string().nullable(),
    note: z.string().nullable(),
  })
  .strict();

/** 1..n, tekrarsız ve artan sıra denetimi — iki geçmiş de aynı sözleşmeyi taşır. */
function checkSequence(
  observed: number[],
  path: string,
  label: string,
  ctx: z.RefinementCtx,
): void {
  const expected = observed.map((_v, i) => i + 1);
  if (expected.join(',') !== observed.join(',')) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [path],
      message:
        `${label} sıra numaraları 1'den başlayarak kesintisiz artmalıdır; ` +
        `beklenen [${expected.join(', ')}], bulunan [${observed.join(', ')}].`,
    });
  }
}

/**
 * YAPISAL şema — İÇ (dışa açılmaz).
 *
 * İş kuralları (geçiş yasallığı, kabul önkoşulları, gerekçe ve kanıt
 * zorunlulukları) burada bilerek ZORUNLU KILINMAZ: bunlar depo yazma yolunda
 * Türkçe alan bazlı hatayla reddedilir. Kuralı kalıcılık şemasına koymak,
 * dışarıdan gelmiş ihlalli ama yapısal olarak sağlam bir yükü "bozuk" ilan edip
 * TÜM uygulamayı kapatırdı; oysa böyle bir kayıt okunabilir kalmalı ve ihlali
 * model kontrolünde GÖRÜNÜR olmalıdır.
 *
 * Geçmişlerin İÇ TUTARLILIĞI (1..n, tekrarsız, artan) ise yapısaldır: sırası
 * belirsiz bir geçmiş "kısmen doğru" değildir — hangi cevabın hangi sırada
 * verildiği kanıtlanamaz.
 */
const questionResolutionStructuralSchema = z
  .object({
    id: z.string().min(1, 'Soru kimliği boş bırakılamaz'),
    resolutionStatus: z.nativeEnum(ReviewStatus),
    answerSubmissions: z.array(submissionShape),
    reviewEvents: z.array(reviewEventShape),
    evidenceRefs: z.array(z.string()),
    reviewer: z.string(),
    acceptanceRationale: z.string().nullable(),
    reopenRationale: z.string().nullable(),
    provenance: z.nativeEnum(RecordProvenance),
    createdAt: z.string().min(1),
    updatedAt: z.string().min(1),
  })
  .strict()
  .superRefine((record, ctx) => {
    checkSequence(
      record.answerSubmissions.map((s) => s.seq),
      'answerSubmissions',
      'Cevap gönderimi',
      ctx,
    );
    checkSequence(
      record.reviewEvents.map((e) => e.seq),
      'reviewEvents',
      'İnceleme olayı',
      ctx,
    );
  });

/**
 * KOLEKSİYON şeması — kimlik TEKİLLİĞİ sözleşmesi.
 *
 * Kimlik evreni dinamik olduğu için burada üyelik (her kaydın canlı bir soruya
 * karşılık gelmesi) ARANMAZ; aranırsa kurallı bir soru silme işlemi tüm
 * uygulamayı kapatırdı. Aranan tek şey TEKİLLİKTİR: aynı soru kimliği iki kez
 * çözüm taşıyorsa hangisinin kullanıcının kararı olduğu belirlenemez ve
 * birleştirme sessizce birini seçerdi.
 *
 * Kapı fail-closed'dır: yük reddedilir, ham bayt'lar depo katmanında korunur ve
 * hazırlık `corrupt-payload` olarak engellenir. Sessiz onarım (kopyayı düşürmek,
 * eksiği tohumla tamamlamak) YAPILMAZ — kullanıcının bayt'ları kanoniktir.
 */
export const questionResolutionArraySchema: z.ZodType<QuestionResolutionRecord[]> = z
  .array(questionResolutionStructuralSchema)
  .superRefine((records, ctx) => {
    const seen = new Set<string>();
    const duplicated = new Set<string>();
    for (const record of records) {
      if (seen.has(record.id)) duplicated.add(record.id);
      seen.add(record.id);
    }
    if (duplicated.size > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Aynı soru kimliği birden çok çözüm kaydı taşıyor: ${[...duplicated].join(', ')}`,
      });
    }
  });

/**
 * TEKİL KAYIT yüzeyi — kalıcılık katmanına öğe/kurtarma (salvage) şeması olarak
 * verilir ve BİLEREK fail-closed'dır.
 *
 * NEDEN: kimlik TEKİLLİĞİ bölünemez bir koleksiyon özelliğidir. Bir çözüm
 * kaydının kopya olup olmadığı YALNIZ koleksiyon bağlamında kanıtlanabilir;
 * kaydın kendisine bakarak bu soru cevaplanamaz — kopyalı bir yükteki her kayıt,
 * tekil ve geçerli bir yüktekiyle birebir aynıdır.
 *
 * Tekil kayıt "kendi başına kurtarılabilir" SAYILSAYDI, genel depo yolu
 * koleksiyon şemasının reddini atlardı: kalıcılık katmanı bir yükü, koleksiyon
 * kapısı onu reddetmiş olsa bile "her kayıt tek tek geçerli" gerekçesiyle
 * yeniden güvenilir ilan ederdi. Bu ret KÜRESEL ya da DEĞİŞKEN bir doğrulama
 * durumuna değil, şemanın kendi sabit tanımına dayanır.
 */
export const questionResolutionRecordSchema: z.ZodType<QuestionResolutionRecord> =
  questionResolutionStructuralSchema.superRefine((_record, ctx) => {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        'Tekil soru çözüm kaydı kendi başına kurtarılamaz: kopya kimlik yalnız tam ' +
        "çözüm overlay'i bağlamında kanıtlanabilir. Kayıt, kimlikleri tekil olan " +
        'koleksiyonun parçası olarak doğrulanmalıdır.',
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
export const QUESTION_RESOLUTION_SEED_STAMP = '2026-08-10T00:00:00.000Z';

/**
 * İlk açılış tohumu — MEKANİK ve NÖTR projeksiyon: canlı soru kimlik evreni,
 * kayıt sırası korunarak boş bir çözüm zarfına sarılır.
 *
 * Nötrlük şu demektir: tohum hiçbir çözüm iddiası ÜRETMEZ. Soru kaydının kendi
 * `reviewStatus` alanı tohuma TAŞINMAZ — taşınsaydı, hiçbir cevap gönderimi ve
 * kanıtı olmayan bir kayıt daha ilk açılışta "cevaplandı" ya da "kabul edildi"
 * diye görünür, panel desteklenmemiş bir iddiayı gerçek gibi sunardı. Ham alan
 * kaybolmaz; birleşik satırda `recordReviewStatus` olarak GÖRÜNÜR kalır ve
 * desteklenmemişse ihlal olarak raporlanır.
 */
export function seedQuestionResolutions(
  questions: EnterpriseQuestion[],
): QuestionResolutionRecord[] {
  return questions.map((q) => ({
    id: q.id,
    resolutionStatus: ReviewStatus.NOT_REVIEWED,
    answerSubmissions: [],
    reviewEvents: [],
    evidenceRefs: [],
    reviewer: '',
    acceptanceRationale: null,
    reopenRationale: null,
    provenance: RecordProvenance.SEED,
    createdAt: QUESTION_RESOLUTION_SEED_STAMP,
    updatedAt: QUESTION_RESOLUTION_SEED_STAMP,
  }));
}

// ---------------------------------------------------------------------------
// Birleşik (effective) soru
// ---------------------------------------------------------------------------

/**
 * Birleşik satır: soru kaydı içeriği + kullanıcı çözümü. Ekran, KPI/filtre/
 * tablo/detay ve model kontrolleri BU listeyi okur — ham soru kaydını değil.
 *
 * `reviewStatus` ve `answer` KANONİK değerlerdir ve overlay'den gelir; soru
 * kaydının aynı adlı ham alanları `recordReviewStatus` / `recordAnswer` olarak
 * ayrı adlarla taşınır. İki değer aynı adı paylaşsaydı hangisinin okunduğu
 * belirsizleşir ve desteklenmemiş bir iddia kanonik durum gibi görünebilirdi.
 */
export interface EffectiveQuestion
  extends Omit<EnterpriseQuestion, 'reviewStatus' | 'answer'> {
  /** KANONİK yaşam döngüsü durumu — çözüm overlay'inden. */
  reviewStatus: ReviewStatus;
  /** Soru KAYDININ ham alanı — desteklenmemişse ihlal olarak raporlanır. */
  recordReviewStatus: ReviewStatus;
  /** KANONİK cevap — SON cevap gönderimi. Gönderim yoksa `null`. */
  answer: string | null;
  /** Soru KAYDININ ham `answer` alanı — desteklenmemişse ihlal olarak raporlanır. */
  recordAnswer: string | null;
  answerSubmissions: QuestionAnswerSubmission[];
  reviewEvents: QuestionReviewEvent[];
  evidenceRefs: string[];
  reviewer: string;
  acceptanceRationale: string | null;
  reopenRationale: string | null;
  resolutionProvenance: RecordProvenance;
  resolutionUpdatedAt: string;
}

const copySubmission = (s: QuestionAnswerSubmission): QuestionAnswerSubmission => ({
  ...s,
  evidenceRefs: [...s.evidenceRefs],
});

/**
 * Soru kaydı + overlay kaydı → birleşik satır.
 *
 * Overlay okunamıyor/yoksa satır NÖTR ve TOHUM kaynaklı işaretlenir: kanonik
 * durum "İncelenmedi", kanonik cevap yoktur. Ham soru alanları olduğu gibi
 * taşınır ama kullanıcı çözümü gibi SUNULMAZ.
 */
export function mergeQuestionResolution(
  question: EnterpriseQuestion,
  resolution: QuestionResolutionRecord | undefined,
): EffectiveQuestion {
  const { reviewStatus, answer, ...rest } = question;

  if (!resolution) {
    return {
      ...rest,
      source: { ...question.source },
      reviewStatus: ReviewStatus.NOT_REVIEWED,
      recordReviewStatus: reviewStatus,
      answer: null,
      recordAnswer: answer,
      answerSubmissions: [],
      reviewEvents: [],
      evidenceRefs: [],
      reviewer: '',
      acceptanceRationale: null,
      reopenRationale: null,
      resolutionProvenance: RecordProvenance.SEED,
      resolutionUpdatedAt: QUESTION_RESOLUTION_SEED_STAMP,
    };
  }

  const submissions = resolution.answerSubmissions.map(copySubmission);
  const last = submissions[submissions.length - 1];

  return {
    ...rest,
    source: { ...question.source },
    reviewStatus: resolution.resolutionStatus,
    recordReviewStatus: reviewStatus,
    answer: last ? last.answer : null,
    recordAnswer: answer,
    answerSubmissions: submissions,
    reviewEvents: resolution.reviewEvents.map((e) => ({ ...e })),
    evidenceRefs: [...resolution.evidenceRefs],
    reviewer: resolution.reviewer,
    acceptanceRationale: resolution.acceptanceRationale,
    reopenRationale: resolution.reopenRationale,
    resolutionProvenance: resolution.provenance,
    resolutionUpdatedAt: resolution.updatedAt,
  };
}

/**
 * Birleşik satırdan TAM çözüm girdisi. Form ve çağıranlar mevcut CANLI çözümü
 * bu yüzeyden alır ve yalnız değiştirmek istedikleri alanı düzenler; kısmi yama
 * yoktur, çünkü hangi alanın gönderilmediği belirsiz kalırdı.
 *
 * `newSubmission` HER ZAMAN `null` döner: geçmiş okunabilir ama girdiyle
 * yeniden yazılamaz; cevap eklemek çağıranın AÇIK bir eylemidir.
 */
export function questionResolutionInputOf(q: EffectiveQuestion): QuestionResolutionInput {
  return {
    questionId: q.id,
    newSubmission: null,
    evidenceRefs: [...q.evidenceRefs],
    reviewer: q.reviewer,
    resolutionStatus: q.reviewStatus,
    transitionActor: '',
    transitionNote: null,
    acceptanceRationale: q.acceptanceRationale,
    reopenRationale: q.reopenRationale,
  };
}

// ---------------------------------------------------------------------------
// Cevap tipi doğrulaması — tek sahip
// ---------------------------------------------------------------------------

/** Türkçe "Evet"/"Hayır" kabul edilen tek biçimlerdir; serbest metin değildir. */
const YES_NO_VALUES = ['evet', 'hayır', 'hayir'];

const numeric = (raw: string): number | null => {
  const t = raw.replace(/\s/g, '').replace(/\./g, '').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

/**
 * Cevabın SORU TİPİNE uygunluğu. Tek sahip burasıdır: form, depo ve model
 * kontrolü aynı kuralı okur. Uygunsuzluk Türkçe ve ALAN BAZLI döner; `null`
 * "geçerli" demektir.
 */
export function validateAnswerValue(answerType: AnswerType, raw: string): string | null {
  const value = (raw ?? '').trim();
  const label = ANSWER_TYPE_LABELS[answerType];
  if (value === '') {
    return `Yeni cevap gönderimi — cevap: cevap metni boş bırakılamaz (cevap tipi: ${label}).`;
  }
  switch (answerType) {
    case AnswerType.YES_NO:
      return YES_NO_VALUES.includes(value.toLocaleLowerCase('tr'))
        ? null
        : 'Yeni cevap gönderimi — cevap: bu soru "Evet/Hayır" tipindedir; cevap yalnız ' +
            '"Evet" veya "Hayır" olabilir.';
    case AnswerType.NUMBER:
      return numeric(value) === null
        ? 'Yeni cevap gönderimi — cevap: bu soru sayı tipindedir; geçerli bir sayı giriniz.'
        : null;
    case AnswerType.AMOUNT: {
      const n = numeric(value);
      if (n === null) {
        return 'Yeni cevap gönderimi — cevap: bu soru tutar tipindedir; geçerli bir tutar giriniz.';
      }
      return n < 0
        ? 'Yeni cevap gönderimi — cevap: tutar negatif olamaz.'
        : null;
    }
    case AnswerType.DATE: {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return 'Yeni cevap gönderimi — cevap: bu soru tarih tipindedir; YYYY-AA-GG biçiminde ' +
          'geçerli bir tarih giriniz.';
      }
      const [y, m, d] = value.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      const real =
        dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
      return real
        ? null
        : 'Yeni cevap gönderimi — cevap: bu soru tarih tipindedir; YYYY-AA-GG biçiminde ' +
            'geçerli bir tarih giriniz.';
    }
    default:
      // TEXT / DECISION / DOCUMENT: boş olmaması yeterlidir; içeriği panel doğrulayamaz.
      return null;
  }
}

// ---------------------------------------------------------------------------
// İhlal projeksiyonu — dışarıdan sızmış/desteklenmemiş kayıtlar GÖRÜNÜR kalır
// ---------------------------------------------------------------------------

const blank = (v: string | null): boolean => (v ?? '').trim() === '';

/** Kanıt: genel referanslarda VEYA herhangi bir cevap gönderiminde olabilir. */
export function hasAnyEvidence(q: EffectiveQuestion): boolean {
  return (
    q.evidenceRefs.some((r) => !blank(r)) ||
    q.answerSubmissions.some((s) => s.evidenceRefs.some((r) => !blank(r)))
  );
}

/** Sorunun KENDİ beyanına göre kanıt zorunlu mu? */
export function evidenceRequired(q: EffectiveQuestion): boolean {
  return !blank(q.evidenceRequirement) || q.legalOrFinancial;
}

/** İlerlemiş sayılan durumlar — cevap gönderimi olmadan iddia edilemez. */
const ADVANCED: ReviewStatus[] = [
  ReviewStatus.ANSWERED,
  ReviewStatus.IN_REVIEW,
  ReviewStatus.ACCEPTED,
];

/**
 * CANLI birleşik listeden ve YETİM kayıtlardan türeyen çözüm ihlalleri.
 *
 * Bu fonksiyon depo yazma yolundaki kuralın AYNASI değil, TAMAMLAYICISIDIR:
 * yazma yolu yeni ihlalleri engeller, bu projeksiyon ise dışarıdan sızmış,
 * kural devreye girmeden önce yazılmış ya da soru CRUD ekranından doğrudan
 * iddia edilmiş kayıtları GÖRÜNÜR kılar. Yapısal olarak sağlam ama iş kuralına
 * aykırı bir kayıt "bozuk" ilan edilip gizlenmez; ekranda ihlal olarak sayılır.
 */
export function questionResolutionViolations(
  rows: EffectiveQuestion[],
  orphans: QuestionResolutionRecord[],
): string[] {
  const out: string[] = [];

  for (const q of rows) {
    const name = `${q.id} (${q.question})`;

    if (q.reviewStatus === ReviewStatus.ACCEPTED) {
      const missing: string[] = [];
      if (q.answerSubmissions.length === 0) missing.push('cevap gönderimi yok');
      if (blank(q.reviewer)) missing.push('inceleyen yok');
      if (blank(q.acceptanceRationale)) missing.push('kabul gerekçesi yok');
      if (blank(q.owner)) missing.push('sahip yok');
      if (blank(q.approver)) missing.push('onaylayan yok');
      if (evidenceRequired(q) && !hasAnyEvidence(q)) missing.push('kanıt referansı yok');
      if (missing.length > 0) {
        out.push(
          `${name}: ${REVIEW_STATUS_LABELS.ACCEPTED} ama kabul önkoşulları eksik — ` +
            `${missing.join(', ')}`,
        );
      }
    }

    if (q.reviewStatus === ReviewStatus.REOPENED && blank(q.reopenRationale)) {
      out.push(`${name}: ${REVIEW_STATUS_LABELS.REOPENED} ama yeniden açma gerekçesi yok`);
    }

    if (ADVANCED.includes(q.reviewStatus) && q.answerSubmissions.length === 0) {
      out.push(
        `${name}: "${REVIEW_STATUS_LABELS[q.reviewStatus]}" durumunda ama hiçbir cevap ` +
          'gönderimi yok',
      );
    }

    // Soru KAYDINDAN doğrudan iddia edilmiş, çözüm kaydınca DESTEKLENMEYEN durum.
    if (
      ADVANCED.includes(q.recordReviewStatus) &&
      q.answerSubmissions.length === 0 &&
      q.reviewStatus === ReviewStatus.NOT_REVIEWED
    ) {
      out.push(
        `${name}: soru kaydı "${REVIEW_STATUS_LABELS[q.recordReviewStatus]}" iddiasında ` +
          'bulunuyor ama çözüm kaydında bunu destekleyen cevap gönderimi yok',
      );
    }

    if (!blank(q.recordAnswer) && q.answerSubmissions.length === 0) {
      out.push(
        `${name}: soru kaydına doğrudan cevap yazılmış ama çözüm kaydında cevap gönderimi ` +
          'yok — bu cevabın kimin, ne zaman ve hangi kanıtla verdiği izlenemiyor',
      );
    }
  }

  for (const orphan of orphans) {
    out.push(
      `${orphan.id}: yetim çözüm kaydı — bağlı kurumsal soru kaydı silinmiş. Kayıt ` +
        'sessizce yok edilmedi; ya soru kaydı geri getirilmeli ya da çözüm kaydı ' +
        'açıkça temizlenmelidir.',
    );
  }

  return out;
}

/** Model kontrolü ve KPI'ların paylaştığı CANLI sayaçlar. */
export interface QuestionResolutionCounts {
  total: number;
  notReviewed: number;
  answered: number;
  inReview: number;
  accepted: number;
  reopened: number;
  evidenceGaps: number;
  answeredWithoutSubmission: number;
}

export function questionResolutionCounts(rows: EffectiveQuestion[]): QuestionResolutionCounts {
  const by = (s: ReviewStatus): number => rows.filter((q) => q.reviewStatus === s).length;
  return {
    total: rows.length,
    notReviewed: by(ReviewStatus.NOT_REVIEWED),
    answered: by(ReviewStatus.ANSWERED),
    inReview: by(ReviewStatus.IN_REVIEW),
    accepted: by(ReviewStatus.ACCEPTED),
    reopened: by(ReviewStatus.REOPENED),
    evidenceGaps: rows.filter((q) => evidenceRequired(q) && !hasAnyEvidence(q)).length,
    answeredWithoutSubmission: rows.filter(
      (q) => ADVANCED.includes(q.reviewStatus) && q.answerSubmissions.length === 0,
    ).length,
  };
}
