import { useState } from 'react';
import { PageHeader } from '../../components/PageHeader';
import { KpiCard } from '../../components/KpiCard';
import {
  FOUNDER_CHECKLISTS,
  FOUNDER_GLOSSARY,
} from '../../data/founderTerms';
import {
  FOUNDER_TOPIC_LABELS,
  TERM_STATUS_LABELS,
  TermDecisionStatus,
  type FounderTopic,
} from '../../domain/founder';
import {
  EXPERT_OPINION_STATUS_LABELS,
  ExpertOpinionStatus,
  OFFER_PARTY_LABELS,
  OfferParty,
  RED_LINE_STATE_LABELS,
  RedLineState,
  founderNegotiationCounts,
  founderTermDecisionInputOf,
  type EffectiveFounderTerm,
} from '../../schemas/founderTermDecision';
import {
  FOUNDER_TERM_DECISIONS_KEY,
  founderTermDecisionStore,
  useEffectiveFounderTerms,
} from '../../services/founderTermDecisionStore';
import {
  Disclosure,
  EntTable,
  KeyValue,
  MissingList,
  ProvenanceBox,
  SourceNote,
} from '../enterprise/components';

const statusClass = (s: TermDecisionStatus): string =>
  s === TermDecisionStatus.AGREED ? 'g' : s === TermDecisionStatus.REJECTED ? 'b' : s === TermDecisionStatus.NEGOTIATING ? 'y' : 's';

const redLineClass = (s: RedLineState): string =>
  s === RedLineState.BREACHED ? 'b' : s === RedLineState.ACTIVE ? 'y' : s === RedLineState.CLEARED ? 'g' : 's';

/** Formun ham (metin) hâli — ayrıştırma ve doğrulama KAYDETMEDE yapılır. */
interface TermForm {
  termId: string;
  requestedValue: string;
  minimumValue: string;
  currentOffer: string;
  minimumSatisfied: boolean;
  roundOffer: string;
  roundParty: OfferParty;
  roundEvidenceText: string;
  roundNote: string;
  redLineState: RedLineState;
  redLineRationale: string;
  evidenceText: string;
  legalStatus: ExpertOpinionStatus;
  legalReviewer: string;
  legalEvidenceRef: string;
  legalNote: string;
  financialStatus: ExpertOpinionStatus;
  financialReviewer: string;
  financialEvidenceRef: string;
  financialNote: string;
  owner: string;
  approver: string;
  decisionStatus: TermDecisionStatus;
  rejectionRationale: string;
  decisionRationale: string;
  reopenRationale: string;
}

const emptyForm = (): TermForm => ({
  termId: '',
  requestedValue: '',
  minimumValue: '',
  currentOffer: '',
  minimumSatisfied: false,
  roundOffer: '',
  roundParty: OfferParty.INVESTOR,
  roundEvidenceText: '',
  roundNote: '',
  redLineState: RedLineState.NONE,
  redLineRationale: '',
  evidenceText: '',
  legalStatus: ExpertOpinionStatus.NOT_REQUESTED,
  legalReviewer: '',
  legalEvidenceRef: '',
  legalNote: '',
  financialStatus: ExpertOpinionStatus.NOT_REQUESTED,
  financialReviewer: '',
  financialEvidenceRef: '',
  financialNote: '',
  owner: '',
  approver: '',
  decisionStatus: TermDecisionStatus.OPEN_QUESTION,
  rejectionRationale: '',
  decisionRationale: '',
  reopenRationale: '',
});

