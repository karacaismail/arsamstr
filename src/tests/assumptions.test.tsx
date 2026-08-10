import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, cleanup, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../app/App';
import {
  ASSUMPTIONS_STORAGE_KEY,
  getModuleAssumptions,
  readAssumptions,
  resetModuleAssumptions,
  saveModuleAssumptions,
} from '../services/assumptionStore';
import { moduleById } from '../data/financeModules';
import { derivedBlocked } from '../services/financeService';
import { runStorageMigration, STORAGE_VERSION } from '../services/migration';

vi.mock('echarts', () => ({
  init: () => ({ setOption() {}, resize() {}, dispose() {}, on() {} }),
  graphic: { clipRectByRect: () => ({}) },
}));

const MODULE = '17-bilanco';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

/** Fırlatılan hatayı döndürür; hiç fırlatılmadıysa null (sahte başarı işareti). */
function thrown(fn: () => unknown): Error | null {
  try {
    fn();
    return null;
  } catch (e) {
    return e as Error;
  }
}

beforeEach(() => {
  window.localStorage.removeItem(ASSUMPTIONS_STORAGE_KEY);
  resetModuleAssumptions(MODULE);
  resetModuleAssumptions('12-isletme-sermayesi');
});
afterEach(() => cleanup());

describe('Düzenlenebilir varsayım girdileri — depolama katmanı', () => {
  it('U1. varsayılan olarak boştur (uydurma değer yok)', () => {
    expect(getModuleAssumptions(MODULE)).toEqual({});
    expect(readAssumptions()).toEqual({});
    // kanonik modül tanımı da boş kalır
    for (const a of moduleById(MODULE)!.assumptions) {
      expect(a.value, `${a.key} kanonik değer boş olmalı`).toBeNull();
    }
  });

  it('U2. kaydet → yeniden okuma (reload) kalıcıdır', () => {
    const key = moduleById(MODULE)!.assumptions[0].key;
    saveModuleAssumptions(MODULE, { [key]: '  1.250.000  ' }, 'Finans');
    // "reload": depodan sıfırdan yeniden oku
    const again = readAssumptions();
    expect(again[MODULE][key].value).toBe('1.250.000');
    expect(again[MODULE][key].enteredBy).toBe('Finans');
    expect(again[MODULE][key].updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}/);
    expect(window.localStorage.getItem(ASSUMPTIONS_STORAGE_KEY)).toContain('1.250.000');
  });

  it('U3. sıfırlama yalnız o modülü temizler', () => {
    const a = moduleById(MODULE)!.assumptions[0].key;
    const b = moduleById('12-isletme-sermayesi')!.assumptions[0].key;
    saveModuleAssumptions(MODULE, { [a]: '10' });
    saveModuleAssumptions('12-isletme-sermayesi', { [b]: '45' });
    resetModuleAssumptions(MODULE);
    expect(getModuleAssumptions(MODULE)).toEqual({});
    expect(getModuleAssumptions('12-isletme-sermayesi')[b].value).toBe('45');
  });

  it('U4. boş değer kaydı girdiyi siler (sessiz varsayılan üretmez)', () => {
    const key = moduleById(MODULE)!.assumptions[0].key;
    saveModuleAssumptions(MODULE, { [key]: '5' });
    expect(getModuleAssumptions(MODULE)[key].value).toBe('5');
    saveModuleAssumptions(MODULE, { [key]: '   ' });
    expect(getModuleAssumptions(MODULE)[key]).toBeUndefined();
  });

  it('U5. kanonik modül verisi ASLA mutasyona uğramaz', () => {
    const before = JSON.stringify(moduleById(MODULE)!.assumptions);
    saveModuleAssumptions(MODULE, Object.fromEntries(
      moduleById(MODULE)!.assumptions.map((a) => [a.key, '999']),
    ));
    expect(JSON.stringify(moduleById(MODULE)!.assumptions)).toBe(before);
    for (const a of moduleById(MODULE)!.assumptions) expect(a.value).toBeNull();
  });

  it('U6. kullanıcı girdisi türev çıktının blokesini KALDIRMAZ', () => {
    const before = derivedBlocked(moduleById(MODULE)!);
    expect(before.blocked).toBe(true);
    saveModuleAssumptions(MODULE, Object.fromEntries(
      moduleById(MODULE)!.assumptions.map((a) => [a.key, '123456']),
    ));
    const after = derivedBlocked(moduleById(MODULE)!);
    expect(after.blocked, 'ham metin girildi diye bloke kalkmamalı').toBe(true);
    expect(after.reasons).toEqual(before.reasons);
  });

  it('U7. varsayım deposu ayrı ad alanındadır ve v1/v2/v3 verisini bozmaz', () => {
    expect(ASSUMPTIONS_STORAGE_KEY).not.toBe('arsam.items.v1');
    expect(ASSUMPTIONS_STORAGE_KEY).not.toBe('arsam.decisions.v1');

    const store = window.localStorage;
    store.setItem('arsam.items.v1', JSON.stringify([{ id: 'x1', checked: true, answer: 'evet' }]));
    store.setItem('arsam.decisions.v1', JSON.stringify([{ id: 'd1', finalDecision: 'onay' }]));
    store.setItem('arsam.storageVersion', '1');
    const key = moduleById(MODULE)!.assumptions[0].key;
    saveModuleAssumptions(MODULE, { [key]: 'korunmalı' });

    const res = runStorageMigration(store);
    expect(res!.errors).toEqual([]);
    expect(Number(store.getItem('arsam.storageVersion'))).toBe(STORAGE_VERSION);
    // migration varsayımlara dokunmaz
    expect(getModuleAssumptions(MODULE)[key].value).toBe('korunmalı');
    // eski cevaplar da korunur
    expect(JSON.parse(store.getItem('arsam.items.v1')!)[0].answer).toBe('evet');
  });

  it('U12. okunamayan varsayım verisinin ÜZERİNE sonraki kayıt yazamaz', () => {
    // Varsayımlar kullanıcının elle girdiği tek veridir; kanonik kaynak gibi
    // yeniden üretilemez. Okunamayan bir yük sessizce boş duruma düşürülüp
    // sonraki kayıtla ezilirse, kurtarılabilir veri kalıcı olarak kaybolur.
    const raw = '{"12-isletme-sermayesi": {"dso": {"value": "45"';
    window.localStorage.setItem(ASSUMPTIONS_STORAGE_KEY, raw);

    const err = thrown(() => saveModuleAssumptions(MODULE, { herhangi: '99' }));
    expect(err, 'okunamayan yük üzerine kayıt sessizce başarılı olmamalı').toBeInstanceOf(Error);
    expect(
      window.localStorage.getItem(ASSUMPTIONS_STORAGE_KEY),
      'okunamayan ham bayt’lar birebir korunmalı',
    ).toBe(raw);
  });

  it('U13. geçerli ESKİ (legacy) yük okuma yüzünden yeniden yazılmaz', () => {
    // Girintili, alan sırası ters ama tamamen geçerli bir yük. Okurken
    // "normalize edip geri yazmak" gereksiz yazma = gereksiz kayıp riskidir.
    const raw =
      '{\n  "17-bilanco": {\n    "nakit": {\n      "enteredBy": "Finans",\n' +
      '      "updatedAt": "2026-01-02T03:04:05.000Z",\n      "value": "1.250.000"\n    }\n  }\n}';
    window.localStorage.setItem(ASSUMPTIONS_STORAGE_KEY, raw);

    expect(readAssumptions()['17-bilanco'].nakit.value).toBe('1.250.000');
    expect(getModuleAssumptions('17-bilanco').nakit.enteredBy).toBe('Finans');
    expect(
      window.localStorage.getItem(ASSUMPTIONS_STORAGE_KEY),
      'geçerli ham veri okuma yüzünden değişmemeli',
    ).toBe(raw);
  });
});

