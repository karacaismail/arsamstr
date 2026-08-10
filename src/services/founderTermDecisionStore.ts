import { useSyncExternalStore } from 'react';
import { LocalStorageRepository } from '../repositories/repository';
import { FOUNDER_TERMS } from '../data/founderTerms';
import {
  ExpertOpinionStatus,
  FOUNDER_TERM_BY_ID,
  OfferParty,
  RED_LINE_STATE_LABELS,
  RedLineState,
  founderNegotiationCounts,
  founderNegotiationViolations,
  founderTermDecisionArraySchema,
  founderTermDecisionInputOf,
  founderTermDecisionRecordSchema,
  mergeFounderTermDecision,
  seedFounderTermDecisions,
  type EffectiveFounderTerm,
  type FounderExpertOpinion,
  type FounderOfferRound,
  type FounderTermDecisionInput,
  type FounderTermDecisionRecord,
} from '../schemas/founderTermDecision';
import { RecordProvenance } from '../domain/record';
import { TERM_STATUS_LABELS, TermDecisionStatus } from '../domain/founder';
import {
  assertRuntimeWritable,
  isRuntimeWritable,
  registerRepositoryReadiness,
} from './runtimeReadiness';
// Diğer kalıcı katmanlar, AŞAĞIDAKİ depo constructor'ı tohum izni sormadan ÖNCE
// küresel hazırlığa bağlanmış olmalıdır. Aksi hâlde okunamayan komşu veri varken
// kurucu şart karar tohumu yazılır: panel dolu görünür, engel görünmez olur.
// Bağımlılık yan etkili import ile AÇIKÇA kurulur (W4/W5 overlay'leriyle aynı
// sözleşme) ve bu modüle hangi giriş noktasından ulaşıldığına bağlı kalmaz.
import './assumptionStore';
import './frameworkDecisionStore';
import './enterpriseGateDecisionStore';

/**
 * KURUCU–YÖNETİCİ ŞART MÜZAKERE VE KARARLARININ kanonik sahibi.
 *
 * Projeksiyon yönü tek yönlüdür:
 *   data/founderTerms müzakere alanları (YALNIZ ilk tohum)
 *     → arsam.founderTermDecisions.v1 → bu depo
 *     → effective şart listesi → Kurucu–Yönetici Şartları ekranı + KPI/tablo/detay
 *       + model kontrolleri.
 *
 * Katalog içeriği bu depoya girmez; `effectiveFounderTerms()` katalogla overlay'i
 * OKUMA anında birleştirir. Statik `FOUNDER_TERMS`'i doğrudan okuyan bir ekran,
 * kullanıcının müzakere kaydını sonsuza dek görmezdi — W6'nın kapattığı boşluk budur.
 *
 * yanhak referans uygulaması bozuk yükü sessizce varsayılana düşürür
 * (`catch { return defaultState(); }`). O izinli davranış BURAYA TAŞINMAZ: bozuk
 * yük fail-closed'dır, ham bayt korunur ve yazma programatik olarak reddedilir.
 *
 * DÜRÜSTLÜK SINIRI: bu bir FRONTEND müzakere izlenebilirliğidir. Sunucu tarafı
 * işlem, RBAC, çok kullanıcılı eşzamanlılık, kriptografik kanıt, hukuki geçerlilik
 * ve değiştirilemez denetim kaydı YOKTUR. Kanıt referansı ve uzman kimliği
 * kullanıcı girdisidir; dış sistemde doğrulanmış sayılmaz.
 */

export const FOUNDER_TERM_DECISIONS_KEY = 'arsam.founderTermDecisions.v1';

/** Türkçe, ALAN BAZLI doğrulama hatası — arayüz bunu olduğu gibi listeler. */
export class FounderTermDecisionValidationError extends Error {
  readonly name = 'FounderTermDecisionValidationError';
  readonly issues: string[];

  constructor(issues: string[]) {
    super(issues.join(' | '));
    this.issues = issues;
  }
}

