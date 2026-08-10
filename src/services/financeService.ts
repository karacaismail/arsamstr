import {
  FINANCE_MODULES,
  moduleById,
  type FinanceModule,
} from '../data/financeModules';
import { READINESS_LABELS, ReadinessStatus } from '../domain/enterprise';
import {
  financeSource,
  isFormulaError,
  type SourceRow,
  type SourceValue,
} from '../data/finance/source';
import { panelData } from '../data/panel';

export function readinessLabel(r: ReadinessStatus): string {
  return READINESS_LABELS[r];
}

export function readinessClass(r: ReadinessStatus): string {
  switch (r) {
    case ReadinessStatus.READY:
      return 'g';
    case ReadinessStatus.PARTIAL:
      return 'y';
    case ReadinessStatus.BLOCKED:
      return 'b';
    default:
      return 's';
  }
}

/**
 * Kanonik OLMAYAN referans parametre grubu etiketi. Bu grubun altındaki satırlar
 * hiçbir koşulda kanonik kaynak veya hukuki/mali gerçek sayılmaz.
 */
export const REFERENCE_GROUP =
  'Referans model parametresi — doğrulanmamış, kanonik kaynak değil';

/**
 * KANONİK KAYNAK türevinin kilidi: modül hazır değilse veya bağımlı olduğu
 * modüllerden biri hazır değilse, kaynak türevi üretilmez ve GEREKÇE gösterilir.
 *
 * ÖNEMLİ — KAPSAM: Bu fonksiyon kullanıcı varsayımlarını (assumptionStore)
 * BİLEREK okumaz ve okumamalıdır. Bir alana değer girilmesi modülün KANONİK
 * hazırlık durumunu değiştirmez, kaynak eşlemesini yaratmaz ve kaynak türevinin
 * kilidini AÇMAZ. Bu değişmez korunmaktadır.
 *
 * Bunun kullanıcı girdisinin hiçbir şey hesaplayamayacağı anlamına GELMEDİĞİNE
 * dikkat edin: kullanıcının kendi varsayımlarından türeyen model AYRI bir
 * katmanda yaşar (bkz. `domain/financeModels.ts`) ve çıktısı her yerde
 * "Kullanıcı varsayımı" olarak etiketlenir. İki yüzey bilinçli olarak ayrıdır —
 * biri kanonik kaynağın hazır olup olmadığını, diğeri kullanıcının varsayımıyla
 * ne hesaplandığını söyler. Karıştırılmaları, varsayımın kaynak gibi görünmesi
 * demek olurdu.
 */
export function derivedBlocked(m: FinanceModule): { blocked: boolean; reasons: string[] } {
  const reasons: string[] = [];

  if (m.readiness === ReadinessStatus.UNREADY) {
    reasons.push(
      m.sourceMapping.length === 0
        ? 'Bu modülün kanonik kaynağı bulunmuyor — türev çıktı üretilmez.'
        : 'Modül girdi hazırlığı tamamlanmadı.',
    );
  }
  if (m.readiness === ReadinessStatus.BLOCKED) {
    reasons.push('Kaynak veri kalitesi nedeniyle bloke: ' + (m.dataQualityNotes[0] ?? 'kırık formül'));
  }
  if (m.usesProxy) {
    reasons.push('Yalnız proxy değer mevcut — gerçekleşen olarak kullanılamaz.');
  }
  for (const dep of m.dependsOn) {
    const d = moduleById(dep);
    if (!d) continue;
    if (d.readiness === ReadinessStatus.UNREADY || d.readiness === ReadinessStatus.BLOCKED) {
      reasons.push(`Bağımlı modül hazır değil: ${d.code} ${d.title} (${READINESS_LABELS[d.readiness]}).`);
    }
  }
  if (m.missingFields.length > 0 && m.readiness !== ReadinessStatus.READY) {
    reasons.push(`Eksik alanlar: ${m.missingFields.join(', ')}.`);
  }

  return { blocked: reasons.length > 0, reasons };
}

// ---------------------------------------------------------------------------
// Modül tabloları — her modül anlamlı satır üretir (boş sayfa yasak).
// ---------------------------------------------------------------------------

export interface ModuleRow {
  key: string;
  label: string;
  group: string | null;
  /** Gösterilecek değerler (sayı, kaynak hata metni veya null). */
  values: Array<{ label: string; value: SourceValue }>;
  /** Bu satır bir kaynak hata hücresi içeriyor mu. */
  hasError: boolean;
  note: string | null;
}

