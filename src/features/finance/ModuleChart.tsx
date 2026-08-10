import { useMemo } from 'react';
import { EChart } from '../../components/EChart';
import { financeSource, type SourceRow } from '../../data/finance/source';
import { panelData } from '../../data/panel';

/**
 * Finans modülü grafiği — AYRI bir modül olarak tutulur ve FinanceModulePage
 * tarafından DİNAMİK import edilir. Böylece ECharts yalnızca gerçekten grafik
 * render eden finans modüllerinde indirilir; 12/13/14/17/20 gibi kaynaksız
 * modüller ağır grafik motorunu hiç yüklemez.
 */
const AXIS = financeSource.calendar.months.map((m) => m.shortLabel);

/** Yalnız sayısal hücreler grafiğe girer; hata hücreleri boşluk olur. */
function numericSeries(r: SourceRow | undefined): Array<number | null> {
  if (!r?.monthly) return [];
  return r.monthly.map((v) => (typeof v === 'number' ? v : null));
}

export default function ModuleChart({ id }: { id: string }) {
  const option = useMemo(() => {
    const base = {
      grid: { left: 56, right: 16, top: 32, bottom: 48, containLabel: true },
      tooltip: { trigger: 'axis' as const },
      legend: { bottom: 0 },
      xAxis: { type: 'category' as const, data: AXIS, axisLabel: { interval: 11 } },
      yAxis: { type: 'value' as const },
    };
    switch (id) {
      case '03-takvim': {
        const perYear = financeSource.calendar.years.map(
          (y) => financeSource.calendar.months.filter((m) => m.year === y).length,
        );
        return {
          ...base,
          xAxis: { type: 'category' as const, data: financeSource.calendar.years.map(String) },
          legend: { bottom: 0 },
          series: [{ name: 'Ay sayısı', type: 'bar', data: perYear }],
        };
      }
      case '06-gelir-modelleri': {
        const total = financeSource.revenue.rows.find((r) => /TOPLAM AYLIK GELİR/.test(r.label));
        const arsa = financeSource.revenue.rows.find((r) => /Arsa\/Arazi Toplam Gelir/.test(r.label));
        const emlak = financeSource.revenue.rows.find((r) => /Emlak Toplam Gelir/.test(r.label));
        return {
          ...base,
          series: [
            { name: 'Arsa geliri', type: 'line', showSymbol: false, data: numericSeries(arsa) },
            { name: 'Emlak geliri', type: 'line', showSymbol: false, data: numericSeries(emlak) },
            { name: 'Toplam aylık gelir', type: 'line', showSymbol: false, data: numericSeries(total) },
          ],
        };
      }
      case '09-personel-plani':
        return {
          ...base,
          series: [
            { name: 'Kadro', type: 'line', showSymbol: false, data: panelData.monthly.headcount },
            {
              name: 'Brüt bordro (₺)',
              type: 'line',
              yAxisIndex: 1,
              showSymbol: false,
              data: panelData.monthly.payrollGross,
            },
          ],
          yAxis: [{ type: 'value' as const, name: 'Kişi' }, { type: 'value' as const, name: '₺' }],
        };
      case '10-opex': {
        const total = financeSource.opex.rows.find((r) => /TOPLAM OPEX/.test(r.label));
        const mkt = financeSource.marketing.rows.find((r) => /TOPLAM DİJİTAL PAZARLAMA/.test(r.label));
        return {
          ...base,
          series: [
            { name: 'Toplam OPEX', type: 'line', showSymbol: false, data: numericSeries(total) },
            { name: 'Dijital pazarlama', type: 'line', showSymbol: false, data: numericSeries(mkt) },
          ],
        };
      }
      case '11-capex-amortisman': {
        const bySection = new Map<string, number>();
        for (const r of financeSource.capex.rows) {
          if (typeof r.amount !== 'number') continue;
          const k = r.section ?? 'Diğer';
          bySection.set(k, (bySection.get(k) ?? 0) + r.amount);
        }
        return {
          ...base,
          xAxis: { type: 'category' as const, data: Array.from(bySection.keys()) },
          series: [{ name: 'CAPEX (₺)', type: 'bar', data: Array.from(bySection.values()) }],
        };
      }
      case '15-gelir-tablosu':
        return {
          ...base,
          series: [
            {
              name: 'netProxy (PROXY — gerçekleşen değil)',
              type: 'line',
              showSymbol: false,
              data: panelData.monthly.netProxy,
            },
            {
              name: 'Gelir (kaynak)',
              type: 'line',
              showSymbol: false,
              data: panelData.monthly.revenue,
            },
          ],
        };
      case '16-nakit-akisi':
      case '18-runway':
        return {
          ...base,
          series: [
            {
              name: 'cashProxy (PROXY — gerçekleşen değil)',
              type: 'line',
              showSymbol: false,
              data: panelData.monthly.cashProxy,
            },
          ],
        };
      case '19-kpi-dashboard': {
        const years = financeSource.dashboardV2.rows.map((r) => String(r.year));
        const num = (v: unknown) => (typeof v === 'number' ? v : null);
        return {
          ...base,
          xAxis: { type: 'category' as const, data: years },
          series: [
            { name: 'Gelir', type: 'bar', data: financeSource.dashboardV2.rows.map((r) => num(r.revenue)) },
            { name: 'Toplam gider', type: 'bar', data: financeSource.dashboardV2.rows.map((r) => num(r.totalExpense)) },
            { name: 'Net', type: 'line', data: financeSource.dashboardV2.rows.map((r) => num(r.net)) },
          ],
        };
      }
      default:
        return null;
    }
  }, [id]);

  if (!option) return null;
  return (
    <section className="card">
      <h2>Grafik</h2>
      <EChart option={option as never} ariaLabel="Finans modülü zaman serisi grafiği" height={320} />
    </section>
  );
}

