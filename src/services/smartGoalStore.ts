import { useSyncExternalStore } from 'react';
import { LocalStorageRepository } from '../repositories/repository';
import { smartGoalRecordArraySchema, smartGoalRecordSchema } from '../schemas/enterpriseRecord';
import {
  RecordProvenance,
  RelationTargetType,
  isLocalRelationTarget,
  relationKey,
  type RecordRelation,
} from '../domain/record';
import type { SmartGoal } from '../domain/smart';
import { SMART_GOALS } from '../data/smartGoals';
import { STRATEGY_CLAIMS, STRATEGY_PILLARS } from '../data/strategyClaims';
import {
  assertRuntimeWritable,
  isRuntimeWritable,
  registerRepositoryReadiness,
} from './runtimeReadiness';
// Finans varsayımı katmanı, AŞAĞIDAKİ depo constructor'ı tohum izni sormadan
// ÖNCE küresel hazırlığa bağlanmış olmalıdır. Aksi hâlde okunamayan finans
// verisi varken SMART tohumu yazılır: panel dolu görünür, engel görünmez olur
// ve kurtarılabilir kullanıcı verisi varken uygulama hazır sanılır.
//
// Bağımlılık yan etkili import ile AÇIKÇA kurulur; sıra, bu modüle hangi giriş
// noktasından ulaşıldığına bağlı kalmaz.
import './assumptionStore';

/**
 * SMART hedeflerin KANONİK sahibi.
 *
 * Projeksiyon yönü tek yönlüdür:
 *   data/smartGoals (yalnız ilk tohum) → LocalStorageRepository → bu depo →
 *   yönetim CRUD + rapor + model kontrolleri.
 *
 * Ürün sayfaları statik SMART_GOALS'u okumaz; okusalardı kullanıcı düzenlemesi
 * görünmez kalırdı. Depo kendi bağımsız ad alanında yaşar: taşıma sürümü
 * değişmez, mevcut anahtarlar yeniden adlandırılmaz veya onarılmaz.
 */

export const SMART_GOALS_KEY = 'arsam.smartGoals.v1';

/** Türkçe, alan bazlı doğrulama hatası — arayüz bunu olduğu gibi gösterir. */
export class SmartGoalValidationError extends Error {
  readonly name = 'SmartGoalValidationError';
  readonly issues: string[];

  constructor(issues: string[]) {
    super(issues.join(' | '));
    this.issues = issues;
  }
}

const PILLAR_IDS = new Set(STRATEGY_PILLARS.map((p) => p.no));
const CLAIM_IDS = new Set(STRATEGY_CLAIMS.map((c) => c.id));

/**
 * İlişkisel bütünlük. Yerel hedefler (sütun/iddia) kanonik sabitlerde
 * GERÇEKTEN bulunmalıdır; bulunamayan ya da yinelenen bağ reddedilir ve
 * kalıcı katmanın ham bayt'ına dokunulmaz. Dış referanslar (KPI, inisiyatif,
 * bütçe) kabul edilir ama doğrulanmış SAYILMAZ.
 */
function normalizeRelations(relations: RecordRelation[]): RecordRelation[] {
  const seen = new Set<string>();
  const issues: string[] = [];
  const out: RecordRelation[] = [];

  for (const r of relations) {
    const key = relationKey(r);
    if (seen.has(key)) {
      issues.push(`Aynı hedefe birden çok bağ kurulamaz: ${r.label}`);
      continue;
    }
    seen.add(key);

    if (r.targetType === RelationTargetType.STRATEGY_PILLAR && !PILLAR_IDS.has(r.targetId)) {
      issues.push(`Kanonik stratejik sütun bulunamadı: ${r.targetId}`);
      continue;
    }
    if (r.targetType === RelationTargetType.STRATEGY_CLAIM && !CLAIM_IDS.has(r.targetId)) {
      issues.push(`Kanonik stratejik iddia bulunamadı: ${r.targetId}`);
      continue;
    }

    out.push({ ...r, verified: isLocalRelationTarget(r.targetType) });
  }

  if (issues.length > 0) throw new SmartGoalValidationError(issues);
  return out;
}

function validate(input: SmartGoal): SmartGoal {
  const parsed = smartGoalRecordSchema.safeParse(input);
  if (!parsed.success) {
    throw new SmartGoalValidationError(
      parsed.error.issues.map((i) => `${i.path.join('.') || 'kayıt'}: ${i.message}`),
    );
  }
  const record = parsed.data;
  return { ...record, relations: normalizeRelations(record.relations) };
}

