import { useSyncExternalStore } from 'react';
import {
  RepositoryBlockedError,
  RepositoryWriteError,
  resolveStorage,
  safeStorage,
  type RepositoryQuarantineOutcome,
  type RepositoryReadiness,
  type StorageLike,
} from '../repositories/repository';
import {
  assumptionsStateSchema,
  userAssumptionSchema,
  type AssumptionsStatePayload,
  type ModuleAssumptionsPayload,
} from '../schemas/financeAssumption';
import { assertRuntimeWritable, registerRepositoryReadiness } from './runtimeReadiness';

/**
 * Kullanıcı tarafından girilen finans varsayımları.
 *
 * KURALLAR
 *  - Kanonik veri (financeModules / financeSource) ASLA mutasyona uğramaz;
 *    bu depo tamamen ayrı bir ad alanında yaşar.
 *  - Varsayılan değer YOKTUR: girilmemiş alan boştur, uydurma sayı üretilmez.
 *  - Girilen değer daima "KULLANICI VARSAYIMI — doğrulanmamış" olarak sunulur;
 *    hiçbir koşulda gerçekleşen (actual) veya kanonik sayılmaz.
 *  - Ham metin girilmesi türev çıktının blokesini KALDIRMAZ (bkz. financeService).
 *
 * KAYIPSIZLIK (P4A)
 * Bu depo kullanıcının ELLE girdiği tek veridir; kanonik kaynak gibi yeniden
 * üretilemez. Bu yüzden okunamayan bir yük sessizce boş duruma düşürülüp
 * sonraki kayıtla EZİLMEZ: ham bayt'lar yerinde bırakılır, `<key>.quarantine`
 * altına yedeklenmeye çalışılır ve durum `getAssumptionsReadiness()` ile
 * incelenebilir kalır. Kalıcılık kararı (tarayıcı deposu gerçekten kullanılabilir
 * mi) repository katmanıyla AYNI yerden verilir — iki farklı karar, kullanıcının
 * hangi verisinin kalıcı olduğunu bilememesi demektir.
 *
 * Bu katman yalnızca tarayıcı içi kalıcılığı yönetir. Sunucu tarafı işlem
 * (transaction), RBAC veya değiştirilemez denetim kaydı İDDİA ETMEZ.
 */
export const ASSUMPTIONS_STORAGE_KEY = 'arsam.finance.assumptions.v1';

/** Ham verinin aynen korunduğu yedek anahtar. */
const QUARANTINE_KEY = `${ASSUMPTIONS_STORAGE_KEY}.quarantine`;

export interface UserAssumption {
  /** Ham kullanıcı metni — sayıya çevrilmez, hesaba sokulmaz. */
  value: string;
  updatedAt: string;
  enteredBy: string;
}

export type ModuleAssumptions = Record<string, UserAssumption>;
export type AssumptionsState = Record<string, ModuleAssumptions>;

/** Bozuk yükten öğe bazında kurtarılabilen girdi — kanonik veriye YAZILMAZ. */
export interface SalvageableAssumption {
  moduleId: string;
  key: string;
  value: string;
}

export type AssumptionsReadiness = RepositoryReadiness<SalvageableAssumption>;

const listeners = new Set<() => void>();
let snapshot: AssumptionsState | null = null;

function emit(): void {
  listeners.forEach((l) => l());
}

// ---- Ayrıştırma / doğrulama ------------------------------------------------

/**
 * Doğrulanmış yükü SUNUM biçimine indirger. `updatedAt`/`enteredBy` eksikse
 * tamamlanır (eski yazımlar bu alanları taşımayabilir); boş değerli girdi
 * gösterilmez — sessizce varsayılan üretilmediği gibi boş kayıt da sunulmaz.
 *
 * DİKKAT: bu, OKUMA görünümüdür ve kayıplıdır — yönetilmeyen eski alanları ve
 * boş değerli girdileri düşürür. Kalıcı katmana ASLA bu biçim yazılmaz; yazma
 * yolu ham (passthrough) yükü taşır. İkisi karıştırılırsa, bir modülü kaydetmek
 * komşu modüllerin kullanıcı verisini sessizce yok eder.
 */
