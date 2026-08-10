import { z } from 'zod';
import { ApprovalAction, RequestStatus } from '../domain/approvals';
import { RoleScope } from '../domain/enums';

/**
 * Harcama/onay kayıtlarının kalıcı şeması.
 *
 * HOŞGÖRÜ SINIRI bilinçlidir. Şemalar `passthrough`'dur: bu katmanın YÖNETMEDİĞİ
 * alanlar (daha eski ya da daha yeni yazımlardan kalan) doğrulama sınırından
 * geçerken DÜŞÜRÜLMEZ. Kullanıcının yeniden üretilemeyen verisini "bilmediğim
 * alan" diye atmak, korumaya çalıştığımız şeyi yok etmek olurdu.
 *
 * Buna karşılık kimlik ve tip zorunludur: `id` metin olmalı, tutar SONLU bir
 * sayı olmalıdır. Bu koşullar kırıldığında veri sessizce atılmaz — repository
 * katmanı yükü karantinaya alır ve engeli raporlar.
 */

const roleScope = z.nativeEnum(RoleScope);

export const spendRequestSchema = z
  .object({
    id: z.string().min(1),
    title: z.string(),
    amount: z.number().finite(),
    currency: z.literal('TRY'),
    category: z.string(),
    vendor: z.string(),
    budgetLine: z.string(),
    budgetAvailable: z.boolean(),
    /**
     * İSTEĞE BAĞLI: bu alanı taşımayan ESKİ kalıcı yükler bozuk sayılmaz.
     * Zorunlu kılmak, kullanıcının hâlihazırda saklanmış taleplerini bir anda
     * "okunamaz" ilan edip katmanı engellerdi. Alan yoksa bütçe kalemi
     * çözülemez ve onay kapalı devre reddedilir — sessiz bir varsayılan üretilmez.
     */
    budgetLineId: z.string().nullable().optional(),
    requestedBy: z.string(),
    requestedByRole: roleScope,
    requestedAt: z.string(),
    needBy: z.string().nullable(),
    evidenceRefs: z.array(z.string()),
    status: z.nativeEnum(RequestStatus),
    emergency: z.boolean(),
    policyVersion: z.string(),
    relatedRequestIds: z.array(z.string()),
    notes: z.string().nullable(),
  })
  .passthrough();

export const approvalEventSchema = z
  .object({
    id: z.string().min(1),
    requestId: z.string().min(1),
    at: z.string(),
    actor: z.string(),
    role: roleScope,
    action: z.nativeEnum(ApprovalAction),
    note: z.string().nullable(),
    policyVersion: z.string(),
    /**
     * ÖDEME SONRASI kanıt referansı — GERİYE DÖNÜK UYUMLU biçimde isteğe bağlı.
     *
     * Bu alan W2'de eklendi; daha önce saklanmış hiçbir olayda yoktur. Zorunlu
     * (ya da `nullable` ama var olması gereken) kılınsaydı, kullanıcının mevcut
     * defteri tek seferde doğrulamayı geçemez, katman engellenir ve panel dolu
     * bir defteri "okunamaz" ilan ederdi. Şema `passthrough` olmayı sürdürür:
     * bu katmanın yönetmediği alanlar hâlâ düşürülmez.
     */
    evidenceRef: z.string().nullable().optional(),
  })
  .passthrough();

export const delegationSchema = z
  .object({
    id: z.string().min(1),
    fromRole: roleScope,
    fromName: z.string(),
    toRole: roleScope,
    toName: z.string(),
    maxAmount: z.number().finite(),
    validFrom: z.string(),
    validTo: z.string().nullable(),
    reason: z.string(),
    substitute: z.boolean(),
  })
  .passthrough();

export const spendRequestArraySchema = z.array(spendRequestSchema);
export const approvalEventArraySchema = z.array(approvalEventSchema);
export const delegationArraySchema = z.array(delegationSchema);