const yearCols = (r: SourceRow): Array<{ label: string; value: SourceValue }> =>
  Object.entries(r.yearly).map(([y, b]) => ({
    label: y,
    value: b.errors > 0 && b.numeric === 0 ? `#HATA (${b.errors} hücre)` : b.sum,
  }));

const fromSourceRows = (rows: SourceRow[], prefix: string): ModuleRow[] =>
  rows
    .filter((r) => r.label && r.label.trim().length > 0)
    .map((r, i) => ({
      key: `${prefix}_${i}`,
      label: r.label,
      group: r.section,
      values: yearCols(r),
      hasError: r.errorCount > 0,
      note:
        r.errorCount > 0
          ? `${r.errorCount}/${r.cellCount} hücre kaynakta hatalı (${Object.keys(r.errors).join(', ')})`
          : null,
    }));

/**
 * Kaynağı olmayan modüller için eksik alan satırları.
 * Düzenlenebilir girdiler burada DEĞİL, ayrı bir form bileşeninde sunulur
 * (bkz. features/finance/AssumptionsForm) — böylece kanonik veri tablosu
 * ile kullanıcı girdisi hiçbir zaman aynı sütunda karışmaz.
 */
const fromMissing = (m: FinanceModule): ModuleRow[] =>
  m.missingFields.map((f, i) => ({
    key: `miss_${i}`,
    label: f,
    group: 'Eksik alan (kaynak yok)',
    values: [{ label: 'Durum', value: 'Girdi bekleniyor' as SourceValue }],
    hasError: false,
    note: 'Kanonik kaynakta bulunmadığı için değer üretilmemiştir.',
  }));

