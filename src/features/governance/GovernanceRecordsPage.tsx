import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PageHeader } from '../../components/PageHeader';
import {
  emptyQuestionRecord,
  emptyRaciRecord,
  governanceRecordStore,
  joinPeople,
  sortedByRecency,
  splitPeople,
  useGovernanceRecords,
} from '../../services/governanceRecordStore';
import {
  RACI_CONCEPT_HELP,
  RACI_ROLE_LABELS,
  isQuestionRecord,
  isRaciRecord,
  type QuestionGovernanceRecord,
  type RaciGovernanceRecord,
} from '../../schemas/governanceRecords';
import {
  ANSWER_TYPE_LABELS,
  CATEGORY_LABELS,
  QUESTION_CATEGORIES,
  REVIEW_STATUS_LABELS,
  type AnswerType,
  type QuestionCategory,
  type ReviewStatus,
} from '../../domain/questions';
import { PROVENANCE_LABELS } from '../../domain/record';
import { uid } from '../../domain/util';
import {
  ConceptHelp,
  EntTable,
  ProvenanceBox,
  SourceNote,
} from '../enterprise/components';

/**
 * RACI ve kurumsal soru kayıtlarının YÖNETİMİ.
 *
 * Rapor ekranları (/raci, /kurumsal-sorular) ile bu ekran AYNI canlı koleksiyonu
 * okur; ham JSON düzenleme yüzeyi bilerek YOKTUR — her alan kendi etiketli
 * denetimiyle girilir ve alan kuralları Türkçe hatalarla zorunlu kılınır.
 *
 * DÜRÜSTLÜK SINIRI: bu bir frontend kontrol düzlemidir. Kayıtlar yalnızca bu
 * tarayıcıda saklanır; sunucu tarafı RBAC yetkilendirme ve değiştirilemez
 * denetim kaydı YOKTUR.
 */

type TabKey = 'RACI' | 'QUESTION';

const TAB_LABELS: Record<TabKey, string> = {
  RACI: 'RACI Kayıtları',
  QUESTION: 'Kurumsal Sorular',
};

/** Formun ham (metin) hâli — listeye ayırma ve doğrulama kaydetmede yapılır. */
interface RaciForm {
  area: string;
  responsible: string;
  accountable: string;
  consulted: string;
  informed: string;
  decisionOwner: string;
  approver: string;
  escalation: string;
  conflicts: string;
  source: string;
  notes: string;
}

interface QuestionForm {
  category: QuestionCategory;
  question: string;
  owner: string;
  accountable: string;
  approver: string;
  answerType: AnswerType;
  evidenceRequirement: string;
  decisionImpact: string;
  dueDate: string;
  reviewStatus: ReviewStatus;
  sourceSystem: string;
  sourceRef: string;
  /**
   * Kaynağın ALINDIĞI tarih. Form durumunda tutulmasaydı kaydetme yolu onu her
   * seferinde `null` yazar ve kullanıcının göremediği bir alan sessizce
   * silinirdi — düzenlenen her soru kaydı kaynak tarihini kaybederdi.
   */
  sourceRetrievedAt: string;
  sourceVerified: boolean;
  legalOrFinancial: boolean;
  gateCode: string;
  answer: string;
  notes: string;
}

const emptyRaciForm = (): RaciForm => ({
  area: '',
  responsible: '',
  accountable: '',
  consulted: '',
  informed: '',
  decisionOwner: '',
  approver: '',
  escalation: '',
  conflicts: '',
  source: '',
  notes: '',
});

const raciFormOf = (r: RaciGovernanceRecord): RaciForm => ({
  area: r.area,
  responsible: joinPeople(r.responsible),
  accountable: joinPeople(r.accountable),
  consulted: joinPeople(r.consulted),
  informed: joinPeople(r.informed),
  decisionOwner: r.decisionOwner,
  approver: r.approver,
  escalation: r.escalation,
  conflicts: r.conflicts.join(' | '),
  source: r.source,
  notes: r.notes ?? '',
});

