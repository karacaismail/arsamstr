import { useEffect, useMemo, useState } from 'react';
import { PageHeader } from '../../components/PageHeader';
import { KpiCard } from '../../components/KpiCard';
import {
  ACTION_LABELS,
  APPROVAL_POLICY,
  BAND_LABELS,
  REQUEST_STATUS_LABELS,
  RequestStatus,
  bandFor,
  type Actor,
  type SpendRequest,
} from '../../domain/approvals';
import {
  TransitionKind,
  TRANSITION_LABELS,
  canOpenTransition,
  canTransition,
  transitionNeedsPayload,
  workflowNextStep,
} from '../../domain/approvalWorkflow';
import { approvalStore, useApprovalState } from '../../services/approvalStore';
import { budgetStore, useBudgetLines } from '../../services/budgetStore';
import {
  BUDGET_ORIGIN_LABEL,
  BUDGET_PROVENANCE_LABEL,
  budgetPosition,
  type BudgetLine,
} from '../../domain/budget';
import { detectSplitPurchase, requiredApproverRole } from '../../services/approvalService';
import { LABELS, RoleScope } from '../../domain/enums';
import {
  Disclosure,
  EntTable,
  KeyValue,
  ProvenanceBox,
  SourceNote,
  fmt,
} from '../enterprise/components';

/**
 * Harcama onayı kontrol düzlemi — GERÇEK yaşam döngüsü.
 *
 * Sayfa artık statik dizi okumaz: talepler, olaylar ve vekâletler kalıcı depodan
 * gelir; her eylem `applyTransition` üzerinden geçer ve reddedilen bir eylem
 * hiçbir şey yazmaz.
 *
 * DÜRÜSTLÜK SINIRI sayfanın en üstünde ve değişmezler kutusunda tekrarlanır:
 * burası YEREL bir frontend prototipidir; sunucu tarafı güvenli yetkilendirme,
 * üretim RBAC'ı, gerçek ödeme icrası ve değiştirilemez sunucu denetim kaydı
 * YOKTUR.
 */

const ACTORS: Actor[] = [
  { name: 'Yönetici', role: RoleScope.EXECUTIVE_MANAGER },
  { name: 'Patron / Yatırımcı', role: RoleScope.INVESTOR_OWNER },
  { name: 'Muhasebe', role: RoleScope.MANAGER_ONLY },
  { name: 'Ayşe (İdari)', role: RoleScope.MANAGER_ONLY },
];

/** Bugünün tarihi yalnızca form VARSAYILANIDIR; kullanıcı görür ve değiştirebilir. */
const today = (): string => new Date().toISOString().slice(0, 10);

const EMPTY_DRAFT = {
  title: '',
  amount: '',
  category: '',
  vendor: '',
  /** Artık serbest metin DEĞİL: kayıtlı bütçe kalemlerinden seçilen kimlik. */
  budgetLineId: '',
  evidenceRefs: '',
  needBy: '',
  emergency: false,
  notes: '',
};

type DraftForm = typeof EMPTY_DRAFT;

const EMPTY_LINE = {
  name: '',
  category: '',
  period: '',
  allocated: '',
  note: '',
};

type LineForm = typeof EMPTY_LINE;

/** Ret yüzeyi: tek zorunlu alan — insan gerekçesi. */
const EMPTY_REJECT = { reason: '' };
type RejectForm = typeof EMPTY_REJECT;

/**
 * Ödeme sonrası kanıt yüzeyi: zorunlu referans + İSTEĞE BAĞLI not.
 *
 * İkisi AYRI alandır çünkü deftere de ayrı sütunlar olarak düşerler: referansı
 * serbest notun içine gömmek, tüketiciyi düz yazı ayrıştırmaya zorlardı.
 */
const EMPTY_EVIDENCE = { ref: '', note: '' };
type EvidenceForm = typeof EMPTY_EVIDENCE;

/** Türkçe ondalık ayracıyla girilen tutarı sayıya çevirir. */
const toAmount = (raw: string): number => {
  const n = Number(raw.trim().replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : Number.NaN;
};

/**
 * Form alanlarını depo biçimine çevirir.
 *
 * Oluşturma ve DÜZENLEME aynı işlevi kullanır: iki yol farklı normalleştirseydi
 * düzenlenen bir taslak, oluşturulanla aynı kurallara uymayan bir kayıt hâline
 * gelirdi (boşluklu tedarikçi, ayrıştırılmamış kanıt listesi, "" ile null farkı).
 *
 * Eski serbest metin `budgetLine` alanı SEÇİLEN kalemin adından türetilir:
 * kayıpsızlık için alan yaşamaya devam eder ama artık uydurma bir etiket değil,
 * gerçekten seçilen kalemin karşılığıdır. Yetki yine yalnızca kimlikten doğar.
 */
const normalizeDraft = (d: DraftForm, lines: BudgetLine[]) => {
  const amount = Number(d.amount.trim().replace(',', '.'));
  const id = d.budgetLineId.trim() === '' ? null : d.budgetLineId.trim();
  const line = id == null ? null : lines.find((l) => l.id === id) ?? null;
  return {
    title: d.title.trim(),
    amount: Number.isFinite(amount) ? amount : 0,
    category: d.category.trim(),
    vendor: d.vendor.trim(),
    budgetLine: line ? `${line.name} (${line.period})` : '',
    budgetLineId: id,
    evidenceRefs: d.evidenceRefs
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s !== ''),
    needBy: d.needBy.trim() === '' ? null : d.needBy.trim(),
    emergency: d.emergency,
    notes: d.notes.trim() === '' ? null : d.notes.trim(),
  };
};

/** Saklanan talebi düzenleme formuna geri çevirir — kullanıcı sıfırdan yazmaz. */
const toForm = (r: SpendRequest): DraftForm => ({
  title: r.title,
  amount: String(r.amount),
  category: r.category,
  vendor: r.vendor,
  budgetLineId: r.budgetLineId ?? '',
  evidenceRefs: r.evidenceRefs.join(', '),
  needBy: r.needBy ?? '',
  emergency: r.emergency,
  notes: r.notes ?? '',
});

/** Taslak dışı bir talebin neden düzenlenemediği — gerekçe gizlenmez. */
const editLockReason = (r: SpendRequest): string =>
  `Yalnızca taslak düzenlenebilir; bu talebin durumu “${REQUEST_STATUS_LABELS[r.status]}”. ` +
  'Gönderilmiş bir talep geriye dönük değiştirilemez.';

