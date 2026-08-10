import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { render, screen, cleanup, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../app/App';
import {
  FOUNDER_CHECKLISTS,
  FOUNDER_GLOSSARY,
  FOUNDER_TERMS,
} from '../data/founderTerms';
import { FOUNDER_TOPICS, TermDecisionStatus } from '../domain/founder';
import { runModelChecks } from '../services/modelCheckService';

vi.mock('echarts', () => ({
  init: () => ({ setOption() {}, resize() {}, dispose() {}, on() {} }),
  graphic: { clipRectByRect: () => ({}) },
}));

/**
 * W6 — KURUCU–YÖNETİCİ ŞARTLARI MÜZAKERE VE KARAR YAŞAM DÖNGÜSÜ.
 *
 * Statik `src/data/founderTerms.ts` DEĞİŞMEYEN salt-okunur seed/katalogtur ve
 * başlık/konu/pozisyon metni/kaynak/yıl/koşul/soru bağları ile uzman-uyarısı
 * semantiğinin TEK sahibidir. Kullanıcının MÜZAKERE ve KARAR yaşam döngüsü
 * (talep/alt sınır/güncel teklif, ekleme-yalnız teklif turları, kırmızı çizgi
 * değerlendirmesi, kanıt, hukuk ve mali uzman görüşü, sahip/onaylayan, karar
 * durumu ve gerekçeleri) ayrı, tipli ve fail-closed bir kalıcı overlay'de yaşar.
 *
 * Ekran, KPI/filtre/tablo/detay ve model kontrolleri YALNIZ birleşik (effective)
 * yüzeyi okur.
 *
 *  A. Kanon ve overlay — 16 benzersiz kimlik/sıra korunur, overlay katalog
 *     İÇERİĞİNİ localStorage'a kopyalamaz, tohum deterministik ve nötrdür.
 *  B. Kalıcı müzakere — alanlar ve EKLEME-YALNIZ teklif turları kalıcıdır.
 *  C. Yaşam döngüsü ve ATOMİKLİK — yasa dışı geçiş, gerekçesiz ret/yeniden açma
 *     ve eksik önkoşullu mutabakat depo yazma yolunda reddedilir; reddedilen
 *     mutasyon ham bayt ve effective anlık görüntüde HİÇ iz bırakmaz.
 *  D. Arayüz ve canlı projeksiyon — gerçek etiketli form, Türkçe role=alert /
 *     role=status, canlı KPI/tablo/detay, remount kalıcılığı, canlı model kontrolü.
 *  E. Fail-closed açılış — bozuk/uyumsuz yük hazırlığı engeller, ham bayt korunur,
 *     yazma reddedilir, READY tohum fallback'i YOKTUR, koruma ekranı görünür.
 *
 * Henüz var olmayan servis/şema modülleri STATİK import EDİLMEZ; `import.meta.glob`
 * üzerinden aranır ki RED, toplama çökmesi değil OKUNABİLİR sözleşme ihlali olsun.
 */

const KEY = 'arsam.founderTermDecisions.v1';
const LAYER = 'founderTermDecisions';
const PAGE_PATH = '/kurucu-yonetici-sartlari';

const SERVICE_MODULES = import.meta.glob('../services/*.ts');
const SCHEMA_MODULES = import.meta.glob('../schemas/*.ts');
const STORE_PATH = '../services/founderTermDecisionStore.ts';
const SCHEMA_PATH = '../schemas/founderTermDecision.ts';

// ---------------------------------------------------------------------------
// Sözleşme sabitleri
// ---------------------------------------------------------------------------

const TERM_IDS = [
  'ft_role',
  'ft_equity',
  'ft_vesting',
  'ft_budget24',
  'ft_authority',
  'ft_termination',
  'ft_pay',
  'ft_bonus',
  'ft_housing',
  'ft_vehicle',
  'ft_health',
  'ft_leave',
  'ft_dando',
  'ft_no_guarantee',
  'ft_noncompete',
  'ft_exitbonus',
];

/** Overlay kaydının TAM alan kümesi — fazlası sözleşme dışıdır. */
const OVERLAY_FIELDS = [
  'id',
  'requestedValue',
  'minimumValue',
  'currentOffer',
  'minimumSatisfied',
  'offerRounds',
  'redLineState',
  'redLineRationale',
  'evidenceRefs',
  'legalOpinion',
  'financialOpinion',
  'owner',
  'approver',
  'decisionStatus',
  'rejectionRationale',
  'decisionRationale',
  'reopenRationale',
  'provenance',
  'createdAt',
  'updatedAt',
];

const ROUND_FIELDS = ['round', 'offer', 'proposedBy', 'at', 'evidenceRefs', 'note'];
const OPINION_FIELDS = ['status', 'reviewer', 'evidenceRef', 'note'];

/**
 * Katalog İÇERİĞİ — overlay yüküne hiçbir koşulda kopyalanamaz. Kopyalansaydı
 * aynı gerçek iki yerde yaşar, katalog güncellemesi kalıcı kopyayı sessizce
 * yalanlar ve hangisinin doğru olduğu karar verilemez olurdu.
 */
const CATALOG_ONLY_FIELDS = [
  'topic',
  'title',
  'positionText',
  'source',
  'legalOrFinancial',
  'requiresExpert',
  'year',
  'conditional',
  'questionIds',
  'fallback',
  'redLine',
  'glossary',
  'checklists',
];

const RedLineState = {
  NONE: 'NONE',
  ACTIVE: 'ACTIVE',
  BREACHED: 'BREACHED',
  CLEARED: 'CLEARED',
} as const;

const ExpertOpinionStatus = {
  NOT_REQUESTED: 'NOT_REQUESTED',
  REQUESTED: 'REQUESTED',
  RECEIVED: 'RECEIVED',
} as const;

const OfferParty = {
  MANAGER: 'MANAGER',
  INVESTOR: 'INVESTOR',
} as const;

// ---------------------------------------------------------------------------
// Sözleşme tipleri (test tarafı görünümü)
// ---------------------------------------------------------------------------

interface OfferRound {
  round: number;
  offer: string;
  proposedBy: string;
  at: string;
  evidenceRefs: string[];
  note: string | null;
}
interface ExpertOpinion {
  status: string;
  reviewer: string | null;
  evidenceRef: string | null;
  note: string | null;
}
interface OverlayRecord {
  id: string;
  requestedValue: string;
  minimumValue: string;
  currentOffer: string;
  minimumSatisfied: boolean;
  offerRounds: OfferRound[];
  redLineState: string;
  redLineRationale: string | null;
  evidenceRefs: string[];
  legalOpinion: ExpertOpinion;
  financialOpinion: ExpertOpinion;
  owner: string;
  approver: string;
  decisionStatus: string;
  rejectionRationale: string | null;
  decisionRationale: string | null;
  reopenRationale: string | null;
  provenance: string;
  createdAt: string;
  updatedAt: string;
}
interface NewRoundInput {
  offer: string;
  proposedBy: string;
  evidenceRefs: string[];
  note: string | null;
}
interface DecisionInput {
  termId: string;
  requestedValue: string;
  minimumValue: string;
  currentOffer: string;
  minimumSatisfied: boolean;
  /** Mevcut turlar GİRDİYLE değiştirilemez; yalnız YENİ tur eklenebilir. */
  newRound: NewRoundInput | null;
  redLineState: string;
  redLineRationale: string | null;
  evidenceRefs: string[];
  legalOpinion: ExpertOpinion;
  financialOpinion: ExpertOpinion;
  owner: string;
  approver: string;
  decisionStatus: string;
  rejectionRationale: string | null;
  decisionRationale: string | null;
  reopenRationale: string | null;
}
interface EffectiveTerm {
  id: string;
  topic: string;
  title: string;
  positionText: string;
  requestedValue: string;
  minimumValue: string;
  currentOffer: string;
  minimumSatisfied: boolean;
  offerRounds: OfferRound[];
  redLine: boolean;
  redLineState: string;
  redLineRationale: string | null;
  evidenceRefs: string[];
  legalOpinion: ExpertOpinion;
  financialOpinion: ExpertOpinion;
  owner: string;
  approver: string;
  decisionStatus: string;
  rejectionRationale: string | null;
  decisionRationale: string | null;
  reopenRationale: string | null;
  legalOrFinancial: boolean;
  requiresExpert: boolean;
  year: number | null;
  conditional: string | null;
  questionIds: string[];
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
  FOUNDER_TERM_DECISIONS_KEY?: string;
  founderTermDecisionStore?: StoreLike;
  effectiveFounderTerms?: () => EffectiveTerm[];
  useEffectiveFounderTerms?: () => EffectiveTerm[];
}
interface SchemaModule {
  seedFounderTermDecisions?: () => OverlayRecord[];
  founderTermDecisionInputOf?: (term: EffectiveTerm) => DecisionInput;
  founderNegotiationViolations?: (terms: EffectiveTerm[]) => string[];
  FOUNDER_TERM_DECISION_SEED_STAMP?: string;
}

// ---------------------------------------------------------------------------
// Modül erişimi — yokluk okunabilir sözleşme ihlali olarak durur
// ---------------------------------------------------------------------------

let sharedStore: StoreModule | null = null;

async function storeModule(): Promise<StoreModule> {
  const loader = SERVICE_MODULES[STORE_PATH];
  expect(
    typeof loader,
    'src/services/founderTermDecisionStore.ts yok — kurucu şart karar overlay deposu kurulmamış',
  ).toBe('function');
  const mod = (await loader!()) as StoreModule;
  expect(typeof mod.founderTermDecisionStore, 'founderTermDecisionStore dışa açılmalı').toBe(
    'object',
  );
  sharedStore = mod;
  return mod;
}

async function freshStoreModule(): Promise<StoreModule> {
  const loader = SERVICE_MODULES[STORE_PATH];
  expect(
    typeof loader,
    'src/services/founderTermDecisionStore.ts yok — kurucu şart karar overlay deposu kurulmamış',
  ).toBe('function');
  return (await loader!()) as StoreModule;
}

async function schemaModule(): Promise<SchemaModule> {
  const loader = SCHEMA_MODULES[SCHEMA_PATH];
  expect(
    typeof loader,
    'src/schemas/founderTermDecision.ts yok — overlay kayıt şeması kurulmamış',
  ).toBe('function');
  return (await loader!()) as SchemaModule;
}

function api<K extends keyof StoreLike>(s: StoreLike, k: K): NonNullable<StoreLike[K]> {
  expect(typeof s[k], `founderTermDecisionStore.${String(k)} dışa açılmalı`).toBe('function');
  return s[k] as NonNullable<StoreLike[K]>;
}

function effectiveOf(mod: StoreModule): EffectiveTerm[] {
  expect(typeof mod.effectiveFounderTerms, 'effectiveFounderTerms dışa açılmalı').toBe('function');
  return mod.effectiveFounderTerms!();
}

function termOf(mod: StoreModule, id: string): EffectiveTerm {
  const row = effectiveOf(mod).find((t) => t.id === id);
  expect(row, `birleşik listede şart bulunamadı: ${id}`).toBeTruthy();
  return row as EffectiveTerm;
}

async function inputOf(term: EffectiveTerm): Promise<DecisionInput> {
  const schema = await schemaModule();
  expect(
    typeof schema.founderTermDecisionInputOf,
    'founderTermDecisionInputOf dışa açılmalı',
  ).toBe('function');
  return schema.founderTermDecisionInputOf!(term);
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
async function expectAtomicRejection(
  mod: StoreModule,
  input: DecisionInput,
  why: string,
): Promise<string> {
  const rawBefore = window.localStorage.getItem(KEY);
  const effBefore = JSON.stringify(effectiveOf(mod));
  const issues = expectRejected(() => api(mod.founderTermDecisionStore!, 'decide')(input), why);
  expect(window.localStorage.getItem(KEY), `${why} — ham localStorage değişti`).toBe(rawBefore);
  expect(JSON.stringify(effectiveOf(mod)), `${why} — effective anlık görüntü değişti`).toBe(
    effBefore,
  );
  return issues;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

async function renderFounderPage() {
  const view = renderAt(PAGE_PATH);
  const h1 = await within(view.container).findByRole('heading', { level: 1 });
  expect(h1.textContent ?? '', 'Kurucu–Yönetici Şartları sayfası açılmıyor').toMatch(
    /Kurucu–Yönetici Şartları/i,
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

/** Temizlik ASSERTION İÇERMEZ: modüller yokken (RED) sessizce atlanır. */
async function resetSharedOverlay(): Promise<void> {
  const seedLoader = SCHEMA_MODULES[SCHEMA_PATH];
  const store = sharedStore?.founderTermDecisionStore;
  if (!seedLoader || !store?.reset) return;
  const schema = (await seedLoader()) as SchemaModule;
  if (!schema.seedFounderTermDecisions) return;
  mutate(() => store.reset!(schema.seedFounderTermDecisions!()));
}

// ---------------------------------------------------------------------------
// Tam mutabakat girdisi kurucuları
// ---------------------------------------------------------------------------

const RECEIVED_LEGAL: ExpertOpinion = {
  status: ExpertOpinionStatus.RECEIVED,
  reviewer: 'Av. A. Yılmaz (bağımsız hukuk müşaviri)',
  evidenceRef: 'HUKUK-GORUS-2026-11',
  note: 'Madde TBK ve TTK açısından incelendi.',
};
const RECEIVED_FINANCIAL: ExpertOpinion = {
  status: ExpertOpinionStatus.RECEIVED,
  reviewer: 'SMMM B. Demir (bağımsız mali müşavir)',
  evidenceRef: 'MALI-GORUS-2026-11',
  note: 'Vergi ve SGK etkisi hesaplandı.',
};

/**
 * Mutabakata HAZIR girdi: yalnız yeni tur eklenmiş, alt sınır teyitli, kırmızı
 * çizgisiz, çift uzman görüşlü, sahip/onaylayan ve gerekçe dolu.
 */
function agreeInput(base: DecisionInput, offer: string): DecisionInput {
  return {
    ...base,
    requestedValue: base.requestedValue || 'Talep pozisyonu',
    minimumValue: base.minimumValue || 'Alt sınır pozisyonu',
    currentOffer: offer,
    minimumSatisfied: true,
    newRound: {
      offer,
      proposedBy: OfferParty.INVESTOR,
      evidenceRefs: ['TUR-KANIT-1'],
      note: 'Karşı teklif kabul edildi.',
    },
    redLineState: RedLineState.NONE,
    redLineRationale: null,
    evidenceRefs: ['SHA-TASLAK-2026-11', 'YK-KARAR-2026-44'],
    legalOpinion: { ...RECEIVED_LEGAL },
    financialOpinion: { ...RECEIVED_FINANCIAL },
    owner: 'Yönetici',
    approver: 'Patron / Yatırımcı',
    decisionStatus: TermDecisionStatus.AGREED,
    rejectionRationale: null,
    decisionRationale: 'Taraflar son teklif üzerinde mutabık kaldı; kanıtlar arşivlendi.',
    reopenRationale: null,
  };
}

/** OPEN_QUESTION → PROPOSED → NEGOTIATING → AGREED yasal zinciri. */
async function agreeFully(mod: StoreModule, termId: string, offer: string): Promise<void> {
  const store = mod.founderTermDecisionStore!;
  const base = await inputOf(termOf(mod, termId));
  mutate(() =>
    api(store, 'decide')({ ...base, decisionStatus: TermDecisionStatus.PROPOSED }),
  );
  const proposed = await inputOf(termOf(mod, termId));
  mutate(() =>
    api(store, 'decide')({ ...proposed, decisionStatus: TermDecisionStatus.NEGOTIATING }),
  );
  const negotiating = await inputOf(termOf(mod, termId));
  mutate(() => api(store, 'decide')(agreeInput(negotiating, offer)));
}

// ---------------------------------------------------------------------------
// W6-A · Kanon ve overlay
// ---------------------------------------------------------------------------

describe('W6-A. Kanon ve overlay — katalog salt-okunur, overlay yalnız müzakere taşır', () => {
  afterEach(async () => {
    cleanup();
    await resetSharedOverlay();
  });

  it('A1. FOUNDER_TERMS kanonu: 16 benzersiz kimlik, sıra ve konu kümesi değişmez', async () => {
    expect(FOUNDER_TERMS.length, 'katalog 16 şart maddesi taşımalı').toBe(16);
    expect(FOUNDER_TERMS.map((t) => t.id)).toEqual(TERM_IDS);
    expect(new Set(FOUNDER_TERMS.map((t) => t.id)).size).toBe(16);
    expect(FOUNDER_TERMS.map((t) => t.topic)).toEqual([...FOUNDER_TOPICS]);
    expect(
      FOUNDER_TERMS.every((t) => t.legalOrFinancial && t.requiresExpert),
      'uzman-uyarısı gerçeği katalogda korunmalı',
    ).toBe(true);

    const mod = await storeModule();
    expect(
      mod.FOUNDER_TERM_DECISIONS_KEY,
      'depolama anahtarı sözleşmesi (arsam.founderTermDecisions.v1) dışa açılmalı',
    ).toBe(KEY);

    const effective = effectiveOf(mod);
    expect(effective.map((t) => t.id), 'effective liste katalog sırasını izlemeli').toEqual(
      TERM_IDS,
    );
  });

  it('A2. overlay yükü İKİNCİ KAYNAK yaratmaz: katalog içeriği localStorage’a kopyalanmaz', async () => {
    await storeModule();
    const raw = window.localStorage.getItem(KEY);
    expect(raw, 'overlay tohumu kalıcı katmana yazılmalı').not.toBeNull();

    const parsed = JSON.parse(raw as string) as Array<Record<string, unknown>>;
    expect(parsed.length, 'overlay 16 şartın tamamı için tohumlanmalı').toBe(16);
    expect(parsed.map((r) => r.id)).toEqual(TERM_IDS);

    for (const rec of parsed) {
      for (const banned of CATALOG_ONLY_FIELDS) {
        expect(
          banned in rec,
          `katalog içeriği overlay yüküne kopyalanmış: ${String(rec.id)}.${banned}`,
        ).toBe(false);
      }
      expect(
        Object.keys(rec).sort(),
        `sözleşme dışı overlay alan kümesi: ${String(rec.id)}`,
      ).toEqual([...OVERLAY_FIELDS].sort());
      for (const r of rec.offerRounds as Array<Record<string, unknown>>) {
        expect(Object.keys(r).sort()).toEqual([...ROUND_FIELDS].sort());
      }
      for (const o of [rec.legalOpinion, rec.financialOpinion] as Array<Record<string, unknown>>) {
        expect(Object.keys(o).sort()).toEqual([...OPINION_FIELDS].sort());
      }
    }

    // Katalog metni (başlık/pozisyon/sözlük) hiçbir biçimde yüke sızmamalı.
    expect(raw as string).not.toContain(FOUNDER_TERMS[0].title);
    expect(raw as string).not.toContain(FOUNDER_GLOSSARY[0].text);
    expect(raw as string).not.toContain(FOUNDER_CHECKLISTS.redlines.items[0]);
  });

  it('A3. tohum DETERMİNİSTİK ve NÖTR: effective projeksiyon statik sayfayla aynı anlamı taşır', async () => {
    const mod = await storeModule();
    const schema = await schemaModule();
    expect(
      typeof schema.seedFounderTermDecisions,
      'seedFounderTermDecisions dışa açılmalı',
    ).toBe('function');

    // Sabit zaman damgası: aynı tohum iki kez üretildiğinde bayt eşdeğerdir.
    expect(JSON.stringify(schema.seedFounderTermDecisions!())).toBe(
      JSON.stringify(schema.seedFounderTermDecisions!()),
    );

    const effective = effectiveOf(mod);
    for (const [i, t] of FOUNDER_TERMS.entries()) {
      const e = effective[i];
      expect(e.id).toBe(t.id);
      // Katalog sahipliğindeki alanlar AYNEN taşınır.
      expect(e.topic).toBe(t.topic);
      expect(e.title).toBe(t.title);
      expect(e.positionText).toBe(t.positionText);
      expect(e.year).toBe(t.year);
      expect(e.conditional).toBe(t.conditional);
      expect(e.questionIds).toEqual(t.questionIds);
      expect(e.legalOrFinancial).toBe(t.legalOrFinancial);
      expect(e.requiresExpert).toBe(t.requiresExpert);
      // Müzakere alanları tohumda katalogla SEMANTİK olarak aynıdır.
      expect(e.requestedValue, `${t.id}: talep tohumu`).toBe(t.requestedValue);
      expect(e.minimumValue, `${t.id}: alt sınır tohumu`).toBe(t.fallback ?? '');
      expect(e.redLine, `${t.id}: kırmızı çizgi tohumu`).toBe(t.redLine);
      expect(e.owner).toBe(t.owner);
      expect(e.approver).toBe(t.approver);
      expect(e.decisionStatus).toBe(t.decisionStatus);
      expect(e.evidenceRefs).toEqual(t.evidenceRef ? [t.evidenceRef] : []);
      // Nötr başlangıç: teklif turu yok, alt sınır teyidi yok, uzman görüşü talep edilmemiş.
      expect(e.offerRounds).toEqual([]);
      expect(e.currentOffer).toBe('');
      expect(e.minimumSatisfied).toBe(false);
      expect(e.legalOpinion.status).toBe(ExpertOpinionStatus.NOT_REQUESTED);
      expect(e.financialOpinion.status).toBe(ExpertOpinionStatus.NOT_REQUESTED);
      expect(e.decisionProvenance).toBe('SEED');
    }
  });
});

// ---------------------------------------------------------------------------
// W6-B · Kalıcı müzakere ve EKLEME-YALNIZ teklif turları
// ---------------------------------------------------------------------------

describe('W6-B. Kalıcı müzakere — alanlar ve ekleme-yalnız teklif geçmişi', () => {
  afterEach(async () => {
    cleanup();
    await resetSharedOverlay();
  });

  it('B1. talep/alt sınır/güncel teklif, kanıt, kırmızı çizgi, uzman görüşleri, sahip/onaylayan ve durum kalıcıdır', async () => {
    const mod = await storeModule();
    const store = mod.founderTermDecisionStore!;
    const base = await inputOf(termOf(mod, 'ft_equity'));

    mutate(() =>
      api(store, 'decide')({
        ...base,
        requestedValue: 'Fully-diluted %22 (havuz sonrası sabit)',
        minimumValue: 'Fully-diluted %16 + exit bonusu',
        currentOffer: 'Fully-diluted %18',
        minimumSatisfied: true,
        newRound: {
          offer: 'Fully-diluted %18',
          proposedBy: OfferParty.INVESTOR,
          evidenceRefs: ['TERM-SHEET-v3'],
          note: 'Yatırımcı ilk karşı teklifi.',
        },
        evidenceRefs: ['CAP-TABLE-2026-08', 'TERM-SHEET-v3'],
        legalOpinion: { ...RECEIVED_LEGAL },
        financialOpinion: {
          status: ExpertOpinionStatus.REQUESTED,
          reviewer: 'SMMM B. Demir',
          evidenceRef: null,
          note: 'Değerleme etkisi bekleniyor.',
        },
        owner: 'Yönetici',
        approver: 'Patron / Yatırımcı',
        decisionStatus: TermDecisionStatus.PROPOSED,
      }),
    );

    const saved = api(store, 'get')('ft_equity');
    expect(saved, 'karar kaydı bulunamadı').toBeTruthy();
    expect(saved!.provenance, 'kullanıcı kararı USER kaynaklı işaretlenmeli').toBe('USER');
    expect(saved!.requestedValue).toBe('Fully-diluted %22 (havuz sonrası sabit)');
    expect(saved!.minimumValue).toBe('Fully-diluted %16 + exit bonusu');
    expect(saved!.currentOffer).toBe('Fully-diluted %18');
    expect(saved!.minimumSatisfied).toBe(true);
    expect(saved!.offerRounds.length).toBe(1);
    expect(saved!.offerRounds[0].round).toBe(1);
    expect(saved!.offerRounds[0].evidenceRefs).toEqual(['TERM-SHEET-v3']);
    expect(saved!.legalOpinion.status).toBe(ExpertOpinionStatus.RECEIVED);
    expect(saved!.financialOpinion.status).toBe(ExpertOpinionStatus.REQUESTED);
    expect(saved!.decisionStatus).toBe(TermDecisionStatus.PROPOSED);

    // Birleşik liste kullanıcı kararını YANSITIR; katalog dizisi değişmez.
    const eff = termOf(mod, 'ft_equity');
    expect(eff.currentOffer).toBe('Fully-diluted %18');
    expect(eff.decisionStatus).toBe(TermDecisionStatus.PROPOSED);
    expect(eff.decisionProvenance).toBe('USER');
    expect(eff.title, 'katalog başlığı overlay ile değişmemeli').toBe(FOUNDER_TERMS[1].title);
    expect(
      FOUNDER_TERMS[1].decisionStatus,
      'salt-okunur katalog kullanıcı kararından etkilenmemeli',
    ).toBe(TermDecisionStatus.OPEN_QUESTION);
    expect(FOUNDER_TERMS[1].requestedValue).toBe('Fully-diluted %20 (açılış %25, alt sınır %15)');

    expect(window.localStorage.getItem(KEY) ?? '').toContain('TERM-SHEET-v3');
  });

  it('B2. çoklu ardışık teklif turu: numaralandırma önceki en büyük + 1 olarak ilerler', async () => {
    const mod = await storeModule();
    const store = mod.founderTermDecisionStore!;

    const offers = ['Aylık brüt 420.000 ₺', 'Aylık brüt 455.000 ₺', 'Aylık brüt 480.000 ₺'];
    for (const [i, offer] of offers.entries()) {
      const cur = await inputOf(termOf(mod, 'ft_pay'));
      mutate(() =>
        api(store, 'decide')({
          ...cur,
          currentOffer: offer,
          newRound: {
            offer,
            proposedBy: i % 2 === 0 ? OfferParty.INVESTOR : OfferParty.MANAGER,
            evidenceRefs: [`UCRET-TEKLIF-${i + 1}`],
            note: null,
          },
        }),
      );
    }

    const saved = api(store, 'get')('ft_pay')!;
    expect(saved.offerRounds.map((r) => r.round)).toEqual([1, 2, 3]);
    expect(saved.offerRounds.map((r) => r.offer)).toEqual(offers);
    expect(saved.offerRounds.map((r) => r.proposedBy)).toEqual([
      OfferParty.INVESTOR,
      OfferParty.MANAGER,
      OfferParty.INVESTOR,
    ]);
    for (const r of saved.offerRounds) {
      expect(typeof r.at, 'her tur zaman damgası taşımalı').toBe('string');
      expect(r.at.length).toBeGreaterThan(10);
    }
  });

  it('B3. mevcut turlar EKLEME-YALNIZ: girdiyle silinemez, yeniden numaralandırılamaz, değiştirilemez', async () => {
    const mod = await storeModule();
    const store = mod.founderTermDecisionStore!;

    for (const offer of ['İlk teklif', 'İkinci teklif']) {
      const cur = await inputOf(termOf(mod, 'ft_vesting'));
      mutate(() =>
        api(store, 'decide')({
          ...cur,
          currentOffer: offer,
          newRound: { offer, proposedBy: OfferParty.MANAGER, evidenceRefs: [], note: null },
        }),
      );
    }
    const before = JSON.stringify(api(store, 'get')('ft_vesting')!.offerRounds);
    expect(JSON.parse(before).length).toBe(2);

    // 1) Girdi yüzeyi mevcut turları HİÇ taşımaz: yalnız yeni tur eklenebilir.
    const input = await inputOf(termOf(mod, 'ft_vesting'));
    expect(
      'offerRounds' in (input as unknown as Record<string, unknown>),
      'karar girdisi mevcut teklif turlarını taşımamalı — düzenlenebilir olurdu',
    ).toBe(false);
    expect(input.newRound, 'yeni tur alanı varsayılan olarak boş olmalı').toBeNull();

    // 2) Yeni tur eklemeyen bir kayıt geçmişi AYNEN korur.
    mutate(() => api(store, 'decide')({ ...input, currentOffer: 'İkinci teklif' }));
    expect(
      JSON.stringify(api(store, 'get')('ft_vesting')!.offerRounds),
      'tur eklemeyen kayıt geçmişi değiştirdi',
    ).toBe(before);

    // 3) Dönen kaydın tur dizisini değiştirmek kalıcı geçmişi bozmaz.
    const returned = api(store, 'get')('ft_vesting')!;
    returned.offerRounds.splice(0, 1);
    returned.offerRounds.push({
      round: 99,
      offer: 'SAHTE TUR',
      proposedBy: OfferParty.MANAGER,
      at: '2026-08-10T00:00:00.000Z',
      evidenceRefs: [],
      note: null,
    });
    expect(
      JSON.stringify(api(store, 'get')('ft_vesting')!.offerRounds),
      'dönen kayıt üzerinden geçmiş yeniden yazılabildi',
    ).toBe(before);
    expect(window.localStorage.getItem(KEY) ?? '').not.toContain('SAHTE TUR');
  });
});

// ---------------------------------------------------------------------------
// W6-C · Yaşam döngüsü, atomiklik ve kırmızı çizgi
// ---------------------------------------------------------------------------

describe('W6-C. Yaşam döngüsü ve ATOMİKLİK — kural depo yazma yolunda zorunlu', () => {
  afterEach(async () => {
    cleanup();
    await resetSharedOverlay();
  });

  it('C1. yasa dışı durum geçişi reddedilir; ham depo ve effective anlık görüntü değişmez', async () => {
    const mod = await storeModule();
    const base = await inputOf(termOf(mod, 'ft_role')); // OPEN_QUESTION

    for (const target of [
      TermDecisionStatus.NEGOTIATING,
      TermDecisionStatus.AGREED,
      TermDecisionStatus.REJECTED,
    ]) {
      const issues = await expectAtomicRejection(
        mod,
        { ...base, decisionStatus: target },
        `OPEN_QUESTION → ${target} yasa dışı geçişi kabul edildi`,
      );
      expect(issues).toMatch(/geçersiz geçiş|geçiş/i);
    }

    // PROPOSED → AGREED atlaması da yasa dışıdır (NEGOTIATING atlanamaz).
    mutate(() =>
      api(mod.founderTermDecisionStore!, 'decide')({
        ...base,
        decisionStatus: TermDecisionStatus.PROPOSED,
      }),
    );
    const proposed = await inputOf(termOf(mod, 'ft_role'));
    const jump = await expectAtomicRejection(
      mod,
      agreeInput(proposed, 'Doğrudan mutabakat'),
      'PROPOSED → AGREED atlaması kabul edildi',
    );
    expect(jump).toMatch(/geçersiz geçiş|geçiş/i);
  });

  it('C2. REJECTED gerekçesiz reddedilir; gerekçeyle kalıcı ve görünür olur', async () => {
    const mod = await storeModule();
    const store = mod.founderTermDecisionStore!;
    const base = await inputOf(termOf(mod, 'ft_housing'));

    mutate(() =>
      api(store, 'decide')({ ...base, decisionStatus: TermDecisionStatus.PROPOSED }),
    );
    const proposed = await inputOf(termOf(mod, 'ft_housing'));

    const issues = await expectAtomicRejection(
      mod,
      { ...proposed, decisionStatus: TermDecisionStatus.REJECTED, rejectionRationale: '   ' },
      'gerekçesiz ret kabul edildi',
    );
    expect(issues).toMatch(/Ret gerekçesi/i);

    mutate(() =>
      api(store, 'decide')({
        ...proposed,
        decisionStatus: TermDecisionStatus.REJECTED,
        rejectionRationale: 'Konut ödeneği 2027 gelir eşiğine bağlı; bu turda reddedildi.',
      }),
    );
    const eff = termOf(mod, 'ft_housing');
    expect(eff.decisionStatus).toBe(TermDecisionStatus.REJECTED);
    expect(eff.rejectionRationale).toMatch(/2027 gelir eşiğine bağlı/);
  });

  it('C3. AGREED, her eksik önkoşul için AYRI AYRI ve atomik olarak reddedilir', async () => {
    const mod = await storeModule();
    const store = mod.founderTermDecisionStore!;
    const base = await inputOf(termOf(mod, 'ft_leave'));
    mutate(() => api(store, 'decide')({ ...base, decisionStatus: TermDecisionStatus.PROPOSED }));
    const p = await inputOf(termOf(mod, 'ft_leave'));
    mutate(() => api(store, 'decide')({ ...p, decisionStatus: TermDecisionStatus.NEGOTIATING }));
    const ok = agreeInput(await inputOf(termOf(mod, 'ft_leave')), '28 iş günü izin');

    // (a) hiç teklif turu yok
    expect(
      await expectAtomicRejection(
        mod,
        { ...ok, newRound: null },
        'teklif turu olmadan mutabakat kabul edildi',
      ),
    ).toMatch(/teklif turu/i);

    // (b) güncel teklif son turla uyuşmuyor
    expect(
      await expectAtomicRejection(
        mod,
        { ...ok, currentOffer: '30 iş günü izin' },
        'güncel teklif son turdan farklıyken mutabakat kabul edildi',
      ),
    ).toMatch(/son teklif turuyla/i);

    // (c) alt sınır teyidi yok
    expect(
      await expectAtomicRejection(
        mod,
        { ...ok, minimumSatisfied: false },
        'alt sınır teyidi olmadan mutabakat kabul edildi',
      ),
    ).toMatch(/Alt sınır teyidi/i);

    // (d) kırmızı çizgi ihlali
    expect(
      await expectAtomicRejection(
        mod,
        {
          ...ok,
          redLineState: RedLineState.BREACHED,
          redLineRationale: 'Karşı taraf şahsi kefalet talep etti.',
        },
        'kırmızı çizgi ihlaliyle mutabakat kabul edildi',
      ),
    ).toMatch(/Kırmızı çizgi/i);

    // (e) hiç kanıt referansı yok (genel de, turda da)
    expect(
      await expectAtomicRejection(
        mod,
        {
          ...ok,
          evidenceRefs: [],
          newRound: { ...(ok.newRound as NewRoundInput), evidenceRefs: [] },
        },
        'kanıtsız mutabakat kabul edildi',
      ),
    ).toMatch(/Kanıt referansı/i);

    // (f) hukuk görüşü eksik
    for (const bad of [
      { status: ExpertOpinionStatus.REQUESTED, reviewer: 'Av. A.', evidenceRef: 'X', note: null },
      { status: ExpertOpinionStatus.RECEIVED, reviewer: null, evidenceRef: 'X', note: null },
      { status: ExpertOpinionStatus.RECEIVED, reviewer: 'Av. A.', evidenceRef: null, note: null },
    ]) {
      expect(
        await expectAtomicRejection(
          mod,
          { ...ok, legalOpinion: bad },
          'eksik hukuk görüşüyle mutabakat kabul edildi',
        ),
      ).toMatch(/Hukuk görüşü/i);
    }

    // (g) mali görüş eksik
    expect(
      await expectAtomicRejection(
        mod,
        {
          ...ok,
          financialOpinion: {
            status: ExpertOpinionStatus.NOT_REQUESTED,
            reviewer: null,
            evidenceRef: null,
            note: null,
          },
        },
        'mali görüş olmadan mutabakat kabul edildi',
      ),
    ).toMatch(/Mali görüş/i);

    // (h) sahip / onaylayan eksik
    expect(
      await expectAtomicRejection(mod, { ...ok, owner: '  ' }, 'sahipsiz mutabakat kabul edildi'),
    ).toMatch(/Sahip/i);
    expect(
      await expectAtomicRejection(
        mod,
        { ...ok, approver: '' },
        'onaylayansız mutabakat kabul edildi',
      ),
    ).toMatch(/Onaylayan/i);

    // (i) karar gerekçesi eksik
    expect(
      await expectAtomicRejection(
        mod,
        { ...ok, decisionRationale: '   ' },
        'gerekçesiz mutabakat kabul edildi',
      ),
    ).toMatch(/Karar gerekçesi/i);
  });

  it('C4. tam kanıtlı, alt sınır teyitli, çift uzman görüşlü mutabakat KABUL edilir ve kalıcı olur', async () => {
    const mod = await storeModule();
    await agreeFully(mod, 'ft_dando', 'D&O poliçesi kuruluşla birlikte, limit 10.000.000 ₺');

    const eff = termOf(mod, 'ft_dando');
    expect(eff.decisionStatus, 'kurallara uyan mutabakat reddedildi').toBe(
      TermDecisionStatus.AGREED,
    );
    expect(eff.currentOffer).toBe('D&O poliçesi kuruluşla birlikte, limit 10.000.000 ₺');
    expect(eff.offerRounds.length).toBeGreaterThanOrEqual(1);
    expect(eff.offerRounds[eff.offerRounds.length - 1].offer).toBe(eff.currentOffer);
    expect(eff.minimumSatisfied).toBe(true);
    expect(eff.legalOpinion.status).toBe(ExpertOpinionStatus.RECEIVED);
    expect(eff.financialOpinion.status).toBe(ExpertOpinionStatus.RECEIVED);
    expect(eff.decisionRationale).toBeTruthy();

    const raw = window.localStorage.getItem(KEY) ?? '';
    expect(raw).toContain('HUKUK-GORUS-2026-11');
    expect(raw).toContain('MALI-GORUS-2026-11');
  });

  it('C5. REJECTED/AGREED yeniden açma gerekçesiz reddedilir; gerekçeyle yasal geçişi izler', async () => {
    const mod = await storeModule();
    const store = mod.founderTermDecisionStore!;

    // REJECTED → PROPOSED
    const b = await inputOf(termOf(mod, 'ft_vehicle'));
    mutate(() => api(store, 'decide')({ ...b, decisionStatus: TermDecisionStatus.PROPOSED }));
    const p = await inputOf(termOf(mod, 'ft_vehicle'));
    mutate(() =>
      api(store, 'decide')({
        ...p,
        decisionStatus: TermDecisionStatus.REJECTED,
        rejectionRationale: 'Segment talebi bu bütçede karşılanamıyor.',
      }),
    );
    const rejected = await inputOf(termOf(mod, 'ft_vehicle'));
    expect(
      await expectAtomicRejection(
        mod,
        { ...rejected, decisionStatus: TermDecisionStatus.PROPOSED, reopenRationale: null },
        'reddedilmiş şart gerekçesiz yeniden açıldı',
      ),
    ).toMatch(/Yeniden açma gerekçesi/i);

    mutate(() =>
      api(store, 'decide')({
        ...rejected,
        decisionStatus: TermDecisionStatus.PROPOSED,
        reopenRationale: 'Yeni bütçe onayı sonrası madde yeniden müzakereye açıldı.',
      }),
    );
    expect(termOf(mod, 'ft_vehicle').decisionStatus).toBe(TermDecisionStatus.PROPOSED);

    // AGREED → NEGOTIATING
    await agreeFully(mod, 'ft_health', 'Kurucu + eş + çocuk kapsamı');
    const agreed = await inputOf(termOf(mod, 'ft_health'));
    expect(
      await expectAtomicRejection(
        mod,
        { ...agreed, decisionStatus: TermDecisionStatus.NEGOTIATING, reopenRationale: '  ' },
        'mutabık şart gerekçesiz yeniden müzakereye alındı',
      ),
    ).toMatch(/Yeniden açma gerekçesi/i);

    mutate(() =>
      api(store, 'decide')({
        ...agreed,
        decisionStatus: TermDecisionStatus.NEGOTIATING,
        reopenRationale: 'Sigorta şirketi kapsamı daralttı; madde yeniden açıldı.',
      }),
    );
    const reopened = termOf(mod, 'ft_health');
    expect(reopened.decisionStatus).toBe(TermDecisionStatus.NEGOTIATING);
    expect(reopened.reopenRationale).toMatch(/kapsamı daralttı/);
    expect(reopened.offerRounds.length, 'yeniden açma teklif geçmişini silmemeli').toBeGreaterThan(
      0,
    );
  });

  it('C6. kırmızı çizgi sessizce kaldırılamaz; ihlal asla mutabık olamaz, kapatma gerekçe+kanıt ister', async () => {
    const mod = await storeModule();
    const store = mod.founderTermDecisionStore!;

    const seeded = termOf(mod, 'ft_no_guarantee');
    expect(seeded.redLineState, 'kırmızı çizgili madde AKTİF tohumlanmalı').toBe(
      RedLineState.ACTIVE,
    );
    expect(seeded.redLine).toBe(true);

    const base = await inputOf(seeded);

    // (a) AKTİF → YOK: sessiz kaldırma yasaktır.
    expect(
      await expectAtomicRejection(
        mod,
        { ...base, redLineState: RedLineState.NONE },
        'aktif kırmızı çizgi sessizce kaldırıldı',
      ),
    ).toMatch(/Kırmızı çizgi/i);

    // (b) AKTİF → KAPATILDI gerekçesiz/kanıtsız reddedilir.
    expect(
      await expectAtomicRejection(
        mod,
        { ...base, redLineState: RedLineState.CLEARED, redLineRationale: null, evidenceRefs: [] },
        'kırmızı çizgi gerekçesiz/kanıtsız kapatıldı',
      ),
    ).toMatch(/Kırmızı çizgi/i);

    // (c) İHLAL durumunda mutabakat ASLA mümkün değildir.
    mutate(() =>
      api(store, 'decide')({
        ...base,
        redLineState: RedLineState.BREACHED,
        redLineRationale: 'Karşı taraf banka kredisine şahsi kefalet talep etti.',
        evidenceRefs: ['KREDI-SOZLESME-TASLAK'],
        decisionStatus: TermDecisionStatus.NEGOTIATING,
      }),
    );
    const breached = await inputOf(termOf(mod, 'ft_no_guarantee'));
    expect(
      await expectAtomicRejection(
        mod,
        {
          ...agreeInput(breached, 'Sınırlı kefalet'),
          redLineState: RedLineState.BREACHED,
          redLineRationale: 'Karşı taraf banka kredisine şahsi kefalet talep etti.',
        },
        'kırmızı çizgi ihlali mutabık sayıldı',
      ),
    ).toMatch(/Kırmızı çizgi/i);

    // (d) Gerekçe ve kanıtla KAPATILDI kabul edilir; gerekçe korunur, rozet düşmez.
    mutate(() =>
      api(store, 'decide')({
        ...breached,
        redLineState: RedLineState.CLEARED,
        redLineRationale: 'Kefalet talebi geri çekildi; D&O + tazmin taahhüdü yazıldı.',
        evidenceRefs: ['KEFALET-GERI-CEKME-YAZI', 'DANDO-POLICE'],
      }),
    );
    const cleared = termOf(mod, 'ft_no_guarantee');
    expect(cleared.redLineState).toBe(RedLineState.CLEARED);
    expect(cleared.redLineRationale).toMatch(/geri çekildi/);
    expect(cleared.redLine, 'madde kırmızı çizgi konusu olmayı sürdürür').toBe(true);
  });

  it('C7. KAPATILMIŞ kırmızı çizginin SON kanıtı aynı-durum güncellemesiyle silinemez', async () => {
    const mod = await storeModule();
    const store = mod.founderTermDecisionStore!;

    /**
     * Kanonik kırmızı çizgi maddesi, HİÇ teklif turu yokken kapatılır: böylece
     * kapatmayı ayakta tutan TEK kalıcı kanıt genel kanıt listesindedir. Kural
     * yalnız GEÇİŞ anında ölçülseydi, sonraki bir "aynı durum" veri güncellemesi
     * o son kanıtı sessizce silebilir ve "kanıtla kapatıldı" iddiası dayanaksız
     * kalırdı — rozet yeşil, dayanağı yok.
     */
    const seeded = termOf(mod, 'ft_no_guarantee');
    expect(seeded.redLineState, 'vaka kurulumu: madde AKTİF tohumlanmalı').toBe(
      RedLineState.ACTIVE,
    );
    expect(seeded.offerRounds, 'vaka kurulumu: turda kanıt bulunmamalı').toEqual([]);

    const base = await inputOf(seeded);
    mutate(() =>
      api(store, 'decide')({
        ...base,
        redLineState: RedLineState.CLEARED,
        redLineRationale: 'Kefalet talebi yazılı olarak geri çekildi.',
        evidenceRefs: ['KEFALET-GERI-CEKME-YAZI'],
      }),
    );

    const cleared = termOf(mod, 'ft_no_guarantee');
    expect(cleared.redLineState).toBe(RedLineState.CLEARED);
    expect(cleared.evidenceRefs, 'kapatma tek kalıcı kanıta dayanmalı').toEqual([
      'KEFALET-GERI-CEKME-YAZI',
    ]);
    expect(cleared.offerRounds, 'turda yedek kanıt bulunmamalı').toEqual([]);

    // AYNI DURUM (CLEARED → CLEARED) veri güncellemesi son kanıtı kaldıramaz.
    const after = await inputOf(termOf(mod, 'ft_no_guarantee'));
    const issues = await expectAtomicRejection(
      mod,
      { ...after, evidenceRefs: [], newRound: null },
      'kapatılmış kırmızı çizginin SON kanıtı aynı-durum güncellemesiyle silindi',
    );
    expect(issues, 'ret Türkçe ve ALAN BAZLI olmalı').toMatch(/Kırmızı çizgi kanıtı/i);

    // Kanıt, gerekçe ve kapatma durumu olduğu gibi durur.
    const still = termOf(mod, 'ft_no_guarantee');
    expect(still.evidenceRefs).toEqual(['KEFALET-GERI-CEKME-YAZI']);
    expect(still.redLineState).toBe(RedLineState.CLEARED);
    expect(still.redLineRationale).toMatch(/geri çekildi/);
  });
});

// ---------------------------------------------------------------------------
// W6-D · Arayüz, canlı projeksiyon ve model kontrolü
// ---------------------------------------------------------------------------

describe('W6-D. Sayfa — gerçek form, canlı KPI/tablo/detay, canlı model kontrolü', () => {
  afterEach(async () => {
    cleanup();
    await resetSharedOverlay();
  });

  it('D1. müzakere yönetim formu gerçek etiketli ve klavye erişilebilir alanlar taşır', async () => {
    const user = userEvent.setup();
    await renderFounderPage();

    expect(
      await screen.findByRole('heading', { level: 2, name: /Şart müzakere yönetimi/i }),
      'sayfada müzakere yönetimi bölümü yok',
    ).toBeTruthy();

    const term = screen.getByLabelText<HTMLSelectElement>(/^Şart maddesi$/);
    expect(term.tagName).toBe('SELECT');
    // Yer tutucu + 16 kanonik madde.
    expect(term.querySelectorAll('option').length).toBe(17);

    await user.selectOptions(term, 'ft_role');

    for (const [label, tag] of [
      ['Talep edilen pozisyon', 'INPUT'],
      ['Alt sınır (minimum)', 'INPUT'],
      ['Güncel teklif', 'INPUT'],
      ['Yeni teklif turu — teklif', 'INPUT'],
      ['Yeni teklif turu — öneren taraf', 'SELECT'],
      ['Yeni teklif turu — kanıt referansları', 'TEXTAREA'],
      ['Kırmızı çizgi durumu', 'SELECT'],
      ['Kırmızı çizgi gerekçesi', 'TEXTAREA'],
      ['Genel kanıt referansları', 'TEXTAREA'],
      ['Hukuk görüşü durumu', 'SELECT'],
      ['Hukuk görüşü uzmanı', 'INPUT'],
      ['Hukuk görüşü kanıt referansı', 'INPUT'],
      ['Mali görüş durumu', 'SELECT'],
      ['Mali görüş uzmanı', 'INPUT'],
      ['Mali görüş kanıt referansı', 'INPUT'],
      ['Sahip', 'INPUT'],
      ['Onaylayan', 'INPUT'],
      ['Karar durumu', 'SELECT'],
      ['Ret gerekçesi', 'TEXTAREA'],
      ['Karar gerekçesi', 'TEXTAREA'],
      ['Yeniden açma gerekçesi', 'TEXTAREA'],
    ] as Array<[string, string]>) {
      const el = screen.getByLabelText(new RegExp(`^${label.replace(/[()—]/g, '.')}$`));
      expect(el.tagName, `${label} alanı beklenen tipte değil`).toBe(tag);
    }

    const attested = screen.getByLabelText<HTMLInputElement>(/^Alt sınır karşılandı$/);
    expect(attested.type).toBe('checkbox');
    attested.focus();
    expect(document.activeElement, 'alt sınır teyidi klavyeyle odaklanamıyor').toBe(attested);

    const statusSelect = screen.getByLabelText<HTMLSelectElement>(/^Karar durumu$/);
    expect(statusSelect.querySelectorAll('option').length, 'beş karar durumu sunulmalı').toBe(5);
    expect(screen.getByRole('button', { name: /Şart kararını kaydet/i })).toBeTruthy();
  });

  it('D2. geçersiz kayıt Türkçe ALAN BAZLI role=alert özetiyle reddedilir; KPI ve depo değişmez', async () => {
    const user = userEvent.setup();
    await renderFounderPage();
    const rawBefore = window.localStorage.getItem(KEY);

    await user.selectOptions(screen.getByLabelText(/^Şart maddesi$/), 'ft_role');
    // Hiçbir önkoşul karşılanmadan doğrudan "Mutabık" denenir.
    await user.selectOptions(
      screen.getByLabelText(/^Karar durumu$/),
      TermDecisionStatus.AGREED,
    );
    await user.click(screen.getByRole('button', { name: /Şart kararını kaydet/i }));

    const alert = await screen.findByRole('alert');
    const text = alert.textContent ?? '';
    expect(text, 'Türkçe alan bazlı hatalar TOPLU gösterilmeli').toMatch(/geçersiz geçiş|geçiş/i);
    expect(text).toMatch(/Kayıt yapılamadı/i);

    // İyimser satır YOK: KPI ve kalıcı yük olduğu gibi durur.
    expect(screen.getByRole('group', { name: 'Mutabık: 0' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Açık soru: 14' })).toBeTruthy();
    expect(window.localStorage.getItem(KEY)).toBe(rawBefore);
  });

  it('D3. geçerli kayıt: role=status duyurusu, canlı KPI/tablo/detay ve REMOUNT kalıcılığı', async () => {
    const user = userEvent.setup();
    const first = await renderFounderPage();

    expect(screen.getByRole('group', { name: 'Açık soru: 14' })).toBeTruthy();

    await user.selectOptions(screen.getByLabelText(/^Şart maddesi$/), 'ft_bonus');
    await user.clear(screen.getByLabelText(/^Talep edilen pozisyon$/));
    await user.type(
      screen.getByLabelText(/^Talep edilen pozisyon$/),
      'Hedef bonus %55, tavan %85',
    );
    await user.type(screen.getByLabelText(/^Güncel teklif$/), 'Hedef bonus %45');
    await user.type(screen.getByLabelText(/^Yeni teklif turu . teklif$/), 'Hedef bonus %45');
    await user.type(
      screen.getByLabelText(/^Yeni teklif turu . kanıt referansları$/),
      'BONUS-TEKLIF-1',
    );
    await user.selectOptions(
      screen.getByLabelText(/^Karar durumu$/),
      TermDecisionStatus.PROPOSED,
    );
    await user.click(screen.getByRole('button', { name: /Şart kararını kaydet/i }));

    const announcement = await screen.findByText(/kaydedildi/i);
    expect(
      announcement.closest('[role="status"]'),
      'kayıt duyurusu erişilebilir status bölgesinde yapılmalı',
    ).toBeTruthy();

    // Canlı KPI: açık soru sayısı düşer.
    expect(
      screen.getByRole('group', { name: 'Açık soru: 13' }),
      'KPI canlı overlay yerine statik katalogdan okunuyor',
    ).toBeTruthy();

    // Canlı tablo: yeni talep pozisyonu ve durum rozeti görünür.
    const table = screen.getByRole('table', {
      name: /Kurucu–yönetici şartları — talep, alt sınır, güncel teklif/i,
    });
    const row = within(table)
      .getAllByRole('row')
      .find((r) => (r.textContent ?? '').includes('Bonus ve kâr payı'));
    expect(row, 'bonus satırı bulunamadı').toBeTruthy();
    expect(within(row!).getByText('Hedef bonus %55, tavan %85')).toBeTruthy();
    expect(within(row!).getByText('Önerildi')).toBeTruthy();

    // Canlı detay: teklif turu izlenebilir.
    expect(
      screen.getByRole('table', { name: /Teklif turları — Bonus ve kâr payı/i }),
      'teklif turu geçmişi detayda görünmüyor',
    ).toBeTruthy();
    expect(screen.getByText('BONUS-TEKLIF-1')).toBeTruthy();

    expect(window.localStorage.getItem(KEY) ?? '').toContain('Hedef bonus %55, tavan %85');

    // REMOUNT: kayıt görsel yanılsama değil.
    first.unmount();
    await renderFounderPage();
    expect(
      screen.getByRole('group', { name: 'Açık soru: 13' }),
      'remount müzakere kaydını kaybetti',
    ).toBeTruthy();
    expect(screen.getByText('Hedef bonus %55, tavan %85')).toBeTruthy();
  });

  it('D4. statik kontrol listeleri, sözlük ve dürüst sınır metni salt-okunur olarak korunur', async () => {
    await renderFounderPage();

    expect(screen.getByText(FOUNDER_CHECKLISTS.reserved.title)).toBeTruthy();
    expect(screen.getByText(FOUNDER_CHECKLISTS.redlines.title)).toBeTruthy();
    expect(screen.getByText(FOUNDER_CHECKLISTS.belgeler.title)).toBeTruthy();
    expect(
      screen.getByRole('table', { name: /Kurucu şartları terim sözlüğü/i }),
      'terim sözlüğü kaybolmuş',
    ).toBeTruthy();

    // Hukuki/mali sorumluluk reddi.
    expect(
      screen.getByText(/hukukçu ve mali müşavir görüşü zorunludur/i),
      'hukuki/mali uzman uyarısı kaybolmuş',
    ).toBeTruthy();

    /**
     * SAYFANIN KENDİ dürüst sınırı. AdminLayout kabuğundaki genel uyarı bu
     * assertion'ı karşılamaya YETMEZ: müzakere kararlarının nerede yaşadığı ve
     * neyin İDDİA EDİLMEDİĞİ bu ekranda, kaydın yanında yazmalıdır.
     */
    const limits = screen.getByText(/Müzakere kaydının sınırları/i).closest('div');
    expect(limits, 'sayfaya özel sınır kutusu yok').toBeTruthy();
    const limitsText = limits!.textContent ?? '';
    expect(limitsText, 'kararların yalnız tarayıcı deposunda yaşadığı yazılmamış').toMatch(
      /yalnızca bu tarayıcının kalıcı deposunda/i,
    );
    expect(limitsText, 'RBAC / sunucu yetkilendirmesi olmadığı yazılmamış').toMatch(/RBAC/i);
    expect(limitsText, 'değiştirilemez denetim kaydı iddiası reddedilmemiş').toMatch(
      /değiştirilemez/i,
    );
    expect(limitsText, 'hukuki geçerlilik iddiası reddedilmemiş').toMatch(/hukuki|hukuk/i);

    // Kaynak künyesi hem canlı depoyu hem salt-okunur katalogu adlandırmalı.
    expect(screen.getByText(new RegExp(KEY.replace(/\./g, '\\.')))).toBeTruthy();
  });

  it('D5. model kontrolü CANLI overlay’den türer, statik katalogdan DEĞİL', async () => {
    const mod = await storeModule();

    const before = runModelChecks().find((c) => c.id === 'chk_founder_negotiation');
    expect(before, 'chk_founder_negotiation kontrolü kayıp').toBeTruthy();
    expect(before!.detail).toMatch(/0\/16 kurucu şart maddesi mutabık/);
    expect(
      before!.sourceRefs.join(' '),
      'kontrol kaynağı canlı karar deposunu göstermeli',
    ).toContain(KEY);
    expect(
      before!.sourceRefs.join(' '),
      'kontrol kaynağı salt-okunur kurucu şart katalogunu göstermeli',
    ).toContain('src/data/founderTerms.ts');

    await agreeFully(mod, 'ft_exitbonus', 'Satış bedelinin %1,5’i');

    const after = runModelChecks().find((c) => c.id === 'chk_founder_negotiation');
    expect(
      after!.detail,
      'model kontrolü statik katalogdan BAYAT sonuç üretiyor — canlı karar görünmüyor',
    ).toMatch(/1\/16 kurucu şart maddesi mutabık/);
    expect(after!.detail).toMatch(/kırmızı çizgi/i);
    expect(after!.detail).toMatch(/uzman görüşü|kanıt/i);
  });
});

// ---------------------------------------------------------------------------
// W6-E · Kalıcılık ve fail-closed — TAZE modül alanı
// ---------------------------------------------------------------------------

describe('W6-E. Fail-closed açılış — TAZE modül alanı', () => {
  let baseline: Array<[string, string]> = [];

  /**
   * Üretim sırası birebir: taze runtime → hazırlık → (isteğe bağlı ham yük) →
   * ÇEKİRDEK store değerlendirmesi. Kurucu şart karar katmanı çekirdek
   * değerlendirmede kaydolmalıdır; gezinmeye bağlı kayıt, hiç ziyaret edilmeyen
   * sayfanın engelini sonsuza dek gizlerdi.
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
  const LEAK_MARKER = 'SART-SIZINTI-1';

  function overlayRecord(catalogIndex: number, id: string): OverlayRecord {
    const t = FOUNDER_TERMS[catalogIndex];
    return {
      id,
      requestedValue: t.requestedValue,
      minimumValue: t.fallback ?? '',
      currentOffer: '',
      minimumSatisfied: false,
      offerRounds: [],
      redLineState: t.redLine ? RedLineState.ACTIVE : RedLineState.NONE,
      redLineRationale: null,
      evidenceRefs: t.evidenceRef ? [t.evidenceRef] : [],
      legalOpinion: {
        status: ExpertOpinionStatus.NOT_REQUESTED,
        reviewer: null,
        evidenceRef: null,
        note: null,
      },
      financialOpinion: {
        status: ExpertOpinionStatus.NOT_REQUESTED,
        reviewer: null,
        evidenceRef: null,
        note: null,
      },
      owner: t.owner,
      approver: t.approver,
      decisionStatus: t.decisionStatus,
      rejectionRationale: null,
      decisionRationale: null,
      reopenRationale: null,
      provenance: 'SEED',
      createdAt: STAMP,
      updatedAt: STAMP,
    };
  }

  /** Katalogdan türetilmiş, ALAN BAZINDA tümüyle geçerli 16'lık taban yük. */
  function baseOverlay(): OverlayRecord[] {
    return FOUNDER_TERMS.map((t, i) => overlayRecord(i, t.id));
  }

  /** İlk kayda ayırt edici iz basar — sızarsa effective listede YAKALANIR. */
  function withLeakMarker(records: OverlayRecord[]): OverlayRecord[] {
    const out = records.map((r) => ({ ...r, evidenceRefs: [...r.evidenceRefs] }));
    if (out[0]) out[0] = { ...out[0], currentOffer: LEAK_MARKER };
    return out;
  }

  async function expectIdentityFailClosed(records: unknown, label: string): Promise<void> {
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
    expect(
      readiness.status,
      `${label}: kanonik kimlik evrenini temsil etmeyen yük hazır sayıldı`,
    ).toBe('blocked');
    const layer = readiness.blockages.find((b) => b.layer === LAYER);
    expect(layer, `${label}: engel ${LAYER} katmanından doğmadı`).toBeTruthy();
    expect(layer!.reason, `${label}: engel sebebi corrupt-payload olmalı`).toBe('corrupt-payload');

    // 2) Kullanıcının ham bayt'ları AYNEN korunur — sessiz onarım/reseed yok.
    expect(window.localStorage.getItem(KEY), `${label}: ham localStorage yükü değiştirildi`).toBe(
      rawPayload,
    );

    // 3) Yük güvenilir veri gibi SUNULMAZ; effective liste katalog+SEED'e düşer.
    const store = await freshStoreModule();
    expect(
      api(store.founderTermDecisionStore!, 'all')(),
      `${label}: bozuk yük depo listesinde güvenilir veri gibi sunuldu`,
    ).toEqual([]);
    const effective = effectiveOf(store);
    expect(effective.length, `${label}: birleşik liste 16 satır olmalı`).toBe(16);
    expect(
      effective.some((t) => t.currentOffer === LEAK_MARKER),
      `${label}: reddedilen yükün kararı birleşik listeye sızdı`,
    ).toBe(false);
    expect(
      effective.every((t) => t.decisionProvenance === 'SEED'),
      `${label}: engelli katmanda satırlar kullanıcı kararı gibi işaretlendi`,
    ).toBe(true);

    // 4) Yazma kapısı AÇILMAZ.
    let thrown: unknown = null;
    try {
      api(store.founderTermDecisionStore!, 'decide')(await inputOf(effective[0]));
    } catch (err) {
      thrown = err;
    }
    expect(thrown, `${label}: engelli katmanda yazma sessizce geçti`).toBeTruthy();

    // 5) Küresel fail-closed: komşu ad alanlarına tohum sızmaz.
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
    expect(raw, 'çekirdek değerlendirme kurucu şart karar tohumunu yazmalı').not.toBeNull();
    const parsed = JSON.parse(raw as string) as Array<{ id: string }>;
    expect(parsed.length).toBe(16);
    expect(parsed.map((r) => r.id)).toEqual(TERM_IDS);
  });

  it('E2. hazırlık HİÇ belirlenmemişken anahtar yok — ama katman GERÇEKTEN sahiplenilmiştir', async () => {
    const runtime = await bootFresh({ ready: false });
    expect(runtime.getRuntimeReadiness().status).toBe('uninitialized');
    expect(
      window.localStorage.getItem(KEY),
      'başlatılmamış çalışma zamanında tohum yazılmamalı',
    ).toBeNull();
    expect(
      window.localStorage.getItem(`${KEY}.quarantine`),
      'başlatılmamış çalışma zamanında karantina anahtarı da üretilmemeli',
    ).toBeNull();

    /**
     * Anahtarın "yok" olması TEK BAŞINA kanıt değildir: ad alanı gerçekten
     * sahiplenilmiş, tohum izni SORULMUŞ ve katman çekirdek store
     * değerlendirmesinde — diğer depoların tohumundan ÖNCE — kaydolmuş olmalıdır.
     */
    const storeSrc = readFileSync('src/services/founderTermDecisionStore.ts', 'utf8');
    expect(storeSrc, 'katman sahipliği kurucu şart deposunda olmalı').toMatch(
      /registerRepositoryReadiness\(\s*['"]founderTermDecisions['"]/,
    );
    expect(storeSrc, 'kurucu şart kararları kendi bağımsız anahtarında yaşamalı').toMatch(
      /arsam\.founderTermDecisions\.v1/,
    );

    const coreSrc = readFileSync('src/services/store.ts', 'utf8');
    const founderImport = coreSrc.search(/^import\s+['"]\.\/founderTermDecisionStore['"];?$/m);
    expect(
      founderImport,
      'çekirdek store kurucu şart katmanını zincire sokmuyor — engel gezinmeye bağlı kalırdı',
    ).toBeGreaterThan(-1);
    for (const later of ['governanceRecordStore', 'smartGoalStore', 'budgetStore']) {
      const at = coreSrc.search(new RegExp(`^import\\s+['"]\\./${later}['"];?$`, 'm'));
      expect(at, `çekirdek store ${later} importunu kaybetmiş`).toBeGreaterThan(-1);
      expect(
        founderImport,
        `kurucu şart katmanı ${later} tohumundan SONRA kaydoluyor — bozuk yük tohumu engelleyemez`,
      ).toBeLessThan(at);
    }
  });

  it('E3. geçerli müzakere kaydı taze modül alanında da kalıcıdır (gerçek persist yolu)', async () => {
    await bootFresh({ ready: true });
    const s1 = await freshStoreModule();
    const base = await inputOf(termOf(s1, 'ft_termination'));
    api(s1.founderTermDecisionStore!, 'decide')({
      ...base,
      currentOffer: '11 ay tazminat',
      newRound: {
        offer: '11 ay tazminat',
        proposedBy: OfferParty.INVESTOR,
        evidenceRefs: ['TAZMINAT-TEKLIF-1'],
        note: null,
      },
      decisionStatus: TermDecisionStatus.PROPOSED,
    });
    expect(window.localStorage.getItem(KEY) ?? '').toContain('TAZMINAT-TEKLIF-1');

    // İkinci "oturum": modül alanı sıfırlanır, ham bayt'lar korunur.
    await bootFresh({ ready: true, keepStorage: true });
    const s2 = await freshStoreModule();
    const t = termOf(s2, 'ft_termination');
    expect(t.currentOffer).toBe('11 ay tazminat');
    expect(t.offerRounds.length).toBe(1);
    expect(t.decisionStatus).toBe(TermDecisionStatus.PROPOSED);
  });

  it('E4. JSON olmayan yük fail-closed: katman engellenir, ham bayt korunur, yazma reddedilir', async () => {
    const CORRUPT = '{"terms": bozuk';
    const runtime = await bootFresh({
      ready: true,
      prepare: () => window.localStorage.setItem(KEY, CORRUPT),
    });

    const readiness = runtime.getRuntimeReadiness();
    expect(readiness.status, 'okunamayan kurucu şart yükü küresel engel doğurmalı').toBe('blocked');
    const layer = readiness.blockages.find((b) => b.layer === LAYER);
    expect(layer, `${LAYER} katmanı küresel hazırlığa bağlanmamış`).toBeTruthy();
    expect(layer!.reason).toBe('corrupt-payload');
    expect(window.localStorage.getItem(KEY)).toBe(CORRUPT);

    const store = await freshStoreModule();
    expect(api(store.founderTermDecisionStore!, 'all')()).toEqual([]);
    let thrown: unknown = null;
    try {
      api(store.founderTermDecisionStore!, 'decide')(await inputOf(termOf(store, 'ft_role')));
    } catch (err) {
      thrown = err;
    }
    expect(thrown, 'engelli katmanda yazma sessizce geçti').toBeTruthy();

    expect(window.localStorage.getItem('arsam.items.v1')).toBeNull();
    expect(window.localStorage.getItem('arsam.smartGoals.v1')).toBeNull();
  });

  it('E5. EKSİK kimlik: 16 kanonik kimlikten biri yok — fail-closed', async () => {
    const records = baseOverlay().filter((r) => r.id !== 'ft_authority');
    expect(records.length, 'vaka kurulumu: yük 15 kayıt olmalı').toBe(15);
    await expectIdentityFailClosed(records, 'E5 eksik kimlik');
  });

  it('E6. DUPLICATE + MISSING: uzunluk 16 ama bir kimlik iki kez, biri hiç yok', async () => {
    const records = baseOverlay().filter((r) => r.id !== 'ft_leave');
    records.push(overlayRecord(2, 'ft_vesting'));
    expect(records.length, 'vaka kurulumu: yük yine 16 kayıt olmalı').toBe(16);
    expect(new Set(records.map((r) => r.id)).size, 'vaka kurulumu: 15 benzersiz kimlik').toBe(15);
    await expectIdentityFailClosed(records, 'E6 duplicate+missing');
  });

  it('E7. UNKNOWN kimlik: uzunluk 16 ama bir kayıt katalogda olmayan şart kimliği taşıyor', async () => {
    const records = baseOverlay().map((r, i) => (i === 9 ? overlayRecord(9, 'ft_unknown') : r));
    expect(records.length).toBe(16);
    expect(records.some((r) => r.id === 'ft_unknown'), 'vaka kurulumu: katalog dışı kimlik').toBe(
      true,
    );
    await expectIdentityFailClosed(records, 'E7 unknown kimlik');
  });

  it('E8. YAPISAL OLARAK EKSİK kayıt / tur / uzman görüşü yükleri fail-closed', async () => {
    // (a) kayıt alanı eksik
    const missingField = baseOverlay().map((r, i) => {
      if (i !== 5) return r;
      const { owner: _owner, ...rest } = r;
      return rest as unknown as OverlayRecord;
    });
    await expectIdentityFailClosed(missingField, 'E8a eksik kayıt alanı');

    // (b) teklif turu yapısal olarak eksik
    const badRound = baseOverlay().map((r, i) =>
      i === 6
        ? {
            ...r,
            offerRounds: [
              { offer: 'Tur numarası yok', proposedBy: OfferParty.MANAGER, evidenceRefs: [] },
            ] as unknown as OfferRound[],
          }
        : r,
    );
    await expectIdentityFailClosed(badRound, 'E8b eksik tur alanı');

    // (c) uzman görüşü yapısal olarak eksik
    const badOpinion = baseOverlay().map((r, i) =>
      i === 7
        ? { ...r, legalOpinion: { reviewer: 'Av. A.' } as unknown as ExpertOpinion }
        : r,
    );
    await expectIdentityFailClosed(badOpinion, 'E8c eksik uzman görüşü alanı');
  });

  it('E9. bozuk yük kullanıcıya GÖRÜNÜR Türkçe koruma ekranı üretir', async () => {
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
      screen.getByText(/Kurucu–yönetici şart kararları veri katmanı/i),
      'engelin HANGİ katmandan doğduğu kullanıcıya söylenmeli',
    ).toBeTruthy();
  });

  it('E10. YAPISAL geçerli ama İŞ KURALINA aykırı dış kayıt bozuk sayılmaz; ihlal GÖRÜNÜR olur', async () => {
    // Dışarıdan sızmış "mutabık ama kanıtsız/uzman görüşsüz" kayıt: yapısal olarak
    // sağlamdır, okunabilir kalmalıdır ve model kontrolünde İHLAL olarak görünmelidir.
    const records = baseOverlay().map((r, i) =>
      i === 0
        ? {
            ...r,
            decisionStatus: TermDecisionStatus.AGREED,
            currentOffer: '',
            minimumSatisfied: false,
            evidenceRefs: [],
            provenance: 'USER',
          }
        : r,
    );
    const payload = JSON.stringify(records, null, 2);
    const runtime = await bootFresh({
      ready: true,
      prepare: () => window.localStorage.setItem(KEY, payload),
    });

    expect(
      runtime.getRuntimeReadiness().status,
      'iş kuralı ihlali YAPISAL bozukluk sayıldı — kayıt okunamaz hâle geldi',
    ).toBe('ready');

    const store = await freshStoreModule();
    expect(api(store.founderTermDecisionStore!, 'all')().length).toBe(16);
    expect(termOf(store, 'ft_role').decisionStatus).toBe(TermDecisionStatus.AGREED);

    const schema = await schemaModule();
    expect(
      typeof schema.founderNegotiationViolations,
      'founderNegotiationViolations dışa açılmalı',
    ).toBe('function');
    const violations = schema.founderNegotiationViolations!(effectiveOf(store));
    expect(
      violations.join(' | '),
      'mutabık ama kanıtsız/uzman görüşsüz kayıt ihlal olarak görünmüyor',
    ).toMatch(/ft_role|Rol ve unvan/);
  });
});
