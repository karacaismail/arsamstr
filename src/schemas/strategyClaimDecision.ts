import { z } from 'zod';
import { RecordProvenance } from '../domain/record';
import {
  CLAIM_LABELS,
  ClaimType,
  Confidence,
  isFactualClaim,
  type StrategicClaim,
} from '../domain/claims';
import { STRATEGY_CLAIMS } from '../data/strategyClaims';

/**
 * STRATEJİK İDDİA DOĞRULAMA OVERLAY'İ — kayıt şekli, ilk tohum ve birleştirme.
 *
 * Kanonik 14 maddelik iddia kataloğu (`src/data/strategyClaims.ts` →
 * `STRATEGY_CLAIMS`, kaynağı `_strategic.json`) SALT-OKUNURDUR ve `statement`,
 * `source` künyesi, `pillarNo` ile `notes` alanlarının TEK sahibi olarak kalır.
 * Bu overlay yalnızca kullanıcının DOĞRULAMA ve KARAR yaşam döngüsünü taşır:
 * iddia tipi/güveni (yeniden tipleme), doğrulama durumu, doğrulama kaynak ve
 * kanıt referansları, sahip/inceleyen/onaylayan, gözden geçirme tarihi,
 * doğrulama/ret/yeniden açma gerekçeleri ve EKLEME-YALNIZ karar geçmişi.
 *
 * İKİNCİ KAYNAK YASAĞI: katalog İÇERİĞİ (ifade metni, kaynak künyesi, sütun
 * bağı, notlar) overlay yüküne KOPYALANMAZ. Kayıttaki `id` içerik kopyası DEĞİL,
 * katalog satırına BAĞ ANAHTARIDIR.
 *
 * W4 İLE ÇAKIŞMA YASAĞI: W4, 60 pazarlama/strateji ÇERÇEVESİNİN karar deposunun
 * (`arsam.strategyFrameworkDecisions.v1`) kanonik sahibidir. Burası ise
 * `_strategic.json` kaynaklı 14 stratejik İDDİANIN sahibidir. İki ad alanı, iki
 * katalog ve iki kimlik evreni ayrıdır; hiçbiri diğerinin baytlarını yazmaz.
 * Aynı depoya konsalardı "çerçeve seçimi" ile "iddia doğrulaması" tek bir durum
 * numaralandırmasına sıkışır ve hangi kararın hangi anlamı taşıdığı kaybolurdu.
 *
 * DÜRÜSTLÜK ÇEKİRDEĞİ — beş yönlü ayrım korunur:
 *   · VARSAYIM / HEDEF / TAHMİN bir iddia olarak DOĞRULANAMAZ. "%10 pazar payı
 *     hedefi" doğrulanabilir bir olgu değildir; "Doğrulandı" rozeti taşırsa
 *     hedef, gerçekleşmiş gibi okunur.
 *   · Hiçbir iddia, KANITI ve DOĞRULAMA KAYNAĞI olmadan "Gerçek" (FACT) olarak
 *     yeniden tiplenemez.
 *   · Hiçbir iddia, kanıt/kaynak/inceleyen/onaylayan/gerekçe olmadan
 *     "Doğrulandı" durumuna geçirilemez.
 *
 * DÜRÜSTLÜK SINIRI: bu katman YALNIZCA tarayıcı içi kalıcılığı yönetir. Sunucu
 * tarafı işlem, RBAC yetkilendirme, çok kullanıcılı eşzamanlılık, kriptografik
 * kanıt ya da değiştirilemez denetim kaydı SAĞLAMAZ ve İDDİA ETMEZ. Kaynak ve
 * kanıt referansı ile inceleyen/onaylayan kimliği kullanıcı girdisidir; dış
 * sistemde doğrulanmış bir gerçek sayılmaz.
 */

// ---------------------------------------------------------------------------
// Numaralandırmalar
// ---------------------------------------------------------------------------

/**
 * İddianın DOĞRULAMA durumu.
 *
 * Katalogdaki `claimType` iddianın NE OLDUĞUNU söyler (gerçek/varsayım/hedef/
 * tahmin/karar); bu durum ise o iddianın doğrulama sürecinde NEREDE olduğunu
 * söyler. İkisi ayrı eksenlerdir ve tek bir alana sıkıştırılamaz.
 */
