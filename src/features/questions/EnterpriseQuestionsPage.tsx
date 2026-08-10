import { useState } from 'react';
import { PageHeader } from '../../components/PageHeader';
import { KpiCard } from '../../components/KpiCard';
import { questionCompleteness } from '../../data/enterpriseQuestions';
import { GOVERNANCE_RECORDS_KEY } from '../../services/governanceRecordStore';
import { RACI_ROLE_LABELS } from '../../schemas/governanceRecords';
import {
  ANSWER_TYPE_LABELS,
  CATEGORY_LABELS,
  QUESTION_CATEGORIES,
  REVIEW_STATUS_LABELS,
  ReviewStatus,
  type QuestionCategory,
} from '../../domain/questions';
import {
  evidenceRequired,
  hasAnyEvidence,
  questionResolutionCounts,
  questionResolutionInputOf,
  questionResolutionViolations,
  type EffectiveQuestion,
} from '../../schemas/questionResolution';
import {
  QUESTION_RESOLUTIONS_KEY,
  orphanQuestionResolutions,
  questionResolutionStore,
  useEffectiveQuestions,
} from '../../services/questionResolutionStore';
import {
  Disclosure,
  EntTable,
  KeyValue,
  MissingList,
  ProvenanceBox,
  SourceNote,
} from '../enterprise/components';

const statusClass = (s: ReviewStatus): string =>
  s === ReviewStatus.ACCEPTED
    ? 'g'
    : s === ReviewStatus.REOPENED
      ? 'b'
      : s === ReviewStatus.IN_REVIEW || s === ReviewStatus.ANSWERED
        ? 'y'
        : 's';

/** Formun ham (metin) hâli — ayrıştırma ve doğrulama KAYDETMEDE yapılır. */
interface ResolutionForm {
  questionId: string;
  answer: string;
  answeredBy: string;
  answerEvidenceText: string;
  answerNote: string;
  evidenceText: string;
  reviewer: string;
  resolutionStatus: ReviewStatus;
  transitionActor: string;
  transitionNote: string;
  acceptanceRationale: string;
  reopenRationale: string;
}

const emptyForm = (): ResolutionForm => ({
  questionId: '',
  answer: '',
  answeredBy: '',
  answerEvidenceText: '',
  answerNote: '',
  evidenceText: '',
  reviewer: '',
  resolutionStatus: ReviewStatus.NOT_REVIEWED,
  transitionActor: '',
  transitionNote: '',
  acceptanceRationale: '',
  reopenRationale: '',
});

/** Seçilen sorunun CANLI çözüm kaydı forma aynen taşınır — tahmin yok. */
const formOf = (q: EffectiveQuestion): ResolutionForm => ({
  questionId: q.id,
  // Yeni gönderim alanları HER ZAMAN boş açılır: geçmiş ekleme-yalnızdır ve
  // forma yüklenmiş bir cevap yanlışlıkla ikinci kez gönderilebilirdi.
  answer: '',
  answeredBy: '',
  answerEvidenceText: '',
  answerNote: '',
  evidenceText: q.evidenceRefs.join('\n'),
  reviewer: q.reviewer,
  resolutionStatus: q.reviewStatus,
  transitionActor: '',
  transitionNote: '',
  acceptanceRationale: q.acceptanceRationale ?? '',
  reopenRationale: q.reopenRationale ?? '',
});

const lines = (v: string): string[] => v.split('\n');

/**
 * Kurumsal sorular — ÇÖZÜM VE KANIT YAŞAM DÖNGÜSÜ ekranı.
 *
 * Kaynak, ham soru kaydı DEĞİL, CANLI BİRLEŞİK listedir: soru içeriği
 * `arsam.governanceRecords.v1` içinde yaşar ve oradan düzenlenir; cevap
 * gönderimleri, inceleme geçmişi, kanıt referansları, inceleyen ve çözüm
 * durumu ise `arsam.questionResolutions.v1` içindeki ayrı, tipli ve
 * fail-closed overlay'de yaşar. Alan bütünlüğü ölçütü (`questionCompleteness`)
 * DEĞİŞMEDEN korunur.
 */
