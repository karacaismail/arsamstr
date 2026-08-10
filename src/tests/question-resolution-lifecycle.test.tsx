import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { render, screen, cleanup, within, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../app/App';
import { AnswerType, ReviewStatus, questionCompleteness } from '../domain/questions';
import { liveEnterpriseQuestions } from '../services/governanceRecordStore';
import { runModelChecks } from '../services/modelCheckService';

vi.mock('echarts', () => ({
  init: () => ({ setOption() {}, resize() {}, dispose() {}, on() {} }),
  graphic: { clipRectByRect: () => ({}) },
}));

/**
 * W7 — KURUMSAL SORU ÇÖZÜM VE KANIT YAŞAM DÖNGÜSÜ.
 *
 * KAPATILAN BOŞLUK: kurumsal soru kayıtları `arsam.governanceRecords.v1`
 * içinde yaşar ve `answer` / `notes` / `reviewStatus` alanları generic CRUD
 * `update()` yolundan DOĞRUDAN EZİLEBİLİR. Ekleme-yalnız cevap geçmişi, kanıt
 * referans koleksiyonu, cevaplayan/inceleyen izlenebilirliği, kontrollü durum
 * geçişleri, kabul ve yeniden açma gerekçesi, soruya özel model kontrolü ve
 * hazırlık katmanı YOKTUR. `EnterpriseQuestionsPage` kendini "rapor" ilan eder.
 *
 * W7, soru kaydının kimliği üzerinde AYRI, TİPLİ ve KALICI bir çözüm overlay'i
 * (`arsam.questionResolutions.v1`) kurar. Ekran, KPI/filtre/tablo/detay ve model
 * kontrolleri YALNIZ birleşik (effective) yüzeyi okur.
 *
 * W6'DAN AYRILAN NOKTA — KİMLİK EVRENİ DİNAMİKTİR. Kurucu şart katalogu 16
 * satırlık salt-okunur bir .ts dosyasıdır; kurumsal soru kayıtları ise
 * kullanıcının CRUD ekranından oluşturup silebildiği CANLI bir koleksiyondur.
 * Bu yüzden koleksiyon şeması "tam olarak N kayıt / katalogla birebir kimlik
 * kümesi" SÖZLEŞMESİ KURAMAZ: kurallı bir soru silme işlemi, geride kalan
 * overlay kaydını "bozuk yük" ilan edip TÜM uygulamayı kapatırdı. Bunun yerine:
 *   · yapısal bozukluk ve KOPYA kimlik → fail-closed (şema),
 *   · canlı soru kaydı olmayan kimliğe YAZMA → fail-closed (depo yazma yolu),
 *   · yetim (sorusu silinmiş) overlay kaydı → SESSİZCE SİLİNMEZ, ihlal olarak GÖRÜNÜR.
 *
 *  A. Kanon ve overlay — kimlik bağı, içerik kopyalanmaz, tohum nötr/deterministik.
 *  B. Kalıcı çözüm — EKLEME-YALNIZ cevap gönderimleri ve inceleme geçmişi.
 *  C. Yaşam döngüsü ve ATOMİKLİK — geçiş grafiği, cevap tipi doğrulaması, kanıt
 *     zorunluluğu, gerekçe zorunluluğu; reddedilen mutasyon HİÇ iz bırakmaz.
 *  D. Arayüz ve canlı projeksiyon — gerçek etiketli form, Türkçe role=alert /
 *     role=status, canlı KPI/tablo/geçmiş, remount kalıcılığı, canlı model kontrolü.
 *  E. Fail-closed açılış — bozuk/kopya yük hazırlığı engeller, ham bayt korunur,
 *     yazma reddedilir, tohum fallback'i YOKTUR, koruma ekranı görünür.
 *
 * Henüz var olmayan servis/şema modülleri STATİK import EDİLMEZ; `import.meta.glob`
 * üzerinden aranır ki RED, toplama çökmesi değil OKUNABİLİR sözleşme ihlali olsun.
 */

const KEY = 'arsam.questionResolutions.v1';
const LAYER = 'questionResolutions';
const PAGE_PATH = '/kurumsal-sorular';
const GATE_PAGE_PATH = '/strateji/kontrol-duzlemi';

const SERVICE_MODULES = import.meta.glob('../services/*.ts');
const SCHEMA_MODULES = import.meta.glob('../schemas/*.ts');
const STORE_PATH = '../services/questionResolutionStore.ts';
const SCHEMA_PATH = '../schemas/questionResolution.ts';

// ---------------------------------------------------------------------------
// Sözleşme sabitleri
// ---------------------------------------------------------------------------

/** Overlay kaydının TAM alan kümesi — fazlası sözleşme dışıdır. */
const OVERLAY_FIELDS = [
  'id',
  'resolutionStatus',
  'answerSubmissions',
  'reviewEvents',
  'evidenceRefs',
  'reviewer',
  'acceptanceRationale',
  'reopenRationale',
  'provenance',
  'createdAt',
  'updatedAt',
];

const SUBMISSION_FIELDS = ['seq', 'answer', 'answerType', 'answeredBy', 'at', 'evidenceRefs', 'note'];
const REVIEW_EVENT_FIELDS = ['seq', 'from', 'to', 'at', 'actor', 'rationale', 'note'];

/**
 * Soru kaydının İÇERİĞİ — overlay yüküne hiçbir koşulda kopyalanamaz.
 * Kopyalansaydı aynı gerçek iki yerde yaşar, sorunun CRUD ekranından yapılan
 * güncellemesi kalıcı kopyayı sessizce yalanlar ve hangisinin doğru olduğu
 * karar verilemez olurdu.
 */
const QUESTION_ONLY_FIELDS = [
  'category',
  'question',
  'owner',
  'accountable',
  'approver',
  'answerType',
  'evidenceRequirement',
  'decisionImpact',
  'dueDate',
  'reviewStatus',
  'source',
  'legalOrFinancial',
  'gateCode',
  'answer',
  'notes',
  'kind',
];

/** Cevap tipi başına gerçek soru kimlikleri (tohum katalogundan). */
const Q_YES_NO = 'q_icp_3';
const Q_NUMBER = 'q_fm_2';
const Q_AMOUNT = 'q_rev_1';
const Q_DATE = 'q_cf_3';
const Q_TEXT = 'q_st_3';
const Q_DECISION = 'q_st_1';

// ---------------------------------------------------------------------------
// Sözleşme tipleri (test tarafı görünümü)
// ---------------------------------------------------------------------------

interface AnswerSubmission {
  seq: number;
  answer: string;
  answerType: string;
  answeredBy: string;
  at: string;
  evidenceRefs: string[];
  note: string | null;
}
interface ReviewEvent {
  seq: number;
  from: string;
  to: string;
  at: string;
  actor: string;
  rationale: string | null;
  note: string | null;
}
interface OverlayRecord {
  id: string;
  resolutionStatus: string;
  answerSubmissions: AnswerSubmission[];
  reviewEvents: ReviewEvent[];
  evidenceRefs: string[];
  reviewer: string;
  acceptanceRationale: string | null;
  reopenRationale: string | null;
  provenance: string;
  createdAt: string;
  updatedAt: string;
}
interface NewSubmissionInput {
  answer: string;
  answeredBy: string;
  evidenceRefs: string[];
  note: string | null;
}
interface ResolutionInput {
  questionId: string;
  /** Mevcut gönderimler GİRDİYLE değiştirilemez; yalnız YENİ gönderim eklenebilir. */
  newSubmission: NewSubmissionInput | null;
  evidenceRefs: string[];
  reviewer: string;
  resolutionStatus: string;
  transitionActor: string;
  transitionNote: string | null;
  acceptanceRationale: string | null;
  reopenRationale: string | null;
}
interface EffectiveQuestion {
  id: string;
  category: string;
  question: string;
  owner: string;
  accountable: string;
  approver: string;
  answerType: string;
  evidenceRequirement: string;
  decisionImpact: string;
  dueDate: string | null;
  /** KANONİK yaşam döngüsü durumu — overlay'den gelir. */
  reviewStatus: string;
  /** Soru KAYDININ kendi ham alanı — desteklenmemiş iddia olarak görünür kalır. */
  recordReviewStatus: string;
  answer: string | null;
  recordAnswer: string | null;
  answerSubmissions: AnswerSubmission[];
  reviewEvents: ReviewEvent[];
  evidenceRefs: string[];
  reviewer: string;
  acceptanceRationale: string | null;
  reopenRationale: string | null;
  source: { system: string; ref: string; retrievedAt: string | null; verified: boolean };
  legalOrFinancial: boolean;
  gateCode: string | null;
  notes: string | null;
  resolutionProvenance: string;
  resolutionUpdatedAt: string;
}

interface StoreLike {
  all?: () => OverlayRecord[];
  get?: (id: string) => OverlayRecord | undefined;
  resolve?: (input: ResolutionInput) => OverlayRecord;
  reset?: (seed: OverlayRecord[]) => void;
}
interface StoreModule {
  QUESTION_RESOLUTIONS_KEY?: string;
  questionResolutionStore?: StoreLike;
  effectiveQuestions?: () => EffectiveQuestion[];
  useEffectiveQuestions?: () => EffectiveQuestion[];
}
interface SchemaModule {
  seedQuestionResolutions?: (questions: unknown[]) => OverlayRecord[];
  questionResolutionInputOf?: (q: EffectiveQuestion) => ResolutionInput;
  questionResolutionViolations?: (rows: EffectiveQuestion[], orphans: OverlayRecord[]) => string[];
  questionResolutionCounts?: (rows: EffectiveQuestion[]) => Record<string, number>;
  QUESTION_RESOLUTION_SEED_STAMP?: string;
}

// ---------------------------------------------------------------------------
// Modül erişimi — yokluk okunabilir sözleşme ihlali olarak durur
// ---------------------------------------------------------------------------

let sharedStore: StoreModule | null = null;

async function storeModule(): Promise<StoreModule> {
  const loader = SERVICE_MODULES[STORE_PATH];
  expect(
    typeof loader,
    'src/services/questionResolutionStore.ts yok — soru çözüm overlay deposu kurulmamış',
  ).toBe('function');
  const mod = (await loader!()) as StoreModule;
  expect(typeof mod.questionResolutionStore, 'questionResolutionStore dışa açılmalı').toBe('object');
  sharedStore = mod;
  return mod;
}

async function freshStoreModule(): Promise<StoreModule> {
  const loader = SERVICE_MODULES[STORE_PATH];
  expect(
    typeof loader,
    'src/services/questionResolutionStore.ts yok — soru çözüm overlay deposu kurulmamış',
  ).toBe('function');
  return (await loader!()) as StoreModule;
}

async function schemaModule(): Promise<SchemaModule> {
  const loader = SCHEMA_MODULES[SCHEMA_PATH];
  expect(
    typeof loader,
    'src/schemas/questionResolution.ts yok — overlay kayıt şeması kurulmamış',
  ).toBe('function');
  return (await loader!()) as SchemaModule;
}

function api<K extends keyof StoreLike>(s: StoreLike, k: K): NonNullable<StoreLike[K]> {
  expect(typeof s[k], `questionResolutionStore.${String(k)} dışa açılmalı`).toBe('function');
  return s[k] as NonNullable<StoreLike[K]>;
}

function effectiveOf(mod: StoreModule): EffectiveQuestion[] {
  expect(typeof mod.effectiveQuestions, 'effectiveQuestions dışa açılmalı').toBe('function');
  return mod.effectiveQuestions!();
}

function rowOf(mod: StoreModule, id: string): EffectiveQuestion {
  const row = effectiveOf(mod).find((q) => q.id === id);
  expect(row, `birleşik listede soru bulunamadı: ${id}`).toBeTruthy();
  return row as EffectiveQuestion;
}

async function inputOf(row: EffectiveQuestion): Promise<ResolutionInput> {
  const schema = await schemaModule();
  expect(
    typeof schema.questionResolutionInputOf,
    'questionResolutionInputOf dışa açılmalı',
  ).toBe('function');
  return schema.questionResolutionInputOf!(row);
}

/** Depo mutasyonları useSyncExternalStore aboneliklerini senkron bildirir. */
function mutate<T>(fn: () => T): T {
  let out!: T;
  act(() => {
    out = fn();
  });
  return out;
}

function expectRejected(fn: () => unknown, why: string): string {
  let thrown: unknown = null;
  try {
    mutate(fn);
  } catch (err) {
    thrown = err;
  }
  expect(thrown, why).toBeTruthy();
  const issues = (thrown as { issues?: string[] }).issues ?? [(thrown as Error).message ?? ''];
  return issues.join(' | ');
}

/** Reddedilen mutasyon: ham bayt VE effective anlık görüntü birebir aynı kalmalı. */
function expectAtomicRejection(mod: StoreModule, input: ResolutionInput, why: string): string {
  const rawBefore = window.localStorage.getItem(KEY);
  const effBefore = JSON.stringify(effectiveOf(mod));
  const issues = expectRejected(() => api(mod.questionResolutionStore!, 'resolve')(input), why);
  expect(window.localStorage.getItem(KEY), `${why} — ham localStorage değişti`).toBe(rawBefore);
  expect(JSON.stringify(effectiveOf(mod)), `${why} — effective anlık görüntü değişti`).toBe(
    effBefore,
  );
  return issues;
}

/** Serbest metni birebir arayan güvenli kalıp — parantez vb. grup sayılmaz. */
const esc = (v: string): RegExp => new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

async function renderQuestionsPage() {
  const view = renderAt(PAGE_PATH);
  const h1 = await within(view.container).findByRole('heading', { level: 1 });
  expect(h1.textContent ?? '', 'Kurumsal Sorular sayfası açılmıyor').toMatch(/Kurumsal Sorular/i);
  return view;
}

function snapshotLocalStorage(): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const k = window.localStorage.key(i);
    if (k !== null) out.push([k, window.localStorage.getItem(k) as string]);
  }
  return out;
}

