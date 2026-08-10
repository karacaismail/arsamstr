import { useSyncExternalStore } from 'react';
import { LocalStorageRepository } from '../repositories/repository';
import { ENTERPRISE_GATES } from '../data/enterpriseGates';
import {
  GATE_UNIVERSE,
  enterpriseGateDecisionArraySchema,
  enterpriseGateDecisionRecordSchema,
  gateDecisionInputOf,
  mergeEnterpriseGateDecision,
  seedEnterpriseGateDecisions,
  type EffectiveEnterpriseGate,
  type EnterpriseGateDecisionInput,
  type EnterpriseGateDecisionRecord,
} from '../schemas/enterpriseGateDecision';
import { RecordProvenance } from '../domain/record';
import {
  CriterionStatus,
  EvidenceStrength,
  EvidenceType,
  EvidenceVerification,
  GateStatus,
  type EvidenceRecord,
} from '../domain/governance';
import { Maturity, ReadinessStatus } from '../domain/enterprise';
import { enterprisePassable } from './enterpriseGateService';
import {
  assertRuntimeWritable,
  isRuntimeWritable,
  registerRepositoryReadiness,
} from './runtimeReadiness';
// Diğer kalıcı katmanlar, AŞAĞIDAKİ depo constructor'ı tohum izni sormadan ÖNCE
// küresel hazırlığa bağlanmış olmalıdır. Aksi hâlde okunamayan komşu veri varken
// kapı karar tohumu yazılır: panel dolu görünür, engel görünmez olur. Bağımlılık
// yan etkili import ile AÇIKÇA kurulur (W4 karar overlay'i ile aynı sözleşme) ve
// bu modüle hangi giriş noktasından ulaşıldığına bağlı kalmaz.
import './assumptionStore';
import './frameworkDecisionStore';

/**
 * KURUMSAL KAPI KARARLARININ kanonik sahibi.
 *
 * Projeksiyon yönü tek yönlüdür:
 *   data/enterpriseGates karar alanları (YALNIZ ilk tohum)
 *     → arsam.enterpriseGateDecisions.v1 → bu depo
 *     → effective kapı listesi → Stratejik Kontrol Düzlemi ekranı + KPI/formation
 *       rollup + model kontrolleri.
 *
 * Katalog içeriği bu depoya girmez; `effectiveEnterpriseGates()` katalogla
 * overlay'i OKUMA anında birleştirir. Statik `ENTERPRISE_GATES`'i doğrudan okuyan
 * bir ekran, kullanıcının kapı kararını sonsuza dek görmezdi — W5'in kapattığı
 * boşluk budur.
 *
 * DÜRÜSTLÜK SINIRI: bu bir FRONTEND kontrol düzlemidir. Sunucu tarafı işlem,
 * RBAC, çok kullanıcılı eşzamanlılık ve değiştirilemez denetim kaydı YOKTUR.
 * Kanıt referansı kullanıcı girdisidir; dış sistemde doğrulanmış sayılmaz.
 */

export const ENTERPRISE_GATE_DECISIONS_KEY = 'arsam.enterpriseGateDecisions.v1';

