import { useSyncExternalStore } from 'react';
import { LocalStorageRepository } from '../repositories/repository';
import {
  frameworkDecisionArraySchema,
  frameworkDecisionRecordSchema,
  mergeFrameworkDecision,
  seedFrameworkDecisions,
  type EffectiveFramework,
  type FrameworkDecisionRecord,
} from '../schemas/frameworkDecision';
import { RecordProvenance } from '../domain/record';
import {
  FRAMEWORKS,
  FRAMEWORK_STATUS_LABELS,
  FrameworkStatus,
} from '../data/frameworks';
import {
  assertRuntimeWritable,
  isRuntimeWritable,
  registerRepositoryReadiness,
} from './runtimeReadiness';
// Diğer kalıcı katmanlar, AŞAĞIDAKİ depo constructor'ı tohum izni sormadan
// ÖNCE küresel hazırlığa bağlanmış olmalıdır. Aksi hâlde okunamayan komşu
// veri varken karar overlay tohumu yazılır: panel dolu görünür, engel görünmez
// olur. Bağımlılık yan etkili import ile AÇIKÇA kurulur (smartGoalStore ile
// aynı sözleşme) ve bu modüle hangi giriş noktasından ulaşıldığına bağlı kalmaz.
import './assumptionStore';

/**
 * Stratejik çerçeve KARARLARININ kanonik sahibi.
 *
 * Projeksiyon yönü tek yönlüdür:
 *   data/frameworks karar alanları (YALNIZ ilk tohum)
 *     → arsam.strategyFrameworkDecisions.v1 → bu depo
 *     → effective liste → Çerçeve Zinciri raporu + ihlal denetimi + model kontrolleri.
 *
 * Katalog içeriği bu depoya girmez; `effectiveFrameworks()` katalogla overlay'i
 * OKUMA anında birleştirir. Statik FRAMEWORKS'ü doğrudan okuyan bir rapor,
 * kullanıcının kararını sonsuza dek görmezdi — W4'ün kapattığı boşluk budur.
 */

export const STRATEGY_FRAMEWORK_DECISIONS_KEY = 'arsam.strategyFrameworkDecisions.v1';

/** Türkçe, ALAN BAZLI doğrulama hatası — arayüz bunu olduğu gibi listeler. */
export class FrameworkDecisionValidationError extends Error {
  readonly name = 'FrameworkDecisionValidationError';
  readonly issues: string[];

  constructor(issues: string[]) {
    super(issues.join(' | '));
    this.issues = issues;
  }
}

/** Kullanıcı karar girdisi — form bu şekli olduğu gibi gönderir. */
export interface FrameworkDecisionInput {
  frameworkId: string;
  status: FrameworkStatus;
  evidenceRefs: string[];
  decisionId: string | null;
  assertedAsStrategy: boolean;
  decisionNote: string | null;
}

const CATALOG_BY_ID = new Map(FRAMEWORKS.map((f) => [f.id, f]));
const DECIDED_LABEL = FRAMEWORK_STATUS_LABELS[FrameworkStatus.DECIDED];

/**
 * Karar yaşam döngüsünün İŞ KURALLARI. Tümü tek geçişte toplanır ki kullanıcı
 * bütün alan hatalarını aynı anda görsün; ilk ihlalde durmak formu deneme
 * yanılmaya zorlardı. Hiçbir kural sessizce "düzeltilmez".
 */
function validateDecision(input: FrameworkDecisionInput): FrameworkDecisionRecord {
  const issues: string[] = [];

  const framework = CATALOG_BY_ID.get(input.frameworkId);
  if (!framework) {
    issues.push(`Çerçeve: kanonik katalogda bulunamadı: ${input.frameworkId || '(boş)'}`);
  }

  if (!Object.values(FrameworkStatus).includes(input.status)) {
    issues.push(`Durum: geçersiz karar durumu: ${String(input.status)}`);
  }

  const evidenceRefs = input.evidenceRefs.map((r) => r.trim()).filter((r) => r !== '');
  if (evidenceRefs.length !== new Set(evidenceRefs).size) {
    issues.push('Kanıt referansları: aynı kanıt referansı birden çok kez girilemez.');
  }

  const decisionId = input.decisionId?.trim() || null;

  if (input.status === FrameworkStatus.DECIDED) {
    if (evidenceRefs.length === 0) {
      issues.push(
        `Kanıt referansları: "${DECIDED_LABEL}" durumu için en az bir kanıt referansı zorunludur.`,
      );
    }
    if (!decisionId) {
      issues.push(`Karar kimliği: "${DECIDED_LABEL}" durumu karar kimliği olmadan kaydedilemez.`);
    }
  }

  if (input.assertedAsStrategy) {
    if (input.status === FrameworkStatus.REJECTED) {
      issues.push(
        'ARSAM stratejisi iddiası: elenmiş (REJECTED) çerçeve ARSAM stratejisi olarak işaretlenemez.',
      );
    } else if (input.status !== FrameworkStatus.DECIDED) {
      issues.push(
        `ARSAM stratejisi iddiası: yalnız "${DECIDED_LABEL}" durumundaki çerçeve strateji olarak işaretlenebilir.`,
      );
    }
    if (evidenceRefs.length === 0) {
      issues.push('ARSAM stratejisi iddiası: en az bir kanıt referansı olmadan iddia edilemez.');
    }
    if (!decisionId) {
      issues.push('ARSAM stratejisi iddiası: karar kimliği olmadan iddia edilemez.');
    }
  }

  if (issues.length > 0) throw new FrameworkDecisionValidationError(issues);

  const stamp = new Date().toISOString();
  return {
    id: input.frameworkId,
    status: input.status,
    evidenceRefs,
    decisionId,
    assertedAsStrategy: input.assertedAsStrategy,
    decisionNote: input.decisionNote?.trim() || null,
    provenance: RecordProvenance.USER,
    createdAt: stamp,
    updatedAt: stamp,
  };
}

