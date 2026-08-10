import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { render, cleanup, within, act, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { App } from '../app/App';
import { ENTERPRISE_ROUTES, ENTERPRISE_GROUPS } from '../routes/enterprise';
import { NAV } from '../routes/config';
import { RACI_ROWS } from '../data/raci';
import { ENTERPRISE_QUESTIONS } from '../data/enterpriseQuestions';
import {
  ANSWER_TYPE_LABELS,
  QUESTION_CATEGORIES,
  REVIEW_STATUS_LABELS,
  questionCompleteness,
} from '../domain/questions';
import { raciViolations } from '../services/raciService';
import * as runtime from '../services/runtimeReadiness';

vi.mock('echarts', () => ({
  init: () => ({ setOption() {}, resize() {}, dispose() {}, on() {} }),
  graphic: { clipRectByRect: () => ({}) },
}));

/**
 * ARSAM — Yönetişim kayıtları (RACI + Kurumsal Sorular) CANLI CRUD sözleşmesi.
 *
 * BUGÜNKÜ DURUM (bu dosyanın RED gerekçesi):
 *   /raci ve /kurumsal-sorular sayfaları ile RACI model kontrolleri STATİK
 *   sabitleri (`RACI_ROWS`, `ENTERPRISE_QUESTIONS`) doğrudan okur. Kullanıcının
 *   düzenleyebileceği bir kayıt yoktur; yönetim route'u, kalıcı koleksiyon ve
 *   doğrulama yüzeyi hiç yayımlanmamıştır.
 *
 * HEDEF SÖZLEŞME:
 *   data/raci + data/enterpriseQuestions (YALNIZ ilk tohum)
 *     → arsam.governanceRecords.v1 (LocalStorageRepository, tek bağımsız anahtar)
 *     → governanceRecordStore (tek canlı koleksiyon)
 *     → /yonetim/raci-soru-kayitlari (CRUD) + /raci + /kurumsal-sorular (rapor)
 *       + model kontrolleri
 *
 * Henüz var olmayan modüller STATİK import EDİLMEZ; tembel `import.meta.glob`
 * üzerinden aranır. Böylece RED, toplama (collection) aşamasını çökerten bir
 * "modül bulunamadı" gürültüsü değil, okunabilir bir sözleşme ihlalidir.
 *
 * DÜRÜSTLÜK SINIRI: bu katman yalnızca tarayıcı içi kalıcılıktır. Sunucu tarafı
 * yetkilendirme, RBAC ya da değiştirilemez denetim kaydı İDDİA EDİLMEZ.
 */

const SERVICE_MODULES = import.meta.glob('../services/*.ts');
const SCHEMA_MODULES = import.meta.glob('../schemas/*.ts');

const STORE_PATH = '../services/governanceRecordStore.ts';
const SCHEMA_PATH = '../schemas/governanceRecords.ts';

const MISSING_STORE =
  'src/services/governanceRecordStore.ts yok — RACI ve kurumsal soru kayıtlarının canlı sahibi bir depo değil';
const MISSING_SCHEMA =
  'src/schemas/governanceRecords.ts yok — yönetişim kaydı için ayrımlı birleşim (discriminated union) şeması yayımlanmıyor';

const GOV_KEY = 'arsam.governanceRecords.v1';
const GOV_QUARANTINE_KEY = `${GOV_KEY}.quarantine`;

const MGMT_PATH = '/yonetim/raci-soru-kayitlari';
const MGMT_TITLE = /RACI ve Soru Kayıt Yönetimi/i;
const MGMT_GROUP = 'Yönetim';
const RACI_REPORT = '/raci';
const QUESTION_REPORT = '/kurumsal-sorular';
const MODEL_CHECKS = '/model-kontrolleri';

/** RACI rollerinin GÖRÜNÜR birincil etiketleri Türkçedir. */
const TR_ROLE_LABELS = {
  R: 'İşi yapan (R)',
  A: 'Hesap veren (A)',
  C: 'Görüşü alınan (C)',
  I: 'Bilgilendirilen (I)',
} as const;

/** Birincil etiket olarak GÖRÜNMEMESİ gereken İngilizce kavram sözcükleri. */
const EN_CONCEPT_WORDS = /\b(Responsible|Accountable|Consulted|Informed)\b/;

/**
 * Etiket metni düzenli ifadeye çevrilirken KAÇIRILIR. "Hesap veren (A)"
 * doğrudan `new RegExp(...)` ile kullanılsaydı parantezler yakalama grubu
 * olurdu ve gerçek etiketle hiç eşleşmezdi: test, ürün doğruyken kırmızı verirdi.
 */
const labelRe = (text: string): RegExp =>
  new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

/**
 * Gerekçeli test zaman aşımı. Arayüz üzerinden yürüyen testler her tuş vuruşunu
 * gerçek olay döngüsünden geçirir (`userEvent`); on beş alanlı bir form jsdom'da
 * varsayılan 5 sn'lik bütçeyi yüklü makinelerde aşıyordu. Kapsam ve iddialar
 * birebir korunur; yalnızca bütçe gerçekçi tutulur.
 */
const UI_TIMEOUT_MS = 30_000;

const css = readFileSync('src/styles.css', 'utf8');
/** Yorumlar seçici eşleşmesinden önce atılır: doğru kural yorum yüzünden kaçmasın. */
const cssSrc = css.replace(/\/\*[\s\S]*?\*\//g, '\n');

function cssRuleBodies(selector: string, source: string = cssSrc): string[] {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|[,{}])\\s*${esc}\\s*(?:,[^{}]*)?\\{([^{}]*)\\}`, 'g');
  const out: string[] = [];
  for (let m = re.exec(source); m !== null; m = re.exec(source)) out.push(m[1]);
  return out;
}

/** Dokunma hedefi sözleşmesi: 44px HEM genişlikte HEM yükseklikte. */
function expectTouchTarget(selector: string): void {
  const bodies = cssRuleBodies(selector);
  expect(bodies.length, `${selector} için stil kuralı yok`).toBeGreaterThan(0);
  const joined = bodies.join(';');
  expect(joined, `${selector} 44px minimum GENİŞLİK taşımıyor`).toMatch(/min-width:\s*44px/);
  expect(joined, `${selector} 44px minimum YÜKSEKLİK taşımıyor`).toMatch(/min-height:\s*44px/);
}

/**
 * Bir kural gövdesindeki px değerini çözer; kaskadta SON bildirim kazanır.
 * (`g` bayraklı düzenli ifade her gövde için YENİDEN kurulur: tek bir nesne
 * paylaşılsaydı `lastIndex` gövdeler arasında taşınır ve eşleşmeler kaçardı.)
 */
function pxValue(bodies: string[], prop: string): number | null {
  let out: number | null = null;
  for (const body of bodies) {
    const re = new RegExp(`${prop}\\s*:\\s*(-?[\\d.]+)px`, 'g');
    for (let m = re.exec(body); m !== null; m = re.exec(body)) out = Number(m[1]);
  }
  return out;
}

/**
 * YAPISAL dokunma hedefi tabanı: her iki eksende EN AZ 44px.
 *
 * `expectTouchTarget` tam olarak 44px bekler; girdi denetimlerinde ise taban
 * DAHA BÜYÜK olabilir (çok satırlı alan 96px). Sözleşme "en az"tır: dolgu
 * (padding) ya da satır yüksekliği bir taban DEĞİLDİR — yazı tipi küçüldüğünde
 * denetim sessizce 44px'in altına iner.
 */
function expectMinTarget(selector: string): void {
  const bodies = cssRuleBodies(selector);
  expect(
    bodies.length,
    `${selector} için stil kuralı yok — dokunma hedefi tabanı hiç bildirilmemiş`,
  ).toBeGreaterThan(0);
  const w = pxValue(bodies, 'min-width');
  const h = pxValue(bodies, 'min-height');
  expect(w, `${selector} min-width bildirmiyor — dar ekranda küçülme engellenmemiş`).not.toBeNull();
  expect(
    h,
    `${selector} min-height bildirmiyor — yükseklik satır yüksekliğine bırakılmış`,
  ).not.toBeNull();
  expect(w!, `${selector} genişlik tabanı ${w}px — 44px dokunma hedefinin altında`).toBeGreaterThanOrEqual(44);
  expect(h!, `${selector} yükseklik tabanı ${h}px — 44px dokunma hedefinin altında`).toBeGreaterThanOrEqual(44);
}

/**
 * Yönetim formundaki denetimleri 44px tabanıyla kapsayan kurallar. Düğmeler
 * (`.ent-rowactions .btn`, `.ent-asmactions .btn`) ayrı kurallarla kapsanır;
 * BURADAKİ sözleşme girdi/seçim/çok satırlı alanlar içindir.
 */
const FORM_CONTROL_RULES = [
  '.gov-page .ent-form .field input',
  '.gov-page .ent-form .field select',
  '.gov-page .ent-form .field textarea',
];

/** Açık formdaki GERÇEK denetimler — düğmeler değil, veri girilen alanlar. */
function formControls(root: ParentNode): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      '.gov-page .ent-form input, .gov-page .ent-form select, .gov-page .ent-form textarea',
    ),
  );
}

/**
 * Her denetim 44px tabanı bildiren bir kuralın kapsamında mı?
 *
 * Ölçüm BAĞLIYKEN yapılır: `Element.matches` soy (descendant) birleştiricisini
 * gerçek atalar üzerinden çözer; sekme değiştirildikten sonra KOPMUŞ bir düğüm
 * artık `.gov-page` altında olmadığı için hiçbir kurala uymaz ve test ürün
 * doğruyken bile kırmızı verirdi.
 */
function expectControlsCovered(root: ParentNode, formName: string): HTMLElement[] {
  const controls = formControls(root);
  expect(controls.length, `${formName} formunda hiç girdi denetimi yok`).toBeGreaterThan(0);
  for (const c of controls) {
    expect(c.isConnected, `${formName}: ölçülen denetim DOM'a bağlı değil`).toBe(true);
    const covered = FORM_CONTROL_RULES.some((sel) => c.matches(sel));
    expect(
      covered,
      `${formName}: 44px kapsamı dışında form denetimi <${c.tagName.toLowerCase()} id="${c.id}">`,
    ).toBe(true);
  }
  return controls;
}

