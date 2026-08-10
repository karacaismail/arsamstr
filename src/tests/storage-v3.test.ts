import { describe, it, expect } from 'vitest';
import { migrateStorage, runStorageMigration, STORAGE_VERSION } from '../services/migration';

const ITEMS_KEY = 'arsam.items.v1';
const DECISIONS_KEY = 'arsam.decisions.v1';
const VERSION_KEY = 'arsam.storageVersion';

/**
 * Depo taklidi. Yazma/silme/okuma tek tek reddedilebilir; böylece çok anahtarlı
 * taşımanın ATOMİK olup olmadığı (kısmi yazma sonrası tam geri alma) gerçekten
 * gözlemlenebilir. Çağrı sırası `ops` içinde tutulur.
 */
class FakeStorage {
  private m = new Map<string, string>();
  private setCalls = new Map<string, number>();
  /** anahtar → bu (1-tabanlı) çağrıdan itibaren setItem reddedilir */
  failSetFrom: Record<string, number> = {};
  failRemove = new Set<string>();
  failGet = new Set<string>();
  readonly ops: string[] = [];

  constructor(init: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(init)) this.m.set(k, v);
  }

  getItem(k: string): string | null {
    this.ops.push(`get:${k}`);
    if (this.failGet.has(k)) throw new Error(`okuma reddedildi: ${k}`);
    return this.m.has(k) ? (this.m.get(k) as string) : null;
  }

  setItem(k: string, v: string): void {
    const n = (this.setCalls.get(k) ?? 0) + 1;
    this.setCalls.set(k, n);
    this.ops.push(`set:${k}#${n}`);
    const from = this.failSetFrom[k];
    if (from !== undefined && n >= from) throw new Error(`yazma reddedildi: ${k}`);
    this.m.set(k, v);
  }

  removeItem(k: string): void {
    this.ops.push(`remove:${k}`);
    if (this.failRemove.has(k)) throw new Error(`silme reddedildi: ${k}`);
    this.m.delete(k);
  }

  key(i: number): string | null {
    return Array.from(this.m.keys())[i] ?? null;
  }
  get length(): number {
    return this.m.size;
  }
  clear(): void {
    this.m.clear();
  }
  snapshot(): Record<string, string> {
    return Object.fromEntries(this.m);
  }
  writes(): string[] {
    return this.ops.filter((o) => o.startsWith('set:'));
  }
}

/**
 * Taşımanın gözlemlenebilir sonucu — yapısal olarak okunur. Böylece testler
 * henüz var olmayan bir tip sembolünü import etmez ve RED yalnızca gerçek
 * davranış boşluğundan doğar.
 */
type Outcome = {
  status?: string;
  errors?: string[];
  stage?: string;
  reason?: string;
  error?: unknown;
  rollback?: { status?: string; keys?: string[]; restored?: string[]; error?: unknown };
  currentVersion?: number | null;
  sourceVersion?: number | null;
  targetVersion?: number;
  result?: { items?: any[]; decisions?: any[]; errors?: string[] };
};

function run(s: FakeStorage): Outcome {
  return runStorageMigration(s as unknown as Storage) as unknown as Outcome;
}

/** Bilerek normalize EDİLMEMİŞ ham bayt'lar — geri alma birebir olmalı. */
const ITEMS_RAW = '[\n  {\n    "checked": true,\n    "id": "x1"\n  }\n]';
const DECISIONS_RAW = '[\n  { "finalDecision": "onay", "id": "d1" }\n]';

