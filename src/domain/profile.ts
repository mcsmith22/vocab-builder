/**
 * Pure, deterministic ProfileSnapshot aggregator (E05-S1, AD-5, AD-8).
 *
 * Computes learner profile metrics directly from raw domain records and optional
 * lexicon metadata without mutating inputs, persisting caches, or touching
 * React, Dexie, or browser DOM globals.
 */

import { getDistinctLocalActiveDays, normalizeUtcIsoTimestamp } from './date';
import type {
  AccuracyBreakdown,
  Lexeme,
  LexemeId,
  MasteryStage,
  PlacementRun,
  ProfileSnapshot,
  RetentionBucket,
  ReviewEvent,
  ReviewEventKind,
  StudySession,
  Tier,
  TierProgressSummary,
  WordProgress,
} from './types';

export const RETENTION_INTERVAL_THRESHOLDS = [7, 14, 30] as const;
export const OVER_SKIP_FAILURE_THRESHOLD = 0.3;
export const OVERDUE_BACKLOG_THRESHOLD = 100;
export const FIRST_N_POST_PLACEMENT_WORDS = 20;

export const UNPLACED_BENCHMARK_NOTE =
  'No baseline placement completed yet. Run the placement quiz to compute an estimated lemma range and percentile band anchored to Brysbaert et al. (2016) adult English vocabulary benchmarks.';

export const PLACED_BENCHMARK_NOTE =
  'Estimated range only (never an exact population percentile), anchored to Brysbaert et al. (2016) adult English lemma-knowledge benchmarks (median ~42,000 lemmas for 20-year-old native speakers, with wide variance by age, reading habits, and education).';

const LEARNING_STAGES: ReadonlySet<MasteryStage> = new Set([
  'introducing',
  'recognition',
  'recall',
]);

const SKIP_EVENT_KINDS: ReadonlySet<ReviewEventKind> = new Set([
  'placement_know',
  'skip_known',
]);

const POST_SKIP_SPOT_CHECK_KINDS: ReadonlySet<ReviewEventKind> = new Set([
  'placement_spot_check',
  'recall',
  'srs_review',
]);

const POST_PLACEMENT_INTRO_KINDS: ReadonlySet<ReviewEventKind> = new Set([
  'teach_view',
  'recognition',
  'recall',
  'srs_review',
  'skip_known',
]);

export interface ComputeProfileSnapshotInput {
  wordProgress: ReadonlyArray<WordProgress>;
  reviewEvents: ReadonlyArray<ReviewEvent>;
  placementRuns: ReadonlyArray<PlacementRun>;
  studySessions: ReadonlyArray<StudySession>;
  tiers?: ReadonlyArray<Tier>;
  lexemes?: ReadonlyArray<Lexeme> | ReadonlyMap<LexemeId, Lexeme>;
  nowIso: string;
  timezoneOffsetMinutes?: number;
}

export interface ProfileTierProgressSummary extends TierProgressSummary {
  unseenCount: number;
}

export interface UncategorizedBreakdownCounts {
  domains: number;
  registers: number;
  roots: number;
}

export interface OverSkipSpotCheckDiagnostics {
  attempts: number;
  failures: number;
  failureRate: number;
  overSkipAlert: boolean;
}

export interface ProfileDiagnostics {
  tiers: ProfileTierProgressSummary[];
  uncategorizedCounts: UncategorizedBreakdownCounts;
  overSkipSpotCheck: OverSkipSpotCheckDiagnostics;
  overdueBacklogAlert: boolean;
  hasCompletedPlacement: boolean;
  latestPlacementRunId?: string;
}

export interface ProfileSnapshotResult {
  snapshot: ProfileSnapshot;
  diagnostics: ProfileDiagnostics;
}

interface Counter {
  attempts: number;
  correct: number;
}

