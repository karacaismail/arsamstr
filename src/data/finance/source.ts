import raw from './financeSource.json';

/**
 * Masterplan v16 → arsam_xls_json kanonik dönüşümünden türetilmiş, salt-okunur
 * finans kaynağı. Hiçbir tutar/oran burada üretilmez; kaynaktaki #REF! / #VALUE!
 * sonuçları kanıt olarak aynen korunur.
 *
 * Üretim: scripts/extract_finance.py (harici kanonik dosyalar salt-okunur).
 */

/** Hücre değeri: sayı, kaynak hata metni (#REF! vb.) veya boş. */
export type SourceValue = number | string | null;

export const isFormulaError = (v: SourceValue): v is string =>
  typeof v === 'string' && v.startsWith('#');

export interface SourceMonth {
  index: number;
  ym: string;
  label: string;
  shortLabel: string;
  year: number;
  month: number;
  quarter: string;
  halfYear: string;
}

export interface YearBucket {
  sum: number;
  numeric: number;
  errors: number;
  blank: number;
}

export interface SourceRow {
  label: string;
  section: string | null;
  role: string | null;
  sourceRow: number | null;
  sampleFormula: string | null;
  errors: Record<string, number>;
  errorCount: number;
  cellCount: number;
  yearly: Record<string, YearBucket>;
  monthly?: SourceValue[];
}

export interface CapexRow {
  label: string;
  section: string | null;
  role: string | null;
  amount: SourceValue;
  period: SourceValue;
  category: SourceValue;
  note: SourceValue;
  formula: string | null;
}

export interface PersonnelRole {
  roleCode: SourceValue;
  roleName: SourceValue;
  jobFamily: SourceValue;
  hardware: SourceValue;
  hardwareCost: SourceValue;
  level: SourceValue;
  title: SourceValue;
  salary: SourceValue;
  startMonth: string | null;
  section: string | null;
}

export interface DashboardV2Row {
  year: SourceValue;
  revenue: SourceValue;
  payroll: SourceValue;
  otherExpense: SourceValue;
  totalExpense: SourceValue;
  net: SourceValue;
  headcount: SourceValue;
  cashEnd: SourceValue;
  role: string | null;
  usesIferror: boolean;
  formulaNet: string | null;
}

export interface DashboardLegacyRow {
  year: SourceValue;
  revenue: SourceValue;
  expense: SourceValue;
  net: SourceValue;
  headcount: SourceValue;
  cashEnd: SourceValue;
  errorCount: number;
  role: string | null;
}

export interface SourceParameter {
  section: string;
  name: string;
  value: SourceValue;
  unit: SourceValue;
  note: SourceValue;
  formula: string | null;
}

export interface FinanceSource {
  meta: {
    source: string;
    sourceReport: string;
    workbookSheets: number;
    tables: number;
    records: number;
    monthCount: number;
    horizon: string;
    currency: string;
    extractedFrom: string[];
    note: string;
  };
  calendar: {
    months: SourceMonth[];
    years: number[];
    quarters: Array<{ key: string; year: number; months: string[] }>;
  };
  revenue: { sheet: string; title: string; rows: SourceRow[] };
  personnel: {
    sheet: string;
    title: string | null;
    roles: PersonnelRole[];
    byLevel: Record<string, number>;
    byFamily: Record<string, number>;
    roleCount: number;
  };
  opex: { sheet: string; title: string; rows: SourceRow[] };
  marketing: { sheet: string; title: string; rows: SourceRow[] };
  capex: { sheet: string; title: string; rows: CapexRow[] };
  pnl: { sheet: string; title: string; rows: SourceRow[] };
  cash: { sheet: string; title: string; rows: SourceRow[] };
  dashboardV2: { sheet: string; title: string; rows: DashboardV2Row[] };
  dashboardLegacy: { sheet: string; title: string; hidden: boolean; rows: DashboardLegacyRow[] };
  parameters: SourceParameter[];
  contradictions: Array<Record<string, SourceValue>>;
}

export const financeSource = raw as unknown as FinanceSource;

/** Kaynak sayfa referansı (kanıt gösterimi için okunabilir kısa gösterim). */
export function sheetRef(sheet: string, row?: number | null): string {
  return row == null ? sheet : `${sheet}!R${row}`;
}

/** Bir satırın toplam hata oranı (0–1). */
export function errorRatio(r: SourceRow): number {
  return r.cellCount === 0 ? 0 : r.errorCount / r.cellCount;
}

/** Yalnızca sayısal aylık değerler (hata hücreleri null'a düşer). */
export function numericMonthly(r: SourceRow): Array<number | null> {
  return (r.monthly ?? []).map((v) => (typeof v === 'number' ? v : null));
}

/** Yıl bazında toplam (yalnızca sayısal hücrelerden). */
export function yearlySums(r: SourceRow): Array<{ year: string; value: number; errors: number }> {
  return Object.entries(r.yearly).map(([year, b]) => ({
    year,
    value: b.sum,
    errors: b.errors,
  }));
}

export function findParam(name: RegExp): SourceParameter | undefined {
  return financeSource.parameters.find((p) => name.test(p.name));
}
