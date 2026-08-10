import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../app/App';
import type { ApprovalEvent, SpendRequest } from '../domain/approvals';
import { RoleScope } from '../domain/enums';

/**
 * ÜRÜN AMACI W1 — BÜTÇE KALEMİ ve ONAY ANINDA KALAN BÜTÇE DENETİMİ.
 *
 * Gereksinim dayanağı: orijinal istek — harcama/bütçe/yetki. Düzeltme öncesi
 * /onay-yetki, TALEP EDENİN kendi işaretlediği `budgetAvailable` kutusunu bütçe
 * denetimi sayar. Birinci sınıf bir bütçe kalemi kaydı ve kalan bakiye hesabı
 * YOKTUR; bu, panelin en yanıltıcı davranışıdır.
 *
 * Bu koşum DÜZELTME ÖNCESİ uygulamaya karşı KIRMIZI olmalıdır.
 *
 * DÜRÜSTLÜK SINIRI (burada da sınanır): bütçe kalemi KULLANICI VARSAYIMIDIR ve
 * yalnızca bu tarayıcıda yaşar. ERP/muhasebe gerçekleşeni, banka ödemesi,
 * sunucu tarafı yetkilendirme veya değiştirilemez denetim kaydı DEĞİLDİR.
 */

vi.mock('echarts', () => ({
  init: () => ({ setOption() {}, resize() {}, dispose() {}, on() {} }),
  graphic: { clipRectByRect: () => ({}) },
}));

/** Ürün modülleri henüz yokken davranış iddiası ile kırılmak için değişken yol. */
const BUDGET_DOMAIN_PATH = '../domain/budget';
const BUDGET_STORE_PATH = '../services/budgetStore';
const APPROVAL_STORE_PATH = '../services/approvalStore';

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
// Anahtarlar ve temizlik
// ---------------------------------------------------------------------------

const BUDGET_KEY = 'arsam.budget.lines.v1';
const REQUESTS_KEY = 'arsam.approvals.requests.v1';
const EVENTS_KEY = 'arsam.approvals.events.v1';
const DELEGATIONS_KEY = 'arsam.approvals.delegations.v1';

const ALL_KEYS = [BUDGET_KEY, REQUESTS_KEY, EVENTS_KEY, DELEGATIONS_KEY];

function clearKeys(): void {
  for (const k of ALL_KEYS) {
    window.localStorage.removeItem(k);
    window.localStorage.removeItem(`${k}.quarantine`);
  }
}

async function refreshAll(): Promise<void> {
  const budget = await load(BUDGET_STORE_PATH);
  if (typeof budget.refreshBudgetLines === 'function') {
    (budget.refreshBudgetLines as () => void)();
  }
  const approvals = await load(APPROVAL_STORE_PATH);
  if (typeof approvals.refreshApprovals === 'function') {
    (approvals.refreshApprovals as () => void)();
  }
}

const AYSE = { name: 'Ayşe (İdari)', role: RoleScope.MANAGER_ONLY };
const YONETICI = { name: 'Yönetici', role: RoleScope.EXECUTIVE_MANAGER };
const PATRON = { name: 'Patron / Yatırımcı', role: RoleScope.INVESTOR_OWNER };
const MUHASEBE = { name: 'Muhasebe', role: RoleScope.MANAGER_ONLY };

const readJson = <T,>(key: string): T[] =>
  JSON.parse(window.localStorage.getItem(key) ?? '[]') as T[];

// ---------------------------------------------------------------------------
// Arayüz yardımcıları
// ---------------------------------------------------------------------------

const norm = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

function renderApprovals() {
  return render(
    <MemoryRouter initialEntries={['/onay-yetki']}>
      <App />
    </MemoryRouter>,
  );
}

function requestRow(container: HTMLElement, title: string): HTMLElement {
  const rows = Array.from(container.querySelectorAll('tbody tr')) as HTMLElement[];
  const row = rows.find((r) => (r.textContent ?? '').includes(title));
  expect(row, `“${title}” talebinin satırı bulunamadı`).toBeTruthy();
  return row as HTMLElement;
}

