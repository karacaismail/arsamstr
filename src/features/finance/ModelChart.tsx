import { useMemo } from 'react';
import { EChart } from '../../components/EChart';
import type { ModelSeries } from '../../domain/financeModels';

/**
 * Kullanıcı varsayımı modelinin grafiği — AYRI modül olarak tutulur ve
 * `AssumptionModel` tarafından DİNAMİK import edilir. Böylece ECharts yalnızca
 * gerçekten hesaplanmış bir seri olduğunda indirilir; giriş paketine girmez.
 *
 * Bu bileşen KENDİ verisini üretmez: yalnızca `financeModels` katmanının
 * hesapladığı noktaları çizer. Seri yoksa hiçbir şey render edilmez — boolean
 * bir bayrak grafik kapsamına dönüştürülmez.
 */
export default function ModelChart({ series }: { series: ModelSeries }) {
  const option = useMemo(() => {
    const categories = series.points.map((p) => p.label);
    return {
      grid: { left: 56, right: 16, top: 32, bottom: 64, containLabel: true },
      tooltip: { trigger: 'axis' as const },
      legend: { bottom: 0 },
      xAxis: {
        type: 'category' as const,
        name: series.xLabel,
        data: categories,
        axisLabel: { interval: 0, rotate: categories.length > 6 ? 30 : 0 },
      },
      yAxis: { type: 'value' as const },
      series: series.measures.map((measure) => ({
        name: measure.label,
        type: series.kind === 'line' ? 'line' : 'bar',
        data: series.points.map((p) => p.values[measure.key] ?? null),
      })),
    };
  }, [series]);

  if (series.points.length === 0) return null;

  return (
    <section className="card">
      <h2>Grafik — kullanıcı varsayımı modeli</h2>
      <p className="desc">
        Çizilen seri yalnızca girdiğiniz varsayımlardan hesaplanmıştır; kanonik kaynak
        veya gerçekleşen veri değildir.
      </p>
      <EChart
        option={option as never}
        ariaLabel="Kullanıcı varsayımı modelinden hesaplanan seri grafiği"
        height={320}
      />
    </section>
  );
}