export default function EnterpriseQuestionsPage() {
  const [cat, setCat] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [onlyLegal, setOnlyLegal] = useState(false);
  const [form, setForm] = useState<ResolutionForm>(emptyForm());
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState<string>('');

  const questions = useEffectiveQuestions();
  const orphans = orphanQuestionResolutions();
  const counts = questionResolutionCounts(questions);
  const violations = questionResolutionViolations(questions, orphans);

  let rows = questions;
  if (cat !== 'ALL') rows = rows.filter((q) => q.category === cat);
  if (statusFilter !== 'ALL') rows = rows.filter((q) => q.reviewStatus === statusFilter);
  if (onlyLegal) rows = rows.filter((q) => q.legalOrFinancial);

  const incomplete = questions.filter((q) => !questionCompleteness(q).complete);
  const legal = questions.filter((q) => q.legalOrFinancial);

  const set = (patch: Partial<ResolutionForm>): void => setForm((f) => ({ ...f, ...patch }));

  const selectQuestion = (id: string): void => {
    const row = questions.find((q) => q.id === id);
    setForm(row ? formOf(row) : { ...emptyForm(), questionId: id });
    setErrors([]);
    setSaved('');
  };

  const save = (): void => {
    if (!form.questionId) {
      // İyimser kayıt YOK: hedefsiz çözüm depoya hiç gitmez.
      setErrors(['Çözülecek soru: çözüm kaydetmek için bir soru seçiniz.']);
      setSaved('');
      return;
    }
    const row = questions.find((q) => q.id === form.questionId);
    try {
      const record = questionResolutionStore.resolve({
        ...questionResolutionInputOf(
          row ?? ({ id: form.questionId } as unknown as EffectiveQuestion),
        ),
        questionId: form.questionId,
        newSubmission:
          form.answer.trim() === ''
            ? null
            : {
                answer: form.answer,
                answeredBy: form.answeredBy,
                evidenceRefs: lines(form.answerEvidenceText),
                note: form.answerNote,
              },
        evidenceRefs: lines(form.evidenceText),
        reviewer: form.reviewer,
        resolutionStatus: form.resolutionStatus,
        transitionActor: form.transitionActor,
        transitionNote: form.transitionNote,
        acceptanceRationale: form.acceptanceRationale,
        reopenRationale: form.reopenRationale,
      });
      const title = questions.find((q) => q.id === record.id)?.question ?? record.id;
      setErrors([]);
      setSaved(`Soru çözümü kaydedildi: ${title}`);
      // Yeni gönderim alanları temizlenir; aynı cevap ikinci kez gönderilemez.
      set({ answer: '', answeredBy: '', answerEvidenceText: '', answerNote: '', transitionNote: '' });
    } catch (err) {
      // Yazma ya da doğrulama başarısız: sahte başarı gösterilmez, sebep listelenir.
      const e = err as { issues?: string[]; message?: string };
      setErrors(e.issues ?? [e.message ?? 'Soru çözümü kaydedilemedi.']);
      setSaved('');
    }
  };

  return (
    <div className="section-gap">
      <PageHeader
        title="Kurumsal Sorular"
        desc="20 kategoride soru seti ve her sorunun çözüm yaşam döngüsü. Sayı tek başına kabul ölçütü değildir: her kayıt kategori, sahip, hesap veren/onaylayan, cevap tipi, kanıt gereksinimi, karar etkisi ve son tarih taşır; cevap, kanıt, inceleyen ve kabul kaydı ise canlı çözüm deposundan okunur."
        source="arsam.governanceRecords.v1 (soru içeriğinin kanonik sahibi) + canlı çözüm deposu · ilk tohum: _strategic.json · Masterplan v16 · RAPOR.md · yanhak (kurucu şartları)"
      />

      <div className="kpis">
        <KpiCard value={questions.length} label="Soru kaydı" />
        <KpiCard value={QUESTION_CATEGORIES.length} label="Kategori" tone="alt" />
        <KpiCard value={legal.length} label="Hukuki / mali karar gereksinimi" tone="warn" />
        <KpiCard
          value={incomplete.length}
          label="Alan bütünlüğü eksik kayıt"
          tone={incomplete.length ? 'bad' : 'good'}
        />
        <KpiCard value={counts.answered} label="Cevap bekleyen inceleme" tone="alt" />
        <KpiCard value={counts.inReview} label="İncelemede" tone="alt" />
        <KpiCard
          value={counts.accepted}
          label="Kabul edilen"
          tone={counts.accepted ? 'good' : 'alt'}
        />
        <KpiCard
          value={counts.evidenceGaps}
          label="Kanıt referansı eksik"
          tone={counts.evidenceGaps ? 'warn' : 'good'}
        />
      </div>

      <div className="warnbox">
        Hukuki ve mali konular <b>soru ve karar gereksinimidir</b>; kanonik kanıt olmadıkça hukuki
        veya mali gerçek olarak sunulmaz.
      </div>

      <section className="card">
        <h2>Soru çözüm yönetimi</h2>
        <p className="desc">
          Bir soruyu seçin; cevabı <b>kanıt referansıyla birlikte</b> gönderin, inceleyeni ve
          kanıtları girin ve çözüm durumunu taşıyın. Kanıt referansı alanlarında{' '}
          <b>her satıra bir kanıt</b> yazılır. Cevap ve inceleme geçmişi{' '}
          <b>yalnızca uzatılabilir</b>: gönderilmiş cevaplar silinemez, yeniden numaralandırılamaz
          veya değiştirilemez. Durum zinciri dardır:{' '}
          {REVIEW_STATUS_LABELS.NOT_REVIEWED} → {REVIEW_STATUS_LABELS.ANSWERED} →{' '}
          {REVIEW_STATUS_LABELS.IN_REVIEW} → {REVIEW_STATUS_LABELS.ACCEPTED}; kabul edilmiş bir
          soru yalnız gerekçeyle {REVIEW_STATUS_LABELS.REOPENED} olur ve ancak{' '}
          <b>yeni bir cevap gönderimiyle</b> tekrar cevaplanmış sayılır. Geçersiz form depoya{' '}
          <b>hiçbir kısmi yazım</b> yapmaz.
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
            <label htmlFor="qr-select">Çözülecek soru</label>
            <select
              id="qr-select"
              value={form.questionId}
              onChange={(e) => selectQuestion(e.target.value)}
            >
              <option value="">Seçiniz…</option>
              {questions.map((q) => (
                <option key={q.id} value={q.id}>
                  {CATEGORY_LABELS[q.category]} · {q.question}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="qr-answer">Yeni cevap gönderimi — cevap</label>
            <textarea
              id="qr-answer"
              className="ent-asmtextarea"
              value={form.answer}
              onChange={(e) => set({ answer: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="qr-answered-by">Yeni cevap gönderimi — cevaplayan</label>
            <input
              id="qr-answered-by"
              type="text"
              value={form.answeredBy}
              onChange={(e) => set({ answeredBy: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="qr-answer-evidence">Yeni cevap gönderimi — kanıt referansları</label>
            <textarea
              id="qr-answer-evidence"
              className="ent-asmtextarea"
              value={form.answerEvidenceText}
              onChange={(e) => set({ answerEvidenceText: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="qr-answer-note">Yeni cevap gönderimi — not</label>
            <textarea
              id="qr-answer-note"
              className="ent-asmtextarea"
              value={form.answerNote}
              onChange={(e) => set({ answerNote: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="qr-evidence">Genel kanıt referansları</label>
            <textarea
              id="qr-evidence"
              className="ent-asmtextarea"
              value={form.evidenceText}
              onChange={(e) => set({ evidenceText: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="qr-reviewer">İnceleyen</label>
            <input
              id="qr-reviewer"
              type="text"
              value={form.reviewer}
              onChange={(e) => set({ reviewer: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="qr-status">Çözüm durumu</label>
            <select
              id="qr-status"
              value={form.resolutionStatus}
              onChange={(e) => set({ resolutionStatus: e.target.value as ReviewStatus })}
            >
              {Object.entries(REVIEW_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="qr-actor">Durum değişikliğini yapan</label>
            <input
              id="qr-actor"
              type="text"
              value={form.transitionActor}
              onChange={(e) => set({ transitionActor: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="qr-transition-note">Durum değişikliği notu</label>
            <textarea
              id="qr-transition-note"
              className="ent-asmtextarea"
              value={form.transitionNote}
              onChange={(e) => set({ transitionNote: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="qr-accept-note">Kabul gerekçesi</label>
            <textarea
              id="qr-accept-note"
              className="ent-asmtextarea"
              value={form.acceptanceRationale}
              onChange={(e) => set({ acceptanceRationale: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="qr-reopen-note">Yeniden açma gerekçesi</label>
            <textarea
              id="qr-reopen-note"
              className="ent-asmtextarea"
              value={form.reopenRationale}
              onChange={(e) => set({ reopenRationale: e.target.value })}
            />
          </div>
        </div>

        <div className="ent-asmactions">
          <button type="button" className="btn" onClick={save}>
            Soru çözümünü kaydet
          </button>
          {saved && (
            <span role="status" className="badge g">
              {saved}
            </span>
          )}
        </div>
      </section>

      <MissingList title="Çözüm ihlalleri — desteklenmemiş iddia ve yetim kayıtlar" items={violations} />

      <div className="filterbar">
        <label>
          Kategori
          <select value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="ALL">Tümü</option>
            {QUESTION_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Durum
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="ALL">Tümü</option>
            {Object.entries(REVIEW_STATUS_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="chk">
          <input type="checkbox" checked={onlyLegal} onChange={(e) => setOnlyLegal(e.target.checked)} />
          Yalnız hukuki / mali konular
        </label>
        <span className="desc">{rows.length} soru gösteriliyor</span>
      </div>

      <section className="card">
        <h2>Kategori kapsamı</h2>
        <EntTable
          caption="Kategori başına soru sayısı, alan bütünlüğü ve çözüm durumu"
          columns={[
            { key: 'c', header: 'Kategori', render: (c) => CATEGORY_LABELS[c] },
            {
              key: 'n',
              header: 'Soru',
              numeric: true,
              render: (c) => questions.filter((q) => q.category === c).length,
            },
            {
              key: 'i',
              header: 'Eksik alanlı',
              numeric: true,
              render: (c) =>
                questions.filter((q) => q.category === c && !questionCompleteness(q).complete).length,
            },
            {
              key: 'a',
              header: REVIEW_STATUS_LABELS.ACCEPTED,
              numeric: true,
              render: (c) =>
                questions.filter(
                  (q) => q.category === c && q.reviewStatus === ReviewStatus.ACCEPTED,
                ).length,
            },
            {
              key: 'l',
              header: 'Hukuki/mali',
              numeric: true,
              render: (c) => questions.filter((q) => q.category === c && q.legalOrFinancial).length,
            },
          ]}
          rows={[...QUESTION_CATEGORIES] as QuestionCategory[]}
          rowKey={(c) => c}
        />
      </section>

      <section className="card">
        <h2>Soru listesi</h2>
        <EntTable
          caption="Kurumsal sorular — sahip, hesap veren, onaylayan, cevap tipi, kanıt, çözüm durumu ve kanonik cevap"
          columns={[
            { key: 'c', header: 'Kategori', render: (q) => CATEGORY_LABELS[q.category] },
            { key: 'q', header: 'Soru', render: (q) => <b>{q.question}</b> },
            { key: 'o', header: 'Sahip', render: (q) => q.owner },
            { key: 'a', header: RACI_ROLE_LABELS.A, render: (q) => q.accountable || '—' },
            { key: 'ap', header: 'Onaylayan', render: (q) => q.approver },
            { key: 'rv', header: 'İnceleyen', render: (q) => q.reviewer || '— (atanmadı)' },
            { key: 't', header: 'Cevap tipi', render: (q) => ANSWER_TYPE_LABELS[q.answerType] },
            { key: 'e', header: 'Kanıt gereksinimi', render: (q) => q.evidenceRequirement },
            {
              key: 'ev',
              header: 'Kanıt',
              render: (q) =>
                hasAnyEvidence(q)
                  ? [...q.evidenceRefs, ...q.answerSubmissions.flatMap((s) => s.evidenceRefs)].join(', ')
                  : evidenceRequired(q)
                    ? '— (kanıt yok, gerekli)'
                    : '—',
            },
            { key: 'i', header: 'Karar etkisi', render: (q) => q.decisionImpact },
            { key: 'd', header: 'Son tarih', render: (q) => q.dueDate ?? '—' },
            {
              key: 'r',
              header: 'Çözüm durumu',
              render: (q) => (
                <span className={`badge ${statusClass(q.reviewStatus)}`}>
                  {REVIEW_STATUS_LABELS[q.reviewStatus]}
                </span>
              ),
            },
            {
              key: 'ans',
              header: 'Kanonik cevap',
              render: (q) => q.answer ?? '— (cevap gönderimi yok)',
            },
            { key: 'sb', header: 'Gönderim', render: (q) => q.answerSubmissions.length, numeric: true },
            { key: 'g', header: 'Kapı', render: (q) => q.gateCode ?? '—' },
            {
              key: 'l',
              header: 'Hukuki/mali',
              render: (q) => (q.legalOrFinancial ? <span className="badge legal">Uzman gerekli</span> : '—'),
            },
          ]}
          rows={rows}
          rowKey={(q) => q.id}
        />
      </section>

      <section className="card">
        <h2>Kategori detayları</h2>
        {QUESTION_CATEGORIES.map((c) => {
          const list = questions.filter((q) => q.category === c);
          return (
            <Disclosure
              key={c}
              summary={CATEGORY_LABELS[c]}
              meta={<span className="badge s">{list.length} soru</span>}
            >
              <ul className="ent-list">
                {list.map((q) => (
                  <li key={q.id}>
                    <b>{q.question}</b>
                    <div className="desc">
                      Sahip: {q.owner} · {RACI_ROLE_LABELS.A}: {q.accountable || '—'} · Onaylayan:{' '}
                      {q.approver || '—'} · İnceleyen: {q.reviewer || '— (atanmadı)'} · Kanıt
                      gereksinimi: {q.evidenceRequirement} · Kaynak: {q.source.system} →{' '}
                      {q.source.ref} · Çözüm durumu: {REVIEW_STATUS_LABELS[q.reviewStatus]}
                    </div>
                    {/*
                      Cevap ve inceleme tabloları YALNIZCA gerçekten geçmişi olan
                      sorularda basılır. Boş geçmiş için tablo basmak hiçbir şey
                      anlatmaz; buna karşılık 70+ soru × 2 boş tablo, sayfayı ve
                      erişilebilirlik taramasını gereksiz yere ağırlaştırırdı.
                    */}
                    {(q.answerSubmissions.length > 0 || q.reviewEvents.length > 0) && (
                      <>
                        <KeyValue
                          pairs={[
                            ['Kanonik cevap', q.answer ?? '— (cevap gönderimi yok)'],
                            [
                              'Genel kanıt referansları',
                              q.evidenceRefs.length > 0 ? q.evidenceRefs.join(', ') : '— (kanıt yok)',
                            ],
                            ['Kabul gerekçesi', q.acceptanceRationale ?? '—'],
                            ['Yeniden açma gerekçesi', q.reopenRationale ?? '—'],
                            [
                              'Çözüm kaydı',
                              `${
                                q.resolutionProvenance === 'USER'
                                  ? 'Kullanıcı çözümü'
                                  : 'Tohum (çözüm girilmedi)'
                              } · ${q.resolutionUpdatedAt}`,
                            ],
                          ]}
                        />
                        <EntTable
                          caption={`Cevap gönderimleri — ${q.question}`}
                          columns={[
                            { key: 'n', header: 'Sıra', render: (s) => s.seq, numeric: true },
                            { key: 'a', header: 'Cevap', render: (s) => s.answer },
                            {
                              key: 't',
                              header: 'Cevap tipi',
                              render: (s) => ANSWER_TYPE_LABELS[s.answerType],
                            },
                            { key: 'b', header: 'Cevaplayan', render: (s) => s.answeredBy },
                            {
                              key: 'e',
                              header: 'Kanıt',
                              render: (s) =>
                                s.evidenceRefs.length > 0 ? s.evidenceRefs.join(', ') : '— (kanıt yok)',
                            },
                            { key: 'd', header: 'Zaman', render: (s) => s.at },
                            { key: 'nt', header: 'Not', render: (s) => s.note ?? '—' },
                          ]}
                          rows={q.answerSubmissions}
                          rowKey={(s) => `${q.id}-s${s.seq}`}
                          empty="Henüz cevap gönderimi yok."
                        />
                        <EntTable
                          caption={`İnceleme ve karar geçmişi — ${q.question}`}
                          columns={[
                            { key: 'n', header: 'Sıra', render: (e) => e.seq, numeric: true },
                            {
                              key: 'f',
                              header: 'Önceki durum',
                              render: (e) => REVIEW_STATUS_LABELS[e.from],
                            },
                            {
                              key: 't',
                              header: 'Yeni durum',
                              render: (e) => REVIEW_STATUS_LABELS[e.to],
                            },
                            { key: 'a', header: 'Yapan', render: (e) => e.actor },
                            { key: 'r', header: 'Gerekçe', render: (e) => e.rationale ?? '—' },
                            { key: 'd', header: 'Zaman', render: (e) => e.at },
                            { key: 'nt', header: 'Not', render: (e) => e.note ?? '—' },
                          ]}
                          rows={q.reviewEvents}
                          rowKey={(e) => `${q.id}-e${e.seq}`}
                          empty="Henüz durum geçişi yok."
                        />
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </Disclosure>
          );
        })}
      </section>

      <ProvenanceBox
        title="Kabul ölçütü ve çözüm kaydının sınırları"
        notes={[
          'Soru sayısı tek başına kabul değildir; her kayıt alan bütünlüğü kontrolünden geçer ve her çözüm cevap gönderimi, kanıt, inceleyen ve gerekçe ister.',
          'Kaynağı olmayan konular (işletme sermayesi, bilanço, bütçe-gerçekleşen) açıkça "kaynak yok" olarak işaretlenmiştir.',
          'Hukuki/mali sorular uzman görüşü gerektirir; panel bunlara cevap üretmez. Buradaki kayıt hukuki tavsiye değildir.',
          'Sorunun İÇERİĞİ (metin, sahip, cevap tipi, kanıt gereksinimi, son tarih) “RACI ve Soru Kayıt Yönetimi” ekranından düzenlenir; CEVAP, KANIT, İNCELEME ve KABUL bu ekrandan kaydedilir ve ayrı bir kalıcı katmanda tutulur.',
          'Cevap ve inceleme geçmişi uygulama arayüzü üzerinden yalnız uzatılabilir; bu bir kriptografik değiştirilemezlik iddiası DEĞİLDİR — tarayıcı deposuna doğrudan erişen biri baytları değiştirebilir.',
          'Kayıtlar yalnızca bu tarayıcının kalıcı deposunda tutulur; sunucu tarafı işlem, RBAC yetkilendirme, çok kullanıcılı eşzamanlılık ve değiştirilemez (immutable) denetim kaydı YOKTUR.',
          'Kanıt referansı ile cevaplayan/inceleyen kimliği kullanıcı girdisidir; dış sistemde doğrulanmış bir gerçek olarak sunulmaz.',
        ]}
      />
      <SourceNote
        refs={[
          `${GOVERNANCE_RECORDS_KEY} (soru içeriğinin kanonik sahibi)`,
          `${QUESTION_RESOLUTIONS_KEY} (canlı çözüm ve kanıt deposu)`,
          '_strategic.json (yalnız ilk tohum)',
          'Masterplan v16 (JSON dönüşümü, yalnız ilk tohum)',
          'RAPOR.md',
          'yanhak — js/data.js',
        ]}
      />
    </div>
  );
}
