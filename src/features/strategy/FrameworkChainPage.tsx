import { useState } from 'react';
import { PageHeader } from '../../components/PageHeader';
import { KpiCard } from '../../components/KpiCard';
import {
  FRAMEWORK_STAGES,
  FRAMEWORK_STATUS_LABELS,
  FrameworkStatus,
  frameworkViolations,
} from '../../data/frameworks';
import {
  STRATEGY_FRAMEWORK_DECISIONS_KEY,
  frameworkDecisionStore,
  useEffectiveFrameworks,
} from '../../services/frameworkDecisionStore';
import type { EffectiveFramework } from '../../schemas/frameworkDecision';
import {
  Disclosure,
  EntTable,
  ProvenanceBox,
  SourceNote,
} from '../enterprise/components';

const statusClass = (s: FrameworkStatus): string =>
  s === FrameworkStatus.DECIDED ? 'g' : s === FrameworkStatus.HYPOTHESIS ? 'y' : s === FrameworkStatus.REJECTED ? 'b' : 's';

/** Formun ham (metin) hâli — ayrıştırma ve doğrulama KAYDETMEDE yapılır. */
interface DecisionForm {
  frameworkId: string;
  status: FrameworkStatus;
  /** Her satıra bir kanıt referansı. */
  evidenceText: string;
  decisionId: string;
  assertedAsStrategy: boolean;
  decisionNote: string;
}

const emptyForm = (): DecisionForm => ({
  frameworkId: '',
  status: FrameworkStatus.OPTION,
  evidenceText: '',
  decisionId: '',
  assertedAsStrategy: false,
  decisionNote: '',
});

/** Seçilen çerçevenin CANLI kararı forma aynen taşınır — tahmin yok. */
const formOf = (f: EffectiveFramework): DecisionForm => ({
  frameworkId: f.id,
  status: f.status,
  evidenceText: f.evidenceRefs.join('\n'),
  decisionId: f.decisionId ?? '',
  assertedAsStrategy: f.assertedAsStrategy,
  decisionNote: f.decisionNote ?? '',
});

