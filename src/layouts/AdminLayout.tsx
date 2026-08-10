import { useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { NAV, GROUPS } from '../routes/config';
import { ENTERPRISE_GROUPS, ENTERPRISE_ROUTES } from '../routes/enterprise';
import { useItems, useDecisions } from '../services/store';
import { dashboardSummary } from '../services/selectors';
import { useRuntimeReadiness, type RuntimeBlockage } from '../services/runtimeReadiness';

/**
 * Ürün kapsam uyarısı — HER hazırlık durumunda birebir korunur.
 *
 * Bu metin bir pazarlama cümlesi değil, dürüstlük sınırıdır: localStorage
 * prototipi gerçek backend kimlik doğrulama, RBAC ve değiştirilemez sunucu
 * denetimi DEĞİLDİR ve arayüz bunu production hazırlığı gibi sunmaz.
 */
const PLANE_WARNING =
  'Bu bir frontend kontrol düzlemidir. Gerçek sunucu tarafı kimlik doğrulama, ' +
  'RBAC yetkilendirme ve değiştirilemez (immutable) denetim kaydı devreye alınana kadar ' +
  'buradaki onay, ödeme ve denetim akışları bir simülasyondur; hukuki veya mali ' +
  'kanıt değeri taşımaz. Proxy ve tahmin değerleri gerçekleşen veri değildir.';

/**
 * Koruma modu paneli.
 *
 * Kurallar (metin sözleşmesi):
 *  - Koşulsuz "hiçbir veri silinmedi / üzerine yazılmadı" garantisi VERİLMEZ;
 *    gözlemlenen geri alma sonucu ne ise o anlatılır (detay katmandan gelir).
 *  - Var olmayan bir yetenek (export/yedek paketi/"yakında") VAAT EDİLMEZ.
 *  - Yıkıcı ya da işe yaramaz adımlar (yenile/temizle/sıfırla) ÖNERİLMEZ.
 *  - Makine okunur sebep ve durulan adım görünür kalır — destek bunu ister.
 */
function RecoveryPanel({ blockages }: { blockages: RuntimeBlockage[] }) {
  return (
    <div className="recovery" role="alert">
      <h2 className="recovery-title">Koruma modu — düzenleme kapalı</h2>
      <p className="recovery-lead">
        Veri katmanı korumaya alındı; bu oturumda düzenleme kapalıdır. Aşağıda hangi katmanın
        neden durduğu ve gözlemlenen sonucun tam olarak ne olduğu yazıyor.
      </p>
      <ul className="recovery-list">
        {blockages.map((b) => (
          <li key={`${b.layer}:${b.reason}`} className="recovery-item">
            <b>{b.layerLabel}</b>
            <span className="recovery-code"> — Sebep: {b.reason}</span>
            {b.stage && <span className="recovery-code"> · durulan adım: {b.stage}</span>}
            {b.detail && <div className="recovery-detail">{b.detail}</div>}
          </li>
        ))}
      </ul>
      <p className="recovery-next">
        Tarayıcı profilinizi ve bu sekmenin verisini olduğu hâlde bırakın; durumu teknik
        sorumlunuza bildirin.
      </p>
    </div>
  );
}

/**
 * Gezinme rayının kimliği. Menü düğmesinin `aria-controls` değeri ile rayın
 * `id`'si AYNI sabitten gelir: ikisi elle yazılsaydı biri değiştiğinde diğeri
 * sessizce var olmayan bir kimliği işaret ederdi.
 */
const NAV_RAIL_ID = 'admin-nav-rail';

export function AdminLayout() {
  const [open, setOpen] = useState(false);
  /** Odak dönüşü için Menü düğmesi — iptal sonrası odak boşlukta kalmamalı. */
  const menuRef = useRef<HTMLButtonElement>(null);
  const loc = useLocation();
  const items = useItems();
  const decisions = useDecisions();
  const readiness = useRuntimeReadiness();
  const sum = dashboardSummary(items, decisions);
  const blocked = readiness.status !== 'ready';

  const counts: Record<string, { n: number; bad?: boolean }> = {
    '/dashboard': { n: sum.redComplianceRisks, bad: true },
    '/patron/sorulacaklar': { n: sum.waitingPatronAnswers },
    '/patron/ortak-kararlar': { n: sum.waitingJointDecisions },
    '/yonetici-operasyonlari': { n: sum.overdueManagerWork, bad: sum.overdueManagerWork > 0 },
  };

  const active =
    NAV.find((n) => loc.pathname.startsWith(n.path)) ??
    ENTERPRISE_ROUTES.find((r) => loc.pathname.startsWith(r.path));
  const activeGroup =
    NAV.find((n) => loc.pathname.startsWith(n.path))?.group ??
    ENTERPRISE_ROUTES.find((r) => loc.pathname.startsWith(r.path))?.group;

  /**
   * İPTAL (Escape / perde): çekmece kapanır VE odak Menü düğmesine döner.
   * Route seçimi bundan ayrıdır — orada odak yeni sayfaya aittir, geri
   * çalınmaz.
   */
  const cancelMenu = useCallback(() => {
    setOpen(false);
    menuRef.current?.focus();
  }, []);

  // Escape dinleyicisi YALNIZ çekmece açıkken bağlanır: kapalıyken sayfanın
  // Escape davranışına (diyalog, açılır panel) karışmaz.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelMenu();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, cancelMenu]);

  return (
    <div className="shell">
      {/*
        TEK gezinme rayı — kabuğun (`.shell`) TEK ızgara çocuğu.

        Daha önce iki `nav.sidebar` ve `.main` kabuğun ayrı ayrı doğrudan
        çocuklarıydı; kabuk ise yalnız iki sütun tanımlıyordu. Üçüncü çocuk
        ızgarada 2. satır 1. sütuna düşüyor, ana içerik ve sayfa başlığı ilk
        ekranın dışında kalıyordu. Dar ekranda da iki sidebar bağımsız olarak
        aynı noktada açılıp üst üste biniyordu.

        İki gezinme landmark'ı KORUNUR (birleştirilmez, etiketleri silinmez);
        artık bu tek kaydırılabilir rayın içinde alt alta akarlar.
      */}
      <div id={NAV_RAIL_ID} className={`nav-rail ${open ? 'open' : ''}`}>
        <nav className="sidebar" aria-label="Ana menü">
          <div className="brand">
            ARSAM<span className="dot">.</span>NET{' '}
            <span style={{ fontWeight: 400, fontSize: '.8rem' }}>Admin</span>
          </div>
          {GROUPS.map((g) => (
            <div key={g}>
              <div className="grp">{g}</div>
              {NAV.filter((n) => n.group === g).map((n) => (
                <NavLink
                  key={n.path}
                  to={n.path}
                  className={({ isActive }) => (isActive ? 'active' : '')}
                  onClick={() => setOpen(false)}
                >
                  {n.label}
                  {counts[n.path] && counts[n.path].n > 0 && (
                    <span className={`cnt ${counts[n.path].bad ? 'bad' : ''}`}>
                      {counts[n.path].n}
                    </span>
                  )}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        {/*
          Kurumsal kontrol düzlemi AYRI bir gezinme landmark'ıdır: mevcut 10
          route'un sayısı ve anlamı korunur, yeni modüller onların arasına
          karışmaz.
        */}
        <nav className="sidebar ent-sidebar" aria-label="Kurumsal Kontrol Düzlemi">
          <div className="brand ent-brand">Kurumsal Kontrol Düzlemi</div>
          {ENTERPRISE_GROUPS.map((g) => {
            const routes = ENTERPRISE_ROUTES.filter((r) => r.group === g);
            if (routes.length === 0) return null;
            return (
              <div key={g}>
                <div className="grp">{g}</div>
                {routes.map((r) => (
                  <NavLink
                    key={r.path}
                    to={r.path}
                    className={({ isActive }) => (isActive ? 'active' : '')}
                    onClick={() => setOpen(false)}
                  >
                    {r.label}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>
      </div>

      {/*
        Perde AKIŞ DIŞIDIR: kapalıyken `display:none`, açıkken `position:fixed`.
        Böylece kabuğun ızgarasında hiçbir durumda hücre tüketmez.
      */}
      <div className={`backdrop ${open ? 'show' : ''}`} onClick={cancelMenu} />

      <div className="main">
        <div className="topbar">
          <button
            ref={menuRef}
            className="menu"
            aria-label="Menü"
            aria-expanded={open}
            aria-controls={NAV_RAIL_ID}
            onClick={() => setOpen((o) => !o)}
          >
            ☰
          </button>
          <nav className="crumb" aria-label="Breadcrumb">
            <span>{activeGroup ?? 'Genel'}</span> / <b>{active?.label ?? 'Dashboard'}</b>
          </nav>
          <div className="spacer" />
          <span className="pill-user">Yönetici görünümü</span>
        </div>
        <main className="content">
          <p className="plane-banner">{PLANE_WARNING}</p>
          {blocked ? (
            <RecoveryPanel blockages={readiness.blockages} />
          ) : (
            <>
              <p className="data-status" role="status">
                Veri durumu: kalıcı katmanlar hazır; düzenleme açık.
              </p>
              <Outlet />
            </>
          )}
        </main>
      </div>
    </div>
  );
}
