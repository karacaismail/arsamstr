import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { App } from '../app/App';
import {
  ASSUMPTIONS_STORAGE_KEY,
  getModuleAssumptions,
  refreshAssumptions,
  saveModuleAssumptions,
} from '../services/assumptionStore';
import { moduleById } from '../data/financeModules';
import { derivedBlocked } from '../services/financeService';
import { ReadinessStatus } from '../domain/enterprise';

/**
 * Finans varsayımı arayüzü — P4A emniyet köprüsünün görünen yüzü.
 *
 * Üç sözleşme sınanır:
 *  1. Depolama kırıldığında form SESSİZ kalmaz: Türkçe `role=alert` gösterir ve
 *     "kaydedildi" izlenimi (zaman damgası/durum) ÜRETMEZ.
 *  2. `.ent-asm*` kontrolleri her İKİ eksende 44px dokunma hedefini karşılar ve
 *     bunu 320px'te taşmayı KIRPARAK yapmaz.
 *  3. 12 İşletme Sermayesi pilotunda kullanıcı varsayımı modülü hazır YAPMAZ;
 *     kanonik "kaynak yok" gerekçeleri birebir korunur.
 */

vi.mock('echarts', () => ({
  init: () => ({ setOption() {}, resize() {}, dispose() {}, on() {} }),
  graphic: { clipRectByRect: () => ({}) },
}));

/** Pilot modül: kanonik kaynağı olmayan 12 İşletme Sermayesi. */
const MODULE = '12-isletme-sermayesi';

function renderModule() {
  return render(
    <MemoryRouter initialEntries={[`/finans/${MODULE}`]}>
      <App />
    </MemoryRouter>,
  );
}

const norm = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

/** Kayıtlı varsayımların ham metin görünümü — model katmanının beklediği biçim. */
function getModuleAssumptionValues(moduleId: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(getModuleAssumptions(moduleId)).map(([k, v]) => [k, v.value]),
  );
}

/**
 * Tıklama sırasında kaçan hatayı yutar — iddia, kaçan hata değil ARAYÜZ
 * üzerinedir. React olay işleyicisindeki hatayı hem senkron yeniden fırlatır
 * hem de jsdom penceresine "uncaught" olarak bildirir; ikisi de burada
 * yakalanır, aksi hâlde koşum yanlış pozitif üretir.
 */
