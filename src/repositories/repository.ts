import type { z } from 'zod';

/**
 * Kalıcılık katmanı — kayıpsızlık sözleşmesi.
 *
 * TEMEL KURAL: kullanıcının ham bayt'ları hiçbir kurtarma/onarım gerekçesiyle
 * EZİLMEZ. Okunamayan bir yük seed ile değiştirilmez; yerinde bırakılır,
 * `<key>.quarantine` altına yedeklenmeye çalışılır ve durum `getReadiness()`
 * ile incelenebilir kalır.
 *
 * İKİNCİ KURAL: tarayıcı kalıcılığı VARSA ama kullanılamıyorsa sessizce belleğe
 * DÜŞÜLMEZ. Bellek içi depo yalnızca gerçekten tarayıcı olmayan ortamda (SSR)
 * meşrudur; aksi hâlde kullanıcı, kalıcı sandığı verisini sessizce kaybeder.
 *
 * Bu katman yalnızca tarayıcı içi kalıcılığı yönetir. Sunucu tarafı işlem
 * (transaction), RBAC veya değiştirilemez denetim kaydı İDDİA ETMEZ.
 */

export interface Entity {
  id: string;
}

export interface Repository<T extends Entity> {
  list(): T[];
  get(id: string): T | undefined;
  create(item: T): T;
  update(id: string, patch: Partial<T>): T;
  remove(id: string): void;
  replaceAll(items: T[]): void;
}

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Engel sebebi — arayüzde de makine okunur biçimde görünür kalır. */
export type RepositoryBlockReason = 'corrupt-payload' | 'storage-unavailable';

/**
 * Ham veriyi yedekleme girişiminin sonucu. `failed` sessiz başarıya
 * dönüştürülmez: yedek gerçekten yazılamadıysa çağıran bunu bilmelidir.
 */
export type RepositoryQuarantineOutcome =
  | { status: 'not-attempted' }
  | { status: 'stored'; key: string }
  | { status: 'failed'; key: string; error: Error };

export type RepositoryReadiness<T> =
  | { status: 'ready' }
  | {
      status: 'blocked';
      reason: RepositoryBlockReason;
      quarantineKey: string;
      quarantine: RepositoryQuarantineOutcome;
      salvageable: T[];
    };

/** Kalıcı depoya yazma başarısız oldu (kota/izin). Sahte başarı üretilmez. */
export class RepositoryWriteError extends Error {
  readonly name = 'RepositoryWriteError';
  readonly key: string;

  constructor(key: string, cause?: unknown) {
    super(`Kalıcı depoya yazılamadı: ${key}`);
    this.key = key;
    (this as { cause?: unknown }).cause = cause;
  }
}

/** Katman engelliyken mutasyon denendi — işlem programatik olarak reddedilir. */
export class RepositoryBlockedError extends Error {
  readonly name = 'RepositoryBlockedError';
  readonly key: string;
  readonly reason: RepositoryBlockReason;

  constructor(key: string, reason: RepositoryBlockReason) {
    super(
      reason === 'storage-unavailable'
        ? `Tarayıcı kalıcı deposu kullanılamıyor; "${key}" üzerinde yazma kapalı`
        : `"${key}" altındaki veri okunamıyor; ham kayıtlar korunuyor ve yazma kapalı`,
    );
    this.key = key;
    this.reason = reason;
  }
}

/** Gerçekten tarayıcı olmayan ortam (SSR/test düğümü) için meşru bellek deposu. */
class MemoryStorage implements StorageLike {
  private m = new Map<string, string>();
  getItem(k: string): string | null {
    return this.m.has(k) ? (this.m.get(k) as string) : null;
  }
  setItem(k: string, v: string): void {
    this.m.set(k, v);
  }
  removeItem(k: string): void {
    this.m.delete(k);
  }
}

/**
 * Tarayıcı var ama depo kullanılamıyor. Belleğe düşmek yerine her erişim tipli
 * hata fırlatır: engel görünür kalır, veri kaybı gizlenmez.
 */
class UnavailableStorage implements StorageLike {
  constructor(private readonly cause?: unknown) {}
  private fail(): never {
    throw new RepositoryWriteError('<tarayıcı deposu>', this.cause);
  }
  getItem(): string | null {
    return this.fail();
  }
  setItem(): void {
    this.fail();
  }
  removeItem(): void {
    this.fail();
  }
}

/** SSR bellek deposu süreç boyunca paylaşılır; aynı anahtar aynı veriyi görür. */
const ssrMemory = new MemoryStorage();

const PROBE_KEY = '__arsam_probe__';

/**
 * Deponun çözümü — ASLA fırlatmaz.
 *
 * - `window` yoksa: gerçekten tarayıcı yok, bellek deposu meşrudur.
 * - `window` var ama `localStorage` erişimi reddediliyor/yok: kullanılamaz depo
 *   döner (her erişimde tipli hata). Sessiz bellek fallback'i YAPILMAZ.
 */