function normalize(payload: AssumptionsStatePayload): AssumptionsState {
  const out: AssumptionsState = {};
  for (const [moduleId, entries] of Object.entries(payload)) {
    const mod: ModuleAssumptions = {};
    for (const [key, entry] of Object.entries(entries)) {
      if (entry.value.trim() === '') continue;
      mod[key] = {
        value: entry.value,
        updatedAt: entry.updatedAt ?? '',
        enteredBy: entry.enteredBy ?? 'Kullanıcı',
      };
    }
    if (Object.keys(mod).length > 0) out[moduleId] = mod;
  }
  return out;
}

/**
 * Ayrıştırma HAM yükü döndürür — indirgenmiş görünümü değil.
 *
 * Şema `passthrough` olduğu için doğrulamadan geçen yük, bu katmanın
 * YÖNETMEDİĞİ eski alanları da taşır. Bunlar kullanıcının yeniden üretilemeyen
 * verisidir: doğrulama sınırından geçerken düşürülmezler.
 */
type ParseResult = { ok: true; payload: AssumptionsStatePayload } | { ok: false };

function parseRaw(raw: string): ParseResult {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false };
  }
  const parsed = assumptionsStateSchema.safeParse(json);
  return parsed.success ? { ok: true, payload: parsed.data } : { ok: false };
}

/** Bozuk yükten geçerli girdileri çıkarır (yazmadan; yalnızca incelenmek üzere). */
function salvage(raw: string): SalvageableAssumption[] {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return [];
  }
  if (json == null || typeof json !== 'object' || Array.isArray(json)) return [];

  const out: SalvageableAssumption[] = [];
  for (const [moduleId, entries] of Object.entries(json as Record<string, unknown>)) {
    if (entries == null || typeof entries !== 'object' || Array.isArray(entries)) continue;
    for (const [key, candidate] of Object.entries(entries as Record<string, unknown>)) {
      const entry = userAssumptionSchema.safeParse(candidate);
      if (entry.success && entry.data.value.trim() !== '') {
        out.push({ moduleId, key, value: entry.data.value });
      }
    }
  }
  return out;
}

/**
 * Ham veriyi sakla — kullanıcı inceleyebilsin. Yazma başarısız olursa (kota/izin)
 * sonuç tipli hatayla bildirilir: başarılıymış gibi davranılmaz. Kanonik ham veri
 * her iki hâlde de yerinde kalır.
 */
function quarantine(storage: StorageLike, raw: string): RepositoryQuarantineOutcome {
  try {
    storage.setItem(QUARANTINE_KEY, raw);
    return { status: 'stored', key: QUARANTINE_KEY };
  } catch (err) {
    return {
      status: 'failed',
      key: QUARANTINE_KEY,
      error: new RepositoryWriteError(QUARANTINE_KEY, err),
    };
  }
}

function blockedReadiness(
  reason: 'corrupt-payload' | 'storage-unavailable',
  salvageable: SalvageableAssumption[],
  outcome: RepositoryQuarantineOutcome = { status: 'not-attempted' },
): AssumptionsReadiness {
  return {
    status: 'blocked',
    reason,
    quarantineKey: QUARANTINE_KEY,
    quarantine: outcome,
    salvageable,
  };
}

// ---- Hazırlık --------------------------------------------------------------

/**
 * Verdict ham bayt'lara göre önbelleklenir: bayt'lar değişmedikçe yeniden
 * ayrıştırma ve yeniden karantina yapılmaz. Depo kullanılamaz durumdayken
 * önbelleğe ALINMAZ — bu durum geçicidir ve yapışkan bir engel bırakmamalıdır.
 */
let readinessCache: { raw: string | null; value: AssumptionsReadiness } | null = null;

/**
 * Deponun dışa açık hazırlık durumu. Küresel çalışma zamanı hazırlığı bu
 * kaynağı okur (bkz. store.ts) — engel yalnızca finans sayfasına gezildiğinde
 * değil, uygulama açılır açılmaz görünür olur.
 */
