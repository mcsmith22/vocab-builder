import { z } from 'zod';
import { normalizeUtcIsoTimestamp } from '../domain/date';
import type {
  BackupBundle,
  MasteryStage,
  PlacementBandConfidence,
  PlacementRun,
  PlacementRunStatus,
  ReviewEvent,
  ReviewEventKind,
  ReviewRating,
  SrsState,
  StudySession,
  StudySessionStatus,
  WordProgress,
} from '../domain/types';
import type { StorageResult } from './adapter';

export const BACKUP_SCHEMA_VERSION = 1;

const nonEmptyStringSchema = z.string().refine((value) => value.trim().length > 0, {
  message: 'Must be a non-empty string.',
});

const utcIsoTimestampSchema = z.string().transform((value, ctx) => {
  const normalized = normalizeUtcIsoTimestamp(value);
  if (normalized === undefined) {
    ctx.addIssue({
      code: 'custom',
      message: `Must be a valid UTC ISO-8601 timestamp (YYYY-MM-DDTHH:mm:ssZ or .sssZ), received "${value}".`,
    });
    return z.NEVER;
  }
  return normalized;
});

const finiteNonNegativeNumberSchema = z.number().finite().min(0);
const nonNegativeIntSchema = z.number().int().min(0);

export const placementRunStatusSchema = z.enum([
  'in_progress',
  'completed',
  'abandoned',
]) satisfies z.ZodType<PlacementRunStatus>;

export const placementBandConfidenceSchema = z.strictObject({
  tierId: nonEmptyStringSchema,
  knownRatio: z.number().finite().min(0).max(1),
  sampleCount: nonNegativeIntSchema,
  confidence: z.number().finite().min(0).max(1),
}) satisfies z.ZodType<PlacementBandConfidence>;

export const placementRunSchema = z.strictObject({
  id: nonEmptyStringSchema,
  status: placementRunStatusSchema,
  startedAt: utcIsoTimestampSchema,
  completedAt: utcIsoTimestampSchema.optional(),
  durationMs: finiteNonNegativeNumberSchema.optional(),
  itemCount: nonNegativeIntSchema,
  estimatedLemmaLow: finiteNonNegativeNumberSchema.optional(),
  estimatedLemmaHigh: finiteNonNegativeNumberSchema.optional(),
  estimatedPercentileLow: z.number().finite().min(0).max(100).optional(),
  estimatedPercentileHigh: z.number().finite().min(0).max(100).optional(),
  startingTierId: nonEmptyStringSchema.optional(),
  bandConfidences: z.array(placementBandConfidenceSchema),
  lexiconVersion: nonEmptyStringSchema.optional(),
}) satisfies z.ZodType<PlacementRun>;

export const masteryStageSchema = z.enum([
  'unseen',
  'known_baseline',
  'introducing',
  'recognition',
  'recall',
  'mastered',
  'struggled',
]) satisfies z.ZodType<MasteryStage>;

export const srsStateSchema = z.strictObject({
  due: utcIsoTimestampSchema,
  stability: finiteNonNegativeNumberSchema,
  difficulty: finiteNonNegativeNumberSchema,
  elapsedDays: finiteNonNegativeNumberSchema,
  scheduledDays: finiteNonNegativeNumberSchema,
  reps: nonNegativeIntSchema,
  lapses: nonNegativeIntSchema,
  state: nonNegativeIntSchema,
  lastReview: utcIsoTimestampSchema.optional(),
  learningSteps: nonNegativeIntSchema.optional(),
}) satisfies z.ZodType<SrsState>;

export const wordProgressSchema = z.strictObject({
  lexemeId: nonEmptyStringSchema,
  stage: masteryStageSchema,
  tierId: nonEmptyStringSchema,
  srs: srsStateSchema.optional(),
  correctCount: nonNegativeIntSchema,
  incorrectCount: nonNegativeIntSchema,
  recognitionPassCount: nonNegativeIntSchema,
  recallPassCount: nonNegativeIntSchema,
  srsReviewPassCount: nonNegativeIntSchema,
  skipKnownCount: nonNegativeIntSchema,
  flaggedKnown: z.boolean(),
  flaggedStruggled: z.boolean(),
  lastReviewedAt: utcIsoTimestampSchema.optional(),
  updatedAt: utcIsoTimestampSchema,
  lexiconVersion: nonEmptyStringSchema.optional(),
}) satisfies z.ZodType<WordProgress>;

export const studySessionStatusSchema = z.enum([
  'active',
  'completed',
  'abandoned',
]) satisfies z.ZodType<StudySessionStatus>;

export const studySessionSchema = z.strictObject({
  id: nonEmptyStringSchema,
  status: studySessionStatusSchema,
  startedAt: utcIsoTimestampSchema,
  completedAt: utcIsoTimestampSchema.optional(),
  durationMs: finiteNonNegativeNumberSchema.optional(),
  dueReviewCount: nonNegativeIntSchema,
  newWordCount: nonNegativeIntSchema,
  completedItemCount: nonNegativeIntSchema,
  correctCount: nonNegativeIntSchema,
  incorrectCount: nonNegativeIntSchema,
  tierId: nonEmptyStringSchema.optional(),
}) satisfies z.ZodType<StudySession>;

