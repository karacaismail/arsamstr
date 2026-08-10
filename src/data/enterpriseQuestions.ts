import {
  AnswerType,
  QUESTION_CATEGORIES,
  ReviewStatus,
  questionCompleteness,
  type EnterpriseQuestion,
  type QuestionCategory,
} from '../domain/questions';
import type { SourceRef } from '../domain/claims';

export { QUESTION_CATEGORIES, questionCompleteness };

const src = (system: string, ref: string, verified = false): SourceRef => ({
  system,
  ref,
  retrievedAt: '2026-08-07',
  verified,
});

const STRAT = (ref: string) => src('_strategic.json', ref, true);
const MODEL = (ref: string) => src('Masterplan v16 (JSON dönüşümü)', ref);
const YANHAK = (ref: string) => src('yanhak — Kurucu CEO Anlaşma Stüdyosu', ref);
const RAPOR = (ref: string) => src('RAPOR.md (kaynak kalite raporu)', ref, true);

interface Q {
  id: string;
  category: QuestionCategory;
  question: string;
  owner: string;
  accountable: string;
  approver: string;
  answerType: AnswerType;
  evidence: string;
  impact: string;
  due: string;
  review?: ReviewStatus;
  source: SourceRef;
  legal?: boolean;
  gate?: string;
}

const q = (x: Q): EnterpriseQuestion => ({
  id: x.id,
  category: x.category,
  question: x.question,
  owner: x.owner,
  accountable: x.accountable,
  approver: x.approver,
  answerType: x.answerType,
  evidenceRequirement: x.evidence,
  decisionImpact: x.impact,
  dueDate: x.due,
  reviewStatus: x.review ?? ReviewStatus.NOT_REVIEWED,
  source: x.source,
  legalOrFinancial: x.legal ?? false,
  gateCode: x.gate ?? null,
  answer: null,
  notes: null,
});

const M = 'Yönetici';
const P = 'Patron / Yatırımcı';
const J = 'Ortak Karar';
const E = 'Dış Uzman (Hukuk/Mali)';
const F = 'Finans';

/**
 * Kurumsal soru setleri — 20 kategori. Sayı tek başına kabul ölçütü DEĞİLDİR:
 * her kayıt kategori, sahip, accountable/approver, cevap tipi, kanıt gereksinimi,
 * karar etkisi, son tarih ve gözden geçirme durumu taşır (bkz. questionCompleteness).
 */
