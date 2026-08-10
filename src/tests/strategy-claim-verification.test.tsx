import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { render, screen, cleanup, within, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../app/App';
import { ClaimType, Confidence, claimCompleteness, isFactualClaim } from '../domain/claims';
import { STRATEGY_CLAIMS } from '../data/strategyClaims';
import { FRAMEWORKS } from '../data/frameworks';
import { runModelChecks } from '../services/modelCheckService';

vi.mock('echarts', () => ({
  init: () => ({ setOption() {}, resize() {}, dispose() {}, on() {} }),
  graphic: { clipRectByRect: () => ({}) },
}));

/**
 * W8 — GERÇEK STRATEJİ İDDİA DOĞRULAMA VE KARAR YAŞAM DÖNGÜSÜ.
 *
 * KAPATILAN BOŞLUK: `RealStrategyPage` statik `STRATEGY_CLAIMS` kataloğunu
 * doğrudan import edip yalnızca filtreleyip render ediyordu. Kullanıcının
 * DOĞRULAMA yaşam döngüsü için hiçbir kalıcı yazma yolu yoktu: iddia doğrulama
 * durumu, kaynak ve kanıt referansları, sahip/inceleyen/onaylayan,
 * doğrulama/ret/yeniden açma gerekçeleri ve ekleme-yalnız karar geçmişi hiçbir
 * yerde yaşamıyordu; model kontrollerinde stratejik iddiaya dair tek bir kontrol
 * bile yoktu.
 *
 * W8, kanonik 14 maddelik salt-okunur iddia kataloğunu DEĞİŞTİRMEDEN, ayrı ve
 * tipli bir kalıcı overlay (`arsam.strategyClaimDecisions.v1`) ile doğrulama ve
 * karar yaşam döngüsünü ekler.
 *
 * DÜRÜSTLÜK ÇEKİRDEĞİ — beş yönlü ayrım korunur:
 *   · Varsayım / hedef / tahmin bir iddia olarak DOĞRULANAMAZ (`isFactualClaim`).
 *     "%10 pazar payı hedefi" doğrulanabilir bir olgu değildir; doğrulandı
 *     rozeti taşırsa hedef, gerçekleşmiş gibi okunur.
 *   · Hiçbir iddia, KANITI ve DOĞRULANMIŞ KAYNAĞI olmadan "Gerçek" (FACT)
 *     olarak yeniden tiplenemez.
 *   · Hiçbir iddia, kanıt/inceleyen/onaylayan/gerekçe olmadan "Doğrulandı"
 *     durumuna geçirilemez.
 *
 * W4 İLE ÇAKIŞMA YASAĞI: W4, 60 pazarlama/strateji ÇERÇEVESİNİN karar deposunun
 * (`arsam.strategyFrameworkDecisions.v1`) kanonik sahibidir. W8 ise
 * `_strategic.json` kaynaklı 14 stratejik İDDİANIN sahibidir. İki ad alanı, iki
 * kimlik evreni ve iki katalog AYRIDIR; hiçbiri diğerinin baytlarını yazmaz.
 *
 *  A. Kanon ve overlay — 14 benzersiz kimlik/sıra, içerik kopyalanmaz, tohum nötr.
 *  B. Kalıcı doğrulama — alanlar ve EKLEME-YALNIZ karar geçmişi kalıcıdır.
 *  C. Yaşam döngüsü ve ATOMİKLİK — geçiş grafiği, tip/kanıt/gerekçe kuralları;
 *     reddedilen mutasyon HİÇ iz bırakmaz.
 *  D. Arayüz ve canlı projeksiyon — gerçek etiketli form, Türkçe role=alert /
 *     role=status, canlı tablo/geçmiş, remount kalıcılığı, canlı model kontrolü.
 *  E. Fail-closed açılış — bozuk/uyumsuz yük hazırlığı engeller, ham bayt korunur,
 *     yazma reddedilir, tohum fallback'i YOKTUR, koruma ekranı görünür.
 *
 * Henüz var olmayan servis/şema modülleri STATİK import EDİLMEZ; `import.meta.glob`
 * üzerinden aranır ki RED, toplama çökmesi değil OKUNABİLİR sözleşme ihlali olsun.
 */

const KEY = 'arsam.strategyClaimDecisions.v1';
const LAYER = 'strategyClaimDecisions';
const PAGE_PATH = '/strateji/gercek-strateji';
const FRAMEWORK_KEY = 'arsam.strategyFrameworkDecisions.v1';

const SERVICE_MODULES = import.meta.glob('../services/*.ts');
const SCHEMA_MODULES = import.meta.glob('../schemas/*.ts');
const STORE_PATH = '../services/strategyClaimDecisionStore.ts';
const SCHEMA_PATH = '../schemas/strategyClaimDecision.ts';

// ---------------------------------------------------------------------------
// Sözleşme sabitleri
// ---------------------------------------------------------------------------

/** Kanonik iddia evreni — sıra ve kimlikler değişmez. */
const CLAIM_IDS = [
  'claim_vision',
  'claim_mission',
  'claim_p1_goal',
  'claim_p1_som',
  'claim_p2_fte',
  'claim_p2_margin',
  'claim_p3_breakeven',
  'claim_p3_capital',
  'claim_p3_cashlow',
  'claim_p4_headcount',
  'claim_p5_authority',
  'claim_authority_test',
  'claim_positioning',
  'claim_redflag',
];

/** Overlay kaydının TAM alan kümesi — fazlası sözleşme dışıdır. */
const OVERLAY_FIELDS = [
  'id',
  'claimType',
  'confidence',
  'verificationStatus',
  'sourceRefs',
  'evidenceRefs',
  'owner',
  'reviewer',
  'approver',
  'reviewDate',
  'verificationRationale',
  'rejectionRationale',
  'reopenRationale',
  'history',
  'provenance',
  'createdAt',
  'updatedAt',
];

const HISTORY_FIELDS = ['seq', 'from', 'to', 'at', 'actor', 'rationale', 'note'];

/**
 * Katalog İÇERİĞİ — overlay yüküne hiçbir koşulda kopyalanamaz. Kopyalansaydı
 * aynı gerçek iki yerde yaşar, katalog güncellemesi kalıcı kopyayı sessizce
 * yalanlar ve hangisinin doğru olduğu karar verilemez olurdu.
 */
const CATALOG_ONLY_FIELDS = ['statement', 'pillarNo', 'notes', 'source'];

const VerificationStatus = {
  UNVERIFIED: 'UNVERIFIED',
  IN_VERIFICATION: 'IN_VERIFICATION',
  VERIFIED: 'VERIFIED',
  REJECTED: 'REJECTED',
  REOPENED: 'REOPENED',
} as const;

/** Cevap/karar tarafında kullanılan gerçek katalog kimlikleri. */
const C_DECISION = 'claim_p5_authority'; // DECISION · kanıtlı
const C_TARGET = 'claim_p1_goal'; // TARGET · kanıtsız
const C_FORECAST = 'claim_p3_breakeven'; // FORECAST
const C_ASSUMPTION = 'claim_positioning'; // ASSUMPTION

// ---------------------------------------------------------------------------
// Sözleşme tipleri (test tarafı görünümü)
// ---------------------------------------------------------------------------

interface HistoryEvent {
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
  claimType: string;
  confidence: string;
  verificationStatus: string;
  sourceRefs: string[];
  evidenceRefs: string[];
  owner: string;
  reviewer: string;
  approver: string;
  reviewDate: string | null;
  verificationRationale: string | null;
  rejectionRationale: string | null;
  reopenRationale: string | null;
  history: HistoryEvent[];
  provenance: string;
  createdAt: string;
  updatedAt: string;
}
interface DecisionInput {
  claimId: string;
  claimType: string;
  confidence: string;
  verificationStatus: string;
  sourceRefs: string[];
  evidenceRefs: string[];
  owner: string;
  reviewer: string;
  approver: string;
  reviewDate: string | null;
  verificationRationale: string | null;
  rejectionRationale: string | null;
  reopenRationale: string | null;
  transitionActor: string;
  transitionNote: string | null;
}
interface EffectiveClaim {
  id: string;
  statement: string;
  claimType: string;
  confidence: string;
  verificationStatus: string;
  sourceRefs: string[];
  evidenceRefs: string[];
  /** Katalog kaynak künyesi — salt-okunur, overlay'e kopyalanmaz. */
  source: { system: string; ref: string; retrievedAt: string | null; verified: boolean };
  pillarNo: string | null;
  owner: string;
  reviewer: string;
  approver: string;
  reviewDate: string | null;
  evidenceRef: string | null;
  notes: string | null;
  verificationRationale: string | null;
  rejectionRationale: string | null;
  reopenRationale: string | null;
  history: HistoryEvent[];
  decisionProvenance: string;
  decisionUpdatedAt: string;
}

interface StoreLike {
  all?: () => OverlayRecord[];
  get?: (id: string) => OverlayRecord | undefined;
  decide?: (input: DecisionInput) => OverlayRecord;
  reset?: (seed: OverlayRecord[]) => void;
}
interface StoreModule {
  STRATEGY_CLAIM_DECISIONS_KEY?: string;
  strategyClaimDecisionStore?: StoreLike;
  effectiveStrategyClaims?: () => EffectiveClaim[];
  useEffectiveStrategyClaims?: () => EffectiveClaim[];
}
interface SchemaModule {
  seedStrategyClaimDecisions?: () => OverlayRecord[];
  strategyClaimDecisionInputOf?: (c: EffectiveClaim) => DecisionInput;
  strategyClaimViolations?: (rows: EffectiveClaim[]) => string[];
  strategyClaimCounts?: (rows: EffectiveClaim[]) => Record<string, number>;
  STRATEGY_CLAIM_DECISION_SEED_STAMP?: string;
}

// ---------------------------------------------------------------------------
// Modül erişimi
// ---------------------------------------------------------------------------

let sharedStore: StoreModule | null = null;

async function storeModule(): Promise<StoreModule> {
  const loader = SERVICE_MODULES[STORE_PATH];
  expect(
    typeof loader,
    'src/services/strategyClaimDecisionStore.ts yok — iddia karar overlay deposu kurulmamış',
  ).toBe('function');
  const mod = (await loader!()) as StoreModule;
  expect(typeof mod.strategyClaimDecisionStore, 'strategyClaimDecisionStore dışa açılmalı').toBe(
    'object',
  );
  sharedStore = mod;
  return mod;
}

async function freshStoreModule(): Promise<StoreModule> {
  const loader = SERVICE_MODULES[STORE_PATH];
  expect(
    typeof loader,
    'src/services/strategyClaimDecisionStore.ts yok — iddia karar overlay deposu kurulmamış',
  ).toBe('function');
  return (await loader!()) as StoreModule;
}

async function schemaModule(): Promise<SchemaModule> {
  const loader = SCHEMA_MODULES[SCHEMA_PATH];
  expect(
    typeof loader,
    'src/schemas/strategyClaimDecision.ts yok — overlay kayıt şeması kurulmamış',
  ).toBe('function');
  return (await loader!()) as SchemaModule;
}

function api<K extends keyof StoreLike>(s: StoreLike, k: K): NonNullable<StoreLike[K]> {
  expect(typeof s[k], `strategyClaimDecisionStore.${String(k)} dışa açılmalı`).toBe('function');
  return s[k] as NonNullable<StoreLike[K]>;
}

function effectiveOf(mod: StoreModule): EffectiveClaim[] {
  expect(typeof mod.effectiveStrategyClaims, 'effectiveStrategyClaims dışa açılmalı').toBe(
    'function',
  );
  return mod.effectiveStrategyClaims!();
}

function claimOf(mod: StoreModule, id: string): EffectiveClaim {
  const row = effectiveOf(mod).find((c) => c.id === id);
  expect(row, `birleşik listede iddia bulunamadı: ${id}`).toBeTruthy();
  return row as EffectiveClaim;
}

async function inputOf(claim: EffectiveClaim): Promise<DecisionInput> {
  const schema = await schemaModule();
  expect(
    typeof schema.strategyClaimDecisionInputOf,
    'strategyClaimDecisionInputOf dışa açılmalı',
  ).toBe('function');
  return schema.strategyClaimDecisionInputOf!(claim);
}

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
function expectAtomicRejection(mod: StoreModule, input: DecisionInput, why: string): string {
  const rawBefore = window.localStorage.getItem(KEY);
  const effBefore = JSON.stringify(effectiveOf(mod));
  const issues = expectRejected(() => api(mod.strategyClaimDecisionStore!, 'decide')(input), why);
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

async function renderStrategyPage() {
  const view = renderAt(PAGE_PATH);
  const h1 = await within(view.container).findByRole('heading', { level: 1 });
  expect(h1.textContent ?? '', 'Gerçek Strateji sayfası açılmıyor').toMatch(/Gerçek Strateji/i);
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
  const store = sharedStore?.strategyClaimDecisionStore;
  if (!seedLoader || !store?.reset) return;
  const schema = (await seedLoader()) as SchemaModule;
  if (!schema.seedStrategyClaimDecisions) return;
  mutate(() => store.reset!(schema.seedStrategyClaimDecisions!()));
}

// ---------------------------------------------------------------------------
// Yaşam döngüsü ilerletici kurucular
// ---------------------------------------------------------------------------

const OWNER = 'Yönetici';
const REVIEWER = 'Bağımsız Denetçi (strateji)';
const APPROVER = 'Patron / Yatırımcı';
const ACTOR = 'Ortak Karar Kurulu';
const SOURCE_REF = '_strategic.json#authority.decisionTable';
const EVIDENCE_REF = 'YK-KARAR-2026-77';

/** UNVERIFIED → IN_VERIFICATION */
async function startVerification(mod: StoreModule, id: string): Promise<void> {
  const base = await inputOf(claimOf(mod, id));
  mutate(() =>
    api(mod.strategyClaimDecisionStore!, 'decide')({
      ...base,
      verificationStatus: VerificationStatus.IN_VERIFICATION,
      reviewer: REVIEWER,
      transitionActor: ACTOR,
    }),
  );
}

/** IN_VERIFICATION → VERIFIED (tam önkoşullu) */
function verifiedInput(base: DecisionInput): DecisionInput {
  return {
    ...base,
    sourceRefs: [SOURCE_REF],
    evidenceRefs: [EVIDENCE_REF],
    owner: OWNER,
    reviewer: REVIEWER,
    approver: APPROVER,
    reviewDate: '2027-03-05',
    verificationStatus: VerificationStatus.VERIFIED,
    transitionActor: ACTOR,
    verificationRationale: 'Yönetim kurulu kararı ve karar tablosu birebir doğrulandı.',
  };
}

async function verifyFully(mod: StoreModule, id: string): Promise<void> {
  await startVerification(mod, id);
  const base = await inputOf(claimOf(mod, id));
  mutate(() => api(mod.strategyClaimDecisionStore!, 'decide')(verifiedInput(base)));
}

// ---------------------------------------------------------------------------
// W8-A · Kanon ve overlay
// ---------------------------------------------------------------------------

describe('W8-A. Kanon ve overlay — katalog salt-okunur, overlay yalnız doğrulama taşır', () => {
  afterEach(async () => {
    cleanup();
    await resetSharedOverlay();
  });

  it('A1. iddia kanonu: 14 benzersiz kimlik ve sıra değişmez; overlay onu birebir izler', async () => {
    expect(STRATEGY_CLAIMS.map((c) => c.id), 'kanonik iddia kimlik/sırası değişmiş').toEqual(
      CLAIM_IDS,
    );
    expect(new Set(CLAIM_IDS).size, 'kanonik kimlikler benzersiz değil').toBe(CLAIM_IDS.length);

    const mod = await storeModule();
    expect(mod.STRATEGY_CLAIM_DECISIONS_KEY, 'iddia karar overlay anahtarı dışa açılmalı').toBe(KEY);

    const records = api(mod.strategyClaimDecisionStore!, 'all')();
    expect(records.map((r) => r.id), 'overlay kanonik kimlik evrenini izlemiyor').toEqual(CLAIM_IDS);
    expect(effectiveOf(mod).map((c) => c.id), 'birleşik liste kanonu izlemiyor').toEqual(CLAIM_IDS);
  });

  it('A2. W4 çerçeve karar deposuyla ÇAKIŞMA yok: ayrı ad alanı, ayrık kimlik evreni', async () => {
    const mod = await storeModule();
    expect(
      mod.STRATEGY_CLAIM_DECISIONS_KEY,
      'iddia overlay’i W4 çerçeve karar deposuyla AYNI anahtarı paylaşamaz — çift kanonik sahip',
    ).not.toBe(FRAMEWORK_KEY);

    const frameworkIds = new Set(FRAMEWORKS.map((f) => f.id));
    const overlap = CLAIM_IDS.filter((id) => frameworkIds.has(id));
    expect(overlap, 'iddia ve çerçeve kimlik evrenleri kesişiyor — anlamsal çakışma').toEqual([]);

    // İddia kararı yazmak W4 çerçeve deposunun baytlarına DOKUNMAZ.
    const frameworkBefore = window.localStorage.getItem(FRAMEWORK_KEY);
    await verifyFully(mod, C_DECISION);
    expect(
      window.localStorage.getItem(FRAMEWORK_KEY),
      'iddia kararı W4 çerçeve karar deposunu değiştirdi — çift sahiplik',
    ).toBe(frameworkBefore);
  });

  it('A3. tohum DETERMİNİSTİK ve NÖTR; katalog içeriği localStorage’a KOPYALANMAZ', async () => {
    const mod = await storeModule();
    const schema = await schemaModule();
    expect(
      typeof schema.seedStrategyClaimDecisions,
      'seedStrategyClaimDecisions dışa açılmalı',
    ).toBe('function');
    expect(
      schema.STRATEGY_CLAIM_DECISION_SEED_STAMP,
      'tohum zaman damgası SABİT olmalı (deterministik bayt)',
    ).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const a = schema.seedStrategyClaimDecisions!();
    const b = schema.seedStrategyClaimDecisions!();
    expect(JSON.stringify(a), 'tohum deterministik değil').toBe(JSON.stringify(b));

    const raw = window.localStorage.getItem(KEY);
    expect(raw, 'iddia karar overlay’i kalıcı depoda yok').not.toBeNull();
    const payload = JSON.parse(raw as string) as OverlayRecord[];

    for (const record of payload) {
      expect(
        Object.keys(record).sort(),
        `overlay kaydı sözleşme dışı alan taşıyor: ${record.id}`,
      ).toEqual([...OVERLAY_FIELDS].sort());
      for (const forbidden of CATALOG_ONLY_FIELDS) {
        expect(
          Object.prototype.hasOwnProperty.call(record, forbidden),
          `katalog içeriği overlay yüküne kopyalanmış (${record.id}.${forbidden}) — ikinci kaynak`,
        ).toBe(false);
      }
      expect(record.verificationStatus, 'tohum doğrulanmış iddia üretiyor').toBe(
        VerificationStatus.UNVERIFIED,
      );
      expect(record.history, 'tohum karar geçmişi uyduruyor').toEqual([]);
      expect(record.reviewer, 'tohum inceleyen uyduruyor').toBe('');
      expect(record.approver, 'tohum onaylayan uyduruyor').toBe('');
      expect(record.verificationRationale).toBeNull();
      expect(record.provenance, 'tohum kullanıcı kararı gibi işaretlenmiş').toBe('SEED');
    }

    // İddia METNİ hiçbir biçimde kalıcı overlay yüküne sızmamalıdır.
    for (const c of STRATEGY_CLAIMS.slice(0, 5)) {
      expect(
        (raw as string).includes(c.statement),
        `iddia metni overlay yüküne kopyalanmış: ${c.id}`,
      ).toBe(false);
    }

    // Tohum, katalogdaki TİP ve GÜVEN ayrımını olduğu gibi taşır — uydurmaz.
    const byId = new Map(payload.map((r) => [r.id, r]));
    for (const c of STRATEGY_CLAIMS) {
      expect(byId.get(c.id)!.claimType, `${c.id}: tohum iddia tipini değiştirmiş`).toBe(c.claimType);
      expect(byId.get(c.id)!.confidence, `${c.id}: tohum güven düzeyini değiştirmiş`).toBe(
        c.confidence,
      );
    }

    // Birleşik satırlar tohum durumunda statik sayfayla SEMANTİK olarak aynıdır.
    for (const row of effectiveOf(mod)) {
      const cat = STRATEGY_CLAIMS.find((c) => c.id === row.id)!;
      expect(row.statement, `${row.id}: katalog ifadesi değişmiş`).toBe(cat.statement);
      expect(row.claimType).toBe(cat.claimType);
      expect(row.verificationStatus).toBe(VerificationStatus.UNVERIFIED);
      expect(row.decisionProvenance).toBe('SEED');
      // Mevcut alan bütünlüğü sözleşmesi DEĞİŞMEDEN çalışır.
      expect(
        claimCompleteness(row as never).missing,
        `${row.id}: alan bütünlüğü sözleşmesi bozulmuş`,
      ).toEqual(claimCompleteness(cat).missing);
    }
  });
});

// ---------------------------------------------------------------------------
// W8-B · Kalıcı doğrulama
// ---------------------------------------------------------------------------

describe('W8-B. Kalıcı doğrulama — alanlar ve ekleme-yalnız karar geçmişi', () => {
  afterEach(async () => {
    cleanup();
    await resetSharedOverlay();
  });

  it('B1. kaynak/kanıt/sahip/inceleyen/onaylayan/gerekçe ve durum kalıcıdır', async () => {
    const mod = await storeModule();
    await verifyFully(mod, C_DECISION);

    const record = api(mod.strategyClaimDecisionStore!, 'get')(C_DECISION) as OverlayRecord;
    expect(record, 'iddia karar kaydı kalıcı değil').toBeTruthy();
    expect(record.verificationStatus).toBe(VerificationStatus.VERIFIED);
    expect(record.provenance, 'kullanıcı kararı SEED olarak işaretlenmiş').toBe('USER');
    expect(record.sourceRefs).toEqual([SOURCE_REF]);
    expect(record.evidenceRefs).toEqual([EVIDENCE_REF]);
    expect(record.owner).toBe(OWNER);
    expect(record.reviewer, 'inceleyen izlenebilirliği kayboldu').toBe(REVIEWER);
    expect(record.approver, 'onaylayan izlenebilirliği kayboldu').toBe(APPROVER);
    expect(record.verificationRationale).toBe(
      'Yönetim kurulu kararı ve karar tablosu birebir doğrulandı.',
    );

    const row = claimOf(mod, C_DECISION);
    expect(row.verificationStatus, 'birleşik satır kanonik durumu okumuyor').toBe(
      VerificationStatus.VERIFIED,
    );
    expect(row.evidenceRefs).toEqual([EVIDENCE_REF]);
    expect(row.decisionProvenance).toBe('USER');
    // Katalog kaynak künyesi SALT-OKUNUR olarak korunur.
    const cat = STRATEGY_CLAIMS.find((c) => c.id === C_DECISION)!;
    expect(row.source, 'katalog kaynak künyesi değişmiş').toEqual(cat.source);
  });

  it('B2. karar geçmişi EKLEME-YALNIZDIR: girdiyle silinemez, yeniden numaralandırılamaz', async () => {
    const mod = await storeModule();
    await verifyFully(mod, C_DECISION);

    const before = JSON.parse(
      JSON.stringify(api(mod.strategyClaimDecisionStore!, 'get')(C_DECISION)),
    ) as OverlayRecord;
    expect(before.history.length, 'karar geçmişi hiç yazılmamış').toBe(2);
    expect(before.history.map((h) => h.seq)).toEqual([1, 2]);
    expect(Object.keys(before.history[0]).sort(), 'geçmiş olayı alan kümesi sözleşme dışı').toEqual(
      [...HISTORY_FIELDS].sort(),
    );
    expect(before.history[1].to).toBe(VerificationStatus.VERIFIED);
    expect(before.history[1].actor, 'geçişi yapan izlenebilirliği kayboldu').toBe(ACTOR);

    const base = await inputOf(claimOf(mod, C_DECISION));
    expect(
      Object.prototype.hasOwnProperty.call(base, 'history'),
      'girdi yüzeyi karar geçmişini taşıyor — ekleme-yalnız sözleşmesi UI nezaketine kalmış',
    ).toBe(false);

    mutate(() =>
      api(mod.strategyClaimDecisionStore!, 'decide')({
        ...(base as DecisionInput & { history?: unknown }),
        history: [],
      } as DecisionInput),
    );

    const after = api(mod.strategyClaimDecisionStore!, 'get')(C_DECISION) as OverlayRecord;
    expect(after.history, 'karar geçmişi girdiyle silindi').toEqual(before.history);
  });

  it('B3. AYNI DURUM güncellemesi geçmişe SAHTE geçiş yazmaz ama veriyi günceller', async () => {
    const mod = await storeModule();
    await verifyFully(mod, C_DECISION);
    const before = api(mod.strategyClaimDecisionStore!, 'get')(C_DECISION) as OverlayRecord;

    const base = await inputOf(claimOf(mod, C_DECISION));
    mutate(() =>
      api(mod.strategyClaimDecisionStore!, 'decide')({
        ...base,
        evidenceRefs: [...base.evidenceRefs, 'EK-KANIT-9'],
      }),
    );

    const after = api(mod.strategyClaimDecisionStore!, 'get')(C_DECISION) as OverlayRecord;
    expect(
      after.history.length,
      'aynı durum güncellemesi geçmişe sahte bir geçiş olayı yazdı',
    ).toBe(before.history.length);
    expect(after.evidenceRefs, 'kanıt güncellemesi kalıcı değil').toContain('EK-KANIT-9');
  });
});

// ---------------------------------------------------------------------------
// W8-C · Yaşam döngüsü, tip bütünlüğü ve atomiklik
// ---------------------------------------------------------------------------

describe('W8-C. Yaşam döngüsü ve ATOMİKLİK — kural depo yazma yolunda zorunlu', () => {
  afterEach(async () => {
    cleanup();
    await resetSharedOverlay();
  });

  it('C1. yasa dışı durum sıçraması reddedilir; ham depo ve effective anlık görüntü değişmez', async () => {
    const mod = await storeModule();
    const base = await inputOf(claimOf(mod, C_DECISION));

    const issues = expectAtomicRejection(
      mod,
      verifiedInput(base),
      'UNVERIFIED → VERIFIED sıçraması kabul edildi (doğrulama süreci atlandı)',
    );
    expect(issues, 'Türkçe geçiş hatası yok').toMatch(/geçiş|geçilemez/i);

    expectAtomicRejection(
      mod,
      {
        ...base,
        verificationStatus: VerificationStatus.REJECTED,
        transitionActor: ACTOR,
        rejectionRationale: 'Doğrudan ret.',
      },
      'UNVERIFIED → REJECTED sıçraması kabul edildi',
    );

    expectAtomicRejection(
      mod,
      {
        ...base,
        verificationStatus: VerificationStatus.REOPENED,
        transitionActor: ACTOR,
        reopenRationale: 'Doğrudan yeniden açma.',
      },
      'UNVERIFIED → REOPENED sıçraması kabul edildi',
    );
  });

  it('C2. VARSAYIM / HEDEF / TAHMİN bir iddia olarak DOĞRULANAMAZ', async () => {
    const mod = await storeModule();

    for (const id of [C_TARGET, C_FORECAST, C_ASSUMPTION]) {
      const cat = STRATEGY_CLAIMS.find((c) => c.id === id)!;
      expect(
        isFactualClaim(cat.claimType),
        `ölçüm anlamsız — ${id} zaten olgusal tipte`,
      ).toBe(false);

      await startVerification(mod, id);
      const base = await inputOf(claimOf(mod, id));
      const issues = expectAtomicRejection(
        mod,
        verifiedInput(base),
        `${id}: ${cat.claimType} tipli iddia "Doğrulandı" olarak kaydedildi — hedef/tahmin gerçekleşmiş gibi okunur`,
      );
      expect(issues, `${id}: Türkçe tip hatası beklenen kalıbı taşımıyor`).toMatch(
        /varsayım|hedef|tahmin|doğrulanamaz/i,
      );
      expect(claimOf(mod, id).verificationStatus).toBe(VerificationStatus.IN_VERIFICATION);
    }
  });

  it('C3. KANITSIZ iddia "Gerçek" (FACT) olarak yeniden tiplenemez', async () => {
    const mod = await storeModule();
    await startVerification(mod, C_ASSUMPTION);
    const base = await inputOf(claimOf(mod, C_ASSUMPTION));

    // (a) kanıtsız FACT
    const issues = expectAtomicRejection(
      mod,
      { ...base, claimType: ClaimType.FACT, sourceRefs: [SOURCE_REF], evidenceRefs: [] },
      'kanıtsız iddia "Gerçek" olarak tiplendi',
    );
    expect(issues, 'Türkçe kanıt/gerçek hatası yok').toMatch(/kanıt|gerçek/i);

    // (b) kaynaksız FACT
    expectAtomicRejection(
      mod,
      { ...base, claimType: ClaimType.FACT, sourceRefs: [], evidenceRefs: [EVIDENCE_REF] },
      'kaynaksız iddia "Gerçek" olarak tiplendi',
    );

    // (c) doğrulanmamış durumda FACT
    expectAtomicRejection(
      mod,
      {
        ...base,
        claimType: ClaimType.FACT,
        sourceRefs: [SOURCE_REF],
        evidenceRefs: [EVIDENCE_REF],
        verificationStatus: VerificationStatus.IN_VERIFICATION,
      },
      '"Doğrulandı" olmayan iddia "Gerçek" olarak tiplendi',
    );

    // (d) kanıt + kaynak + DOĞRULANDI birlikte gönderilirse KABUL edilir (atomik terfi)
    mutate(() =>
      api(mod.strategyClaimDecisionStore!, 'decide')({
        ...verifiedInput(base),
        claimType: ClaimType.FACT,
        confidence: Confidence.HIGH,
      }),
    );
    const row = claimOf(mod, C_ASSUMPTION);
    expect(row.claimType, 'tam kanıtlı FACT terfisi reddedildi').toBe(ClaimType.FACT);
    expect(row.verificationStatus).toBe(VerificationStatus.VERIFIED);
  });

  it('C4. VERIFIED her eksik önkoşul için AYRI AYRI ve atomik olarak reddedilir', async () => {
    const mod = await storeModule();
    await startVerification(mod, C_DECISION);
    const base = await inputOf(claimOf(mod, C_DECISION));
    const full = verifiedInput(base);

    expect(
      expectAtomicRejection(mod, { ...full, evidenceRefs: [] }, 'kanıtsız doğrulama geçti'),
      'Türkçe kanıt hatası yok',
    ).toMatch(/kanıt/i);
    expect(
      expectAtomicRejection(mod, { ...full, sourceRefs: [] }, 'kaynaksız doğrulama geçti'),
      'Türkçe kaynak hatası yok',
    ).toMatch(/kaynak/i);
    expect(
      expectAtomicRejection(mod, { ...full, reviewer: '  ' }, 'inceleyensiz doğrulama geçti'),
      'Türkçe inceleyen hatası yok',
    ).toMatch(/inceleyen/i);
    expect(
      expectAtomicRejection(mod, { ...full, approver: '' }, 'onaylayansız doğrulama geçti'),
      'Türkçe onaylayan hatası yok',
    ).toMatch(/onaylayan/i);
    expect(
      expectAtomicRejection(
        mod,
        { ...full, verificationRationale: null },
        'gerekçesiz doğrulama geçti',
      ),
      'Türkçe gerekçe hatası yok',
    ).toMatch(/gerekçe/i);
    expect(
      expectAtomicRejection(mod, { ...full, transitionActor: '' }, 'aktörsüz geçiş geçti'),
      'Türkçe geçiş aktörü hatası yok',
    ).toMatch(/yapan|aktör/i);

    mutate(() => api(mod.strategyClaimDecisionStore!, 'decide')(full));
    expect(claimOf(mod, C_DECISION).verificationStatus, 'tam önkoşullu doğrulama reddedildi').toBe(
      VerificationStatus.VERIFIED,
    );
  });

  it('C5. DOĞRULANMIŞ iddianın SON kanıtı aynı-durum güncellemesiyle silinemez', async () => {
    const mod = await storeModule();
    await verifyFully(mod, C_DECISION);

    const verified = await inputOf(claimOf(mod, C_DECISION));
    const issues = expectAtomicRejection(
      mod,
      { ...verified, evidenceRefs: [], transitionActor: ACTOR },
      'doğrulanmış iddianın SON kanıtı aynı-durum güncellemesiyle silindi',
    );
    expect(issues, 'Türkçe kanıt koruma hatası yok').toMatch(/kanıt/i);

    expectAtomicRejection(
      mod,
      { ...verified, verificationRationale: '   ', transitionActor: ACTOR },
      'doğrulama gerekçesi aynı-durum güncellemesiyle boşaltıldı',
    );
  });

  it('C6. ret ve yeniden açma gerekçesizse reddedilir; gerekçeyle yasal zinciri izler', async () => {
    const mod = await storeModule();
    await startVerification(mod, C_ASSUMPTION);

    // gerekçesiz ret
    const inVer = await inputOf(claimOf(mod, C_ASSUMPTION));
    expect(
      expectAtomicRejection(
        mod,
        { ...inVer, verificationStatus: VerificationStatus.REJECTED, transitionActor: ACTOR },
        'gerekçesiz ret kabul edildi',
      ),
      'Türkçe ret gerekçesi hatası yok',
    ).toMatch(/ret|gerekçe/i);

    mutate(() =>
      api(mod.strategyClaimDecisionStore!, 'decide')({
        ...inVer,
        verificationStatus: VerificationStatus.REJECTED,
        transitionActor: ACTOR,
        rejectionRationale: 'Kaynak dış veriyle çelişiyor.',
      }),
    );
    expect(claimOf(mod, C_ASSUMPTION).verificationStatus).toBe(VerificationStatus.REJECTED);

    // REJECTED → IN_VERIFICATION yeniden açmadır ve gerekçe ister
    const rejected = await inputOf(claimOf(mod, C_ASSUMPTION));
    expect(
      expectAtomicRejection(
        mod,
        {
          ...rejected,
          verificationStatus: VerificationStatus.IN_VERIFICATION,
          transitionActor: ACTOR,
        },
        'reddedilmiş iddia gerekçesiz yeniden doğrulamaya alındı',
      ),
      'Türkçe yeniden açma gerekçesi hatası yok',
    ).toMatch(/yeniden|gerekçe/i);

    mutate(() =>
      api(mod.strategyClaimDecisionStore!, 'decide')({
        ...rejected,
        verificationStatus: VerificationStatus.IN_VERIFICATION,
        transitionActor: ACTOR,
        reopenRationale: 'Yeni dış veri geldi.',
      }),
    );
    expect(claimOf(mod, C_ASSUMPTION).verificationStatus).toBe(VerificationStatus.IN_VERIFICATION);

    const history = (api(mod.strategyClaimDecisionStore!, 'get')(C_ASSUMPTION) as OverlayRecord)
      .history;
    expect(history.map((h) => h.to), 'karar geçmişi tam yaşam döngüsünü taşımıyor').toEqual([
      VerificationStatus.IN_VERIFICATION,
      VerificationStatus.REJECTED,
      VerificationStatus.IN_VERIFICATION,
    ]);
  });

  it('C7. DOĞRULANMIŞ iddia gerekçesiz yeniden açılamaz; açılınca kanıt geçmişi korunur', async () => {
    const mod = await storeModule();
    await verifyFully(mod, C_DECISION);

    const verified = await inputOf(claimOf(mod, C_DECISION));
    expect(
      expectAtomicRejection(
        mod,
        { ...verified, verificationStatus: VerificationStatus.REOPENED, transitionActor: ACTOR },
        'doğrulanmış iddia gerekçesiz yeniden açıldı',
      ),
      'Türkçe yeniden açma gerekçesi hatası yok',
    ).toMatch(/yeniden|gerekçe/i);

    mutate(() =>
      api(mod.strategyClaimDecisionStore!, 'decide')({
        ...verified,
        verificationStatus: VerificationStatus.REOPENED,
        transitionActor: ACTOR,
        reopenRationale: 'Kanıtın dayandığı karar iptal edildi.',
      }),
    );
    const row = claimOf(mod, C_DECISION);
    expect(row.verificationStatus).toBe(VerificationStatus.REOPENED);
    expect(row.reopenRationale).toBe('Kanıtın dayandığı karar iptal edildi.');
    expect(row.evidenceRefs, 'yeniden açma kanıt geçmişini sildi').toContain(EVIDENCE_REF);
    expect(row.history.length, 'yeniden açma karar geçmişine yazılmadı').toBe(3);
  });

  it('C8. BİLİNMEYEN iddia kimliğine yazma fail-closed reddedilir', async () => {
    const mod = await storeModule();
    const base = await inputOf(claimOf(mod, C_DECISION));

    for (const badId of ['', 'claim_yok_9999', 'fw_blue_ocean']) {
      const issues = expectAtomicRejection(
        mod,
        { ...base, claimId: badId },
        `bilinmeyen iddia kimliğine yazma kabul edildi: "${badId}"`,
      );
      expect(issues, `"${badId}" için Türkçe kimlik hatası yok`).toMatch(/iddia|bulunamadı/i);
    }
  });
});

// ---------------------------------------------------------------------------
// W8-D · Sayfa
// ---------------------------------------------------------------------------

describe('W8-D. Sayfa — gerçek form, canlı tablo/geçmiş, canlı model kontrolü', () => {
  afterEach(async () => {
    cleanup();
    await resetSharedOverlay();
  });

  it('D1. iddia doğrulama formu gerçek etiketli ve klavye erişilebilir alanlar taşır', async () => {
    await storeModule();
    const { container } = await renderStrategyPage();
    const scope = within(container);

    for (const label of [
      /^Doğrulanacak iddia$/i,
      /^İddia tipi \(yeniden tipleme\)$/i,
      /^Güven düzeyi$/i,
      /^Kaynak referansları$/i,
      /^Kanıt referansları$/i,
      /^Sahip$/i,
      /^İnceleyen$/i,
      /^Onaylayan$/i,
      /^Gözden geçirme tarihi$/i,
      /^Doğrulama durumu$/i,
      /^Durum değişikliğini yapan$/i,
      /^Doğrulama gerekçesi$/i,
      /^Ret gerekçesi$/i,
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
      scope.getByRole('button', { name: /İddia kararını kaydet/i }),
      'kaydetme eylemi yok',
    ).toBeTruthy();

    const statusSelect = scope.getByLabelText(/^Doğrulama durumu$/i) as HTMLSelectElement;
    expect(Array.from(statusSelect.options).map((o) => o.value).sort()).toEqual(
      Object.values(VerificationStatus).sort(),
    );
  });

  it('D2. geçersiz kayıt Türkçe ALAN BAZLI role=alert özetiyle reddedilir; depo değişmez', async () => {
    const mod = await storeModule();
    const user = userEvent.setup();
    const { container } = await renderStrategyPage();
    const scope = within(container);

    const rawBefore = window.localStorage.getItem(KEY);

    await user.selectOptions(scope.getByLabelText(/^Doğrulanacak iddia$/i), C_TARGET);
    await user.selectOptions(
      scope.getByLabelText(/^Doğrulama durumu$/i),
      VerificationStatus.VERIFIED,
    );
    await user.type(scope.getByLabelText(/^Durum değişikliğini yapan$/i), ACTOR);
    await user.click(scope.getByRole('button', { name: /İddia kararını kaydet/i }));

    const alert = await scope.findByRole('alert');
    expect(alert.textContent ?? '', 'Türkçe alan bazlı hata özeti yok').toMatch(
      /geçiş|geçilemez|hedef/i,
    );
    expect(window.localStorage.getItem(KEY), 'reddedilen form depoya yazdı').toBe(rawBefore);
    expect(claimOf(mod, C_TARGET).verificationStatus).toBe(VerificationStatus.UNVERIFIED);
  });

  it('D3. geçerli kayıt: role=status duyurusu, canlı tablo ve REMOUNT kalıcılığı', async () => {
    const mod = await storeModule();
    const user = userEvent.setup();
    const view = await renderStrategyPage();
    const scope = within(view.container);

    await user.selectOptions(scope.getByLabelText(/^Doğrulanacak iddia$/i), C_DECISION);
    await user.type(scope.getByLabelText(/^İnceleyen$/i), REVIEWER);
    await user.selectOptions(
      scope.getByLabelText(/^Doğrulama durumu$/i),
      VerificationStatus.IN_VERIFICATION,
    );
    await user.type(scope.getByLabelText(/^Durum değişikliğini yapan$/i), ACTOR);
    // Kanıt alanı CANLI kayıttan ön dolar (katalog kanıt referansı); kullanıcı
    // düzenlemesini ölçmek için alan önce temizlenir — aksi hâlde yeni metin
    // mevcut satırın sonuna eklenir ve tek bir bozuk referans oluşurdu.
    await user.clear(scope.getByLabelText(/^Kanıt referansları$/i));
    await user.type(scope.getByLabelText(/^Kanıt referansları$/i), 'STRATEJI-KANIT-1');
    await user.click(scope.getByRole('button', { name: /İddia kararını kaydet/i }));

    const announcement = await scope.findByText(/İddia kararı kaydedildi/i);
    expect(
      announcement.closest('[role="status"]'),
      'kayıt duyurusu erişilebilir status bölgesinde yapılmalı',
    ).toBeTruthy();

    const payload = JSON.parse(window.localStorage.getItem(KEY) as string) as OverlayRecord[];
    const stored = payload.find((r) => r.id === C_DECISION);
    expect(stored?.verificationStatus, 'form kaydı kalıcı değil').toBe(
      VerificationStatus.IN_VERIFICATION,
    );
    expect(stored?.reviewer).toBe(REVIEWER);
    expect(stored?.evidenceRefs).toEqual(['STRATEJI-KANIT-1']);
    expect(stored?.history.length).toBe(1);

    view.unmount();
    const again = await renderStrategyPage();
    await waitFor(() =>
      expect(again.container.textContent ?? '', 'remount sonrası karar kaydı kayboldu').toMatch(
        /STRATEJI-KANIT-1/,
      ),
    );
    expect(claimOf(mod, C_DECISION).verificationStatus).toBe(VerificationStatus.IN_VERIFICATION);
  });

  it('D4. sayfa CANLI birleşik listeyi okur; karar geçmişi ve dürüst sınır metni görünür', async () => {
    const mod = await storeModule();
    await verifyFully(mod, C_DECISION);

    const { container } = await renderStrategyPage();
    const text = container.textContent ?? '';

    expect(text, 'doğrulama durumu ekranda yok').toMatch(/Doğrulandı/);
    expect(text, 'inceleyen izlenebilirliği ekranda yok').toMatch(esc(REVIEWER));
    expect(text, 'onaylayan izlenebilirliği ekranda yok').toMatch(esc(APPROVER));
    expect(text, 'doğrulama gerekçesi ekranda yok').toMatch(
      /Yönetim kurulu kararı ve karar tablosu birebir doğrulandı\./,
    );
    expect(text, 'kanıt referansı ekranda yok').toMatch(esc(EVIDENCE_REF));

    // Katalog içeriği (vizyon metni) SALT-OKUNUR olarak korunur.
    const vision = STRATEGY_CLAIMS.find((c) => c.id === 'claim_vision')!;
    expect(text, 'kanonik vizyon metni kaybolmuş').toMatch(esc(vision.statement.slice(0, 60)));

    // Dürüstlük sınırı korunur.
    expect(text, 'hedef/tahmin uyarısı kayboldu').toMatch(/HEDEF|TAHMİN|gerçekleşen değildir/i);
  });

  it('D5. model kontrolü CANLI overlay’den türer, statik katalogdan DEĞİL', async () => {
    const mod = await storeModule();

    const before = runModelChecks().find((c) => c.id === 'chk_strategy_claim_verification');
    expect(before, 'stratejik iddia doğrulamasına dair model kontrolü YOK').toBeTruthy();
    expect(before!.sourceRefs.join(' '), 'model kontrolü canlı overlay anahtarını anmıyor').toMatch(
      esc(KEY),
    );
    const verifiedBefore = Number(/doğrulanan: (\d+)/i.exec(before!.detail)?.[1] ?? '-1');
    expect(verifiedBefore, 'model kontrolü doğrulanan sayısını raporlamıyor').toBeGreaterThanOrEqual(
      0,
    );

    await verifyFully(mod, C_DECISION);

    const after = runModelChecks().find((c) => c.id === 'chk_strategy_claim_verification');
    const verifiedAfter = Number(/doğrulanan: (\d+)/i.exec(after!.detail)?.[1] ?? '-1');
    expect(
      verifiedAfter,
      'model kontrolü CANLI overlay’i okumuyor — doğrulanan sayısı değişmedi',
    ).toBe(verifiedBefore + 1);

    // W4 çerçeve kontrolü BOZULMADAN yerinde durur — iki yüzey ayrıdır.
    expect(
      runModelChecks().find((c) => c.id === 'chk_framework_evidence'),
      'W4 çerçeve kanıt kontrolü kaybolmuş',
    ).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// W8-E · Fail-closed açılış
// ---------------------------------------------------------------------------

describe('W8-E. Fail-closed açılış — TAZE modül alanı', () => {
  let baseline: Array<[string, string]> = [];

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
  const LEAK_MARKER = 'IDDIA-SIZINTI-1';

  function overlayRecord(id: string, claimType: string, confidence: string): OverlayRecord {
    return {
      id,
      claimType,
      confidence,
      verificationStatus: VerificationStatus.UNVERIFIED,
      sourceRefs: [],
      evidenceRefs: [],
      owner: '',
      reviewer: '',
      approver: '',
      reviewDate: null,
      verificationRationale: null,
      rejectionRationale: null,
      reopenRationale: null,
      history: [],
      provenance: 'SEED',
      createdAt: STAMP,
      updatedAt: STAMP,
    };
  }

  function baseOverlay(): OverlayRecord[] {
    return STRATEGY_CLAIMS.map((c) => overlayRecord(c.id, c.claimType, c.confidence));
  }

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

    const readiness = runtime.getRuntimeReadiness();
    expect(readiness.status, `${label}: bozuk yük hazır sayıldı`).toBe('blocked');
    const layer = readiness.blockages.find((b) => b.layer === LAYER);
    expect(layer, `${label}: engel ${LAYER} katmanından doğmadı`).toBeTruthy();
    expect(layer!.reason, `${label}: engel sebebi corrupt-payload olmalı`).toBe('corrupt-payload');

    expect(window.localStorage.getItem(KEY), `${label}: ham localStorage yükü değiştirildi`).toBe(
      rawPayload,
    );

    const store = await freshStoreModule();
    expect(
      api(store.strategyClaimDecisionStore!, 'all')(),
      `${label}: bozuk yük depo listesinde güvenilir veri gibi sunuldu`,
    ).toEqual([]);
    const effective = effectiveOf(store);
    expect(effective.length, `${label}: birleşik liste 14 satır olmalı`).toBe(14);
    expect(
      effective.some((c) => c.evidenceRefs.includes(LEAK_MARKER)),
      `${label}: reddedilen yükün kararı birleşik listeye sızdı`,
    ).toBe(false);
    expect(
      effective.every((c) => c.decisionProvenance === 'SEED'),
      `${label}: engelli katmanda satırlar kullanıcı kararı gibi işaretlendi`,
    ).toBe(true);

    let thrown: unknown = null;
    try {
      const schema = await schemaModule();
      api(store.strategyClaimDecisionStore!, 'decide')(
        schema.strategyClaimDecisionInputOf!(effective[0]),
      );
    } catch (err) {
      thrown = err;
    }
    expect(thrown, `${label}: engelli katmanda yazma sessizce geçti`).toBeTruthy();

    for (const neighbour of ['arsam.items.v1', 'arsam.decisions.v1', 'arsam.smartGoals.v1']) {
      expect(
        window.localStorage.getItem(neighbour),
        `${label}: engelli açılışta komşu katman (${neighbour}) tohumlandı`,
      ).toBeNull();
    }
  }

  it('E1. HAZIR açılışta overlay tohumu ÇEKİRDEK store değerlendirmesiyle bir kez yazılır', async () => {
    await bootFresh({ ready: true });
    const raw = window.localStorage.getItem(KEY);
    expect(raw, 'çekirdek değerlendirme iddia karar tohumunu yazmalı').not.toBeNull();
    const parsed = JSON.parse(raw as string) as OverlayRecord[];
    expect(parsed.map((r) => r.id)).toEqual(CLAIM_IDS);
  });

  it('E2. hazırlık HİÇ belirlenmemişken anahtar yok — ama katman GERÇEKTEN sahiplenilmiştir', async () => {
    const runtime = await bootFresh({ ready: false });
    expect(
      window.localStorage.getItem(KEY),
      'hazırlık belirlenmeden tohum yazıldı — engel görünmez olurdu',
    ).toBeNull();
    expect(runtime.getRuntimeReadiness().status).toBe('uninitialized');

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

  it('E3. geçerli iddia kararı taze modül alanında da kalıcıdır (gerçek persist yolu)', async () => {
    await bootFresh({ ready: true });
    const store = await freshStoreModule();
    const schema = await schemaModule();
    const first = effectiveOf(store).find((c) => c.id === C_DECISION) as EffectiveClaim;

    mutate(() =>
      api(store.strategyClaimDecisionStore!, 'decide')({
        ...schema.strategyClaimDecisionInputOf!(first),
        verificationStatus: VerificationStatus.IN_VERIFICATION,
        reviewer: REVIEWER,
        transitionActor: ACTOR,
      }),
    );

    const payload = JSON.parse(window.localStorage.getItem(KEY) as string) as OverlayRecord[];
    const stored = payload.find((r) => r.id === C_DECISION);
    expect(stored?.verificationStatus, 'gerçek persist yolu yazmadı').toBe(
      VerificationStatus.IN_VERIFICATION,
    );
    expect(stored?.provenance).toBe('USER');
  });

  it('E4. JSON olmayan yük fail-closed', async () => {
    await expectFailClosed('{bu json değil', 'JSON olmayan yük');
  });

  it('E5. EKSİK / KOPYA / BİLİNMEYEN kimlik yükleri fail-closed', async () => {
    await expectFailClosed(baseOverlay().slice(0, 13), 'eksik kimlik (13/14)');

    const dup = baseOverlay();
    dup[1] = { ...dup[1], id: dup[0].id };
    await expectFailClosed(dup, 'kopya kimlik (uzunluk 14 ama bir kimlik iki kez)');

    const unknown = baseOverlay();
    unknown[2] = { ...unknown[2], id: 'claim_katalogda_yok' };
    await expectFailClosed(unknown, 'katalog dışı kimlik');
  });

  it('E6. YAPISAL olarak eksik kayıt / geçmiş olayı yükleri fail-closed', async () => {
    const stripped = baseOverlay();
    const partial = { ...stripped[0] } as Partial<OverlayRecord>;
    delete partial.history;
    await expectFailClosed([partial, ...stripped.slice(1)], 'zorunlu alanı olmayan kayıt');

    const badEnum = baseOverlay();
    badEnum[0] = { ...badEnum[0], claimType: 'YOK_BOYLE_TIP' };
    await expectFailClosed(badEnum, 'numaralandırma dışı iddia tipi');

    const badSeq = baseOverlay();
    badSeq[0] = {
      ...badSeq[0],
      history: [
        {
          seq: 3,
          from: VerificationStatus.UNVERIFIED,
          to: VerificationStatus.IN_VERIFICATION,
          at: STAMP,
          actor: 'a',
          rationale: null,
          note: null,
        },
      ],
    };
    await expectFailClosed(badSeq, 'sırası 1’den başlamayan karar geçmişi');
  });

  it('E7. bozuk yük kullanıcıya GÖRÜNÜR Türkçe koruma ekranı üretir', async () => {
    await bootFresh({ ready: true, prepare: () => window.localStorage.setItem(KEY, '{bozuk') });
    render(
      <MemoryRouter initialEntries={[PAGE_PATH]}>
        <App />
      </MemoryRouter>,
    );
    const text = document.body.textContent ?? '';
    expect(text, 'bozuk yük kullanıcıya görünmüyor').toMatch(/okunam|korumada|düzenleme kapalı/i);
    expect(
      screen.queryByRole('button', { name: /İddia kararını kaydet/i }),
      'engelli katmanda kaydetme eylemi hâlâ sunuluyor',
    ).toBeNull();
  });

  it('E8. YAPISAL geçerli ama İŞ KURALINA aykırı dış kayıt bozuk sayılmaz; ihlal GÖRÜNÜR olur', async () => {
    const smuggled = baseOverlay();
    // Kanıtsız, gerekçesiz, incelemesiz DOĞRULANDI + hedef tipinde doğrulama.
    smuggled[0] = { ...smuggled[0], verificationStatus: VerificationStatus.VERIFIED };
    const targetIdx = smuggled.findIndex((r) => r.id === C_TARGET);
    smuggled[targetIdx] = {
      ...smuggled[targetIdx],
      verificationStatus: VerificationStatus.VERIFIED,
      evidenceRefs: ['SIZAN-KANIT'],
      sourceRefs: ['SIZAN-KAYNAK'],
      owner: OWNER,
      reviewer: REVIEWER,
      approver: APPROVER,
      verificationRationale: 'Dışarıdan yazıldı.',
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
    const violations = schema.strategyClaimViolations!(effectiveOf(store));
    const joined = violations.join(' | ');
    expect(joined, 'kanıtsız/gerekçesiz DOĞRULANDI ihlali görünmüyor').toMatch(
      esc(smuggled[0].id),
    );
    expect(joined, 'HEDEF tipli iddianın doğrulanmış olması ihlal olarak görünmüyor').toMatch(
      esc(C_TARGET),
    );
  });
});
