import { useSyncExternalStore } from 'react';
import { LocalStorageRepository } from '../repositories/repository';
import { STRATEGY_CLAIMS } from '../data/strategyClaims';
import {
  ClaimVerificationStatus,
  STRATEGY_CLAIM_BY_ID,
  VERIFICATION_STATUS_LABELS,
  mergeStrategyClaimDecision,
  seedStrategyClaimDecisions,
  strategyClaimCounts,
  strategyClaimDecisionArraySchema,
  strategyClaimDecisionInputOf,
  strategyClaimDecisionRecordSchema,
  strategyClaimViolations,
  type EffectiveStrategyClaim,
  type StrategyClaimDecisionInput,
  type StrategyClaimDecisionRecord,
  type StrategyClaimHistoryEvent,
} from '../schemas/strategyClaimDecision';
import { RecordProvenance } from '../domain/record';
import { CLAIM_LABELS, ClaimType, Confidence, isFactualClaim } from '../domain/claims';
import {
  assertRuntimeWritable,
  isRuntimeWritable,
  registerRepositoryReadiness,
} from './runtimeReadiness';
// Diğer kalıcı katmanlar, AŞAĞIDAKİ depo constructor'ı tohum izni sormadan ÖNCE
// küresel hazırlığa bağlanmış olmalıdır. Aksi hâlde okunamayan komşu veri varken
// iddia karar tohumu yazılır: panel dolu görünür, engel görünmez olur.
// Bağımlılık yan etkili import ile AÇIKÇA kurulur (W4/W5/W6/W7 overlay'leriyle
// aynı sözleşme) ve bu modüle hangi giriş noktasından ulaşıldığına bağlı kalmaz.
import './assumptionStore';
import './frameworkDecisionStore';
import './enterpriseGateDecisionStore';
import './founderTermDecisionStore';
import './questionResolutionStore';

/**
 * STRATEJİK İDDİA DOĞRULAMA VE KARARLARININ kanonik sahibi.
 *
 * Projeksiyon yönü tek yönlüdür:
 *   data/strategyClaims karar alanları (YALNIZ ilk tohum)
 *     → arsam.strategyClaimDecisions.v1 → bu depo
 *     → effective iddia listesi → Gerçek Strateji ekranı + model kontrolleri.
 *
 * Katalog içeriği bu depoya girmez; `effectiveStrategyClaims()` katalogla
 * overlay'i OKUMA anında birleştirir. Statik `STRATEGY_CLAIMS`'i doğrudan okuyan
 * bir ekran, kullanıcının doğrulama kaydını sonsuza dek görmezdi — W8'in
 * kapattığı boşluk budur.
 *
 * W4 AYRIMI: `frameworkDecisionStore` 60 pazarlama/strateji ÇERÇEVESİNİN karar
 * deposudur; burası `_strategic.json` kaynaklı 14 stratejik İDDİANIN. Yukarıdaki
 * `./frameworkDecisionStore` importu yalnızca hazırlık SIRASI içindir; iki depo
 * birbirinin baytlarını okumaz ve yazmaz.
 *
 * DÜRÜSTLÜK SINIRI: bu bir FRONTEND doğrulama izlenebilirliğidir. Sunucu tarafı
 * işlem, RBAC, çok kullanıcılı eşzamanlılık, kriptografik kanıt ve değiştirilemez
 * denetim kaydı YOKTUR. Kaynak/kanıt referansı ile inceleyen ve onaylayan kimliği
 * kullanıcı girdisidir; dış sistemde doğrulanmış sayılmaz.
 */

export const STRATEGY_CLAIM_DECISIONS_KEY = 'arsam.strategyClaimDecisions.v1';