// Tohum yazma izni küresel hazırlığa bağlıdır: engelli ya da hiç başlatılmamış
// durumda anahtar YOK kalır. Öğe şeması, bozuk yükte fail-closed verdict'i ve
// kısmi kurtarma incelemesini mümkün kılar.
const decisionsRepo = new LocalStorageRepository<FrameworkDecisionRecord>(
  STRATEGY_FRAMEWORK_DECISIONS_KEY,
  frameworkDecisionArraySchema,
  seedFrameworkDecisions,
  frameworkDecisionRecordSchema,
  isRuntimeWritable,
);

// Küresel hazırlığın okuduğu gerçek kalıcılık kaynaklarından biri. Kayıt bu
// modülün değerlendirilmesinde (çekirdek store üzerinden) yapılır: bozuk bir
// overlay yükünün engeli, sayfa hiç ziyaret edilmese de görünür.
registerRepositoryReadiness('frameworkDecisions', () => decisionsRepo.getReadiness());

/**
 * Reaktif koleksiyon. Her mutasyon önce küresel yazma yetkisinden, sonra iş
 * kurallarından geçer; doğrulama tek bir kayıt yazımından ÖNCE tamamlanır.
 * Hiçbir yolda iyimser başarı yoktur: kalıcı yazma başarısızsa çağıran tipli
 * hata görür ve bellek içi anlık görüntü DEĞİŞMEZ (atomiklik).
 *
 * Genel yüzey ok bağlı (arrow) alanlardır: `this` kaybı hata sınıfı doğmaz.
 */
class FrameworkDecisionCollection {
  private data: FrameworkDecisionRecord[];
  private effective: EffectiveFramework[];
  private listeners = new Set<() => void>();

  constructor(private readonly repo: LocalStorageRepository<FrameworkDecisionRecord>) {
    this.data = repo.list();
    this.effective = this.compose();
  }

  /** Katalog sırası korunur: birleşik liste HER ZAMAN 60 satırdır. */
  private compose(): EffectiveFramework[] {
    const byId = new Map(this.data.map((r) => [r.id, r]));
    return FRAMEWORKS.map((f) => mergeFrameworkDecision(f, byId.get(f.id)));
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  getSnapshot = (): EffectiveFramework[] => this.effective;

  private refresh = (): void => {
    this.data = this.repo.list();
    this.effective = this.compose();
    this.listeners.forEach((l) => l());
  };

  all = (): FrameworkDecisionRecord[] => this.data;

  get = (id: string): FrameworkDecisionRecord | undefined => this.repo.get(id);

  /**
   * Tek yazma yolu: karar upsert'i. Overlay tohumu 60 kaydın tamamını yazdığı
   * için olağan yol güncellemedir; kayıt dışarıdan silinmişse aynı doğrulanmış
   * bayt'larla yeniden oluşturulur — sessiz kayıp yerine görünür onarım.
   */
  decide = (input: FrameworkDecisionInput): FrameworkDecisionRecord => {
    assertRuntimeWritable('decide');
    const record = validateDecision(input);
    const current = this.repo.get(record.id);
    if (current) {
      this.repo.update(record.id, { ...record, createdAt: current.createdAt });
    } else {
      this.repo.create(record);
    }
    this.refresh();
    return this.repo.get(record.id) as FrameworkDecisionRecord;
  };

  /** Test/kurtarma yüzeyi: overlay'i verilen YAPISAL geçerli kümeye döndürür. */
  reset = (seed: FrameworkDecisionRecord[]): void => {
    assertRuntimeWritable('reset');
    const parsed = frameworkDecisionArraySchema.safeParse(seed);
    if (!parsed.success) {
      throw new FrameworkDecisionValidationError(
        parsed.error.issues.map((i) => `${i.path.join('.') || 'kayıt'}: ${i.message}`),
      );
    }
    this.repo.replaceAll(parsed.data);
    this.refresh();
  };
}

export const frameworkDecisionStore = new FrameworkDecisionCollection(decisionsRepo);

/**
 * Birleşik CANLI liste — rapor/denetim/model kontrolleri için tek okuma yüzeyi.
 * Katalog kimlikleri ve sırası aynen korunur.
 */
export function effectiveFrameworks(): EffectiveFramework[] {
  return frameworkDecisionStore.getSnapshot();
}

export function useEffectiveFrameworks(): EffectiveFramework[] {
  return useSyncExternalStore(
    frameworkDecisionStore.subscribe,
    frameworkDecisionStore.getSnapshot,
    frameworkDecisionStore.getSnapshot,
  );
}