interface TimestampedEvent {
  event: ReviewEvent;
  timestampMs: number;
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function computeAccuracy(correct: number, attempts: number): number {
  if (attempts <= 0) return 0;
  return correct / attempts;
}

function finiteNonNegative(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return value;
}

function parseUtcTimestampMs(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const normalized = normalizeUtcIsoTimestamp(value);
  if (normalized === undefined) return undefined;
  return Date.parse(normalized);
}

function isLexemeMap(
  value: ReadonlyArray<Lexeme> | ReadonlyMap<LexemeId, Lexeme>,
): value is ReadonlyMap<LexemeId, Lexeme> {
  return !Array.isArray(value);
}

function buildLexemeMap(
  lexemes: ReadonlyArray<Lexeme> | ReadonlyMap<LexemeId, Lexeme> | undefined,
): ReadonlyMap<LexemeId, Lexeme> {
  if (lexemes === undefined) {
    return new Map<LexemeId, Lexeme>();
  }
  if (isLexemeMap(lexemes)) {
    return lexemes;
  }
  const map = new Map<LexemeId, Lexeme>();
  for (const lexeme of lexemes) {
    map.set(lexeme.id, lexeme);
  }
  return map;
}

function sortEventsChronologically(events: ReadonlyArray<ReviewEvent>): TimestampedEvent[] {
  const withTime: TimestampedEvent[] = [];
  for (const event of events) {
    const timestampMs = parseUtcTimestampMs(event.occurredAt);
    if (timestampMs === undefined) continue;
    withTime.push({ event, timestampMs });
  }
  withTime.sort((a, b) => {
    if (a.timestampMs !== b.timestampMs) return a.timestampMs - b.timestampMs;
    return compareStrings(a.event.id, b.event.id);
  });
  return withTime;
}

function selectLatestCompletedPlacementRun(
  placementRuns: ReadonlyArray<PlacementRun>,
): { run: PlacementRun; completedAtMs: number | undefined } | undefined {
  const completed = placementRuns.filter((run) => run.status === 'completed');
  if (completed.length === 0) return undefined;

  let best = completed[0];
  if (best === undefined) return undefined;
  let bestTime = parseUtcTimestampMs(best.completedAt) ?? parseUtcTimestampMs(best.startedAt);

  for (let i = 1; i < completed.length; i += 1) {
    const candidate = completed[i];
    if (candidate === undefined) continue;
    const candidateTime =
      parseUtcTimestampMs(candidate.completedAt) ?? parseUtcTimestampMs(candidate.startedAt);

    const bestComparable = bestTime ?? Number.NEGATIVE_INFINITY;
    const candidateComparable = candidateTime ?? Number.NEGATIVE_INFINITY;

    if (
      candidateComparable > bestComparable ||
      (candidateComparable === bestComparable && compareStrings(candidate.id, best.id) > 0)
    ) {
      best = candidate;
      bestTime = candidateTime;
    }
  }

  return { run: best, completedAtMs: bestTime };
}

function incrementCounter(map: Map<string, Counter>, key: string, correct: boolean): void {
  const existing = map.get(key);
  if (existing !== undefined) {
    existing.attempts += 1;
    if (correct) existing.correct += 1;
    return;
  }
  map.set(key, { attempts: 1, correct: correct ? 1 : 0 });
}

function finalizeBreakdowns(map: Map<string, Counter>): AccuracyBreakdown[] {
  const rows: AccuracyBreakdown[] = [];
  for (const [key, counter] of map.entries()) {
    if (counter.attempts <= 0) continue;
    rows.push({
      key,
      attempts: counter.attempts,
      correct: counter.correct,
      accuracy: computeAccuracy(counter.correct, counter.attempts),
    });
  }
  rows.sort((a, b) => {
    if (a.accuracy !== b.accuracy) return a.accuracy - b.accuracy;
    if (a.attempts !== b.attempts) return b.attempts - a.attempts;
    return compareStrings(a.key, b.key);
  });
  return rows;
}

function collectUniqueTags(tags: ReadonlyArray<string> | undefined): string[] {
  if (tags === undefined || tags.length === 0) return [];
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const raw of tags) {
    const trimmed = raw.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
  }
  return unique;
}

function computeMedian(values: ReadonlyArray<number>): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  const low = sorted[mid - 1];
  const high = sorted[mid];
  if (low === undefined || high === undefined) return undefined;
  return (low + high) / 2;
}

function computeSkipKnownRatioFirst20(
  chronologicalEvents: ReadonlyArray<TimestampedEvent>,
  placementCutoffMs: number | undefined,
): number | undefined {
  const firstLexemes: LexemeId[] = [];
  const firstLexemeSet = new Set<LexemeId>();
  const skippedLexemes = new Set<LexemeId>();

  for (const { event, timestampMs } of chronologicalEvents) {
    if (event.placementRunId !== undefined) continue;
    if (!POST_PLACEMENT_INTRO_KINDS.has(event.kind)) continue;
    if (placementCutoffMs !== undefined && timestampMs < placementCutoffMs) continue;

    if (!firstLexemeSet.has(event.lexemeId) && firstLexemes.length < FIRST_N_POST_PLACEMENT_WORDS) {
      firstLexemeSet.add(event.lexemeId);
      firstLexemes.push(event.lexemeId);
    }

    if (event.kind === 'skip_known') {
      skippedLexemes.add(event.lexemeId);
    }
  }

  if (firstLexemes.length === 0) return undefined;

  let skippedCount = 0;
  for (const lexemeId of firstLexemes) {
    if (skippedLexemes.has(lexemeId)) skippedCount += 1;
  }

  return skippedCount / firstLexemes.length;
}