const emptyQuestionForm = (): QuestionForm => ({
  category: 'GOVERNANCE',
  question: '',
  owner: '',
  accountable: '',
  approver: '',
  answerType: 'TEXT',
  evidenceRequirement: '',
  decisionImpact: '',
  dueDate: '',
  reviewStatus: 'NOT_REVIEWED',
  sourceSystem: '',
  sourceRef: '',
  sourceRetrievedAt: '',
  sourceVerified: false,
  legalOrFinancial: false,
  gateCode: '',
  answer: '',
  notes: '',
});

const questionFormOf = (q: QuestionGovernanceRecord): QuestionForm => ({
  category: q.category,
  question: q.question,
  owner: q.owner,
  accountable: q.accountable,
  approver: q.approver,
  answerType: q.answerType,
  evidenceRequirement: q.evidenceRequirement,
  decisionImpact: q.decisionImpact,
  dueDate: q.dueDate ?? '',
  reviewStatus: q.reviewStatus,
  sourceSystem: q.source.system,
  sourceRef: q.source.ref,
  sourceRetrievedAt: q.source.retrievedAt ?? '',
  sourceVerified: q.source.verified,
  legalOrFinancial: q.legalOrFinancial,
  gateCode: q.gateCode ?? '',
  answer: q.answer ?? '',
  notes: q.notes ?? '',
});

/** Çatışma/risk listesi serbest metindir; boş parçalar sessizce düşer. */
const splitConflicts = (raw: string): string[] =>
  raw
    .split('|')
    .map((c) => c.trim())
    .filter((c) => c.length > 0);

const nullIfBlank = (v: string): string | null => (v.trim() === '' ? null : v.trim());

/** Diyalog içinde klavye ile ulaşılabilen denetimler (Tab döngüsünün üyeleri). */
const FOCUSABLE =
  'button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

const focusableIn = (root: HTMLElement): HTMLElement[] =>
  Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE));

