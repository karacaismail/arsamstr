import { useSyncExternalStore } from 'react';
import { LocalStorageRepository, type RepositoryReadiness } from '../repositories/repository';
import {
  GOVERNANCE_SEED_STAMP,
  GovernanceRecordKind,
  governanceRecordArraySchema,
  governanceRecordSchema,
  isQuestionRecord,
  isRaciRecord,
  seedGovernanceRecords,
  toEnterpriseQuestion,
  toRaciRow,
  type GovernanceRecord,
  type QuestionGovernanceRecord,
  type RaciGovernanceRecord,
} from '../schemas/governanceRecords';
import { RecordProvenance } from '../domain/record';
import type { RaciRow } from '../domain/raci';
import { AnswerType, ReviewStatus, type EnterpriseQuestion } from '../domain/questions';
import {
  assertRuntimeWritable,
  isRuntimeWritable,
  registerRepositoryReadiness,
} from './runtimeReadiness';
// Finans varsayımı katmanı, AŞAĞIDAKİ depo constructor'ı tohum izni sormadan
// ÖNCE küresel hazırlığa bağlanmış olmalıdır (bkz. smartGoalStore'daki aynı
// gerekçe): aksi hâlde okunamayan finans verisi varken yönetişim tohumu yazılır,
// panel dolu görünür ve kurtarılabilir kullanıcı verisi varken uygulama hazır
// sanılır. Bağımlılık yan etkili import ile AÇIKÇA kurulur; sıra, bu modüle
// hangi giriş noktasından ulaşıldığına bağlı kalmaz.
import './assumptionStore';

/**
 * RACI satırlarının ve kurumsal soru kayıtlarının KANONİK sahibi.
 *
 * Tek bir bağımsız ad alanı kullanılır: mevcut anahtarlar yeniden adlandırılmaz,
 * onarılmaz ve taşıma sürümü (STORAGE_VERSION) değişmez.
 *
 * DÜRÜSTLÜK SINIRI: bu katman YALNIZCA tarayıcı içi kalıcılığı yönetir. Sunucu
 * tarafı işlem (transaction), RBAC yetkilendirme, hukuki/mali gerçeklik ya da
 * değiştirilemez denetim kaydı SAĞLAMAZ ve İDDİA ETMEZ.
 */

export const GOVERNANCE_RECORDS_KEY = 'arsam.governanceRecords.v1';

/** Türkçe, alan bazlı doğrulama hatası — arayüz bunu olduğu gibi gösterir. */
export class GovernanceValidationError extends Error {
  readonly name = 'GovernanceValidationError';
  readonly issues: string[];

  constructor(issues: string[]) {
    super(issues.join(' | '));
    this.issues = issues;
  }
}

/**
 * Virgülle ayrılmış kişi/rol listesini normalleştirir. Boş parçalar düşer;
 * kullanıcının yazdığı sıra korunur. Yinelenen ad sessizce BİRLEŞTİRİLMEZ —
 * girdisi neyse o kalır; yalnızca boşluk temizlenir.
 */