/** Türkçe, ALAN BAZLI doğrulama hatası — arayüz bunu olduğu gibi listeler. */
export class EnterpriseGateDecisionValidationError extends Error {
  readonly name = 'EnterpriseGateDecisionValidationError';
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

/** Uzun kural/başlık metni hata mesajında okunur kalsın diye kısaltılır. */
const short = (s: string, n = 60): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

/**
 * Kapı geçişinin KANIT BAĞLAMI.
 *
 * `enterprisePassable` gerçek/gerçek-olmayan kanıt ayrımını `EvidenceRecord`
 * üzerinden yapar. Kullanıcı yalnız referans + tip girer; buradaki kayıt bu iki
 * alanı mevcut kural motoruna taşıyan İÇ bir taşıyıcıdır — kalıcılaştırılmaz ve
 * ekranda gösterilmez. `strength` hiçbir kuralda okunmaz; bu yüzden en muhafazakâr
 * değer kullanılır ve hiçbir güç iddiası üretilmez.
 */
function evidenceContextOf(gate: EffectiveEnterpriseGate): EvidenceRecord[] {
  const out: EvidenceRecord[] = [];
  for (const c of [...gate.entranceCriteria, ...gate.exitCriteria]) {
    if (!c.evidenceId || !c.evidenceType) continue;
    if (out.some((e) => e.id === c.evidenceId)) continue;
    out.push({
      id: c.evidenceId,
      title: c.title,
      type: c.evidenceType,
      strength: EvidenceStrength.WEAK,
      source: 'Kullanıcı girdisi (kanıt referansı) — dış sistemde doğrulanmadı',
      sourceDate: null,
      collectedDate: null,
      owner: gate.ownerName,
      gateId: gate.id,
      criterionId: c.id,
      supportsClaim: null,
      refutesClaim: null,
      validUntil: null,
      ref: c.evidenceId,
      verificationStatus: EvidenceVerification.UNVERIFIED,
    });
  }
  return out;
}

/**
 * PASSED KAPISI — mevcut `enterprisePassable` fail-closed matematiği ADAY
 * birleşik kapı üzerinde çalıştırılır.
 *
 * `criteria` ve `risks` bilerek boş geçilir: giriş/çıkış kriteri ile bloke kuralı
 * denetimini `enterprisePassable` zaten kapının KENDİ alanları üzerinden yapar;
 * aynı kriterleri bir de `gatePassable` bağlamına koymak tek ihlali iki kez
 * raporlardı. Böylece `gatePassable` katkısı ÖN KOŞUL zinciri olur.
 */
function passageReasons(
  candidate: EffectiveEnterpriseGate,
  all: EffectiveEnterpriseGate[],
): string[] {
  const passedGateIds = new Set(
    all.filter((g) => g.id !== candidate.id && g.status === GateStatus.PASSED).map((g) => g.id),
  );
  return enterprisePassable(candidate, {
    criteria: [],
    evidence: evidenceContextOf(candidate),
    risks: [],
    passedGateIds,
  }).reasons;
}

/**
 * Karar yaşam döngüsünün İŞ KURALLARI. Tümü tek geçişte toplanır ki kullanıcı
 * bütün alan hatalarını aynı anda görsün; ilk ihlalde durmak formu deneme
 * yanılmaya zorlardı. Hiçbir kural sessizce "düzeltilmez".
 */
function validateDecision(
  input: EnterpriseGateDecisionInput,
  effective: EffectiveEnterpriseGate[],
): EnterpriseGateDecisionRecord {
  const issues: string[] = [];

  const universe = GATE_UNIVERSE.get(input.gateId);
  if (!universe) {
    // Bağ evreni bilinmeden hiçbir alt kural anlamlı değildir: erken ve tek hata.
    throw new EnterpriseGateDecisionValidationError([
      `Kapı: kanonik katalogda bulunamadı: ${input.gateId || '(boş)'}`,
    ]);
  }
  const gate = universe.gate;

  if (!Object.values(GateStatus).includes(input.status)) {
    issues.push(`Kapı durumu: geçersiz durum: ${String(input.status)}`);
  }
  if (!Object.values(Maturity).includes(input.maturity)) {
    issues.push(`Olgunluk: geçersiz olgunluk düzeyi: ${String(input.maturity)}`);
  }

  // ---- kriter bağları ve kanıt bütünlüğü
  const titleById = new Map(
    [...gate.entranceCriteria, ...gate.exitCriteria].map((c) => [c.id, c.title]),
  );
  const seenCriteria = new Set<string>();
  const typeByRef = new Map<string, EvidenceType>();
  const criteria = input.criteria.map((c) => {
    const title = titleById.get(c.criterionId);
    if (!title) {
      issues.push(`Kriter: bu kapıya ait olmayan kriter kimliği: ${c.criterionId}`);
    } else if (seenCriteria.has(c.criterionId)) {
      issues.push(`Kriter: aynı kriter birden çok kez gönderildi: ${short(title)}`);
    }
    seenCriteria.add(c.criterionId);

    if (!Object.values(CriterionStatus).includes(c.status)) {
      issues.push(`Kriter durumu: geçersiz durum (${short(title ?? c.criterionId)})`);
    }
    const ref = trimmed(c.evidenceRef);
    if (ref && !c.evidenceType) {
      issues.push(
        `Kanıt tipi: kanıt referansı girilen kriterde kanıt tipi zorunludur (${short(
          title ?? c.criterionId,
        )})`,
      );
    }
    if (!ref && c.evidenceType) {
      issues.push(
        `Kanıt referansı: kanıt tipi seçilen kriterde referans zorunludur (${short(
          title ?? c.criterionId,
        )})`,
      );
    }
    if (ref && c.evidenceType) {
      const existing = typeByRef.get(ref);
      if (existing && existing !== c.evidenceType) {
        issues.push(
          `Kanıt referansı: aynı referans farklı kanıt tipleriyle girilemez: ${ref} ` +
            `(${existing} / ${c.evidenceType})`,
        );
      }
      typeByRef.set(ref, c.evidenceType);
    }
    return {
      criterionId: c.criterionId,
      status: c.status,
      evidenceRef: ref,
      evidenceType: c.evidenceType,
      note: trimmed(c.note),
    };
  });
  for (const id of universe.criterionIds) {
    if (!seenCriteria.has(id)) {
      issues.push(`Kriter: kapının kriter kümesi eksik gönderildi: ${short(titleById.get(id) ?? id)}`);
    }
  }

  // ---- kuruluş hazırlık maddeleri
  const seenItems = new Set<number>();
  const formationItems = input.formationItems.map((f) => {
    const item = gate.companyFormationReadiness.items[f.itemIndex];
    if (!item) {
      issues.push(`Kuruluş hazırlığı: bu kapıya ait olmayan madde sırası: ${f.itemIndex}`);
    } else if (seenItems.has(f.itemIndex)) {
      issues.push(`Kuruluş hazırlığı: aynı madde birden çok kez gönderildi: ${short(item.title)}`);
    }
    seenItems.add(f.itemIndex);
    if (!Object.values(ReadinessStatus).includes(f.status)) {
      issues.push(`Kuruluş hazırlığı durumu: geçersiz durum (madde ${f.itemIndex + 1})`);
    }
    return {
      itemIndex: f.itemIndex,
      status: f.status,
      evidenceRef: trimmed(f.evidenceRef),
      note: trimmed(f.note),
    };
  });
  gate.companyFormationReadiness.items.forEach((item, n) => {
    if (!seenItems.has(n)) {
      issues.push(`Kuruluş hazırlığı: madde kümesi eksik gönderildi: ${short(item.title)}`);
    }
  });

  // ---- bloke kuralı çözümü
  const ruleById = new Map(gate.blockingRules.map((b) => [b.id, b.rule]));
  const seenBlockers = new Set<string>();
  const blockers = input.blockers.map((b) => {
    const rule = ruleById.get(b.blockerId);
    if (!rule) {
      issues.push(`Bloke kuralı: bu kapıya ait olmayan kural kimliği: ${b.blockerId}`);
    } else if (seenBlockers.has(b.blockerId)) {
      issues.push(`Bloke kuralı: aynı kural birden çok kez gönderildi: ${short(rule)}`);
    }
    seenBlockers.add(b.blockerId);

    const evidence = trimmed(b.resolutionEvidenceRef);
    const note = trimmed(b.resolutionNote);
    if (!b.active) {
      // Bir bloke kuralı yalnız KANITLA ve GEREKÇEYLE kapatılabilir; aksi hâlde
      // "çözüldü" demek, hiç yapılmamış bir işi yapılmış göstermek olurdu.
      if (!evidence) {
        issues.push(
          `Bloke kuralı çözüm kanıtı: kuralı pasifleştirmek için kanıt referansı zorunludur ` +
            `(${short(rule ?? b.blockerId)})`,
        );
      }
      if (!note) {
        issues.push(
          `Bloke kuralı çözüm gerekçesi: kuralı pasifleştirmek için gerekçe zorunludur ` +
            `(${short(rule ?? b.blockerId)})`,
        );
      }
    }
    return {
      blockerId: b.blockerId,
      active: b.active,
      resolutionEvidenceRef: evidence,
      resolutionNote: note,
    };
  });
  for (const [id, rule] of ruleById) {
    if (!seenBlockers.has(id)) {
      issues.push(`Bloke kuralı: kural kümesi eksik gönderildi: ${short(rule)}`);
    }
  }

  const decisionNote = trimmed(input.decisionNote);

  // ---- yeniden açma / geri alma: sessiz düşürme yok
  const current = effective.find((g) => g.id === input.gateId);
  if (
    current &&
    current.status === GateStatus.PASSED &&
    input.status !== GateStatus.PASSED &&
    !decisionNote
  ) {
    issues.push(
      'Karar notu: geçilmiş bir kapıyı yeniden açmak veya geriye almak gerekçesiz yapılamaz.',
    );
  }

  const stamp = new Date().toISOString();
  const record: EnterpriseGateDecisionRecord = {
    id: input.gateId,
    status: input.status,
    maturity: input.maturity,
    criteria,
    formationItems,
    blockers,
    decisionNote,
    provenance: RecordProvenance.USER,
    createdAt: stamp,
    updatedAt: stamp,
  };

  /**
   * PASSED denetimi YALNIZCA bağ kümeleri eksiksizken çalışır: eksik/yabancı bağ
   * varken üretilecek aday kapı, kullanıcının gerçekten gönderdiği kararı temsil
   * etmez ve türetilen gerekçeler yanıltıcı olurdu.
   */
  if (input.status === GateStatus.PASSED && issues.length === 0) {
    const candidate = mergeEnterpriseGateDecision(gate, record);
    issues.push(...passageReasons(candidate, effective));
  }

  if (issues.length > 0) throw new EnterpriseGateDecisionValidationError(issues);
  return record;
}

// Tohum yazma izni küresel hazırlığa bağlıdır: engelli ya da hiç başlatılmamış
// durumda anahtar YOK kalır. Öğe şeması, bozuk yükte fail-closed verdict'i ve
// kısmi kurtarma incelemesini mümkün kılar.
const decisionsRepo = new LocalStorageRepository<EnterpriseGateDecisionRecord>(
  ENTERPRISE_GATE_DECISIONS_KEY,
  enterpriseGateDecisionArraySchema,
  seedEnterpriseGateDecisions,
  enterpriseGateDecisionRecordSchema,
  isRuntimeWritable,
);

// Küresel hazırlığın okuduğu gerçek kalıcılık kaynaklarından biri. Kayıt bu
// modülün değerlendirilmesinde (çekirdek store üzerinden) yapılır: bozuk bir
// overlay yükünün engeli, sayfa hiç ziyaret edilmese de görünür.
registerRepositoryReadiness('enterpriseGateDecisions', () => decisionsRepo.getReadiness());

/**
 * Reaktif koleksiyon. Her mutasyon önce küresel yazma yetkisinden, sonra iş
 * kurallarından geçer; doğrulama TEK bir kayıt yazımından ÖNCE tamamlanır.
 * Reddedilen mutasyon ne kalıcı katmanda ne de bellek içi anlık görüntüde kısmi
 * iz bırakır (atomiklik).
 *
 * Genel yüzey ok bağlı (arrow) alanlardır: `this` kaybı hata sınıfı doğmaz.
 */
class EnterpriseGateDecisionCollection {
  private data: EnterpriseGateDecisionRecord[];
  private effective: EffectiveEnterpriseGate[];
  private listeners = new Set<() => void>();