const trimmed = (v: string | null): string | null => {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
};

const blank = (v: string | null): boolean => (v ?? '').trim() === '';

/** Boş/whitespace kanıt referansları düşürülür; sıra ve tekrarsızlık korunur. */
function cleanRefs(refs: string[]): string[] {
  const out: string[] = [];
  for (const r of refs) {
    const t = (r ?? '').trim();
    if (t === '' || out.includes(t)) continue;
    out.push(t);
  }
  return out;
}

function cleanOpinion(o: FounderExpertOpinion): FounderExpertOpinion {
  return {
    status: o.status,
    reviewer: trimmed(o.reviewer),
    evidenceRef: trimmed(o.evidenceRef),
    note: trimmed(o.note),
  };
}

const opinionComplete = (o: FounderExpertOpinion): boolean =>
  o.status === ExpertOpinionStatus.RECEIVED && !blank(o.reviewer) && !blank(o.evidenceRef);

// ---------------------------------------------------------------------------
// Yaşam döngüsü grafiği
// ---------------------------------------------------------------------------

/**
 * İZİN VERİLEN durum geçişleri. Aynı duruma dönüş (veri güncellemesi) her zaman
 * meşrudur ve listede yer almaz; listelenmemiş her SIÇRAMA fail-closed'dır.
 *
 * `REJECTED → PROPOSED` ve `AGREED → NEGOTIATING` yeniden açmadır ve GEREKÇE ister:
 * kapanmış bir kararı sessizce geri almak, kararın hiç verilmemiş gibi görünmesine
 * yol açardı.
 */
const LEGAL_TRANSITIONS: Record<TermDecisionStatus, TermDecisionStatus[]> = {
  OPEN_QUESTION: [TermDecisionStatus.PROPOSED],
  PROPOSED: [TermDecisionStatus.NEGOTIATING, TermDecisionStatus.REJECTED],
  NEGOTIATING: [TermDecisionStatus.AGREED, TermDecisionStatus.REJECTED],
  REJECTED: [TermDecisionStatus.PROPOSED],
  AGREED: [TermDecisionStatus.NEGOTIATING],
};

/** Yeniden açma sayılan geçişler — gerekçesiz yapılamaz. */
const REOPEN_TRANSITIONS: Array<[TermDecisionStatus, TermDecisionStatus]> = [
  [TermDecisionStatus.REJECTED, TermDecisionStatus.PROPOSED],
  [TermDecisionStatus.AGREED, TermDecisionStatus.NEGOTIATING],
];

const isReopen = (from: TermDecisionStatus, to: TermDecisionStatus): boolean =>
  REOPEN_TRANSITIONS.some(([f, t]) => f === from && t === to);

// ---------------------------------------------------------------------------
// Doğrulama
// ---------------------------------------------------------------------------

/**
 * Müzakere ve karar yaşam döngüsünün İŞ KURALLARI. Tümü tek geçişte toplanır ki
 * kullanıcı bütün alan hatalarını aynı anda görsün; ilk ihlalde durmak formu deneme
 * yanılmaya zorlardı. Hiçbir kural sessizce "düzeltilmez".
 *
 * Doğrulama TEK bir bayt yazılmadan ÖNCE tamamlanır: reddedilen mutasyon ne kalıcı
 * katmanda ne de bellek içi anlık görüntüde kısmi iz bırakır.
 */
