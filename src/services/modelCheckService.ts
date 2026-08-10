import { FINANCE_MODULES, moduleById } from '../data/financeModules';
import { ReadinessStatus } from '../domain/enterprise';
import { financeSource } from '../data/finance/source';
import { hasCycle } from './gateService';
import {
  ENTERPRISE_GATE_DECISIONS_KEY,
  effectiveEnterpriseGates,
} from './enterpriseGateDecisionStore';
import { liveRaciRows, GOVERNANCE_RECORDS_KEY } from './governanceRecordStore';
import { raciViolations, segregationWarnings } from './raciService';
import { FrameworkStatus, frameworkViolations } from '../data/frameworks';
import {
  STRATEGY_FRAMEWORK_DECISIONS_KEY,
  effectiveFrameworks,
} from './frameworkDecisionStore';
import {
  FOUNDER_TERM_DECISIONS_KEY,
  effectiveFounderTerms,
  founderNegotiationCounts,
  founderNegotiationViolations,
} from './founderTermDecisionStore';
import {
  QUESTION_RESOLUTIONS_KEY,
  effectiveQuestions,
  orphanQuestionResolutions,
  questionResolutionCounts,
  questionResolutionViolations,
} from './questionResolutionStore';
import {
  STRATEGY_CLAIM_DECISIONS_KEY,
  effectiveStrategyClaims,
  strategyClaimCounts,
  strategyClaimViolations,
} from './strategyClaimDecisionStore';
import { smartGoalStore } from './smartGoalStore';
import { smartCompleteness } from '../domain/smart';
import { APPROVAL_POLICY } from '../domain/approvals';
import { panelData } from '../data/panel';

export const CheckStatus = {
  PASS: 'PASS',
  WARN: 'WARN',
  BLOCKED: 'BLOCKED',
  FAIL: 'FAIL',
} as const;
export type CheckStatus = (typeof CheckStatus)[keyof typeof CheckStatus];

export const CHECK_STATUS_LABELS: Record<CheckStatus, string> = {
  PASS: 'Geçti',
  WARN: 'Uyarı',
  BLOCKED: 'Bloke',
  FAIL: 'Başarısız',
};

export const CHECK_CATEGORIES = [
  'FORMULA_ERROR',
  'PROXY_USE',
  'MISSING_MODULE',
  'SOURCE_COMPLETENESS',
  'TIMELINE_CONSISTENCY',
  'GATE_EVIDENCE',
  'AUTHORITY_SEGREGATION',
  'THREE_STATEMENT_RUNWAY',
  'NEGATIVE_CASH',
  'SCENARIO_PROPAGATION',
] as const;
export type CheckCategory = (typeof CHECK_CATEGORIES)[number];

export const CHECK_CATEGORY_LABELS: Record<CheckCategory, string> = {
  FORMULA_ERROR: 'Formül hataları',
  PROXY_USE: 'Proxy kullanımı',
  MISSING_MODULE: 'Eksik modül / girdi',
  SOURCE_COMPLETENESS: 'Kaynak bütünlüğü',
  TIMELINE_CONSISTENCY: 'Zaman ekseni tutarlılığı',
  GATE_EVIDENCE: 'Kapı ve kanıt kuralları',
  AUTHORITY_SEGREGATION: 'Yetki ayrımı',
  THREE_STATEMENT_RUNWAY: 'Üç tablo ve runway hazırlığı',
  NEGATIVE_CASH: 'Negatif nakit ve nakit açığı',
  SCENARIO_PROPAGATION: 'Senaryo yayılımı',
};

export interface ModelCheck {
  id: string;
  category: CheckCategory;
  title: string;
  status: CheckStatus;
  detail: string;
  sourceRefs: string[];
  owner: string;
  remediation: string;
}

/**
 * Model kontrolleri — kaynak eksikse SAHTE PASS ÜRETİLMEZ.
 * WARN/BLOCKED durumları kasıtlıdır ve gerekçelendirilmiştir.
 */
