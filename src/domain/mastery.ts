import { isValidUtcIsoTimestamp, normalizeUtcIsoTimestamp } from './date';
import {
  isSrsDue,
  isValidReviewRating,
  MS_PER_DAY,
  scheduleSrsReview,
  type SrsError,
  type SrsSchedulerOptions,
} from './srs';
import type {
  Lexeme,
  MasteryStage,
  Result,
  ReviewEvent,
  ReviewRating,
  WordProgress,
} from './types';

export const MASTERY_MIN_ELAPSED_MS = MS_PER_DAY;
export const DEFAULT_STRUGGLED_MISS_THRESHOLD = 2;
export const DEFAULT_BURST_SIZE = 10;
export const DEFAULT_MAX_DUE_REVIEWS_PER_BURST = 6;
export const DEFAULT_MIN_NEW_WORDS_PER_BURST = 2;
export const DEFAULT_FRONTIER_TIER_ID = 'tier-01';
export const TYPO_TOLERANCE_MIN_LENGTH = 5;

export type MasteryEventInput =
  | {
      readonly kind: 'teach_view';
      readonly now: string;
      readonly note?: string;
    }
  | {
      readonly kind: 'skip_known';
      readonly now: string;
      readonly note?: string;
    }
  | {
      readonly kind: 'recognition';
      readonly now: string;
      readonly correct: boolean;
      readonly consecutiveMisses?: number;
      readonly struggledMissThreshold?: number;
      readonly note?: string;
    }
  | {
      readonly kind: 'recall';
      readonly now: string;
      readonly correct: boolean;
      readonly rating?: ReviewRating;
      readonly hintUsed?: boolean;
      readonly acceptedWithTypo?: boolean;
      readonly consecutiveMisses?: number;
      readonly struggledMissThreshold?: number;
      readonly note?: string;
    }
  | {
      readonly kind: 'srs_review';
      readonly now: string;
      readonly rating: ReviewRating;
      readonly hintUsed?: boolean;
      readonly acceptedWithTypo?: boolean;
      readonly consecutiveMisses?: number;
      readonly struggledMissThreshold?: number;
      readonly note?: string;
    };

export interface MasteryTransition {
  readonly progress: WordProgress;
  readonly stageBefore: MasteryStage;
  readonly stageAfter: MasteryStage;
  readonly promotedToMastered: boolean;
  readonly lapsedFromMastered: boolean;
  readonly routedToStruggled: boolean;
  readonly effectiveRating?: ReviewRating;
  readonly intervalDays?: number;
  readonly correct?: boolean;
  readonly note?: string;
}

export interface ActiveRecallGradeOptions {
  readonly hintUsed?: boolean;
}

export interface ActiveRecallGradeResult {
  readonly correct: boolean;
  readonly exactMatch: boolean;
  readonly acceptedWithTypo: boolean;
  readonly hintUsed: boolean;
  readonly distance: number;
  readonly normalizedInput: string;
  readonly normalizedTarget: string;
  readonly suggestedRating: ReviewRating;
  readonly maxRating: ReviewRating;
  readonly note?: string;
}

export type BurstItemKind = 'due_review' | 'new_word';

export interface StudyBurstItem {
  readonly lexemeId: string;
  readonly tierId: string;
  readonly kind: BurstItemKind;
  readonly stage: MasteryStage;
  readonly due?: string;
}

export interface ComposeStudyBurstInput {
  readonly now: string;
  readonly progress: ReadonlyArray<WordProgress>;
  readonly frontierLexemes: ReadonlyArray<Lexeme>;
  readonly activeTierId?: string;
  readonly burstSize?: number;
  readonly maxDueReviewsPerBurst?: number;
  readonly minNewWordsPerBurst?: number;
}

export interface StudyBurst {
  readonly items: StudyBurstItem[];
  readonly activeTierId: string;
  readonly dueItems: StudyBurstItem[];
  readonly newItems: StudyBurstItem[];
  readonly totalDueCount: number;
  readonly availableNewCount: number;
  readonly backlogCapped: boolean;
  readonly reservedNewSlots: number;
}

function mergeNotes(...parts: ReadonlyArray<string | undefined>): string | undefined {
  const unique: string[] = [];
  for (const part of parts) {
    if (!part) continue;
    for (const token of part.split(',')) {
      const trimmed = token.trim();
      if (trimmed && !unique.includes(trimmed)) {
        unique.push(trimmed);
      }
    }
  }
  return unique.length > 0 ? unique.join(', ') : undefined;
}

