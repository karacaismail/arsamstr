import { useSyncExternalStore } from 'react';
import { LocalStorageRepository, type RepositoryReadiness } from '../repositories/repository';
import { budgetLineArraySchema, budgetLineSchema } from '../schemas/budgetRecord';
import {
  BudgetOrigin,
  BudgetProvenance,
  allocationChangeIssues,
  deletionIssues,
  type BudgetLine,
} from '../domain/budget';
import type { SpendRequest } from '../domain/approvals';
import {
  assertRuntimeWritable,
  isRuntimeWritable,
  registerRepositoryReadiness,
} from './runtimeReadiness';

/**
 * Bütçe kalemlerinin KALICI sahibi.
 *
 * Bu, panelin ilk BİRİNCİ SINIF bütçe kaydıdır: onay geçişi kalan bakiyeyi tam
 * da buradan okur. Kalemler tohumlanmaz — uydurulmuş bir tahsisat, kullanıcının
 * hiç vermediği bir kararı "kayıtlı bütçe" gibi gösterirdi. Anahtar yoksa ve
 * çalışma zamanı yazılabilirse BOŞ koleksiyonla başlanır.
 *
 * DÜRÜSTLÜK SINIRI: yalnızca tarayıcı içi kalıcılık. Sunucu tarafı işlem
 * (transaction), RBAC, ERP/muhasebe gerçekleşeni veya değiştirilemez denetim
 * kaydı SAĞLAMAZ ve İDDİA ETMEZ.
 */

export const BUDGET_LINES_KEY = 'arsam.budget.lines.v1';

/** Kalemlerin yazılamadığı durumda fırlatılan tipli hata. */
export class BudgetRuleError extends Error {
  readonly name = 'BudgetRuleError';
  readonly reasons: string[];

  constructor(reasons: string[]) {
    super(reasons.join(' | '));
    this.reasons = reasons;
  }
}

// Tohum izni çalışma zamanı hazırlığına bağlıdır: engelli ya da hiç başlatılmamış
// durumda anahtar YOK kalır ve hiçbir yazma yapılmaz. Tohum üreteci BOŞ dizidir:
// bu katman kanonik bir kaynaktan türemez, kullanıcının kendi kararıdır.
const linesRepo = new LocalStorageRepository<BudgetLine>(
  BUDGET_LINES_KEY,
  budgetLineArraySchema as never,
  () => [],
  budgetLineSchema as never,
  isRuntimeWritable,
);

export function getBudgetReadiness(): RepositoryReadiness<unknown> {
  return linesRepo.getReadiness();
}

registerRepositoryReadiness('budgetLines', getBudgetReadiness);

// ---------------------------------------------------------------------------
// Talep kaynağı — döngüsel bağımlılık OLMADAN referans denetimi
// ---------------------------------------------------------------------------

/**
 * Tahsisat ve silme kuralları TALEPLERİ bilmek zorundadır; ama onay deposu bu
 * modülü import eder. Ters yönde bir import döngü yaratırdı. Bu yüzden talep
 * kaynağı DIŞARIDAN kaydedilir (bkz. approvalStore).
 *
 * KAPALI DEVRE: kaynak kaydedilmemişse referans denetimi yapılamaz ve mutasyon
 * REDDEDİLİR. "Bilinmiyorsa serbest" davranışı, taahhüt altındaki bir kalemin
 * sessizce küçültülmesine izin verirdi.
 */
type RequestSource = () => SpendRequest[];

let requestSource: RequestSource | null = null;

export function registerBudgetRequestSource(source: RequestSource): () => void {
  const previous = requestSource;
  requestSource = source;
  return () => {
    requestSource = previous;
  };
}

function requestsForRules(action: string): SpendRequest[] {
  if (requestSource == null) {
    throw new BudgetRuleError([
      `Bütçe kuralları doğrulanamıyor (${action}): harcama talebi kaynağı bağlanmamış. ` +
        'Taahhüt denetimi yapılamadan kalem değiştirilemez.',
    ]);
  }
  return requestSource();
}

// ---------------------------------------------------------------------------
// Reaktif koleksiyon
// ---------------------------------------------------------------------------

export interface BudgetLineInput {
  name: string;
  category: string;
  period: string;
  allocated: number;
  note: string | null;
  /** Kayıt tarihi (YYYY-AA-GG). Verilmezse bugünün tarihi kullanılır. */
  createdAt?: string;
}

const listeners = new Set<() => void>();

let snapshot: BudgetLine[] = linesRepo.list();

function emit(): void {
  snapshot = linesRepo.list();
  listeners.forEach((l) => l());
}

/** Kullanıcı kalemleri için kararlı ve çakışmasız kimlik. */
function nextLineId(existing: BudgetLine[]): string {
  const used = new Set(existing.map((l) => l.id));
  let n = existing.length + 1;
  let id = `bl_${n}`;
  while (used.has(id)) {
    n += 1;
    id = `bl_${n}`;
  }
  return id;
}

