import { useState } from 'react';
import { PageHeader } from '../../components/PageHeader';
import { KpiCard } from '../../components/KpiCard';
import {
  formationReadinessOf,
  gateFieldCompleteness,
  gateProgressSummary,
} from '../../services/enterpriseGateService';
import {
  ENTERPRISE_GATE_DECISIONS_KEY,
  effectiveEnterpriseGates,
  enterpriseGateDecisionStore,
  gateDecisionInputOf,
  gatePassageReasons,
  useEffectiveEnterpriseGates,
} from '../../services/enterpriseGateDecisionStore';
import type { EffectiveEnterpriseGate } from '../../schemas/enterpriseGateDecision';
import { GOVERNANCE_RECORDS_KEY } from '../../services/governanceRecordStore';
/**
 * Kapıya bağlı sorular CANLI BİRLEŞİK yüzeyden okunur. Ham soru kaydı
 * okunsaydı, kullanıcının cevap gönderimleri, kanıtları ve kabul kaydı bu
 * ekranda GÖRÜNMEZ kalır; kapı, soru kaydına doğrudan yazılmış — hiçbir cevap
 * ve kanıtla desteklenmeyen — bir "kabul edildi" iddiasını gerçek gibi gösterirdi.
 */
import {
  QUESTION_RESOLUTIONS_KEY,
  useEffectiveQuestions,
} from '../../services/questionResolutionStore';
import {
  APPROVAL_DELEGATIONS_KEY,
  APPROVAL_REQUESTS_KEY,
  useApprovalState,
} from '../../services/approvalStore';
import {
  MATURITY_LABELS,
  Maturity,
  READINESS_LABELS,
  ReadinessStatus,
} from '../../domain/enterprise';
import { CriterionStatus, EvidenceType, GOV_LABELS, GateStatus } from '../../domain/governance';
import { ACTION_LABELS, REQUEST_STATUS_LABELS } from '../../domain/approvals';
import { REVIEW_STATUS_LABELS } from '../../domain/questions';
import { LABELS } from '../../domain/enums';
import {
  Disclosure,
  EntTable,
  KeyValue,
  MissingList,
  ProvenanceBox,
  ReadinessBadge,
  SourceNote,
} from '../enterprise/components';

const formationClass = (r: ReadinessStatus): string =>
  r === ReadinessStatus.READY ? 'g' : r === ReadinessStatus.PARTIAL ? 'y' : r === ReadinessStatus.BLOCKED ? 'b' : 's';

/** Kriter durumu — sunum etiketleri (kanonik değer domain'de kalır). */
const CRITERION_STATUS_LABELS: Record<CriterionStatus, string> = {
  OPEN: 'Açık',
  MET: 'Karşılandı',
  NOT_MET: 'Karşılanmadı',
  WAIVED: 'Feragat edildi',
};

/**
 * Kanıt tipi — sunum etiketleri. Varsayım/tahmin/hedef seçenekleri, gerçek kanıt
 * yerine GEÇMEDİKLERİNİ etiketin kendisinde söyler; kullanıcı seçmeden önce görür.
 */
const EVIDENCE_TYPE_LABELS: Record<EvidenceType, string> = {
  KNOWN_FACT: 'Bilinen gerçek',
  EXTERNAL_DATA: 'Dış veri',
  OBSERVATION: 'Gözlem',
  STAKEHOLDER_STATEMENT: 'Paydaş beyanı',
  BEHAVIORAL_EVIDENCE: 'Davranış kanıtı',
  FINANCIAL_EVIDENCE: 'Finansal kanıt',
  EXPERT_OPINION: 'Uzman görüşü',
  ASSUMPTION: 'Varsayım — gerçek kanıt DEĞİL',
  FORECAST: 'Tahmin — gerçek kanıt DEĞİL',
  TARGET: 'Hedef — gerçek kanıt DEĞİL',
  DECISION: 'Karar kaydı',
};

