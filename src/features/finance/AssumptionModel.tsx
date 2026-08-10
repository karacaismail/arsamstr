import { Suspense, lazy } from 'react';
import { KpiCard } from '../../components/KpiCard';
import type { FinanceModule } from '../../data/financeModules';
import {
  computeModuleModel,
  hasAssumptionModel,
  type ModelTableRow,
} from '../../domain/financeModels';
import { useModuleAssumptions } from '../../services/assumptionStore';
import { useSpineSnapshot } from '../../services/financePropagationService';
import { EntTable, fmt } from '../enterprise/components';

const ModelChart = lazy(() => import('./ModelChart'));

/**
 * Kullanıcı varsayımı modelinin görünen yüzü.
 *
 * Kanonik veri tablosundan AYRI bir bölümde yaşar: kullanıcı girdisinden türeyen
 * bir sayı, kanonik kaynak satırlarıyla asla aynı tabloda/sütunda karışmaz. Her
 * çıktı açıkça "Kullanıcı varsayımı" olarak etiketlenir.
 *
 * Girdi eksik/geçersizse hiçbir sayı gösterilmez: gerekçeler listelenir. Yarı
 * dolu bir tablo, boş bir tablodan daha yanıltıcıdır.
 *
 * YAYILIM: 06/15/16/18 aşamaları kendi girdileriyle YETİNMEZ; yukarı akıştaki
 * modüllerin kayıtlı varsayımlarına da ihtiyaç duyarlar. Anlık görüntü depodan
 * BURADA okunur ve saf alan fonksiyonuna argüman olarak verilir — alan katmanı
 * depoyu hiçbir zaman kendisi okumaz.
 */
export function AssumptionModel({ module: m }: { module: FinanceModule }) {
  const stored = useModuleAssumptions(m.id);
  const snapshot = useSpineSnapshot();

  if (!hasAssumptionModel(m.id)) return null;

  const values = Object.fromEntries(Object.entries(stored).map(([k, v]) => [k, v.value]));
  const result = computeModuleModel(m.id, values, snapshot);
  const headingId = `asmmodel-h-${m.id}`;

  if (!result.ok) {
    return (
      <section className="card ent-asmmodel" aria-labelledby={headingId}>
        <h2 id={headingId}>Kullanıcı varsayımı modeli — hesaplanamadı</h2>
        <div className="infobox">
          <b>Model hesaplanamadı: girdi eksik veya geçersiz.</b> Panel uydurma sayı üretmez;
          hangi alanın neden kullanılamadığı aşağıda birebir yazılıdır. Alanları
          “Düzenlenebilir varsayımlar / girdiler” bölümünden doldurup kaydedin.
          <ul className="ent-list">
            {result.issues.map((i, idx) => (
              <li key={`${i.key}_${idx}`}>{i.message}</li>
            ))}
          </ul>
        </div>
      </section>
    );
  }

  const model = result.model;
  const cellLabels = model.rows[0]?.cells.map((c) => c.label) ?? [];

  return (
    <section className="card ent-asmmodel" aria-labelledby={headingId}>
      <h2 id={headingId}>
        Kullanıcı varsayımı modeli — {model.title}{' '}
        <span className="badge user-assumption">{model.provenanceLabel}</span>
      </h2>

      <div className="warnbox">
        <b>Bu bölümdeki her sayı KULLANICI VARSAYIMIDIR.</b> Değerler yalnızca sizin
        girdiğiniz varsayımlardan hesaplanmıştır; kanonik çalışma kitabı verisi,
        gerçekleşen (actual) veri, yasal/mali gerçek ya da denetlenmiş kayıt{' '}
        <b>değildir</b>. Modülün kanonik kaynak hazırlığı ve kaynak türevi blokesi bu
        hesaptan etkilenmez.
      </div>

      {model.upstream.length > 0 && (
        /*
         * Yukarı akış türetmesi. Bir sayının hangi modülden geldiği, sayının
         * kendisi kadar önemlidir: kaynağı görünmeyen türev bir sonuç, kullanıcı
         * için kanonik bir sayıdan ayırt edilemez hâle gelir.
         */
        <div className="infobox ent-upstream">
          <b>Bu bölümdeki değerler başka modüllerin kullanıcı varsayımlarından türetilmiştir:</b>
          <ul className="ent-list">
            {model.upstream.map((u) => (
              <li key={u.moduleId}>
                <b>{u.label}</b> — {u.note}
              </li>
            ))}
          </ul>
          Yukarı akıştaki bir girdi eksik ya da geçersizse bu modül de hesaplanmaz; kısmi
          tablo veya kısmi KPI üretilmez.
        </div>
      )}

      <div className="kpis">
        {model.metrics.map((k) => (
          <KpiCard
            key={k.key}
            value={`${fmt(k.value)}${k.unit ? ` ${k.unit}` : ''}`}
            label={`${k.label} — kullanıcı varsayımı`}
            tone="alt"
          />
        ))}
      </div>

      <EntTable
        caption={`${m.code} ${m.title} — kullanıcı varsayımından hesaplanan değerler (kanonik değildir)`}
        columns={[
          { key: 'l', header: 'Kalem', render: (r: ModelTableRow) => <b>{r.label}</b> },
          ...cellLabels.map((lbl, idx) => ({
            key: `c${idx}`,
            header: lbl,
            numeric: typeof model.rows[0]?.cells[idx]?.value === 'number',
            render: (r: ModelTableRow) => <>{fmt(r.cells[idx]?.value)}</>,
          })),
        ]}
        rows={model.rows}
        rowKey={(r) => r.key}
        empty="Hesaplanmış satır yok."
      />

      <details className="ent-disclosure">
        <summary>
          <span className="ent-sum-title">Formül ve konvansiyon</span>
        </summary>
        <div className="ent-disclosure-body">
          <p className="desc">{model.formulaNote}</p>
          <ul className="ent-list">
            {model.metrics.map((k) => (
              <li key={k.key}>
                <b>{k.label}</b> ({k.unit}): {k.formula}
              </li>
            ))}
          </ul>
        </div>
      </details>

      {model.series ? (
        <Suspense
          fallback={
            <div className="route-loading" role="status">
              Grafik yükleniyor…
            </div>
          }
        >
          <ModelChart series={model.series} />
        </Suspense>
      ) : (
        <div className="infobox">
          {/* Gerekçe modüle özgüdür: her model kendi eksikliğini kendi diliyle söyler. */}
          <b>Bu modelde grafik üretilmedi.</b>{' '}
          {model.seriesNote ??
            'Hesap tek noktalı bir denklik kontrolüdür; çizilecek gerçek bir seri yoktur. ' +
              'Sahte bir grafik kapsamı üretmek yerine eksiklik açıkça bildirilir.'}
        </div>
      )}
    </section>
  );
}