/** Türkçe, ALAN BAZLI doğrulama hatası — arayüz bunu olduğu gibi listeler. */
export class StrategyClaimDecisionValidationError extends Error {
  readonly name = 'StrategyClaimDecisionValidationError';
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

/** Boş/whitespace referanslar düşürülür; sıra ve tekrarsızlık korunur. */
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
 * Doğrulama süreci atlanamaz: bir iddia önce doğrulamaya ALINIR, ancak sonra
 * doğrulanabilir ya da reddedilebilir. Kapanmış bir karar (doğrulandı/reddedildi)
 * yalnız GEREKÇEYLE geri açılır — sessizce geri almak, kararın hiç verilmemiş
 * gibi görünmesine yol açardı.
 */
const LEGAL_TRANSITIONS: Record<ClaimVerificationStatus, ClaimVerificationStatus[]> = {
  UNVERIFIED: [ClaimVerificationStatus.IN_VERIFICATION],
  IN_VERIFICATION: [ClaimVerificationStatus.VERIFIED, ClaimVerificationStatus.REJECTED],
  VERIFIED: [ClaimVerificationStatus.REOPENED],
  REJECTED: [ClaimVerificationStatus.IN_VERIFICATION],
  REOPENED: [ClaimVerificationStatus.IN_VERIFICATION],
};

/** Yeniden açma sayılan geçişler — gerekçesiz yapılamaz. */
const REOPEN_TRANSITIONS: Array<[ClaimVerificationStatus, ClaimVerificationStatus]> = [
  [ClaimVerificationStatus.VERIFIED, ClaimVerificationStatus.REOPENED],
  [ClaimVerificationStatus.REJECTED, ClaimVerificationStatus.IN_VERIFICATION],
];

const isReopen = (
  from: ClaimVerificationStatus,
  to: ClaimVerificationStatus,
): boolean => REOPEN_TRANSITIONS.some(([f, t]) => f === from && t === to);

// ---------------------------------------------------------------------------
// Doğrulama
// ---------------------------------------------------------------------------

/**
 * Doğrulama ve karar yaşam döngüsünün İŞ KURALLARI. Tümü tek geçişte toplanır ki
 * kullanıcı bütün alan hatalarını aynı anda görsün; ilk ihlalde durmak formu
 * deneme yanılmaya zorlardı. Hiçbir kural sessizce "düzeltilmez".
 *
 * Doğrulama TEK bir bayt yazılmadan ÖNCE tamamlanır: reddedilen mutasyon ne
 * kalıcı katmanda ne de bellek içi anlık görüntüde kısmi iz bırakır.
 */
function validateDecision(
  input: StrategyClaimDecisionInput,
  current: EffectiveStrategyClaim | undefined,
  existing: StrategyClaimDecisionRecord | undefined,
): StrategyClaimDecisionRecord {
  const claim = STRATEGY_CLAIM_BY_ID.get(input.claimId);
  if (!claim || !current) {
    // Bağ anahtarı bilinmeden hiçbir alt kural anlamlı değildir: erken ve tek hata.
    throw new StrategyClaimDecisionValidationError([
      `Stratejik iddia: kanonik katalogda bulunamadı: ${input.claimId || '(boş)'}`,
    ]);
  }

  const issues: string[] = [];

  if (!Object.values(ClaimType).includes(input.claimType)) {
    issues.push(`İddia tipi: geçersiz tip: ${String(input.claimType)}`);
  }
  if (!Object.values(Confidence).includes(input.confidence)) {
    issues.push(`Güven düzeyi: geçersiz düzey: ${String(input.confidence)}`);
  }
  if (!Object.values(ClaimVerificationStatus).includes(input.verificationStatus)) {
    issues.push(`Doğrulama durumu: geçersiz durum: ${String(input.verificationStatus)}`);
  }
  // Geçersiz numaralandırma varken türetilecek kural sonuçları yanıltıcı olurdu.
  if (issues.length > 0) throw new StrategyClaimDecisionValidationError(issues);

  // ---- durum geçişi
  const from = current.verificationStatus;
  const to = input.verificationStatus;
  const sameStatus = from === to;
  const legal = sameStatus || LEGAL_TRANSITIONS[from].includes(to);
  if (!legal) {
    issues.push(
      `Doğrulama durumu: geçersiz geçiş — "${VERIFICATION_STATUS_LABELS[from]}" durumundan ` +
        `"${VERIFICATION_STATUS_LABELS[to]}" durumuna doğrudan geçilemez. İzin verilen: ` +
        `${LEGAL_TRANSITIONS[from].map((s) => VERIFICATION_STATUS_LABELS[s]).join(', ') || '— (yok)'}.`,
    );
  }

  const actor = (input.transitionActor ?? '').trim();
  if (!sameStatus && legal && actor === '') {
    issues.push(
      'Durum değişikliğini yapan: durum değişikliği, geçişi kimin yaptığı belirtilmeden ' +
        'kaydedilemez.',
    );
  }

  const reopenRationale = trimmed(input.reopenRationale);
  if (legal && !sameStatus && isReopen(from, to) && !reopenRationale) {
    issues.push(
      `Yeniden açma gerekçesi: "${VERIFICATION_STATUS_LABELS[from]}" durumundaki bir iddia ` +
        'gerekçesiz yeniden açılamaz.',
    );
  }

  const sourceRefs = cleanRefs(input.sourceRefs);
  const evidenceRefs = cleanRefs(input.evidenceRefs);
  const owner = (input.owner ?? '').trim();
  const reviewer = (input.reviewer ?? '').trim();
  const approver = (input.approver ?? '').trim();
  const reviewDate = trimmed(input.reviewDate);
  const verificationRationale = trimmed(input.verificationRationale);
  const rejectionRationale = trimmed(input.rejectionRationale);

  // ---- RET GEREKÇESİ
  if (to === ClaimVerificationStatus.REJECTED && !rejectionRationale) {
    issues.push('Ret gerekçesi: bir iddia gerekçesiz reddedilemez.');
  }

  /**
   * ---- DOĞRULAMA KAPISI: hepsi birden sağlanmadıkça VERIFIED yazılmaz.
   *
   * Denetim, hedef durumu VERIFIED olan HER aday kayda uygulanır — ilk
   * doğrulamaya da, sonraki her aynı-durum güncellemesine de. Yalnız geçişte
   * ölçülseydi, sonraki bir VERIFIED → VERIFIED veri güncellemesi doğrulamayı
   * ayakta tutan SON kanıtı ya da gerekçeyi sessizce silebilirdi: rozet
   * "Doğrulandı" demeye devam eder, dayanağı yok olurdu.
   */
  if (to === ClaimVerificationStatus.VERIFIED) {
    /**
     * BEŞ YÖNLÜ AYRIMIN ÇEKİRDEĞİ: varsayım, hedef ve tahmin bir iddia olarak
     * doğrulanamaz. "%10 pazar payı hedefi"nin doğrulanabilir bir olgu değeri
     * yoktur; "Doğrulandı" rozeti taşırsa hedef, gerçekleşmiş gibi okunur.
     */
    if (!isFactualClaim(input.claimType)) {
      issues.push(
        `Doğrulama durumu: "${CLAIM_LABELS[input.claimType]}" tipli bir iddia doğrulanamaz — ` +
          'varsayım, hedef ve tahmin gerçek kanıt yerine geçmez. Doğrulanabilmesi için ' +
          'iddianın önce kanıtlanabilir bir gerçeğe ya da karara dönüşmesi gerekir.',
      );
    }
    if (evidenceRefs.length === 0) {
      issues.push(
        from === ClaimVerificationStatus.VERIFIED
          ? 'Kanıt referansı: doğrulanmış iddianın son kanıt referansı silinemez; ' +
            'doğrulamayı destekleyen kanıt korunmak zorundadır.'
          : 'Kanıt referansı: doğrulama için en az bir kanıt referansı zorunludur.',
      );
    }
    if (sourceRefs.length === 0) {
      issues.push(
        from === ClaimVerificationStatus.VERIFIED
          ? 'Doğrulama kaynağı: doğrulanmış iddianın son kaynak referansı silinemez.'
          : 'Doğrulama kaynağı: doğrulama için en az bir kaynak referansı zorunludur.',
      );
    }
    if (owner === '') issues.push('Sahip: doğrulama için sahip zorunludur.');
    if (reviewer === '') issues.push('İnceleyen: doğrulama için inceleyen zorunludur.');
    if (approver === '') issues.push('Onaylayan: doğrulama için onaylayan zorunludur.');
    if (!verificationRationale) {
      issues.push('Doğrulama gerekçesi: bir iddia gerekçesiz doğrulanamaz.');
    }
  }

  /**
   * ---- "GERÇEK" (FACT) TİPLEME KAPISI.
   *
   * Kanıtsız ve doğrulanmamış bir iddia "Gerçek" olarak sunulamaz. Kural ADAY
   * kaydın kendi alanlarına bakar; böylece kanıt, kaynak ve DOĞRULANDI durumu
   * TEK bir gönderimde birlikte verildiğinde terfi atomik olarak kabul edilir ve
   * kilitlenme doğmaz.
   */
  if (input.claimType === ClaimType.FACT) {
    if (evidenceRefs.length === 0) {
      issues.push(
        `İddia tipi: bir iddia kanıt referansı olmadan "${CLAIM_LABELS.FACT}" olarak tiplenemez.`,
      );
    }
    if (sourceRefs.length === 0) {
      issues.push(
        `İddia tipi: bir iddia doğrulama kaynağı olmadan "${CLAIM_LABELS.FACT}" olarak tiplenemez.`,
      );
    }
    if (to !== ClaimVerificationStatus.VERIFIED) {
      issues.push(
        `İddia tipi: "${CLAIM_LABELS.FACT}" tiplemesi ancak ` +
          `"${VERIFICATION_STATUS_LABELS.VERIFIED}" durumunda geçerlidir; şu anki hedef durum ` +
          `"${VERIFICATION_STATUS_LABELS[to]}".`,
      );
    }
  }

  if (issues.length > 0) throw new StrategyClaimDecisionValidationError(issues);

  // ---- karar geçmişi: YALNIZ gerçek geçişler yazılır
  const stamp = new Date().toISOString();
  const history: StrategyClaimHistoryEvent[] = (existing?.history ?? current.history).map((e) => ({
    ...e,
  }));

  if (!sameStatus) {
    history.push({
      seq: history.reduce((max, e) => Math.max(max, e.seq), 0) + 1,
      from,
      to,
      at: stamp,
      actor,
      rationale:
        to === ClaimVerificationStatus.VERIFIED
          ? verificationRationale
          : to === ClaimVerificationStatus.REJECTED
            ? rejectionRationale
            : isReopen(from, to)
              ? reopenRationale
              : null,
      note: trimmed(input.transitionNote),
    });
  }

  return {
    id: claim.id,
    claimType: input.claimType,
    confidence: input.confidence,
    verificationStatus: to,
    sourceRefs,
    evidenceRefs,
    owner,
    reviewer,
    approver,
    reviewDate,
    verificationRationale,
    rejectionRationale,
    reopenRationale,
    history,
    provenance: RecordProvenance.USER,
    createdAt: stamp,
    updatedAt: stamp,
  };
}

// Tohum yazma izni küresel hazırlığa bağlıdır: engelli ya da hiç başlatılmamış
// durumda anahtar YOK kalır. Öğe şeması, bozuk yükte fail-closed verdict'i ve
// kısmi kurtarma incelemesini mümkün kılar.
const decisionsRepo = new LocalStorageRepository<StrategyClaimDecisionRecord>(
  STRATEGY_CLAIM_DECISIONS_KEY,
  strategyClaimDecisionArraySchema,
  seedStrategyClaimDecisions,
  strategyClaimDecisionRecordSchema,
  isRuntimeWritable,
);

// Küresel hazırlığın okuduğu gerçek kalıcılık kaynaklarından biri. Kayıt bu
// modülün değerlendirilmesinde (çekirdek store üzerinden) yapılır: bozuk bir
// overlay yükünün engeli, sayfa hiç ziyaret edilmese de görünür.
registerRepositoryReadiness('strategyClaimDecisions', () => decisionsRepo.getReadiness());

/**
 * Reaktif koleksiyon. Her mutasyon önce küresel yazma yetkisinden, sonra iş
 * kurallarından geçer.
 */
class StrategyClaimDecisionCollection {
  private data: StrategyClaimDecisionRecord[];
  private effective: EffectiveStrategyClaim[];
  private listeners = new Set<() => void>();

