import { z } from 'zod';
import { RecordProvenance } from '../domain/record';
import { FRAMEWORKS, FrameworkStatus, type Framework } from '../data/frameworks';

/**
 * Stratejik çerçeve KARAR OVERLAY'İ — kayıt şekli ve ilk tohum.
 *
 * Kanonik 60 çerçeve kataloğu (src/data/frameworks.ts) SALT-OKUNURDUR ve tek
 * içerik kaynağı olarak kalır. Bu overlay yalnızca kullanıcının karar YAŞAM
 * DÖNGÜSÜNÜ taşır: durum, kanıt referansları, karar kimliği, strateji iddiası
 * ve karar notu.
 *
 * İKİNCİ KAYNAK YASAĞI: katalog içeriği (name, sourceSection, stageKey, idea,
 * whenToUse, variants, arsamNote) overlay yüküne KOPYALANMAZ. Kopyalansaydı
 * aynı gerçek iki yerde yaşar, katalog güncellemesi kalıcı kopyayı sessizce
 * yalanlar ve hangisinin doğru olduğu karar verilemez olurdu. Overlay kaydının
 * `id` alanı kopya değil BAĞ ANAHTARIDIR (katalogdaki `fw_<n>` kimliği).
 */

export interface FrameworkDecisionRecord {
  /** Kanonik çerçeve kimliği (`fw_<n>`) — bağ anahtarı, içerik kopyası değil. */
  id: string;
  status: FrameworkStatus;
  evidenceRefs: string[];
  decisionId: string | null;
  /** ARSAM stratejisi iddiası — kanıt + karar kimliği olmadan true OLAMAZ. */
  assertedAsStrategy: boolean;
  /** Kullanıcının karar gerekçesi — katalogdaki arsamNote'tan AYRI yaşar. */
  decisionNote: string | null;
  provenance: RecordProvenance;
  createdAt: string;
  updatedAt: string;
}

/**
 * Kanonik kimlik evreni — overlay'in bağlanabileceği TEK kimlik kümesi.
 * Katalogdan TÜRETİLİR (kopyalanmaz): katalog değişirse kapı da değişir.
 */
const CANONICAL_IDS: ReadonlySet<string> = new Set(FRAMEWORKS.map((f) => f.id));

/**
 * YAPISAL şema — İÇ (dışa açılmaz). İş kuralları (kanıtsız DECIDED yasağı,
 * strateji iddiası kapısı) burada bilerek ZORUNLU KILINMAZ: kural depo yazma
 * yolunda Türkçe alan bazlı hatayla reddedilir. Kuralı kalıcılık şemasına
 * koymak, dışarıdan gelmiş ihlalli ama yapısal olarak sağlam bir yükü "bozuk"
 * ilan edip TÜM uygulamayı kapatırdı; oysa böyle bir kayıt okunabilir kalmalı
 * ve ihlali Çerçeve Zinciri raporu ile model kontrolünde GÖRÜNÜR olmalıdır.
 *
 * KİMLİK ise iş kuralı DEĞİL, kaydın var olma koşuludur: `id` katalogdaki
 * çerçeveye BAĞ ANAHTARIDIR. Kataloğda karşılığı olmayan bir kimlik hiçbir
 * çerçevenin kararı değildir — hangi satıra ait olduğu belirlenemez, ihlal
 * olarak bile raporlanamaz. Bu yüzden kimlik kapısı yapısal şemadadır.
 *
 * Bu şema İÇERİDE kalır ve YALNIZ koleksiyon doğrulamasında kullanılır; tekil
 * kayıt yüzeyi için neden ayrı ve fail-closed bir şema dışa açıldığı aşağıda
 * `frameworkDecisionRecordSchema` başlığında anlatılmıştır.
 */
