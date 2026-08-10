import { z } from 'zod';
import { RecordProvenance } from '../domain/record';
import type { RaciRow } from '../domain/raci';
import {
  AnswerType,
  QUESTION_CATEGORIES,
  ReviewStatus,
  type EnterpriseQuestion,
} from '../domain/questions';
import { RACI_ROWS } from '../data/raci';
import { ENTERPRISE_QUESTIONS } from '../data/enterpriseQuestions';

/**
 * Yönetişim kayıtları — RACI satırları ve kurumsal sorular için TEK kalıcı
 * koleksiyon.
 *
 * İki kayıt türü aynı ad alanında yaşar ama karışmaz: `kind` alanı AYRIMLI
 * BİRLEŞİM (discriminated union) ayracıdır. Böylece tek bir anahtar, tek bir
 * repository ve tek bir hazırlık katmanı yeterlidir; buna karşılık her tür
 * kendi zorunlu alanlarıyla doğrulanır ve bir türün alanı diğerine sızmaz.
 *
 * Projeksiyon yönü TEK YÖNLÜDÜR:
 *   data/raci + data/enterpriseQuestions (YALNIZ ilk tohum)
 *     → arsam.governanceRecords.v1 → governanceRecordStore
 *     → rapor sayfaları + model kontrolleri + yönetim CRUD
 *
 * Tohum dosyaları ilk açılıştan sonra HİÇBİR yüzey için gerçek kaynak değildir;
 * okunsalardı kullanıcının düzenlemesi görünmez kalırdı.
 */

export const GovernanceRecordKind = {
  RACI: 'RACI',
  QUESTION: 'QUESTION',
} as const;
export type GovernanceRecordKind =
  (typeof GovernanceRecordKind)[keyof typeof GovernanceRecordKind];

export const GOVERNANCE_KIND_LABELS: Record<GovernanceRecordKind, string> = {
  RACI: 'RACI kaydı',
  QUESTION: 'Kurumsal soru kaydı',
};

/**
 * Rollerin GÖRÜNÜR birincil etiketleri — Türkçe.
 *
 * Etiketler burada, kaydın şeklini tanımlayan modülde yaşar çünkü rapor sayfası
 * ile yönetim ekranı AYNI metni kullanmak zorundadır: iki yerde elle yazılsaydı
 * biri değiştiğinde kullanıcı aynı alanı iki farklı adla görürdü. Bu modülün
 * React bağımlılığı yoktur; iki tembel sayfa da onu zaten depo üzerinden
 * yüklediği için ek bir chunk bağı doğmaz.
 */
export const RACI_ROLE_LABELS = {
  R: 'İşi yapan (R)',
  A: 'Hesap veren (A)',
  C: 'Görüşü alınan (C)',
  I: 'Bilgilendirilen (I)',
} as const;

/**
 * RACI kavram yardımı — hem raporda hem yönetimde AYNI metin kullanılır.
 *
 * Özgün İngilizce kavram YALNIZCA burada geçer: arayüzün birincil etiketleri
 * Türkçedir, kavramın kendisi ise glyph-only `?` tetikleyicisinin panelinde
 * "Nedir? / Ne işe yarar? / Nasıl kullanılır?" başlıklarıyla açıklanır.
 */
export const RACI_CONCEPT_HELP = {
  concept: 'RACI sorumluluk matrisi',
  what:
    'Her sorumluluk alanını dört role bağlayan matris: işi yapan (Responsible), ' +
    'hesap veren (Accountable), görüşü alınan (Consulted) ve bilgilendirilen ' +
    '(Informed). Kayıt ayrıca karar sahibi, onaylayan, eskalasyon yolu ve bilinen ' +
    'çatışmaları taşır.',
  why:
    'Bir alanda hesap veren belirsizse gecikme kimsenin sorumluluğunda olmaz. ' +
    'Kural sert tutulur: her satırda TAM OLARAK BİR hesap veren bulunur; sıfır ' +
    'veya birden çok hesap veren kaydedilemez, ihlal sessizce doldurulmaz.',
  how:
    '“RACI ve Soru Kayıt Yönetimi” ekranından alanı oluşturun, rolleri virgülle ' +
    'ayırarak girin ve tek bir hesap veren yazın. Rapor ekranı ile model ' +
    'kontrolleri aynı kaydı okur.',
} as const;

