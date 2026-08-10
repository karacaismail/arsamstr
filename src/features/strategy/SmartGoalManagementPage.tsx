import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PageHeader } from '../../components/PageHeader';
import {
  emptySmartGoal,
  smartGoalStore,
  sortedByRecency,
  useSmartGoals,
} from '../../services/smartGoalStore';
import { GOAL_STATUS_LABELS, GoalStatus, smartCompleteness, type SmartGoal } from '../../domain/smart';
import {
  PROVENANCE_LABELS,
  RELATION_KIND_LABELS,
  RELATION_TARGET_LABELS,
  RelationKind,
  RelationTargetType,
  type RecordRelation,
} from '../../domain/record';
import { STRATEGY_PILLARS } from '../../data/strategyClaims';
import { uid } from '../../domain/util';
import {
  ConceptHelp,
  EntTable,
  KeyValue,
  MissingList,
  ProvenanceBox,
  SMART_CONCEPT_HELP,
  SourceNote,
  fmt,
} from '../enterprise/components';

/** Formun ham (metin) hâli — sayıya çevirme ve doğrulama kaydetmede yapılır. */
interface GoalForm {
  title: string;
  owner: string;
  status: GoalStatus;
  deadline: string;
  baseline: string;
  target: string;
  unit: string;
  pillarNo: string;
  specific: string;
  cadence: string;
}

const emptyForm = (): GoalForm => ({
  title: '',
  owner: '',
  status: GoalStatus.NOT_STARTED,
  deadline: '',
  baseline: '',
  target: '',
  unit: '',
  pillarNo: '',
  specific: '',
  cadence: '',
});

const formOf = (g: SmartGoal): GoalForm => ({
  title: g.title,
  owner: g.owner,
  status: g.status,
  deadline: g.deadline ?? '',
  baseline: g.baseline.value == null ? '' : String(g.baseline.value),
  target: g.target.value == null ? '' : String(g.target.value),
  unit: g.unit ?? '',
  pillarNo: g.relations.find((r) => r.targetType === RelationTargetType.STRATEGY_PILLAR)?.targetId ?? '',
  specific: g.specific,
  cadence: g.cadence ?? '',
});

const pillarLabel = (no: string): string => {
  const p = STRATEGY_PILLARS.find((x) => x.no === no);
  return p ? `${p.no} · ${p.title}` : no;
};

/** Sayı alanları: boş bırakılabilir ama girildiyse GERÇEKTEN sayı olmalıdır. */
function parseNumber(raw: string): number | null | 'invalid' {
  const t = raw.trim();
  if (t === '') return null;
  const n = Number(t.replace(',', '.'));
  return Number.isFinite(n) ? n : 'invalid';
}

/** Diyalog içinde klavye ile ulaşılabilen denetimler (Tab döngüsünün üyeleri). */
const FOCUSABLE =
  'button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

const focusableIn = (root: HTMLElement): HTMLElement[] =>
  Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE));

function validateForm(f: GoalForm): string[] {
  const issues: string[] = [];
  if (!f.title.trim()) issues.push('Hedef adı zorunludur, boş bırakılamaz.');
  if (!f.owner.trim()) issues.push('Sahip zorunludur, boş bırakılamaz.');
  if (!f.deadline.trim()) issues.push('Son tarih zorunludur, boş bırakılamaz.');
  if (!f.unit.trim()) issues.push('Birim zorunludur, boş bırakılamaz.');
  if (!f.pillarNo) issues.push('Bağlı stratejik sütun seçilmelidir.');
  if (parseNumber(f.baseline) === 'invalid') issues.push('Başlangıç değeri geçersiz — sayı giriniz.');
  if (parseNumber(f.target) === 'invalid') issues.push('Hedef değeri geçersiz — sayı giriniz.');
  return issues;
}

