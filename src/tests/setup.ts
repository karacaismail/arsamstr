import '@testing-library/jest-dom';
import { declareTestRuntimeReady } from '../services/runtimeReadiness';

/**
 * Testler App/AdminLayout/store'u DOĞRUDAN import eder; üretimdeki başlangıç
 * akışı (bootstrapAndLoad) burada koşmaz. Hazırlık bu yüzden AÇIKÇA bildirilir —
 * örtük yazma yetkisi yoktur ve tohum izni gerçek bir cevaba dayanır.
 *
 * Kendi başlangıç sırasını kuran dosyalar (`vi.resetModules()` ile taze modül
 * alanlar) bundan etkilenmez: taze `runtimeReadiness` örneği yine
 * `uninitialized` başlar.
 */
declareTestRuntimeReady();

/**
 * Route'lar üretimde React.lazy ile yüklenir. Mevcut (senkron sorgu kullanan)
 * testler Suspense fallback'ine düşmesin diye tüm route modülleri bir kez
 * çözülür. Üretim davranışı değişmez.
 *
 * Bu ÇÖZÜM `beforeAll` içinde yapılır, kurulum dosyasının gövdesinde DEĞİL:
 * gövdede yapılsaydı sayfa modülleri (ve onların `echarts` bağımlılığı) test
 * dosyasının `vi.mock` kayıtlarından ÖNCE modül kaydına girer ve taklit hiç
 * uygulanmazdı.
 */
beforeAll(async () => {
  const { preloadAllPages } = await import('../routes/lazyPages');
  await preloadAllPages();
});

// jsdom lacks canvas/layout; stub what ECharts touches so charts don't throw in tests
if (!('ResizeObserver' in globalThis)) {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