export function getAssumptionsReadiness(): AssumptionsReadiness {
  const storage = resolveStorage();

  let raw: string | null;
  try {
    raw = storage.getItem(ASSUMPTIONS_STORAGE_KEY);
  } catch {
    // Tarayıcı kalıcılığı var ama kullanılamıyor — belleğe sessizce DÜŞÜLMEZ.
    return blockedReadiness('storage-unavailable', []);
  }

  if (readinessCache && readinessCache.raw === raw) return readinessCache.value;

  if (raw == null) {
    // Okunacak veri yok: kalıcılığın çalıştığı ancak yazılabilirlik yoklamasıyla
    // anlaşılır. Veri VARSA yoklama yapılmaz — o durumda geçici bir kota hatası
    // "depo kullanılamıyor" diye yanlış sınıflandırılır ve gerçek yazma hatası
    // kendi tipli hâliyle yüzeye çıkamazdı.
    try {
      safeStorage().getItem(ASSUMPTIONS_STORAGE_KEY);
    } catch {
      return blockedReadiness('storage-unavailable', []);
    }
  }

  const value: AssumptionsReadiness =
    raw == null || parseRaw(raw).ok
      ? { status: 'ready' }
      : blockedReadiness('corrupt-payload', salvage(raw), quarantine(storage, raw));

  readinessCache = { raw, value };
  return value;
}

/**
 * Katman küresel hazırlığa BU MODÜLÜN değerlendirilmesinde bağlanır — tıpkı
 * SMART hedef deposunun kendi katmanını sahiplendiği gibi.
 *
 * Kaydın yeri davranışsaldır, üslup değil: tohum izni (`isRuntimeWritable`)
 * depo constructor'larında sorulur ve ES modül değerlendirme sırası bu soruyu
 * kimin yanıtladığını belirler. Kayıt çağıran modülün gövdesinde yapılsaydı,
 * ondan ÖNCE değerlendirilen her depo (SMART hedefler dâhil) finans varsayımı
 * engelini GÖRMEDEN tohum yazardı. Sahiplik veriyi tutan modülde olduğunda
 * sıra, giriş noktasından bağımsız olarak doğrudur.
 */
registerRepositoryReadiness('financeAssumptions', getAssumptionsReadiness);

// ---- Okuma -----------------------------------------------------------------

/**
 * Okuma yolu hata FIRLATMAZ. Depo kullanılamıyorsa veya veri okunamıyorsa boş
 * durum döner — bozuk veri geçerliymiş gibi SUNULMAZ ve üzerine hiçbir şey
 * yazılmaz; nedeni `getAssumptionsReadiness()` üzerinden okunur.
 */
export function readAssumptions(): AssumptionsState {
  let raw: string | null;
  try {
    raw = resolveStorage().getItem(ASSUMPTIONS_STORAGE_KEY);
  } catch {
    return {};
  }
  if (raw == null) return {};
  const parsed = parseRaw(raw);
  return parsed.ok ? normalize(parsed.payload) : {};
}

export function getModuleAssumptions(moduleId: string): ModuleAssumptions {
  return readAssumptions()[moduleId] ?? {};
}

// ---- Yazma -----------------------------------------------------------------

/**
 * Her mutasyonun zorunlu kapısı. Küresel hazırlık verilmemişse — taşıma,
 * herhangi bir repository katmanı ya da bu depo engelliyse — yazma tipli hatayla
 * kapanır. Bu KASITLI olarak geniştir: veri katmanının bütünlüğü doğrulanmamışken
 * "yalnızca varsayımlar" yazmak da güvenli değildir.
 */
function storageForWrite(action: string): StorageLike {
  assertRuntimeWritable(action);
  return resolveStorage();
}

/**
 * Yazmadan önce kanonik veriyi oku. Okunamıyorsa yedekle ve KAPAN — bozuk ham
 * bayt'ların üzerine ne seed, ne boş durum, ne de yeni girdi yazılır.
 *
 * HAM yük döner: kaydetme, okunan yükün üzerine kurulur ve geri yazılır. Burada
 * indirgenmiş görünüm döndürülseydi, tek bir modülü kaydetmek dokunulmamış
 * modüllerin eski alanlarını ve boş değerli girdilerini silerdi.
 */
function readForWrite(storage: StorageLike): AssumptionsStatePayload {
  let raw: string | null;
  try {
    raw = storage.getItem(ASSUMPTIONS_STORAGE_KEY);
  } catch (err) {
    throw new RepositoryWriteError(ASSUMPTIONS_STORAGE_KEY, err);
  }
  if (raw == null) return {};

  const parsed = parseRaw(raw);
  if (parsed.ok) return parsed.payload;

  readinessCache = {
    raw,
    value: blockedReadiness('corrupt-payload', salvage(raw), quarantine(storage, raw)),
  };
  throw new RepositoryBlockedError(ASSUMPTIONS_STORAGE_KEY, 'corrupt-payload');
}

