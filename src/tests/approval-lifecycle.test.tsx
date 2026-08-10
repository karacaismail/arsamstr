import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../app/App';
import { RequestStatus, type ApprovalEvent, type Delegation, type SpendRequest } from '../domain/approvals';
import { BudgetOrigin, BudgetProvenance, type BudgetLine } from '../domain/budget';
import { RoleScope } from '../domain/enums';

/**
 * GAP 2 — GERÇEK harcama/onay yaşam döngüsü.
 *
 * Gereksinim dayanağı: orijinal istek satır 10 — harcama onayları, bütçeleme ve
 * yetki/sorumluluk matrisi. Bugün /onay-yetki yalnızca statik dizileri okur ve
 * tek değişen şey seçili aktördür: uygulanan geçiş, kalıcı yaşam döngüsü ve
 * append-only olay defteri YOKTUR.
 *
 * Bu koşum, DÜZELTME ÖNCESİ mevcut 80 yollu uygulamaya karşı KIRMIZI olmalıdır.
 *
 * DÜRÜSTLÜK SINIRI (burada da sınanır): bu yerel bir frontend kontrol düzlemi
 * prototipidir — sunucu tarafı güvenli yetkilendirme, ödeme icrası,
 * değiştirilemez sunucu denetim kaydı, dağıtım veya üretim RBAC'ı DEĞİLDİR.
 */

vi.mock('echarts', () => ({
  init: () => ({ setOption() {}, resize() {}, dispose() {}, on() {} }),
  graphic: { clipRectByRect: () => ({}) },
}));

/** Ürün modülleri henüz yokken davranış iddiası ile kırılmak için değişken yol. */
const WORKFLOW_PATH = '../domain/approvalWorkflow';
const STORE_PATH = '../services/approvalStore';

type Api = Record<string, unknown>;

async function load(path: string): Promise<Api> {
  try {
    return (await import(/* @vite-ignore */ path)) as Api;
  } catch (err) {
    return { __missing: `${path} yüklenemedi: ${String(err)}` };
  }
}

function fn(api: Api, name: string): (...args: never[]) => unknown {
  expect(
    typeof api[name],
    `${name} dışa aktarılmıyor (${String(api.__missing ?? 'modül yüklendi ama yüzey eksik')})`,
  ).toBe('function');
  return api[name] as (...args: never[]) => unknown;
}

