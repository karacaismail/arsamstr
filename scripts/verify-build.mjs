#!/usr/bin/env node
/**
 * Üretim paketi doğrulayıcısı — `npm run verify:build`
 *
 * Birim testleri (npm test) kasıtlı olarak derleme çıktısına bağımlı DEĞİLDİR;
 * temiz bir checkout'ta `dist/` bulunmayabilir. Üretim paketine özgü
 * değişmezler bu ayrı, açık komutta doğrulanır:
 *
 *   1. Giriş HTML'i ECharts chunk'ını YÜKLEMEZ ve modulepreload ETMEZ
 *      (route düzeyinde kod bölme gerçekten çalışıyor mu).
 *   2. ECharts yine de ayrı bir chunk olarak yayımlanmıştır (tembel yüklenir).
 *   3. Giriş HTML'i hiçbir harici (http/https) kaynağa başvurmaz ve gömülü
 *      (data:) favicon bildirir — örtük /favicon.ico 404'ü doğmaz.
 *   4. Başlangıç JS yükü raporlanır.
 *
 * Kullanım: npm run build && npm run verify:build
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';

const INDEX = 'dist/index.html';
const ASSETS = 'dist/assets';

const failures = [];
const notes = [];

function check(ok, message) {
  if (!ok) failures.push(message);
}

if (!existsSync(INDEX)) {
  console.error(
    `HATA: ${INDEX} bulunamadı.\n` +
      'Bu doğrulayıcı üretim derlemesi gerektirir. Önce `npm run build` çalıştırın.',
  );
  process.exit(2);
}

const html = readFileSync(INDEX, 'utf8');
const assets = existsSync(ASSETS) ? readdirSync(ASSETS) : [];

// ---- 1. ECharts başlangıç yüklemesine girmemeli --------------------------
check(
  !/echarts[^"']*\.js/.test(html),
  'index.html ECharts chunk’ını başlangıçta yüklüyor (route düzeyinde bölme bozulmuş).',
);
const preloads = html.match(/rel="modulepreload"[^>]*href="[^"]+"/g) ?? [];
for (const p of preloads) {
  check(!/echarts/i.test(p), `Başlangıçta ağır chunk modulepreload ediliyor: ${p}`);
}
notes.push(`modulepreload sayısı: ${preloads.length}`);

// ---- 2. ECharts ayrı bir chunk olarak yayımlanmış olmalı ------------------
const echartsChunks = assets.filter((f) => /^echarts-.*\.js$/.test(f));
check(
  echartsChunks.length > 0,
  'dist/assets altında ayrı bir ECharts chunk’ı yok — tembel yükleme yayımlanmamış.',
);

// ---- 3. Harici kaynak yok + gömülü favicon -------------------------------
const external = [...html.matchAll(/(?:src|href)=["'](https?:\/\/[^"']+)["']/gi)].map((m) => m[1]);
check(external.length === 0, `index.html harici ağ kaynağı içeriyor: ${external.join(', ')}`);

const icons = [...html.matchAll(/<link[^>]*rel=["'][^"']*icon[^"']*["'][^>]*>/gi)].map((m) => m[0]);
check(
  icons.length > 0,
  'Üretim index.html’inde favicon bildirimi yok — tarayıcı örtük /favicon.ico ister ve 404 alır.',
);
for (const link of icons) {
  const href = /href=["']([^"']+)["']/.exec(link)?.[1] ?? '';
  check(href.startsWith('data:'), `Favicon gömülü değil (ağ/dosya kaynağı): ${href}`);
}

// ---- 4. Başlangıç JS yükü raporu -----------------------------------------
const entryFiles = [...html.matchAll(/\.\/assets\/([^"']+\.js)/g)].map((m) => m[1]);
let initialBytes = 0;
const breakdown = [];
for (const f of entryFiles) {
  const p = `${ASSETS}/${f}`;
  if (!existsSync(p)) {
    failures.push(`index.html var olmayan bir chunk’a işaret ediyor: ${f}`);
    continue;
  }
  const size = statSync(p).size;
  initialBytes += size;
  breakdown.push(`  ${f} — ${(size / 1024).toFixed(2)} kB`);
}
check(entryFiles.length > 0, 'index.html hiçbir JS chunk’ı yüklemiyor.');

// ---- Rapor ----------------------------------------------------------------
console.log('Üretim paketi doğrulaması');
console.log('─'.repeat(52));
console.log(`Toplam yayımlanan JS chunk: ${assets.filter((f) => f.endsWith('.js')).length}`);
console.log(`ECharts chunk: ${echartsChunks.join(', ') || '(yok)'}`);
console.log('Başlangıçta yüklenen JS:');
for (const line of breakdown) console.log(line);
console.log(`  TOPLAM: ${(initialBytes / 1024).toFixed(2)} kB`);
for (const n of notes) console.log(n);
console.log(`ECharts başlangıç yüklemesinde: ${/echarts/.test(html) ? 'EVET' : 'hayır'}`);
console.log(`Gömülü favicon: ${icons.length > 0 ? 'evet' : 'HAYIR'}`);
console.log('─'.repeat(52));

if (failures.length > 0) {
  console.error(`BAŞARISIZ — ${failures.length} ihlal:`);
  for (const f of failures) console.error(`  • ${f}`);
  process.exit(1);
}
console.log('GEÇTİ — tüm üretim paketi değişmezleri sağlandı.');
