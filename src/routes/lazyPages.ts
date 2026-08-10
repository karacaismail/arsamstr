import { lazyPage, type PageLoader, type PreloadableLazy } from './lazyPage';
import { ENTERPRISE_ROUTES, FINANCE_MODULE_ROUTE, loadFinanceModulePage } from './enterprise';

/**
 * TÜM route'ların tek kayıt defteri — mevcut 10 sayfa dahil hepsi DİNAMİK
 * import ile yüklenir. App.tsx hiçbir özellik sayfasını statik import etmez;
 * böylece giriş paketi (ve ECharts) başlangıç yüklemesine girmez.
 *
 * Mevcut sayfalar adlandırılmış export kullandığı için `.then` ile `default`e
 * uyarlanır — sayfa dosyalarına dokunulmaz, davranış birebir korunur.
 */
export interface PageRoute {
  path: string;
  load: PageLoader;
  Component: PreloadableLazy;
}

const route = (path: string, load: PageLoader): PageRoute => ({
  path,
  load,
  Component: lazyPage(load),
});

/** Mevcut (baseline) 10 route — artık tembel yüklenir. */
export const LEGACY_PAGE_ROUTES: PageRoute[] = [
  route('/dashboard', () =>
    import('../features/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })),
  ),
  route('/timeline', () =>
    import('../features/timeline/TimelinePage').then((m) => ({ default: m.TimelinePage })),
  ),
  route('/patron/konusulacaklar', () =>
    import('../features/patron-discussions/PatronDiscussionsPage').then((m) => ({
      default: m.PatronDiscussionsPage,
    })),
  ),
  route('/patron/sorulacaklar', () =>
    import('../features/patron-questions/PatronQuestionsPage').then((m) => ({
      default: m.PatronQuestionsPage,
    })),
  ),
  route('/patron/ortak-kararlar', () =>
    import('../features/joint-decisions/JointDecisionsPage').then((m) => ({
      default: m.JointDecisionsPage,
    })),
  ),
  route('/yonetici-operasyonlari', () =>
    import('../features/manager-operations/ManagerOperationsPage').then((m) => ({
      default: m.ManagerOperationsPage,
    })),
  ),
  route('/sorumluluk-matrisi', () =>
    import('../features/responsibilities/ResponsibilitiesPage').then((m) => ({
      default: m.ResponsibilitiesPage,
    })),
  ),
  route('/finans-bordro', () =>
    import('../features/payroll-compliance/FinancePayrollPage').then((m) => ({
      default: m.FinancePayrollPage,
    })),
  ),
  route('/ik-calisma-duzeni', () =>
    import('../features/holidays-leave/IkWorkOrderPage').then((m) => ({
      default: m.IkWorkOrderPage,
    })),
  ),
  route('/tedarik-dis-kaynak', () =>
    import('../features/procurement/ProcurementPage').then((m) => ({
      default: m.ProcurementPage,
    })),
  ),
];

/** Kurumsal route'lar (zaten default export). */
export const ENTERPRISE_PAGE_ROUTES: PageRoute[] = ENTERPRISE_ROUTES.map((r) =>
  route(r.path, r.load),
);

/** Finans modülü detay route'u. */
export const FINANCE_MODULE_PAGE_ROUTE: PageRoute = route(
  FINANCE_MODULE_ROUTE,
  loadFinanceModulePage,
);

export const ALL_PAGE_ROUTES: PageRoute[] = [
  ...LEGACY_PAGE_ROUTES,
  ...ENTERPRISE_PAGE_ROUTES,
  FINANCE_MODULE_PAGE_ROUTE,
];

/**
 * Test ortamı yardımcısı: tüm route modüllerini önceden çözer, böylece
 * mevcut (senkron) testler Suspense fallback'ine düşmeden çalışır.
 * Üretim davranışını etkilemez.
 */
export async function preloadAllPages(): Promise<void> {
  await Promise.all(ALL_PAGE_ROUTES.map((r) => r.Component.preload()));
}
