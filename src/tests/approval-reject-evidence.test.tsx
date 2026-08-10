import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../app/App';
import type { ApprovalEvent, SpendRequest } from '../domain/approvals';
import { RoleScope } from '../domain/enums';

/**
 * ÜRÜN AMACI W2 — RET (REJECT) ve ÖDEME SONRASI KANIT (EVIDENCE).
 *
 * Gereksinim dayanağı: orijinal istek — harcama onayları ve yetki/sorumluluk
 * matrisi. W1 sonrası harcama yaşam döngüsü hâlâ EKSİKTİR: `ApprovalAction`
 * REJECT ve EVIDENCE'ı ADIYLA tanır, ama `TransitionKind` ve /onay-yetki yalnızca
 * SUBMIT/APPROVE/PAY sunar. Yani talep edilen bir harcama RESMEN reddedilemez ve
 * ödenmiş bir talebe TİPLİ bir ödeme sonrası kanıt kaydı eklenemez.
 *
 * Bu koşum DÜZELTME ÖNCESİ uygulamaya karşı KIRMIZI olmalıdır.
 *
 * DÜRÜSTLÜK SINIRI (burada da sınanır): bunlar TARAYICI-YEREL iş akışı ve
 * ekleme-yalnız SUNUM kayıtlarıdır. Banka ödemesi, kanuni kanıt kasası,
 * değiştirilemez sunucu defteri ya da üretim yetkilendirme sistemi DEĞİLDİR.
 */

vi.mock('echarts', () => ({
  init: () => ({ setOption() {}, resize() {}, dispose() {}, on() {} }),
  graphic: { clipRectByRect: () => ({}) },
}));

/** Ürün yüzeyi henüz yokken davranış iddiasıyla kırılmak için değişken yol. */
const APPROVAL_STORE_PATH = '../services/approvalStore';
const BUDGET_STORE_PATH = '../services/budgetStore';

type Api = Record<string, unknown>;

async function load(path: string): Promise<Api> {
  try {
    return (await import(/* @vite-ignore */ path)) as Api;
  } catch (err) {
    return { __missing: `${path} yüklenemedi: ${String(err)}` };
  }
}