export function splitPeople(raw: string): string[] {
  return raw
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

export function joinPeople(list: string[]): string {
  return list.join(', ');
}

const nowStamp = (): string => new Date().toISOString();

/**
 * RACI ALAN KURALLARI.
 *
 * "Tam olarak bir hesap veren" bu ürünün taşıdığı en sert sorumluluk
 * değişmezidir: sıfır ya da birden çok A, hesap verebilirliği belirsiz kılar.
 * Kural yazma yolunda zorunlu kılınır — arayüzde gizlemek yetmez.
 */
function validateRaci(r: RaciGovernanceRecord): string[] {
  const issues: string[] = [];
  if (!r.area.trim()) issues.push('Sorumluluk alanı zorunludur, boş bırakılamaz.');
  if (r.responsible.length === 0) {
    issues.push('İşi yapan (R) zorunludur, boş bırakılamaz.');
  }
  if (r.accountable.length !== 1) {
    issues.push(
      `Hesap veren (A) tam olarak bir kişi olmalıdır; şu an ${r.accountable.length} kişi girildi.`,
    );
  }
  if (!r.decisionOwner.trim()) issues.push('Karar sahibi zorunludur, boş bırakılamaz.');
  if (!r.approver.trim()) issues.push('Onaylayan zorunludur, boş bırakılamaz.');
  if (!r.escalation.trim()) issues.push('Eskalasyon yolu zorunludur, boş bırakılamaz.');
  return issues;
}

/**
 * SORU ALAN KURALLARI — mevcut `questionCompleteness` sözleşmesiyle aynı alan
 * setini korur; burada ek olarak kaynak referansı da zorunludur, çünkü kaynağı
 * olmayan bir kayıt "kanıtlı" gibi görünemez.
 */
function validateQuestion(q: QuestionGovernanceRecord): string[] {
  const issues: string[] = [];
  if (!q.question.trim()) issues.push('Soru zorunludur, boş bırakılamaz.');
  if (!q.owner.trim()) issues.push('Sahip zorunludur, boş bırakılamaz.');
  if (!q.accountable.trim() && !q.approver.trim()) {
    issues.push('Hesap veren (A) ve Onaylayan alanlarından en az biri dolu olmalıdır.');
  }
  if (!q.evidenceRequirement.trim()) issues.push('Kanıt gereksinimi zorunludur, boş bırakılamaz.');
  if (!q.decisionImpact.trim()) issues.push('Karar etkisi zorunludur, boş bırakılamaz.');
  if (!q.dueDate || !q.dueDate.trim()) issues.push('Son tarih zorunludur, boş bırakılamaz.');
  if (!q.source.system.trim()) issues.push('Kaynak sistem zorunludur, boş bırakılamaz.');
  if (!q.source.ref.trim()) issues.push('Kaynak referansı zorunludur, boş bırakılamaz.');
  return issues;
}

function validate(input: GovernanceRecord): GovernanceRecord {
  const parsed = governanceRecordSchema.safeParse(input);
  if (!parsed.success) {
    throw new GovernanceValidationError(
      parsed.error.issues.map((i) => `${i.path.join('.') || 'kayıt'}: ${i.message}`),
    );
  }
  const record = parsed.data;
  const issues = isRaciRecord(record) ? validateRaci(record) : validateQuestion(record);
  if (issues.length > 0) throw new GovernanceValidationError(issues);
  return record;
}

// Tohum yazma izni çalışma zamanı hazırlığına bağlıdır (5. yuva): engelli ya da
// hiç başlatılmamış durumda anahtar YOK kalır ve hiçbir yazma yapılmaz.
// 4. yuva (öğe şeması) kısmi bozulmada kurtarılabilir kayıtları incelenebilir kılar.
const governanceRepo = new LocalStorageRepository<GovernanceRecord>(
  GOVERNANCE_RECORDS_KEY,
  governanceRecordArraySchema,
  seedGovernanceRecords,
  governanceRecordSchema,
  isRuntimeWritable,
);

export function getGovernanceRecordsReadiness(): RepositoryReadiness<GovernanceRecord> {
  return governanceRepo.getReadiness();
}

// Küresel hazırlığın okuduğu GERÇEK kalıcılık kaynaklarından biri. Kayıt bu
// modülün değerlendirilmesinde (çekirdek store üzerinden) yapılır: gezinmeye
// bağlı DEĞİLDİR. Kullanıcı /raci ya da yönetim ekranını hiç açmasa bile
// okunamayan yönetişim verisi küresel hazırlıkta görünür.
registerRepositoryReadiness('governanceRecords', getGovernanceRecordsReadiness);

/**
 * Reaktif koleksiyon. Her mutasyon önce küresel yazma yetkisinden, sonra şema
 * ve alan kurallarından geçer. Hiçbir yolda iyimser (optimistic) başarı
 * üretilmez: kalıcı yazma başarısızsa çağıran tipli hata görür.
 *
 * Tüm genel yüzey OK BAĞLI (arrow) alanlardır: depo React'e ve çağıranlara tek
 * tek fonksiyon olarak geçirilebilir; `this` kaybı diye bir hata sınıfı doğmaz.
 */
class GovernanceRecordCollection {
  private data: GovernanceRecord[];
  private listeners = new Set<() => void>();

  constructor(private readonly repo: LocalStorageRepository<GovernanceRecord>) {
    this.data = repo.list();
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  getSnapshot = (): GovernanceRecord[] => this.data;

  private refresh = (): void => {
    this.data = this.repo.list();
    this.listeners.forEach((l) => l());
  };

  all = (): GovernanceRecord[] => this.data;

  raciRecords = (): RaciGovernanceRecord[] => this.data.filter(isRaciRecord);

  questionRecords = (): QuestionGovernanceRecord[] => this.data.filter(isQuestionRecord);

  get = (id: string): GovernanceRecord | undefined => this.repo.get(id);

  create = (input: GovernanceRecord): GovernanceRecord => {
    assertRuntimeWritable('create');
    const record = validate(input);
    this.repo.create(record);
    this.refresh();
    return record;
  };

  /** Kullanıcı düzenlemesi kaydın kaynağını DÜRÜSTÇE değiştirir. */
  update = (id: string, patch: Partial<GovernanceRecord>): GovernanceRecord => {
    assertRuntimeWritable('update');
    const current = this.repo.get(id);
    if (!current) throw new GovernanceValidationError([`Kayıt bulunamadı: ${id}`]);
    const record = validate({
      ...current,
      ...patch,
      id,
      kind: current.kind,
      provenance: RecordProvenance.USER,
      updatedAt: nowStamp(),
    } as GovernanceRecord);
    this.repo.update(id, record);
    this.refresh();
    return record;
  };

  remove = (id: string): void => {
    assertRuntimeWritable('remove');
    this.repo.remove(id);
    this.refresh();
  };

  reset = (seed: GovernanceRecord[]): void => {
    assertRuntimeWritable('reset');
    this.repo.replaceAll(seed.map((r) => validate(r)));
    this.refresh();
  };
}

export const governanceRecordStore = new GovernanceRecordCollection(governanceRepo);

export function useGovernanceRecords(): GovernanceRecord[] {
  return useSyncExternalStore(
    governanceRecordStore.subscribe,
    governanceRecordStore.getSnapshot,
  );
}

/**
 * CANLI rapor kaynağı. Rapor sayfaları ve model kontrolleri statik
 * `RACI_ROWS` yerine BUNU okur; okumasalardı kullanıcının yönetim ekranında
 * yaptığı düzenleme görünmez kalırdı.
 */
export function useRaciRows(): RaciRow[] {
  return useGovernanceRecords().filter(isRaciRecord).map(toRaciRow);
}

export function useEnterpriseQuestions(): EnterpriseQuestion[] {
  return useGovernanceRecords().filter(isQuestionRecord).map(toEnterpriseQuestion);
}

/** React dışı çağıranlar (servisler, testler) için aynı canlı projeksiyon. */
export function liveRaciRows(): RaciRow[] {
  return governanceRecordStore.raciRecords().map(toRaciRow);
}

export function liveEnterpriseQuestions(): EnterpriseQuestion[] {
  return governanceRecordStore.questionRecords().map(toEnterpriseQuestion);
}

/** Yeni RACI kaydı için boş zarf — alanları kullanıcı doldurur. */
export function emptyRaciRecord(id: string): RaciGovernanceRecord {
  const stamp = nowStamp();
  return {
    id,
    kind: GovernanceRecordKind.RACI,
    provenance: RecordProvenance.USER,
    createdAt: stamp,
    updatedAt: stamp,
    area: '',
    responsible: [],
    accountable: [],
    consulted: [],
    informed: [],
    decisionOwner: '',
    approver: '',
    escalation: '',
    conflicts: [],
    source: 'Kullanıcı girdisi (kanonik kaynak yok)',
    notes: null,
  };
}

/** Yeni soru kaydı için boş zarf. */
export function emptyQuestionRecord(id: string): QuestionGovernanceRecord {
  const stamp = nowStamp();
  return {
    id,
    kind: GovernanceRecordKind.QUESTION,
    provenance: RecordProvenance.USER,
    createdAt: stamp,
    updatedAt: stamp,
    category: 'GOVERNANCE',
    question: '',
    owner: '',
    accountable: '',
    approver: '',
    answerType: AnswerType.TEXT,
    evidenceRequirement: '',
    decisionImpact: '',
    dueDate: null,
    reviewStatus: ReviewStatus.NOT_REVIEWED,
    source: {
      system: '',
      ref: '',
      retrievedAt: GOVERNANCE_SEED_STAMP.slice(0, 10),
      verified: false,
    },
    legalOrFinancial: false,
    gateCode: null,
    answer: null,
    notes: null,
  };
}

/** Yönetim listesi için kararlı sıralama: en son değişen kayıt en üstte. */
export function sortedByRecency<T extends GovernanceRecord>(records: T[]): T[] {
  return [...records].sort((a, b) => {
    if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
    return a.id.localeCompare(b.id, 'tr');
  });
}
