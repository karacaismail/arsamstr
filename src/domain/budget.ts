import { RequestStatus, type SpendRequest } from './approvals';

/**
 * Birinci sınıf BÜTÇE KALEMİ ve onay anındaki kalan bakiye hesabı.
 *
 * NEDEN VAR: bu katmandan önce "bütçe uygunluğu", TALEP EDENİN kendi işaretlediği
 * bir kutuydu. Talep sahibinin kendi beyanı, bütçe denetimi DEĞİLDİR; onay o
 * beyanı doğru sayarsa panel, hiç var olmayan bir kontrolü yapılmış gibi gösterir.
 * Burada kalem gerçek bir kayıttır, kalan bakiye deterministik olarak hesaplanır
 * ve onay geçişinin KENDİSİ bu hesaba bakar.
 *
 * DÜRÜSTLÜK SINIRI: buradaki tutarlar KULLANICI VARSAYIMIDIR ve yalnızca bu
 * tarayıcıda yaşar. ERP/muhasebe gerçekleşeni (actual), banka bakiyesi, onaylı
 * kurumsal bütçe ya da mali tablo DEĞİLDİR ve öyle sunulamaz.
 */

/** Kalem verisinin kaynağı — uydurma "gerçekleşen" üretilmez. */
export const BudgetProvenance = {
  USER_ASSUMPTION: 'USER_ASSUMPTION',
} as const;
export type BudgetProvenance = (typeof BudgetProvenance)[keyof typeof BudgetProvenance];

/** Kaydın nerede yaşadığı — sunucu/ERP iddiası taşımaz. */
export const BudgetOrigin = {
  BROWSER_LOCAL: 'BROWSER_LOCAL',
} as const;
export type BudgetOrigin = (typeof BudgetOrigin)[keyof typeof BudgetOrigin];

export const BUDGET_PROVENANCE_LABEL = 'KULLANICI VARSAYIMI — doğrulanmamış';
export const BUDGET_ORIGIN_LABEL = 'Tarayıcı-yerel kayıt';

export interface BudgetLine {
  id: string;
  /** Türkçe kalem adı — kullanıcı bunu tanır ve gerekçelerde bunu görür. */
  name: string;
  category: string;
  /** Dönem etiketi (ör. 2026-Q3). Serbest metindir; takvim iddiası taşımaz. */
  period: string;
  /** Ayrılan tutar (₺). Kullanıcı varsayımıdır. */
  allocated: number;
  currency: 'TRY';
  note: string | null;
  provenance: BudgetProvenance;
  origin: BudgetOrigin;
  createdAt: string;
}

/**
 * TAAHHÜT EDEN durumlar.
 *
 * APPROVED bütçeyi bağlar; PAID zaten onaylanmış bir taahhüdün ödenmiş hâlidir.
 * İkisi de sayılır ama toplam TALEP BAZINDA alınır — durum tek bir alandır, bu
 * yüzden bir talep asla iki kez düşmez. Ödemenin taahhüdü ikinci kez düşürmesi,
 * kalan bakiyeyi sessizce olduğundan küçük gösterirdi.
 */
export const BUDGET_COMMITTING_STATUSES: RequestStatus[] = [
  RequestStatus.APPROVED,
  RequestStatus.PAID,
];

/** DRAFT/REQUESTED/REJECTED/CANCELLED bütçeyi BAĞLAMAZ — henüz harcama kararı yoktur. */
export function commitsBudget(status: RequestStatus): boolean {
  return BUDGET_COMMITTING_STATUSES.includes(status);
}

