import type { SourceRef } from './claims';

/**
 * Yeniden kullanılabilir kurumsal kayıt zarfı.
 *
 * Her kalıcı kurumsal kayıt aynı çekirdeği taşır: kararlı kimlik, kayıt tipi,
 * TİPLİ dışa yönelik ilişkiler, verinin nereden geldiği (provenance) ve zaman
 * damgaları. Böylece bağlar serbest metin görüntüleme alanları olmaktan çıkar;
 * hedefi olan, doğrulanabilir referanslara dönüşür.
 */

export const RecordType = {
  SMART_GOAL: 'SMART_GOAL',
} as const;
export type RecordType = (typeof RecordType)[keyof typeof RecordType];

/** İlişkinin işaret ettiği varlık türü. */
export const RelationTargetType = {
  STRATEGY_CLAIM: 'STRATEGY_CLAIM',
  STRATEGY_PILLAR: 'STRATEGY_PILLAR',
  KPI: 'KPI',
  INITIATIVE: 'INITIATIVE',
  BUDGET: 'BUDGET',
} as const;
export type RelationTargetType = (typeof RelationTargetType)[keyof typeof RelationTargetType];

/**
 * İlişkinin ANLAMI. "İlgili" gibi boş bir bağ yoktur; her bağ hizalanma,
 * ölçüm, teslim veya finansman anlamlarından birini taşır.
 */
export const RelationKind = {
  ALIGNS_WITH: 'ALIGNS_WITH',
  MEASURED_BY: 'MEASURED_BY',
  DELIVERED_BY: 'DELIVERED_BY',
  FUNDED_BY: 'FUNDED_BY',
} as const;
export type RelationKind = (typeof RelationKind)[keyof typeof RelationKind];

export const RELATION_KIND_LABELS: Record<RelationKind, string> = {
  ALIGNS_WITH: 'Hizalandığı',
  MEASURED_BY: 'Ölçüldüğü',
  DELIVERED_BY: 'Teslim edildiği',
  FUNDED_BY: 'Finanse edildiği',
};

export const RELATION_TARGET_LABELS: Record<RelationTargetType, string> = {
  STRATEGY_CLAIM: 'Stratejik iddia',
  STRATEGY_PILLAR: 'Stratejik sütun',
  KPI: 'KPI',
  INITIATIVE: 'İnisiyatif',
  BUDGET: 'Bütçe',
};

/**
 * Yerel karşılığı bulunan hedef türleri: bunların kimlikleri kanonik
 * sabitlerde GERÇEKTEN var olmalıdır. Diğerleri açık dış referanstır ve
 * yerel bir karşılığı olmadığı için doğrulanmış SAYILMAZ.
 */
export const LOCAL_RELATION_TARGETS: RelationTargetType[] = [
  RelationTargetType.STRATEGY_PILLAR,
  RelationTargetType.STRATEGY_CLAIM,
];

export function isLocalRelationTarget(t: RelationTargetType): boolean {
  return LOCAL_RELATION_TARGETS.includes(t);
}

export const RecordProvenance = {
  /** Deterministik ilk açılış tohumundan geldi. */
  SEED: 'SEED',
  /** Kullanıcı tarafından girildi veya düzenlendi. */
  USER: 'USER',
} as const;
export type RecordProvenance = (typeof RecordProvenance)[keyof typeof RecordProvenance];

export const PROVENANCE_LABELS: Record<RecordProvenance, string> = {
  SEED: 'Tohum verisi',
  USER: 'Kullanıcı girdisi',
};

/** Dışa yönelik, tipli ve hedefi kararlı olan tek bir bağ. */
export interface RecordRelation {
  targetType: RelationTargetType;
  /** Kararlı hedef kimliği — boş bırakılamaz. */
  targetId: string;
  /** Türkçe, kullanıcıya gösterilen etiket — boş bırakılamaz. */
  label: string;
  kind: RelationKind;
  source: SourceRef | null;
  /** Hedefin yerel kanonik veride GERÇEKTEN bulunup bulunmadığı. */
  verified: boolean;
}

/** Her kurumsal kaydın ortak zarfı. */
export interface EnterpriseRecord {
  id: string;
  recordType: RecordType;
  relations: RecordRelation[];
  provenance: RecordProvenance;
  /** Kaydın bütününün doğrulanmış sayılıp sayılmadığı. */
  verified: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Zarfın zorunlu alan seti — sayı değil, alan bütünlüğü kabul ölçütüdür. */
export const ENTERPRISE_RECORD_FIELDS = [
  'id',
  'recordType',
  'relations',
  'provenance',
  'verified',
  'createdAt',
  'updatedAt',
] as const;

/** İki bağın aynı hedefi göstermesi ikinci bir kanonik bağ üretir. */
export function relationKey(r: Pick<RecordRelation, 'targetType' | 'targetId'>): string {
  return `${r.targetType}:${r.targetId}`;
}
