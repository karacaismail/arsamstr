import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { App } from '../app/App';

vi.mock('echarts', () => ({
  init: () => ({ setOption() {}, resize() {}, dispose() {}, on() {} }),
  graphic: { clipRectByRect: () => ({}) },
}));

/**
 * KABUK (SHELL) YERLEŞİM SÖZLEŞMESİ
 *
 * Gözlenen canlı hata (1280x720, /finans/14-finansman, scrollY=0):
 *   .sidebar            x=0   y=0    250x720   görünür
 *   .sidebar.ent-sidebar x=250 y=0   1030x720  görünür
 *   .main               x=0   y=720  250       GÖRÜNMEZ
 *   main h1             x=22  y=1226 206       GÖRÜNMEZ
 *
 * Sebep: `.shell` yalnız İKİ sütun tanımlar (`var(--sidebar) 1fr`), ama akışta
 * ÜÇ doğrudan çocuk vardır (iki bağımsız `nav.sidebar` + `.main`). Üçüncü çocuk
 * ızgarada 2. satır 1. sütuna otomatik yerleşir; ana içerik ve sayfa başlığı
 * ilk ekranın tamamen dışına düşer.
 *
 * Dar ekranda ise iki `.sidebar` de BAĞIMSIZ olarak `position:fixed` + aynı
 * `left:0` ile açılır; ikisi üst üste biner ve biri diğerini gizler.
 *
 * Sözleşme: iki gezinme landmark'ı KORUNUR (birleştirilmez, etiketleri
 * silinmez), ama TEK bir kaydırılabilir gezinme rayının içinde akarlar. Ray tek
 * bir `.shell` ızgara çocuğudur; `.main` diğeridir.
 *
 * jsdom düzen (layout) hesaplamaz ve `styles.css` test ortamına yüklenmez
 * (vite.config.ts `test.css:false`); bu yüzden CSS sözleşmesi kaynak dosyanın
 * KENDİSİ üzerinden doğrulanır — iddia edilen şey gerçekten uygulanan kuraldır.
 */

const RAIL_ID = 'admin-nav-rail';
const RAIL_CLASS = 'nav-rail';
const MAIN_NAV_LABEL = /Ana menü/i;
const ENT_NAV_LABEL = /Kurumsal Kontrol Düzlemi/i;
const MOBILE_QUERY = '@media(max-width:900px)';

// ---------------------------------------------------------------------------
// CSS metin yardımcıları (finance-assumption-ui.test.tsx ile aynı kanıtlanmış
// desen). Yorumlar seçici eşleşmesinden ÖNCE atılır: doğru yazılmış bir kural,
// yalnız önünde açıklama bulunduğu için kaçırılmamalıdır.
// ---------------------------------------------------------------------------

const CSS = readFileSync('src/styles.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '\n');

/** `@media(...)` bloğunun gövdesini süslü parantez sayarak çıkarır. */
function mediaBody(css: string, query: string): string {
  const at = css.indexOf(query);
  expect(at, `${query} medya bloğu bulunamadı`).toBeGreaterThan(-1);
  const start = css.indexOf('{', at);
  let depth = 0;
  for (let i = start; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(start + 1, i);
    }
  }
  throw new Error(`${query} bloğu kapanmıyor`);
}

/** Medya bloklarını atarak yalnız üst düzey (taban) kuralları bırakır. */
function topLevelCss(css: string): string {
  let out = '';
  let depth = 0;
  let atRule = false;
  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === '@') atRule = true;
    if (ch === '{') {
      depth += 1;
      if (atRule && depth === 1) continue;
    }
    if (ch === '}') {
      depth -= 1;
      if (atRule && depth === 0) {
        atRule = false;
        continue;
      }
    }
    if (!atRule) out += ch;
  }
  return out;
}

/** Verilen seçiciyi (virgüllü listede de olsa) içeren kuralların gövdeleri. */
function bodiesFor(scope: string, selector: string): string[] {
  const out: string[] = [];
  const rule = /([^{}]+)\{([^{}]*)\}/g;
  let match = rule.exec(scope);
  while (match !== null) {
    const selectors = match[1].split(',').map((s) => s.replace(/\s+/g, ' ').trim());
    if (selectors.includes(selector)) out.push(match[2]);
    match = rule.exec(scope);
  }
  return out;
}