function validateDecision(
  input: FounderTermDecisionInput,
  current: EffectiveFounderTerm | undefined,
  existing: FounderTermDecisionRecord | undefined,
): FounderTermDecisionRecord {
  const term = FOUNDER_TERM_BY_ID.get(input.termId);
  if (!term || !current) {
    // Bağ anahtarı bilinmeden hiçbir alt kural anlamlı değildir: erken ve tek hata.
    throw new FounderTermDecisionValidationError([
      `Şart maddesi: kanonik katalogda bulunamadı: ${input.termId || '(boş)'}`,
    ]);
  }

  const issues: string[] = [];

  if (!Object.values(TermDecisionStatus).includes(input.decisionStatus)) {
    issues.push(`Karar durumu: geçersiz durum: ${String(input.decisionStatus)}`);
  }
  if (!Object.values(RedLineState).includes(input.redLineState)) {
    issues.push(`Kırmızı çizgi durumu: geçersiz durum: ${String(input.redLineState)}`);
  }
  for (const [label, o] of [
    ['Hukuk görüşü', input.legalOpinion],
    ['Mali görüş', input.financialOpinion],
  ] as Array<[string, FounderExpertOpinion]>) {
    if (!Object.values(ExpertOpinionStatus).includes(o.status)) {
      issues.push(`${label} durumu: geçersiz durum: ${String(o.status)}`);
    }
  }
  if (input.newRound && !Object.values(OfferParty).includes(input.newRound.proposedBy)) {
    issues.push(
      `Yeni teklif turu: geçersiz öneren taraf: ${String(input.newRound.proposedBy)}`,
    );
  }
  // Geçersiz numaralandırma varken türetilecek kural sonuçları yanıltıcı olurdu.
  if (issues.length > 0) throw new FounderTermDecisionValidationError(issues);

  // ---- durum geçişi
  const from = current.decisionStatus;
  const to = input.decisionStatus;
  const sameStatus = from === to;
  const legal = sameStatus || LEGAL_TRANSITIONS[from].includes(to);
  if (!legal) {
    issues.push(
      `Karar durumu: geçersiz geçiş — "${TERM_STATUS_LABELS[from]}" durumundan ` +
        `"${TERM_STATUS_LABELS[to]}" durumuna doğrudan geçilemez. İzin verilen: ` +
        `${LEGAL_TRANSITIONS[from].map((s) => TERM_STATUS_LABELS[s]).join(', ') || '— (yok)'}.`,
    );
  }

  const reopenRationale = trimmed(input.reopenRationale);
  if (legal && !sameStatus && isReopen(from, to) && !reopenRationale) {
    issues.push(
      `Yeniden açma gerekçesi: "${TERM_STATUS_LABELS[from]}" durumundaki bir madde ` +
        'gerekçesiz yeniden açılamaz.',
    );
  }

  // ---- ret gerekçesi
  const rejectionRationale = trimmed(input.rejectionRationale);
  if (to === TermDecisionStatus.REJECTED && !rejectionRationale) {
    issues.push('Ret gerekçesi: bir madde gerekçesiz reddedilemez.');
  }

  const redLineRationale = trimmed(input.redLineRationale);
  const evidenceRefs = cleanRefs(input.evidenceRefs);
  const newRoundRefs = input.newRound ? cleanRefs(input.newRound.evidenceRefs) : [];

  /**
   * ---- teklif turu (EKLEME-YALNIZ)
   *
   * Turlar kırmızı çizgi denetiminden ÖNCE kurulur. Kapatma dayanağı kuralı ADAY
   * kaydın TÜM kalıcı kanıt kümesine bakmak zorundadır: genel kanıt referansları,
   * mevcut ekleme-yalnız tur kanıtları ve bu gönderimle eklenen yeni turun kanıtı.
   * Yalnız genel listeye bakılsaydı, dayanağını turda taşıyan meşru bir güncelleme
   * haksız yere reddedilirdi.
   */
  const rounds: FounderOfferRound[] = (existing?.offerRounds ?? current.offerRounds).map((r) => ({
    ...r,
    evidenceRefs: [...r.evidenceRefs],
  }));
  const stamp = new Date().toISOString();
  if (input.newRound) {
    const offer = (input.newRound.offer ?? '').trim();
    if (offer === '') {
      issues.push('Yeni teklif turu — teklif: teklif metni boş bırakılamaz.');
    } else {
      rounds.push({
        round: rounds.reduce((max, r) => Math.max(max, r.round), 0) + 1,
        offer,
        proposedBy: input.newRound.proposedBy,
        at: stamp,
        evidenceRefs: newRoundRefs,
        note: trimmed(input.newRound.note),
      });
    }
  }

  // ---- kırmızı çizgi: sessiz kaldırma yok, kapatma DAYANAĞI korunur
  const fromState = current.redLineState;
  const toState = input.redLineState;

  if (toState === RedLineState.NONE && fromState !== RedLineState.NONE) {
    issues.push(
      'Kırmızı çizgi durumu: aktif, ihlal edilmiş veya kapatılmış bir kırmızı çizgi ' +
        '"yok" durumuna geri alınamaz; kaldırma sessizce yapılamaz.',
    );
  }

  // Gerekçe KORUNUR: bir kez yazılmış kırmızı çizgi gerekçesi boşaltılamaz.
  const rationalePreservationViolated =
    !blank(current.redLineRationale) && !redLineRationale && toState !== RedLineState.NONE;
  if (rationalePreservationViolated) {
    issues.push(
      'Kırmızı çizgi gerekçesi: daha önce yazılmış gerekçe silinemez; ' +
        'değerlendirme kaydı korunur.',
    );
  }

  /**
   * KAPATMA DAYANAĞI HER YAZIMDA KORUNUR.
   *
   * Kural yalnızca ACTIVE/BREACHED → CLEARED GEÇİŞİNDE ölçülseydi, sonraki bir
   * "aynı durum" (CLEARED → CLEARED) veri güncellemesi kapatmayı ayakta tutan SON
   * kanıtı sessizce silebilirdi: rozet "kanıtla kapatıldı" demeye devam eder, o
   * iddiayı doğrulayan kanıt ise ortadan kalkardı. Bu yüzden denetim, hedef durumu
   * CLEARED olan HER aday kayda uygulanır — ilk kapatmaya da, sonraki her
   * güncellemeye de.
   *
   * KAPSAM DAR TUTULUR: yalnız kapatılmış kırmızı çizginin KENDİ dayanağı korunur.
   * Kanıt referansları genel olarak değiştirilemez YAPILMAZ; kırmızı çizgisi
   * olmayan ya da kapatılmamış maddelerde kanıt serbestçe düzenlenebilir ve
   * silinebilir. Kural küresel/değişken bir doğrulama durumu da tutmaz — kararı
   * yalnız ADAY kaydın kendi alanları verir.
   */
  if (toState === RedLineState.CLEARED) {
    if (!redLineRationale && !rationalePreservationViolated) {
      issues.push(
        'Kırmızı çizgi gerekçesi: kırmızı çizgiyi kapatmak için gerekçe zorunludur.',
      );
    }
    const persistentEvidence =
      evidenceRefs.length > 0 || rounds.some((r) => r.evidenceRefs.length > 0);
    if (!persistentEvidence) {
      issues.push(
        fromState === RedLineState.CLEARED
          ? 'Kırmızı çizgi kanıtı: kapatılmış kırmızı çizginin son kanıt referansı ' +
            'silinemez; kapatma gerekçesini destekleyen kanıt korunmak zorundadır.'
          : 'Kırmızı çizgi kanıtı: kırmızı çizgiyi kapatmak için en az bir kanıt referansı zorunludur.',
      );
    }
  }

  const requestedValue = (input.requestedValue ?? '').trim();
  const minimumValue = (input.minimumValue ?? '').trim();
  const currentOffer = (input.currentOffer ?? '').trim();
  const owner = (input.owner ?? '').trim();
  const approver = (input.approver ?? '').trim();
  const decisionRationale = trimmed(input.decisionRationale);
  const legalOpinion = cleanOpinion(input.legalOpinion);
  const financialOpinion = cleanOpinion(input.financialOpinion);

  // ---- MUTABAKAT KAPISI: hepsi birden sağlanmadıkça AGREED yazılmaz
  if (to === TermDecisionStatus.AGREED) {
    const last = rounds[rounds.length - 1];
    if (!last) {
      issues.push('Teklif turu: mutabakat için en az bir teklif turu zorunludur.');
    } else if (last.offer !== currentOffer) {
      issues.push(
        `Güncel teklif: mutabakat için güncel teklif son teklif turuyla aynı olmalıdır ` +
          `(son tur: "${last.offer}").`,
      );
    }
    if (requestedValue === '') {
      issues.push('Talep edilen pozisyon: mutabakat için boş bırakılamaz.');
    }
    if (minimumValue === '') {
      issues.push('Alt sınır: mutabakat için boş bırakılamaz.');
    }
    if (currentOffer === '') {
      issues.push('Güncel teklif: mutabakat için boş bırakılamaz.');
    }
    if (!input.minimumSatisfied) {
      issues.push(
        'Alt sınır teyidi: alt sınırın karşılandığı teyit edilmeden mutabakat kaydedilemez.',
      );
    }
    if (toState === RedLineState.ACTIVE || toState === RedLineState.BREACHED) {
      issues.push(
        `Kırmızı çizgi: "${RED_LINE_STATE_LABELS[toState]}" durumundayken mutabakat ` +
          'kaydedilemez; ihlal edilmiş bir kırmızı çizgi hiçbir koşulda mutabık sayılamaz.',
      );
    }
    if (evidenceRefs.length === 0 && rounds.every((r) => r.evidenceRefs.length === 0)) {
      issues.push('Kanıt referansı: mutabakat için en az bir kanıt referansı zorunludur.');
    }
    if (!opinionComplete(legalOpinion)) {
      issues.push(
        'Hukuk görüşü: mutabakat için görüş "Alındı" olmalı, uzman kimliği ve kanıt ' +
          'referansı girilmelidir.',
      );
    }
    if (!opinionComplete(financialOpinion)) {
      issues.push(
        'Mali görüş: mutabakat için görüş "Alındı" olmalı, uzman kimliği ve kanıt ' +
          'referansı girilmelidir.',
      );
    }
    if (owner === '') issues.push('Sahip: mutabakat için sahip zorunludur.');
    if (approver === '') issues.push('Onaylayan: mutabakat için onaylayan zorunludur.');
    if (!decisionRationale) {
      issues.push('Karar gerekçesi: mutabakat gerekçesiz kaydedilemez.');
    }
  }

  if (issues.length > 0) throw new FounderTermDecisionValidationError(issues);

  return {
    id: input.termId,
    requestedValue,
    minimumValue,
    currentOffer,
    minimumSatisfied: input.minimumSatisfied,
    offerRounds: rounds,
    redLineState: toState,
    redLineRationale,
    evidenceRefs,
    legalOpinion,
    financialOpinion,
    owner,
    approver,
    decisionStatus: to,
    rejectionRationale,
    decisionRationale,
    reopenRationale,
    provenance: RecordProvenance.USER,
    createdAt: stamp,
    updatedAt: stamp,
  };
}