  constructor(private readonly repo: LocalStorageRepository<EnterpriseGateDecisionRecord>) {
    this.data = repo.list();
    this.effective = this.compose();
  }

  /** Katalog sırası korunur: birleşik liste HER ZAMAN 13 satırdır. */
  private compose(): EffectiveEnterpriseGate[] {
    const byId = new Map(this.data.map((r) => [r.id, r]));
    return ENTERPRISE_GATES.map((g) => mergeEnterpriseGateDecision(g, byId.get(g.id)));
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  getSnapshot = (): EffectiveEnterpriseGate[] => this.effective;

  private refresh = (): void => {
    this.data = this.repo.list();
    this.effective = this.compose();
    this.listeners.forEach((l) => l());
  };

  all = (): EnterpriseGateDecisionRecord[] => this.data;

  get = (id: string): EnterpriseGateDecisionRecord | undefined => this.repo.get(id);

  /**
   * Tek yazma yolu: kapı kararı upsert'i. Overlay tohumu 13 kaydın tamamını
   * yazdığı için olağan yol güncellemedir; kayıt dışarıdan silinmişse aynı
   * doğrulanmış bayt'larla yeniden oluşturulur — sessiz kayıp yerine görünür onarım.
   */
  decide = (input: EnterpriseGateDecisionInput): EnterpriseGateDecisionRecord => {
    assertRuntimeWritable('kapı kararı kaydet');
    const record = validateDecision(input, this.effective);
    const current = this.repo.get(record.id);
    if (current) {
      this.repo.update(record.id, { ...record, createdAt: current.createdAt });
    } else {
      this.repo.create(record);
    }
    this.refresh();
    return this.repo.get(record.id) as EnterpriseGateDecisionRecord;
  };

  /** Test/kurtarma yüzeyi: overlay'i verilen YAPISAL geçerli kümeye döndürür. */
  reset = (seed: EnterpriseGateDecisionRecord[]): void => {
    assertRuntimeWritable('kapı kararlarını sıfırla');
    const parsed = enterpriseGateDecisionArraySchema.safeParse(seed);
    if (!parsed.success) {
      throw new EnterpriseGateDecisionValidationError(
        parsed.error.issues.map((i) => `${i.path.join('.') || 'kayıt'}: ${i.message}`),
      );
    }
    this.repo.replaceAll(parsed.data);
    this.refresh();
  };
}

export const enterpriseGateDecisionStore = new EnterpriseGateDecisionCollection(decisionsRepo);

/**
 * Birleşik CANLI kapı listesi — ekran, KPI/formation rollup ve model kontrolleri
 * için TEK okuma yüzeyi. Katalog kimlikleri ve sırası aynen korunur.
 */
export function effectiveEnterpriseGates(): EffectiveEnterpriseGate[] {
  return enterpriseGateDecisionStore.getSnapshot();
}

export function useEffectiveEnterpriseGates(): EffectiveEnterpriseGate[] {
  return useSyncExternalStore(
    enterpriseGateDecisionStore.subscribe,
    enterpriseGateDecisionStore.getSnapshot,
    enterpriseGateDecisionStore.getSnapshot,
  );
}

/**
 * Bir kapının geçiş engelleri — SALT OKUMA. Ekran, kullanıcıya "bu kapı neden
 * geçilemiyor" sorusunun cevabını yazmadan ÖNCE gösterebilsin diye açılır.
 */
export function gatePassageReasons(gate: EffectiveEnterpriseGate): string[] {
  return passageReasons(gate, effectiveEnterpriseGates());
}

export { gateDecisionInputOf };
