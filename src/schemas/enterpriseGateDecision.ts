import { z } from 'zod';
import { ENTERPRISE_GATES } from '../data/enterpriseGates';
import { RecordProvenance } from '../domain/record';
import { CriterionStatus, EvidenceType, GateStatus } from '../domain/governance';
import {
  Maturity,
  ReadinessStatus,
  type CompanyFormationReadiness,
  type EnterpriseCriterion,
  type EnterpriseGate,
  type FormationItem,
  type GateBlockingRule,
} from '../domain/enterprise';

/**
 * KURUMSAL KAPI KARAR OVERLAY'İ — kayıt şekli, ilk tohum ve birleştirme.
 *
 * Kanonik 13 kapılık katalog (`src/data/enterpriseGates.ts` → `ENTERPRISE_GATES`)
 * SALT-OKUNURDUR ve tek içerik kaynağı olarak kalır. Bu overlay yalnızca
 * kullanıcının KARAR YAŞAM DÖNGÜSÜNÜ taşır: kapı durumu, olgunluk, kriter
 * durumu + kanıt referansı/tipi, şirket kuruluş hazırlık maddelerinin durumu ve
 * bloke kurallarının çözüm kaydı.
 *
 * İKİNCİ KAYNAK YASAĞI: katalog içeriği (code, title, purpose, ownerName,
 * approverName, rule metni, kriter başlığı, bağımlılık grafiği, çıktı listesi…)
 * overlay yüküne KOPYALANMAZ. Kopyalansaydı aynı gerçek iki yerde yaşar, katalog
 * güncellemesi kalıcı kopyayı sessizce yalanlar ve hangisinin doğru olduğu karar
 * verilemez olurdu. Overlay kayıtlarındaki `id` / `criterionId` / `itemIndex` /
 * `blockerId` alanları içerik kopyası DEĞİL, katalogdaki satıra BAĞ ANAHTARIDIR.
 *
 * DÜRÜSTLÜK SINIRI: bu katman YALNIZCA tarayıcı içi kalıcılığı yönetir. Sunucu
 * tarafı işlem (transaction), RBAC yetkilendirme, çok kullanıcılı eşzamanlılık
 * ya da değiştirilemez denetim kaydı SAĞLAMAZ ve İDDİA ETMEZ. Kanıt referansı
 * kullanıcı girdisidir; dış sistemde doğrulanmış bir gerçek sayılmaz.
 */

// ---------------------------------------------------------------------------
// Kayıt şekli
// ---------------------------------------------------------------------------

export interface GateCriterionDecision {
  /** Katalogdaki giriş/çıkış kriterine BAĞ ANAHTARI. */
  criterionId: string;
  status: CriterionStatus;
  /** Kullanıcının girdiği kanıt referansı — dış sistemde doğrulanmış değildir. */
  evidenceRef: string | null;
  /**
   * Kanıtın TİPİ. Varsayım/tahmin/hedef gerçek kanıt sayılmaz; kapı geçişi bu
   * ayrımı mevcut domain kuralıyla (`isFactualEvidence`) uygular.
   */
  evidenceType: EvidenceType | null;
  note: string | null;
}

export interface GateFormationItemDecision {
  /** Katalogdaki kuruluş hazırlık maddesinin SIRA anahtarı. */
  itemIndex: number;
  status: ReadinessStatus;
  evidenceRef: string | null;
  note: string | null;
}

export interface GateBlockerDecision {
  /** Katalogdaki bloke kuralına BAĞ ANAHTARI (`br_<gateId>_<n>`). */
  blockerId: string;
  active: boolean;
  /** Pasifleştirme YALNIZ kanıt referansı + gerekçe ile mümkündür. */
  resolutionEvidenceRef: string | null;
  resolutionNote: string | null;
}

export interface EnterpriseGateDecisionRecord {
  /** Kanonik kapı kimliği (`gate_g<n>`) — bağ anahtarı, içerik kopyası değil. */
  id: string;
  status: GateStatus;
  maturity: Maturity;
  criteria: GateCriterionDecision[];
  formationItems: GateFormationItemDecision[];
  blockers: GateBlockerDecision[];
  /** Kullanıcının karar gerekçesi — katalogdaki purpose/rationale'dan AYRI yaşar. */
  decisionNote: string | null;
  provenance: RecordProvenance;
  createdAt: string;
  updatedAt: string;
}

/** Form ve servis yüzeyinin paylaştığı kullanıcı girdisi. */
export interface EnterpriseGateDecisionInput {
  gateId: string;
  status: GateStatus;
  maturity: Maturity;
  criteria: GateCriterionDecision[];
  formationItems: GateFormationItemDecision[];
  blockers: GateBlockerDecision[];
  decisionNote: string | null;
}