export const ClaimVerificationStatus = {
  UNVERIFIED: 'UNVERIFIED',
  IN_VERIFICATION: 'IN_VERIFICATION',
  VERIFIED: 'VERIFIED',
  REJECTED: 'REJECTED',
  REOPENED: 'REOPENED',
} as const;
export type ClaimVerificationStatus =
  (typeof ClaimVerificationStatus)[keyof typeof ClaimVerificationStatus];

export const VERIFICATION_STATUS_LABELS: Record<ClaimVerificationStatus, string> = {
  UNVERIFIED: 'Doğrulanmadı',
  IN_VERIFICATION: 'Doğrulanıyor',
  VERIFIED: 'Doğrulandı',
  REJECTED: 'Reddedildi',
  REOPENED: 'Yeniden Açıldı',
};

// ---------------------------------------------------------------------------
// Kayıt şekli
// ---------------------------------------------------------------------------

/** Tek bir durum geçişi. Yalnız GERÇEK geçişler yazılır; aynı-durum güncellemesi geçmişe girmez. */
export interface StrategyClaimHistoryEvent {
  /** 1'den başlayan kesintisiz sıra. */
  seq: number;
  from: ClaimVerificationStatus;
  to: ClaimVerificationStatus;
  at: string;
  /** Geçişi yapan — kullanıcı girdisidir, doğrulanmış kimlik değildir. */
  actor: string;
  rationale: string | null;
  note: string | null;
}

export interface StrategyClaimDecisionRecord {
  /** Kanonik iddia kimliği (`claim_*`) — bağ anahtarı, içerik kopyası değil. */
  id: string;
  /** İddianın GÜNCEL tipi. Kullanıcı yeniden tipleyebilir; kural kapısı vardır. */
  claimType: ClaimType;
  confidence: Confidence;
  verificationStatus: ClaimVerificationStatus;
  /**
   * DOĞRULAMA kaynakları. Katalogdaki `source` künyesinden AYRIDIR: o, ifadenin
   * nereden alındığını söyler; bu, iddianın neye dayanarak doğrulandığını.
   */
  sourceRefs: string[];
  evidenceRefs: string[];
  owner: string;
  reviewer: string;
  approver: string;
  reviewDate: string | null;
  verificationRationale: string | null;
  rejectionRationale: string | null;
  reopenRationale: string | null;
  history: StrategyClaimHistoryEvent[];
  provenance: RecordProvenance;
  createdAt: string;
  updatedAt: string;
}

/**
 * Form ve servis yüzeyinin paylaştığı kullanıcı girdisi.
 *
 * DİKKAT: `history` BİLEREK YOKTUR. Girdi geçmişi taşısaydı, bir gönderim onu
 * yeniden yazabilir, silebilir ya da yeniden numaralandırabilirdi; "ekleme-yalnız"
 * bir sözleşme yalnız UI nezaketine kalırdı. Geçmiş yalnız GERÇEK bir durum
 * geçişiyle uzar.
 */
export interface StrategyClaimDecisionInput {
  claimId: string;
  claimType: ClaimType;
  confidence: Confidence;
  verificationStatus: ClaimVerificationStatus;
  sourceRefs: string[];
  evidenceRefs: string[];
  owner: string;
  reviewer: string;
  approver: string;
  reviewDate: string | null;
  verificationRationale: string | null;
  rejectionRationale: string | null;
  reopenRationale: string | null;
  /** Durum DEĞİŞTİĞİNDE zorunlu: geçişi kimin yaptığı geçmişte kaybolmaz. */
  transitionActor: string;
  transitionNote: string | null;
}

// ---------------------------------------------------------------------------
// Kanonik kimlik evreni — katalogdan TÜRETİLİR (kopyalanmaz)
// ---------------------------------------------------------------------------

export const STRATEGY_CLAIM_BY_ID: ReadonlyMap<string, StrategicClaim> = new Map(
  STRATEGY_CLAIMS.map((c) => [c.id, c]),
);

const CANONICAL_CLAIM_IDS: ReadonlySet<string> = new Set(STRATEGY_CLAIMS.map((c) => c.id));

// ---------------------------------------------------------------------------
// Şemalar
// ---------------------------------------------------------------------------

