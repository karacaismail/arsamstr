import { PageHeader } from '../../components/PageHeader';
import { KpiCard } from '../../components/KpiCard';
import { useSmartGoals } from '../../services/smartGoalStore';
import { GOAL_STATUS_LABELS, GoalStatus, smartCompleteness } from '../../domain/smart';
import { RELATION_TARGET_LABELS, RelationTargetType } from '../../domain/record';
import type { SmartGoal } from '../../domain/smart';
import {
  ConceptHelp,
  Disclosure,
  EntTable,
  KeyValue,
  MissingList,
  ProvenanceBox,
  SMART_CONCEPT_HELP,
  SourceNote,
  fmt,
} from '../enterprise/components';

const statusClass = (s: GoalStatus): string =>
  s === GoalStatus.ACHIEVED || s === GoalStatus.ON_TRACK ? 'g' : s === GoalStatus.AT_RISK ? 'y' : s === GoalStatus.BLOCKED ? 'b' : 's';

/** Tipli bağların okunabilir özeti — doğrulanmamış dış referans görünür kalır. */
function relationSummary(g: SmartGoal, t: RelationTargetType): string {
  const rs = g.relations.filter((r) => r.targetType === t);
  if (rs.length === 0) return '— (eksik)';
  return rs.map((r) => `${r.label}${r.verified ? '' : ' (doğrulanmadı)'}`).join(' · ');
}