/** Seçilen maddenin CANLI müzakere kaydı forma aynen taşınır — tahmin yok. */
const formOf = (t: EffectiveFounderTerm): TermForm => ({
  termId: t.id,
  requestedValue: t.requestedValue,
  minimumValue: t.minimumValue,
  currentOffer: t.currentOffer,
  minimumSatisfied: t.minimumSatisfied,
  // Yeni tur alanları HER ZAMAN boş açılır: geçmiş ekleme-yalnızdır, forma
  // yüklenmiş bir tur yanlışlıkla ikinci kez gönderilebilirdi.
  roundOffer: '',
  roundParty: OfferParty.INVESTOR,
  roundEvidenceText: '',
  roundNote: '',
  redLineState: t.redLineState,
  redLineRationale: t.redLineRationale ?? '',
  evidenceText: t.evidenceRefs.join('\n'),
  legalStatus: t.legalOpinion.status,
  legalReviewer: t.legalOpinion.reviewer ?? '',
  legalEvidenceRef: t.legalOpinion.evidenceRef ?? '',
  legalNote: t.legalOpinion.note ?? '',
  financialStatus: t.financialOpinion.status,
  financialReviewer: t.financialOpinion.reviewer ?? '',
  financialEvidenceRef: t.financialOpinion.evidenceRef ?? '',
  financialNote: t.financialOpinion.note ?? '',
  owner: t.owner,
  approver: t.approver,
  decisionStatus: t.decisionStatus,
  rejectionRationale: t.rejectionRationale ?? '',
  decisionRationale: t.decisionRationale ?? '',
  reopenRationale: t.reopenRationale ?? '',
});

const lines = (v: string): string[] => v.split('\n');

