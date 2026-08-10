import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { render, screen, cleanup, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../app/App';
import { ENTERPRISE_GATES } from '../data/enterpriseGates';
import { ENTERPRISE_QUESTIONS } from '../data/enterpriseQuestions';
import { CriterionStatus, EvidenceType, GateStatus } from '../domain/governance';
import { Maturity, ReadinessStatus } from '../domain/enterprise';
import { AnswerType, ReviewStatus } from '../domain/questions';
import type { QuestionGovernanceRecord } from '../schemas/governanceRecords';
import {
  emptyQuestionRecord,
  governanceRecordStore,
} from '../services/governanceRecordStore';
import { runModelChecks } from '../services/modelCheckService';

vi.mock('echarts', () => ({
  init: () => ({ setOption() {}, resize() {}, dispose() {}, on() {} }),
  graphic: { clipRectByRect: () => ({}) },
}));

/**
 * W5 — KALICI ENTERPRISE GATE KONTROL DÜZLEMİ.
 *
 * Statik `src/data/enterpriseGates.ts` DEĞİŞMEYEN salt-okunur seed/katalog olarak
 * kalır. Kullanıcının kapı KARARI (kriter durumu + kanıt referansı/tipi, olgunluk,
 * kuruluş hazırlığı maddeleri, blocker çözümü, kapı durumu) ayrı ve tipli bir
 * kalıcı overlay'de yaşar; ekran, KPI/formation rollup ve model kontrolleri YALNIZ
 * birleşik (effective) kapıları okur.
 *
 * Bu dosya tam olarak bu sözleşmeyi ölçer:
 *
 *  A. Kanon ve overlay — 13 benzersiz G0–G12 kimliği/sırası korunur, overlay
 *     katalog içeriğini localStorage'a KOPYALAMAZ, tohum deterministiktir.
 *  B. Gerçek kullanıcı geçişi ve ATOMİKLİK — PASSED iş kuralı geçmeden hiçbir
 *     byte yazılmaz; reddedilen mutasyon kısmi iz bırakmaz.
 *  C. Canlı projeksiyon ve izlenebilirlik — sayfa/KPI/formation rollup canlı,
 *     GateCode bazlı canlı soru kayıtları ve G7 canlı onay bağları görünür.
 *  D. Fail-closed güvenlik — bozuk/uyumsuz yük readiness'ı BLOCKED yapar, ham
 *     bayt korunur, yazma reddedilir, seed/effective fallback READY üretmez.
 *
 * Henüz var olmayan servis/şema modülleri STATİK import EDİLMEZ; `import.meta.glob`
 * üzerinden aranır ki RED, toplama çökmesi değil OKUNABİLİR sözleşme ihlali olsun.
 */

const KEY = 'arsam.enterpriseGateDecisions.v1';
const LAYER = 'enterpriseGateDecisions';
const PAGE_PATH = '/strateji/kontrol-duzlemi';

const SERVICE_MODULES = import.meta.glob('../services/*.ts');
const SCHEMA_MODULES = import.meta.glob('../schemas/*.ts');
const STORE_PATH = '../services/enterpriseGateDecisionStore.ts';
const SCHEMA_PATH = '../schemas/enterpriseGateDecision.ts';

// ---------------------------------------------------------------------------
// Sözleşme şekilleri — overlay YALNIZ değişebilir karar alanlarını taşır
// ---------------------------------------------------------------------------

const OVERLAY_FIELDS = [
  'id',
  'status',
  'maturity',
  'criteria',
  'formationItems',
  'blockers',
  'decisionNote',
  'provenance',
  'createdAt',
  'updatedAt',
] as const;

const CRITERION_FIELDS = ['criterionId', 'status', 'evidenceRef', 'evidenceType', 'note'] as const;
const FORMATION_FIELDS = ['itemIndex', 'status', 'evidenceRef', 'note'] as const;
const BLOCKER_FIELDS = ['blockerId', 'active', 'resolutionEvidenceRef', 'resolutionNote'] as const;

/** Katalog İÇERİĞİ — overlay yüküne hiçbir koşulda kopyalanamaz. */
const CATALOG_ONLY_FIELDS = [
  'code',
  'slug',
  'title',
  'purpose',
  'order',
  'ownerName',
  'approverName',
  'ownerRole',
  'approverRole',
  'dependencies',
  'prerequisiteGateIds',
  'entranceCriteria',
  'exitCriteria',
  'blockingRules',
  'companyFormationReadiness',
  'deliverableSummary',
  'evidenceSummary',
  'dueDate',
  'reviewDate',
];

interface CriterionDecision {
  criterionId: string;
  status: CriterionStatus;
  evidenceRef: string | null;
  evidenceType: EvidenceType | null;
  note: string | null;
}
interface FormationDecision {
  itemIndex: number;
  status: ReadinessStatus;
  evidenceRef: string | null;
  note: string | null;
}
interface BlockerDecision {
  blockerId: string;
  active: boolean;
  resolutionEvidenceRef: string | null;
  resolutionNote: string | null;
}
interface OverlayRecord {
  id: string;
  status: GateStatus;
  maturity: Maturity;
  criteria: CriterionDecision[];
  formationItems: FormationDecision[];
  blockers: BlockerDecision[];
  decisionNote: string | null;
  provenance: string;
  createdAt: string;
  updatedAt: string;
}
interface GateDecisionInput {
  gateId: string;
  status: GateStatus;
  maturity: Maturity;
  criteria: CriterionDecision[];
  formationItems: FormationDecision[];
  blockers: BlockerDecision[];
  decisionNote: string | null;
}

interface EffectiveCriterion {
  id: string;
  title: string;
  required: boolean;
  status: CriterionStatus;
  evidenceId: string | null;
  evidenceType: EvidenceType | null;
}
interface EffectiveGate {
  id: string;
  code: string;
  status: GateStatus;
  maturity: Maturity;
  prerequisiteGateIds: string[];
  entranceCriteria: EffectiveCriterion[];
  exitCriteria: EffectiveCriterion[];
  companyFormationReadiness: {
    required: boolean;
    status: ReadinessStatus;
    items: Array<{ title: string; status: ReadinessStatus; evidenceRef: string | null }>;
  };
  blockingRules: Array<{
    id: string;
    rule: string;
    blocks: boolean;
    resolutionEvidenceRef: string | null;
    resolutionNote: string | null;
  }>;
  decisionNote: string | null;
  decisionProvenance: string;
  decisionUpdatedAt: string;
}

interface StoreLike {
  all?: () => OverlayRecord[];
  get?: (id: string) => OverlayRecord | undefined;
  decide?: (input: GateDecisionInput) => OverlayRecord;
  reset?: (seed: OverlayRecord[]) => void;
}
interface StoreModule {
  ENTERPRISE_GATE_DECISIONS_KEY?: string;
  enterpriseGateDecisionStore?: StoreLike;
  effectiveEnterpriseGates?: () => EffectiveGate[];
}
interface SchemaModule {
  seedEnterpriseGateDecisions?: () => OverlayRecord[];
  gateDecisionInputOf?: (gate: EffectiveGate) => GateDecisionInput;
}

// ---------------------------------------------------------------------------
// Modül erişimi — yokluk okunabilir sözleşme ihlali olarak durur
// ---------------------------------------------------------------------------

let sharedStore: StoreModule | null = null;

async function storeModule(): Promise<StoreModule> {
  const loader = SERVICE_MODULES[STORE_PATH];
  expect(
    typeof loader,
    'src/services/enterpriseGateDecisionStore.ts yok — kapı karar overlay deposu kurulmamış',
  ).toBe('function');
  const mod = (await loader!()) as StoreModule;
  expect(typeof mod.enterpriseGateDecisionStore, 'enterpriseGateDecisionStore dışa açılmalı').toBe(
    'object',
  );
  sharedStore = mod;
  return mod;
}

async function freshStoreModule(): Promise<StoreModule> {
  const loader = SERVICE_MODULES[STORE_PATH];
  expect(
    typeof loader,
    'src/services/enterpriseGateDecisionStore.ts yok — kapı karar overlay deposu kurulmamış',
  ).toBe('function');
  return (await loader!()) as StoreModule;
}

async function schemaModule(): Promise<SchemaModule> {
  const loader = SCHEMA_MODULES[SCHEMA_PATH];
  expect(
    typeof loader,
    'src/schemas/enterpriseGateDecision.ts yok — overlay kayıt şeması kurulmamış',
  ).toBe('function');
  return (await loader!()) as SchemaModule;
}

function api<K extends keyof StoreLike>(s: StoreLike, k: K): NonNullable<StoreLike[K]> {
  expect(typeof s[k], `enterpriseGateDecisionStore.${String(k)} dışa açılmalı`).toBe('function');
  return s[k] as NonNullable<StoreLike[K]>;
}

function effectiveOf(mod: StoreModule): EffectiveGate[] {
  expect(typeof mod.effectiveEnterpriseGates, 'effectiveEnterpriseGates dışa açılmalı').toBe(
    'function',
  );
  return mod.effectiveEnterpriseGates!();
}

async function inputOf(gate: EffectiveGate): Promise<GateDecisionInput> {
  const schema = await schemaModule();
  expect(typeof schema.gateDecisionInputOf, 'gateDecisionInputOf dışa açılmalı').toBe('function');
  return schema.gateDecisionInputOf!(gate);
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

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

async function renderControlPlane() {
  const view = renderAt(PAGE_PATH);
  const h1 = await within(view.container).findByRole('heading', { level: 1 });
  expect(h1.textContent ?? '', 'Stratejik Kontrol Düzlemi sayfası açılmıyor').toMatch(
    /Stratejik Kontrol Düzlemi/i,
  );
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

/**
 * Temizlik ASSERTION İÇERMEZ: modüller yokken (RED) sessizce atlanır. Bu bir
 * ürün doğrulaması değil, testler arası izolasyondur.
 */
async function resetSharedOverlay(): Promise<void> {
  const seedLoader = SCHEMA_MODULES[SCHEMA_PATH];
  const store = sharedStore?.enterpriseGateDecisionStore;
  if (!seedLoader || !store?.reset) return;
  const schema = (await seedLoader()) as SchemaModule;
  if (!schema.seedEnterpriseGateDecisions) return;
  mutate(() => store.reset!(schema.seedEnterpriseGateDecisions!()));
}

const GATE_IDS = Array.from({ length: 13 }, (_, i) => `gate_g${i}`);
const GATE_CODES = Array.from({ length: 13 }, (_, i) => `G${i}`);

/** Karar meta alanları çıkarılınca effective kapı KATALOGLA birebir aynı olmalıdır. */
const DECISION_META_KEYS = new Set([
  'evidenceType',
  'resolutionEvidenceRef',
  'resolutionNote',
  'decisionNote',
  'decisionProvenance',
  'decisionUpdatedAt',
]);

function stripDecisionMeta(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripDecisionMeta);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (DECISION_META_KEYS.has(k)) continue;
      out[k] = stripDecisionMeta(v);
    }
    return out;
  }
  return value;
}