/** Her yönetişim kaydının ortak zarfı. */
interface GovernanceEnvelope {
  id: string;
  kind: GovernanceRecordKind;
  provenance: RecordProvenance;
  createdAt: string;
  updatedAt: string;
}

/** RACI satırı — alan bazlı sorumluluk kaydı. */
export interface RaciGovernanceRecord extends GovernanceEnvelope {
  kind: 'RACI';
  area: string;
  /** İşi yapan (R). */
  responsible: string[];
  /** Hesap veren (A) — tam olarak bir kişi. Sözleşme depoda zorunlu kılınır. */
  accountable: string[];
  /** Görüşü alınan (C). */
  consulted: string[];
  /** Bilgilendirilen (I). */
  informed: string[];
  decisionOwner: string;
  approver: string;
  escalation: string;
  conflicts: string[];
  source: string;
  notes: string | null;
}

/** Kurumsal soru kaydı — mevcut alan seti birebir korunur. */
export interface QuestionGovernanceRecord extends GovernanceEnvelope {
  kind: 'QUESTION';
  category: EnterpriseQuestion['category'];
  question: string;
  owner: string;
  accountable: string;
  approver: string;
  answerType: AnswerType;
  evidenceRequirement: string;
  decisionImpact: string;
  dueDate: string | null;
  reviewStatus: ReviewStatus;
  source: EnterpriseQuestion['source'];
  legalOrFinancial: boolean;
  gateCode: string | null;
  answer: string | null;
  notes: string | null;
}

export type GovernanceRecord = RaciGovernanceRecord | QuestionGovernanceRecord;

const envelopeShape = {
  id: z.string().min(1, 'Kayıt kimliği boş bırakılamaz'),
  provenance: z.nativeEnum(RecordProvenance),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
};

const sourceRefSchema = z.object({
  system: z.string(),
  ref: z.string(),
  retrievedAt: z.string().nullable(),
  verified: z.boolean(),
});

/**
 * RACI kaydının YAPISAL şeması.
 *
 * `accountable` burada bilerek uzunluk kısıtı TAŞIMAZ: "tam olarak bir hesap
 * veren" bir ALAN İŞ KURALIDIR ve depo yazma yolunda Türkçe hatayla zorunlu
 * kılınır. Kuralı kalıcılık şemasına koymak, dışarıdan gelmiş ihlalli bir ham
 * yükü "bozuk" ilan edip TÜM uygulamayı kapatırdı; oysa böyle bir satır
 * okunabilir, gösterilebilir ve düzeltilebilir olmalıdır.
 */
const raciRecordSchema = z.object({
  ...envelopeShape,
  kind: z.literal(GovernanceRecordKind.RACI),
  area: z.string(),
  responsible: z.array(z.string()),
  accountable: z.array(z.string()),
  consulted: z.array(z.string()),
  informed: z.array(z.string()),
  decisionOwner: z.string(),
  approver: z.string(),
  escalation: z.string(),
  conflicts: z.array(z.string()),
  source: z.string(),
  notes: z.string().nullable(),
});

const questionRecordSchema = z.object({
  ...envelopeShape,
  kind: z.literal(GovernanceRecordKind.QUESTION),
  category: z.enum(QUESTION_CATEGORIES),
  question: z.string(),
  owner: z.string(),
  accountable: z.string(),
  approver: z.string(),
  answerType: z.nativeEnum(AnswerType),
  evidenceRequirement: z.string(),
  decisionImpact: z.string(),
  dueDate: z.string().nullable(),
  reviewStatus: z.nativeEnum(ReviewStatus),
  source: sourceRefSchema,
  legalOrFinancial: z.boolean(),
  gateCode: z.string().nullable(),
  answer: z.string().nullable(),
  notes: z.string().nullable(),
});

export const raciGovernanceRecordSchema: z.ZodType<RaciGovernanceRecord> = raciRecordSchema;
export const questionGovernanceRecordSchema: z.ZodType<QuestionGovernanceRecord> =
  questionRecordSchema;

export const governanceRecordSchema: z.ZodType<GovernanceRecord> = z.discriminatedUnion('kind', [
  raciRecordSchema,
  questionRecordSchema,
]);

