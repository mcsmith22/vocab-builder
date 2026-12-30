import {
  composeStudyBurst,
  DEFAULT_FRONTIER_TIER_ID,
  type StudyBurstItem,
} from '../../domain/mastery.ts';
import type {
  Lexeme,
  MasteryStage,
  PlacementRun,
  ReviewEvent,
  ReviewRating,
  StudySession,
  Tier,
  WordProgress,
} from '../../domain/types.ts';

export const BURNOUT_WARNING_THRESHOLD = 100;

export type CardMode = 'teach' | 'recognition' | 'recall' | 'srs_review';

export const RATING_LABELS: Readonly<Record<ReviewRating, string>> = {
  1: 'Again',
  2: 'Hard',
  3: 'Good',
  4: 'Easy',
};

export const RATING_VALUES: readonly ReviewRating[] = [1, 2, 3, 4];

/**
 * Resolves the active frontier tier from the latest completed `PlacementRun`.
 * Falls back to `tier-01` when the learner has not completed placement.
 */
export function resolveStartingTierId(runs: ReadonlyArray<PlacementRun>): string {
  const completed = runs
    .filter(
      (run): run is PlacementRun & { readonly startingTierId: string } =>
        run.status === 'completed' &&
        typeof run.startingTierId === 'string' &&
        run.startingTierId.trim().length > 0,
    )
    .sort((a, b) => {
      const aTime = Date.parse(a.completedAt ?? a.startedAt);
      const bTime = Date.parse(b.completedAt ?? b.startedAt);
      const safeA = Number.isFinite(aTime) ? aTime : 0;
      const safeB = Number.isFinite(bTime) ? bTime : 0;
      if (safeB !== safeA) {
        return safeB - safeA;
      }
      return b.id.localeCompare(a.id);
    });

  return completed[0]?.startingTierId ?? DEFAULT_FRONTIER_TIER_ID;
}

/**
 * Formats a tier id like `tier-04` into `Tier 4`.
 */
export function formatTierLabel(tierId: string): string {
  const match = /^tier-(\d+)$/i.exec(tierId.trim());
  if (!match) {
    return tierId;
  }
  const num = Number.parseInt(match[1] ?? '', 10);
  return Number.isFinite(num) ? `Tier ${num}` : tierId;
}

/**
 * Formats a duration in milliseconds into a concise human-readable label.
 */
export function formatDurationMs(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return '0s';
  }
  if (durationMs < 1000) {
    return `${Math.round(durationMs)}ms`;
  }
  const totalSeconds = Math.round(durationMs / 1000);
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
}

/**
 * Formats a ratio in `[0, 1]` as a whole-number percentage.
 */
export function formatAccuracyPercent(correct: number, total: number): string {
  if (total <= 0) {
    return '—';
  }
  return `${Math.round((correct / total) * 100)}%`;
}

/**
 * Determines the starting card mode for a queued burst item based on its current mastery stage.
 */
export function resolveInitialCardMode(item: StudyBurstItem, stage: MasteryStage): CardMode {
  if (item.kind === 'new_word') {
    if (stage === 'introducing') return 'recognition';
    if (stage === 'recognition') return 'recall';
    return 'teach';
  }
  switch (stage) {
    case 'unseen':
    case 'struggled':
      return 'teach';
    case 'introducing':
      return 'recognition';
    case 'recognition':
      return 'recall';
    case 'recall':
    case 'mastered':
      return 'srs_review';
    case 'known_baseline':
      return 'teach';
  }
}

export interface ActiveBurstEntry {
  readonly item: StudyBurstItem;
  readonly lexeme: Lexeme;
  readonly progress: WordProgress;
  readonly mode: CardMode;
}

/**
 * Collects distinct tier ids referenced by due `WordProgress` records that differ
 * from the active frontier tier so they can be lazily fetched.
 */
export function collectExtraDueTierIds(
  progress: ReadonlyArray<WordProgress>,
  activeTierId: string,
  isDueFn: (record: WordProgress) => boolean,
): string[] {
  const extra = new Set<string>();
  for (const record of progress) {
    if (record.tierId === activeTierId) continue;
    if (isDueFn(record)) {
      extra.add(record.tierId);
    }
  }
  return [...extra].sort((a, b) => a.localeCompare(b));
}

export function formatPosLabel(pos: Lexeme['pos']): string {
  switch (pos) {
    case 'adj':
      return 'adjective';
    case 'adv':
      return 'adverb';
    case 'prep':
      return 'preposition';
    case 'conj':
      return 'conjunction';
    case 'pron':
      return 'pronoun';
    case 'det':
      return 'determiner';
    case 'interj':
      return 'interjection';
    case 'num':
      return 'numeral';
    default:
      return pos;
  }
}

export interface BurstSummaryStats {
  readonly completedCount: number;
  readonly correctCount: number;
  readonly incorrectCount: number;
  readonly newlyMasteredCount: number;
  readonly struggledCount: number;
  readonly skippedKnownCount: number;
  readonly durationMs: number;
}

/**
 * Returns the most recent `StudySession` whose status is `'active'`, or `null` if none exists.
 */
export function findLatestActiveSession(
  sessions: ReadonlyArray<StudySession>,
): StudySession | null {
  const active = sessions
    .filter((session) => session.status === 'active')
    .sort((a, b) => {
      const aTime = Date.parse(a.startedAt);
      const bTime = Date.parse(b.startedAt);
      const safeA = Number.isFinite(aTime) ? aTime : 0;
      const safeB = Number.isFinite(bTime) ? bTime : 0;
      if (safeB !== safeA) {
        return safeB - safeA;
      }
      return b.id.localeCompare(a.id);
    });

  return active[0] ?? null;
}