function budgetRow(container: HTMLElement, name: string): HTMLElement {
  const rows = Array.from(container.querySelectorAll('tbody tr')) as HTMLElement[];
  const row = rows.find((r) => (r.textContent ?? '').includes(name));
  expect(row, `“${name}” bütçe kaleminin satırı bulunamadı`).toBeTruthy();
  return row as HTMLElement;
}

/** Bütçe kalemini ARAYÜZDEN oluşturur — statik rapor değil, gerçek bir form. */
function createBudgetLineViaUi(
  container: HTMLElement,
  fields: { name: string; category: string; period: string; allocated: string },
): void {
  const q = within(container);
  fireEvent.change(q.getByLabelText(/Bütçe kalemi adı/i), { target: { value: fields.name } });
  fireEvent.change(q.getByLabelText(/Bütçe kategorisi/i), { target: { value: fields.category } });
  fireEvent.change(q.getByLabelText(/Bütçe dönemi/i), { target: { value: fields.period } });
  fireEvent.change(q.getByLabelText(/Ayrılan tutar/i), { target: { value: fields.allocated } });
  fireEvent.click(q.getByRole('button', { name: /^Bütçe kalemi ekle$/ }));
}

function selectActor(container: HTMLElement, index: number): void {
  fireEvent.change(within(container).getByLabelText(/Bu rolle değerlendir/i), {
    target: { value: String(index) },
  });
}

/**
 * Taslağı arayüzden oluşturur ve GERÇEK bir bütçe kalemi kimliği seçer.
 * Serbest metin değil, kayıtlı kalemler arasından seçim yapılır.
 */
function createDraftViaUi(
  container: HTMLElement,
  fields: {
    title: string;
    amount: string;
    vendor: string;
    budgetLineId: string;
    evidence: string;
  },
): void {
  const q = within(container);
  fireEvent.change(q.getByLabelText(/Talep başlığı/i), { target: { value: fields.title } });
  fireEvent.change(q.getByLabelText(/^Tutar/i), { target: { value: fields.amount } });
  fireEvent.change(q.getByLabelText(/^Kategori$/i), { target: { value: 'OPEX' } });
  fireEvent.change(q.getByLabelText(/^Tedarikçi$/i), { target: { value: fields.vendor } });
  const select = q.getByLabelText(/^Bütçe kalemi$/i) as HTMLSelectElement;
  expect(
    select.tagName,
    'bütçe kalemi serbest metin değil, kayıtlı kalemler arasından SEÇİM olmalı',
  ).toBe('SELECT');
  fireEvent.change(select, { target: { value: fields.budgetLineId } });
  fireEvent.change(q.getByLabelText(/Kanıt referans/i), { target: { value: fields.evidence } });
  fireEvent.click(q.getByRole('button', { name: /^Taslak oluştur$/ }));
}

function firstBudgetLineId(): string {
  const lines = readJson<{ id: string }>(BUDGET_KEY);
  expect(lines.length, 'bütçe kalemi kalıcı anahtara yazılmalı').toBeGreaterThan(0);
  return lines[0].id;
}

// ---------------------------------------------------------------------------
// B1–B3 · Uçtan uca: kalem → talep → onay → kalan bakiye
// ---------------------------------------------------------------------------

