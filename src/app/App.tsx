import { Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { AdminLayout } from '../layouts/AdminLayout';
import { ALL_PAGE_ROUTES } from '../routes/lazyPages';

/**
 * Uygulama route ağacı.
 *
 * HİÇBİR özellik sayfası burada statik import edilmez. Mevcut 10 sayfa da,
 * 11 kurumsal sayfa da, finans modülü detay sayfası da React.lazy ile tembel
 * (lazy) yüklenir; kayıt defteri `routes/lazyPages.ts` dosyasındadır. Böylece
 * giriş paketi küçük kalır ve ECharts yalnızca grafik render eden yollarda
 * indirilir.
 */
function PageFallback() {
  return (
    <div className="page-loading" aria-live="polite">
      Sayfa yükleniyor…
    </div>
  );
}

export function App() {
  return (
    <Routes>
      <Route element={<AdminLayout />}>
        {ALL_PAGE_ROUTES.map(({ path, Component }) => (
          <Route
            key={path}
            path={path}
            element={
              <Suspense fallback={<PageFallback />}>
                <Component />
              </Suspense>
            }
          />
        ))}
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Route>
    </Routes>
  );
}