/* ------------------------------------------------------------------ */
/* Depo / şema yüzeyi                                                   */
/* ------------------------------------------------------------------ */

type Exports = Record<string, unknown>;

interface StoreLike {
  all?: () => Array<Record<string, unknown>>;
  raciRecords?: () => Array<Record<string, unknown>>;
  questionRecords?: () => Array<Record<string, unknown>>;
  get?: (id: string) => Record<string, unknown> | undefined;
  create?: (x: unknown) => unknown;
  update?: (id: string, patch: unknown) => unknown;
  remove?: (id: string) => void;
  subscribe?: (l: () => void) => () => void;
  getSnapshot?: () => unknown[];
}

async function loadModule(
  map: Record<string, () => Promise<unknown>>,
  path: string,
  why: string,
): Promise<Exports> {
  const loader = map[path];
  expect(typeof loader, why).toBe('function');
  return (await loader!()) as Exports;
}

const storeModule = (): Promise<Exports> =>
  loadModule(SERVICE_MODULES, STORE_PATH, MISSING_STORE);
const schemaModule = (): Promise<Exports> =>
  loadModule(SCHEMA_MODULES, SCHEMA_PATH, MISSING_SCHEMA);

async function store(): Promise<StoreLike> {
  const mod = (await storeModule()) as { governanceRecordStore?: StoreLike };
  expect(typeof mod.governanceRecordStore, 'governanceRecordStore dışa açılmalı').toBe('object');
  return mod.governanceRecordStore as StoreLike;
}

function fn<K extends keyof StoreLike>(s: StoreLike, k: K): NonNullable<StoreLike[K]> {
  expect(typeof s[k], `governanceRecordStore.${String(k)} dışa açılmalı`).toBe('function');
  return s[k] as NonNullable<StoreLike[K]>;
}

function exported<T>(mod: Exports, name: string, kind: string): T {
  expect(typeof mod[name], `governanceRecordStore.${name} ${kind} olarak dışa açılmalı`).toBe(kind);
  return mod[name] as T;
}

/**
 * Depoya DOĞRUDAN yapılan mutasyonlar bağlı bileşenleri senkron bildirir; bu
 * bildirim `act` dışında yapılırsa React uyarı basar ve testin gördüğü DOM
 * eksik kalabilir. Uyarı BASTIRILMAZ — mutasyon doğru sarılır.
 */