export const ENTERPRISE_QUESTIONS: EnterpriseQuestion[] = [
  // ---- STRATEGY
  q({ id: 'q_st_1', category: 'STRATEGY', question: 'Nerede oynayacağız: hangi pazar ve segmentte hâkim olmayı seçiyoruz?', owner: M, accountable: M, approver: P, answerType: AnswerType.DECISION, evidence: 'Pazar yapısı analizi + segment büyüklüğü dış verisi', impact: 'G9 stratejik tercihler kapısı; tüm GTM bütçesi', due: '2027-04-05', source: STRAT('pillars'), gate: 'G9' }),
  q({ id: 'q_st_2', category: 'STRATEGY', question: 'Nasıl kazanacağız: rekabet avantajımız kanıtlanabilir mi?', owner: M, accountable: M, approver: P, answerType: AnswerType.DECISION, evidence: 'Rakip karşılaştırması + kazanma/kaybetme analizi', impact: 'Savunulabilirlik ve fiyat gücü', due: '2027-04-05', source: STRAT('pillars[0]'), gate: 'G9' }),
  q({ id: 'q_st_3', category: 'STRATEGY', question: 'Neyi YAPMAYACAĞIZ? Kapsam dışı yazılı mı?', owner: M, accountable: M, approver: J, answerType: AnswerType.TEXT, evidence: 'Onaylı kapsam dışı listesi', impact: 'Kaynak dağılımı ve odak', due: '2027-04-05', source: STRAT('pillars'), gate: 'G9' }),
  q({ id: 'q_st_4', category: 'STRATEGY', question: '%10 pazar payı hedefi hangi ölçüm yöntemiyle doğrulanacak?', owner: M, accountable: M, approver: P, answerType: AnswerType.TEXT, evidence: 'Pazar payı ölçüm metodolojisi belgesi', impact: 'Hedefin ölçülebilirliği; baseline eksik', due: '2026-10-31', source: STRAT('pillars[0].goal') }),

  // ---- ICP / JTBD
  q({ id: 'q_icp_1', category: 'ICP_JTBD', question: 'İdeal müşteri profili (ICP) kim: arsa alıcısı mı, satıcısı mı, emlak ofisi mi?', owner: M, accountable: M, approver: J, answerType: AnswerType.DECISION, evidence: 'Segment bazlı görüşme kayıtları', impact: 'Ürün ve GTM önceliği', due: '2026-10-15', source: STRAT('pillars[0]'), gate: 'G3' }),
  q({ id: 'q_icp_2', category: 'ICP_JTBD', question: 'Kullanıcı bizi hangi "işi" yaptırmak için işe alıyor (JTBD)?', owner: M, accountable: M, approver: M, answerType: AnswerType.TEXT, evidence: 'En az 20 gerçek kullanıcı görüşmesi (davranış kanıtı)', impact: 'Değer önerisi ve konumlanma', due: '2026-10-15', source: src('60 çerçeve eki', 'Bölüm 5 — Jobs to Be Done'), gate: 'G3' }),
  q({ id: 'q_icp_3', category: 'ICP_JTBD', question: 'Bugün hiç ilan vermeyen (nonconsumption) kitle var mı ve ulaşılabilir mi?', owner: M, accountable: M, approver: M, answerType: AnswerType.YES_NO, evidence: 'Tüketmeyen segment saha gözlemi', impact: 'Pazar yaratımı aşaması', due: '2026-11-30', source: src('60 çerçeve eki', 'Bölüm 1 — Nonconsumption Strategy') }),

  // ---- COMPANY FORMATION
  q({ id: 'q_cf_1', category: 'COMPANY_FORMATION', question: 'Şirket türü ne olacak (A.Ş. / Ltd.) ve gerekçesi nedir?', owner: P, accountable: P, approver: P, answerType: AnswerType.DECISION, evidence: 'Mali müşavir + hukukçu yazılı görüşü', impact: 'Pay yapısı, vergi ve yönetişim', due: '2026-07-15', source: src('G0 kurumsal kapı', 'companyFormationReadiness'), legal: true, gate: 'G0' }),
  q({ id: 'q_cf_2', category: 'COMPANY_FORMATION', question: 'Kurucu pay dağılımı ve pay defteri nasıl kurulacak?', owner: P, accountable: P, approver: P, answerType: AnswerType.DOCUMENT, evidence: 'Esas sözleşme + pay defteri', impact: 'Sahiplik ve kontrol', due: '2026-07-31', source: YANHAK('DEFAULT_RIGHTS → r_hisse'), legal: true, gate: 'G0' }),
  q({ id: 'q_cf_3', category: 'COMPANY_FORMATION', question: 'Sermaye ne zaman, hangi dilimlerde fiilen ödenecek?', owner: P, accountable: P, approver: P, answerType: AnswerType.DATE, evidence: 'Banka dekontu / sermaye taahhüt takvimi', impact: 'Runway başlangıcı', due: '2026-07-31', source: MODEL('PARAMETRELER → YATIRIM / Başlangıç Sermayesi'), legal: true, gate: 'G0' }),
  q({ id: 'q_cf_4', category: 'COMPANY_FORMATION', question: 'Marka, alan adı ve yazılım mülkiyeti tüzel kişiliğe nasıl devredilecek?', owner: M, accountable: P, approver: P, answerType: AnswerType.DOCUMENT, evidence: 'IP devir sözleşmesi (önceki varlıklar hariç)', impact: 'Değerin doğru şirkette olması', due: '2027-03-05', source: YANHAK('CHECKLISTS.redlines'), legal: true, gate: 'G8' }),

  // ---- FINANCE MODEL ASSUMPTIONS
  q({ id: 'q_fm_1', category: 'FINANCE_MODEL_ASSUMPTIONS', question: 'Aylık %25 ilan büyüme varsayımı neye dayanıyor?', owner: M, accountable: M, approver: F, answerType: AnswerType.TEXT, evidence: 'Benzer platform büyüme verisi veya pilot sonucu', impact: 'Tüm gelir projeksiyonu', due: '2026-12-31', source: MODEL('PARAMETRELER → GELİR PARAMETRELERİ / Aylık İlan Büyüme Oranı = 0,25') }),
  q({ id: 'q_fm_2', category: 'FINANCE_MODEL_ASSUMPTIONS', question: 'Premium dönüşüm %0,3 varsayımı doğrulanabilir mi?', owner: M, accountable: M, approver: F, answerType: AnswerType.NUMBER, evidence: 'Pilot dönüşüm ölçümü', impact: 'Gelir modeli hassasiyeti', due: '2027-03-31', source: MODEL('PARAMETRELER → Premium Dönüşüm (başlangıç) = 0,003') }),
  q({ id: 'q_fm_3', category: 'FINANCE_MODEL_ASSUMPTIONS', question: 'USD/TRY canlı fonksiyonu (GOOGLEFINANCE) yerine hangi kur kaynağı kullanılacak?', owner: F, accountable: M, approver: F, answerType: AnswerType.TEXT, evidence: 'Kur kaynağı politikası', impact: 'USD bazlı OPEX kalemleri', due: '2026-09-30', source: RAPOR('§7.3 — GOOGLEFINANCE __xludf.DUMMYFUNCTION') }),
  q({ id: 'q_fm_4', category: 'FINANCE_MODEL_ASSUMPTIONS', question: 'Enflasyon varsayımları (2026 H2 %1,3/ay · 2027+ %0,8/ay) güncel mi?', owner: F, accountable: M, approver: F, answerType: AnswerType.NUMBER, evidence: 'Güncel makro tahmin kaynağı', impact: 'Bordro ve OPEX projeksiyonu', due: '2026-12-31', source: MODEL('PARAMETRELER → MAKROEKONOMİK') }),

  // ---- REVENUE
  q({ id: 'q_rev_1', category: 'REVENUE', question: 'Gelir modelleri (Premium / Vitrin / Doping / Başlangıç Paketi) fiyatları doğrulandı mı?', owner: M, accountable: M, approver: P, answerType: AnswerType.AMOUNT, evidence: 'Fiyat testi / ödeme isteği kanıtı', impact: 'Gelir projeksiyonunun tamamı', due: '2027-01-31', source: MODEL('PARAMETRELER → GELİR PARAMETRELERİ') }),
  q({ id: 'q_rev_2', category: 'REVENUE', question: 'Emlak geliri = arsa geliri × 1/10 çarpanı neye dayanıyor?', owner: M, accountable: M, approver: F, answerType: AnswerType.NUMBER, evidence: 'Kategori trafiği ve dönüşüm analizi', impact: 'Gelirin ~%9’u', due: '2027-01-31', source: MODEL('GELİR SENARYOSU → Emlak Toplam Gelir (Arsa × 1/10)') }),
  q({ id: 'q_rev_3', category: 'REVENUE', question: 'Gelir tahsilat vadesi nedir (peşin / vadeli)?', owner: F, accountable: M, approver: F, answerType: AnswerType.TEXT, evidence: 'Tahsilat politikası', impact: 'İşletme sermayesi ve nakit akışı', due: '2026-12-31', source: src('İşletme sermayesi modülü', 'kaynak yok — girdi gerekli') }),

  // ---- PEOPLE
  q({ id: 'q_pp_1', category: 'PEOPLE', question: '167 rol kaydının kaçı 2026 H2’de fiilen işe alınacak?', owner: M, accountable: M, approver: P, answerType: AnswerType.NUMBER, evidence: 'Onaylı işe alım planı', impact: 'Bordro maliyeti ve runway', due: '2026-09-30', source: MODEL('İK PLANI → ik_plani__rol_kodu_t1 (167 kayıt)') }),
  q({ id: 'q_pp_2', category: 'PEOPLE', question: 'İşveren maliyet çarpanı 1,34 güncel mevzuata uygun mu?', owner: F, accountable: M, approver: E, answerType: AnswerType.NUMBER, evidence: 'Mali müşavir teyidi', impact: 'Tüm bordro projeksiyonu', due: '2026-09-30', source: MODEL('PARAMETRELER → PERSONEL / İşveren Maliyeti Çarpanı = 1,34'), legal: true }),
  q({ id: 'q_pp_3', category: 'PEOPLE', question: 'İK PLANI’ndaki 205 orphan "N/A" hücresi panelde filtrelendi mi?', owner: M, accountable: M, approver: M, answerType: AnswerType.YES_NO, evidence: 'sheets/ik_plani.json → notes kind:"orphan"', impact: 'Kadro sayımının doğruluğu', due: '2026-09-15', source: RAPOR('§7.1 — İK PLANI 176–375 satırları') }),

  // ---- OPEX
  q({ id: 'q_op_1', category: 'OPEX', question: 'AI & yazılım araçları kişi başı maliyeti (272 USD/kişi/ay) doğrulandı mı?', owner: M, accountable: M, approver: F, answerType: AnswerType.AMOUNT, evidence: 'Sağlayıcı faturaları', impact: 'OPEX’in büyük kalemi', due: '2026-12-31', source: MODEL('PARAMETRELER → LLM Kişisel (ort $/kişi/ay) = 272') }),
  q({ id: 'q_op_2', category: 'OPEX', question: 'Ofis kirası 150.000 ₺/ay sözleşmeye bağlandı mı?', owner: M, accountable: M, approver: P, answerType: AnswerType.DOCUMENT, evidence: 'Kira sözleşmesi', impact: 'Sabit gider tabanı', due: '2026-09-30', source: MODEL('PARAMETRELER → OFİS'), legal: true }),
  q({ id: 'q_op_3', category: 'OPEX', question: 'Tem/Ağu 2026 OPEX bağlantıları kaynakta #REF! — düzeltilmiş model nerede?', owner: M, accountable: M, approver: F, answerType: AnswerType.DOCUMENT, evidence: 'Düzeltilmiş Excel/model sürümü', impact: 'K/Z ve nakit tablolarının tamamı', due: '2026-09-15', source: RAPOR('§7.2 — Dashboard formül hataları') }),

  // ---- CAPEX
  q({ id: 'q_cx_1', category: 'CAPEX', question: 'CAPEX kalemleri için amortisman süreleri ve yöntemi ne olacak?', owner: F, accountable: M, approver: E, answerType: AnswerType.TEXT, evidence: 'Mali müşavir amortisman tablosu', impact: 'K/Z ve bilanço', due: '2026-10-31', source: src('11 CAPEX ve Amortisman modülü', 'amortisman girdisi kaynakta yok'), legal: true }),
  q({ id: 'q_cx_2', category: 'CAPEX', question: 'Ofis depozitosu (3 ay kira) CAPEX mi, işletme sermayesi mi?', owner: F, accountable: M, approver: E, answerType: AnswerType.DECISION, evidence: 'Muhasebe politikası', impact: 'Bilanço sınıflandırması', due: '2026-10-31', source: MODEL('CAPEX → Ofis Depozito (3 Ay Kira)'), legal: true }),

  // ---- WORKING CAPITAL
  q({ id: 'q_wc_1', category: 'WORKING_CAPITAL', question: 'Alacak (DSO), borç (DPO) ve stok gün sayıları ne olacak?', owner: F, accountable: M, approver: F, answerType: AnswerType.NUMBER, evidence: 'Tahsilat/ödeme politikası + ilk gerçekleşmeler', impact: 'Nakit döngüsü ve runway', due: '2026-12-31', source: src('12 İşletme Sermayesi modülü', 'KANONİK KAYNAK YOK') }),
  q({ id: 'q_wc_2', category: 'WORKING_CAPITAL', question: 'Peşin tahsilatlı abonelik geliri ertelenmiş gelir olarak nasıl izlenecek?', owner: F, accountable: M, approver: E, answerType: AnswerType.TEXT, evidence: 'Gelir muhasebeleştirme politikası', impact: 'Bilanço ve nakit farkı', due: '2027-01-31', source: src('12 İşletme Sermayesi modülü', 'KANONİK KAYNAK YOK'), legal: true }),

  // ---- TAXES
  q({ id: 'q_tx_1', category: 'TAXES', question: 'Kurumlar vergisi oranı %25 model parametresi güncel mevzuatla teyit edildi mi?', owner: F, accountable: M, approver: E, answerType: AnswerType.NUMBER, evidence: 'Mali müşavir yazılı teyidi', impact: 'Vergi sonrası net kâr', due: '2026-09-30', source: MODEL('PARAMETRELER → MAKROEKONOMİK / Kurumlar Vergisi = 0,25'), legal: true }),
  q({ id: 'q_tx_2', category: 'TAXES', question: 'KDV %20 parametresi hangi hizmetlere hangi oranda uygulanacak?', owner: F, accountable: M, approver: E, answerType: AnswerType.TEXT, evidence: 'Mali müşavir görüşü', impact: 'Nakit akışı (KDV devri)', due: '2026-09-30', source: MODEL('PARAMETRELER → MAKROEKONOMİK / KDV = 0,20'), legal: true }),
  q({ id: 'q_tx_3', category: 'TAXES', question: 'Ar-Ge / teknoloji teşvikleri modele dahil edilecek mi?', owner: F, accountable: M, approver: E, answerType: AnswerType.DECISION, evidence: 'Teşvik uygunluk analizi', impact: 'Efektif vergi oranı', due: '2027-01-31', source: src('13 Vergiler modülü', 'kaynakta teşvik hesabı yok'), legal: true }),

  // ---- FINANCING
  q({ id: 'q_fn_1', category: 'FINANCING', question: '40 M₺ sermaye dışında borç/kredi kullanılacak mı?', owner: P, accountable: P, approver: P, answerType: AnswerType.DECISION, evidence: 'Finansman planı', impact: 'Faiz gideri ve nakit', due: '2026-12-31', source: src('14 Finansman modülü', 'kaynakta finansman tablosu yok'), legal: true }),
  q({ id: 'q_fn_2', category: 'FINANCING', question: 'Ortak kredisi (shareholder loan) kullanılacaksa faiz ve geri ödeme sırası nedir?', owner: P, accountable: P, approver: E, answerType: AnswerType.TEXT, evidence: 'SHA finansman maddesi', impact: 'Exit’te öz sermaye getirisi', due: '2026-12-31', source: YANHAK('GLOSSARY.ortak-kredisi'), legal: true }),
  q({ id: 'q_fn_3', category: 'FINANCING', question: 'Sonraki tur ihtiyacı hangi runway seviyesinde tetiklenir?', owner: M, accountable: M, approver: P, answerType: AnswerType.NUMBER, evidence: 'Doğrulanabilir nakit tablosu', impact: 'Finansman zamanlaması', due: '2027-03-31', source: src('18 Runway modülü', 'nakit kaynağı bozuk — bloke') }),

  // ---- THREE STATEMENTS
  q({ id: 'q_ts_1', category: 'THREE_STATEMENTS', question: 'Bilanço tablosu hangi kaynaktan üretilecek?', owner: F, accountable: M, approver: E, answerType: AnswerType.DOCUMENT, evidence: 'Muhasebe sistemi / mizan', impact: 'Üç tablo bütünlüğü — şu an bloke', due: '2027-01-31', source: src('17 Bilanço modülü', 'KANONİK KAYNAK YOK'), legal: true }),
  q({ id: 'q_ts_2', category: 'THREE_STATEMENTS', question: 'K/Z, nakit ve bilanço birbirine kapanıyor mu (tie-out)?', owner: F, accountable: M, approver: F, answerType: AnswerType.YES_NO, evidence: 'Tie-out kontrol tablosu', impact: 'Model güvenilirliği', due: '2027-01-31', source: RAPOR('§7.2 — aylık K/Z ve nakit satırları bozuk') }),
  q({ id: 'q_ts_3', category: 'THREE_STATEMENTS', question: 'netProxy/cashProxy yerine gerçek K/Z ve nakit ne zaman devreye girecek?', owner: M, accountable: M, approver: F, answerType: AnswerType.DATE, evidence: 'Düzeltilmiş model sürümü', impact: 'Proxy etiketlerinin kaldırılması', due: '2026-10-31', source: MODEL('panelData.meta.proxyNote') }),

  // ---- RUNWAY
  q({ id: 'q_rw_1', category: 'RUNWAY', question: 'Aylık burn rate hangi doğrulanmış veriden hesaplanacak?', owner: F, accountable: M, approver: F, answerType: AnswerType.NUMBER, evidence: 'Banka hareketleri / muhasebe verisi', impact: 'Runway hesabı — şu an bloke', due: '2026-11-30', source: RAPOR('NAKİT AKIŞI → Burn Rate satırı 77/78 hücre hatalı') }),
  q({ id: 'q_rw_2', category: 'RUNWAY', question: 'Minimum kabul edilebilir nakit tabanı (cash floor) kaç ay olmalı?', owner: P, accountable: P, approver: P, answerType: AnswerType.NUMBER, evidence: 'Risk iştahı kararı', impact: 'Finansman tetikleyicisi', due: '2026-12-31', source: STRAT('pillars[2]') }),

  // ---- KPI
  q({ id: 'q_kpi_1', category: 'KPI', question: 'Hangi KPI’lar haftalık, hangileri aylık raporlanacak?', owner: M, accountable: M, approver: P, answerType: AnswerType.TEXT, evidence: 'Raporlama takvimi', impact: 'Yönetim ritmi', due: '2026-09-30', source: STRAT('ninetyDay.kpis') }),
  q({ id: 'q_kpi_2', category: 'KPI', question: 'DASHBOARD v2 IFERROR ile sarmalanmış hücreler KPI olarak kullanılabilir mi?', owner: M, accountable: M, approver: F, answerType: AnswerType.YES_NO, evidence: 'Formül denetimi', impact: 'KPI güvenilirliği', due: '2026-09-30', source: RAPOR('§7.2 — DASHBOARD v2 IFERROR') }),

  // ---- BUDGET VARIANCE
  q({ id: 'q_bv_1', category: 'BUDGET_VARIANCE', question: 'Gerçekleşen (actual) veri hangi sistemden gelecek?', owner: F, accountable: M, approver: F, answerType: AnswerType.DOCUMENT, evidence: 'Muhasebe/ERP entegrasyon planı', impact: '20 Bütçe-Gerçekleşen modülü — şu an hazır değil', due: '2027-01-31', source: src('20 Bütçe Gerçekleşen modülü', 'KANONİK KAYNAK YOK') }),
  q({ id: 'q_bv_2', category: 'BUDGET_VARIANCE', question: 'Kabul edilebilir bütçe sapma toleransı nedir?', owner: M, accountable: M, approver: P, answerType: AnswerType.NUMBER, evidence: 'Onaylı tolerans politikası', impact: 'Eskalasyon tetikleyicisi', due: '2026-12-31', source: STRAT('meeting.mandatory.budgetTolerance') }),

  // ---- GOVERNANCE
  q({ id: 'q_gv_1', category: 'GOVERNANCE', question: 'Yönetim kurulu / raporlama ritmi nasıl olacak?', owner: M, accountable: J, approver: P, answerType: AnswerType.TEXT, evidence: 'Yönetişim takvimi', impact: 'Karar hızı', due: '2027-02-10', source: STRAT('authority'), gate: 'G7' }),
  q({ id: 'q_gv_2', category: 'GOVERNANCE', question: 'Gri alan kararları (bütçe, kritik işe alım, kriz) nasıl çözülecek?', owner: J, accountable: J, approver: P, answerType: AnswerType.DECISION, evidence: 'Gri alan protokolü', impact: 'Sorumluluk-yetki asimetrisi riski', due: '2027-02-10', source: STRAT('authority.grayZone'), gate: 'G7' }),
  q({ id: 'q_gv_3', category: 'GOVERNANCE', question: 'authority.redFlag durumu (sorumluluk sende, yetki patronda) nasıl önlenecek?', owner: J, accountable: J, approver: P, answerType: AnswerType.DECISION, evidence: 'İmzalı yetki matrisi', impact: 'Yönetici sürdürülebilirliği', due: '2027-02-10', source: STRAT('authority.redFlag'), gate: 'G7' }),

  // ---- APPROVALS
  q({ id: 'q_ap_1', category: 'APPROVALS', question: 'Harcama eşikleri (<50k / 50k–250k / >250k ₺) imzalı politikaya bağlandı mı?', owner: M, accountable: J, approver: P, answerType: AnswerType.DOCUMENT, evidence: 'İmzalı harcama politikası', impact: 'Onay akışının hukuki dayanağı', due: '2027-02-10', source: STRAT('authority.decisionTable[0]'), gate: 'G7' }),
  q({ id: 'q_ap_2', category: 'APPROVALS', question: 'Bölünmüş satın alma nasıl tespit ve engellenecek?', owner: F, accountable: M, approver: P, answerType: AnswerType.TEXT, evidence: 'Satın alma prosedürü', impact: 'Eşik atlatma riski', due: '2026-12-31', source: src('Onay servisi', 'detectSplitPurchase kuralı') }),
  q({ id: 'q_ap_3', category: 'APPROVALS', question: 'Vekâlet devri (izin/yokluk) kim tarafından, hangi limitle verilir?', owner: M, accountable: M, approver: P, answerType: AnswerType.TEXT, evidence: 'Vekâlet kaydı', impact: 'Kesintisiz onay akışı', due: '2026-12-31', source: src('Onay politikası', 'DELEGATIONS') }),
  q({ id: 'q_ap_4', category: 'APPROVALS', question: 'Acil harcama yolu suistimale karşı nasıl korunuyor?', owner: M, accountable: M, approver: P, answerType: AnswerType.TEXT, evidence: '48 saatlik geriye dönük kanıt kaydı', impact: 'Kontrol boşluğu', due: '2026-12-31', source: src('Onay politikası', 'emergencyPath') }),

  // ---- SECURITY / DATA
  q({ id: 'q_sd_1', category: 'SECURITY_DATA', question: 'Kişisel veri (KVKK) envanteri ve saklama süreleri tanımlandı mı?', owner: M, accountable: M, approver: E, answerType: AnswerType.DOCUMENT, evidence: 'Veri envanteri + VERBİS kaydı', impact: 'Yasal uyum ve itibar riski', due: '2027-01-31', source: src('Güvenlik/veri', 'kaynakta yok — karar gereksinimi'), legal: true }),
  q({ id: 'q_sd_2', category: 'SECURITY_DATA', question: 'Bu panel gerçek sunucu yetkilendirmesi (RBAC) olmadan ne kadar süre kullanılacak?', owner: M, accountable: M, approver: P, answerType: AnswerType.DATE, evidence: 'Backend yetkilendirme yol haritası', impact: 'Onay/denetim kayıtlarının hukuki değeri', due: '2026-12-31', source: src('Ürün mimarisi', 'frontend kontrol düzlemi uyarısı') }),
  q({ id: 'q_sd_3', category: 'SECURITY_DATA', question: 'Değiştirilemez (immutable) denetim kaydı nasıl sağlanacak?', owner: M, accountable: M, approver: P, answerType: AnswerType.TEXT, evidence: 'Denetim mimarisi tasarımı', impact: 'Onay kaydının kanıt değeri', due: '2027-03-31', source: src('Ürün mimarisi', 'append-only simülasyon') }),

  // ---- EXECUTIVE BENEFITS
  q({ id: 'q_eb_1', category: 'EXECUTIVE_BENEFITS', question: 'Yönetici yan hakları hangi gelir eşiklerinde devreye girecek?', owner: M, accountable: P, approver: P, answerType: AnswerType.DECISION, evidence: 'Yan hak eşik tablosu', impact: 'Maliyet ve motivasyon', due: '2027-01-31', source: YANHAK('ROADMAP unlocks gate değerleri'), legal: true }),
  q({ id: 'q_eb_2', category: 'EXECUTIVE_BENEFITS', question: 'CPO araç tahsisi ve yan hak kalemleri OPEX’te doğru sınıflandırıldı mı?', owner: F, accountable: M, approver: F, answerType: AnswerType.YES_NO, evidence: 'OPEX kalem eşlemesi', impact: 'Gider sınıflandırması', due: '2026-12-31', source: MODEL('OPEX → CPO ARAÇ GİDERLERİ / CPO EK YAN HAKLAR') }),

  // ---- FOUNDER-MANAGER TERMS
  q({ id: 'q_ft_role', category: 'FOUNDER_MANAGER_TERMS', question: 'Unvan ve statü tüm kurumsal belgelerde nasıl yer alacak?', owner: M, accountable: P, approver: P, answerType: AnswerType.DOCUMENT, evidence: 'Esas sözleşme + imza sirküleri', impact: 'Temsil yetkisi', due: '2026-07-31', source: YANHAK('r_unvan'), legal: true }),
  q({ id: 'q_ft_equity', category: 'FOUNDER_MANAGER_TERMS', question: 'Fully-diluted pay oranı ve TopCo’da mı verileceği netleşti mi?', owner: M, accountable: P, approver: P, answerType: AnswerType.NUMBER, evidence: 'SHA + pay defteri', impact: 'Kurucu getirisinin tamamı', due: '2026-07-31', source: YANHAK('r_hisse'), legal: true }),
  q({ id: 'q_ft_vesting', category: 'FOUNDER_MANAGER_TERMS', question: 'Vesting, cliff ve hızlandırma (double-trigger) şartları ne olacak?', owner: M, accountable: P, approver: P, answerType: AnswerType.TEXT, evidence: 'Vesting sözleşmesi', impact: 'Hisse hak edişi', due: '2026-07-31', source: YANHAK('CATEGORIES.hisse'), legal: true }),
  q({ id: 'q_ft_budget24', category: 'FOUNDER_MANAGER_TERMS', question: '24 aylık bağlayıcı bütçe taahhüdü yazılı mı?', owner: P, accountable: P, approver: P, answerType: AnswerType.DOCUMENT, evidence: 'Bütçe taahhüt belgesi + dilim takvimi', impact: 'Plan uygulanabilirliği', due: '2026-07-31', source: YANHAK('r_yatirim'), legal: true }),
  q({ id: 'q_ft_authority', category: 'FOUNDER_MANAGER_TERMS', question: 'Tek imza tavanı ve reserved matters listesi mutabık mı?', owner: M, accountable: J, approver: P, answerType: AnswerType.TEXT, evidence: 'SHA + esas sözleşme', impact: 'İcra hızı ve kontrol', due: '2026-08-31', source: YANHAK('CATEGORIES.yetki'), legal: true }),
  q({ id: 'q_ft_termination', category: 'FOUNDER_MANAGER_TERMS', question: 'Sebepsiz fesih tazminatı ve good/bad leaver tanımı ne olacak?', owner: M, accountable: P, approver: P, answerType: AnswerType.TEXT, evidence: 'CEO hizmet sözleşmesi', impact: 'Çıkış koruması', due: '2026-08-31', source: YANHAK('r_koruma'), legal: true }),
  q({ id: 'q_ft_pay', category: 'FOUNDER_MANAGER_TERMS', question: 'Ücret ve otomatik güncelleme formülü nasıl yazılacak?', owner: M, accountable: P, approver: P, answerType: AnswerType.AMOUNT, evidence: 'İş sözleşmesi ücret maddesi', impact: 'Nakit maliyet', due: '2026-08-31', source: YANHAK('r_ucret'), legal: true }),
  q({ id: 'q_ft_bonus', category: 'FOUNDER_MANAGER_TERMS', question: 'Bonus formülü ve kâr payı oranı hangi KPI’lara bağlanacak?', owner: M, accountable: P, approver: P, answerType: AnswerType.TEXT, evidence: 'Performans eki', impact: 'Teşvik uyumu', due: '2027-01-31', source: YANHAK('r_bonus'), legal: true }),
  q({ id: 'q_ft_housing', category: 'FOUNDER_MANAGER_TERMS', question: 'Konut ödeneği tavanı ve devreye girme koşulu nedir?', owner: M, accountable: P, approver: P, answerType: AnswerType.AMOUNT, evidence: 'Yan hak eki', impact: 'OPEX ve vergi', due: '2027-01-31', source: YANHAK('r_konut'), legal: true }),
  q({ id: 'q_ft_vehicle', category: 'FOUNDER_MANAGER_TERMS', question: 'Makam aracı segmenti ve masraf kapsamı nedir?', owner: M, accountable: P, approver: P, answerType: AnswerType.TEXT, evidence: 'Yan hak eki', impact: 'OPEX', due: '2026-08-31', source: YANHAK('r_arac'), legal: true }),
  q({ id: 'q_ft_health', category: 'FOUNDER_MANAGER_TERMS', question: 'Özel sağlık kapsamı (eş/çocuk) ne zaman devreye girecek?', owner: M, accountable: P, approver: P, answerType: AnswerType.DATE, evidence: 'Poliçe', impact: 'Yan hak maliyeti', due: '2027-01-31', source: YANHAK('r_saglik'), legal: true }),
  q({ id: 'q_ft_leave', category: 'FOUNDER_MANAGER_TERMS', question: 'İzin günü ve kesintisiz erişilemezlik hakkı yazılı mı?', owner: M, accountable: P, approver: P, answerType: AnswerType.NUMBER, evidence: 'İş sözleşmesi', impact: 'Sürdürülebilirlik', due: '2027-01-31', source: YANHAK('r_izin'), legal: true }),
  q({ id: 'q_ft_dando', category: 'FOUNDER_MANAGER_TERMS', question: 'D&O poliçesi ne zaman yürürlüğe girecek?', owner: M, accountable: P, approver: P, answerType: AnswerType.DATE, evidence: 'D&O poliçesi', impact: 'Kişisel sorumluluk riski', due: '2026-08-31', source: YANHAK('r_dando'), legal: true }),
  q({ id: 'q_ft_guarantee', category: 'FOUNDER_MANAGER_TERMS', question: 'Şahsi kefalet istenmeyeceği yazılı olarak teyit edildi mi?', owner: M, accountable: P, approver: P, answerType: AnswerType.YES_NO, evidence: 'SHA / kredi sözleşmesi maddesi', impact: 'KIRMIZI ÇİZGİ — kişisel mal varlığı riski', due: '2026-07-31', source: YANHAK('CHECKLISTS.redlines'), legal: true }),
  q({ id: 'q_ft_noncompete', category: 'FOUNDER_MANAGER_TERMS', question: 'Rekabet yasağı süresi ve karşılığı ne olacak?', owner: M, accountable: P, approver: E, answerType: AnswerType.TEXT, evidence: 'İş sözleşmesi rekabet maddesi', impact: 'Ayrılık sonrası kısıt', due: '2026-08-31', source: YANHAK('r_rekabet'), legal: true }),
  q({ id: 'q_ft_exitbonus', category: 'FOUNDER_MANAGER_TERMS', question: 'Exit bonusu formülü sözleşmeye ne zaman eklenecek?', owner: M, accountable: P, approver: P, answerType: AnswerType.TEXT, evidence: 'SHA exit maddesi', impact: 'Asıl getiri kalemi', due: '2029-12-31', source: YANHAK('r_exit'), legal: true }),
];

export function questionsByCategory(c: QuestionCategory): EnterpriseQuestion[] {
  return ENTERPRISE_QUESTIONS.filter((x) => x.category === c);
}