describe('B · bütçe kalemi onay anında gerçekten harcanır', () => {
  beforeEach(async () => {
    clearKeys();
    await refreshAll();
  });
  afterEach(async () => {
    cleanup();
    clearKeys();
    await refreshAll();
  });

  it('B1. 500.000 ₺ kalem + 300.000 ₺ onaylı talep → kalan 200.000 ₺ ve kalıcıdır', async () => {
    const { container, unmount } = renderApprovals();
    await within(container).findByRole('heading', { level: 1 });

    createBudgetLineViaUi(container, {
      name: 'Pazarlama Bütçesi',
      category: 'OPEX',
      period: '2026-Q3',
      allocated: '500000',
    });

    const lineId = firstBudgetLineId();
    const stored = readJson<Record<string, unknown>>(BUDGET_KEY)[0];
    expect(stored.allocated, 'ayrılan tutar kalıcı yükte sayı olarak yaşamalı').toBe(500_000);
    expect(
      String(stored.provenance ?? ''),
      'bütçe kalemi KULLANICI VARSAYIMI olarak işaretlenmeli',
    ).toMatch(/USER_ASSUMPTION/);

    const TITLE = 'Marka kampanyası';
    createDraftViaUi(container, {
      title: TITLE,
      amount: '300000',
      vendor: 'Ajans Z',
      budgetLineId: lineId,
      evidence: 'teklif/z.pdf',
    });

    const draftRecord = readJson<SpendRequest & { budgetLineId?: string }>(REQUESTS_KEY).find(
      (r) => r.title === TITLE,
    );
    expect(draftRecord, 'taslak kalıcı olmalı').toBeTruthy();
    expect(
      draftRecord!.budgetLineId,
      'taslak GERÇEK bir bütçe kalemi kimliği taşımalı',
    ).toBe(lineId);

    fireEvent.click(within(requestRow(container, TITLE)).getByRole('button', { name: /^Gönder$/ }));
    selectActor(container, 1); // Patron — 300k > 250k
    fireEvent.click(within(requestRow(container, TITLE)).getByRole('button', { name: /^Onayla$/ }));
    expect(norm(requestRow(container, TITLE).textContent), 'onaylanmalı').toMatch(/Onaylandı/);

    // Kalem tablosu ONAYDAN SONRA anında yeniden hesaplanır.
    const row = norm(budgetRow(container, 'Pazarlama Bütçesi').textContent);
    expect(row, 'ayrılan tutar görünmeli').toMatch(/500\.000/);
    expect(row, 'taahhüt edilen tutar görünmeli').toMatch(/300\.000/);
    expect(row, 'kalan tutar 200.000 ₺ olmalı').toMatch(/200\.000/);

    // Depo tazelemesi + yeniden kurulum: ilişki ve değerler yaşamalı.
    unmount();
    await refreshAll();
    const second = renderApprovals();
    await within(second.container).findByRole('heading', { level: 1 });
    const again = norm(budgetRow(second.container, 'Pazarlama Bütçesi').textContent);
    expect(again, 'kalan bakiye yeniden yüklemede korunmalı').toMatch(/200\.000/);
  });

  it('B2. kalanı aşan ikinci talep ONAY anında reddedilir; bayt eşdeğerlik korunur', async () => {
    const { container } = renderApprovals();
    await within(container).findByRole('heading', { level: 1 });

    createBudgetLineViaUi(container, {
      name: 'Pazarlama Bütçesi',
      category: 'OPEX',
      period: '2026-Q3',
      allocated: '500000',
    });
    const lineId = firstBudgetLineId();

    const FIRST = 'Birinci kampanya';
    createDraftViaUi(container, {
      title: FIRST,
      amount: '300000',
      vendor: 'Ajans Z',
      budgetLineId: lineId,
      evidence: 'teklif/z1.pdf',
    });
    fireEvent.click(within(requestRow(container, FIRST)).getByRole('button', { name: /^Gönder$/ }));
    selectActor(container, 1);
    fireEvent.click(within(requestRow(container, FIRST)).getByRole('button', { name: /^Onayla$/ }));

    const SECOND = 'İkinci kampanya';
    selectActor(container, 0);
    createDraftViaUi(container, {
      title: SECOND,
      amount: '300000',
      vendor: 'Ajans Y',
      budgetLineId: lineId,
      evidence: 'teklif/y1.pdf',
    });
    fireEvent.click(within(requestRow(container, SECOND)).getByRole('button', { name: /^Gönder$/ }));

    selectActor(container, 1);
    const row = requestRow(container, SECOND);
    const approve = within(row).getByRole('button', { name: /^Onayla$/ }) as HTMLButtonElement;
    expect(approve.disabled, 'kalanı aşan talebin onayı kapalı olmalı').toBe(true);

    const why = norm(row.textContent);
    expect(why, 'gerekçe bütçe kalemini adıyla anmalı').toMatch(/Pazarlama Bütçesi/);
    expect(why, 'ayrılan tutar yazılmalı').toMatch(/500\.000/);
    expect(why, 'taahhüt edilen tutar yazılmalı').toMatch(/300\.000/);
    expect(why, 'kalan tutar yazılmalı').toMatch(/200\.000/);
    expect(why, 'aşım tutarı SOMUT yazılmalı').toMatch(/100\.000/);

    // Kapalı devre: depo çağrısı da reddedilmeli ve HİÇBİR bayt değişmemeli.
    const requestsBefore = window.localStorage.getItem(REQUESTS_KEY) ?? '[]';
    const eventsBefore = window.localStorage.getItem(EVENTS_KEY) ?? '[]';
    const secondRecord = readJson<SpendRequest>(REQUESTS_KEY).find((r) => r.title === SECOND)!;

    const api = await load(APPROVAL_STORE_PATH);
    const store = obj(api, 'approvalStore');
    let thrown: Error | null = null;
    try {
      (store.transition as (c: unknown) => unknown)({
        kind: 'APPROVE',
        requestId: secondRecord.id,
        actor: PATRON,
        asOf: '2026-08-10',
      });
    } catch (err) {
      thrown = err as Error;
    }
    expect(thrown, 'kalanı aşan onay depo katmanında da reddedilmeli').toBeTruthy();
    expect(
      `${thrown!.message} ${(thrown as Error & { reasons?: string[] }).reasons?.join(' ') ?? ''}`,
      'gerekçe bütçeyi ve aşımı anmalı',
    ).toMatch(/bütçe/i);

    expect(window.localStorage.getItem(REQUESTS_KEY) ?? '[]', 'talep baytları değişmemeli').toBe(
      requestsBefore,
    );
    expect(window.localStorage.getItem(EVENTS_KEY) ?? '[]', 'olay baytları değişmemeli').toBe(
      eventsBefore,
    );
    const approveEvents = readJson<ApprovalEvent>(EVENTS_KEY).filter(
      (e) => e.requestId === secondRecord.id && e.action === 'APPROVE',
    );
    expect(approveEvents.length, 'reddedilen onay BAŞARI olayı eklememeli').toBe(0);
  });

  it('B3. PAID taahhüdü İKİNCİ KEZ düşmez — her talep bir kez sayılır', async () => {
    const budgetApi = await load(BUDGET_STORE_PATH);
    const budgetStore = obj(budgetApi, 'budgetStore');
    const approvalsApi = await load(APPROVAL_STORE_PATH);
    const approvalStore = obj(approvalsApi, 'approvalStore');
    const domain = await load(BUDGET_DOMAIN_PATH);
    const position = fn(domain, 'budgetPosition');

    const line = (budgetStore.createLine as (i: unknown) => { id: string })({
      name: 'Altyapı Bütçesi',
      category: 'OPEX',
      period: '2026-Q3',
      allocated: 500_000,
      note: null,
    });

    const created = (approvalStore.createDraft as (i: unknown, a: unknown) => SpendRequest)(
      {
        title: 'Sunucu kapasitesi',
        amount: 300_000,
        category: 'OPEX',
        vendor: 'Bulut D',
        budgetLine: 'Altyapı Bütçesi',
        budgetLineId: line.id,
        evidenceRefs: ['teklif/d.pdf'],
        needBy: '2026-08-30',
        emergency: false,
        notes: null,
      },
      AYSE,
    );

    const step = (kind: string, actor: unknown, asOf: string): void => {
      (approvalStore.transition as (c: unknown) => unknown)({
        kind,
        requestId: created.id,
        actor,
        asOf,
      });
    };
    step('SUBMIT', AYSE, '2026-08-05');
    step('APPROVE', PATRON, '2026-08-06');

    const lines = (budgetStore.listLines as () => Array<{ id: string }>)();
    const target = lines.find((l) => l.id === line.id)!;
    const afterApprove = (
      position as (l: unknown, r: unknown) => { committed: number; remaining: number }
    )(target, (approvalStore.listRequests as () => SpendRequest[])());
    expect(afterApprove.committed, 'onaydan sonra taahhüt 300.000 olmalı').toBe(300_000);
    expect(afterApprove.remaining, 'onaydan sonra kalan 200.000 olmalı').toBe(200_000);

    step('PAY', MUHASEBE, '2026-08-07');
    const afterPay = (
      position as (l: unknown, r: unknown) => { committed: number; remaining: number }
    )(target, (approvalStore.listRequests as () => SpendRequest[])());
    expect(afterPay.committed, 'ÖDEME taahhüdü ikinci kez düşmemeli').toBe(300_000);
    expect(afterPay.remaining, 'ödeme sonrası kalan yine 200.000 olmalı').toBe(200_000);
  });
});