/** Bir özelliğin son (kazanan) px değeri; hiç bildirilmemişse null. */
function pxValue(bodies: string[], prop: string): number | null {
  let value: number | null = null;
  for (const body of bodies) {
    const re = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([0-9.]+)px`, 'g');
    let m = re.exec(body);
    while (m !== null) {
      value = Number(m[1]);
      m = re.exec(body);
    }
  }
  return value;
}

const NUMBER = /^[0-9]+(?:\.[0-9]+)?$/;

/**
 * `flex` kısayolundan küçülme (shrink) çarpanı.
 * `none` → `0 0 auto`; tek sayı (`flex:1`) → shrink VARSAYILAN 1'dir; iki sayı
 * (`flex:0 0 44px`) → ikincisi shrink'tir. Çözülemeyen değer null döner.
 */
function shrinkFromShorthand(value: string): number | null {
  const v = value.trim();
  if (v === 'none') return 0;
  if (v === 'auto' || v === 'initial') return 1;
  const parts = v.split(/\s+/);
  if (!NUMBER.test(parts[0])) return null;
  return parts.length >= 2 && NUMBER.test(parts[1]) ? Number(parts[1]) : 1;
}

/**
 * Kuralları sırayla tarayıp `flex` / `flex-shrink` bildirimlerinden KAZANANIN
 * küçülme çarpanını çözer. Hiç bildirilmemişse null (CSS varsayılanı 1'dir:
 * öğe küçülebilir).
 */
function resolvedShrink(bodies: string[]): number | null {
  let shrink: number | null = null;
  for (const body of bodies) {
    const re = /(?:^|;)\s*(flex|flex-shrink)\s*:\s*([^;]+)/g;
    let m = re.exec(body);
    while (m !== null) {
      const value = m[2].trim();
      shrink =
        m[1] === 'flex-shrink'
          ? NUMBER.test(value)
            ? Number(value)
            : null
          : shrinkFromShorthand(value);
      m = re.exec(body);
    }
  }
  return shrink;
}

/**
 * Bir flex öğesinin GARANTİLİ en küçük satır-içi (inline) genişliği.
 *
 * `width` tek başına garanti DEĞİLDİR: flex kabında `flex-shrink` varsayılan
 * olarak 1'dir ve `min-width:auto` içerik tabanına kadar iner. Garanti yalnız
 * iki yoldan doğar:
 *   • küçülme çarpanı 0'a sabitlenir (`flex-shrink:0` ya da `flex:0 0 <w>`)
 *     ve bildirilmiş bir `width` vardır, ya da
 *   • sert bir taban (`min-width`) bildirilir.
 */
function guaranteedInlineSize(bodies: string[]): number {
  const width = pxValue(bodies, 'width');
  const minWidth = pxValue(bodies, 'min-width');
  const shrink = resolvedShrink(bodies);
  const fromNoShrink = shrink === 0 && width !== null ? width : 0;
  return Math.max(minWidth ?? 0, fromNoShrink);
}

const BASE_CSS = topLevelCss(CSS);
const MOBILE_CSS = mediaBody(CSS, MOBILE_QUERY);

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

/** Canlı hatanın gözlendiği üretim route'u. */
const DEFECT_ROUTE = '/finans/14-finansman';

function shellOf(container: HTMLElement): HTMLElement {
  const shell = container.querySelector('.shell');
  expect(shell, '`.shell` kabuğu render edilmiyor').toBeTruthy();
  return shell as HTMLElement;
}

function menuButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Menü' });
}

afterEach(() => cleanup());

describe('Kabuk yerleşimi — tek gezinme rayı, tek ana bölge', () => {
  it('S1. iki gezinme landmark’ı TEK bir rayın içindedir, ray `.shell`in doğrudan çocuğudur', () => {
    const { container } = renderAt(DEFECT_ROUTE);
    const shell = shellOf(container);

    const rail = shell.querySelector(`.${RAIL_CLASS}`);
    expect(
      rail,
      `".${RAIL_CLASS}" gezinme rayı yok — iki nav bağımsız ızgara hücresi işgal ediyor`,
    ).toBeTruthy();
    expect(
      (rail as HTMLElement).parentElement,
      'gezinme rayı `.shell`in DOĞRUDAN çocuğu değil',
    ).toBe(shell);
    expect((rail as HTMLElement).id, 'gezinme rayının kimliği (id) yok').toBe(RAIL_ID);

    const mainNav = screen.getByRole('navigation', { name: MAIN_NAV_LABEL });
    const entNav = screen.getByRole('navigation', { name: ENT_NAV_LABEL });

    expect(
      (rail as HTMLElement).contains(mainNav),
      '"Ana menü" landmark’ı gezinme rayının içinde değil',
    ).toBe(true);
    expect(
      (rail as HTMLElement).contains(entNav),
      '"Kurumsal Kontrol Düzlemi" landmark’ı gezinme rayının içinde değil',
    ).toBe(true);

    // Hiçbir nav landmark'ı kabuğun doğrudan çocuğu OLMAMALI: doğrudan çocuk
    // olmak, kendi başına bir ızgara hücresi tüketmek demektir.
    const directNavs = Array.from(shell.children).filter((el) => el.tagName === 'NAV');
    expect(
      directNavs.map((el) => el.getAttribute('aria-label')),
      'nav landmark’ları hâlâ `.shell`in doğrudan çocuğu — her biri ayrı ızgara hücresi tüketiyor',
    ).toEqual([]);
  });

  it('S2. `.main` rayın KARDEŞİdir ve kabuk akışında yalnız iki çocuk vardır', () => {
    const { container } = renderAt(DEFECT_ROUTE);
    const shell = shellOf(container);

    const main = shell.querySelector('.main');
    expect(main, '`.main` bölgesi yok').toBeTruthy();
    expect(
      (main as HTMLElement).parentElement,
      '`.main` `.shell`in doğrudan çocuğu değil',
    ).toBe(shell);

    /**
     * Perde (backdrop) hariç tutulur: taban kuralı `display:none`, açıkken
     * `position:fixed`tir — her iki durumda da akış dışıdır ve ızgara hücresi
     * tüketmez (bu S7'de ayrıca doğrulanır). Geriye TAM OLARAK ray ve ana bölge
     * kalmalıdır; üçüncü bir akış çocuğu, ana bölgeyi 2. satıra iten hatanın
     * ta kendisidir.
     */
    const flowChildren = Array.from(shell.children).filter(
      (el) => !el.classList.contains('backdrop'),
    );
    expect(
      flowChildren.map((el) => el.className.replace(/\s+/g, ' ').trim()),
      'kabukta ray + ana bölge dışında akış çocuğu var — ana içerik ızgarada alt satıra kayar',
    ).toHaveLength(2);
    expect(flowChildren[0], 'kabuğun ilk akış çocuğu gezinme rayı değil').toBe(
      shell.querySelector(`.${RAIL_CLASS}`),
    );
    expect(flowChildren[1], 'kabuğun ikinci akış çocuğu `.main` değil').toBe(main);
  });

  it('S3. iki landmark etiketi ve route bağlantıları KORUNUR (birleştirme yok)', () => {
    renderAt(DEFECT_ROUTE);
    const mainNav = screen.getByRole('navigation', { name: MAIN_NAV_LABEL });
    const entNav = screen.getByRole('navigation', { name: ENT_NAV_LABEL });

    expect(mainNav, 'iki landmark aynı öğeye indirgenmiş').not.toBe(entNav);
    expect(within(mainNav).getAllByRole('link').length, 'ana menü 10 route linki kaybetti').toBe(10);
    expect(
      within(entNav).getAllByRole('link').length,
      'kurumsal menü route linklerini kaybetti',
    ).toBeGreaterThanOrEqual(10);
  });

  it('S4. Menü düğmesi doğru `aria-expanded` ve `aria-controls` taşır', () => {
    const { container } = renderAt(DEFECT_ROUTE);
    const btn = menuButton();

    expect(
      btn.getAttribute('aria-expanded'),
      'Menü düğmesinde `aria-expanded` yok — ekran okuyucu çekmecenin durumunu bilemez',
    ).toBe('false');

    const controls = btn.getAttribute('aria-controls');
    expect(controls, 'Menü düğmesinde `aria-controls` yok').toBe(RAIL_ID);

    const rail = container.querySelector(`#${RAIL_ID}`);
    expect(rail, '`aria-controls` var olmayan bir kimliği işaret ediyor').toBeTruthy();
    expect(
      rail?.classList.contains(RAIL_CLASS),
      '`aria-controls` gezinme rayını işaret etmiyor',
    ).toBe(true);
  });

  it('S5. menü TEK bir çekmece açar; iki nav aynı kapta kalır, üst üste binmez', () => {
    const { container } = renderAt(DEFECT_ROUTE);
    const btn = menuButton();

    fireEvent.click(btn);

    expect(
      btn.getAttribute('aria-expanded'),
      'çekmece açıldı ama `aria-expanded` hâlâ doğruyu söylemiyor',
    ).toBe('true');

    const rail = container.querySelector(`#${RAIL_ID}`) as HTMLElement;
    expect(rail.classList.contains('open'), 'gezinme rayı açık duruma geçmedi').toBe(true);

    /**
     * Açık durumda BAĞIMSIZ olarak konumlanan ikinci bir gezinme kabı olmamalı:
     * canlı hatada iki `.sidebar.open` aynı `left:0`da üst üste biniyordu.
     */
    const openContainers = Array.from(container.querySelectorAll('.open')).filter(
      (el) => el.parentElement?.classList.contains('shell'),
    );
    expect(
      openContainers,
      'kabukta birden çok bağımsız açık gezinme kabı var — biri diğerini gizler',
    ).toHaveLength(1);
    expect(openContainers[0], 'açık kap gezinme rayı değil').toBe(rail);

    const mainNav = screen.getByRole('navigation', { name: MAIN_NAV_LABEL });
    const entNav = screen.getByRole('navigation', { name: ENT_NAV_LABEL });
    expect(
      mainNav.closest(`.${RAIL_CLASS}`),
      'açık çekmecede iki nav aynı kabı paylaşmıyor',
    ).toBe(entNav.closest(`.${RAIL_CLASS}`));
    expect(
      mainNav.classList.contains('open') || entNav.classList.contains('open'),
      'nav landmark’ları hâlâ kendi başlarına açılıyor',
    ).toBe(false);
  });

  it('S6. Escape ve perde tıklaması çekmeceyi kapatır ve odağı Menü düğmesine döndürür', () => {
    const { container } = renderAt(DEFECT_ROUTE);
    const btn = menuButton();

    // --- Escape ---
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(
      btn.getAttribute('aria-expanded'),
      'Escape çekmeceyi kapatmıyor — klavye kullanıcısı kapana kısılır',
    ).toBe('false');
    expect(
      document.activeElement,
      'Escape sonrası odak Menü düğmesine dönmüyor — odak kaybolur',
    ).toBe(btn);

    // --- Perde (backdrop) ---
    fireEvent.click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    const backdrop = container.querySelector('.backdrop');
    expect(backdrop, 'perde öğesi yok').toBeTruthy();
    fireEvent.click(backdrop as HTMLElement);
    expect(
      btn.getAttribute('aria-expanded'),
      'perde tıklaması çekmeceyi kapatmıyor',
    ).toBe('false');
    expect(
      document.activeElement,
      'perde ile iptal sonrası odak Menü düğmesine dönmüyor',
    ).toBe(btn);
  });

  it('S7. route seçimi çekmeceyi kapatır', () => {
    renderAt(DEFECT_ROUTE);
    const btn = menuButton();

    fireEvent.click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('true');

    const entNav = screen.getByRole('navigation', { name: ENT_NAV_LABEL });
    fireEvent.click(within(entNav).getAllByRole('link')[0]);

    expect(
      btn.getAttribute('aria-expanded'),
      'route seçildikten sonra çekmece açık kalıyor — içerik menünün altında kalır',
    ).toBe('false');
  });
});