function computeTierSummaries(
  wordProgress: ReadonlyArray<WordProgress>,
  tiers: ReadonlyArray<Tier> | undefined,
): ProfileTierProgressSummary[] {
  const countsByTier = new Map<
    string,
    {
      knownBaselineCount: number;
      learningCount: number;
      masteredCount: number;
      struggledCount: number;
    }
  >();

  const ensureTierCounts = (tierId: string) => {
    let counts = countsByTier.get(tierId);
    if (counts === undefined) {
      counts = {
        knownBaselineCount: 0,
        learningCount: 0,
        masteredCount: 0,
        struggledCount: 0,
      };
      countsByTier.set(tierId, counts);
    }
    return counts;
  };

  for (const wp of wordProgress) {
    if (wp.stage === 'unseen') continue;
    const counts = ensureTierCounts(wp.tierId);
    if (wp.stage === 'known_baseline') {
      counts.knownBaselineCount += 1;
    } else if (LEARNING_STAGES.has(wp.stage)) {
      counts.learningCount += 1;
    } else if (wp.stage === 'mastered') {
      counts.masteredCount += 1;
    } else if (wp.stage === 'struggled') {
      counts.struggledCount += 1;
    }
  }

  const summaries: ProfileTierProgressSummary[] = [];
  const coveredTierIds = new Set<string>();

  if (tiers !== undefined && tiers.length > 0) {
    const sortedTiers = [...tiers].sort((a, b) => {
      if (a.index !== b.index) return a.index - b.index;
      return compareStrings(a.id, b.id);
    });

    for (const tier of sortedTiers) {
      coveredTierIds.add(tier.id);
      const counts = ensureTierCounts(tier.id);
      const totalWords = Math.max(0, Math.trunc(finiteNonNegative(tier.wordCount)));
      const trackedInTier =
        counts.knownBaselineCount +
        counts.learningCount +
        counts.masteredCount +
        counts.struggledCount;
      summaries.push({
        tierId: tier.id,
        label: tier.label,
        status: tier.status ?? 'active',
        totalWords,
        knownBaselineCount: counts.knownBaselineCount,
        learningCount: counts.learningCount,
        masteredCount: counts.masteredCount,
        struggledCount: counts.struggledCount,
        unseenCount: Math.max(0, totalWords - trackedInTier),
      });
    }
  }

  // Synthesize fallback entries for any tracked tierId absent from supplied metadata.
  const fallbackTierIds = Array.from(countsByTier.keys())
    .filter((tierId) => !coveredTierIds.has(tierId))
    .sort(compareStrings);

  for (const tierId of fallbackTierIds) {
    const counts = countsByTier.get(tierId);
    if (counts === undefined) continue;
    const trackedInTier =
      counts.knownBaselineCount +
      counts.learningCount +
      counts.masteredCount +
      counts.struggledCount;
    summaries.push({
      tierId,
      label: tierId,
      status: 'active',
      totalWords: trackedInTier,
      knownBaselineCount: counts.knownBaselineCount,
      learningCount: counts.learningCount,
      masteredCount: counts.masteredCount,
      struggledCount: counts.struggledCount,
      unseenCount: 0,
    });
  }

  return summaries;
}

function stripUnseenCount(summary: ProfileTierProgressSummary): TierProgressSummary {
  return {
    tierId: summary.tierId,
    label: summary.label,
    status: summary.status,
    totalWords: summary.totalWords,
    knownBaselineCount: summary.knownBaselineCount,
    learningCount: summary.learningCount,
    masteredCount: summary.masteredCount,
    struggledCount: summary.struggledCount,
  };
}

/**
 * Computes both the canonical `ProfileSnapshot` and additive `ProfileDiagnostics`
 * (per-tier `unseenCount`, uncategorized rollups, and counter-metric alert flags).
 */