function mutate<T>(f: () => T): T {
  let out!: T;
  act(() => {
    out = f();
  });
  return out;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

/** Yönetim route'u kayıtlı değilse render denenmeden okunabilir biçimde durur. */
function managementRoute() {
  const def = ENTERPRISE_ROUTES.find((r) => r.path === MGMT_PATH);
  expect(
    def,
    `${MGMT_PATH} route'u kayıtlı değil — RACI/soru kayıt yönetimi gezilebilir değil`,
  ).toBeTruthy();
  return def!;
}

async function renderManagement() {
  managementRoute();
  const view = renderAt(MGMT_PATH);
  const h1 = await within(view.container).findByRole('heading', { level: 1 });
  expect(h1.textContent ?? '', 'yönetim sayfası kendi başlığıyla açılmıyor').toMatch(MGMT_TITLE);
  return view;
}

/** ConceptHelp tetikleyicisi: görünür imi YALNIZCA ? veya ! olabilir. */
function conceptHelpTriggers(root: ParentNode): HTMLButtonElement[] {
  return Array.from(root.querySelectorAll('button')).filter((b) => {
    const t = (b.textContent ?? '').trim();
    return t === '?' || t === '!';
  });
}

function tableHeaderTexts(root: ParentNode): string[] {
  return Array.from(root.querySelectorAll('table.data thead th')).map((th) =>
    (th.textContent ?? '').trim(),
  );
}

function formLabelTexts(root: ParentNode): string[] {
  return Array.from(root.querySelectorAll('label')).map((l) => (l.textContent ?? '').trim());
}

/* ------------------------------------------------------------------ */
/* localStorage yalıtımı                                                */
/* ------------------------------------------------------------------ */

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

let lsBaseline: Array<[string, string]> = [];
/** Testin ürettiği canlı kayıtlar — her testten sonra depodan geri alınır. */
const created: string[] = [];

beforeAll(() => {
  lsBaseline = snapshotLocalStorage();
});

afterEach(async () => {
  cleanup();
  if (created.length > 0) {
    const s = await store().catch(() => null);
    if (s && typeof s.remove === 'function') {
      mutate(() => {
        for (const id of created.splice(0)) {
          try {
            s.remove!(id);
          } catch {
            /* kayıt zaten yok ya da katman engelli — testler arası temizlik */
          }
        }
      });
    }
    created.length = 0;
  }
  vi.restoreAllMocks();
});

afterAll(async () => {
  vi.resetModules();
  restoreLocalStorage(lsBaseline);
  const rt = await import('../services/runtimeReadiness');
  rt.declareTestRuntimeReady();
});

/* ================================================================== */
/* A. Route ve yayımlanan yüzey                                        */
/* ================================================================== */

describe('Yönetişim kayıt yönetimi — route ve yayımlanan yüzey', () => {
  it('V1. /yonetim/raci-soru-kayitlari TEMBEL yüklenen ayrı bir yönetim route’udur', async () => {
    const def = managementRoute();
    expect(typeof def.load, `${MGMT_PATH} dinamik yükleyici taşımıyor`).toBe('function');
    expect(def.group, 'yönetim route’u "Yönetim" grubunda değil').toBe(MGMT_GROUP);
    expect(ENTERPRISE_GROUPS, 'Yönetim grubu tanımlı değil').toContain(MGMT_GROUP);
    expect(def.label.length, 'route etiketi anlamsız').toBeGreaterThan(3);

    // Mevcut 10 route ile çakışmaz; raporların yolu DEĞİŞMEZ.
    expect(NAV.map((n) => n.path), 'yönetim route’u mevcut 10 route ile çakışıyor').not.toContain(
      MGMT_PATH,
    );
    for (const p of [RACI_REPORT, QUESTION_REPORT]) {
      expect(
        ENTERPRISE_ROUTES.some((r) => r.path === p),
        `rapor route’u kayboldu: ${p}`,
      ).toBe(true);
    }

    const mod = await def.load();
    expect(typeof mod.default, `${MGMT_PATH} default export yok`).toBe('function');
  });

  it('V2. governanceRecordStore tek bağımsız anahtarı ve canlı seçicileri yayımlar', async () => {
    const mod = await storeModule();

    expect(mod.GOVERNANCE_RECORDS_KEY, 'bağımsız kalıcı anahtar yayımlanmıyor').toBe(GOV_KEY);
    for (const name of [
      'useRaciRows',
      'useEnterpriseQuestions',
      'useGovernanceRecords',
      'getGovernanceRecordsReadiness',
      'emptyRaciRecord',
      'emptyQuestionRecord',
      'splitPeople',
    ]) {
      expect(typeof mod[name], `governanceRecordStore.${name} dışa açılmalı`).toBe('function');
    }
    expect(
      typeof mod.GovernanceValidationError,
      'Türkçe alan bazlı doğrulama hatası sınıfı dışa açılmalı',
    ).toBe('function');

    const s = await store();
    for (const k of ['all', 'raciRecords', 'questionRecords', 'get', 'create', 'update', 'remove', 'subscribe', 'getSnapshot'] as const) {
      fn(s, k);
    }
  });

  it('V3. şema, kind alanıyla ayrımlı bir birleşimdir ve bilinmeyen türü reddeder', async () => {
    const mod = await schemaModule();

    const union = mod.governanceRecordSchema as { safeParse?: (v: unknown) => { success: boolean } };
    const arr = mod.governanceRecordArraySchema as {
      safeParse?: (v: unknown) => { success: boolean };
    };
    expect(typeof union?.safeParse, 'governanceRecordSchema doğrulama şeması değil').toBe('function');
    expect(typeof arr?.safeParse, 'governanceRecordArraySchema doğrulama şeması değil').toBe(
      'function',
    );
    expect(mod.GovernanceRecordKind, 'kind numaralandırması yayımlanmıyor').toBeDefined();
    expect(
      Object.values(mod.GovernanceRecordKind as Record<string, string>).sort(),
      'ayrımlı birleşim tam olarak RACI ve QUESTION türlerini taşımalı',
    ).toEqual(['QUESTION', 'RACI']);

    for (const name of ['toRaciRow', 'toEnterpriseQuestion', 'seedGovernanceRecords']) {
      expect(typeof mod[name], `governanceRecords.${name} dışa açılmalı`).toBe('function');
    }

    // Bilinmeyen kind kabul edilemez: ayrımlı birleşim gerçekten ayrım yapmalı.
    expect(
      union!.safeParse!({ id: 'x', kind: 'SOMETHING', createdAt: 'a', updatedAt: 'a' }).success,
      'bilinmeyen kind değeri şemadan geçti',
    ).toBe(false);
    // Alanı eksik RACI kaydı da geçmemeli.
    expect(
      union!.safeParse!({ id: 'x', kind: 'RACI' }).success,
      'alanları eksik RACI kaydı şemadan geçti',
    ).toBe(false);
  });
});

/* ================================================================== */
/* B. Tohum, canlı gerçek ve paylaşılan okuma                           */
/* ================================================================== */

describe('Tohum mekanik eşlemedir; canlı koleksiyon tek gerçektir', () => {
  it('V4. ilk tohum RACI_ROWS ve ENTERPRISE_QUESTIONS kayıtlarını DEĞİŞTİRMEDEN eşler', async () => {
    const mod = await schemaModule();
    const seed = (mod.seedGovernanceRecords as () => Array<Record<string, unknown>>)();

    const raci = seed.filter((r) => r.kind === 'RACI');
    const questions = seed.filter((r) => r.kind === 'QUESTION');
    expect(raci.length, 'RACI tohumu eksik/fazla eşlendi').toBe(RACI_ROWS.length);
    expect(questions.length, 'soru tohumu eksik/fazla eşlendi').toBe(ENTERPRISE_QUESTIONS.length);

    const toRaciRow = mod.toRaciRow as (r: unknown) => Record<string, unknown>;
    const toQuestion = mod.toEnterpriseQuestion as (r: unknown) => Record<string, unknown>;

    // Projeksiyon KAYIPSIZDIR: tohumdan üretilen satır, kanonik satırın aynısıdır.
    expect(raci.map(toRaciRow), 'RACI projeksiyonu kanonik satırla birebir değil').toEqual(
      RACI_ROWS.map((r) => ({ ...r })),
    );
    expect(
      questions.map(toQuestion),
      'soru projeksiyonu kanonik kayıtla birebir değil',
    ).toEqual(ENTERPRISE_QUESTIONS.map((q) => ({ ...q })));
  });

  it('V5. RACI raporu STATİK sabiti değil CANLI koleksiyonu okur', async () => {
    const s = await store();
    const create = fn(s, 'create');
    const mod = await storeModule();
    const empty = exported<(id: string) => Record<string, unknown>>(
      mod,
      'emptyRaciRecord',
      'function',
    );

    const AREA = 'Canlı RACI alanı 8317';
    const view = renderAt(RACI_REPORT);
    await within(view.container).findByRole('heading', { level: 1 });
    expect(
      view.container.textContent ?? '',
      'test alanı zaten sayfada — ölçüm anlamsız',
    ).not.toContain(AREA);

    mutate(() => {
      created.push('gov_raci_v5');
      create({
        ...empty('gov_raci_v5'),
        area: AREA,
        responsible: ['Yönetici'],
        accountable: ['Patron / Yatırımcı'],
        consulted: [],
        informed: [],
        decisionOwner: 'Patron / Yatırımcı',
        approver: 'Patron / Yatırımcı',
        escalation: 'Genel Kurul',
        source: 'test',
      });
    });

    await waitFor(() =>
      expect(
        view.container.textContent ?? '',
        'rapor canlı kaydı göstermiyor — hâlâ statik RACI_ROWS okunuyor',
      ).toContain(AREA),
    );

    // Silme de aynı yolda görünür olmalı: rapor gerçekten koleksiyonu izliyor.
    mutate(() => {
      fn(s, 'remove')('gov_raci_v5');
      created.splice(created.indexOf('gov_raci_v5'), 1);
    });
    await waitFor(() =>
      expect(view.container.textContent ?? '', 'silinen kayıt raporda kaldı').not.toContain(AREA),
    );
  });

  it('V6. Kurumsal Sorular raporu STATİK sabiti değil CANLI koleksiyonu okur', async () => {
    const s = await store();
    const mod = await storeModule();
    const empty = exported<(id: string) => Record<string, unknown>>(
      mod,
      'emptyQuestionRecord',
      'function',
    );

    const TEXT = 'Canlı soru kaydı 8317 doğrulandı mı?';
    const view = renderAt(QUESTION_REPORT);
    await within(view.container).findByRole('heading', { level: 1 });
    expect(view.container.textContent ?? '').not.toContain(TEXT);

    mutate(() => {
      created.push('gov_q_v6');
      fn(s, 'create')({
        ...empty('gov_q_v6'),
        category: 'GOVERNANCE',
        question: TEXT,
        owner: 'Yönetici',
        accountable: 'Patron / Yatırımcı',
        approver: 'Patron / Yatırımcı',
        answerType: 'TEXT',
        evidenceRequirement: 'Test kanıtı',
        decisionImpact: 'Test etkisi',
        dueDate: '2027-01-31',
        reviewStatus: 'NOT_REVIEWED',
        source: { system: 'test', ref: 'test-ref', retrievedAt: '2026-08-09', verified: false },
      });
    });

    await waitFor(() =>
      expect(
        view.container.textContent ?? '',
        'rapor canlı kaydı göstermiyor — hâlâ statik ENTERPRISE_QUESTIONS okunuyor',
      ).toContain(TEXT),
    );
  });

  it('V7. RACI model kontrolü rapor ile AYNI canlı koleksiyondan hesaplanır', async () => {
    const s = await store();
    const mod = await storeModule();
    const empty = exported<(id: string) => Record<string, unknown>>(
      mod,
      'emptyRaciRecord',
      'function',
    );
    const raciRecords = fn(s, 'raciRecords');
    const schema = await schemaModule();
    const toRaciRow = schema.toRaciRow as (r: unknown) => Record<string, unknown>;

    const before = raciRecords().length;
    const AREA = 'Model kontrol alanı 8317';

    // Model kontrol sayfası hesaplamayı MONTAJDA yapar (`useMemo(..., [])`) —
    // bu, ürünün var olan ve bilinçli davranışıdır. Ölçülen sözleşme "açık
    // sayfa canlı abone" değil, "kontrol AYNI canlı koleksiyondan hesaplanır":
    // bu yüzden önce mutasyon yapılır, sayfa SONRA açılır.
    mutate(() => {
      created.push('gov_raci_v7');
      fn(s, 'create')({
        ...empty('gov_raci_v7'),
        area: AREA,
        responsible: ['Yönetici'],
        accountable: ['Yönetici'],
        consulted: [],
        informed: [],
        decisionOwner: 'Yönetici',
        approver: 'Patron / Yatırımcı',
        escalation: 'Patron / Yatırımcı',
        source: 'test',
      });
    });

    expect(raciRecords().length, 'canlı koleksiyon büyümedi').toBe(before + 1);

    const view = renderAt(MODEL_CHECKS);
    await within(view.container).findByRole('heading', { level: 1 });

    // Yalnız sayıya bakmak yetmez: "16" sayfada tesadüfen de bulunabilirdi;
    // bu yüzden sayı KENDİ cümlesiyle aranır.
    expect(
      view.container.textContent ?? '',
      'model kontrolleri canlı satır sayısını göstermiyor — statik kaynaktan hesaplıyor',
    ).toContain(`${before + 1} sorumluluk satırının`);
    expect(
      view.container.textContent ?? '',
      'model kontrolü kaynağını canlı yönetişim deposu olarak bildirmiyor',
    ).toContain(GOV_KEY);

    // Değişmez, canlı satırlar üzerinden geçerli kalmalıdır.
    expect(
      raciViolations(raciRecords().map(toRaciRow) as never),
      'canlı koleksiyon sorumluluk değişmezini ihlal ediyor',
    ).toEqual([]);
  });
});

/* ================================================================== */
/* C. Yönetim arayüzü — CRUD, doğrulama, sekmeler                      */
/* ================================================================== */

describe('Yönetim ekranı — iki ayrılmış bölüm ve alan bazlı formlar', () => {
  it('V8. RACI Kayıtları ve Kurumsal Sorular AYRI, etiketli bölümlerdir; ham JSON editörü YOKTUR', async () => {
    const { container } = await renderManagement();
    const scope = within(container);

    const raciTab = scope.getByRole('tab', { name: /RACI Kayıtları/i });
    const questionTab = scope.getByRole('tab', { name: /Kurumsal Sorular/i });
    expect(raciTab, 'RACI bölümü ayrı bir sekme değil').toBeTruthy();
    expect(questionTab, 'Kurumsal Sorular bölümü ayrı bir sekme değil').toBeTruthy();
    expect(
      scope.getAllByRole('tab').length,
      'yönetim ekranı tam olarak iki bölüm taşımalı',
    ).toBe(2);
    expect(scope.getAllByRole('tabpanel').length, 'görünür tek panel olmalı').toBe(1);

    // Ham JSON düzenleme yüzeyi bilerek YOKTUR: alan bazlı form zorunludur.
    const names = [
      ...formLabelTexts(container),
      ...Array.from(container.querySelectorAll('textarea')).map(
        (t) => t.getAttribute('aria-label') ?? '',
      ),
    ].join(' | ');
    expect(names, 'ham JSON editörü yüzeyi bulundu').not.toMatch(/\bJSON\b/i);
  });

  it('V9. arayüzden RACI kaydı oluşturulur; tabloda, raporda ve kalıcı depoda görünür', async () => {
    const user = userEvent.setup();
    const { container, unmount } = await renderManagement();
    const scope = within(container);

    const AREA = 'Arayüz RACI alanı 4471';
    created.push('__ui_raci__');

    await user.click(scope.getByRole('button', { name: /Yeni RACI kaydı/i }));
    await user.type(scope.getByLabelText(/Sorumluluk alanı/i), AREA);
    await user.type(scope.getByLabelText(labelRe(TR_ROLE_LABELS.R)), 'Yönetici');
    await user.type(
      scope.getByLabelText(labelRe(TR_ROLE_LABELS.A)),
      'Patron / Yatırımcı',
    );
    await user.type(scope.getByLabelText(/Karar sahibi/i), 'Patron / Yatırımcı');
    await user.type(scope.getByLabelText(/^Onaylayan/i), 'Patron / Yatırımcı');
    await user.type(scope.getByLabelText(/Eskalasyon/i), 'Genel Kurul');
    await user.click(scope.getByRole('button', { name: /^Kaydet$/i }));

    await waitFor(() =>
      expect(container.textContent ?? '', 'kayıt yönetim tablosunda görünmüyor').toContain(AREA),
    );

    // Kalıcı depoda GERÇEKTEN yazılı olmalı — iyimser satır değil.
    const raw = window.localStorage.getItem(GOV_KEY);
    expect(raw, 'yönetişim kayıtları kalıcı anahtara yazılmadı').not.toBeNull();
    const rows = JSON.parse(raw as string) as Array<Record<string, unknown>>;
    const saved = rows.find((r) => r.area === AREA);
    expect(saved, 'kayıt kalıcı depoda yok — iyimser (sahte) başarı').toBeTruthy();
    created[created.indexOf('__ui_raci__')] = String(saved!.id);
    expect(saved!.kind, 'kayıt RACI türünde değil').toBe('RACI');
    expect(saved!.accountable, 'hesap veren tam olarak bir kişi olmalı').toEqual([
      'Patron / Yatırımcı',
    ]);
    unmount();

    // Aynı kayıt rapor ekranında da görünür: iki yüzey tek koleksiyonu okur.
    const report = renderAt(RACI_REPORT);
    await within(report.container).findByRole('heading', { level: 1 });
    expect(
      report.container.textContent ?? '',
      'yönetimden eklenen kayıt raporda görünmüyor',
    ).toContain(AREA);
  }, UI_TIMEOUT_MS);

  it('V10. sıfır veya birden çok "Hesap veren (A)" Türkçe hatayla REDDEDİLİR ve hiçbir mutasyon olmaz', async () => {
    const user = userEvent.setup();
    const s = await store();
    const before = fn(s, 'all')().length;
    const rawBefore = window.localStorage.getItem(GOV_KEY);
    const { container } = await renderManagement();
    const scope = within(container);

    await user.click(scope.getByRole('button', { name: /Yeni RACI kaydı/i }));
    await user.type(scope.getByLabelText(/Sorumluluk alanı/i), 'Reddedilmesi gereken alan');
    await user.type(scope.getByLabelText(labelRe(TR_ROLE_LABELS.R)), 'Yönetici');
    await user.type(scope.getByLabelText(/Karar sahibi/i), 'Patron / Yatırımcı');
    await user.type(scope.getByLabelText(/^Onaylayan/i), 'Patron / Yatırımcı');
    await user.type(scope.getByLabelText(/Eskalasyon/i), 'Genel Kurul');

    // (a) SIFIR hesap veren
    await user.click(scope.getByRole('button', { name: /^Kaydet$/i }));
    const alertZero = await scope.findByRole('alert');
    expect(alertZero.textContent ?? '', 'sıfır A için Türkçe hata yok').toMatch(
      /Hesap veren \(A\)/i,
    );
    expect(alertZero.textContent ?? '', 'hata metni tam olarak bir kişi kuralını söylemiyor').toMatch(
      /tam olarak bir/i,
    );
    expect(fn(s, 'all')().length, 'geçersiz kayıt yine de eklendi').toBe(before);

    // (b) İKİ hesap veren
    await user.type(
      scope.getByLabelText(labelRe(TR_ROLE_LABELS.A)),
      'Patron / Yatırımcı, Yönetici',
    );
    await user.click(scope.getByRole('button', { name: /^Kaydet$/i }));
    const alertTwo = await scope.findByRole('alert');
    expect(alertTwo.textContent ?? '', 'çoklu A için Türkçe hata yok').toMatch(
      /Hesap veren \(A\)/i,
    );
    expect(fn(s, 'all')().length, 'çoklu A taşıyan kayıt eklendi').toBe(before);
    expect(
      window.localStorage.getItem(GOV_KEY),
      'reddedilen kayıt kalıcı bayt’ları değiştirdi',
    ).toBe(rawBefore);
  }, UI_TIMEOUT_MS);

  it('V11. zorunlu alanlar boşken Türkçe hata verilir ve kalıcı bayt’lar değişmez', async () => {
    const user = userEvent.setup();
    const s = await store();
    const before = fn(s, 'all')().length;
    const rawBefore = window.localStorage.getItem(GOV_KEY);
    const { container } = await renderManagement();
    const scope = within(container);

    await user.click(scope.getByRole('button', { name: /Yeni RACI kaydı/i }));
    await user.click(scope.getByRole('button', { name: /^Kaydet$/i }));

    const alert = await scope.findByRole('alert');
    const text = alert.textContent ?? '';
    for (const needle of [
      /Sorumluluk alanı/i,
      /İşi yapan \(R\)/i,
      /Karar sahibi/i,
      /Onaylayan/i,
      /Eskalasyon/i,
    ]) {
      expect(text, `zorunlu alan hatası eksik: ${needle}`).toMatch(needle);
    }
    expect(text, 'hata metni Türkçe "boş bırakılamaz" ifadesini taşımıyor').toMatch(
      /boş bırakılamaz/i,
    );
    expect(fn(s, 'all')().length, 'boş form kaydedildi').toBe(before);
    expect(window.localStorage.getItem(GOV_KEY), 'boş form kalıcı bayt’ları değiştirdi').toBe(
      rawBefore,
    );
  }, UI_TIMEOUT_MS);

  it('V12. arayüzden soru kaydı oluşturulur; alan bütünlüğü sözleşmesi korunur', async () => {
    const user = userEvent.setup();
    const s = await store();
    const { container } = await renderManagement();
    const scope = within(container);

    await user.click(scope.getByRole('tab', { name: /Kurumsal Sorular/i }));
    await user.click(scope.getByRole('button', { name: /Yeni soru kaydı/i }));

    const QUESTION = 'Arayüzden eklenen kurumsal soru 4471?';
    created.push('__ui_question__');

    // Numaralandırmalar KANONİK etiketleriyle sunulur (mevcut sözleşme korunur).
    const categorySelect = scope.getByLabelText(/Kategori/i) as HTMLSelectElement;
    const answerSelect = scope.getByLabelText(/Cevap tipi/i) as HTMLSelectElement;
    const reviewSelect = scope.getByLabelText(/İnceleme durumu/i) as HTMLSelectElement;
    expect(
      Array.from(categorySelect.options).map((o) => o.value).filter(Boolean).sort(),
      'kategori numaralandırması kanonik listeyle uyuşmuyor',
    ).toEqual([...QUESTION_CATEGORIES].sort());
    expect(
      Array.from(answerSelect.options).map((o) => o.text),
      'cevap tipi Türkçe etiketleri kaybolmuş',
    ).toEqual(expect.arrayContaining([ANSWER_TYPE_LABELS.TEXT, ANSWER_TYPE_LABELS.DECISION]));
    expect(
      Array.from(reviewSelect.options).map((o) => o.text),
      'inceleme durumu Türkçe etiketleri kaybolmuş',
    ).toEqual(expect.arrayContaining([REVIEW_STATUS_LABELS.NOT_REVIEWED]));

    await user.selectOptions(categorySelect, 'GOVERNANCE');
    await user.type(scope.getByLabelText(/^Soru/i), QUESTION);
    await user.type(scope.getByLabelText(/^Sahip/i), 'Yönetici');
    await user.type(
      scope.getByLabelText(labelRe(TR_ROLE_LABELS.A)),
      'Patron / Yatırımcı',
    );
    await user.type(scope.getByLabelText(/^Onaylayan/i), 'Patron / Yatırımcı');
    await user.type(scope.getByLabelText(/Kanıt gereksinimi/i), 'Yönetim kurulu kararı');
    await user.type(scope.getByLabelText(/Karar etkisi/i), 'Yetki dağılımı');
    await user.type(scope.getByLabelText(/Son tarih/i), '2027-03-31');
    await user.type(scope.getByLabelText(/Kaynak sistem/i), 'test-sistem');
    await user.type(scope.getByLabelText(/Kaynak referans/i), 'test-ref');
    await user.click(scope.getByRole('button', { name: /^Kaydet$/i }));

    await waitFor(() =>
      expect(container.textContent ?? '', 'soru kaydı tabloda görünmüyor').toContain(QUESTION),
    );

    const record = fn(s, 'questionRecords')().find((q) => q.question === QUESTION);
    expect(record, 'soru kaydı canlı koleksiyonda yok').toBeTruthy();
    created[created.indexOf('__ui_question__')] = String(record!.id);

    // `questionCompleteness` sözleşmesi DEĞİŞMEZ: aynı fonksiyon aynı kararı verir.
    const schema = await schemaModule();
    const projected = (schema.toEnterpriseQuestion as (r: unknown) => never)(record);
    expect(
      questionCompleteness(projected).complete,
      'tam doldurulmuş kayıt alan bütünlüğünden geçmedi',
    ).toBe(true);
    expect(
      questionCompleteness({ ...(projected as object), owner: '  ' } as never).missing,
      'alan bütünlüğü sözleşmesi bozulmuş',
    ).toContain('sahip');
  }, UI_TIMEOUT_MS);

  it('V13. Düzenle kaydı günceller; değişiklik kalıcı depoda ve raporda görünür', async () => {
    const user = userEvent.setup();
    const s = await store();
    const mod = await storeModule();
    const empty = exported<(id: string) => Record<string, unknown>>(
      mod,
      'emptyRaciRecord',
      'function',
    );
    const ID = 'gov_raci_v13';
    const AREA = 'Düzenlenecek alan 4471';
    const NEW_OWNER = 'Güncel Karar Sahibi 4471';

    mutate(() => {
      created.push(ID);
      fn(s, 'create')({
        ...empty(ID),
        area: AREA,
        responsible: ['Yönetici'],
        accountable: ['Patron / Yatırımcı'],
        consulted: [],
        informed: [],
        decisionOwner: 'Patron / Yatırımcı',
        approver: 'Patron / Yatırımcı',
        escalation: 'Genel Kurul',
        source: 'test',
      });
    });

    const { container } = await renderManagement();
    const scope = within(container);
    const row = Array.from(container.querySelectorAll('tbody tr')).find((tr) =>
      (tr.textContent ?? '').includes(AREA),
    );
    expect(row, 'düzenlenecek satır yönetim tablosunda yok').toBeTruthy();

    await user.click(within(row as HTMLElement).getByRole('button', { name: /Düzenle/i }));
    const ownerField = scope.getByLabelText(/Karar sahibi/i);
    await user.clear(ownerField);
    await user.type(ownerField, NEW_OWNER);
    await user.click(scope.getByRole('button', { name: /^Kaydet$/i }));

    await waitFor(() =>
      expect(fn(s, 'get')(ID)?.decisionOwner, 'güncelleme canlı koleksiyona işlenmedi').toBe(
        NEW_OWNER,
      ),
    );
    const rows = JSON.parse(window.localStorage.getItem(GOV_KEY) as string) as Array<
      Record<string, unknown>
    >;
    expect(
      rows.find((r) => r.id === ID)?.decisionOwner,
      'güncelleme kalıcı depoya yazılmadı',
    ).toBe(NEW_OWNER);
  }, UI_TIMEOUT_MS);

  it('V28. soru düzenleme "Kaynak alınma tarihi"ni ön DOLDURUR, değişmeden KORUR ve düzenlenmişi KALICI yazar', async () => {
    const user = userEvent.setup();
    const s = await store();
    const mod = await storeModule();
    const empty = exported<(id: string) => Record<string, unknown>>(
      mod,
      'emptyQuestionRecord',
      'function',
    );
    const liveQuestions = exported<
      () => Array<{ id: string; source: { retrievedAt: string | null } }>
    >(mod, 'liveEnterpriseQuestions', 'function');

    const ID = 'gov_q_v28';
    const QUESTION = 'Kaynak alınma tarihi korunuyor mu 4471?';
    /** Tohumlanmış kayıtların taşıdığı GERÇEK biçim (bkz. data/enterpriseQuestions). */
    const ORIGINAL = '2026-08-07';
    const EDITED = '2027-02-14';

    mutate(() => {
      created.push(ID);
      fn(s, 'create')({
        ...empty(ID),
        category: 'GOVERNANCE',
        question: QUESTION,
        owner: 'Yönetici',
        accountable: 'Patron / Yatırımcı',
        approver: 'Patron / Yatırımcı',
        answerType: 'TEXT',
        evidenceRequirement: 'Yönetim kurulu kararı',
        decisionImpact: 'Yetki dağılımı',
        dueDate: '2027-03-31',
        reviewStatus: 'NOT_REVIEWED',
        source: { system: 'test-sistem', ref: 'test-ref', retrievedAt: ORIGINAL, verified: true },
        gateCode: 'G3',
        answer: 'Test cevabı',
        notes: 'Test notu',
      });
    });

    const before = JSON.parse(JSON.stringify(fn(s, 'get')(ID))) as Record<string, unknown>;
    expect(
      (before.source as { retrievedAt: string | null }).retrievedAt,
      'ölçüm anlamsız — hazırlanan kayıt zaten tarihsiz',
    ).toBe(ORIGINAL);

    const openEdit = async (root: HTMLElement): Promise<void> => {
      const row = Array.from(root.querySelectorAll('tbody tr')).find((tr) =>
        (tr.textContent ?? '').includes(QUESTION),
      );
      expect(row, 'düzenlenecek soru satırı yönetim tablosunda yok').toBeTruthy();
      await user.click(within(row as HTMLElement).getByRole('button', { name: /Düzenle/i }));
    };

    const view = await renderManagement();
    const scope = within(view.container);
    await user.click(scope.getByRole('tab', { name: /Kurumsal Sorular/i }));
    await openEdit(view.container);

    // (a) ÖN DOLUM — mevcut, null OLMAYAN değer forma taşınır.
    const field = scope.getByLabelText(/Kaynak alınma tarihi/i) as HTMLInputElement;
    expect(
      field.value,
      'kaynak alınma tarihi forma ön DOLMUYOR — kayıttaki değer düzenleme yüzeyine hiç taşınmıyor',
    ).toBe(ORIGINAL);

    // (b) DEĞİŞTİRİLMEDEN kaydetmek değeri BAYT BAYT korur ve hiçbir alanı düşürmez.
    await user.click(scope.getByRole('button', { name: /^Kaydet$/i }));
    await waitFor(() =>
      expect(scope.queryByLabelText(/Kaynak alınma tarihi/i), 'form kaydetmede kapanmadı').toBeNull(),
    );
    const afterSave = fn(s, 'get')(ID) as unknown as Record<string, unknown>;
    expect(
      (afterSave.source as { retrievedAt: string | null }).retrievedAt,
      'değiştirilmeden kaydetmek mevcut kaynak alınma tarihini EZDİ — veri kaybı',
    ).toBe(ORIGINAL);
    // Kimlik, oluşturma damgası ve diğer alanlar AYNEN durur (yalnız updatedAt tazelenir).
    for (const key of Object.keys(before)) {
      if (key === 'updatedAt') continue;
      expect(afterSave[key], `kaydetme "${key}" alanını değiştirdi`).toEqual(before[key]);
    }

    // (c) DÜZENLENEBİLİR ve düzenlenen değer kalıcı olur.
    await openEdit(view.container);
    const editField = scope.getByLabelText(/Kaynak alınma tarihi/i) as HTMLInputElement;
    fireEvent.change(editField, { target: { value: EDITED } });
    expect(editField.value, 'alan düzenlenemiyor — denetim değeri kabul etmedi').toBe(EDITED);
    await user.click(scope.getByRole('button', { name: /^Kaydet$/i }));

    await waitFor(() =>
      expect(
        (fn(s, 'get')(ID) as unknown as { source: { retrievedAt: string | null } }).source
          .retrievedAt,
        'düzenlenen kaynak alınma tarihi canlı koleksiyona işlenmedi',
      ).toBe(EDITED),
    );

    // Kalıcı bayt'lar ve PAYLAŞILAN canlı rapor projeksiyonu aynı değeri görür.
    const rows = JSON.parse(window.localStorage.getItem(GOV_KEY) as string) as Array<
      Record<string, unknown>
    >;
    expect(
      (rows.find((r) => r.id === ID)?.source as { retrievedAt?: string } | undefined)?.retrievedAt,
      'kaynak alınma tarihi kalıcı depoya yazılmadı',
    ).toBe(EDITED);
    expect(
      liveQuestions().find((q) => q.id === ID)?.source.retrievedAt,
      'canlı soru rapor projeksiyonu düzenlenen tarihi görmüyor',
    ).toBe(EDITED);

    // (d) SAYFA YENİDEN MONTAJI — değer yeni bir montajda da ön dolar.
    view.unmount();
    const remount = await renderManagement();
    const rescope = within(remount.container);
    await user.click(rescope.getByRole('tab', { name: /Kurumsal Sorular/i }));
    await openEdit(remount.container);
    expect(
      (rescope.getByLabelText(/Kaynak alınma tarihi/i) as HTMLInputElement).value,
      'yeniden montajda düzenlenen tarih ön dolmuyor',
    ).toBe(EDITED);
  }, UI_TIMEOUT_MS);
});

/* ================================================================== */
/* D. Erişilebilir silme onayı                                          */
/* ================================================================== */

describe('Silme onayı — erişilebilir, iptal edilebilir, odak sözleşmeli', () => {
  async function seedRow(id: string, area: string) {
    const s = await store();
    const mod = await storeModule();
    const empty = exported<(x: string) => Record<string, unknown>>(
      mod,
      'emptyRaciRecord',
      'function',
    );
    mutate(() => {
      created.push(id);
      fn(s, 'create')({
        ...empty(id),
        area,
        responsible: ['Yönetici'],
        accountable: ['Patron / Yatırımcı'],
        consulted: [],
        informed: [],
        decisionOwner: 'Patron / Yatırımcı',
        approver: 'Patron / Yatırımcı',
        escalation: 'Genel Kurul',
        source: 'test',
      });
    });
    return s;
  }

  function deleteButtonFor(container: HTMLElement, area: string): HTMLButtonElement {
    const row = Array.from(container.querySelectorAll('tbody tr')).find((tr) =>
      (tr.textContent ?? '').includes(area),
    );
    expect(row, `silinecek satır yok: ${area}`).toBeTruthy();
    return within(row as HTMLElement).getByRole('button', { name: /^Sil$/i }) as HTMLButtonElement;
  }

  it('V14. Escape onayı iptal eder, hiçbir kayıt silinmez ve odak tetikleyiciye DÖNER', async () => {
    const user = userEvent.setup();
    const AREA = 'Escape ile korunacak alan 4471';
    const s = await seedRow('gov_raci_v14', AREA);
    const before = fn(s, 'all')().length;

    const { container } = await renderManagement();
    const trigger = deleteButtonFor(container, AREA);
    await user.click(trigger);

    const dialog = await within(document.body).findByRole('alertdialog');
    expect(
      dialog.getAttribute('aria-modal'),
      'onay diyaloğu modal olarak bildirilmiyor',
    ).toBe('true');
    expect(
      dialog.getAttribute('aria-label') || dialog.getAttribute('aria-labelledby'),
      'onay diyaloğunun erişilebilir adı yok',
    ).toBeTruthy();
    expect(dialog.textContent ?? '', 'onay metni Türkçe değil').toMatch(/sil/i);

    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(
        within(document.body).queryByRole('alertdialog'),
        'Escape onayı kapatmadı',
      ).toBeNull(),
    );
    expect(fn(s, 'all')().length, 'Escape sonrası kayıt silinmiş').toBe(before);
    expect(document.activeElement, 'odak tetikleyici Sil düğmesine dönmedi').toBe(trigger);
  }, UI_TIMEOUT_MS);

  it('V15. Vazgeç mutasyonsuz kapatır; onaylandığında kayıt GERÇEKTEN silinir', async () => {
    const user = userEvent.setup();
    const AREA = 'Onayla silinecek alan 4471';
    const s = await seedRow('gov_raci_v15', AREA);
    const before = fn(s, 'all')().length;

    const { container } = await renderManagement();
    const trigger = deleteButtonFor(container, AREA);

    await user.click(trigger);
    await user.click(
      within(await within(document.body).findByRole('alertdialog')).getByRole('button', {
        name: /Vazgeç/i,
      }),
    );
    await waitFor(() =>
      expect(within(document.body).queryByRole('alertdialog')).toBeNull(),
    );
    expect(fn(s, 'all')().length, 'Vazgeç kayıt sildi').toBe(before);
    expect(document.activeElement, 'Vazgeç sonrası odak tetikleyiciye dönmedi').toBe(trigger);

    await user.click(deleteButtonFor(container, AREA));
    await user.click(
      within(await within(document.body).findByRole('alertdialog')).getByRole('button', {
        name: /Evet, sil/i,
      }),
    );
    await waitFor(() =>
      expect(fn(s, 'all')().length, 'onaylanan silme uygulanmadı').toBe(before - 1),
    );
    created.splice(created.indexOf('gov_raci_v15'), 1);
    const rows = JSON.parse(window.localStorage.getItem(GOV_KEY) as string) as Array<
      Record<string, unknown>
    >;
    expect(
      rows.some((r) => r.id === 'gov_raci_v15'),
      'silme kalıcı depoya yansımadı',
    ).toBe(false);
  }, UI_TIMEOUT_MS);
});