const frameworkDecisionStructuralSchema = z
  .object({
    id: z
      .string()
      .min(1, 'Çerçeve kimliği boş bırakılamaz')
      .refine((id) => CANONICAL_IDS.has(id), {
        message: 'Çerçeve kimliği kanonik katalogda bulunamadı',
      }),
    status: z.nativeEnum(FrameworkStatus),
    evidenceRefs: z.array(z.string()),
    decisionId: z.string().nullable(),
    assertedAsStrategy: z.boolean(),
    decisionNote: z.string().nullable(),
    provenance: z.nativeEnum(RecordProvenance),
    createdAt: z.string().min(1),
    updatedAt: z.string().min(1),
  })
  .strict();

/**
 * KOLEKSİYON şeması — kimlik evreni sözleşmesi.
 *
 * Overlay, kanonik katalogla BİREBİR örtüşen bir karar evrenidir: tam 60 kayıt,
 * 60 benzersiz kimlik ve kimlik kümesi katalogla aynı. Tek tek alanları geçerli
 * olsa bile eksik, aynı kimliği iki kez taşıyan ya da katalog dışı kimlik içeren
 * bir yük "kısmen doğru veri" DEĞİLDİR: hangi çerçevenin kararının kaybolduğu
 * veya hangi kopyanın geçerli olduğu belirlenemez. Böyle bir yükü kabul etmek,
 * eksik/uyumsuz overlay'i kullanıcının gerçek kararıymış gibi göstermek olurdu.
 *
 * Bu yüzden kapı fail-closed'dır: yük reddedilir, ham bayt'lar depo katmanında
 * korunur ve hazırlık `corrupt-payload` olarak engellenir. Sessiz onarım (eksiği
 * tohumla tamamlamak, fazlayı düşürmek) YAPILMAZ — kullanıcının bayt'ları
 * kanoniktir ve kararı ancak kullanıcı verebilir.
 */
export const frameworkDecisionArraySchema: z.ZodType<FrameworkDecisionRecord[]> = z
  .array(frameworkDecisionStructuralSchema)
  .superRefine((records, ctx) => {
    if (records.length !== CANONICAL_IDS.size) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          `Karar overlay'i kanonik katalogdaki ${CANONICAL_IDS.size} çerçevenin ` +
          `tamamını taşımalıdır; ${records.length} kayıt bulundu.`,
      });
    }

    const seen = new Set<string>();
    const duplicated = new Set<string>();
    for (const record of records) {
      if (seen.has(record.id)) duplicated.add(record.id);
      seen.add(record.id);
    }
    if (duplicated.size > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Aynı çerçeve kimliği birden çok karar kaydı taşıyor: ${[...duplicated].join(', ')}`,
      });
    }

    const missing = [...CANONICAL_IDS].filter((id) => !seen.has(id));
    if (missing.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Kanonik çerçeve kimlikleri karar overlay'inde eksik: ${missing.join(', ')}`,
      });
    }
  });

/**
 * TEKİL KAYIT yüzeyi — kalıcılık katmanına öğe/kurtarma (salvage) şeması olarak
 * verilir ve BİLEREK fail-closed'dır.
 *
 * NEDEN: kimlik bütünlüğü BÖLÜNEMEZ bir koleksiyon özelliğidir. Bir karar
 * kaydının eksik mi, kopya mı, yoksa yerinde mi olduğu YALNIZ koleksiyon
 * bağlamında kanıtlanabilir; kaydın kendisine bakarak bu soru cevaplanamaz —
 * eksik bir yükte kalan kayıtların her biri, tam ve geçerli bir yüktekiyle
 * birebir aynıdır.
 *
 * Bu yüzden tekil kayıt "kendi başına kurtarılabilir" SAYILMAZ. Sayılsaydı,
 * genel depo yolu koleksiyon şemasının reddini atlardı: kalıcılık katmanı bir
 * yükü, koleksiyon kapısı onu reddetmiş olsa bile "her kayıt tek tek geçerli"
 * gerekçesiyle yeniden güvenilir ilan ederdi ve eksik/kopya kimlikli overlay
 * kullanıcının gerçek kararıymış gibi sunulurdu.
 *
 * Şema önce AYNI yapısal şekli doğrular (bozuk şekil kendi alan hatalarını
 * verir), sonra tekil kurtarmayı açık bir Türkçe issue ile reddeder. Sonuç:
 * - tam ve geçerli koleksiyon koleksiyon şemasından GEÇER (bu yüzey hiç
 *   çağrılmaz, çünkü depo önce koleksiyon şemasını dener);
 * - koleksiyon reddedildiğinde kurtarılabilir kayıt listesi BOŞtur ve katman
 *   `corrupt-payload` ile engellenir; ham bayt'lar korunur.
 */