export const reviewEventKindSchema = z.enum([
  'placement_know',
  'placement_unsure',
  'placement_dont_know',
  'placement_spot_check',
  'teach_view',
  'recognition',
  'recall',
  'srs_review',
  'skip_known',
  'manual_reset',
  'manual_flag_known',
  'manual_flag_struggled',
]) satisfies z.ZodType<ReviewEventKind>;

export const reviewRatingSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
]) satisfies z.ZodType<ReviewRating>;

export const reviewEventSchema = z.strictObject({
  id: nonEmptyStringSchema,
  lexemeId: nonEmptyStringSchema,
  kind: reviewEventKindSchema,
  occurredAt: utcIsoTimestampSchema,
  correct: z.boolean().optional(),
  rating: reviewRatingSchema.optional(),
  responseMs: finiteNonNegativeNumberSchema.optional(),
  intervalDays: finiteNonNegativeNumberSchema.optional(),
  sessionId: nonEmptyStringSchema.optional(),
  placementRunId: nonEmptyStringSchema.optional(),
  stageBefore: masteryStageSchema.optional(),
  stageAfter: masteryStageSchema.optional(),
  note: z.string().optional(),
}) satisfies z.ZodType<ReviewEvent>;

export const backupBundleSchema = z.strictObject({
  schemaVersion: z.literal(BACKUP_SCHEMA_VERSION),
  exportedAt: utcIsoTimestampSchema,
  placementRuns: z.array(placementRunSchema),
  wordProgress: z.array(wordProgressSchema),
  studySessions: z.array(studySessionSchema),
  reviewEvents: z.array(reviewEventSchema),
}) satisfies z.ZodType<BackupBundle>;

function validationError(message: string, cause?: unknown): StorageResult<never> {
  return {
    ok: false,
    error:
      cause === undefined
        ? { code: 'VALIDATION_ERROR', operation: 'importBackup', message }
        : { code: 'VALIDATION_ERROR', operation: 'importBackup', message, cause },
  };
}

function findDuplicateKey<T>(
  items: ReadonlyArray<T>,
  getKey: (item: T) => string,
): string | undefined {
  const seen = new Set<string>();
  for (const item of items) {
    const key = getKey(item);
    if (seen.has(key)) return key;
    seen.add(key);
  }
  return undefined;
}

function formatZodIssues(error: z.ZodError): string {
  const issues = error.issues.slice(0, 3).map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join('.') : 'root';
    return `${path}: ${issue.message}`;
  });
  const suffix = error.issues.length > 3 ? ` (+${error.issues.length - 3} more)` : '';
  return `Invalid backup bundle: ${issues.join('; ')}${suffix}`;
}

export function serializeBackupBundle(bundle: BackupBundle): string {
  return JSON.stringify(bundle, null, 2);
}

export function parseBackupBundle(rawJson: string): StorageResult<BackupBundle> {
  if (typeof rawJson !== 'string') {
    return validationError('Backup payload must be a JSON string.');
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJson);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return validationError(`Malformed JSON backup file: ${reason}`, error);
  }

  if (parsedJson === null || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
    return validationError('Backup payload must be a JSON object.');
  }

  const candidate = parsedJson as Record<string, unknown>;
  if (!('schemaVersion' in candidate)) {
    return validationError('Missing required backup field "schemaVersion".');
  }

  const version = candidate.schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    return validationError(
      `Invalid backup schemaVersion "${String(version)}"; expected integer ${BACKUP_SCHEMA_VERSION}.`,
    );
  }

  if (version !== BACKUP_SCHEMA_VERSION) {
    return validationError(
      `Unsupported backup schemaVersion ${version}; expected ${BACKUP_SCHEMA_VERSION}.`,
    );
  }

  const validated = backupBundleSchema.safeParse(parsedJson);
  if (!validated.success) {
    return validationError(formatZodIssues(validated.error), validated.error);
  }

  const bundle = validated.data;

  const dupRun = findDuplicateKey(bundle.placementRuns, (item) => item.id);
  if (dupRun !== undefined) {
    return validationError(`Duplicate placementRuns id "${dupRun}" in backup bundle.`);
  }

  const dupProgress = findDuplicateKey(bundle.wordProgress, (item) => item.lexemeId);
  if (dupProgress !== undefined) {
    return validationError(`Duplicate wordProgress lexemeId "${dupProgress}" in backup bundle.`);
  }

  const dupSession = findDuplicateKey(bundle.studySessions, (item) => item.id);
  if (dupSession !== undefined) {
    return validationError(`Duplicate studySessions id "${dupSession}" in backup bundle.`);
  }

  const dupEvent = findDuplicateKey(bundle.reviewEvents, (item) => item.id);
  if (dupEvent !== undefined) {
    return validationError(`Duplicate reviewEvents id "${dupEvent}" in backup bundle.`);
  }

  return { ok: true, value: bundle };
}