export default function GovernanceRecordsPage() {
  const records = useGovernanceRecords();
  const raciRows = sortedByRecency(records.filter(isRaciRecord));
  const questionRows = sortedByRecency(records.filter(isQuestionRecord));

  const [tab, setTab] = useState<TabKey>('RACI');
  const [raciForm, setRaciForm] = useState<RaciForm | null>(null);
  const [questionForm, setQuestionForm] = useState<QuestionForm | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [status, setStatus] = useState<string>('');

  const pending = pendingDelete ? records.find((r) => r.id === pendingDelete) ?? null : null;
  const isConfirmOpen = pending !== null;

  const pageRef = useRef<HTMLDivElement | null>(null);
  const confirmDialogRef = useRef<HTMLElement | null>(null);
  const confirmCancelRef = useRef<HTMLButtonElement | null>(null);
  const newRecordRef = useRef<HTMLButtonElement | null>(null);
  /** Silmeyi başlatan Sil düğmesinin DOM düğümü — odağın dönüş hedefi. */
  const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);
  /** Kayıt gerçekten silindiyse başlatan düğme yok olur; güvenli hedefe dönülür. */
  const restoreSafeRef = useRef(false);
  const wasConfirmOpenRef = useRef(false);

  const setR = (patch: Partial<RaciForm>): void =>
    setRaciForm((f) => (f ? { ...f, ...patch } : f));
  const setQ = (patch: Partial<QuestionForm>): void =>
    setQuestionForm((f) => (f ? { ...f, ...patch } : f));

  const closeForms = (): void => {
    setRaciForm(null);
    setQuestionForm(null);
    setEditingId(null);
    setErrors([]);
  };

  const switchTab = (next: TabKey): void => {
    setTab(next);
    closeForms();
    setStatus('');
  };

  const cancelDelete = (): void => {
    restoreSafeRef.current = false;
    setPendingDelete(null);
  };

  /**
   * Modal açıkken kapatılacak GERÇEK arka plan: uygulama kabuğu (`.shell`).
   * Sayfa kabuk dışında (izole) render edilirse en yakın ana bölge, o da yoksa
   * sayfanın kendi kökü kullanılır; "hiçbir şeyi yalıtma" durumuna düşülmez.
   */
  const backgroundHost = (): HTMLElement | null => {
    const el = pageRef.current;
    if (el === null) return null;
    return el.closest<HTMLElement>('.shell') ?? el.closest<HTMLElement>('main') ?? el;
  };

  /**
   * Arka plan YALITIMI. `aria-modal="true"` yalnızca bir niyet beyanıdır;
   * gerçek yalıtım `inert` (işaretçi/klavye/odak) ve `aria-hidden` (ekran
   * okuyucu) niteliklerinin BİRLİKTE uygulanmasıyla olur. Diyalog bu ağacın
   * dışında (portal) yaşadığı için kendi kendini devre dışı bırakmaz. Önceki
   * durum DEĞERİYLE birlikte geri verilir; temizlik unmount'ta da çalışır.
   */
  useEffect(() => {
    if (!isConfirmOpen) return undefined;
    const host = backgroundHost();
    if (host === null) return undefined;

    const hadInert = host.hasAttribute('inert');
    const prevInert = host.getAttribute('inert');
    const hadHidden = host.hasAttribute('aria-hidden');
    const prevHidden = host.getAttribute('aria-hidden');

    host.setAttribute('inert', '');
    host.setAttribute('aria-hidden', 'true');

    return () => {
      if (hadInert) host.setAttribute('inert', prevInert ?? '');
      else host.removeAttribute('inert');
      if (hadHidden) host.setAttribute('aria-hidden', prevHidden ?? '');
      else host.removeAttribute('aria-hidden');
    };
  }, [isConfirmOpen]);

  /**
   * Açılışta odak YIKICI OLMAYAN Vazgeç düğmesine taşınır: Enter refleksi kayıt
   * silmez. Kapanışta odak, silmeyi başlatan Sil düğmesine döner. Satır Sil
   * düğmeleri onay açıkken DOM'dan KALDIRILMAZ (yalnızca devre dışı bırakılır),
   * böylece dönüş hedefi hayatta kalır.
   */
  useEffect(() => {
    if (isConfirmOpen && !wasConfirmOpenRef.current) {
      confirmCancelRef.current?.focus();
    } else if (!isConfirmOpen && wasConfirmOpenRef.current) {
      const trigger = deleteTriggerRef.current;
      const target =
        !restoreSafeRef.current && trigger !== null && trigger.isConnected
          ? trigger
          : newRecordRef.current;
      target?.focus();
      restoreSafeRef.current = false;
      deleteTriggerRef.current = null;
    }
    wasConfirmOpenRef.current = isConfirmOpen;
  }, [isConfirmOpen]);

  /**
   * Odak HAPSİ ve Escape — BELGE düzeyinde ve YAKALAMA evresinde.
   *
   * Diyaloğun kendi alt ağacına bağlı bir `onKeyDown` yeterli değildir: odak bir
   * kez dışarı çıktığında tuş olayları o alt ağaca bir daha uğramaz ve hapis
   * sessizce çalışmayı bırakır.
   */
  useEffect(() => {
    if (!isConfirmOpen) return undefined;

    const recapture = (): void => {
      const root = confirmDialogRef.current;
      if (root === null || root.contains(document.activeElement)) return;
      (confirmCancelRef.current ?? focusableIn(root)[0] ?? root).focus();
    };

    const onFocusIn = (e: FocusEvent): void => {
      const root = confirmDialogRef.current;
      if (root === null) return;
      const target = e.target as Node | null;
      if (target !== null && root.contains(target)) return;
      recapture();
    };

    /**
     * Odak HİÇBİR YERE gitmiyorsa `focusin` hiç doğmaz: odaklanamayan bir yüzeye
     * yapılan gerçek bir tıklama odağı sessizce `document.body`'ye düşürür.
     */
    const onFocusOut = (e: FocusEvent): void => {
      const root = confirmDialogRef.current;
      if (root === null || !root.isConnected) return;
      const next = e.relatedTarget as Node | null;
      if (next !== null && root.contains(next)) return;
      recapture();
    };

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        restoreSafeRef.current = false;
        setPendingDelete(null);
        return;
      }
      if (e.key !== 'Tab') return;
      const root = confirmDialogRef.current;
      if (root === null) return;
      const items = focusableIn(root);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const outside = active === null || !root.contains(active);
      if (outside || (e.shiftKey ? active === first : active === last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };

    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [isConfirmOpen]);

  const openCreate = (): void => {
    setEditingId(null);
    setErrors([]);
    setStatus('');
    if (tab === 'RACI') {
      setQuestionForm(null);
      setRaciForm(emptyRaciForm());
    } else {
      setRaciForm(null);
      setQuestionForm(emptyQuestionForm());
    }
  };

  const openEditRaci = (r: RaciGovernanceRecord): void => {
    setEditingId(r.id);
    setQuestionForm(null);
    setRaciForm(raciFormOf(r));
    setErrors([]);
    setStatus('');
  };

  const openEditQuestion = (q: QuestionGovernanceRecord): void => {
    setEditingId(q.id);
    setRaciForm(null);
    setQuestionForm(questionFormOf(q));
    setErrors([]);
    setStatus('');
  };

  /**
   * Kaydetme. İyimser (optimistic) satır YOKTUR: doğrulama ya da kalıcı yazma
   * başarısızsa hiçbir kayıt listeye girmez ve sebep Türkçe olarak gösterilir.
   */
  const save = (): void => {
    try {
      if (raciForm) {
        const draft: RaciGovernanceRecord = {
          ...(editingId
            ? (governanceRecordStore.get(editingId) as RaciGovernanceRecord)
            : emptyRaciRecord(uid('gov_raci'))),
          kind: 'RACI',
          area: raciForm.area.trim(),
          responsible: splitPeople(raciForm.responsible),
          accountable: splitPeople(raciForm.accountable),
          consulted: splitPeople(raciForm.consulted),
          informed: splitPeople(raciForm.informed),
          decisionOwner: raciForm.decisionOwner.trim(),
          approver: raciForm.approver.trim(),
          escalation: raciForm.escalation.trim(),
          conflicts: splitConflicts(raciForm.conflicts),
          source: raciForm.source.trim() || 'Kullanıcı girdisi (kanonik kaynak yok)',
          notes: nullIfBlank(raciForm.notes),
        };
        if (editingId) {
          governanceRecordStore.update(editingId, draft);
          setStatus('RACI kaydı güncellendi.');
        } else {
          governanceRecordStore.create(draft);
          setStatus('RACI kaydı oluşturuldu.');
        }
      } else if (questionForm) {
        const draft: QuestionGovernanceRecord = {
          ...(editingId
            ? (governanceRecordStore.get(editingId) as QuestionGovernanceRecord)
            : emptyQuestionRecord(uid('gov_q'))),
          kind: 'QUESTION',
          category: questionForm.category,
          question: questionForm.question.trim(),
          owner: questionForm.owner.trim(),
          accountable: questionForm.accountable.trim(),
          approver: questionForm.approver.trim(),
          answerType: questionForm.answerType,
          evidenceRequirement: questionForm.evidenceRequirement.trim(),
          decisionImpact: questionForm.decisionImpact.trim(),
          dueDate: nullIfBlank(questionForm.dueDate),
          reviewStatus: questionForm.reviewStatus,
          source: {
            system: questionForm.sourceSystem.trim(),
            ref: questionForm.sourceRef.trim(),
            // Alan formda TAŞINIR: mevcut değer değiştirilmeden kaydedildiğinde
            // olduğu gibi geri yazılır, sabit `null` ile EZİLMEZ.
            retrievedAt: nullIfBlank(questionForm.sourceRetrievedAt),
            verified: questionForm.sourceVerified,
          },
          legalOrFinancial: questionForm.legalOrFinancial,
          gateCode: nullIfBlank(questionForm.gateCode),
          answer: nullIfBlank(questionForm.answer),
          notes: nullIfBlank(questionForm.notes),
        };
        if (editingId) {
          governanceRecordStore.update(editingId, draft);
          setStatus('Soru kaydı güncellendi.');
        } else {
          governanceRecordStore.create(draft);
          setStatus('Soru kaydı oluşturuldu.');
        }
      } else {
        return;
      }
      closeForms();
    } catch (err) {
      const e = err as { issues?: string[]; message?: string };
      setErrors(e.issues ?? [e.message ?? 'Kayıt yazılamadı.']);
      setStatus('');
    }
  };

  const confirmDelete = (): void => {
    if (!pendingDelete) return;
    try {
      governanceRecordStore.remove(pendingDelete);
      setStatus('Kayıt silindi.');
      if (editingId === pendingDelete) closeForms();
      // Satır artık yok: odak başlatan düğmeye DÖNEMEZ, güvenli hedefe gider.
      restoreSafeRef.current = true;
    } catch (err) {
      // Tipli yazma hatası: kayıt duruyor, dolayısıyla başlatan düğme de duruyor.
      setErrors([(err as Error).message ?? 'Kayıt silinemedi.']);
      restoreSafeRef.current = false;
    }
    setPendingDelete(null);
  };

  const rowActions = (id: string, onEdit: () => void) => (
    <span className="ent-rowactions">
      <button type="button" className="btn" onClick={onEdit}>
        Düzenle
      </button>
      {/* Onay açıkken satır Sil düğmeleri DEVRE DIŞI bırakılır ama DOM'dan
          KALDIRILMAZ: kaldırılsaydı onay kapandığında odağın döneceği düğme yok
          olur ve klavye kullanıcısı bağlamını kaybederdi. */}
      <button
        type="button"
        className="btn"
        disabled={pendingDelete !== null}
        onClick={(e) => {
          deleteTriggerRef.current = e.currentTarget;
          restoreSafeRef.current = false;
          setPendingDelete(id);
        }}
      >
        Sil
      </button>
    </span>
  );

  const pendingLabel = pending
    ? isRaciRecord(pending)
      ? pending.area || '(adsız sorumluluk alanı)'
      : pending.question || '(adsız soru)'
    : '';

  return (
    <div className="section-gap gov-page" ref={pageRef}>
      <PageHeader
        title="RACI ve Soru Kayıt Yönetimi"
        desc="Sorumluluk (RACI) ve kurumsal soru kayıtlarını oluşturun, güncelleyin ve silin. Kayıtlar tarayıcıdaki kalıcı depoda (arsam.governanceRecords.v1) tutulur; rapor ekranları ve model kontrolleri aynı kaydı okur."
        source="arsam.governanceRecords.v1 (canlı depo)"
        actions={<ConceptHelp {...RACI_CONCEPT_HELP} />}
      />

      <ProvenanceBox
        title="Bu ekranın sınırları"
        notes={[
          'Bu bir frontend kontrol düzlemidir: gerçek sunucu tarafı RBAC yetkilendirme ve değiştirilemez (immutable) denetim kaydı yoktur.',
          'Kayıtlar yalnızca bu tarayıcıda saklanır; kullanıcı düzenlemesi kaynağı KULLANICI olarak işaretlenir ve doğrulanmış sayılmaz.',
          'Hukuki/mali işaretli soru kayıtları bir KARAR GEREKSİNİMİDİR; panel bunlara hukuki veya mali gerçek üretmez.',
        ]}
      />

      <div className="gov-tabs" role="tablist" aria-label="Yönetişim kayıt türleri">
        {(['RACI', 'QUESTION'] as TabKey[]).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            id={`gov-tab-${k}`}
            className={`btn gov-tab ${tab === k ? 'active' : ''}`}
            aria-selected={tab === k}
            aria-controls={`gov-panel-${k}`}
            tabIndex={tab === k ? 0 : -1}
            onClick={() => switchTab(k)}
          >
            {TAB_LABELS[k]}
          </button>
        ))}
      </div>

      <section
        className="card"
        role="tabpanel"
        id={`gov-panel-${tab}`}
        aria-labelledby={`gov-tab-${tab}`}
        tabIndex={0}
      >
        <h2>{tab === 'RACI' ? 'RACI kayıtları' : 'Kurumsal soru kayıtları'}</h2>

        <div className="ent-asmactions">
          <button type="button" className="btn" ref={newRecordRef} onClick={openCreate}>
            {tab === 'RACI' ? 'Yeni RACI kaydı' : 'Yeni soru kaydı'}
          </button>
          {status && (
            <span role="status" className="badge g">
              {status}
            </span>
          )}
        </div>

        {tab === 'RACI' ? (
          <EntTable
            caption="Yönetilen RACI kayıtları — alan, roller, karar sahibi ve onaylayan"
            columns={[
              { key: 'a', header: 'Alan', render: (r) => <b>{r.area}</b> },
              {
                key: 'R',
                header: RACI_ROLE_LABELS.R,
                render: (r) => (r.responsible.length ? joinPeople(r.responsible) : '—'),
              },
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
              { key: 'do', header: 'Karar sahibi', render: (r) => r.decisionOwner },
              { key: 'ap', header: 'Onaylayan', render: (r) => r.approver },
              { key: 'p', header: 'Kaynak', render: (r) => PROVENANCE_LABELS[r.provenance] },
              {
                key: 'act',
                header: 'İşlem',
                render: (r) => rowActions(r.id, () => openEditRaci(r)),
              },
            ]}
            rows={raciRows}
            rowKey={(r) => r.id}
            empty="Kayıt yok — henüz sorumluluk alanı tanımlanmadı."
          />
        ) : (
          <EntTable
            caption="Yönetilen kurumsal soru kayıtları — kategori, sahip, hesap veren ve durum"
            columns={[
              { key: 'c', header: 'Kategori', render: (q) => CATEGORY_LABELS[q.category] },
              { key: 'q', header: 'Soru', render: (q) => <b>{q.question}</b> },
              { key: 'o', header: 'Sahip', render: (q) => q.owner || '—' },
              { key: 'a', header: RACI_ROLE_LABELS.A, render: (q) => q.accountable || '—' },
              { key: 'd', header: 'Son tarih', render: (q) => q.dueDate ?? '—' },
              {
                key: 'r',
                header: 'İnceleme durumu',
                render: (q) => <span className="badge s">{REVIEW_STATUS_LABELS[q.reviewStatus]}</span>,
              },
              {
                key: 'l',
                header: 'Hukuki/mali',
                render: (q) =>
                  q.legalOrFinancial ? <span className="badge legal">Uzman gerekli</span> : '—',
              },
              {
                key: 'act',
                header: 'İşlem',
                render: (q) => rowActions(q.id, () => openEditQuestion(q)),
              },
            ]}
            rows={questionRows}
            rowKey={(q) => q.id}
            empty="Kayıt yok — henüz kurumsal soru tanımlanmadı."
          />
        )}
      </section>

      {/* Onay diyaloğu uygulama ağacının DIŞINA portal edilir. Sayfa akışında
          kalsaydı, arka planı kapatan `inert`/`aria-hidden` kendisini de kapatır
          ve onay erişilemez olurdu. */}
      {pending &&
        createPortal(
          <div
            className="modal-backdrop"
            /* Odaklanamayan boşluğa yapılan tıklamada tarayıcının varsayılanı
               odağı düşürmektir; varsayılan engellenir, odak yerinde kalır. */
            onMouseDown={(e) => {
              const t = e.target as HTMLElement | null;
              if (t === null || t.closest(FOCUSABLE) === null) e.preventDefault();
            }}
          >
            <section
              className="card modal-dialog"
              role="alertdialog"
              aria-modal="true"
              aria-label={`${pendingLabel} — silme onayı`}
              aria-describedby="gov-delete-desc"
              tabIndex={-1}
              ref={confirmDialogRef}
            >
              <h2>Silme onayı</h2>
              <p className="desc" id="gov-delete-desc">
                “{pendingLabel}” kaydı kalıcı olarak silinecek. Bu işlem geri alınamaz ve yalnızca
                bu kaydı siler; bağlı olduğu kişi, rol veya kapı silinmez.
              </p>
              <div className="ent-asmactions">
                <button type="button" className="btn" ref={confirmCancelRef} onClick={cancelDelete}>
                  Vazgeç
                </button>
                <button type="button" className="btn danger" onClick={confirmDelete}>
                  Evet, sil
                </button>
              </div>
            </section>
          </div>,
          document.body,
        )}

      {(raciForm || questionForm) && (
        <section className="card">
          <h2>
            {editingId
              ? raciForm
                ? 'RACI kaydını düzenle'
                : 'Soru kaydını düzenle'
              : raciForm
                ? 'Yeni RACI kaydı'
                : 'Yeni soru kaydı'}
          </h2>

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

          {raciForm && (
            <div className="ent-form">
              <div className="field">
                <label htmlFor="gov-area">Sorumluluk alanı</label>
                <input
                  id="gov-area"
                  type="text"
                  value={raciForm.area}
                  onChange={(e) => setR({ area: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-r">{RACI_ROLE_LABELS.R}</label>
                <p className="fhint" id="gov-r-hint">
                  Birden çok kişi virgülle ayrılır.
                </p>
                <input
                  id="gov-r"
                  type="text"
                  aria-describedby="gov-r-hint"
                  value={raciForm.responsible}
                  onChange={(e) => setR({ responsible: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-a">{RACI_ROLE_LABELS.A}</label>
                <p className="fhint" id="gov-a-hint">
                  Tam olarak bir kişi girilmelidir; sıfır veya birden çok hesap veren kaydedilemez.
                </p>
                <input
                  id="gov-a"
                  type="text"
                  aria-describedby="gov-a-hint"
                  value={raciForm.accountable}
                  onChange={(e) => setR({ accountable: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-c">{RACI_ROLE_LABELS.C}</label>
                <input
                  id="gov-c"
                  type="text"
                  value={raciForm.consulted}
                  onChange={(e) => setR({ consulted: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-i">{RACI_ROLE_LABELS.I}</label>
                <input
                  id="gov-i"
                  type="text"
                  value={raciForm.informed}
                  onChange={(e) => setR({ informed: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-owner">Karar sahibi</label>
                <input
                  id="gov-owner"
                  type="text"
                  value={raciForm.decisionOwner}
                  onChange={(e) => setR({ decisionOwner: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-approver">Onaylayan</label>
                <input
                  id="gov-approver"
                  type="text"
                  value={raciForm.approver}
                  onChange={(e) => setR({ approver: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-escalation">Eskalasyon yolu</label>
                <input
                  id="gov-escalation"
                  type="text"
                  value={raciForm.escalation}
                  onChange={(e) => setR({ escalation: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-conflicts">Çatışmalar / riskler</label>
                <p className="fhint" id="gov-conflicts-hint">
                  Birden çok madde dikey çizgi (|) ile ayrılır.
                </p>
                <textarea
                  id="gov-conflicts"
                  aria-describedby="gov-conflicts-hint"
                  className="ent-asmtextarea"
                  value={raciForm.conflicts}
                  onChange={(e) => setR({ conflicts: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-source">Kaynak</label>
                <input
                  id="gov-source"
                  type="text"
                  value={raciForm.source}
                  onChange={(e) => setR({ source: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-notes">Not</label>
                <textarea
                  id="gov-notes"
                  className="ent-asmtextarea"
                  value={raciForm.notes}
                  onChange={(e) => setR({ notes: e.target.value })}
                />
              </div>
            </div>
          )}

          {questionForm && (
            <div className="ent-form">
              <div className="field">
                <label htmlFor="gov-q-category">Kategori</label>
                <select
                  id="gov-q-category"
                  value={questionForm.category}
                  onChange={(e) => setQ({ category: e.target.value as QuestionCategory })}
                >
                  {QUESTION_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="gov-q-text">Soru</label>
                <textarea
                  id="gov-q-text"
                  className="ent-asmtextarea"
                  value={questionForm.question}
                  onChange={(e) => setQ({ question: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-q-owner">Sahip</label>
                <input
                  id="gov-q-owner"
                  type="text"
                  value={questionForm.owner}
                  onChange={(e) => setQ({ owner: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-q-accountable">{RACI_ROLE_LABELS.A}</label>
                <input
                  id="gov-q-accountable"
                  type="text"
                  value={questionForm.accountable}
                  onChange={(e) => setQ({ accountable: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-q-approver">Onaylayan</label>
                <input
                  id="gov-q-approver"
                  type="text"
                  value={questionForm.approver}
                  onChange={(e) => setQ({ approver: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-q-answertype">Cevap tipi</label>
                <select
                  id="gov-q-answertype"
                  value={questionForm.answerType}
                  onChange={(e) => setQ({ answerType: e.target.value as AnswerType })}
                >
                  {Object.entries(ANSWER_TYPE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="gov-q-evidence">Kanıt gereksinimi</label>
                <input
                  id="gov-q-evidence"
                  type="text"
                  value={questionForm.evidenceRequirement}
                  onChange={(e) => setQ({ evidenceRequirement: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-q-impact">Karar etkisi</label>
                <input
                  id="gov-q-impact"
                  type="text"
                  value={questionForm.decisionImpact}
                  onChange={(e) => setQ({ decisionImpact: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-q-due">Son tarih (YYYY-AA-GG)</label>
                <input
                  id="gov-q-due"
                  type="text"
                  value={questionForm.dueDate}
                  onChange={(e) => setQ({ dueDate: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-q-review">İnceleme durumu</label>
                <select
                  id="gov-q-review"
                  value={questionForm.reviewStatus}
                  onChange={(e) => setQ({ reviewStatus: e.target.value as ReviewStatus })}
                >
                  {Object.entries(REVIEW_STATUS_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="gov-q-srcsystem">Kaynak sistem</label>
                <input
                  id="gov-q-srcsystem"
                  type="text"
                  value={questionForm.sourceSystem}
                  onChange={(e) => setQ({ sourceSystem: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-q-srcref">Kaynak referansı</label>
                <input
                  id="gov-q-srcref"
                  type="text"
                  value={questionForm.sourceRef}
                  onChange={(e) => setQ({ sourceRef: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-q-srcretrieved">Kaynak alınma tarihi</label>
                <p className="fhint" id="gov-q-srcretrieved-hint">
                  Kaynağın alındığı tarih. Boş bırakılırsa tarih kaydedilmez; dolu bir tarih
                  düzenlenmedikçe olduğu gibi korunur.
                </p>
                <input
                  id="gov-q-srcretrieved"
                  type="date"
                  aria-describedby="gov-q-srcretrieved-hint"
                  value={questionForm.sourceRetrievedAt}
                  onChange={(e) => setQ({ sourceRetrievedAt: e.target.value })}
                />
              </div>
              <div className="field">
                <label className="ent-checkline" htmlFor="gov-q-srcverified">
                  <input
                    id="gov-q-srcverified"
                    type="checkbox"
                    checked={questionForm.sourceVerified}
                    onChange={(e) => setQ({ sourceVerified: e.target.checked })}
                  />
                  Kaynak doğrulandı
                </label>
              </div>
              <div className="field">
                <label className="ent-checkline" htmlFor="gov-q-legal">
                  <input
                    id="gov-q-legal"
                    type="checkbox"
                    checked={questionForm.legalOrFinancial}
                    onChange={(e) => setQ({ legalOrFinancial: e.target.checked })}
                  />
                  Hukuki / mali karar gereksinimi
                </label>
              </div>
              <div className="field">
                <label htmlFor="gov-q-gate">Kapı kodu</label>
                <input
                  id="gov-q-gate"
                  type="text"
                  value={questionForm.gateCode}
                  onChange={(e) => setQ({ gateCode: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-q-answer">Cevap</label>
                <textarea
                  id="gov-q-answer"
                  className="ent-asmtextarea"
                  value={questionForm.answer}
                  onChange={(e) => setQ({ answer: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="gov-q-notes">Not</label>
                <textarea
                  id="gov-q-notes"
                  className="ent-asmtextarea"
                  value={questionForm.notes}
                  onChange={(e) => setQ({ notes: e.target.value })}
                />
              </div>
            </div>
          )}

          <div className="ent-asmactions">
            <button type="button" className="btn" onClick={save}>
              Kaydet
            </button>
            <button type="button" className="btn" onClick={closeForms}>
              Vazgeç
            </button>
          </div>
        </section>
      )}

      <SourceNote
        refs={[
          'arsam.governanceRecords.v1 (canlı depo)',
          'src/data/raci.ts (yalnız ilk tohum)',
          'src/data/enterpriseQuestions.ts (yalnız ilk tohum)',
        ]}
      />
    </div>
  );
}
