import { z } from 'zod';
import { BudgetOrigin, BudgetProvenance } from '../domain/budget';

/**
 * Bütçe kalemlerinin kalıcı şeması.
 *
 * HOŞGÖRÜ SINIRI onay kayıtlarıyla AYNI gerekçeye dayanır: şema `passthrough`'dur,
 * bu katmanın yönetmediği (eski ya da yeni) alanlar doğrulama sınırından geçerken
 * DÜŞÜRÜLMEZ. Buna karşılık kimlik, ad ve TUTAR zorunludur: tutarı okunamayan bir
 * kalem üzerinden kalan bakiye hesaplamak, denetimi olmayan bir onayı denetlenmiş
 * gibi göstermek olurdu. Bu koşullar kırıldığında veri sessizce atılmaz —
 * repository katmanı yükü karantinaya alır ve engeli raporlar.
 */

export const budgetLineSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    category: z.string(),
    period: z.string(),
    allocated: z.number().finite(),
    currency: z.literal('TRY'),
    note: z.string().nullable(),
    provenance: z.nativeEnum(BudgetProvenance),
    origin: z.nativeEnum(BudgetOrigin),
    createdAt: z.string(),
  })
  .passthrough();

export const budgetLineArraySchema = z.array(budgetLineSchema);