// ---------------------------------------------------------------------------
// B4–B5 · Fail-closed: eksik/bilinmeyen kalem, eski boolean, bozuk yük
// ---------------------------------------------------------------------------

describe('B · bütçe denetimi kapalı devre başarısız olur', () => {
  beforeEach(async () => {
    clearKeys();
    await refreshAll();
  });
  afterEach(async () => {
    cleanup();
    clearKeys();
    await refreshAll();
  });

  it('B4. eksik/bilinmeyen kalem ve eski budgetAvailable:true onayı YETKİLENDİRMEZ', async () => {
    const approvalsApi = await load(APPROVAL_STORE_PATH);
    const approvalStore = obj(approvalsApi, 'approvalStore');

    const make = (title: string, budgetLineId: string | null): SpendRequest =>
      (approvalStore.createDraft as (i: unknown, a: unknown) => SpendRequest)(
        {
          title,
          amount: 20_000,
          category: 'OPEX',
          vendor: 'Tedarikçi B',
          budgetLine: 'Serbest metin bütçe',
          budgetLineId,
          // ESKİ, talep edenin kendi beyanı: artık yetki DEĞİLDİR.
          budgetAvailable: true,
          evidenceRefs: ['teklif/b.pdf'],
          needBy: '2026-08-30',
          emergency: false,
          notes: null,
        },
        AYSE,
      );

    for (const [title, id] of [
      ['Kalemsiz talep', null],
      ['Bilinmeyen kalemli talep', 'bl_yok_123'],
    ] as Array<[string, string | null]>) {
      const created = make(title, id);
      (approvalStore.transition as (c: unknown) => unknown)({
        kind: 'SUBMIT',
        requestId: created.id,
        actor: AYSE,
        asOf: '2026-08-05',
      });

      const requestsBefore = window.localStorage.getItem(REQUESTS_KEY) ?? '[]';
      const eventsBefore = window.localStorage.getItem(EVENTS_KEY) ?? '[]';
      let thrown: Error | null = null;
      try {
        (approvalStore.transition as (c: unknown) => unknown)({
          kind: 'APPROVE',
          requestId: created.id,
          actor: YONETICI,
          asOf: '2026-08-06',
        });
      } catch (err) {
        thrown = err as Error;
      }
      expect(thrown, `${title}: bütçe kalemi çözülemeden onay verilmemeli`).toBeTruthy();
      expect(
        `${thrown!.message} ${(thrown as Error & { reasons?: string[] }).reasons?.join(' ') ?? ''}`,
        `${title}: gerekçe bütçe kalemini anmalı`,
      ).toMatch(/bütçe/i);
      expect(window.localStorage.getItem(REQUESTS_KEY) ?? '[]', `${title}: talep baytları`).toBe(
        requestsBefore,
      );
      expect(window.localStorage.getItem(EVENTS_KEY) ?? '[]', `${title}: olay baytları`).toBe(
        eventsBefore,
      );
    }
  });

  it('B5. bozuk bütçe yükü yazmayı engeller, karantinaya alınır ve BOŞ TOHUMLA ezilmez', async () => {
    window.localStorage.setItem(BUDGET_KEY, '{bozuk-json');
    await refreshAll();

    const api = await load(BUDGET_STORE_PATH);
    const readiness = fn(api, 'getBudgetReadiness')() as { status?: string; quarantineKey?: string };
    expect(readiness.status, 'bozuk yükte bütçe katmanı engellenmeli').toBe('blocked');
    expect(
      window.localStorage.getItem(BUDGET_KEY),
      'kullanıcının ham bayt’ları korunmalı — boş tohumla EZİLMEMELİ',
    ).toBe('{bozuk-json');
    expect(
      window.localStorage.getItem(`${BUDGET_KEY}.quarantine`),
      'ham yük karantina anahtarına yedeklenmeli',
    ).toBe('{bozuk-json');

    const store = obj(api, 'budgetStore');
    let thrown: Error | null = null;
    try {
      (store.createLine as (i: unknown) => unknown)({
        name: 'Engelde yazılmamalı',
        category: 'OPEX',
        period: '2026-Q3',
        allocated: 1_000,
        note: null,
      });
    } catch (err) {
      thrown = err as Error;
    }
    expect(thrown, 'engelli katmanda bütçe yazımı reddedilmeli').toBeTruthy();
    expect(window.localStorage.getItem(BUDGET_KEY), 'ham bayt’lar hâlâ yerinde olmalı').toBe(
      '{bozuk-json',
    );

    // Küresel hazırlık bu katmanı GEZİNMEDEN bağımsız görmeli.
    const rt = await load('../services/runtimeReadiness');
    const global = fn(rt, 'getRuntimeReadiness')() as {
      status: string;
      blockages: Array<{ layer: string }>;
    };
    expect(global.status, 'bütçe engeli küresel hazırlığı engellemeli').toBe('blocked');
    expect(
      global.blockages.map((b) => b.layer),
      'bütçe katmanı küresel hazırlıkta görünmeli',
    ).toContain('budgetLines');

    // Yayımlanmış eski üç anahtarlı yüzey AYNEN kalmalı.
    const snapshot = fn(rt, 'getRepositoryReadinessSnapshot')() as Record<string, unknown>;
    expect(
      Object.keys(snapshot).sort(),
      'eski hazırlık yüzeyi genişletilmemeli',
    ).toEqual(['decisions', 'items', 'smartGoals']);
  });
});

