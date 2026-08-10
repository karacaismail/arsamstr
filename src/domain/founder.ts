import type { SourceRef } from './claims';

/**
 * Kurucu–yönetici şart başlıkları (yanhak stüdyosundan içe aktarıldı).
 * Bunlar hukuki/mali GERÇEK değildir; karar ve müzakere gereksinimleridir.
 */
export const FOUNDER_TOPICS = [
  'ROLE_STATUS',
  'EQUITY',
  'VESTING',
  'BUDGET_COMMITMENT_24M',
  'AUTHORITY',
  'TERMINATION_EXIT_PROTECTION',
  'PAY',
  'BONUS',
  'HOUSING',
  'VEHICLE',
  'HEALTH',
  'LEAVE',
  'DANDO',
  'NO_PERSONAL_GUARANTEE',
  'NON_COMPETE',
  'EXIT_BONUS',
] as const;
export type FounderTopic = (typeof FOUNDER_TOPICS)[number];

export const FOUNDER_TOPIC_LABELS: Record<FounderTopic, string> = {
  ROLE_STATUS: 'Rol ve Statü',
  EQUITY: 'Hisse / Ortaklık',
  VESTING: 'Vesting (Hak Ediş)',
  BUDGET_COMMITMENT_24M: '24 Aylık Bütçe Taahhüdü',
  AUTHORITY: 'Yetki ve Karar Sınırı',
  TERMINATION_EXIT_PROTECTION: 'Görevden Alma / Çıkış Koruması',
  PAY: 'Ücret',
  BONUS: 'Bonus ve Kâr Payı',
  HOUSING: 'Konut',
  VEHICLE: 'Araç',
  HEALTH: 'Sağlık',
  LEAVE: 'İzin',
  DANDO: 'D&O Sorumluluk Sigortası',
  NO_PERSONAL_GUARANTEE: 'Şahsi Kefalet Yok',
  NON_COMPETE: 'Rekabet Yasağı',
  EXIT_BONUS: 'Exit Bonusu',
};

export const TermDecisionStatus = {
  OPEN_QUESTION: 'OPEN_QUESTION',
  PROPOSED: 'PROPOSED',
  NEGOTIATING: 'NEGOTIATING',
  AGREED: 'AGREED',
  REJECTED: 'REJECTED',
} as const;
export type TermDecisionStatus = (typeof TermDecisionStatus)[keyof typeof TermDecisionStatus];

export const TERM_STATUS_LABELS: Record<TermDecisionStatus, string> = {
  OPEN_QUESTION: 'Açık Soru',
  PROPOSED: 'Önerildi',
  NEGOTIATING: 'Müzakerede',
  AGREED: 'Mutabık',
  REJECTED: 'Reddedildi',
};

export interface FounderTerm {
  id: string;
  topic: FounderTopic;
  title: string;
  positionText: string;
  requestedValue: string;
  fallback: string | null;
  redLine: boolean;
  owner: string;
  approver: string;
  evidenceRef: string | null;
  decisionStatus: TermDecisionStatus;
  source: SourceRef;
  /** Hukuki veya mali konu → uzman görüşü zorunlu, gerçek olarak sunulamaz. */
  legalOrFinancial: boolean;
  requiresExpert: boolean;
  /** Hangi yıl/gelir eşiğinde devreye girer (yanhak yol haritası). */
  year: number | null;
  conditional: string | null;
  questionIds: string[];
}