export function resolveStorage(): StorageLike {
  if (typeof window === 'undefined') return ssrMemory;
  try {
    const ls = window.localStorage;
    if (!ls) return new UnavailableStorage(new Error('window.localStorage tanımlı değil'));
    return ls;
  } catch (err) {
    return new UnavailableStorage(err);
  }
}

/**
 * Yazılabilirlik yoklaması. Yalnızca `setItem`'a bakmak yetmez: sonradan
 * silinemeyen çöp anahtar bırakan yarı kırık bir depo "sağlam" sayılırdı.
 * Sorun varsa hata döner (fırlatmaz).
 */
function probeWritable(storage: StorageLike): Error | null {
  try {
    storage.setItem(PROBE_KEY, '1');
  } catch (err) {
    return err instanceof Error ? err : new Error(String(err));
  }
  try {
    storage.removeItem(PROBE_KEY);
  } catch (err) {
    return err instanceof Error ? err : new Error(String(err));
  }
  return null;
}

/**
 * Yazılabilirliği DOĞRULANMIŞ depo. Kalıcılık kullanılamıyorsa belleğe düşmek
 * yerine fırlatır — çağıran engeli görünür kılmak zorundadır.
 */
export function safeStorage(): StorageLike {
  const storage = resolveStorage();
  const err = probeWritable(storage);
  if (err) throw err;
  return storage;
}

/** Tohum kabul politikası: ilk açılışta seed yazmak meşru mu? */
export type SeedAdmission = () => boolean;

/**
 * localStorage tabanlı, Zod ile doğrulanan repository.
 * UI bu sınıfı doğrudan kullanmaz; service katmanı arkasındadır.
 */
export class LocalStorageRepository<T extends Entity> implements Repository<T> {
  private readonly storage: StorageLike;
  private readonly quarantineKey: string;
  /**
   * Depo kullanılamazlığı YAPIŞKANDIR ve construction'da belirlenir. Sonradan
   * yoklamayı tekrarlamak, kurulum anında kaybedilen yazmaları görünmez kılar.
   */
  private readonly unavailable: Error | null;
  /** Bozukluk verdict'i ham bayt'lara göre önbelleklenir — canlı ama tekrarsız. */
  private cache: { raw: string | null; value: RepositoryReadiness<T> } | null = null;

  constructor(
    private readonly key: string,
    private readonly schema: z.ZodType<T[]>,
    private readonly seed: () => T[],
    private readonly itemSchema?: z.ZodType<T>,
    private readonly admitSeed?: SeedAdmission,
  ) {
    this.quarantineKey = `${key}.quarantine`;
    this.storage = resolveStorage();
    this.unavailable = probeWritable(this.storage);
    if (this.unavailable) return;
    this.ensure();
    // Hazırlık AÇILIŞTA belirlenir: bozuk yükün yedeklenmesi, sorunu ilk gören
    // anın koşullarında denenmelidir. Yedeklemeyi ilk sorgulamaya ertelemek,
    // o an geçmiş olan bir kota/izin hatasını "başarılı yedek" gibi gösterirdi.
    this.getReadiness();
  }

  /**
   * İlk açılış tohumlaması. MEVCUT ham veri hiçbir koşulda yeniden yazılmaz —
   * normalizasyon adına bile: kullanıcının bayt'ları kanoniktir.
   */
  private ensure(): void {
    let raw: string | null;
    try {
      raw = this.storage.getItem(this.key);
    } catch {
      return;
    }
    if (raw != null) return;
    // Politika kapalıysa seed ÜRETECİ hiç çağrılmaz: engelliyken "boş ama
    // geçerli" bir başlangıç yazmak, taşınmamış kullanıcı verisini görünmez kılar.
    if (this.admitSeed && !this.admitSeed()) return;
    try {
      this.storage.setItem(this.key, JSON.stringify(this.seed(), null, 2));
    } catch {
      /* tohum yazılamadı; hazırlık yine de incelenebilir kalır */
    }
  }

  private blocked(
    reason: RepositoryBlockReason,
    salvageable: T[],
    quarantine: RepositoryQuarantineOutcome = { status: 'not-attempted' },
  ): RepositoryReadiness<T> {
    return {
      status: 'blocked',
      reason,
      quarantineKey: this.quarantineKey,
      quarantine,
      salvageable,
    };
  }

  /** Ham veriyi sakla — kullanıcı inceleyebilsin. Yazılamazsa dürüstçe bildir. */
  private quarantine(raw: string): RepositoryQuarantineOutcome {
    try {
      this.storage.setItem(this.quarantineKey, raw);
      return { status: 'stored', key: this.quarantineKey };
    } catch (err) {
      return {
        status: 'failed',
        key: this.quarantineKey,
        error: new RepositoryWriteError(this.quarantineKey, err),
      };
    }
  }

