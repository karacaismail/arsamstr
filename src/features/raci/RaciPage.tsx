import { PageHeader } from '../../components/PageHeader';
import { KpiCard } from '../../components/KpiCard';
import { useRaciRows } from '../../services/governanceRecordStore';
import { accountableLoad, raciViolations, segregationWarnings } from '../../services/raciService';
import {
  ConceptHelp,
  Disclosure,
  EntTable,
  MissingList,
  ProvenanceBox,
  SourceNote,
} from '../enterprise/components';
import { RACI_CONCEPT_HELP, RACI_ROLE_LABELS } from '../../schemas/governanceRecords';

/**
 * Sorumluluk mimarisi RAPORU.
 *
 * Kaynak, statik `RACI_ROWS` değil CANLI koleksiyondur
 * (`arsam.governanceRecords.v1`): yönetim ekranından yapılan düzenleme burada
 * aynı anda görünür. Bu sayfa bir rapordur; düzenleme /yonetim/raci-soru-kayitlari
 * altında yapılır.
 *
 * Görünür rol etiketleri TÜRKÇEDİR. Özgün İngilizce kavram (Responsible /
 * Accountable / Consulted / Informed) yalnızca `ConceptHelp` panelinde,
 * "Nedir? / Ne işe yarar? / Nasıl kullanılır?" başlıklarıyla açıklanır.
 */
export default function RaciPage() {
  const rows = useRaciRows();
  const violations = raciViolations(rows);
  const sodWarnings = segregationWarnings(rows);
  const load = accountableLoad(rows);
  const conflicted = rows.filter((r) => r.conflicts.length > 0);

  return (
    <div className="section-gap">
      <PageHeader
        title="RACI / Sorumluluk Mimarisi"
        desc="Her satırda tam olarak bir hesap veren (A); işi yapan, görüşü alınan ve bilgilendirilen roller; karar sahibi, onaylayan, eskalasyon yolu ve bilinen çatışmalar."
        source="arsam.governanceRecords.v1 (canlı depo) · ilk tohum: _strategic.json → raci + authority.decisionTable"
        actions={<ConceptHelp {...RACI_CONCEPT_HELP} />}
      />

      <div className="kpis">
        <KpiCard value={rows.length} label="Sorumluluk alanı" />
        <KpiCard value={violations.length} label="Değişmez ihlali" tone={violations.length ? 'bad' : 'good'} />
        <KpiCard value={conflicted.length} label="Çatışma kaydı olan alan" tone="warn" />
        <KpiCard value={load[0]?.count ?? 0} label={`En yüklü hesap veren: ${load[0]?.who ?? '—'}`} tone="alt" />
      </div>

      {violations.length > 0 && (
        <div className="warnbox">
          <b>Sorumluluk değişmezi ihlali:</b>
          <ul>
            {violations.map((v, i) => (
              <li key={i}>{v}</li>
            ))}
          </ul>
        </div>
      )}

      <MissingList
        title="Görevler ayrılığı uyarıları (yetki yoğunlaşması)"
        items={sodWarnings}
      />

      <section className="card">
        <h2>Sorumluluk matrisi</h2>
        <EntTable
          caption="Sorumluluk matrisi — roller, karar sahibi, onaylayan ve eskalasyon"
          columns={[
            { key: 'a', header: 'Alan', render: (r) => <b>{r.area}</b> },
            { key: 'R', header: RACI_ROLE_LABELS.R, render: (r) => (r.responsible.length ? r.responsible.join(', ') : '—') },
            {
              key: 'A',
              header: RACI_ROLE_LABELS.A,
              render: (r) =>
                r.accountable.length === 1 ? (
                  r.accountable[0]
                ) : (
                  <span className="cell-missing">{r.accountable.length} kişi — ihlal</span>
                ),
            },
            { key: 'C', header: RACI_ROLE_LABELS.C, render: (r) => (r.consulted.length ? r.consulted.join(', ') : '—') },
            { key: 'I', header: RACI_ROLE_LABELS.I, render: (r) => (r.informed.length ? r.informed.join(', ') : '—') },
            { key: 'do', header: 'Karar sahibi', render: (r) => r.decisionOwner },
            { key: 'ap', header: 'Onaylayan', render: (r) => r.approver },
            { key: 'es', header: 'Eskalasyon', render: (r) => r.escalation },
          ]}
          rows={rows}
          rowKey={(r) => r.id}
          empty="Kayıt yok — henüz sorumluluk alanı tanımlanmadı."
        />
      </section>

      <section className="card">
        <h2>Hesap veren yük dağılımı</h2>
        <EntTable
          caption="Kim kaç alanda tek hesap veren"
          columns={[
            { key: 'w', header: 'Kişi / rol', render: (l) => l.who },
            { key: 'c', header: 'Alan sayısı', numeric: true, render: (l) => l.count },
          ]}
          rows={load}
          rowKey={(l) => l.who}
        />
      </section>

      <section className="card">
        <h2>Alan detayları ve çatışmalar</h2>
        {rows.map((r) => (
          <Disclosure
            key={r.id}
            summary={r.area}
            meta={
              r.conflicts.length > 0 ? (
                <span className="badge y">{r.conflicts.length} çatışma</span>
              ) : (
                <span className="badge g">çatışma yok</span>
              )
            }
          >
            <p className="desc">
              Karar sahibi: <b>{r.decisionOwner}</b> · Onaylayan: <b>{r.approver}</b> · Eskalasyon:{' '}
              {r.escalation}
            </p>
            <p className="desc">Kaynak: {r.source}</p>
            <MissingList title="Bilinen çatışmalar / riskler" items={r.conflicts} />
            {r.notes && <p className="desc">{r.notes}</p>}
          </Disclosure>
        ))}
      </section>

      <ProvenanceBox
        title="Sorumluluk kuralları"
        notes={[
          'Her satırda TAM OLARAK BİR hesap veren (A) bulunur; çoklu veya eksik hesap veren ihlal sayılır.',
          'Karar sahibi ve onaylayan ayrı alanlardır; ikisi de boş bırakılamaz.',
          'Kaynakta birleşik yazılan hücreler, işi yapan (R) ve hesap veren (A) olarak ayrıştırılmıştır.',
          'Bu ekran bir rapordur; kayıtlar “RACI ve Soru Kayıt Yönetimi” ekranından düzenlenir ve yalnızca bu tarayıcıda saklanır.',
        ]}
      />
      <SourceNote
        refs={[
          'arsam.governanceRecords.v1 (canlı depo)',
          '_strategic.json → raci (yalnız ilk tohum)',
          '_strategic.json → authority.decisionTable (yalnız ilk tohum)',
        ]}
      />
    </div>
  );
}