function clickSwallowing(el: Element): Error | null {
  let captured: Error | null = null;
  const onError = (event: ErrorEvent): void => {
    captured = captured ?? (event.error as Error | undefined) ?? new Error(event.message);
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener('error', onError, true);
  try {
    fireEvent.click(el);
  } catch (e) {
    captured = captured ?? (e as Error);
  } finally {
    window.removeEventListener('error', onError, true);
  }
  return captured;
}

beforeEach(() => {
  window.localStorage.removeItem(ASSUMPTIONS_STORAGE_KEY);
  window.localStorage.removeItem(`${ASSUMPTIONS_STORAGE_KEY}.quarantine`);
  refreshAssumptions();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.removeItem(ASSUMPTIONS_STORAGE_KEY);
  window.localStorage.removeItem(`${ASSUMPTIONS_STORAGE_KEY}.quarantine`);
  refreshAssumptions();
});

describe('Varsayım formu — depolama kırıldığında sessiz kalmaz', () => {
  it('FU1. kayıt başarısız olursa Türkçe role=alert görünür ve BAŞARI durumu gösterilmez', async () => {
    const m = moduleById(MODULE)!;
    const first = m.assumptions[0];

    const { container } = renderModule();
    await within(container).findByRole('heading', { level: 1 });

    const input = within(container).getByLabelText(first.label) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '45' } });

    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('kota doldu', 'QuotaExceededError');
    });
    clickSwallowing(within(container).getByRole('button', { name: /Varsayımları kaydet/i }));
    spy.mockRestore();

    const alerts = within(container).queryAllByRole('alert');
    expect(alerts.length, 'kayıt kırıldığında kullanıcıya role=alert ile bildirilmeli').toBeGreaterThan(
      0,
    );
    const alertText = norm(alerts.map((a) => a.textContent).join(' '));
    expect(alertText, 'uyarı Türkçe ve somut olmalı').toMatch(/kaydedil(e)?med|kaydedilemedi/i);
    expect(alertText, 'depolama kaynaklı olduğu söylenmeli').toMatch(/depo|tarayıcı|kayıt/i);

    // Sahte başarı yok: "son kayıt" zaman damgası ve kayıtlı sayacı yükselmemeli.
    const text = norm(container.textContent);
    expect(text, 'başarısız kayıttan sonra zaman damgası gösterilemez').not.toMatch(/son kayıt/i);
    expect(text, 'kayıtlı varsayım yokken "kayıtlı" sayısı verilemez').toMatch(
      /Kayıtlı kullanıcı varsayımı yok/i,
    );
    expect(getModuleAssumptions(MODULE), 'başarısız kayıt veriye işlememeli').toEqual({});
  });

  it('FU2. sıfırlama başarısız olursa da role=alert görünür, silinmiş gibi davranılmaz', async () => {
    const m = moduleById(MODULE)!;
    const first = m.assumptions[0];
    saveModuleAssumptions(MODULE, { [first.key]: '45' }, 'Finans');
    refreshAssumptions();

    const { container } = renderModule();
    await within(container).findByRole('heading', { level: 1 });

    const spy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('silme reddedildi', 'SecurityError');
    });
    clickSwallowing(within(container).getByRole('button', { name: /Sıfırla/i }));
    spy.mockRestore();

    const alerts = within(container).queryAllByRole('alert');
    expect(alerts.length, 'sıfırlama kırıldığında role=alert gösterilmeli').toBeGreaterThan(0);
    expect(norm(alerts.map((a) => a.textContent).join(' '))).toMatch(/silinemedi|sıfırlanamadı|kayıt/i);

    // Veri hâlâ duruyor; arayüz onu silinmiş gibi göstermemeli.
    expect(getModuleAssumptions(MODULE)[first.key]?.value, 'veri silinmemiş olmalı').toBe('45');
    const input = within(container).getByLabelText(first.label) as HTMLInputElement;
    expect(input.value, 'başarısız sıfırlama alanı boşaltmış gibi göstermemeli').toBe('45');
  });

  it('FU3. başarılı kayıt akışı aynen korunur (regresyon güvencesi)', async () => {
    const m = moduleById(MODULE)!;
    const first = m.assumptions[0];

    const { container } = renderModule();
    await within(container).findByRole('heading', { level: 1 });

    const input = within(container).getByLabelText(first.label) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '45' } });
    fireEvent.click(within(container).getByRole('button', { name: /Varsayımları kaydet/i }));

    expect(getModuleAssumptions(MODULE)[first.key].value).toBe('45');
    const text = norm(container.textContent);
    expect(text, 'başarılı kayıtta durum bildirilmeli').toMatch(/kullanıcı varsayımı kayıtlı/i);
    expect(
      within(container).queryAllByRole('alert').length,
      'başarılı kayıtta hata uyarısı görünmemeli',
    ).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Dokunma hedefi sözleşmesi — CSS metni üzerinden. jsdom düzen (layout) hesabı
// yapmadığı ve styles.css test ortamına yüklenmediği için gerçek kaynak dosya
// okunur; iddia edilen şey uygulanan kuralın KENDİSİDİR.
// ---------------------------------------------------------------------------

const CSS = readFileSync('src/styles.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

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
    const re = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'g');
    let m = re.exec(body);
    while (m !== null) {
      const px = /^(\d+(?:\.\d+)?)px$/.exec(m[1].trim());
      value = px ? Number(px[1]) : null;
      m = re.exec(body);
    }
  }
  return value;
}

const BASE_SCOPE = CSS;
const NARROW_SCOPE = mediaBody(CSS, '@media(max-width:400px)');