function restoreLocalStorage(entries: Array<[string, string]>): void {
  window.localStorage.clear();
  for (const [k, v] of entries) window.localStorage.setItem(k, v);
}

/** Temizlik ASSERTION İÇERMEZ: modüller yokken (RED) sessizce atlanır. */
async function resetSharedOverlay(): Promise<void> {
  const seedLoader = SCHEMA_MODULES[SCHEMA_PATH];
  const store = sharedStore?.questionResolutionStore;
  if (!seedLoader || !store?.reset) return;
  const schema = (await seedLoader()) as SchemaModule;
  if (!schema.seedQuestionResolutions) return;
  mutate(() => store.reset!(schema.seedQuestionResolutions!(liveEnterpriseQuestions())));
}

// ---------------------------------------------------------------------------
// Yaşam döngüsü ilerletici kurucular
// ---------------------------------------------------------------------------

const ANSWERER = 'Yönetici (M. Aydın)';
const REVIEWER = 'Bağımsız İnceleyen (Denetim)';
const ACTOR = 'Ortak Karar Kurulu';

function submission(answer: string, evidenceRefs: string[] = ['KANIT-W7-1']): NewSubmissionInput {
  return { answer, answeredBy: ANSWERER, evidenceRefs, note: 'İlk gönderim' };
}

/** NOT_REVIEWED → ANSWERED */
async function answerIt(
  mod: StoreModule,
  id: string,
  answer: string,
  evidenceRefs: string[] = ['KANIT-W7-1'],
): Promise<void> {
  const base = await inputOf(rowOf(mod, id));
  mutate(() =>
    api(mod.questionResolutionStore!, 'resolve')({
      ...base,
      newSubmission: submission(answer, evidenceRefs),
      resolutionStatus: ReviewStatus.ANSWERED,
      transitionActor: ANSWERER,
    }),
  );
}