/**
 * Katalogda aynı başlık bir kapıda iki kez geçebilir (örn. G1'de hem kurumsal
 * uzantıdan hem kaynak kriterinden gelen "Kırmızı çizgiler yazılı ve onaylı").
 * Etiketler birebir aynı kalsaydı iki ayrı kontrol erişilebilir adıyla ayırt
 * edilemezdi; tekrar eden başlığa sıra numarası eklenir — başlık DEĞİŞTİRİLMEZ.
 */
function uniqueLabels(titles: string[]): string[] {
  const seen = new Map<string, number>();
  return titles.map((t) => {
    const n = (seen.get(t) ?? 0) + 1;
    seen.set(t, n);
    return n === 1 ? t : `${t} (${n})`;
  });
}

// ---------------------------------------------------------------------------
// Form durumu — ham (metin) hâl; kırpma ve doğrulama KAYDETMEDE yapılır
// ---------------------------------------------------------------------------

interface CriterionRow {
  criterionId: string;
  status: CriterionStatus;
  evidenceRef: string;
  evidenceType: string;
  note: string;
}
interface FormationRow {
  itemIndex: number;
  status: ReadinessStatus;
  evidenceRef: string;
  note: string;
}
interface BlockerRow {
  blockerId: string;
  active: boolean;
  resolutionEvidenceRef: string;
  resolutionNote: string;
}
interface GateForm {
  gateId: string;
  status: GateStatus;
  maturity: Maturity;
  criteria: CriterionRow[];
  formationItems: FormationRow[];
  blockers: BlockerRow[];
  decisionNote: string;
}

const emptyForm = (): GateForm => ({
  gateId: '',
  status: GateStatus.NOT_STARTED,
  maturity: Maturity.M0,
  criteria: [],
  formationItems: [],
  blockers: [],
  decisionNote: '',
});

/** Seçilen kapının CANLI kararı forma aynen taşınır — tahmin yok. */
function formOf(gate: EffectiveEnterpriseGate): GateForm {
  const input = gateDecisionInputOf(gate);
  return {
    gateId: input.gateId,
    status: input.status,
    maturity: input.maturity,
    criteria: input.criteria.map((c) => ({
      criterionId: c.criterionId,
      status: c.status,
      evidenceRef: c.evidenceRef ?? '',
      evidenceType: c.evidenceType ?? '',
      note: c.note ?? '',
    })),
    formationItems: input.formationItems.map((f) => ({
      itemIndex: f.itemIndex,
      status: f.status,
      evidenceRef: f.evidenceRef ?? '',
      note: f.note ?? '',
    })),
    blockers: input.blockers.map((b) => ({
      blockerId: b.blockerId,
      active: b.active,
      resolutionEvidenceRef: b.resolutionEvidenceRef ?? '',
      resolutionNote: b.resolutionNote ?? '',
    })),
    decisionNote: input.decisionNote ?? '',
  };
}

const blank = (v: string): string | null => (v.trim() === '' ? null : v.trim());

