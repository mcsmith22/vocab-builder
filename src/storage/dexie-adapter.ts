import Dexie, { type EntityTable } from 'dexie';
import { normalizeUtcIsoTimestamp } from '../domain/date';
import type {
  BackupBundle,
  LexemeId,
  MasteryStage,
  PlacementRun,
  ReviewEvent,
  StudySession,
  WordProgress,
} from '../domain/types';
import type {
  BackupImportSummary,
  DateRange,
  ReviewEventInput,
  StorageAdapter,
  StorageError,
  StorageErrorCode,
  StorageResult,
} from './adapter';
import { BACKUP_SCHEMA_VERSION, parseBackupBundle } from './backup';

export const DEFAULT_DB_NAME = 'vocab-builder-db';
export const DB_SCHEMA_VERSION = 1;

export interface DexieStorageAdapterOptions {
  dbName?: string;
  indexedDB?: IDBFactory;
  IDBKeyRange?: typeof IDBKeyRange;
}

class VocabBuilderDatabase extends Dexie {
  placementRuns!: EntityTable<PlacementRun, 'id'>;
  wordProgress!: EntityTable<WordProgress, 'lexemeId'>;
  studySessions!: EntityTable<StudySession, 'id'>;
  reviewEvents!: EntityTable<ReviewEvent, 'id'>;

  constructor(options: DexieStorageAdapterOptions = {}) {
    const dexieOptions =
      options.indexedDB !== undefined || options.IDBKeyRange !== undefined
        ? {
            indexedDB: options.indexedDB,
            IDBKeyRange: options.IDBKeyRange,
          }
        : undefined;

    super(options.dbName ?? DEFAULT_DB_NAME, dexieOptions);

    this.version(DB_SCHEMA_VERSION).stores({
      placementRuns: 'id, status, startedAt, completedAt',
      wordProgress: 'lexemeId, stage, tierId, updatedAt, lastReviewedAt',
      studySessions: 'id, status, startedAt, completedAt',
      reviewEvents:
        'id, lexemeId, sessionId, placementRunId, kind, occurredAt, [lexemeId+occurredAt]',
    });
  }
}

function ok<T>(value: T): StorageResult<T> {
  return { ok: true, value };
}

function err<T>(
  code: StorageErrorCode,
  operation: string,
  message: string,
  cause?: unknown,
): StorageResult<T> {
  const error: StorageError = cause === undefined ? { code, operation, message } : { code, operation, message, cause };
  return { ok: false, error };
}

function mapDexieError(error: unknown, operation: string): StorageError {
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : String(error);

  if (name === 'DatabaseClosedError' || name === 'InvalidStateError') {
    return { code: 'DATABASE_CLOSED', operation, message, cause: error };
  }
  if (name === 'ConstraintError') {
    return { code: 'DUPLICATE_KEY', operation, message, cause: error };
  }
  if (name === 'QuotaExceededError') {
    return { code: 'QUOTA_EXCEEDED', operation, message, cause: error };
  }
  if (name === 'AbortError' || name === 'TransactionInactiveError') {
    return { code: 'TRANSACTION_FAILED', operation, message, cause: error };
  }

  return { code: 'UNKNOWN_ERROR', operation, message, cause: error };
}

async function runStorageOp<T>(
  operation: string,
  fn: () => Promise<StorageResult<T>>,
): Promise<StorageResult<T>> {
  try {
    return await fn();
  } catch (error) {
    return { ok: false, error: mapDexieError(error, operation) };
  }
}

function validateNonEmptyString(value: string): boolean {
  return value.trim().length > 0;
}

function cloneRecord<T>(record: T): T {
  return structuredClone(record);
}

function normalizeOptionalUtcTimestamp(value: string | undefined): {
  valid: boolean;
  value: string | undefined;
} {
  if (value === undefined) return { valid: true, value: undefined };
  const normalized = normalizeUtcIsoTimestamp(value);
  return normalized === undefined ? { valid: false, value: undefined } : { valid: true, value: normalized };
}