/**
 * Creates a clean initial `WordProgress` record in stage `unseen`.
 */
export function createInitialWordProgress(
  lexemeId: string,
  tierId: string,
  nowIso: string,
  lexiconVersion?: string,
): WordProgress {
  return {
    lexemeId,
    stage: 'unseen',
    tierId,
    correctCount: 0,
    incorrectCount: 0,
    recognitionPassCount: 0,
    recallPassCount: 0,
    srsReviewPassCount: 0,
    skipKnownCount: 0,
    flaggedKnown: false,
    flaggedStruggled: false,
    updatedAt: nowIso,
    ...(lexiconVersion !== undefined ? { lexiconVersion } : {}),
  };
}

/**
 * Counts consecutive graded misses at the tail of a word's `ReviewEvent` stream.
 * Stops at the first correct graded event or at a reset/teach/skip event.
 */
export function countTrailingMisses(
  events: ReadonlyArray<Pick<ReviewEvent, 'kind' | 'correct' | 'occurredAt'>>,
): number {
  const sorted = [...events].sort((a, b) => {
    const aMs = isValidUtcIsoTimestamp(a.occurredAt) ? Date.parse(a.occurredAt) : 0;
    const bMs = isValidUtcIsoTimestamp(b.occurredAt) ? Date.parse(b.occurredAt) : 0;
    return aMs - bMs;
  });

  let misses = 0;
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const event = sorted[i];
    if (!event) continue;

    if (
      event.kind === 'teach_view' ||
      event.kind === 'manual_reset' ||
      event.kind === 'skip_known' ||
      event.kind === 'manual_flag_known'
    ) {
      break;
    }

    if (
      event.kind === 'recognition' ||
      event.kind === 'recall' ||
      event.kind === 'srs_review'
    ) {
      if (event.correct === false) {
        misses += 1;
      } else if (event.correct === true) {
        break;
      }
    }
  }
  return misses;
}

/**
 * Advances a `WordProgress` record according to the INV-4 graduated mastery state machine.
 * Pure and immutable: never mutates `current` and never throws on invalid rating/timestamp inputs.
 */