/* ================================================================== */
/* E. Türkçe UX + ConceptHelp                                          */
/* ================================================================== */

describe('Türkçe birincil etiketler ve glyph-only ConceptHelp', () => {
  it('V16. RACI raporu Türkçe rol etiketleri kullanır; İngilizce kavram yalnız yardım panelindedir', async () => {
    const user = userEvent.setup();
    const { container } = renderAt(RACI_REPORT);
    await within(container).findByRole('heading', { level: 1 });

    const headers = tableHeaderTexts(container);
    for (const label of Object.values(TR_ROLE_LABELS)) {
      expect(headers, `Türkçe rol sütunu yok: ${label}`).toContain(label);
    }
    for (const h of headers) {
      expect(h, `İngilizce rol sütunu birincil etiket olarak duruyor: ${h}`).not.toMatch(
        EN_CONCEPT_WORDS,
      );
    }

    // Panel KAPALIYKEN İngilizce kavram sözcüğü sayfada hiç görünmemeli.
    expect(
      container.textContent ?? '',
      'İngilizce RACI kavramı yardım paneli dışında sızıyor',
    ).not.toMatch(EN_CONCEPT_WORDS);

    // Kavram YALNIZCA glyph-only ConceptHelp üzerinden açıklanır.
    const triggers = conceptHelpTriggers(container);
    expect(triggers.length, 'RACI kavram yardımı tetikleyicisi yok').toBeGreaterThan(0);
    const trigger = triggers[0];
    expect((trigger.textContent ?? '').trim(), 'tetikleyici im glyph değil').toMatch(/^[?!]$/);
    expect(
      trigger.getAttribute('aria-label') ?? '',
      'glyph tetikleyicinin Türkçe erişilebilir adı yok',
    ).toMatch(/kavram yardımı/i);

    await user.click(trigger);
    const panel = await within(container).findByRole('dialog');
    const panelText = panel.textContent ?? '';
    for (const part of ['Nedir?', 'Ne işe yarar?', 'Nasıl kullanılır?']) {
      expect(panelText, `kavram yardımı ${part} bölümünü taşımıyor`).toContain(part);
    }
    expect(
      panelText,
      'yardım paneli özgün RACI kavramını (R/A/C/I) hiç açıklamıyor',
    ).toMatch(EN_CONCEPT_WORDS);
  });

  it('V17. Kurumsal Sorular raporu ve yönetim formu Türkçe birincil etiket kullanır', async () => {
    const q = renderAt(QUESTION_REPORT);
    await within(q.container).findByRole('heading', { level: 1 });
    const qHeaders = tableHeaderTexts(q.container);
    expect(qHeaders, 'soru tablosunda Türkçe hesap veren sütunu yok').toContain(
      TR_ROLE_LABELS.A,
    );
    for (const h of qHeaders) {
      expect(h, `İngilizce sütun etiketi: ${h}`).not.toMatch(EN_CONCEPT_WORDS);
    }
    cleanup();

    const user = userEvent.setup();
    const { container } = await renderManagement();
    // Etiketler ancak form açıkken vardır; kapalı bir ekranda "İngilizce etiket
    // yok" demek boş bir iddia olurdu. Her iki bölümün formu da açılır.
    await user.click(within(container).getByRole('button', { name: /Yeni RACI kaydı/i }));
    const raciLabels = formLabelTexts(container);
    await user.click(within(container).getByRole('tab', { name: /Kurumsal Sorular/i }));
    await user.click(within(container).getByRole('button', { name: /Yeni soru kaydı/i }));
    const labels = [...raciLabels, ...formLabelTexts(container)];
    expect(labels.length, 'yönetim formunda hiç etiketli alan yok').toBeGreaterThan(10);
    for (const l of labels) {
      expect(l, `İngilizce form etiketi: ${l}`).not.toMatch(EN_CONCEPT_WORDS);
    }
    expect(
      labels.join(' | '),
      'yönetim formunda Türkçe "Hesap veren (A)" etiketi yok',
    ).toContain(TR_ROLE_LABELS.A);
  }, UI_TIMEOUT_MS);
});