function obj(api: Api, name: string): Record<string, unknown> {
  expect(
    api[name] != null && typeof api[name] === 'object',
    `${name} dışa aktarılmıyor (${String(api.__missing ?? 'modül yüklendi ama yüzey eksik')})`,
  ).toBe(true);
  return api[name] as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Anahtarlar, aktörler ve temizlik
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

/** 80.000 ₺ → 50k–250k bandı → karar verici YÖNETİCİ rolüdür. */
const AMOUNT_MID = 80_000;
const EVIDENCE_REF = 'dekont/odeme-001.pdf';
const EVIDENCE_REF_2 = 'dekont/odeme-002.pdf';
const REJECT_REASON = 'Bütçe kalemi yetersiz; teklif yenilenmeden onaylanamaz.';

const AYSE = { name: 'Ayşe (İdari)', role: RoleScope.MANAGER_ONLY };
const YONETICI = { name: 'Yönetici', role: RoleScope.EXECUTIVE_MANAGER };
const PATRON = { name: 'Patron / Yatırımcı', role: RoleScope.INVESTOR_OWNER };
const MUHASEBE = { name: 'Muhasebe', role: RoleScope.MANAGER_ONLY };

const readJson = <T,>(key: string): T[] =>
  JSON.parse(window.localStorage.getItem(key) ?? '[]') as T[];

const raw = (key: string): string => window.localStorage.getItem(key) ?? '[]';

const norm = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

const why = (err: Error): string =>
  `${err.message} ${(err as Error & { reasons?: string[] }).reasons?.join(' ') ?? ''}`;

/** Geçişi çağırır ve reddedildiyse hatayı döndürür — hiçbir hata yutulmaz. */
function attempt(store: Record<string, unknown>, cmd: Record<string, unknown>): Error | null {
  try {
    (store.transition as (c: unknown) => unknown)(cmd);
    return null;
  } catch (err) {
    return err as Error;
  }
}

function must(store: Record<string, unknown>, cmd: Record<string, unknown>): void {
  const err = attempt(store, cmd);
  expect(err && why(err), `${String(cmd.kind)} geçişi uygulanmalıydı`).toBeNull();
}

interface Fixture {
  store: Record<string, unknown>;
  requestId: string;
  lineId: string;
}

/**
 * Depo katmanında gerçek bir talep kurar.
 *
 * `budgetLineId` açıkça verilir: `null` geçildiğinde talep ONAYLANAMAZ hâlde
 * kalır — reddin, onaylanabilirliğe BAĞLI OLMADIĞINI kanıtlamak için gereken
 * kurgu tam olarak budur.
 */
async function seedRequest(
  title: string,
  amount: number,
  opts: { withLine?: boolean } = {},
): Promise<Fixture> {
  const budgetApi = await load(BUDGET_STORE_PATH);
  const budgetStore = obj(budgetApi, 'budgetStore');
  const approvalsApi = await load(APPROVAL_STORE_PATH);
  const store = obj(approvalsApi, 'approvalStore');

  const withLine = opts.withLine ?? true;
  /**
   * Kalem adı talebin BAŞLIĞINI İÇERMEZ. Bütçe tablosu ile talep tablosu aynı
   * `tbody tr` seçicisini paylaşır; başlığı içeren bir kalem adı, satır arayan
   * yardımcıyı yanlış tabloya kilitler ve test kendi kurgusunu sınar hâle gelirdi.
   */
  const lineName = `Kalem ${amount} TRY`;
  const line = (budgetStore.createLine as (i: unknown) => { id: string })({
    name: lineName,
    category: 'OPEX',
    period: '2026-Q3',
    allocated: 1_000_000,
    note: null,
  });

  const created = (store.createDraft as (i: unknown, a: unknown) => SpendRequest)(
    {
      title,
      amount,
      category: 'OPEX',
      vendor: `Tedarikçi ${amount}`,
      budgetLine: withLine ? lineName : 'Serbest metin bütçe',
      budgetLineId: withLine ? line.id : null,
      evidenceRefs: ['teklif/w2.pdf'],
      needBy: '2026-08-30',
      emergency: false,
      notes: null,
    },
    AYSE,
  );

  return { store, requestId: created.id, lineId: line.id };
}

/** REQUESTED durumuna getirir (talep sahibi kendi taslağını gönderir). */
async function seedRequested(
  title: string,
  amount = AMOUNT_MID,
  opts: { withLine?: boolean } = {},
): Promise<Fixture> {
  const f = await seedRequest(title, amount, opts);
  must(f.store, { kind: 'SUBMIT', requestId: f.requestId, actor: AYSE, asOf: '2026-08-05' });
  return f;
}

/** PAID durumuna getirir: Ayşe talep eder, Yönetici onaylar, Muhasebe öder. */
async function seedPaid(title: string, amount = AMOUNT_MID): Promise<Fixture> {
  const f = await seedRequested(title, amount);
  must(f.store, { kind: 'APPROVE', requestId: f.requestId, actor: YONETICI, asOf: '2026-08-06' });
  must(f.store, { kind: 'PAY', requestId: f.requestId, actor: MUHASEBE, asOf: '2026-08-07' });
  return f;
}

const statusOf = (id: string): string =>
  readJson<SpendRequest>(REQUESTS_KEY).find((r) => r.id === id)?.status ?? 'YOK';

const eventsOf = (id: string): ApprovalEvent[] =>
  readJson<ApprovalEvent>(EVENTS_KEY).filter((e) => e.requestId === id);

// ---------------------------------------------------------------------------
// RE1–RE5 · REQUESTED → REJECTED: gerekçe, yetki, görevler ayrılığı, kapanış
// ---------------------------------------------------------------------------

describe('RE · talep edilen harcama RESMEN reddedilebilir', () => {
  beforeEach(async () => {
    clearKeys();
    await refreshAll();
  });
  afterEach(async () => {
    cleanup();
    clearKeys();
    await refreshAll();
  });

  it('RE1. yetkili yönetici 80.000 ₺ talebi GEREKÇEYLE reddeder; tam bir REJECT olayı düşer', async () => {
    const { store, requestId } = await seedRequested('Ret akışı');

    const before = eventsOf(requestId).length;
    must(store, {
      kind: 'REJECT',
      requestId,
      actor: YONETICI,
      asOf: '2026-08-06',
      reason: REJECT_REASON,
    });

    expect(statusOf(requestId), 'talep REDDEDİLDİ durumuna geçmeli').toBe('REJECTED');

    const after = eventsOf(requestId);
    expect(after.length, 'ret TAM OLARAK bir olay eklemeli').toBe(before + 1);

    const rejects = after.filter((e) => e.action === 'REJECT');
    expect(rejects.length, 'tek bir REJECT olayı olmalı').toBe(1);
    const ev = rejects[0];
    expect(norm(ev.note), 'REJECT olayı insan gerekçesini TAŞIMALI').toContain(REJECT_REASON);
    expect(ev.actor, 'olay reddeden aktörü taşımalı').toBe(YONETICI.name);
    expect(ev.role, 'olay reddedenin rolünü taşımalı').toBe(YONETICI.role);
    expect(ev.at, 'olay değerlendirme tarihini taşımalı').toBe('2026-08-06');
    expect(ev.policyVersion, 'olay politika sürümünü taşımalı').toBe('AP-2026.1');
  });

  it('RE2. BOŞ gerekçe reddedilir — talep ve olay baytları BİREBİR aynı kalır', async () => {
    const { store, requestId } = await seedRequested('Boş gerekçe');

    for (const reason of [undefined, '', '   ']) {
      const requestsBefore = raw(REQUESTS_KEY);
      const eventsBefore = raw(EVENTS_KEY);

      const err = attempt(store, {
        kind: 'REJECT',
        requestId,
        actor: YONETICI,
        asOf: '2026-08-06',
        ...(reason === undefined ? {} : { reason }),
      });

      expect(err, `gerekçe=${JSON.stringify(reason)}: ret reddedilmeliydi`).toBeTruthy();
      expect(why(err as Error), 'gerekçenin zorunlu olduğu Türkçe yazılmalı').toMatch(
        /gerekçe/i,
      );
      expect(raw(REQUESTS_KEY), 'talep baytları değişmemeli').toBe(requestsBefore);
      expect(raw(EVENTS_KEY), 'olay baytları değişmemeli').toBe(eventsBefore);
      expect(statusOf(requestId), 'durum TALEP EDİLDİ kalmalı').toBe('REQUESTED');
      expect(
        eventsOf(requestId).filter((e) => e.action === 'REJECT').length,
        'reddedilen ret BAŞARI olayı eklememeli',
      ).toBe(0);
    }
  });

  it('RE3. talep sahibi kendi talebini, yetkisiz/yanlış bant aktörü hiçbir talebi reddedemez', async () => {
    const mid = await seedRequested('Yetki reddi');
    const big = await seedRequested('Bant reddi', 300_000);

    const cases: Array<[string, Fixture, { name: string; role: RoleScope }, RegExp[]]> = [
      // Görevler ayrılığı: reddetmek de bir KARARDIR; talep sahibi veremez.
      ['talep sahibi kendi talebini', mid, AYSE, [/ayrıl|kendi/i]],
      // Yetkisiz rol: karar bandını kendi rolüyle karşılamıyor, vekâleti de yok.
      ['yetkisiz rol', mid, MUHASEBE, [/yetki|vekâlet/i]],
      /**
       * Yanlış bant: 300.000 ₺ patron bandıdır; yöneticinin KENDİ rolü yetmez.
       *
       * Yöneticiye yazılmış bir vekâlet VARDIR ama üst limiti 250.000 ₺'dir.
       * Gerekçe bu yüzden genel "patron onayı gerekir" cümlesi değil, elindeki
       * vekâletin NEDEN yetmediğini somut tutarlarla söyleyen cümledir — bu W1
       * yetki davranışıdır ve ret onu aynen devralır. İddia zayıflatılmaz:
       * gerekçenin hem yetki/vekâlet dilini hem de iki somut tutarı taşıması
       * beklenir.
       */
      ['yanlış bant', big, YONETICI, [/yetki|vekâlet|patron/i, /250\.000/, /300\.000/]],
    ];

    for (const [label, fixture, actor, patterns] of cases) {
      const requestsBefore = raw(REQUESTS_KEY);
      const eventsBefore = raw(EVENTS_KEY);

      const err = attempt(fixture.store, {
        kind: 'REJECT',
        requestId: fixture.requestId,
        actor,
        asOf: '2026-08-06',
        reason: REJECT_REASON,
      });

      expect(err, `${label}: ret reddedilmeliydi`).toBeTruthy();
      for (const pattern of patterns) {
        expect(why(err as Error), `${label}: gerekçe anlaşılır olmalı`).toMatch(pattern);
      }
      expect(raw(REQUESTS_KEY), `${label}: talep baytları`).toBe(requestsBefore);
      expect(raw(EVENTS_KEY), `${label}: olay baytları`).toBe(eventsBefore);
      expect(statusOf(fixture.requestId), `${label}: durum korunmalı`).toBe('REQUESTED');
    }

    // Patron 300.000 ₺ talebi reddedebilmeli: bant yetkisi karşılanıyor.
    must(big.store, {
      kind: 'REJECT',
      requestId: big.requestId,
      actor: PATRON,
      asOf: '2026-08-06',
      reason: REJECT_REASON,
    });
    expect(statusOf(big.requestId), 'yetkili patron reddi geçmeli').toBe('REJECTED');
  });

  it('RE4. ONAYLANAMAYAN talep bile yetkili karar vericice reddedilebilir', async () => {
    // Bütçe kalemi YOK: bu talep onaylanamaz. Ret tam da bunun için vardır.
    const { store, requestId } = await seedRequested('Bütçesiz talep', AMOUNT_MID, {
      withLine: false,
    });

    const approveErr = attempt(store, {
      kind: 'APPROVE',
      requestId,
      actor: YONETICI,
      asOf: '2026-08-06',
    });
    expect(approveErr, 'bütçe kalemi çözülemeyen talep ONAYLANAMAZ').toBeTruthy();
    expect(why(approveErr as Error), 'onay gerekçesi bütçeyi anmalı').toMatch(/bütçe/i);

    must(store, {
      kind: 'REJECT',
      requestId,
      actor: YONETICI,
      asOf: '2026-08-06',
      reason: 'Bütçe kalemi bağlanmadığı için talep reddedildi.',
    });
    expect(statusOf(requestId), 'onaylanamayan talep yine de reddedilebilmeli').toBe('REJECTED');
    expect(
      norm(eventsOf(requestId).find((e) => e.action === 'REJECT')?.note),
      'ret gerekçesi deftere düşmeli',
    ).toContain('Bütçe kalemi bağlanmadığı için talep reddedildi.');
  });

  it('RE5. REDDEDİLEN talep ONAY/ÖDEME/KANIT kabul etmez; gerekçe DURUMU adlandırır', async () => {
    const { store, requestId } = await seedRequested('Kapanmış talep');
    must(store, {
      kind: 'REJECT',
      requestId,
      actor: YONETICI,
      asOf: '2026-08-06',
      reason: REJECT_REASON,
    });

    const blocked: Array<[string, Record<string, unknown>]> = [
      ['APPROVE', { kind: 'APPROVE', requestId, actor: PATRON, asOf: '2026-08-07' }],
      ['PAY', { kind: 'PAY', requestId, actor: MUHASEBE, asOf: '2026-08-07' }],
      [
        'EVIDENCE',
        {
          kind: 'EVIDENCE',
          requestId,
          actor: MUHASEBE,
          asOf: '2026-08-07',
          evidenceRef: EVIDENCE_REF,
        },
      ],
      [
        'REJECT',
        {
          kind: 'REJECT',
          requestId,
          actor: PATRON,
          asOf: '2026-08-07',
          reason: 'İkinci ret denemesi.',
        },
      ],
    ];

    for (const [label, cmd] of blocked) {
      const requestsBefore = raw(REQUESTS_KEY);
      const eventsBefore = raw(EVENTS_KEY);
      const err = attempt(store, cmd);

      expect(err, `${label}: reddedilmiş talepte geçiş kapalı olmalı`).toBeTruthy();
      const text = why(err as Error);
      expect(text, `${label}: gerekçe MEVCUT durumu adlandırmalı`).toMatch(/REJECTED/);
      expect(text, `${label}: gerekçe GEREKEN durumu adlandırmalı`).toMatch(
        /REQUESTED|APPROVED|PAID/,
      );
      expect(raw(REQUESTS_KEY), `${label}: talep baytları`).toBe(requestsBefore);
      expect(raw(EVENTS_KEY), `${label}: olay baytları`).toBe(eventsBefore);
    }

    expect(statusOf(requestId), 'durum REDDEDİLDİ kalmalı').toBe('REJECTED');
  });
});

// ---------------------------------------------------------------------------
// RE6–RE8 · PAID → PAID: ödeme sonrası TİPLİ kanıt, yineleme, kalıcılık
// ---------------------------------------------------------------------------

describe('RE · ödenmiş talebe ödeme sonrası kanıt eklenebilir', () => {
  beforeEach(async () => {
    clearKeys();
    await refreshAll();
  });
  afterEach(async () => {
    cleanup();
    clearKeys();
    await refreshAll();
  });

  it('RE6. PAID talep kanıtı kabul eder; PAID kalır, TALEP ve ÖNCEKİ olay baytları korunur', async () => {
    const { store, requestId } = await seedPaid('Kanıt akışı');

    const requestsBefore = raw(REQUESTS_KEY);
    const eventsBefore = readJson<ApprovalEvent>(EVENTS_KEY);
    const preApprovalRefs = readJson<SpendRequest>(REQUESTS_KEY).find(
      (r) => r.id === requestId,
    )!.evidenceRefs;

    must(store, {
      kind: 'EVIDENCE',
      requestId,
      actor: MUHASEBE,
      asOf: '2026-08-08',
      evidenceRef: EVIDENCE_REF,
      note: 'Banka dekontu arşive alındı.',
    });

    // Talep hiç yeniden yazılmaz: durum, ödeme öncesi kanıt listesi, her şey aynı.
    expect(statusOf(requestId), 'kanıt eklemek durumu değiştirmemeli').toBe('PAID');
    expect(raw(REQUESTS_KEY), 'ödenmiş talebin baytları KORUNMALI').toBe(requestsBefore);
    expect(
      readJson<SpendRequest>(REQUESTS_KEY).find((r) => r.id === requestId)!.evidenceRefs,
      'ONAY ÖNCESİ kanıt listesi yeniden yazılmamalı',
    ).toEqual(preApprovalRefs);

    // Defter EKLEMELİDİR: önceki olaylar sıra ve bayt olarak aynen durur.
    const eventsAfter = readJson<ApprovalEvent>(EVENTS_KEY);
    expect(eventsAfter.length, 'tam olarak bir olay eklenmeli').toBe(eventsBefore.length + 1);
    expect(
      eventsAfter.slice(0, eventsBefore.length).map((e) => JSON.stringify(e)),
      'önceki olayların sırası ve baytları korunmalı',
    ).toEqual(eventsBefore.map((e) => JSON.stringify(e)));

    const evidences = eventsOf(requestId).filter((e) => e.action === 'EVIDENCE');
    expect(evidences.length, 'tam olarak bir EVIDENCE olayı olmalı').toBe(1);
    expect(
      (evidences[0] as ApprovalEvent & { evidenceRef?: string | null }).evidenceRef,
      'kanıt referansı TİPLİ alanda yaşamalı — düz metinden ayrıştırılmamalı',
    ).toBe(EVIDENCE_REF);
    expect(norm(evidences[0].note), 'isteğe bağlı not ayrıca taşınmalı').toContain(
      'Banka dekontu arşive alındı.',
    );
  });

  it('RE7. boş ve YİNELENEN kanıt referansı mutasyonsuz reddedilir; farklı referans sırayla eklenir', async () => {
    const { store, requestId } = await seedPaid('Yinelenen kanıt');
    must(store, {
      kind: 'EVIDENCE',
      requestId,
      actor: MUHASEBE,
      asOf: '2026-08-08',
      evidenceRef: EVIDENCE_REF,
    });

    const refused: Array<[string, Record<string, unknown>, RegExp]> = [
      ['boş referans', { evidenceRef: '' }, /kanıt referansı/i],
      ['yalnızca boşluk', { evidenceRef: '   ' }, /kanıt referansı/i],
      ['alan hiç yok', {}, /kanıt referansı/i],
      ['birebir yineleme', { evidenceRef: EVIDENCE_REF }, /zaten|yinele/i],
      ['boşluklu yineleme', { evidenceRef: `  ${EVIDENCE_REF}  ` }, /zaten|yinele/i],
    ];

    for (const [label, patch, pattern] of refused) {
      const requestsBefore = raw(REQUESTS_KEY);
      const eventsBefore = raw(EVENTS_KEY);
      const err = attempt(store, {
        kind: 'EVIDENCE',
        requestId,
        actor: MUHASEBE,
        asOf: '2026-08-09',
        ...patch,
      });

      expect(err, `${label}: reddedilmeliydi`).toBeTruthy();
      expect(why(err as Error), `${label}: gerekçe anlaşılır olmalı`).toMatch(pattern);
      expect(raw(REQUESTS_KEY), `${label}: talep baytları`).toBe(requestsBefore);
      expect(raw(EVENTS_KEY), `${label}: olay baytları`).toBe(eventsBefore);
    }

    // FARKLI bir referans sıraya eklenebilmeli.
    must(store, {
      kind: 'EVIDENCE',
      requestId,
      actor: MUHASEBE,
      asOf: '2026-08-10',
      evidenceRef: EVIDENCE_REF_2,
    });

    const refs = eventsOf(requestId)
      .filter((e) => e.action === 'EVIDENCE')
      .map((e) => (e as ApprovalEvent & { evidenceRef?: string | null }).evidenceRef);
    expect(refs, 'kanıtlar eklenme SIRASINDA durmalı').toEqual([EVIDENCE_REF, EVIDENCE_REF_2]);
    expect(statusOf(requestId), 'kanıt eklemek durumu hâlâ değiştirmemeli').toBe('PAID');
  });

  it('RE8. ret durumu ve kanıt olayları yeniden yüklemede KORUNUR', async () => {
    const rejected = await seedRequested('Kalıcı ret');
    must(rejected.store, {
      kind: 'REJECT',
      requestId: rejected.requestId,
      actor: YONETICI,
      asOf: '2026-08-06',
      reason: REJECT_REASON,
    });

    const paid = await seedPaid('Kalıcı kanıt');
    must(paid.store, {
      kind: 'EVIDENCE',
      requestId: paid.requestId,
      actor: MUHASEBE,
      asOf: '2026-08-08',
      evidenceRef: EVIDENCE_REF,
    });

    // Yeniden okuma: depo tazelenir ve sayfa yeniden kurulur.
    await refreshAll();
    const { container } = render(
      <MemoryRouter initialEntries={['/onay-yetki']}>
        <App />
      </MemoryRouter>,
    );
    await within(container).findByRole('heading', { level: 1 });

    expect(statusOf(rejected.requestId), 'REDDEDİLDİ durumu kalıcı olmalı').toBe('REJECTED');
    const rejectEvent = eventsOf(rejected.requestId).find((e) => e.action === 'REJECT');
    expect(rejectEvent, 'REJECT olayı kalıcı olmalı').toBeTruthy();
    expect(norm(rejectEvent!.note), 'gerekçe kalıcı olmalı').toContain(REJECT_REASON);

    const evidence = eventsOf(paid.requestId).find((e) => e.action === 'EVIDENCE');
    expect(evidence, 'EVIDENCE olayı kalıcı olmalı').toBeTruthy();
    expect(
      (evidence as ApprovalEvent & { evidenceRef?: string | null }).evidenceRef,
      'tipli kanıt referansı kalıcı olmalı',
    ).toBe(EVIDENCE_REF);
    expect(statusOf(paid.requestId), 'ödenmiş talep ödenmiş kalmalı').toBe('PAID');

    // Arayüz de yeniden yüklenen kaydı göstermeli.
    const text = norm(container.textContent);
    expect(text, 'ret gerekçesi arayüzde görünmeli').toContain(REJECT_REASON);
    expect(text, 'kanıt referansı arayüzde görünmeli').toContain(EVIDENCE_REF);
  });
});

// ---------------------------------------------------------------------------
// RE9–RE10 · /onay-yetki GERÇEK kontroller sunar (statik metin değil)
// ---------------------------------------------------------------------------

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

function selectActor(container: HTMLElement, index: number): void {
  fireEvent.change(within(container).getByLabelText(/Bu rolle değerlendir/i), {
    target: { value: String(index) },
  });
}

function createBudgetLineViaUi(container: HTMLElement, name: string): string {
  const q = within(container);
  fireEvent.change(q.getByLabelText(/Bütçe kalemi adı/i), { target: { value: name } });
  fireEvent.change(q.getByLabelText(/Bütçe kategorisi/i), { target: { value: 'OPEX' } });
  fireEvent.change(q.getByLabelText(/Bütçe dönemi/i), { target: { value: '2026-Q3' } });
  fireEvent.change(q.getByLabelText(/Ayrılan tutar/i), { target: { value: '1000000' } });
  fireEvent.click(q.getByRole('button', { name: /^Bütçe kalemi ekle$/ }));
  const lines = JSON.parse(window.localStorage.getItem(BUDGET_KEY) ?? '[]') as Array<{ id: string }>;
  expect(lines.length, 'bütçe kalemi kalıcı olmalı').toBeGreaterThan(0);
  return lines[lines.length - 1].id;
}

function createDraftViaUi(
  container: HTMLElement,
  fields: { title: string; amount: string; vendor: string },
): void {
  // Kalem adı başlığı İÇERMEZ; bkz. seedRequest'teki aynı gerekçe.
  const lineId = createBudgetLineViaUi(container, `Kalem ${fields.vendor}`);
  const q = within(container);
  fireEvent.change(q.getByLabelText(/Talep başlığı/i), { target: { value: fields.title } });
  fireEvent.change(q.getByLabelText(/^Tutar/i), { target: { value: fields.amount } });
  fireEvent.change(q.getByLabelText(/^Kategori$/i), { target: { value: 'OPEX' } });
  fireEvent.change(q.getByLabelText(/^Tedarikçi$/i), { target: { value: fields.vendor } });
  fireEvent.change(q.getByLabelText(/^Bütçe kalemi$/i), { target: { value: lineId } });
  fireEvent.change(q.getByLabelText(/Kanıt referansları/i), { target: { value: 'teklif/ui.pdf' } });
  fireEvent.click(q.getByRole('button', { name: /^Taslak oluştur$/ }));
}

/** Etiketin GERÇEK bir kontrole bağlı olduğunu doğrular — statik metin yetmez. */
function labelledControl(container: HTMLElement, re: RegExp): HTMLElement {
  const el = within(container).getByLabelText(re);
  expect(el.id, `${re} kontrolünün kimliği olmalı`).toBeTruthy();
  expect(
    container.querySelector(`label[for="${el.id}"]`),
    `${re} için bağlı bir etiket olmalı`,
  ).toBeTruthy();
  return el;
}

/** Bir talebin olay defteri tablosunu başlığından bulur. */
function ledgerTable(container: HTMLElement, title: string): HTMLTableElement {
  const tables = Array.from(container.querySelectorAll('table.data')) as HTMLTableElement[];
  const table = tables.find((t) =>
    norm(t.querySelector('caption')?.textContent).includes(`${title} — olay kaydı`),
  );
  expect(table, `“${title}” için olay defteri tablosu bulunamadı`).toBeTruthy();
  return table as HTMLTableElement;
}

function columnIndex(table: HTMLTableElement, header: RegExp): number {
  const heads = Array.from(table.querySelectorAll('thead th')).map((th) => norm(th.textContent));
  const idx = heads.findIndex((h) => header.test(h));
  expect(idx, `“${header}” sütunu defterde yok (mevcut: ${heads.join(' | ')})`).toBeGreaterThan(-1);
  return idx;
}

describe('RE · /onay-yetki ret ve kanıt için GERÇEK kontroller sunar', () => {
  beforeEach(async () => {
    clearKeys();
    await refreshAll();
  });
  afterEach(async () => {
    cleanup();
    clearKeys();
    await refreshAll();
  });

  it('RE9. arayüzden zorunlu gerekçeyle ret uygulanır; gerekçesiz ret KAPALIDIR', async () => {
    const { container } = renderApprovals();
    await within(container).findByRole('heading', { level: 1 });

    const TITLE = 'Arayüz reddi';
    selectActor(container, 3); // Ayşe (İdari) talep sahibi olur
    createDraftViaUi(container, { title: TITLE, amount: '80000', vendor: 'Tedarikçi R' });
    fireEvent.click(within(requestRow(container, TITLE)).getByRole('button', { name: /^Gönder$/ }));

    // Talep sahibi kendi talebini reddedemez: yüzey KAPALI ve gerekçesi görünür.
    const ownRow = requestRow(container, TITLE);
    const ownReject = within(ownRow).getByRole('button', { name: /^Reddet$/ }) as HTMLButtonElement;
    expect(ownReject.disabled, 'talep sahibinde ret düğmesi kapalı olmalı').toBe(true);
    expect(
      ownReject.getAttribute('aria-describedby'),
      'kapalı ret düğmesinin gerekçesi erişilebilir biçimde bağlanmalı',
    ).toBeTruthy();
    expect(norm(ownRow.textContent), 'gerekçe görevler ayrılığını anmalı').toMatch(/ayrıl|kendi/i);

    // Yetkili yönetici reddedebilmeli.
    selectActor(container, 0);
    const reject = within(requestRow(container, TITLE)).getByRole('button', {
      name: /^Reddet$/,
    }) as HTMLButtonElement;
    expect(reject.disabled, 'yetkili rolde ret düğmesi açık olmalı').toBe(false);
    fireEvent.click(reject);

    // Gerçek bir gerekçe kontrolü açılmalı — prompt()/confirm() değil.
    const reasonEl = labelledControl(container, /^Ret gerekçesi$/i);
    expect(
      ['TEXTAREA', 'INPUT'].includes(reasonEl.tagName),
      'ret gerekçesi düzenlenebilir bir kontrol olmalı',
    ).toBe(true);

    const submitBlank = within(container).getByRole('button', {
      name: /^Reddi uygula$/,
    }) as HTMLButtonElement;
    expect(submitBlank.disabled, 'gerekçe boşken ret uygulanamamalı').toBe(true);

    fireEvent.change(reasonEl, { target: { value: REJECT_REASON } });
    fireEvent.click(within(container).getByRole('button', { name: /^Reddi uygula$/ }));

    expect(norm(requestRow(container, TITLE).textContent), 'satır reddedildi olmalı').toMatch(
      /Reddedildi/,
    );

    const stored = readJson<ApprovalEvent>(EVENTS_KEY).filter((e) => e.action === 'REJECT');
    expect(stored.length, 'arayüzden yapılan ret deftere düşmeli').toBe(1);
    expect(norm(stored[0].note), 'gerekçe deftere düşmeli').toContain(REJECT_REASON);
    expect(norm(container.textContent), 'gerekçe defterde görünmeli').toContain(REJECT_REASON);

    // Reddedilen talepte onay ve ödeme kapalı ve gerekçesi DURUMU adlandırıyor.
    const closed = requestRow(container, TITLE);
    expect(
      (within(closed).getByRole('button', { name: /^Onayla$/ }) as HTMLButtonElement).disabled,
      'reddedilen talep onaylanamaz',
    ).toBe(true);
    expect(
      (within(closed).getByRole('button', { name: /^Öde$/ }) as HTMLButtonElement).disabled,
      'reddedilen talep ödenemez',
    ).toBe(true);
    expect(norm(closed.textContent), 'gerekçe mevcut durumu adlandırmalı').toMatch(/REJECTED/);
  });

  it('RE10. ödenmiş talebe arayüzden kanıt eklenir; defter kanıt referansını NOTTAN AYRI gösterir', async () => {
    const { container } = renderApprovals();
    await within(container).findByRole('heading', { level: 1 });

    const TITLE = 'Arayüz kanıtı';
    selectActor(container, 3);
    createDraftViaUi(container, { title: TITLE, amount: '80000', vendor: 'Tedarikçi K' });
    fireEvent.click(within(requestRow(container, TITLE)).getByRole('button', { name: /^Gönder$/ }));

    // Ödenmemiş talepte kanıt yüzeyi KAPALI ve gerekçesi görünür.
    const openBefore = within(requestRow(container, TITLE)).getByRole('button', {
      name: /^Kanıt ekle$/,
    }) as HTMLButtonElement;
    expect(openBefore.disabled, 'ödenmemiş talepte kanıt eklenemez').toBe(true);
    expect(norm(requestRow(container, TITLE).textContent), 'gerekçe PAID durumunu anmalı').toMatch(
      /PAID/,
    );

    selectActor(container, 0);
    fireEvent.click(within(requestRow(container, TITLE)).getByRole('button', { name: /^Onayla$/ }));
    selectActor(container, 2);
    fireEvent.click(within(requestRow(container, TITLE)).getByRole('button', { name: /^Öde$/ }));
    expect(norm(requestRow(container, TITLE).textContent), 'ödenmiş olmalı').toMatch(/Ödendi/);

    const open = within(requestRow(container, TITLE)).getByRole('button', {
      name: /^Kanıt ekle$/,
    }) as HTMLButtonElement;
    expect(open.disabled, 'ödenmiş talepte kanıt yüzeyi açılabilmeli').toBe(false);
    fireEvent.click(open);

    const refEl = labelledControl(container, /^Ödeme sonrası kanıt referansı$/i);
    const noteEl = labelledControl(container, /^Kanıt notu$/i);

    const saveBlank = within(container).getByRole('button', {
      name: /^Kanıtı kaydet$/,
    }) as HTMLButtonElement;
    expect(saveBlank.disabled, 'referans boşken kanıt kaydedilememeli').toBe(true);

    fireEvent.change(refEl, { target: { value: EVIDENCE_REF } });
    fireEvent.change(noteEl, { target: { value: 'Banka dekontu arşive alındı.' } });
    fireEvent.click(within(container).getByRole('button', { name: /^Kanıtı kaydet$/ }));

    expect(norm(requestRow(container, TITLE).textContent), 'kanıt talebi PAID bırakmalı').toMatch(
      /Ödendi/,
    );

    // Defter: kanıt referansı NOTTAN AYRI bir sütunda görünmeli.
    const table = ledgerTable(container, TITLE);
    const refIdx = columnIndex(table, /^Kanıt referansı$/);
    const noteIdx = columnIndex(table, /^Not$/);
    const actionIdx = columnIndex(table, /^Aksiyon$/);
    expect(refIdx, 'kanıt referansı ve not AYRI sütunlar olmalı').not.toBe(noteIdx);

    const rows = Array.from(table.querySelectorAll('tbody tr')) as HTMLElement[];
    const evidenceRow = rows.find((r) =>
      /Kanıt/.test(norm((r.children[actionIdx] as HTMLElement)?.textContent)),
    );
    expect(evidenceRow, 'defterde bir KANIT satırı olmalı').toBeTruthy();
    expect(
      norm((evidenceRow!.children[refIdx] as HTMLElement).textContent),
      'kanıt referansı kendi sütununda görünmeli',
    ).toBe(EVIDENCE_REF);
    expect(
      norm((evidenceRow!.children[noteIdx] as HTMLElement).textContent),
      'not kendi sütununda görünmeli',
    ).toContain('Banka dekontu arşive alındı.');

    // Aynı referans ikinci kez eklenemez ve HİÇBİR şey yazılmaz.
    const eventsBefore = raw(EVENTS_KEY);
    fireEvent.click(
      within(requestRow(container, TITLE)).getByRole('button', { name: /^Kanıt ekle$/ }),
    );
    fireEvent.change(labelledControl(container, /^Ödeme sonrası kanıt referansı$/i), {
      target: { value: EVIDENCE_REF },
    });
    const dup = within(container).getByRole('button', {
      name: /^Kanıtı kaydet$/,
    }) as HTMLButtonElement;
    expect(dup.disabled, 'yinelenen referansta kaydet düğmesi kapalı olmalı').toBe(true);
    expect(raw(EVENTS_KEY), 'yineleme denemesi hiçbir bayt değiştirmemeli').toBe(eventsBefore);

    // Dürüstlük sınırı: bu bir banka/kanuni kanıt kasası DEĞİLDİR.
    const text = norm(container.textContent);
    expect(text, 'tarayıcı-yerel sınır yazmalı').toMatch(/tarayıcı/i);
    expect(text, 'ödeme icrası iddiası reddedilmeli').toMatch(/ödeme icrası|gerçek ödeme/i);
    expect(text, 'değiştirilemez sunucu defteri iddiası reddedilmeli').toMatch(/değiştirilemez/i);
  });
});
