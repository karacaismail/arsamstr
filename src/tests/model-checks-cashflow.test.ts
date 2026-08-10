import { describe, it, expect } from 'vitest';
import {
  CHECK_CATEGORIES,
  CHECK_CATEGORY_LABELS,
  CheckStatus,
  runModelChecks,
  type ModelCheck,
} from '../services/modelCheckService';
import { FINANCE_MODULES, moduleById } from '../data/financeModules';
import { ReadinessStatus } from '../domain/enterprise';
import { financeSource } from '../data/finance/source';

/**
 * Frozen gereksinim (FAZ D — "Model checks"): bilanço eşitliği, NEGATİF NAKİT,
 * kırık formül/veri ve SENARYO YAYILIMI kontrolleri.
 *
 * Bilanço eşitliği (üç tablo tie-out) ve kırık formül kontrolleri zaten vardır.
 * Bu dosya kalan iki değişmezi zorlar ve ikisinde de ASIL sözleşme dürüstlüktür:
 * kaynak okunamıyorken "sorun yok" demek, sessiz bir yanlış güvendir.
 */

const byId = (id: string): ModelCheck | undefined => runModelChecks().find((c) => c.id === id);

/** Kaynağın kapanış nakdi satırı — kanonik ham veriden okunur. */
const closingCashRow = financeSource.cash.rows.find((r) =>
  /DÖNEM SONU NAKİT/i.test(r.label ?? ''),
);

describe('Model kontrolleri — negatif nakit', () => {
  it('MC1. negatif nakit kontrolü yayımlanmış bir kategori ve kontroldür', () => {
    expect(CHECK_CATEGORIES, 'NEGATIVE_CASH kategorisi yayımlanmamış').toContain('NEGATIVE_CASH');
    expect(
      (CHECK_CATEGORY_LABELS as Record<string, string>).NEGATIVE_CASH ?? '',
      'kategorinin Türkçe adı yok',
    ).toMatch(/nakit/i);

    const check = byId('chk_negative_cash');
    expect(check, 'chk_negative_cash kontrolü yok — negatif nakit hiç incelenmiyor').toBeTruthy();
    expect(check!.category).toBe('NEGATIVE_CASH');
    expect(check!.sourceRefs.length, 'kontrol kaynak göstermiyor').toBeGreaterThan(0);
    expect(check!.remediation.length, 'düzeltme adımı yok').toBeGreaterThan(10);
  });

  it('MC2. kapanış nakdi okunamıyorken kontrol PASS veremez — fail-closed', () => {
    // Ön koşul: kanonik kapanış nakdi satırı gerçekten bozuk (#REF! vb.).
    expect(closingCashRow, 'kaynakta DÖNEM SONU NAKİT satırı yok').toBeTruthy();
    const unreadable = (closingCashRow!.monthly ?? []).filter((v) => typeof v === 'string').length;
    expect(unreadable, 'senaryo ön koşulu: kapanış nakdi bozuk olmalı').toBeGreaterThan(0);

    const check = byId('chk_negative_cash')!;
    expect(
      check.status,
      'kapanış nakdi okunamazken "negatif nakit yok" denemez — sessiz yanlış güven',
    ).not.toBe(CheckStatus.PASS);
    expect(check.detail, 'okunamayan ay sayısı raporlanmalı').toMatch(new RegExp(`${unreadable}`));
    expect(check.detail, 'kontrolün tamamlanamadığı açıkça söylenmeli').toMatch(
      /okunamıyor|tamamlanamıyor|hesaplanamıyor/i,
    );
  });

  it('MC3. okunabilir satırlardaki gerçek negatif aylar sessizce yutulmaz', () => {
    // Kaynakta okunabilir ve NEGATİF değer taşıyan en az bir nakit satırı var.
    const negativeRows = financeSource.cash.rows.filter((r) =>
      (r.monthly ?? []).some((v) => typeof v === 'number' && v < 0),
    );
    expect(
      negativeRows.length,
      'senaryo ön koşulu: kaynakta negatif değerli nakit satırı bulunmalı',
    ).toBeGreaterThan(0);

    const check = byId('chk_negative_cash')!;
    for (const row of negativeRows) {
      expect(
        check.detail,
        `negatif değer taşıyan "${row.label}" satırı raporlanmıyor`,
      ).toContain(row.label as string);
    }
  });
});