  constructor(private readonly repo: LocalStorageRepository<StrategyClaimDecisionRecord>) {
    this.data = repo.list();
    this.effective = this.compose();
  }

  /** Katalog sırası korunur: birleşik liste HER ZAMAN 14 satırdır. */
  private compose(): EffectiveStrategyClaim[] {
    const byId = new Map(this.data.map((r) => [r.id, r]));
    return STRATEGY_CLAIMS.map((c) => mergeStrategyClaimDecision(c, byId.get(c.id)));
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  getSnapshot = (): EffectiveStrategyClaim[] => this.effective;

  private refresh = (): void => {
    this.data = this.repo.list();
    this.effective = this.compose();
    this.listeners.forEach((l) => l());
  };

  all = (): StrategyClaimDecisionRecord[] => this.data;

  get = (id: string): StrategyClaimDecisionRecord | undefined => this.repo.get(id);

  /**
   * Tek yazma yolu: iddia karar upsert'i. Overlay tohumu 14 kaydın tamamını
   * yazdığı için olağan yol güncellemedir; kayıt dışarıdan silinmişse aynı
   * doğrulanmış bayt'larla yeniden oluşturulur — sessiz kayıp yerine görünür onarım.
   *
   * Karar geçmişi KALICI KAYITTAN okunur, girdiden değil: böylece geçmiş yalnız
   * uzatılabilir, hiçbir gönderim onu kısaltamaz ya da yeniden yazamaz.
   */
  decide = (input: StrategyClaimDecisionInput): StrategyClaimDecisionRecord => {
    assertRuntimeWritable('stratejik iddia kararı kaydet');
    const current = this.effective.find((c) => c.id === input.claimId);
    const existing = this.repo.get(input.claimId);
    const record = validateDecision(input, current, existing);
    if (existing) {
      this.repo.update(record.id, { ...record, createdAt: existing.createdAt });
    } else {
      this.repo.create(record);
    }
    this.refresh();
    return this.repo.get(record.id) as StrategyClaimDecisionRecord;
  };

  /** Test/kurtarma yüzeyi: overlay'i verilen YAPISAL geçerli kümeye döndürür. */
  reset = (seed: StrategyClaimDecisionRecord[]): void => {
    assertRuntimeWritable('stratejik iddia kararlarını sıfırla');
    const parsed = strategyClaimDecisionArraySchema.safeParse(seed);
    if (!parsed.success) {
      throw new StrategyClaimDecisionValidationError(
        parsed.error.issues.map((i) => `${i.path.join('.') || 'kayıt'}: ${i.message}`),
      );
    }
    this.repo.replaceAll(parsed.data);
    this.refresh();
  };
}

export const strategyClaimDecisionStore = new StrategyClaimDecisionCollection(decisionsRepo);

/**
 * Birleşik CANLI iddia listesi — ekran, filtre, tablo, geçmiş ve model
 * kontrolleri için TEK okuma yüzeyi (React DIŞI).
 */
export function effectiveStrategyClaims(): EffectiveStrategyClaim[] {
  return strategyClaimDecisionStore.getSnapshot();
}

/** Aynı birleşik listenin React yüzeyi. */
export function useEffectiveStrategyClaims(): EffectiveStrategyClaim[] {
  return useSyncExternalStore(
    strategyClaimDecisionStore.subscribe,
    strategyClaimDecisionStore.getSnapshot,
    strategyClaimDecisionStore.getSnapshot,
  );
}

export { strategyClaimDecisionInputOf, strategyClaimViolations, strategyClaimCounts };