export function applyMasteryEvent(
  current: WordProgress,
  event: MasteryEventInput,
  options?: {
    readonly eventHistory?: ReadonlyArray<Pick<ReviewEvent, 'kind' | 'correct' | 'occurredAt'>>;
    readonly srsOptions?: SrsSchedulerOptions;
  },
): Result<MasteryTransition, SrsError> {
  const nowIso = normalizeUtcIsoTimestamp(event.now);
  if (!nowIso) {
    return {
      ok: false,
      error: {
        code: 'INVALID_TIMESTAMP',
        message: `Expected a valid UTC ISO-8601 timestamp, received "${String(event.now)}".`,
      },
    };
  }

  const stageBefore = current.stage;

  if (event.kind === 'teach_view') {
    const stageAfter: MasteryStage =
      stageBefore === 'unseen' || stageBefore === 'struggled' ? 'introducing' : stageBefore;
    const progress: WordProgress = {
      ...current,
      stage: stageAfter,
      updatedAt: nowIso,
    };
    return {
      ok: true,
      value: {
        progress,
        stageBefore,
        stageAfter,
        promotedToMastered: false,
        lapsedFromMastered: false,
        routedToStruggled: false,
        note: mergeNotes(event.note),
      },
    };
  }

  if (event.kind === 'skip_known') {
    const stageAfter: MasteryStage = stageBefore === 'mastered' ? 'mastered' : 'known_baseline';
    const progress: WordProgress = {
      ...current,
      stage: stageAfter,
      skipKnownCount: current.skipKnownCount + 1,
      updatedAt: nowIso,
    };
    return {
      ok: true,
      value: {
        progress,
        stageBefore,
        stageAfter,
        promotedToMastered: false,
        lapsedFromMastered: false,
        routedToStruggled: false,
        note: mergeNotes(event.note),
      },
    };
  }

  const threshold = Math.max(
    1,
    Math.floor(event.struggledMissThreshold ?? DEFAULT_STRUGGLED_MISS_THRESHOLD),
  );
  const priorMisses =
    event.consecutiveMisses !== undefined
      ? Math.max(0, Math.floor(event.consecutiveMisses))
      : options?.eventHistory
        ? countTrailingMisses(options.eventHistory)
        : 0;

  if (event.kind === 'recognition') {
    if (event.correct) {
      const stageAfter: MasteryStage =
        stageBefore === 'unseen' || stageBefore === 'struggled' || stageBefore === 'introducing'
          ? 'recognition'
          : stageBefore;
      const progress: WordProgress = {
        ...current,
        stage: stageAfter,
        correctCount: current.correctCount + 1,
        recognitionPassCount: current.recognitionPassCount + 1,
        lastReviewedAt: nowIso,
        updatedAt: nowIso,
      };
      return {
        ok: true,
        value: {
          progress,
          stageBefore,
          stageAfter,
          promotedToMastered: false,
          lapsedFromMastered: false,
          routedToStruggled: false,
          correct: true,
          note: mergeNotes(event.note),
        },
      };
    }

    const routedToStruggled = stageBefore !== 'mastered' && priorMisses + 1 >= threshold;
    const stageAfter: MasteryStage = routedToStruggled ? 'struggled' : stageBefore;
    const progress: WordProgress = {
      ...current,
      stage: stageAfter,
      incorrectCount: current.incorrectCount + 1,
      lastReviewedAt: nowIso,
      updatedAt: nowIso,
    };
    return {
      ok: true,
      value: {
        progress,
        stageBefore,
        stageAfter,
        promotedToMastered: false,
        lapsedFromMastered: false,
        routedToStruggled,
        correct: false,
        note: mergeNotes(event.note),
      },
    };
  }

  if (event.kind === 'recall') {
    const rawRating = event.correct ? (event.rating ?? 3) : 1;
    if (!isValidReviewRating(rawRating)) {
      return {
        ok: false,
        error: {
          code: 'INVALID_RATING',
          message: `Expected rating in 1..4, received ${String(rawRating)}.`,
        },
      };
    }

    const capped = event.hintUsed || event.acceptedWithTypo;
    const effectiveRating: ReviewRating =
      event.correct && capped ? (Math.min(rawRating, 2) as ReviewRating) : rawRating;
    const isPass = event.correct && effectiveRating >= 2;

    const scheduled = scheduleSrsReview(current.srs, effectiveRating, nowIso, options?.srsOptions);
    if (!scheduled.ok) {
      return scheduled;
    }

    const note = mergeNotes(
      event.note,
      event.acceptedWithTypo ? 'accepted_with_typo' : undefined,
      event.hintUsed ? 'hint_used' : undefined,
    );

    if (isPass) {
      // INV-4: recall NEVER promotes straight to mastered.
      const stageAfter: MasteryStage =
        stageBefore === 'unseen' ||
        stageBefore === 'struggled' ||
        stageBefore === 'introducing' ||
        stageBefore === 'recognition'
          ? 'recall'
          : stageBefore;
      const progress: WordProgress = {
        ...current,
        stage: stageAfter,
        srs: scheduled.value.srs,
        correctCount: current.correctCount + 1,
        recallPassCount: current.recallPassCount + 1,
        lastReviewedAt: nowIso,
        updatedAt: nowIso,
      };
      return {
        ok: true,
        value: {
          progress,
          stageBefore,
          stageAfter,
          promotedToMastered: false,
          lapsedFromMastered: false,
          routedToStruggled: false,
          effectiveRating,
          intervalDays: scheduled.value.intervalDays,
          correct: true,
          note,
        },
      };
    }

    const lapsedFromMastered = stageBefore === 'mastered';
    const routedToStruggled = !lapsedFromMastered && priorMisses + 1 >= threshold;
    const stageAfter: MasteryStage = lapsedFromMastered
      ? 'recall'
      : routedToStruggled
        ? 'struggled'
        : stageBefore;
    const progress: WordProgress = {
      ...current,
      stage: stageAfter,
      srs: scheduled.value.srs,
      incorrectCount: current.incorrectCount + 1,
      lastReviewedAt: nowIso,
      updatedAt: nowIso,
    };
    return {
      ok: true,
      value: {
        progress,
        stageBefore,
        stageAfter,
        promotedToMastered: false,
        lapsedFromMastered,
        routedToStruggled,
        effectiveRating,
        intervalDays: scheduled.value.intervalDays,
        correct: false,
        note,
      },
    };
  }

  // event.kind === 'srs_review'
  if (!isValidReviewRating(event.rating)) {
    return {
      ok: false,
      error: {
        code: 'INVALID_RATING',
        message: `Expected rating in 1..4, received ${String(event.rating)}.`,
      },
    };
  }

  const capped = event.hintUsed || event.acceptedWithTypo;
  const effectiveRating: ReviewRating = capped
    ? (Math.min(event.rating, 2) as ReviewRating)
    : event.rating;

  const priorReviewIso = current.srs?.lastReview ?? current.lastReviewedAt;
  const elapsedMs =
    priorReviewIso && isValidUtcIsoTimestamp(priorReviewIso)
      ? Math.max(0, Date.parse(nowIso) - Date.parse(priorReviewIso))
      : 0;

  const scheduled = scheduleSrsReview(current.srs, effectiveRating, nowIso, options?.srsOptions);
  if (!scheduled.ok) {
    return scheduled;
  }

  const note = mergeNotes(
    event.note,
    event.acceptedWithTypo ? 'accepted_with_typo' : undefined,
    event.hintUsed ? 'hint_used' : undefined,
  );

  const isPass = effectiveRating >= 2;
  if (isPass) {
    const canPromoteToMastered =
      stageBefore === 'recall' &&
      current.recallPassCount >= 1 &&
      elapsedMs >= MASTERY_MIN_ELAPSED_MS;

    const stageAfter: MasteryStage = canPromoteToMastered ? 'mastered' : stageBefore;
    const progress: WordProgress = {
      ...current,
      stage: stageAfter,
      srs: scheduled.value.srs,
      correctCount: current.correctCount + 1,
      srsReviewPassCount: current.srsReviewPassCount + 1,
      lastReviewedAt: nowIso,
      updatedAt: nowIso,
    };
    return {
      ok: true,
      value: {
        progress,
        stageBefore,
        stageAfter,
        promotedToMastered: canPromoteToMastered,
        lapsedFromMastered: false,
        routedToStruggled: false,
        effectiveRating,
        intervalDays: scheduled.value.intervalDays,
        correct: true,
        note,
      },
    };
  }

  // Failed SRS review (rating === 1)
  const lapsedFromMastered = stageBefore === 'mastered';
  const routedToStruggled = !lapsedFromMastered && priorMisses + 1 >= threshold;
  const stageAfter: MasteryStage = lapsedFromMastered
    ? 'recall'
    : routedToStruggled
      ? 'struggled'
      : stageBefore;
  const progress: WordProgress = {
    ...current,
    stage: stageAfter,
    srs: scheduled.value.srs,
    incorrectCount: current.incorrectCount + 1,
    lastReviewedAt: nowIso,
    updatedAt: nowIso,
  };
  return {
    ok: true,
    value: {
      progress,
      stageBefore,
      stageAfter,
      promotedToMastered: false,
      lapsedFromMastered,
      routedToStruggled,
      effectiveRating,
      intervalDays: scheduled.value.intervalDays,
      correct: false,
      note,
    },
  };
}