/* ================================================================== */
/* F. Mobil / dokunma / tablo yapısal sözleşmesi                        */
/* ================================================================== */

describe('320px, dokunma hedefi ve tablo-yerel kaydırma sözleşmesi', () => {
  it('V18. yönetim ekranındaki her veri tablosu YALNIZ .tbl-wrap içinde kayar', async () => {
    const { container } = await renderManagement();
    const tables = Array.from(container.querySelectorAll('table.data'));
    expect(tables.length, 'yönetim ekranında veri tablosu yok').toBeGreaterThan(0);
    for (const t of tables) {
      expect(
        t.parentElement?.classList.contains('tbl-wrap'),
        'tablo .tbl-wrap kabında değil — sayfa yatay taşar',
      ).toBe(true);
      expect(t.querySelector('caption'), 'etiketsiz veri tablosu').toBeTruthy();
    }
    expect(cssRuleBodies('.tbl-wrap').join(';')).toMatch(/overflow-x:\s*auto/);
    // Kök taşma engeli (correction5 sözleşmesi) korunur.
    expect(cssRuleBodies('.grid2>*').join(';'), 'correction5 min-width:0 kuralı kayboldu').toMatch(
      /min-width:\s*0/,
    );
  });

  it('V19. yönetim ekranındaki tüm etkileşim hedefleri 44x44 sözleşmesini karşılar', async () => {
    const { container } = await renderManagement();
    expectTouchTarget('.ent-rowactions .btn');
    expectTouchTarget('.ent-asmactions .btn');
    expectTouchTarget('.concept-help');

    // Sözleşme yalnız CSS'te değil, GERÇEK düğmelerde de geçerli olmalı: her
    // eylem düğmesi 44px kuralı taşıyan bir kapta yaşamalıdır.
    const covered = ['ent-rowactions', 'ent-asmactions', 'concept-help', 'gov-tab'];
    const buttons = Array.from(container.querySelectorAll('.gov-page button'));
    expect(buttons.length, 'yönetim ekranında etkileşim düğmesi yok').toBeGreaterThan(0);
    for (const b of buttons) {
      const ok =
        covered.some((c) => b.classList.contains(c)) ||
        covered.some((c) => b.closest(`.${c}`) !== null);
      expect(ok, `44px kapsamı dışında düğme: "${(b.textContent ?? '').trim()}"`).toBe(true);
    }
    expectTouchTarget('.gov-tab');
  });

  it('V27. yönetim formlarındaki HER girdi/seçim/çok satırlı alan 44px yapısal tabanı taşır', async () => {
    const user = userEvent.setup();
    const { container } = await renderManagement();

    /**
     * V19 "tüm etkileşim hedefleri" DİYOR ama yalnızca `button` düğümlerini
     * sayıyordu: bir kullanıcının en çok dokunduğu yüzey olan FORM DENETİMLERİ
     * ölçünün tamamen dışındaydı. Burada iki bölümün formu da açılır ve
     * denetimler GERÇEKTEN sayılır.
     */
    await user.click(within(container).getByRole('button', { name: /Yeni RACI kaydı/i }));
    const raciControls = expectControlsCovered(container, 'RACI');
    expect(
      raciControls.some((c) => c.tagName === 'INPUT'),
      'RACI formunda metin girdisi sayılamadı',
    ).toBe(true);
    expect(
      raciControls.some((c) => c.tagName === 'TEXTAREA'),
      'RACI formunda çok satırlı alan sayılamadı',
    ).toBe(true);

    await user.click(within(container).getByRole('tab', { name: /Kurumsal Sorular/i }));
    await user.click(within(container).getByRole('button', { name: /Yeni soru kaydı/i }));
    const questionControls = expectControlsCovered(container, 'Kurumsal soru');
    expect(
      questionControls.some((c) => c.tagName === 'SELECT'),
      'soru formunda seçim denetimi sayılamadı',
    ).toBe(true);
    expect(
      questionControls.some((c) => (c as HTMLInputElement).type === 'checkbox'),
      'soru formunda onay kutusu sayılamadı',
    ).toBe(true);

    expect(
      raciControls.length + questionControls.length,
      'yönetim formlarında sayılan denetim beklenenden az',
    ).toBeGreaterThan(20);

    // Kapsam tek başına BOŞ bir sözdür: kurallar tabanı GERÇEKTEN bildirmeli.
    for (const sel of FORM_CONTROL_RULES) expectMinTarget(sel);

    // Kırpma YOK ve correction5 sözleşmeleri KORUNUR.
    expect(cssRuleBodies('.grid2>*').join(';'), 'correction5 min-width:0 kuralı kayboldu').toMatch(
      /min-width:\s*0/,
    );
    expect(
      cssRuleBodies('.ent-form>*').join(';'),
      'ızgara öğesi taban sıfırlaması kayboldu — uzun etiket formu iter',
    ).toMatch(/min-width:\s*0/);
    for (const sel of FORM_CONTROL_RULES) {
      expect(
        cssRuleBodies(sel).join(';'),
        `${sel} taşmayı KIRPARAK gizliyor — sözleşme kaydırmadır`,
      ).not.toMatch(/overflow[^:]*:\s*hidden/);
    }

    // Çok satırlı alanın DAHA BÜYÜK tabanı 44px'e düşürülmemeli.
    expect(
      pxValue(cssRuleBodies('.ent-asmtextarea'), 'min-height')!,
      'çok satırlı varsayım alanının 96px tabanı düştü',
    ).toBeGreaterThanOrEqual(96);
    expect(
      pxValue(cssRuleBodies('.gov-page .ent-form .field textarea'), 'min-height')!,
      'çok satırlı alanın tabanı 44px’e DÜŞÜRÜLMÜŞ — kullanılabilirlik geriledi',
    ).toBeGreaterThanOrEqual(96);
  }, UI_TIMEOUT_MS);
});

