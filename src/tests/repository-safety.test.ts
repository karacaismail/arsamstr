import { describe, it, expect, vi, afterEach } from 'vitest';
import { z } from 'zod';
import { LocalStorageRepository } from '../repositories/repository';

/**
 * Repository güvenlik sözleşmesi.
 *
 * Buradaki testler gerçek `LocalStorageRepository` davranışını jsdom
 * localStorage üzerinde çalıştırır. Hazırlık/engel durumu ve tipli hatalar
 * yalnızca gözlemlenebilir yüzeyden okunur (henüz var olmayan bir sembol
 * import edilmez), böylece RED yalnızca mevcut güvenlik boşluklarından doğar.
 */

const itemSchema = z.object({ id: z.string(), name: z.string() });
type Item = z.infer<typeof itemSchema>;
const arraySchema = z.array(itemSchema);

let keySeq = 0;
/** Her test kendi anahtarını kullanır — testler deterministiktir ve birbirini etkilemez. */
function freshKey(): string {
  keySeq += 1;
  return `arsam.test.repoSafety.${keySeq}`;
}

type ReadinessLike = {
  status?: string;
  reason?: string;
  quarantineKey?: string;
  quarantine?: { status?: string; key?: string; error?: unknown };
  salvageable?: unknown[];
};

/** Repository'nin dışa açık hazırlık durumu — engel bu yüzeyden incelenebilir olmalı. */
function readinessOf(repo: unknown): ReadinessLike {
  const probe = repo as { getReadiness?: () => ReadinessLike };
  expect(typeof probe.getReadiness, 'repository incelenebilir durum sunmalı').toBe('function');
  return probe.getReadiness!();
}

/** Fırlatılan hatayı döndürür; hiç fırlatılmadıysa null (sessiz/sahte başarı işareti). */
function thrown(fn: () => unknown): Error | null {
  try {
    fn();
    return null;
  } catch (e) {
    return e as Error;
  }
}

