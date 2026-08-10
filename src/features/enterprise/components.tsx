import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { READINESS_LABELS, ReadinessStatus } from '../../domain/enterprise';
import { CLAIM_LABELS, CONFIDENCE_LABELS, claimBadgeClass, type ClaimType, type Confidence } from '../../domain/claims';

/** Veri hazırlık rozeti — "hazır değil" hâli her zaman görünür kalır. */
export function ReadinessBadge({ r }: { r: ReadinessStatus }) {
  const cls =
    r === ReadinessStatus.READY ? 'g' : r === ReadinessStatus.PARTIAL ? 'y' : r === ReadinessStatus.BLOCKED ? 'b' : 's';
  return <span className={`badge ${cls}`}>{READINESS_LABELS[r]}</span>;
}

export function ClaimBadge({ t, c }: { t: ClaimType; c?: Confidence }) {
  return (
    <span className={`badge ${claimBadgeClass(t)}`}>
      {CLAIM_LABELS[t]}
      {c ? ` · ${CONFIDENCE_LABELS[c]}` : ''}
    </span>
  );
}

/** Proxy rozeti — gerçekleşen (actual) ile asla karıştırılmaz. */
export function ProxyBadge({ note }: { note?: string | null }) {
  return (
    <span className="badge proxy" title={note ?? undefined}>
      PROXY — gerçekleşen değil
    </span>
  );
}

export function SourceNote({ label, refs }: { label?: string; refs: string[] }) {
  return (
    <div className="src-badge">
      <b>Kaynak:</b> {label ?? (refs.length ? refs.join(' · ') : 'Kanonik kaynak yok')}
    </div>
  );
}

/** Kaynak/veri kalitesi uyarı kutusu. */
export function ProvenanceBox({ title, notes }: { title: string; notes: string[] }) {
  if (notes.length === 0) return null;
  return (
    <div className="warnbox ent-prov">
      <b>{title}</b>
      <ul>
        {notes.map((n, i) => (
          <li key={i}>{n}</li>
        ))}
      </ul>
    </div>
  );
}

export function MissingList({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="infobox ent-missing">
      <b>{title}</b>
      <ul>
        {items.map((n, i) => (
          <li key={i}>{n}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Kavram yardımı — her kurumsal kavramın yanında yeniden kullanılabilir açıklama.
 *
 * Görünür im YALNIZCA `?` (nedir) veya `!` (dikkat) olabilir; anlam ekran
 * okuyucuya Türkçe erişilebilir adla verilir. Gerçek <button> kullanıldığı için
 * Enter/Space doğal olarak çalışır. Panel açıldığında odak panele taşınır;
 * Escape kapatıp odağı tetikleyiciye geri verir, dışarı tıklamak da kapatır.
 */
export function ConceptHelp({
  concept,
  glyph = '?',
  what,
  why,
  how,
}: {
  concept: string;
  glyph?: '?' | '!';
  what: string;
  why: string;
  how: string;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = `concept-help-${useId().replace(/:/g, '')}`;
  const label = `${concept} — kavram yardımı`;

  useEffect(() => {
    if (!open) return undefined;
    panelRef.current?.focus();
    const onPointerDown = (e: MouseEvent): void => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || triggerRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const close = (): void => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <span className="concept-help-wrap">
      <button
        ref={triggerRef}
        type="button"
        className="concept-help"
        aria-label={label}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        {glyph}
      </button>
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          className="concept-help-panel"
          role="dialog"
          aria-label={label}
          tabIndex={-1}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              close();
            }
          }}
        >
          <dl className="concept-help-dl">
            <dt>Nedir?</dt>
            <dd>{what}</dd>
            <dt>Ne işe yarar?</dt>
            <dd>{why}</dd>
            <dt>Nasıl kullanılır?</dt>
            <dd>{how}</dd>
          </dl>
          <button type="button" className="btn" onClick={close}>
            Kapat
          </button>
        </div>
      )}
    </span>
  );
}

/** SMART hedef kavramı — hem raporda hem yönetimde aynı metin kullanılır. */
export const SMART_CONCEPT_HELP = {
  concept: 'SMART hedef',
  what:
    'Belirli, ölçülebilir, ulaşılabilir, ilgili ve zamanlı hedef. Başlangıç değeri ' +
    '(baseline), hedef değeri, birim, son tarih, sahip, takip ritmi ve kaynak taşır.',
  why:
    'Ölçülemeyen bir hedef bütçe gerekçesi olamaz. Eksik baseline veya kaynak ' +
    'sessizce doldurulmaz; "eksik" olarak görünür kalır.',
  how:
    'Yönetim ekranından hedefi oluşturun, stratejik sütun bağını seçin ve ' +
    'baseline ile hedef değerini kaynağıyla birlikte girin. Rapor ekranı aynı ' +
    'kaydı okur.',
} as const;

/** Aşamalı açılım — dev tek sayfa yerine kademeli görünürlük. */
export function Disclosure({
  summary,
  children,
  meta,
  defaultOpen = false,
}: {
  summary: string;
  children: ReactNode;
  meta?: ReactNode;
  defaultOpen?: boolean;
}) {
  return (
    <details className="ent-disclosure" open={defaultOpen}>
      <summary>
        <span className="ent-sum-title">{summary}</span>
        {meta && <span className="ent-sum-meta">{meta}</span>}
      </summary>
      <div className="ent-disclosure-body">{children}</div>
    </details>
  );
}

export interface EntColumn<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  numeric?: boolean;
}

/**
 * Erişilebilir veri tablosu: her tablo bir <caption> taşır ve dar ekranda
 * kendi kabında yatay kayar (sayfa taşmaz).
 */
export function EntTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  empty = 'Kayıt yok.',
}: {
  caption: string;
  columns: EntColumn<T>[];
  rows: T[];
  rowKey: (row: T, i: number) => string;
  empty?: string;
}) {
  return (
    <div className="tbl-wrap">
      <table className="data">
        <caption className="ent-caption">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col">
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td className="empty" colSpan={columns.length}>
                {empty}
              </td>
            </tr>
          )}
          {rows.map((r, i) => (
            <tr key={rowKey(r, i)}>
              {columns.map((c) => (
                <td key={c.key} className={c.numeric ? 'num' : undefined}>
                  {c.render(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function fmt(v: unknown): string {
  if (v == null || v === '') return '—';
  if (typeof v === 'number') {
    return Number.isInteger(v)
      ? v.toLocaleString('tr-TR')
      : v.toLocaleString('tr-TR', { maximumFractionDigits: 2 });
  }
  return String(v);
}

/** Kaynak hata metni (#REF! vb.) görsel olarak ayrışır. */
export function CellValue({ v }: { v: unknown }) {
  if (typeof v === 'string' && (v.startsWith('#') || v.startsWith('#HATA'))) {
    return <span className="cell-error" title="Kaynak formül hatası">{v}</span>;
  }
  return <>{fmt(v)}</>;
}

export function KeyValue({ pairs }: { pairs: Array<[string, ReactNode]> }) {
  return (
    <dl className="ent-kv">
      {pairs.map(([k, v], i) => (
        <div key={i} className="ent-kv-row">
          <dt>{k}</dt>
          <dd>{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}
