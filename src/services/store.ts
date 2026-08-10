import { useSyncExternalStore } from 'react';
import { LocalStorageRepository, type Repository } from '../repositories/repository';
import {
  adminItemArraySchema,
  jointDecisionArraySchema,
  adminItemSchema,
  jointDecisionSchema,
} from '../schemas/schemas';
import type { AdminItem, JointDecision } from '../domain/types';
import { seedItems, seedDecisions } from '../data/seed';
import { nowISO, uid } from '../domain/util';
import { Status } from '../domain/enums';
import {
  assertRuntimeWritable,
  isRuntimeWritable,
  registerRepositoryReadiness,
} from './runtimeReadiness';
// Finans varsayımları: kullanıcının ELLE girdiği ve yeniden üretilemeyen bu
// veri, finans sayfası hiç açılmasa da küresel hazırlıkta görünür olmalıdır.
// Katmanı modülün KENDİSİ kaydeder; buradaki yan etkili import onu zincire
// sokar.
//
// SIRA ÖNEMLİDİR: bu satır SMART hedef deposundan ve aşağıdaki repository
// constructor'larından ÖNCE gelmelidir. Tohum izni (`isRuntimeWritable`) tam da
// o constructor'larda sorulur; finans varsayımı katmanı henüz bağlanmamışsa
// engel GÖRÜNMEZ ve tohum yazılır.
import './assumptionStore';
// Stratejik çerçeve karar overlay'i: Çerçeve Zinciri raporu ile model
// kontrollerinin okuduğu canlı birleşik listenin kalıcı katmanı. Varsayım
// katmanının HEMEN ARDINDAN zincire sokulur ki okunamayan bir karar yükü,
// aşağıdaki yönetişim/SMART/bütçe tohumları yazılmadan ÖNCE küresel hazırlıkta
// görünsün — kayıt gezinmeden bağımsızdır, sayfa hiç ziyaret edilmese de engel
// görünür kalır.
import './frameworkDecisionStore';
// Kurumsal kapı (G0–G12) karar overlay'i: Stratejik Kontrol Düzlemi ekranının,
// KPI/formation rollup'ının ve model kontrollerinin okuduğu canlı birleşik kapı
// listesinin kalıcı katmanı. Çerçeve karar overlay'inin HEMEN ARDINDAN zincire
// sokulur ki okunamayan bir kapı karar yükü, aşağıdaki yönetişim/SMART/bütçe
// tohumları yazılmadan ÖNCE küresel hazırlıkta görünsün — kayıt gezinmeden
// bağımsızdır, sayfa hiç ziyaret edilmese de engel görünür kalır.
import './enterpriseGateDecisionStore';
// Kurucu–yönetici şart müzakere/karar overlay'i: Kurucu–Yönetici Şartları
// ekranının ve model kontrollerinin okuduğu canlı birleşik şart listesinin kalıcı
// katmanı. Kapı karar overlay'inin HEMEN ARDINDAN zincire sokulur ki okunamayan
// bir müzakere yükü, aşağıdaki yönetişim/SMART/bütçe tohumları yazılmadan ÖNCE
// küresel hazırlıkta görünsün — kayıt gezinmeden bağımsızdır, sayfa hiç ziyaret
// edilmese de engel görünür kalır.
import './founderTermDecisionStore';
// Yönetişim kayıtları (RACI + kurumsal sorular) da kendi bağımsız ad alanında
// yaşar ve AYNI gerekçeyle burada zincire sokulur: kullanıcı /raci ya da
// yönetim ekranını hiç açmasa bile okunamayan yönetişim verisi küresel
// hazırlıkta görünmelidir.
//
// SIRA yine önemlidir: bu satır aşağıdaki repository constructor'larından ve
// SMART hedef deposundan ÖNCE gelir; sonra gelseydi yönetişim katmanı engelliyken
// diğer depoların tohumu "engel yokmuş gibi" yazılırdı.
import './governanceRecordStore';
// Kurumsal soru çözüm/kanıt overlay'i: Kurumsal Sorular ekranının, Stratejik
// Kontrol Düzlemi kapı sorularının ve model kontrollerinin okuduğu canlı
// birleşik soru listesinin kalıcı katmanı. Yönetişim kayıtlarının HEMEN
// ARDINDAN zincire sokulur — kimlik evrenini oradan alır — ve aşağıdaki
// SMART/bütçe tohumlarından ÖNCE gelir ki okunamayan bir çözüm yükü, o tohumlar
// yazılmadan önce küresel hazırlıkta görünsün. Kayıt gezinmeden bağımsızdır;
// sayfa hiç ziyaret edilmese de engel görünür kalır.
import './questionResolutionStore';
// Stratejik iddia doğrulama overlay'i: Gerçek Strateji ekranının ve model
// kontrollerinin okuduğu canlı birleşik iddia listesinin kalıcı katmanı. Soru
// çözüm overlay'inin HEMEN ARDINDAN zincire sokulur ki okunamayan bir doğrulama
// yükü, aşağıdaki SMART/bütçe tohumları yazılmadan ÖNCE küresel hazırlıkta
// görünsün — kayıt gezinmeden bağımsızdır, sayfa hiç ziyaret edilmese de engel
// görünür kalır.
import './strategyClaimDecisionStore';
// SMART hedef deposu kendi bağımsız ad alanında yaşar ama hazırlığı ÇEKİRDEK
// store değerlendirmesinde kaydolmalıdır: aksi hâlde katman yalnızca ilgili
// sayfaya gezildiğinde görünür olur ve engel gezinmeye bağlı kalırdı.
import './smartGoalStore';
// Bütçe kalemleri: onay geçişinin kalan bakiye denetimi bu katmandan beslenir.
// Kayıt GEZİNMEDEN bağımsız olmalıdır — kullanıcı /onay-yetki sayfasını hiç
// açmasa bile okunamayan bütçe verisi küresel hazırlıkta görünmelidir; aksi
// hâlde engel, sayfaya gidilene kadar gizli kalırdı.
import './budgetStore';

