import { GATES, GATE_CRITERIA, GATE_DELIVERABLES } from './gates';
import { CriterionStatus } from '../domain/governance';
import {
  Maturity,
  ReadinessStatus,
  type CompanyFormationReadiness,
  type EnterpriseCriterion,
  type EnterpriseGate,
  type GateBlockingRule,
} from '../domain/enterprise';
import { LABELS } from '../domain/enums';

/**
 * Mevcut G0–G12 kapılarını BOZMADAN kurumsal alanlarla genişletir.
 * `GATES` aynen korunur (eski testler ve eski tipler etkilenmez); burada üretilen
 * `ENTERPRISE_GATES` aynı 13 kapının kurumsal görünümüdür.
 */

interface GateExtension {
  code: string;
  ownerName: string;
  approverName: string;
  dueDate: string;
  maturity: Maturity;
  formationRequired: boolean;
  formationNote: string;
  formationItems: Array<{ title: string; status: ReadinessStatus; evidenceRef?: string | null; owner?: string; note?: string }>;
  entrance: string[];
  exit: string[];
  blocking: Array<{ rule: string; blocks: boolean; rationale: string }>;
  evidenceSummary: string;
}

const OPEN = ReadinessStatus.UNREADY;

const EXT: GateExtension[] = [
  {
    code: 'G0',
    ownerName: 'Patron / Yatırımcı',
    approverName: 'Ortak Karar',
    dueDate: '2026-07-31',
    maturity: Maturity.M1,
    formationRequired: true,
    formationNote:
      'Şirket kuruluşu bu kapıda AÇIKÇA zorunludur: kurucu yapısı ve pay dağılımı netleşmeden ' +
      'tüzel kişilik kurulamaz.',
    formationItems: [
      { title: 'Kurucu/ortak yapısı ve pay oranları yazılı', status: OPEN, owner: 'Patron / Yatırımcı' },
      { title: 'Şirket türü kararı (A.Ş. / Ltd.) — mali müşavir görüşü', status: OPEN, owner: 'Dış Uzman', note: 'Hukuki gerçek değil, karar gereksinimidir.' },
      { title: 'Esas sözleşme taslağı (reserved matters dahil)', status: OPEN, owner: 'Dış Uzman' },
      { title: 'Pay Sahipleri Sözleşmesi (SHA) taslağı', status: OPEN, owner: 'Dış Uzman' },
      { title: 'Sermaye taahhüdü ve ödeme takvimi', status: OPEN, owner: 'Patron / Yatırımcı' },
      { title: 'Vesting / ayrılma ilkeleri mutabakatı', status: OPEN, owner: 'Ortak Karar' },
    ],
    entrance: ['Taraflar tanımlı', 'İlk toplantı yapıldı'],
    exit: ['Kurucu mutabakatı yazılı ve imzalı', 'Kuruluş hazırlık maddeleri kapalı'],
    blocking: [
      { rule: 'Kurucu mutabakatı yazılı değilse hiçbir kapı geçilemez.', blocks: true, rationale: 'Sahiplik belirsizken tüm sonraki kararlar geri alınamaz risk taşır.' },
      { rule: 'Şirket kuruluş hazırlığı UNREADY iken G1 açılamaz.', blocks: true, rationale: 'Tüzel kişilik olmadan taahhüt verilemez.' },
    ],
    evidenceSummary: 'Kanıt yok — kurucu mutabakat belgesi ve pay defteri gereklidir.',
  },
  {
    code: 'G1',
    ownerName: 'Yönetici',
    approverName: 'Patron / Yatırımcı',
    dueDate: '2026-08-20',
    maturity: Maturity.M1,
    formationRequired: true,
    formationNote: 'Kırmızı çizgiler kuruluş belgelerine (esas sözleşme / SHA) yazılmalıdır.',
    formationItems: [
      { title: 'Kırmızı çizgiler esas sözleşme/SHA metnine işlendi', status: OPEN, owner: 'Dış Uzman' },
      { title: 'Kayıt dışı ödeme yasağı yazılı politika', status: OPEN, owner: 'Yönetici' },
    ],
    entrance: ['G0 geçildi', 'Değer tartışması yapıldı'],
    exit: ['Kırmızı çizgiler yazılı ve onaylı', 'Değerler yayımlandı'],
    blocking: [
      { rule: 'Uyum ihlali (PROHIBITED) maddesi açıkken kapı geçilemez.', blocks: true, rationale: 'Kayıt dışı ödeme bir optimizasyon değil, ihlaldir.' },
    ],
    evidenceSummary: 'Kanıt yok — onaylı kırmızı çizgiler belgesi gereklidir.',
  },
  {
    code: 'G2',
    ownerName: 'Yönetici',
    approverName: 'Ortak Karar',
    dueDate: '2026-09-15',
    maturity: Maturity.M0,
    formationRequired: false,
    formationNote: 'Kuruluş için doğrudan gerekli değil; düzenleyici çerçeve kuruluş kararını etkiler.',
    formationItems: [
      { title: 'Düzenleyici çerçeve (emlak/ilan mevzuatı) taraması', status: OPEN, owner: 'Dış Uzman' },
    ],
    entrance: ['G1 geçildi'],
    exit: ['Sistem haritası çıkarıldı', 'Kritik bağımlılıklar listelendi'],
    blocking: [
      { rule: 'Kritik dış bağımlılık sahipsizse kapı geçilemez.', blocks: true, rationale: 'Sahipsiz bağımlılık operasyonel tek nokta arızasıdır.' },
    ],
    evidenceSummary: 'Kanıt yok — paydaş ve bağımlılık haritası gereklidir.',
  },
  {
    code: 'G3',
    ownerName: 'Yönetici',
    approverName: 'Ortak Karar',
    dueDate: '2026-10-15',
    maturity: Maturity.M0,
    formationRequired: false,
    formationNote: 'Kuruluş için gerekli değil.',
    formationItems: [],
    entrance: ['G2 geçildi', 'Segment hipotezi yazılı'],
    exit: ['Yeterli gerçek görüşme (davranış kanıtı) toplandı', 'Problem netleşti'],
    blocking: [
      { rule: 'Beyan (anket) davranış kanıtı yerine geçemez.', blocks: true, rationale: 'JTBD kanıtı davranışsal olmalıdır.' },
    ],
    evidenceSummary: 'Kanıt yok — görüşme kayıtları (BEHAVIORAL_EVIDENCE) gereklidir.',
  },
  {
    code: 'G4',
    ownerName: 'Yönetici',
    approverName: 'Ortak Karar',
    dueDate: '2026-11-10',
    maturity: Maturity.M0,
    formationRequired: false,
    formationNote: 'Kuruluş için gerekli değil.',
    formationItems: [],
    entrance: ['G3 geçildi'],
    exit: ['Tez kanıtla desteklendi', 'Öldürücü varsayımlar listelendi'],
    blocking: [
      { rule: 'TAM/SAM/SOM tahmini kanıt sayılamaz.', blocks: true, rationale: 'Model çıktısı dış veriyle doğrulanmalıdır.' },
    ],
    evidenceSummary:
      'Kısmi — TAM_SAM_SOM sayfası model çıktısı sağlar; bağımsız doğrulama yoktur.',
  },
  {
    code: 'G5',
    ownerName: 'Yönetici',
    approverName: 'Ortak Karar',
    dueDate: '2026-12-05',
    maturity: Maturity.M0,
    formationRequired: false,
    formationNote: 'Kuruluş için gerekli değil.',
    formationItems: [],
    entrance: ['G4 geçildi'],
    exit: ['Değer önerisi tanımlı', 'Hedef segmentle eşleşti'],
    blocking: [
      { rule: 'Değer önerisi hedef segmentle eşleşmiyorsa kapı geçilemez.', blocks: true, rationale: 'Eşleşmeyen değer önerisi GTM bütçesini yakar.' },
    ],
    evidenceSummary: 'Kanıt yok — değer önerisi testi gereklidir.',
  },
  {
    code: 'G6',
    ownerName: 'Yönetici',
    approverName: 'Ortak Karar',
    dueDate: '2027-01-10',
    maturity: Maturity.M0,
    formationRequired: true,
    formationNote:
      'Fizibilite kuruluş kararını doğrudan etkiler: sermaye yeterliliği ve nakit runway ' +
      'kuruluş öncesi teyit edilmelidir.',
    formationItems: [
      { title: 'Sermaye yeterliliği teyidi (40 M₺ model parametresi)', status: OPEN, owner: 'Patron / Yatırımcı', note: 'Model parametresi; fiilî ödeme kanıtı yok.' },
      { title: 'Runway hesabı doğrulanabilir nakit tablosuna dayanıyor', status: ReadinessStatus.BLOCKED, owner: 'Yönetici', note: 'Kaynak nakit satırları #REF! ile bozuk.' },
    ],
    entrance: ['G5 geçildi'],
    exit: ['Öldürücü riskler değerlendirildi', 'Fizibilite kanıtla olumlu'],
    blocking: [
      { rule: 'Nakit/runway doğrulanamıyorsa fizibilite olumlu sayılamaz.', blocks: true, rationale: 'Kaynak nakit akışı kırık; proxy ile fizibilite onaylanamaz.' },
    ],
    evidenceSummary:
      'Bloke — NAKİT AKIŞI sayfasında 78 ayın 77’si #REF!/#VALUE!; yalnızca proxy mevcut.',
  },
  {
    code: 'G7',
    ownerName: 'Yönetici',
    approverName: 'Patron / Yatırımcı',
    dueDate: '2027-02-10',
    maturity: Maturity.M2,
    formationRequired: true,
    formationNote:
      'Yetki matrisi ve imza limitleri kuruluş belgelerine (imza sirküleri) yansımalıdır.',
    formationItems: [
      { title: 'İmza sirküleri ve tek imza tavanı', status: OPEN, owner: 'Patron / Yatırımcı' },
      { title: 'Reserved matters listesi esas sözleşmede', status: OPEN, owner: 'Dış Uzman' },
      { title: 'Harcama eşikleri (<50k / 50k–250k / >250k ₺) yazılı politika', status: ReadinessStatus.PARTIAL, evidenceRef: '_strategic.json#authority.decisionTable', owner: 'Ortak Karar', note: 'Kanonik karar mevcut; sunucu tarafı uygulaması yok.' },
    ],
    entrance: ['G6 geçildi', 'Yetki tartışması yapıldı'],
    exit: ['Yetki matrisi onaylı', 'Eskalasyon kuralları yazılı'],
    blocking: [
      { rule: 'Sorumluluk-yetki asimetrisi (sorumluluk yönetici, yetki patron) açıkken kapı geçilemez.', blocks: true, rationale: '_strategic.json → authority.redFlag.' },
      { rule: 'Görevler ayrılığı (talep/onay/ödeme) tanımlı değilse kapı geçilemez.', blocks: true, rationale: 'Segregation of duties olmadan onay kontrolü anlamsızdır.' },
    ],
    evidenceSummary:
      'Kısmi — kanonik yetki tablosu mevcut (_strategic.json); imzalı belge kanıtı yok.',
  },
  {
    code: 'G8',
    ownerName: 'Yönetici',
    approverName: 'Patron / Yatırımcı',
    dueDate: '2027-03-05',
    maturity: Maturity.M1,
    formationRequired: true,
    formationNote: 'Marka/alan adı/yazılım mülkiyeti kuruluşta tüzel kişiliğe devredilmelidir.',
    formationItems: [
      { title: 'Marka ve alan adı tüzel kişilik adına', status: OPEN, owner: 'Dış Uzman' },
      { title: 'Fikri mülkiyet devri (önceki varlıklar hariç tutularak)', status: OPEN, owner: 'Dış Uzman', note: 'Sınırsız IP devri kırmızı çizgidir.' },
    ],
    entrance: ['G7 geçildi'],
    exit: ['V/M/D onaylı', 'Kırmızı çizgilerle tutarlı'],
    blocking: [
      { rule: 'Vizyon/misyon kırmızı çizgilerle çelişiyorsa kapı geçilemez.', blocks: true, rationale: 'Kimlik ile sınırlar tutarsızsa kültür çöker.' },
    ],
    evidenceSummary: 'Kısmi — vizyon/misyon _strategic.json’da kayıtlı; onay kaydı yok.',
  },
  {
    code: 'G9',
    ownerName: 'Yönetici',
    approverName: 'Patron / Yatırımcı',
    dueDate: '2027-04-05',
    maturity: Maturity.M0,
    formationRequired: false,
    formationNote: 'Kuruluş için gerekli değil.',
    formationItems: [],
    entrance: ['G8 geçildi', 'Çerçeve zinciri 1–4. aşama tamamlandı'],
    exit: ['Tercihler kanıtla desteklendi', 'Kapsam dışı net'],
    blocking: [
      { rule: 'Çerçeve seçeneği kanıtsız ARSAM stratejisi olarak iddia edilemez.', blocks: true, rationale: '60 çerçeve katalog değil, kanıt kapılı zincirdir.' },
    ],
    evidenceSummary: 'Kanıt yok — pazar yapısı ve konumlanma testleri gereklidir.',
  },
  {
    code: 'G10',
    ownerName: 'Yönetici',
    approverName: 'Ortak Karar',
    dueDate: '2027-05-10',
    maturity: Maturity.M1,
    formationRequired: false,
    formationNote: 'Kuruluş için gerekli değil; birim ekonomisi finansman kararını etkiler.',
    formationItems: [],
    entrance: ['G9 geçildi'],
    exit: ['Birim ekonomisi kanıtlı', 'Operating model tanımlı'],
    blocking: [
      { rule: 'Birim ekonomisi (LTV/CAC) girdisi yokken iş modeli onaylanamaz.', blocks: true, rationale: 'Kaynak modelde LTV/CAC hesabı bulunmamaktadır.' },
    ],
    evidenceSummary:
      'Kısmi — GELİR SENARYOSU ve OPEX sayfaları girdi sağlar; LTV/CAC hesabı yoktur.',
  },
  {
    code: 'G11',
    ownerName: 'Yönetici',
    approverName: 'Ortak Karar',
    dueDate: '2027-06-05',
    maturity: Maturity.M1,
    formationRequired: false,
    formationNote: 'Kuruluş için gerekli değil; işveren yükümlülükleri tüzel kişiliğe bağlıdır.',
    formationItems: [],
    entrance: ['G10 geçildi'],
    exit: ['Kültür ilkeleri yayımlandı', 'İletişim ritmi kuruldu'],
    blocking: [
      { rule: 'Çalışan hakları/uyum maddeleri açıkken kapı geçilemez.', blocks: true, rationale: 'Bordro/tatil/izin uyumu pazarlık konusu değildir.' },
    ],
    evidenceSummary: 'Kanıt yok — yayımlanmış kültür ve iletişim belgesi gereklidir.',
  },
  {
    code: 'G12',
    ownerName: 'Yönetici',
    approverName: 'Patron / Yatırımcı',
    dueDate: '2027-07-10',
    maturity: Maturity.M1,
    formationRequired: false,
    formationNote: 'Kuruluş için gerekli değil; bütçe onayı patron yetkisindedir.',
    formationItems: [],
    entrance: ['G11 geçildi', 'Finans modülleri girdi hazır'],
    exit: ['Bütçe onaylı', 'Ölçülebilir hedefler (SMART) tanımlı'],
    blocking: [
      { rule: 'Üç tablo (K/Z, nakit, bilanço) hazır değilken bütçe onaylanamaz.', blocks: true, rationale: 'Bilanço ve işletme sermayesi modüllerinin kanonik kaynağı yoktur.' },
      { rule: 'Baseline/kaynağı olmayan SMART hedef onaylanamaz.', blocks: true, rationale: 'Ölçülemeyen hedef bütçe gerekçesi olamaz.' },
    ],
    evidenceSummary:
      'Bloke — bilanço/işletme sermayesi/bütçe-gerçekleşen modüllerinin kaynağı yok.',
  },
];