const historyShape = z
  .object({
    seq: z.number().int().min(1, 'Karar geçmişi sırası 1 ve üzeri olmalıdır'),
    from: z.nativeEnum(ClaimVerificationStatus),
    to: z.nativeEnum(ClaimVerificationStatus),
    at: z.string().min(1, 'Karar geçmişi zaman damgası boş bırakılamaz'),
    actor: z.string(),
    rationale: z.string().nullable(),
    note: z.string().nullable(),
  })
  .strict();

/**
 * YAPISAL şema — İÇ (dışa açılmaz).
 *
 * İş kuralları (geçiş yasallığı, tip/kanıt/gerekçe kapıları) burada bilerek
 * ZORUNLU KILINMAZ: bunlar depo yazma yolunda Türkçe alan bazlı hatayla
 * reddedilir. Kuralı kalıcılık şemasına koymak, dışarıdan gelmiş ihlalli ama
 * yapısal olarak sağlam bir yükü "bozuk" ilan edip TÜM uygulamayı kapatırdı;
 * oysa böyle bir kayıt okunabilir kalmalı ve ihlali GÖRÜNÜR olmalıdır.
 *
 * KİMLİK ise iş kuralı DEĞİL, kaydın var olma koşuludur: karşılığı olmayan bir
 * kimlik hiçbir iddianın kararı değildir — hangi satıra ait olduğu belirlenemez,
 * ihlal olarak bile raporlanamaz.
 */
const strategyClaimDecisionStructuralSchema = z
  .object({
    id: z
      .string()
      .min(1, 'İddia kimliği boş bırakılamaz')
      .refine((id) => CANONICAL_CLAIM_IDS.has(id), {
        message: 'İddia kimliği kanonik katalogda bulunamadı',
      }),
    claimType: z.nativeEnum(ClaimType),
    confidence: z.nativeEnum(Confidence),
    verificationStatus: z.nativeEnum(ClaimVerificationStatus),
    sourceRefs: z.array(z.string()),
    evidenceRefs: z.array(z.string()),
    owner: z.string(),
    reviewer: z.string(),
    approver: z.string(),
    reviewDate: z.string().nullable(),
    verificationRationale: z.string().nullable(),
    rejectionRationale: z.string().nullable(),
    reopenRationale: z.string().nullable(),
    history: z.array(historyShape),
    provenance: z.nativeEnum(RecordProvenance),
    createdAt: z.string().min(1),
    updatedAt: z.string().min(1),
  })
  .strict()
  .superRefine((record, ctx) => {
    const expected = record.history.map((_e, i) => i + 1);
    const observed = record.history.map((e) => e.seq);
    if (expected.join(',') !== observed.join(',')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['history'],
        message:
          `Karar geçmişi sıra numaraları 1'den başlayarak kesintisiz artmalıdır; ` +
          `beklenen [${expected.join(', ')}], bulunan [${observed.join(', ')}].`,
      });
    }
  });

/**
 * KOLEKSİYON şeması — kimlik evreni sözleşmesi.
 *
 * Overlay, kanonik katalogla BİREBİR örtüşen bir karar evrenidir: tam 14 kayıt,
 * 14 benzersiz kimlik ve kimlik kümesi katalogla aynı. Katalog salt-okunur bir
 * modüldür ve kullanıcı ondan satır ekleyip silemez; bu yüzden W7'deki dinamik
 * evren gevşemesi BURADA GEÇERLİ DEĞİLDİR — eksik, kopya ya da katalog dışı
 * kimlik taşıyan bir yük, kullanıcının gerçek kararı olarak sunulamaz.
 *
 * Kapı fail-closed'dır: yük reddedilir, ham bayt'lar depo katmanında korunur ve
 * hazırlık `corrupt-payload` olarak engellenir. Sessiz onarım YAPILMAZ.
 */
export const strategyClaimDecisionArraySchema: z.ZodType<StrategyClaimDecisionRecord[]> = z
  .array(strategyClaimDecisionStructuralSchema)
  .superRefine((records, ctx) => {
    if (records.length !== CANONICAL_CLAIM_IDS.size) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          `Stratejik iddia karar overlay'i kanonik katalogdaki ${CANONICAL_CLAIM_IDS.size} ` +
          `iddianın tamamını taşımalıdır; ${records.length} kayıt bulundu.`,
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
        message: `Aynı iddia kimliği birden çok karar kaydı taşıyor: ${[...duplicated].join(', ')}`,
      });
    }

    const missing = [...CANONICAL_CLAIM_IDS].filter((id) => !seen.has(id));
    if (missing.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Kanonik iddia kimlikleri karar overlay'inde eksik: ${missing.join(', ')}`,
      });
    }
  });