// ---------------------------------------------------------------------------
// Kanonik kimlik evreni — katalogdan TÜRETİLİR (kopyalanmaz)
// ---------------------------------------------------------------------------

export interface GateIdentityUniverse {
  gate: EnterpriseGate;
  /** Giriş + çıkış kriterlerinin katalog SIRASINDAKİ kimlikleri. */
  criterionIds: string[];
  formationItemCount: number;
  blockerIds: string[];
}

function universeOf(gate: EnterpriseGate): GateIdentityUniverse {
  return {
    gate,
    criterionIds: [...gate.entranceCriteria, ...gate.exitCriteria].map((c) => c.id),
    formationItemCount: gate.companyFormationReadiness.items.length,
    blockerIds: gate.blockingRules.map((b) => b.id),
  };
}

export const GATE_UNIVERSE: ReadonlyMap<string, GateIdentityUniverse> = new Map(
  ENTERPRISE_GATES.map((g) => [g.id, universeOf(g)]),
);

const CANONICAL_GATE_IDS: ReadonlySet<string> = new Set(ENTERPRISE_GATES.map((g) => g.id));

// ---------------------------------------------------------------------------
// Şemalar
// ---------------------------------------------------------------------------

const criterionDecisionShape = z
  .object({
    criterionId: z.string().min(1, 'Kriter kimliği boş bırakılamaz'),
    status: z.nativeEnum(CriterionStatus),
    evidenceRef: z.string().nullable(),
    evidenceType: z.nativeEnum(EvidenceType).nullable(),
    note: z.string().nullable(),
  })
  .strict();

const formationDecisionShape = z
  .object({
    itemIndex: z.number().int().min(0),
    status: z.nativeEnum(ReadinessStatus),
    evidenceRef: z.string().nullable(),
    note: z.string().nullable(),
  })
  .strict();

const blockerDecisionShape = z
  .object({
    blockerId: z.string().min(1, 'Bloke kuralı kimliği boş bırakılamaz'),
    active: z.boolean(),
    resolutionEvidenceRef: z.string().nullable(),
    resolutionNote: z.string().nullable(),
  })
  .strict();

/**
 * YAPISAL şema — İÇ (dışa açılmaz).
 *
 * İş kuralları (kanıtsız PASSED yasağı, blocker çözüm kanıtı, önkoşul zinciri)
 * burada bilerek ZORUNLU KILINMAZ: kural depo yazma yolunda Türkçe alan bazlı
 * hatayla reddedilir. Kuralı kalıcılık şemasına koymak, dışarıdan gelmiş ihlalli
 * ama yapısal olarak sağlam bir yükü "bozuk" ilan edip TÜM uygulamayı kapatırdı;
 * oysa böyle bir kayıt okunabilir kalmalı ve ihlali ekranda GÖRÜNÜR olmalıdır.
 *
 * KİMLİK ise iş kuralı DEĞİL, kaydın var olma koşuludur: `id` katalogdaki kapıya,
 * `criterionId`/`itemIndex`/`blockerId` o kapının kendi satırlarına BAĞ
 * ANAHTARIDIR. Karşılığı olmayan ya da eksik/kopya bir bağ kümesi hiçbir kapının
 * kararı değildir — hangi satıra ait olduğu belirlenemez, ihlal olarak bile
 * raporlanamaz. Bu yüzden kimlik kapısı yapısal şemadadır.
 */
const enterpriseGateDecisionStructuralSchema = z
  .object({
    id: z
      .string()
      .min(1, 'Kapı kimliği boş bırakılamaz')
      .refine((id) => CANONICAL_GATE_IDS.has(id), {
        message: 'Kapı kimliği kanonik katalogda bulunamadı',
      }),
    status: z.nativeEnum(GateStatus),
    maturity: z.nativeEnum(Maturity),
    criteria: z.array(criterionDecisionShape),
    formationItems: z.array(formationDecisionShape),
    blockers: z.array(blockerDecisionShape),
    decisionNote: z.string().nullable(),
    provenance: z.nativeEnum(RecordProvenance),
    createdAt: z.string().min(1),
    updatedAt: z.string().min(1),
  })
  .strict()
  .superRefine((record, ctx) => {
    const universe = GATE_UNIVERSE.get(record.id);
    // Bilinmeyen kapı kimliği yukarıdaki `refine` ile zaten raporlandı; burada
    // bağ evrenini kıyaslayacak bir katalog satırı yoktur.
    if (!universe) return;

    coverageIssues(
      ctx,
      'criteria',
      universe.criterionIds,
      record.criteria.map((c) => c.criterionId),
      'kriter',
    );
    coverageIssues(
      ctx,
      'formationItems',
      universe.gate.companyFormationReadiness.items.map((_i, n) => String(n)),
      record.formationItems.map((f) => String(f.itemIndex)),
      'kuruluş hazırlık maddesi',
    );
    coverageIssues(
      ctx,
      'blockers',
      universe.blockerIds,
      record.blockers.map((b) => b.blockerId),
      'bloke kuralı',
    );
  });