/**
 * Reaktif koleksiyon — repository arkasında; UI localStorage'a dokunmaz.
 *
 * Her mutasyon önce küresel çalışma zamanı hazırlığından geçer: taşıma veya
 * repository engelliyse yazma tipli hatayla kapanır. Arayüzde gizlemek yeterli
 * değildir — yetki programatik olarak reddedilir.
 */
class Collection<T extends { id: string }> {
  private data: T[];
  private listeners = new Set<() => void>();

  constructor(
    private readonly repo: Repository<T>,
    private readonly validate: (x: T) => T,
  ) {
    this.data = repo.list();
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  getSnapshot = (): T[] => this.data;

  private refresh(): void {
    this.data = this.repo.list();
    this.listeners.forEach((l) => l());
  }

  all(): T[] {
    return this.data;
  }
  get(id: string): T | undefined {
    return this.repo.get(id);
  }
  create(x: T): T {
    assertRuntimeWritable('create');
    const v = this.validate(x);
    this.repo.create(v);
    this.refresh();
    return v;
  }
  update(id: string, patch: Partial<T>): T {
    assertRuntimeWritable('update');
    const cur = this.repo.get(id);
    if (!cur) throw new Error(`Kayıt bulunamadı: ${id}`);
    const next = this.validate({ ...cur, ...patch, id, updatedAt: nowISO() } as T);
    this.repo.update(id, next);
    this.refresh();
    return next;
  }
  remove(id: string): void {
    assertRuntimeWritable('remove');
    this.repo.remove(id);
    this.refresh();
  }
  reset(seed: T[]): void {
    assertRuntimeWritable('reset');
    this.repo.replaceAll(seed);
    this.refresh();
  }
}

// Tohum izni çalışma zamanı hazırlığına bağlanır: taşıma engelli ya da hiç
// çalışmamışken (üretimde bootstrap'tan önce) olmayan anahtarlar YOK kalır.
// Hazır durumda ilk açılış tohumlaması aynen sürer. 4. yuva (itemSchema)
// bu iki koleksiyon için kullanılmıyor; açıkça undefined geçilir.
const itemsRepo = new LocalStorageRepository<AdminItem>(
  'arsam.items.v1',
  adminItemArraySchema,
  seedItems,
  undefined,
  isRuntimeWritable,
);
const decisionsRepo = new LocalStorageRepository<JointDecision>(
  'arsam.decisions.v1',
  jointDecisionArraySchema,
  seedDecisions,
  undefined,
  isRuntimeWritable,
);

// Küresel hazırlığın okuduğu gerçek kalıcılık kaynakları. Canlı okunur:
// construction sonrası bozulma da (readForWrite yolu) hazırlığa yansır.
registerRepositoryReadiness('items', () => itemsRepo.getReadiness());
registerRepositoryReadiness('decisions', () => decisionsRepo.getReadiness());
// financeAssumptions BURADA kaydedilmez: bu satırlar yukarıdaki constructor'lar
// koştuktan SONRA çalışır ve tohum izni çoktan verilmiş olurdu. Kayıt, sırayı
// giriş noktasından bağımsız kılmak için assumptionStore modülünde yapılır.


export const itemsStore = new Collection<AdminItem>(itemsRepo, (x) => adminItemSchema.parse(x));
export const decisionsStore = new Collection<JointDecision>(decisionsRepo, (x) =>
  jointDecisionSchema.parse(x),
);

export function useItems(): AdminItem[] {
  return useSyncExternalStore(itemsStore.subscribe, itemsStore.getSnapshot);
}
export function useDecisions(): JointDecision[] {
  return useSyncExternalStore(decisionsStore.subscribe, decisionsStore.getSnapshot);
}

/** Patron cevabını ortak karara dönüştür. */
export function convertQuestionToDecision(itemId: string): JointDecision | undefined {
  const it = itemsStore.get(itemId);
  if (!it) return undefined;
  const jd: JointDecision = {
    id: uid('jd'),
    decisionId: `D-Q-${it.id}`,
    title: it.title,
    category: it.category,
    options: ['Onayla', 'Reddet'],
    managerRecommendation: it.recommendation ?? '',
    investorPosition: it.answer ?? '',
    financialImpact: it.financialImpact ?? '',
    peopleImpact: '',
    legalImpact: it.legalReference ?? '',
    deadline: it.dueDate,
    decisionStatus: Status.WAITING_APPROVAL,
    finalDecision: null,
    decisionRationale: null,
    evidence: it.evidence,
    reviewDate: null,
    createdAt: nowISO(),
    updatedAt: nowISO(),
  };
  decisionsStore.create(jd);
  itemsStore.update(itemId, {
    answered: true,
    notes: `${it.notes ?? ''} [Ortak karara dönüştürüldü: ${jd.decisionId}]`.trim(),
  } as Partial<AdminItem>);
  return jd;
}