export default function SmartGoalsPage() {
  // Kanonik canlı kaynak: yönetim ekranındaki her değişiklik burada da görünür.
  const goals = useSmartGoals();
  const incomplete = goals.filter((g) => !smartCompleteness(g).complete);
  const blocked = goals.filter((g) => g.status === GoalStatus.BLOCKED);

  return (
    <div className="section-gap">
      <PageHeader
        title="SMART Hedefler"
        desc="Her hedef baseline, hedef değeri, birim, son tarih, sahip, kaynak, takip ritmi, kilometre taşları, riskler, durum, tipli stratejik bağlar ve bütçe taşır. Eksik baseline/kaynak sessizce doldurulmaz."
        source="arsam.smartGoals.v1 (canlı depo) — ilk tohum: _strategic.json + Masterplan v16"
        actions={<ConceptHelp {...SMART_CONCEPT_HELP} />}
      />

      <div className="kpis">
        <KpiCard value={goals.length} label="SMART hedef" />
        <KpiCard value={incomplete.length} label="Eksik alanlı hedef" tone="warn" />
        <KpiCard value={blocked.length} label="Bloke hedef" tone="bad" />
        <KpiCard
          value={goals.filter((g) => g.baseline.value == null).length}
          label="Baseline’ı olmayan hedef"
          tone="warn"
        />
      </div>

      <section className="card">
        <h2>Hedef listesi</h2>
        <EntTable
          caption="SMART hedefler — baseline, hedef, sahip, kaynak ve eksik alanlar"
          columns={[
            { key: 't', header: 'Hedef', render: (g) => <b>{g.title}</b> },
            {
              key: 'b',
              header: 'Baseline',
              render: (g) =>
                g.baseline.value == null ? (
                  <span className="cell-missing">EKSİK</span>
                ) : (
                  `${fmt(g.baseline.value)} ${g.baseline.unit ?? ''}`
                ),
            },
            {
              key: 'tg',
              header: 'Hedef',
              render: (g) =>
                g.target.value == null ? (
                  <span className="cell-missing">EKSİK</span>
                ) : (
                  `${fmt(g.target.value)} ${g.target.unit ?? ''}`
                ),
            },
            { key: 'd', header: 'Son tarih', render: (g) => g.deadline ?? <span className="cell-missing">EKSİK</span> },
            { key: 'o', header: 'Sahip', render: (g) => g.owner },
            { key: 'c', header: 'Ritim', render: (g) => g.cadence ?? <span className="cell-missing">EKSİK</span> },
            {
              key: 's',
              header: 'Durum',
              render: (g) => <span className={`badge ${statusClass(g.status)}`}>{GOAL_STATUS_LABELS[g.status]}</span>,
            },
            {
              key: 'm',
              header: 'Eksik alan',
              render: (g) => {
                const m = smartCompleteness(g).missing;
                return m.length === 0 ? 'Tam' : <span className="cell-missing">{m.length} eksik</span>;
              },
            },
          ]}
          rows={goals}
          rowKey={(g) => g.id}
          empty="Kayıt yok — SMART hedef tanımlı değil."
        />
      </section>

      <section className="card">
        <h2>Hedef detayları</h2>
        {goals.map((g) => {
          const c = smartCompleteness(g);
          return (
            <Disclosure
              key={g.id}
              summary={g.title}
              meta={
                <>
                  <span className={`badge ${statusClass(g.status)}`}>{GOAL_STATUS_LABELS[g.status]}</span>{' '}
                  {!c.complete && <span className="badge y">{c.missing.length} eksik alan</span>}
                </>
              }
            >
              <p className="desc">{g.specific}</p>
              <KeyValue
                pairs={[
                  [
                    RELATION_TARGET_LABELS.STRATEGY_PILLAR,
                    relationSummary(g, RelationTargetType.STRATEGY_PILLAR),
                  ],
                  [RELATION_TARGET_LABELS.KPI, relationSummary(g, RelationTargetType.KPI)],
                  [
                    RELATION_TARGET_LABELS.INITIATIVE,
                    relationSummary(g, RelationTargetType.INITIATIVE),
                  ],
                  ['Birim', g.unit ?? '— (eksik)'],
                  ['Sahip', g.owner],
                  ['Takip ritmi', g.cadence ?? '— (eksik)'],
                  [
                    'Kaynak',
                    g.source ? `${g.source.system} → ${g.source.ref}` : '— (kaynak yok, uydurulmadı)',
                  ],
                  [
                    'Baseline kaynağı',
                    g.baseline.source
                      ? `${g.baseline.source.system} → ${g.baseline.source.ref}`
                      : '— (baseline kaynağı yok)',
                  ],
                  [
                    'Bütçe',
                    g.budget.amount == null
                      ? '— (bütçe tanımlı değil)'
                      : `${fmt(g.budget.amount)} ${g.budget.currency}`,
                  ],
                ]}
              />
              <h3>Kilometre taşları</h3>
              <EntTable
                caption={`${g.title} — kilometre taşları`}
                columns={[
                  { key: 't', header: 'Kilometre taşı', render: (m) => m.title },
                  { key: 'd', header: 'Tarih', render: (m) => m.due ?? '—' },
                  { key: 's', header: 'Durum', render: (m) => GOAL_STATUS_LABELS[m.status] },
                ]}
                rows={g.milestones}
                rowKey={(_m, i) => `${g.id}_ms_${i}`}
                empty="Kilometre taşı tanımlı değil — eksik."
              />
              <MissingList title="Riskler" items={g.risks} />
              <MissingList title="Eksik alanlar (sessizce doldurulmadı)" items={c.missing} />
            </Disclosure>
          );
        })}
      </section>

      <ProvenanceBox
        title="Ölçülebilirlik sınırları"
        notes={[
          'Baseline’ı olmayan hedefler ölçülemez — bütçe gerekçesi olarak kullanılamaz.',
          'Üç tablo ve bütçe-gerçekleşen hedefleri, kanonik kaynak bulunmadığı için BLOKE durumdadır.',
          'Model çıktısı olan hedef değerleri (149 kişi, 6.743 ilan) tahmindir; gerçekleşen değildir.',
          'KPI, inisiyatif ve bütçe bağları açık dış referanstır; yerel kanonik karşılıkları olmadığı için doğrulanmış sayılmaz.',
        ]}
      />
      <SourceNote refs={['arsam.smartGoals.v1 (canlı depo)', '_strategic.json', 'Masterplan v16 (JSON dönüşümü)']} />
    </div>
  );
}