  /** Bozuk yükten öğe bazında kurtarılabilenler — yalnızca incelenmek üzere. */
  private salvage(raw: string): T[] {
    if (!this.itemSchema) return [];
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return [];
    }
    if (!Array.isArray(json)) return [];
    const out: T[] = [];
    for (const candidate of json) {
      const parsed = this.itemSchema.safeParse(candidate);
      if (parsed.success) out.push(parsed.data);
    }
    return out;
  }

  /**
   * Tohumlamayı yeniden dener — YALNIZCA anahtar gerçekten yoksa.
   *
   * Anahtar dışarıdan silinmişse (başka bir sekme, kullanıcı temizliği) ya da
   * kurulum anında katman engelli olduğu için hiç yazılmamışsa, koleksiyon aksi
   * hâlde kalıcı olarak boş kalırdı. `ensure()` sözleşmesi burada da geçerlidir:
   * MEVCUT ham veri hiçbir koşulda yeniden yazılmaz ve tohum izni yine sorulur.
   */
  ensureSeeded(): void {
    if (this.unavailable) return;
    this.ensure();
  }

  /** Deponun dışa açık hazırlık durumu — engel bu yüzeyden incelenebilir. */
  getReadiness(): RepositoryReadiness<T> {
    if (this.unavailable) return this.blocked('storage-unavailable', []);

    let raw: string | null;
    try {
      raw = this.storage.getItem(this.key);
    } catch {
      return this.blocked('storage-unavailable', []);
    }

    if (this.cache && this.cache.raw === raw) return this.cache.value;

    const value: RepositoryReadiness<T> =
      raw == null || this.parse(raw) !== null
        ? { status: 'ready' }
        : this.blocked('corrupt-payload', this.salvage(raw), this.quarantine(raw));
    this.cache = { raw, value };
    return value;
  }

  /**
   * Ayrıştırma ve bozukluk ölçütü.
   *
   * Bozuk sayılan üç hâl vardır: JSON hiç ayrıştırılamaz, kök tip dizi değildir,
   * ya da ÖĞE ŞEMASI VERİLMİŞKEN bir öğe o şemadan geçmez.
   *
   * Öğe şeması VERİLMEMİŞSE (kalemler/kararlar koleksiyonları bunu bilerek
   * `undefined` bırakır) tek tek kayıtların koleksiyon şemasına uymaması
   * bozukluk değildir: bunlar taşınmayı bekleyen eski sürüm kayıtları olabilir
   * ve engel ilan etmek, taşımanın kendisini imkânsız kılardı. Ham dizi olduğu
   * gibi taşınır — hiçbir alan düşürülmez.
   */
  private parse(raw: string): T[] | null {
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!Array.isArray(json)) return null;
    const parsed = this.schema.safeParse(json);
    if (parsed.success) return parsed.data;
    if (!this.itemSchema) return json as T[];
    return json.every((entry) => this.itemSchema!.safeParse(entry).success)
      ? (json as T[])
      : null;
  }

  /** Okuma yolu: engelli durumda bozuk veri kalıcı veriymiş gibi SUNULMAZ. */
  private read(): T[] {
    if (this.getReadiness().status === 'blocked') return [];
    let raw: string | null;
    try {
      raw = this.storage.getItem(this.key);
    } catch {
      return [];
    }
    if (raw == null) return [];
    return this.parse(raw) ?? [];
  }

  /** Her mutasyonun kapısı: engelliyse tipli hata, sessiz/sahte başarı yok. */
  private readForWrite(): T[] {
    const readiness = this.getReadiness();
    if (readiness.status === 'blocked') {
      throw new RepositoryBlockedError(this.key, readiness.reason);
    }
    return this.read();
  }

  private write(items: T[]): void {
    try {
      this.storage.setItem(this.key, JSON.stringify(items, null, 2));
    } catch (err) {
      throw new RepositoryWriteError(this.key, err);
    }
  }

  list(): T[] {
    return this.read();
  }

  get(id: string): T | undefined {
    return this.read().find((x) => x.id === id);
  }

  create(item: T): T {
    const items = this.readForWrite();
    items.push(item);
    this.write(items);
    return item;
  }

  update(id: string, patch: Partial<T>): T {
    const items = this.readForWrite();
    const idx = items.findIndex((x) => x.id === id);
    if (idx < 0) throw new Error(`Kayıt bulunamadı: ${id}`);
    const next = { ...items[idx], ...patch, id } as T;
    items[idx] = next;
    this.write(items);
    return next;
  }

  remove(id: string): void {
    const items = this.readForWrite();
    this.write(items.filter((x) => x.id !== id));
  }

  replaceAll(items: T[]): void {
    this.readForWrite();
    this.write(items);
  }
}