export function computeProfileSnapshotWithDiagnostics(
  input: ComputeProfileSnapshotInput,
): ProfileSnapshotResult {
  const normalizedNowIso = normalizeUtcIsoTimestamp(input.nowIso);
  if (normalizedNowIso === undefined) {
    throw new RangeError(`Expected a valid UTC ISO-8601 nowIso timestamp, received "${input.nowIso}"`);
  }
  const nowMs = Date.parse(normalizedNowIso);

  const lexemeById = buildLexemeMap(input.lexemes);
  const progressByLexemeId = new Map<LexemeId, WordProgress>();
  for (const wp of input.wordProgress) {
    progressByLexemeId.set(wp.lexemeId, wp);
  }

  // Placement estimates (INV-3)
  const latestPlacement = selectLatestCompletedPlacementRun(input.placementRuns);
  const hasCompletedPlacement = latestPlacement !== undefined;
  const estimatedLemmaLow = hasCompletedPlacement
    ? finiteNonNegative(latestPlacement.run.estimatedLemmaLow)
    : 0;
  const estimatedLemmaHigh = hasCompletedPlacement
    ? finiteNonNegative(latestPlacement.run.estimatedLemmaHigh)
    : 0;
  const estimatedPercentileLow = hasCompletedPlacement
    ? finiteNonNegative(latestPlacement.run.estimatedPercentileLow)
    : 0;
  const estimatedPercentileHigh = hasCompletedPlacement
    ? finiteNonNegative(latestPlacement.run.estimatedPercentileHigh)
    : 0;
  const benchmarkNote = hasCompletedPlacement ? PLACED_BENCHMARK_NOTE : UNPLACED_BENCHMARK_NOTE;

  // Stage totals & overdue review backlog (E05-REQ-04, E05-REQ-09)
  let masteredCount = 0;
  let knownBaselineCount = 0;
  let learningCount = 0;
  let struggledCount = 0;
  let dueReviewCount = 0;

  for (const wp of input.wordProgress) {
    if (wp.stage === 'mastered') {
      masteredCount += 1;
    } else if (wp.stage === 'known_baseline') {
      knownBaselineCount += 1;
    } else if (LEARNING_STAGES.has(wp.stage)) {
      learningCount += 1;
    } else if (wp.stage === 'struggled') {
      struggledCount += 1;
    }

    if (wp.stage !== 'unseen' && wp.stage !== 'known_baseline' && wp.srs !== undefined) {
      const dueMs = parseUtcTimestampMs(wp.srs.due);
      if (dueMs !== undefined && dueMs <= nowMs) {
        dueReviewCount += 1;
      }
    }
  }

  const totalTrackedWords = masteredCount + knownBaselineCount + learningCount + struggledCount;
  const overdueBacklogAlert = dueReviewCount > OVERDUE_BACKLOG_THRESHOLD;

  const diagnosticTiers = computeTierSummaries(input.wordProgress, input.tiers);

  // Retention by interval (OKR-3, E05-REQ-05) & breakdowns (E05-REQ-06, E05-REQ-07)
  const retentionCounters = RETENTION_INTERVAL_THRESHOLDS.map((minIntervalDays) => ({
    minIntervalDays,
    attempts: 0,
    correct: 0,
  }));

  const bandCounters = new Map<string, Counter>();
  const domainCounters = new Map<string, Counter>();
  const registerCounters = new Map<string, Counter>();
  const rootCounters = new Map<string, Counter>();
  const uncategorizedCounts: UncategorizedBreakdownCounts = {
    domains: 0,
    registers: 0,
    roots: 0,
  };

  for (const event of input.reviewEvents) {
    if (typeof event.correct !== 'boolean') continue;
    const isCorrect = event.correct;

    if (
      typeof event.intervalDays === 'number' &&
      Number.isFinite(event.intervalDays) &&
      event.intervalDays >= 0
    ) {
      for (const bucket of retentionCounters) {
        if (event.intervalDays >= bucket.minIntervalDays) {
          bucket.attempts += 1;
          if (isCorrect) bucket.correct += 1;
        }
      }
    }

    const lexeme = lexemeById.get(event.lexemeId);
    const fallbackTierId = progressByLexemeId.get(event.lexemeId)?.tierId;
    const resolvedTierId =
      lexeme !== undefined && lexeme.tierId.trim().length > 0
        ? lexeme.tierId.trim()
        : fallbackTierId !== undefined && fallbackTierId.trim().length > 0
          ? fallbackTierId.trim()
          : undefined;

    if (resolvedTierId !== undefined) {
      incrementCounter(bandCounters, resolvedTierId, isCorrect);
    }

    const domains = collectUniqueTags(lexeme?.domains);
    if (domains.length === 0) {
      uncategorizedCounts.domains += 1;
    } else {
      for (const domain of domains) {
        incrementCounter(domainCounters, domain, isCorrect);
      }
    }

    const registers = collectUniqueTags(lexeme?.registers);
    if (registers.length === 0) {
      uncategorizedCounts.registers += 1;
    } else {
      for (const register of registers) {
        incrementCounter(registerCounters, register, isCorrect);
      }
    }

    const roots = collectUniqueTags(lexeme?.roots);
    if (roots.length === 0) {
      uncategorizedCounts.roots += 1;
    } else {
      for (const root of roots) {
        incrementCounter(rootCounters, root, isCorrect);
      }
    }
  }

  const retentionByInterval: RetentionBucket[] = retentionCounters.map((bucket) => ({
    minIntervalDays: bucket.minIntervalDays,
    attempts: bucket.attempts,
    correct: bucket.correct,
    accuracy: computeAccuracy(bucket.correct, bucket.attempts),
  }));

  // Chronological passes: over-skip counter-metric (E05-REQ-08) & first-20 skip ratio (E05-REQ-10)
  const chronologicalEvents = sortEventsChronologically(input.reviewEvents);
  const seenSkipByLexeme = new Set<LexemeId>();
  let overSkipAttempts = 0;
  let overSkipFailures = 0;

  for (const { event } of chronologicalEvents) {
    if (SKIP_EVENT_KINDS.has(event.kind)) {
      seenSkipByLexeme.add(event.lexemeId);
      continue;
    }

    if (
      typeof event.correct === 'boolean' &&
      POST_SKIP_SPOT_CHECK_KINDS.has(event.kind) &&
      seenSkipByLexeme.has(event.lexemeId)
    ) {
      overSkipAttempts += 1;
      if (!event.correct) {
        overSkipFailures += 1;
      }
    }
  }

  const overSkipFailureRate = computeAccuracy(overSkipFailures, overSkipAttempts);
  // Compare using exact integer cross-multiplication (failures / attempts >= 3 / 10).
  const overSkipAlert = overSkipAttempts > 0 && overSkipFailures * 10 >= overSkipAttempts * 3;

  // Habit telemetry (OKR-5, E05-REQ-10)
  const activeDayDates = getDistinctLocalActiveDays(
    input.studySessions,
    input.timezoneOffsetMinutes,
  );

  let completedBurstsCount = 0;
  const completedDurations: number[] = [];
  for (const session of input.studySessions) {
    if (session.status !== 'completed') continue;
    completedBurstsCount += 1;
    if (
      typeof session.durationMs === 'number' &&
      Number.isFinite(session.durationMs) &&
      session.durationMs >= 0
    ) {
      completedDurations.push(session.durationMs);
    }
  }

  const medianBurstDurationMs = computeMedian(completedDurations);
  const skipKnownRatioFirst20 = computeSkipKnownRatioFirst20(
    chronologicalEvents,
    latestPlacement?.completedAtMs,
  );

  const snapshot: ProfileSnapshot = {
    computedAt: normalizedNowIso,
    estimatedLemmaLow,
    estimatedLemmaHigh,
    estimatedPercentileLow,
    estimatedPercentileHigh,
    benchmarkNote,
    totalTrackedWords,
    masteredCount,
    knownBaselineCount,
    learningCount,
    struggledCount,
    dueReviewCount,
    completedBurstsCount,
    distinctActiveDays: activeDayDates.length,
    activeDayDates,
    ...(medianBurstDurationMs !== undefined ? { medianBurstDurationMs } : {}),
    ...(skipKnownRatioFirst20 !== undefined ? { skipKnownRatioFirst20 } : {}),
    tiers: diagnosticTiers.map(stripUnseenCount),
    retentionByInterval,
    weakBands: finalizeBreakdowns(bandCounters),
    domainAccuracy: finalizeBreakdowns(domainCounters),
    registerAccuracy: finalizeBreakdowns(registerCounters),
    rootAccuracy: finalizeBreakdowns(rootCounters),
  };

  const diagnostics: ProfileDiagnostics = {
    tiers: diagnosticTiers,
    uncategorizedCounts,
    overSkipSpotCheck: {
      attempts: overSkipAttempts,
      failures: overSkipFailures,
      failureRate: overSkipFailureRate,
      overSkipAlert,
    },
    overdueBacklogAlert,
    hasCompletedPlacement,
    ...(latestPlacement !== undefined ? { latestPlacementRunId: latestPlacement.run.id } : {}),
  };

  return { snapshot, diagnostics };
}

/**
 * Convenience wrapper returning only the canonical `ProfileSnapshot`.
 */
export function computeProfileSnapshot(input: ComputeProfileSnapshotInput): ProfileSnapshot {
  return computeProfileSnapshotWithDiagnostics(input).snapshot;
}
