/**
 * Sorumluluk matrisi — her satırda TAM OLARAK BİR Accountable olmalıdır.
 * Karar sahibi ve onaylayan ayrı alanlardır; eskalasyon ve çatışmalar görünürdür.
 */
export interface RaciRow {
  id: string;
  area: string;
  /** Responsible — işi yapan(lar). */
  responsible: string[];
  /** Accountable — tek hesap veren. Sayısı 1 olmak zorunda. */
  accountable: string[];
  consulted: string[];
  informed: string[];
  decisionOwner: string;
  approver: string;
  escalation: string;
  conflicts: string[];
  source: string;
  notes: string | null;
}

export const RACI_LETTERS = ['R', 'A', 'C', 'I'] as const;
