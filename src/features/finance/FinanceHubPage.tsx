import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/PageHeader';
import { KpiCard } from '../../components/KpiCard';
import { FINANCE_MODULES, VALUE_NATURE_LABELS } from '../../data/financeModules';
import { derivedBlocked, financeReadinessSummary, sourceLabel } from '../../services/financeService';
import { financeSource } from '../../data/finance/source';
import {
  EntTable,
  ProvenanceBox,
  ProxyBadge,
  ReadinessBadge,
  SourceNote,
} from '../enterprise/components';

export default function FinanceHubPage() {
  const sum = financeReadinessSummary();

  return (
    <div className="section-gap">
      <PageHeader
        title="Finans Kontrol Düzlemi"
        desc="14 finans modülü; her modül kaynak eşlemesi, veri hazırlık durumu, eksik alan listesi ve sahip/gözden geçirme bilgisiyle. Kaynağı olmayan modüller tutar üretmez."
        source={`Masterplan v16 → ${financeSource.meta.tables} tablo · ${financeSource.meta.records} kayıt · ${financeSource.meta.monthCount} ay (${financeSource.meta.horizon})`}
      />

      <div className="kpis">
        <KpiCard value={sum.READY} label="Hazır modül" tone="good" />
        <KpiCard value={sum.PARTIAL} label="Kısmi modül" tone="warn" />
        <KpiCard value={sum.BLOCKED} label="Bloke modül" tone="bad" />
        <KpiCard value={sum.UNREADY} label="Hazır olmayan modül" tone="alt" />
      </div>

      <nav aria-label="Finans modülleri" className="ent-modnav">
        {FINANCE_MODULES.map((m) => (
          <Link key={m.id} to={`/finans/${m.id}`} className="ent-modcard">
            <span className="ent-modcode">{m.code}</span>
            <span className="ent-modtitle">{m.title}</span>
            <ReadinessBadge r={m.readiness} />
            {m.usesProxy && <ProxyBadge note={m.proxyNote} />}
          </Link>
        ))}
      </nav>

      <section className="card">
        <h2>Modül kaynak eşlemesi ve hazırlık</h2>
        <EntTable
          caption="14 finans modülü — kaynak, hazırlık, sahip, gözden geçirme ve bloke gerekçesi"
          columns={[
            {
              key: 'm',
              header: 'Modül',
              render: (m) => (
                <Link to={`/finans/${m.id}`}>
                  {m.code} · {m.title}
                </Link>
              ),
            },
            { key: 'r', header: 'Hazırlık', render: (m) => <ReadinessBadge r={m.readiness} /> },
            { key: 's', header: 'Kaynak', render: (m) => sourceLabel(m) },
            { key: 'n', header: 'Değerin doğası', render: (m) => VALUE_NATURE_LABELS[m.valueNature] },
            { key: 'o', header: 'Sahip', render: (m) => m.owner },
            { key: 'rv', header: 'Gözden geçirme', render: (m) => m.reviewDate },
            {
              key: 'b',
              header: 'Türev çıktı',
              render: (m) => {
                const d = derivedBlocked(m);
                return d.blocked ? <span className="cell-missing">BLOKE</span> : 'Açık';
              },
            },
            {
              key: 'mf',
              header: 'Eksik alan',
              render: (m) => (m.missingFields.length === 0 ? '—' : `${m.missingFields.length} eksik`),
            },
          ]}
          rows={FINANCE_MODULES}
          rowKey={(m) => m.id}
        />
      </section>

      <section className="card">
        <h2>Kaynağı olmayan modüller</h2>
        <p className="desc">
          Aşağıdaki modüller için Masterplan v16 içinde kanonik kaynak <b>bulunmamaktadır</b>.
          Bu modüllerde tutar, oran veya vergi oranı <b>üretilmemiştir</b>; yerine düzenlenebilir
          girdi şeması ve eksik alan listesi gösterilir.
        </p>
        <EntTable
          caption="Kanonik kaynağı olmayan finans modülleri"
          columns={[
            { key: 'm', header: 'Modül', render: (m) => `${m.code} · ${m.title}` },
            { key: 'r', header: 'Hazırlık', render: (m) => <ReadinessBadge r={m.readiness} /> },
            { key: 'f', header: 'Eksik alanlar', render: (m) => m.missingFields.join(' · ') },
            { key: 'a', header: 'Girdi şeması', render: (m) => `${m.assumptions.length} alan (değer: boş)` },
          ]}
          rows={FINANCE_MODULES.filter((m) => m.sourceMapping.length === 0)}
          rowKey={(m) => m.id}
        />
      </section>

      <ProvenanceBox
        title="Kaynak veri kalitesi (kanonik gerçek)"
        notes={[
          'Aylık KÂR ZARAR ve NAKİT AKIŞI satırlarının büyük bölümü kaynakta #REF! / #VALUE! hatalıdır.',
          'panelData.monthly.netProxy ve cashProxy PROXY’dir — gerçekleşen kâr/nakit değildir.',
          'DASHBOARD v2 hücreleri IFERROR ile sarmalanmıştır; eski/gizli DASHBOARD kırık referanslar içerir.',
          'Yıllık değerler kaynak-model çıktısı/tahminidir; gerçekleşen olduğu kanıtlanmamıştır.',
        ]}
      />

      <div className="infobox">
        Bağlantı kuralı: gelir, personel/OPEX, CAPEX/amortisman, işletme sermayesi, vergi ve
        finansman modülleri; K/Z, nakit, bilanço ve runway’e <b>yalnızca girdi hazırlığı varsa</b>{' '}
        bağlanır. Eksik bağımlılık türev çıktıyı bloke eder ve gerekçesi modül sayfasında gösterilir.
      </div>

      <SourceNote refs={financeSource.meta.extractedFrom} />
    </div>
  );
}