describe('Düzenlenebilir varsayım girdileri — arayüz', () => {
  it('U8. her varsayım için etiketli, başlangıçta boş bir form kontrolü vardır', async () => {
    const { container, unmount } = renderAt(`/finans/${MODULE}`);
    await within(container).findByRole('heading', { level: 1 });
    const m = moduleById(MODULE)!;
    for (const a of m.assumptions) {
      const input = within(container).getByLabelText(a.label) as HTMLInputElement;
      expect(input, `girdi yok: ${a.key}`).toBeTruthy();
      expect(input.value, `${a.key} başlangıçta boş olmalı`).toBe('');
    }
    unmount();
  });

  it('U9. kaydet/sıfırla akışı çalışır ve yeniden yüklemede kalıcıdır', async () => {
    const m = moduleById(MODULE)!;
    const first = m.assumptions[0];

    const r1 = renderAt(`/finans/${MODULE}`);
    await within(r1.container).findByRole('heading', { level: 1 });
    const input = within(r1.container).getByLabelText(first.label) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '42.000' } });
    fireEvent.click(within(r1.container).getByRole('button', { name: /Varsayımları kaydet/i }));
    expect(getModuleAssumptions(MODULE)[first.key].value).toBe('42.000');
    r1.unmount();
    cleanup();

    // "reload": bileşen sıfırdan monte edilir
    const r2 = renderAt(`/finans/${MODULE}`);
    await within(r2.container).findByRole('heading', { level: 1 });
    const reloaded = within(r2.container).getByLabelText(first.label) as HTMLInputElement;
    expect(reloaded.value, 'kaydedilen değer yeniden yüklemede kaybolmuş').toBe('42.000');

    fireEvent.click(within(r2.container).getByRole('button', { name: /Sıfırla/i }));
    expect(getModuleAssumptions(MODULE)).toEqual({});
    expect((within(r2.container).getByLabelText(first.label) as HTMLInputElement).value).toBe('');
    r2.unmount();
  });

  it('U10. kullanıcı girdisi görünür şekilde “KULLANICI VARSAYIMI / doğrulanmamış” etiketlenir', async () => {
    const m = moduleById(MODULE)!;
    saveModuleAssumptions(MODULE, { [m.assumptions[0].key]: '7' });

    const { container, unmount } = renderAt(`/finans/${MODULE}`);
    await within(container).findByRole('heading', { level: 1 });
    const text = container.textContent ?? '';
    expect(text).toMatch(/KULLANICI VARSAYIMI/i);
    expect(text).toMatch(/doğrulanmamış/i);
    // gerçekleşen/kanonik olarak sunulmaz
    expect(text).not.toMatch(/Gerçekleşen değer: 7/i);
    // bloke gerekçesi hâlâ görünür
    expect(text).toMatch(/bloke|Hazır Değil|Kaynak yok/i);
    unmount();
  });

  it('U11. kaynağı olan modüllerde de girdi kanonik veriyi ezmez', async () => {
    const { container, unmount } = renderAt('/finans/06-gelir-modelleri');
    await within(container).findByRole('heading', { level: 1 });
    const m = moduleById('06-gelir-modelleri')!;
    for (const a of m.assumptions) {
      const input = within(container).getByLabelText(a.label) as HTMLInputElement;
      expect(input.value).toBe('');
    }
    // kanonik kaynak satırları hâlâ tabloda
    expect(container.textContent).toMatch(/GELİR SENARYOSU/);
    unmount();
  });
});
