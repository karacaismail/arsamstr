import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../app/App';

vi.mock('echarts', () => ({
  init: () => ({ setOption() {}, resize() {}, dispose() {}, on() {} }),
  graphic: { clipRectByRect: () => ({}) },
}));

/**
 * Kurumsal kontrol düzlemi route'ları — her zorunlu modül DOĞRUDAN gezilebilir
 * olmalı ve kendi <h1> başlığıyla render edilmelidir. Bu liste kasıtlı olarak
 * burada sabittir: uygulama koduna değil, gereksinime bağlıdır.
 */
const ENTERPRISE_ROUTES: Array<[string, RegExp]> = [
  ['/strateji/kontrol-duzlemi', /Stratejik Kontrol Düzlemi/i],
  ['/strateji/gercek-strateji', /Gerçek Strateji/i],
  ['/strateji/cerceve-zinciri', /Çerçeve Zinciri/i],
  ['/strateji/smart-hedefler', /SMART Hedefler/i],
  ['/finans', /Finans Kontrol Düzlemi/i],
  ['/onay-yetki', /Onay, Bütçe ve Yetki Devri/i],
  ['/raci', /RACI/i],
  ['/kurucu-yonetici-sartlari', /Kurucu.*Yönetici Şartları/i],
  ['/kurumsal-sorular', /Kurumsal Sorular/i],
  ['/model-kontrolleri', /Model Kontrolleri/i],
  // P3: SMART hedeflerin yönetimi rapordan AYRI, doğrudan gezilebilir bir modüldür.
  ['/yonetim/smart-hedefler', /SMART Hedef Yönetimi/i],
  // Yönetişim CRUD: RACI ve kurumsal soru kayıtlarının yönetimi de rapordan
  // AYRI bir modüldür; /raci ve /kurumsal-sorular rapor olarak KALIR.
  ['/yonetim/raci-soru-kayitlari', /RACI ve Soru Kayıt Yönetimi/i],
];

/** 14 zorunlu finans modülü — hepsi ayrı ayrı gezilebilir olmalı. */
const FINANCE_ROUTES: Array<[string, RegExp]> = [
  ['/finans/03-takvim', /Takvim/i],
  ['/finans/06-gelir-modelleri', /Gelir Modelleri/i],
  ['/finans/09-personel-plani', /Personel Planı/i],
  ['/finans/10-opex', /OPEX/i],
  ['/finans/11-capex-amortisman', /CAPEX ve Amortisman/i],
  ['/finans/12-isletme-sermayesi', /İşletme Sermayesi/i],
  ['/finans/13-vergiler', /Vergiler/i],
  ['/finans/14-finansman', /Finansman/i],
  ['/finans/15-gelir-tablosu', /Gelir Tablosu/i],
  ['/finans/16-nakit-akisi', /Nakit Akışı/i],
  ['/finans/17-bilanco', /Bilanço/i],
  ['/finans/18-runway', /Runway/i],
  ['/finans/19-kpi-dashboard', /KPI Dashboard/i],
  ['/finans/20-butce-gerceklesen', /Bütçe.*Gerçekleşen/i],
];

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

afterEach(() => cleanup());

describe('Kurumsal kontrol düzlemi — route ve modül erişimi', () => {
  it('E1. tüm kurumsal route’lar kendi h1 başlığıyla render ediliyor', async () => {
    for (const [path, title] of ENTERPRISE_ROUTES) {
      const { container, unmount } = renderAt(path);
      const h1 = await within(container).findByRole('heading', { level: 1 });
      expect(h1.textContent ?? '', `başlık uyuşmuyor: ${path}`).toMatch(title);
      unmount();
    }
  });

  it('E2. 14 finans modülünün tamamı ayrı route olarak render ediliyor', async () => {
    for (const [path, title] of FINANCE_ROUTES) {
      const { container, unmount } = renderAt(path);
      const h1 = await within(container).findByRole('heading', { level: 1 });
      expect(h1.textContent ?? '', `finans modülü açılmadı: ${path}`).toMatch(title);
      unmount();
    }
  });

  it('E3. her finans modülü görünür kaynak/hazırlık etiketi ve anlamlı tablo içerir', async () => {
    for (const [path] of FINANCE_ROUTES) {
      const { container, unmount } = renderAt(path);
      await within(container).findByRole('heading', { level: 1 });
      const text = container.textContent ?? '';
      expect(text, `kaynak etiketi yok: ${path}`).toMatch(/Kaynak/i);
      expect(text, `hazırlık durumu yok: ${path}`).toMatch(/Hazır|Kısmi|Hazır Değil|Bloke/i);
      expect(
        container.querySelector('table.data'),
        `anlamlı tablo yok: ${path}`,
      ).toBeTruthy();
      unmount();
    }
  });

  it('E4. kaynağı olmayan modüller uydurma veri yerine "hazır değil" gösterir', async () => {
    const noSource = ['/finans/17-bilanco', '/finans/12-isletme-sermayesi', '/finans/20-butce-gerceklesen'];
    for (const path of noSource) {
      const { container, unmount } = renderAt(path);
      await within(container).findByRole('heading', { level: 1 });
      const text = container.textContent ?? '';
      expect(text, `hazır değil uyarısı yok: ${path}`).toMatch(/Hazır Değil|Kaynak yok|kanonik kaynak bulunmuyor/i);
      expect(text, `eksik alan listesi yok: ${path}`).toMatch(/Eksik alan/i);
      unmount();
    }
  });

  it('E5. mevcut 10 route ve kurumsal menü ayrı gezinme landmark’larında', async () => {
    renderAt('/dashboard');
    const main = screen.getByRole('navigation', { name: /Ana menü/i });
    expect(within(main).getAllByRole('link').length).toBe(10);
    const ent = screen.getByRole('navigation', { name: /Kurumsal Kontrol Düzlemi/i });
    expect(within(ent).getAllByRole('link').length).toBeGreaterThanOrEqual(10);
  });

  it('E6. ürün genelinde frontend kontrol düzlemi uyarısı görünür', async () => {
    const { container } = renderAt('/dashboard');
    const text = container.textContent ?? '';
    expect(text).toMatch(/frontend kontrol düzlemi/i);
    expect(text).toMatch(/RBAC/);
    expect(text).toMatch(/denetim/i);
  });
});