const seedOf =
  (...ids: string[]) =>
  (): Item[] =>
    ids.map((id) => ({ id, name: `seed-${id}` }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('LocalStorageRepository — veri güvenliği sözleşmesi', () => {
  it('S1. geçerli mevcut payload yalnızca construction yüzünden yeniden yazılmaz', () => {
    const key = freshKey();
    // Bilerek normalize edilmemiş ama şemaya göre GEÇERLİ ham veri:
    // girintili ve alan sırası ters. Construction bunu ezmemeli.
    const raw = '[\n  {\n    "name": "Alfa",\n    "id": "i1"\n  }\n]';
    window.localStorage.setItem(key, raw);

    const repo = new LocalStorageRepository<Item>(key, arraySchema, seedOf('s1'), itemSchema);

    expect(window.localStorage.getItem(key), 'ham kullanıcı verisi aynen kalmalı').toBe(raw);
    expect(readinessOf(repo).status).toBe('ready');
    expect(repo.list()).toEqual([{ id: 'i1', name: 'Alfa' }]);
    expect(repo.get('i1')?.name).toBe('Alfa');
  });

  it('S2. bozuk kanonik payload seed ile DEĞİŞTİRİLMEZ; karantinaya alınır ve engel raporlanır', () => {
    const key = freshKey();
    const raw = '{"bozuk": ';
    window.localStorage.setItem(key, raw);

    const repo = new LocalStorageRepository<Item>(key, arraySchema, seedOf('s1', 's2'), itemSchema);

    expect(window.localStorage.getItem(key), 'bozuk ham veri seed ile ezilmemeli').toBe(raw);
    expect(window.localStorage.getItem(`${key}.quarantine`)).toBe(raw);

    const state = readinessOf(repo);
    expect(state.status).toBe('blocked');
    expect(state.reason).toBe('corrupt-payload');
    expect(state.quarantineKey).toBe(`${key}.quarantine`);
  });

  it('S3. şema dışı kayıt içeren payload, kurtarma adına ham veriyi EZMEZ', () => {
    const key = freshKey();
    const raw = '[{"id":"ok1","name":"OK"},{"id":42}]';
    window.localStorage.setItem(key, raw);

    const repo = new LocalStorageRepository<Item>(key, arraySchema, seedOf('s1'), itemSchema);

    expect(window.localStorage.getItem(key), 'kısmi kurtarma kanonik veriyi yazmamalı').toBe(raw);

    const state = readinessOf(repo);
    expect(state.status).toBe('blocked');
    expect(state.reason).toBe('corrupt-payload');
    // Kurtarılabilir kayıtlar yalnızca incelenebilir; kanonik anahtara yazılmaz.
    expect(state.salvageable).toEqual([{ id: 'ok1', name: 'OK' }]);
  });

  it('S4. construction sonrası bozulmada create/update/remove/replaceAll fail-closed olur', () => {
    const key = freshKey();
    const repo = new LocalStorageRepository<Item>(key, arraySchema, seedOf('a'), itemSchema);
    expect(repo.list().map((x) => x.id)).toEqual(['a']);

    const corrupt = 'kesinlikle-json-degil';
    window.localStorage.setItem(key, corrupt);

    const mutations: Array<[string, () => unknown]> = [
      ['create', () => repo.create({ id: 'yeni', name: 'Yeni' })],
      ['update', () => repo.update('a', { name: 'Değişti' })],
      ['remove', () => repo.remove('a')],
      ['replaceAll', () => repo.replaceAll([{ id: 'b', name: 'B' }])],
    ];

    for (const [label, run] of mutations) {
      const err = thrown(run);
      expect(err, `${label} sessizce başarılı olmamalı`).toBeInstanceOf(Error);
      expect(err?.name, `${label} tipli engel hatası fırlatmalı`).toBe('RepositoryBlockedError');
      expect(window.localStorage.getItem(key), `${label} ham veriyi değiştirmemeli`).toBe(corrupt);
    }

    const state = readinessOf(repo);
    expect(state.status).toBe('blocked');
    expect(state.reason).toBe('corrupt-payload');
  });

  it('S5. storage yazma hatası tipli hatadır ve sahte başarı üretmez', () => {
    const key = freshKey();
    const repo = new LocalStorageRepository<Item>(key, arraySchema, seedOf('a'), itemSchema);
    const before = window.localStorage.getItem(key);
    expect(before).not.toBeNull();

    // jsdom'da localStorage bir WebIDL proxy'sidir; örnek üzerine tanımlanan
    // özellik depolanan bir anahtara dönüşür. Bu yüzden prototip metodu sarılır.
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('kota doldu', 'QuotaExceededError');
    });

    const err = thrown(() => repo.create({ id: 'yeni', name: 'Yeni' }));
    expect(err, 'kota hatasında create sessizce başarılı olmamalı').toBeInstanceOf(Error);
    expect(err?.name, 'yazma hatası tipli olmalı').toBe('RepositoryWriteError');
    spy.mockRestore();

    // Sahte başarı yok: kayıt ne ham veride ne de list() sonucunda.
    expect(window.localStorage.getItem(key)).toBe(before);
    expect(repo.list().map((x) => x.id)).toEqual(['a']);

    // Geçici storage hatası repository'yi kalıcı olarak kilitlemez.
    expect(repo.create({ id: 'yeni', name: 'Yeni' }).id).toBe('yeni');
    expect(repo.list().map((x) => x.id)).toEqual(['a', 'yeni']);
    expect(readinessOf(repo).status).toBe('ready');
  });

  it('S6. geçerli veride list/get/create/update/remove/replaceAll davranışı uyumlu kalır', () => {
    const key = freshKey();
    const repo = new LocalStorageRepository<Item>(key, arraySchema, seedOf('a', 'b'), itemSchema);

    expect(readinessOf(repo).status).toBe('ready');
    expect(repo.list().map((x) => x.id)).toEqual(['a', 'b']);
    expect(repo.get('b')?.name).toBe('seed-b');
    expect(repo.get('yok')).toBeUndefined();

    expect(repo.create({ id: 'c', name: 'C' })).toEqual({ id: 'c', name: 'C' });
    expect(repo.list().map((x) => x.id)).toEqual(['a', 'b', 'c']);

    expect(repo.update('b', { name: 'B2' })).toEqual({ id: 'b', name: 'B2' });
    expect(repo.get('b')?.name).toBe('B2');
    expect(thrown(() => repo.update('yok', { name: 'X' }))?.message).toMatch(/Kayıt bulunamadı/);

    repo.remove('a');
    expect(repo.list().map((x) => x.id)).toEqual(['b', 'c']);

    repo.replaceAll([{ id: 'z', name: 'Z' }]);
    expect(repo.list()).toEqual([{ id: 'z', name: 'Z' }]);

    // Kalıcılık: yeni örnek mevcut veriyi görür, seed'e düşmez.
    const reloaded = new LocalStorageRepository<Item>(key, arraySchema, seedOf('a', 'b'), itemSchema);
    expect(reloaded.list()).toEqual([{ id: 'z', name: 'Z' }]);
    expect(readinessOf(reloaded).status).toBe('ready');
  });

  it('S7. karantina yazılamazsa readiness bunu tipli hatayla dürüstçe bildirir', () => {
    const key = freshKey();
    const raw = '[{"id":"ok1","name":"OK"},bozuk';
    window.localStorage.setItem(key, raw);

    // YALNIZCA karantina anahtarına yazma başarısız olur; diğer anahtarlar
    // (safeStorage probe'u dâhil) gerçek uygulamaya devredilir.
    const original = Storage.prototype.setItem;
    const spy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation((k: string, v: string): void => {
        if (k === `${key}.quarantine`) {
          throw new DOMException('kota doldu', 'QuotaExceededError');
        }
        original.call(window.localStorage, k, v);
      });

    const repo = new LocalStorageRepository<Item>(key, arraySchema, seedOf('s1'), itemSchema);
    spy.mockRestore();

    // Kanonik ham veri her hâlükârda korunur.
    expect(window.localStorage.getItem(key), 'kanonik ham veri korunmalı').toBe(raw);
    // Yedek gerçekten yazılamadı.
    expect(window.localStorage.getItem(`${key}.quarantine`), 'karantina yazılamamış olmalı').toBeNull();

    const state = readinessOf(repo);
    expect(state.status).toBe('blocked');
    expect(state.reason).toBe('corrupt-payload');

    // Readiness başarılı yedek varmış gibi davranmamalı; sonuç tipli olmalı.
    expect(state.quarantine?.status, 'readiness karantina başarısızlığını bildirmeli').toBe(
      'failed',
    );
    expect(state.quarantine?.key).toBe(`${key}.quarantine`);
    const qErr = state.quarantine?.error;
    expect(qErr, 'başarısız karantina tipli hata taşımalı').toBeInstanceOf(Error);
    expect((qErr as Error | undefined)?.name).toBe('RepositoryWriteError');
    expect((qErr as { key?: string } | undefined)?.key).toBe(`${key}.quarantine`);
  });

  it('S8. tarayıcı deposu kullanılamıyorsa belleğe düşülmez — engel raporlanır', () => {
    const key = freshKey();
    const realLS = window.localStorage;

    // Tarayıcı kalıcılığı VAR ama yazma reddediliyor (özel mod / kota / izin).
    // Belleğe sessizce düşmek veri kaybını gizler; engel görünür kalmalı.
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('yazma reddedildi', 'QuotaExceededError');
    });
    const repo = new LocalStorageRepository<Item>(key, arraySchema, seedOf('a', 'b'), itemSchema);
    spy.mockRestore();

    const state = readinessOf(repo);
    expect(state.status, 'kullanılamayan tarayıcı deposu engel olmalı').toBe('blocked');
    expect(state.reason).toBe('storage-unavailable');

    // Seed dayanıklı veri gibi sunulmaz ve hiçbir yere kalıcı yazılmaz.
    expect(repo.list(), 'seed kalıcı başarı gibi sunulmamalı').toEqual([]);
    expect(realLS.getItem(key), 'tarayıcı deposuna hiçbir şey yazılmamalı').toBeNull();

    // Mutasyonlar bellekte sahte başarı üretmez.
    const mutations: Array<[string, () => unknown]> = [
      ['create', () => repo.create({ id: 'x', name: 'X' })],
      ['update', () => repo.update('a', { name: 'Y' })],
      ['remove', () => repo.remove('a')],
      ['replaceAll', () => repo.replaceAll([{ id: 'z', name: 'Z' }])],
    ];
    for (const [label, run] of mutations) {
      const err = thrown(run);
      expect(err, `${label} bellekte sahte başarı üretmemeli`).toBeInstanceOf(Error);
      expect(err?.name, `${label} tipli engel hatası fırlatmalı`).toBe('RepositoryBlockedError');
    }

    expect(repo.list()).toEqual([]);
    expect(realLS.getItem(key)).toBeNull();
  });

  it('S9. window.localStorage erişimi hata fırlatıyorsa belleğe düşülmez', () => {
    const key = freshKey();
    const realLS = window.localStorage;
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    expect(original?.configurable, 'jsdom localStorage tanımı yapılandırılabilir olmalı').toBe(true);

    // Erişimin kendisi reddediliyor (ör. üçüncü taraf çerez/depo politikası).
    const repo = (() => {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() {
          throw new DOMException('erişim reddedildi', 'SecurityError');
        },
      });
      try {
        return new LocalStorageRepository<Item>(key, arraySchema, seedOf('a'), itemSchema);
      } finally {
        // Tanım yalnızca kaydedilen descriptor ile geri yüklenebilir (delete yetmez).
        Object.defineProperty(window, 'localStorage', original!);
      }
    })();

    const state = readinessOf(repo);
    expect(state.status).toBe('blocked');
    expect(state.reason).toBe('storage-unavailable');
    expect(repo.list()).toEqual([]);
    expect(realLS.getItem(key)).toBeNull();
    expect(thrown(() => repo.create({ id: 'x', name: 'X' }))?.name).toBe('RepositoryBlockedError');
  });

  it('S11. pencere var ama localStorage API yoksa belleğe düşülmez', () => {
    const key = freshKey();
    const realLS = window.localStorage;
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    expect(original?.configurable, 'jsdom localStorage tanımı yapılandırılabilir olmalı').toBe(true);

    // Tarayıcı var ama depo API'si yok — SSR DEĞİL; kalıcılık kullanılamıyor.
    const repo = (() => {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() {
          return undefined;
        },
      });
      try {
        return new LocalStorageRepository<Item>(key, arraySchema, seedOf('a', 'b'), itemSchema);
      } finally {
        Object.defineProperty(window, 'localStorage', original!);
      }
    })();

    const state = readinessOf(repo);
    expect(state.status, 'tarayıcıda depo API yoksa engel olmalı').toBe('blocked');
    expect(state.reason).toBe('storage-unavailable');
    expect(repo.list(), 'seed kalıcı veri gibi sunulmamalı').toEqual([]);
    expect(realLS.getItem(key), 'tarayıcı deposuna hiçbir şey yazılmamalı').toBeNull();

    const mutations: Array<[string, () => unknown]> = [
      ['create', () => repo.create({ id: 'x', name: 'X' })],
      ['update', () => repo.update('a', { name: 'Y' })],
      ['remove', () => repo.remove('a')],
      ['replaceAll', () => repo.replaceAll([{ id: 'z', name: 'Z' }])],
    ];
    for (const [label, run] of mutations) {
      const err = thrown(run);
      expect(err, `${label} bellekte sahte başarı üretmemeli`).toBeInstanceOf(Error);
      expect(err?.name, `${label} tipli engel hatası fırlatmalı`).toBe('RepositoryBlockedError');
    }

    // Ne kalıcı ne bellek içi başarı: hiçbir kayıt görünmez.
    expect(repo.list()).toEqual([]);
    expect(realLS.getItem(key)).toBeNull();
  });

  it('S10. pencere yoksa (SSR) bellek içi depo uyumlu kalır', () => {
    const key = freshKey();
    const realLS = window.localStorage;

    // Gerçekten tarayıcı kalıcılığı YOK — bellek içi fallback meşrudur.
    const repo = (() => {
      vi.stubGlobal('window', undefined);
      try {
        return new LocalStorageRepository<Item>(key, arraySchema, seedOf('a', 'b'), itemSchema);
      } finally {
        vi.unstubAllGlobals();
      }
    })();

    expect(readinessOf(repo).status).toBe('ready');
    expect(repo.list().map((x) => x.id)).toEqual(['a', 'b']);
    expect(repo.create({ id: 'c', name: 'C' }).id).toBe('c');
    expect(repo.update('a', { name: 'A2' }).name).toBe('A2');
    repo.remove('b');
    expect(repo.list().map((x) => x.id)).toEqual(['a', 'c']);
    repo.replaceAll([{ id: 'z', name: 'Z' }]);
    expect(repo.list()).toEqual([{ id: 'z', name: 'Z' }]);

    // Bellek içi depo tarayıcı deposunu kirletmez.
    expect(realLS.getItem(key)).toBeNull();
  });

  it('S16. yazılabilirlik yoklaması (probe) temizlik adımında kırılsa da belleğe düşülmez', () => {
    const key = freshKey();
    const realLS = window.localStorage;

    // Depo yazmayı KABUL ediyor ama silmeyi reddediyor: kalıcılık yarı kırık.
    // Yoklamanın yalnızca setItem'a bakması, sonradan silinemeyen çöp anahtar
    // bırakan bir depoyu "sağlam" ilan ederdi.
    const spy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('silme reddedildi', 'SecurityError');
    });
    const repo = new LocalStorageRepository<Item>(key, arraySchema, seedOf('a'), itemSchema);
    spy.mockRestore();

    const state = readinessOf(repo);
    expect(state.status, 'yarı kırık depo engel olmalı').toBe('blocked');
    expect(state.reason).toBe('storage-unavailable');
    expect(repo.list(), 'seed kalıcı veri gibi sunulmamalı').toEqual([]);
    expect(realLS.getItem(key), 'kanonik anahtara yazılmamalı').toBeNull();
    expect(thrown(() => repo.create({ id: 'x', name: 'X' }))?.name).toBe('RepositoryBlockedError');
  });

  it('S17. geçerli JSON ama şema dışı KÖK tip (dizi değil) ham veriyi ezmez', () => {
    const key = freshKey();
    // Ayrıştırılabilir ama koleksiyon şemasına uymayan kök: kurtarma adına
    // seed veya boş dizi yazmak kullanıcının ham verisini yok ederdi.
    const raw = '{"id":"i1","name":"Alfa"}';
    window.localStorage.setItem(key, raw);

    const repo = new LocalStorageRepository<Item>(key, arraySchema, seedOf('s1'), itemSchema);

    expect(window.localStorage.getItem(key), 'şema dışı kök tip ezilmemeli').toBe(raw);
    const state = readinessOf(repo);
    expect(state.status).toBe('blocked');
    expect(state.reason).toBe('corrupt-payload');
    expect(state.salvageable, 'dizi olmayan kökten kayıt kurtarılamaz').toEqual([]);
    expect(window.localStorage.getItem(`${key}.quarantine`)).toBe(raw);
    expect(repo.list(), 'bozuk veri kalıcı veriymiş gibi sunulmaz').toEqual([]);
  });
});

