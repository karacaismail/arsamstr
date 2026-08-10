import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import axe from 'axe-core';
import { App } from '../app/App';

vi.mock('echarts', () => ({
  init: () => ({ setOption() {}, resize() {}, dispose() {}, on() {} }),
  graphic: { clipRectByRect: () => ({}) },
}));

/**
 * Her sayfa KENDİ başlığıyla taranmalıdır. Yalnızca yol vermek yeterli değil:
 * tanınmayan bir yol panoya yönlendirilir ve tarama yanlış sayfada yeşil verir.
 * Bu yüzden beklenen h1 başlığı da sözleşmenin parçasıdır.
 */
const PAGES: Array<[string, RegExp]> = [
  ['/strateji/kontrol-duzlemi', /Stratejik Kontrol Düzlemi/i],
  ['/strateji/gercek-strateji', /Gerçek Strateji/i],
  ['/strateji/cerceve-zinciri', /Çerçeve Zinciri/i],
  ['/strateji/smart-hedefler', /SMART Hedefler/i],
  ['/finans', /Finans Kontrol Düzlemi/i],
  ['/finans/15-gelir-tablosu', /Gelir Tablosu/i],
  ['/finans/17-bilanco', /Bilanço/i],
  ['/onay-yetki', /Onay, Bütçe ve Yetki Devri/i],
  ['/raci', /RACI/i],
  ['/kurucu-yonetici-sartlari', /Kurucu.*Yönetici Şartları/i],
  ['/kurumsal-sorular', /Kurumsal Sorular/i],
  ['/model-kontrolleri', /Model Kontrolleri/i],
  // P3: yeni yönetim route'u da aynı erişilebilirlik eşiğinden geçer.
  ['/yonetim/smart-hedefler', /SMART Hedef Yönetimi/i],
  // Yönetişim CRUD ekranı da aynı eşikten geçer: sekmeler, formlar ve tablolar
  // erişilebilir adlarıyla taranır.
  ['/yonetim/raci-soru-kayitlari', /RACI ve Soru Kayıt Yönetimi/i],
];

/**
 * Gerekçeli test zaman aşımı: her sayfa için tam bir axe taraması çalışır
 * (jsdom + kural motoru tek sayfada ~300–500 ms sürer). Varsayılan 5 sn'lik
 * bütçe, 12 sayfanın TEK testte taranmasıyla yüklü makinelerde aşılıyordu.
 * Kapsam ve iddialar birebir korunur; her sayfa artık kendi bütçesiyle
 * bağımsız bir test olarak koşar.
 */
const AXE_TIMEOUT_MS = 30_000;

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

afterEach(() => cleanup());

describe('Kurumsal sayfalar — erişilebilirlik ve aşamalı açılım', () => {
  it.each(PAGES)(
    'X1. kritik axe ihlali yok — %s',
    async (path, title) => {
      const { container } = renderAt(path);
      const h1 = await within(container).findByRole('heading', { level: 1 });
      expect(h1.textContent ?? '', `taranan sayfa istenen sayfa değil: ${path}`).toMatch(title);
      const results = await axe.run(container, {
        rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
      });
      const critical = results.violations.filter((v) => v.impact === 'critical');
      expect(critical.map((v) => v.id), `kritik ihlal: ${path}`).toEqual([]);
    },
    AXE_TIMEOUT_MS,
  );

  it.each(PAGES)(
    'X2. tek h1 ve anlamlı başlık hiyerarşisi — %s',
    async (path, title) => {
      const { container } = renderAt(path);
      const h1 = await within(container).findByRole('heading', { level: 1 });
      expect(h1.textContent ?? '', `incelenen sayfa istenen sayfa değil: ${path}`).toMatch(title);
      expect(container.querySelectorAll('h1').length, `h1 sayısı: ${path}`).toBe(1);
      expect(container.querySelectorAll('h2, h3').length, `alt başlık yok: ${path}`).toBeGreaterThan(0);
    },
    AXE_TIMEOUT_MS,
  );

  it('X3. aşamalı açılım (details/disclosure) ARIA ile kullanılır', async () => {
    const { container, unmount } = renderAt('/strateji/cerceve-zinciri');
    await within(container).findByRole('heading', { level: 1 });
    const disclosure =
      container.querySelectorAll('details').length +
      container.querySelectorAll('[aria-expanded]').length;
    expect(disclosure, 'aşamalı açılım yok — dev tek sayfa riski').toBeGreaterThan(0);
    unmount();
  });

  it('X4. modül gezinme landmark’ı ve durum bölgeleri etiketli', async () => {
    const { container, unmount } = renderAt('/finans');
    await within(container).findByRole('heading', { level: 1 });
    const navs = Array.from(container.querySelectorAll('nav'));
    expect(navs.length).toBeGreaterThan(0);
    for (const n of navs) {
      const named = n.getAttribute('aria-label') || n.getAttribute('aria-labelledby');
      expect(named, 'isimsiz navigation landmark').toBeTruthy();
    }
    unmount();
  });

  it('X5. veri tabloları başlık/özet bilgisi taşır', async () => {
    const { container, unmount } = renderAt('/finans/10-opex');
    await within(container).findByRole('heading', { level: 1 });
    const tables = Array.from(container.querySelectorAll('table.data'));
    expect(tables.length).toBeGreaterThan(0);
    for (const t of tables) {
      expect(t.querySelectorAll('thead th').length, 'başlıksız tablo').toBeGreaterThan(0);
      const labelled =
        t.getAttribute('aria-label') || t.getAttribute('aria-labelledby') || t.querySelector('caption');
      expect(labelled, 'etiketsiz veri tablosu').toBeTruthy();
    }
    unmount();
  });

  it('X6. düzenlenebilir varsayım formu erişilebilir kontrollere sahip', async () => {
    const { container, unmount } = renderAt('/finans/17-bilanco');
    await within(container).findByRole('heading', { level: 1 });
    const results = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    const critical = results.violations.filter((v) => v.impact === 'critical');
    expect(critical.map((v) => v.id)).toEqual([]);
    // her form kontrolünün erişilebilir adı olmalı
    const inputs = Array.from(container.querySelectorAll('input[type="text"]'));
    expect(inputs.length, 'düzenlenebilir girdi yok').toBeGreaterThan(0);
    for (const el of inputs) {
      const id = el.getAttribute('id');
      const labelled =
        el.getAttribute('aria-label') ||
        el.getAttribute('aria-labelledby') ||
        (id && container.querySelector(`label[for="${id}"]`));
      expect(labelled, `etiketsiz girdi: ${id ?? '(id yok)'}`).toBeTruthy();
    }
    unmount();
  }, AXE_TIMEOUT_MS);
});