/**
 * TEKİL KAYIT yüzeyi — kalıcılık katmanına öğe/kurtarma (salvage) şeması olarak
 * verilir ve BİLEREK fail-closed'dır.
 *
 * NEDEN: kimlik bütünlüğü BÖLÜNEMEZ bir koleksiyon özelliğidir. Bir kaydın
 * eksik mi, kopya mı, yoksa yerinde mi olduğu YALNIZ koleksiyon bağlamında
 * kanıtlanabilir. Tekil kayıt "kendi başına kurtarılabilir" SAYILSAYDI, genel
 * depo yolu koleksiyon şemasının reddini atlardı.
 */
export const strategyClaimDecisionRecordSchema: z.ZodType<StrategyClaimDecisionRecord> =
  strategyClaimDecisionStructuralSchema.superRefine((_record, ctx) => {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        'Tekil stratejik iddia karar kaydı kendi başına kurtarılamaz: eksik veya kopya ' +
        "kimlik yalnız tam karar overlay'i bağlamında kanıtlanabilir. Kayıt, kanonik " +
        '14 kimlikli koleksiyonun parçası olarak doğrulanmalıdır.',
    });
  });

// ---------------------------------------------------------------------------
// Tohum
// ---------------------------------------------------------------------------

/**
 * Tohum zaman damgası SABİTTİR: ilk açılışta yazılan bayt'lar her kurulumda
 * aynıdır ve kalıcı katman incelenebilir kalır.
 */
export const STRATEGY_CLAIM_DECISION_SEED_STAMP = '2026-08-10T00:00:00.000Z';

/**
 * İlk açılış tohumu — MEKANİK ve NÖTR projeksiyon.
 *
 * Katalogdaki KARAR alanları (tip, güven, sahip, gözden geçirme tarihi ve varsa
 * tek kanıt referansı) olduğu gibi zarfa sarılır; iddia METNİ, kaynak künyesi,
 * sütun bağı ve notlar SARILMAZ. Nötrlük şu demektir: tohum hiçbir doğrulama
 * iddiası ÜRETMEZ — durum "Doğrulanmadı", karar geçmişi boş, inceleyen ve
 * onaylayan atanmamış, doğrulama kaynağı girilmemiştir. Birleşik satırlar tohum
 * durumunda statik sayfayla SEMANTİK olarak ayırt edilemez ve mevcut
 * `claimCompleteness` ölçütü birebir aynı sonucu verir.
 */
export function seedStrategyClaimDecisions(): StrategyClaimDecisionRecord[] {
  return STRATEGY_CLAIMS.map((c) => ({
    id: c.id,
    claimType: c.claimType,
    confidence: c.confidence,
    verificationStatus: ClaimVerificationStatus.UNVERIFIED,
    sourceRefs: [],
    evidenceRefs: c.evidenceRef ? [c.evidenceRef] : [],
    owner: c.owner,
    reviewer: '',
    approver: '',
    reviewDate: c.reviewDate,
    verificationRationale: null,
    rejectionRationale: null,
    reopenRationale: null,
    history: [],
    provenance: RecordProvenance.SEED,
    createdAt: STRATEGY_CLAIM_DECISION_SEED_STAMP,
    updatedAt: STRATEGY_CLAIM_DECISION_SEED_STAMP,
  }));
}

// ---------------------------------------------------------------------------
// Birleşik (effective) iddia
// ---------------------------------------------------------------------------

/**
 * Birleşik satır: katalog içeriği + kullanıcı doğrulaması. Ekran, filtre, tablo,
 * geçmiş ve model kontrolleri BU listeyi okur — statik katalogu değil.
 *
 * `evidenceRef` (tekil) mevcut `claimCompleteness` sözleşmesiyle uyum için
 * KORUNUR ve `evidenceRefs`'in ilk öğesinden TÜRETİLİR; ayrı bir gerçek taşımaz.
 */
