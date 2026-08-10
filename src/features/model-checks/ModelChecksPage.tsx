import { useMemo, useState } from 'react';
import { PageHeader } from '../../components/PageHeader';
import { KpiCard } from '../../components/KpiCard';
import {
  CHECK_CATEGORIES,
  CHECK_CATEGORY_LABELS,
  CHECK_STATUS_LABELS,
  CheckStatus,
  checkStatusClass,
  runModelChecks,
  type CheckCategory,
} from '../../services/modelCheckService';
import { financeSource } from '../../data/finance/source';
import { panelData } from '../../data/panel';
import {
  Disclosure,
  EntTable,
  KeyValue,
  ProvenanceBox,
  SourceNote,
} from '../enterprise/components';

export default function ModelChecksPage() {
  const checks = useMemo(() => runModelChecks(), []);
  const [cat, setCat] = useState<string>('ALL');
  const rows = cat === 'ALL' ? checks : checks.filter((c) => c.category === cat);

  const count = (s: CheckStatus) => checks.filter((c) => c.status === s).length;

  const brokenRows = [
    ...financeSource.pnl.rows.map((r) => ({ sheet: financeSource.pnl.sheet, r })),
    ...financeSource.cash.rows.map((r) => ({ sheet: financeSource.cash.sheet, r })),
  ].filter((x) => x.r.errorCount > 0);

  return (
    <div className="section-gap">
      <PageHeader
        title="Model Kontrolleri & Provenance"
        desc="Formül hataları, proxy kullanımı, eksik modüller, kaynak bütünlüğü, zaman ekseni tutarlılığı, kapı/kanıt kuralları, yetki ayrımı ve üç tablo/runway hazırlığı."
        source={`${financeSource.meta.source} · ${financeSource.meta.sourceReport}`}
      />

      <div className="kpis">
        <KpiCard value={count(CheckStatus.PASS)} label="Geçti" tone="good" />
        <KpiCard value={count(CheckStatus.WARN)} label="Uyarı" tone="warn" />
        <KpiCard value={count(CheckStatus.BLOCKED)} label="Bloke" tone="bad" />
        <KpiCard value={count(CheckStatus.FAIL)} label="Başarısız" tone={count(CheckStatus.FAIL) ? 'bad' : 'alt'} />
      </div>

      <div className="infobox">
        Kaynak eksik olduğunda kontrol <b>sahte PASS’a zorlanmaz</b>. WARN ve BLOKE durumları
        kasıtlıdır ve gerekçesiyle birlikte gösterilir.
      </div>

      <div className="filterbar">
        <label>
          Kontrol kategorisi
          <select value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="ALL">Tümü</option>
            {CHECK_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CHECK_CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </label>
        <span className="desc">{rows.length} kontrol</span>
      </div>

      <section className="card">
        <h2>Kontroller</h2>
        <EntTable
          caption="Model kontrolleri — kategori, durum, sahip ve kaynak referansı"
          columns={[
            { key: 'c', header: 'Kategori', render: (c) => CHECK_CATEGORY_LABELS[c.category] },
            { key: 't', header: 'Kontrol', render: (c) => <b>{c.title}</b> },
            {
              key: 's',
              header: 'Durum',
              render: (c) => <span className={`badge ${checkStatusClass(c.status)}`}>{CHECK_STATUS_LABELS[c.status]}</span>,
            },
            { key: 'o', header: 'Sahip', render: (c) => c.owner },
            { key: 'r', header: 'Kaynak', render: (c) => c.sourceRefs.join(' · ') },
          ]}
          rows={rows}
          rowKey={(c) => c.id}
        />
      </section>

      <section className="card">
        <h2>Kontrol detayları</h2>
        {rows.map((c) => (
          <Disclosure
            key={c.id}
            summary={c.title}
            meta={<span className={`badge ${checkStatusClass(c.status)}`}>{CHECK_STATUS_LABELS[c.status]}</span>}
            defaultOpen={c.status === CheckStatus.BLOCKED}
          >
            <p>{c.detail}</p>
            <KeyValue
              pairs={[
                ['Kategori', CHECK_CATEGORY_LABELS[c.category as CheckCategory]],
                ['Sahip', c.owner],
                ['Kaynak referansları', c.sourceRefs.join(' · ')],
                ['Düzeltme yolu', c.remediation],
              ]}
            />
          </Disclosure>
        ))}
      </section>

      <section className="card">
        <h2>Kırık formül envanteri (kaynak gerçeği)</h2>
        <EntTable
          caption="Kaynakta hata içeren K/Z ve nakit satırları"
          columns={[
            { key: 's', header: 'Sayfa', render: (x) => x.sheet },
            { key: 'l', header: 'Satır', render: (x) => x.r.label },
            { key: 'e', header: 'Hatalı hücre', numeric: true, render: (x) => `${x.r.errorCount}/${x.r.cellCount}` },
            { key: 'k', header: 'Hata türleri', render: (x) => Object.keys(x.r.errors).join(', ') },
            { key: 'f', header: 'Örnek formül', render: (x) => x.r.sampleFormula ?? '—' },
          ]}
          rows={brokenRows}
          rowKey={(x, i) => `${x.sheet}_${i}`}
        />
      </section>

      <section className="card">
        <h2>Proxy envanteri</h2>
        <EntTable
          caption="Proxy seriler — gerçekleşen veri değildir"
          columns={[
            { key: 'k', header: 'Anahtar', render: (p) => <b>{p.key}</b> },
            { key: 'n', header: 'Tanım', render: (p) => p.def },
            { key: 'c', header: 'Nokta sayısı', numeric: true, render: (p) => p.n },
          ]}
          rows={[
            {
              key: 'panelData.monthly.netProxy',
              def: 'gelir − (bordro + pazarlama + capex) — gerçekleşen net kâr DEĞİL',
              n: panelData.monthly.netProxy.length,
            },
            {
              key: 'panelData.monthly.cashProxy',
              def: `${panelData.kpis.startCapital.toLocaleString('tr-TR')} ₺ + kümülatif netProxy — gerçekleşen nakit DEĞİL`,
              n: panelData.monthly.cashProxy.length,
            },
          ]}
          rowKey={(p) => p.key}
        />
      </section>

      <section className="card">
        <h2>Kaynak künyesi (provenance)</h2>
        <KeyValue
          pairs={[
            ['Kaynak', financeSource.meta.source],
            ['Kaynak raporu', financeSource.meta.sourceReport],
            ['Çalışma kitabı sayfası', financeSource.meta.workbookSheets],
            ['Tablo', financeSource.meta.tables],
            ['Kayıt', financeSource.meta.records],
            ['Zaman ekseni', `${financeSource.meta.monthCount} ay · ${financeSource.meta.horizon}`],
            ['Para birimi', financeSource.meta.currency],
            ['Not', financeSource.meta.note],
          ]}
        />
        <Disclosure summary="Türetilen dosyalar">
          <ul className="ent-list">
            {financeSource.meta.extractedFrom.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        </Disclosure>
      </section>

      <ProvenanceBox
        title="Kaynak kalitesi uyarıları"
        notes={[
          `_workbook.json dosyası kaynak dizinde BULUNMAMAKTADIR; okunmamıştır ve içeriği hakkında iddia edilmemiştir.`,
          'Çalışma kitabı 19 sayfadır; JSON dönüşümü 21 tablo ve 1.019 kayıt üretmiştir.',
          'Kaynak DASHBOARD sayfası gizli/eskidir ve kırık referanslar içerir.',
          'Bu bölüm kaynak-kalite/provenance uyarısıdır; operasyonel plan gerçeği olarak kullanılmaz.',
        ]}
      />
      <SourceNote refs={financeSource.meta.extractedFrom} />
    </div>
  );
}