/**
 * Computes standard Levenshtein edit distance between two strings.
 */
export function levenshteinDistance(a: string, b: string): number {
  const aChars = Array.from(a);
  const bChars = Array.from(b);
  const m = aChars.length;
  const n = bChars.length;

  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);

  for (let j = 0; j <= n; j += 1) {
    prev[j] = j;
  }

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    const aChar = aChars[i - 1];
    for (let j = 1; j <= n; j += 1) {
      const cost = aChar === bChars[j - 1] ? 0 : 1;
      const deletion = (prev[j] ?? 0) + 1;
      const insertion = (curr[j - 1] ?? 0) + 1;
      const substitution = (prev[j - 1] ?? 0) + cost;
      curr[j] = Math.min(deletion, insertion, substitution);
    }
    const swap = prev;
    prev = curr;
    curr = swap;
  }

  return prev[n] ?? 0;
}

/**
 * Reveals only the first character of `targetLemma` with remaining non-space characters masked.
 */
export function revealFirstLetterHint(targetLemma: string, maskChar = '_'): string {
  const chars = Array.from(targetLemma.trim());
  if (chars.length === 0) return '';
  const first = chars[0] ?? '';
  const masked = chars
    .slice(1)
    .map((ch) => (ch === ' ' ? ' ' : maskChar))
    .join('');
  return `${first}${masked}`;
}

