/**
 * localStorage sürümlü migration — KAYIPSIZ ve ATOMİK.
 *
 * SÖZLEŞME
 *  - Mevcut veri hiçbir engel yolunda silinmez, sıfırlanmaz veya seed ile ezilmez.
 *  - Bozuk kaynakta sürüm İLERLETİLMEZ; taşıma yeniden denenebilir kalır.
 *  - Çok anahtarlı yazma atomiktir: kısmi yazma birebir ham bayt'lara geri alınır.
 *  - Sürüm anahtarı EN SON yazılır; veri anahtarlarından önce ilerletilmez.
 *  - Sonuç asla sessiz `null` değildir: çağıran hazırlığı gözlemleyebilmelidir.
 *  - Var olmayan anahtar hiçbir aşamada maddileşmez (boş dizi yazılmaz);
 *    ilk açılış tohumlaması repository katmanının işidir.
 */
export const STORAGE_VERSION = 3;

const ITEMS_KEY = 'arsam.items.v1';
const DECISIONS_KEY = 'arsam.decisions.v1';
const VERSION_KEY = 'arsam.storageVersion';

export interface MigrationResult {
  storageVersion: number;
  items: any[];
  decisions: any[];
  errors: string[];
}

/** v2 — stratejik yönetişim bağlantıları. */
const V2_ITEM_LINKS = {
  gateIds: [] as string[],
  governanceDecisionIds: [] as string[],
  riskIds: [] as string[],
  evidenceIds: [] as string[],
  deliverableIds: [] as string[],
};
const V2_DECISION_LINKS = { gateIds: [] as string[] };

/** v3 — strateji iddiaları ve harcama/onay zinciri bağlantıları. */
const V3_ITEM_LINKS = {
  ...V2_ITEM_LINKS,
  claimIds: [] as string[],
  approvalRequestIds: [] as string[],
};
const V3_DECISION_LINKS = {
  ...V2_DECISION_LINKS,
  claimIds: [] as string[],
  approvalRequestIds: [] as string[],
};

/**
 * v1/v2 → v3. Mevcut cevaplar/checklist/kararlar ve BİLİNMEYEN kullanıcı
 * alanları korunur; yalnızca eksik bağlantı alanlarına güvenli default atanır
 * (yayılma sırası: default ÖNCE, mevcut kayıt SONRA — mevcut değer ezilmez).
 * Bozuk veri kaybı yerine hata listesi döner.
 */
export function migrateStorage(raw: Record<string, string | null>): MigrationResult {
  const errors: string[] = [];
  const parse = (key: string): any[] => {
    const s = raw[key];
    if (s == null) return [];
    try {
      const v = JSON.parse(s);
      if (!Array.isArray(v)) {
        errors.push(`Bozuk veri: ${key} (kök tip dizi değil — korunması için export edin)`);
        return [];
      }
      return v;
    } catch {
      errors.push(`Bozuk veri: ${key} (korunması için export edin)`);
      return [];
    }
  };

  const items = parse(ITEMS_KEY).map((i) => ({ ...V3_ITEM_LINKS, ...i }));
  const decisions = parse(DECISIONS_KEY).map((d) => ({ ...V3_DECISION_LINKS, ...d }));

  return { storageVersion: STORAGE_VERSION, items, decisions, errors };
}

// ---- Gözlemlenebilir taşıma sonucu ----------------------------------------

export type MigrationStage =
  | 'read-version'
  | 'read-data'
  | 'transform'
  | 'write-items'
  | 'write-decisions'
  | 'write-version'
  | 'rollback';

/**
 * Geri alma sonucu. Üç durum ASLA tek cümleye indirgenmez: hiç yazma
 * başlamadıysa geri alma iddia edilmez, geri alma kırıldıysa bütünlük
 * "doğrulanmış değildir".
 */
export type MigrationRollback =
  | { status: 'not-needed'; keys: string[]; restored: string[] }
  | { status: 'restored'; keys: string[]; restored: string[] }
  | { status: 'failed'; keys: string[]; restored: string[]; error: unknown };

interface OutcomeBase {
  errors: string[];
  currentVersion: number | null;
  sourceVersion: number | null;
  targetVersion: number;
}

export type StorageMigrationOutcome =
  | (OutcomeBase & { status: 'current' })
  | (OutcomeBase & { status: 'migrated'; result?: MigrationResult })
  | (OutcomeBase & {
      status: 'blocked';
      stage: MigrationStage;
      reason: string;
      error: unknown;
      rollback: MigrationRollback;
      result?: MigrationResult;
    });

/** Tarayıcı kalıcılığı hiç yokken bildirilen engel — bootstrap yolu kullanır. */
export function storageUnavailableOutcome(error: unknown): StorageMigrationOutcome {
  return {
    status: 'blocked',
    stage: 'read-version',
    reason: 'storage-unavailable',
    error,
    errors: ['Tarayıcı kalıcı deposu kullanılamıyor'],
    rollback: { status: 'not-needed', keys: [], restored: [] },
    currentVersion: null,
    sourceVersion: null,
    targetVersion: STORAGE_VERSION,
  };
}

interface WrittenKey {
  key: string;
  previous: string;
}

function blocked(
  stage: MigrationStage,
  reason: string,
  error: unknown,
  currentVersion: number | null,
  errors: string[],
  rollback: MigrationRollback = { status: 'not-needed', keys: [], restored: [] },
  result?: MigrationResult,
): StorageMigrationOutcome {
  return {
    status: 'blocked',
    stage,
    reason,
    error,
    errors,
    rollback,
    currentVersion,
    sourceVersion: currentVersion,
    targetVersion: STORAGE_VERSION,
    result,
  };
}