export default function SmartGoalManagementPage() {
  const goals = useSmartGoals();
  const rows = sortedByRecency(goals);

  const [form, setForm] = useState<GoalForm | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [status, setStatus] = useState<string>('');

  const inspected = inspectId ? goals.find((g) => g.id === inspectId) ?? null : null;
  const pending = pendingDelete ? goals.find((g) => g.id === pendingDelete) ?? null : null;
  const isConfirmOpen = pending !== null;

  // Silme onayının odak sözleşmesi. Diyalog modaldır: açılırken odağı içeri
  // alır, kapanırken TAM OLARAK onu açan düğmeye geri verir.
  const pageRef = useRef<HTMLDivElement | null>(null);
  const confirmDialogRef = useRef<HTMLElement | null>(null);
  const confirmCancelRef = useRef<HTMLButtonElement | null>(null);
  const newGoalRef = useRef<HTMLButtonElement | null>(null);
  /** Silmeyi başlatan Sil düğmesinin DOM düğümü — dönüş hedefi. */
  const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);
  /** Kayıt gerçekten silindiyse başlatan düğme yok olur; güvenli hedefe dönülür. */
  const restoreSafeRef = useRef(false);
  const wasConfirmOpenRef = useRef(false);

  const set = (patch: Partial<GoalForm>): void => setForm((f) => (f ? { ...f, ...patch } : f));

  const cancelDelete = (): void => {
    restoreSafeRef.current = false;
    setPendingDelete(null);
  };

  /**
   * Modal açıkken kapatılacak GERÇEK arka plan: uygulama kabuğu (`.shell`) —
   * gezinme menüleri ve yönetim listesi dahil. Sayfa kabuk dışında (izole)
   * render edilirse en yakın ana bölge, o da yoksa sayfanın kendi kökü
   * kullanılır; hiçbir durumda "hiçbir şeyi yalıtma" durumuna düşülmez.
   */
  const backgroundHost = (): HTMLElement | null => {
    const el = pageRef.current;
    if (el === null) return null;
    return el.closest<HTMLElement>('.shell') ?? el.closest<HTMLElement>('main') ?? el;
  };

  /**
   * Arka plan YALITIMI. `aria-modal="true"` yalnızca bir niyet beyanıdır;
   * tarayıcı davranışını değiştirmez. Gerçek yalıtım iki niteliğin BİRLİKTE
   * uygulanmasıyla olur: `inert` işaretçi/klavye etkileşimini ve odaklanmayı,
   * `aria-hidden="true"` ise ekran okuyucu gezinmesini kapatır. Diyalog bu
   * ağacın dışında (document.body altındaki portal yüzeyinde) yaşadığı için
   * kendi kendini devre dışı bırakmaz.
   *
   * Önceki durum aynen geri verilir: nitelik zaten varsa DEĞERİYLE birlikte
   * korunur, yoksa kaldırılır — `inert` yansıtılan (reflected) bir nitelik
   * olduğundan niteliğin geri alınması özelliği de eski hâline döndürür.
   * Temizlik her kapanışta VE unmount'ta çalışır; sayfa, arka planı kapalı
   * bırakarak terk edilemez.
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
   * Açılışta odak YIKICI OLMAYAN Vazgeç düğmesine taşınır: Enter refleksi
   * kayıt silmez. Kapanışta odak, silmeyi başlatan Sil düğmesine döner —
   * gelişigüzel bir satıra ya da body'ye değil. Satır Sil düğmeleri onay
   * açıkken DOM'dan KALDIRILMAZ (yalnızca devre dışı bırakılır), böylece bu
   * dönüş hedefi hayatta kalır. Silme onaylandıysa satır yok olur; o durumda
   * odak hayatta kalan güvenli bir yönetim denetimine (Yeni hedef) taşınır.
   */
  useEffect(() => {
    if (isConfirmOpen && !wasConfirmOpenRef.current) {
      confirmCancelRef.current?.focus();
    } else if (!isConfirmOpen && wasConfirmOpenRef.current) {
      const trigger = deleteTriggerRef.current;
      const target =
        !restoreSafeRef.current && trigger !== null && trigger.isConnected
          ? trigger
          : newGoalRef.current;
      target?.focus();
      restoreSafeRef.current = false;
      deleteTriggerRef.current = null;
    }
    wasConfirmOpenRef.current = isConfirmOpen;
  }, [isConfirmOpen]);

  /**
   * Odak HAPSİ ve Escape — BELGE düzeyinde.
   *
   * Diyaloğun kendi alt ağacına bağlı bir `onKeyDown` yeterli değildir: odak
   * bir kez dışarı çıktığında (işaretçi, programatik `focus()` ya da yardımcı
   * teknoloji ile) tuş olayları o alt ağaca bir daha hiç uğramaz ve hapis
   * sessizce çalışmayı bırakır. Bu yüzden hem `keydown` hem `focusin`
   * document üzerinde ve YAKALAMA (capture) evresinde dinlenir:
   *
   *  - Escape: her yerden iptal eder, kaydı korur.
   *  - Tab / Shift+Tab: uçlarda döngüyü kapatır; odak dışarıdaysa geri çeker.
   *  - focusin: dışarıya kaçan her odak anında diyaloğa geri alınır.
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
     * Odak HİÇBİR YERE gitmiyorsa `focusin` hiç doğmaz: odaklanamayan bir
     * yüzeye (perde, boşluk) yapılan gerçek bir işaretçi tıklaması odağı
     * sessizce `document.body`'ye düşürür. Tek başına `focusin` dinlemek bu
     * kaçışı kaçırırdı — bu yüzden hedefsiz (`relatedTarget === null`) her
     * odak kaybı da geri alınır.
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
    setForm(emptyForm());
    setErrors([]);
    setStatus('');
  };

  const openEdit = (g: SmartGoal): void => {
    setEditingId(g.id);
    setForm(formOf(g));
    setErrors([]);
    setStatus('');
  };

  const closeForm = (): void => {
    setForm(null);
    setEditingId(null);
    setErrors([]);
  };

  const save = (): void => {
    if (!form) return;
    const issues = validateForm(form);
    if (issues.length > 0) {
      // İyimser satır YOK: doğrulama geçmeden hiçbir kayıt listeye girmez.
      setErrors(issues);
      setStatus('');
      return;
    }

    const baseline = parseNumber(form.baseline) as number | null;
    const target = parseNumber(form.target) as number | null;
    const unit = form.unit.trim();
    const relation: RecordRelation = {
      targetType: RelationTargetType.STRATEGY_PILLAR,
      targetId: form.pillarNo,
      label: pillarLabel(form.pillarNo),
      kind: RelationKind.ALIGNS_WITH,
      source: null,
      verified: true,
    };

    try {
      if (editingId) {
        const current = goals.find((g) => g.id === editingId);
        const others = (current?.relations ?? []).filter(
          (r) => r.targetType !== RelationTargetType.STRATEGY_PILLAR,
        );
        smartGoalStore.update(editingId, {
          title: form.title.trim(),
          specific: form.specific.trim(),
          owner: form.owner.trim(),
          status: form.status,
          deadline: form.deadline.trim(),
          unit,
          cadence: form.cadence.trim() === '' ? null : form.cadence.trim(),
          baseline: { value: baseline, unit, source: current?.baseline.source ?? null },
          target: { value: target, unit, source: current?.target.source ?? null },
          relations: [relation, ...others],
        });
        setStatus('Hedef güncellendi.');
      } else {
        const base = emptySmartGoal(uid('sg'));
        smartGoalStore.create({
          ...base,
          title: form.title.trim(),
          specific: form.specific.trim(),
          owner: form.owner.trim(),
          status: form.status,
          deadline: form.deadline.trim(),
          unit,
          cadence: form.cadence.trim() === '' ? null : form.cadence.trim(),
          baseline: { value: baseline, unit, source: null },
          target: { value: target, unit, source: null },
          relations: [relation],
        });
        setStatus('Hedef oluşturuldu.');
      }
      closeForm();
    } catch (err) {
      // Yazma ya da doğrulama başarısız: sahte başarı gösterilmez, sebep söylenir.
      const e = err as { issues?: string[]; message?: string };
      setErrors(e.issues ?? [e.message ?? 'Kayıt yazılamadı.']);
      setStatus('');
    }
  };

  const confirmDelete = (): void => {
    if (!pendingDelete) return;
    try {
      smartGoalStore.remove(pendingDelete);
      setStatus('Hedef silindi.');
      if (inspectId === pendingDelete) setInspectId(null);
      // Satır artık yok: odak başlatan düğmeye DÖNEMEZ, güvenli hedefe gider.
      restoreSafeRef.current = true;
    } catch (err) {
      // Tipli yazma hatası: kayıt duruyor, dolayısıyla başlatan düğme de duruyor.
      setErrors([(err as Error).message ?? 'Kayıt silinemedi.']);
      restoreSafeRef.current = false;
    }
    setPendingDelete(null);
  };

  return (
    <div className="section-gap" ref={pageRef}>
      <PageHeader
        title="SMART Hedef Yönetimi"
        desc="SMART hedefleri oluşturun, inceleyin, güncelleyin ve silin. Kayıtlar tarayıcıdaki kalıcı depoda (arsam.smartGoals.v1) tutulur; rapor ekranı aynı kaydı okur."
        source="arsam.smartGoals.v1 (canlı depo)"
        actions={<ConceptHelp {...SMART_CONCEPT_HELP} />}
      />

      <ProvenanceBox
        title="Bu ekranın sınırları"
        notes={[
          'Bu bir frontend kontrol düzlemidir: gerçek sunucu tarafı RBAC yetkilendirme ve değiştirilemez (immutable) denetim kaydı yoktur.',
          'Kayıtlar yalnızca bu tarayıcıda saklanır; kullanıcı düzenlemesi kaynağı KULLANICI olarak işaretlenir ve doğrulanmış sayılmaz.',
        ]}
      />

      <section className="card">
        <h2>Hedef listesi</h2>
        <div className="ent-asmactions">
          <button type="button" className="btn" ref={newGoalRef} onClick={openCreate}>
            Yeni hedef
          </button>
          {status && (
            <span role="status" className="badge g">
              {status}
            </span>
          )}
        </div>

        <EntTable
          caption="Yönetilen SMART hedefler — sahip, durum, son tarih ve eksik alanlar"
          columns={[
            { key: 't', header: 'Hedef', render: (g) => <b>{g.title}</b> },
            { key: 'o', header: 'Sahip', render: (g) => g.owner },
            {
              key: 's',
              header: 'Durum',
              render: (g) => <span className="badge s">{GOAL_STATUS_LABELS[g.status]}</span>,
            },
            { key: 'd', header: 'Son tarih', render: (g) => g.deadline ?? '—' },
            { key: 'p', header: 'Kaynak', render: (g) => PROVENANCE_LABELS[g.provenance] },
            {
              key: 'm',
              header: 'Eksik alan',
              render: (g) => {
                const m = smartCompleteness(g).missing;
                return m.length === 0 ? 'Tam' : <span className="cell-missing">{m.length} eksik</span>;
              },
            },
            {
              key: 'a',
              header: 'İşlem',
              render: (g) => (
                <span className="ent-rowactions">
                  <button type="button" className="btn" onClick={() => setInspectId(g.id)}>
                    İncele
                  </button>
                  <button type="button" className="btn" onClick={() => openEdit(g)}>
                    Düzenle
                  </button>
                  {/* Onay açıkken satır silme düğmeleri DEVRE DIŞI bırakılır: tek ve
                      açık bir karar noktası kalır. DOM'dan KALDIRILMAZ — kaldırılsaydı
                      onay kapandığında odağın döneceği düğme yok olur, klavye
                      kullanıcısı bağlamını kaybederdi. */}
                  <button
                    type="button"
                    className="btn"
                    disabled={pendingDelete !== null}
                    onClick={(e) => {
                      deleteTriggerRef.current = e.currentTarget;
                      restoreSafeRef.current = false;
                      setPendingDelete(g.id);
                    }}
                  >
                    Sil
                  </button>
                </span>
              ),
            },
          ]}
          rows={rows}
          rowKey={(g) => g.id}
          empty="Kayıt yok — henüz SMART hedef tanımlanmadı."
        />
      </section>

      {/* Onay diyaloğu, uygulama ağacının DIŞINA (document.body altındaki modal
          yüzeye) portal edilir. Sayfa akışında kalsaydı, arka planı kapatan
          `inert`/`aria-hidden` kendisini de kapatır ve onay erişilemez olurdu. */}
      {pending &&
        createPortal(
          <div
            className="modal-backdrop"
            /* Odaklanamayan boşluğa (perde ya da diyalog dolgusu) yapılan
               tıklamada tarayıcının varsayılan davranışı odağı düşürmektir.
               Varsayılan engellenir: odak, hâlihazırda odaklı denetimde kalır
               ve kullanıcı bağlamını kaybetmez. Etkileşimli öğelere yapılan
               tıklamalar olduğu gibi çalışmaya devam eder. */
            onMouseDown={(e) => {
              const t = e.target as HTMLElement | null;
              if (t === null || t.closest(FOCUSABLE) === null) e.preventDefault();
            }}
          >
            <section
              className="card modal-dialog"
              role="alertdialog"
              aria-modal="true"
              aria-label={`${pending.title} — silme onayı`}
              aria-describedby="sg-delete-desc"
              tabIndex={-1}
              ref={confirmDialogRef}
            >
              <h2>Silme onayı</h2>
              <p className="desc" id="sg-delete-desc">
                “{pending.title}” hedefi kalıcı olarak silinecek. Bu işlem geri alınamaz ve yalnızca
                bu kaydı siler; bağlı olduğu stratejik sütun veya KPI silinmez.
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

      {form && (
        <section className="card">
          <h2>{editingId ? 'Hedefi düzenle' : 'Yeni SMART hedef'}</h2>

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
              <label htmlFor="sg-title">Hedef adı</label>
              <input
                id="sg-title"
                type="text"
                value={form.title}
                onChange={(e) => set({ title: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="sg-owner">Sahip</label>
              <input
                id="sg-owner"
                type="text"
                value={form.owner}
                onChange={(e) => set({ owner: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="sg-status">Durum</label>
              <select
                id="sg-status"
                value={form.status}
                onChange={(e) => set({ status: e.target.value as GoalStatus })}
              >
                {Object.entries(GOAL_STATUS_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="sg-deadline">Son tarih (YYYY-AA-GG)</label>
              <input
                id="sg-deadline"
                type="text"
                value={form.deadline}
                onChange={(e) => set({ deadline: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="sg-baseline">Başlangıç değeri (baseline)</label>
              <input
                id="sg-baseline"
                type="text"
                value={form.baseline}
                onChange={(e) => set({ baseline: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="sg-target">Hedef değeri</label>
              <input
                id="sg-target"
                type="text"
                value={form.target}
                onChange={(e) => set({ target: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="sg-unit">Birim</label>
              <input
                id="sg-unit"
                type="text"
                value={form.unit}
                onChange={(e) => set({ unit: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="sg-pillar">Bağlı stratejik sütun</label>
              <select
                id="sg-pillar"
                value={form.pillarNo}
                onChange={(e) => set({ pillarNo: e.target.value })}
              >
                <option value="">Seçiniz…</option>
                {STRATEGY_PILLARS.map((p) => (
                  <option key={p.no} value={p.no}>
                    {p.no} · {p.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="sg-cadence">Takip ritmi</label>
              <input
                id="sg-cadence"
                type="text"
                value={form.cadence}
                onChange={(e) => set({ cadence: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="sg-specific">Tanım</label>
              <textarea
                id="sg-specific"
                value={form.specific}
                onChange={(e) => set({ specific: e.target.value })}
              />
            </div>
          </div>

          <div className="ent-asmactions">
            <button type="button" className="btn" onClick={save}>
              Kaydet
            </button>
            <button type="button" className="btn" onClick={closeForm}>
              Vazgeç
            </button>
          </div>
        </section>
      )}

      {inspected && (
        <section
          className="card"
          role="region"
          aria-label={`${inspected.title} — ayrıntı`}
        >
          <h2>Hedef ayrıntısı</h2>
          <p className="desc">{inspected.specific || 'Tanım girilmedi.'}</p>
          <KeyValue
            pairs={[
              ['Hedef', inspected.title],
              ['Sahip', inspected.owner],
              ['Durum', GOAL_STATUS_LABELS[inspected.status]],
              ['Son tarih', inspected.deadline ?? '— (eksik)'],
              [
                'Başlangıç değeri',
                inspected.baseline.value == null
                  ? '— (eksik)'
                  : `${fmt(inspected.baseline.value)} ${inspected.baseline.unit ?? ''}`.trim(),
              ],
              [
                'Hedef değeri',
                inspected.target.value == null
                  ? '— (eksik)'
                  : `${fmt(inspected.target.value)} ${inspected.target.unit ?? ''}`.trim(),
              ],
              ['Birim', inspected.unit ?? '— (eksik)'],
              ['Takip ritmi', inspected.cadence ?? '— (eksik)'],
              ['Kaynak', PROVENANCE_LABELS[inspected.provenance]],
            ]}
          />

          <h3>Tipli stratejik bağlar</h3>
          <EntTable
            caption={`${inspected.title} — tipli ilişkiler`}
            columns={[
              {
                key: 'tt',
                header: 'Hedef türü',
                render: (r) => RELATION_TARGET_LABELS[r.targetType],
              },
              { key: 'l', header: 'Bağlı kayıt', render: (r) => r.label },
              { key: 'k', header: 'İlişki', render: (r) => RELATION_KIND_LABELS[r.kind] },
              { key: 'id', header: 'Hedef kimliği', render: (r) => r.targetId },
              {
                key: 'v',
                header: 'Doğrulama',
                render: (r) =>
                  r.verified ? (
                    <span className="badge g">Yerel kayıtla doğrulandı</span>
                  ) : (
                    <span className="badge y">Dış referans — doğrulanmadı</span>
                  ),
              },
            ]}
            rows={inspected.relations}
            rowKey={(_r, i) => `${inspected.id}_rel_${i}`}
            empty="Tipli bağ tanımlı değil — eksik."
          />

          <MissingList
            title="Eksik alanlar (sessizce doldurulmadı)"
            items={smartCompleteness(inspected).missing}
          />
          <div className="ent-asmactions">
            <button type="button" className="btn" onClick={() => setInspectId(null)}>
              Ayrıntıyı kapat
            </button>
          </div>
        </section>
      )}

      <SourceNote refs={['arsam.smartGoals.v1 (canlı depo)']} />
    </div>
  );
}