/**
 * Pragmatic deterministic active-recall grader (`OQ-3` Assumption):
 * - Trims and lowercases both input and target.
 * - Accepts exact match (`distance === 0`).
 * - Accepts Levenshtein distance `1` only for normalized target length `>= 5` (capped at `Hard` / `2`).
 * - Downgrades max allowed rating to `Hard` (`2`) when `hintUsed` is true.
 */
export function gradeActiveRecall(
  input: string,
  targetLemma: string,
  options?: ActiveRecallGradeOptions,
): ActiveRecallGradeResult {
  const normalizedInput = input.trim().toLowerCase();
  const normalizedTarget = targetLemma.trim().toLowerCase();
  const hintUsed = options?.hintUsed ?? false;
  const distance = levenshteinDistance(normalizedInput, normalizedTarget);

  if (normalizedTarget.length > 0 && distance === 0) {
    return {
      correct: true,
      exactMatch: true,
      acceptedWithTypo: false,
      hintUsed,
      distance,
      normalizedInput,
      normalizedTarget,
      suggestedRating: hintUsed ? 2 : 3,
      maxRating: hintUsed ? 2 : 4,
      ...(hintUsed ? { note: 'hint_used' } : {}),
    };
  }

  if (normalizedTarget.length >= TYPO_TOLERANCE_MIN_LENGTH && distance === 1) {
    return {
      correct: true,
      exactMatch: false,
      acceptedWithTypo: true,
      hintUsed,
      distance,
      normalizedInput,
      normalizedTarget,
      suggestedRating: 2,
      maxRating: 2,
      note: mergeNotes('accepted_with_typo', hintUsed ? 'hint_used' : undefined),
    };
  }

  return {
    correct: false,
    exactMatch: false,
    acceptedWithTypo: false,
    hintUsed,
    distance,
    normalizedInput,
    normalizedTarget,
    suggestedRating: 1,
    maxRating: 1,
    ...(hintUsed ? { note: 'hint_used' } : {}),
  };
}