/**
 * Bağ kümesi kapsama denetimi: eksik, kopya ve kataloğa yabancı kimlikler.
 * Üçü de "kısmen doğru veri" DEĞİLDİR; hangi satırın kararının kaybolduğu ya da
 * hangi kopyanın geçerli olduğu belirlenemez.
 */
function coverageIssues(
  ctx: z.RefinementCtx,
  path: string,
  canonical: string[],
  observed: string[],
  label: string,
): void {
  const canonicalSet = new Set(canonical);
  const seen = new Set<string>();
  const duplicated = new Set<string>();
  const unknown: string[] = [];

  for (const key of observed) {
    if (!canonicalSet.has(key)) unknown.push(key);
    if (seen.has(key)) duplicated.add(key);
    seen.add(key);
  }
  const missing = canonical.filter((k) => !seen.has(k));

  if (unknown.length > 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [path],
      message: `Bu kapıya ait olmayan ${label} kimliği: ${unknown.join(', ')}`,
    });
  }
  if (duplicated.size > 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [path],
      message: `Aynı ${label} birden çok karar kaydı taşıyor: ${[...duplicated].join(', ')}`,
    });
  }
  if (missing.length > 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [path],
      message: `Kapının ${label} kümesi eksik: ${missing.join(', ')}`,
    });
  }
}

/**
 * KOLEKSİYON şeması — kimlik evreni sözleşmesi.
 *
 * Overlay, kanonik katalogla BİREBİR örtüşen bir karar evrenidir: tam 13 kayıt,
 * 13 benzersiz kimlik ve kimlik kümesi katalogla aynı. Tek tek alanları geçerli
 * olsa bile eksik, aynı kimliği iki kez taşıyan ya da katalog dışı kimlik içeren
 * bir yük kabul edilmez: eksik/uyumsuz overlay'i kullanıcının gerçek kararıymış
 * gibi göstermek olurdu.
 *
 * Kapı fail-closed'dır: yük reddedilir, ham bayt'lar depo katmanında korunur ve
 * hazırlık `corrupt-payload` olarak engellenir. Sessiz onarım (eksiği tohumla
 * tamamlamak, fazlayı düşürmek) YAPILMAZ — kullanıcının bayt'ları kanoniktir.
 */
export const enterpriseGateDecisionArraySchema: z.ZodType<EnterpriseGateDecisionRecord[]> = z
  .array(enterpriseGateDecisionStructuralSchema)
  .superRefine((records, ctx) => {
    if (records.length !== CANONICAL_GATE_IDS.size) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          `Kapı karar overlay'i kanonik katalogdaki ${CANONICAL_GATE_IDS.size} kapının ` +
          `tamamını taşımalıdır; ${records.length} kayıt bulundu.`,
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
        message: `Aynı kapı kimliği birden çok karar kaydı taşıyor: ${[...duplicated].join(', ')}`,
      });
    }

    const missing = [...CANONICAL_GATE_IDS].filter((id) => !seen.has(id));
    if (missing.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Kanonik kapı kimlikleri karar overlay'inde eksik: ${missing.join(', ')}`,
      });
    }
  });

/**
 * TEKİL KAYIT yüzeyi — kalıcılık katmanına öğe/kurtarma (salvage) şeması olarak
 * verilir ve BİLEREK fail-closed'dır.
 *
 * NEDEN: kimlik bütünlüğü BÖLÜNEMEZ bir koleksiyon özelliğidir. Bir kapı karar
 * kaydının eksik mi, kopya mı, yoksa yerinde mi olduğu YALNIZ koleksiyon
 * bağlamında kanıtlanabilir; kaydın kendisine bakarak bu soru cevaplanamaz —
 * eksik bir yükte kalan kayıtların her biri, tam ve geçerli bir yüktekiyle
 * birebir aynıdır.
 *
 * Tekil kayıt "kendi başına kurtarılabilir" SAYILSAYDI, genel depo yolu
 * koleksiyon şemasının reddini atlardı: kalıcılık katmanı bir yükü, koleksiyon
 * kapısı onu reddetmiş olsa bile "her kayıt tek tek geçerli" gerekçesiyle
 * yeniden güvenilir ilan ederdi.
 */