/**
 * Girdisi KALMAYAN modül haritalarını atar — boş kayıt tutulmaz.
 *
 * Ölçüt girdi SAYISIDIR, girdilerin değeri değil: değeri boş olan ama var olan
 * bir girdi kullanıcının bilinçli kaydıdır ve modülü "boş" yapmaz.
 */
function clean(state: AssumptionsStatePayload): AssumptionsStatePayload {
  const out: AssumptionsStatePayload = {};
  for (const [moduleId, entries] of Object.entries(state)) {
    if (Object.keys(entries).length > 0) out[moduleId] = entries;
  }
  return out;
}

/**
 * Kalıcı yazma. Başarısızlık (kota/izin) tipli hataya çevrilir ve önbellek,
 * anlık görüntü ve durum güncellenMEZ: çağıran sahte başarı görmez.
 *
 * Kalıcı katmana HAM yük yazılır; React anlık görüntüsü ise sunum görünümüdür.
 */
function persist(storage: StorageLike, cleaned: AssumptionsStatePayload): void {
  try {
    if (Object.keys(cleaned).length === 0) storage.removeItem(ASSUMPTIONS_STORAGE_KEY);
    else storage.setItem(ASSUMPTIONS_STORAGE_KEY, JSON.stringify(cleaned));
  } catch (err) {
    throw new RepositoryWriteError(ASSUMPTIONS_STORAGE_KEY, err);
  }
  readinessCache = null;
  snapshot = normalize(cleaned);
  emit();
}

/**
 * Bir modülün varsayımlarını kaydeder. Boş/boşluk değerler girdiyi SİLER
 * (sessizce varsayılan üretilmez).
 *
 * KAPSAM: yalnızca `values` içinde AÇIKÇA gönderilen anahtarlar değişir.
 * Gönderilmeyen girdiler, diğer modüller ve bu katmanın yönetmediği eski
 * alanlar ham hâliyle taşınır — kaydetme bir birleştirmedir, yeniden yazma
 * değil. Uydurma varsayılan, gerçekleşen (actual), kur/oran/tutar ya da
 * kanonik değer ÜRETİLMEZ; yalnızca kullanıcının girdiği metin saklanır.
 */
export function saveModuleAssumptions(
  moduleId: string,
  values: Record<string, string>,
  enteredBy = 'Kullanıcı',
): void {
  const storage = storageForWrite('finans varsayımı kaydet');
  const state = readForWrite(storage);

  const existing: ModuleAssumptionsPayload = { ...(state[moduleId] ?? {}) };
  const at = new Date().toISOString();
  for (const [key, raw] of Object.entries(values)) {
    const v = (raw ?? '').trim();
    if (v === '') {
      // AÇIKÇA boşaltılan girdi silinir — mevcut davranış. Silme yalnızca bu
      // anahtara aittir; gönderilmeyen boş değerli girdiler süpürülmez.
      delete existing[key];
      continue;
    }
    // Var olan kayıt ÜZERİNE yazılmaz, güncellenir: yönetilmeyen eski alanlar
    // (ör. taşınmış kaynak notu) korunurken yalnızca yönetilen alanlar değişir.
    existing[key] = { ...existing[key], value: v, updatedAt: at, enteredBy };
  }

  const next: AssumptionsStatePayload = { ...state };
  if (Object.keys(existing).length === 0) delete next[moduleId];
  else next[moduleId] = existing;

  persist(storage, clean(next));
}

/** Yalnızca verilen modülün girdilerini temizler. */
export function resetModuleAssumptions(moduleId: string): void {
  const storage = storageForWrite('finans varsayımı sıfırla');
  const state = readForWrite(storage);

  if (!(moduleId in state)) {
    // Silinecek bir şey yok; kanonik anahtara gereksiz yazma yapılmaz.
    snapshot = normalize(state);
    emit();
    return;
  }

  const next = { ...state };
  delete next[moduleId];
  persist(storage, clean(next));
}

// ---- React bağlayıcı -------------------------------------------------------

function getSnapshot(): AssumptionsState {
  if (snapshot == null) snapshot = readAssumptions();
  return snapshot;
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

const EMPTY: ModuleAssumptions = Object.freeze({});

export function useModuleAssumptions(moduleId: string): ModuleAssumptions {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return state[moduleId] ?? EMPTY;
}

/** Test/depo dışı değişikliklerden sonra önbelleği tazeler. */
export function refreshAssumptions(): void {
  readinessCache = null;
  snapshot = readAssumptions();
  emit();
}