function fnv1a32(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Builds deterministic multiple-choice recognition options containing `target` plus
 * up to `optionCount - 1` (default 3) distinct distractors preferring matching `pos`.
 */
export function buildRecognitionOptions(
  target: Lexeme,
  pool: ReadonlyArray<Lexeme>,
  optionCount = 4,
): Lexeme[] {
  const desiredCount = Math.max(1, Math.floor(optionCount));
  const distractorNeeded = desiredCount - 1;
  const targetLemma = target.lemma.trim().toLowerCase();

  // Deduplicate candidates by normalized lemma, preferring matching POS then lowest id.
  const byLemma = new Map<string, Lexeme>();
  for (const candidate of pool) {
    if (candidate.id === target.id) continue;
    const normalized = candidate.lemma.trim().toLowerCase();
    if (!normalized || normalized === targetLemma) continue;

    const existing = byLemma.get(normalized);
    if (!existing) {
      byLemma.set(normalized, candidate);
    } else if (existing.pos !== target.pos && candidate.pos === target.pos) {
      byLemma.set(normalized, candidate);
    } else if (existing.pos === candidate.pos && candidate.id.localeCompare(existing.id) < 0) {
      byLemma.set(normalized, candidate);
    }
  }

  const samePos: Lexeme[] = [];
  const otherPos: Lexeme[] = [];
  for (const candidate of byLemma.values()) {
    if (candidate.pos === target.pos) {
      samePos.push(candidate);
    } else {
      otherPos.push(candidate);
    }
  }

  const sortByTargetHash = (items: Lexeme[], salt: string): Lexeme[] =>
    items.sort((a, b) => {
      const ha = fnv1a32(`${target.id}::${salt}::${a.id}`);
      const hb = fnv1a32(`${target.id}::${salt}::${b.id}`);
      if (ha !== hb) return ha - hb;
      return a.id.localeCompare(b.id);
    });

  sortByTargetHash(samePos, 'pick');
  sortByTargetHash(otherPos, 'pick');

  const distractors: Lexeme[] = [];
  for (const candidate of samePos) {
    if (distractors.length >= distractorNeeded) break;
    distractors.push(candidate);
  }
  for (const candidate of otherPos) {
    if (distractors.length >= distractorNeeded) break;
    distractors.push(candidate);
  }

  const options = [target, ...distractors];
  return sortByTargetHash(options, 'slot');
}

/**
 * Composes a bounded study burst mixing oldest-first due reviews with frontier new words.
 * Reserves `minNewWordsPerBurst` slots whenever unseen frontier words exist so overdue
 * review backlogs never starve new-word progress.
 */
export function composeStudyBurst(input: ComposeStudyBurstInput): StudyBurst {
  const activeTierId = input.activeTierId?.trim() || DEFAULT_FRONTIER_TIER_ID;
  const burstSize = Math.max(0, Math.floor(input.burstSize ?? DEFAULT_BURST_SIZE));
  const maxDueReviewsPerBurst = Math.max(
    0,
    Math.floor(input.maxDueReviewsPerBurst ?? DEFAULT_MAX_DUE_REVIEWS_PER_BURST),
  );
  const minNewWordsPerBurst = Math.max(
    0,
    Math.floor(input.minNewWordsPerBurst ?? DEFAULT_MIN_NEW_WORDS_PER_BURST),
  );

  const progressById = new Map<string, WordProgress>();
  for (const record of input.progress) {
    progressById.set(record.lexemeId, record);
  }

  const dueCandidates: Array<{ record: WordProgress; dueMs: number }> = [];
  for (const record of input.progress) {
    if (record.stage === 'known_baseline' || record.stage === 'unseen') {
      continue;
    }
    if (!record.srs || !isSrsDue(record.srs, input.now)) {
      continue;
    }
    dueCandidates.push({ record, dueMs: Date.parse(record.srs.due) });
  }

  dueCandidates.sort((a, b) => {
    if (a.dueMs !== b.dueMs) return a.dueMs - b.dueMs;
    return a.record.lexemeId.localeCompare(b.record.lexemeId);
  });

  const allDueItems: StudyBurstItem[] = dueCandidates.map(({ record }) => ({
    lexemeId: record.lexemeId,
    tierId: record.tierId,
    kind: 'due_review',
    stage: record.stage,
    due: record.srs?.due,
  }));

  const dueIdSet = new Set(allDueItems.map((item) => item.lexemeId));

  const seenNewIds = new Set<string>();
  const newCandidates: Lexeme[] = [];
  for (const lexeme of input.frontierLexemes) {
    if (lexeme.tierId !== activeTierId) continue;
    if (seenNewIds.has(lexeme.id) || dueIdSet.has(lexeme.id)) continue;

    const existing = progressById.get(lexeme.id);
    if (existing && existing.stage !== 'unseen') {
      continue;
    }

    seenNewIds.add(lexeme.id);
    newCandidates.push(lexeme);
  }

  newCandidates.sort((a, b) => {
    if (a.frequencyRank !== b.frequencyRank) return a.frequencyRank - b.frequencyRank;
    return a.id.localeCompare(b.id);
  });

  const allNewItems: StudyBurstItem[] = newCandidates.map((lexeme) => ({
    lexemeId: lexeme.id,
    tierId: lexeme.tierId,
    kind: 'new_word',
    stage: 'unseen',
  }));

  const totalDueCount = allDueItems.length;
  const availableNewCount = allNewItems.length;
  const reservedNewSlots = Math.min(burstSize, minNewWordsPerBurst, availableNewCount);
  const dueCap = Math.min(maxDueReviewsPerBurst, burstSize - reservedNewSlots);

  const dueItems = allDueItems.slice(0, dueCap);
  const remainingAfterDue = Math.max(0, burstSize - dueItems.length);
  const newItems = allNewItems.slice(0, remainingAfterDue);

  // If unseen frontier words do not fill the remaining slots, backfill with extra due reviews.
  const leftoverSlots = Math.max(0, burstSize - dueItems.length - newItems.length);
  if (leftoverSlots > 0 && totalDueCount > dueItems.length) {
    dueItems.push(...allDueItems.slice(dueItems.length, dueItems.length + leftoverSlots));
  }

  return {
    items: [...dueItems, ...newItems],
    activeTierId,
    dueItems,
    newItems,
    totalDueCount,
    availableNewCount,
    backlogCapped: totalDueCount > maxDueReviewsPerBurst,
    reservedNewSlots,
  };
}
