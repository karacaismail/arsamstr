import { useState } from 'react';
import { PageHeader } from '../../components/PageHeader';
import { KpiCard } from '../../components/KpiCard';
import { AUTHORITY, STRATEGY_PILLARS, STRATEGY_VALUES } from '../../data/strategyClaims';
import { GOVERNANCE_CHAIN } from '../../data/raci';
import {
  CLAIM_LABELS,
  CONFIDENCE_LABELS,
  ClaimType,
  Confidence,
  claimCompleteness,
} from '../../domain/claims';
import {
  ClaimVerificationStatus,
  VERIFICATION_STATUS_LABELS,
  strategyClaimCounts,
  strategyClaimDecisionInputOf,
  strategyClaimViolations,
  type EffectiveStrategyClaim,
} from '../../schemas/strategyClaimDecision';
import {
  STRATEGY_CLAIM_DECISIONS_KEY,
  strategyClaimDecisionStore,
  useEffectiveStrategyClaims,
} from '../../services/strategyClaimDecisionStore';
import {
  ClaimBadge,
  Disclosure,
  EntTable,
  KeyValue,
  MissingList,
  ProvenanceBox,
  SourceNote,
} from '../enterprise/components';

const TYPES = Object.values(ClaimType);

const verificationClass = (s: ClaimVerificationStatus): string =>
  s === ClaimVerificationStatus.VERIFIED
    ? 'g'
    : s === ClaimVerificationStatus.REJECTED
      ? 'b'
      : s === ClaimVerificationStatus.IN_VERIFICATION || s === ClaimVerificationStatus.REOPENED
        ? 'y'
        : 's';

/** Formun ham (metin) hâli — ayrıştırma ve doğrulama KAYDETMEDE yapılır. */
interface ClaimForm {
  claimId: string;
  claimType: ClaimType;
  confidence: Confidence;
  verificationStatus: ClaimVerificationStatus;
  sourceText: string;
  evidenceText: string;
  owner: string;
  reviewer: string;
  approver: string;
  reviewDate: string;
  verificationRationale: string;
  rejectionRationale: string;
  reopenRationale: string;
  transitionActor: string;
  transitionNote: string;
}

const emptyForm = (): ClaimForm => ({
  claimId: '',
  claimType: ClaimType.ASSUMPTION,
  confidence: Confidence.LOW,
  verificationStatus: ClaimVerificationStatus.UNVERIFIED,
  sourceText: '',
  evidenceText: '',
  owner: '',
  reviewer: '',
  approver: '',
  reviewDate: '',
  verificationRationale: '',
  rejectionRationale: '',
  reopenRationale: '',
  transitionActor: '',
  transitionNote: '',
});

/** Seçilen iddianın CANLI karar kaydı forma aynen taşınır — tahmin yok. */
const formOf = (c: EffectiveStrategyClaim): ClaimForm => ({
  claimId: c.id,
  claimType: c.claimType,
  confidence: c.confidence,
  verificationStatus: c.verificationStatus,
  sourceText: c.sourceRefs.join('\n'),
  evidenceText: c.evidenceRefs.join('\n'),
  owner: c.owner,
  reviewer: c.reviewer,
  approver: c.approver,
  reviewDate: c.reviewDate ?? '',
  verificationRationale: c.verificationRationale ?? '',
  rejectionRationale: c.rejectionRationale ?? '',
  reopenRationale: c.reopenRationale ?? '',
  transitionActor: '',
  transitionNote: '',
});

const lines = (v: string): string[] => v.split('\n');
const nullIfBlank = (v: string): string | null => (v.trim() === '' ? null : v);

/**
 * Gerçek Strateji — İDDİA DOĞRULAMA VE KARAR YAŞAM DÖNGÜSÜ ekranı.
 *
 * Kaynak, statik `STRATEGY_CLAIMS` katalogu DEĞİL, CANLI BİRLEŞİK listedir:
 * ifade metni, kaynak künyesi, sütun bağı ve notlar katalogda salt-okunur
 * kalır; doğrulama durumu, kaynak/kanıt referansları, sahip/inceleyen/onaylayan,
 * gerekçeler ve karar geçmişi `arsam.strategyClaimDecisions.v1` içindeki ayrı,
 * tipli ve fail-closed overlay'de yaşar.
 */
