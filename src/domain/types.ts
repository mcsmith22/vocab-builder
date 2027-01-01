/**
 * Canonical domain contracts for Vocab Builder v1.
 *
 * Pure TypeScript module: zero imports from React, Dexie, or browser DOM globals.
 * All persisted timestamps are UTC ISO-8601 strings.
 * All learner-data identifiers use `crypto.randomUUID()`, except `LexemeId`
 * which uses the canonical slug `<normalized_lemma>__<pos>`.
 */

export interface Ok<T> {
  readonly ok: true;
  readonly value: T;
}

export interface Err<E> {
  readonly ok: false;
  readonly error: E;
}

export type Result<T, E = Error> = Ok<T> | Err<E>;

export type LexemeId = string;

export type PartOfSpeech =
  | 'noun'
  | 'verb'
  | 'adj'
  | 'adv'
  | 'prep'
  | 'conj'
  | 'pron'
  | 'det'
  | 'interj'
  | 'num'
  | 'other';

export interface Lexeme {
  id: LexemeId;
  lemma: string;
  pos: PartOfSpeech;
  frequencyRank: number;
  zipf: number;
  tierId: string;
  definitions: string[];
  example?: string;
  ipa?: string;
  registers: string[];
  domains: string[];
  roots: string[];
  lexiconVersion: string;
}

export type TierStatus = 'locked' | 'active' | 'skipped_by_placement' | 'completed';

export interface Tier {
  id: string;
  index: number;
  label: string;
  minRank: number;
  maxRank: number;
  wordCount: number;
  shardPath: string;
  status?: TierStatus;
}

export interface LexiconShardRef {
  tierId: string;
  path: string;
  wordCount: number;
  sha256: string;
  gzipBytes?: number;
}

export interface LexiconManifest {
  schemaVersion: number;
  lexiconVersion: string;
  generatedAt: string;
  totalLemmas: number;
  tiers: Tier[];
  shards: LexiconShardRef[];
  probesPath?: string;
  attributionPath?: string;
}

export type PlacementRunStatus = 'in_progress' | 'completed' | 'abandoned';

export interface PlacementBandConfidence {
  tierId: string;
  knownRatio: number;
  sampleCount: number;
  confidence: number;
}

export interface PlacementRun {
  id: string;
  status: PlacementRunStatus;
  startedAt: string;
  completedAt?: string;
  durationMs?: number;
  itemCount: number;
  estimatedLemmaLow?: number;
  estimatedLemmaHigh?: number;
  estimatedPercentileLow?: number;
  estimatedPercentileHigh?: number;
  startingTierId?: string;
  bandConfidences: PlacementBandConfidence[];
  lexiconVersion?: string;
}

export type MasteryStage =
  | 'unseen'
  | 'known_baseline'
  | 'introducing'
  | 'recognition'
  | 'recall'
  | 'mastered'
  | 'struggled';

export interface SrsState {
  due: string;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  state: number;
  lastReview?: string;
  learningSteps?: number;
}

export interface WordProgress {
  lexemeId: LexemeId;
  stage: MasteryStage;
  tierId: string;
  srs?: SrsState;
  correctCount: number;
  incorrectCount: number;
  recognitionPassCount: number;
  recallPassCount: number;
  srsReviewPassCount: number;
  skipKnownCount: number;
  flaggedKnown: boolean;
  flaggedStruggled: boolean;
  lastReviewedAt?: string;
  updatedAt: string;
  lexiconVersion?: string;
}

export type StudySessionStatus = 'active' | 'completed' | 'abandoned';

export interface StudySession {
  id: string;
  status: StudySessionStatus;
  startedAt: string;
  completedAt?: string;
  durationMs?: number;
  dueReviewCount: number;
  newWordCount: number;
  completedItemCount: number;
  correctCount: number;
  incorrectCount: number;
  tierId?: string;
}

export type ReviewEventKind =
  | 'placement_know'
  | 'placement_unsure'
  | 'placement_dont_know'
  | 'placement_spot_check'
  | 'teach_view'
  | 'recognition'
  | 'recall'
  | 'srs_review'
  | 'skip_known'
  | 'manual_reset'
  | 'manual_flag_known'
  | 'manual_flag_struggled';

export type ReviewRating = 1 | 2 | 3 | 4;

export interface ReviewEvent {
  id: string;
  lexemeId: LexemeId;
  kind: ReviewEventKind;
  occurredAt: string;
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

export interface TierProgressSummary {
  tierId: string;
  label: string;
  status: TierStatus;
  totalWords: number;
  knownBaselineCount: number;
  learningCount: number;
  masteredCount: number;
  struggledCount: number;
}

export interface AccuracyBreakdown {
  key: string;
  attempts: number;
  correct: number;
  accuracy: number;
}

export interface RetentionBucket {
  minIntervalDays: number;
  attempts: number;
  correct: number;
  accuracy: number;
}

export interface ProfileSnapshot {
  computedAt: string;
  estimatedLemmaLow: number;
  estimatedLemmaHigh: number;
  estimatedPercentileLow: number;
  estimatedPercentileHigh: number;
  benchmarkNote: string;
  totalTrackedWords: number;
  masteredCount: number;
  knownBaselineCount: number;
  learningCount: number;
  struggledCount: number;
  dueReviewCount: number;
  completedBurstsCount: number;
  distinctActiveDays: number;
  activeDayDates: string[];
  medianBurstDurationMs?: number;
  skipKnownRatioFirst20?: number;
  tiers: TierProgressSummary[];
  retentionByInterval: RetentionBucket[];
  weakBands: AccuracyBreakdown[];
  domainAccuracy: AccuracyBreakdown[];
  registerAccuracy: AccuracyBreakdown[];
  rootAccuracy: AccuracyBreakdown[];
}

export type BackupBundleState = 'exported' | 'validated' | 'imported';

export interface BackupBundle {
  schemaVersion: number;
  exportedAt: string;
  placementRuns: PlacementRun[];
  wordProgress: WordProgress[];
  studySessions: StudySession[];
  reviewEvents: ReviewEvent[];
}