/**
 * Returns candidate tier IDs ordered forward in `manifest.json` starting at `startTierId`.
 * When `startTierId` is absent from `tiers`, returns `[startTierId]` so missing-shard
 * errors surface cleanly instead of masking a bad tier id.
 */
export function getRolloverTierCandidates(
  tiers: ReadonlyArray<Pick<Tier, 'id' | 'index'>>,
  startTierId: string,
): string[] {
  const sorted = [...tiers].sort((a, b) => {
    if (a.index !== b.index) return a.index - b.index;
    return a.id.localeCompare(b.id);
  });

  const startIndex = sorted.findIndex((tier) => tier.id === startTierId);
  if (startIndex === -1) {
    return [startTierId];
  }
  return sorted.slice(startIndex).map((tier) => tier.id);
}

/**
 * Returns the earliest valid future `srs.due` timestamp strictly after `nowIso`, or `null`.
 */
export function findNextScheduledDueAt(
  progress: ReadonlyArray<WordProgress>,
  nowIso: string,
): string | null {
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(nowMs)) {
    return null;
  }

  let earliestIso: string | null = null;
  let earliestMs = Number.POSITIVE_INFINITY;

  for (const record of progress) {
    if (record.stage === 'known_baseline' || record.stage === 'unseen') continue;
    const dueIso = record.srs?.due;
    if (!dueIso) continue;
    const dueMs = Date.parse(dueIso);
    if (!Number.isFinite(dueMs) || dueMs <= nowMs) continue;
    if (dueMs < earliestMs) {
      earliestMs = dueMs;
      earliestIso = dueIso;
    }
  }

  return earliestIso;
}

/**
 * Formats a UTC ISO-8601 due timestamp deterministically in UTC for the "All caught up" screen.
 */
export function formatDueTimestamp(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    return iso;
  }
  const formatted = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  }).format(new Date(ms));
  return `${formatted} UTC`;
}

/**
 * Computes the remaining target item count when resuming an active `StudySession`.
 */
export function computeRemainingSessionItems(session: StudySession): number {
  const planned = session.dueReviewCount + session.newWordCount;
  return Math.max(0, planned - session.completedItemCount);
}

/**
 * Partitions session `ReviewEvent` rows into already-completed lexeme IDs and
 * mid-card in-progress lexeme IDs (seen `teach_view` or passed `recognition`
 * without a terminating event yet).
 */
export function partitionSessionEventLexemes(
  events: ReadonlyArray<Pick<ReviewEvent, 'lexemeId' | 'kind' | 'correct'>>,
): { readonly completedIds: Set<string>; readonly inProgressIds: string[] } {
  const completedIds = new Set<string>();
  const touchedOrder: string[] = [];
  const touchedSet = new Set<string>();

  for (const ev of events) {
    if (
      ev.kind === 'skip_known' ||
      ev.kind === 'recall' ||
      ev.kind === 'srs_review' ||
      (ev.kind === 'recognition' && ev.correct === false)
    ) {
      completedIds.add(ev.lexemeId);
    } else if (ev.kind === 'teach_view' || (ev.kind === 'recognition' && ev.correct === true)) {
      if (!touchedSet.has(ev.lexemeId)) {
        touchedSet.add(ev.lexemeId);
        touchedOrder.push(ev.lexemeId);
      }
    }
  }

  const inProgressIds = touchedOrder.filter((id) => !completedIds.has(id));
  return { completedIds, inProgressIds };
}

/**
 * Rebuilds the deterministic remaining burst items for an interrupted `active` session
 * using persisted `ReviewEvent` rows, `WordProgress`, and loaded lexicon shards.
 */
export function buildResumeBurstItems(input: {
  readonly session: StudySession;
  readonly sessionEvents: ReadonlyArray<Pick<ReviewEvent, 'lexemeId' | 'kind' | 'correct'>>;
  readonly now: string;
  readonly loadedProgress: ReadonlyArray<WordProgress>;
  readonly progressById: ReadonlyMap<string, WordProgress>;
  readonly frontierLexemes: ReadonlyArray<Lexeme>;
  readonly lexemesById: ReadonlyMap<string, Lexeme>;
  readonly activeTierId: string;
}): StudyBurstItem[] {
  const remainingTarget = computeRemainingSessionItems(input.session);
  if (remainingTarget === 0) {
    return [];
  }

  const { completedIds, inProgressIds } = partitionSessionEventLexemes(input.sessionEvents);
  const items: StudyBurstItem[] = [];
  const includedIds = new Set<string>();

  // First resume any lexemes left mid-card (after teach_view or recognition pass).
  for (const lexemeId of inProgressIds) {
    if (items.length >= remainingTarget) break;
    const lexeme = input.lexemesById.get(lexemeId);
    const progress = input.progressById.get(lexemeId);
    if (!lexeme || !progress) continue;
    if (progress.stage === 'known_baseline' || progress.stage === 'mastered') continue;

    items.push({
      lexemeId: lexeme.id,
      tierId: lexeme.tierId,
      kind: progress.srs ? 'due_review' : 'new_word',
      stage: progress.stage,
      ...(progress.srs?.due ? { due: progress.srs.due } : {}),
    });
    includedIds.add(lexemeId);
  }

  const neededAfterInProgress = Math.max(0, remainingTarget - items.length);
  if (neededAfterInProgress === 0) {
    return items;
  }

  const excludedIds = new Set<string>([...completedIds, ...includedIds]);
  const remainingBurst = composeStudyBurst({
    now: input.now,
    progress: input.loadedProgress.filter((record) => !excludedIds.has(record.lexemeId)),
    frontierLexemes: input.frontierLexemes.filter((lexeme) => !excludedIds.has(lexeme.id)),
    activeTierId: input.activeTierId,
    burstSize: neededAfterInProgress,
  });

  return [...items, ...remainingBurst.items];
}