export function runModelChecks(): ModelCheck[] {
  const checks: ModelCheck[] = [];

  // ---- 1. FORMULA_ERROR
  const pnlErr = financeSource.pnl.rows.reduce((s, r) => s + r.errorCount, 0);
  const cashErr = financeSource.cash.rows.reduce((s, r) => s + r.errorCount, 0);
  const errKinds = new Set<string>();
  for (const r of [...financeSource.pnl.rows, ...financeSource.cash.rows]) {
    for (const k of Object.keys(r.errors)) errKinds.add(k);
  }
  checks.push({
    id: 'chk_formula_pnl_cash',
    category: 'FORMULA_ERROR',
    title: 'Aylık K/Z ve nakit satırlarında kaynak formül hatası',
    status: CheckStatus.BLOCKED,
    detail:
      `KÂR ZARAR sayfasında ${pnlErr}, NAKİT AKIŞI sayfasında ${cashErr} hücre kaynakta hatalıdır ` +
      `(${Array.from(errKinds).join(', ')}). Bu satırlar üzerinden aylık kâr, vergi, kümülatif kâr, ` +
      'dönem sonu nakit ve burn rate hesaplanamaz.',
    sourceRefs: ['KÂR ZARAR (kar_zarar__kalem_t1)', 'NAKİT AKIŞI (nakit_akisi__kalem_t1)', 'RAPOR.md §7.2'],
    owner: 'Yönetici',
    remediation: 'Kaynak Excel’deki #REF! bağlantıları onarılmalı ve model yeniden dönüştürülmelidir.',
  });

  const legacyBroken = financeSource.dashboardLegacy.rows.filter((r) => r.errorCount > 0).length;
  checks.push({
    id: 'chk_formula_dashboard',
    category: 'FORMULA_ERROR',
    title: 'Eski/gizli DASHBOARD ile DASHBOARD v2 ayrımı',
    status: legacyBroken > 0 ? CheckStatus.WARN : CheckStatus.WARN,
    detail:
      `Eski (gizli) DASHBOARD sayfasında ${legacyBroken} satır hatalı hücre içerir. ` +
      'DASHBOARD v2 hücreleri IFERROR ile sarmalanmıştır: hata gizlenir, değer güvenilir görünür. ' +
      'IFERROR çıktıları gerçekleşen veri olarak kullanılamaz.',
    sourceRefs: ['DASHBOARD (gizli)', 'DASHBOARD v2', 'RAPOR.md §7.2'],
    owner: 'Yönetici',
    remediation: 'IFERROR sarmalı kaldırılıp altta yatan hata onarılmalı.',
  });

  // ---- 2. PROXY_USE
  const proxyModules = FINANCE_MODULES.filter((m) => m.usesProxy);
  checks.push({
    id: 'chk_proxy_use',
    category: 'PROXY_USE',
    title: 'netProxy / cashProxy proxy olarak etiketlenmiş mi',
    status: CheckStatus.WARN,
    detail:
      `${proxyModules.length} finans modülü proxy değer kullanmaktadır ` +
      `(${proxyModules.map((m) => m.code).join(', ')}). netProxy = gelir − (bordro + pazarlama + capex); ` +
      `cashProxy = ${panelData.kpis.startCapital.toLocaleString('tr-TR')} ₺ + kümülatif netProxy. ` +
      'Bu değerler GERÇEKLEŞEN DEĞİLDİR ve panelde "gerçekleşen" olarak gösterilmez.',
    sourceRefs: ['panelData.meta.proxyNote', 'panelData.monthly.netProxy', 'panelData.monthly.cashProxy'],
    owner: 'Yönetici',
    remediation: 'Onarılmış K/Z ve nakit tabloları devreye girene kadar proxy rozeti kaldırılamaz.',
  });

  // ---- 3. MISSING_MODULE
  const noSource = FINANCE_MODULES.filter((m) => m.sourceMapping.length === 0);
  checks.push({
    id: 'chk_missing_modules',
    category: 'MISSING_MODULE',
    title: 'Kanonik kaynağı olmayan finans modülleri',
    status: CheckStatus.BLOCKED,
    detail:
      `${noSource.length} modülün kanonik kaynağı yoktur: ` +
      `${noSource.map((m) => `${m.code} ${m.title}`).join(' · ')}. ` +
      'Bu modüller için tutar üretilmemiş; eksik alan listesi ve boş girdi şeması gösterilmiştir.',
    sourceRefs: ['Masterplan v16 sayfa listesi (19 sayfa)', 'RAPOR.md §6'],
    owner: 'Finans',
    remediation: 'Muhasebe/ERP entegrasyonu veya elle girdi ile modül şemaları doldurulmalıdır.',
  });

  // ---- 4. SOURCE_COMPLETENESS
  checks.push({
    id: 'chk_source_completeness',
    category: 'SOURCE_COMPLETENESS',
    title: 'Kaynak dönüşüm kapsamı',
    status: CheckStatus.PASS,
    detail:
      `Kaynak dönüşümü ${financeSource.meta.workbookSheets} sayfa, ` +
      `${financeSource.meta.tables} tablo ve ${financeSource.meta.records} kayıt içerir; ` +
      `zaman ekseni ${financeSource.meta.horizon} aralığında ${financeSource.meta.monthCount} aydır. ` +
      'Kapsam raporuna göre kaynak hücrelerin tamamı yakalanmıştır (0 kapsam dışı, 0 çift sayım).',
    sourceRefs: ['_stats.json', 'RAPOR.md §5', 'periods.json'],
    owner: 'Yönetici',
    remediation: 'Kaynak güncellendiğinde scripts/extract_finance.py yeniden çalıştırılmalıdır.',
  });

  const contradictions = financeSource.contradictions.length;
  checks.push({
    id: 'chk_contradiction_report',
    category: 'SOURCE_COMPLETENESS',
    title: 'Kaynak çelişki raporu',
    status: contradictions > 0 ? CheckStatus.WARN : CheckStatus.PASS,
    detail:
      contradictions > 0
        ? `Kaynak çalışma kitabında ÇELİŞKİ RAPORU sayfasında ${contradictions} kayıt bulunmaktadır. ` +
          'Bu kayıtlar kaynak-kalite uyarısıdır; operasyonel plan gerçeği olarak kullanılmaz.'
        : 'Çelişki raporu boş.',
    sourceRefs: ['ÇELİŞKİ RAPORU (celiski_raporu__ana_t1)'],
    owner: 'Yönetici',
    remediation: 'Çelişkiler kaynak sahibiyle kapatılmalıdır.',
  });

  // ---- 5. TIMELINE_CONSISTENCY
  const months = financeSource.calendar.months;
  let gaps = 0;
  for (let i = 1; i < months.length; i++) {
    const prev = months[i - 1];
    const cur = months[i];
    const expected = prev.month === 12 ? { y: prev.year + 1, m: 1 } : { y: prev.year, m: prev.month + 1 };
    if (cur.year !== expected.y || cur.month !== expected.m) gaps += 1;
  }
  const panelAxisMatches = panelData.meta.axis.length === months.length;
  checks.push({
    id: 'chk_timeline',
    category: 'TIMELINE_CONSISTENCY',
    title: 'Zaman ekseni kesintisiz ve panelData ile hizalı mı',
    status: gaps === 0 && panelAxisMatches ? CheckStatus.PASS : CheckStatus.FAIL,
    detail:
      `Kanonik eksen ${months.length} ay, ${gaps} kesinti içeriyor. ` +
      `panelData ekseni ${panelData.meta.axis.length} ay — ${panelAxisMatches ? 'hizalı' : 'HİZASIZ'}.`,
    sourceRefs: ['periods.json', 'panelData.json → meta.axis'],
    owner: 'Yönetici',
    remediation: 'Eksen kesintisi varsa dönüşüm yeniden üretilmelidir.',
  });

  // ---- 6. GATE_EVIDENCE
  // KANONİK SAHİPLİK: statik katalog tohumu DEĞİL, canlı kapı karar overlay'i ile
  // birleşik liste okunur. Statik ENTERPRISE_GATES okunsaydı kullanıcının kontrol
  // düzleminde kanıtla kapattığı bloke kuralı (ya da dışarıdan sızmış bir kapı
  // kararı) bu kontrolde görünmez kalır ve panel, artık doğru olmayan bir bloke
  // sayısı gösterirdi.
  const liveGates = effectiveEnterpriseGates();
  const cyclic = hasCycle(liveGates);
  const blockingActive = liveGates.filter((g) => g.blockingRules.some((b) => b.blocks)).length;
  const passedGates = liveGates.filter((g) => g.status === 'PASSED').length;
  checks.push({
    id: 'chk_gate_acyclic',
    category: 'GATE_EVIDENCE',
    title: 'Kapı grafiği döngüsüz ve kanıt kapısı aktif',
    status: cyclic ? CheckStatus.FAIL : CheckStatus.WARN,
    detail:
      `G0–G12 grafiği ${cyclic ? 'DÖNGÜ İÇERİYOR' : 'döngüsüzdür'}. ` +
      `Canlı kapı kararına göre ${passedGates}/${liveGates.length} kapı geçilmiştir ve ` +
      `${blockingActive} kapıda aktif bloke kuralı vardır; varsayım/tahmin/hedef gerçek kanıt yerine geçemez.`,
    sourceRefs: [
      `${ENTERPRISE_GATE_DECISIONS_KEY} (canlı depo)`,
      'src/data/enterpriseGates.ts (salt-okunur katalog)',
      'src/services/gateService.ts',
    ],
    owner: 'Yönetici',
    remediation: 'Bloke kuralları kanıtla kapatılmalıdır.',
  });

  // KANONİK SAHİPLİK: statik katalog tohumu DEĞİL, canlı karar overlay'i ile
  // birleşik liste okunur. Statik FRAMEWORKS okunsaydı kullanıcının yönetim
  // formundan verdiği (ya da dışarıdan sızmış ihlalli) karar bu kontrolde
  // görünmez kalır ve panel, artık doğru olmayan bir "geçti" gösterirdi.
  const liveFrameworks = effectiveFrameworks();
  const decidedFw = liveFrameworks.filter((f) => f.status === FrameworkStatus.DECIDED).length;
  const fwViolations = frameworkViolations(liveFrameworks);
  checks.push({
    id: 'chk_framework_evidence',
    category: 'GATE_EVIDENCE',
    title: 'Çerçeveler kanıtsız strateji olarak iddia edilmiyor',
    status: fwViolations.length === 0 ? CheckStatus.PASS : CheckStatus.FAIL,
    detail:
      fwViolations.length === 0
        ? `${liveFrameworks.length} çerçevenin canlı karar kaydı denetlendi (karar verilmiş: ${decidedFw}); ` +
          'kanıtsız/karar kimliksiz "karar verildi" veya strateji iddiası yoktur.'
        : `İhlaller: ${fwViolations.join(' | ')}`,
    sourceRefs: [
      `${STRATEGY_FRAMEWORK_DECISIONS_KEY} (canlı depo)`,
      'src/data/frameworks.ts (salt-okunur katalog)',
    ],
    owner: 'Yönetici',
    remediation: 'Karar verilen çerçeveye kanıt ve karar kaydı eklenmelidir.',
  });

  // KANONİK SAHİPLİK: statik tohum DEĞİL, canlı depo okunur. Tohumu doğrudan
  // okumak, kullanıcının yönetim ekranından yaptığı düzenlemeyi bu kontrolde
  // görünmez kılardı.
  const liveGoals = smartGoalStore.all();
  const incompleteGoals = liveGoals.filter((g) => !smartCompleteness(g).complete);
  checks.push({
    id: 'chk_smart_completeness',
    category: 'GATE_EVIDENCE',
    title: 'SMART hedeflerde eksik baseline/kaynak görünür mü',
    status: incompleteGoals.length > 0 ? CheckStatus.WARN : CheckStatus.PASS,
    detail:
      `${incompleteGoals.length}/${liveGoals.length} hedef eksik alan içeriyor ` +
      `(${incompleteGoals.slice(0, 3).map((g) => g.id).join(', ')}…). ` +
      'Eksikler sessizce doldurulmamış, "eksik" olarak gösterilmiştir.',
    sourceRefs: ['arsam.smartGoals.v1 (canlı depo)', 'src/data/smartGoals.ts (yalnız ilk tohum)'],
    owner: 'Yönetici',
    remediation: 'Baseline ölçümü ve kaynak referansı eklenmelidir.',
  });

  // KANONİK SAHİPLİK: statik `FOUNDER_TERMS` katalogu DEĞİL, canlı müzakere
  // overlay'i ile birleşik liste okunur. Statik katalog okunsaydı kullanıcının
  // kaydettiği mutabakat/ret, kırmızı çizgi değerlendirmesi ve uzman görüşü bu
  // kontrolde GÖRÜNMEZ kalır; panel, kanıtsız bir "mutabık" sayısını ya da hiç
  // fark edilmeyen bir kırmızı çizgi ihlalini gizlerdi.
  const liveTerms = effectiveFounderTerms();
  const founderCounts = founderNegotiationCounts(liveTerms);
  const founderViolations = founderNegotiationViolations(liveTerms);
  checks.push({
    id: 'chk_founder_negotiation',
    category: 'GATE_EVIDENCE',
    title: 'Kurucu–yönetici şartları kanıtsız mutabakat olarak iddia edilmiyor',
    status:
      founderCounts.redLineBreaches > 0 || founderViolations.length > 0
        ? CheckStatus.FAIL
        : founderCounts.expertGaps > 0 || founderCounts.evidenceGaps > 0
          ? CheckStatus.WARN
          : CheckStatus.PASS,
    detail:
      `${founderCounts.agreed}/${founderCounts.total} kurucu şart maddesi mutabık ` +
      `(müzakerede: ${founderCounts.negotiating}, açık soru: ${founderCounts.openQuestions}, ` +
      `reddedilen: ${founderCounts.rejected}). ` +
      `Kırmızı çizgi konusu: ${founderCounts.redLineTopics}, kırmızı çizgi ihlali: ` +
      `${founderCounts.redLineBreaches}. Uzman görüşü (hukuk/mali) eksik madde: ` +
      `${founderCounts.expertGaps}, kanıt referansı olmayan madde: ${founderCounts.evidenceGaps}. ` +
      (founderViolations.length > 0
        ? `İhlaller → ${founderViolations.join(' | ')}`
        : 'Mutabık maddelerin tamamı teklif turu, alt sınır teyidi, kanıt, çift uzman ' +
          'görüşü, sahip/onaylayan ve gerekçe taşıyor; gerekçesiz ret ve kırmızı çizgi ' +
          'ihlali yoktur.'),
    sourceRefs: [
      `${FOUNDER_TERM_DECISIONS_KEY} (canlı müzakere deposu)`,
      'src/data/founderTerms.ts (salt-okunur katalog)',
    ],
    owner: 'Ortak Karar',
    remediation:
      'Mutabık maddelere eksik kanıt/uzman görüşü eklenmeli, gerekçesiz retler ' +
      'gerekçelendirilmeli ve kırmızı çizgi ihlalleri kapatılmadan mutabakat aranmamalıdır. ' +
      'Bu kontrol hukuki tavsiye değildir; hukukçu ve mali müşavir görüşünün yerini almaz.',
  });

  // KANONİK SAHİPLİK: statik `STRATEGY_CLAIMS` katalogu DEĞİL, canlı doğrulama
  // overlay'i ile birleşik liste okunur. Statik katalog okunsaydı kullanıcının
  // kaydettiği doğrulama/ret, yeniden tipleme ve kanıt bu kontrolde GÖRÜNMEZ
  // kalır; panel, kanıtsız bir "Gerçek" iddiasını ya da hedef tipli bir iddianın
  // "Doğrulandı" olarak sunulmasını gizlerdi.
  //
  // Bu kontrol W4'ün `chk_framework_evidence` kontrolünden AYRIDIR: orası 60
  // pazarlama/strateji ÇERÇEVESİNİ, burası `_strategic.json` kaynaklı 14
  // stratejik İDDİAYI denetler. İki yüzey, iki katalog, iki kalıcı ad alanı.
  const liveClaims = effectiveStrategyClaims();
  const claimCounts = strategyClaimCounts(liveClaims);
  const claimViolations = strategyClaimViolations(liveClaims);
  checks.push({
    id: 'chk_strategy_claim_verification',
    category: 'GATE_EVIDENCE',
    title: 'Stratejik iddialar kanıtsız "gerçek" veya "doğrulandı" olarak sunulmuyor',
    status:
      claimViolations.length > 0
        ? CheckStatus.FAIL
        : claimCounts.evidenceGaps > 0
          ? CheckStatus.WARN
          : CheckStatus.PASS,
    detail:
      `${claimCounts.total} kanonik stratejik iddianın canlı doğrulama kaydı denetlendi ` +
      `(doğrulanmadı: ${claimCounts.unverified}, doğrulanıyor: ${claimCounts.inVerification}, ` +
      `doğrulanan: ${claimCounts.verified}, reddedilen: ${claimCounts.rejected}, ` +
      `yeniden açılan: ${claimCounts.reopened}). ` +
      `"Gerçek" olarak tiplenmiş iddia: ${claimCounts.factClaims}, olgusal OLMAYAN ` +
      `(varsayım/hedef/tahmin) iddia: ${claimCounts.nonFactualClaims}, kanıt referansı ` +
      `olmayan iddia: ${claimCounts.evidenceGaps}. ` +
      (claimViolations.length > 0
        ? `İhlaller → ${claimViolations.join(' | ')}`
        : 'Doğrulanan iddiaların tamamı kanıt, doğrulama kaynağı, sahip/inceleyen/onaylayan ' +
          've gerekçe taşıyor; varsayım/hedef/tahmin tipli hiçbir iddia doğrulanmış ' +
          'olarak sunulmuyor ve gerekçesiz ret yoktur.'),
    sourceRefs: [
      `${STRATEGY_CLAIM_DECISIONS_KEY} (canlı doğrulama deposu)`,
      'src/data/strategyClaims.ts (salt-okunur katalog · _strategic.json)',
    ],
    owner: 'Yönetici',
    remediation:
      'Doğrulanan iddialara eksik kanıt/kaynak/inceleyen/onaylayan/gerekçe eklenmeli; ' +
      'varsayım, hedef ve tahmin tipli iddialar doğrulanmış olarak sunulmamalı ve ' +
      'kanıtsız hiçbir iddia "Gerçek" olarak tiplenmemelidir.',
  });

  // KANONİK SAHİPLİK: ham kurumsal soru kaydı DEĞİL, canlı çözüm overlay'i ile
  // birleşik liste okunur. Ham kayıt okunsaydı, CRUD ekranından doğrudan
  // "Kabul Edildi" yazılmış — hiçbir cevap gönderimi, kanıtı ve inceleyeni
  // olmayan — bir soru bu kontrolde çözülmüş görünür; panel, kanıtsız bir
  // kabulü gerçek gibi sunardı.
  const liveQuestions = effectiveQuestions();
  const questionOrphans = orphanQuestionResolutions();
  const questionCounts = questionResolutionCounts(liveQuestions);
  const questionViolations = questionResolutionViolations(liveQuestions, questionOrphans);
  checks.push({
    id: 'chk_question_resolution',
    category: 'GATE_EVIDENCE',
    title: 'Kurumsal sorular kanıtsız "cevaplandı/kabul edildi" olarak iddia edilmiyor',
    status:
      questionViolations.length > 0
        ? CheckStatus.FAIL
        : questionCounts.evidenceGaps > 0
          ? CheckStatus.WARN
          : CheckStatus.PASS,
    detail:
      `${questionCounts.total} canlı kurumsal soru kaydının çözüm yaşam döngüsü denetlendi ` +
      `(incelenmedi: ${questionCounts.notReviewed}, cevaplandı: ${questionCounts.answered}, ` +
      `incelemede: ${questionCounts.inReview}, kabul edilen: ${questionCounts.accepted}, ` +
      `yeniden açılan: ${questionCounts.reopened}). ` +
      `Kanıt referansı olmayan soru: ${questionCounts.evidenceGaps}, cevap gönderimi ` +
      `olmadan ilerlemiş görünen soru: ${questionCounts.answeredWithoutSubmission}, ` +
      `yetim çözüm kaydı: ${questionOrphans.length}. ` +
      (questionViolations.length > 0
        ? `İhlaller → ${questionViolations.join(' | ')}`
        : 'Kabul edilen soruların tamamı cevap gönderimi, kanıt, inceleyen, sahip/onaylayan ' +
          've kabul gerekçesi taşıyor; gerekçesiz yeniden açma ve desteklenmemiş durum ' +
          'iddiası yoktur.'),
    sourceRefs: [
      `${QUESTION_RESOLUTIONS_KEY} (canlı çözüm deposu)`,
      `${GOVERNANCE_RECORDS_KEY} (soru kayıtlarının kanonik sahibi)`,
    ],
    owner: 'Yönetici',
    remediation:
      'Kabul edilen sorulara eksik kanıt/inceleyen/gerekçe eklenmeli, cevap gönderimi ' +
      'olmadan ilerlemiş kayıtlar gerçek bir cevapla desteklenmeli ve yetim çözüm ' +
      'kayıtları için ilgili soru kaydı geri getirilmeli ya da kayıt açıkça temizlenmelidir.',
  });

  // ---- 7. AUTHORITY_SEGREGATION
  // Sorumluluk kontrolleri CANLI koleksiyondan hesaplanır. Statik `RACI_ROWS`
  // okunsaydı kullanıcının yönetim ekranında yaptığı düzenleme bu kontrolde
  // görünmez kalır ve panel, artık doğru olmayan bir "geçti" gösterirdi.
  const raciRows = liveRaciRows();
  const raciV = raciViolations(raciRows);
  checks.push({
    id: 'chk_raci',
    category: 'AUTHORITY_SEGREGATION',
    title: 'RACI: her satırda tam olarak bir hesap veren (A)',
    status: raciV.length === 0 ? CheckStatus.PASS : CheckStatus.FAIL,
    detail:
      raciV.length === 0
        ? `${raciRows.length} sorumluluk satırının tamamında tek hesap veren (A), karar sahibi ve onaylayan tanımlıdır.`
        : `İhlaller: ${raciV.join(' | ')}`,
    sourceRefs: [`${GOVERNANCE_RECORDS_KEY} (canlı depo)`, 'src/data/raci.ts (yalnız ilk tohum)'],
    owner: 'Ortak Karar',
    remediation: 'Çoklu/eksik hesap veren (A) düzeltilmelidir.',
  });

  const sod = segregationWarnings(raciRows);
  checks.push({
    id: 'chk_raci_sod',
    category: 'AUTHORITY_SEGREGATION',
    title: 'Yetki yoğunlaşması (aynı rol R+A+karar+onay)',
    status: sod.length > 0 ? CheckStatus.WARN : CheckStatus.PASS,
    detail:
      sod.length > 0
        ? `${sod.length} sorumluluk alanında aynı rol hem yürütür hem hesap verir hem karar verir hem onaylar. ` +
          'Bu RACI açısından geçerlidir ancak yetki yoğunlaşmasıdır; işlem düzeyinde ' +
          'talep eden ≠ onaylayan ≠ ödeyen kuralı zorunlu kılınmıştır. Alanlar: ' +
          sod.map((s) => s.split(':')[0]).join(', ')
        : 'Yetki yoğunlaşması tespit edilmedi.',
    sourceRefs: [`${GOVERNANCE_RECORDS_KEY} (canlı depo)`, 'src/services/approvalService.ts'],
    owner: 'Ortak Karar',
    remediation: 'Yoğunlaşan alanlarda ikinci onay veya bağımsız kontrol tanımlanmalıdır.',
  });

  checks.push({
    id: 'chk_authority_enforcement',
    category: 'AUTHORITY_SEGREGATION',
    title: 'Onay akışı gerçek sunucu yetkilendirmesiyle korunuyor mu',
    status: CheckStatus.WARN,
    detail:
      `Eşikler kanonik olarak uygulanmaktadır (< ${APPROVAL_POLICY.lowerThreshold.toLocaleString('tr-TR')} ₺ · ` +
      `${APPROVAL_POLICY.lowerThreshold.toLocaleString('tr-TR')}–${APPROVAL_POLICY.upperThreshold.toLocaleString('tr-TR')} ₺ · ` +
      `> ${APPROVAL_POLICY.upperThreshold.toLocaleString('tr-TR')} ₺), görevler ayrılığı ve bölünmüş satın alma engeli test edilmektedir. ` +
      'ANCAK bu bir FRONTEND SİMÜLASYONUDUR: sunucu tarafı yetkilendirme, RBAC ve değiştirilemez denetim kaydı YOKTUR.',
    sourceRefs: ['_strategic.json → authority.decisionTable', 'src/services/approvalService.ts'],
    owner: 'Yönetici',
    remediation: 'Backend RBAC ve değiştirilemez denetim kaydı devreye alınmalıdır.',
  });

  // ---- 8. THREE_STATEMENT_RUNWAY
  const balance = moduleById('17-bilanco')!;
  const runway = moduleById('18-runway')!;
  const wc = moduleById('12-isletme-sermayesi')!;
  checks.push({
    id: 'chk_three_statement',
    category: 'THREE_STATEMENT_RUNWAY',
    title: 'Üç tablo bütünlüğü ve runway hazırlığı',
    status: CheckStatus.BLOCKED,
    detail:
      `Bilanço: ${balance.readiness} (kanonik kaynak yok) · İşletme sermayesi: ${wc.readiness} (kanonik kaynak yok) · ` +
      `Runway: ${runway.readiness} (burn rate kaynağı bozuk). ` +
      'K/Z → Nakit → Bilanço kapanışı (tie-out) yapılamaz; runway yalnız proxy üzerinden gösterilir.',
    sourceRefs: ['src/data/financeModules.ts', 'NAKİT AKIŞI → Burn Rate', 'RAPOR.md §7.2'],
    owner: 'Finans',
    remediation: 'Bilanço ve işletme sermayesi girdileri sağlanmadan üç tablo bütünlüğü kurulamaz.',
  });

  // ---- 9. NEGATIVE_CASH
  /**
   * Negatif nakit / nakit açığı.
   *
   * DÜRÜSTLÜK KURALI: kapanış nakdi satırı kaynakta okunamıyorsa (#REF! vb.)
   * "negatif nakit yok" DENEMEZ. Okunamayan bir seriden çıkarılan sessiz bir
   * PASS, kullanıcıya var olmayan bir güvence verir. Bu yüzden kontrol
   * fail-closed'dır: okunabilen aylar raporlanır, okunamayanlar sayılır ve
   * durum en iyi ihtimalle BLOKE kalır.
   */
  const cashRows = financeSource.cash.rows;
  const closingRow = cashRows.find((r) => /DÖNEM SONU NAKİT/i.test(r.label ?? ''));
  const closingMonthly = closingRow?.monthly ?? [];
  const closingUnreadable = closingMonthly.filter((v) => typeof v === 'string').length;
  const closingReadable = closingMonthly.filter(
    (v): v is number => typeof v === 'number',
  );

  const negativeRows = cashRows
    .map((r) => ({
      label: r.label,
      months: (r.monthly ?? [])
        .map((v, i) => ({ v, i }))
        .filter((x): x is { v: number; i: number } => typeof x.v === 'number' && x.v < 0),
    }))
    .filter((x) => x.months.length > 0);

  const negativeClosingMonths = closingReadable.filter((v) => v < 0).length;
  const negativeDetail =
    negativeRows.length === 0
      ? 'Okunabilir hiçbir nakit satırında negatif ay bulunamadı.'
      : negativeRows
          .map(
            (r) =>
              `${r.label}: ${r.months.length} negatif ay ` +
              `(ilk ay indeksi ${r.months[0].i}, değer ${r.months[0].v.toLocaleString('tr-TR')})`,
          )
          .join(' · ');

  checks.push({
    id: 'chk_negative_cash',
    category: 'NEGATIVE_CASH',
    title: 'Negatif nakit ayları ve nakit açığı görünürlüğü',
    status: closingUnreadable > 0 ? CheckStatus.BLOCKED : negativeRows.length > 0 ? CheckStatus.WARN : CheckStatus.PASS,
    detail:
      `Kapanış nakdi (DÖNEM SONU NAKİT): ${closingUnreadable}/${closingMonthly.length} ay ` +
      'kaynak formül hatası taşıdığı için OKUNAMIYOR; nakit açığı taraması bu satır üzerinde ' +
      `tamamlanamıyor ve "negatif nakit yok" sonucu ÜRETİLEMEZ. ` +
      `Okunabilir kapanış ayı: ${closingReadable.length} (negatif: ${negativeClosingMonths}). ` +
      `Okunabilir satırlardaki gerçek negatif aylar → ${negativeDetail}`,
    sourceRefs: ['NAKİT AKIŞI → DÖNEM SONU NAKİT', 'src/data/finance/financeSource.json'],
    owner: 'Finans',
    remediation:
      'Kaynak çalışma kitabındaki nakit akışı formül hataları onarılıp model yeniden ' +
      'dönüştürülmeli; ancak o zaman aylık nakit açığı taraması tamamlanabilir.',
  });

  // ---- 10. SCENARIO_PROPAGATION
  /**
   * Senaryo yayılımı: bir girdi/parametre modülü okunamıyorsa, ondan TÜREYEN
   * modül "hazır" ilan edilemez. Aksi hâlde senaryo değişikliği aşağı akışa
   * yansımadan panel yeşil görünür ve kullanıcı türev sayılara güvenir.
   */
  const moduleIds = new Set(FINANCE_MODULES.map((m) => m.id));
  const danglingDeps: string[] = [];
  let edgeCount = 0;
  const propagationViolations: string[] = [];

  for (const m of FINANCE_MODULES) {
    for (const dep of m.dependsOn) {
      edgeCount += 1;
      if (!moduleIds.has(dep)) {
        danglingDeps.push(`${m.code}→${dep}`);
        continue;
      }
      const upstream = moduleById(dep)!;
      const upstreamBroken =
        upstream.readiness === ReadinessStatus.UNREADY ||
        upstream.readiness === ReadinessStatus.BLOCKED;
      if (m.readiness === ReadinessStatus.READY && upstreamBroken) {
        propagationViolations.push(`${m.code} (${m.readiness}) ← ${upstream.code} (${upstream.readiness})`);
      }
    }
  }

  const sourcelessModules = FINANCE_MODULES.filter((m) => m.sourceMapping.length === 0);

  checks.push({
    id: 'chk_scenario_propagation',
    category: 'SCENARIO_PROPAGATION',
    title: 'Senaryo yayılımı: yukarı akış bozukken aşağı akış hazır sayılmaz',
    status:
      danglingDeps.length > 0 || propagationViolations.length > 0
        ? CheckStatus.FAIL
        : CheckStatus.PASS,
    detail:
      `${FINANCE_MODULES.length} modül ve ${edgeCount} bağımlılık bağı tarandı; ` +
      `yayılım ihlali: ${propagationViolations.length}, kopuk bağ: ${danglingDeps.length}. ` +
      (propagationViolations.length > 0
        ? `İhlaller → ${propagationViolations.join(' · ')}. `
        : 'Hiçbir modül, okunamayan bir yukarı akış girdisine rağmen HAZIR ilan edilmiyor. ') +
      (danglingDeps.length > 0 ? `Kopuk bağlar → ${danglingDeps.join(' · ')}. ` : '') +
      `Kanonik kaynak taşımayan ${sourcelessModules.length} modül ` +
      `(${sourcelessModules.map((m) => m.code).join(', ')}) yayılıma girdi sağlamaz; ` +
      'kullanıcı varsayımı ham metindir ve bu modülleri hazır hâle GETİRMEZ.',
    sourceRefs: ['src/data/financeModules.ts → dependsOn', 'src/services/financeService.ts'],
    owner: 'Finans',
    remediation:
      'Kopuk bağımlılıklar düzeltilmeli; yukarı akış girdisi okunamayan modüller ' +
      'HAZIR olarak işaretlenmemeli ve eksik kanonik kaynaklar sağlanmalıdır.',
  });

  const readyCount = FINANCE_MODULES.filter((m) => m.readiness === ReadinessStatus.READY).length;
  checks.push({
    id: 'chk_module_readiness',
    category: 'THREE_STATEMENT_RUNWAY',
    title: 'Finans modül hazırlık dağılımı',
    status: readyCount === FINANCE_MODULES.length ? CheckStatus.PASS : CheckStatus.WARN,
    detail:
      `${readyCount}/${FINANCE_MODULES.length} modül tam hazır. ` +
      FINANCE_MODULES.map((m) => `${m.code}:${m.readiness}`).join(' · '),
    sourceRefs: ['src/data/financeModules.ts'],
    owner: 'Finans',
    remediation: 'Hazır olmayan modüllerin eksik alanları kapatılmalıdır.',
  });

  return checks;
}

export function checkStatusClass(s: CheckStatus): string {
  switch (s) {
    case CheckStatus.PASS:
      return 'g';
    case CheckStatus.WARN:
      return 'y';
    case CheckStatus.BLOCKED:
      return 'b';
    default:
      return 'b';
  }
}