export const frameworkDecisionRecordSchema: z.ZodType<FrameworkDecisionRecord> =
  frameworkDecisionStructuralSchema.superRefine((_record, ctx) => {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        'Tekil çerçeve karar kaydı kendi başına kurtarılamaz: eksik veya kopya ' +
        "kimlik yalnız tam karar overlay'i bağlamında kanıtlanabilir. Kayıt, " +
        'kanonik 60 kimlikli koleksiyonun parçası olarak doğrulanmalıdır.',
    });
  });

/**
 * Tohum zaman damgası SABİTTİR: ilk açılışta yazılan bayt'lar her kurulumda
 * aynıdır ve kalıcı katman incelenebilir kalır. Kullanıcı kararı damgayı
 * gerçek zamanla günceller.
 */
export const FRAMEWORK_DECISION_SEED_STAMP = '2026-08-10T00:00:00.000Z';

/**
 * İlk açılış tohumu — MEKANİK projeksiyon. Katalogdaki karar alanları (ve
 * YALNIZ onlar) zarfa sarılır: 60 kayıt, katalog sırasında, içerik alanı yok.
 * Bu fonksiyon yalnızca anahtar hiç yokken çağrılır; sonrasında kararların
 * kanonik sahibi kalıcı overlay'dir.
 */
export function seedFrameworkDecisions(): FrameworkDecisionRecord[] {
  return FRAMEWORKS.map((f) => ({
    id: f.id,
    status: f.status,
    evidenceRefs: [...f.evidenceRefs],
    decisionId: f.decisionId,
    assertedAsStrategy: f.assertedAsStrategy,
    decisionNote: null,
    provenance: RecordProvenance.SEED,
    createdAt: FRAMEWORK_DECISION_SEED_STAMP,
    updatedAt: FRAMEWORK_DECISION_SEED_STAMP,
  }));
}

/**
 * Birleşik (effective) satır: katalog içeriği + overlay kararı. Rapor,
 * ihlal denetimi ve model kontrolleri BU listeyi okur — statik tohumu değil.
 */
export interface EffectiveFramework extends Framework {
  decisionNote: string | null;
  decisionProvenance: RecordProvenance;
  decisionUpdatedAt: string;
}

/** Katalog satırı + overlay kaydı → birleşik satır. Katalog alanları AYNEN geçer. */
export function mergeFrameworkDecision(
  framework: Framework,
  decision: FrameworkDecisionRecord | undefined,
): EffectiveFramework {
  if (!decision) {
    // Overlay okunamıyor/yok: katalog karar alanları olduğu gibi kullanılır ve
    // satır TOHUM kaynaklı işaretlenir — kullanıcı kararı gibi sunulmaz.
    return {
      ...framework,
      evidenceRefs: [...framework.evidenceRefs],
      variants: [...framework.variants],
      decisionNote: null,
      decisionProvenance: RecordProvenance.SEED,
      decisionUpdatedAt: FRAMEWORK_DECISION_SEED_STAMP,
    };
  }
  return {
    ...framework,
    variants: [...framework.variants],
    status: decision.status,
    evidenceRefs: [...decision.evidenceRefs],
    decisionId: decision.decisionId,
    assertedAsStrategy: decision.assertedAsStrategy,
    decisionNote: decision.decisionNote,
    decisionProvenance: decision.provenance,
    decisionUpdatedAt: decision.updatedAt,
  };
}