describe('localStorage v3 — kayıpsız migration', () => {
  it('M1. sürüm 3’e yükseltilmiştir', () => {
    expect(STORAGE_VERSION).toBeGreaterThanOrEqual(3);
  });

  it('M2. v1 verisi v3’e taşınırken eski cevap/checklist/karar korunur', () => {
    const out = migrateStorage({
      'arsam.items.v1': JSON.stringify([
        { id: 'x1', checked: true, answer: 'evet', notes: 'eski not' },
      ]),
      'arsam.decisions.v1': JSON.stringify([{ id: 'd1', finalDecision: 'onay' }]),
    });
    expect(out.storageVersion).toBe(STORAGE_VERSION);
    const it1 = out.items.find((i: any) => i.id === 'x1');
    expect(it1.checked).toBe(true);
    expect(it1.answer).toBe('evet');
    expect(it1.notes).toBe('eski not');
    expect(it1).toHaveProperty('gateIds'); // v2 alanı korunur
    expect(it1).toHaveProperty('claimIds'); // v3 alanı eklenir
    expect(it1).toHaveProperty('approvalRequestIds');
    expect(out.decisions.find((d: any) => d.id === 'd1').finalDecision).toBe('onay');
  });

  it('M3. v2 verisi v3’e taşınırken mevcut bağlantı alanları ezilmez', () => {
    const out = migrateStorage({
      'arsam.items.v1': JSON.stringify([
        { id: 'x2', gateIds: ['gate_g3'], evidenceIds: ['e9'], checked: false },
      ]),
      'arsam.decisions.v1': JSON.stringify([{ id: 'd2', gateIds: ['gate_g7'] }]),
    });
    const it2 = out.items.find((i: any) => i.id === 'x2');
    expect(it2.gateIds).toEqual(['gate_g3']);
    expect(it2.evidenceIds).toEqual(['e9']);
    expect(out.decisions.find((d: any) => d.id === 'd2').gateIds).toEqual(['gate_g7']);
  });

  it('M4. bilinmeyen/özel alanlar kaybolmaz', () => {
    const out = migrateStorage({
      'arsam.items.v1': JSON.stringify([{ id: 'x3', kullaniciAlani: 'korunmalı', checked: true }]),
      'arsam.decisions.v1': '[]',
    });
    expect(out.items.find((i: any) => i.id === 'x3').kullaniciAlani).toBe('korunmalı');
  });

  it('M5. bozuk veri geçerli eski veriyi SİLMEZ', () => {
    const s = new FakeStorage({
      'arsam.items.v1': '{bozuk-json',
      'arsam.decisions.v1': JSON.stringify([{ id: 'd3', finalDecision: 'onay' }]),
      'arsam.storageVersion': '1',
    });
    const before = s.snapshot();
    const res = run(s);
    expect(res).not.toBeNull();
    expect(res.errors?.length ?? 0).toBeGreaterThan(0);
    // bozuk anahtar aynen korunur
    expect(s.getItem('arsam.items.v1')).toBe(before['arsam.items.v1']);
    // geçerli anahtar da silinmez
    expect(JSON.parse(s.getItem('arsam.decisions.v1')!)[0].finalDecision).toBe('onay');
  });

  it('M6. bozuk veri varken sürüm ileri alınmaz (yeniden denenebilir)', () => {
    const s = new FakeStorage({
      'arsam.items.v1': 'yine-bozuk',
      'arsam.decisions.v1': '[]',
      'arsam.storageVersion': '2',
    });
    run(s);
    expect(Number(s.getItem('arsam.storageVersion'))).toBeLessThan(STORAGE_VERSION);
  });

  it('M7. sağlam veride migration uygulanır ve sürüm yükselir', () => {
    const s = new FakeStorage({
      'arsam.items.v1': JSON.stringify([{ id: 'x4', checked: true }]),
      'arsam.decisions.v1': '[]',
      'arsam.storageVersion': '2',
    });
    const res = run(s);
    expect(res.errors).toEqual([]);
    expect(Number(s.getItem('arsam.storageVersion'))).toBe(STORAGE_VERSION);
    const items = JSON.parse(s.getItem('arsam.items.v1')!);
    expect(items[0].checked).toBe(true);
    expect(items[0]).toHaveProperty('claimIds');
  });
});