/** Bir talebin bağlı olduğu kalem kimliği (eski kayıtlarda alan hiç olmayabilir). */
export function budgetLineIdOf(req: SpendRequest): string | null {
  const value = (req as SpendRequest & { budgetLineId?: string | null }).budgetLineId;
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

export interface BudgetPosition {
  line: BudgetLine;
  allocated: number;
  /** Bu kaleme bağlı, taahhüt eden durumdaki DİĞER taleplerin toplamı. */
  committed: number;
  remaining: number;
}

/**
 * Kalemin deterministik durumu.
 *
 * `excludeRequestId` verildiğinde o talep taahhütten DIŞLANIR: onay anında
 * değerlendirilen talebin kendisi, kendi bütçesini tüketmiş sayılamaz; aksi
 * hâlde onaylanmış bir talebi yeniden değerlendirmek tutarı iki kez düşerdi.
 */
export function budgetPosition(
  line: BudgetLine,
  requests: SpendRequest[],
  excludeRequestId?: string,
): BudgetPosition {
  let committed = 0;
  for (const r of requests) {
    if (excludeRequestId != null && r.id === excludeRequestId) continue;
    if (budgetLineIdOf(r) !== line.id) continue;
    if (!commitsBudget(r.status)) continue;
    committed += r.amount;
  }
  return {
    line,
    allocated: line.allocated,
    committed,
    remaining: line.allocated - committed,
  };
}

export function findBudgetLine(lines: BudgetLine[], id: string | null): BudgetLine | null {
  if (id == null) return null;
  return lines.find((l) => l.id === id) ?? null;
}

const try_ = (n: number): string => `${n.toLocaleString('tr-TR')} ₺`;

/**
 * ONAY için bütçe gerekçeleri — boşsa bütçe engeli yoktur.
 *
 * KAPALI DEVRE: kalem seçilmemişse, kalem bulunamıyorsa ya da kalem verisi
 * kullanılamaz durumdaysa onay VERİLMEZ. "Bilinmiyorsa serbest" davranışı,
 * denetimi olmayan bir onayı denetlenmiş gibi gösterirdi. Talep üzerindeki eski
 * `budgetAvailable` bayrağı burada HİÇ okunmaz: talep edenin kendi beyanı yetki
 * kaynağı değildir.
 */
export function budgetApprovalIssues(
  req: SpendRequest,
  lines: BudgetLine[],
  requests: SpendRequest[],
): string[] {
  const id = budgetLineIdOf(req);
  if (id == null) {
    return [
      'Bütçe kalemi seçilmemiş: onay için talebin kayıtlı bir bütçe kalemine bağlanması ' +
        'zorunludur. Talep üzerindeki serbest metin ya da “bütçe uygun” beyanı bütçe ' +
        'denetimi yerine geçmez.',
    ];
  }

  const line = findBudgetLine(lines, id);
  if (line == null) {
    return [
      `Bütçe kalemi çözülemedi: “${id}” kimlikli kayıtlı bir bütçe kalemi bulunamadı. ` +
        'Kalan bakiye hesaplanamadığı için onay kapalıdır.',
    ];
  }

  const pos = budgetPosition(line, requests, req.id);
  if (!Number.isFinite(pos.remaining)) {
    return [`Bütçe kalemi “${line.name}” için kalan bakiye hesaplanamadı; onay kapalıdır.`];
  }

  if (req.amount > pos.remaining) {
    const shortfall = req.amount - pos.remaining;
    return [
      `Bütçe yetersiz: “${line.name}” (${line.period}) kaleminde ayrılan ${try_(pos.allocated)}, ` +
        `taahhüt edilen ${try_(pos.committed)}, kalan ${try_(pos.remaining)}. ` +
        `Talep ${try_(req.amount)} ile kalanı ${try_(shortfall)} aşıyor.`,
    ];
  }

  return [];
}

/** Tahsisatı taahhüdün altına indirme gerekçesi (boşsa güncelleme meşrudur). */
export function allocationChangeIssues(
  line: BudgetLine,
  nextAllocated: number,
  requests: SpendRequest[],
): string[] {
  if (!Number.isFinite(nextAllocated) || nextAllocated < 0) {
    return ['Ayrılan tutar sıfırdan küçük olamaz ve geçerli bir sayı olmalıdır.'];
  }
  const pos = budgetPosition(line, requests);
  if (nextAllocated < pos.committed) {
    return [
      `Tahsisat taahhüdün altına indirilemez: “${line.name}” kaleminde onaylanmış/ödenmiş ` +
        `taahhüt ${try_(pos.committed)}, istenen tahsisat ${try_(nextAllocated)}. ` +
        'Var olan onaylar sessizce bütçesiz bırakılamaz.',
    ];
  }
  return [];
}

/** Kaleme bağlı talepler (durumdan bağımsız) — silme kararı için. */
export function requestsReferencing(lineId: string, requests: SpendRequest[]): SpendRequest[] {
  return requests.filter((r) => budgetLineIdOf(r) === lineId);
}

/** Silme gerekçesi (boşsa silme meşrudur). Referanslı kalem ÖKSÜZ bırakılmaz. */
export function deletionIssues(line: BudgetLine, requests: SpendRequest[]): string[] {
  const refs = requestsReferencing(line.id, requests);
  if (refs.length === 0) return [];
  return [
    `Kalem silinemez: “${line.name}” kalemine bağlı ${refs.length} talep var ` +
      `(${refs.map((r) => r.id).join(', ')}). Silme, bu talepleri kaynaksız (öksüz) bırakırdı.`,
  ];
}