function compareByOccurredAtThenId(a: ReviewEvent, b: ReviewEvent): number {
  const timeCmp = a.occurredAt.localeCompare(b.occurredAt);
  if (timeCmp !== 0) return timeCmp;
  return a.id.localeCompare(b.id);
}

function compareSessionsByStartedAtThenId(a: StudySession, b: StudySession): number {
  const timeCmp = Date.parse(a.startedAt) - Date.parse(b.startedAt);
  if (timeCmp !== 0) return timeCmp;
  return a.id.localeCompare(b.id);
}

export class DexieStorageAdapter implements StorageAdapter {
  private readonly db: VocabBuilderDatabase;

  constructor(options: DexieStorageAdapterOptions = {}) {
    this.db = new VocabBuilderDatabase(options);
  }

  // PlacementRun

  async savePlacementRun(run: PlacementRun): Promise<StorageResult<PlacementRun>> {
    return runStorageOp('savePlacementRun', async () => {
      if (!validateNonEmptyString(run.id)) {
        return err('VALIDATION_ERROR', 'savePlacementRun', 'PlacementRun.id must be a non-empty string.');
      }
      const startedAt = normalizeUtcIsoTimestamp(run.startedAt);
      if (startedAt === undefined) {
        return err(
          'VALIDATION_ERROR',
          'savePlacementRun',
          `PlacementRun.startedAt must be a valid UTC ISO-8601 timestamp, received "${run.startedAt}".`,
        );
      }
      const completedAt = normalizeOptionalUtcTimestamp(run.completedAt);
      if (!completedAt.valid) {
        return err(
          'VALIDATION_ERROR',
          'savePlacementRun',
          `PlacementRun.completedAt must be a valid UTC ISO-8601 timestamp, received "${run.completedAt}".`,
        );
      }

      const copy = cloneRecord({
        ...run,
        startedAt,
        ...(completedAt.value !== undefined ? { completedAt: completedAt.value } : {}),
      });
      await this.db.placementRuns.put(copy);
      return ok(cloneRecord(copy));
    });
  }

  async getPlacementRun(id: string): Promise<StorageResult<PlacementRun | undefined>> {
    return runStorageOp('getPlacementRun', async () => {
      const record = await this.db.placementRuns.get(id);
      return ok(record);
    });
  }