describe('Taşıma sonucu gözlemlenebilir ve tiplidir — sessiz null yok', () => {
  it('M8. zaten güncel depoda null DEĞİL, açık "current" durumu döner', () => {
    const s = new FakeStorage({
      [ITEMS_KEY]: '[]',
      [DECISIONS_KEY]: '[]',
      [VERSION_KEY]: String(STORAGE_VERSION),
    });
    const res = run(s);
    expect(res, 'sonuç null olmamalı — çağıran hazırlığı gözlemleyebilmeli').not.toBeNull();
    expect(res.status, 'güncel depo açık bir durum bildirmeli').toBe('current');
    expect(res.currentVersion).toBe(STORAGE_VERSION);
    expect(res.targetVersion).toBe(STORAGE_VERSION);
    expect(res.errors).toEqual([]);
    expect(s.writes(), 'güncel depoda hiçbir şey yazılmamalı').toEqual([]);
  });

  it('M9. başarılı taşıma "migrated" durumunu kaynak/hedef sürüm kanıtıyla bildirir', () => {
    const s = new FakeStorage({
      [ITEMS_KEY]: ITEMS_RAW,
      [DECISIONS_KEY]: DECISIONS_RAW,
      [VERSION_KEY]: '1',
    });
    const res = run(s);
    expect(res.status).toBe('migrated');
    expect(res.sourceVersion).toBe(1);
    expect(res.targetVersion).toBe(STORAGE_VERSION);
    expect(res.errors).toEqual([]);
    expect(Number(s.getItem(VERSION_KEY))).toBe(STORAGE_VERSION);
  });

  it('M10. bozuk kaynak "blocked" durumunu aşama kanıtıyla bildirir ve sürümü ilerletmez', () => {
    const s = new FakeStorage({
      [ITEMS_KEY]: '{bozuk',
      [DECISIONS_KEY]: DECISIONS_RAW,
      [VERSION_KEY]: '1',
    });
    const res = run(s);
    expect(res.status, 'bozuk kaynak sessiz başarı üretmemeli').toBe('blocked');
    expect(res.stage, 'engel aşaması bildirilmeli').toBe('transform');
    expect(res.reason).toBeTruthy();
    expect(res.errors?.length ?? 0).toBeGreaterThan(0);
    expect(s.getItem(VERSION_KEY), 'bozuk veride sürüm ilerlememeli').toBe('1');
    expect(s.writes(), 'bozuk veride hiçbir anahtar yazılmamalı').toEqual([]);
    expect(s.getItem(ITEMS_KEY)).toBe('{bozuk');
    expect(s.getItem(DECISIONS_KEY)).toBe(DECISIONS_RAW);
  });

  it('M19. GEÇERSİZ sürüm değeri tahmin edilmez — fail-closed engel', () => {
    const s = new FakeStorage({
      [ITEMS_KEY]: ITEMS_RAW,
      [DECISIONS_KEY]: DECISIONS_RAW,
      [VERSION_KEY]: 'abc',
    });

    const res = run(s);

    expect(res.status, 'okunamayan sürüm v1 varsayılmamalı').toBe('blocked');
    expect(res.stage).toBe('read-version');
    expect(res.reason).toBe('invalid-version');
    expect(res.error, 'geçersiz sürüm kanıtı taşınmalı').toBeTruthy();
    expect(String((res.error as Error)?.message)).toContain('abc');
    expect(res.currentVersion, 'sayı olmayan sürüm sayı gibi raporlanmamalı').toBeNull();
    expect(res.targetVersion).toBe(STORAGE_VERSION);
    expect(s.writes(), 'geçersiz sürümde hiçbir yazma olmamalı').toEqual([]);
    expect(s.getItem(ITEMS_KEY)).toBe(ITEMS_RAW);
    expect(s.getItem(DECISIONS_KEY)).toBe(DECISIONS_RAW);
    expect(s.getItem(VERSION_KEY), 'geçersiz sürüm üzerine yazılmamalı').toBe('abc');
  });

  it('M20. DESTEKLENMEYEN ileri sürüm geri alınmaz — fail-closed engel', () => {
    const s = new FakeStorage({
      [ITEMS_KEY]: ITEMS_RAW,
      [DECISIONS_KEY]: DECISIONS_RAW,
      [VERSION_KEY]: '999',
    });

    const res = run(s);

    expect(res.status, 'daha yeni sürüm "güncel" sayılıp açılmamalı').toBe('blocked');
    expect(res.stage).toBe('read-version');
    expect(res.reason).toBe('unsupported-future-version');
    expect(res.currentVersion).toBe(999);
    expect(res.targetVersion).toBe(STORAGE_VERSION);
    expect(s.writes(), 'ileri sürümde hiçbir yazma olmamalı').toEqual([]);
    expect(s.getItem(ITEMS_KEY)).toBe(ITEMS_RAW);
    expect(s.getItem(DECISIONS_KEY)).toBe(DECISIONS_RAW);
    expect(s.getItem(VERSION_KEY)).toBe('999');
  });

  it('M21. YALNIZCA sürüm anahtarının yokluğu eski v1 anlamına gelir', () => {
    const s = new FakeStorage({
      [ITEMS_KEY]: ITEMS_RAW,
      [DECISIONS_KEY]: DECISIONS_RAW,
    });

    const res = run(s);

    expect(res.status, 'sürüm yoksa eski v1 verisi taşınabilir').toBe('migrated');
    expect(res.sourceVersion).toBe(1);
    expect(s.getItem(VERSION_KEY)).toBe(String(STORAGE_VERSION));
  });

  it('M11. okuma reddedilirse null değil, tipli engel döner', () => {
    const s = new FakeStorage({ [VERSION_KEY]: '1' });
    s.failGet.add(VERSION_KEY);
    const res = run(s);
    expect(res, 'okuma hatasında null dönmemeli').not.toBeNull();
    expect(res.status).toBe('blocked');
    expect(res.stage).toBeTruthy();
    expect(res.error, 'engel gerçek hatayı taşımalı').toBeTruthy();
  });
});

