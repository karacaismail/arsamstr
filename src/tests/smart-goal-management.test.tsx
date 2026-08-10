import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, within, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { App } from '../app/App';
import { ENTERPRISE_ROUTES, ENTERPRISE_GROUPS } from '../routes/enterprise';
import { NAV } from '../routes/config';
import { STRATEGY_PILLARS } from '../data/strategyClaims';

vi.mock('echarts', () => ({
  init: () => ({ setOption() {}, resize() {}, dispose() {}, on() {} }),
  graphic: { clipRectByRect: () => ({}) },
}));

/**
 * SMART Hedef Yönetimi (P3).
 *
 * Rapor sayfası (/strateji/smart-hedefler) ile yönetim sayfası
 * (/yonetim/smart-hedefler) AYNI reaktif depoyu okur. Rapor statik tohumu
 * okuduğu sürece kullanıcı düzenlemesi görünmez kalır — bu dosya tam olarak
 * bunu ölçer.
 *
 * Henüz var olmayan sayfa/servis modülleri STATİK import EDİLMEZ; route kaydı
 * ve `import.meta.glob` üzerinden aranır, böylece RED toplama aşamasını
 * çökertmeden okunabilir bir sözleşme ihlali olarak görünür.
 */

const SMART_KEY = 'arsam.smartGoals.v1';
const MGMT_PATH = '/yonetim/smart-hedefler';
const MGMT_LABEL = 'SMART Hedef Yönetimi';
const MGMT_GROUP = 'Yönetim';
const REPORT_PATH = '/strateji/smart-hedefler';

const SERVICE_MODULES = import.meta.glob('../services/*.ts');
const ENTERPRISE_COMPONENTS = import.meta.glob('../features/enterprise/*.tsx');
const STORE_PATH = '../services/smartGoalStore.ts';
const COMPONENTS_PATH = '../features/enterprise/components.tsx';

const css = readFileSync('src/styles.css', 'utf8');

/**
 * CSS yorumları seçici eşleşmesinden ÖNCE atılır. Aksi hâlde doğru yazılmış bir
 * kural, yalnızca önünde açıklayıcı bir yorum bulunduğu için bulunamaz ve test
 * ürünü haksız yere RED eder (yardımcı fonksiyon kırılganlığı, ürün ihlali
 * değil). Yorum yerine `\n` konur: iki bildirim yanlışlıkla bitişmez.
 */
const stripCssComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '\n');
const cssSrc = stripCssComments(css);

/**
 * Modal yüzeyinin DOM ve CSS tarafında AYNI adla anılması sözleşmenin
 * parçasıdır: stil dosyasındaki tam ekran kuralı ile diyaloğun gerçekten
 * taşındığı kap birbirine bağlanmazsa, "backdrop var" iddiası doğrulanamaz.
 */
const MODAL_BACKDROP_CLASS = 'modal-backdrop';
const MODAL_DIALOG_CLASS = 'modal-dialog';

interface StoreLike {
  all?: () => Array<Record<string, unknown>>;
  create?: (x: unknown) => unknown;
  update?: (id: string, patch: unknown) => unknown;
  remove?: (id: string) => void;
  reset?: (seed: unknown[]) => void;
}

/** Route kaydı yoksa hızlı ve okunabilir biçimde durur — render denenmez. */
function managementRoute() {
  const def = ENTERPRISE_ROUTES.find((r) => r.path === MGMT_PATH);
  expect(
    def,
    `${MGMT_PATH} route’u kayıtlı değil — SMART hedef yönetimi gezilebilir değil`,
  ).toBeTruthy();
  return def!;
}

async function smartGoalStore(): Promise<StoreLike> {
  const loader = SERVICE_MODULES[STORE_PATH];
  expect(
    typeof loader,
    'src/services/smartGoalStore.ts yok — yönetim ve rapor ortak bir depo okumuyor',
  ).toBe('function');
  const mod = (await loader!()) as { smartGoalStore?: StoreLike };
  expect(typeof mod.smartGoalStore, 'smartGoalStore dışa açılmalı').toBe('object');
  return mod.smartGoalStore as StoreLike;
}

function call<K extends keyof StoreLike>(s: StoreLike, k: K): NonNullable<StoreLike[K]> {
  expect(typeof s[k], `smartGoalStore.${String(k)} dışa açılmalı`).toBe('function');
  return s[k] as NonNullable<StoreLike[K]>;
}

/**
 * Depoya DOĞRUDAN yapılan create/update/remove/reset çağrıları, bağlı React
 * bileşenlerini (useSyncExternalStore) senkron olarak bildirir. Bu bildirim
 * `act` dışında yapılırsa React "not wrapped in act(...)" uyarısı basar ve
 * testin gördüğü DOM, bildirimin ürettiği yeniden render'ı içermeyebilir.
 *
 * Uyarı BASTIRILMAZ ya da console mock'lanmaz — mutasyon doğru şekilde
 * sarılır; böylece stderr'de kalan tek şey gerçek ürün ihlalleridir.
 */