// ---------------------------------------------------------------------------
// W5-A · Kanon ve overlay
// ---------------------------------------------------------------------------

describe('W5-A. Kanon ve overlay — katalog salt-okunur, overlay yalnız karar taşır', () => {
  afterEach(async () => {
    cleanup();
    await resetSharedOverlay();
  });

  it('A1. ENTERPRISE_GATES kanonu: 13 benzersiz G0–G12 kimliği ve sırası değişmez', async () => {
    expect(ENTERPRISE_GATES.length, 'katalog 13 kapı taşımalı').toBe(13);
    expect(ENTERPRISE_GATES.map((g) => g.code)).toEqual(GATE_CODES);
    expect(ENTERPRISE_GATES.map((g) => g.id)).toEqual(GATE_IDS);
    expect(new Set(ENTERPRISE_GATES.map((g) => g.id)).size).toBe(13);
    expect(ENTERPRISE_GATES.map((g) => g.order)).toEqual(
      Array.from({ length: 13 }, (_, i) => i),
    );

    const mod = await storeModule();
    expect(
      mod.ENTERPRISE_GATE_DECISIONS_KEY,
      'depolama anahtarı sözleşmesi (arsam.enterpriseGateDecisions.v1) dışa açılmalı',
    ).toBe(KEY);

    // Birleşik liste de aynı 13 kimliği ve sırayı korur.
    const effective = effectiveOf(mod);
    expect(effective.map((g) => g.id), 'effective liste katalog sırasını izlemeli').toEqual(
      GATE_IDS,
    );
    expect(effective.map((g) => g.code)).toEqual(GATE_CODES);
  });

  it('A2. overlay yükü İKİNCİ KAYNAK yaratmaz: katalog içeriği localStorage’a kopyalanmaz', async () => {
    await storeModule();
    const raw = window.localStorage.getItem(KEY);
    expect(raw, 'overlay tohumu kalıcı katmana yazılmalı').not.toBeNull();

    const parsed = JSON.parse(raw as string) as Array<Record<string, unknown>>;
    expect(parsed.length, 'overlay 13 kapının tamamı için tohumlanmalı').toBe(13);
    expect(parsed.map((r) => r.id)).toEqual(GATE_IDS);

    for (const rec of parsed) {
      for (const banned of CATALOG_ONLY_FIELDS) {
        expect(
          banned in rec,
          `katalog alanı overlay yüküne kopyalanmış: ${String(rec.id)}.${banned}`,
        ).toBe(false);
      }
      for (const k of Object.keys(rec)) {
        expect(
          (OVERLAY_FIELDS as readonly string[]).includes(k),
          `sözleşme dışı overlay alanı: ${String(rec.id)}.${k}`,
        ).toBe(true);
      }
      for (const c of rec.criteria as Array<Record<string, unknown>>) {
        expect(Object.keys(c).sort()).toEqual([...CRITERION_FIELDS].sort());
      }
      for (const f of rec.formationItems as Array<Record<string, unknown>>) {
        expect(Object.keys(f).sort()).toEqual([...FORMATION_FIELDS].sort());
      }
      for (const b of rec.blockers as Array<Record<string, unknown>>) {
        expect(Object.keys(b).sort()).toEqual([...BLOCKER_FIELDS].sort());
      }
    }
  });

  it('A3. tohum DETERMİNİSTİK ve NÖTR: effective kapılar katalogla birebir aynı kalır', async () => {
    const mod = await storeModule();
    const schema = await schemaModule();
    expect(
      typeof schema.seedEnterpriseGateDecisions,
      'seedEnterpriseGateDecisions dışa açılmalı',
    ).toBe('function');

    // Aynı tohum iki kez üretildiğinde bayt eşdeğerdir (zaman damgası sabittir).
    expect(JSON.stringify(schema.seedEnterpriseGateDecisions!())).toBe(
      JSON.stringify(schema.seedEnterpriseGateDecisions!()),
    );

    // Tohum durumundayken birleşik kapılar katalogla SEMANTİK olarak aynıdır:
    // overlay hiçbir alanı sessizce değiştirmez, yalnız karar meta'sı eklenir.
    const effective = effectiveOf(mod);
    expect(stripDecisionMeta(effective)).toEqual(stripDecisionMeta(ENTERPRISE_GATES));
  });
});