describe('Kabuk yerleşimi — CSS sözleşmesi', () => {
  it('S8. masaüstünde kabuk iki sütundur ve ray TEK kaydırılabilir kaptır', () => {
    const shellBody = bodiesFor(BASE_CSS, '.shell').join(';');
    expect(shellBody.length, '`.shell` için kural yok').toBeGreaterThan(0);
    expect(
      shellBody,
      '`.shell` iki sütunlu ızgara değil — ray ve ana bölge yan yana gelmez',
    ).toMatch(/grid-template-columns:\s*var\(--sidebar\)\s+1fr/);

    const railBody = bodiesFor(BASE_CSS, `.${RAIL_CLASS}`).join(';');
    expect(
      railBody.length,
      `".${RAIL_CLASS}" için taban kuralı yok — ray biçimlendirilmemiş`,
    ).toBeGreaterThan(0);
    expect(railBody, 'ray dikey akış (flex column) kurmuyor').toMatch(/flex-direction:\s*column/);
    expect(
      railBody,
      'ray TEK kaydırılabilir kap değil — uzun menü erişilemez kalır',
    ).toMatch(/overflow-y:\s*auto/);
    expect(railBody, 'ray görünüm yüksekliğine sabitlenmemiş').toMatch(/height:\s*100vh/);

    /**
     * Nav landmark'ları artık rayın İÇİNDE akar. Her biri hâlâ kendi başına
     * `position:sticky` + `height:100vh` olsaydı, ikisi rayda alt alta 200vh
     * yer kaplar ve ikinci menü ilk ekranın altına düşerdi.
     */
    const sidebarBody = bodiesFor(BASE_CSS, '.sidebar').join(';');
    expect(
      sidebarBody,
      '`.sidebar` hâlâ kendi başına yapışkan (sticky) — ray içinde akmıyor',
    ).not.toMatch(/position:\s*sticky/);
    expect(
      sidebarBody,
      '`.sidebar` hâlâ tek başına 100vh — ikinci menü ilk ekranın altına düşer',
    ).not.toMatch(/height:\s*100vh/);
  });

  it('S9. dar ekranda TEK çekmece açılır; iki sidebar bağımsız konumlanmaz', () => {
    const shellBody = bodiesFor(MOBILE_CSS, '.shell').join(';');
    expect(shellBody, 'dar ekranda kabuk tek sütuna inmiyor').toMatch(
      /grid-template-columns:\s*1fr/,
    );

    const railBody = bodiesFor(MOBILE_CSS, `.${RAIL_CLASS}`).join(';');
    expect(
      railBody.length,
      `dar ekranda ".${RAIL_CLASS}" için kural yok — çekmece davranışı tanımsız`,
    ).toBeGreaterThan(0);
    expect(railBody, 'çekmece sabit konumlanmıyor').toMatch(/position:\s*fixed/);
    expect(railBody, 'çekmece kapalıyken ekran dışına alınmıyor').toMatch(
      /transform:\s*translateX\(-100%\)/,
    );
    expect(railBody, 'çekmece dikey kaydırılabilir değil').toMatch(/overflow-y:\s*auto/);

    const railOpen = bodiesFor(MOBILE_CSS, `.${RAIL_CLASS}.open`).join(';');
    expect(
      railOpen,
      'açık çekmece için `transform:none` kuralı yok — menü ekrana girmez',
    ).toMatch(/transform:\s*none/);

    /**
     * Canlı hatanın dar ekran ayağı: iki `.sidebar` de bağımsız olarak
     * `position:fixed; left:0` alıyordu ve üst üste biniyordu. Konumlandırma
     * artık YALNIZ rayın sorumluluğudur.
     */
    const sidebarMobile = bodiesFor(MOBILE_CSS, '.sidebar').join(';');
    expect(
      sidebarMobile,
      'dar ekranda `.sidebar` hâlâ bağımsız sabit konumlanıyor — iki menü üst üste biner',
    ).not.toMatch(/position:\s*fixed/);
    const sidebarOpenMobile = bodiesFor(MOBILE_CSS, '.sidebar.open').join(';');
    expect(
      sidebarOpenMobile,
      'dar ekranda `.sidebar.open` hâlâ kendi başına açılıyor — ikinci bir çekmece doğar',
    ).toBe('');
  });

  it('S10. perde hiçbir durumda ızgara hücresi tüketmez', () => {
    const base = bodiesFor(BASE_CSS, '.backdrop').join(';');
    expect(base, 'perdenin kapalı durumu `display:none` değil — boş bir ızgara hücresi tüketir').toMatch(
      /display:\s*none/,
    );
    const shown = bodiesFor(MOBILE_CSS, '.backdrop.show').join(';');
    expect(
      shown,
      'açık perde akış içinde kalıyor — ızgarada beklenmeyen bir hücre tüketir',
    ).toMatch(/position:\s*fixed/);
  });

  it('S11. Menü düğmesi ve gezinme bağlantıları en az 44px dokunma yüksekliği taşır', () => {
    const menuBodies = bodiesFor(BASE_CSS, '.topbar .menu');
    const h = pxValue(menuBodies, 'height');
    const w = pxValue(menuBodies, 'width');
    expect(h, 'Menü düğmesinin yüksekliği tanımsız').not.toBeNull();
    expect(h!, `Menü düğmesi yüksekliği ${h}px — 44px dokunma hedefinin altında`).toBeGreaterThanOrEqual(44);
    expect(w!, `Menü düğmesi genişliği ${w}px — 44px dokunma hedefinin altında`).toBeGreaterThanOrEqual(44);

    const linkBodies = bodiesFor(BASE_CSS, '.sidebar a');
    const minH = pxValue(linkBodies, 'min-height');
    expect(
      minH,
      'gezinme bağlantılarında `min-height` yok — dokunma hedefi metin yüksekliğine bırakılmış',
    ).not.toBeNull();
    expect(
      minH!,
      `gezinme bağlantısı dokunma yüksekliği ${minH}px — 44px altında`,
    ).toBeGreaterThanOrEqual(44);
  });

  it('S12. Menü düğmesi dar ekranda 44px satır-içi genişliğin ALTINA küçülemez', () => {
    /**
     * Canlı üretim ölçümü (320x720, /#/finans/14-finansman, scrollY=0):
     *   button.menu  width = 32.296875px   height = 44px
     *
     * Bildirilen `width:44px` YETMEZ. `.topbar` bir flex kabıdır; düğme de
     * küçülebilir bir flex öğesidir. Satır sığmadığında `flex-shrink`in
     * varsayılan 1 değeri `width`i yalnız bir BAŞLANGIÇ boyutuna indirger ve
     * `min-width:auto` öğeyi içerik tabanına kadar ezer — ölçülen 32.3px budur.
     * Yükseklik ise çapraz eksende olduğu için bozulmadan 44px kalır; hatanın
     * yalnız satır-içi eksende görünmesinin sebebi de budur.
     *
     * Sözleşme: dokunma hedefi bir ARTIK (residual) değil, GARANTİ olmalıdır.
     */
    const topbarBody = bodiesFor(BASE_CSS, '.topbar').join(';');
    expect(
      topbarBody,
      '`.topbar` artık flex kabı değil — bu sözleşme gerçek sebebi (flex-shrink) hedeflemiyor, testi güncelleyin',
    ).toMatch(/display:\s*flex/);

    // Düğme dar ekranda görünür; kaskad taban kural + mobil bloktur.
    const menuBodies = [
      ...bodiesFor(BASE_CSS, '.topbar .menu'),
      ...bodiesFor(MOBILE_CSS, '.topbar .menu'),
    ];
    expect(menuBodies.length, '`.topbar .menu` için kural yok').toBeGreaterThan(0);

    const shrink = resolvedShrink(menuBodies);
    const minWidth = pxValue(menuBodies, 'min-width');
    const guaranteed = guaranteedInlineSize(menuBodies);

    expect(
      guaranteed,
      `Menü düğmesinin GARANTİLİ satır-içi genişliği ${guaranteed}px ` +
        `(flex-shrink=${shrink === null ? 'bildirilmemiş → varsayılan 1' : shrink}, ` +
        `min-width=${minWidth === null ? 'bildirilmemiş' : `${minWidth}px`}). ` +
        'Sadece `width:44px` bildirmek yetmez: düğme `.topbar` flex satırında ' +
        'sıkıştığında 44px altına iner (canlı ölçüm 32.296875px). Küçülmeyi ' +
        '`flex-shrink:0` / `flex:0 0 44px` ile durdurun ve/veya `min-width:44px` ' +
        'sert tabanını bildirin.',
    ).toBeGreaterThanOrEqual(44);

    // Mobil blok tabanı geri alıp düğmeyi yeniden küçülebilir yapmamalıdır.
    const mobileShrink = resolvedShrink(bodiesFor(MOBILE_CSS, '.topbar .menu'));
    expect(
      mobileShrink === null || mobileShrink === 0,
      `dar ekran bloğu küçülmeyi yeniden açıyor (flex-shrink=${mobileShrink}) — düğme yine 44px altına iner`,
    ).toBe(true);
  });
});