function buildCriteria(gateId: string, kind: 'in' | 'out', titles: string[]): EnterpriseCriterion[] {
  return titles.map((t, i) => ({
    id: `${kind}_${gateId}_${i}`,
    gateId,
    title: t,
    required: true,
    status: CriterionStatus.OPEN,
    evidenceId: null,
    notes: null,
  }));
}

function formationOf(x: GateExtension): CompanyFormationReadiness {
  const items = x.formationItems.map((i) => ({
    title: i.title,
    status: i.status,
    evidenceRef: i.evidenceRef ?? null,
    owner: i.owner ?? 'Yönetici',
    note: i.note ?? null,
  }));
  let status: ReadinessStatus;
  if (!x.formationRequired) {
    status = items.length === 0 ? ReadinessStatus.READY : ReadinessStatus.PARTIAL;
  } else if (items.some((i) => i.status === ReadinessStatus.BLOCKED)) {
    status = ReadinessStatus.BLOCKED;
  } else if (items.every((i) => i.status === ReadinessStatus.READY) && items.length > 0) {
    status = ReadinessStatus.READY;
  } else if (items.some((i) => i.status !== ReadinessStatus.UNREADY)) {
    status = ReadinessStatus.PARTIAL;
  } else {
    status = ReadinessStatus.UNREADY;
  }
  return { required: x.formationRequired, status, items, note: x.formationNote };
}