describe('Model kontrolleri — senaryo yayılımı', () => {
  it('MC4. senaryo yayılımı yayımlanmış bir kategori ve kontroldür', () => {
    expect(CHECK_CATEGORIES, 'SCENARIO_PROPAGATION kategorisi yayımlanmamış').toContain(
      'SCENARIO_PROPAGATION',
    );
    expect(
      (CHECK_CATEGORY_LABELS as Record<string, string>).SCENARIO_PROPAGATION ?? '',
      'kategorinin Türkçe adı yok',
    ).toMatch(/senaryo/i);

    const check = byId('chk_scenario_propagation');
    expect(check, 'chk_scenario_propagation kontrolü yok').toBeTruthy();
    expect(check!.category).toBe('SCENARIO_PROPAGATION');
  });

  it('MC5. bağımlılık grafiği gerçek modüllere işaret eder (kopuk bağ yok)', () => {
    const ids = new Set(FINANCE_MODULES.map((m) => m.id));
    const dangling: string[] = [];
    for (const m of FINANCE_MODULES) {
      for (const dep of m.dependsOn) {
        if (!ids.has(dep) && moduleById(dep) === undefined) dangling.push(`${m.id}→${dep}`);
      }
    }
    const check = byId('chk_scenario_propagation')!;
    if (dangling.length > 0) {
      expect(check.status, 'kopuk bağımlılık varken kontrol PASS veremez').not.toBe(
        CheckStatus.PASS,
      );
      for (const d of dangling) expect(check.detail).toContain(d.split('→')[1]);
    }
  });

  it('MC6. yukarı akış bozukken aşağı akış modülü HAZIR ilan edilemez', () => {
    /**
     * Senaryo yayılımının gözlemlenebilir değişmezi: bir parametre/girdi modülü
     * okunamıyorsa, ondan türeyen modül "hazır" olamaz. Aksi hâlde senaryo
     * değişikliği aşağı akışa yansımadan panel yeşil görünür.
     */
    const upstreamBroken = (id: string): boolean => {
      const m = moduleById(id);
      return m ? m.readiness === ReadinessStatus.UNREADY || m.readiness === ReadinessStatus.BLOCKED : false;
    };

    const violations: string[] = [];
    for (const m of FINANCE_MODULES) {
      if (m.readiness !== ReadinessStatus.READY) continue;
      for (const dep of m.dependsOn) {
        if (upstreamBroken(dep)) violations.push(`${m.id}←${dep}`);
      }
    }

    const check = byId('chk_scenario_propagation')!;
    expect(
      check.detail,
      'kontrol incelenen bağımlılık sayısını raporlamıyor',
    ).toMatch(/\d+/);

    if (violations.length > 0) {
      expect(
        check.status,
        `yayılım ihlali varken PASS verilemez: ${violations.join(', ')}`,
      ).not.toBe(CheckStatus.PASS);
    } else {
      // İhlal yoksa kontrol bunu KANITLA söylemeli; sessiz PASS yeterli değildir.
      expect(check.detail, 'ihlal yokken de gerekçe gösterilmeli').toMatch(
        /yayıl|bağımlılık|propagasyon/i,
      );
    }
  });

  it('MC7. kullanıcı varsayımı senaryo yayılımını AÇMAZ (kanonik hazırlık değişmez)', () => {
    // Ham metin girmek türev çıktının blokesini kaldırmaz; bu kontrol de bunu
    // gizlememelidir. Kanonik modül hazırlıkları statik ve doğrulanabilir kalır.
    const blockedByDesign = FINANCE_MODULES.filter(
      (m) => m.readiness === ReadinessStatus.UNREADY && m.sourceMapping.length === 0,
    );
    expect(
      blockedByDesign.length,
      'senaryo ön koşulu: kanonik kaynağı olmayan modül bulunmalı',
    ).toBeGreaterThan(0);

    const check = byId('chk_scenario_propagation')!;
    expect(check.remediation.length, 'düzeltme adımı yok').toBeGreaterThan(10);
    expect(
      check.detail,
      'kaynağı olmayan modüllerin yayılıma girmediği söylenmeli',
    ).toMatch(/kaynak/i);
  });
});