// ===========================================================================
// DAR EKRAN (320px) YATAY TAŞMA SÖZLEŞMESİ
//
// Canlı üretim ölçümü (320x720, Dashboard `/`, scrollY=0):
//   body / #root      clientWidth = 320   scrollWidth = 533   → sayfa taşıyor
//   .topbar           320                 button.menu 44x44   → DOĞRU, korunur
//   .grid2 > .card    ≈ 520.8px                               → taşıran öğe
//
// Sebep: `.grid2` dar ekranda TEK sütuna iner, ama ızgara öğesi olan `.card`
// için hiçbir `min-width` bildirilmemiştir. Izgara öğesinde `min-width`in
// başlangıç değeri `auto`dur ve bu OTOMATİK EN KÜÇÜK BOYUT kuralını açar: öğe,
// içeriğinin min-content genişliğinin altına inemez. Kartın içinde başlıkları
// `white-space:nowrap` olan bir `table.data` vardır; onun min-content genişliği
// ~520px'tir. `.tbl-wrap` üzerindeki `overflow-x:auto` yalnız KENDİ kutusunu
// kaydırılabilir yapar — ata ızgara öğesinin otomatik en küçük boyutunu
// SIFIRLAMAZ. Onu sıfırlayan tek şey, öğenin KENDİSİNDE açıkça bildirilmiş
// sıfır bir `min-width` değeridir. Bu yüzden kart 320px'lik izde 520.8px kalır
// ve `.shell` → `body` zincirini yatay olarak taşırır.
//
// `max-width:100%` bu hatayı ÇÖZMEZ: kaskadta `min-width` her zaman
// `max-width`i yener, dolayısıyla `auto` taban yerinde kalır.
//
// Doğrulama yöntemi: kural eşleşmesi jsdom'un kendi `Element.matches()`'ı ile
// GERÇEK render edilen öğe üzerinde yapılır — iddia edilen kural, gerçekten
// uygulanan kuraldır — ve 320px'te geçerli olan medya blokları kaskada dahil
// edilir. jsdom düzen hesaplamadığı ve `styles.css` test ortamına yüklenmediği
// (vite.config.ts `test.css:false`) için ölçüm değil, KURAL doğrulanır.
// ===========================================================================