describe('Varsayım kontrolleri — 44x44 dokunma hedefi, 320px taşması KIRPILMADAN', () => {
  it('FU4. .ent-asminput her iki eksende de yeterli dokunma hedefi sunar', () => {
    const bodies = bodiesFor(BASE_SCOPE, '.ent-asminput');
    expect(bodies.length, '.ent-asminput kuralı bulunamadı').toBeGreaterThan(0);

    const minHeight = pxValue(bodies, 'min-height');
    expect(minHeight, '.ent-asminput min-height bildirmeli').not.toBeNull();
    expect(minHeight!, '.ent-asminput 44px dokunma hedefini karşılamalı').toBeGreaterThanOrEqual(44);

    // Genişlik kabı doldurur; dar ekranda daraltılabilir kalması gerekir.
    expect(bodies.join(';'), '.ent-asminput kabını doldurmalı').toMatch(/width\s*:\s*100%/);
  });

  it('FU5. .ent-asmactions düğmeleri 44x44 sözleşmesini korur', () => {
    const bodies = bodiesFor(BASE_SCOPE, '.ent-asmactions .btn');
    expect(bodies.length, '.ent-asmactions .btn kuralı bulunamadı').toBeGreaterThan(0);
    expect(pxValue(bodies, 'min-width')!, 'düğme yatay eksende 44px olmalı').toBeGreaterThanOrEqual(
      44,
    );
    expect(pxValue(bodies, 'min-height')!, 'düğme dikey eksende 44px olmalı').toBeGreaterThanOrEqual(
      44,
    );
  });

  it('FU6. dokunma hedefi 320px’te taşmayı KIRPARAK sağlanmaz', () => {
    // 320px görünümde kontrol kabına sığmalı: dar blokta dayatılan min-width
    // içerik kutusunu taşıracak kadar büyük olamaz.
    const narrowInput = bodiesFor(NARROW_SCOPE, '.ent-asminput');
    const narrowMinWidth = pxValue(narrowInput, 'min-width');
    if (narrowMinWidth !== null) {
      expect(
        narrowMinWidth,
        'dar ekranda dayatılan min-width 320px içerik kutusunu taşırmamalı',
      ).toBeLessThanOrEqual(200);
    }

    // Taşma kırpılarak gizlenemez: varsayım kontrolleri kırpma kuralı almamalı.
    for (const selector of ['.ent-asminput', '.ent-asmactions', '.ent-asmform', '.ent-asmactions .btn']) {
      const bodies = [...bodiesFor(BASE_SCOPE, selector), ...bodiesFor(NARROW_SCOPE, selector)];
      expect(
        bodies.join(';'),
        `${selector} taşmayı kırparak gizlememeli (overflow:hidden)`,
      ).not.toMatch(/overflow(-x|-y)?\s*:\s*hidden/);
    }

    // Geniş içerik kendi kabında KAYAR — kırpılmaz.
    expect(
      bodiesFor(BASE_SCOPE, '.tbl-wrap').join(';'),
      'geniş tablo kendi kabında yatay kaymalı',
    ).toMatch(/overflow-x\s*:\s*auto/);
    // Dar ekranda eylemler tek sütuna iner ve düğmeler tam genişlik olur.
    expect(bodiesFor(NARROW_SCOPE, '.ent-asmactions').join(';')).toMatch(/flex-direction\s*:\s*column/);
  });

  it('FU7. sözleşme GERÇEK kontrollere uygulanır (sınıflar render ediliyor)', async () => {
    const { container } = renderModule();
    await within(container).findByRole('heading', { level: 1 });

    const inputs = container.querySelectorAll('input.ent-asminput');
    expect(inputs.length, 'varsayım girdileri .ent-asminput sınıfını taşımalı').toBe(
      moduleById(MODULE)!.assumptions.length,
    );
    const actionButtons = container.querySelectorAll('.ent-asmactions .btn');
    expect(actionButtons.length, 'kaydet/sıfırla düğmeleri .ent-asmactions içinde olmalı').toBe(2);
  });
});

