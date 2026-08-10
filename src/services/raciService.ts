import type { RaciRow } from '../domain/raci';

/**
 * Sorumluluk DEĞİŞMEZLERİ (ihlal = yapısal hata):
 *  - Her satırda TAM OLARAK BİR Accountable.
 *  - Responsible boş olamaz.
 *  - Karar sahibi, onaylayan ve eskalasyon yolu boş olamaz.
 */
export function raciViolations(rows: RaciRow[]): string[] {
  const out: string[] = [];
  for (const r of rows) {
    if (r.accountable.length !== 1) {
      out.push(
        `${r.area}: tam olarak bir Accountable olmalı (şu an ${r.accountable.length}).`,
      );
    }
    if (r.responsible.length === 0) out.push(`${r.area}: Responsible tanımlı değil.`);
    if (!r.decisionOwner.trim()) out.push(`${r.area}: karar sahibi tanımlı değil.`);
    if (!r.approver.trim()) out.push(`${r.area}: onaylayan tanımlı değil.`);
    if (!r.escalation.trim()) out.push(`${r.area}: eskalasyon yolu tanımlı değil.`);
  }
  return out;
}

/**
 * Görevler ayrılığı UYARILARI (ihlal değil, dikkat gerektiren yoğunlaşma).
 *
 * Kanonik matriste bazı alanlarda aynı rol hem R hem A hem karar sahibi hem
 * onaylayandır (kaynakta "A/R"). Bu RACI açısından geçerlidir; asıl kontrol
 * işlem düzeyindedir (talep eden ≠ onaylayan ≠ ödeyen) ve onay servisinde
 * zorunlu kılınır. Burada yalnızca görünür kılınır.
 */
export function segregationWarnings(rows: RaciRow[]): string[] {
  const out: string[] = [];
  for (const r of rows) {
    if (
      r.accountable.length === 1 &&
      r.approver.trim() &&
      r.accountable[0] === r.approver &&
      r.decisionOwner === r.approver &&
      r.responsible.length === 1 &&
      r.responsible[0] === r.approver
    ) {
      out.push(
        `${r.area}: aynı rol R + A + karar sahibi + onaylayan. İşlem düzeyinde ` +
          'talep eden ≠ onaylayan ≠ ödeyen kuralı zorunludur.',
      );
    }
  }
  return out;
}

/** Bir kişinin kaç alanda Accountable olduğunu döner (yük dağılımı görünürlüğü). */
export function accountableLoad(rows: RaciRow[]): Array<{ who: string; count: number }> {
  const m = new Map<string, number>();
  for (const r of rows) for (const a of r.accountable) m.set(a, (m.get(a) ?? 0) + 1);
  return Array.from(m, ([who, count]) => ({ who, count })).sort((a, b) => b.count - a.count);
}