/** ANSWERED → IN_REVIEW */
async function reviewIt(mod: StoreModule, id: string): Promise<void> {
  const base = await inputOf(rowOf(mod, id));
  mutate(() =>
    api(mod.questionResolutionStore!, 'resolve')({
      ...base,
      reviewer: REVIEWER,
      resolutionStatus: ReviewStatus.IN_REVIEW,
      transitionActor: ACTOR,
    }),
  );
}

/** IN_REVIEW → ACCEPTED */
async function acceptIt(mod: StoreModule, id: string): Promise<void> {
  const base = await inputOf(rowOf(mod, id));
  mutate(() =>
    api(mod.questionResolutionStore!, 'resolve')({
      ...base,
      reviewer: REVIEWER,
      resolutionStatus: ReviewStatus.ACCEPTED,
      transitionActor: ACTOR,
      acceptanceRationale: 'Kanıt incelendi, cevap kabul edildi.',
    }),
  );
}

/** NOT_REVIEWED → … → ACCEPTED tam yasal zinciri. */
async function acceptFully(mod: StoreModule, id: string, answer: string): Promise<void> {
  await answerIt(mod, id, answer);
  await reviewIt(mod, id);
  await acceptIt(mod, id);
}

// ---------------------------------------------------------------------------
// W7-A · Kanon ve overlay
// ---------------------------------------------------------------------------