function obj(api: Api, name: string): Record<string, unknown> {
  expect(
    api[name] != null && typeof api[name] === 'object',
    `${name} dışa aktarılmıyor (${String(api.__missing ?? 'modül yüklendi ama yüzey eksik')})`,
  ).toBe(true);
  return api[name] as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Sabit kurgu — tüm tarihler AÇIK verilir; gizli saat kullanılmaz.
// ---------------------------------------------------------------------------

const POLICY_V = 'AP-2026.1';

/**
 * Onay artık GERÇEK bir bütçe kalemine bakar. Bu kurgu, akış testlerine AÇIK
 * bütçe bağlamı verir: tutarı bilerek geniştir, çünkü bu dosyanın konusu bütçe
 * yetersizliği değil yaşam döngüsü, SoD ve vekâlettir (bütçe sınırının kendisi
 * budget-approval-integration koşumunda sınanır).
 */
const TEST_LINE: BudgetLine = {
  id: 'bl_wf',
  name: 'Yaşam döngüsü test bütçesi',
  category: 'OPEX',
  period: '2026-Q3',
  allocated: 5_000_000,
  currency: 'TRY',
  note: null,
  provenance: BudgetProvenance.USER_ASSUMPTION,
  origin: BudgetOrigin.BROWSER_LOCAL,
  createdAt: '2026-08-01',
};

const draft = (over: Partial<SpendRequest> = {}): SpendRequest => ({
  id: 'req_wf_1',
  budgetLineId: 'bl_wf',
  title: 'Test harcaması',
  amount: 40_000,
  currency: 'TRY',
  category: 'OPEX',
  vendor: 'Tedarikçi Z',
  budgetLine: 'OPEX / Test',
  budgetAvailable: true,
  requestedBy: 'Ayşe (İdari)',
  requestedByRole: RoleScope.MANAGER_ONLY,
  requestedAt: '2026-08-01',
  needBy: '2026-08-20',
  evidenceRefs: ['teklif/z.pdf'],
  status: RequestStatus.DRAFT,
  emergency: false,
  policyVersion: POLICY_V,
  relatedRequestIds: [],
  notes: null,
  ...over,
});

const AYSE = { name: 'Ayşe (İdari)', role: RoleScope.MANAGER_ONLY };
const YONETICI = { name: 'Yönetici', role: RoleScope.EXECUTIVE_MANAGER };
const PATRON = { name: 'Patron / Yatırımcı', role: RoleScope.INVESTOR_OWNER };
const MUHASEBE = { name: 'Muhasebe', role: RoleScope.MANAGER_ONLY };

const state = (
  requests: SpendRequest[],
  events: ApprovalEvent[] = [],
  delegations: Delegation[] = [],
  budgetLines: BudgetLine[] = [TEST_LINE],
) => ({ requests, events, delegations, budgetLines });

interface Denied {
  ok: false;
  reasons: string[];
}
interface Applied {
  ok: true;
  state: {
    requests: SpendRequest[];
    events: ApprovalEvent[];
    delegations: Delegation[];
    // Bütçe kalemleri geçişin konusu değildir ama AYNEN taşınmalıdır: zincirlenen
    // bir sonraki geçiş kalemi çözemezse onay sessizce kapanırdı.
    budgetLines: BudgetLine[];
  };
  event: ApprovalEvent;
  request: SpendRequest;
}
type Res = Applied | Denied;

async function apply(
  st: ReturnType<typeof state>,
  cmd: Record<string, unknown>,
): Promise<Res> {
  const api = await load(WORKFLOW_PATH);
  return fn(api, 'applyTransition')(st as never, cmd as never) as Res;
}

function applied(r: Res): Applied {
  expect(r.ok, `geçiş uygulanmalıydı, reddedildi: ${r.ok ? '' : (r as Denied).reasons.join(' | ')}`).toBe(
    true,
  );
  return r as Applied;
}

function denied(r: Res, why: string): Denied {
  expect(r.ok, `geçiş reddedilmeliydi (${why})`).toBe(false);
  const d = r as Denied;
  expect(d.reasons.length, `${why}: gerekçe verilmedi`).toBeGreaterThan(0);
  return d;
}

// ---------------------------------------------------------------------------
// AL1–AL4 · Yaşam döngüsü ve append-only defter
// ---------------------------------------------------------------------------

describe('AL · DRAFT → REQUESTED → APPROVED → PAID yaşam döngüsü', () => {
  it('AL1. üç geçiş de uygulanır ve her başarılı geçiş yeni bir olay ekler', async () => {
    let st = state([draft()]);

    const submitted = applied(
      await apply(st, { kind: 'SUBMIT', requestId: 'req_wf_1', actor: AYSE, asOf: '2026-08-02' }),
    );
    expect(submitted.request.status).toBe(RequestStatus.REQUESTED);
    expect(submitted.state.events.length, 'gönderim olay eklemeli').toBe(1);
    expect(submitted.event.action).toBe('REQUEST');
    expect(submitted.event.actor).toBe(AYSE.name);
    st = submitted.state;

    const approved = applied(
      await apply(st, { kind: 'APPROVE', requestId: 'req_wf_1', actor: YONETICI, asOf: '2026-08-03' }),
    );
    expect(approved.request.status).toBe(RequestStatus.APPROVED);
    expect(approved.state.events.length, 'onay olay eklemeli').toBe(2);
    expect(approved.event.action).toBe('APPROVE');
    st = approved.state;

    const paid = applied(
      await apply(st, { kind: 'PAY', requestId: 'req_wf_1', actor: MUHASEBE, asOf: '2026-08-04' }),
    );
    expect(paid.request.status).toBe(RequestStatus.PAID);
    expect(paid.state.events.length, 'ödeme olay eklemeli').toBe(3);
    expect(paid.event.action).toBe('PAY');

    expect(
      paid.state.events.map((e) => e.action),
      'olay sırası kronolojik ve değişmez olmalı',
    ).toEqual(['REQUEST', 'APPROVE', 'PAY']);
  });

  it('AL2. defter append-only: mevcut olay nesneleri yerinde YENİDEN YAZILMAZ', async () => {
    const seed: ApprovalEvent = {
      id: 'ev_seed_1',
      requestId: 'req_wf_1',
      at: '2026-08-01',
      actor: AYSE.name,
      role: AYSE.role,
      action: 'REQUEST',
      note: 'ilk kayıt',
      policyVersion: POLICY_V,
    };
    const st = state([draft({ status: RequestStatus.REQUESTED })], [seed]);
    const before = JSON.stringify(st.events);

    const r = applied(
      await apply(st, { kind: 'APPROVE', requestId: 'req_wf_1', actor: YONETICI, asOf: '2026-08-03' }),
    );

    expect(r.state.events.length).toBe(2);
    expect(r.state.events[0], 'var olan olay NESNE KİMLİĞİ korunmalı').toBe(seed);
    expect(JSON.stringify(st.events), 'girdi defteri mutasyona uğramamalı').toBe(before);
    expect(r.state.events[1].id, 'yeni olay benzersiz kimlik almalı').not.toBe(seed.id);
    expect(
      new Set(r.state.events.map((e) => e.id)).size,
      'olay kimlikleri benzersiz olmalı',
    ).toBe(2);
  });

  it('AL3. gönderim zorunlu taslak verisini doğrular', async () => {
    const bad = state([draft({ title: '  ', amount: 0, vendor: '' })]);
    const d = denied(
      await apply(bad, { kind: 'SUBMIT', requestId: 'req_wf_1', actor: AYSE, asOf: '2026-08-02' }),
      'eksik taslak verisi',
    );
    const joined = d.reasons.join(' ');
    // "başlığı" ünsüz yumuşamasıyla yazılır; iki biçim de kabul edilir.
    expect(joined, 'başlık eksikliği söylenmeli').toMatch(/başlı[kğ]/i);
    expect(joined, 'tutar geçersizliği söylenmeli').toMatch(/tutar/i);
    expect(joined, 'tedarikçi eksikliği söylenmeli').toMatch(/tedarikçi/i);
  });

  it('AL4. geçiş yasallığı zorunludur — sıra atlanamaz', async () => {
    denied(
      await apply(state([draft()]), {
        kind: 'APPROVE',
        requestId: 'req_wf_1',
        actor: YONETICI,
        asOf: '2026-08-03',
      }),
      'taslak doğrudan onaylanamaz',
    );
    denied(
      await apply(state([draft({ status: RequestStatus.REQUESTED })]), {
        kind: 'PAY',
        requestId: 'req_wf_1',
        actor: MUHASEBE,
        asOf: '2026-08-04',
      }),
      'onaylanmamış talep ödenemez',
    );
    denied(
      await apply(state([draft({ status: RequestStatus.PAID })]), {
        kind: 'PAY',
        requestId: 'req_wf_1',
        actor: MUHASEBE,
        asOf: '2026-08-05',
      }),
      'ödenmiş talep tekrar ödenemez',
    );
  });
});

// ---------------------------------------------------------------------------
// AL5–AL7 · Görevler ayrılığı (SoD)
// ---------------------------------------------------------------------------

describe('AL · görevler ayrılığı geçiş işleminin KENDİSİNDE uygulanır', () => {
  const requested = () => state([draft({ status: RequestStatus.REQUESTED, requestedBy: YONETICI.name, requestedByRole: YONETICI.role })]);

  it('AL5. talep eden = onaylayan reddedilir', async () => {
    const d = denied(
      await apply(requested(), {
        kind: 'APPROVE',
        requestId: 'req_wf_1',
        actor: YONETICI,
        asOf: '2026-08-03',
      }),
      'talep eden kendi talebini onaylayamaz',
    );
    expect(d.reasons.join(' ')).toMatch(/görevler ayrılığı/i);
  });

  it('AL6. onaylayan = ödeyen reddedilir', async () => {
    const st = state(
      [draft({ status: RequestStatus.APPROVED })],
      [
        {
          id: 'ev_a',
          requestId: 'req_wf_1',
          at: '2026-08-03',
          actor: YONETICI.name,
          role: YONETICI.role,
          action: 'APPROVE',
          note: null,
          policyVersion: POLICY_V,
        },
      ],
    );
    const d = denied(
      await apply(st, { kind: 'PAY', requestId: 'req_wf_1', actor: YONETICI, asOf: '2026-08-04' }),
      'onaylayan aynı talebi ödeyemez',
    );
    expect(d.reasons.join(' ')).toMatch(/görevler ayrılığı/i);
  });

  it('AL7. talep eden = ödeyen reddedilir', async () => {
    const st = state([draft({ status: RequestStatus.APPROVED })]);
    const d = denied(
      await apply(st, { kind: 'PAY', requestId: 'req_wf_1', actor: AYSE, asOf: '2026-08-04' }),
      'talep eden ödemeyi gerçekleştiremez',
    );
    expect(d.reasons.join(' ')).toMatch(/görevler ayrılığı/i);
  });
});

// ---------------------------------------------------------------------------
// AL8–AL12 · Yetki bandı (DoA) ve vekâlet
// ---------------------------------------------------------------------------

describe('AL · yetki bandı ve vekâlet devri geçişte zorlanır', () => {
  const big = () => draft({ amount: 300_000, status: RequestStatus.REQUESTED });

  const dlg = (over: Partial<Delegation> = {}): Delegation => ({
    id: 'dlg_wf',
    fromRole: RoleScope.INVESTOR_OWNER,
    fromName: PATRON.name,
    toRole: RoleScope.EXECUTIVE_MANAGER,
    toName: YONETICI.name,
    maxAmount: 500_000,
    validFrom: '2026-08-01',
    validTo: '2026-08-31',
    reason: 'test vekâleti',
    substitute: true,
    ...over,
  });

  it('AL8. yetki bandı aşımı vekâletsiz reddedilir', async () => {
    const d = denied(
      await apply(state([big()]), {
        kind: 'APPROVE',
        requestId: 'req_wf_1',
        actor: YONETICI,
        asOf: '2026-08-10',
      }),
      '>250k patron onayı ister',
    );
    expect(d.reasons.join(' ')).toMatch(/yetki|patron/i);
  });

  it('AL9. tarih ve limit içindeki geçerli vekâletle onay BAŞARILI olur', async () => {
    const r = applied(
      await apply(state([big()], [], [dlg()]), {
        kind: 'APPROVE',
        requestId: 'req_wf_1',
        actor: YONETICI,
        asOf: '2026-08-10',
      }),
    );
    expect(r.request.status).toBe(RequestStatus.APPROVED);
    expect(
      `${r.event.note ?? ''}`,
      'vekâletle verilen onay izlenebilir olmalı',
    ).toMatch(/vekâlet/i);
  });

  it('AL10. süresi dolmuş ve henüz başlamamış vekâlet reddedilir', async () => {
    const expired = denied(
      await apply(state([big()], [], [dlg()]), {
        kind: 'APPROVE',
        requestId: 'req_wf_1',
        actor: YONETICI,
        asOf: '2026-09-05',
      }),
      'vekâlet süresi dolmuş',
    );
    expect(expired.reasons.join(' ')).toMatch(/süre|geçerlilik|dolmuş/i);

    const early = denied(
      await apply(state([big()], [], [dlg()]), {
        kind: 'APPROVE',
        requestId: 'req_wf_1',
        actor: YONETICI,
        asOf: '2026-07-20',
      }),
      'vekâlet henüz yürürlükte değil',
    );
    expect(early.reasons.join(' ')).toMatch(/henüz|başlamamış|yürürlük/i);
  });

  it('AL11. vekâlet üst limitini aşan tutar reddedilir', async () => {
    const d = denied(
      await apply(state([big()], [], [dlg({ maxAmount: 100_000 })]), {
        kind: 'APPROVE',
        requestId: 'req_wf_1',
        actor: YONETICI,
        asOf: '2026-08-10',
      }),
      'vekâlet limiti aşıldı',
    );
    expect(d.reasons.join(' ')).toMatch(/limit/i);
  });

  it('AL12. vekâlet kimlik ve rol eşleşmesi ister — başkasına verilen vekâlet kullanılamaz', async () => {
    denied(
      await apply(state([big()], [], [dlg({ toName: 'Başka Kişi' })]), {
        kind: 'APPROVE',
        requestId: 'req_wf_1',
        actor: YONETICI,
        asOf: '2026-08-10',
      }),
      'vekâlet başkasına verilmiş',
    );
    denied(
      await apply(state([big()], [], [dlg({ toRole: RoleScope.MANAGER_ONLY })]), {
        kind: 'APPROVE',
        requestId: 'req_wf_1',
        actor: YONETICI,
        asOf: '2026-08-10',
      }),
      'vekâlet rolü eşleşmiyor',
    );
  });
});

// ---------------------------------------------------------------------------
// AL13 · Reddedilen geçiş HİÇBİR mutasyon yapmaz
// ---------------------------------------------------------------------------

describe('AL · reddedilen geçiş durum ve defteri bayt eşdeğer bırakır', () => {
  it('AL13. reddedilen geçiş ne durum değiştirir ne başarı olayı ekler', async () => {
    const st = state([draft({ status: RequestStatus.REQUESTED, requestedBy: YONETICI.name })], [
      {
        id: 'ev_x',
        requestId: 'req_wf_1',
        at: '2026-08-01',
        actor: YONETICI.name,
        role: YONETICI.role,
        action: 'REQUEST',
        note: null,
        policyVersion: POLICY_V,
      },
    ]);
    const beforeRequests = JSON.stringify(st.requests);
    const beforeEvents = JSON.stringify(st.events);

    const d = denied(
      await apply(st, {
        kind: 'APPROVE',
        requestId: 'req_wf_1',
        actor: YONETICI,
        asOf: '2026-08-03',
      }),
      'SoD ihlali',
    );
    expect(d.reasons.length).toBeGreaterThan(0);

    expect(JSON.stringify(st.requests), 'talep durumu bayt eşdeğer kalmalı').toBe(beforeRequests);
    expect(JSON.stringify(st.events), 'olay defteri bayt eşdeğer kalmalı').toBe(beforeEvents);
    expect((d as unknown as { state?: unknown }).state, 'reddedilen geçiş yeni durum döndürmez').toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// AL14–AL16 · Kalıcılık ve yeniden yükleme
// ---------------------------------------------------------------------------

const KEYS = [
  'arsam.approvals.requests.v1',
  'arsam.approvals.events.v1',
  'arsam.approvals.delegations.v1',
];

/** Bütçe kalemleri ayrı bir ad alanında yaşar; testler arası sızmamalıdır. */
const BUDGET_KEY = 'arsam.budget.lines.v1';

function clearApprovalKeys(): void {
  for (const k of [...KEYS, BUDGET_KEY]) {
    window.localStorage.removeItem(k);
    window.localStorage.removeItem(`${k}.quarantine`);
  }
}

describe('AL · kalıcılık fail-closed v3 mimarisinden geçer', () => {
  beforeEach(() => {
    clearApprovalKeys();
  });
  afterEach(() => {
    clearApprovalKeys();
  });

  it('AL14. talepler, olaylar ve vekâletler kalıcı depoda yaşar', async () => {
    const api = await load(STORE_PATH);
    const store = obj(api, 'approvalStore');
    const refresh = fn(api, 'refreshApprovals');
    refresh();

    expect(typeof store.createDraft, 'createDraft yok').toBe('function');
    expect(typeof store.transition, 'transition yok').toBe('function');

    const created = (store.createDraft as (i: unknown, a: unknown) => SpendRequest)(
      {
        title: 'Kalıcılık testi',
        amount: 30_000,
        category: 'OPEX',
        vendor: 'Tedarikçi K',
        budgetLine: 'OPEX / Test',
        // Bu iki koşum yalnızca KALICILIĞI sınar ve onaya kadar gitmez; bütçe
        // kalemi bilerek seçilmemiştir. Onay yolu bütçe bağlamını zaten kapalı
        // devre ister (bkz. budget-approval-integration).
        budgetLineId: null,
        budgetAvailable: true,
        evidenceRefs: ['teklif/k.pdf'],
        needBy: '2026-08-30',
        emergency: false,
        notes: null,
      },
      AYSE,
    );
    expect(created.status).toBe(RequestStatus.DRAFT);

    const raw = window.localStorage.getItem(KEYS[0]);
    expect(raw, 'talepler kalıcı anahtara yazılmalı').toBeTruthy();
    expect(raw!, 'yeni taslak kalıcı yükte görünmeli').toContain('Kalıcılık testi');

    (store.transition as (c: unknown) => unknown)({
      kind: 'SUBMIT',
      requestId: created.id,
      actor: AYSE,
      asOf: '2026-08-05',
    });

    const events = window.localStorage.getItem(KEYS[1]);
    expect(events, 'olaylar kalıcı anahtara yazılmalı').toBeTruthy();
    expect(events!).toContain(created.id);
    expect(window.localStorage.getItem(KEYS[2]), 'vekâletler kalıcı olmalı').toBeTruthy();
  });

  it('AL15. yeniden yüklemede durum ve defter kayıpsız geri gelir', async () => {
    const api = await load(STORE_PATH);
    const store = obj(api, 'approvalStore');
    const refresh = fn(api, 'refreshApprovals');
    refresh();

    const created = (store.createDraft as (i: unknown, a: unknown) => SpendRequest)(
      {
        title: 'Yeniden yükleme testi',
        amount: 30_000,
        category: 'OPEX',
        vendor: 'Tedarikçi R',
        budgetLine: 'OPEX / Test',
        // Bu iki koşum yalnızca KALICILIĞI sınar ve onaya kadar gitmez; bütçe
        // kalemi bilerek seçilmemiştir. Onay yolu bütçe bağlamını zaten kapalı
        // devre ister (bkz. budget-approval-integration).
        budgetLineId: null,
        budgetAvailable: true,
        evidenceRefs: ['teklif/r.pdf'],
        needBy: null,
        emergency: false,
        notes: null,
      },
      AYSE,
    );
    (store.transition as (c: unknown) => unknown)({
      kind: 'SUBMIT',
      requestId: created.id,
      actor: AYSE,
      asOf: '2026-08-05',
    });

    // Yeniden yükleme benzetimi: bellek içi anlık görüntü kalıcı bayt'lardan tazelenir.
    refresh();
    const requests = (store.listRequests as () => SpendRequest[])();
    const found = requests.find((r) => r.id === created.id);
    expect(found, 'talep yeniden yüklemede kaybolmamalı').toBeTruthy();
    expect(found!.status, 'durum yeniden yüklemede korunmalı').toBe(RequestStatus.REQUESTED);

    const log = (store.listEvents as () => ApprovalEvent[])().filter((e) => e.requestId === created.id);
    expect(log.length, 'olay defteri yeniden yüklemede korunmalı').toBe(1);
  });

  it('AL16. bozuk kalıcı yük seed ile SESSİZCE EZİLMEZ', async () => {
    window.localStorage.setItem(KEYS[0], '{bozuk-json');
    const api = await load(STORE_PATH);
    const refresh = fn(api, 'refreshApprovals');
    refresh();
    const readiness = fn(api, 'getApprovalsReadiness')() as { status?: string };
    expect(readiness.status, 'bozuk yükte katman engellenmeli').toBe('blocked');
    expect(
      window.localStorage.getItem(KEYS[0]),
      'kullanıcının ham bayt’ları korunmalı',
    ).toBe('{bozuk-json');
  });
});

// ---------------------------------------------------------------------------
// AL17–AL20 · Route/UI etkileşimi
// ---------------------------------------------------------------------------

const norm = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

function renderApprovals() {
  return render(
    <MemoryRouter initialEntries={['/onay-yetki']}>
      <App />
    </MemoryRouter>,
  );
}

/**
 * Sayfada tohumlanmış talepler de bulunur ve her satır kendi Gönder/Onayla/Öde
 * düğmesini taşır. Eylemler bu yüzden BAŞLIĞA göre bulunan SATIR içinde aranır;
 * aksi hâlde sorgu birden çok düğmeyle eşleşir ve test yanlış satırı sürükler.
 */
function requestRow(container: HTMLElement, title: string): HTMLElement {
  const rows = Array.from(container.querySelectorAll('tbody tr')) as HTMLElement[];
  const row = rows.find((r) => (r.textContent ?? '').includes(title));
  expect(row, `“${title}” talebinin satırı bulunamadı`).toBeTruthy();
  return row as HTMLElement;
}

/**
 * Bütçe kalemini ARAYÜZDEN oluşturur ve kimliğini döndürür.
 *
 * Tahsisat bilerek geniştir: bu dosya bütçe yetersizliğini değil yaşam
 * döngüsünü sınar. Bütçe sınırının kendisi budget-approval-integration
 * koşumunda ölçülür.
 */
function createBudgetLineViaUi(container: HTMLElement, name: string): string {
  const q = within(container);
  fireEvent.change(q.getByLabelText(/Bütçe kalemi adı/i), { target: { value: name } });
  fireEvent.change(q.getByLabelText(/Bütçe kategorisi/i), { target: { value: 'OPEX' } });
  fireEvent.change(q.getByLabelText(/Bütçe dönemi/i), { target: { value: '2026-Q3' } });
  fireEvent.change(q.getByLabelText(/Ayrılan tutar/i), { target: { value: '5000000' } });
  fireEvent.click(q.getByRole('button', { name: /^Bütçe kalemi ekle$/ }));
  const lines = JSON.parse(window.localStorage.getItem(BUDGET_KEY) ?? '[]') as Array<{
    id: string;
  }>;
  expect(lines.length, 'bütçe kalemi kalıcı olmalı').toBeGreaterThan(0);
  return lines[lines.length - 1].id;
}

/**
 * Taslak formunu doldurup taslağı oluşturur.
 *
 * `budgetLine` artık serbest metin DEĞİLDİR: aynı adla gerçek bir bütçe kalemi
 * oluşturulur ve taslak o kalemin KİMLİĞİNİ seçer. Onay, talep edenin beyanına
 * değil bu kalemin kalan bakiyesine bakar.
 */
function createDraftViaUi(
  container: HTMLElement,
  fields: { title: string; amount: string; vendor: string; budgetLine: string; evidence: string },
): string {
  const lineId = createBudgetLineViaUi(container, fields.budgetLine);
  const q = within(container);
  fireEvent.change(q.getByLabelText(/Talep başlığı/i), { target: { value: fields.title } });
  fireEvent.change(q.getByLabelText(/^Tutar/i), { target: { value: fields.amount } });
  fireEvent.change(q.getByLabelText(/^Kategori$/i), { target: { value: 'OPEX' } });
  fireEvent.change(q.getByLabelText(/^Tedarikçi$/i), { target: { value: fields.vendor } });
  fireEvent.change(q.getByLabelText(/^Bütçe kalemi$/i), { target: { value: lineId } });
  fireEvent.change(q.getByLabelText(/Kanıt referans/i), { target: { value: fields.evidence } });
  fireEvent.click(q.getByRole('button', { name: /^Taslak oluştur$/ }));
  return lineId;
}

/** Rol seçicisini indekse göre değiştirir. */
function selectActor(container: HTMLElement, index: number): void {
  fireEvent.change(within(container).getByLabelText(/Bu rolle değerlendir/i), {
    target: { value: String(index) },
  });
}

describe('AL · route/arayüz üzerinden görünür yaşam döngüsü', () => {
  beforeEach(async () => {
    clearApprovalKeys();
    const api = await load(STORE_PATH);
    if (typeof api.refreshApprovals === 'function') (api.refreshApprovals as () => void)();
  });
  afterEach(() => {
    cleanup();
    clearApprovalKeys();
  });

  it('AL17. kullanıcı arayüzden taslak oluşturur, gönderir, onaylar ve öder', async () => {
    const { container } = renderApprovals();
    await within(container).findByRole('heading', { level: 1 });

    const TITLE = 'Arayüz akış testi';
    // Aktör 0 = Yönetici; taslak bu kişi adına oluşur ve talep sahibi o olur.
    createDraftViaUi(container, {
      title: TITLE,
      amount: '40000',
      vendor: 'Tedarikçi U',
      budgetLine: 'OPEX / UI',
      evidence: 'teklif/u.pdf',
    });
    expect(norm(container.textContent), 'taslak listede görünmeli').toMatch(/Arayüz akış testi/);
    expect(norm(requestRow(container, TITLE).textContent), 'yeni kayıt taslak olmalı').toMatch(
      /Taslak/,
    );

    // Gönderim: talep sahibi kendi talebini gönderir.
    fireEvent.click(
      within(requestRow(container, TITLE)).getByRole('button', { name: /^Gönder$/ }),
    );
    expect(norm(requestRow(container, TITLE).textContent), 'talep edildi durumu').toMatch(
      /Talep Edildi/,
    );

    // Onay: görevler ayrılığı gereği talep edenden BAŞKA ve yetkili biri (Patron).
    selectActor(container, 1);
    fireEvent.click(
      within(requestRow(container, TITLE)).getByRole('button', { name: /^Onayla$/ }),
    );
    expect(norm(requestRow(container, TITLE).textContent), 'onaylandı durumu').toMatch(
      /Onaylandı/,
    );

    // Ödeme: talep eden ve onaylayan dışında üçüncü kişi (Muhasebe).
    selectActor(container, 2);
    fireEvent.click(within(requestRow(container, TITLE)).getByRole('button', { name: /^Öde$/ }));
    expect(norm(requestRow(container, TITLE).textContent), 'ödendi durumu').toMatch(/Ödendi/);

    // Kalıcı defter üç geçişi de taşımalı.
    const events = (JSON.parse(window.localStorage.getItem(KEYS[1]) ?? '[]') as ApprovalEvent[])
      .filter((e) => e.id.startsWith('ev_req_u_'))
      .map((e) => e.action);
    expect(events, 'üç geçiş de kalıcı defterde olmalı').toEqual(['REQUEST', 'APPROVE', 'PAY']);
  });

  it('AL18. kullanılamayan eylem NEDENİYLE birlikte gösterilir', async () => {
    const { container } = renderApprovals();
    await within(container).findByRole('heading', { level: 1 });
    const TITLE = 'Gerekçe testi';
    // Talebi Ayşe (aktör 3) açar; böylece sonraki engel SoD değil YETKİ kaynaklı olur.
    selectActor(container, 3);
    createDraftViaUi(container, {
      title: TITLE,
      amount: '300000',
      vendor: 'Tedarikçi G',
      budgetLine: 'OPEX / G',
      evidence: 'teklif/g.pdf',
    });
    fireEvent.click(
      within(requestRow(container, TITLE)).getByRole('button', { name: /^Gönder$/ }),
    );

    // Yönetici 300.000 ₺'yi ne kendi yetkisiyle ne de 250.000 ₺'lik vekâletiyle onaylayabilir.
    selectActor(container, 0);
    const row = requestRow(container, TITLE);
    const approve = within(row).getByRole('button', { name: /^Onayla$/ }) as HTMLButtonElement;
    expect(approve.disabled, 'yetkisiz rolde onay düğmesi kapalı olmalı').toBe(true);

    const why = norm(row.textContent);
    expect(why, 'engelin NEDENİ satırda görünmeli').toMatch(/limit|patron|yetki|vekâlet/i);
    expect(why, 'vekâlet limitinin aşıldığı somut olarak yazılmalı').toMatch(/250\.000/);
    expect(
      approve.getAttribute('aria-describedby'),
      'gerekçe düğmeye erişilebilir biçimde bağlanmalı',
    ).toBeTruthy();

    // Ödeme de kapalı olmalı: talep henüz onaylanmadı.
    expect(
      (within(row).getByRole('button', { name: /^Öde$/ }) as HTMLButtonElement).disabled,
      'onaylanmamış talep ödenemez',
    ).toBe(true);
  });

  it('AL19. arayüzdeki her başarılı geçiş defterde görünür bir olay bırakır', async () => {
    const { container } = renderApprovals();
    await within(container).findByRole('heading', { level: 1 });
    const TITLE = 'Defter testi';
    createDraftViaUi(container, {
      title: TITLE,
      amount: '20000',
      vendor: 'Tedarikçi D',
      budgetLine: 'OPEX / D',
      evidence: 'teklif/d.pdf',
    });

    const before = (JSON.parse(window.localStorage.getItem(KEYS[1]) ?? '[]') as ApprovalEvent[])
      .length;
    fireEvent.click(
      within(requestRow(container, TITLE)).getByRole('button', { name: /^Gönder$/ }),
    );

    const stored = JSON.parse(window.localStorage.getItem(KEYS[1]) ?? '[]') as ApprovalEvent[];
    expect(stored.length, 'başarılı geçiş tam olarak bir olay eklemeli').toBe(before + 1);
    const added = stored[stored.length - 1];
    expect(added.action, 'eklenen olay gönderim olmalı').toBe('REQUEST');
    expect(added.actor, 'olay eylemi yapan aktörü taşımalı').toBe('Yönetici');
    expect(norm(container.textContent), 'olay defteri arayüzde de görünmeli').toContain(TITLE);
  });

  it('AL21. TASLAK arayüzden düzenlenir; kayıt tüm alanları kalıcı kılar ve olay EKLEMEZ', async () => {
    const { container, unmount } = renderApprovals();
    await within(container).findByRole('heading', { level: 1 });

    const TITLE = 'Düzenleme testi';
    const firstLineId = createDraftViaUi(container, {
      title: TITLE,
      amount: '40000',
      vendor: 'Tedarikçi E1',
      budgetLine: 'OPEX / E1',
      evidence: 'teklif/e1.pdf',
    });
    // Düzenleme, taslağı BAŞKA bir kaleme taşıyabilmelidir.
    const secondLineId = createBudgetLineViaUi(container, 'CAPEX / E2');

    const requestsBefore = JSON.parse(
      window.localStorage.getItem(KEYS[0]) ?? '[]',
    ) as SpendRequest[];
    const eventsBefore = window.localStorage.getItem(KEYS[1]) ?? '[]';

    // TASLAK satırında erişilebilir bir Düzenle eylemi bulunmalı.
    const edit = within(requestRow(container, TITLE)).getByRole('button', {
      name: /^Düzenle$/,
    }) as HTMLButtonElement;
    expect(edit.disabled, 'taslak düzenlenebilir olmalı').toBe(false);
    fireEvent.click(edit);

    // Form SAKLANAN değerlerle dolmalı: kullanıcı sıfırdan yazmak zorunda kalmaz.
    const q = within(container);
    const title = q.getByLabelText(/Düzenlenen talep başlığı/i) as HTMLInputElement;
    expect(title.value, 'düzenleme formu saklanan başlıkla dolmalı').toBe(TITLE);
    expect((q.getByLabelText(/Düzenlenen tutar/i) as HTMLInputElement).value).toBe('40000');
    expect((q.getByLabelText(/Düzenlenen tedarikçi/i) as HTMLInputElement).value).toBe(
      'Tedarikçi E1',
    );
    const lineSelect = q.getByLabelText(/Düzenlenen bütçe kalemi/i) as HTMLSelectElement;
    expect(lineSelect.tagName, 'bütçe kalemi kayıtlı kalemlerden SEÇİLİR').toBe('SELECT');
    expect(lineSelect.value, 'düzenleme formu saklanan bütçe kalemiyle dolmalı').toBe(firstLineId);
    expect((q.getByLabelText(/Düzenlenen kanıt referans/i) as HTMLInputElement).value).toBe(
      'teklif/e1.pdf',
    );

    // Her düzenlenebilir alanı değiştir.
    fireEvent.change(title, { target: { value: 'Düzenlenmiş başlık' } });
    fireEvent.change(q.getByLabelText(/Düzenlenen tutar/i), { target: { value: '55000' } });
    fireEvent.change(q.getByLabelText(/Düzenlenen kategori/i), { target: { value: 'CAPEX' } });
    fireEvent.change(q.getByLabelText(/Düzenlenen tedarikçi/i), {
      target: { value: 'Tedarikçi E2' },
    });
    fireEvent.change(lineSelect, { target: { value: secondLineId } });
    fireEvent.change(q.getByLabelText(/Düzenlenen kanıt referans/i), {
      target: { value: 'teklif/e2.pdf, sozlesme/e2.pdf' },
    });
    fireEvent.change(q.getByLabelText(/Düzenlenen ihtiyaç tarihi/i), {
      target: { value: '2026-09-15' },
    });
    fireEvent.change(q.getByLabelText(/Düzenlenen not/i), { target: { value: 'düzeltildi' } });

    // Talep edenin “bütçe uygun” beyanı KALDIRILDI: bir kutu işaretleyerek
    // bütçe denetimi geçilemez; yetki kalemin kalan bakiyesinden doğar.
    expect(
      q.queryByLabelText(/Düzenlenen bütçe uygun/i),
      'talep edenin bütçe beyanı arayüzde bulunmamalı',
    ).toBeNull();
    const emergencyBox = q.getByLabelText(/Düzenlenen acil yol/i) as HTMLInputElement;
    expect(emergencyBox.checked, 'saklanan acil yol bayrağı forma yansımalı').toBe(false);
    fireEvent.click(emergencyBox);

    fireEvent.click(q.getByRole('button', { name: /^Taslağı kaydet$/ }));

    // Dürüst geri bildirim: başarı bildirilir.
    expect(norm(container.textContent), 'kayıt sonucu bildirilmeli').toMatch(
      /taslak güncellendi|kaydedildi/i,
    );

    // TEK talep kalmalı: düzenleme kopya talep ÜRETMEZ.
    const requestsAfter = JSON.parse(
      window.localStorage.getItem(KEYS[0]) ?? '[]',
    ) as SpendRequest[];
    expect(requestsAfter.length, 'düzenleme yeni talep oluşturmamalı').toBe(requestsBefore.length);
    expect(
      window.localStorage.getItem(KEYS[1]) ?? '[]',
      'taslak düzenlemesi onay olayı ÜRETMEMELİ',
    ).toBe(eventsBefore);

    const stored = requestsAfter.find((r) => r.title === 'Düzenlenmiş başlık');
    expect(stored, 'düzenlenmiş talep kalıcı yükte olmalı').toBeTruthy();
    expect(stored!.amount, 'tutar normalize edilerek saklanmalı').toBe(55_000);
    expect(stored!.category).toBe('CAPEX');
    expect(stored!.vendor).toBe('Tedarikçi E2');
    expect(stored!.budgetLineId, 'taslak seçilen kaleme taşınmalı').toBe(secondLineId);
    expect(
      stored!.budgetLine,
      'eski serbest metin alanı KAYIPSIZ yaşar ve seçilen kalemden türer',
    ).toContain('CAPEX / E2');
    expect(stored!.evidenceRefs, 'kanıt listesi oluşturmayla aynı normalize edilmeli').toEqual([
      'teklif/e2.pdf',
      'sozlesme/e2.pdf',
    ]);
    expect(stored!.needBy).toBe('2026-09-15');
    expect(stored!.notes).toBe('düzeltildi');
    expect(stored!.emergency, 'acil yol bayrağı değiştirilebilmeli').toBe(true);
    expect(
      stored!.requestedAt,
      'talep tarihi oluşturmadaki gibi ihtiyaç tarihinden türemeli (bölünme penceresi tutarlı kalır)',
    ).toBe('2026-09-15');
    expect(stored!.status, 'düzenleme durumu TASLAK bırakmalı').toBe(RequestStatus.DRAFT);
    expect(requestsAfter.filter((r) => r.title === TITLE).length, 'eski kayıt kalmamalı').toBe(0);

    // Depo tazelemesi + bileşen yeniden kurulumu: değerler yaşamalı.
    unmount();
    const api = await load(STORE_PATH);
    (api.refreshApprovals as () => void)();
    const second = renderApprovals();
    await within(second.container).findByRole('heading', { level: 1 });
    const row = requestRow(second.container, 'Düzenlenmiş başlık');
    const rowText = norm(row.textContent);
    expect(rowText, 'düzenlenen tedarikçi yeniden yüklemede görünmeli').toMatch(/Tedarikçi E2/);
    expect(rowText, 'düzenlenen tutar yeniden yüklemede görünmeli').toMatch(/55\.000/);

    // Gönderim DÜZENLENMİŞ değerleri kullanır.
    fireEvent.click(within(row).getByRole('button', { name: /^Gönder$/ }));
    const submitted = (JSON.parse(window.localStorage.getItem(KEYS[0]) ?? '[]') as SpendRequest[])
      .find((r) => r.id === stored!.id);
    expect(submitted!.status, 'düzenlenmiş taslak gönderilebilmeli').toBe(RequestStatus.REQUESTED);
    expect(submitted!.amount, 'gönderim düzenlenmiş tutarı taşımalı').toBe(55_000);
    expect(submitted!.vendor).toBe('Tedarikçi E2');
  });

  it('AL22. Vazgeç hiçbir şeyi değiştirmez ve odağı Düzenle düğmesine geri verir', async () => {
    const { container } = renderApprovals();
    await within(container).findByRole('heading', { level: 1 });

    const TITLE = 'Vazgeçme testi';
    createDraftViaUi(container, {
      title: TITLE,
      amount: '12000',
      vendor: 'Tedarikçi V',
      budgetLine: 'OPEX / V',
      evidence: 'teklif/v.pdf',
    });

    const requestsBefore = window.localStorage.getItem(KEYS[0]) ?? '[]';
    const eventsBefore = window.localStorage.getItem(KEYS[1]) ?? '[]';

    const edit = within(requestRow(container, TITLE)).getByRole('button', {
      name: /^Düzenle$/,
    }) as HTMLButtonElement;
    edit.focus();
    fireEvent.click(edit);

    const q = within(container);
    fireEvent.change(q.getByLabelText(/Düzenlenen talep başlığı/i), {
      target: { value: 'ASLA KAYDEDİLMEMELİ' },
    });
    fireEvent.change(q.getByLabelText(/Düzenlenen tutar/i), { target: { value: '999999' } });
    fireEvent.click(q.getByRole('button', { name: /^Vazgeç$/ }));

    expect(window.localStorage.getItem(KEYS[0]) ?? '[]', 'vazgeçme talebi değiştirmemeli').toBe(
      requestsBefore,
    );
    expect(window.localStorage.getItem(KEYS[1]) ?? '[]', 'vazgeçme olay eklememeli').toBe(
      eventsBefore,
    );
    expect(norm(container.textContent), 'vazgeçilen değer listede görünmemeli').not.toMatch(
      /ASLA KAYDEDİLMEMELİ/,
    );
    expect(q.queryByLabelText(/Düzenlenen talep başlığı/i), 'düzenleme formu kapanmalı').toBeNull();

    const back = within(requestRow(container, TITLE)).getByRole('button', { name: /^Düzenle$/ });
    expect(document.activeElement, 'odak tetikleyen Düzenle düğmesine dönmeli').toBe(back);
  });

  it('AL23. yalnızca TASLAK düzenlenebilir — gönderilmiş talep arayüzde ve depoda kilitlidir', async () => {
    const { container } = renderApprovals();
    await within(container).findByRole('heading', { level: 1 });

    const TITLE = 'Kilit testi';
    createDraftViaUi(container, {
      title: TITLE,
      amount: '18000',
      vendor: 'Tedarikçi K',
      budgetLine: 'OPEX / K',
      evidence: 'teklif/k.pdf',
    });
    const created = (JSON.parse(window.localStorage.getItem(KEYS[0]) ?? '[]') as SpendRequest[])
      .find((r) => r.title === TITLE)!;

    fireEvent.click(
      within(requestRow(container, TITLE)).getByRole('button', { name: /^Gönder$/ }),
    );
    expect(norm(requestRow(container, TITLE).textContent)).toMatch(/Talep Edildi/);

    // Arayüz: Düzenle ya yok ya da GEREKÇESİYLE kapalı.
    const row = requestRow(container, TITLE);
    const lockedEdit = within(row).queryByRole('button', { name: /^Düzenle$/ }) as
      | HTMLButtonElement
      | null;
    if (lockedEdit) {
      expect(lockedEdit.disabled, 'gönderilmiş talebin Düzenle düğmesi kapalı olmalı').toBe(true);
      expect(
        lockedEdit.getAttribute('aria-describedby'),
        'kapalı düğmenin gerekçesi erişilebilir biçimde bağlanmalı',
      ).toBeTruthy();
      expect(norm(row.textContent), 'kilit gerekçesi satırda yazmalı').toMatch(
        /yalnızca taslak|gönderilmiş/i,
      );
    }

    // Depo: doğrudan güncelleme kapalı devre reddedilir, bayt eşdeğerlik korunur.
    const requestsBefore = window.localStorage.getItem(KEYS[0]) ?? '[]';
    const eventsBefore = window.localStorage.getItem(KEYS[1]) ?? '[]';
    const api = await load(STORE_PATH);
    const store = obj(api, 'approvalStore');
    expect(typeof store.updateDraft, 'updateDraft dışa aktarılmalı').toBe('function');
    let thrown: Error | null = null;
    try {
      (store.updateDraft as (id: string, patch: unknown) => unknown)(created.id, {
        title: 'ZORLA DEĞİŞTİRİLDİ',
      });
    } catch (err) {
      thrown = err as Error;
    }
    expect(thrown, 'gönderilmiş talebin doğrudan güncellenmesi reddedilmeli').toBeTruthy();
    expect(
      `${thrown!.message} ${(thrown as Error & { reasons?: string[] }).reasons?.join(' ') ?? ''}`,
      'gerekçe yalnızca taslağın düzenlenebildiğini söylemeli',
    ).toMatch(/taslak/i);
    expect(window.localStorage.getItem(KEYS[0]) ?? '[]', 'talepler bayt eşdeğer kalmalı').toBe(
      requestsBefore,
    );
    expect(window.localStorage.getItem(KEYS[1]) ?? '[]', 'defter bayt eşdeğer kalmalı').toBe(
      eventsBefore,
    );
  });

  it('AL24. düzenleme yüzeyi dürüst prototip sınırını ve erişilebilirliği bozmaz', async () => {
    const { container } = renderApprovals();
    await within(container).findByRole('heading', { level: 1 });

    const TITLE = 'Erişilebilirlik testi';
    createDraftViaUi(container, {
      title: TITLE,
      amount: '9000',
      vendor: 'Tedarikçi A',
      budgetLine: 'OPEX / A',
      evidence: 'teklif/a.pdf',
    });
    fireEvent.click(
      within(requestRow(container, TITLE)).getByRole('button', { name: /^Düzenle$/ }),
    );

    // Düzenleme bölümü adlandırılmış ve etiketleri gerçek kontrollere bağlı olmalı.
    const form = container.querySelector('.ent-editform');
    expect(form, 'düzenleme formu ayırt edilebilir bir kapsayıcıda olmalı').toBeTruthy();
    for (const re of [
      /Düzenlenen talep başlığı/i,
      /Düzenlenen tutar/i,
      /Düzenlenen kategori/i,
      /Düzenlenen tedarikçi/i,
      /Düzenlenen bütçe kalemi/i,
      /Düzenlenen kanıt referans/i,
      /Düzenlenen ihtiyaç tarihi/i,
      /Düzenlenen not/i,
    ]) {
      const el = within(container).getByLabelText(re);
      expect(el.id, `${re} kontrolünün kimliği olmalı`).toBeTruthy();
      expect(
        container.querySelector(`label[for="${el.id}"]`),
        `${re} için bağlı bir etiket olmalı`,
      ).toBeTruthy();
    }

    const text = norm(container.textContent);
    expect(text, 'düzenleme yüzeyi sunucu denetim kaydı iddia edemez').toMatch(/değiştirilemez/i);
    expect(text, 'prototip sınırı korunmalı').toMatch(/prototip|frontend/i);
    expect(text, 'düzenleme sunucu yetkilendirmesi gibi sunulamaz').not.toMatch(
      /sunucu tarafında doğrulanmış|güvenli sunucu onayı/i,
    );
  });

  it('AL20. dürüst prototip sınırı arayüzde açıkça yazar', async () => {
    const { container } = renderApprovals();
    await within(container).findByRole('heading', { level: 1 });
    const text = norm(container.textContent);
    expect(text, 'prototip olduğu söylenmeli').toMatch(/prototip|frontend/i);
    expect(text, 'sunucu tarafı yetkilendirme iddiası reddedilmeli').toMatch(/RBAC|yetkilendirme/i);
    expect(text, 'ödeme icrası iddiası reddedilmeli').toMatch(/ödeme icrası|gerçek ödeme/i);
    expect(text, 'değiştirilemez sunucu denetim kaydı iddiası reddedilmeli').toMatch(
      /değiştirilemez/i,
    );
  });
});
