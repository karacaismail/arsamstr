import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

export type PageLoader = () => Promise<{ default: ComponentType<unknown> }>;

export type PreloadableLazy = LazyExoticComponent<ComponentType<unknown>> & {
  /** Modülü indirir ve React.lazy payload'ını çözer → sonraki render senkron olur. */
  preload: () => Promise<void>;
};

/**
 * React.lazy sarmalayıcısı + `preload()`.
 *
 * Neden gerekli: React.lazy ilk render'da payload'ı "Pending" yapıp promise
 * fırlatır; modül önceden indirilmiş olsa bile ilk render Suspense'e düşer.
 * `preload()` modülü indirdikten sonra payload'ı bir kez çözerek bileşeni
 * senkron render edilebilir hâle getirir.
 *
 * Bu YALNIZCA test ortamında (setup.ts) çağrılır; üretimde route'lar normal
 * şekilde Suspense ile tembel yüklenir ve davranış değişmez.
 */
export function lazyPage(load: PageLoader): PreloadableLazy {
  const C = lazy(load) as PreloadableLazy;

  C.preload = async () => {
    await load();
    const internal = C as unknown as {
      _init?: (payload: unknown) => unknown;
      _payload?: unknown;
    };
    if (typeof internal._init !== 'function' || internal._payload === undefined) return;
    try {
      internal._init(internal._payload);
    } catch (thrown) {
      // İlk çağrı promise fırlatır; çözülmesini bekleyip tekrar dene.
      if (thrown && typeof (thrown as PromiseLike<unknown>).then === 'function') {
        try {
          await thrown;
        } catch {
          return;
        }
        try {
          internal._init(internal._payload);
        } catch {
          /* çözülemedi — Suspense fallback devreye girer, davranış bozulmaz */
        }
      }
    }
  };

  return C;
}