function mutate<T>(fn: () => T): T {
  let out!: T;
  act(() => {
    out = fn();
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

/** Yönetim sayfasını açar; sayfa yoksa okunabilir bir başarısızlıkla durur. */
async function renderManagement() {
  managementRoute();
  const view = renderAt(MGMT_PATH);
  const h1 = await within(view.container).findByRole('heading', { level: 1 });
  expect(h1.textContent ?? '', 'yönetim sayfası kendi başlığıyla açılmıyor').toMatch(
    /SMART Hedef Yönetimi/i,
  );
  return view;
}

/** ConceptHelp tetikleyicisi: görünür imi YALNIZCA ? veya ! olabilir. */
function conceptHelpTriggers(container: HTMLElement): HTMLButtonElement[] {
  return Array.from(container.querySelectorAll('button')).filter((b) => {
    const t = (b.textContent ?? '').trim();
    return t === '?' || t === '!';
  });
}

/**
 * "İncele" ayrıntısı erişilebilir bir bölge olarak açılmalıdır. Uygulama bunu
 * region, dialog ya da group olarak modelleyebilir; hepsinde ortak koşul,
 * bölgenin hedefin adıyla erişilebilir bir ada sahip olmasıdır.
 */
function detailPanel(container: HTMLElement, title: string): HTMLElement | null {
  const q = within(container);
  const name = new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  for (const role of ['region', 'dialog', 'group'] as const) {
    const el = q.queryByRole(role, { name });
    if (el) return el;
  }
  return null;
}

function cssBlock(selector: string): string | null {
  const idx = cssSrc.indexOf(selector);
  if (idx < 0) return null;
  const open = cssSrc.indexOf('{', idx);
  const close = cssSrc.indexOf('}', open);
  return open < 0 || close < 0 ? null : cssSrc.slice(open + 1, close);
}

/**
 * Bir seçicinin TÜM bildirim gövdeleri (medya sorgusu içindekiler ve virgüllü
 * seçici listeleri dahil). Dokunma hedefi kuralı tek bir bloğa hapsolmuş
 * olmayabilir; sözleşme "bu seçici için bir yerde tanımlı" düzeyinde ölçülür.
 */
function cssRuleBodies(selector: string, source: string = cssSrc): string[] {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|[,{}])\\s*${esc}\\s*(?:,[^{}]*)?\\{([^{}]*)\\}`, 'g');
  const out: string[] = [];
  for (let m = re.exec(source); m !== null; m = re.exec(source)) out.push(m[1]);
  return out;
}

/** Erişilebilirlik ağacından gizlenmiş arka planda rol sorguları çalışmaz. */
function buttonByText(root: ParentNode, label: RegExp): HTMLButtonElement | null {
  return (
    Array.from(root.querySelectorAll('button')).find((b) =>
      label.test((b.textContent ?? '').trim()),
    ) ?? null
  );
}

/**
 * Modal açıkken arka planı GERÇEKTEN kapatan ata düğüm. `aria-modal` tek başına
 * yalnızca bir NİYET beyanıdır; tarayıcı davranışını değiştirmez. Arka planın
 * hem yardımcı teknolojiye (`aria-hidden`) hem de işaretçi/klavye etkileşimine
 * (`inert`) kapatılması gerekir — ikisi aynı düğümde olmalıdır, aksi hâlde biri
 * açık kalan bir kaçış yolu bırakır.
 */
function inertHiddenAncestor(el: Element): HTMLElement | null {
  for (let p = el.parentElement; p !== null && p !== document.body; p = p.parentElement) {
    if (p.hasAttribute('inert') && p.getAttribute('aria-hidden') === 'true') return p;
  }
  return null;
}

/** Dokunma hedefi sözleşmesi: 44px hem genişlikte hem yükseklikte. */
function expectTouchTarget(selector: string): void {
  const bodies = cssRuleBodies(selector);
  expect(bodies.length, `${selector} için stil kuralı yok`).toBeGreaterThan(0);
  const joined = bodies.join(';');
  expect(joined, `${selector} 44px minimum GENİŞLİK taşımıyor — dar dokunma hedefi`).toMatch(
    /min-width:\s*44px/,
  );
  expect(joined, `${selector} 44px minimum YÜKSEKLİK taşımıyor — alçak dokunma hedefi`).toMatch(
    /min-height:\s*44px/,
  );
}

const goalDraft = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'sg_yonetim_testi',
  recordType: 'SMART_GOAL',
  provenance: 'SEED',
  verified: false,
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
  relations: [],
  title: 'Yönetimden eklenen hedef',
  specific: 'Depodan okunduğunu kanıtlayan hedef.',
  baseline: { value: 0, unit: 'adet', source: null },
  target: { value: 5, unit: 'adet', source: null },
  unit: 'adet',
  deadline: '2027-06-30',
  owner: 'Yönetici',
  source: null,
  cadence: 'Aylık',
  milestones: [],
  risks: [],
  status: 'NOT_STARTED',
  budget: { amount: null, currency: 'TRY', source: null },
  ...over,
});

afterEach(() => cleanup());

describe('Yönetim route’u ve gezinme', () => {
  it('M1. /yonetim/smart-hedefler kayıtlı, Türkçe etiketli ve Yönetim grubunda', () => {
    const def = managementRoute();
    expect(def.label, 'yönetim route etiketi sözleşme dışı').toBe(MGMT_LABEL);
    expect(def.group, 'yönetim route’u Yönetim grubunda değil').toBe(MGMT_GROUP);
    expect(typeof def.load, 'yönetim sayfası tembel yükleyici tanımlamıyor').toBe('function');
    expect(ENTERPRISE_GROUPS, 'Yönetim gezinme grubu tanımlı değil').toContain(MGMT_GROUP);
  });

  it('M2. rapor route’u korunur ve yönetim route’u ondan ayrıdır', () => {
    const report = ENTERPRISE_ROUTES.find((r) => r.path === REPORT_PATH);
    expect(report, 'mevcut SMART rapor route’u kayboldu').toBeTruthy();
    expect(report!.load, 'yönetim ve rapor aynı sayfayı yüklüyor').not.toBe(managementRoute().load);
  });

  it('M3. mevcut ana menü tam olarak 10 route olarak KALIR', async () => {
    managementRoute();
    renderAt('/dashboard');
    const main = screen.getByRole('navigation', { name: /Ana menü/i });
    expect(within(main).getAllByRole('link').length, 'eski NAV 10 route olmaktan çıktı').toBe(10);
    expect(NAV.length, 'eski NAV tanımı 10 olmaktan çıktı').toBe(10);

    const ent = screen.getByRole('navigation', { name: /Kurumsal Kontrol Düzlemi/i });
    expect(
      (ent.textContent ?? '').includes(MGMT_GROUP),
      'kurumsal gezinmede Yönetim grubu görünmüyor',
    ).toBe(true);
    expect(
      within(ent).getAllByRole('link').map((a) => a.getAttribute('href') ?? ''),
      'yönetim route’u kurumsal gezinmede yok',
    ).toContain(MGMT_PATH);
  });

  it('M4. yönetim sayfası kendi h1 başlığıyla render edilir', async () => {
    await renderManagement();
  });
});

describe('Rapor ve yönetim aynı canlı depoyu okur', () => {
  it('M5. rapor sayfası depodaki güncel kaydı gösterir (statik tohumu değil)', async () => {
    const store = await smartGoalStore();
    mutate(() => call(store, 'create')(goalDraft({ id: 'sg_rapor_kanit', title: 'Rapor depodan okumalı' })));

    const { container } = renderAt(REPORT_PATH);
    await within(container).findByRole('heading', { level: 1 });
    expect(
      container.textContent ?? '',
      'rapor arsam.smartGoals.v1 / canlı depoyu yok sayıyor',
    ).toMatch(/Rapor depodan okumalı/);

    // Rapor bağlıyken yapılan silme, mount edilmiş aboneleri bildirir → act.
    mutate(() => call(store, 'remove')('sg_rapor_kanit'));
  });

  it('M6. yönetimde yapılan düzenleme raporda görünür', async () => {
    const store = await smartGoalStore();
    mutate(() => call(store, 'create')(goalDraft({ id: 'sg_duzenlenen', title: 'İlk başlık' })));
    mutate(() => call(store, 'update')('sg_duzenlenen', { title: 'Kullanıcı düzenledi' }));

    const { container } = renderAt(REPORT_PATH);
    await within(container).findByRole('heading', { level: 1 });
    const text = container.textContent ?? '';
    expect(text, 'düzenleme rapora yansımadı').toMatch(/Kullanıcı düzenledi/);
    expect(text, 'rapor eski başlığı göstermeye devam ediyor').not.toMatch(/İlk başlık/);

    mutate(() => call(store, 'remove')('sg_duzenlenen'));
  });
});

describe('Yönetim CRUD — Türkçe doğrulama, iyimser satır yok', () => {
  it('M7. liste depodaki kayıtları gösterir; boş depoda Türkçe boş durumu çıkar', async () => {
    const store = await smartGoalStore();
    const before = call(store, 'all')();
    mutate(() => call(store, 'reset')([]));

    const empty = await renderManagement();
    expect(empty.container.textContent ?? '', 'boş durum Türkçe olarak anlatılmıyor').toMatch(
      /Kayıt yok|Henüz .*hedef|hedef bulunmuyor/i,
    );
    cleanup();

    mutate(() => call(store, 'create')(goalDraft({ id: 'sg_listede', title: 'Listede görünmeli' })));
    const filled = await renderManagement();
    expect(filled.container.textContent ?? '', 'depodaki kayıt listede yok').toMatch(
      /Listede görünmeli/,
    );

    // Yönetim sayfası bağlıyken geri yükleme yapılır — test izolasyonu korunur.
    mutate(() => call(store, 'reset')(before));
  });

  it('M8. eksik zorunlu alanla kayıt Türkçe hata verir ve satır EKLENMEZ', async () => {
    const user = userEvent.setup();
    const { container } = await renderManagement();

    const create = within(container).getByRole('button', { name: /Yeni hedef|Hedef oluştur|Ekle/i });
    await user.click(create);

    const rowsBefore = container.querySelectorAll('table.data tbody tr').length;
    const save = within(container).getByRole('button', { name: /Kaydet/i });
    await user.click(save);

    const text = container.textContent ?? '';
    expect(text, 'Türkçe doğrulama hatası gösterilmiyor').toMatch(
      /zorunlu|boş bırakılamaz|geçersiz/i,
    );
    expect(
      container.querySelectorAll('table.data tbody tr').length,
      'doğrulama başarısızken iyimser satır eklendi',
    ).toBe(rowsBefore);
  });

  it('M9. silme onayı modal ve odak-güvenli: Escape/Vazgeç kaydı KORUR ve odağı geri verir, onay siler', async () => {
    const user = userEvent.setup();
    const store = await smartGoalStore();
    mutate(() => call(store, 'create')(goalDraft({ id: 'sg_silme_testi', title: 'Silme onayı testi' })));

    const { container } = await renderManagement();

    /**
     * Silme, sayfadaki İLK satıra değil TAM OLARAK bu kaydın satırına
     * bağlanır; aksi hâlde test farkında olmadan ilgisiz bir tohum satırını
     * siler ve "silme çalışıyor" yanılsaması üretirdi.
     */
    const rowFor = (title: string): HTMLElement => {
      const r = within(container)
        .getAllByRole('row')
        .find((x) => (x.textContent ?? '').includes(title));
      expect(r, `"${title}" satırı yönetim listesinde yok`).toBeTruthy();
      return r!;
    };
    const deleteButtonOfRow = (): HTMLElement =>
      within(rowFor('Silme onayı testi')).getByRole('button', { name: /^Sil$/ });

    // window.confirm gibi tarayıcı diyaloğu değil, ürün içinde açık onay beklenir.
    const initiator = deleteButtonOfRow();
    await user.click(initiator);

    /**
     * 1) Onay bir MODAL uyarı diyaloğudur.
     *
     * Diyalog SORGULARI kasten `screen` (document.body) üzerinden yapılır:
     * doğru bir modal, arka plan ağacının DIŞINA (portal/backdrop yüzeyine)
     * taşınır ve render kabının içinde kalmaz. Kap içinde aranması, doğru
     * uygulamayı "diyalog yok" diye RED edecek yanlış bir varsayım olurdu.
     */
    const dialog = screen.getByRole('alertdialog');
    expect(
      dialog.getAttribute('aria-modal'),
      'silme onayı aria-modal="true" taşımıyor — ekran okuyucu arka planda gezinmeye devam eder',
    ).toBe('true');

    // 2) Başlangıç odağı YIKICI olmayan düğmededir: Enter refleksi kayıt silmez.
    const cancel = within(dialog).getByRole('button', { name: /Vazgeç|İptal/i });
    expect(
      document.activeElement,
      'onay açılışında odak güvenli Vazgeç düğmesine taşınmadı',
    ).toBe(cancel);

    // 3) Escape kapatır, kaydı KORUR ve odağı TAM OLARAK başlatan düğmeye döndürür.
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog'), 'Escape silme onayını kapatmadı').toBeNull();
    expect(container.textContent ?? '', 'Escape ile iptal edilen silme kaydı götürdü').toMatch(
      /Silme onayı testi/,
    );
    expect(
      document.activeElement,
      'Escape sonrası odak, silmeyi başlatan Sil düğmesine dönmedi (düğme DOM’dan kaldırılıyorsa odak da kaybolur)',
    ).toBe(initiator);

    // 4) Yeniden aç → Vazgeç: aynı koruma ve aynı odak dönüşü.
    await user.click(deleteButtonOfRow());
    const dialog2 = screen.getByRole('alertdialog');
    await user.click(within(dialog2).getByRole('button', { name: /Vazgeç|İptal/i }));
    expect(screen.queryByRole('alertdialog'), 'Vazgeç silme onayını kapatmadı').toBeNull();
    expect(container.textContent ?? '', 'Vazgeç edilen silme kaydı götürdü').toMatch(
      /Silme onayı testi/,
    );
    expect(
      document.activeElement,
      'Vazgeç sonrası odak, silmeyi başlatan Sil düğmesine dönmedi',
    ).toBe(initiator);

    // 5) Yeniden aç → ONAYLA: kayıt gerçekten silinir.
    await user.click(deleteButtonOfRow());
    const dialog3 = screen.getByRole('alertdialog');
    await user.click(within(dialog3).getByRole('button', { name: /Evet|Onayla/i }));

    expect(
      (call(store, 'all')() as Array<{ id: string }>).map((g) => g.id),
      'onaylanan silme depoya yansımadı',
    ).not.toContain('sg_silme_testi');
    expect(container.textContent ?? '', 'silinen kayıt listede kalmaya devam ediyor').not.toMatch(
      /Silme onayı testi/,
    );

    // 6) Render oturduktan sonra odak boşlukta bırakılmaz. Başlatan düğme artık
    //    yok; odak HAYATTA KALAN güvenli bir denetime taşınmalıdır.
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
    const active = document.activeElement as HTMLElement | null;
    expect(active, 'silme sonrası odaklı öğe yok').toBeTruthy();
    expect(
      active === document.body,
      'silme sonrası odak document.body’ye düştü — klavye kullanıcısı bağlamı kaybetti',
    ).toBe(false);
    expect(active!.isConnected, 'odak DOM’dan kaldırılmış bir düğümde bırakıldı').toBe(true);
    expect(container.contains(active), 'silme sonrası odak yönetim sayfasının dışına kaçtı').toBe(
      true,
    );
    expect(
      active!.matches('button,a[href],input,select,textarea,[tabindex]:not([tabindex="-1"])'),
      'odak etkileşimli bir denetime taşınmadı',
    ).toBe(true);
    expect(
      (active!.textContent ?? '').trim(),
      'odak yıkıcı bir silme denetiminde bırakıldı — güvenli olmayan varsayılan',
    ).not.toMatch(/^(Sil|Evet, sil)$/);
  });

  it('M10. yönetim sayfası frontend-only / RBAC / denetim uyarısını korur', async () => {
    const { container } = await renderManagement();
    const text = container.textContent ?? '';
    expect(text, 'frontend kontrol düzlemi uyarısı yok').toMatch(/frontend kontrol düzlemi/i);
    expect(text, 'RBAC uyarısı yok').toMatch(/RBAC/);
    expect(text, 'değiştirilemez denetim uyarısı yok').toMatch(/denetim/i);
  });
});

describe('ConceptHelp — erişilebilir kavram yardımı', () => {
  it('M11. ConceptHelp ortak bileşen dosyasından yayımlanır', async () => {
    const loader = ENTERPRISE_COMPONENTS[COMPONENTS_PATH];
    expect(typeof loader, 'kurumsal ortak bileşen dosyası yok').toBe('function');
    const mod = (await loader!()) as Record<string, unknown>;
    expect(
      typeof mod.ConceptHelp,
      'ConceptHelp ortak bileşen olarak yayımlanmıyor — yeniden kullanılamaz',
    ).toBe('function');
  });

  it('M12. tetikleyici yalnızca ? veya ! imi taşır, Türkçe erişilebilir ada sahiptir', async () => {
    const { container } = renderAt(REPORT_PATH);
    await within(container).findByRole('heading', { level: 1 });

    const triggers = conceptHelpTriggers(container);
    expect(triggers.length, 'SMART raporunda kavram yardımı tetikleyicisi yok').toBeGreaterThan(0);

    for (const t of triggers) {
      expect(t.tagName, 'tetikleyici gerçek button değil (Enter/Space doğal çalışmaz)').toBe(
        'BUTTON',
      );
      expect(t.getAttribute('type'), 'button type="button" değil — form gönderebilir').toBe(
        'button',
      );
      const label = t.getAttribute('aria-label') ?? '';
      expect(label.length, 'tetikleyicinin Türkçe erişilebilir adı yok').toBeGreaterThan(3);
      expect(label, 'erişilebilir ad yalnızca imden ibaret').not.toMatch(/^[?!]$/);
      expect(t.getAttribute('aria-expanded'), 'aria-expanded başlangıçta false olmalı').toBe(
        'false',
      );
      expect((t.getAttribute('aria-controls') ?? '').length, 'aria-controls yok').toBeGreaterThan(0);
    }
  });

  it('M13. açılış paneli odaklar; Escape kapatır ve odağı geri verir', async () => {
    const user = userEvent.setup();
    const { container } = renderAt(REPORT_PATH);
    await within(container).findByRole('heading', { level: 1 });

    const trigger = conceptHelpTriggers(container)[0];
    expect(trigger, 'kavram yardımı tetikleyicisi yok').toBeTruthy();

    await user.click(trigger);
    expect(trigger.getAttribute('aria-expanded'), 'açılışta aria-expanded true olmalı').toBe('true');

    const panelId = trigger.getAttribute('aria-controls') ?? '';
    const panel = document.getElementById(panelId);
    expect(panel, `aria-controls hedefi yok: ${panelId}`).toBeTruthy();

    const panelText = panel?.textContent ?? '';
    expect(panelText, 'Nedir? bölümü yok').toMatch(/Nedir\?/);
    expect(panelText, 'Ne işe yarar? bölümü yok').toMatch(/Ne işe yarar\?/);
    expect(panelText, 'Nasıl kullanılır? bölümü yok').toMatch(/Nasıl kullanılır\?/);

    expect(
      panel!.contains(document.activeElement) || document.activeElement === panel,
      'açılışta odak panele taşınmadı',
    ).toBe(true);

    await user.keyboard('{Escape}');
    expect(trigger.getAttribute('aria-expanded'), 'Escape paneli kapatmadı').toBe('false');
    expect(document.getElementById(panelId), 'Escape sonrası panel DOM’da kaldı').toBeNull();
    expect(document.activeElement, 'Escape sonrası odak tetikleyiciye dönmedi').toBe(trigger);
  });

  it('M14. dışarı tıklama paneli kapatır', async () => {
    const user = userEvent.setup();
    const { container } = renderAt(REPORT_PATH);
    await within(container).findByRole('heading', { level: 1 });

    const trigger = conceptHelpTriggers(container)[0];
    expect(trigger, 'kavram yardımı tetikleyicisi yok').toBeTruthy();

    await user.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    await user.click(document.body);
    expect(trigger.getAttribute('aria-expanded'), 'dışarı tıklama paneli kapatmadı').toBe('false');
  });

  it('M15. dokunma hedefi 44x44 ve panel 320px genişlikte taşmaz', () => {
    const trigger = cssBlock('.concept-help');
    expect(trigger, '.concept-help stil kuralı yok').toBeTruthy();
    expect(trigger ?? '', 'dokunma hedefi 44px genişlikte değil').toMatch(/min-width:\s*44px/);
    expect(trigger ?? '', 'dokunma hedefi 44px yükseklikte değil').toMatch(/min-height:\s*44px/);

    /**
     * ConceptHelp tek başına yeterli değildir: SMART yönetim ekranındaki
     * GERÇEK eylem düğmeleri (İncele / Düzenle / Sil, Yeni hedef, Kaydet,
     * Vazgeç, Evet-sil) `.ent-rowactions` ve `.ent-asmactions` kaplarında
     * yaşar. 44px yalnızca YÜKSEKLİKTE sağlanırsa dar ekranda düğme hâlâ
     * kaçırılacak kadar ince kalır; sözleşme her iki eksende de geçerlidir.
     */
    expectTouchTarget('.ent-rowactions .btn');
    expectTouchTarget('.ent-asmactions .btn');

    const panel = cssBlock('.concept-help-panel');
    expect(panel, '.concept-help-panel stil kuralı yok').toBeTruthy();
    expect(panel ?? '', 'panel genişliği sınırlandırılmamış — dar ekranda taşar').toMatch(
      /max-width/,
    );
    const fixedWidth = /(?:^|;)\s*width:\s*(\d+)px/.exec(panel ?? '');
    if (fixedWidth) {
      expect(
        Number(fixedWidth[1]),
        `panel 320px ekranda taşan sabit genişlik taşıyor: ${fixedWidth[1]}px`,
      ).toBeLessThanOrEqual(320);
    }
  });
});

describe('Uçtan uca yaşam döngüsü — yalnızca arayüz üzerinden', () => {
  /**
   * Bu test hiçbir davranışı doğrudan depo çağrısıyla TAKLİT ETMEZ: oluşturma,
   * inceleme ve güncelleme yalnızca yönetim arayüzündeki erişilebilir Türkçe
   * kontroller üzerinden yapılır. localStorage yalnızca SONUCU doğrulamak için
   * okunur; rapor sayfası da aynı kanonik depodan beslenmelidir.
   */
  it('M16. arayüzden oluştur → incele → güncelle; sonuç kalıcı depoda ve raporda görünür', async () => {
    const user = userEvent.setup();
    const { container, unmount } = await renderManagement();

    const TITLE = 'E2E SMART hedefi 7391';
    const OWNER = 'Test Sahibi 7391';
    const NEW_OWNER = 'Güncel Sahip 7391';
    const DEADLINE = '2027-06-30';
    const BASELINE = '12';
    const TARGET = '48';
    const UNIT = 'ilan';
    const PILLAR = STRATEGY_PILLARS[0];

    // 1) OLUŞTUR — form yalnızca erişilebilir Türkçe etiketlerle doldurulur.
    await user.click(
      within(container).getByRole('button', { name: /Yeni hedef|Hedef oluştur|Ekle/i }),
    );

    await user.type(within(container).getByLabelText(/Hedef adı|Başlık/i), TITLE);
    await user.type(within(container).getByLabelText(/Sahip/i), OWNER);
    await user.type(within(container).getByLabelText(/Son tarih/i), DEADLINE);
    await user.type(within(container).getByLabelText(/Başlangıç|Baseline/i), BASELINE);
    await user.type(within(container).getByLabelText(/Hedef değeri/i), TARGET);
    await user.type(within(container).getByLabelText(/Birim/i), UNIT);

    const statusField = within(container).getByLabelText(/Durum/i);
    await user.selectOptions(statusField, within(statusField).getByRole('option', { name: /Yolunda/i }));

    // Tipli ilişki: kanonik stratejik sütun serbest metin değil, seçilir.
    const pillarField = within(container).getByLabelText(/stratejik sütun|Bağlı sütun/i);
    const pillarOption = within(pillarField).getByRole('option', {
      name: new RegExp(PILLAR.title.slice(0, 12), 'i'),
    });
    await user.selectOptions(pillarField, pillarOption);

    await user.click(within(container).getByRole('button', { name: /Kaydet/i }));

    // Kalıcı depoya GERÇEKTEN yazılmış olmalı — ekranda görünmesi yetmez.
    const rawAfterCreate = window.localStorage.getItem(SMART_KEY);
    expect(rawAfterCreate, 'oluşturma kalıcı depoya hiç yazmadı').not.toBeNull();
    const created = (JSON.parse(rawAfterCreate as string) as Array<Record<string, unknown>>).find(
      (g) => g.title === TITLE,
    );
    expect(created, 'arayüzden oluşturulan kayıt kalıcı depoda yok').toBeTruthy();
    expect(created?.owner, 'sahip alanı kaybolmuş').toBe(OWNER);
    expect(created?.unit, 'birim alanı kaybolmuş').toBe(UNIT);
    expect(
      Array.isArray(created?.relations) && (created!.relations as unknown[]).length,
      'seçilen stratejik sütun tipli ilişki olarak yazılmadı',
    ).toBeGreaterThan(0);

    // 2) İNCELE — listeden açılan ayrıntı, kanıt alanlarının tamamını gösterir.
    const row = within(container)
      .getAllByRole('row')
      .find((r) => (r.textContent ?? '').includes(TITLE));
    expect(row, 'oluşturulan kayıt listede görünmüyor').toBeTruthy();
    await user.click(within(row!).getByRole('button', { name: /İncele|Detay/i }));

    const detail = detailPanel(container, TITLE);
    expect(detail, 'incele ayrıntı paneli erişilebilir bir bölge olarak açılmıyor').toBeTruthy();
    const detailText = detail!.textContent ?? '';
    for (const [what, value] of [
      ['sahip', OWNER],
      ['durum', 'Yolunda'],
      ['son tarih', DEADLINE],
      ['baseline', BASELINE],
      ['hedef değeri', TARGET],
      ['birim', UNIT],
      ['ilişki', PILLAR.title.slice(0, 12)],
    ] as Array<[string, string]>) {
      expect(detailText, `incele panelinde ${what} bilgisi yok`).toContain(value);
    }

    // 3) GÜNCELLE — yine yalnızca arayüzden. Düzenleme, sayfadaki ilk satıra
    // değil, YUKARIDA bulunan oluşturulmuş kaydın satırına bağlanır; aksi hâlde
    // test farkında olmadan bir tohum satırını düzenleyebilirdi.
    await user.click(within(row!).getByRole('button', { name: /Düzenle/i }));
    const ownerField = within(container).getByLabelText(/Sahip/i);
    await user.clear(ownerField);
    await user.type(ownerField, NEW_OWNER);
    await user.click(within(container).getByRole('button', { name: /Kaydet/i }));

    const updated = (
      JSON.parse(window.localStorage.getItem(SMART_KEY) as string) as Array<Record<string, unknown>>
    ).find((g) => g.title === TITLE);
    expect(updated?.owner, 'güncelleme kalıcı depoya yansımadı').toBe(NEW_OWNER);

    unmount();

    // 4) RAPOR — aynı kanonik depodan okur; yeni değeri gösterir, eskisini değil.
    const report = renderAt(REPORT_PATH);
    await within(report.container).findByRole('heading', { level: 1 });
    const reportText = report.container.textContent ?? '';
    expect(reportText, 'rapor arayüzden oluşturulan hedefi göstermiyor').toContain(TITLE);
    expect(reportText, 'rapor güncellenmiş değeri göstermiyor').toContain(NEW_OWNER);
    expect(reportText, 'rapor güncellenmeden önceki değeri göstermeye devam ediyor').not.toContain(
      OWNER,
    );
  });
});

/**
 * Modal DÜRÜSTLÜĞÜ.
 *
 * `aria-modal="true"` bir davranış değil bir İDDİADIR. Gerçek Chromium'da
 * ölçüldüğünde bu iddianın karşılığı yoktu: onay açıkken arka plandaki
 * "Yeni hedef", "Düzenle", "İncele" ve gezinme bağlantıları normal işaretçiyle
 * çalışmaya devam ediyordu, hiçbir yerde `inert`/`aria-hidden` yoktu ve odak
 * arka plana geçtikten sonra diyaloğun kendi alt ağacına bağlı Tab işleyicisi
 * bir daha hiç tetiklenmiyordu.
 *
 * Aşağıdaki testler bu iddiayı PARÇALARA AYIRIR: yalıtım, odak hapsi, tam
 * ekran yüzey ve devre dışı görünürlüğü ayrı ayrı ölçülür; tek bir erken
 * duran doğrulama hepsinin arkasına saklanamaz.
 *
 * KAPSAM SINIRI (bilinçli): "arka plan düğmesine gerçek işaretçi tıklaması
 * hiçbir şey yapmaz" iddiası BURADA ölçülmez. jsdom `inert` etkisini
 * uygulamaz, dolayısıyla buradaki bir "geçti" sonucu tarayıcı için kanıt
 * olmazdı; zorlanmış (force) tıklamayla taklit etmek de sahte bir yeşil
 * üretirdi. O iddia, gerçek Chromium kabul adımında 1280x900 ve 320x720'de
 * doğrulanır. Burada ölçülen, tarayıcının o davranışı üretmesini SAĞLAYAN
 * doğrulanabilir mekanizmadır.
 */
describe('Silme onayı gerçekten modal mı — yalıtım, odak, yüzey', () => {
  /** Onayı açar ve hem arka plan kabını hem diyaloğu döndürür. */
  async function openDeleteConfirm(title: string) {
    const user = userEvent.setup();
    const store = await smartGoalStore();
    const id = `sg_modal_${title.replace(/\W+/g, '_')}`;
    mutate(() => call(store, 'create')(goalDraft({ id, title })));

    const view = await renderManagement();
    const row = within(view.container)
      .getAllByRole('row')
      .find((r) => (r.textContent ?? '').includes(title));
    expect(row, `"${title}" satırı yönetim listesinde yok`).toBeTruthy();

    const trigger = within(row!).getByRole('button', { name: /^Sil$/ });
    await user.click(trigger);

    const dialog = screen.getByRole('alertdialog');
    return { user, store, id, view, trigger, dialog };
  }

  it('M17. onay açıkken arka plan inert + aria-hidden olur ve diyalog o ağacın DIŞINDADIR', async () => {
    const { view, dialog } = await openDeleteConfirm('Modal yalıtımı testi');

    /**
     * Arka plan artık erişilebilirlik ağacından çıkarılmış olacağı için rol
     * sorgusu kullanılmaz — düğüm doğrudan DOM'dan aranır. Aksi hâlde test,
     * doğru uygulamada "düğme yok" diyerek yanlış sebeple RED ederdi.
     */
    const newGoal = buttonByText(view.container, /^Yeni hedef$/);
    expect(newGoal, '"Yeni hedef" düğmesi yönetim sayfasında yok').toBeTruthy();

    const table = view.container.querySelector('table.data');
    expect(table, 'yönetim listesi tablosu yok').toBeTruthy();

    const host = inertHiddenAncestor(newGoal!);
    expect(
      host,
      'onay açıkken "Yeni hedef" düğmesini barındıran hiçbir ata düğüm inert + aria-hidden="true" değil — arka plan işaretçiye ve ekran okuyucuya açık kalıyor',
    ).toBeTruthy();

    expect(
      host!.contains(table!),
      'inert/aria-hidden host yönetim listesini kapsamıyor — satır düğmeleri (İncele/Düzenle/Sil) hâlâ çalışır durumda',
    ).toBe(true);

    expect(
      host!.contains(dialog),
      'onay diyaloğu inert/aria-hidden arka planın İÇİNDE kaldı — kendi kendini de devre dışı bırakır, ekran okuyucudan gizler',
    ).toBe(false);

    // Diyalog kendine ait bir modal yüzeyde (portal) yaşamalı, kart akışında değil.
    const surface = dialog.closest(`.${MODAL_BACKDROP_CLASS}`);
    expect(
      surface,
      `onay diyaloğu ".${MODAL_BACKDROP_CLASS}" modal yüzeyi içinde değil — sayfa akışındaki sıradan bir kart olarak render ediliyor`,
    ).toBeTruthy();
    expect(
      surface!.parentElement,
      'modal yüzey document.body altına taşınmamış (portal yok) — arka plan yalıtımı üst kapsayıcıya uygulanamaz',
    ).toBe(document.body);
    expect(
      dialog.classList.contains(MODAL_DIALOG_CLASS),
      `onay diyaloğu ".${MODAL_DIALOG_CLASS}" sınıfını taşımıyor — stil sözleşmesi DOM'a bağlanmıyor`,
    ).toBe(true);
  });

  it('M18. odak arka plana kaçtığında BELGE düzeyinde geri alınır (alt ağaç işleyicisi yetmez)', async () => {
    const { user, view, dialog } = await openDeleteConfirm('Odak hapsi testi');

    const newGoal = buttonByText(view.container, /^Yeni hedef$/);
    expect(newGoal, '"Yeni hedef" düğmesi yok').toBeTruthy();

    /**
     * İşaretçi ya da programatik odak, odağı diyaloğun alt ağacının DIŞINA
     * taşıyabilir. Hapsetme yalnızca diyaloğun kendi `onKeyDown`'ına bağlıysa,
     * bu noktadan sonra tuş olayları o işleyiciye HİÇ ulaşmaz ve odak bir daha
     * geri alınmaz. Sözleşme: mekanizma belge düzeyinde olmalı.
     */
    mutate(() => newGoal!.focus());
    await user.keyboard('{Tab}');
    expect(
      dialog.contains(document.activeElement),
      'Tab sonrası odak diyaloğun dışında kaldı — hapsetme yalnızca diyalog alt ağacına bağlı, arka plana çıkan odağı geri alamıyor',
    ).toBe(true);

    mutate(() => newGoal!.focus());
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(
      dialog.contains(document.activeElement),
      'Shift+Tab sonrası odak diyaloğun dışında kaldı — geriye doğru gezinme arka plana sızıyor',
    ).toBe(true);

    expect(
      document.activeElement,
      'odak arka plandaki "Yeni hedef" düğmesinde bırakıldı — modal iddiası karşılıksız',
    ).not.toBe(newGoal);
  });

  it('M19. modal yüzey tam görünümü kaplar ve diyalog 320px’te taşmaz', () => {
    const backdrop = cssRuleBodies(`.${MODAL_BACKDROP_CLASS}`).join(';');
    expect(
      backdrop.length,
      `".${MODAL_BACKDROP_CLASS}" için stil kuralı yok — modal yüzey tanımlı değil`,
    ).toBeGreaterThan(0);

    expect(backdrop, 'modal yüzey sabit konumlanmıyor — sayfa kaydırıldığında arka plan görünür kalır').toMatch(
      /position:\s*fixed/,
    );
    expect(backdrop, 'modal yüzey görünümün tamamını kaplamıyor (inset:0 yok)').toMatch(
      /inset:\s*0|top:\s*0[\s\S]*right:\s*0[\s\S]*bottom:\s*0[\s\S]*left:\s*0/,
    );

    /**
     * z-index, mevcut en yüksek katmanların (sidebar 90, sidebar backdrop 85,
     * overlay 80) ÜSTÜNDE olmalı; aksi hâlde dar ekranda açılan menü onay
     * diyaloğunun üzerine biner ve kullanıcı yıkıcı kararı göremeden verir.
     */
    const z = /z-index:\s*(\d+)/.exec(backdrop);
    expect(z, 'modal yüzeyde z-index yok — mevcut katmanların altında kalabilir').toBeTruthy();
    expect(
      Number(z![1]),
      `modal yüzey z-index ${z?.[1]} — sidebar (90) ve overlay (80) katmanlarının üstünde değil`,
    ).toBeGreaterThan(90);

    expect(
      backdrop,
      'modal yüzeyde kaydırma yok — 320x720’de uzun onay metni erişilemez hâle gelir',
    ).toMatch(/overflow(-y)?:\s*auto/);

    const dialogCss = cssRuleBodies(`.${MODAL_DIALOG_CLASS}`).join(';');
    expect(
      dialogCss.length,
      `".${MODAL_DIALOG_CLASS}" için stil kuralı yok — diyalog genişliği sınırlandırılmamış`,
    ).toBeGreaterThan(0);
    expect(
      dialogCss,
      'diyalog genişliği dar ekrana uyarlanmamış (max-width min()/calc()/100% yok) — 320px’te yatay taşar',
    ).toMatch(/max-width:\s*(min\(|calc\(|100%)/);
    expect(
      dialogCss,
      'diyalog yüksekliği sınırlandırılmamış — 320x720’de düğmeler görünüm dışında kalır',
    ).toMatch(/max-height/);

    const fixedWidth = /(?:^|;)\s*width:\s*(\d+)px/.exec(dialogCss);
    if (fixedWidth) {
      expect(
        Number(fixedWidth[1]),
        `diyalog 320px ekranda taşan sabit genişlik taşıyor: ${fixedWidth[1]}px`,
      ).toBeLessThanOrEqual(320);
    }
  });

  it('M20. devre dışı yönetim düğmesinin GÖRÜNÜR devre dışı stili vardır', async () => {
    /** Önce DOM: devre dışı bırakılan düğme gerçekten `.btn` sınıfını taşımalı. */
    const { view } = await openDeleteConfirm('Devre dışı stil testi');
    const disabled = Array.from(view.container.querySelectorAll('button[disabled]'));
    expect(
      disabled.length,
      'onay açıkken hiçbir satır Sil düğmesi devre dışı bırakılmamış',
    ).toBeGreaterThan(0);
    for (const b of disabled) {
      expect(
        b.classList.contains('btn'),
        'devre dışı düğme .btn sınıfını taşımıyor — stil sözleşmesi ona ulaşmaz',
      ).toBe(true);
    }

    /**
     * `disabled` niteliği YALNIZCA davranışı kapatır. Görsel bir fark
     * verilmezse düğme tıklanabilir görünmeye devam eder; kullanıcı tıklar,
     * hiçbir şey olmaz ve arayüzün bozuk olduğunu düşünür.
     */
    const bodies = [...cssRuleBodies('.btn:disabled'), ...cssRuleBodies('.btn[disabled]')];
    expect(
      bodies.length,
      '.btn:disabled / .btn[disabled] için hiçbir stil kuralı yok — devre dışı düğme etkin düğmeden ayırt edilemiyor',
    ).toBeGreaterThan(0);

    const joined = bodies.join(';');
    expect(joined, 'devre dışı düğmede görünür soluklaştırma (opacity) yok').toMatch(
      /opacity:\s*(0?\.\d+)/,
    );
    expect(joined, 'devre dışı düğmede not-allowed imleci yok — tıklanabilir izlenimi sürüyor').toMatch(
      /cursor:\s*not-allowed/,
    );
  });

  it('M21. CSS yardımcı fonksiyonu yorumları atlar — doğru kuralı yanlışlıkla RED etmez', () => {
    /**
     * Yardımcı fonksiyon kırılganlığının kendi kanıtı. Yorum atılmadan
     * eşleştirilirse, önünde açıklama bulunan DOĞRU bir kural bulunamaz ve
     * test ürünü haksız yere suçlar. Ürün dosyasına dokunulmadan ölçülür.
     */
    const sample = '/* .ent-x .btn{min-width:44px} */\n.ent-x .btn{min-width:44px;min-height:44px}';

    expect(
      cssRuleBodies('.ent-x .btn', sample).length,
      'ham kaynakta yorumla korunan kural zaten bulunuyordu — bu kanıt anlamsız',
    ).toBe(0);

    const bodies = cssRuleBodies('.ent-x .btn', stripCssComments(sample));
    expect(bodies.length, 'yorum atıldıktan sonra kural hâlâ bulunamıyor').toBe(1);
    expect(bodies[0], 'yorumdaki sahte gövde gerçek kuralın yerine geçti').toMatch(
      /min-height:\s*44px/,
    );

    // Gerçek stil dosyası da aynı yolu kullanır: yorumlu bölüm okunabilmeli.
    expect(
      cssRuleBodies('.ent-rowactions .btn').length,
      'gerçek stil dosyasında yorumdan sonra gelen dokunma hedefi kuralı okunamadı',
    ).toBeGreaterThan(0);
  });
});