export default function RealStrategyPage() {
  const claims = useEffectiveStrategyClaims();
  const counts = strategyClaimCounts(claims);
  const violations = strategyClaimViolations(claims);

  const [type, setType] = useState<string>('ALL');
  const [form, setForm] = useState<ClaimForm>(emptyForm());
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState<string>('');

  const visible = type === 'ALL' ? claims : claims.filter((c) => c.claimType === type);
  const byId = (id: string): EffectiveStrategyClaim | undefined => claims.find((c) => c.id === id);
  const vision = byId('claim_vision');
  const mission = byId('claim_mission');

  const set = (patch: Partial<ClaimForm>): void => setForm((f) => ({ ...f, ...patch }));

  const selectClaim = (id: string): void => {
    const row = byId(id);
    setForm(row ? formOf(row) : { ...emptyForm(), claimId: id });
    setErrors([]);
    setSaved('');
  };

  const save = (): void => {
    if (!form.claimId) {
      // İyimser kayıt YOK: hedefsiz karar depoya hiç gitmez.
      setErrors(['Doğrulanacak iddia: karar kaydetmek için bir iddia seçiniz.']);
      setSaved('');
      return;
    }
    const row = byId(form.claimId);
    try {
      const record = strategyClaimDecisionStore.decide({
        ...strategyClaimDecisionInputOf(
          row ?? ({ id: form.claimId } as unknown as EffectiveStrategyClaim),
        ),
        claimId: form.claimId,
        claimType: form.claimType,
        confidence: form.confidence,
        verificationStatus: form.verificationStatus,
        sourceRefs: lines(form.sourceText),
        evidenceRefs: lines(form.evidenceText),
        owner: form.owner,
        reviewer: form.reviewer,
        approver: form.approver,
        reviewDate: nullIfBlank(form.reviewDate),
        verificationRationale: nullIfBlank(form.verificationRationale),
        rejectionRationale: nullIfBlank(form.rejectionRationale),
        reopenRationale: nullIfBlank(form.reopenRationale),
        transitionActor: form.transitionActor,
        transitionNote: nullIfBlank(form.transitionNote),
      });
      const title = byId(record.id)?.statement.slice(0, 60) ?? record.id;
      setErrors([]);
      setSaved(`İddia kararı kaydedildi: ${title}`);
      set({ transitionActor: '', transitionNote: '' });
    } catch (err) {
      // Yazma ya da doğrulama başarısız: sahte başarı gösterilmez, sebep listelenir.
      const e = err as { issues?: string[]; message?: string };
      setErrors(e.issues ?? [e.message ?? 'İddia kararı kaydedilemedi.']);
      setSaved('');
    }
  };

  const claimLine = (c: EffectiveStrategyClaim | undefined): string =>
    c
      ? `Kaynak: ${c.source.system} → ${c.source.ref} · Sahip: ${c.owner || '— (sahip yok)'} · ` +
        `Gözden geçirme: ${c.reviewDate ?? '—'} · Doğrulama: ${
          VERIFICATION_STATUS_LABELS[c.verificationStatus]
        }`
      : '—';

  return (
    <div className="section-gap">
      <PageHeader
        title="Gerçek Strateji"
        desc="Kanonik vizyon, misyon, değerler ve stratejik sütunlar korunur; her ifade gerçek / varsayım / hedef / tahmin / karar olarak tiplenir, güven ve kaynak taşır. Doğrulama durumu, kanıt, inceleyen/onaylayan ve karar geçmişi canlı doğrulama deposundan okunur."
        source="_strategic.json (salt-okunur kanonik kaynak) + canlı iddia doğrulama deposu"
      />

      <div className="kpis">
        <KpiCard value={counts.total} label="Stratejik iddia" />
        <KpiCard value={counts.unverified} label="Doğrulanmamış" tone="alt" />
        <KpiCard value={counts.inVerification} label="Doğrulama sürecinde" tone="warn" />
        <KpiCard
          value={counts.verified}
          label="Doğrulanan"
          tone={counts.verified ? 'good' : 'alt'}
        />
        <KpiCard value={counts.rejected} label="Reddedilen" tone="bad" />
        <KpiCard
          value={counts.nonFactualClaims}
          label="Varsayım / hedef / tahmin"
          tone="warn"
        />
        <KpiCard
          value={counts.evidenceGaps}
          label="Kanıt referansı eksik"
          tone={counts.evidenceGaps ? 'warn' : 'good'}
        />
      </div>

      <div className="warnbox">
        <b>Varsayım, hedef ve tahmin bir iddia olarak DOĞRULANAMAZ.</b> Bunlar gerçek kanıt yerine
        geçmez; &ldquo;{VERIFICATION_STATUS_LABELS.VERIFIED}&rdquo; rozeti taşısalardı hedefler
        gerçekleşmiş gibi okunurdu. Hiçbir iddia, kanıtı ve doğrulama kaynağı olmadan
        &ldquo;{CLAIM_LABELS.FACT}&rdquo; olarak tiplenemez.
      </div>

      <section className="card">
        <h2>İddia doğrulama yönetimi</h2>
        <p className="desc">
          Bir iddiayı seçin; doğrulama kaynağı ve kanıt referanslarını girin, sahip/inceleyen/
          onaylayanı atayın ve doğrulama durumunu taşıyın. Referans alanlarında{' '}
          <b>her satıra bir referans</b> yazılır. Durum zinciri dardır:{' '}
          {VERIFICATION_STATUS_LABELS.UNVERIFIED} → {VERIFICATION_STATUS_LABELS.IN_VERIFICATION} →{' '}
          {VERIFICATION_STATUS_LABELS.VERIFIED} veya {VERIFICATION_STATUS_LABELS.REJECTED}; kapanmış
          bir karar yalnız <b>gerekçeyle</b> yeniden açılır. Karar geçmişi{' '}
          <b>yalnızca uzatılabilir</b>. Geçersiz form depoya <b>hiçbir kısmi yazım</b> yapmaz.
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
            <label htmlFor="sc-select">Doğrulanacak iddia</label>
            <select id="sc-select" value={form.claimId} onChange={(e) => selectClaim(e.target.value)}>
              <option value="">Seçiniz…</option>
              {claims.map((c) => (
                <option key={c.id} value={c.id}>
                  {CLAIM_LABELS[c.claimType]} · {c.statement.slice(0, 70)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="sc-type">İddia tipi (yeniden tipleme)</label>
            <select
              id="sc-type"
              value={form.claimType}
              onChange={(e) => set({ claimType: e.target.value as ClaimType })}
            >
              {Object.entries(CLAIM_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="sc-confidence">Güven düzeyi</label>
            <select
              id="sc-confidence"
              value={form.confidence}
              onChange={(e) => set({ confidence: e.target.value as Confidence })}
            >
              {Object.entries(CONFIDENCE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="sc-sources">Kaynak referansları</label>
            <textarea
              id="sc-sources"
              className="ent-asmtextarea"
              value={form.sourceText}
              onChange={(e) => set({ sourceText: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="sc-evidence">Kanıt referansları</label>
            <textarea
              id="sc-evidence"
              className="ent-asmtextarea"
              value={form.evidenceText}
              onChange={(e) => set({ evidenceText: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="sc-owner">Sahip</label>
            <input
              id="sc-owner"
              type="text"
              value={form.owner}
              onChange={(e) => set({ owner: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="sc-reviewer">İnceleyen</label>
            <input
              id="sc-reviewer"
              type="text"
              value={form.reviewer}
              onChange={(e) => set({ reviewer: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="sc-approver">Onaylayan</label>
            <input
              id="sc-approver"
              type="text"
              value={form.approver}
              onChange={(e) => set({ approver: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="sc-review-date">Gözden geçirme tarihi</label>
            <input
              id="sc-review-date"
              type="text"
              value={form.reviewDate}
              onChange={(e) => set({ reviewDate: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="sc-status">Doğrulama durumu</label>
            <select
              id="sc-status"
              value={form.verificationStatus}
              onChange={(e) =>
                set({ verificationStatus: e.target.value as ClaimVerificationStatus })
              }
            >
              {Object.entries(VERIFICATION_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="sc-actor">Durum değişikliğini yapan</label>
            <input
              id="sc-actor"
              type="text"
              value={form.transitionActor}
              onChange={(e) => set({ transitionActor: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="sc-transition-note">Durum değişikliği notu</label>
            <textarea
              id="sc-transition-note"
              className="ent-asmtextarea"
              value={form.transitionNote}
              onChange={(e) => set({ transitionNote: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="sc-verify-note">Doğrulama gerekçesi</label>
            <textarea
              id="sc-verify-note"
              className="ent-asmtextarea"
              value={form.verificationRationale}
              onChange={(e) => set({ verificationRationale: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="sc-reject-note">Ret gerekçesi</label>
            <textarea
              id="sc-reject-note"
              className="ent-asmtextarea"
              value={form.rejectionRationale}
              onChange={(e) => set({ rejectionRationale: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="sc-reopen-note">Yeniden açma gerekçesi</label>
            <textarea
              id="sc-reopen-note"
              className="ent-asmtextarea"
              value={form.reopenRationale}
              onChange={(e) => set({ reopenRationale: e.target.value })}
            />
          </div>
        </div>

        <div className="ent-asmactions">
          <button type="button" className="btn" onClick={save}>
            İddia kararını kaydet
          </button>
          {saved && (
            <span role="status" className="badge g">
              {saved}
            </span>
          )}
        </div>
      </section>

      <MissingList title="Doğrulama ihlalleri — desteklenmemiş iddia ve tip çelişkileri" items={violations} />

      <section className="card">
        <h2>Vizyon</h2>
        <p>
          {vision && <ClaimBadge t={vision.claimType} c={vision.confidence} />}{' '}
          {vision && (
            <span className={`badge ${verificationClass(vision.verificationStatus)}`}>
              {VERIFICATION_STATUS_LABELS[vision.verificationStatus]}
            </span>
          )}
        </p>
        <p>{vision?.statement ?? '—'}</p>
        <p className="desc">{claimLine(vision)}</p>

        <h2>Misyon</h2>
        <p>
          {mission && <ClaimBadge t={mission.claimType} c={mission.confidence} />}{' '}
          {mission && (
            <span className={`badge ${verificationClass(mission.verificationStatus)}`}>
              {VERIFICATION_STATUS_LABELS[mission.verificationStatus]}
            </span>
          )}
        </p>
        <p>{mission?.statement ?? '—'}</p>
        <p className="desc">{claimLine(mission)}</p>
      </section>

      <section className="card">
        <h2>Değerler</h2>
        <EntTable
          caption="Kanonik değerler (_strategic.json → values)"
          columns={[
            { key: 'k', header: 'Değer', render: (v) => <b>{v.key}</b> },
            { key: 'd', header: 'Açıklama', render: (v) => v.desc },
          ]}
          rows={STRATEGY_VALUES}
          rowKey={(v) => v.key}
        />
      </section>

      <section className="card">
        <h2>Stratejik sütunlar (5)</h2>
        {STRATEGY_PILLARS.map((p) => (
          <Disclosure
            key={p.no}
            summary={`${p.no} · ${p.title}`}
            meta={<span className="badge y">Hedef: {p.goal}</span>}
          >
            <p>{p.desc}</p>
            <p className="desc">
              Metrik: <b>{p.metric}</b> · Veri referansı: {p.dataRef}
            </p>
            <EntTable
              caption={`${p.title} — bağlı iddialar`}
              columns={[
                { key: 's', header: 'İfade', render: (c) => c.statement },
                { key: 't', header: 'Tip', render: (c) => <ClaimBadge t={c.claimType} c={c.confidence} /> },
                {
                  key: 'v',
                  header: 'Doğrulama',
                  render: (c) => (
                    <span className={`badge ${verificationClass(c.verificationStatus)}`}>
                      {VERIFICATION_STATUS_LABELS[c.verificationStatus]}
                    </span>
                  ),
                },
                { key: 'src', header: 'Katalog kaynağı', render: (c) => `${c.source.system} → ${c.source.ref}` },
                {
                  key: 'e',
                  header: 'Kanıt',
                  render: (c) => (c.evidenceRefs.length ? c.evidenceRefs.join(', ') : '— (kanıt yok)'),
                },
              ]}
              rows={claims.filter((c) => p.claimIds.includes(c.id))}
              rowKey={(c) => c.id}
              empty="Bu sütun için tiplenmiş iddia yok."
            />
          </Disclosure>
        ))}
      </section>

      <section className="card">
        <h2>Tüm iddialar</h2>
        <div className="filterbar">
          <label>
            İddia tipi
            <select value={type} onChange={(e) => setType(e.target.value)}>
              <option value="ALL">Tümü</option>
              {TYPES.map((t) => (
                <option key={t} value={t}>
                  {CLAIM_LABELS[t]}
                </option>
              ))}
            </select>
          </label>
          <span className="desc">{visible.length} iddia</span>
        </div>
        <EntTable
          caption="Stratejik iddialar — tip, güven, doğrulama durumu, kaynak, kanıt ve eksik alanlar"
          columns={[
            { key: 's', header: 'İfade', render: (c) => c.statement },
            { key: 't', header: 'Tip / güven', render: (c) => <ClaimBadge t={c.claimType} c={c.confidence} /> },
            {
              key: 'v',
              header: 'Doğrulama',
              render: (c) => (
                <span className={`badge ${verificationClass(c.verificationStatus)}`}>
                  {VERIFICATION_STATUS_LABELS[c.verificationStatus]}
                </span>
              ),
            },
            { key: 'o', header: 'Sahip', render: (c) => c.owner || '— (sahip yok)' },
            { key: 'rv', header: 'İnceleyen', render: (c) => c.reviewer || '— (atanmadı)' },
            { key: 'ap', header: 'Onaylayan', render: (c) => c.approver || '— (atanmadı)' },
            { key: 'src', header: 'Katalog kaynağı', render: (c) => `${c.source.system} → ${c.source.ref}` },
            {
              key: 'vs',
              header: 'Doğrulama kaynağı',
              render: (c) => (c.sourceRefs.length ? c.sourceRefs.join(', ') : '— (kaynak yok)'),
            },
            {
              key: 'e',
              header: 'Kanıt',
              render: (c) => (c.evidenceRefs.length ? c.evidenceRefs.join(', ') : '— (kanıt yok)'),
            },
            {
              key: 'm',
              header: 'Eksik',
              render: (c) => {
                const m = claimCompleteness(c).missing;
                return m.length === 0 ? 'Tam' : m.join(', ');
              },
            },
          ]}
          rows={visible}
          rowKey={(c) => c.id}
        />
      </section>

      <section className="card">
        <h2>İddia karar detayları</h2>
        {visible.map((c) => (
          <Disclosure
            key={c.id}
            summary={`${CLAIM_LABELS[c.claimType]} — ${c.statement.slice(0, 80)}`}
            meta={
              <span className={`badge ${verificationClass(c.verificationStatus)}`}>
                {VERIFICATION_STATUS_LABELS[c.verificationStatus]}
              </span>
            }
          >
            <KeyValue
              pairs={[
                ['İfade', c.statement],
                ['Tip / güven', `${CLAIM_LABELS[c.claimType]} · ${CONFIDENCE_LABELS[c.confidence]}`],
                [
                  'Katalog kaynağı',
                  `${c.source.system} → ${c.source.ref} · ${
                    c.source.verified ? 'doğrulanmış kaynak' : 'doğrulanmamış kaynak'
                  }`,
                ],
                [
                  'Doğrulama kaynakları',
                  c.sourceRefs.length ? c.sourceRefs.join(', ') : '— (kaynak yok)',
                ],
                ['Kanıt referansları', c.evidenceRefs.length ? c.evidenceRefs.join(', ') : '— (kanıt yok)'],
                ['Sahip', c.owner || '— (sahip yok)'],
                ['İnceleyen', c.reviewer || '— (atanmadı)'],
                ['Onaylayan', c.approver || '— (atanmadı)'],
                ['Gözden geçirme tarihi', c.reviewDate ?? '—'],
                ['Doğrulama gerekçesi', c.verificationRationale ?? '—'],
                ['Ret gerekçesi', c.rejectionRationale ?? '—'],
                ['Yeniden açma gerekçesi', c.reopenRationale ?? '—'],
                ['Katalog notu', c.notes ?? '—'],
                [
                  'Karar kaydı',
                  `${
                    c.decisionProvenance === 'USER' ? 'Kullanıcı kararı' : 'Tohum (karar verilmedi)'
                  } · ${c.decisionUpdatedAt}`,
                ],
              ]}
            />
            <EntTable
              caption={`Karar geçmişi — ${c.id}`}
              columns={[
                { key: 'n', header: 'Sıra', render: (h) => h.seq, numeric: true },
                { key: 'f', header: 'Önceki durum', render: (h) => VERIFICATION_STATUS_LABELS[h.from] },
                { key: 't', header: 'Yeni durum', render: (h) => VERIFICATION_STATUS_LABELS[h.to] },
                { key: 'a', header: 'Yapan', render: (h) => h.actor },
                { key: 'r', header: 'Gerekçe', render: (h) => h.rationale ?? '—' },
                { key: 'd', header: 'Zaman', render: (h) => h.at },
                { key: 'nt', header: 'Not', render: (h) => h.note ?? '—' },
              ]}
              rows={c.history}
              rowKey={(h) => `${c.id}-${h.seq}`}
              empty="Henüz durum geçişi yok."
            />
          </Disclosure>
        ))}
      </section>

      <section className="card">
        <h2>Yönetişim zinciri</h2>
        <EntTable
          caption="Vizyon → Misyon → Değerler → Strateji → Kültür → Sinerji → İletişim"
          columns={[
            { key: 'st', header: 'Adım', render: (s) => <b>{s.step}</b> },
            { key: 'l', header: 'İfade', render: (s) => s.line },
            { key: 'o', header: 'Sahip', render: (s) => s.owner },
          ]}
          rows={[...GOVERNANCE_CHAIN]}
          rowKey={(s) => s.step}
        />
      </section>

      <section className="card">
        <h2>Yetki ayrımı</h2>
        <p className="desc">{AUTHORITY.principle}</p>
        <p className="desc">
          <b>Test:</b> {AUTHORITY.test}
        </p>
        <Disclosure summary={AUTHORITY.kume1.title}>
          <ul className="ent-list">
            {AUTHORITY.kume1.items.map((i, n) => (
              <li key={n}>{i}</li>
            ))}
          </ul>
        </Disclosure>
        <Disclosure summary={AUTHORITY.kume2.title}>
          <ul className="ent-list">
            {AUTHORITY.kume2.items.map((i, n) => (
              <li key={n}>{i}</li>
            ))}
          </ul>
        </Disclosure>
        <MissingList title="Gri alan — karar sahibi netleştirilmeli" items={[...AUTHORITY.grayZone]} />
        <div className="warnbox">{AUTHORITY.redFlag}</div>
      </section>

      <ProvenanceBox
        title="Kaynak kalitesi, doğrulama kaydı ve sınırlar"
        notes={[
          'Vizyon ve misyon metinleri _strategic.json’dan değiştirilmeden alınmıştır; bu ekran onları düzenlemez.',
          'Sütun hedefleri (%10 pazar payı, %86 net marj, Şub 2027 başabaş) HEDEF/TAHMİN’dir; gerçekleşen değildir ve doğrulanabilir bir olgu olarak kaydedilemez.',
          'Doğrulanmamış kaynakla FACT iddiası kurulamaz — böyle bir kayıt "eksik" olarak işaretlenir ve model kontrolünde ihlal olarak görünür.',
          'Bu ekran 60 stratejik ÇERÇEVENİN karar deposundan (Çerçeve Zinciri) AYRIDIR: burada _strategic.json kaynaklı 14 stratejik İDDİA doğrulanır. İki yüzey aynı kaydı paylaşmaz.',
          'Karar geçmişi uygulama arayüzü üzerinden yalnız uzatılabilir; bu bir kriptografik değiştirilemezlik iddiası DEĞİLDİR — tarayıcı deposuna doğrudan erişen biri baytları değiştirebilir.',
          'Kayıtlar yalnızca bu tarayıcının kalıcı deposunda tutulur; sunucu tarafı işlem, RBAC yetkilendirme, çok kullanıcılı eşzamanlılık ve değiştirilemez (immutable) denetim kaydı YOKTUR.',
        ]}
      />
      <SourceNote
        refs={[
          '_strategic.json',
          'Masterplan v16 (JSON dönüşümü)',
          `${STRATEGY_CLAIM_DECISIONS_KEY} (canlı doğrulama deposu)`,
        ]}
      />
    </div>
  );
}