// ---------------------------------------------------------------------------
// W5-B · Gerçek kullanıcı geçişi ve atomiklik
// ---------------------------------------------------------------------------

/** Bir kapıyı GEÇİRİLEBİLİR hâle getiren tam karar girdisi. */
function passingInput(base: GateDecisionInput): GateDecisionInput {
  return {
    ...base,
    status: GateStatus.PASSED,
    maturity: Maturity.M3,
    criteria: base.criteria.map((c, i) => ({
      ...c,
      status: CriterionStatus.MET,
      evidenceRef: `KANIT-${base.gateId}-${i}`,
      evidenceType: EvidenceType.KNOWN_FACT,
      note: null,
    })),
    formationItems: base.formationItems.map((f) => ({
      ...f,
      status: ReadinessStatus.READY,
      evidenceRef: `KURULUS-${base.gateId}-${f.itemIndex}`,
      note: null,
    })),
    blockers: base.blockers.map((b) => ({
      ...b,
      active: false,
      resolutionEvidenceRef: `COZUM-${b.blockerId}`,
      resolutionNote: 'Bloke kuralı belgelenmiş kanıtla kapatıldı.',
    })),
    decisionNote: 'Tüm giriş/çıkış kriterleri gerçek kanıtla karşılandı.',
  };
}