/* ================================================================== */
/* G. Kurtarma paneli — küresel görünürlük                              */
/* ================================================================== */

describe('Koruma modu — yönetişim katmanı küresel kurtarma panelinde görünür', () => {
  it('V20. governanceRecords engeli RecoveryPanel’de KENDİ Türkçe katman adıyla listelenir', async () => {
    await storeModule();
    /**
     * Hazırlık okuyucusu KARARLI bir nesne döndürmelidir. Her çağrıda yeni nesne
     * üretilseydi `getRuntimeReadiness()` önbelleği hiç tutmaz, useSyncExternalStore
     * her render'da farklı anlık görüntü görür ve sonsuz döngüye girerdi — bu,
     * ürünün değil taklit okuyucunun kusuru olurdu.
     */
    const blockedReadiness = {
      status: 'blocked',
      reason: 'corrupt-payload',
      quarantineKey: GOV_QUARANTINE_KEY,
      quarantine: { status: 'not-attempted' },
      salvageable: [],
    };
    const restore = (
      runtime as unknown as {
        registerRepositoryReadiness: (l: string, r: () => unknown) => () => void;
      }
    ).registerRepositoryReadiness('governanceRecords', () => blockedReadiness);
    try {
      const readiness = runtime.getRuntimeReadiness() as unknown as {
        status: string;
        blockages: Array<{ layer: string; layerLabel: string; reason: string }>;
      };
      expect(readiness.status, 'yönetişim engeli küresel hazırlığı engellemiyor').toBe('blocked');
      const blockage = readiness.blockages.find((b) => b.layer === 'governanceRecords');
      expect(blockage, 'governanceRecords görünür bir katman olarak listelenmiyor').toBeTruthy();
      expect(blockage!.layerLabel, 'katmanın Türkçe adı yok').toMatch(/veri katmanı/i);
      expect(blockage!.reason, 'makine okunur sebep kodu yok').toBe('corrupt-payload');

      const { container } = renderAt('/dashboard');
      const panel = await within(container).findByRole('alert');
      expect(panel.textContent ?? '', 'kurtarma paneli koruma modunu bildirmiyor').toMatch(
        /Koruma modu/i,
      );
      expect(
        panel.textContent ?? '',
        'kurtarma paneli yönetişim katmanını göstermiyor',
      ).toContain(blockage!.layerLabel);
    } finally {
      restore();
    }
  });

  it('V21. eski ÜÇ katmanlı anlık görüntü yüzeyi genişletilmez', async () => {
    await storeModule();
    expect(
      Object.keys(runtime.getRepositoryReadinessSnapshot()).sort(),
      'yayımlanmış üç katmanlı yüzey yönetişim katmanıyla genişletilmiş',
    ).toEqual(['decisions', 'items', 'smartGoals']);
  });
});

