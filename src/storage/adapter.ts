import type {
  BackupBundle,
  LexemeId,
  MasteryStage,
  PlacementRun,
  Result,
  ReviewEvent,
  ReviewEventKind,
  ReviewRating,
  StudySession,
  WordProgress,
} from '../domain/types';

export type StorageErrorCode =
  | 'DATABASE_CLOSED'
  | 'DUPLICATE_KEY'
  | 'QUOTA_EXCEEDED'
  | 'VALIDATION_ERROR'
  | 'TRANSACTION_FAILED'
  | 'NOT_FOUND'
  | 'UNKNOWN_ERROR';

export interface StorageError {
  code: StorageErrorCode;
  message: string;
  operation: string;
  cause?: unknown;
}

export type StorageResult<T> = Result<T, StorageError>;

export interface DateRange {
  /** Inclusive lower bound (UTC ISO-8601). */
  from: string;
  /** Inclusive upper bound (UTC ISO-8601). */
  to: string;
}

export interface BackupImportSummary {
  schemaVersion: number;
  exportedAt: string;
  placementRunCount: number;
  wordProgressCount: number;
  studySessionCount: number;
  reviewEventCount: number;
}

export interface ReviewEventInput {
  id?: string;
  lexemeId: LexemeId;
  kind: ReviewEventKind;
  /** Defaults to the current UTC timestamp (`new Date().toISOString()`). */
  occurredAt?: string;
  correct?: boolean;
  rating?: ReviewRating;
  responseMs?: number;
  intervalDays?: number;
  sessionId?: string;
  placementRunId?: string;
  stageBefore?: MasteryStage;
  stageAfter?: MasteryStage;
  note?: string;
}

/**
 * Replaceable local-first persistence port (AD-2, INV-1).
 *
 * UI and domain modules depend on this interface instead of Dexie or IndexedDB
 * directly, preserving a clean seam for a future `SyncAdapter`.
 */
export interface StorageAdapter {
  // PlacementRun
  savePlacementRun(run: PlacementRun): Promise<StorageResult<PlacementRun>>;
  getPlacementRun(id: string): Promise<StorageResult<PlacementRun | undefined>>;
  listPlacementRuns(): Promise<StorageResult<PlacementRun[]>>;
  deletePlacementRun(id: string): Promise<StorageResult<void>>;

  // WordProgress
  saveWordProgress(progress: WordProgress): Promise<StorageResult<WordProgress>>;
  bulkSaveWordProgress(items: ReadonlyArray<WordProgress>): Promise<StorageResult<number>>;
  getWordProgress(lexemeId: LexemeId): Promise<StorageResult<WordProgress | undefined>>;
  listWordProgress(): Promise<StorageResult<WordProgress[]>>;
  listWordProgressByStage(stage: MasteryStage): Promise<StorageResult<WordProgress[]>>;
  deleteWordProgress(lexemeId: LexemeId): Promise<StorageResult<void>>;

  // StudySession
  saveStudySession(session: StudySession): Promise<StorageResult<StudySession>>;
  getStudySession(id: string): Promise<StorageResult<StudySession | undefined>>;
  listStudySessions(): Promise<StorageResult<StudySession[]>>;
  listCompletedStudySessions(): Promise<StorageResult<StudySession[]>>;
  deleteStudySession(id: string): Promise<StorageResult<void>>;

  // ReviewEvent (append-only)
  appendReviewEvent(event: ReviewEventInput): Promise<StorageResult<ReviewEvent>>;
  getReviewEvent(id: string): Promise<StorageResult<ReviewEvent | undefined>>;
  listReviewEvents(): Promise<StorageResult<ReviewEvent[]>>;
  getReviewEventsByLexeme(lexemeId: LexemeId): Promise<StorageResult<ReviewEvent[]>>;
  getReviewEventsBySession(sessionId: string): Promise<StorageResult<ReviewEvent[]>>;
  getReviewEventsByDateRange(range: DateRange): Promise<StorageResult<ReviewEvent[]>>;

  // Backup & Restore (INV-6)
  exportBackup(): Promise<StorageResult<BackupBundle>>;
  importBackup(rawJson: string): Promise<StorageResult<BackupImportSummary>>;

  // Lifecycle
  close(): Promise<void>;
}