describe('W5-B. Kullanıcı geçişi ve ATOMİKLİK — PASSED iş kuralı depo yolunda zorunlu', () => {
  afterEach(async () => {
    cleanup();
    await resetSharedOverlay();
  });

  it('B1. kullanıcı kriter/kanıt/olgunluk/kuruluş/blocker/durum alanlarını kalıcı günceller', async () => {
    const mod = await storeModule();
    const g0 = effectiveOf(mod).find((g) => g.id === 'gate_g0')!;
    const base = await inputOf(g0);

    const next: GateDecisionInput = {
      ...base,
      status: GateStatus.WAITING_EVIDENCE,
      maturity: Maturity.M2,
      criteria: base.criteria.map((c, i) =>
        i === 0
          ? {
              ...c,
              status: CriterionStatus.MET,
              evidenceRef: 'MUTABAKAT-2026-001',
              evidenceType: EvidenceType.KNOWN_FACT,
              note: 'İmzalı kurucu mutabakatı arşivde.',
            }
          : c,
      ),
      formationItems: base.formationItems.map((f) =>
        f.itemIndex === 0
          ? { ...f, status: ReadinessStatus.READY, evidenceRef: 'PAY-DEFTERI-2026' }
          : f,
      ),
      blockers: base.blockers.map((b, i) =>
        i === 0
          ? {
              ...b,
              active: false,
              resolutionEvidenceRef: 'MUTABAKAT-2026-001',
              resolutionNote: 'Kurucu mutabakatı yazılı ve imzalıdır.',
            }
          : b,
      ),
      decisionNote: 'Kurucu mutabakatı tamamlandı; kalan maddeler açık.',
    };

    mutate(() => api(mod.enterpriseGateDecisionStore!, 'decide')(next));

    const saved = api(mod.enterpriseGateDecisionStore!, 'get')('gate_g0');
    expect(saved, 'karar kaydı bulunamadı').toBeTruthy();
    expect(saved!.status).toBe(GateStatus.WAITING_EVIDENCE);
    expect(saved!.maturity).toBe(Maturity.M2);
    expect(saved!.provenance, 'kullanıcı kararı USER kaynaklı işaretlenmeli').toBe('USER');
    expect(saved!.criteria[0].evidenceRef).toBe('MUTABAKAT-2026-001');
    expect(saved!.criteria[0].evidenceType).toBe(EvidenceType.KNOWN_FACT);
    expect(saved!.formationItems[0].status).toBe(ReadinessStatus.READY);
    expect(saved!.blockers[0].active).toBe(false);

    // Birleşik liste kullanıcı kararını YANSITIR; katalog dizisi değişmez.
    const eff = effectiveOf(mod).find((g) => g.id === 'gate_g0')!;
    expect(eff.status).toBe(GateStatus.WAITING_EVIDENCE);
    expect(eff.maturity).toBe(Maturity.M2);
    expect(eff.entranceCriteria[0].status).toBe(CriterionStatus.MET);
    expect(eff.entranceCriteria[0].evidenceId).toBe('MUTABAKAT-2026-001');
    expect(eff.companyFormationReadiness.items[0].status).toBe(ReadinessStatus.READY);
    expect(eff.blockingRules[0].blocks).toBe(false);
    expect(eff.decisionProvenance).toBe('USER');
    expect(
      ENTERPRISE_GATES[0].status,
      'salt-okunur katalog kullanıcı kararından etkilenmemeli',
    ).toBe('IN_PROGRESS');
    expect(ENTERPRISE_GATES[0].blockingRules[0].blocks).toBe(true);

    // Kalıcı katmanda da aynı karar durur — görsel yanılsama değil.
    expect(window.localStorage.getItem(KEY) ?? '').toContain('MUTABAKAT-2026-001');
  });

  it('B2. AKTİF blocker varken PASSED reddedilir — ham depo ve effective snapshot değişmez', async () => {
    const mod = await storeModule();
    const store = mod.enterpriseGateDecisionStore!;
    const g0 = effectiveOf(mod).find((g) => g.id === 'gate_g0')!;
    const input = passingInput(await inputOf(g0));
    // Tek fark: birinci bloke kuralı AKTİF bırakılır.
    input.blockers = input.blockers.map((b, i) =>
      i === 0 ? { ...b, active: true, resolutionEvidenceRef: null, resolutionNote: null } : b,
    );

    const rawBefore = window.localStorage.getItem(KEY);
    const effBefore = JSON.stringify(effectiveOf(mod));

    const issues = expectRejected(
      () => api(store, 'decide')(input),
      'aktif bloke kuralı varken PASSED kabul edildi',
    );
    expect(issues).toMatch(/Bloke kuralı aktif/i);

    expect(window.localStorage.getItem(KEY), 'reddedilen geçiş ham yükü değiştirdi').toBe(rawBefore);
    expect(JSON.stringify(effectiveOf(mod)), 'reddedilen geçiş effective snapshot’ı değiştirdi').toBe(
      effBefore,
    );
  });

  it('B3. ÖNKOŞUL kapı geçmemişken PASSED reddedilir — depo ve snapshot değişmez', async () => {
    const mod = await storeModule();
    const store = mod.enterpriseGateDecisionStore!;
    const g1 = effectiveOf(mod).find((g) => g.id === 'gate_g1')!;
    expect(g1.prerequisiteGateIds, 'G1 önkoşulu gate_g0 olmalı').toEqual(['gate_g0']);

    const input = passingInput(await inputOf(g1));
    const rawBefore = window.localStorage.getItem(KEY);
    const effBefore = JSON.stringify(effectiveOf(mod));

    const issues = expectRejected(
      () => api(store, 'decide')(input),
      'önkoşul kapı geçilmemişken PASSED kabul edildi',
    );
    expect(issues).toMatch(/Ön koşul kapı geçilmedi: gate_g0/i);

    expect(window.localStorage.getItem(KEY)).toBe(rawBefore);
    expect(JSON.stringify(effectiveOf(mod))).toBe(effBefore);
  });

  it('B4. zorunlu kriter MET değil / kanıt yok / varsayım-tahmin-hedef kanıtla PASSED reddedilir', async () => {
    const mod = await storeModule();
    const store = mod.enterpriseGateDecisionStore!;
    const g0 = effectiveOf(mod).find((g) => g.id === 'gate_g0')!;
    const good = passingInput(await inputOf(g0));
    const rawBefore = window.localStorage.getItem(KEY);

    // (a) zorunlu çıkış kriteri MET değil
    const notMet: GateDecisionInput = {
      ...good,
      criteria: good.criteria.map((c, i) =>
        i === good.criteria.length - 1 ? { ...c, status: CriterionStatus.OPEN } : c,
      ),
    };
    expect(
      expectRejected(() => api(store, 'decide')(notMet), 'MET olmayan zorunlu kriterle PASSED geçti'),
    ).toMatch(/kriteri karşılanmadı/i);
    expect(window.localStorage.getItem(KEY)).toBe(rawBefore);

    // (b) zorunlu çıkış kriterinde kanıt referansı yok
    const noEvidence: GateDecisionInput = {
      ...good,
      criteria: good.criteria.map((c, i) =>
        i === good.criteria.length - 1 ? { ...c, evidenceRef: null, evidenceType: null } : c,
      ),
    };
    expect(
      expectRejected(() => api(store, 'decide')(noEvidence), 'kanıtsız zorunlu kriterle PASSED geçti'),
    ).toMatch(/kanıt/i);
    expect(window.localStorage.getItem(KEY)).toBe(rawBefore);

    // (c) varsayım / tahmin / hedef kanıt gerçek kanıt yerine geçemez
    for (const t of [EvidenceType.ASSUMPTION, EvidenceType.FORECAST, EvidenceType.TARGET]) {
      const nonFactual: GateDecisionInput = {
        ...good,
        criteria: good.criteria.map((c, i) =>
          i === good.criteria.length - 1 ? { ...c, evidenceType: t } : c,
        ),
      };
      expect(
        expectRejected(
          () => api(store, 'decide')(nonFactual),
          `${t} kanıtıyla PASSED geçti — gerçek kanıt kapısı yok`,
        ),
      ).toMatch(/varsayım\/tahmin\/hedef|gerçek kanıt/i);
      expect(window.localStorage.getItem(KEY)).toBe(rawBefore);
    }
  });

  it('B5. tüm koşullar sağlandığında PASSED KABUL edilir ve kalıcı olur', async () => {
    const mod = await storeModule();
    const store = mod.enterpriseGateDecisionStore!;
    const g0 = effectiveOf(mod).find((g) => g.id === 'gate_g0')!;
    const g0Pass = passingInput(await inputOf(g0));

    mutate(() => api(store, 'decide')(g0Pass));

    const eff = effectiveOf(mod).find((g) => g.id === 'gate_g0')!;
    expect(eff.status, 'kurallara uyan geçiş reddedildi').toBe(GateStatus.PASSED);
    expect(eff.blockingRules.every((b) => !b.blocks)).toBe(true);
    expect(eff.companyFormationReadiness.status).toBe(ReadinessStatus.READY);
    expect(eff.exitCriteria.every((c) => c.status === CriterionStatus.MET)).toBe(true);
    expect(window.localStorage.getItem(KEY) ?? '').toContain('KANIT-gate_g0-0');

    // Artık G1'in önkoşulu effective listede PASSED — zincir açılır.
    const g1 = effectiveOf(mod).find((g) => g.id === 'gate_g1')!;
    const g1Pass = passingInput(await inputOf(g1));
    mutate(() => api(store, 'decide')(g1Pass));
    expect(
      effectiveOf(mod).find((g) => g.id === 'gate_g1')!.status,
      'önkoşul PASSED iken bağımlı kapı geçirilemedi',
    ).toBe(GateStatus.PASSED);
  });

  it('B6. blocker çözümü kanıt referansı ve gerekçe olmadan pasifleştirilemez', async () => {
    const mod = await storeModule();
    const store = mod.enterpriseGateDecisionStore!;
    const g0 = effectiveOf(mod).find((g) => g.id === 'gate_g0')!;
    const base = await inputOf(g0);
    const rawBefore = window.localStorage.getItem(KEY);

    const noProof: GateDecisionInput = {
      ...base,
      blockers: base.blockers.map((b, i) =>
        i === 0 ? { ...b, active: false, resolutionEvidenceRef: null, resolutionNote: null } : b,
      ),
    };
    const issues = expectRejected(
      () => api(store, 'decide')(noProof),
      'kanıtsız/gerekçesiz blocker çözümü kabul edildi',
    );
    expect(issues).toMatch(/çözüm kanıt/i);
    expect(issues).toMatch(/gerekçe/i);
    expect(window.localStorage.getItem(KEY)).toBe(rawBefore);
  });

  it('B7. kanonik olmayan kapı/kriter/blocker kimliği reddedilir', async () => {
    const mod = await storeModule();
    const store = mod.enterpriseGateDecisionStore!;
    const g0 = effectiveOf(mod).find((g) => g.id === 'gate_g0')!;
    const base = await inputOf(g0);
    const rawBefore = window.localStorage.getItem(KEY);

    expect(
      expectRejected(
        () => api(store, 'decide')({ ...base, gateId: 'gate_g99' }),
        'katalog dışı kapı kimliği kabul edildi',
      ),
    ).toMatch(/bulunamadı/i);

    expect(
      expectRejected(
        () =>
          api(store, 'decide')({
            ...base,
            criteria: base.criteria.map((c, i) =>
              i === 0 ? { ...c, criterionId: 'in_gate_g99_0' } : c,
            ),
          }),
        'katalog dışı kriter kimliği kabul edildi',
      ),
    ).toMatch(/kriter/i);

    expect(window.localStorage.getItem(KEY)).toBe(rawBefore);
  });
});