export const governanceRecordArraySchema: z.ZodType<GovernanceRecord[]> =
  z.array(governanceRecordSchema);

export function isRaciRecord(r: GovernanceRecord): r is RaciGovernanceRecord {
  return r.kind === GovernanceRecordKind.RACI;
}

export function isQuestionRecord(r: GovernanceRecord): r is QuestionGovernanceRecord {
  return r.kind === GovernanceRecordKind.QUESTION;
}

/**
 * Kayıt → rapor satırı projeksiyonu. KAYIPSIZDIR: zarf alanları düşer, alan
 * verisi olduğu gibi geçer. Rapor ve model kontrolleri bu projeksiyonu okur.
 */
export function toRaciRow(r: RaciGovernanceRecord): RaciRow {
  return {
    id: r.id,
    area: r.area,
    responsible: [...r.responsible],
    accountable: [...r.accountable],
    consulted: [...r.consulted],
    informed: [...r.informed],
    decisionOwner: r.decisionOwner,
    approver: r.approver,
    escalation: r.escalation,
    conflicts: [...r.conflicts],
    source: r.source,
    notes: r.notes,
  };
}

export function toEnterpriseQuestion(r: QuestionGovernanceRecord): EnterpriseQuestion {
  return {
    id: r.id,
    category: r.category,
    question: r.question,
    owner: r.owner,
    accountable: r.accountable,
    approver: r.approver,
    answerType: r.answerType,
    evidenceRequirement: r.evidenceRequirement,
    decisionImpact: r.decisionImpact,
    dueDate: r.dueDate,
    reviewStatus: r.reviewStatus,
    source: { ...r.source },
    legalOrFinancial: r.legalOrFinancial,
    gateCode: r.gateCode,
    answer: r.answer,
    notes: r.notes,
  };
}

/**
 * Tohum zaman damgası SABİTTİR.
 *
 * `new Date()` kullanılsaydı ilk açılışta yazılan bayt'lar her kurulumda
 * farklı olurdu; deterministik tohum, kalıcı katmanın incelenebilirliğinin
 * parçasıdır. Kullanıcı düzenlemesi damgayı GERÇEK zamanla günceller.
 */
export const GOVERNANCE_SEED_STAMP = '2026-08-09T00:00:00.000Z';

/**
 * İlk açılış tohumu — MEKANİK eşleme.
 *
 * Kanonik sabitler hiçbir alanı değiştirilmeden zarfa sarılır; kimlikler
 * korunur, hiçbir değer uydurulmaz ve hiçbir alan düşürülmez. Bu fonksiyon
 * YALNIZCA anahtar hiç yokken çağrılır.
 */
export function seedGovernanceRecords(): GovernanceRecord[] {
  const raci: GovernanceRecord[] = RACI_ROWS.map((r) => ({
    id: r.id,
    kind: GovernanceRecordKind.RACI,
    provenance: RecordProvenance.SEED,
    createdAt: GOVERNANCE_SEED_STAMP,
    updatedAt: GOVERNANCE_SEED_STAMP,
    area: r.area,
    responsible: [...r.responsible],
    accountable: [...r.accountable],
    consulted: [...r.consulted],
    informed: [...r.informed],
    decisionOwner: r.decisionOwner,
    approver: r.approver,
    escalation: r.escalation,
    conflicts: [...r.conflicts],
    source: r.source,
    notes: r.notes,
  }));

  const questions: GovernanceRecord[] = ENTERPRISE_QUESTIONS.map((q) => ({
    id: q.id,
    kind: GovernanceRecordKind.QUESTION,
    provenance: RecordProvenance.SEED,
    createdAt: GOVERNANCE_SEED_STAMP,
    updatedAt: GOVERNANCE_SEED_STAMP,
    category: q.category,
    question: q.question,
    owner: q.owner,
    accountable: q.accountable,
    approver: q.approver,
    answerType: q.answerType,
    evidenceRequirement: q.evidenceRequirement,
    decisionImpact: q.decisionImpact,
    dueDate: q.dueDate,
    reviewStatus: q.reviewStatus,
    source: { ...q.source },
    legalOrFinancial: q.legalOrFinancial,
    gateCode: q.gateCode,
    answer: q.answer,
    notes: q.notes,
  }));

  return [...raci, ...questions];
}
