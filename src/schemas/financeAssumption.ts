import { z } from 'zod';

/**
 * Finans varsayımı yükünün (payload) şeması.
 *
 * BİÇİM DEĞİŞMEZ: yük iç içe bir nesnedir — `modulId -> girdiAnahtari -> kayit`.
 * Diziye ÇEVRİLMEZ; `arsam.finance.assumptions.v1` anahtarındaki mevcut eski
 * (legacy) veri bu şemayla olduğu gibi doğrulanır.
 *
 * Hoşgörü sınırı bilinçlidir: `updatedAt` ve `enteredBy` isteğe bağlıdır, çünkü
 * daha eski yazımlar bu alanları taşımayabilir ve var olan kullanıcı verisini
 * "bozuk" ilan etmek, korumaya çalıştığımız şeyi yok ederdi. Buna karşılık
 * girdinin NESNE olması ve `value` alanının METİN olması zorunludur: bu koşul
 * kırıldığında veri sessizce atılamaz, karantinaya alınıp engel raporlanır.
 */

/** Tek bir kullanıcı varsayımı — ham metin; sayıya çevrilmez, hesaba sokulmaz. */
export const userAssumptionSchema = z
  .object({
    value: z.string(),
    updatedAt: z.string().optional(),
    enteredBy: z.string().optional(),
  })
  .passthrough();

/** Dizi de bir nesnedir; kök/ara seviyelerde diziyi açıkça reddederiz. */
const notArray = <T extends z.ZodTypeAny>(schema: T) =>
  z.custom<unknown>((v) => !Array.isArray(v), { message: 'dizi beklenmiyor' }).pipe(schema);

/** Bir modülün girdileri — `girdiAnahtari -> kayit`. */
export const moduleAssumptionsSchema = notArray(z.record(z.string(), userAssumptionSchema));

/** Tüm yük — `modulId -> modulGirdileri`. */
export const assumptionsStateSchema = notArray(z.record(z.string(), moduleAssumptionsSchema));

export type UserAssumptionPayload = z.infer<typeof userAssumptionSchema>;
export type ModuleAssumptionsPayload = z.infer<typeof moduleAssumptionsSchema>;
export type AssumptionsStatePayload = z.infer<typeof assumptionsStateSchema>;