export function moduleRows(m: FinanceModule): ModuleRow[] {
  switch (m.id) {
    case '03-takvim':
      return financeSource.calendar.quarters.map((q, i) => ({
        key: `q_${i}`,
        label: q.key,
        group: String(q.year),
        values: [
          { label: 'Ay sayısı', value: q.months.length },
          { label: 'İlk ay', value: q.months[0] },
          { label: 'Son ay', value: q.months[q.months.length - 1] },
        ],
        hasError: false,
        note: null,
      }));
    case '06-gelir-modelleri':
      return fromSourceRows(financeSource.revenue.rows, 'rev');
    case '09-personel-plani': {
      const byLevel = Object.entries(financeSource.personnel.byLevel).map(([level, n], i) => ({
        key: `lvl_${i}`,
        label: level,
        group: 'Kademe dağılımı (İK PLANI)',
        values: [{ label: 'Rol sayısı', value: n }],
        hasError: false,
        note: null,
      }));
      const opexPeople = fromSourceRows(
        financeSource.opex.rows.filter((r) => r.section === 'İK PERSONEL GİDERLERİ'),
        'ikopex',
      );
      return [...byLevel, ...opexPeople, ...fromMissing(m)];
    }
    case '10-opex':
      return fromSourceRows(financeSource.opex.rows, 'opex');
    case '11-capex-amortisman': {
      const capex = financeSource.capex.rows.map((r, i) => ({
        key: `cx_${i}`,
        label: r.label,
        group: r.section ?? 'CAPEX',
        values: [
          { label: 'Tutar (₺)', value: r.amount },
          { label: 'Dönem', value: r.period },
          { label: 'Kategori', value: r.category },
        ],
        hasError: isFormulaError(r.amount),
        note: r.note == null ? null : String(r.note),
      }));
      return [...capex, ...fromMissing(m)];
    }
    case '13-vergiler': {
      // Oran hücreleri KANONİK KAYNAK DEĞİLDİR — ayrı, açıkça etiketli grup.
      const rates = financeSource.parameters
        .filter((p) => /Kurumlar Vergisi|KDV/.test(p.name))
        .map((p, i) => ({
          key: `tax_${i}`,
          label: p.name,
          group: REFERENCE_GROUP,
          values: [
            { label: 'Değer', value: p.value },
            { label: 'Birim', value: p.unit },
          ],
          hasError: false,
          note:
            'Referans model parametresi — doğrulanmamış, kanonik vergi kaynağı değildir. ' +
            'Mali müşavir teyidi olmadan kullanılamaz.',
        }));
      const taxRow = financeSource.pnl.rows
        .filter((r) => /Kurumlar Vergisi/.test(r.label))
        .map((r, i) => ({
          key: `taxrow_${i}`,
          label: r.label,
          group: `${REFERENCE_GROUP} · kaynak K/Z satırı (bozuk)`,
          values: yearCols(r),
          hasError: true,
          note: `${r.errorCount}/${r.cellCount} hücre ${Object.keys(r.errors).join(', ')}`,
        }));
      return [...rates, ...taxRow, ...fromMissing(m)];
    }
    case '14-finansman': {
      const capital = financeSource.parameters
        .filter((p) => /Başlangıç Sermayesi/.test(p.name))
        .map((p, i) => ({
          key: `fin_${i}`,
          label: p.name,
          group: 'Kaynak model parametresi',
          values: [
            { label: 'Değer', value: p.value },
            { label: 'Birim', value: p.unit },
          ],
          hasError: false,
          note: 'Fiilî ödeme kanıtı panelde yoktur.',
        }));
      return [...capital, ...fromMissing(m)];
    }
    case '15-gelir-tablosu':
      return fromSourceRows(financeSource.pnl.rows, 'pnl');
    case '16-nakit-akisi':
      return fromSourceRows(financeSource.cash.rows, 'cash');
    case '18-runway': {
      const burn = financeSource.cash.rows
        .filter((r) => /Burn Rate|DÖNEM SONU NAKİT/.test(r.label))
        .map((r, i) => ({
          key: `rw_${i}`,
          label: r.label,
          group: 'Kaynak nakit satırı (bozuk)',
          values: yearCols(r),
          hasError: true,
          note: `${r.errorCount}/${r.cellCount} hücre ${Object.keys(r.errors).join(', ')}`,
        }));
      const proxy: ModuleRow = {
        key: 'rw_proxy',
        label: 'cashProxy — dönem sonu nakit (PROXY)',
        group: 'Proxy (gerçekleşen DEĞİL)',
        values: financeSource.calendar.years.map((y) => {
          const idx = financeSource.calendar.months
            .map((mm, i2) => ({ mm, i2 }))
            .filter(({ mm }) => mm.year === y)
            .map(({ i2 }) => i2);
          const last = idx[idx.length - 1];
          return { label: String(y), value: panelData.monthly.cashProxy[last] ?? null };
        }),
        hasError: false,
        note: 'PROXY: 40 M₺ + kümülatif netProxy. Gerçekleşen nakit değildir.',
      };
      return [...burn, proxy, ...fromMissing(m)];
    }
    case '19-kpi-dashboard': {
      const v2 = financeSource.dashboardV2.rows.map((r, i) => ({
        key: `v2_${i}`,
        label: `DASHBOARD v2 · ${String(r.year)}`,
        group: 'DASHBOARD v2 (IFERROR sarmalı)',
        values: [
          { label: 'Gelir', value: r.revenue },
          { label: 'Bordro', value: r.payroll },
          { label: 'Toplam Gider', value: r.totalExpense },
          { label: 'Net', value: r.net },
          { label: 'Kadro', value: r.headcount },
          { label: 'Nakit Sonu', value: r.cashEnd },
        ],
        hasError: [r.revenue, r.net, r.cashEnd].some(isFormulaError),
        note: r.usesIferror ? 'IFERROR ile sarmalanmıştır — alttaki hatayı gizler.' : null,
      }));
      const legacy = financeSource.dashboardLegacy.rows.map((r, i) => ({
        key: `old_${i}`,
        label: `DASHBOARD (gizli/eski) · ${String(r.year)}`,
        group: 'Eski/gizli DASHBOARD — güvenilir değil',
        values: [
          { label: 'Gelir', value: r.revenue },
          { label: 'Gider', value: r.expense },
          { label: 'Net', value: r.net },
          { label: 'Kadro', value: r.headcount },
          { label: 'Nakit Sonu', value: r.cashEnd },
        ],
        hasError: r.errorCount > 0,
        note: r.errorCount > 0 ? `${r.errorCount} hücre kaynakta hatalı.` : 'Gizli sayfa — referans amaçlı.',
      }));
      return [...v2, ...legacy, ...fromMissing(m)];
    }
    default:
      // 12, 17, 20 — kanonik kaynağı olmayan modüller
      return fromMissing(m);
  }
}

/** Modülün kaynak sayfa referansı etiketi. */
export function sourceLabel(m: FinanceModule): string {
  return m.sourceMapping.length === 0
    ? 'Kanonik kaynak yok — girdi bekleniyor'
    : m.sourceMapping.join(' · ');
}

/** Ürün genelinde finans hazırlık özeti. */
export function financeReadinessSummary(): Record<ReadinessStatus, number> {
  const out = {
    READY: 0,
    PARTIAL: 0,
    UNREADY: 0,
    BLOCKED: 0,
  } as Record<ReadinessStatus, number>;
  for (const m of FINANCE_MODULES) out[m.readiness] += 1;
  return out;
}
