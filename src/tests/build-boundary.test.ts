import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';

/**
 * Temiz checkout sözleşmesi:
 *  - `npm test` HİÇBİR üretim çıktısına (gitignore'lu `dist/`) bağımlı olmamalıdır;
 *    derleme yapılmamış bir checkout'ta da yeşil koşmalıdır.
 *  - Üretim paketine ait doğrulamalar ayrı, açık bir komutta yaşar (`npm run verify:build`).
 *  - index.html hiçbir ağ isteği doğurmamalıdır (örtük /favicon.ico dahil).
 */

// Tüm test kaynakları ham metin olarak (Vite ?raw) — ek bağımlılık yok.
const testSources = import.meta.glob('./*.test.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const SELF = 'build-boundary.test.ts';
const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
  scripts: Record<string, string>;
};
const indexHtml = readFileSync('index.html', 'utf8');

describe('Test paketi / üretim çıktısı sınırı', () => {
  it('B1. hiçbir birim testi üretim çıktısını (dist/) okumaz', () => {
    const offenders: string[] = [];
    for (const [file, src] of Object.entries(testSources)) {
      if (file.endsWith(SELF)) continue;
      if (/(?:readFileSync|existsSync|readdirSync|statSync)\s*\(\s*['"`][^'"`]*dist\//.test(src)) {
        offenders.push(file);
      }
      if (/['"`][^'"`]*dist\/index\.html['"`]/.test(src)) offenders.push(file);
    }
    expect(
      Array.from(new Set(offenders)),
      'birim testleri dist/ altındaki derleme çıktısına bağımlı — temiz checkout’ta kırılır',
    ).toEqual([]);
  });

  it('B2. üretim paketi doğrulaması ayrı ve açık bir komuttur', () => {
    expect(pkg.scripts['verify:build'], 'verify:build script tanımlı değil').toBeTruthy();
    const cmd = pkg.scripts['verify:build'];
    const scriptPath = /([\w./-]*scripts\/[\w.-]+)/.exec(cmd)?.[1];
    expect(scriptPath, `verify:build bir script dosyasına işaret etmiyor: ${cmd}`).toBeTruthy();
    expect(existsSync(scriptPath!), `doğrulayıcı script yok: ${scriptPath}`).toBe(true);
  });

  it('B3. ECharts başlangıç-yükleme değişmezi doğrulayıcıya taşınmıştır (silinmemiştir)', () => {
    const scriptPath = /([\w./-]*scripts\/[\w.-]+)/.exec(pkg.scripts['verify:build'] ?? '')?.[1];
    expect(scriptPath).toBeTruthy();
    const verifier = readFileSync(scriptPath!, 'utf8');
    // dist/index.html üzerinde ECharts kontrolü orada yapılmalı
    expect(verifier).toMatch(/dist\/index\.html/);
    expect(verifier).toMatch(/echarts/i);
    expect(verifier).toMatch(/modulepreload/i);
    // ECharts'ın ayrı chunk olarak hâlâ yayımlandığı da doğrulanmalı
    expect(verifier).toMatch(/dist\/assets/);
  });
});

describe('index.html ağ bağımsızlığı', () => {
  it('B4. gömülü (data:) favicon bildirilir — örtük /favicon.ico isteği doğmaz', () => {
    const icons = [...indexHtml.matchAll(/<link[^>]*rel=["'][^"']*icon[^"']*["'][^>]*>/gi)].map(
      (m) => m[0],
    );
    expect(
      icons.length,
      'favicon bildirimi yok — tarayıcı örtük /favicon.ico ister ve 404 alır',
    ).toBeGreaterThan(0);
    for (const link of icons) {
      const href = /href=["']([^"']+)["']/.exec(link)?.[1] ?? '';
      expect(href.length, `favicon href boş: ${link}`).toBeGreaterThan(0);
      expect(
        href.startsWith('data:'),
        `favicon gömülü değil, ağ/dosya kaynağına bağlı: ${href}`,
      ).toBe(true);
    }
  });

  it('B5. index.html hiçbir harici (http/https) kaynağa başvurmaz', () => {
    const external = [...indexHtml.matchAll(/(?:src|href)=["'](https?:\/\/[^"']+)["']/gi)].map(
      (m) => m[1],
    );
    expect(external, 'index.html harici ağ kaynağı içeriyor').toEqual([]);
  });
});