export const ENTERPRISE_GATES: EnterpriseGate[] = GATES.map((g) => {
  const x = EXT.find((e) => e.code === g.code);
  if (!x) throw new Error(`Kurumsal kapı uzantısı eksik: ${g.code}`);
  const blockingRules: GateBlockingRule[] = x.blocking.map((b, i) => ({
    id: `br_${g.id}_${i}`,
    rule: b.rule,
    blocks: b.blocks,
    rationale: b.rationale,
  }));
  return {
    ...g,
    reviewDate: g.reviewDate ?? x.dueDate,
    companyFormationReadiness: formationOf(x),
    entranceCriteria: buildCriteria(g.id, 'in', x.entrance),
    exitCriteria: [
      ...buildCriteria(g.id, 'out', x.exit),
      ...GATE_CRITERIA.filter((c) => c.gateId === g.id).map((c) => ({
        id: `out_src_${c.id}`,
        gateId: g.id,
        title: c.title,
        required: c.required,
        status: c.status,
        evidenceId: c.evidenceId,
        notes: c.notes,
      })),
    ],
    dependencies: g.prerequisiteGateIds,
    maturity: x.maturity,
    blockingRules,
    ownerName: x.ownerName,
    approverName: x.approverName,
    dueDate: x.dueDate,
    evidenceSummary: x.evidenceSummary,
    deliverableSummary: GATE_DELIVERABLES.filter((d) => d.gateId === g.id).map((d) => d.title),
  };
});

export function enterpriseGateByCode(code: string): EnterpriseGate | undefined {
  return ENTERPRISE_GATES.find((g) => g.code === code);
}

export const GATE_ROLE_LABEL = LABELS.role;