/**
 * Kısmi yazmayı birebir geri alır. YALNIZCA gerçekten yazılmış anahtarlara
 * dokunur: başta var olmayan bir anahtar geri almada da maddileşmez, silinmeye
 * çalışılmaz.
 */
function rollbackAndBlock(
  storage: Storage,
  stage: MigrationStage,
  error: unknown,
  written: WrittenKey[],
  currentVersion: number | null,
  errors: string[],
  result?: MigrationResult,
): StorageMigrationOutcome {
  const keys = written.map((w) => w.key);
  if (written.length === 0) {
    return blocked(stage, 'write-failed', error, currentVersion, errors, {
      status: 'not-needed',
      keys: [],
      restored: [],
    }, result);
  }
  const restored: string[] = [];
  for (const w of written) {
    try {
      storage.setItem(w.key, w.previous);
      restored.push(w.key);
    } catch (rollbackError) {
      // Geri almanın kendisi kırıldı: bütünlük doğrulanmış DEĞİLDİR.
      return blocked(
        'rollback',
        'rollback-failed',
        error,
        currentVersion,
        errors,
        { status: 'failed', keys, restored, error: rollbackError },
        result,
      );
    }
  }
  return blocked(
    stage,
    'write-failed',
    error,
    currentVersion,
    errors,
    { status: 'restored', keys, restored },
    result,
  );
}

/**
 * Migration'ı localStorage üzerinde uygular.
 *
 * Sonuç her zaman tiplidir; `null` dönmez. Herhangi bir engelde kaynak veri
 * olduğu gibi korunur ve depo sürümü ilerletilmez.
 */
export function runStorageMigration(storage: Storage): StorageMigrationOutcome {
  // --- aşama: sürüm okuma -------------------------------------------------
  let rawVersion: string | null;
  try {
    rawVersion = storage.getItem(VERSION_KEY);
  } catch (error) {
    return blocked('read-version', 'version-read-failed', error, null, [
      'Depo sürümü okunamadı',
    ]);
  }

  let current: number;
  if (rawVersion == null) {
    // YALNIZCA sürüm anahtarının yokluğu eski v1 anlamına gelir.
    current = 1;
  } else {
    const parsed = Number(rawVersion);
    if (!Number.isInteger(parsed) || parsed < 1) {
      return blocked(
        'read-version',
        'invalid-version',
        new Error(`Depo sürümü okunamadı: "${rawVersion}"`),
        null,
        [`Geçersiz depo sürümü: "${rawVersion}"`],
      );
    }
    current = parsed;
  }

  if (current > STORAGE_VERSION) {
    return blocked(
      'read-version',
      'unsupported-future-version',
      new Error(`Desteklenmeyen ileri depo sürümü: ${current}`),
      current,
      [`Depo sürümü ${current}, bu sürüm en fazla ${STORAGE_VERSION} destekliyor`],
    );
  }

  if (current === STORAGE_VERSION) {
    return {
      status: 'current',
      errors: [],
      currentVersion: current,
      sourceVersion: current,
      targetVersion: STORAGE_VERSION,
    };
  }

  // --- aşama: veri okuma --------------------------------------------------
  let rawItems: string | null;
  let rawDecisions: string | null;
  try {
    rawItems = storage.getItem(ITEMS_KEY);
    rawDecisions = storage.getItem(DECISIONS_KEY);
  } catch (error) {
    return blocked('read-data', 'data-read-failed', error, current, ['Kaynak veri okunamadı']);
  }

  // --- aşama: dönüşüm -----------------------------------------------------
  const result = migrateStorage({ [ITEMS_KEY]: rawItems, [DECISIONS_KEY]: rawDecisions });
  if (result.errors.length > 0) {
    return blocked(
      'transform',
      'corrupt-source',
      new Error(result.errors.join('; ')),
      current,
      result.errors,
      { status: 'not-needed', keys: [], restored: [] },
      result,
    );
  }

  // --- aşama: veri yazma (yalnızca VAR OLAN anahtarlar) -------------------
  const plan: Array<{ key: string; raw: string | null; stage: MigrationStage; value: any[] }> = [
    { key: ITEMS_KEY, raw: rawItems, stage: 'write-items', value: result.items },
    { key: DECISIONS_KEY, raw: rawDecisions, stage: 'write-decisions', value: result.decisions },
  ];

  const written: WrittenKey[] = [];
  for (const step of plan) {
    if (step.raw == null) continue; // olmayan anahtar maddileşmez
    try {
      storage.setItem(step.key, JSON.stringify(step.value, null, 2));
      written.push({ key: step.key, previous: step.raw });
    } catch (error) {
      return rollbackAndBlock(
        storage,
        step.stage,
        error,
        written,
        current,
        [`Yazma reddedildi: ${step.key}`],
        result,
      );
    }
  }

  // --- aşama: sürüm yazma (EN SON) ---------------------------------------
  try {
    storage.setItem(VERSION_KEY, String(STORAGE_VERSION));
  } catch (error) {
    return rollbackAndBlock(
      storage,
      'write-version',
      error,
      written,
      current,
      [`Yazma reddedildi: ${VERSION_KEY}`],
      result,
    );
  }

  return {
    status: 'migrated',
    errors: [],
    currentVersion: STORAGE_VERSION,
    sourceVersion: current,
    targetVersion: STORAGE_VERSION,
    result,
  };
}