// Tohum yazma izni küresel hazırlığa bağlıdır: engelli ya da hiç başlatılmamış
// durumda anahtar YOK kalır. Öğe şeması, bozuk yükte fail-closed verdict'i ve
// kısmi kurtarma incelemesini mümkün kılar.
const decisionsRepo = new LocalStorageRepository<FounderTermDecisionRecord>(
  FOUNDER_TERM_DECISIONS_KEY,
  founderTermDecisionArraySchema,
  seedFounderTermDecisions,
  founderTermDecisionRecordSchema,
  isRuntimeWritable,
);

// Küresel hazırlığın okuduğu gerçek kalıcılık kaynaklarından biri. Kayıt bu
// modülün değerlendirilmesinde (çekirdek store üzerinden) yapılır: bozuk bir
// overlay yükünün engeli, sayfa hiç ziyaret edilmese de görünür.
registerRepositoryReadiness('founderTermDecisions', () => decisionsRepo.getReadiness());

/**
 * Reaktif koleksiyon. Her mutasyon önce küresel yazma yetkisinden, sonra iş
 * kurallarından geçer.
 *
 * Genel yüzey ok bağlı (arrow) alanlardır: `this` kaybı hata sınıfı doğmaz.
 */
class FounderTermDecisionCollection {
  private data: FounderTermDecisionRecord[];
  private effective: EffectiveFounderTerm[];
  private listeners = new Set<() => void>();