export default function FounderTermsPage() {
  /**
   * CANLI birleşik yüzey. Statik `FOUNDER_TERMS` bu ekranda ARTIK OKUNMAZ:
   * katalog salt-okunur içerik sahibidir, müzakere durumu overlay'de yaşar ve
   * ikisi okuma anında birleşir.
   */
  const terms = useEffectiveFounderTerms();
  const counts = founderNegotiationCounts(terms);

  const [topic, setTopic] = useState<string>('ALL');
  const [form, setForm] = useState<TermForm>(emptyForm());
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState<string>('');

  const visible = topic === 'ALL' ? terms : terms.filter((t) => t.topic === topic);
  const set = (patch: Partial<TermForm>): void => setForm((f) => ({ ...f, ...patch }));

  const selectTerm = (id: string): void => {
    const row = terms.find((t) => t.id === id);
    setForm(row ? formOf(row) : { ...emptyForm(), termId: id });
    setErrors([]);
    setSaved('');
  };

  const save = (): void => {
    if (!form.termId) {
      // İyimser kayıt YOK: hedefsiz karar depoya hiç gitmez.
      setErrors(['Şart maddesi: karar kaydetmek için bir madde seçiniz.']);
      setSaved('');
      return;
    }
    const row = terms.find((t) => t.id === form.termId);
    try {
      const record = founderTermDecisionStore.decide({
        ...founderTermDecisionInputOf(
          row ?? ({ id: form.termId } as unknown as EffectiveFounderTerm),
        ),
        termId: form.termId,
        requestedValue: form.requestedValue,
        minimumValue: form.minimumValue,
        currentOffer: form.currentOffer,
        minimumSatisfied: form.minimumSatisfied,
        newRound:
          form.roundOffer.trim() === ''
            ? null
            : {
                offer: form.roundOffer,
                proposedBy: form.roundParty,
                evidenceRefs: lines(form.roundEvidenceText),
                note: form.roundNote,
              },
        redLineState: form.redLineState,
        redLineRationale: form.redLineRationale,
        evidenceRefs: lines(form.evidenceText),
        legalOpinion: {
          status: form.legalStatus,
          reviewer: form.legalReviewer,
          evidenceRef: form.legalEvidenceRef,
          note: form.legalNote,
        },
        financialOpinion: {
          status: form.financialStatus,
          reviewer: form.financialReviewer,
          evidenceRef: form.financialEvidenceRef,
          note: form.financialNote,
        },
        owner: form.owner,
        approver: form.approver,
        decisionStatus: form.decisionStatus,
        rejectionRationale: form.rejectionRationale,
        decisionRationale: form.decisionRationale,
        reopenRationale: form.reopenRationale,
      });
      const title = terms.find((t) => t.id === record.id)?.title ?? record.id;
      setErrors([]);
      setSaved(`Müzakere kaydı kaydedildi: ${title}`);
      // Yeni tur alanları temizlenir; aynı tur ikinci kez gönderilemez.
      set({ roundOffer: '', roundEvidenceText: '', roundNote: '' });
    } catch (err) {
      // Yazma ya da doğrulama başarısız: sahte başarı gösterilmez, sebep listelenir.
      const e = err as { issues?: string[]; message?: string };
      setErrors(e.issues ?? [e.message ?? 'Müzakere kaydı kaydedilemedi.']);
      setSaved('');
    }
  };

  return (
    <div className="section-gap">
      <PageHeader
        title="Kurucu–Yönetici Şartları"
        desc="Rol/statü, hisse, vesting, 24 aylık bütçe taahhüdü, yetki, görevden alma/çıkış koruması, ücret, bonus, konut, araç, sağlık, izin, D&O, şahsi kefalet yasağı, rekabet yasağı ve exit bonusu. Talep, alt sınır, teklif turları ve karar durumu canlı müzakere deposundan okunur."
        /* Canlı depo ANAHTARI sayfada TEK YERDE adlandırılır: aşağıdaki kaynak
           künyesi. İki ayrı yerde tekrarlamak, hangi künyenin kanonik olduğunu
           belirsizleştirir ve aynı gerçeği iki kez iddia ederdi. */
        source="yanhak — Kurucu CEO Anlaşma Stüdyosu (js/data.js, salt-okunur katalog) + canlı müzakere deposu"
      />

      <div className="warnbox">
        <b>Bunlar hukuki veya mali gerçek DEĞİLDİR.</b> Her madde bir müzakere pozisyonu ve karar
        gereksinimidir. Hukuki sonuç şirket türü, pay sahipleri sözleşmesi, esas sözleşme ve
        uygulanacak hukuka göre değişir; <b>hukukçu ve mali müşavir görüşü zorunludur</b>.
      </div>

      <div className="kpis">
        <KpiCard value={counts.total} label="Şart maddesi" />
        <KpiCard value={counts.openQuestions} label="Açık soru" tone="warn" />
        <KpiCard value={counts.negotiating} label="Müzakerede" tone="alt" />
        <KpiCard value={counts.agreed} label="Mutabık" tone={counts.agreed ? 'good' : 'alt'} />
        <KpiCard value={counts.rejected} label="Reddedilen" tone="bad" />
        <KpiCard value={counts.redLineTopics} label="Kırmızı çizgi" tone="bad" />
        <KpiCard
          value={counts.expertGaps}
          label="Uzman görüşü eksik"
          tone={counts.expertGaps ? 'warn' : 'good'}
        />
        <KpiCard
          value={FOUNDER_CHECKLISTS.reserved.items.length}
          label="Reserved matters maddesi"
          tone="alt"
        />
      </div>

      <section className="card">
        <h2>Şart müzakere yönetimi</h2>
        <p className="desc">
          Bir maddeyi seçin; talep, alt sınır ve güncel teklifi güncelleyin, teklif turu ekleyin,
          kırmızı çizgiyi değerlendirin, kanıt ve uzman görüşlerini girin ve karar durumunu
          taşıyın. Kanıt referansı alanlarında <b>her satıra bir kanıt</b> yazılır. Teklif geçmişi{' '}
          <b>yalnızca uzatılabilir</b>: mevcut turlar silinemez, yeniden
          numaralandırılamaz veya değiştirilemez. &ldquo;
          {TERM_STATUS_LABELS[TermDecisionStatus.AGREED]}&rdquo; ancak teklif turu, alt sınır
          teyidi, kanıt, hukuk ve mali görüş, sahip/onaylayan ve karar gerekçesinin tamamı varken
          kaydedilir. Geçersiz form depoya <b>hiçbir kısmi yazım</b> yapmaz.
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
            <label htmlFor="ft-select">Şart maddesi</label>
            <select id="ft-select" value={form.termId} onChange={(e) => selectTerm(e.target.value)}>
              <option value="">Seçiniz…</option>
              {terms.map((t) => (
                <option key={t.id} value={t.id}>
                  {FOUNDER_TOPIC_LABELS[t.topic]} · {t.title}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="ft-requested">Talep edilen pozisyon</label>
            <input
              id="ft-requested"
              type="text"
              value={form.requestedValue}
              onChange={(e) => set({ requestedValue: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ft-minimum">Alt sınır (minimum)</label>
            <input
              id="ft-minimum"
              type="text"
              value={form.minimumValue}
              onChange={(e) => set({ minimumValue: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ft-current">Güncel teklif</label>
            <input
              id="ft-current"
              type="text"
              value={form.currentOffer}
              onChange={(e) => set({ currentOffer: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ft-min-ok">Alt sınır karşılandı</label>
            <input
              id="ft-min-ok"
              type="checkbox"
              checked={form.minimumSatisfied}
              onChange={(e) => set({ minimumSatisfied: e.target.checked })}
            />
          </div>

          <div className="field">
            <label htmlFor="ft-round-offer">Yeni teklif turu — teklif</label>
            <input
              id="ft-round-offer"
              type="text"
              value={form.roundOffer}
              onChange={(e) => set({ roundOffer: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ft-round-party">Yeni teklif turu — öneren taraf</label>
            <select
              id="ft-round-party"
              value={form.roundParty}
              onChange={(e) => set({ roundParty: e.target.value as OfferParty })}
            >
              {Object.entries(OFFER_PARTY_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="ft-round-evidence">Yeni teklif turu — kanıt referansları</label>
            <textarea
              id="ft-round-evidence"
              value={form.roundEvidenceText}
              onChange={(e) => set({ roundEvidenceText: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ft-round-note">Yeni teklif turu — not</label>
            <textarea
              id="ft-round-note"
              value={form.roundNote}
              onChange={(e) => set({ roundNote: e.target.value })}
            />
          </div>

          <div className="field">
            <label htmlFor="ft-redline">Kırmızı çizgi durumu</label>
            <select
              id="ft-redline"
              value={form.redLineState}
              onChange={(e) => set({ redLineState: e.target.value as RedLineState })}
            >
              {Object.entries(RED_LINE_STATE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="ft-redline-note">Kırmızı çizgi gerekçesi</label>
            <textarea
              id="ft-redline-note"
              value={form.redLineRationale}
              onChange={(e) => set({ redLineRationale: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ft-evidence">Genel kanıt referansları</label>
            <textarea
              id="ft-evidence"
              value={form.evidenceText}
              onChange={(e) => set({ evidenceText: e.target.value })}
            />
          </div>

          <div className="field">
            <label htmlFor="ft-legal-status">Hukuk görüşü durumu</label>
            <select
              id="ft-legal-status"
              value={form.legalStatus}
              onChange={(e) => set({ legalStatus: e.target.value as ExpertOpinionStatus })}
            >
              {Object.entries(EXPERT_OPINION_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="ft-legal-reviewer">Hukuk görüşü uzmanı</label>
            <input
              id="ft-legal-reviewer"
              type="text"
              value={form.legalReviewer}
              onChange={(e) => set({ legalReviewer: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ft-legal-evidence">Hukuk görüşü kanıt referansı</label>
            <input
              id="ft-legal-evidence"
              type="text"
              value={form.legalEvidenceRef}
              onChange={(e) => set({ legalEvidenceRef: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ft-legal-note">Hukuk görüşü notu</label>
            <textarea
              id="ft-legal-note"
              value={form.legalNote}
              onChange={(e) => set({ legalNote: e.target.value })}
            />
          </div>

          <div className="field">
            <label htmlFor="ft-fin-status">Mali görüş durumu</label>
            <select
              id="ft-fin-status"
              value={form.financialStatus}
              onChange={(e) => set({ financialStatus: e.target.value as ExpertOpinionStatus })}
            >
              {Object.entries(EXPERT_OPINION_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="ft-fin-reviewer">Mali görüş uzmanı</label>
            <input
              id="ft-fin-reviewer"
              type="text"
              value={form.financialReviewer}
              onChange={(e) => set({ financialReviewer: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ft-fin-evidence">Mali görüş kanıt referansı</label>
            <input
              id="ft-fin-evidence"
              type="text"
              value={form.financialEvidenceRef}
              onChange={(e) => set({ financialEvidenceRef: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ft-fin-note">Mali görüş notu</label>
            <textarea
              id="ft-fin-note"
              value={form.financialNote}
              onChange={(e) => set({ financialNote: e.target.value })}
            />
          </div>

          <div className="field">
            <label htmlFor="ft-owner">Sahip</label>
            <input
              id="ft-owner"
              type="text"
              value={form.owner}
              onChange={(e) => set({ owner: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ft-approver">Onaylayan</label>
            <input
              id="ft-approver"
              type="text"
              value={form.approver}
              onChange={(e) => set({ approver: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ft-status">Karar durumu</label>
            <select
              id="ft-status"
              value={form.decisionStatus}
              onChange={(e) => set({ decisionStatus: e.target.value as TermDecisionStatus })}
            >
              {Object.entries(TERM_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="ft-reject-note">Ret gerekçesi</label>
            <textarea
              id="ft-reject-note"
              value={form.rejectionRationale}
              onChange={(e) => set({ rejectionRationale: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ft-decision-note">Karar gerekçesi</label>
            <textarea
              id="ft-decision-note"
              value={form.decisionRationale}
              onChange={(e) => set({ decisionRationale: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="ft-reopen-note">Yeniden açma gerekçesi</label>
            <textarea
              id="ft-reopen-note"
              value={form.reopenRationale}
              onChange={(e) => set({ reopenRationale: e.target.value })}
            />
          </div>
        </div>

        <div className="ent-asmactions">
          <button type="button" className="btn" onClick={save}>
            Şart kararını kaydet
          </button>
          {saved && (
            <span role="status" className="badge g">
              {saved}
            </span>
          )}
        </div>
      </section>

      <div className="filterbar">
        <label>
          Konu
          <select value={topic} onChange={(e) => setTopic(e.target.value)}>
            <option value="ALL">Tümü</option>
            {(Object.keys(FOUNDER_TOPIC_LABELS) as FounderTopic[]).map((t) => (
              <option key={t} value={t}>
                {FOUNDER_TOPIC_LABELS[t]}
              </option>
            ))}
          </select>
        </label>
        <span className="desc">{visible.length} madde</span>
      </div>

      <section className="card">
        <h2>Şart listesi</h2>
        <EntTable
          caption="Kurucu–yönetici şartları — talep, alt sınır, güncel teklif, tur sayısı, sahip, onaylayan ve karar durumu"
          columns={[
            { key: 'tp', header: 'Konu', render: (t) => FOUNDER_TOPIC_LABELS[t.topic] },
            { key: 'ti', header: 'Madde', render: (t) => <b>{t.title}</b> },
            { key: 'rv', header: 'Talep', render: (t) => t.requestedValue || '— (talep girilmedi)' },
            { key: 'fb', header: 'Alt sınır', render: (t) => t.minimumValue || '— (pazarlık dışı)' },
            {
              key: 'co',
              header: 'Güncel teklif',
              render: (t) => t.currentOffer || '— (teklif yok)',
            },
            { key: 'rn', header: 'Teklif turu', render: (t) => t.offerRounds.length, numeric: true },
            {
              key: 'rl',
              header: 'Kırmızı çizgi',
              render: (t) =>
                t.redLine ? (
                  <span className={`badge ${redLineClass(t.redLineState)}`}>
                    {RED_LINE_STATE_LABELS[t.redLineState]}
                  </span>
                ) : (
                  '—'
                ),
            },
            { key: 'o', header: 'Sahip', render: (t) => t.owner || '— (sahip yok)' },
            { key: 'ap', header: 'Onaylayan', render: (t) => t.approver || '— (onaylayan yok)' },
            {
              key: 's',
              header: 'Karar durumu',
              render: (t) => (
                <span className={`badge ${statusClass(t.decisionStatus)}`}>
                  {TERM_STATUS_LABELS[t.decisionStatus]}
                </span>
              ),
            },
            { key: 'y', header: 'Yıl / koşul', render: (t) => `${t.year ?? '—'} · ${t.conditional ?? '—'}` },
            {
              key: 'ex',
              header: 'Uzman',
              render: (t) =>
                t.requiresExpert
                  ? `Hukuk: ${EXPERT_OPINION_STATUS_LABELS[t.legalOpinion.status]} · Mali: ${
                      EXPERT_OPINION_STATUS_LABELS[t.financialOpinion.status]
                    }`
                  : '—',
            },
          ]}
          rows={visible}
          rowKey={(t) => t.id}
        />
      </section>

      <section className="card">
        <h2>Madde detayları</h2>
        {visible.map((t) => (
          <Disclosure
            key={t.id}
            summary={`${FOUNDER_TOPIC_LABELS[t.topic]} — ${t.title}`}
            meta={
              <>
                <span className={`badge ${statusClass(t.decisionStatus)}`}>
                  {TERM_STATUS_LABELS[t.decisionStatus]}
                </span>{' '}
                {t.redLine && (
                  <span className={`badge ${redLineClass(t.redLineState)}`}>
                    KIRMIZI ÇİZGİ · {RED_LINE_STATE_LABELS[t.redLineState]}
                  </span>
                )}
              </>
            }
          >
            <p>{t.positionText}</p>
            <KeyValue
              pairs={[
                /**
                 * Talep / alt sınır / güncel teklif TEK satırda özetlenir. Üçünü
                 * burada da ayrı ayrı basmak, şart listesindeki sütunların birebir
                 * kopyasını üretir; aynı değer iki yerde ayrı düğüm olarak yaşarsa
                 * hangisinin okunduğu belirsizleşir. Kanonik sütun görünümü tablodadır.
                 */
                [
                  'Müzakere pozisyonu',
                  `Talep: ${t.requestedValue || '— (talep girilmedi)'} · ` +
                    `Alt sınır: ${t.minimumValue || '— (pazarlık dışı)'} · ` +
                    `Güncel teklif: ${t.currentOffer || '— (teklif yok)'}`,
                ],
                [
                  'Alt sınır karşılandı mı',
                  t.minimumSatisfied ? 'Evet — kullanıcı teyidi' : 'Hayır — teyit yok',
                ],
                ['Sahip', t.owner || '— (sahip yok)'],
                ['Onaylayan', t.approver || '— (onaylayan yok)'],
                [
                  'Kanıt',
                  t.evidenceRefs.length > 0 ? t.evidenceRefs.join(', ') : '— (kanıt yok)',
                ],
                [
                  'Kırmızı çizgi',
                  `${RED_LINE_STATE_LABELS[t.redLineState]}${
                    t.redLineRationale ? ` · ${t.redLineRationale}` : ''
                  }`,
                ],
                [
                  'Hukuk görüşü',
                  `${EXPERT_OPINION_STATUS_LABELS[t.legalOpinion.status]}` +
                    `${t.legalOpinion.reviewer ? ` · ${t.legalOpinion.reviewer}` : ''}` +
                    `${t.legalOpinion.evidenceRef ? ` · ${t.legalOpinion.evidenceRef}` : ''}`,
                ],
                [
                  'Mali görüş',
                  `${EXPERT_OPINION_STATUS_LABELS[t.financialOpinion.status]}` +
                    `${t.financialOpinion.reviewer ? ` · ${t.financialOpinion.reviewer}` : ''}` +
                    `${t.financialOpinion.evidenceRef ? ` · ${t.financialOpinion.evidenceRef}` : ''}`,
                ],
                ['Ret gerekçesi', t.rejectionRationale ?? '—'],
                ['Karar gerekçesi', t.decisionRationale ?? '—'],
                ['Yeniden açma gerekçesi', t.reopenRationale ?? '—'],
                ['Kaynak', `${t.source.system} → ${t.source.ref}`],
                ['Hukuki/mali konu', t.legalOrFinancial ? 'Evet — karar gereksinimi, gerçek değil' : 'Hayır'],
                ['Bağlı sorular', t.questionIds.join(', ')],
                [
                  'Karar kaydı',
                  `${t.decisionProvenance === 'USER' ? 'Kullanıcı kararı' : 'Tohum (karar verilmedi)'} · ${t.decisionUpdatedAt}`,
                ],
              ]}
            />
            <EntTable
              caption={`Teklif turları — ${t.title}`}
              columns={[
                { key: 'n', header: 'Tur', render: (r) => r.round, numeric: true },
                { key: 'p', header: 'Öneren', render: (r) => OFFER_PARTY_LABELS[r.proposedBy] },
                { key: 'o', header: 'Teklif', render: (r) => r.offer },
                {
                  key: 'e',
                  header: 'Kanıt',
                  render: (r) => (r.evidenceRefs.length > 0 ? r.evidenceRefs.join(', ') : '— (kanıt yok)'),
                },
                { key: 'd', header: 'Zaman', render: (r) => r.at },
                { key: 'nt', header: 'Not', render: (r) => r.note ?? '—' },
              ]}
              rows={t.offerRounds}
              rowKey={(r) => `${t.id}-${r.round}`}
              empty="Henüz teklif turu kaydedilmedi."
            />
          </Disclosure>
        ))}
      </section>

      <section className="card">
        <h2>Kontrol listeleri</h2>
        <Disclosure summary={FOUNDER_CHECKLISTS.belgeler.title}>
          <ul className="ent-list">
            {FOUNDER_CHECKLISTS.belgeler.items.map((i, n) => (
              <li key={n}>{i}</li>
            ))}
          </ul>
        </Disclosure>
        <Disclosure summary={FOUNDER_CHECKLISTS.reserved.title}>
          <ul className="ent-list">
            {FOUNDER_CHECKLISTS.reserved.items.map((i, n) => (
              <li key={n}>{i}</li>
            ))}
          </ul>
        </Disclosure>
        <MissingList title={FOUNDER_CHECKLISTS.redlines.title} items={[...FOUNDER_CHECKLISTS.redlines.items]} />
      </section>

      <section className="card">
        <h2>Terimler sözlüğü</h2>
        <EntTable
          caption="Kurucu şartları terim sözlüğü"
          columns={[
            { key: 't', header: 'Terim', render: (g) => <b>{g.title}</b> },
            { key: 'd', header: 'Açıklama', render: (g) => g.text },
          ]}
          rows={FOUNDER_GLOSSARY}
          rowKey={(g) => g.key}
        />
      </section>

      <ProvenanceBox
        title="Müzakere kaydının sınırları"
        notes={[
          'Hiçbir madde hukuki tavsiye değildir; her biri uzman görüşü gerektiren karar gereksinimidir. Buradaki kayıt HUKUKİ GEÇERLİLİK taşımaz ve imzalı sözleşmenin yerine geçmez.',
          'Kararlar, teklif turları, kanıt referansları ve uzman görüşleri yalnızca bu tarayıcının kalıcı deposunda tutulur; sunucu tarafı işlem, RBAC yetkilendirme, çok kullanıcılı eşzamanlılık ve değiştirilemez (immutable) denetim kaydı YOKTUR.',
          'Kanıt referansı ve uzman kimliği kullanıcı girdisidir; dış sistemde doğrulanmış bir gerçek olarak sunulmaz.',
          'Teklif geçmişi uygulama arayüzü üzerinden yalnız uzatılabilir; bu bir kriptografik değiştirilemezlik iddiası DEĞİLDİR — tarayıcı deposuna doğrudan erişen biri bayt’ları değiştirebilir.',
          'Yan hak eşikleri yanhak yol haritasındaki gelir eşiklerine bağlıdır; bunlar hedeftir, gerçekleşen değildir.',
          'Şahsi kefalet ve sınırsız IP devri kırmızı çizgi olarak işaretlenmiştir; ihlal edilmiş bir kırmızı çizgi hiçbir koşulda mutabık olarak kaydedilemez.',
        ]}
      />
      <SourceNote
        refs={[
          'yanhak — js/data.js (DEFAULT_RIGHTS, CATEGORIES, CHECKLISTS, GLOSSARY, ROADMAP)',
          'src/data/founderTerms.ts (salt-okunur katalog)',
          `${FOUNDER_TERM_DECISIONS_KEY} (canlı müzakere deposu)`,
        ]}
      />
    </div>
  );
}
