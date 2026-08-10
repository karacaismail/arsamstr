import { Suspense, lazy } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PageHeader } from '../../components/PageHeader';
import { FINANCE_MODULES, VALUE_NATURE_LABELS, moduleById } from '../../data/financeModules';
import { derivedBlocked, moduleRows, sourceLabel } from '../../services/financeService';
import { ReadinessStatus } from '../../domain/enterprise';
import { AssumptionsForm } from './AssumptionsForm';
import { AssumptionModel } from './AssumptionModel';
import {
  CellValue,
  Disclosure,
  EntTable,
  KeyValue,
  MissingList,
  ProvenanceBox,
  ProxyBadge,
  ReadinessBadge,
  SourceNote,
} from '../enterprise/components';

const ModuleChart = lazy(() => import('./ModuleChart'));

export default function FinanceModulePage() {
  const { moduleId } = useParams();
  const m = moduleId ? moduleById(moduleId) : undefined;

  if (!m) {
    return (
      <div className="section-gap">
        <PageHeader
          title="Finans Modülü Bulunamadı"
          desc="İstenen finans modülü tanımlı değil."
          source="src/data/financeModules.ts"
        />
        <div className="card">
          <h2>Mevcut modüller</h2>
          <ul className="ent-list">
            {FINANCE_MODULES.map((x) => (
              <li key={x.id}>
                <Link to={`/finans/${x.id}`}>
                  {x.code} · {x.title}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    );
  }

  const rows = moduleRows(m);
  const blocked = derivedBlocked(m);
  const valueLabels = rows[0]?.values.map((v) => v.label) ?? [];

  return (
    <div className="section-gap">
      <PageHeader
        title={`${m.code} ${m.title}`}
        desc={m.purpose}
        source={sourceLabel(m)}
        actions={
          <>
            <ReadinessBadge r={m.readiness} />
            {m.usesProxy && <ProxyBadge note={m.proxyNote} />}
          </>
        }
      />

      <div className="card">
        <h2>Modül künyesi</h2>
        <KeyValue
          pairs={[
            ['Veri hazırlığı', <ReadinessBadge key="r" r={m.readiness} />],
            ['Kaynak eşlemesi', sourceLabel(m)],
            ['Değerin doğası', VALUE_NATURE_LABELS[m.valueNature]],
            ['Sahip', m.owner],
            ['Gözden geçirme tarihi', m.reviewDate],
            [
              'Bağımlı olduğu modüller',
              m.dependsOn.length
                ? m.dependsOn.map((d) => (
                    <Link key={d} to={`/finans/${d}`}>
                      {d}{' '}
                    </Link>
                  ))
                : 'yok',
            ],
            ['Ürettiği çıktılar', m.produces.join(' · ')],
            ['Gerçekleşen kanıtı', m.actualEvidenceRef ?? '— (gerçekleşen veri kanıtı yok)'],
          ]}
        />
      </div>

      {m.usesProxy && m.proxyNote && (
        <div className="warnbox">
          <b>PROXY UYARISI:</b> {m.proxyNote}
        </div>
      )}

      {blocked.blocked && (
        <div className="warnbox">
          <b>Türev çıktı bloke — gerekçe:</b>
          <ul>
            {blocked.reasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </div>
      )}

      {m.sourceMapping.length === 0 && (
        <div className="warnbox">
          <b>Kaynak yok:</b> Bu modül için Masterplan v16 içinde kanonik kaynak bulunmuyor.
          Hiçbir tutar, oran veya vergi oranı üretilmemiştir. Aşağıda yalnızca eksik alan listesi
          ve düzenlenebilir girdi şeması gösterilir.
        </div>
      )}

      <MissingList title="Eksik alanlar" items={m.missingFields} />

      {m.referenceParameters.length > 0 && (
        <section className="card ent-reference">
          <h2>Referans model parametreleri — doğrulanmamış, kanonik kaynak değil</h2>
          <div className="warnbox">
            <b>Bunlar bu modülün kanonik kaynağı DEĞİLDİR.</b> {m.referenceNote}
          </div>
          <EntTable
            caption={`${m.code} ${m.title} — referans model parametreleri (doğrulanmamış)`}
            columns={[
              { key: 'p', header: 'Referans parametre', render: (r) => r },
              {
                key: 's',
                header: 'Statü',
                render: () => (
                  <span className="badge y">Doğrulanmamış — kanonik kaynak değil</span>
                ),
              },
            ]}
            rows={m.referenceParameters}
            rowKey={(_r, i) => `ref_${i}`}
          />
        </section>
      )}

      <section className="card">
        <h2>Veri tablosu</h2>
        <EntTable
          caption={`${m.code} ${m.title} — kaynak satırları ve değerleri`}
          columns={[
            { key: 'g', header: 'Grup', render: (r) => r.group ?? '—' },
            { key: 'l', header: 'Kalem', render: (r) => <b>{r.label}</b> },
            ...valueLabels.map((lbl, idx) => ({
              key: `v${idx}`,
              header: lbl,
              numeric: true,
              render: (r: (typeof rows)[number]) => <CellValue v={r.values[idx]?.value} />,
            })),
            {
              key: 'n',
              header: 'Veri kalitesi',
              render: (r) => (r.hasError ? <span className="cell-error">{r.note}</span> : (r.note ?? '—')),
            },
          ]}
          rows={rows}
          rowKey={(r) => r.key}
          empty="Bu modül için gösterilecek kaynak satırı yok."
        />
      </section>

      {m.chartAvailable && m.readiness !== ReadinessStatus.UNREADY ? (
        <Suspense fallback={<div className="route-loading" role="status">Grafik yükleniyor…</div>}>
          <ModuleChart id={m.id} />
        </Suspense>
      ) : (
        <div className="infobox">
          <b>Kaynak grafiği üretilmedi.</b> Kanonik kaynak verisi bulunmadığı için bu modülde
          KAYNAK grafiği gösterilmez — uydurma bir seri çizilmesi yerine eksiklik açıkça
          bildirilir. (Kullanıcı varsayımı modelinin kendi grafiği, varsa, aşağıda ayrıca
          gösterilir.)
        </div>
      )}

      <AssumptionsForm module={m} />

      <AssumptionModel module={m} />

      <Disclosure summary="Kaynak veri kalitesi notları" defaultOpen={m.dataQualityNotes.length > 0}>
        <ProvenanceBox title={`${m.title} — kaynak notları`} notes={m.dataQualityNotes} />
        <p className="desc">{m.note}</p>
      </Disclosure>

      <SourceNote refs={m.sourceMapping} />
    </div>
  );
}
