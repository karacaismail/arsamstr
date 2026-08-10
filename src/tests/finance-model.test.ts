import { describe, it, expect } from 'vitest';
import {
  FINANCE_MODULES,
  FINANCE_MODULE_IDS,
  moduleById,
} from '../data/financeModules';
import {
  derivedBlocked,
  moduleRows,
  readinessLabel,
} from '../services/financeService';
import { ReadinessStatus } from '../domain/enterprise';
import { financeSource } from '../data/finance/source';
import { runModelChecks, CHECK_CATEGORIES, CheckStatus } from '../services/modelCheckService';
import { panelData } from '../data/panel';

describe('Finans kontrol düzlemi — modül kapsamı ve kaynak eşlemesi', () => {
  it('F1. 14 zorunlu finans modülünün tamamı tanımlı', () => {
    expect(FINANCE_MODULE_IDS).toEqual([
      '03-takvim',
      '06-gelir-modelleri',
      '09-personel-plani',
      '10-opex',
      '11-capex-amortisman',
      '12-isletme-sermayesi',
      '13-vergiler',
      '14-finansman',
      '15-gelir-tablosu',
      '16-nakit-akisi',
      '17-bilanco',
      '18-runway',
      '19-kpi-dashboard',
      '20-butce-gerceklesen',
    ]);
    expect(FINANCE_MODULES.length).toBe(14);
    for (const id of FINANCE_MODULE_IDS) expect(moduleById(id), id).toBeDefined();
  });

  it('F2. her modül sahip, kaynak, gözden geçirme ve hazırlık durumu taşır', () => {
    for (const m of FINANCE_MODULES) {
      expect(m.title.length, m.id).toBeGreaterThan(2);
      expect(m.owner.length, `${m.id} sahip`).toBeGreaterThan(0);
      expect(m.reviewDate, `${m.id} review`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Object.values(ReadinessStatus), `${m.id} hazırlık`).toContain(m.readiness);
      expect(readinessLabel(m.readiness).length).toBeGreaterThan(2);
    }
  });

  it('F3. kanonik kaynağı olan modüller doğru sayfaya eşlenir', () => {
    const expected: Record<string, RegExp> = {
      '06-gelir-modelleri': /GELİR SENARYOSU/,
      '09-personel-plani': /İK PLANI/,
      '10-opex': /OPEX/,
      '11-capex-amortisman': /CAPEX/,
      '15-gelir-tablosu': /KÂR ZARAR/,
      '16-nakit-akisi': /NAKİT AKIŞI/,
      '19-kpi-dashboard': /DASHBOARD/,
    };
    for (const [id, re] of Object.entries(expected)) {
      const m = moduleById(id)!;
      expect(m.sourceMapping.join(' '), `${id} kaynak eşlemesi`).toMatch(re);
      expect(m.readiness, `${id} kaynağı var ama hazır değil işaretli`).not.toBe(ReadinessStatus.UNREADY);
    }
    // 13 Vergiler bu listede YOKTUR: kullanıcı sözleşmesine göre kanonik kaynağı yoktur.
    expect(Object.keys(expected)).not.toContain('13-vergiler');
    // DİJİTAL PAZARLAMA da kanonik kaynak olarak kullanılmalı
    expect(FINANCE_MODULES.some((m) => m.sourceMapping.join(' ').includes('DİJİTAL PAZARLAMA'))).toBe(true);
  });

  it('F4. kanonik kaynağı olmayan modüller hazır değil + eksik alan listesi taşır', () => {
    const NO_SOURCE = ['12-isletme-sermayesi', '17-bilanco', '13-vergiler', '14-finansman', '20-butce-gerceklesen'];
    for (const id of NO_SOURCE) {
      const m = moduleById(id)!;
      expect(m.readiness, `${id} hazır işaretlenmiş`).toBe(ReadinessStatus.UNREADY);
      expect(m.missingFields.length, `${id} eksik alan listesi boş`).toBeGreaterThan(0);
      expect(m.assumptions.length, `${id} varsayım/girdi şeması yok`).toBeGreaterThan(0);
      for (const a of m.assumptions) {
        expect(a.value, `${id}/${a.key} uydurma değer içeriyor`).toBeNull();
        expect(a.unit.length).toBeGreaterThan(0);
      }
      // kanonik kaynağı olmayan hiçbir modül sourceMapping iddia edemez
      expect(m.sourceMapping, `${id} kanonik kaynak iddia ediyor`).toEqual([]);
      expect(m.chartAvailable, `${id} kaynaksız grafik üretiyor`).toBe(false);
    }
  });

  it('F4b. vergi modülünün KANONİK kaynağı yoktur; oran hücreleri yalnız referanstır', () => {
    const tax = moduleById('13-vergiler')!;
    // Kullanıcı sözleşmesi: 13 Vergiler için kanonik kaynak YOKTUR.
    expect(tax.sourceMapping, 'PARAMETRELER kanonik vergi kaynağı sayılamaz').toEqual([]);
    expect(tax.readiness).toBe(ReadinessStatus.UNREADY);
    expect(tax.valueNature).toBe('NONE');
    expect(tax.chartAvailable).toBe(false);

    // Oranlar yalnızca ayrı, "referans model parametresi — doğrulanmamış" bölümünde
    expect(tax.referenceParameters.length, 'referans parametre bölümü yok').toBeGreaterThan(0);
    const refText = tax.referenceParameters.join(' ');
    expect(refText).toMatch(/PARAMETRELER/);
    expect(tax.referenceNote, 'referans bölümü uyarısı yok').toBeTruthy();
    // NOT: JS /i bayrağı Türkçe I/ı ve İ/i eşlemesi yapmaz; her iki yazım kabul edilir.
    expect(tax.referenceNote!).toMatch(/do[ğg]rulanmam[ıiIİ][şs]/i);
    expect(tax.referenceNote!).toMatch(/kanonik[^.]*de[ğg][ıiIİ]l/i);

    // Hiçbir modül PARAMETRELER'i kanonik vergi kaynağı olarak göstermemeli
    for (const m of FINANCE_MODULES) {
      if (m.id === '13-vergiler') continue;
      expect(
        m.sourceMapping.some((s) => /Kurumlar Vergisi|KDV/.test(s)),
        `${m.id} vergi oranını kanonik kaynak sayıyor`,
      ).toBe(false);
    }

    // Vergi hesabı/matrahı üretilmez
    for (const a of tax.assumptions) expect(a.value).toBeNull();
    expect(derivedBlocked(tax).blocked).toBe(true);
  });

  it('F4c. referans parametre satırları kanonik kaynak satırından ayrı gruplanır', () => {
    const tax = moduleById('13-vergiler')!;
    const rows = moduleRows(tax);
    // Yalnız PARAMETRELER'deki oran parametresi satırları (eksik alan satırları değil)
    const rateRows = rows.filter((r) => /^(Kurumlar Vergisi|KDV)$/.test(r.label.trim()));
    expect(rateRows.length, 'oran satırları görünmüyor').toBe(2);
    for (const r of rateRows) {
      const group = r.group ?? '';
      expect(group, `oran satırı kanonik gibi sunulmuş: ${r.label}`).toMatch(/Referans/i);
      expect(group, `oran satırı doğrulanmamış etiketi taşımıyor: ${r.label}`).toMatch(
        /do[ğg]rulanmam[ıiIİ][şs]|kanonik kaynak de[ğg][ıiIİ]l/i,
      );
      // oran satırı hiçbir eksik-alan grubuna karışmamalı
      expect(group).not.toMatch(/Eksik alan/i);
    }
    // Eksik alan satırları ayrı grupta kalır
    const missingRows = rows.filter((r) => (r.group ?? '').match(/Eksik alan/i));
    expect(missingRows.length).toBeGreaterThan(0);
    for (const r of missingRows) {
      expect(r.group ?? '').not.toMatch(/Referans/i);
    }
  });

  it('F5. girdi hazır değilken türev çıktı bloke edilir ve gerekçe gösterilir', () => {
    const balance = derivedBlocked(moduleById('17-bilanco')!);
    expect(balance.blocked).toBe(true);
    expect(balance.reasons.length).toBeGreaterThan(0);

    const runway = derivedBlocked(moduleById('18-runway')!);
    expect(runway.blocked).toBe(true);
    expect(runway.reasons.join(' ')).toMatch(/nakit|proxy|#REF|bloke|hazır/i);

    // takvim gibi tam kaynaklı modül bloke olmamalı
    expect(derivedBlocked(moduleById('03-takvim')!).blocked).toBe(false);
  });

  it('F6. her modülün anlamlı satır üretebildiği (boş sayfa olmadığı) doğrulanır', () => {
    for (const m of FINANCE_MODULES) {
      const rows = moduleRows(m);
      expect(rows.length, `${m.id} satır üretmiyor`).toBeGreaterThan(0);
    }
  });
});

describe('Kaynak veri kalitesi ve provenance', () => {
  it('F7. kanonik kaynak 78 ay + 21 tablo + 1019 kayıt bilgisini taşır', () => {
    expect(financeSource.calendar.months.length).toBe(78);
    expect(financeSource.calendar.months[0].ym).toBe('2026-07');
    expect(financeSource.calendar.months[77].ym).toBe('2032-12');
    expect(financeSource.meta.tables).toBe(21);
    expect(financeSource.meta.records).toBe(1019);
    expect(financeSource.meta.workbookSheets).toBe(19);
  });

  it('F8. aylık K/Z ve nakit satırlarındaki kırık formüller kanıt olarak korunur', () => {
    const pnlBroken = financeSource.pnl.rows.filter((r) => r.errorCount > 0);
    expect(pnlBroken.length, 'K/Z kırık satır yok — kaynak hatası gizlenmiş olabilir').toBeGreaterThan(0);
    expect(pnlBroken.some((r) => Object.keys(r.errors).some((e) => e.startsWith('#')))).toBe(true);

    const cashBroken = financeSource.cash.rows.filter((r) => r.errorCount > 0);
    expect(cashBroken.length).toBeGreaterThan(0);
    const allCashErrs = cashBroken.flatMap((r) => Object.keys(r.errors));
    expect(allCashErrs).toContain('#REF!');

    // NET KÂR / ZARAR satırı bozuk olmalı (kaynak gerçeği)
    const net = financeSource.pnl.rows.find((r) => /NET KÂR \/ ZARAR/.test(r.label));
    expect(net).toBeDefined();
    expect(net!.errorCount).toBeGreaterThan(0);
  });

  it('F9. netProxy / cashProxy asla gerçekleşen (actual) olarak etiketlenmez', () => {
    const proxyModules = FINANCE_MODULES.filter((m) => m.usesProxy);
    expect(proxyModules.length).toBeGreaterThan(0);
    for (const m of proxyModules) {
      expect(m.proxyNote, `${m.id} proxy notu yok`).toBeTruthy();
      expect(m.proxyNote!.toLowerCase()).toMatch(/proxy|vekil/);
      expect(m.readiness, `${m.id} proxy ile HAZIR sayılmış`).not.toBe(ReadinessStatus.READY);
    }
    // panelData proxy anahtarları hâlâ proxy adıyla duruyor
    expect(panelData.monthly.netProxy.length).toBe(78);
    expect(panelData.monthly.cashProxy.length).toBe(78);
  });

  it('F10. yıllık değerler kaynak-model çıktısı (forecast) olarak sınıflanır', () => {
    for (const m of FINANCE_MODULES) {
      expect(['SOURCE_MODEL_OUTPUT', 'FORECAST', 'PROXY', 'NONE', 'ACTUAL'], `${m.id}`).toContain(m.valueNature);
      // kaynağın gerçekleşen olduğunu kanıtlamadan ACTUAL kullanılamaz
      if (m.valueNature === 'ACTUAL') {
        expect(m.actualEvidenceRef, `${m.id} ACTUAL ama kanıt yok`).toBeTruthy();
      }
    }
    expect(FINANCE_MODULES.some((m) => m.valueNature === 'SOURCE_MODEL_OUTPUT')).toBe(true);
    // Bütçe/Gerçekleşen modülünde gerçekleşen veri yoktur
    expect(moduleById('20-butce-gerceklesen')!.valueNature).not.toBe('ACTUAL');
  });

  it('F11. eski/gizli DASHBOARD ile DASHBOARD v2 ayrıştırılır', () => {
    expect(financeSource.dashboardLegacy.hidden).toBe(true);
    const legacyBroken = financeSource.dashboardLegacy.rows.some((r) => r.errorCount > 0);
    const v2Iferror = financeSource.dashboardV2.rows.some((r) => r.usesIferror);
    expect(legacyBroken || v2Iferror, 'DASHBOARD ayrımı için kanıt yok').toBe(true);
  });
});

describe('Model kontrolleri', () => {
  it('F12. tüm zorunlu kontrol kategorileri kapsanır', () => {
    const checks = runModelChecks();
    expect(checks.length).toBeGreaterThanOrEqual(CHECK_CATEGORIES.length);
    for (const c of CHECK_CATEGORIES) {
      expect(checks.some((x) => x.category === c), `kontrol kategorisi eksik: ${c}`).toBe(true);
    }
    for (const c of checks) {
      expect(Object.values(CheckStatus), `${c.id} durum`).toContain(c.status);
      expect(c.detail.length, `${c.id} detay`).toBeGreaterThan(10);
      expect(c.sourceRefs.length, `${c.id} kaynak referansı`).toBeGreaterThan(0);
      expect(c.owner.length).toBeGreaterThan(0);
    }
  });

  it('F13. eksik kaynak sahte PASS’a zorlanmaz', () => {
    const checks = runModelChecks();
    const blockedOrWarn = checks.filter(
      (c) => c.status === CheckStatus.WARN || c.status === CheckStatus.BLOCKED,
    );
    expect(blockedOrWarn.length, 'her kontrol PASS — eksik kaynak gizleniyor').toBeGreaterThan(0);

    const formula = checks.find((c) => c.category === 'FORMULA_ERROR')!;
    expect(formula.status).not.toBe(CheckStatus.PASS);

    const threeStatement = checks.find((c) => c.category === 'THREE_STATEMENT_RUNWAY')!;
    expect(threeStatement.status).toBe(CheckStatus.BLOCKED);
  });
});