  constructor(private readonly repo: LocalStorageRepository<FounderTermDecisionRecord>) {
    this.data = repo.list();
    this.effective = this.compose();
  }

  /** Katalog sırası korunur: birleşik liste HER ZAMAN 16 satırdır. */
  private compose(): EffectiveFounderTerm[] {
    const byId = new Map(this.data.map((r) => [r.id, r]));
    return FOUNDER_TERMS.map((t) => mergeFounderTermDecision(t, byId.get(t.id)));
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  getSnapshot = (): EffectiveFounderTerm[] => this.effective;

  private refresh = (): void => {
    this.data = this.repo.list();
    this.effective = this.compose();
    this.listeners.forEach((l) => l());
  };

  all = (): FounderTermDecisionRecord[] => this.data;

  get = (id: string): FounderTermDecisionRecord | undefined => this.repo.get(id);

  /**
   * Tek yazma yolu: şart karar upsert'i. Overlay tohumu 16 kaydın tamamını
   * yazdığı için olağan yol güncellemedir; kayıt dışarıdan silinmişse aynı
   * doğrulanmış bayt'larla yeniden oluşturulur — sessiz kayıp yerine görünür onarım.
   *
   * Teklif geçmişi KALICI KAYITTAN okunur, girdiden değil: böylece geçmiş yalnız
   * uzatılabilir, hiçbir gönderim onu kısaltamaz ya da yeniden yazamaz.
   */
  decide = (input: FounderTermDecisionInput): FounderTermDecisionRecord => {
    assertRuntimeWritable('kurucu şart kararı kaydet');
    const current = this.effective.find((t) => t.id === input.termId);
    const existing = this.repo.get(input.termId);
    const record = validateDecision(input, current, existing);
    if (existing) {
      this.repo.update(record.id, { ...record, createdAt: existing.createdAt });
    } else {
      this.repo.create(record);
    }
    this.refresh();
    return this.repo.get(record.id) as FounderTermDecisionRecord;
  };

  /** Test/kurtarma yüzeyi: overlay'i verilen YAPISAL geçerli kümeye döndürür. */
  reset = (seed: FounderTermDecisionRecord[]): void => {
    assertRuntimeWritable('kurucu şart kararlarını sıfırla');
    const parsed = founderTermDecisionArraySchema.safeParse(seed);
    if (!parsed.success) {
      throw new FounderTermDecisionValidationError(
        parsed.error.issues.map((i) => `${i.path.join('.') || 'kayıt'}: ${i.message}`),
      );
    }
    this.repo.replaceAll(parsed.data);
    this.refresh();
  };
}

export const founderTermDecisionStore = new FounderTermDecisionCollection(decisionsRepo);

/**
 * Birleşik CANLI şart listesi — ekran, KPI/tablo/detay ve model kontrolleri için
 * TEK okuma yüzeyi (React DIŞI). Katalog kimlikleri ve sırası aynen korunur.
 */
export function effectiveFounderTerms(): EffectiveFounderTerm[] {
  return founderTermDecisionStore.getSnapshot();
}

/** Aynı birleşik listenin React yüzeyi. */
export function useEffectiveFounderTerms(): EffectiveFounderTerm[] {
  return useSyncExternalStore(
    founderTermDecisionStore.subscribe,
    founderTermDecisionStore.getSnapshot,
    founderTermDecisionStore.getSnapshot,
  );
}

export { founderTermDecisionInputOf, founderNegotiationViolations, founderNegotiationCounts };
