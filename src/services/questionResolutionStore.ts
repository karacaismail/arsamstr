import { useSyncExternalStore } from 'react';
import { LocalStorageRepository } from '../repositories/repository';
import {
  hasAnyEvidence,
  evidenceRequired,
  mergeQuestionResolution,
  questionResolutionArraySchema,
  questionResolutionCounts,
  questionResolutionInputOf,
  questionResolutionRecordSchema,
  questionResolutionViolations,
  seedQuestionResolutions,
  validateAnswerValue,
  type EffectiveQuestion,
  type QuestionAnswerSubmission,
  type QuestionResolutionInput,
  type QuestionResolutionRecord,
  type QuestionReviewEvent,
} from '../schemas/questionResolution';
import { RecordProvenance } from '../domain/record';
import { REVIEW_STATUS_LABELS, ReviewStatus, type EnterpriseQuestion } from '../domain/questions';
import {
  assertRuntimeWritable,
  isRuntimeWritable,
  registerRepositoryReadiness,
} from './runtimeReadiness';
// Kurumsal soru kayıtlarının kanonik sahibi: kimlik evreni ORADAN gelir ve bu
// modülün deposu tohum izni sormadan ÖNCE değerlendirilmiş olmalıdır. Aksi
// hâlde okunamayan yönetişim verisi varken çözüm tohumu yazılır ve panel dolu
// görünür. Bağımlılık yan etkili değil, DOĞRUDAN kullanımla kurulur.
import { governanceRecordStore, liveEnterpriseQuestions } from './governanceRecordStore';
// Diğer kalıcı katmanlar da AŞAĞIDAKİ depo constructor'ından önce küresel
// hazırlığa bağlanmış olmalıdır (W4/W5/W6 overlay'leriyle aynı sözleşme);
// bağımlılık yan etkili import ile AÇIKÇA kurulur ve bu modüle hangi giriş
// noktasından ulaşıldığına bağlı kalmaz.
import './assumptionStore';
import './frameworkDecisionStore';
import './enterpriseGateDecisionStore';
import './founderTermDecisionStore';

/**
 * KURUMSAL SORU ÇÖZÜM VE KANIT YAŞAM DÖNGÜSÜNÜN kanonik sahibi.
 *
 * Projeksiyon yönü tek yönlüdür:
 *   canlı soru kayıtları (kimlik evreni, YALNIZ ilk tohum)
 *     → arsam.questionResolutions.v1 → bu depo
 *     → effective soru listesi → Kurumsal Sorular ekranı + Stratejik Kontrol
 *       Düzlemi kapı soruları + KPI/tablo/detay + model kontrolleri.
 *
 * Soru İÇERİĞİ bu depoya girmez; `effectiveQuestions()` soru kaydıyla overlay'i
 * OKUMA anında birleştirir. Ham soru kaydını doğrudan okuyan bir ekran,
 * kullanıcının cevap gönderimlerini ve inceleme geçmişini sonsuza dek görmezdi
 * — W7'nin kapattığı boşluk budur.
 *
 * DÜRÜSTLÜK SINIRI: bu bir FRONTEND çözüm izlenebilirliğidir. Sunucu tarafı
 * işlem, RBAC, çok kullanıcılı eşzamanlılık, kriptografik kanıt ve
 * değiştirilemez denetim kaydı YOKTUR. Kanıt referansı ile cevaplayan/inceleyen
 * kimliği kullanıcı girdisidir; dış sistemde doğrulanmış sayılmaz.
 */

export const QUESTION_RESOLUTIONS_KEY = 'arsam.questionResolutions.v1';

/** Türkçe, ALAN BAZLI doğrulama hatası — arayüz bunu olduğu gibi listeler. */
export class QuestionResolutionValidationError extends Error {
  readonly name = 'QuestionResolutionValidationError';
  readonly issues: string[];

  constructor(issues: string[]) {
    super(issues.join(' | '));
    this.issues = issues;
  }
}

const trimmed = (v: string | null): string | null => {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
};

const blank = (v: string | null): boolean => (v ?? '').trim() === '';