describe('12 İşletme Sermayesi pilotu — KANONİK hazırlık açılmaz, kullanıcı modeli hesaplanır', () => {
  /**
   * FU8 (düzeltilmiş sözleşme).
   *
   * ÖNCEKİ HÂL kusuru donduruyordu: modülün TÜM varsayım anahtarlarına aynı ham
   * metin ("123456") yazılıp hiçbir türev çıktı üretilmediği iddia ediliyordu. Bu,
   * orijinal gereksinimin 14. satırıyla (14 finans modülünün tamamı tablolar, KPI
   * göstergeleri ve grafiklerle gelmeli) doğrudan çelişiyordu: girdi alan ama
   * hiçbir şey hesaplamayan bir modül kullanılabilir bir model değildir.
   *
   * DÜZELTME test ZAYIFLATMASI DEĞİLDİR — iddia GÜÇLENDİRİLMİŞTİR. Korunan
   * dürüstlük değişmezi aynen sürüyor (kanonik hazırlık, kaynak eşlemesi ve
   * KAYNAK türevinin blokesi birebir korunur), üzerine iki yeni zorunluluk
   * eklenmiştir: geçerli girdi GERÇEK bir hesaplanmış çıktı üretmeli ve bu çıktı
   * "Kullanıcı varsayımı" olarak etiketlenip asla kanonik/gerçekleşen/yasal
   * sayılmamalıdır. Etki alanı dışı ham metin ise kapalı devre reddedilmelidir.
   */
  it('FU8. kanonik hazırlık/kaynak türevi korunur; geçerli varsayım ise gerçek model üretir', async () => {
    const m = moduleById(MODULE)!;
    expect(m.readiness, 'pilot modül hazır olmayan modül olmalı').toBe(ReadinessStatus.UNREADY);
    expect(m.sourceMapping, 'pilot modülün kanonik kaynağı yok').toEqual([]);

    const before = derivedBlocked(m);
    expect(before.blocked).toBe(true);

    // (1) KORUNAN DEĞİŞMEZ: ham/etki alanı dışı metin hiçbir şeyi açmaz.
    saveModuleAssumptions(
      MODULE,
      Object.fromEntries(m.assumptions.map((a) => [a.key, '123456'])),
      'Kullanıcı (panel)',
    );

    const after = derivedBlocked(moduleById(MODULE)!);
    expect(after.blocked, 'ham metin girildi diye KAYNAK blokesi kalkmamalı').toBe(true);
    expect(after.reasons, 'kanonik gerekçeler birebir korunmalı').toEqual(before.reasons);
    expect(moduleById(MODULE)!.readiness, 'kanonik hazırlık durumu değişmemeli').toBe(
      ReadinessStatus.UNREADY,
    );
    for (const a of moduleById(MODULE)!.assumptions) {
      expect(a.value, `${a.key} kanonik değeri boş kalmalı`).toBeNull();
    }

    const { computeModuleModel } = await import('../domain/financeModels');

    // "123456" dönem gün sayısı için etki alanı DIŞIDIR → kapalı devre reddedilir.
    const absurd = computeModuleModel(MODULE, getModuleAssumptionValues(MODULE));
    expect(absurd.ok, 'etki alanı dışı ham metin hesaplanmış çıktı üretmemeli').toBe(false);

    // (2) YENİ ZORUNLULUK: geçerli girdi GERÇEK hesaplanmış çıktı üretir.
    saveModuleAssumptions(
      MODULE,
      {
        dio: '30',
        dso: '45',
        dpo: '60',
        deferred_revenue: '100000',
        annual_revenue_base: '3650000',
        annual_cogs_base: '1825000',
        period_days: '365',
      },
      'Kullanıcı (panel)',
    );
    const valid = computeModuleModel(MODULE, getModuleAssumptionValues(MODULE));
    expect(valid.ok, 'geçerli varsayımlarla model hesaplanmalı').toBe(true);
    if (!valid.ok) return;

    const ccc = valid.model.metrics.find((k) => k.key === 'ccc');
    const wcr = valid.model.metrics.find((k) => k.key === 'workingCapitalRequirement');
    expect(ccc?.value, 'nakit dönüşüm döngüsü = 30 + 45 − 60').toBe(15);
    expect(wcr?.value, 'işletme sermayesi ihtiyacı').toBe(200_000);

    // (3) DÜRÜSTLÜK: çıktı kullanıcı varsayımıdır; kanonik/gerçekleşen değildir.
    //
    // Denetim İDDİA yüzeyinde yapılır (etiketler ve hücreler), açıklama notunda
    // değil: not bilinçli olarak "…gerçekleşen veri DEĞİLDİR" gibi REDDEDİCİ
    // cümleler taşır ve bunları yasaklamak dürüstlüğü cezalandırmak olurdu.
    // Türkçe İ/ı katlaması JS'in `i` bayrağıyla doğru çalışmadığı için elle düzeltilir.
    const trLower = (s: string): string => s.replace(/İ/g, 'i').replace(/I/g, 'ı').toLowerCase();
    expect(valid.model.provenance).toBe('USER_ASSUMPTION');
    expect(trLower(valid.model.provenanceLabel)).toMatch(/kullanıcı varsayımı/);
    const claims = [
      valid.model.provenanceLabel,
      ...valid.model.metrics.map((k) => k.label),
      ...valid.model.rows.flatMap((r) => [r.label, ...r.cells.map((c) => String(c.value))]),
    ].join(' | ');
    expect(trLower(claims), 'model çıktısı kanonik/yasal gerçek iddia edemez').not.toMatch(
      /kanonik kaynak|yasal gerçek|denetlenmiş|gerçekleşen veri/,
    );
    expect(trLower(valid.model.formulaNote), 'not kanonik olmadığını söylemeli').toMatch(
      /varsayım|değildir/,
    );

    // KAYNAK türevi hâlâ ve her koşulda blokedir.
    expect(derivedBlocked(moduleById(MODULE)!).reasons, 'kaynak gerekçeleri değişmemeli').toEqual(
      before.reasons,
    );
  });

  it('FU9. pilot sayfada bloke gerekçesi ve KULLANICI VARSAYIMI etiketi birlikte görünür', async () => {
    const m = moduleById(MODULE)!;
    saveModuleAssumptions(MODULE, { [m.assumptions[0].key]: '45' }, 'Kullanıcı (panel)');
    refreshAssumptions();

    const { container } = renderModule();
    await within(container).findByRole('heading', { level: 1 });
    const text = norm(container.textContent);

    expect(text, 'kullanıcı varsayımı açıkça etiketlenmeli').toMatch(/KULLANICI VARSAYIMI/i);
    expect(text).toMatch(/doğrulanmamış/i);
    expect(text, 'kanonik kaynağın olmadığı hâlâ söylenmeli').toMatch(
      /kanonik kaynağı bulunmuyor|Kaynak yok|bloke|Hazır Değil/i,
    );
    expect(text, 'girilen değer gerçekleşen veri gibi sunulmamalı').not.toMatch(
      /Gerçekleşen değer: 45/i,
    );
  });
});