export const enterpriseGateDecisionRecordSchema: z.ZodType<EnterpriseGateDecisionRecord> =
  enterpriseGateDecisionStructuralSchema.superRefine((_record, ctx) => {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        'Tekil kapı karar kaydı kendi başına kurtarılamaz: eksik veya kopya kimlik ' +
        "yalnız tam karar overlay'i bağlamında kanıtlanabilir. Kayıt, kanonik 13 " +
        'kimlikli koleksiyonun parçası olarak doğrulanmalıdır.',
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
export const ENTERPRISE_GATE_DECISION_SEED_STAMP = '2026-08-10T00:00:00.000Z';

/**
 * İlk açılış tohumu — MEKANİK ve NÖTR projeksiyon. Katalogdaki KARAR alanları
 * (ve yalnız onlar) zarfa sarılır: 13 kayıt, katalog sırasında, içerik alanı yok.
 * Tohum hiçbir alanı değiştirmez; birleşik kapılar tohum durumunda katalogla
 * semantik olarak birebir aynıdır.
 */
export function seedEnterpriseGateDecisions(): EnterpriseGateDecisionRecord[] {
  return ENTERPRISE_GATES.map((g) => ({
    id: g.id,
    status: g.status,
    maturity: g.maturity,
    criteria: [...g.entranceCriteria, ...g.exitCriteria].map((c) => ({
      criterionId: c.id,
      status: c.status,
      evidenceRef: c.evidenceId,
      evidenceType: null,
      note: c.notes,
    })),
    formationItems: g.companyFormationReadiness.items.map((i, n) => ({
      itemIndex: n,
      status: i.status,
      evidenceRef: i.evidenceRef,
      note: i.note,
    })),
    blockers: g.blockingRules.map((b) => ({
      blockerId: b.id,
      active: b.blocks,
      resolutionEvidenceRef: null,
      resolutionNote: null,
    })),
    decisionNote: null,
    provenance: RecordProvenance.SEED,
    createdAt: ENTERPRISE_GATE_DECISION_SEED_STAMP,
    updatedAt: ENTERPRISE_GATE_DECISION_SEED_STAMP,
  }));
}

// ---------------------------------------------------------------------------
// Birleşik (effective) kapı
// ---------------------------------------------------------------------------

export interface EffectiveGateCriterion extends EnterpriseCriterion {
  /** Kanıt tipi — gerçek/gerçek-olmayan ayrımı burada görünür kalır. */
  evidenceType: EvidenceType | null;
}

export interface EffectiveBlockingRule extends GateBlockingRule {
  resolutionEvidenceRef: string | null;
  resolutionNote: string | null;
}

/**
 * Birleşik satır: katalog içeriği + kullanıcı kararı. Ekran, KPI/formation
 * rollup ve model kontrolleri BU listeyi okur — statik katalogu değil.
 */
export interface EffectiveEnterpriseGate
  extends Omit<EnterpriseGate, 'entranceCriteria' | 'exitCriteria' | 'blockingRules'> {
  entranceCriteria: EffectiveGateCriterion[];
  exitCriteria: EffectiveGateCriterion[];
  blockingRules: EffectiveBlockingRule[];
  decisionNote: string | null;
  decisionProvenance: RecordProvenance;
  decisionUpdatedAt: string;
}

/**
 * Kuruluş hazırlığının TOPLU durumu TÜRETİLİR, kopyalanmaz. Türetme kuralı
 * katalogdaki (`src/data/enterpriseGates.ts` → `formationOf`) kuralla birebir
 * aynıdır: tohum durumunda birleşik kapı katalogla ayırt edilemez olmalıdır.
 */
function formationStatusOf(required: boolean, items: FormationItem[]): ReadinessStatus {
  if (!required) return items.length === 0 ? ReadinessStatus.READY : ReadinessStatus.PARTIAL;
  if (items.some((i) => i.status === ReadinessStatus.BLOCKED)) return ReadinessStatus.BLOCKED;
  if (items.length > 0 && items.every((i) => i.status === ReadinessStatus.READY)) {
    return ReadinessStatus.READY;
  }
  if (items.some((i) => i.status !== ReadinessStatus.UNREADY)) return ReadinessStatus.PARTIAL;
  return ReadinessStatus.UNREADY;
}

function catalogCriterion(c: EnterpriseCriterion): EffectiveGateCriterion {
  return { ...c, evidenceType: null };
}

function catalogBlocker(b: GateBlockingRule): EffectiveBlockingRule {
  return { ...b, resolutionEvidenceRef: null, resolutionNote: null };
}

function mergedCriterion(
  c: EnterpriseCriterion,
  d: GateCriterionDecision | undefined,
): EffectiveGateCriterion {
  if (!d) return catalogCriterion(c);
  return {
    ...c,
    status: d.status,
    evidenceId: d.evidenceRef,
    evidenceType: d.evidenceType,
    notes: d.note,
  };
}

/**
 * Katalog satırı + overlay kaydı → birleşik satır.
 *
 * Overlay okunamıyor/yoksa katalog karar alanları OLDUĞU GİBİ kullanılır ve satır
 * TOHUM kaynaklı işaretlenir — kullanıcı kararı gibi sunulmaz.
 */
export function mergeEnterpriseGateDecision(
  gate: EnterpriseGate,
  decision: EnterpriseGateDecisionRecord | undefined,
): EffectiveEnterpriseGate {
  if (!decision) {
    return {
      ...gate,
      entranceCriteria: gate.entranceCriteria.map(catalogCriterion),
      exitCriteria: gate.exitCriteria.map(catalogCriterion),
      blockingRules: gate.blockingRules.map(catalogBlocker),
      companyFormationReadiness: {
        ...gate.companyFormationReadiness,
        items: gate.companyFormationReadiness.items.map((i) => ({ ...i })),
      },
      decisionNote: null,
      decisionProvenance: RecordProvenance.SEED,
      decisionUpdatedAt: ENTERPRISE_GATE_DECISION_SEED_STAMP,
    };
  }

  const criterionById = new Map(decision.criteria.map((c) => [c.criterionId, c]));
  const formationByIndex = new Map(decision.formationItems.map((f) => [f.itemIndex, f]));
  const blockerById = new Map(decision.blockers.map((b) => [b.blockerId, b]));

  const items: FormationItem[] = gate.companyFormationReadiness.items.map((i, n) => {
    const d = formationByIndex.get(n);
    return d ? { ...i, status: d.status, evidenceRef: d.evidenceRef, note: d.note } : { ...i };
  });
  const formation: CompanyFormationReadiness = {
    ...gate.companyFormationReadiness,
    status: formationStatusOf(gate.companyFormationReadiness.required, items),
    items,
  };

  return {
    ...gate,
    status: decision.status,
    maturity: decision.maturity,
    entranceCriteria: gate.entranceCriteria.map((c) => mergedCriterion(c, criterionById.get(c.id))),
    exitCriteria: gate.exitCriteria.map((c) => mergedCriterion(c, criterionById.get(c.id))),
    blockingRules: gate.blockingRules.map((b) => {
      const d = blockerById.get(b.id);
      return d
        ? {
            ...b,
            blocks: d.active,
            resolutionEvidenceRef: d.resolutionEvidenceRef,
            resolutionNote: d.resolutionNote,
          }
        : catalogBlocker(b);
    }),
    companyFormationReadiness: formation,
    decisionNote: decision.decisionNote,
    decisionProvenance: decision.provenance,
    decisionUpdatedAt: decision.updatedAt,
  };
}

/**
 * Birleşik kapıdan TAM karar girdisi. Form ve çağıranlar mevcut CANLI kararı bu
 * yüzeyden alır ve yalnız değiştirmek istedikleri alanı düzenler; kısmi yama
 * yoktur, çünkü hangi satırın kararının gönderilmediği belirsiz kalırdı.
 */
export function gateDecisionInputOf(gate: EffectiveEnterpriseGate): EnterpriseGateDecisionInput {
  return {
    gateId: gate.id,
    status: gate.status,
    maturity: gate.maturity,
    criteria: [...gate.entranceCriteria, ...gate.exitCriteria].map((c) => ({
      criterionId: c.id,
      status: c.status,
      evidenceRef: c.evidenceId,
      evidenceType: c.evidenceType,
      note: c.notes,
    })),
    formationItems: gate.companyFormationReadiness.items.map((i, n) => ({
      itemIndex: n,
      status: i.status,
      evidenceRef: i.evidenceRef,
      note: i.note,
    })),
    blockers: gate.blockingRules.map((b) => ({
      blockerId: b.id,
      active: b.blocks,
      resolutionEvidenceRef: b.resolutionEvidenceRef,
      resolutionNote: b.resolutionNote,
    })),
    decisionNote: gate.decisionNote,
  };
}