/** Boş/whitespace kanıt referansları düşürülür; sıra ve tekrarsızlık korunur. */
function cleanRefs(refs: string[]): string[] {
  const out: string[] = [];
  for (const r of refs) {
    const t = (r ?? '').trim();
    if (t === '' || out.includes(t)) continue;
    out.push(t);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Yaşam döngüsü grafiği
// ---------------------------------------------------------------------------

/**
 * İZİN VERİLEN durum geçişleri. Aynı duruma dönüş (veri güncellemesi) her zaman
 * meşrudur ve listede yer almaz; listelenmemiş her SIÇRAMA fail-closed'dır.
 *
 * Zincir bilerek DARDIR: cevap verilmeden inceleme, inceleme yapılmadan kabul
 * olamaz. Kabul edilmiş bir soru ancak GEREKÇELİ olarak yeniden açılır ve
 * yeniden açılmış bir soru ancak YENİ bir cevap gönderimiyle tekrar cevaplanmış
 * sayılır — eski cevap, yeniden açmayı doğuran gerekçe karşısında kendiliğinden
 * geçerli sayılamaz.
 */
const LEGAL_TRANSITIONS: Record<ReviewStatus, ReviewStatus[]> = {
  NOT_REVIEWED: [ReviewStatus.ANSWERED],
  ANSWERED: [ReviewStatus.IN_REVIEW],
  IN_REVIEW: [ReviewStatus.ACCEPTED],
  ACCEPTED: [ReviewStatus.REOPENED],
  REOPENED: [ReviewStatus.ANSWERED],
};

// ---------------------------------------------------------------------------
// Doğrulama
// ---------------------------------------------------------------------------

/**
 * Çözüm yaşam döngüsünün İŞ KURALLARI. Tümü tek geçişte toplanır ki kullanıcı
 * bütün alan hatalarını aynı anda görsün; ilk ihlalde durmak formu deneme
 * yanılmaya zorlardı. Hiçbir kural sessizce "düzeltilmez".
 *
 * Doğrulama TEK bir bayt yazılmadan ÖNCE tamamlanır: reddedilen mutasyon ne
 * kalıcı katmanda ne de bellek içi anlık görüntüde kısmi iz bırakır.
 */
function validateResolution(
  input: QuestionResolutionInput,
  question: EnterpriseQuestion | undefined,
  current: EffectiveQuestion | undefined,
  existing: QuestionResolutionRecord | undefined,
): QuestionResolutionRecord {
  if (!question || !current) {
    // Bağ anahtarı bilinmeden hiçbir alt kural anlamlı değildir: erken ve tek hata.
    throw new QuestionResolutionValidationError([
      `Soru kaydı: canlı kurumsal soru kayıtlarında bulunamadı: ${input.questionId || '(boş)'}`,
    ]);
  }

  const issues: string[] = [];

  if (!Object.values(ReviewStatus).includes(input.resolutionStatus)) {
    issues.push(`Çözüm durumu: geçersiz durum: ${String(input.resolutionStatus)}`);
    // Geçersiz numaralandırma varken türetilecek kural sonuçları yanıltıcı olurdu.
    throw new QuestionResolutionValidationError(issues);
  }

  // ---- durum geçişi
  const from = current.reviewStatus;
  const to = input.resolutionStatus;
  const sameStatus = from === to;
  const legal = sameStatus || LEGAL_TRANSITIONS[from].includes(to);
  if (!legal) {
    issues.push(
      `Çözüm durumu: geçersiz geçiş — "${REVIEW_STATUS_LABELS[from]}" durumundan ` +
        `"${REVIEW_STATUS_LABELS[to]}" durumuna doğrudan geçilemez. İzin verilen: ` +
        `${LEGAL_TRANSITIONS[from].map((s) => REVIEW_STATUS_LABELS[s]).join(', ') || '— (yok)'}.`,
    );
  }

  const actor = (input.transitionActor ?? '').trim();
  if (!sameStatus && legal && actor === '') {
    issues.push(
      'Durum değişikliğini yapan: durum değişikliği, geçişi kimin yaptığı belirtilmeden ' +
        'kaydedilemez.',
    );
  }

  // ---- yeni cevap gönderimi (EKLEME-YALNIZ)
  const submissions: QuestionAnswerSubmission[] = (
    existing?.answerSubmissions ?? current.answerSubmissions
  ).map((s) => ({ ...s, evidenceRefs: [...s.evidenceRefs] }));

  const stamp = new Date().toISOString();
  let appendedSubmission = false;

  if (input.newSubmission) {
    const answerIssue = validateAnswerValue(question.answerType, input.newSubmission.answer);
    if (answerIssue) {
      issues.push(answerIssue);
    }
    const answeredBy = (input.newSubmission.answeredBy ?? '').trim();
    if (answeredBy === '') {
      issues.push(
        'Yeni cevap gönderimi — cevaplayan: cevabı kimin verdiği belirtilmeden gönderim ' +
          'kaydedilemez.',
      );
    }
    if (!answerIssue && answeredBy !== '') {
      submissions.push({
        seq: submissions.reduce((max, s) => Math.max(max, s.seq), 0) + 1,
        answer: input.newSubmission.answer.trim(),
        answerType: question.answerType,
        answeredBy,
        at: stamp,
        evidenceRefs: cleanRefs(input.newSubmission.evidenceRefs),
        note: trimmed(input.newSubmission.note),
      });
      appendedSubmission = true;
    }
  }

  const evidenceRefs = cleanRefs(input.evidenceRefs);
  const reviewer = (input.reviewer ?? '').trim();
  const acceptanceRationale = trimmed(input.acceptanceRationale);
  const reopenRationale = trimmed(input.reopenRationale);

  const anyEvidence =
    evidenceRefs.length > 0 || submissions.some((s) => s.evidenceRefs.length > 0);
  const needsEvidence = !blank(question.evidenceRequirement) || question.legalOrFinancial;

  // ---- CEVAP KAPISI
  if (to === ReviewStatus.ANSWERED) {
    if (submissions.length === 0) {
      issues.push(
        'Cevap gönderimi: "Cevaplandı" durumuna geçmek için en az bir cevap gönderimi ' +
          'zorunludur.',
      );
    }
    /**
     * Yeniden açılmış bir soru, ESKİ cevabıyla tekrar cevaplanmış sayılamaz:
     * yeniden açma gerekçesi tam da o cevabın artık yetmediğini söylüyordu.
     * Bu yüzden REOPENED → ANSWERED geçişi bu gönderimde YENİ bir cevap ister.
     */
    if (from === ReviewStatus.REOPENED && !appendedSubmission) {
      issues.push(
        'Cevap gönderimi: yeniden açılmış bir soru, YENİ bir cevap gönderimi olmadan ' +
          'tekrar "Cevaplandı" yapılamaz.',
      );
    }
  }

  // ---- İNCELEME KAPISI
  if (to === ReviewStatus.IN_REVIEW) {
    if (submissions.length === 0) {
      issues.push('Cevap gönderimi: incelemeye alınacak bir cevap gönderimi yok.');
    }
    if (reviewer === '') {
      issues.push('İnceleyen: inceleme için inceleyen kimliği zorunludur.');
    }
  }

  // ---- KABUL KAPISI: hepsi birden sağlanmadıkça ACCEPTED yazılmaz
  if (to === ReviewStatus.ACCEPTED) {
    if (submissions.length === 0) {
      issues.push('Cevap gönderimi: kabul için en az bir cevap gönderimi zorunludur.');
    }
    if (reviewer === '') {
      issues.push('İnceleyen: kabul için inceleyen kimliği zorunludur.');
    }
    if (!acceptanceRationale) {
      issues.push('Kabul gerekçesi: bir cevap gerekçesiz kabul edilemez.');
    }
    if (blank(question.owner)) {
      issues.push('Sahip: kabul için soru kaydında sahip tanımlı olmalıdır.');
    }
    if (blank(question.approver)) {
      issues.push('Onaylayan: kabul için soru kaydında onaylayan tanımlı olmalıdır.');
    }
    /**
     * KABUL DAYANAĞI HER YAZIMDA KORUNUR.
     *
     * Kural yalnızca … → ACCEPTED GEÇİŞİNDE ölçülseydi, sonraki bir "aynı durum"
     * (ACCEPTED → ACCEPTED) veri güncellemesi kabulü ayakta tutan SON kanıtı
     * sessizce silebilirdi: rozet "kabul edildi" demeye devam eder, o kabulü
     * doğrulayan kanıt ise ortadan kalkardı. Bu yüzden denetim, hedef durumu
     * ACCEPTED olan HER aday kayda uygulanır.
     *
     * KAPSAM DAR TUTULUR: yalnız kabul edilmiş sorunun KENDİ dayanağı korunur.
     * Kanıt referansları genel olarak değiştirilemez YAPILMAZ; kabul edilmemiş
     * sorularda kanıt serbestçe düzenlenebilir ve silinebilir.
     */
    if (needsEvidence && !anyEvidence) {
      issues.push(
        from === ReviewStatus.ACCEPTED
          ? 'Kanıt referansı: kabul edilmiş sorunun son kanıt referansı silinemez; kabulü ' +
            'destekleyen kanıt korunmak zorundadır.'
          : `Kanıt referansı: bu soru kanıt gerektirir ("${question.evidenceRequirement}"); ` +
            'kabul için en az bir kanıt referansı zorunludur.',
      );
    }
  }

  // ---- YENİDEN AÇMA KAPISI
  if (to === ReviewStatus.REOPENED && !reopenRationale) {
    issues.push(
      'Yeniden açma gerekçesi: kabul edilmiş bir soru gerekçesiz yeniden açılamaz.',
    );
  }

  if (issues.length > 0) throw new QuestionResolutionValidationError(issues);

  // ---- inceleme geçmişi: YALNIZ gerçek geçişler yazılır
  const reviewEvents: QuestionReviewEvent[] = (
    existing?.reviewEvents ?? current.reviewEvents
  ).map((e) => ({ ...e }));

  if (!sameStatus) {
    reviewEvents.push({
      seq: reviewEvents.reduce((max, e) => Math.max(max, e.seq), 0) + 1,
      from,
      to,
      at: stamp,
      actor,
      rationale:
        to === ReviewStatus.ACCEPTED
          ? acceptanceRationale
          : to === ReviewStatus.REOPENED
            ? reopenRationale
            : null,
      note: trimmed(input.transitionNote),
    });
  }

  return {
    id: question.id,
    resolutionStatus: to,
    answerSubmissions: submissions,
    reviewEvents,
    evidenceRefs,
    reviewer,
    acceptanceRationale,
    reopenRationale,
    provenance: RecordProvenance.USER,
    createdAt: stamp,
    updatedAt: stamp,
  };
}

// Tohum yazma izni küresel hazırlığa bağlıdır: engelli ya da hiç başlatılmamış
// durumda anahtar YOK kalır. Öğe şeması, bozuk yükte fail-closed verdict'i
// mümkün kılar (kimlik tekilliği bölünemez bir koleksiyon özelliğidir).
const resolutionsRepo = new LocalStorageRepository<QuestionResolutionRecord>(
  QUESTION_RESOLUTIONS_KEY,
  questionResolutionArraySchema,
  () => seedQuestionResolutions(liveEnterpriseQuestions()),
  questionResolutionRecordSchema,
  isRuntimeWritable,
);

// Küresel hazırlığın okuduğu gerçek kalıcılık kaynaklarından biri. Kayıt bu
// modülün değerlendirilmesinde (çekirdek store üzerinden) yapılır: bozuk bir
// overlay yükünün engeli, sayfa hiç ziyaret edilmese de görünür.
registerRepositoryReadiness('questionResolutions', () => resolutionsRepo.getReadiness());

/**
 * Reaktif koleksiyon. Her mutasyon önce küresel yazma yetkisinden, sonra iş
 * kurallarından geçer.
 *
 * Genel yüzey ok bağlı (arrow) alanlardır: `this` kaybı hata sınıfı doğmaz.
 */
class QuestionResolutionCollection {
  private data: QuestionResolutionRecord[];
  private effective: EffectiveQuestion[];
  private orphans: QuestionResolutionRecord[];
  private listeners = new Set<() => void>();

  constructor(private readonly repo: LocalStorageRepository<QuestionResolutionRecord>) {
    this.data = repo.list();
    this.effective = this.compose();
    this.orphans = this.computeOrphans();
    /**
     * KİMLİK EVRENİ CANLIDIR: soru kaydı eklenip silinebilir. Yönetişim
     * koleksiyonunu dinlemeseydik, CRUD ekranından eklenen bir soru birleşik
     * listede hiç görünmez, silinen bir soru ise silindikten sonra da canlı
     * soru gibi sunulmaya devam ederdi.
     */
    governanceRecordStore.subscribe(this.refresh);
  }

  /** Canlı soru sırası korunur: birleşik liste her zaman canlı soru evrenidir. */
  private compose(): EffectiveQuestion[] {
    const byId = new Map(this.data.map((r) => [r.id, r]));
    return liveEnterpriseQuestions().map((q) => mergeQuestionResolution(q, byId.get(q.id)));
  }

  /**
   * Sorusu artık var olmayan çözüm kayıtları. SESSİZCE SİLİNMEZ: kullanıcının
   * cevap ve inceleme geçmişi, sorunun silinmesiyle birlikte yok edilemez.
   */
  private computeOrphans(): QuestionResolutionRecord[] {
    const live = new Set(liveEnterpriseQuestions().map((q) => q.id));
    return this.data.filter((r) => !live.has(r.id));
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  getSnapshot = (): EffectiveQuestion[] => this.effective;

  private refresh = (): void => {
    this.data = this.repo.list();
    this.effective = this.compose();
    this.orphans = this.computeOrphans();
    this.listeners.forEach((l) => l());
  };

  all = (): QuestionResolutionRecord[] => this.data;

  orphanRecords = (): QuestionResolutionRecord[] => this.orphans;

  get = (id: string): QuestionResolutionRecord | undefined => this.repo.get(id);

  /**
   * Tek yazma yolu: soru çözümü upsert'i. Overlay tohumu her canlı soru için
   * kayıt yazdığı için olağan yol güncellemedir; kayıt dışarıdan silinmişse ya
   * da soru tohumdan SONRA oluşturulmuşsa aynı doğrulanmış bayt'larla
   * oluşturulur — sessiz kayıp yerine görünür onarım.
   *
   * Cevap ve inceleme geçmişi KALICI KAYITTAN okunur, girdiden değil: böylece
   * geçmiş yalnız uzatılabilir, hiçbir gönderim onu kısaltamaz ya da yeniden
   * yazamaz.
   */
  resolve = (input: QuestionResolutionInput): QuestionResolutionRecord => {
    assertRuntimeWritable('kurumsal soru çözümü kaydet');
    const question = liveEnterpriseQuestions().find((q) => q.id === input.questionId);
    const current = this.effective.find((q) => q.id === input.questionId);
    const existing = this.repo.get(input.questionId);
    const record = validateResolution(input, question, current, existing);
    if (existing) {
      this.repo.update(record.id, { ...record, createdAt: existing.createdAt });
    } else {
      this.repo.create(record);
    }
    this.refresh();
    return this.repo.get(record.id) as QuestionResolutionRecord;
  };

  /** Test/kurtarma yüzeyi: overlay'i verilen YAPISAL geçerli kümeye döndürür. */
  reset = (seed: QuestionResolutionRecord[]): void => {
    assertRuntimeWritable('kurumsal soru çözümlerini sıfırla');
    const parsed = questionResolutionArraySchema.safeParse(seed);
    if (!parsed.success) {
      throw new QuestionResolutionValidationError(
        parsed.error.issues.map((i) => `${i.path.join('.') || 'kayıt'}: ${i.message}`),
      );
    }
    this.repo.replaceAll(parsed.data);
    this.refresh();
  };
}

export const questionResolutionStore = new QuestionResolutionCollection(resolutionsRepo);

/**
 * Birleşik CANLI soru listesi — ekran, KPI/tablo/detay ve model kontrolleri
 * için TEK okuma yüzeyi (React DIŞI). Canlı soru kimlikleri ve sırası korunur.
 */
export function effectiveQuestions(): EffectiveQuestion[] {
  return questionResolutionStore.getSnapshot();
}

/** Aynı birleşik listenin React yüzeyi. */
export function useEffectiveQuestions(): EffectiveQuestion[] {
  return useSyncExternalStore(
    questionResolutionStore.subscribe,
    questionResolutionStore.getSnapshot,
    questionResolutionStore.getSnapshot,
  );
}

/** Sorusu silinmiş çözüm kayıtları — ekranda ve model kontrolünde GÖRÜNÜR. */
export function orphanQuestionResolutions(): QuestionResolutionRecord[] {
  return questionResolutionStore.orphanRecords();
}

export {
  questionResolutionInputOf,
  questionResolutionViolations,
  questionResolutionCounts,
  validateAnswerValue,
  hasAnyEvidence,
  evidenceRequired,
};