export interface EffectiveStrategyClaim
  extends Omit<StrategicClaim, 'claimType' | 'confidence' | 'owner' | 'reviewDate' | 'evidenceRef'> {
  claimType: ClaimType;
  confidence: Confidence;
  verificationStatus: ClaimVerificationStatus;
  sourceRefs: string[];
  evidenceRefs: string[];
  /** `evidenceRefs[0]` — türetilmiş uyum alanı, ikinci kaynak değildir. */
  evidenceRef: string | null;
  owner: string;
  reviewer: string;
  approver: string;
  reviewDate: string | null;
  verificationRationale: string | null;
  rejectionRationale: string | null;
  reopenRationale: string | null;
  history: StrategyClaimHistoryEvent[];
  decisionProvenance: RecordProvenance;
  decisionUpdatedAt: string;
}

/**
 * Katalog satırı + overlay kaydı → birleşik satır.
 *
 * Overlay okunamıyor/yoksa katalog karar alanları OLDUĞU GİBİ kullanılır ve
 * satır TOHUM kaynaklı işaretlenir — kullanıcı kararı gibi sunulmaz.
 */
export function mergeStrategyClaimDecision(
  claim: StrategicClaim,
  decision: StrategyClaimDecisionRecord | undefined,
): EffectiveStrategyClaim {
  const {
    claimType: _ct,
    confidence: _cf,
    owner: _ow,
    reviewDate: _rd,
    evidenceRef,
    ...catalog
  } = claim;

  if (!decision) {
    return {
      ...catalog,
      source: { ...claim.source },
      claimType: claim.claimType,
      confidence: claim.confidence,
      verificationStatus: ClaimVerificationStatus.UNVERIFIED,
      sourceRefs: [],
      evidenceRefs: evidenceRef ? [evidenceRef] : [],
      evidenceRef,
      owner: claim.owner,
      reviewer: '',
      approver: '',
      reviewDate: claim.reviewDate,
      verificationRationale: null,
      rejectionRationale: null,
      reopenRationale: null,
      history: [],
      decisionProvenance: RecordProvenance.SEED,
      decisionUpdatedAt: STRATEGY_CLAIM_DECISION_SEED_STAMP,
    };
  }

  const evidenceRefs = [...decision.evidenceRefs];
  return {
    ...catalog,
    source: { ...claim.source },
    claimType: decision.claimType,
    confidence: decision.confidence,
    verificationStatus: decision.verificationStatus,
    sourceRefs: [...decision.sourceRefs],
    evidenceRefs,
    evidenceRef: evidenceRefs[0] ?? null,
    owner: decision.owner,
    reviewer: decision.reviewer,
    approver: decision.approver,
    reviewDate: decision.reviewDate,
    verificationRationale: decision.verificationRationale,
    rejectionRationale: decision.rejectionRationale,
    reopenRationale: decision.reopenRationale,
    history: decision.history.map((e) => ({ ...e })),
    decisionProvenance: decision.provenance,
    decisionUpdatedAt: decision.updatedAt,
  };
}

/**
 * Birleşik satırdan TAM karar girdisi. Çağıranlar mevcut CANLI kararı bu
 * yüzeyden alır ve yalnız değiştirmek istedikleri alanı düzenler; kısmi yama
 * yoktur, çünkü hangi alanın gönderilmediği belirsiz kalırdı.
 */
export function strategyClaimDecisionInputOf(
  claim: EffectiveStrategyClaim,
): StrategyClaimDecisionInput {
  return {
    claimId: claim.id,
    claimType: claim.claimType,
    confidence: claim.confidence,
    verificationStatus: claim.verificationStatus,
    sourceRefs: [...claim.sourceRefs],
    evidenceRefs: [...claim.evidenceRefs],
    owner: claim.owner,
    reviewer: claim.reviewer,
    approver: claim.approver,
    reviewDate: claim.reviewDate,
    verificationRationale: claim.verificationRationale,
    rejectionRationale: claim.rejectionRationale,
    reopenRationale: claim.reopenRationale,
    transitionActor: '',
    transitionNote: null,
  };
}

// ---------------------------------------------------------------------------
// İhlal projeksiyonu — dışarıdan sızmış/eski kayıtlar GÖRÜNÜR kalır
// ---------------------------------------------------------------------------

const blank = (v: string | null): boolean => (v ?? '').trim() === '';

const anyRef = (refs: string[]): boolean => refs.some((r) => !blank(r));