/**
 * Tohum kabul politikası (seed admission).
 *
 * İlk açılışta seed yazmak yalnızca çalışma zamanı GERÇEKTEN yazmaya hazırken
 * meşrudur. Taşıma engelli ya da hiç çalışmamışken seed yazmak, kullanıcının
 * henüz taşınmamış/kurtarılmamış verisinin üzerine "boş ama geçerli" bir başlangıç
 * durumu koyar ve engeli görünmez kılar.
 *
 * Politika ARGÜMANI henüz yoktur; testler onu tipten bağımsız geçirerek yalnızca
 * gözlemlenebilir davranışı zorlar (RED, eksik davranıştan doğar; import/tip
 * gürültüsünden değil).
 */
type SeedAdmission = () => boolean;

function makeRepo(
  key: string,
  seed: () => Item[],
  admitSeed?: SeedAdmission,
): LocalStorageRepository<Item> {
  const Ctor = LocalStorageRepository as unknown as new (
    repoKey: string,
    collectionSchema: typeof arraySchema,
    seedFn: () => Item[],
    perItemSchema?: typeof itemSchema,
    admitSeedFn?: SeedAdmission,
  ) => LocalStorageRepository<Item>;
  return new Ctor(key, arraySchema, seed, itemSchema, admitSeed);
}

