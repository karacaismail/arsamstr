import type { SourceRef } from './claims';

export const QUESTION_CATEGORIES = [
  'STRATEGY',
  'ICP_JTBD',
  'COMPANY_FORMATION',
  'FINANCE_MODEL_ASSUMPTIONS',
  'REVENUE',
  'PEOPLE',
  'OPEX',
  'CAPEX',
  'WORKING_CAPITAL',
  'TAXES',
  'FINANCING',
  'THREE_STATEMENTS',
  'RUNWAY',
  'KPI',
  'BUDGET_VARIANCE',
  'GOVERNANCE',
  'APPROVALS',
  'SECURITY_DATA',
  'EXECUTIVE_BENEFITS',
  'FOUNDER_MANAGER_TERMS',
] as const;
export type QuestionCategory = (typeof QUESTION_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<QuestionCategory, string> = {
  STRATEGY: 'Strateji',
  ICP_JTBD: 'ICP / JTBD',
  COMPANY_FORMATION: 'Şirket Kuruluşu',
  FINANCE_MODEL_ASSUMPTIONS: 'Finans Modeli Varsayımları',
  REVENUE: 'Gelir',
  PEOPLE: 'İnsan / Kadro',
  OPEX: 'OPEX',
  CAPEX: 'CAPEX',
  WORKING_CAPITAL: 'İşletme Sermayesi',
  TAXES: 'Vergiler',
  FINANCING: 'Finansman',
  THREE_STATEMENTS: 'Üç Tablo',
  RUNWAY: 'Runway',
  KPI: 'KPI',
  BUDGET_VARIANCE: 'Bütçe Sapması',
  GOVERNANCE: 'Yönetişim',
  APPROVALS: 'Onaylar',
  SECURITY_DATA: 'Güvenlik & Veri',
  EXECUTIVE_BENEFITS: 'Yönetici Yan Hakları',
  FOUNDER_MANAGER_TERMS: 'Kurucu–Yönetici Şartları',
};

export const AnswerType = {
  YES_NO: 'YES_NO',
  NUMBER: 'NUMBER',
  AMOUNT: 'AMOUNT',
  DATE: 'DATE',
  TEXT: 'TEXT',
  DECISION: 'DECISION',
  DOCUMENT: 'DOCUMENT',
} as const;
export type AnswerType = (typeof AnswerType)[keyof typeof AnswerType];

export const ANSWER_TYPE_LABELS: Record<AnswerType, string> = {
  YES_NO: 'Evet/Hayır',
  NUMBER: 'Sayı',
  AMOUNT: 'Tutar',
  DATE: 'Tarih',
  TEXT: 'Metin',
  DECISION: 'Karar',
  DOCUMENT: 'Belge',
};

export const ReviewStatus = {
  NOT_REVIEWED: 'NOT_REVIEWED',
  IN_REVIEW: 'IN_REVIEW',
  ANSWERED: 'ANSWERED',
  ACCEPTED: 'ACCEPTED',
  REOPENED: 'REOPENED',
} as const;
export type ReviewStatus = (typeof ReviewStatus)[keyof typeof ReviewStatus];

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  NOT_REVIEWED: 'İncelenmedi',
  IN_REVIEW: 'İncelemede',
  ANSWERED: 'Cevaplandı',
  ACCEPTED: 'Kabul Edildi',
  REOPENED: 'Yeniden Açıldı',
};

export interface EnterpriseQuestion {
  id: string;
  category: QuestionCategory;
  question: string;
  owner: string;
  /** Accountable veya approver — en az biri dolu olmalıdır. */
  accountable: string;
  approver: string;
  answerType: AnswerType;
  evidenceRequirement: string;
  decisionImpact: string;
  dueDate: string | null;
  reviewStatus: ReviewStatus;
  source: SourceRef;
  /** Hukuki/mali konu ise: bu bir karar gereksinimidir, hukuki/mali gerçek değildir. */
  legalOrFinancial: boolean;
  gateCode: string | null;
  answer: string | null;
  notes: string | null;
}

/** Sayı tek başına kabul değildir; her kayıt alan bütünlüğünden geçer. */
export function questionCompleteness(q: EnterpriseQuestion): {
  complete: boolean;
  missing: string[];
} {
  const missing: string[] = [];
  if (!q.question.trim()) missing.push('soru');
  if (!q.owner.trim()) missing.push('sahip');
  if (!q.accountable.trim() && !q.approver.trim()) missing.push('accountable veya approver');
  if (!q.answerType) missing.push('cevap tipi');
  if (!q.evidenceRequirement.trim()) missing.push('kanıt gereksinimi');
  if (!q.decisionImpact.trim()) missing.push('karar etkisi');
  if (!q.dueDate) missing.push('son tarih');
  if (!q.reviewStatus) missing.push('gözden geçirme durumu');
  if (!q.source.ref.trim()) missing.push('kaynak');
  return { complete: missing.length === 0, missing };
}