export default function ApprovalsPage() {
  const state = useApprovalState();
  const lines = useBudgetLines();
  const [lineDraft, setLineDraft] = useState({ ...EMPTY_LINE });
  /** Düzenlenen KALEMİN kimliği; null ise kalem düzenleme yüzeyi kapalıdır. */
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [lineEditForm, setLineEditForm] = useState<LineForm>({ ...EMPTY_LINE });
  const [actorIdx, setActorIdx] = useState(0);
  const [asOf, setAsOf] = useState(today);
  const [draft, setDraft] = useState({ ...EMPTY_DRAFT });
  const [failure, setFailure] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Düzenlenen TASLAĞIN kimliği; null ise düzenleme yüzeyi kapalıdır. */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<DraftForm>({ ...EMPTY_DRAFT });
  /** Reddedilen TALEBİN kimliği; null ise ret yüzeyi kapalıdır. */
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectForm, setRejectForm] = useState<RejectForm>({ ...EMPTY_REJECT });
  /** Kanıt eklenen TALEBİN kimliği; null ise kanıt yüzeyi kapalıdır. */
  const [evidencingId, setEvidencingId] = useState<string | null>(null);
  const [evidenceForm, setEvidenceForm] = useState<EvidenceForm>({ ...EMPTY_EVIDENCE });
  /** Bir yüzey kapandıktan sonra odağın döneceği DOM eleman kimliği. */
  const [restoreFocusTo, setRestoreFocusTo] = useState<string | null>(null);

  /**
   * Bir yüzey kapanınca odak, onu açan düğmeye geri döner.
   *
   * Düğme kimlikle DOM'dan YENİDEN bulunur ve odaklama çizimden SONRA yapılır:
   * saklanan bir eleman referansı satır yeniden çizildiğinde bayatlar, odak da
   * sessizce gövdeye düşerdi — klavye kullanıcısı için bu, listedeki yerini
   * kaybetmek demektir.
   *
   * Eylem başarıyla uygulandıktan sonra o düğme KAPANMIŞ olabilir (reddedilen
   * bir talepte “Reddet” artık uygulanamaz). Kapalı bir düğmeyi odaklamak da
   * odağı gövdeye düşürür; bu yüzden hedef yoksa ya da kapalıysa odak, sonucu
   * anlatan durum bölgesine taşınır.
   */
  useEffect(() => {
    if (!restoreFocusTo) return;
    const el = document.getElementById(restoreFocusTo);
    const usable = el instanceof HTMLElement && !(el as HTMLButtonElement).disabled;
    if (usable) (el as HTMLElement).focus();
    else document.getElementById('approval-notice')?.focus();
    setRestoreFocusTo(null);
  }, [restoreFocusTo]);

  const actor = ACTORS[actorIdx];

  const evaluated = useMemo(
    () =>
      state.requests.map((r) => ({
        req: r,
        band: bandFor(r.amount),
        split: detectSplitPurchase(r, state.requests),
        checks: {
          SUBMIT: canTransition(state, {
            kind: TransitionKind.SUBMIT,
            requestId: r.id,
            actor,
            asOf,
          }),
          APPROVE: canTransition(state, {
            kind: TransitionKind.APPROVE,
            requestId: r.id,
            actor,
            asOf,
          }),
          PAY: canTransition(state, { kind: TransitionKind.PAY, requestId: r.id, actor, asOf }),
          /**
           * RET ve KANIT yüzeyleri, zorunlu yüklerini (gerekçe / referans)
           * kullanıcı YAZMADAN ÖNCE açılabilmelidir. Bu yüzden satır düzeyinde
           * yükten bağımsız uygunluk sorulur; yükün kendisi yüzeyin KAYDET
           * düğmesinde ve her hâlükârda geçiş katmanında denetlenir.
           */
          REJECT: canOpenTransition(state, {
            kind: TransitionKind.REJECT,
            requestId: r.id,
            actor,
            asOf,
          }),
          EVIDENCE: canOpenTransition(state, {
            kind: TransitionKind.EVIDENCE,
            requestId: r.id,
            actor,
            asOf,
          }),
        },
      })),
    [state, actor, asOf],
  );

  /**
   * Düzenleme yüzeyinin kaynağı DEPODUR, form durumu değil.
   *
   * Talep silinir ya da başka bir yoldan TASLAK olmaktan çıkarsa yüzey kendi
   * kendine kapanır: aksi hâlde kullanıcı, artık düzenlenemeyen bir kaydı
   * düzenliyormuş gibi görür ve kaydetme anında sürprizle karşılaşırdı.
   */
  const editingRequest =
    (editingId != null &&
      state.requests.find((r) => r.id === editingId && r.status === RequestStatus.DRAFT)) ||
    null;

  /**
   * Ret ve kanıt yüzeylerinin kaynağı da DEPODUR.
   *
   * Talep başka bir yoldan gereken durumdan çıkarsa (ret uygulanır, ödeme geri
   * alınır, kayıt silinir) yüzey kendiliğinden kapanır: aksi hâlde kullanıcı
   * artık uygulanamayan bir eylemin formunu doldurmaya devam eder ve kaydetme
   * anında sürprizle karşılaşırdı.
   */
  const rejectingRequest =
    (rejectingId != null &&
      state.requests.find((r) => r.id === rejectingId && r.status === RequestStatus.REQUESTED)) ||
    null;

  const evidencingRequest =
    (evidencingId != null &&
      state.requests.find((r) => r.id === evidencingId && r.status === RequestStatus.PAID)) ||
    null;

  /** Yüzeydeki KAYDET düğmesi TAM denetimden geçer — yük dâhil. */
  const rejectCheck = rejectingRequest
    ? canTransition(state, {
        kind: TransitionKind.REJECT,
        requestId: rejectingRequest.id,
        actor,
        asOf,
        reason: rejectForm.reason,
      })
    : null;

  const evidenceCheck = evidencingRequest
    ? canTransition(state, {
        kind: TransitionKind.EVIDENCE,
        requestId: evidencingRequest.id,
        actor,
        asOf,
        evidenceRef: evidenceForm.ref,
      })
    : null;

  const describe = (err: unknown): string => {
    const name = err instanceof Error ? err.name : '';
    if (name === 'ApprovalTransitionError' || name === 'BudgetRuleError') {
      return (err as Error & { reasons: string[] }).reasons.join(' ');
    }
    if (name === 'RuntimeBlockedError') {
      return (
        'Veri katmanı koruma modunda olduğu için işlem kapalıdır. Kayıtlı talep ve ' +
        'olaylarınız olduğu gibi duruyor; hiçbiri değiştirilmedi.'
      );
    }
    if (name === 'RepositoryBlockedError') {
      return (
        'Bu tarayıcıda saklanan onay verisi okunamıyor; üzerine yazılmadı. Ham kayıt ' +
        'olduğu gibi yerinde bırakıldı.'
      );
    }
    return (
      'Tarayıcı kalıcı deposu şu anda yazma kabul etmiyor (kota veya izin). İşlem ' +
      'kaydedilmedi; mevcut kayıtlı veri olduğu gibi duruyor.'
    );
  };

  const run = (fn: () => void, success: string): void => {
    try {
      fn();
    } catch (err) {
      setFailure(describe(err));
      setNotice(null);
      return;
    }
    setFailure(null);
    setNotice(success);
  };

  const onCreateDraft = (e: React.FormEvent): void => {
    e.preventDefault();
    run(() => {
      approvalStore.createDraft(normalizeDraft(draft, lines), actor);
      setDraft({ ...EMPTY_DRAFT });
    }, 'Taslak oluşturuldu. Gönderilmeden önce düzenlenebilir.');
  };

  // -------------------------------------------------------------------------
  // Bütçe kalemi yaşam döngüsü
  // -------------------------------------------------------------------------

  const onCreateLine = (e: React.FormEvent): void => {
    e.preventDefault();
    run(() => {
      budgetStore.createLine({
        name: lineDraft.name,
        category: lineDraft.category,
        period: lineDraft.period,
        allocated: toAmount(lineDraft.allocated),
        note: lineDraft.note.trim() === '' ? null : lineDraft.note,
      });
      setLineDraft({ ...EMPTY_LINE });
    }, 'Bütçe kalemi eklendi. Bu bir KULLANICI VARSAYIMIDIR; muhasebe gerçekleşeni değildir.');
  };

  const onStartEditLine = (line: BudgetLine): void => {
    setEditingLineId(line.id);
    setLineEditForm({
      name: line.name,
      category: line.category,
      period: line.period,
      allocated: String(line.allocated),
      note: line.note ?? '',
    });
    setFailure(null);
    setNotice(null);
  };

  /** Vazgeçme HİÇBİR yazma yapmaz: kalem olduğu gibi kalır. */
  const onCancelEditLine = (): void => {
    setEditingLineId(null);
    setLineEditForm({ ...EMPTY_LINE });
    setNotice(null);
    setFailure(null);
  };

  const onSaveLine = (e: React.FormEvent): void => {
    e.preventDefault();
    const id = editingLineId;
    if (!id) return;
    run(() => {
      budgetStore.updateLine(id, {
        name: lineEditForm.name,
        category: lineEditForm.category,
        period: lineEditForm.period,
        allocated: toAmount(lineEditForm.allocated),
        note: lineEditForm.note.trim() === '' ? null : lineEditForm.note,
      });
      setEditingLineId(null);
      setLineEditForm({ ...EMPTY_LINE });
    }, 'Bütçe kalemi güncellendi.');
  };

  const onRemoveLine = (line: BudgetLine): void => {
    run(() => budgetStore.removeLine(line.id), `Bütçe kalemi silindi: ${line.name}.`);
  };

  const onStartEdit = (req: SpendRequest): void => {
    setEditingId(req.id);
    setEditForm(toForm(req));
    setFailure(null);
    setNotice(null);
  };

  /** Vazgeçme HİÇBİR yazma yapmaz: taslak olduğu gibi kalır, odak geri döner. */
  const onCancelEdit = (): void => {
    setRestoreFocusTo(editingId == null ? null : `edit-btn-${editingId}`);
    setEditingId(null);
    setEditForm({ ...EMPTY_DRAFT });
    setNotice(null);
    setFailure(null);
  };

  const onSaveEdit = (e: React.FormEvent): void => {
    e.preventDefault();
    const id = editingId;
    if (!id) return;
    run(() => {
      approvalStore.updateDraft(id, normalizeDraft(editForm, lines));
      setEditingId(null);
      setEditForm({ ...EMPTY_DRAFT });
      setRestoreFocusTo(`edit-btn-${id}`);
    }, 'Taslak güncellendi. Değişiklikler kaydedildi; onay olayı oluşturulmadı.');
  };

  const onTransition = (kind: TransitionKind, req: SpendRequest): void => {
    run(
      () => approvalStore.transition({ kind, requestId: req.id, actor, asOf }),
      `${TRANSITION_LABELS[kind]} işlemi uygulandı: ${req.title}.`,
    );
  };

  // -------------------------------------------------------------------------
  // Ret (REQUESTED → REJECTED) — gerekçe ZORUNLU
  // -------------------------------------------------------------------------

  const onStartReject = (req: SpendRequest): void => {
    setRejectingId(req.id);
    setRejectForm({ ...EMPTY_REJECT });
    setEvidencingId(null);
    setFailure(null);
    setNotice(null);
  };

  /** Vazgeçme HİÇBİR yazma yapmaz: talep olduğu gibi TALEP EDİLDİ kalır. */
  const onCancelReject = (): void => {
    setRestoreFocusTo(rejectingId == null ? null : `reject-btn-${rejectingId}`);
    setRejectingId(null);
    setRejectForm({ ...EMPTY_REJECT });
    setNotice(null);
    setFailure(null);
  };

  const onSubmitReject = (e: React.FormEvent): void => {
    e.preventDefault();
    const req = rejectingRequest;
    if (!req) return;
    run(() => {
      approvalStore.transition({
        kind: TransitionKind.REJECT,
        requestId: req.id,
        actor,
        asOf,
        reason: rejectForm.reason,
      });
      setRejectingId(null);
      setRejectForm({ ...EMPTY_REJECT });
      setRestoreFocusTo(`reject-btn-${req.id}`);
    }, `Talep reddedildi: ${req.title}. Gerekçe olay defterine eklendi; talep geriye dönük değişmedi.`);
  };

  // -------------------------------------------------------------------------
  // Ödeme sonrası kanıt (PAID → PAID) — referans ZORUNLU, not isteğe bağlı
  // -------------------------------------------------------------------------

  const onStartEvidence = (req: SpendRequest): void => {
    setEvidencingId(req.id);
    setEvidenceForm({ ...EMPTY_EVIDENCE });
    setRejectingId(null);
    setFailure(null);
    setNotice(null);
  };

  /** Vazgeçme HİÇBİR yazma yapmaz: defter olduğu gibi kalır. */
  const onCancelEvidence = (): void => {
    setRestoreFocusTo(evidencingId == null ? null : `evidence-btn-${evidencingId}`);
    setEvidencingId(null);
    setEvidenceForm({ ...EMPTY_EVIDENCE });
    setNotice(null);
    setFailure(null);
  };

  const onSubmitEvidence = (e: React.FormEvent): void => {
    e.preventDefault();
    const req = evidencingRequest;
    if (!req) return;
    run(() => {
      approvalStore.transition({
        kind: TransitionKind.EVIDENCE,
        requestId: req.id,
        actor,
        asOf,
        evidenceRef: evidenceForm.ref,
        note: evidenceForm.note.trim() === '' ? null : evidenceForm.note,
      });
      setEvidencingId(null);
      setEvidenceForm({ ...EMPTY_EVIDENCE });
      setRestoreFocusTo(`evidence-btn-${req.id}`);
    }, `Ödeme sonrası kanıt eklendi: ${req.title}. Talep ÖDENDİ durumunda kaldı; önceki kayıtlar değişmedi.`);
  };

  const blockedCount = evaluated.filter((e) => !e.checks.APPROVE.ok).length;
  const splitCount = evaluated.filter((e) => e.split.split).length;
  const byStatus = (s: RequestStatus): number =>
    state.requests.filter((r) => r.status === s).length;

  /**
   * Kalem durumları TALEPLERDEN türetilir; ayrı bir "kalan" alanı saklanmaz.
   * Saklanan bir bakiye, onay ile kalem arasında sessizce tutarsız kalabilirdi;
   * türetilen bakiye her onaydan sonra kendiliğinden doğrudur.
   */
  const positions = useMemo(
    () => lines.map((line) => budgetPosition(line, state.requests)),
    [lines, state.requests],
  );

  const editingLine = (editingLineId != null && lines.find((l) => l.id === editingLineId)) || null;

  const lineLabel = (id: string | null | undefined): React.ReactNode => {
    if (id == null || id === '') return <span className="cell-missing">SEÇİLMEDİ</span>;
    const line = lines.find((l) => l.id === id);
    return line ? `${line.name} (${line.period})` : <span className="cell-missing">ÇÖZÜLEMEDİ</span>;
  };

  /**
   * Düzenle eylemi. TASLAK dışındaki talepte düğme KAPALIDIR ve gerekçesi
   * `aria-describedby` ile düğmeye bağlanır: kilit sessiz kalmaz.
   */
  const editButton = (req: SpendRequest): React.ReactNode => {
    const editable = req.status === RequestStatus.DRAFT;
    const whyId = `why-edit-${req.id}`;
    return (
      <span className="ent-actionwrap">
        <button
          type="button"
          id={`edit-btn-${req.id}`}
          className="btn"
          disabled={!editable}
          aria-describedby={editable ? undefined : whyId}
          aria-expanded={editable ? editingId === req.id : undefined}
          onClick={() => onStartEdit(req)}
        >
          Düzenle
        </button>
        {!editable && (
          <span id={whyId} className="cell-missing ent-whynot">
            {editLockReason(req)}
          </span>
        )}
      </span>
    );
  };

  /**
   * Zorunlu yükü olan bir eylemin YÜZEYİNİ açan düğme.
   *
   * Geçişi KENDİSİ uygulamaz: gerekçe/referans alınmadan uygulanamaz. Kapalıysa
   * nedeni `aria-describedby` ile düğmeye bağlanır — kilit sessiz kalmaz.
   */
  const surfaceButton = (
    kind: TransitionKind,
    e: (typeof evaluated)[number],
    id: string,
    open: boolean,
    onOpen: (req: SpendRequest) => void,
  ): React.ReactNode => {
    const check = e.checks[kind];
    const whyId = `why-${kind}-${e.req.id}`;
    return (
      <span className="ent-actionwrap">
        <button
          type="button"
          id={id}
          className="btn"
          disabled={!check.ok}
          aria-describedby={check.ok ? undefined : whyId}
          aria-expanded={check.ok ? open : undefined}
          onClick={() => onOpen(e.req)}
        >
          {TRANSITION_LABELS[kind]}
        </button>
        {!check.ok && (
          <span id={whyId} className="cell-missing ent-whynot">
            {check.reasons.join(' ')}
          </span>
        )}
      </span>
    );
  };

  const actionButton = (
    kind: TransitionKind,
    e: (typeof evaluated)[number],
  ): React.ReactNode => {
    const check = e.checks[kind];
    return (
      <span className="ent-actionwrap">
        <button
          type="button"
          className={`btn ${check.ok ? 'primary' : ''}`}
          disabled={!check.ok}
          aria-describedby={check.ok ? undefined : `why-${kind}-${e.req.id}`}
          onClick={() => onTransition(kind, e.req)}
        >
          {TRANSITION_LABELS[kind]}
        </button>
        {!check.ok && (
          <span id={`why-${kind}-${e.req.id}`} className="cell-missing ent-whynot">
            {check.reasons.join(' ')}
          </span>
        )}
      </span>
    );
  };

  return (
    <div className="section-gap">
      <PageHeader
        title="Onay, Bütçe ve Yetki Devri"
        desc="Talep → onay → ödeme → kanıt akışı; kanonik harcama eşikleri, görevler ayrılığı, bölünmüş satın alma engeli, acil yol ve vekâlet devri."
        source="_strategic.json → authority.decisionTable (kanonik eşikler)"
      />

      <div className="warnbox">
        <b>Bu bir YEREL FRONTEND kontrol düzlemi prototipidir.</b> Buradaki akış{' '}
        <b>sunucu tarafı güvenli yetkilendirme değildir</b>; üretim RBAC’ı, gerçek{' '}
        <b>ödeme icrası</b> ve <b>değiştirilemez</b> sunucu denetim kaydı <b>yoktur</b>.
        “Öde” düğmesi hiçbir para hareketi başlatmaz; yalnızca bu tarayıcıdaki kaydın
        durumunu ilerletir. Kayıt, tarayıcı deposunda tutulan “ekleme-yalnız” bir
        sunumdur; hukuki veya mali kanıt değeri taşımaz ve bir dağıtım/üretim ortamı
        iddiası içermez.
      </div>

      <div className="kpis">
        <KpiCard value={state.requests.length} label="Harcama talebi" />
        <KpiCard value={byStatus(RequestStatus.DRAFT)} label="Taslak" tone="alt" />
        <KpiCard value={byStatus(RequestStatus.REQUESTED)} label="Onay bekliyor" tone="warn" />
        <KpiCard value={byStatus(RequestStatus.APPROVED)} label="Ödeme bekliyor" tone="warn" />
        <KpiCard value={byStatus(RequestStatus.PAID)} label="Ödendi" tone="good" />
        <KpiCard value={byStatus(RequestStatus.REJECTED)} label="Reddedildi" tone="bad" />
        <KpiCard value={blockedCount} label="Seçili rolde onaylanamayan" tone="bad" />
        <KpiCard value={splitCount} label="Bölünmüş satın alma şüphesi" tone="warn" />
        <KpiCard value={state.delegations.length} label="Vekâlet kaydı" tone="alt" />
      </div>

      <section className="card">
        <h2>Politika</h2>
        <KeyValue
          pairs={[
            ['Politika sürümü', APPROVAL_POLICY.version],
            ['Yürürlük', `${APPROVAL_POLICY.effectiveFrom} → ${APPROVAL_POLICY.effectiveTo ?? 'süresiz'}`],
            ['Para birimi', APPROVAL_POLICY.currency],
            [
              'Eşikler',
              `${BAND_LABELS.UNDER_50K} · ${BAND_LABELS.BETWEEN_50K_250K} · ${BAND_LABELS.OVER_250K}`,
            ],
            ['Bölünme penceresi', `${APPROVAL_POLICY.splitWindowDays} gün`],
            ['Görevler ayrılığı', APPROVAL_POLICY.segregationRule],
            ['Kanıt kuralı', APPROVAL_POLICY.evidenceRule],
            ['Acil yol', APPROVAL_POLICY.emergencyPath],
            ['Kaynak', APPROVAL_POLICY.source],
          ]}
        />
        <EntTable
          caption="Yetki bantları ve onaylayan rol"
          columns={[
            { key: 'b', header: 'Bant', render: (b) => BAND_LABELS[b] },
            { key: 'r', header: 'Onaylayan rol', render: (b) => LABELS.role[requiredApproverRole(b)] },
          ]}
          rows={['UNDER_50K', 'BETWEEN_50K_250K', 'OVER_250K'] as const}
          rowKey={(b) => b}
        />
      </section>

      <div className="filterbar">
        <label>
          Bu rolle değerlendir
          <select value={actorIdx} onChange={(e) => setActorIdx(Number(e.target.value))}>
            {ACTORS.map((a, i) => (
              <option key={a.name} value={i}>
                {a.name} — {LABELS.role[a.role]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Değerlendirme tarihi
          <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        </label>
        <span className="desc">
          Kurallar seçili role ve tarihe göre yeniden değerlendirilir; vekâlet geçerliliği
          bu tarihe göre ölçülür.
        </span>
      </div>

      {failure && (
        <p className="warnbox" role="alert">
          <b>İşlem tamamlanmadı:</b> {failure}
        </p>
      )}
      {notice && (
        /**
         * `tabIndex={-1}`: fare ya da klavye SIRASINA girmez, ama bir yüzey
         * kapandıktan sonra odağın gövdeye düşmemesi için programlı olarak
         * odaklanabilir (bkz. `restoreFocusTo` etkisi).
         */
        <p id="approval-notice" tabIndex={-1} className="infobox" role="status">
          {notice}
        </p>
      )}

      <section className="card" aria-labelledby="budget-h">
        <h2 id="budget-h">Bütçe kalemleri ve kalan bakiye</h2>
        <p className="desc">
          Onay artık talep edenin işaretlediği bir kutuya değil, <b>kayıtlı bütçe kalemine</b>{' '}
          bakar. Kalan bakiye <b>ayrılan tutar − aynı kalemdeki onaylanmış/ödenmiş taleplerin
          toplamı</b> olarak hesaplanır; her talep <b>bir kez</b> sayılır ve ödeme aynı tutarı
          ikinci kez düşmez.
        </p>
        <div className="warnbox">
          <b>Buradaki tutarlar {BUDGET_PROVENANCE_LABEL.toLocaleLowerCase('tr-TR')} değerlerdir.</b>{' '}
          {BUDGET_ORIGIN_LABEL} olarak yalnızca bu tarayıcıda yaşarlar; <b>muhasebe/ERP
          gerçekleşeni</b>, onaylı kurumsal bütçe, banka bakiyesi ya da mali tablo{' '}
          <b>değildir</b>.
        </div>

        <form onSubmit={onCreateLine} className="ent-asmform">
          <div className="ent-draftgrid">
            <label htmlFor="b-name">Bütçe kalemi adı</label>
            <input
              id="b-name"
              className="ent-asminput"
              value={lineDraft.name}
              onChange={(e) => setLineDraft((d) => ({ ...d, name: e.target.value }))}
            />

            <label htmlFor="b-category">Bütçe kategorisi</label>
            <input
              id="b-category"
              className="ent-asminput"
              value={lineDraft.category}
              onChange={(e) => setLineDraft((d) => ({ ...d, category: e.target.value }))}
            />

            <label htmlFor="b-period">Bütçe dönemi</label>
            <input
              id="b-period"
              className="ent-asminput"
              value={lineDraft.period}
              onChange={(e) => setLineDraft((d) => ({ ...d, period: e.target.value }))}
            />

            <label htmlFor="b-allocated">Ayrılan tutar (₺)</label>
            <input
              id="b-allocated"
              className="ent-asminput"
              value={lineDraft.allocated}
              onChange={(e) => setLineDraft((d) => ({ ...d, allocated: e.target.value }))}
            />

            <label htmlFor="b-note">Bütçe notu</label>
            <input
              id="b-note"
              className="ent-asminput"
              value={lineDraft.note}
              onChange={(e) => setLineDraft((d) => ({ ...d, note: e.target.value }))}
            />
          </div>
          <div className="ent-asmactions">
            <button type="submit" className="btn primary">
              Bütçe kalemi ekle
            </button>
          </div>
        </form>

        <EntTable
          caption="Bütçe kalemleri — ayrılan, taahhüt edilen ve kalan tutar"
          columns={[
            { key: 'n', header: 'Kalem', render: (p) => <b>{p.line.name}</b> },
            { key: 'c', header: 'Kategori', render: (p) => p.line.category },
            { key: 'pr', header: 'Dönem', render: (p) => p.line.period },
            { key: 'al', header: 'Ayrılan (₺)', numeric: true, render: (p) => fmt(p.allocated) },
            {
              key: 'cm',
              header: 'Taahhüt (₺)',
              numeric: true,
              render: (p) => fmt(p.committed),
            },
            {
              key: 'rm',
              header: 'Kalan (₺)',
              numeric: true,
              render: (p) =>
                p.remaining < 0 ? (
                  <span className="cell-missing">{fmt(p.remaining)}</span>
                ) : (
                  fmt(p.remaining)
                ),
            },
            { key: 'pv', header: 'Kaynak', render: () => BUDGET_PROVENANCE_LABEL },
            {
              key: 'ed',
              header: 'Düzenle',
              render: (p) => (
                <button
                  type="button"
                  id={`edit-line-btn-${p.line.id}`}
                  className="btn"
                  aria-expanded={editingLineId === p.line.id}
                  onClick={() => onStartEditLine(p.line)}
                >
                  Kalemi düzenle
                </button>
              ),
            },
            {
              key: 'rmv',
              header: 'Sil',
              render: (p) => (
                <button type="button" className="btn" onClick={() => onRemoveLine(p.line)}>
                  Kalemi sil
                </button>
              ),
            },
          ]}
          rows={positions}
          rowKey={(p) => p.line.id}
          empty="Kayıtlı bütçe kalemi yok. Onay verilebilmesi için önce kalem tanımlanmalıdır."
        />

        {editingLine && (
          <form onSubmit={onSaveLine} className="ent-asmform ent-lineeditform">
            <h3>Bütçe kalemini düzenle — {editingLine.name}</h3>
            <p className="desc">
              Tahsisat, <b>onaylanmış/ödenmiş taahhüdün altına indirilemez</b>: var olan onaylar
              sessizce bütçesiz bırakılamaz. Bir talebe bağlı kalem <b>silinemez</b>.
            </p>
            <div className="ent-draftgrid">
              <label htmlFor="b-edit-name">Düzenlenen kalem adı</label>
              <input
                id="b-edit-name"
                className="ent-asminput"
                value={lineEditForm.name}
                onChange={(e) => setLineEditForm((d) => ({ ...d, name: e.target.value }))}
              />

              <label htmlFor="b-edit-category">Düzenlenen bütçe kategorisi</label>
              <input
                id="b-edit-category"
                className="ent-asminput"
                value={lineEditForm.category}
                onChange={(e) => setLineEditForm((d) => ({ ...d, category: e.target.value }))}
              />

              <label htmlFor="b-edit-period">Düzenlenen bütçe dönemi</label>
              <input
                id="b-edit-period"
                className="ent-asminput"
                value={lineEditForm.period}
                onChange={(e) => setLineEditForm((d) => ({ ...d, period: e.target.value }))}
              />

              <label htmlFor="b-edit-allocated">Düzenlenen ayrılan tutar (₺)</label>
              <input
                id="b-edit-allocated"
                className="ent-asminput"
                value={lineEditForm.allocated}
                onChange={(e) => setLineEditForm((d) => ({ ...d, allocated: e.target.value }))}
              />

              <label htmlFor="b-edit-note">Düzenlenen bütçe notu</label>
              <input
                id="b-edit-note"
                className="ent-asminput"
                value={lineEditForm.note}
                onChange={(e) => setLineEditForm((d) => ({ ...d, note: e.target.value }))}
              />
            </div>
            <div className="ent-asmactions">
              <button type="submit" className="btn primary">
                Bütçe kalemini kaydet
              </button>
              <button type="button" className="btn" onClick={onCancelEditLine}>
                Bütçe düzenlemesinden vazgeç
              </button>
            </div>
          </form>
        )}
      </section>

      <section className="card">
        <h2>Yeni harcama talebi (taslak)</h2>
        <p className="desc">
          Taslak, seçili rol ({actor.name}) adına oluşturulur ve talep sahibi olarak bu kişi
          kaydedilir. Zorunlu alan denetimi <b>gönderim</b> anında uygulanır.
        </p>
        <form onSubmit={onCreateDraft} className="ent-asmform">
          <div className="ent-draftgrid">
            <label htmlFor="d-title">Talep başlığı</label>
            <input
              id="d-title"
              className="ent-asminput"
              value={draft.title}
              onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
            />

            <label htmlFor="d-amount">Tutar (₺)</label>
            <input
              id="d-amount"
              className="ent-asminput"
              value={draft.amount}
              onChange={(e) => setDraft((d) => ({ ...d, amount: e.target.value }))}
            />

            <label htmlFor="d-category">Kategori</label>
            <input
              id="d-category"
              className="ent-asminput"
              value={draft.category}
              onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value }))}
            />

            <label htmlFor="d-vendor">Tedarikçi</label>
            <input
              id="d-vendor"
              className="ent-asminput"
              value={draft.vendor}
              onChange={(e) => setDraft((d) => ({ ...d, vendor: e.target.value }))}
            />

            <label htmlFor="d-budgetline">Bütçe kalemi</label>
            <select
              id="d-budgetline"
              className="ent-asminput"
              value={draft.budgetLineId}
              onChange={(e) => setDraft((d) => ({ ...d, budgetLineId: e.target.value }))}
            >
              <option value="">— Bütçe kalemi seçilmedi —</option>
              {lines.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.period})
                </option>
              ))}
            </select>

            <label htmlFor="d-evidence">Kanıt referansları (virgülle)</label>
            <input
              id="d-evidence"
              className="ent-asminput"
              value={draft.evidenceRefs}
              onChange={(e) => setDraft((d) => ({ ...d, evidenceRefs: e.target.value }))}
            />

            <label htmlFor="d-needby">İhtiyaç tarihi</label>
            <input
              id="d-needby"
              type="date"
              className="ent-asminput"
              value={draft.needBy}
              onChange={(e) => setDraft((d) => ({ ...d, needBy: e.target.value }))}
            />

            <label htmlFor="d-notes">Not</label>
            <input
              id="d-notes"
              className="ent-asminput"
              value={draft.notes}
              onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))}
            />
          </div>

          {/*
            “Bütçe uygun” kutusu KALDIRILDI. Talep edenin kendi beyanı hiçbir
            zaman bütçe denetimi değildi; onay artık seçilen kalemin kalan
            bakiyesine bakar (bkz. domain/budget.ts).
          */}
          <div className="ent-asmactions">
            <label className="ent-checkline">
              <input
                type="checkbox"
                checked={draft.emergency}
                onChange={(e) => setDraft((d) => ({ ...d, emergency: e.target.checked }))}
              />
              Acil yol
            </label>
            <button type="submit" className="btn primary">
              Taslak oluştur
            </button>
          </div>
        </form>
      </section>

      {editingRequest && (
        <section className="card" aria-labelledby="edit-draft-h">
          <h2 id="edit-draft-h">Taslağı düzenle — {editingRequest.title}</h2>
          <p className="desc">
            Yalnızca <b>taslak</b> düzenlenebilir. Kaydetmek mevcut talebi yerinde günceller:{' '}
            <b>yeni bir talep oluşturmaz</b> ve <b>onay olayı üretmez</b>. Alanlar, taslak
            oluşturmadaki kurallarla aynı biçimde normalleştirilir. <b>Vazgeç</b> hiçbir
            değişikliği kaydetmez.
          </p>
          <form onSubmit={onSaveEdit} className="ent-asmform ent-editform">
            <div className="ent-draftgrid">
              <label htmlFor="e-title">Düzenlenen talep başlığı</label>
              <input
                id="e-title"
                className="ent-asminput"
                value={editForm.title}
                onChange={(e) => setEditForm((d) => ({ ...d, title: e.target.value }))}
              />

              <label htmlFor="e-amount">Düzenlenen tutar (₺)</label>
              <input
                id="e-amount"
                className="ent-asminput"
                value={editForm.amount}
                onChange={(e) => setEditForm((d) => ({ ...d, amount: e.target.value }))}
              />

              <label htmlFor="e-category">Düzenlenen kategori</label>
              <input
                id="e-category"
                className="ent-asminput"
                value={editForm.category}
                onChange={(e) => setEditForm((d) => ({ ...d, category: e.target.value }))}
              />

              <label htmlFor="e-vendor">Düzenlenen tedarikçi</label>
              <input
                id="e-vendor"
                className="ent-asminput"
                value={editForm.vendor}
                onChange={(e) => setEditForm((d) => ({ ...d, vendor: e.target.value }))}
              />

              <label htmlFor="e-budgetline">Düzenlenen bütçe kalemi</label>
              <select
                id="e-budgetline"
                className="ent-asminput"
                value={editForm.budgetLineId}
                onChange={(e) => setEditForm((d) => ({ ...d, budgetLineId: e.target.value }))}
              >
                <option value="">— Bütçe kalemi seçilmedi —</option>
                {lines.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.period})
                  </option>
                ))}
              </select>

              <label htmlFor="e-evidence">Düzenlenen kanıt referansları (virgülle)</label>
              <input
                id="e-evidence"
                className="ent-asminput"
                value={editForm.evidenceRefs}
                onChange={(e) => setEditForm((d) => ({ ...d, evidenceRefs: e.target.value }))}
              />

              <label htmlFor="e-needby">Düzenlenen ihtiyaç tarihi</label>
              <input
                id="e-needby"
                type="date"
                className="ent-asminput"
                value={editForm.needBy}
                onChange={(e) => setEditForm((d) => ({ ...d, needBy: e.target.value }))}
              />

              <label htmlFor="e-notes">Düzenlenen not</label>
              <input
                id="e-notes"
                className="ent-asminput"
                value={editForm.notes}
                onChange={(e) => setEditForm((d) => ({ ...d, notes: e.target.value }))}
              />
            </div>

            {/* Düzenleme yüzeyinde de talep edenin “bütçe uygun” beyanı YOKTUR. */}
            <div className="ent-asmactions">
              <label className="ent-checkline" htmlFor="e-emergency">
                <input
                  id="e-emergency"
                  type="checkbox"
                  checked={editForm.emergency}
                  onChange={(e) => setEditForm((d) => ({ ...d, emergency: e.target.checked }))}
                />
                Düzenlenen acil yol
              </label>
              <button type="submit" className="btn primary">
                Taslağı kaydet
              </button>
              <button type="button" className="btn" onClick={onCancelEdit}>
                Vazgeç
              </button>
            </div>
          </form>
        </section>
      )}

      {rejectingRequest && rejectCheck && (
        <section className="card" aria-labelledby="reject-h">
          <h2 id="reject-h">Talebi reddet — {rejectingRequest.title}</h2>
          <p className="desc">
            Ret <b>talebi kapatır</b>: durum <b>Reddedildi</b> olur ve deftere{' '}
            <b>gerekçeyi taşıyan tek bir ret kaydı</b> düşer. Talebin kendisi{' '}
            <b>geriye dönük değiştirilmez</b>, önceki olaylar yeniden yazılmaz.{' '}
            <b>Gerekçe zorunludur</b>; gerekçesiz ret, kararın nedenini kayda geçirmeden
            talebi kapatmak olurdu. Reddedilen talep sonradan <b>onaylanamaz, ödenemez</b>{' '}
            ve <b>ödeme kanıtı alamaz</b>. <b>Vazgeç</b> hiçbir şey yazmaz.
          </p>
          <form onSubmit={onSubmitReject} className="ent-asmform ent-rejectform">
            <div className="ent-draftgrid">
              <label htmlFor="rj-reason">Ret gerekçesi</label>
              <textarea
                id="rj-reason"
                className="ent-asminput ent-asmtextarea"
                value={rejectForm.reason}
                onChange={(e) => setRejectForm({ reason: e.target.value })}
              />
            </div>
            {!rejectCheck.ok && (
              <ul className="ent-list ent-blocked" id="rj-why">
                {rejectCheck.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            )}
            <div className="ent-asmactions">
              <button
                type="submit"
                className="btn primary"
                disabled={!rejectCheck.ok}
                aria-describedby={rejectCheck.ok ? undefined : 'rj-why'}
              >
                Reddi uygula
              </button>
              <button type="button" className="btn" onClick={onCancelReject}>
                Retten vazgeç
              </button>
            </div>
          </form>
        </section>
      )}

      {evidencingRequest && evidenceCheck && (
        <section className="card" aria-labelledby="evidence-h">
          <h2 id="evidence-h">Ödeme sonrası kanıt ekle — {evidencingRequest.title}</h2>
          <p className="desc">
            Kanıt eklemek <b>durumu ilerletmez</b>: talep <b>Ödendi</b> kalır, ödeme öncesi
            kanıt listesi ve önceki olaylar <b>yeniden yazılmaz</b>. Deftere{' '}
            <b>referansı ayrı bir alanda taşıyan</b> tek bir kanıt kaydı eklenir.{' '}
            <b>Referans zorunludur</b> ve aynı referans <b>ikinci kez eklenemez</b>; not
            isteğe bağlıdır. <b>Vazgeç</b> hiçbir şey yazmaz.
          </p>
          <div className="warnbox">
            <b>Bu bir kanuni kanıt kasası değildir.</b> Eklenen referans yalnızca bu
            tarayıcıda yaşayan bir <b>işaret</b>tir; belgeyi saklamaz, doğrulamaz, banka ya
            da muhasebe kaydıyla eşleştirmez.
          </div>
          <form onSubmit={onSubmitEvidence} className="ent-asmform ent-evidenceform">
            <div className="ent-draftgrid">
              <label htmlFor="ev-ref">Ödeme sonrası kanıt referansı</label>
              <input
                id="ev-ref"
                className="ent-asminput"
                value={evidenceForm.ref}
                onChange={(e) => setEvidenceForm((d) => ({ ...d, ref: e.target.value }))}
              />

              <label htmlFor="ev-note">Kanıt notu</label>
              <input
                id="ev-note"
                className="ent-asminput"
                value={evidenceForm.note}
                onChange={(e) => setEvidenceForm((d) => ({ ...d, note: e.target.value }))}
              />
            </div>
            {!evidenceCheck.ok && (
              <ul className="ent-list ent-blocked" id="ev-why">
                {evidenceCheck.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            )}
            <div className="ent-asmactions">
              <button
                type="submit"
                className="btn primary"
                disabled={!evidenceCheck.ok}
                aria-describedby={evidenceCheck.ok ? undefined : 'ev-why'}
              >
                Kanıtı kaydet
              </button>
              <button type="button" className="btn" onClick={onCancelEvidence}>
                Kanıt eklemekten vazgeç
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="card">
        <h2>Harcama talepleri ve yaşam döngüsü</h2>
        <EntTable
          caption="Talep listesi — durum, bant, bütçe kalemi, kanıt ve uygulanabilir geçişler"
          columns={[
            { key: 't', header: 'Talep', render: (e) => <b>{e.req.title}</b> },
            { key: 'a', header: 'Tutar (₺)', numeric: true, render: (e) => fmt(e.req.amount) },
            { key: 'b', header: 'Bant', render: (e) => BAND_LABELS[e.band] },
            { key: 'c', header: 'Kategori', render: (e) => e.req.category },
            { key: 'v', header: 'Tedarikçi', render: (e) => e.req.vendor },
            { key: 'rb', header: 'Talep eden', render: (e) => e.req.requestedBy },
            {
              key: 'bg',
              header: 'Bütçe kalemi',
              render: (e) => lineLabel(e.req.budgetLineId),
            },
            {
              key: 'ev',
              header: 'Kanıt',
              render: (e) =>
                e.req.evidenceRefs.length ? e.req.evidenceRefs.join(', ') : <span className="cell-missing">YOK</span>,
            },
            { key: 's', header: 'Durum', render: (e) => REQUEST_STATUS_LABELS[e.req.status] },
            { key: 'ns', header: 'Sonraki adım', render: (e) => workflowNextStep(e.req) },
            { key: 'ed', header: 'Düzenle', render: (e) => editButton(e.req) },
            { key: 'g', header: 'Gönder', render: (e) => actionButton(TransitionKind.SUBMIT, e) },
            { key: 'o', header: 'Onayla', render: (e) => actionButton(TransitionKind.APPROVE, e) },
            {
              key: 'rj',
              header: 'Reddet',
              render: (e) =>
                surfaceButton(
                  TransitionKind.REJECT,
                  e,
                  `reject-btn-${e.req.id}`,
                  rejectingId === e.req.id,
                  onStartReject,
                ),
            },
            { key: 'p', header: 'Öde', render: (e) => actionButton(TransitionKind.PAY, e) },
            {
              key: 'evd',
              header: 'Ödeme kanıtı',
              render: (e) =>
                surfaceButton(
                  TransitionKind.EVIDENCE,
                  e,
                  `evidence-btn-${e.req.id}`,
                  evidencingId === e.req.id,
                  onStartEvidence,
                ),
            },
          ]}
          rows={evaluated}
          rowKey={(e) => e.req.id}
          empty="Kayıtlı harcama talebi yok."
        />
      </section>

      <section className="card">
        <h2>Kural değerlendirmesi ve olay defteri (talep bazında)</h2>
        {evaluated.map((e) => (
          <Disclosure
            key={e.req.id}
            summary={`${e.req.title} — ${fmt(e.req.amount)} ₺`}
            meta={
              <>
                <span className="badge s">{BAND_LABELS[e.band]}</span>{' '}
                <span className="badge s">{REQUEST_STATUS_LABELS[e.req.status]}</span>{' '}
                {e.split.split && <span className="badge b">Bölünmüş satın alma</span>}
              </>
            }
          >
            {(Object.keys(TRANSITION_LABELS) as TransitionKind[]).map((kind) => (
              <div key={kind}>
                <h3>
                  {TRANSITION_LABELS[kind]} kontrolü — {actor.name} · {asOf}
                </h3>
                {e.checks[kind].ok ? (
                  <p className="desc">
                    {transitionNeedsPayload(kind)
                      ? /*
                         * Yüklü eylemlerde "karşılanıyor" DEMEK YETMEZ: burada
                         * ölçülen yalnızca yüzeyin açılabilirliğidir. Zorunlu
                         * gerekçe/referans yazılmadan geçiş yine reddedilir;
                         * bunu söylememek, kullanıcıya olmayan bir yeşil ışık
                         * göstermek olurdu.
                         */
                        kind === TransitionKind.REJECT
                        ? 'Bu eylemin durum, yetki ve görevler ayrılığı koşulları karşılanıyor. ' +
                          'Uygulanabilmesi için ayrıca ZORUNLU bir ret gerekçesi yazılmalıdır; ' +
                          'gerekçe boşsa geçiş reddedilir.'
                        : 'Bu eylemin durum koşulu karşılanıyor. Uygulanabilmesi için ayrıca ' +
                          'ZORUNLU ve daha önce eklenmemiş bir kanıt referansı verilmelidir; ' +
                          'referans boşsa ya da yineleniyorsa geçiş reddedilir.'
                      : 'Bu geçişin tüm değişmezleri karşılanıyor.'}
                  </p>
                ) : (
                  <ul className="ent-list ent-blocked">
                    {e.checks[kind].reasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}

            {e.split.split && (
              <>
                <h3>Bölünmüş satın alma</h3>
                <ul className="ent-list ent-blocked">
                  {e.split.reasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
                <p className="desc">
                  İlişkili talepler: {e.split.relatedIds.join(', ')} · Birleşik tutar:{' '}
                  {fmt(e.split.combinedAmount)} ₺
                </p>
              </>
            )}

            <h3>Denetim kaydı (ekleme-yalnız sunum)</h3>
            <EntTable
              caption={`${e.req.title} — olay kaydı`}
              columns={[
                { key: 'at', header: 'Tarih', render: (ev) => ev.at },
                { key: 'ac', header: 'Aksiyon', render: (ev) => ACTION_LABELS[ev.action] },
                { key: 'w', header: 'Kim', render: (ev) => `${ev.actor} (${LABELS.role[ev.role]})` },
                {
                  /*
                   * Kanıt referansı NOTTAN AYRI bir sütundur. Serbest notun
                   * içine gömülseydi, defteri okuyan da tüketen de referansı
                   * düz yazıdan ayıklamak zorunda kalırdı.
                   */
                  key: 'er',
                  header: 'Kanıt referansı',
                  render: (ev) =>
                    ev.evidenceRef == null || ev.evidenceRef === '' ? (
                      <span className="cell-missing">—</span>
                    ) : (
                      ev.evidenceRef
                    ),
                },
                { key: 'n', header: 'Not', render: (ev) => ev.note ?? '—' },
                { key: 'p', header: 'Politika', render: (ev) => ev.policyVersion },
              ]}
              rows={state.events.filter((ev) => ev.requestId === e.req.id)}
              rowKey={(ev) => ev.id}
              empty="Bu talep için kayıt yok."
            />
          </Disclosure>
        ))}
      </section>

      <section className="card">
        <h2>Vekâlet devri (delegation of authority)</h2>
        <p className="desc">
          Vekâlet, devralanın <b>adı ve rolü</b> ile eşleşmek zorundadır; geçerlilik
          tarihleri ve üst limit her onay girişiminde yeniden denetlenir.
        </p>
        <EntTable
          caption="Vekâlet kayıtları — kimden, kime, hangi limitle ve hangi gerekçeyle"
          columns={[
            { key: 'f', header: 'Devreden', render: (d) => `${d.fromName} (${LABELS.role[d.fromRole]})` },
            { key: 't', header: 'Devralan', render: (d) => `${d.toName} (${LABELS.role[d.toRole]})` },
            { key: 'm', header: 'Üst limit (₺)', numeric: true, render: (d) => fmt(d.maxAmount) },
            { key: 'v', header: 'Geçerlilik', render: (d) => `${d.validFrom} → ${d.validTo ?? 'süresiz'}` },
            {
              key: 'a',
              header: `${asOf} tarihinde geçerli mi`,
              render: (d) =>
                asOf >= d.validFrom && (d.validTo == null || asOf <= d.validTo) ? (
                  <span className="badge g">Evet</span>
                ) : (
                  <span className="badge b">Hayır</span>
                ),
            },
            { key: 's', header: 'Vekil mi', render: (d) => (d.substitute ? 'Evet' : 'Hayır') },
            { key: 'r', header: 'Gerekçe', render: (d) => d.reason },
          ]}
          rows={state.delegations}
          rowKey={(d) => d.id}
        />
      </section>

      <ProvenanceBox
        title="Değişmezler (testlerle korunur)"
        notes={[
          'Yaşam döngüsü: DRAFT → REQUESTED → APPROVED → PAID. Sıra atlanamaz.',
          'Eşik sınırları: 49.999,99 ₺ → <50k · 50.000 ₺ ve 250.000 ₺ → 50k–250k · 250.000,01 ₺ → >250k.',
          'Talep eden kendi talebini onaylayamaz; onaylayan aynı talebin ödemesini yapamaz; talep eden ödeyemez.',
          'Kanıt olmadan onay verilemez — acil yol bu koşulu kaldırmaz.',
          'Onay, talep edenin beyanına DEĞİL, seçilen bütçe kaleminin kalan bakiyesine bakar; ' +
            'kalem seçilmemiş/çözülemiyorsa onay kapalı devre reddedilir.',
          'Kalan = ayrılan − aynı kalemdeki ONAYLANMIŞ/ÖDENMİŞ taleplerin toplamı; her talep bir ' +
            'kez sayılır ve ödeme aynı tutarı ikinci kez düşmez.',
          'Kalanı aşan onay reddedilir; reddedilen onay ne talebi ne defteri değiştirir.',
          'Tahsisat taahhüdün altına indirilemez; bir talebe bağlı bütçe kalemi silinemez.',
          'SINIR: bütçe tutarları KULLANICI VARSAYIMIDIR ve tarayıcı-yereldir; muhasebe/ERP ' +
            'gerçekleşeni, banka bakiyesi veya onaylı kurumsal bütçe DEĞİLDİR.',
          'Aynı tedarikçi + kategori için 30 gün içindeki talepler birleşik bant değiştiriyorsa onay bloke edilir.',
          'Vekâlet ad + rol eşleşmesi, geçerlilik tarihi ve üst limit ister; biri tutmazsa onay reddedilir.',
          'Yalnızca TASLAK düzenlenebilir; gönderilmiş talepte Düzenle kapalıdır ve doğrudan güncelleme reddedilir.',
          'Taslak düzenlemesi mevcut kaydı yerinde günceller: kopya talep OLUŞTURMAZ ve onay olayı EKLEMEZ.',
          'Ret (TALEP EDİLDİ → REDDEDİLDİ) ZORUNLU bir gerekçe ister; gerekçe boşsa ne talep ne ' +
            'defter değişir. Gerekçe, ret olayının notunda kayıtlı kalır.',
          'Reddi veren, talebi ONAYLAYABİLECEK yetkiye (kendi rolü ya da geçerli vekâlet) sahip ' +
            'olmalıdır ve talep sahibi kendi talebini reddedemez. Ret, talebin onaylanabilir ' +
            'olmasını GEREKTİRMEZ: bütçesiz/kanıtsız bir talep tam da bu yüzden reddedilebilir.',
          'REDDEDİLEN talep onaylanamaz, ödenemez ve ödeme kanıtı alamaz; gerekçe gereken ve ' +
            'mevcut durumu adıyla söyler.',
          'Ödeme sonrası kanıt (ÖDENDİ → ÖDENDİ) durumu ilerletmez, talebi ve ödeme öncesi kanıt ' +
            'listesini yeniden yazmaz; referansı NOTTAN AYRI tipli bir alanda taşır.',
          'Kanıt referansı zorunludur ve aynı talep için İKİNCİ KEZ eklenemez; farklı referanslar ' +
            'eklenme sırasıyla defterde durur.',
          'Reddedilen geçiş hiçbir durum değişikliği yapmaz ve olay defterine başarı kaydı EKLEMEZ.',
          'Olay defteri ekleme-yalnızdır: var olan kayıtlar yerinde değiştirilmez, sırası bozulmaz.',
          'SINIR: ödeme kanıtı bir REFERANSTIR; belge saklanmaz, doğrulanmaz ve banka/muhasebe ' +
            'kaydıyla eşleştirilmez. Kanuni kanıt kasası DEĞİLDİR.',
          'SINIR: sunucu tarafı güvenli yetkilendirme, üretim RBAC’ı, gerçek ödeme icrası ve değiştirilemez sunucu denetim kaydı YOKTUR.',
        ]}
      />
      <SourceNote
        refs={[
          '_strategic.json → authority.decisionTable',
          'src/domain/approvalWorkflow.ts',
          'src/domain/budget.ts',
          'src/services/approvalStore.ts',
          'src/services/budgetStore.ts',
        ]}
      />
    </div>
  );
}

export type { SpendRequest };