// ---------------------------------------------------------------------------
// W5-C · Sayfa: canlı KPI, erişilebilir form, izlenebilirlik
// ---------------------------------------------------------------------------

describe('W5-C. Kontrol düzlemi sayfası — canlı okuma, erişilebilir form, izlenebilirlik', () => {
  afterEach(async () => {
    cleanup();
    await resetSharedOverlay();
  });

  it('C1. kapı yönetim formu gerçek etiketli ve klavye erişilebilir alanlar taşır', async () => {
    const user = userEvent.setup();
    await renderControlPlane();

    expect(
      await screen.findByRole('heading', { level: 2, name: /Kapı yönetimi/i }),
      'sayfada kapı yönetimi bölümü yok',
    ).toBeTruthy();

    const gate = screen.getByLabelText<HTMLSelectElement>(/^Kapı$/i);
    expect(gate.tagName).toBe('SELECT');
    // Yer tutucu + 13 kanonik kapı.
    expect(gate.querySelectorAll('option').length).toBe(14);

    await user.selectOptions(gate, 'gate_g0');

    const status = screen.getByLabelText<HTMLSelectElement>(/^Kapı durumu$/i);
    expect(status.tagName).toBe('SELECT');
    const maturity = screen.getByLabelText<HTMLSelectElement>(/^Olgunluk$/i);
    expect(Array.from(maturity.querySelectorAll('option')).length).toBe(6);

    // Kriter / kuruluş / blocker alanları gerçek <label for> taşır ve odaklanabilir.
    const critStatus = screen.getByLabelText<HTMLSelectElement>('Durum — Kurucu mutabakatı yazılı');
    critStatus.focus();
    expect(document.activeElement, 'kriter durumu klavyeyle odaklanamıyor').toBe(critStatus);
    expect(screen.getByLabelText('Kanıt referansı — Kurucu mutabakatı yazılı').tagName).toBe(
      'INPUT',
    );
    expect(screen.getByLabelText('Kanıt tipi — Kurucu mutabakatı yazılı').tagName).toBe('SELECT');

    const formation = screen.getByLabelText<HTMLSelectElement>(
      'Kuruluş maddesi durumu — Kurucu/ortak yapısı ve pay oranları yazılı',
    );
    expect(formation.tagName).toBe('SELECT');

    const blocker = screen.getByLabelText<HTMLInputElement>(
      /^Bloke kuralı aktif — Kurucu mutabakatı yazılı değilse/,
    );
    expect(blocker.type).toBe('checkbox');
    expect(
      screen.getByLabelText(/^Bloke çözüm kanıtı — Kurucu mutabakatı yazılı değilse/).tagName,
    ).toBe('INPUT');
    expect(
      screen.getByLabelText(/^Bloke çözüm gerekçesi — Kurucu mutabakatı yazılı değilse/),
    ).toBeTruthy();

    expect(screen.getByLabelText(/Karar notu/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Kapı kararını kaydet/i })).toBeTruthy();
  });

  it('C2. geçersiz kayıt Türkçe ALAN BAZLI role=alert özetiyle reddedilir; KPI ve depo değişmez', async () => {
    const user = userEvent.setup();
    await renderControlPlane();
    const rawBefore = window.localStorage.getItem(KEY);

    await user.selectOptions(screen.getByLabelText(/^Kapı$/i), 'gate_g0');
    // Hiçbir kriter/kuruluş/blocker karşılanmadan doğrudan "Geçildi" denenir.
    await user.selectOptions(screen.getByLabelText(/^Kapı durumu$/i), GateStatus.PASSED);
    await user.click(screen.getByRole('button', { name: /Kapı kararını kaydet/i }));

    const alert = await screen.findByRole('alert');
    const text = alert.textContent ?? '';
    expect(text).toMatch(/Bloke kuralı aktif/i);
    expect(text).toMatch(/kriteri karşılanmadı/i);
    expect(text).toMatch(/kuruluş hazırlığı/i);

    // İyimser satır YOK: KPI ve kalıcı yük olduğu gibi durur.
    expect(screen.getByRole('group', { name: 'Geçilen kapı: 0' })).toBeTruthy();
    expect(window.localStorage.getItem(KEY)).toBe(rawBefore);
  });

  it('C3. geçerli kayıt: role=status duyurusu, KPI/rozet/formation rollup canlı değişir', async () => {
    const user = userEvent.setup();
    await renderControlPlane();

    expect(screen.getByRole('group', { name: 'Aktif bloke kuralı olan kapı: 13' })).toBeTruthy();

    await user.selectOptions(screen.getByLabelText(/^Kapı$/i), 'gate_g0');
    await user.selectOptions(screen.getByLabelText(/^Olgunluk$/i), Maturity.M4);
    await user.selectOptions(
      screen.getByLabelText('Kuruluş maddesi durumu — Kurucu/ortak yapısı ve pay oranları yazılı'),
      ReadinessStatus.READY,
    );
    await user.type(
      screen.getByLabelText(/^Bloke çözüm kanıtı — Kurucu mutabakatı yazılı değilse/),
      'MUTABAKAT-2026-001',
    );
    await user.type(
      screen.getByLabelText(/^Bloke çözüm gerekçesi — Kurucu mutabakatı yazılı değilse/),
      'İmzalı kurucu mutabakatı arşivlendi.',
    );
    await user.click(
      screen.getByLabelText(/^Bloke kuralı aktif — Kurucu mutabakatı yazılı değilse/),
    );
    await user.click(screen.getByRole('button', { name: /Kapı kararını kaydet/i }));

    const announcement = await screen.findByText(/kaydedildi/i);
    expect(
      announcement.closest('[role="status"]'),
      'kayıt duyurusu erişilebilir status bölgesinde yapılmalı',
    ).toBeTruthy();

    // Canlı KPI: G0'da hâlâ ikinci bloke kuralı aktif olduğu için sayı 13 kalır,
    // ama kapı panelindeki olgunluk ve kuruluş rollup'ı ANINDA değişir.
    expect(window.localStorage.getItem(KEY) ?? '').toContain('MUTABAKAT-2026-001');
    const g0Panel = screen.getByText('G0 · Kurucu Uygunluğu').closest('details');
    expect(g0Panel, 'G0 kapı paneli bulunamadı').toBeTruthy();
    expect(
      g0Panel!.textContent ?? '',
      'olgunluk kararı kapı panelinde canlı görünmüyor',
    ).toContain('M4 — Ölçülen');

    // Formation rollup canlı okur: hazır madde artık listelenmelidir.
    const rollup = screen.getByRole('table', { name: /Şirket kuruluş hazırlık maddeleri/i });
    const readyRow = within(rollup)
      .getAllByRole('row')
      .find((r) => (r.textContent ?? '').includes('Kurucu/ortak yapısı ve pay oranları yazılı'));
    expect(readyRow, 'kuruluş rollup satırı bulunamadı').toBeTruthy();
    expect(within(readyRow!).getByText('Hazır'), 'rollup durumu canlı güncellenmedi').toBeTruthy();
  });

  it('C4. geçerli kayıt sayfa REMOUNT sonrası kalır', async () => {
    const mod = await storeModule();
    const g0 = effectiveOf(mod).find((g) => g.id === 'gate_g0')!;
    const g0Pass = passingInput(await inputOf(g0));
    mutate(() => api(mod.enterpriseGateDecisionStore!, 'decide')(g0Pass));

    const first = await renderControlPlane();
    expect(screen.getByRole('group', { name: 'Geçilen kapı: 1' })).toBeTruthy();
    first.unmount();

    await renderControlPlane();
    expect(
      screen.getByRole('group', { name: 'Geçilen kapı: 1' }),
      'remount kapı kararını kaybetti',
    ).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Aktif bloke kuralı olan kapı: 12' })).toBeTruthy();
  });

  it('C5. her GateCode için CANLI soru kayıtları izlenebilir listelenir (statik katalog okunmaz)', async () => {
    // Kanonik statik sette G5 için HİÇ soru yoktur: aşağıdaki kayıt yalnızca
    // canlı yönetişim deposu okunuyorsa görünebilir.
    expect(ENTERPRISE_QUESTIONS.some((q) => q.gateCode === 'G5')).toBe(false);

    const record: QuestionGovernanceRecord = {
      ...emptyQuestionRecord('q_w5_live_g5'),
      category: 'STRATEGY',
      question: 'W5 CANLI SORU: değer önerisi hangi kanıtla doğrulanacak?',
      owner: 'Yönetici',
      accountable: 'Yönetici',
      approver: 'Ortak Karar',
      answerType: AnswerType.TEXT,
      evidenceRequirement: 'Değer önerisi testi kayıtları',
      decisionImpact: 'G5 çıkış kriteri',
      dueDate: '2026-12-05',
      reviewStatus: ReviewStatus.NOT_REVIEWED,
      source: { system: 'W5 testi', ref: 'canli-kayit', retrievedAt: '2026-08-10', verified: false },
      gateCode: 'G5',
    };
    mutate(() => governanceRecordStore.create(record));

    try {
      await renderControlPlane();
      expect(
        screen.getByText(/W5 CANLI SORU: değer önerisi hangi kanıtla doğrulanacak\?/),
        'canlı soru kaydı kapı görünümünde izlenebilir değil',
      ).toBeTruthy();
      expect(
        screen.getByRole('table', { name: /G5 — canlı kurumsal soru kayıtları/i }),
        'GateCode bazlı canlı soru tablosu yok',
      ).toBeTruthy();
    } finally {
      mutate(() => governanceRecordStore.remove('q_w5_live_g5'));
    }
  });

  it('C6. G7 CANLI onay bağları: vekâletler ve talep/olay durumu salt-okunur özet olarak görünür', async () => {
    await renderControlPlane();

    expect(
      screen.getByRole('table', { name: /G7 — canlı yetki devri \(vekâlet\) kayıtları/i }),
      'G7 canlı vekâlet tablosu yok',
    ).toBeTruthy();
    expect(screen.getByText(/Finans Sorumlusu/)).toBeTruthy();

    expect(
      screen.getByRole('table', { name: /G7 — canlı harcama talebi ve onay olayı durumu/i }),
      'G7 canlı talep/olay tablosu yok',
    ).toBeTruthy();
    expect(screen.getByText(/req_002/)).toBeTruthy();

    // Dürüst sınır: bu yalnız frontend izlenebilirliğidir.
    expect(
      screen.getByText(
        /yalnızca bu tarayıcının kalıcı deposundan okunur|frontend izlenebilirliğidir/i,
      ),
      'G7 canlı bağların dürüst sınırı yazılmamış',
    ).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// W5-D · Canlı model projeksiyonu ve fail-closed (TAZE modül alanı)
// ---------------------------------------------------------------------------

describe('W5-D1. Model kontrolleri CANLI effective kapıları okur', () => {
  afterEach(async () => {
    cleanup();
    await resetSharedOverlay();
  });

  it('D1. runModelChecks() kapı döngüsü/blokaj sayısı canlı karardan türer', async () => {
    const mod = await storeModule();
    const store = mod.enterpriseGateDecisionStore!;

    const before = runModelChecks().find((c) => c.id === 'chk_gate_acyclic');
    expect(before, 'chk_gate_acyclic kontrolü kayıp').toBeTruthy();
    expect(before!.detail).toMatch(/13 kapıda aktif bloke kuralı/);
    expect(
      before!.sourceRefs.join(' '),
      'kontrol kaynağı canlı karar deposunu göstermeli',
    ).toContain(KEY);

    // G0'ın İKİ bloke kuralı da kanıtla çözülür → canlı blokaj sayısı düşer.
    const g0 = effectiveOf(mod).find((g) => g.id === 'gate_g0')!;
    const base = await inputOf(g0);
    mutate(() =>
      api(store, 'decide')({
        ...base,
        blockers: base.blockers.map((b) => ({
          ...b,
          active: false,
          resolutionEvidenceRef: `COZUM-${b.blockerId}`,
          resolutionNote: 'Kanıtla kapatıldı.',
        })),
      }),
    );

    const after = runModelChecks().find((c) => c.id === 'chk_gate_acyclic');
    expect(
      after!.detail,
      'model kontrolü statik katalogdan BAYAT sonuç üretiyor — canlı karar görünmüyor',
    ).toMatch(/12 kapıda aktif bloke kuralı/);
    expect(after!.status, 'grafik döngüsüz olmalı').not.toBe('FAIL');
  });
});

describe('W5-D2. Kalıcılık ve fail-closed — TAZE modül alanı', () => {
  let baseline: Array<[string, string]> = [];

  /**
   * Üretim sırası birebir: taze runtime → hazırlık → (isteğe bağlı ham yük) →
   * ÇEKİRDEK store değerlendirmesi. Kapı karar katmanı çekirdek değerlendirmede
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

  it('D2. HAZIR açılışta overlay tohumu ÇEKİRDEK store değerlendirmesiyle bir kez yazılır', async () => {
    await bootFresh({ ready: true });
    const raw = window.localStorage.getItem(KEY);
    expect(raw, 'çekirdek değerlendirme kapı karar tohumunu yazmalı').not.toBeNull();
    const parsed = JSON.parse(raw as string) as Array<{ id: string }>;
    expect(parsed.length).toBe(13);
    expect(parsed.map((r) => r.id)).toEqual(GATE_IDS);
  });

  it('D3. hazırlık HİÇ belirlenmemişken overlay anahtarı oluşturulmaz', async () => {
    const runtime = await bootFresh({ ready: false });
    expect(runtime.getRuntimeReadiness().status).toBe('uninitialized');
    expect(
      window.localStorage.getItem(KEY),
      'başlatılmamış çalışma zamanında tohum yazılmamalı',
    ).toBeNull();
  });

  it('D4. geçerli kapı kararı taze modül alanında da kalıcıdır (gerçek persist yolu)', async () => {
    await bootFresh({ ready: true });
    const s1 = await freshStoreModule();
    const g0 = effectiveOf(s1).find((g) => g.id === 'gate_g0')!;
    api(s1.enterpriseGateDecisionStore!, 'decide')(passingInput(await inputOf(g0)));
    expect(window.localStorage.getItem(KEY) ?? '').toContain('KANIT-gate_g0-0');

    // İkinci "oturum": modül alanı sıfırlanır, ham bayt'lar korunur.
    await bootFresh({ ready: true, keepStorage: true });
    const s2 = await freshStoreModule();
    const g0b = effectiveOf(s2).find((g) => g.id === 'gate_g0')!;
    expect(g0b.status).toBe(GateStatus.PASSED);
    expect(g0b.blockingRules.every((b) => !b.blocks)).toBe(true);
    expect(g0b.companyFormationReadiness.status).toBe(ReadinessStatus.READY);
  });

  it('D5. JSON olmayan yük fail-closed: katman engellenir, ham bayt korunur, yazma reddedilir', async () => {
    const CORRUPT = '{"gates": bozuk';
    const runtime = await bootFresh({
      ready: true,
      prepare: () => window.localStorage.setItem(KEY, CORRUPT),
    });

    const readiness = runtime.getRuntimeReadiness();
    expect(readiness.status, 'okunamayan kapı karar yükü küresel engel doğurmalı').toBe('blocked');
    const layer = readiness.blockages.find((b) => b.layer === LAYER);
    expect(layer, `${LAYER} katmanı küresel hazırlığa bağlanmamış`).toBeTruthy();
    expect(layer!.reason).toBe('corrupt-payload');

    // Ham bayt'lar birebir yerinde; sessiz onarım/ezme yok.
    expect(window.localStorage.getItem(KEY)).toBe(CORRUPT);

    // Bozuk yük GÜVENİLİR VERİ GİBİ sunulmaz ve mutasyon programatik reddedilir.
    const store = await freshStoreModule();
    expect(api(store.enterpriseGateDecisionStore!, 'all')()).toEqual([]);
    const g0 = effectiveOf(store).find((g) => g.id === 'gate_g0')!;
    let thrown: unknown = null;
    try {
      api(store.enterpriseGateDecisionStore!, 'decide')(await inputOf(g0));
    } catch (err) {
      thrown = err;
    }
    expect(thrown, 'engelli katmanda yazma sessizce geçti').toBeTruthy();

    // Küresel fail-closed: diğer ad alanlarına tohum sızmaz.
    expect(window.localStorage.getItem('arsam.items.v1')).toBeNull();
    expect(window.localStorage.getItem('arsam.smartGoals.v1')).toBeNull();
  });

  it('D6. bozuk yük kullanıcıya GÖRÜNÜR Türkçe koruma ekranı üretir', async () => {
    await bootFresh({
      ready: true,
      prepare: () => window.localStorage.setItem(KEY, '[{"id": bozuk]'),
    });

    const { App: FreshApp } = await import('../app/App');
    render(
      <MemoryRouter initialEntries={[PAGE_PATH]}>
        <FreshApp />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/Koruma modu/i)).toBeTruthy();
    expect(
      screen.getByText(/Kurumsal kapı kararları veri katmanı/i),
      'engelin HANGİ katmandan doğduğu kullanıcıya söylenmeli',
    ).toBeTruthy();
  });

  /**
   * D7–D10 — KAPI KİMLİK EVRENİ sözleşmesi.
   *
   * Her kayıt tek tek YAPISAL olarak geçerlidir, ama KOLEKSİYON kanonik 13
   * kimlikli evreni artık temsil etmez. Böyle bir yük "kısmen doğru veri"
   * değildir: hangi kapının kararının kaybolduğu ya da hangi kopyanın geçerli
   * olduğu belirlenemez. Sessizce kabul edilirse panel eksik/uyumsuz overlay'i
   * kullanıcının gerçek kararıymış gibi gösterir. Sözleşme: fail-closed.
   */
  const STAMP = '2026-08-10T00:00:00.000Z';
  const LEAK_MARKER = 'KAPI-SIZINTI-1';

  function overlayRecord(gateIndex: number, id: string): OverlayRecord {
    const g = ENTERPRISE_GATES[gateIndex];
    return {
      id,
      status: g.status,
      maturity: g.maturity,
      criteria: [...g.entranceCriteria, ...g.exitCriteria].map((c) => ({
        criterionId: c.id,
        status: c.status,
        evidenceRef: c.evidenceId,
        evidenceType: null,
        note: c.notes,
      })),
      formationItems: g.companyFormationReadiness.items.map((f, i) => ({
        itemIndex: i,
        status: f.status,
        evidenceRef: f.evidenceRef,
        note: f.note,
      })),
      blockers: g.blockingRules.map((b) => ({
        blockerId: b.id,
        active: b.blocks,
        resolutionEvidenceRef: null,
        resolutionNote: null,
      })),
      decisionNote: null,
      provenance: 'SEED',
      createdAt: STAMP,
      updatedAt: STAMP,
    };
  }

  /** Katalogdan türetilmiş, ALAN BAZINDA tümüyle geçerli 13'lük taban yük. */
  function baseOverlay(): OverlayRecord[] {
    return ENTERPRISE_GATES.map((g, i) => overlayRecord(i, g.id));
  }

  /** İlk kayda ayırt edici bir iz basar — sızarsa effective listede YAKALANIR. */
  function withLeakMarker(records: OverlayRecord[]): OverlayRecord[] {
    const out = records.map((r) => ({ ...r, criteria: r.criteria.map((c) => ({ ...c })) }));
    if (out[0]?.criteria[0]) {
      out[0].criteria[0] = {
        ...out[0].criteria[0],
        status: CriterionStatus.MET,
        evidenceRef: LEAK_MARKER,
        evidenceType: EvidenceType.KNOWN_FACT,
      };
    }
    return out;
  }

  async function expectGateIdentityFailClosed(
    records: OverlayRecord[],
    label: string,
  ): Promise<void> {
    const rawPayload = JSON.stringify(withLeakMarker(records), null, 2);
    const runtime = await bootFresh({
      ready: true,
      prepare: () => window.localStorage.setItem(KEY, rawPayload),
    });

    // 1) Küresel hazırlık fail-closed.
    const readiness = runtime.getRuntimeReadiness();
    expect(
      readiness.status,
      `${label}: kanonik kimlik evrenini temsil etmeyen yük hazır sayıldı`,
    ).toBe('blocked');
    const layer = readiness.blockages.find((b) => b.layer === LAYER);
    expect(layer, `${label}: engel ${LAYER} katmanından doğmadı`).toBeTruthy();
    expect(layer!.reason, `${label}: engel sebebi corrupt-payload olmalı`).toBe('corrupt-payload');

    // 2) Kullanıcının ham bayt'ları AYNEN korunur.
    expect(window.localStorage.getItem(KEY), `${label}: ham localStorage yükü değiştirildi`).toBe(
      rawPayload,
    );

    // 3) Yük kısmi/uyumlu veri gibi SUNULMAZ; effective liste katalog+SEED'e düşer.
    const store = await freshStoreModule();
    expect(
      api(store.enterpriseGateDecisionStore!, 'all')(),
      `${label}: bozuk yük depo listesinde güvenilir veri gibi sunuldu`,
    ).toEqual([]);
    const effective = effectiveOf(store);
    expect(effective.length, `${label}: birleşik liste 13 satır olmalı`).toBe(13);
    expect(
      effective.some((g) =>
        [...g.entranceCriteria, ...g.exitCriteria].some((c) => c.evidenceId === LEAK_MARKER),
      ),
      `${label}: reddedilen yükün kararı birleşik listeye sızdı`,
    ).toBe(false);
    expect(
      effective.every((g) => g.decisionProvenance === 'SEED'),
      `${label}: engelli katmanda satırlar kullanıcı kararı gibi işaretlendi`,
    ).toBe(true);

    // 4) Yazma kapısı AÇILMAZ.
    let thrown: unknown = null;
    try {
      api(store.enterpriseGateDecisionStore!, 'decide')(await inputOf(effective[0]));
    } catch (err) {
      thrown = err;
    }
    expect(thrown, `${label}: engelli katmanda yazma sessizce geçti`).toBeTruthy();

    // 5) Küresel fail-closed: komşu ad alanlarına tohum sızmaz.
    expect(
      window.localStorage.getItem('arsam.items.v1'),
      `${label}: engelli açılışta komşu katman tohumlandı`,
    ).toBeNull();
  }

  it('D7. EKSİK katalog: 13 kanonik kimlikten biri yok — fail-closed', async () => {
    const records = baseOverlay().filter((r) => r.id !== 'gate_g7');
    expect(records.length, 'vaka kurulumu: yük 12 kayıt olmalı').toBe(12);
    await expectGateIdentityFailClosed(records, 'D7 eksik katalog');
  });

  it('D8. DUPLICATE + MISSING: uzunluk 13 ama bir kimlik iki kez, biri hiç yok', async () => {
    const records = baseOverlay().filter((r) => r.id !== 'gate_g9');
    records.push(overlayRecord(3, 'gate_g3'));
    expect(records.length, 'vaka kurulumu: yük yine 13 kayıt olmalı').toBe(13);
    expect(new Set(records.map((r) => r.id)).size, 'vaka kurulumu: 12 benzersiz kimlik').toBe(12);
    await expectGateIdentityFailClosed(records, 'D8 duplicate+missing');
  });

  it('D9. UNKNOWN kimlik: uzunluk 13 ama bir kayıt katalogda olmayan kapı kimliği taşıyor', async () => {
    const records = baseOverlay().map((r, i) => (i === 11 ? overlayRecord(11, 'gate_g13') : r));
    expect(records.length).toBe(13);
    expect(records.some((r) => r.id === 'gate_g13'), 'vaka kurulumu: katalog dışı kimlik').toBe(
      true,
    );
    await expectGateIdentityFailClosed(records, 'D9 unknown kapı kimliği');
  });

  it('D10. INCOMPLETE koleksiyon: tekil öğeler geçerli ama kapı içi kriter evreni eksik', async () => {
    // Her kayıt yapısal olarak geçerli görünür; G4'ün kriter listesinden bir
    // zorunlu kriter DÜŞÜRÜLMÜŞTÜR. Hangi kriterin kararının kaybolduğu
    // belirlenemez — bu "kısmen doğru veri" değildir.
    const records = baseOverlay().map((r, i) =>
      i === 4 ? { ...r, criteria: r.criteria.slice(1) } : r,
    );
    expect(records[4].criteria.length).toBeLessThan(baseOverlay()[4].criteria.length);
    await expectGateIdentityFailClosed(records, 'D10 eksik kriter evreni');
  });
});