export default function StrategicControlPage() {
  const gates = useEffectiveEnterpriseGates();
  const questions = useEffectiveQuestions();
  const approvals = useApprovalState();

  const [onlyBlocked, setOnlyBlocked] = useState(false);
  const [form, setForm] = useState<GateForm>(emptyForm());
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState<string>('');

  const roll = formationReadinessOf(gates);
  const prog = gateProgressSummary(gates);

  const visible = onlyBlocked ? gates.filter((g) => g.blockingRules.some((b) => b.blocks)) : gates;

  const selected = gates.find((g) => g.id === form.gateId);
  const criterionRows = selected
    ? [
        ...selected.entranceCriteria.map((c) => ({ c, kind: 'Giriş' })),
        ...selected.exitCriteria.map((c) => ({ c, kind: 'Çıkış' })),
      ]
    : [];
  const criterionLabels = uniqueLabels(criterionRows.map((r) => r.c.title));
  const formationLabels = uniqueLabels(
    selected ? selected.companyFormationReadiness.items.map((i) => i.title) : [],
  );
  const blockerLabels = uniqueLabels(selected ? selected.blockingRules.map((b) => b.rule) : []);
  const passageBlockers = selected ? gatePassageReasons(selected) : [];

  const selectGate = (id: string): void => {
    const row = gates.find((g) => g.id === id);
    setForm(row ? formOf(row) : emptyForm());
    setErrors([]);
    setSaved('');
  };

  const setCriterion = (id: string, patch: Partial<CriterionRow>): void =>
    setForm((f) => ({
      ...f,
      criteria: f.criteria.map((c) => (c.criterionId === id ? { ...c, ...patch } : c)),
    }));
  const setFormationItem = (index: number, patch: Partial<FormationRow>): void =>
    setForm((f) => ({
      ...f,
      formationItems: f.formationItems.map((i) => (i.itemIndex === index ? { ...i, ...patch } : i)),
    }));
  const setBlocker = (id: string, patch: Partial<BlockerRow>): void =>
    setForm((f) => ({
      ...f,
      blockers: f.blockers.map((b) => (b.blockerId === id ? { ...b, ...patch } : b)),
    }));

  const save = (): void => {
    if (!form.gateId) {
      // İyimser kayıt YOK: hedefsiz karar depoya hiç gitmez.
      setErrors(['Kapı: karar kaydetmek için bir kapı seçiniz.']);
      setSaved('');
      return;
    }
    try {
      const record = enterpriseGateDecisionStore.decide({
        gateId: form.gateId,
        status: form.status,
        maturity: form.maturity,
        criteria: form.criteria.map((c) => ({
          criterionId: c.criterionId,
          status: c.status,
          evidenceRef: blank(c.evidenceRef),
          evidenceType: c.evidenceType === '' ? null : (c.evidenceType as EvidenceType),
          note: blank(c.note),
        })),
        formationItems: form.formationItems.map((f) => ({
          itemIndex: f.itemIndex,
          status: f.status,
          evidenceRef: blank(f.evidenceRef),
          note: blank(f.note),
        })),
        blockers: form.blockers.map((b) => ({
          blockerId: b.blockerId,
          active: b.active,
          resolutionEvidenceRef: blank(b.resolutionEvidenceRef),
          resolutionNote: blank(b.resolutionNote),
        })),
        decisionNote: blank(form.decisionNote),
      });
      // Kırpılmış/normalleştirilmiş KALICI değerler forma geri yansıtılır:
      // kullanıcı ne yazdığını değil, neyin kaydedildiğini görür.
      const fresh = effectiveEnterpriseGates().find((g) => g.id === record.id);
      if (fresh) setForm(formOf(fresh));
      setErrors([]);
      setSaved(
        `Kapı kararı kaydedildi: ${fresh?.code ?? record.id}${fresh ? ` · ${fresh.title}` : ''}`,
      );
    } catch (err) {
      // Doğrulama ya da yazma başarısız: sahte başarı gösterilmez, sebep listelenir.
      const e = err as { issues?: string[]; message?: string };
      setErrors(e.issues ?? [e.message ?? 'Kapı kararı kaydedilemedi.']);
      setSaved('');
    }
  };

  return (
    <div className="section-gap">
      <PageHeader
        title="Stratejik Kontrol Düzlemi (G0–G12)"
        desc="Şelale kapıları; her kapı giriş/çıkış kriteri, bağımlılık, çıktı, kanıt, sahip, onaylayan, tarih, olgunluk (M0–M5), bloke kuralları ve şirket kuruluş hazırlığı ile birlikte. Kapı durumları canlı karar deposundan okunur."
        source={`src/data/gates.ts (G0–G12) + kurumsal uzantı — salt-okunur katalog · ${ENTERPRISE_GATE_DECISIONS_KEY} (canlı karar deposu)`}
      />

      <div className="kpis">
        <KpiCard value={prog.total} label="Kapı (G0–G12)" />
        <KpiCard value={prog.passed} label="Geçilen kapı" tone={prog.passed > 0 ? 'good' : 'alt'} />
        <KpiCard value={prog.blocked} label="Aktif bloke kuralı olan kapı" tone="bad" />
        <KpiCard value={prog.formationRequired} label="Kuruluş hazırlığı zorunlu kapı" tone="warn" />
      </div>

      <section className="card">
        <h2>Şirket kuruluş hazırlığı (açık, ima değil)</h2>
        <p className="desc">
          Kuruluş hazırlığı toplu durumu:{' '}
          <span className={`badge ${formationClass(roll.status)}`}>{READINESS_LABELS[roll.status]}</span>{' '}
          — zorunlu kapılar: {roll.requiredGateCodes.join(', ')}
        </p>
        <EntTable
          caption="Şirket kuruluş hazırlık maddeleri"
          columns={[
            { key: 'title', header: 'Madde', render: (i) => i.title },
            { key: 'status', header: 'Durum', render: (i) => <ReadinessBadge r={i.status} /> },
            { key: 'owner', header: 'Sahip', render: (i) => i.owner },
            { key: 'ev', header: 'Kanıt', render: (i) => i.evidenceRef ?? '— (kanıt yok)' },
            { key: 'note', header: 'Not', render: (i) => i.note ?? '—' },
          ]}
          rows={[...roll.blockedItems, ...roll.openItems, ...roll.readyItems]}
          rowKey={(i, n) => `${i.title}_${n}`}
        />
      </section>

      <section className="card">
        <h2>Kapı yönetimi</h2>
        <p className="desc">
          Seçtiğiniz kapının kriter durumunu ve kanıtını, olgunluğunu, şirket kuruluş hazırlık
          maddelerini, bloke kurallarının çözümünü ve kapı durumunu buradan yönetirsiniz. Bir bloke
          kuralı YALNIZ kanıt referansı ve gerekçe ile pasifleştirilebilir;{' '}
          &ldquo;{GOV_LABELS.gateStatus[GateStatus.PASSED]}&rdquo; durumu ise ancak zorunlu
          giriş/çıkış kriterleri GERÇEK kanıtla karşılandığında, zorunlu kuruluş hazırlığı
          tamamlandığında, aktif bloke kuralı kalmadığında ve tüm önkoşul kapılar geçildiğinde
          kaydedilir. Geçersiz form depoya HİÇBİR kısmi yazım yapmaz.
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
            <label htmlFor="gd-gate">Kapı</label>
            <select id="gd-gate" value={form.gateId} onChange={(e) => selectGate(e.target.value)}>
              <option value="">Seçiniz…</option>
              {gates.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.code} — {g.title}
                </option>
              ))}
            </select>
          </div>
        </div>

        {!selected && (
          <p className="desc">Kapı kararını düzenlemek için yukarıdan bir kapı seçiniz.</p>
        )}

        {selected && (
          <>
            <div className="ent-form">
              <div className="field">
                <label htmlFor="gd-status">Kapı durumu</label>
                <select
                  id="gd-status"
                  value={form.status}
                  onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as GateStatus }))}
                >
                  {Object.entries(GOV_LABELS.gateStatus).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="gd-maturity">Olgunluk</label>
                <select
                  id="gd-maturity"
                  value={form.maturity}
                  onChange={(e) => setForm((f) => ({ ...f, maturity: e.target.value as Maturity }))}
                >
                  {Object.entries(MATURITY_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="gd-note">Karar notu / gerekçe</label>
                <textarea
                  id="gd-note"
                  value={form.decisionNote}
                  onChange={(e) => setForm((f) => ({ ...f, decisionNote: e.target.value }))}
                />
              </div>
            </div>

            {passageBlockers.length > 0 && (
              <div className="warnbox">
                <b>Bu kapı şu anda geçirilemez — açık gerekçeler:</b>
                <ul>
                  {passageBlockers.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            )}

            <fieldset className="ent-form">
              <legend>Giriş ve çıkış kriterleri</legend>
              {criterionRows.map(({ c, kind }, n) => {
                const row = form.criteria.find((x) => x.criterionId === c.id);
                if (!row) return null;
                const name = criterionLabels[n];
                return (
                  <div key={c.id} className="field">
                    <p className="desc">
                      <b>
                        {kind} · {name}
                      </b>{' '}
                      {c.required ? '(zorunlu)' : '(zorunlu değil)'}
                    </p>
                    <label htmlFor={`${c.id}-status`}>Durum — {name}</label>
                    <select
                      id={`${c.id}-status`}
                      value={row.status}
                      onChange={(e) =>
                        setCriterion(c.id, { status: e.target.value as CriterionStatus })
                      }
                    >
                      {Object.entries(CRITERION_STATUS_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <label htmlFor={`${c.id}-ev`}>Kanıt referansı — {name}</label>
                    <input
                      id={`${c.id}-ev`}
                      type="text"
                      value={row.evidenceRef}
                      onChange={(e) => setCriterion(c.id, { evidenceRef: e.target.value })}
                    />
                    <label htmlFor={`${c.id}-evt`}>Kanıt tipi — {name}</label>
                    <select
                      id={`${c.id}-evt`}
                      value={row.evidenceType}
                      onChange={(e) => setCriterion(c.id, { evidenceType: e.target.value })}
                    >
                      <option value="">Seçiniz…</option>
                      {Object.entries(EVIDENCE_TYPE_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <label htmlFor={`${c.id}-note`}>Kriter notu — {name}</label>
                    <input
                      id={`${c.id}-note`}
                      type="text"
                      value={row.note}
                      onChange={(e) => setCriterion(c.id, { note: e.target.value })}
                    />
                  </div>
                );
              })}
            </fieldset>

            <fieldset className="ent-form">
              <legend>Şirket kuruluş hazırlık maddeleri</legend>
              {selected.companyFormationReadiness.items.length === 0 && (
                <p className="desc">Bu kapıda tanımlı kuruluş hazırlık maddesi yok.</p>
              )}
              {selected.companyFormationReadiness.items.map((_item, n) => {
                const row = form.formationItems.find((x) => x.itemIndex === n);
                if (!row) return null;
                const name = formationLabels[n];
                return (
                  <div key={`${selected.id}-f-${n}`} className="field">
                    <label htmlFor={`gd-f-${selected.id}-${n}-status`}>
                      Kuruluş maddesi durumu — {name}
                    </label>
                    <select
                      id={`gd-f-${selected.id}-${n}-status`}
                      value={row.status}
                      onChange={(e) =>
                        setFormationItem(n, { status: e.target.value as ReadinessStatus })
                      }
                    >
                      {Object.entries(READINESS_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <label htmlFor={`gd-f-${selected.id}-${n}-ev`}>
                      Kuruluş maddesi kanıtı — {name}
                    </label>
                    <input
                      id={`gd-f-${selected.id}-${n}-ev`}
                      type="text"
                      value={row.evidenceRef}
                      onChange={(e) => setFormationItem(n, { evidenceRef: e.target.value })}
                    />
                  </div>
                );
              })}
            </fieldset>

            <fieldset className="ent-form">
              <legend>Bloke kuralları ve çözümleri</legend>
              {selected.blockingRules.map((b, n) => {
                const row = form.blockers.find((x) => x.blockerId === b.id);
                if (!row) return null;
                const name = blockerLabels[n];
                return (
                  <div key={b.id} className="field">
                    <p className="desc">
                      <b>Gerekçe:</b> {b.rationale}
                    </p>
                    <label htmlFor={`${b.id}-active`}>Bloke kuralı aktif — {name}</label>
                    <input
                      id={`${b.id}-active`}
                      type="checkbox"
                      checked={row.active}
                      onChange={(e) => setBlocker(b.id, { active: e.target.checked })}
                    />
                    <label htmlFor={`${b.id}-ev`}>Bloke çözüm kanıtı — {name}</label>
                    <input
                      id={`${b.id}-ev`}
                      type="text"
                      value={row.resolutionEvidenceRef}
                      onChange={(e) => setBlocker(b.id, { resolutionEvidenceRef: e.target.value })}
                    />
                    <label htmlFor={`${b.id}-note`}>Bloke çözüm gerekçesi — {name}</label>
                    <input
                      id={`${b.id}-note`}
                      type="text"
                      value={row.resolutionNote}
                      onChange={(e) => setBlocker(b.id, { resolutionNote: e.target.value })}
                    />
                  </div>
                );
              })}
            </fieldset>
          </>
        )}

        <div className="ent-asmactions">
          <button type="button" className="btn" onClick={save}>
            Kapı kararını kaydet
          </button>
          {saved && (
            <span role="status" className="badge g">
              {saved}
            </span>
          )}
        </div>
      </section>

      <div className="filterbar">
        <label className="chk">
          <input
            type="checkbox"
            checked={onlyBlocked}
            onChange={(e) => setOnlyBlocked(e.target.checked)}
          />
          Yalnız aktif bloke kuralı olan kapılar
        </label>
        <span className="desc">{visible.length} kapı gösteriliyor</span>
      </div>

      <section className="card">
        <h2>Kapılar</h2>
        {visible.map((g) => {
          const missing = gateFieldCompleteness(g).missing;
          const gateQuestions = questions.filter((q) => q.gateCode === g.code);
          return (
            <Disclosure
              key={g.id}
              summary={`${g.code} · ${g.title}`}
              meta={
                <>
                  <span className="badge s">{GOV_LABELS.gateStatus[g.status]}</span>{' '}
                  <span className="badge n">{MATURITY_LABELS[g.maturity]}</span>{' '}
                  <ReadinessBadge r={g.companyFormationReadiness.status} />
                </>
              }
            >
              <p className="desc">{g.purpose}</p>

              <KeyValue
                pairs={[
                  ['Sahip', `${g.ownerName} (${LABELS.role[g.ownerRole]})`],
                  ['Hesap veren (Accountable)', LABELS.role[g.accountableRole]],
                  ['Onaylayan', `${g.approverName} (${LABELS.role[g.approverRole]})`],
                  ['Son tarih', g.dueDate ?? '—'],
                  ['Gözden geçirme', g.reviewDate ?? '—'],
                  ['Olgunluk', MATURITY_LABELS[g.maturity]],
                  ['Bağımlılıklar', g.dependencies.length ? g.dependencies.join(', ') : 'yok (ilk kapı)'],
                  ['Kanıt özeti', g.evidenceSummary],
                  ['Karar kaynağı', g.decisionProvenance === 'USER' ? 'Kullanıcı kararı' : 'Tohum verisi'],
                  ['Karar notu', g.decisionNote ?? '—'],
                ]}
              />

              <h3>Şirket kuruluş hazırlığı</h3>
              <p className="desc">
                Zorunlu mu: <b>{g.companyFormationReadiness.required ? 'EVET' : 'hayır'}</b> ·{' '}
                <ReadinessBadge r={g.companyFormationReadiness.status} />
              </p>
              <p className="desc">{g.companyFormationReadiness.note}</p>
              {g.companyFormationReadiness.items.length > 0 && (
                <EntTable
                  caption={`${g.code} kuruluş hazırlık maddeleri`}
                  columns={[
                    { key: 't', header: 'Madde', render: (i) => i.title },
                    { key: 's', header: 'Durum', render: (i) => <ReadinessBadge r={i.status} /> },
                    { key: 'o', header: 'Sahip', render: (i) => i.owner },
                    { key: 'e', header: 'Kanıt', render: (i) => i.evidenceRef ?? '—' },
                  ]}
                  rows={g.companyFormationReadiness.items}
                  rowKey={(_i, n) => `${g.id}_f_${n}`}
                />
              )}

              <h3>Giriş kriterleri</h3>
              <EntTable
                caption={`${g.code} giriş kriterleri`}
                columns={[
                  { key: 't', header: 'Kriter', render: (c) => c.title },
                  { key: 's', header: 'Durum', render: (c) => CRITERION_STATUS_LABELS[c.status] },
                  { key: 'e', header: 'Kanıt', render: (c) => c.evidenceId ?? '— (kanıt yok)' },
                  {
                    key: 'et',
                    header: 'Kanıt tipi',
                    render: (c) => (c.evidenceType ? EVIDENCE_TYPE_LABELS[c.evidenceType] : '—'),
                  },
                ]}
                rows={g.entranceCriteria}
                rowKey={(c) => c.id}
              />

              <h3>Çıkış kriterleri</h3>
              <EntTable
                caption={`${g.code} çıkış kriterleri`}
                columns={[
                  { key: 't', header: 'Kriter', render: (c) => c.title },
                  { key: 'r', header: 'Zorunlu', render: (c) => (c.required ? 'Evet' : 'Hayır') },
                  { key: 's', header: 'Durum', render: (c) => CRITERION_STATUS_LABELS[c.status] },
                  { key: 'e', header: 'Kanıt', render: (c) => c.evidenceId ?? '— (kanıt yok)' },
                  {
                    key: 'et',
                    header: 'Kanıt tipi',
                    render: (c) => (c.evidenceType ? EVIDENCE_TYPE_LABELS[c.evidenceType] : '—'),
                  },
                ]}
                rows={g.exitCriteria}
                rowKey={(c) => c.id}
              />

              <h3>Çıktılar (deliverables)</h3>
              <ul className="ent-list">
                {g.deliverableSummary.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>

              <h3>Bloke kuralları</h3>
              <EntTable
                caption={`${g.code} bloke kuralları`}
                columns={[
                  { key: 'r', header: 'Kural', render: (b) => b.rule },
                  { key: 'b', header: 'Aktif mi', render: (b) => (b.blocks ? 'BLOKE' : 'pasif') },
                  { key: 'g', header: 'Gerekçe', render: (b) => b.rationale },
                  {
                    key: 'c',
                    header: 'Çözüm kaydı',
                    render: (b) =>
                      b.blocks
                        ? '— (açık)'
                        : `${b.resolutionEvidenceRef ?? '—'} · ${b.resolutionNote ?? '—'}`,
                  },
                ]}
                rows={g.blockingRules}
                rowKey={(b) => b.id}
              />

              <h3>Bu kapıya bağlı canlı kurumsal soru kayıtları</h3>
              <EntTable
                caption={`${g.code} — canlı kurumsal soru kayıtları`}
                columns={[
                  { key: 'q', header: 'Soru', render: (q) => q.question },
                  { key: 'o', header: 'Sahip', render: (q) => q.owner },
                  { key: 'r', header: 'Durum', render: (q) => REVIEW_STATUS_LABELS[q.reviewStatus] },
                  { key: 'e', header: 'Kanıt gereksinimi', render: (q) => q.evidenceRequirement },
                  { key: 'd', header: 'Son tarih', render: (q) => q.dueDate ?? '—' },
                ]}
                rows={gateQuestions}
                rowKey={(q) => q.id}
                empty="Bu kapıya bağlı canlı soru kaydı yok."
              />

              {g.code === 'G7' && (
                <>
                  <h3>G7 — canlı onay ve yetki devri bağları</h3>
                  <p className="desc">
                    Bu bağlar SALT-OKUNURDUR ve yalnızca bu tarayıcının kalıcı deposundan okunur;
                    yetkilendirme, sunucu tarafı RBAC ya da değiştirilemez denetim kaydı İDDİA
                    EDİLMEZ. Kayıtlar bu ekrandan değiştirilmez.
                  </p>
                  <EntTable
                    caption="G7 — canlı yetki devri (vekâlet) kayıtları"
                    columns={[
                      { key: 'f', header: 'Devreden', render: (d) => d.fromName },
                      { key: 't', header: 'Devralan', render: (d) => d.toName },
                      {
                        key: 'm',
                        header: 'Üst sınır (₺)',
                        render: (d) => d.maxAmount.toLocaleString('tr-TR'),
                        numeric: true,
                      },
                      {
                        key: 'v',
                        header: 'Geçerlilik',
                        render: (d) => `${d.validFrom} → ${d.validTo ?? 'süresiz'}`,
                      },
                      { key: 'r', header: 'Gerekçe', render: (d) => d.reason },
                    ]}
                    rows={approvals.delegations}
                    rowKey={(d) => d.id}
                    empty="Canlı vekâlet kaydı yok."
                  />
                  <EntTable
                    caption="G7 — canlı harcama talebi ve onay olayı durumu"
                    columns={[
                      { key: 'id', header: 'Talep', render: (r) => r.id },
                      { key: 't', header: 'Başlık', render: (r) => r.title },
                      {
                        key: 'a',
                        header: 'Tutar (₺)',
                        render: (r) => r.amount.toLocaleString('tr-TR'),
                        numeric: true,
                      },
                      { key: 's', header: 'Durum', render: (r) => REQUEST_STATUS_LABELS[r.status] },
                      {
                        key: 'e',
                        header: 'Son onay olayı',
                        render: (r) => {
                          const own = approvals.events.filter((e) => e.requestId === r.id);
                          const last = own.length > 0 ? own[own.length - 1] : undefined;
                          return last
                            ? `${ACTION_LABELS[last.action]} · ${last.at} · ${last.actor}`
                            : '—';
                        },
                      },
                    ]}
                    rows={approvals.requests}
                    rowKey={(r) => r.id}
                    empty="Canlı harcama talebi yok."
                  />
                </>
              )}

              <MissingList title="Eksik alanlar" items={missing} />
            </Disclosure>
          );
        })}
      </section>

      <ProvenanceBox
        title="Kanıt kuralı ve bu ekranın sınırları"
        notes={[
          'Varsayım, tahmin ve hedef gerçek (factual) kanıt yerine geçemez — kapı bu kanıtla geçirilemez.',
          'Kapı grafiği döngüsüzdür; ön koşul kapı geçilmeden bağımlı kapı geçilemez.',
          'Şirket kuruluş hazırlığı zorunlu olan kapılarda hazırlık tamamlanmadan geçiş yapılamaz.',
          'Bloke kuralı yalnız kanıt referansı ve gerekçe ile pasifleştirilebilir; kapı kararı geriye alınırken gerekçe zorunludur.',
          'Kapı kataloğu (G0–G12 kimlikleri, başlıkları, bağımlılıkları) salt-okunurdur; bu ekran yalnız karar alanlarını yazar.',
          'Kanıt referansı KULLANICI GİRDİSİDİR: dış bir sistemde doğrulanmış gerçek sayılmaz. Kararlar yalnız bu tarayıcının kalıcı deposunda tutulur; sunucu tarafı işlem, RBAC ve değiştirilemez denetim kaydı YOKTUR.',
        ]}
      />

      <SourceNote
        refs={[
          'src/data/gates.ts',
          'src/data/enterpriseGates.ts',
          '_strategic.json',
          `${ENTERPRISE_GATE_DECISIONS_KEY} (canlı kapı karar deposu)`,
          `${GOVERNANCE_RECORDS_KEY} (canlı soru kayıtları)`,
          `${QUESTION_RESOLUTIONS_KEY} (canlı soru çözüm ve kanıt deposu)`,
          `${APPROVAL_DELEGATIONS_KEY} · ${APPROVAL_REQUESTS_KEY} (canlı onay bağları)`,
        ]}
      />
    </div>
  );
}