export default function FrameworkChainPage() {
  const frameworks = useEffectiveFrameworks();
  const violations = frameworkViolations(frameworks);
  const hypotheses = frameworks.filter((f) => f.status === FrameworkStatus.HYPOTHESIS);
  const decided = frameworks.filter((f) => f.status === FrameworkStatus.DECIDED);

  const [form, setForm] = useState<DecisionForm>(emptyForm());
  const [errors, setErrors] = useState<string[]>([]);
  const [status, setStatus] = useState<string>('');

  const set = (patch: Partial<DecisionForm>): void => setForm((f) => ({ ...f, ...patch }));

  const selectFramework = (id: string): void => {
    const row = frameworks.find((f) => f.id === id);
    setForm(row ? formOf(row) : { ...emptyForm(), frameworkId: id });
    setErrors([]);
    setStatus('');
  };

  const save = (): void => {
    if (!form.frameworkId) {
      // İyimser kayıt YOK: hedefsiz karar depoya hiç gitmez.
      setErrors(['Çerçeve: karar kaydetmek için bir çerçeve seçiniz.']);
      setStatus('');
      return;
    }
    try {
      const saved = frameworkDecisionStore.decide({
        frameworkId: form.frameworkId,
        status: form.status,
        evidenceRefs: form.evidenceText.split('\n'),
        decisionId: form.decisionId.trim() === '' ? null : form.decisionId.trim(),
        assertedAsStrategy: form.assertedAsStrategy,
        decisionNote: form.decisionNote.trim() === '' ? null : form.decisionNote.trim(),
      });
      const name = frameworks.find((f) => f.id === saved.id)?.name ?? saved.id;
      setErrors([]);
      setStatus(`Karar kaydedildi: ${name}`);
    } catch (err) {
      // Yazma ya da doğrulama başarısız: sahte başarı gösterilmez, sebep listelenir.
      const e = err as { issues?: string[]; message?: string };
      setErrors(e.issues ?? [e.message ?? 'Karar kaydedilemedi.']);
      setStatus('');
    }
  };

  return (
    <div className="section-gap">
      <PageHeader
        title="Çerçeve Zinciri — 60 Stratejik Çerçeve"
        desc="Katalog değil, kanıt kapılı zincir: pazar yapısı → pazar yaratımı → müşteri/ICP/JTBD → konumlanma → iş modeli → GTM → büyüme → büyüme motoru → portföy → savunulabilirlik. Karar durumları canlı karar deposundan okunur."
        source={`60 çerçeve eki (salt-okunur katalog) + ${STRATEGY_FRAMEWORK_DECISIONS_KEY} (canlı karar deposu)`}
      />

      <div className="kpis">
        <KpiCard value={frameworks.length} label="Çerçeve" />
        <KpiCard value={FRAMEWORK_STAGES.length} label="Aşama" tone="alt" />
        <KpiCard value={hypotheses.length} label="Hipotez (kanıt bekliyor)" tone="warn" />
        <KpiCard value={decided.length} label="Karar verilmiş" tone={decided.length ? 'good' : 'alt'} />
      </div>

      {violations.length > 0 && (
        <div className="warnbox">
          <b>Zincir ihlali:</b>
          <ul>
            {violations.map((v, i) => (
              <li key={i}>{v}</li>
            ))}
          </ul>
        </div>
      )}

      <section className="card">
        <h2>Karar yönetimi</h2>
        <p className="desc">
          Bir çerçeveyi seçenek/hipotez/karar verildi/elendi durumuna taşıyın. Kanıt referansı ve
          karar kimliği olmadan &ldquo;{FRAMEWORK_STATUS_LABELS[FrameworkStatus.DECIDED]}&rdquo;
          kaydedilemez; ARSAM stratejisi iddiası yalnız kanıtlı ve karar kimlikli kararla mümkündür.
          Geçersiz form depoya HİÇBİR kısmi yazım yapmaz.
        </p>

        {errors.length > 0 && (
          <div role="alert" className="warnbox">
            <b>Kayıt yapılamadı</b>
            <ul>
              {errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="ent-form">
          <div className="field">
            <label htmlFor="fw-select">Çerçeve</label>
            <select
              id="fw-select"
              value={form.frameworkId}
              onChange={(e) => selectFramework(e.target.value)}
            >
              <option value="">Seçiniz…</option>
              {frameworks.map((f) => (
                <option key={f.id} value={f.id}>
                  §{f.sourceSection} · {f.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="fw-status">Durum</label>
            <select
              id="fw-status"
              value={form.status}
              onChange={(e) => set({ status: e.target.value as FrameworkStatus })}
            >
              {Object.entries(FRAMEWORK_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="fw-evidence">Kanıt referansları (her satıra bir kanıt)</label>
            <textarea
              id="fw-evidence"
              value={form.evidenceText}
              onChange={(e) => set({ evidenceText: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="fw-decision-id">Karar kimliği</label>
            <input
              id="fw-decision-id"
              type="text"
              value={form.decisionId}
              onChange={(e) => set({ decisionId: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="fw-asserted">ARSAM stratejisi iddiası</label>
            <input
              id="fw-asserted"
              type="checkbox"
              checked={form.assertedAsStrategy}
              onChange={(e) => set({ assertedAsStrategy: e.target.checked })}
            />
          </div>
          <div className="field">
            <label htmlFor="fw-note">Karar notu</label>
            <textarea
              id="fw-note"
              value={form.decisionNote}
              onChange={(e) => set({ decisionNote: e.target.value })}
            />
          </div>
        </div>

        <div className="ent-asmactions">
          <button type="button" className="btn" onClick={save}>
            Kararı kaydet
          </button>
          {status && (
            <span role="status" className="badge g">
              {status}
            </span>
          )}
        </div>
      </section>

      <section className="card">
        <h2>Aşamalar ve kanıt kapıları</h2>
        {FRAMEWORK_STAGES.map((s) => {
          const list = frameworks.filter((f) => f.stageKey === s.key);
          return (
            <Disclosure
              key={s.key}
              summary={s.title}
              meta={<span className="badge s">{list.length} çerçeve</span>}
            >
              <p className="desc">
                <b>Soru:</b> {s.question}
              </p>
              <div className="infobox">
                <b>Kanıt kapısı:</b> {s.evidenceGate}
              </div>
              <EntTable
                caption={`${s.title} — çerçeveler`}
                columns={[
                  { key: 'n', header: 'Çerçeve', render: (f) => <b>{f.name}</b> },
                  { key: 'src', header: 'Kaynak §', render: (f) => `§${f.sourceSection}`, numeric: true },
                  { key: 'i', header: 'Temel fikir', render: (f) => f.idea },
                  { key: 'w', header: 'Ne zaman', render: (f) => f.whenToUse },
                  {
                    key: 's',
                    header: 'Durum',
                    render: (f) => (
                      <span className={`badge ${statusClass(f.status)}`}>
                        {FRAMEWORK_STATUS_LABELS[f.status]}
                      </span>
                    ),
                  },
                  {
                    key: 'e',
                    header: 'Kanıt / karar',
                    render: (f) =>
                      f.evidenceRefs.length === 0 && !f.decisionId
                        ? '— (kanıt yok, ARSAM stratejisi olarak iddia edilemez)'
                        : `${f.evidenceRefs.join(', ')} ${f.decisionId ?? ''}`.trim() +
                          (f.decisionNote ? ` · Not: ${f.decisionNote}` : ''),
                  },
                  { key: 'a', header: 'ARSAM notu', render: (f) => f.arsamNote ?? '—' },
                ]}
                rows={list}
                rowKey={(f) => f.id}
              />
              {list.some((f) => f.variants.length > 0) && (
                <details className="ent-disclosure">
                  <summary>
                    <span className="ent-sum-title">Alt yaklaşımlar / varyantlar</span>
                  </summary>
                  <div className="ent-disclosure-body">
                    {list
                      .filter((f) => f.variants.length > 0)
                      .map((f) => (
                        <p key={f.id} className="desc">
                          <b>{f.name}:</b> {f.variants.join(' · ')}
                        </p>
                      ))}
                  </div>
                </details>
              )}
            </Disclosure>
          );
        })}
      </section>

      <ProvenanceBox
        title="Zincir kuralı ve bu ekranın sınırları"
        notes={[
          'Çerçeveler SEÇENEK veya HİPOTEZ’dir. Kanıt ve karar kaydı olmadan hiçbiri ARSAM stratejisi olarak iddia edilemez.',
          'Kaynak numaralandırması (§1–§60) korunmuştur; katalog salt-okunurdur, yalnız karar alanları düzenlenir.',
          'Aşama sırası kaynağın kendi "Büyük resim" haritasından birebir alınmıştır.',
          'Bu bir frontend kontrol düzlemidir: kararlar yalnızca bu tarayıcının kalıcı deposunda tutulur; gerçek sunucu tarafı RBAC yetkilendirme ve değiştirilemez (immutable) denetim kaydı YOKTUR.',
        ]}
      />
      <SourceNote refs={['60 çerçeve eki — pasted-text.txt', `${STRATEGY_FRAMEWORK_DECISIONS_KEY} (canlı karar deposu)`]} />
    </div>
  );
}