const blank = (s: string | null | undefined): boolean => (s ?? '').trim() === '';

function validateInput(input: BudgetLineInput): string[] {
  const issues: string[] = [];
  if (blank(input.name)) issues.push('Bütçe kalemi adı zorunludur.');
  if (!Number.isFinite(input.allocated) || input.allocated < 0) {
    issues.push('Ayrılan tutar sıfırdan küçük olmayan geçerli bir sayı olmalıdır.');
  }
  return issues;
}

class BudgetCollection {
  subscribe = (l: () => void): (() => void) => {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  };

  getSnapshot = (): BudgetLine[] => snapshot;

  listLines = (): BudgetLine[] => snapshot;

  getLine = (id: string): BudgetLine | undefined => snapshot.find((l) => l.id === id);

  /**
   * Yeni kalem oluşturur. Kaynak DAİMA kullanıcı varsayımıdır: burada üretilen
   * hiçbir kayıt "gerçekleşen" ya da kanonik sayılamaz.
   */
  createLine = (input: BudgetLineInput): BudgetLine => {
    assertRuntimeWritable('bütçe kalemi oluştur');
    const issues = validateInput(input);
    if (issues.length > 0) throw new BudgetRuleError(issues);

    const current = linesRepo.list();
    const record: BudgetLine = {
      id: nextLineId(current),
      name: input.name.trim(),
      category: input.category.trim(),
      period: input.period.trim(),
      allocated: input.allocated,
      currency: 'TRY',
      note: blank(input.note) ? null : (input.note as string).trim(),
      provenance: BudgetProvenance.USER_ASSUMPTION,
      origin: BudgetOrigin.BROWSER_LOCAL,
      createdAt: input.createdAt ?? new Date().toISOString().slice(0, 10),
    };
    linesRepo.create(record);
    emit();
    return record;
  };

  /**
   * Kalemi günceller. Tahsisat TAAHHÜDÜN ALTINA indirilemez: onaylanmış ve
   * ödenmiş talepler sessizce bütçesiz bırakılamaz. Reddedilen güncelleme
   * hiçbir bayt değiştirmez — denetim yazmadan ÖNCE yapılır.
   */
  updateLine = (id: string, patch: Partial<BudgetLineInput>): BudgetLine => {
    assertRuntimeWritable('bütçe kalemi güncelle');
    const current = linesRepo.get(id);
    if (!current) throw new BudgetRuleError([`Bütçe kalemi bulunamadı: ${id}.`]);

    const issues: string[] = [];
    if (Object.prototype.hasOwnProperty.call(patch, 'name') && blank(patch.name)) {
      issues.push('Bütçe kalemi adı boş bırakılamaz.');
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'allocated')) {
      issues.push(
        ...allocationChangeIssues(
          current,
          patch.allocated as number,
          requestsForRules('tahsisat güncelle'),
        ),
      );
    }
    if (issues.length > 0) throw new BudgetRuleError(issues);

    const next: Partial<BudgetLine> = {};
    if (patch.name !== undefined) next.name = patch.name.trim();
    if (patch.category !== undefined) next.category = patch.category.trim();
    if (patch.period !== undefined) next.period = patch.period.trim();
    if (patch.allocated !== undefined) next.allocated = patch.allocated;
    if (patch.note !== undefined) {
      next.note = blank(patch.note) ? null : (patch.note as string).trim();
    }

    const saved = linesRepo.update(id, next);
    emit();
    return saved;
  };

  /**
   * Kalemi siler — YALNIZCA hiçbir talep ona bağlı değilse. Referanslı kalemi
   * silmek, talepleri kaynaksız (öksüz) bırakır ve kalan bakiye hesabını
   * sessizce anlamsız kılardı.
   */
  removeLine = (id: string): void => {
    assertRuntimeWritable('bütçe kalemi sil');
    const current = linesRepo.get(id);
    if (!current) throw new BudgetRuleError([`Bütçe kalemi bulunamadı: ${id}.`]);

    const issues = deletionIssues(current, requestsForRules('kalem sil'));
    if (issues.length > 0) throw new BudgetRuleError(issues);

    linesRepo.remove(id);
    emit();
  };
}

export const budgetStore = new BudgetCollection();

/** Depo dışı değişikliklerden (ve testlerden) sonra anlık görüntüyü tazeler. */
export function refreshBudgetLines(): void {
  linesRepo.ensureSeeded();
  emit();
}

export function useBudgetLines(): BudgetLine[] {
  return useSyncExternalStore(budgetStore.subscribe, budgetStore.getSnapshot, budgetStore.getSnapshot);
}

/** Onay deposu, bütçe değişince kendi anlık görüntüsünü tazelemek için dinler. */
export function subscribeBudgetLines(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
