import type { ComponentType } from 'react';
import { FINANCE_MODULE_IDS } from '../data/financeModuleIds';

/**
 * Kurumsal kontrol düzlemi route tanımları.
 *
 * Her giriş kendi DİNAMİK import'unu taşır → Vite bunları ayrı chunk olarak
 * yayımlar (route düzeyinde kod bölme). Mevcut 10 route da tembel yüklenir;
 * onların kaydı `lazyPages.ts` dosyasındadır — bu liste yalnızca yeni kurumsal
 * modülleri kapsar, ikisi birlikte uygulamanın tüm yollarını oluşturur
 * (10 mevcut + 12 kurumsal + 1 finans modülü detayı = 23 route).
 */
export interface EnterpriseRouteDef {
  path: string;
  label: string;
  group: string;
  desc: string;
  load: () => Promise<{ default: ComponentType<unknown> }>;
  /** Alt modül yolları (yalnız /finans için). */
  childPaths?: string[];
}

export const ENTERPRISE_GROUPS = [
  'Stratejik Kontrol',
  'Finans',
  'Yetki & Sorumluluk',
  'Sorular & Model',
  'Yönetim',
];

export const ENTERPRISE_ROUTES: EnterpriseRouteDef[] = [
  {
    path: '/strateji/kontrol-duzlemi',
    label: 'Stratejik Kontrol Düzlemi',
    group: 'Stratejik Kontrol',
    desc: 'G0–G12 şelale kapıları, kuruluş hazırlığı, kanıt ve bloke kuralları.',
    load: () => import('../features/strategy/StrategicControlPage'),
  },
  {
    path: '/strateji/gercek-strateji',
    label: 'Gerçek Strateji',
    group: 'Stratejik Kontrol',
    desc: 'Vizyon, misyon, değerler ve sütunlar — her iddia tiplenmiş ve kaynaklı.',
    load: () => import('../features/strategy/RealStrategyPage'),
  },
  {
    path: '/strateji/cerceve-zinciri',
    label: 'Çerçeve Zinciri (60)',
    group: 'Stratejik Kontrol',
    desc: '60 stratejik çerçeve, kanıt kapılı 10 aşamalı zincir olarak.',
    load: () => import('../features/strategy/FrameworkChainPage'),
  },
  {
    path: '/strateji/smart-hedefler',
    label: 'SMART Hedefler',
    group: 'Stratejik Kontrol',
    desc: 'Baseline, hedef, birim, sahip, kaynak, ritim, kilometre taşı ve bütçe.',
    load: () => import('../features/strategy/SmartGoalsPage'),
  },
  {
    path: '/finans',
    label: 'Finans Kontrol Düzlemi',
    group: 'Finans',
    desc: '14 finans modülü, kaynak eşlemesi ve veri hazırlık durumu.',
    load: () => import('../features/finance/FinanceHubPage'),
    childPaths: FINANCE_MODULE_IDS.map((id) => `/finans/${id}`),
  },
  {
    path: '/onay-yetki',
    label: 'Onay & Yetki Devri',
    group: 'Yetki & Sorumluluk',
    desc: 'Talep → onay → ödeme → kanıt akışı ve kanonik harcama eşikleri.',
    load: () => import('../features/approvals/ApprovalsPage'),
  },
  {
    path: '/raci',
    label: 'RACI / Sorumluluk Mimarisi',
    group: 'Yetki & Sorumluluk',
    desc: 'Her satırda tek Accountable, karar sahibi, onaylayan ve eskalasyon.',
    load: () => import('../features/raci/RaciPage'),
  },
  {
    path: '/kurucu-yonetici-sartlari',
    label: 'Kurucu–Yönetici Şartları',
    group: 'Yetki & Sorumluluk',
    desc: 'Hisse, vesting, yetki, koruma, ücret ve yan hak müzakere gereksinimleri.',
    load: () => import('../features/founder/FounderTermsPage'),
  },
  {
    path: '/kurumsal-sorular',
    label: 'Kurumsal Sorular',
    group: 'Sorular & Model',
    desc: '20 kategoride soru seti; her kayıt alan bütünlüğünden geçer.',
    load: () => import('../features/questions/EnterpriseQuestionsPage'),
  },
  {
    path: '/model-kontrolleri',
    label: 'Model Kontrolleri & Provenance',
    group: 'Sorular & Model',
    desc: 'Formül hataları, proxy kullanımı, eksik modüller ve kaynak bütünlüğü.',
    load: () => import('../features/model-checks/ModelChecksPage'),
  },
  {
    path: '/yonetim/smart-hedefler',
    label: 'SMART Hedef Yönetimi',
    group: 'Yönetim',
    desc: 'SMART hedeflerin oluşturulması, incelenmesi, güncellenmesi ve silinmesi.',
    load: () => import('../features/strategy/SmartGoalManagementPage'),
  },
  {
    path: '/yonetim/raci-soru-kayitlari',
    label: 'RACI ve Soru Kayıt Yönetimi',
    group: 'Yönetim',
    desc: 'Sorumluluk (RACI) ve kurumsal soru kayıtlarının oluşturulması, güncellenmesi ve silinmesi.',
    load: () => import('../features/governance/GovernanceRecordsPage'),
  },
];

/** Finans modül route’u ayrı yüklenir (aynı chunk grubunda değil). */
export const FINANCE_MODULE_ROUTE = '/finans/:moduleId';

export const loadFinanceModulePage = (): Promise<{ default: ComponentType<unknown> }> =>
  import('../features/finance/FinanceModulePage');

/**
 * Tüm lazy yükleyiciler — route düzeyinde kod bölmenin tam kapsamı.
 * (12 kurumsal sayfa + finans modülü detay sayfası = 13 ayrı chunk.)
 */
export const ALL_LAZY_LOADERS: Array<{
  id: string;
  load: () => Promise<{ default: ComponentType<unknown> }>;
}> = [
  ...ENTERPRISE_ROUTES.map((r) => ({ id: r.path, load: r.load })),
  { id: FINANCE_MODULE_ROUTE, load: loadFinanceModulePage },
];

export function enterpriseRoutesByGroup(group: string): EnterpriseRouteDef[] {
  return ENTERPRISE_ROUTES.filter((r) => r.group === group);
}