// ---------------------------------------------------------------------------
// B6–B8 · Kalem yaşam döngüsü ve arayüz sözleşmesi
// ---------------------------------------------------------------------------

describe('B · kalem düzenleme/silme taahhüdü sessizce bozamaz', () => {
  beforeEach(async () => {
    clearKeys();
    await refreshAll();
  });
  afterEach(async () => {
    cleanup();
    clearKeys();
    await refreshAll();
  });

  it('B6. taahhüt altındaki tahsisat ve referanslı kalem silme MUTASYONSUZ reddedilir', async () => {
    const budgetApi = await load(BUDGET_STORE_PATH);
    const budgetStore = obj(budgetApi, 'budgetStore');
    const approvalsApi = await load(APPROVAL_STORE_PATH);
    const approvalStore = obj(approvalsApi, 'approvalStore');

    const line = (budgetStore.createLine as (i: unknown) => { id: string })({
      name: 'Ofis Bütçesi',
      category: 'CAPEX',
      period: '2026-Q3',
      allocated: 500_000,
      note: null,
    });
    const created = (approvalStore.createDraft as (i: unknown, a: unknown) => SpendRequest)(
      {
        title: 'Ofis kurulumu',
        amount: 300_000,
        category: 'CAPEX',
        vendor: 'Mobilya B',
        budgetLine: 'Ofis Bütçesi',
        budgetLineId: line.id,
        evidenceRefs: ['teklif/m.pdf'],
        needBy: '2026-08-30',
        emergency: false,
        notes: null,
      },
      AYSE,
    );
    (approvalStore.transition as (c: unknown) => unknown)({
      kind: 'SUBMIT',
      requestId: created.id,
      actor: AYSE,
      asOf: '2026-08-05',
    });
    (approvalStore.transition as (c: unknown) => unknown)({
      kind: 'APPROVE',
      requestId: created.id,
      actor: PATRON,
      asOf: '2026-08-06',
    });

    const before = window.localStorage.getItem(BUDGET_KEY) ?? '[]';

    let lowered: Error | null = null;
    try {
      (budgetStore.updateLine as (id: string, p: unknown) => unknown)(line.id, {
        allocated: 100_000,
      });
    } catch (err) {
      lowered = err as Error;
    }
    expect(lowered, 'taahhüdün altına indirilen tahsisat reddedilmeli').toBeTruthy();
    expect(`${lowered!.message}`, 'gerekçe taahhüdü anmalı').toMatch(/taahhüt|bütçe/i);
    expect(window.localStorage.getItem(BUDGET_KEY) ?? '[]', 'kalem baytları değişmemeli').toBe(
      before,
    );

    let removed: Error | null = null;
    try {
      (budgetStore.removeLine as (id: string) => unknown)(line.id);
    } catch (err) {
      removed = err as Error;
    }
    expect(removed, 'referanslı kalemin silinmesi reddedilmeli').toBeTruthy();
    expect(`${removed!.message}`, 'gerekçe referansı anmalı').toMatch(/talep|referans|bağlı/i);
    expect(window.localStorage.getItem(BUDGET_KEY) ?? '[]', 'silme denemesi mutasyon yapmamalı').toBe(
      before,
    );

    // Taahhüdün ÜSTÜNDE bir tahsisat serbestçe güncellenebilmeli.
    (budgetStore.updateLine as (id: string, p: unknown) => unknown)(line.id, {
      allocated: 400_000,
    });
    const after = (budgetStore.listLines as () => Array<{ id: string; allocated: number }>)().find(
      (l) => l.id === line.id,
    );
    expect(after!.allocated, 'taahhüt üstü tahsisat güncellenebilmeli').toBe(400_000);
  });

  it('B7. /onay-yetki bütçe formu/seçimi/tablosu sunar ve “Bütçe uygun” kutusu YOKTUR', async () => {
    const { container } = renderApprovals();
    await within(container).findByRole('heading', { level: 1 });
    const q = within(container);

    // Gerçek bir bütçe yüzeyi: form + seçim + tablo.
    for (const re of [/Bütçe kalemi adı/i, /Bütçe kategorisi/i, /Bütçe dönemi/i, /Ayrılan tutar/i]) {
      const el = q.getByLabelText(re);
      expect(el.id, `${re} kontrolünün kimliği olmalı`).toBeTruthy();
      expect(
        container.querySelector(`label[for="${el.id}"]`),
        `${re} için bağlı bir etiket olmalı`,
      ).toBeTruthy();
    }
    expect(q.getByRole('button', { name: /^Bütçe kalemi ekle$/ })).toBeTruthy();
    expect(
      (q.getByLabelText(/^Bütçe kalemi$/i) as HTMLElement).tagName,
      'taslak formundaki bütçe kalemi bir SEÇİM olmalı',
    ).toBe('SELECT');

    createBudgetLineViaUi(container, {
      name: 'Tablo Bütçesi',
      category: 'OPEX',
      period: '2026-Q3',
      allocated: '250000',
    });
    const row = norm(budgetRow(container, 'Tablo Bütçesi').textContent);
    expect(row, 'tabloda ayrılan tutar olmalı').toMatch(/250\.000/);
    expect(row, 'taahhüt edilmemiş kalemde kalan = ayrılan olmalı').toMatch(/250\.000/);

    // Talep edenin kendi beyanı olan kutu KALDIRILMIŞ olmalı.
    expect(
      q.queryByLabelText(/^Bütçe uygun$/i),
      'talep edenin işaretlediği “Bütçe uygun” kutusu kaldırılmalı',
    ).toBeNull();
    expect(
      q.queryByLabelText(/Düzenlenen bütçe uygun/i),
      'düzenleme formundaki “Bütçe uygun” kutusu da kaldırılmalı',
    ).toBeNull();
  });

  it('B8. bütçe yüzeyi tarayıcı-yerel varsayım sınırını açıkça yazar', async () => {
    const { container } = renderApprovals();
    await within(container).findByRole('heading', { level: 1 });
    const text = norm(container.textContent);

    expect(text, 'bütçe verisinin kullanıcı varsayımı olduğu yazmalı').toMatch(
      /kullanıcı varsayımı/i,
    );
    expect(text, 'tarayıcı-yerel olduğu yazmalı').toMatch(/tarayıcı/i);
    expect(text, 'ERP/muhasebe gerçekleşeni iddiası reddedilmeli').toMatch(
      /muhasebe|ERP|gerçekleşen/i,
    );
    expect(text, 'prototip sınırı korunmalı').toMatch(/prototip|frontend/i);
    expect(text, 'banka/ödeme icrası iddiası reddedilmeli').toMatch(/ödeme icrası|gerçek ödeme/i);
  });
});
