/**
 * Finans modül kimlikleri — route tanımı bu küçük modülü kullanır, böylece
 * ağır `financeModules` veri modülü ana (eager) chunk'a girmez.
 */
export const FINANCE_MODULE_IDS = [
  '03-takvim',
  '06-gelir-modelleri',
  '09-personel-plani',
  '10-opex',
  '11-capex-amortisman',
  '12-isletme-sermayesi',
  '13-vergiler',
  '14-finansman',
  '15-gelir-tablosu',
  '16-nakit-akisi',
  '17-bilanco',
  '18-runway',
  '19-kpi-dashboard',
  '20-butce-gerceklesen',
] as const;

export type FinanceModuleId = (typeof FINANCE_MODULE_IDS)[number];