  async listPlacementRuns(): Promise<StorageResult<PlacementRun[]>> {
    return runStorageOp('listPlacementRuns', async () => {
      const records = await this.db.placementRuns.toArray();
      records.sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt) || a.id.localeCompare(b.id));
      return ok(records);
    });
  }

  async deletePlacementRun(id: string): Promise<StorageResult<void>> {
    return runStorageOp('deletePlacementRun', async () => {
      await this.db.placementRuns.delete(id);
      return ok(undefined);
    });
  }

  // WordProgress

  async saveWordProgress(progress: WordProgress): Promise<StorageResult<WordProgress>> {
    return runStorageOp('saveWordProgress', async () => {
      const normalized = this.normalizeWordProgress(progress, 'saveWordProgress');
      if (!normalized.ok) return normalized;

      await this.db.wordProgress.put(normalized.value);
      return ok(cloneRecord(normalized.value));
    });
  }

  async bulkSaveWordProgress(items: ReadonlyArray<WordProgress>): Promise<StorageResult<number>> {
    return runStorageOp('bulkSaveWordProgress', async () => {
      const copies: WordProgress[] = [];
      for (const item of items) {
        const normalized = this.normalizeWordProgress(item, 'bulkSaveWordProgress');
        if (!normalized.ok) return normalized;
        copies.push(normalized.value);
      }

      await this.db.wordProgress.bulkPut(copies);
      return ok(copies.length);
    });
  }

  async getWordProgress(lexemeId: LexemeId): Promise<StorageResult<WordProgress | undefined>> {
    return runStorageOp('getWordProgress', async () => {
      const record = await this.db.wordProgress.get(lexemeId);
      return ok(record);
    });
  }

  async listWordProgress(): Promise<StorageResult<WordProgress[]>> {
    return runStorageOp('listWordProgress', async () => {
      const records = await this.db.wordProgress.toArray();
      return ok(records);
    });
  }

  async listWordProgressByStage(stage: MasteryStage): Promise<StorageResult<WordProgress[]>> {
    return runStorageOp('listWordProgressByStage', async () => {
      const records = await this.db.wordProgress.where('stage').equals(stage).toArray();
      return ok(records);
    });
  }

  async deleteWordProgress(lexemeId: LexemeId): Promise<StorageResult<void>> {
    return runStorageOp('deleteWordProgress', async () => {
      await this.db.wordProgress.delete(lexemeId);
      return ok(undefined);
    });
  }

  // StudySession

  async saveStudySession(session: StudySession): Promise<StorageResult<StudySession>> {
    return runStorageOp('saveStudySession', async () => {
      if (!validateNonEmptyString(session.id)) {
        return err('VALIDATION_ERROR', 'saveStudySession', 'StudySession.id must be a non-empty string.');
      }
      const startedAt = normalizeUtcIsoTimestamp(session.startedAt);
      if (startedAt === undefined) {
        return err(
          'VALIDATION_ERROR',
          'saveStudySession',
          `StudySession.startedAt must be a valid UTC ISO-8601 timestamp, received "${session.startedAt}".`,
        );
      }
      const completedAt = normalizeOptionalUtcTimestamp(session.completedAt);
      if (!completedAt.valid) {
        return err(
          'VALIDATION_ERROR',
          'saveStudySession',
          `StudySession.completedAt must be a valid UTC ISO-8601 timestamp, received "${session.completedAt}".`,
        );
      }

      const copy = cloneRecord({
        ...session,
        startedAt,
        ...(completedAt.value !== undefined ? { completedAt: completedAt.value } : {}),
      });
      await this.db.studySessions.put(copy);
      return ok(cloneRecord(copy));
    });
  }

  async getStudySession(id: string): Promise<StorageResult<StudySession | undefined>> {
    return runStorageOp('getStudySession', async () => {
      const record = await this.db.studySessions.get(id);
      return ok(record);
    });
  }

  async listStudySessions(): Promise<StorageResult<StudySession[]>> {
    return runStorageOp('listStudySessions', async () => {
      const records = await this.db.studySessions.toArray();
      records.sort(compareSessionsByStartedAtThenId);
      return ok(records);
    });
  }

  async listCompletedStudySessions(): Promise<StorageResult<StudySession[]>> {
    return runStorageOp('listCompletedStudySessions', async () => {
      const records = await this.db.studySessions.where('status').equals('completed').toArray();
      records.sort(compareSessionsByStartedAtThenId);
      return ok(records);
    });
  }

  async deleteStudySession(id: string): Promise<StorageResult<void>> {
    return runStorageOp('deleteStudySession', async () => {
      await this.db.studySessions.delete(id);
      return ok(undefined);
    });
  }

  // ReviewEvent (append-only)

  async appendReviewEvent(event: ReviewEventInput): Promise<StorageResult<ReviewEvent>> {
    return runStorageOp('appendReviewEvent', async () => {
      if (!validateNonEmptyString(event.lexemeId)) {
        return err(
          'VALIDATION_ERROR',
          'appendReviewEvent',
          'ReviewEvent.lexemeId must be a non-empty string.',
        );
      }

      const id = event.id ?? crypto.randomUUID();
      if (!validateNonEmptyString(id)) {
        return err('VALIDATION_ERROR', 'appendReviewEvent', 'ReviewEvent.id must be a non-empty string.');
      }

      const rawTimestamp = event.occurredAt ?? new Date().toISOString();
      const occurredAt = normalizeUtcIsoTimestamp(rawTimestamp);
      if (occurredAt === undefined) {
        return err(
          'VALIDATION_ERROR',
          'appendReviewEvent',
          `ReviewEvent.occurredAt must be a valid UTC ISO-8601 timestamp, received "${rawTimestamp}".`,
        );
      }

      const record: ReviewEvent = cloneRecord({
        ...event,
        id,
        occurredAt,
      });

      // Use `.add()` (never `.put()`) so prior events cannot be overwritten.
      await this.db.reviewEvents.add(record);
      return ok(cloneRecord(record));
    });
  }

  async getReviewEvent(id: string): Promise<StorageResult<ReviewEvent | undefined>> {
    return runStorageOp('getReviewEvent', async () => {
      const record = await this.db.reviewEvents.get(id);
      return ok(record);
    });
  }

  async listReviewEvents(): Promise<StorageResult<ReviewEvent[]>> {
    return runStorageOp('listReviewEvents', async () => {
      const records = await this.db.reviewEvents.toArray();
      records.sort(compareByOccurredAtThenId);
      return ok(records);
    });
  }

  async getReviewEventsByLexeme(lexemeId: LexemeId): Promise<StorageResult<ReviewEvent[]>> {
    return runStorageOp('getReviewEventsByLexeme', async () => {
      const records = await this.db.reviewEvents.where('lexemeId').equals(lexemeId).toArray();
      records.sort(compareByOccurredAtThenId);
      return ok(records);
    });
  }

  async getReviewEventsBySession(sessionId: string): Promise<StorageResult<ReviewEvent[]>> {
    return runStorageOp('getReviewEventsBySession', async () => {
      const records = await this.db.reviewEvents.where('sessionId').equals(sessionId).toArray();
      records.sort(compareByOccurredAtThenId);
      return ok(records);
    });
  }

  async getReviewEventsByDateRange(range: DateRange): Promise<StorageResult<ReviewEvent[]>> {
    return runStorageOp('getReviewEventsByDateRange', async () => {
      const from = normalizeUtcIsoTimestamp(range.from);
      if (from === undefined) {
        return err(
          'VALIDATION_ERROR',
          'getReviewEventsByDateRange',
          `DateRange.from must be a valid UTC ISO-8601 timestamp, received "${range.from}".`,
        );
      }

      const to = normalizeUtcIsoTimestamp(range.to);
      if (to === undefined) {
        return err(
          'VALIDATION_ERROR',
          'getReviewEventsByDateRange',
          `DateRange.to must be a valid UTC ISO-8601 timestamp, received "${range.to}".`,
        );
      }

      if (from > to) {
        return ok([]);
      }

      const records = await this.db.reviewEvents
        .where('occurredAt')
        .between(from, to, true, true)
        .toArray();
      records.sort(compareByOccurredAtThenId);
      return ok(records);
    });
  }

  // Backup & Restore (INV-6)

  async exportBackup(): Promise<StorageResult<BackupBundle>> {
    return runStorageOp('exportBackup', async () => {
      const snapshot = await this.db.transaction(
        'r',
        [this.db.placementRuns, this.db.wordProgress, this.db.studySessions, this.db.reviewEvents],
        async () => {
          const [placementRuns, wordProgress, studySessions, reviewEvents] = await Promise.all([
            this.db.placementRuns.toArray(),
            this.db.wordProgress.toArray(),
            this.db.studySessions.toArray(),
            this.db.reviewEvents.toArray(),
          ]);
          return { placementRuns, wordProgress, studySessions, reviewEvents };
        },
      );

      snapshot.placementRuns.sort(
        (a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt) || a.id.localeCompare(b.id),
      );
      snapshot.wordProgress.sort((a, b) => a.lexemeId.localeCompare(b.lexemeId));
      snapshot.studySessions.sort(compareSessionsByStartedAtThenId);
      snapshot.reviewEvents.sort(compareByOccurredAtThenId);

      return ok({
        schemaVersion: BACKUP_SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        placementRuns: snapshot.placementRuns.map(cloneRecord),
        wordProgress: snapshot.wordProgress.map(cloneRecord),
        studySessions: snapshot.studySessions.map(cloneRecord),
        reviewEvents: snapshot.reviewEvents.map(cloneRecord),
      });
    });
  }

  async importBackup(rawJson: string): Promise<StorageResult<BackupImportSummary>> {
    return runStorageOp('importBackup', async () => {
      const parsed = parseBackupBundle(rawJson);
      if (!parsed.ok) {
        return parsed;
      }

      const bundle = parsed.value;
      const placementRuns = bundle.placementRuns.map(cloneRecord);
      const wordProgress = bundle.wordProgress.map(cloneRecord);
      const studySessions = bundle.studySessions.map(cloneRecord);
      const reviewEvents = bundle.reviewEvents.map(cloneRecord);

      await this.db.transaction(
        'rw',
        [this.db.placementRuns, this.db.wordProgress, this.db.studySessions, this.db.reviewEvents],
        async () => {
          await this.db.placementRuns.clear();
          await this.db.wordProgress.clear();
          await this.db.studySessions.clear();
          await this.db.reviewEvents.clear();

          if (placementRuns.length > 0) {
            await this.db.placementRuns.bulkAdd(placementRuns);
          }
          if (wordProgress.length > 0) {
            await this.db.wordProgress.bulkAdd(wordProgress);
          }
          if (studySessions.length > 0) {
            await this.db.studySessions.bulkAdd(studySessions);
          }
          if (reviewEvents.length > 0) {
            await this.db.reviewEvents.bulkAdd(reviewEvents);
          }
        },
      );

      return ok({
        schemaVersion: bundle.schemaVersion,
        exportedAt: bundle.exportedAt,
        placementRunCount: placementRuns.length,
        wordProgressCount: wordProgress.length,
        studySessionCount: studySessions.length,
        reviewEventCount: reviewEvents.length,
      });
    });
  }

  // Lifecycle

  async close(): Promise<void> {
    this.db.close();
  }

  private normalizeWordProgress(
    progress: WordProgress,
    operation: string,
  ): StorageResult<WordProgress> {
    if (!validateNonEmptyString(progress.lexemeId)) {
      return err('VALIDATION_ERROR', operation, 'WordProgress.lexemeId must be a non-empty string.');
    }
    if (!validateNonEmptyString(progress.tierId)) {
      return err('VALIDATION_ERROR', operation, 'WordProgress.tierId must be a non-empty string.');
    }
    const updatedAt = normalizeUtcIsoTimestamp(progress.updatedAt);
    if (updatedAt === undefined) {
      return err(
        'VALIDATION_ERROR',
        operation,
        `WordProgress.updatedAt must be a valid UTC ISO-8601 timestamp, received "${progress.updatedAt}".`,
      );
    }
    const lastReviewedAt = normalizeOptionalUtcTimestamp(progress.lastReviewedAt);
    if (!lastReviewedAt.valid) {
      return err(
        'VALIDATION_ERROR',
        operation,
        `WordProgress.lastReviewedAt must be a valid UTC ISO-8601 timestamp, received "${progress.lastReviewedAt}".`,
      );
    }

    let normalizedSrs = progress.srs;
    if (progress.srs !== undefined) {
      const due = normalizeUtcIsoTimestamp(progress.srs.due);
      if (due === undefined) {
        return err(
          'VALIDATION_ERROR',
          operation,
          `WordProgress.srs.due must be a valid UTC ISO-8601 timestamp, received "${progress.srs.due}".`,
        );
      }
      const lastReview = normalizeOptionalUtcTimestamp(progress.srs.lastReview);
      if (!lastReview.valid) {
        return err(
          'VALIDATION_ERROR',
          operation,
          `WordProgress.srs.lastReview must be a valid UTC ISO-8601 timestamp, received "${progress.srs.lastReview}".`,
        );
      }
      normalizedSrs = {
        ...progress.srs,
        due,
        ...(lastReview.value !== undefined ? { lastReview: lastReview.value } : {}),
      };
    }

    return ok(
      cloneRecord({
        ...progress,
        updatedAt,
        ...(lastReviewedAt.value !== undefined ? { lastReviewedAt: lastReviewedAt.value } : {}),
        ...(normalizedSrs !== undefined ? { srs: normalizedSrs } : {}),
      }),
    );
  }
}

export function createDexieStorageAdapter(options: DexieStorageAdapterOptions = {}): StorageAdapter {
  return new DexieStorageAdapter(options);
}