/** Canlı hatanın ölçüldüğü görünüm genişliği. */
const VIEWPORT_PX = 320;

/** Üretimdeki Dashboard yolu (`/` → `/dashboard` yönlendirmesiyle). */
const DASHBOARD_ROUTE = '/';

/** `from` indeksinden sonraki ilk bloğun gövdesi; süslü parantez sayılır. */
function blockBodyAt(css: string, from: number): string {
  const start = css.indexOf('{', from);
  expect(start, 'medya bloğu açılmıyor').toBeGreaterThan(-1);
  let depth = 0;
  for (let i = start; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(start + 1, i);
    }
  }
  throw new Error('medya bloğu kapanmıyor');
}

/**
 * `viewportPx` genişliğinde GERÇEKTEN geçerli olan kural kapsamları: önce taban
 * kurallar, sonra eşiği bu genişliği kapsayan her `max-width` medya bloğu —
 * yani dosyanın kendi düzenindeki geçersiz kılma (override) yönü.
 */
function cascadeScopes(viewportPx: number): string[] {
  const scopes = [BASE_CSS];
  const re = /@media\s*\(\s*max-width\s*:\s*([0-9.]+)px\s*\)/g;
  let m = re.exec(CSS);
  while (m !== null) {
    if (Number(m[1]) >= viewportPx) scopes.push(blockBodyAt(CSS, m.index));
    m = re.exec(CSS);
  }
  return scopes;
}

