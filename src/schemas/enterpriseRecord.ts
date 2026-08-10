import { z } from 'zod';
import {
  RecordProvenance,
  RecordType,
  RelationKind,
  RelationTargetType,
  type RecordRelation,
} from '../domain/record';
import { GoalStatus, type SmartGoal } from '../domain/smart';

/**
 * Kurumsal kayıt zarfının doğrulama şeması.
 *
 * Kimliksiz, tipsiz veya zaman damgasız bir kayıt kalıcı katmana giremez;
 * ilişkilerin hedef kimliği ve Türkçe etiketi boş bırakılamaz.
 */

const sourceRefSchema = z.object({
  system: z.string().min(1),
  ref: z.string().min(1),
  retrievedAt: z.string().nullable(),
  verified: z.boolean(),
});

const relationSchema = z.object({
  targetType: z.nativeEnum(RelationTargetType),
  targetId: z.string().min(1, 'İlişki hedef kimliği boş bırakılamaz'),
  label: z.string().min(1, 'İlişki etiketi boş bırakılamaz'),
  kind: z.nativeEnum(RelationKind),
  source: sourceRefSchema.nullable(),
  verified: z.boolean(),
});

const envelopeShape = {
  id: z.string().min(1, 'Kayıt kimliği boş bırakılamaz'),
  recordType: z.nativeEnum(RecordType),
  relations: z.array(relationSchema),
  provenance: z.nativeEnum(RecordProvenance),
  verified: z.boolean(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
};

const envelopeSchema = z.object(envelopeShape);

const measuredValueSchema = z.object({
  value: z.number().nullable(),
  unit: z.string().nullable(),
  source: sourceRefSchema.nullable(),
});

const milestoneSchema = z.object({
  title: z.string().min(1),
  due: z.string().nullable(),
  status: z.nativeEnum(GoalStatus),
});

const goalSchema = z.object({
  ...envelopeShape,
  title: z.string().min(1, 'Hedef adı boş bırakılamaz'),
  specific: z.string(),
  baseline: measuredValueSchema,
  target: measuredValueSchema,
  unit: z.string().nullable(),
  deadline: z.string().nullable(),
  owner: z.string(),
  source: sourceRefSchema.nullable(),
  cadence: z.string().nullable(),
  milestones: z.array(milestoneSchema),
  risks: z.array(z.string()),
  status: z.nativeEnum(GoalStatus),
  budget: z.object({
    amount: z.number().nullable(),
    currency: z.string().min(1),
    source: sourceRefSchema.nullable(),
  }),
});

export const recordRelationSchema: z.ZodType<RecordRelation> = relationSchema;
export const enterpriseRecordSchema = envelopeSchema;
export const smartGoalRecordSchema: z.ZodType<SmartGoal> = goalSchema;
export const smartGoalRecordArraySchema: z.ZodType<SmartGoal[]> = z.array(goalSchema);