/* ================================================================== */
/* H. Modül grafiği — kalıcılık, karantina, tohum izni                  */
/* ================================================================== */

describe('Kalıcılık, karantina ve tohum izni — taze modül grafiğinde', () => {
  async function bootGovernance(scenario: 'ready' | 'uninitialized' = 'ready'): Promise<{
    rt: typeof import('../services/runtimeReadiness');
    mod: Exports;
  }> {
    vi.resetModules();
    const rt = (await import(
      '../services/runtimeReadiness'
    )) as typeof import('../services/runtimeReadiness');
    if (scenario === 'ready') rt.declareTestRuntimeReady();
    const mod = await loadModule(SERVICE_MODULES, STORE_PATH, MISSING_STORE);
    return { rt, mod };
  }

  it('V22. oluşturulan kayıt TAZE bir depo örneğinde (yeniden yükleme) hayatta kalır', async () => {
    window.localStorage.clear();
    const first = await bootGovernance('ready');
    const s1 = first.mod.governanceRecordStore as StoreLike;
    const empty = first.mod.emptyRaciRecord as (id: string) => Record<string, unknown>;

    const ID = 'gov_reload_9001';
    const AREA = 'Yeniden yükleme alanı 9001';
    fn(s1, 'create')({
      ...empty(ID),
      area: AREA,
      responsible: ['Yönetici'],
      accountable: ['Patron / Yatırımcı'],
      consulted: [],
      informed: [],
      decisionOwner: 'Patron / Yatırımcı',
      approver: 'Patron / Yatırımcı',
      escalation: 'Genel Kurul',
      source: 'test',
    });
    expect(fn(s1, 'get')(ID), 'kayıt ilk örnekte oluşmadı').toBeTruthy();

    // Yeniden yükleme: modül grafiği sıfırlanır, localStorage AYNEN kalır.
    const second = await bootGovernance('ready');
    const s2 = second.mod.governanceRecordStore as StoreLike;
    expect(s2, 'ikinci örnek aynı nesne — yeniden yükleme taklit edilmemiş').not.toBe(s1);
    const reloaded = fn(s2, 'get')(ID);
    expect(reloaded, 'kayıt yeniden yüklemede kayboldu — kalıcılık yok').toBeTruthy();
    expect(reloaded!.area, 'yeniden yüklenen kayıt bozulmuş').toBe(AREA);

    // Silme de kalıcıdır.
    fn(s2, 'remove')(ID);
    const third = await bootGovernance('ready');
    expect(
      fn(third.mod.governanceRecordStore as StoreLike, 'get')(ID),
      'silinen kayıt yeniden yüklemede geri geldi',
    ).toBeUndefined();
  });

  it('V23. bozuk yük KARANTİNAYA alınır, tohumla EZİLMEZ ve yazma kapanır', async () => {
    window.localStorage.clear();
    const CORRUPT = '{"bu": "bir dizi değil"}';
    window.localStorage.setItem(GOV_KEY, CORRUPT);

    const { rt, mod } = await bootGovernance('ready');
    const readiness = (
      mod.getGovernanceRecordsReadiness as () => { status: string; reason?: string }
    )();
    expect(readiness.status, 'bozuk yük engel üretmedi').toBe('blocked');
    expect(readiness.reason, 'engel sebebi bozuk yük değil').toBe('corrupt-payload');

    // Ham bayt'lar KORUNUR: tohum ASLA üzerine yazmaz.
    expect(
      window.localStorage.getItem(GOV_KEY),
      'bozuk kullanıcı verisi tohumla EZİLDİ',
    ).toBe(CORRUPT);
    expect(
      window.localStorage.getItem(GOV_QUARANTINE_KEY),
      'ham veri karantinaya alınmadı',
    ).toBe(CORRUPT);

    // Küresel hazırlık engellenir ve yazma programatik olarak reddedilir.
    const global = rt.getRuntimeReadiness();
    expect(global.status, 'bozuk yönetişim yükü küresel hazırlığı engellemiyor').toBe('blocked');
    expect(
      global.blockages.map((b) => b.layer),
      'governanceRecords engeli küresel hazırlıkta görünmüyor',
    ).toContain('governanceRecords');

    const s = mod.governanceRecordStore as StoreLike;
    const empty = mod.emptyRaciRecord as (id: string) => Record<string, unknown>;
    expect(
      () => fn(s, 'create')({ ...empty('gov_blocked'), area: 'x' }),
      'engelli katmanda yazma sessizce geçti',
    ).toThrow();
    expect(window.localStorage.getItem(GOV_KEY), 'engelli katmanda bayt değişti').toBe(CORRUPT);
  });

  it('V24. hazırlık BELİRLENMEMİŞKEN yönetişim anahtarı hiç yazılmaz', async () => {
    window.localStorage.clear();
    const { rt, mod } = await bootGovernance('uninitialized');
    expect(rt.getRuntimeReadiness().status).toBe('uninitialized');
    expect(mod.governanceRecordStore, 'depo yayımlanmıyor').toBeTruthy();

    expect(
      window.localStorage.getItem(GOV_KEY),
      'başlatılmamış durumda yönetişim tohumu yazıldı',
    ).toBeNull();
    expect(
      window.localStorage.getItem(GOV_QUARANTINE_KEY),
      'başlatılmamış durumda karantina anahtarı üretildi',
    ).toBeNull();
  });

  it('V25. hazırlık READY iken tohum BİR KEZ yazılır ve mevcut veri korunur', async () => {
    window.localStorage.clear();
    const { mod } = await bootGovernance('ready');
    const raw = window.localStorage.getItem(GOV_KEY);
    expect(raw, 'hazır durumda yönetişim tohumu yazılmadı').not.toBeNull();
    const seeded = JSON.parse(raw as string) as Array<Record<string, unknown>>;
    expect(seeded.length, 'tohum boş').toBe(RACI_ROWS.length + ENTERPRISE_QUESTIONS.length);
    expect(new Set(seeded.map((r) => r.id)).size, 'tohumda yinelenen kimlik').toBe(seeded.length);

    // Var olan kullanıcı verisi ikinci açılışta YENİDEN YAZILMAZ.
    const s = mod.governanceRecordStore as StoreLike;
    fn(s, 'remove')(String(seeded[0].id));
    const after = window.localStorage.getItem(GOV_KEY);
    const second = await bootGovernance('ready');
    expect(
      window.localStorage.getItem(GOV_KEY),
      'ikinci açılış kullanıcının bayt’larını yeniden tohumladı',
    ).toBe(after);
    expect(
      (second.mod.governanceRecordStore as StoreLike).all!().length,
      'silinen kayıt tohumla geri geldi',
    ).toBe(seeded.length - 1);
  });

  it('V26. yönetişim katmanı ÇEKİRDEK depo değerlendirmesinde kaydolur (gezinmeye bağlı değil)', async () => {
    vi.resetModules();
    window.localStorage.clear();
    const rt = (await import(
      '../services/runtimeReadiness'
    )) as typeof import('../services/runtimeReadiness');
    rt.declareTestRuntimeReady();

    // Yalnızca çekirdek depo modülü yüklenir; hiçbir route/sayfa gezilmez.
    await import('../services/store');

    const readiness = rt.getRuntimeReadiness();
    expect(readiness.status, 'çekirdek depo yüklenince hazırlık bozuldu').toBe('ready');
    expect(
      window.localStorage.getItem(GOV_KEY),
      'çekirdek depo yönetişim katmanını hiç bağlamamış — anahtar yok',
    ).not.toBeNull();

    // Kayıt GERÇEKTEN bağlı mı: taklit reader ile değil, gerçek engelle ölçülür.
    vi.resetModules();
    window.localStorage.clear();
    window.localStorage.setItem(GOV_KEY, 'bu json değil');
    const rt2 = (await import(
      '../services/runtimeReadiness'
    )) as typeof import('../services/runtimeReadiness');
    rt2.declareTestRuntimeReady();
    await import('../services/store');
    const blocked = rt2.getRuntimeReadiness();
    expect(
      blocked.blockages.map((b) => b.layer),
      'çekirdek depo değerlendirmesinde yönetişim engeli görünmüyor — katman route’a bağlı',
    ).toContain('governanceRecords');
  });

  it('V29. düzenlenen kaynak alınma tarihi TAZE depo örneğinde ve canlı projeksiyonda hayatta kalır', async () => {
    window.localStorage.clear();
    const first = await bootGovernance('ready');
    const s1 = first.mod.governanceRecordStore as StoreLike;
    const empty = first.mod.emptyQuestionRecord as (id: string) => Record<string, unknown>;

    const ID = 'gov_q_retrieved_9002';
    const ORIGINAL = '2026-08-07';
    const EDITED = '2027-02-14';

    fn(s1, 'create')({
      ...empty(ID),
      category: 'GOVERNANCE',
      question: 'Kaynak tarihi kalıcılığı 9002?',
      owner: 'Yönetici',
      accountable: 'Patron / Yatırımcı',
      approver: 'Patron / Yatırımcı',
      evidenceRequirement: 'Kanıt',
      decisionImpact: 'Etki',
      dueDate: '2027-03-31',
      source: { system: 'test-sistem', ref: 'test-ref', retrievedAt: ORIGINAL, verified: true },
    });

    /**
     * Yönetim ekranının kaydetme yolu `source` nesnesini BÜTÜN olarak yazar;
     * parça güncelleme taklit edilmez, aynı şekil kullanılır.
     */
    fn(s1, 'update')(ID, {
      source: { system: 'test-sistem', ref: 'test-ref', retrievedAt: EDITED, verified: true },
    } as never);

    const second = await bootGovernance('ready');
    const s2 = second.mod.governanceRecordStore as StoreLike;
    expect(s2, 'ikinci örnek aynı nesne — yeniden yükleme taklit edilmemiş').not.toBe(s1);
    expect(
      (fn(s2, 'get')(ID) as unknown as { source: { retrievedAt: string | null } } | undefined)
        ?.source.retrievedAt,
      'kaynak alınma tarihi yeniden yüklemede kayboldu',
    ).toBe(EDITED);

    const live = (
      second.mod.liveEnterpriseQuestions as () => Array<{
        id: string;
        source: { retrievedAt: string | null };
      }>
    )();
    expect(
      live.find((q) => q.id === ID)?.source.retrievedAt,
      'taze canlı rapor projeksiyonu kaynak alınma tarihini görmüyor',
    ).toBe(EDITED);
  });
});