/**
 * CANLI birleşik listeden türeyen doğrulama ihlalleri.
 *
 * Bu fonksiyon depo yazma yolundaki kuralın AYNASI değil, TAMAMLAYICISIDIR:
 * yazma yolu yeni ihlalleri engeller, bu projeksiyon ise dışarıdan sızmış ya da
 * kural devreye girmeden önce yazılmış kayıtları GÖRÜNÜR kılar. Yapısal olarak
 * sağlam ama iş kuralına aykırı bir kayıt "bozuk" ilan edilip gizlenmez.
 */
export function strategyClaimViolations(rows: EffectiveStrategyClaim[]): string[] {
  const out: string[] = [];

  for (const c of rows) {
    const name = `${c.id} (${c.statement.slice(0, 60)}…)`;

    if (c.verificationStatus === ClaimVerificationStatus.VERIFIED) {
      if (!isFactualClaim(c.claimType)) {
        out.push(
          `${name}: "${CLAIM_LABELS[c.claimType]}" tipli iddia DOĞRULANDI olarak kaydedilmiş — ` +
            'varsayım, hedef ve tahmin doğrulanabilir bir olgu değildir; gerçekleşmiş gibi okunur.',
        );
      }
      const missing: string[] = [];
      if (!anyRef(c.evidenceRefs)) missing.push('kanıt referansı yok');
      if (!anyRef(c.sourceRefs)) missing.push('doğrulama kaynağı yok');
      if (blank(c.owner)) missing.push('sahip yok');
      if (blank(c.reviewer)) missing.push('inceleyen yok');
      if (blank(c.approver)) missing.push('onaylayan yok');
      if (blank(c.verificationRationale)) missing.push('doğrulama gerekçesi yok');
      if (missing.length > 0) {
        out.push(
          `${name}: ${VERIFICATION_STATUS_LABELS.VERIFIED} ama doğrulama önkoşulları eksik — ` +
            `${missing.join(', ')}`,
        );
      }
    }

    if (c.claimType === ClaimType.FACT) {
      const missing: string[] = [];
      if (!anyRef(c.evidenceRefs)) missing.push('kanıt referansı yok');
      if (!anyRef(c.sourceRefs)) missing.push('doğrulama kaynağı yok');
      if (c.verificationStatus !== ClaimVerificationStatus.VERIFIED) {
        missing.push(`durumu "${VERIFICATION_STATUS_LABELS[c.verificationStatus]}"`);
      }
      if (missing.length > 0) {
        out.push(
          `${name}: "${CLAIM_LABELS.FACT}" olarak tiplenmiş ama dayanağı yok — ` +
            `${missing.join(', ')}`,
        );
      }
    }

    if (c.verificationStatus === ClaimVerificationStatus.REJECTED && blank(c.rejectionRationale)) {
      out.push(`${name}: ${VERIFICATION_STATUS_LABELS.REJECTED} ama ret gerekçesi yok`);
    }
    if (c.verificationStatus === ClaimVerificationStatus.REOPENED && blank(c.reopenRationale)) {
      out.push(`${name}: ${VERIFICATION_STATUS_LABELS.REOPENED} ama yeniden açma gerekçesi yok`);
    }
  }

  return out;
}

/** Model kontrolü ve KPI'ların paylaştığı CANLI sayaçlar. */
export interface StrategyClaimCounts {
  total: number;
  unverified: number;
  inVerification: number;
  verified: number;
  rejected: number;
  reopened: number;
  factClaims: number;
  nonFactualClaims: number;
  evidenceGaps: number;
}

export function strategyClaimCounts(rows: EffectiveStrategyClaim[]): StrategyClaimCounts {
  const by = (s: ClaimVerificationStatus): number =>
    rows.filter((c) => c.verificationStatus === s).length;
  return {
    total: rows.length,
    unverified: by(ClaimVerificationStatus.UNVERIFIED),
    inVerification: by(ClaimVerificationStatus.IN_VERIFICATION),
    verified: by(ClaimVerificationStatus.VERIFIED),
    rejected: by(ClaimVerificationStatus.REJECTED),
    reopened: by(ClaimVerificationStatus.REOPENED),
    factClaims: rows.filter((c) => c.claimType === ClaimType.FACT).length,
    nonFactualClaims: rows.filter((c) => !isFactualClaim(c.claimType)).length,
    evidenceGaps: rows.filter((c) => !anyRef(c.evidenceRefs)).length,
  };
}