describe('Çok anahtarlı taşıma atomiktir — kısmi yazma geri alınır', () => {
  it('M12. ikinci veri anahtarı yazılamazsa ilk anahtar birebir geri yüklenir', () => {
    const s = new FakeStorage({
      [ITEMS_KEY]: ITEMS_RAW,
      [DECISIONS_KEY]: DECISIONS_RAW,
      [VERSION_KEY]: '1',
    });
    s.failSetFrom[DECISIONS_KEY] = 1;

    const res = run(s);

    expect(res.status).toBe('blocked');
    expect(res.stage, 'hangi aşamada kırıldığı bildirilmeli').toBe('write-decisions');
    expect(s.getItem(ITEMS_KEY), 'ilk anahtar birebir eski bayt’lara dönmeli').toBe(ITEMS_RAW);
    expect(s.getItem(DECISIONS_KEY)).toBe(DECISIONS_RAW);
    expect(s.getItem(VERSION_KEY), 'sürüm ilerlememeli').toBe('1');
    expect(res.rollback?.status, 'geri alma sonucu bildirilmeli').toBe('restored');
    expect(res.rollback?.keys).toContain(ITEMS_KEY);
  });

  /**
   * Önceki sürümde bu test, olmayan anahtarın önce yazılıp sonra geri alınırken
   * SİLİNMESİNİ bekliyordu. Yeni ilk-çalıştırma kuralıyla (M22/M23) olmayan
   * anahtar hiç yazılmaz; dolayısıyla o beklenti mantıksal olarak geçersiz.
   * Yerine daha KATI olan değişmez korunur: anahtar hiçbir aşamada
   * maddileşmez ve başarılı bir veri yazması olmadığında geri alma
   * "not-needed" olarak dürüstçe raporlanır.
   */
  it('M13. olmayan anahtar hiç maddileşmez; veri yazması yoksa geri alma "not-needed"', () => {
    const s = new FakeStorage({
      [DECISIONS_KEY]: DECISIONS_RAW,
      [VERSION_KEY]: '1',
    });
    s.failSetFrom[DECISIONS_KEY] = 1;

    const res = run(s);

    expect(res.status).toBe('blocked');
    expect(res.stage).toBe('write-decisions');
    expect(s.getItem(ITEMS_KEY), 'başta yok olan anahtar yazılmamalı da').toBeNull();
    expect(s.writes(), 'yalnızca var olan anahtar için yazma denenmeli').toEqual([
      `set:${DECISIONS_KEY}#1`,
    ]);
    expect(s.getItem(DECISIONS_KEY)).toBe(DECISIONS_RAW);
    expect(s.getItem(VERSION_KEY)).toBe('1');
    expect(res.rollback?.status, 'başarılı veri yazması yokken geri alma gerekmez').toBe(
      'not-needed',
    );
  });

  it('M14. sürüm yazılamazsa iki veri anahtarı da birebir geri alınır ve sürüm değişmez', () => {
    const s = new FakeStorage({
      [ITEMS_KEY]: ITEMS_RAW,
      [DECISIONS_KEY]: DECISIONS_RAW,
      [VERSION_KEY]: '2',
    });
    s.failSetFrom[VERSION_KEY] = 1;

    const res = run(s);

    expect(res.status).toBe('blocked');
    expect(res.stage).toBe('write-version');
    expect(s.getItem(ITEMS_KEY), 'items birebir geri alınmalı').toBe(ITEMS_RAW);
    expect(s.getItem(DECISIONS_KEY), 'decisions birebir geri alınmalı').toBe(DECISIONS_RAW);
    expect(s.getItem(VERSION_KEY), 'sürüm ilerlememeli').toBe('2');
    expect(res.rollback?.status).toBe('restored');
    expect(res.rollback?.keys).toEqual(expect.arrayContaining([ITEMS_KEY, DECISIONS_KEY]));
  });

  it('M15. sürüm EN SON yazılır — veri anahtarlarından önce ilerletilmez', () => {
    const s = new FakeStorage({
      [ITEMS_KEY]: ITEMS_RAW,
      [DECISIONS_KEY]: DECISIONS_RAW,
      [VERSION_KEY]: '1',
    });
    run(s);
    const writes = s.writes().map((w) => w.replace(/^set:/, '').replace(/#\d+$/, ''));
    expect(writes[writes.length - 1], 'sürüm en son yazılmalı').toBe(VERSION_KEY);
    expect(writes.indexOf(ITEMS_KEY)).toBeLessThan(writes.indexOf(VERSION_KEY));
    expect(writes.indexOf(DECISIONS_KEY)).toBeLessThan(writes.indexOf(VERSION_KEY));
  });

  it('M16. geri almanın kendisi yazamazsa ayrı bir "rollback" engeli ve İKİ hata bildirilir', () => {
    const s = new FakeStorage({
      [ITEMS_KEY]: ITEMS_RAW,
      [DECISIONS_KEY]: DECISIONS_RAW,
      [VERSION_KEY]: '1',
    });
    s.failSetFrom[DECISIONS_KEY] = 1; // taşıma yazması kırılır
    s.failSetFrom[ITEMS_KEY] = 2; // geri alma yazması da kırılır

    const res = run(s);

    expect(res.status, 'geri alma başarısızlığı sessiz başarıya dönüşmemeli').toBe('blocked');
    expect(res.stage, 'geri alma başarısızlığı ayrı bir aşama olarak bildirilmeli').toBe('rollback');
    expect(res.rollback?.status).toBe('failed');
    expect(res.rollback?.error, 'geri alma hatası taşınmalı').toBeTruthy();
    expect(String((res.rollback?.error as Error)?.message)).toContain(ITEMS_KEY);
    expect(res.error, 'özgün hata da korunmalı').toBeTruthy();
    expect(String((res.error as Error)?.message)).toContain(DECISIONS_KEY);
    expect(s.getItem(VERSION_KEY), 'sürüm hiçbir hâlde ilerlememeli').toBe('1');
  });

  /**
   * Eski beklenti (geri alırken SİLME'nin reddedilmesi) artık üretilemez:
   * olmayan anahtar hiç yazılmadığı için silinmesi de gerekmez. Yerine daha
   * katı değişmez korunur: geri alma yalnızca GERÇEKTEN yazılmış anahtarlara
   * dokunur ve olmayan anahtarı asla maddileştirmez.
   */
  it('M17. geri alma yalnızca yazılmış anahtarlara dokunur; olmayan anahtar yok kalır', () => {
    const s = new FakeStorage({
      [DECISIONS_KEY]: DECISIONS_RAW,
      [VERSION_KEY]: '1',
    });
    s.failSetFrom[VERSION_KEY] = 1; // veri yazıldı, sürüm kırıldı

    const res = run(s);

    expect(res.status).toBe('blocked');
    expect(res.stage).toBe('write-version');
    expect(res.rollback?.status).toBe('restored');
    expect(res.rollback?.keys).toEqual([DECISIONS_KEY]);
    expect(s.getItem(DECISIONS_KEY), 'yazılan anahtar birebir geri alınmalı').toBe(DECISIONS_RAW);
    expect(s.getItem(ITEMS_KEY), 'olmayan anahtar geri almada da maddileşmemeli').toBeNull();
    expect(s.ops.some((o) => o.startsWith(`remove:${ITEMS_KEY}`)), 'silme denenmemeli').toBe(false);
    expect(s.getItem(VERSION_KEY)).toBe('1');
  });

  it('M22. TERTEMİZ depoda taşıma yalnızca sürümü yazar — veri anahtarları YOK kalır', () => {
    const s = new FakeStorage({});

    const res = run(s);

    expect(res.status).toBe('migrated');
    expect(s.getItem(VERSION_KEY)).toBe(String(STORAGE_VERSION));
    // P1 repository ilk çalıştırmada seed yazabilmeli: taşıma boş dizi maddileştirmemeli.
    expect(s.getItem(ITEMS_KEY), 'olmayan items boş dizi olarak yazılmamalı').toBeNull();
    expect(s.getItem(DECISIONS_KEY), 'olmayan decisions boş dizi olarak yazılmamalı').toBeNull();
    expect(s.writes(), 'yalnızca sürüm yazılmalı').toEqual([`set:${VERSION_KEY}#1`]);
  });

  it('M23. tek tek olmayan anahtar maddileşmez; var olan anahtar normal taşınır', () => {
    const s = new FakeStorage({
      [ITEMS_KEY]: ITEMS_RAW,
      [VERSION_KEY]: '1',
    });

    const res = run(s);

    expect(res.status).toBe('migrated');
    expect(s.getItem(DECISIONS_KEY), 'olmayan decisions maddileşmemeli').toBeNull();
    const items = JSON.parse(s.getItem(ITEMS_KEY)!);
    expect(items[0].checked, 'var olan anahtar normal taşınmalı').toBe(true);
    expect(items[0]).toHaveProperty('claimIds');
    expect(s.getItem(VERSION_KEY)).toBe(String(STORAGE_VERSION));
    const order = s.writes().map((w) => w.replace(/^set:/, '').replace(/#\d+$/, ''));
    expect(order, 'sürüm yine EN SON yazılmalı').toEqual([ITEMS_KEY, VERSION_KEY]);
  });

  it('M18. hiçbir engel yolu kaynak veriyi silmez veya sıfırlamaz', () => {
    const cases: Array<() => FakeStorage> = [
      () => {
        const s = new FakeStorage({
          [ITEMS_KEY]: ITEMS_RAW,
          [DECISIONS_KEY]: DECISIONS_RAW,
          [VERSION_KEY]: '1',
        });
        s.failSetFrom[DECISIONS_KEY] = 1;
        return s;
      },
      () => {
        const s = new FakeStorage({
          [ITEMS_KEY]: ITEMS_RAW,
          [DECISIONS_KEY]: DECISIONS_RAW,
          [VERSION_KEY]: '1',
        });
        s.failSetFrom[VERSION_KEY] = 1;
        return s;
      },
      () => {
        const s = new FakeStorage({
          [ITEMS_KEY]: '{bozuk',
          [DECISIONS_KEY]: DECISIONS_RAW,
          [VERSION_KEY]: '1',
        });
        return s;
      },
    ];

    for (const make of cases) {
      const s = make();
      run(s);
      expect(s.getItem(DECISIONS_KEY), 'karar verisi hiçbir engelde kaybolmamalı').toBe(
        DECISIONS_RAW,
      );
      expect(Number(s.getItem(VERSION_KEY))).toBe(1);
    }
  });
});