const nowStamp = (): string => new Date().toISOString();

// Tohum yazma izni çalışma zamanı hazırlığına bağlıdır (5. yuva): engelli ya da
// hiç başlatılmamış durumda anahtar YOK kalır, hiçbir yazma yapılmaz.
// 4. yuva (öğe şeması) kısmi bozulmada kurtarılabilir kayıtları incelenebilir kılar.
const smartGoalsRepo = new LocalStorageRepository<SmartGoal>(
  SMART_GOALS_KEY,
  smartGoalRecordArraySchema,
  () => SMART_GOALS.map((g) => ({ ...g })),
  smartGoalRecordSchema,
  isRuntimeWritable,
);

// Küresel hazırlığın okuduğu gerçek kalıcılık kaynaklarından biri. Kayıt bu
// modülün değerlendirilmesinde (çekirdek store üzerinden) yapılır: gezinmeye
// bağlı değildir.
registerRepositoryReadiness('smartGoals', () => smartGoalsRepo.getReadiness());

/**
 * Reaktif koleksiyon. Her mutasyon önce küresel yazma yetkisinden, sonra
 * şema ve ilişkisel bütünlükten geçer. Hiçbir yolda iyimser (optimistic)
 * başarı üretilmez: kalıcı yazma başarısızsa çağıran tipli hata görür.
 *
 * Tüm genel yüzey OK BAĞLI (arrow) alanlardır: depo, React'e ve çağıranlara
 * tek tek fonksiyon olarak geçirilebilir; `this` kaybı diye bir hata sınıfı
 * doğmaz.
 */
class SmartGoalCollection {
  private data: SmartGoal[];
  private listeners = new Set<() => void>();

  constructor(private readonly repo: LocalStorageRepository<SmartGoal>) {
    this.data = repo.list();
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  getSnapshot = (): SmartGoal[] => this.data;

  private refresh = (): void => {
    this.data = this.repo.list();
    this.listeners.forEach((l) => l());
  };

  all = (): SmartGoal[] => this.data;

  get = (id: string): SmartGoal | undefined => this.repo.get(id);

  create = (input: SmartGoal): SmartGoal => {
    assertRuntimeWritable('create');
    const record = validate(input);
    this.repo.create(record);
    this.refresh();
    return record;
  };

  /** Kullanıcı düzenlemesi kaydın kaynağını dürüstçe değiştirir. */
  update = (id: string, patch: Partial<SmartGoal>): SmartGoal => {
    assertRuntimeWritable('update');
    const current = this.repo.get(id);
    if (!current) throw new SmartGoalValidationError([`Kayıt bulunamadı: ${id}`]);
    const record = validate({
      ...current,
      ...patch,
      id,
      provenance: RecordProvenance.USER,
      verified: false,
      updatedAt: nowStamp(),
    });
    this.repo.update(id, record);
    this.refresh();
    return record;
  };

  remove = (id: string): void => {
    assertRuntimeWritable('remove');
    // İlişkiler DIŞA yöneliktir: hedefler silinmez, kaskad yoktur.
    this.repo.remove(id);
    this.refresh();
  };

  reset = (seed: SmartGoal[]): void => {
    assertRuntimeWritable('reset');
    this.repo.replaceAll(seed.map((g) => validate(g)));
    this.refresh();
  };
}

export const smartGoalStore = new SmartGoalCollection(smartGoalsRepo);

export function useSmartGoals(): SmartGoal[] {
  return useSyncExternalStore(smartGoalStore.subscribe, smartGoalStore.getSnapshot);
}

/** En son değişen kayıt en üstte — yönetim listesi için kararlı sıralama. */
export function sortedByRecency(goals: SmartGoal[]): SmartGoal[] {
  return [...goals].sort((a, b) => {
    if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
    return a.id.localeCompare(b.id, 'tr');
  });
}

/** Yeni kayıt için boş zarf — arayüz alanları kullanıcıdan doldurur. */
export function emptySmartGoal(id: string): SmartGoal {
  const stamp = nowStamp();
  return {
    id,
    recordType: 'SMART_GOAL',
    provenance: RecordProvenance.USER,
    verified: false,
    createdAt: stamp,
    updatedAt: stamp,
    relations: [],
    title: '',
    specific: '',
    baseline: { value: null, unit: null, source: null },
    target: { value: null, unit: null, source: null },
    unit: null,
    deadline: null,
    owner: '',
    source: null,
    cadence: null,
    milestones: [],
    risks: [],
    status: 'NOT_STARTED',
    budget: { amount: null, currency: 'TRY', source: null },
  };
}