/** Seed üretecini sayan sarmalayıcı — "hiç çağrılmadı" da kanıtlanabilir olmalı. */
function countingSeed(...ids: string[]): { seed: () => Item[]; calls: () => number } {
  let calls = 0;
  return {
    seed: () => {
      calls += 1;
      return ids.map((id) => ({ id, name: `seed-${id}` }));
    },
    calls: () => calls,
  };
}

describe('LocalStorageRepository — tohum kabul politikası', () => {
  it('S12. politika false iken kanonik anahtara HİÇBİR yazma yapılmaz', () => {
    const key = freshKey();
    const { seed, calls } = countingSeed('a', 'b');
    expect(window.localStorage.getItem(key), 'ön koşul: anahtar boş olmalı').toBeNull();

    const writes: string[] = [];
    const original = Storage.prototype.setItem;
    const spy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(function (this: Storage, k: string, v: string): void {
        writes.push(k);
        original.call(this, k, v);
      });

    const repo = makeRepo(key, seed, () => false);
    spy.mockRestore();

    expect(calls(), 'politika kapalıyken seed üreteci hiç ÇAĞRILMAMALI').toBe(0);
    expect(
      writes.filter((k) => k === key),
      'politika kapalıyken kanonik anahtara setItem yapılmamalı',
    ).toEqual([]);
    expect(window.localStorage.getItem(key), 'ne seed ne de boş dizi yazılmalı').toBeNull();

    // Okuma yolları sessizce boş kalır; durum incelenebilir olmayı sürdürür.
    expect(repo.list()).toEqual([]);
    expect(repo.get('a')).toBeUndefined();
    expect(readinessOf(repo).status, 'hazırlık gözlemlenebilir kalmalı').toBe('ready');
  });

  it('S13. politika true iken mevcut seed ve CRUD davranışı aynen korunur', () => {
    const key = freshKey();
    const { seed, calls } = countingSeed('a', 'b');

    const repo = makeRepo(key, seed, () => true);

    expect(calls()).toBe(1);
    expect(window.localStorage.getItem(key), 'seed ilk açılışta yazılmalı').not.toBeNull();
    expect(repo.list().map((x) => x.id)).toEqual(['a', 'b']);
    expect(readinessOf(repo).status).toBe('ready');

    expect(repo.create({ id: 'c', name: 'C' }).id).toBe('c');
    expect(repo.update('b', { name: 'B2' }).name).toBe('B2');
    repo.remove('a');
    expect(repo.list().map((x) => x.id)).toEqual(['b', 'c']);
    repo.replaceAll([{ id: 'z', name: 'Z' }]);
    expect(repo.list()).toEqual([{ id: 'z', name: 'Z' }]);
  });

  it('S14. politika VERİLMEZSE davranış geriye dönük uyumlu kalır (seed yazılır)', () => {
    const key = freshKey();
    const { seed, calls } = countingSeed('a');

    const repo = makeRepo(key, seed);

    expect(calls(), 'politika yoksa seed eskisi gibi üretilmeli').toBe(1);
    expect(window.localStorage.getItem(key)).not.toBeNull();
    expect(repo.list().map((x) => x.id)).toEqual(['a']);
    expect(readinessOf(repo).status).toBe('ready');
  });

  it('S15. politika false MEVCUT kullanıcı verisini etkilemez — yalnızca seed’i kapatır', () => {
    const key = freshKey();
    const raw = '[\n  {\n    "name": "Alfa",\n    "id": "i1"\n  }\n]';
    window.localStorage.setItem(key, raw);
    const { seed, calls } = countingSeed('a');

    const repo = makeRepo(key, seed, () => false);

    expect(calls()).toBe(0);
    expect(window.localStorage.getItem(key), 'mevcut ham veri aynen kalmalı').toBe(raw);
    expect(repo.list()).toEqual([{ id: 'i1', name: 'Alfa' }]);
    expect(readinessOf(repo).status).toBe('ready');
  });
});