describe('W7-A. Kanon ve overlay — soru kaydı içerik sahibi, overlay yalnız çözüm taşır', () => {
  afterEach(async () => {
    cleanup();
    await resetSharedOverlay();
  });

  it('A1. overlay AYRI bir ad alanıdır ve canlı soru kimlik evrenini birebir izler', async () => {
    const mod = await storeModule();
    expect(mod.QUESTION_RESOLUTIONS_KEY, 'çözüm overlay anahtarı dışa açılmalı').toBe(KEY);
    expect(
      mod.QUESTION_RESOLUTIONS_KEY,
      'çözüm overlay’i yönetişim kayıtlarıyla AYNI anahtarı paylaşamaz',
    ).not.toBe('arsam.governanceRecords.v1');

    const questions = liveEnterpriseQuestions();
    expect(questions.length, 'canlı soru kaydı yok — ölçüm anlamsız').toBeGreaterThan(20);

    const records = api(mod.questionResolutionStore!, 'all')();
    expect(
      records.map((r) => r.id),
      'overlay kimlikleri canlı soru kimlikleriyle ve SIRASIYLA birebir örtüşmeli',
    ).toEqual(questions.map((q) => q.id));

    const effective = effectiveOf(mod);
    expect(effective.map((q) => q.id), 'birleşik liste canlı soru evrenini izlemeli').toEqual(
      questions.map((q) => q.id),
    );
    expect(new Set(records.map((r) => r.id)).size, 'kopya kimlik').toBe(records.length);
  });

  it('A2. overlay yükü İKİNCİ KAYNAK yaratmaz: soru içeriği localStorage’a kopyalanmaz', async () => {
    await storeModule();
    const raw = window.localStorage.getItem(KEY);
    expect(raw, 'çözüm overlay’i kalıcı depoda yok').not.toBeNull();
    const payload = JSON.parse(raw as string) as OverlayRecord[];

    for (const record of payload) {
      expect(
        Object.keys(record).sort(),
        `overlay kaydı sözleşme dışı alan taşıyor: ${record.id}`,
      ).toEqual([...OVERLAY_FIELDS].sort());
      for (const forbidden of QUESTION_ONLY_FIELDS) {
        expect(
          Object.prototype.hasOwnProperty.call(record, forbidden),
          `soru içeriği overlay yüküne kopyalanmış (${record.id}.${forbidden}) — ikinci kaynak`,
        ).toBe(false);
      }
    }

    // Soru METNİ hiçbir biçimde kalıcı overlay yüküne sızmamalıdır.
    const questions = liveEnterpriseQuestions();
    for (const q of questions.slice(0, 5)) {
      expect(
        (raw as string).includes(q.question),
        `soru metni overlay yüküne kopyalanmış: ${q.id}`,
      ).toBe(false);
    }
  });

  it('A3. tohum DETERMİNİSTİK ve NÖTR: hiçbir cevap/kabul iddiası ÜRETMEZ', async () => {
    const mod = await storeModule();
    const schema = await schemaModule();
    expect(typeof schema.seedQuestionResolutions, 'seedQuestionResolutions dışa açılmalı').toBe(
      'function',
    );
    expect(
      schema.QUESTION_RESOLUTION_SEED_STAMP,
      'tohum zaman damgası SABİT olmalı (deterministik bayt)',
    ).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const questions = liveEnterpriseQuestions();
    const a = schema.seedQuestionResolutions!(questions);
    const b = schema.seedQuestionResolutions!(questions);
    expect(JSON.stringify(a), 'tohum deterministik değil').toBe(JSON.stringify(b));

    for (const r of a) {
      expect(r.resolutionStatus, 'tohum cevaplanmış/kabul edilmiş iddiası üretiyor').toBe(
        ReviewStatus.NOT_REVIEWED,
      );
      expect(r.answerSubmissions, 'tohum cevap gönderimi uyduruyor').toEqual([]);
      expect(r.reviewEvents, 'tohum inceleme geçmişi uyduruyor').toEqual([]);
      expect(r.evidenceRefs, 'tohum kanıt referansı uyduruyor').toEqual([]);
      expect(r.reviewer, 'tohum inceleyen uyduruyor').toBe('');
      expect(r.acceptanceRationale, 'tohum kabul gerekçesi uyduruyor').toBeNull();
      expect(r.reopenRationale).toBeNull();
      expect(r.provenance, 'tohum kullanıcı kararı gibi işaretlenmiş').toBe('SEED');
    }

    // Birleşik satır tohum durumunda: kanonik durum NOT_REVIEWED, cevap yok.
    const effective = effectiveOf(mod);
    for (const row of effective) {
      expect(row.reviewStatus, `tohum satırı ilerlemiş görünüyor: ${row.id}`).toBe(
        ReviewStatus.NOT_REVIEWED,
      );
      expect(row.answer, `tohum satırı cevap uyduruyor: ${row.id}`).toBeNull();
      expect(row.resolutionProvenance).toBe('SEED');
    }

    // Alan bütünlüğü ölçütü DEĞİŞMEDEN korunur: birleşik satır da ölçülebilir.
    const sample = rowOf(mod, Q_TEXT);
    expect(
      questionCompleteness(sample as never).complete,
      'birleşik satır mevcut alan bütünlüğü sözleşmesini bozuyor',
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// W7-B · Kalıcı çözüm — ekleme-yalnız geçmiş
// ---------------------------------------------------------------------------

describe('W7-B. Kalıcı çözüm — ekleme-yalnız cevap gönderimi ve inceleme geçmişi', () => {
  afterEach(async () => {
    cleanup();
    await resetSharedOverlay();
  });

  it('B1. cevap, kanıt, inceleyen ve durum kalıcıdır; ham bayt sözleşmeye uyar', async () => {
    const mod = await storeModule();
    await answerIt(mod, Q_TEXT, 'Kapsam dışı listesi yönetim kurulunca onaylandı.', [
      'KAPSAM-DISI-2026-11',
      'YK-KARAR-2026-51',
    ]);

    const record = api(mod.questionResolutionStore!, 'get')(Q_TEXT) as OverlayRecord;
    expect(record, 'çözüm kaydı kalıcı değil').toBeTruthy();
    expect(record.resolutionStatus).toBe(ReviewStatus.ANSWERED);
    expect(record.provenance, 'kullanıcı kararı SEED olarak işaretlenmiş').toBe('USER');
    expect(record.answerSubmissions.length, 'cevap gönderimi kalıcı değil').toBe(1);

    const sub = record.answerSubmissions[0];
    expect(Object.keys(sub).sort(), 'gönderim alan kümesi sözleşme dışı').toEqual(
      [...SUBMISSION_FIELDS].sort(),
    );
    expect(sub.seq, 'gönderim sırası 1’den başlamalı').toBe(1);
    expect(sub.answeredBy, 'cevaplayan izlenebilirliği kayboldu').toBe(ANSWERER);
    expect(sub.answerType, 'gönderim anındaki cevap tipi donduruLmalı').toBe(AnswerType.TEXT);
    expect(sub.evidenceRefs).toEqual(['KAPSAM-DISI-2026-11', 'YK-KARAR-2026-51']);
    expect(typeof sub.at, 'gönderim zaman damgası yok').toBe('string');

    expect(record.reviewEvents.length, 'durum geçişi inceleme geçmişine yazılmadı').toBe(1);
    const ev = record.reviewEvents[0];
    expect(Object.keys(ev).sort(), 'inceleme olayı alan kümesi sözleşme dışı').toEqual(
      [...REVIEW_EVENT_FIELDS].sort(),
    );
    expect(ev.from).toBe(ReviewStatus.NOT_REVIEWED);
    expect(ev.to).toBe(ReviewStatus.ANSWERED);
    expect(ev.actor, 'geçişi yapan kişi izlenebilirliği kayboldu').toBe(ANSWERER);

    // CANLI birleşik satır overlay'i okur — soru kaydının ham alanını DEĞİL.
    const row = rowOf(mod, Q_TEXT);
    expect(row.reviewStatus, 'birleşik satır kanonik durumu okumuyor').toBe(ReviewStatus.ANSWERED);
    expect(row.answer, 'birleşik satır son cevabı yansıtmıyor').toBe(
      'Kapsam dışı listesi yönetim kurulunca onaylandı.',
    );
    expect(row.recordReviewStatus, 'soru kaydının HAM alanı görünür kalmalı').toBe(
      ReviewStatus.NOT_REVIEWED,
    );
    expect(row.resolutionProvenance).toBe('USER');
  });

  it('B2. çoklu ardışık cevap gönderimi: sıra önceki en büyük + 1 olarak ilerler', async () => {
    const mod = await storeModule();
    await answerIt(mod, Q_TEXT, 'Birinci taslak cevap.');

    for (const [i, answer] of ['İkinci taslak cevap.', 'Üçüncü taslak cevap.'].entries()) {
      const base = await inputOf(rowOf(mod, Q_TEXT));
      mutate(() =>
        api(mod.questionResolutionStore!, 'resolve')({
          ...base,
          newSubmission: {
            answer,
            answeredBy: ANSWERER,
            evidenceRefs: [`KANIT-TUR-${i + 2}`],
            note: null,
          },
        }),
      );
    }

    const record = api(mod.questionResolutionStore!, 'get')(Q_TEXT) as OverlayRecord;
    expect(record.answerSubmissions.map((s) => s.seq)).toEqual([1, 2, 3]);
    expect(record.answerSubmissions.map((s) => s.answer)).toEqual([
      'Birinci taslak cevap.',
      'İkinci taslak cevap.',
      'Üçüncü taslak cevap.',
    ]);
    expect(rowOf(mod, Q_TEXT).answer, 'kanonik cevap SON gönderim olmalı').toBe(
      'Üçüncü taslak cevap.',
    );
  });

  it('B3. mevcut gönderimler ve inceleme geçmişi EKLEME-YALNIZDIR: girdiyle silinemez', async () => {
    const mod = await storeModule();
    await answerIt(mod, Q_TEXT, 'Kalıcı ilk cevap.');
    await reviewIt(mod, Q_TEXT);

    const before = JSON.parse(
      JSON.stringify(api(mod.questionResolutionStore!, 'get')(Q_TEXT)),
    ) as OverlayRecord;
    expect(before.answerSubmissions.length).toBe(1);
    expect(before.reviewEvents.length).toBe(2);

    // Girdi yüzeyi geçmişi HİÇ taşımaz: alanı zorla eklemek bile geçmişi bozamaz.
    const base = await inputOf(rowOf(mod, Q_TEXT));
    expect(
      Object.prototype.hasOwnProperty.call(base, 'answerSubmissions'),
      'girdi yüzeyi cevap geçmişini taşıyor — ekleme-yalnız sözleşmesi UI nezaketine kalmış',
    ).toBe(false);
    expect(
      Object.prototype.hasOwnProperty.call(base, 'reviewEvents'),
      'girdi yüzeyi inceleme geçmişini taşıyor — ekleme-yalnız sözleşmesi UI nezaketine kalmış',
    ).toBe(false);

    mutate(() =>
      api(mod.questionResolutionStore!, 'resolve')({
        ...(base as ResolutionInput & { answerSubmissions?: unknown; reviewEvents?: unknown }),
        answerSubmissions: [],
        reviewEvents: [],
      } as ResolutionInput),
    );

    const after = api(mod.questionResolutionStore!, 'get')(Q_TEXT) as OverlayRecord;
    expect(after.answerSubmissions, 'cevap geçmişi girdiyle silindi').toEqual(
      before.answerSubmissions,
    );
    expect(
      after.reviewEvents.slice(0, 2),
      'inceleme geçmişi girdiyle silindi/yeniden yazıldı',
    ).toEqual(before.reviewEvents);
  });

  it('B4. AYNI DURUM güncellemesi inceleme geçmişine SAHTE geçiş yazmaz', async () => {
    const mod = await storeModule();
    await answerIt(mod, Q_TEXT, 'İlk cevap.');
    const eventsAfterAnswer = (
      api(mod.questionResolutionStore!, 'get')(Q_TEXT) as OverlayRecord
    ).reviewEvents.length;

    const base = await inputOf(rowOf(mod, Q_TEXT));
    mutate(() =>
      api(mod.questionResolutionStore!, 'resolve')({
        ...base,
        evidenceRefs: [...base.evidenceRefs, 'EK-KANIT-1'],
      }),
    );

    const record = api(mod.questionResolutionStore!, 'get')(Q_TEXT) as OverlayRecord;
    expect(
      record.reviewEvents.length,
      'aynı durum güncellemesi geçmişe sahte bir geçiş olayı yazdı',
    ).toBe(eventsAfterAnswer);
    expect(record.evidenceRefs, 'kanıt güncellemesi kalıcı değil').toContain('EK-KANIT-1');
  });
});

// ---------------------------------------------------------------------------
// W7-C · Yaşam döngüsü ve atomiklik
// ---------------------------------------------------------------------------

describe('W7-C. Yaşam döngüsü ve ATOMİKLİK — kural depo yazma yolunda zorunlu', () => {
  afterEach(async () => {
    cleanup();
    await resetSharedOverlay();
  });

  it('C1. yasa dışı durum sıçraması reddedilir; ham depo ve effective anlık görüntü değişmez', async () => {
    const mod = await storeModule();
    const base = await inputOf(rowOf(mod, Q_TEXT));

    // NOT_REVIEWED → ACCEPTED doğrudan sıçraması yasa dışıdır.
    const issues = expectAtomicRejection(
      mod,
      {
        ...base,
        resolutionStatus: ReviewStatus.ACCEPTED,
        transitionActor: ACTOR,
        acceptanceRationale: 'Doğrudan kabul.',
        reviewer: REVIEWER,
      },
      'NOT_REVIEWED → ACCEPTED sıçraması kabul edildi',
    );
    expect(issues, 'Türkçe geçiş hatası yok').toMatch(/geçiş|geçilemez/i);

    // NOT_REVIEWED → IN_REVIEW de yasa dışıdır (önce cevap gerekir).
    expectAtomicRejection(
      mod,
      { ...base, resolutionStatus: ReviewStatus.IN_REVIEW, transitionActor: ACTOR },
      'NOT_REVIEWED → IN_REVIEW sıçraması kabul edildi',
    );

    // ANSWERED → ACCEPTED doğrudan sıçraması da yasa dışıdır.
    await answerIt(mod, Q_TEXT, 'Cevap verildi.');
    const answered = await inputOf(rowOf(mod, Q_TEXT));
    expectAtomicRejection(
      mod,
      {
        ...answered,
        resolutionStatus: ReviewStatus.ACCEPTED,
        transitionActor: ACTOR,
        reviewer: REVIEWER,
        acceptanceRationale: 'İncelemesiz kabul.',
      },
      'ANSWERED → ACCEPTED sıçraması kabul edildi (inceleme atlandı)',
    );
  });

  it('C2. cevap gönderimi olmadan ANSWERED yazılamaz; cevap tipi ZORUNLU doğrulanır', async () => {
    const mod = await storeModule();

    const bare = await inputOf(rowOf(mod, Q_TEXT));
    const issues = expectAtomicRejection(
      mod,
      { ...bare, resolutionStatus: ReviewStatus.ANSWERED, transitionActor: ANSWERER },
      'gönderimsiz ANSWERED kabul edildi',
    );
    expect(issues, 'Türkçe cevap gönderimi hatası yok').toMatch(/cevap/i);

    // Cevap tipi doğrulaması — her tip için AYRI ve gerçek.
    const cases: Array<[string, string, RegExp]> = [
      [Q_YES_NO, 'belki', /Evet|Hayır/i],
      [Q_NUMBER, 'çok fazla', /sayı/i],
      [Q_AMOUNT, '-1250', /tutar|negatif/i],
      [Q_DATE, '31/12/2026', /tarih|YYYY-AA-GG/i],
    ];
    for (const [qid, badAnswer, pattern] of cases) {
      const base = await inputOf(rowOf(mod, qid));
      const msg = expectAtomicRejection(
        mod,
        {
          ...base,
          newSubmission: submission(badAnswer),
          resolutionStatus: ReviewStatus.ANSWERED,
          transitionActor: ANSWERER,
        },
        `${qid}: cevap tipine aykırı cevap kabul edildi ("${badAnswer}")`,
      );
      expect(msg, `${qid}: Türkçe cevap tipi hatası beklenen kalıbı taşımıyor`).toMatch(pattern);
    }

    // Tipe UYAN cevaplar kabul edilir.
    await answerIt(mod, Q_YES_NO, 'Evet');
    await answerIt(mod, Q_NUMBER, '12');
    await answerIt(mod, Q_AMOUNT, '1250000');
    await answerIt(mod, Q_DATE, '2027-03-31');
    for (const qid of [Q_YES_NO, Q_NUMBER, Q_AMOUNT, Q_DATE]) {
      expect(rowOf(mod, qid).reviewStatus, `${qid}: geçerli cevap ANSWERED yapmadı`).toBe(
        ReviewStatus.ANSWERED,
      );
    }
  });

  it('C3. ACCEPTED her eksik önkoşul için AYRI AYRI ve atomik olarak reddedilir', async () => {
    const mod = await storeModule();
    await answerIt(mod, Q_TEXT, 'İncelemeye hazır cevap.', []);
    await reviewIt(mod, Q_TEXT);

    const ready = await inputOf(rowOf(mod, Q_TEXT));
    const full: ResolutionInput = {
      ...ready,
      reviewer: REVIEWER,
      evidenceRefs: ['KABUL-KANIT-1'],
      resolutionStatus: ReviewStatus.ACCEPTED,
      transitionActor: ACTOR,
      acceptanceRationale: 'Kanıt incelendi.',
    };

    // (a) gerekçesiz kabul
    expect(
      expectAtomicRejection(mod, { ...full, acceptanceRationale: null }, 'gerekçesiz kabul geçti'),
      'Türkçe kabul gerekçesi hatası yok',
    ).toMatch(/gerekçe/i);

    // (b) kanıtsız kabul — sorunun KENDİ kanıt gereksinimi zorunlu kılar
    expect(
      expectAtomicRejection(mod, { ...full, evidenceRefs: [] }, 'kanıtsız kabul geçti'),
      'Türkçe kanıt hatası yok',
    ).toMatch(/kanıt/i);

    // (c) inceleyensiz kabul
    expect(
      expectAtomicRejection(mod, { ...full, reviewer: '   ' }, 'inceleyensiz kabul geçti'),
      'Türkçe inceleyen hatası yok',
    ).toMatch(/inceleyen/i);

    // (d) geçişi yapan belirtilmeden kabul
    expect(
      expectAtomicRejection(mod, { ...full, transitionActor: '' }, 'aktörsüz geçiş geçti'),
      'Türkçe geçiş aktörü hatası yok',
    ).toMatch(/yapan|aktör/i);

    // (e) tamamı sağlanınca KABUL edilir ve kalıcı olur
    mutate(() => api(mod.questionResolutionStore!, 'resolve')(full));
    const row = rowOf(mod, Q_TEXT);
    expect(row.reviewStatus, 'tam önkoşullu kabul reddedildi').toBe(ReviewStatus.ACCEPTED);
    expect(row.acceptanceRationale).toBe('Kanıt incelendi.');
    expect(row.evidenceRefs).toContain('KABUL-KANIT-1');
  });

  it('C4. KABUL EDİLMİŞ sorunun SON kanıtı aynı-durum güncellemesiyle silinemez', async () => {
    const mod = await storeModule();
    await answerIt(mod, Q_TEXT, 'Kanıtlı cevap.', []);
    await reviewIt(mod, Q_TEXT);
    const ready = await inputOf(rowOf(mod, Q_TEXT));
    mutate(() =>
      api(mod.questionResolutionStore!, 'resolve')({
        ...ready,
        reviewer: REVIEWER,
        evidenceRefs: ['TEK-KABUL-KANITI'],
        resolutionStatus: ReviewStatus.ACCEPTED,
        transitionActor: ACTOR,
        acceptanceRationale: 'Kabul gerekçesi.',
      }),
    );

    // ACCEPTED → ACCEPTED aynı-durum güncellemesi son kanıtı SİLEMEZ.
    const accepted = await inputOf(rowOf(mod, Q_TEXT));
    const issues = expectAtomicRejection(
      mod,
      { ...accepted, evidenceRefs: [], transitionActor: ACTOR },
      'kabul edilmiş sorunun SON kanıtı aynı-durum güncellemesiyle silindi',
    );
    expect(issues, 'Türkçe kanıt koruma hatası yok').toMatch(/kanıt/i);

    // Kabul gerekçesi de boşaltılamaz.
    expectAtomicRejection(
      mod,
      { ...accepted, acceptanceRationale: '   ', transitionActor: ACTOR },
      'kabul gerekçesi aynı-durum güncellemesiyle boşaltıldı',
    );
  });

  it('C5. REOPENED gerekçesiz reddedilir; gerekçeyle yasal geçişi izler ve geçmiş korunur', async () => {
    const mod = await storeModule();
    await acceptFully(mod, Q_TEXT, 'Kabul edilecek cevap.');

    const accepted = await inputOf(rowOf(mod, Q_TEXT));
    const issues = expectAtomicRejection(
      mod,
      { ...accepted, resolutionStatus: ReviewStatus.REOPENED, transitionActor: ACTOR },
      'gerekçesiz yeniden açma kabul edildi',
    );
    expect(issues, 'Türkçe yeniden açma gerekçesi hatası yok').toMatch(/yeniden açma|gerekçe/i);

    mutate(() =>
      api(mod.questionResolutionStore!, 'resolve')({
        ...accepted,
        resolutionStatus: ReviewStatus.REOPENED,
        transitionActor: ACTOR,
        reopenRationale: 'Yeni mevzuat kanıtı geçersiz kıldı.',
      }),
    );
    const reopened = rowOf(mod, Q_TEXT);
    expect(reopened.reviewStatus).toBe(ReviewStatus.REOPENED);
    expect(reopened.reopenRationale).toBe('Yeni mevzuat kanıtı geçersiz kıldı.');
    expect(
      reopened.answerSubmissions.length,
      'yeniden açma cevap geçmişini sildi',
    ).toBeGreaterThan(0);
    expect(
      reopened.reviewEvents.map((e) => e.to),
      'inceleme geçmişi tam yaşam döngüsünü taşımıyor',
    ).toEqual([
      ReviewStatus.ANSWERED,
      ReviewStatus.IN_REVIEW,
      ReviewStatus.ACCEPTED,
      ReviewStatus.REOPENED,
    ]);

    // REOPENED → ANSWERED yeni gönderim ister; gönderimsiz reddedilir.
    const afterReopen = await inputOf(rowOf(mod, Q_TEXT));
    expectAtomicRejection(
      mod,
      { ...afterReopen, resolutionStatus: ReviewStatus.ANSWERED, transitionActor: ANSWERER },
      'yeniden açılan soru YENİ cevap gönderimi olmadan ANSWERED yapıldı',
    );

    mutate(() =>
      api(mod.questionResolutionStore!, 'resolve')({
        ...afterReopen,
        newSubmission: submission('Güncellenmiş cevap.', ['YENI-KANIT-1']),
        resolutionStatus: ReviewStatus.ANSWERED,
        transitionActor: ANSWERER,
      }),
    );
    expect(rowOf(mod, Q_TEXT).reviewStatus).toBe(ReviewStatus.ANSWERED);
  });

  it('C6. BİLİNMEYEN soru kimliğine yazma fail-closed reddedilir', async () => {
    const mod = await storeModule();
    const base = await inputOf(rowOf(mod, Q_TEXT));

    for (const badId of ['', 'q_bilinmeyen_9999', 'raci_1']) {
      const issues = expectAtomicRejection(
        mod,
        { ...base, questionId: badId },
        `bilinmeyen soru kimliğine yazma kabul edildi: "${badId}"`,
      );
      expect(issues, `"${badId}" için Türkçe kimlik hatası yok`).toMatch(/soru|bulunamadı/i);
    }
  });

  it('C7. sorusu SİLİNMİŞ overlay kaydı sessizce SİLİNMEZ; yetim olarak GÖRÜNÜR kalır', async () => {
    const mod = await storeModule();
    const schema = await schemaModule();
    expect(
      typeof schema.questionResolutionViolations,
      'questionResolutionViolations dışa açılmalı',
    ).toBe('function');

    await acceptFully(mod, Q_TEXT, 'Silinmeden önceki cevap.');

    const { governanceRecordStore } = await import('../services/governanceRecordStore');
    mutate(() => governanceRecordStore.remove(Q_TEXT));
    try {
      const records = api(mod.questionResolutionStore!, 'all')();
      expect(
        records.some((r) => r.id === Q_TEXT),
        'sorusu silinen çözüm kaydı sessizce yok edildi — kullanıcı verisi kaybı',
      ).toBe(true);
      expect(
        effectiveOf(mod).some((q) => q.id === Q_TEXT),
        'silinmiş soru birleşik listede canlı soru gibi sunuluyor',
      ).toBe(false);

      const orphans = records.filter((r) => !effectiveOf(mod).some((q) => q.id === r.id));
      const violations = schema.questionResolutionViolations!(effectiveOf(mod), orphans);
      expect(
        violations.join(' | '),
        'yetim çözüm kaydı hiçbir yüzeyde görünmüyor',
      ).toMatch(esc(Q_TEXT));
    } finally {
      // Soru kaydını geri yükle: sonraki testler canlı evreni tam bulmalı.
      const { seedGovernanceRecords } = await import('../schemas/governanceRecords');
      mutate(() => governanceRecordStore.reset(seedGovernanceRecords()));
    }
  });
});

// ---------------------------------------------------------------------------
// W7-D · Sayfa — gerçek form, canlı projeksiyon, canlı model kontrolü
// ---------------------------------------------------------------------------

describe('W7-D. Sayfa — gerçek form, canlı KPI/tablo/geçmiş, canlı model kontrolü', () => {
  afterEach(async () => {
    cleanup();
    await resetSharedOverlay();
  });

  it('D1. çözüm yönetim formu gerçek etiketli ve klavye erişilebilir alanlar taşır', async () => {
    await storeModule();
    const { container } = await renderQuestionsPage();
    const scope = within(container);

    // Sayfa artık kendini SALT rapor ilan edemez.
    expect(
      container.textContent ?? '',
      'sayfa hâlâ “bu ekran bir rapordur” diyor — canlı çözüm yüzeyi yok',
    ).not.toMatch(/Bu ekran bir rapordur/i);

    for (const label of [
      /^Çözülecek soru$/i,
      /^Yeni cevap gönderimi — cevap$/i,
      /^Yeni cevap gönderimi — cevaplayan$/i,
      /^Yeni cevap gönderimi — kanıt referansları$/i,
      /^Genel kanıt referansları$/i,
      /^İnceleyen$/i,
      /^Çözüm durumu$/i,
      /^Durum değişikliğini yapan$/i,
      /^Kabul gerekçesi$/i,
      /^Yeniden açma gerekçesi$/i,
    ]) {
      const el = scope.getByLabelText(label);
      expect(el, `etiketli form alanı yok: ${label}`).toBeTruthy();
      expect(
        ['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName),
        `form alanı gerçek bir kontrol değil: ${label}`,
      ).toBe(true);
    }

    expect(
      scope.getByRole('button', { name: /Soru çözümünü kaydet/i }),
      'kaydetme eylemi yok',
    ).toBeTruthy();

    // Durum seçeneği kanonik Türkçe etiketleri taşır.
    const statusSelect = scope.getByLabelText(/Çözüm durumu/i) as HTMLSelectElement;
    expect(Array.from(statusSelect.options).map((o) => o.value).sort()).toEqual(
      Object.values(ReviewStatus).sort(),
    );
  });

  it('D2. geçersiz kayıt Türkçe ALAN BAZLI role=alert özetiyle reddedilir; depo değişmez', async () => {
    const mod = await storeModule();
    const user = userEvent.setup();
    const { container } = await renderQuestionsPage();
    const scope = within(container);

    const rawBefore = window.localStorage.getItem(KEY);

    await user.selectOptions(scope.getByLabelText(/Çözülecek soru/i), Q_YES_NO);
    await user.type(scope.getByLabelText(/^Yeni cevap gönderimi — cevap$/i), 'belki');
    await user.type(scope.getByLabelText(/^Yeni cevap gönderimi — cevaplayan$/i), ANSWERER);
    await user.selectOptions(scope.getByLabelText(/Çözüm durumu/i), ReviewStatus.ANSWERED);
    await user.type(scope.getByLabelText(/Durum değişikliğini yapan/i), ANSWERER);
    await user.click(scope.getByRole('button', { name: /Soru çözümünü kaydet/i }));

    const alert = await scope.findByRole('alert');
    expect(alert.textContent ?? '', 'Türkçe alan bazlı hata özeti yok').toMatch(/Evet|Hayır/i);
    expect(window.localStorage.getItem(KEY), 'reddedilen form depoya yazdı').toBe(rawBefore);
    expect(rowOf(mod, Q_YES_NO).reviewStatus).toBe(ReviewStatus.NOT_REVIEWED);
  });

  it('D3. geçerli kayıt: role=status duyurusu, canlı KPI/tablo/geçmiş ve REMOUNT kalıcılığı', async () => {
    const mod = await storeModule();
    const user = userEvent.setup();
    const view = await renderQuestionsPage();
    const scope = within(view.container);

    await user.selectOptions(scope.getByLabelText(/Çözülecek soru/i), Q_YES_NO);
    await user.type(scope.getByLabelText(/^Yeni cevap gönderimi — cevap$/i), 'Evet');
    await user.type(scope.getByLabelText(/^Yeni cevap gönderimi — cevaplayan$/i), ANSWERER);
    await user.type(
      scope.getByLabelText(/Yeni cevap gönderimi — kanıt referansları/i),
      'ICP-GORUSME-2026-11',
    );
    await user.selectOptions(scope.getByLabelText(/Çözüm durumu/i), ReviewStatus.ANSWERED);
    await user.type(scope.getByLabelText(/Durum değişikliğini yapan/i), ANSWERER);
    await user.click(scope.getByRole('button', { name: /Soru çözümünü kaydet/i }));

    const announcement = await scope.findByText(/Soru çözümü kaydedildi/i);
    expect(
      announcement.closest('[role="status"]'),
      'kayıt duyurusu erişilebilir status bölgesinde yapılmalı',
    ).toBeTruthy();

    // Kalıcı bayt gerçekten yazıldı.
    const payload = JSON.parse(window.localStorage.getItem(KEY) as string) as OverlayRecord[];
    const stored = payload.find((r) => r.id === Q_YES_NO);
    expect(stored?.resolutionStatus, 'form kaydı kalıcı değil').toBe(ReviewStatus.ANSWERED);
    expect(stored?.answerSubmissions.length).toBe(1);
    expect(stored?.answerSubmissions[0].evidenceRefs).toEqual(['ICP-GORUSME-2026-11']);

    // Canlı KPI cevaplanan sayısını gösterir.
    await waitFor(() =>
      expect(
        view.container.textContent ?? '',
        'canlı KPI/etiket cevaplanan soruyu göstermiyor',
      ).toMatch(/Cevaplandı/i),
    );

    // REMOUNT: taze render aynı kaydı okur.
    view.unmount();
    const again = await renderQuestionsPage();
    await waitFor(() =>
      expect(
        again.container.textContent ?? '',
        'remount sonrası cevap geçmişi kayboldu',
      ).toMatch(/ICP-GORUSME-2026-11/),
    );
    expect(rowOf(mod, Q_YES_NO).reviewStatus).toBe(ReviewStatus.ANSWERED);
  });

  it('D4. cevap ve inceleme GEÇMİŞİ ekranda görünür; dürüst sınır metni korunur', async () => {
    const mod = await storeModule();
    await acceptFully(mod, Q_TEXT, 'Kapsam dışı listesi onaylandı.');

    const { container } = await renderQuestionsPage();
    const text = container.textContent ?? '';

    expect(text, 'cevap gönderim geçmişi ekranda yok').toMatch(/Kapsam dışı listesi onaylandı\./);
    expect(text, 'cevaplayan izlenebilirliği ekranda yok').toMatch(esc(ANSWERER));
    expect(text, 'inceleyen izlenebilirliği ekranda yok').toMatch(esc(REVIEWER));
    expect(text, 'kabul gerekçesi ekranda yok').toMatch(/Kanıt incelendi, cevap kabul edildi\./);

    // Dürüstlük sınırı korunur.
    expect(text, 'tarayıcı-içi kalıcılık sınırı metni kayboldu').toMatch(
      /tarayıc[ıi]|kalıcı depo/i,
    );
    expect(text, 'hukuki/mali uzman uyarısı kayboldu').toMatch(/hukuk|mali/i);
  });

  it('D5. model kontrolü ve kapı ekranı CANLI overlay’den türer, ham soru alanından DEĞİL', async () => {
    const mod = await storeModule();

    const before = runModelChecks().find((c) => c.id === 'chk_question_resolution');
    expect(before, 'soru çözümüne dair model kontrolü YOK').toBeTruthy();
    expect(before!.sourceRefs.join(' '), 'model kontrolü canlı overlay anahtarını anmıyor').toMatch(
      new RegExp(KEY.replace(/\./g, '\\.')),
    );
    const acceptedBefore = Number(/kabul edilen: (\d+)/i.exec(before!.detail)?.[1] ?? '-1');
    expect(acceptedBefore, 'model kontrolü kabul edilen sayısını raporlamıyor').toBeGreaterThanOrEqual(
      0,
    );

    await acceptFully(mod, Q_DECISION, 'Beachhead segmenti seçildi.');

    const after = runModelChecks().find((c) => c.id === 'chk_question_resolution');
    const acceptedAfter = Number(/kabul edilen: (\d+)/i.exec(after!.detail)?.[1] ?? '-1');
    expect(
      acceptedAfter,
      'model kontrolü CANLI overlay’i okumuyor — kabul sayısı değişmedi',
    ).toBe(acceptedBefore + 1);

    // Kapı ekranı da kanonik çözüm durumunu okur (ham soru alanını değil).
    const gateView = renderAt(GATE_PAGE_PATH);
    await within(gateView.container).findByRole('heading', { level: 1 });
    await waitFor(() =>
      expect(
        gateView.container.textContent ?? '',
        'Stratejik Kontrol Düzlemi kapı soruları kanonik çözüm durumunu okumuyor',
      ).toMatch(/Kabul Edildi/i),
    );
  });
});

// ---------------------------------------------------------------------------
// W7-E · Fail-closed açılış — taze modül alanı
// ---------------------------------------------------------------------------

describe('W7-E. Fail-closed açılış — TAZE modül alanı', () => {
  let baseline: Array<[string, string]> = [];

  /**
   * Üretim sırası birebir: taze runtime → hazırlık → (isteğe bağlı ham yük) →
   * ÇEKİRDEK store değerlendirmesi. Soru çözüm katmanı çekirdek değerlendirmede
   * kaydolmalıdır; gezinmeye bağlı kayıt, hiç ziyaret edilmeyen sayfanın engelini
   * sonsuza dek gizlerdi.
   */
  async function bootFresh(opts: { ready: boolean; keepStorage?: boolean; prepare?: () => void }) {
    vi.resetModules();
    if (!opts.keepStorage) window.localStorage.clear();
    const runtime = await import('../services/runtimeReadiness');
    if (opts.ready) runtime.declareTestRuntimeReady();
    opts.prepare?.();
    await import('../services/store');
    return runtime;
  }

  beforeAll(() => {
    baseline = snapshotLocalStorage();
  });

  afterEach(() => {
    cleanup();
    restoreLocalStorage(baseline);
  });

  afterAll(async () => {
    vi.resetModules();
    restoreLocalStorage(baseline);
    const runtime = await import('../services/runtimeReadiness');
    runtime.declareTestRuntimeReady();
  });

  const STAMP = '2026-08-10T00:00:00.000Z';
  const LEAK_MARKER = 'SORU-SIZINTI-1';

  function overlayRecord(id: string): OverlayRecord {
    return {
      id,
      resolutionStatus: ReviewStatus.NOT_REVIEWED,
      answerSubmissions: [],
      reviewEvents: [],
      evidenceRefs: [],
      reviewer: '',
      acceptanceRationale: null,
      reopenRationale: null,
      provenance: 'SEED',
      createdAt: STAMP,
      updatedAt: STAMP,
    };
  }

  function baseOverlay(): OverlayRecord[] {
    return liveEnterpriseQuestions().map((q) => overlayRecord(q.id));
  }

  /** İlk kayda ayırt edici iz basar — sızarsa effective listede YAKALANIR. */
  function withLeakMarker(records: OverlayRecord[]): OverlayRecord[] {
    const out = records.map((r) => ({ ...r, evidenceRefs: [...r.evidenceRefs] }));
    if (out[0]) out[0] = { ...out[0], evidenceRefs: [LEAK_MARKER] };
    return out;
  }

  async function expectFailClosed(records: unknown, label: string): Promise<void> {
    const rawPayload = JSON.stringify(
      Array.isArray(records) ? withLeakMarker(records as OverlayRecord[]) : records,
      null,
      2,
    );
    const runtime = await bootFresh({
      ready: true,
      prepare: () => window.localStorage.setItem(KEY, rawPayload),
    });

    // 1) Küresel hazırlık fail-closed.
    const readiness = runtime.getRuntimeReadiness();
    expect(readiness.status, `${label}: bozuk yük hazır sayıldı`).toBe('blocked');
    const layer = readiness.blockages.find((b) => b.layer === LAYER);
    expect(layer, `${label}: engel ${LAYER} katmanından doğmadı`).toBeTruthy();
    expect(layer!.reason, `${label}: engel sebebi corrupt-payload olmalı`).toBe('corrupt-payload');

    // 2) Kullanıcının ham bayt'ları AYNEN korunur — sessiz onarım/reseed yok.
    expect(window.localStorage.getItem(KEY), `${label}: ham localStorage yükü değiştirildi`).toBe(
      rawPayload,
    );

    // 3) Yük güvenilir veri gibi SUNULMAZ.
    const store = await freshStoreModule();
    expect(
      api(store.questionResolutionStore!, 'all')(),
      `${label}: bozuk yük depo listesinde güvenilir veri gibi sunuldu`,
    ).toEqual([]);
    const effective = effectiveOf(store);
    expect(
      effective.some((q) => q.evidenceRefs.includes(LEAK_MARKER)),
      `${label}: reddedilen yükün kaydı birleşik listeye sızdı`,
    ).toBe(false);
    expect(
      effective.every((q) => q.resolutionProvenance === 'SEED'),
      `${label}: engelli katmanda satırlar kullanıcı kararı gibi işaretlendi`,
    ).toBe(true);

    // 4) Yazma kapısı AÇILMAZ.
    let thrown: unknown = null;
    try {
      const first = effective[0];
      const schema = await schemaModule();
      api(store.questionResolutionStore!, 'resolve')(schema.questionResolutionInputOf!(first));
    } catch (err) {
      thrown = err;
    }
    expect(thrown, `${label}: engelli katmanda yazma sessizce geçti`).toBeTruthy();
  }

  it('E1. HAZIR açılışta overlay tohumu ÇEKİRDEK store değerlendirmesiyle bir kez yazılır', async () => {
    await bootFresh({ ready: true });
    const raw = window.localStorage.getItem(KEY);
    expect(raw, 'çekirdek değerlendirme soru çözüm tohumunu yazmalı').not.toBeNull();
    const parsed = JSON.parse(raw as string) as OverlayRecord[];
    const questions = JSON.parse(
      window.localStorage.getItem('arsam.governanceRecords.v1') as string,
    ) as Array<{ id: string; kind: string }>;
    const questionIds = questions.filter((r) => r.kind === 'QUESTION').map((r) => r.id);
    expect(parsed.map((r) => r.id), 'tohum canlı soru evrenini izlemiyor').toEqual(questionIds);
  });

  it('E2. hazırlık HİÇ belirlenmemişken anahtar yok — ama katman GERÇEKTEN sahiplenilmiştir', async () => {
    const runtime = await bootFresh({ ready: false });
    expect(
      window.localStorage.getItem(KEY),
      'hazırlık belirlenmeden tohum yazıldı — engel görünmez olurdu',
    ).toBeNull();
    const readiness = runtime.getRuntimeReadiness();
    expect(readiness.status).toBe('uninitialized');

    // Katman kayıtlıdır: hazırlık verildiğinde engel bu katmandan doğabilir.
    runtime.declareTestRuntimeReady();
    window.localStorage.setItem(KEY, '{bozuk');
    vi.resetModules();
    const runtime2 = await import('../services/runtimeReadiness');
    runtime2.declareTestRuntimeReady();
    await import('../services/store');
    expect(
      runtime2.getRuntimeReadiness().blockages.some((b) => b.layer === LAYER),
      `${LAYER} katmanı küresel hazırlığa hiç bağlanmamış`,
    ).toBe(true);
  });

  it('E3. geçerli çözüm kaydı taze modül alanında da kalıcıdır (gerçek persist yolu)', async () => {
    await bootFresh({ ready: true });
    const store = await freshStoreModule();
    const schema = await schemaModule();
    const first = effectiveOf(store).find((q) => q.answerType === AnswerType.TEXT);
    expect(first, 'TEXT tipli canlı soru yok').toBeTruthy();

    mutate(() =>
      api(store.questionResolutionStore!, 'resolve')({
        ...schema.questionResolutionInputOf!(first as EffectiveQuestion),
        newSubmission: {
          answer: 'Taze alanda verilen cevap.',
          answeredBy: ANSWERER,
          evidenceRefs: ['TAZE-KANIT-1'],
          note: null,
        },
        resolutionStatus: ReviewStatus.ANSWERED,
        transitionActor: ANSWERER,
      }),
    );

    const payload = JSON.parse(window.localStorage.getItem(KEY) as string) as OverlayRecord[];
    const stored = payload.find((r) => r.id === (first as EffectiveQuestion).id);
    expect(stored?.answerSubmissions[0]?.answer, 'gerçek persist yolu yazmadı').toBe(
      'Taze alanda verilen cevap.',
    );
    expect(stored?.provenance).toBe('USER');
  });

  it('E4. JSON olmayan yük fail-closed: katman engellenir, ham bayt korunur, yazma reddedilir', async () => {
    await expectFailClosed('{bu json değil', 'JSON olmayan yük');
  });

  it('E5. KOPYA kimlik taşıyan yük fail-closed', async () => {
    const base = baseOverlay();
    expect(base.length, 'taban yük boş — ölçüm anlamsız').toBeGreaterThan(2);
    const dup = [...base];
    dup[1] = { ...dup[1], id: dup[0].id };
    await expectFailClosed(dup, 'kopya kimlik');
  });

  it('E6. YAPISAL olarak eksik kayıt / gönderim / inceleme olayı yükleri fail-closed', async () => {
    const withoutField = baseOverlay();
    const stripped = { ...withoutField[0] } as Partial<OverlayRecord>;
    delete stripped.reviewEvents;
    await expectFailClosed([stripped, ...withoutField.slice(1)], 'zorunlu alanı olmayan kayıt');

    const badSubmission = baseOverlay();
    badSubmission[0] = {
      ...badSubmission[0],
      answerSubmissions: [
        { seq: 1, answer: 'x', answerType: AnswerType.TEXT, answeredBy: 'a', at: '', evidenceRefs: [], note: null },
      ],
    };
    await expectFailClosed(badSubmission, 'zaman damgasız cevap gönderimi');

    const badSeq = baseOverlay();
    badSeq[0] = {
      ...badSeq[0],
      answerSubmissions: [
        { seq: 2, answer: 'x', answerType: AnswerType.TEXT, answeredBy: 'a', at: STAMP, evidenceRefs: [], note: null },
      ],
    };
    await expectFailClosed(badSeq, 'sırası 1’den başlamayan gönderim geçmişi');

    const badEvent = baseOverlay();
    badEvent[0] = {
      ...badEvent[0],
      reviewEvents: [
        { seq: 1, from: 'YOK_BOYLE_DURUM', to: ReviewStatus.ANSWERED, at: STAMP, actor: 'a', rationale: null, note: null },
      ],
    };
    await expectFailClosed(badEvent, 'numaralandırma dışı inceleme olayı');
  });

  it('E7. bozuk yük kullanıcıya GÖRÜNÜR Türkçe koruma ekranı üretir', async () => {
    await bootFresh({
      ready: true,
      prepare: () => window.localStorage.setItem(KEY, '{bozuk'),
    });
    render(
      <MemoryRouter initialEntries={[PAGE_PATH]}>
        <App />
      </MemoryRouter>,
    );
    const text = document.body.textContent ?? '';
    expect(text, 'bozuk yük kullanıcıya görünmüyor').toMatch(/okunam|korumada|düzenleme kapalı/i);
    expect(
      screen.queryByRole('button', { name: /Soru çözümünü kaydet/i }),
      'engelli katmanda kaydetme eylemi hâlâ sunuluyor',
    ).toBeNull();
  });

  it('E8. YAPISAL geçerli ama İŞ KURALINA aykırı dış kayıt bozuk sayılmaz; ihlal GÖRÜNÜR olur', async () => {
    const smuggled = baseOverlay();
    // Kanıtsız, gerekçesiz, gönderimsiz KABUL — dışarıdan sızmış ihlalli kayıt.
    smuggled[0] = {
      ...smuggled[0],
      resolutionStatus: ReviewStatus.ACCEPTED,
      reviewer: '',
      acceptanceRationale: null,
    };
    await bootFresh({
      ready: true,
      prepare: () => window.localStorage.setItem(KEY, JSON.stringify(smuggled, null, 2)),
    });
    const runtime = await import('../services/runtimeReadiness');
    expect(
      runtime.getRuntimeReadiness().status,
      'iş kuralına aykırı ama yapısal olarak sağlam kayıt “bozuk” ilan edildi — okunabilir kalmalıydı',
    ).toBe('ready');

    const store = await freshStoreModule();
    const schema = await schemaModule();
    const violations = schema.questionResolutionViolations!(effectiveOf(store), []);
    expect(
      violations.join(' | '),
      'kanıtsız/gerekçesiz KABUL ihlali hiçbir yüzeyde görünmüyor',
    ).toMatch(esc(smuggled[0].id));
  });
});