/** jsdom'un desteklemediği seçiciler sözleşmeyi düşürmez, yalnız eşleşmez. */
function safeMatches(el: Element, selector: string): boolean {
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

/** Verilen ÖĞEYE gerçekten uygulanan kuralların gövdeleri (kaskad sırasında). */
function applicableBodies(el: Element, scopes: string[]): string[] {
  const out: string[] = [];
  for (const scope of scopes) {
    const rule = /([^{}]+)\{([^{}]*)\}/g;
    let match = rule.exec(scope);
    while (match !== null) {
      const selectors = match[1]
        .split(',')
        .map((s) => s.replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      if (selectors.some((sel) => safeMatches(el, sel))) out.push(match[2]);
      match = rule.exec(scope);
    }
  }
  return out;
}

/** Bir özelliğin son (kazanan) bildirimi; hiç bildirilmemişse null. */
function lastDeclaration(bodies: string[], prop: string): string | null {
  let value: string | null = null;
  for (const body of bodies) {
    const re = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'g');
    let m = re.exec(body);
    while (m !== null) {
      value = m[1].trim();
      m = re.exec(body);
    }
  }
  return value;
}

const ZERO_LENGTH = /^0(?:px|%|rem|em)?$/;

/** Yatay eksende etkin taşma davranışı (`overflow-x`, yoksa `overflow`). */
function inlineOverflow(bodies: string[]): string {
  const x = lastDeclaration(bodies, 'overflow-x');
  const both = lastDeclaration(bodies, 'overflow');
  return (x ?? both ?? 'visible').toLowerCase().split(/\s+/)[0];
}

/** Hata mesajlarında öğeyi tanınır kılar. */
function describeEl(el: Element): string {
  const cls = el.className && typeof el.className === 'string' ? `.${el.className.trim().replace(/\s+/g, '.')}` : '';
  return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${cls}`;
}

describe('Dar ekran (320px) — yatay taşma sözleşmesi', () => {
  it('S13. tek sütuna inen `.grid2` ızgara öğeleri görünüm alanı içinde küçülebilir', async () => {
    const { container } = renderAt(DASHBOARD_ROUTE);
    await within(container).findByRole('heading', { level: 1 });

    const grid = container.querySelector('.grid2') as HTMLElement | null;
    expect(grid, 'Dashboard `.grid2` ızgarası render edilmiyor — sözleşme hedefini kaybetti').toBeTruthy();

    const items = Array.from(grid!.children) as HTMLElement[];
    expect(items.length, '`.grid2` ızgarasının doğrudan çocuğu yok').toBeGreaterThan(0);

    const scopes = cascadeScopes(VIEWPORT_PX);

    /**
     * Bağlam 1: 320px'te ızgara GERÇEKTEN tek sütundur. Yani taşmanın sebebi
     * sütun sayısı değildir; tek sütun 320px'lik satırın tamamına sahiptir.
     */
    const gridBody = applicableBodies(grid!, scopes).join(';');
    expect(
      gridBody,
      '`.grid2` dar ekranda tek sütuna inmiyor — bu sözleşme artık gerçek sebebi hedeflemiyor, testi güncelleyin',
    ).toMatch(/grid-template-columns:\s*(?:1fr|minmax\([^)]*\))\s*(?:;|$)/);

    /**
     * Bağlam 2: taşırma zinciri gerçekten oradadır — en az bir ızgara öğesi,
     * min-content genişliği görünüm alanından geniş olan bir `table.data`
     * taşır. Bu kontrol olmasa, tablo kaldırıldığında sözleşme sessizce
     * anlamsızlaşırdı.
     */
    const carriers = items.filter((el) => el.querySelector('table.data'));
    expect(
      carriers.length,
      'hiçbir ızgara öğesinde `table.data` yok — canlı hatanın taşıyıcısı kaybolmuş',
    ).toBeGreaterThan(0);

    for (const item of items) {
      const bodies = applicableBodies(item, scopes);
      expect(
        bodies.length,
        `ızgara öğesi ${describeEl(item)} hiçbir CSS kuralıyla eşleşmiyor — biçimlendirilmemiş`,
      ).toBeGreaterThan(0);

      const declared = [
        lastDeclaration(bodies, 'min-width'),
        lastDeclaration(bodies, 'min-inline-size'),
      ].filter((v): v is string => v !== null);
      const floorRemoved = declared.length > 0 && declared.every((v) => ZERO_LENGTH.test(v));

      expect(
        floorRemoved,
        `Izgara öğesi ${describeEl(item)} için etkin en küçük satır-içi taban ` +
          `${declared.length === 0 ? '`auto` (hiç bildirilmemiş)' : declared.join(' / ')}. ` +
          '`min-width:auto` bir ızgara öğesinde OTOMATİK EN KÜÇÜK BOYUT demektir: öğe, ' +
          'içeriğinin min-content genişliğinin altına inemez. Öğe `white-space:nowrap` ' +
          'başlıklı bir `table.data` taşıdığı için bu taban ~520px olur ve 320px’lik ' +
          'izde kart 520.8px kalarak `.shell` → `body` zincirini taşırır (ölçülen ' +
          'scrollWidth 533). `.tbl-wrap` üzerindeki `overflow-x:auto` yalnız kendi ' +
          'kutusunu kaydırır, ATA öğenin tabanını sıfırlamaz; `max-width:100%` de ' +
          'yetmez çünkü `min-width` `max-width`i yener. Doğrudan `.grid2` çocuklarında ' +
          'sıfır bir `min-width` bildirin.',
      ).toBe(true);
    }
  });

  it('S14. tablo taşması `.tbl-wrap` içinde YEREL kalır; hiçbir ata kırpmaz', async () => {
    const { container } = renderAt(DASHBOARD_ROUTE);
    await within(container).findByRole('heading', { level: 1 });

    const scopes = cascadeScopes(VIEWPORT_PX);

    const wrap = container.querySelector('.tbl-wrap') as HTMLElement | null;
    expect(wrap, '`.tbl-wrap` tablo kabı yok').toBeTruthy();

    const wrapBodies = applicableBodies(wrap!, scopes);
    expect(
      inlineOverflow(wrapBodies),
      'tablo kabı yatayda kaydırılamıyor — geniş tablo artık yerel olarak gezilemez',
    ).toMatch(/^(auto|scroll)$/);
    expect(
      (lastDeclaration(wrapBodies, 'display') ?? 'block').toLowerCase(),
      'tablo kabı gizlenmiş — taşma çözülmez, içerik yok edilir',
    ).not.toBe('none');

    const table = wrap!.querySelector('table.data');
    expect(table, '`.tbl-wrap` içinde `table.data` yok').toBeTruthy();
    expect(
      (lastDeclaration(applicableBodies(table!, scopes), 'display') ?? 'table').toLowerCase(),
      'tablo gizlenmiş — taşma çözülmez, veri yok edilir',
    ).not.toBe('none');

    /**
     * Kabın ÜSTÜNDEKİ hiçbir katman (kart, ızgara, `.content`, `.main`,
     * `.shell`, `body`, `html`) yatay taşmayı kırpmamalıdır: kırpmak hatayı
     * çözmez, yalnız görünmez kılar ve tablonun sağ sütunlarını erişilemez
     * hâle getirir.
     */
    for (let el = wrap!.parentElement; el; el = el.parentElement) {
      const bodies = applicableBodies(el, scopes);
      expect(
        inlineOverflow(bodies),
        `${describeEl(el)} yatay taşmayı kırpıyor — taşma gizlenmiş olur, çözülmüş değil`,
      ).not.toMatch(/^(hidden|clip)$/);
    }

    // Test ağacında bulunmayan üretim kökleri (`#root`, `:root`) ve joker
    // seçici için metin düzeyinde aynı yasak.
    for (const sel of ['#root', ':root', '*']) {
      const body = scopes.flatMap((scope) => bodiesFor(scope, sel)).join(';');
      expect(
        body,
        `\`${sel}\` yatay taşmayı kırpıyor — genel kırpma kabul edilmez`,
      ).not.toMatch(/overflow(?:-x)?\s*:\s*(?:hidden|clip)/);
    }

    /**
     * Hatanın gerçek sebebi (tablo başlıklarının min-content genişliği) YERİNDE
     * kalmalıdır. `white-space:nowrap` kaldırılarak taşma "çözülürse" bu bir
     * düzen düzeltmesi değil, davranış değişikliğidir: sözleşme o kaçış yolunu
     * kapatır.
     */
    const thBodies = scopes.flatMap((scope) => bodiesFor(scope, 'table.data th'));
    expect(
      (lastDeclaration(thBodies, 'white-space') ?? '').toLowerCase(),
      'tablo başlıkları artık `nowrap` değil — taşma, sebebi düzeltilerek değil içerik davranışı değiştirilerek gizlenmiş',
    ).toBe('nowrap');
  });
});
