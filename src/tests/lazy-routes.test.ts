import { describe, it, expect } from 'vitest';
// Kaynak dosyaları ham metin olarak okunur (Vite ?raw) — ek bağımlılık gerekmez.
import appSource from '../app/App.tsx?raw';
import routesSource from '../routes/enterprise.ts?raw';
import legacySource from '../routes/lazyPages.ts?raw';
import { readFileSync } from 'node:fs';
import { ALL_LAZY_LOADERS, ENTERPRISE_ROUTES, ENTERPRISE_GROUPS } from '../routes/enterprise';
import { ALL_PAGE_ROUTES, LEGACY_PAGE_ROUTES } from '../routes/lazyPages';
import { NAV } from '../routes/config';

// vitest kök dizini proje köküdür; CSS ham metin olarak okunur.
const css = readFileSync('src/styles.css', 'utf8');

describe('Route düzeyinde kod bölme (React.lazy / Suspense)', () => {
  it('L1. her kurumsal route bir dinamik import yükleyicisi tanımlar', () => {
    // 12 kurumsal sayfa + finans modülü detay route'u = 13 ayrı lazy chunk.
    // Alt sınır DEĞİL tam sayı ölçülür: her iki yönde de kayma (sessizce
    // düşen bir route ya da kayıt defterine sızan fazladan bir giriş) RED olur.
    expect(ENTERPRISE_ROUTES.length, 'kurumsal route sayısı tam olarak 12 olmalı').toBe(12);
    expect(ALL_LAZY_LOADERS.length, 'lazy chunk sayısı tam olarak 13 olmalı').toBe(13);

    /**
     * Kaynaktaki chunk yorumu sözleşmenin PARÇASIDIR. Sayılar değişip yorum
     * olduğu yerde kalırsa, kod doğru davranırken belge yanlış olur ve bir
     * sonraki okuyucu yanlış sayıya güvenir. Bu yüzden yorum kayması da RED'dir.
     */
    expect(
      routesSource,
      'enterprise.ts chunk yorumu eskimiş: hâlâ "10 kurumsal sayfa" yazıyor',
    ).not.toMatch(/10\s+kurumsal sayfa/);
    expect(
      routesSource,
      'enterprise.ts chunk yorumu eskimiş: hâlâ "11 kurumsal sayfa" yazıyor',
    ).not.toMatch(/11\s+kurumsal sayfa/);
    expect(
      routesSource,
      'enterprise.ts chunk yorumu eskimiş: hâlâ "= 12 ayrı chunk" yazıyor',
    ).not.toMatch(/=\s*12\s+ayrı chunk/);
    expect(
      routesSource,
      'enterprise.ts, 12 kurumsal sayfa + finans modülü detay sayfası = 13 ayrı chunk olduğunu belgelemiyor',
    ).toMatch(/12\s+kurumsal sayfa\s*\+\s*finans modülü detay sayfası\s*=\s*13\s+ayrı chunk/);

    for (const r of ENTERPRISE_ROUTES) {
      expect(typeof r.load, `${r.path} yükleyici yok`).toBe('function');
      expect(r.path.startsWith('/'), r.path).toBe(true);
      expect(r.label.length).toBeGreaterThan(2);
      expect(ENTERPRISE_GROUPS, `${r.path} grup tanımsız`).toContain(r.group);
    }
    // yükleyiciler benzersiz olmalı (aynı modül iki route'a bağlanmamalı)
    expect(new Set(ALL_LAZY_LOADERS.map((l) => l.id)).size).toBe(ALL_LAZY_LOADERS.length);
  });

  it('L2. her yükleyici gerçekten ayrı bir modülü çözer (default export)', async () => {
    const seen = new Set<unknown>();
    for (const r of ALL_LAZY_LOADERS) {
      const mod = await r.load();
      expect(mod, `${r.id} modül çözülmedi`).toBeTruthy();
      expect(typeof mod.default, `${r.id} default export yok`).toBe('function');
      expect(seen.has(mod.default), `${r.id} başka bir route ile aynı bileşeni yüklüyor`).toBe(false);
      seen.add(mod.default);
    }
    expect(seen.size).toBe(ALL_LAZY_LOADERS.length);
  });

  it('L3. kurumsal route’lar mevcut 10 route ile çakışmaz', () => {
    const existing = new Set(NAV.map((n) => n.path));
    for (const r of ENTERPRISE_ROUTES) {
      expect(existing.has(r.path), `çakışan route: ${r.path}`).toBe(false);
    }
  });

  it('L4. App gerçekten React.lazy + Suspense kullanır (statik import değil)', () => {
    const app = appSource;
    expect(app).toMatch(/\blazy\b/);
    expect(app).toMatch(/<Suspense/);

    const routes = routesSource;
    const dynamicImports = routes.match(/import\((['"])\.\.\/features\//g) ?? [];
    expect(dynamicImports.length, 'dinamik import sayısı yetersiz').toBeGreaterThanOrEqual(12);

    // App.tsx'te HİÇBİR özellik sayfası statik import edilmemeli (mevcut 10 dahil)
    const staticFeatureImports = app.match(/^import[^\n]*from\s+'\.\.\/features\//gm) ?? [];
    expect(staticFeatureImports, 'App.tsx statik özellik sayfası import ediyor').toEqual([]);
  });

  it('L9. MEVCUT 10 route da dinamik yüklenir (statik değil)', () => {
    const navPaths = NAV.map((n) => n.path).sort();
    const legacyPaths = LEGACY_PAGE_ROUTES.map((r) => r.path).sort();
    expect(legacyPaths, 'mevcut 10 route lazy kayıt defterinde eksik').toEqual(navPaths);
    for (const r of LEGACY_PAGE_ROUTES) {
      expect(typeof r.load, `${r.path} dinamik yükleyici yok`).toBe('function');
    }
    const dynamic = legacySource.match(/import\((['"])\.\.\/features\//g) ?? [];
    expect(dynamic.length, 'lazyPages.ts dinamik import sayısı yetersiz').toBeGreaterThanOrEqual(10);
    // statik özellik importu olmamalı
    expect(legacySource.match(/^import[^\n]*from\s+'\.\.\/features\//gm) ?? []).toEqual([]);
  });

  it('L14. enterprise.ts başlık yorumu mevcut 10 route hakkında DOĞRUYU söyler', () => {
    /**
     * Kaynak yorumu bir belgedir ve yanlış olduğunda koddan daha zararlıdır:
     * okuyan kişi ölçmeden ona güvenir. enterprise.ts "Mevcut 10 route eager
     * kalır" diyordu; L9 ise aynı 10 route'un lazyPages üzerinden DİNAMİK
     * yüklendiğini kanıtlıyor. İkisi aynı anda doğru olamaz — belge yanlıştı.
     */
    expect(
      routesSource,
      'enterprise.ts hâlâ "Mevcut 10 route eager kalır" diyor — L9 ile doğrudan çelişiyor',
    ).not.toMatch(/Mevcut 10 route eager kalır/);
    expect(
      routesSource,
      'enterprise.ts hâlâ mevcut route’ların eager kaldığını iddia ediyor',
    ).not.toMatch(/eager kal/i);

    // Doğru ifade yalnızca yanlışı silmek değildir: gerçek de yazılmalıdır.
    expect(
      routesSource,
      'enterprise.ts, mevcut 10 route’un lazyPages üzerinden yüklendiğini belgelemiyor',
    ).toMatch(/Mevcut 10 route[\s\S]{0,220}?lazyPages/);
    expect(
      routesSource,
      'enterprise.ts, mevcut 10 route’un TEMBEL yüklendiğini belgelemiyor',
    ).toMatch(/Mevcut 10 route[\s\S]{0,220}?tembel/i);

    // Belgelenen davranış çalışma zamanıyla uyumlu olmalı (yorum ↔ gerçek).
    for (const r of LEGACY_PAGE_ROUTES) {
      expect(typeof r.load, `${r.path} tembel yükleyici yok — yorum yine yanlış olurdu`).toBe(
        'function',
      );
    }
  });

  it('L10. tüm route kayıt defteri eksiksiz ve çakışmasız', () => {
    /**
     * 10 mevcut + 12 kurumsal + 1 finans modül detayı = 23.
     *
     * Alt sınır DEĞİL tam sayı ölçülür: ">= 22" bir route sessizce düşse de
     * yeşil kalırdı. Kayıt defteri her iki yönde de kaymamalıdır.
     */
    expect(ALL_PAGE_ROUTES.length, 'route kayıt defteri tam olarak 23 olmalı').toBe(23);
    expect(LEGACY_PAGE_ROUTES.length, 'mevcut route sayısı tam olarak 10 olmalı').toBe(10);
    const paths = ALL_PAGE_ROUTES.map((r) => r.path);
    expect(new Set(paths).size, 'çakışan route yolu').toBe(paths.length);
    for (const n of NAV) expect(paths, `NAV yolu kayıtlı değil: ${n.path}`).toContain(n.path);
    for (const e of ENTERPRISE_ROUTES) expect(paths, `kurumsal yol kayıtlı değil: ${e.path}`).toContain(e.path);
    for (const r of ALL_PAGE_ROUTES) {
      expect(typeof r.load, `${r.path} yükleyici yok`).toBe('function');
      expect(typeof r.Component, `${r.path} lazy bileşen yok`).toBe('object');
    }
  });

  it('L11. her route yükleyicisi ayrı bir modüle çözülür', async () => {
    const seen = new Set<unknown>();
    for (const r of ALL_PAGE_ROUTES) {
      const mod = await r.load();
      expect(typeof mod.default, `${r.path} default export yok`).toBe('function');
      expect(seen.has(mod.default), `${r.path} başka route ile aynı bileşen`).toBe(false);
      seen.add(mod.default);
    }
    expect(seen.size).toBe(ALL_PAGE_ROUTES.length);
  });

  it('L13. grafik motoru yalnız GRAFİK RENDER EDEN yollarda yüklenir', () => {
    const fin = readFileSync('src/features/finance/FinanceModulePage.tsx', 'utf8');
    // 14 finans modülünün çoğu grafik göstermez (12/13/14/17/20). Sayfa, grafik
    // bileşenini statik import ederse bu route'lar da ECharts'ı indirir.
    expect(fin, 'FinanceModulePage EChart’ı statik import ediyor').not.toMatch(
      /^import[^\n]*from\s+'[^']*components\/EChart'/m,
    );
    expect(fin, 'grafik bileşeni dinamik yüklenmiyor').toMatch(/import\((['"])\.\/ModuleChart/);
    expect(fin).toMatch(/<Suspense/);

    // Grafik gerçekten render eden sayfalar EChart’ı doğrudan kullanabilir.
    const timeline = readFileSync('src/features/timeline/TimelinePage.tsx', 'utf8');
    expect(timeline).toMatch(/components\/EChart/);
  });

  /**
   * NOT: Üretim paketine (dist/) ait ECharts başlangıç-yükleme doğrulaması
   * bilinçli olarak burada DEĞİL, ayrı ve açık `npm run verify:build`
   * komutundadır (scripts/verify-build.mjs). Birim test paketi derleme
   * çıktısına bağımlı olmamalıdır; temiz bir checkout'ta `dist/` yoktur.
   * Kaynak düzeyindeki değişmez (L13) burada korunur.
   */

  it('L5. finans modülleri tek bir alt-route üzerinden gezilebilir', () => {
    const fin = ENTERPRISE_ROUTES.find((r) => r.path === '/finans');
    expect(fin, '/finans route yok').toBeDefined();
    expect(fin!.childPaths, '/finans alt modül yolları yok').toBeDefined();
    expect(fin!.childPaths!.length).toBe(14);
    for (const p of fin!.childPaths!) expect(p).toMatch(/^\/finans\/\d{2}-/);
  });
});

describe('Responsive ve erişilebilirlik CSS sözleşmesi', () => {
  it('L6. tablolar sayfayı taşırmaz, kendi kabında kayar', () => {
    expect(css).toMatch(/\.tbl-wrap\s*\{[^}]*overflow-x:\s*auto/);
    // 320px için taşmayı engelleyen kurallar
    expect(css).toMatch(/max-width:\s*320px|max-width:\s*360px|max-width:\s*400px/);
    expect(css).toMatch(/min-width:\s*0/);
  });

  it('L7. kurumsal ızgaralar dar ekranda tek kolona düşer', () => {
    expect(css, 'auto-fit/minmax veya tek kolon kuralı yok').toMatch(
      /repeat\(auto-fit,\s*minmax\(|grid-template-columns:\s*1fr\b/,
    );
    expect(css).toMatch(/\.ent-/); // kurumsal bileşen sınıfları tanımlı
  });

  it('L8. görünür klavye odak durumu korunur', () => {
    expect(css).toMatch(/:focus-visible\s*\{[^}]*outline/);
  });
});
