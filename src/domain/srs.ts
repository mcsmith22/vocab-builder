import { dateChrono, defineScheduler, type Rating } from 'ts-fsrs';
import {
  DEFAULT_MAXIMUM_INTERVAL,
  schedulerDesiredRetentionMiddleware,
  schedulerLearningStepsMiddleware,
  schedulerMaximumIntervalMiddleware,
  schedulerMonotonicIntervalMiddleware,
  schedulerScheduledDaysMiddleware,
  schedulerStatsMiddleware,
  type StepUnit,
} from 'ts-fsrs/middlewares';
import { clipFSRS6Parameters, FSRS6Model, migrateFSRS6Parameters } from 'ts-fsrs/models/fsrs-6';
import { isValidUtcIsoTimestamp, normalizeUtcIsoTimestamp } from './date';
import type { Result, ReviewRating, SrsState } from './types';

export const MS_PER_DAY = 86_400_000;

export const VALID_REVIEW_RATINGS: readonly ReviewRating[] = [1, 2, 3, 4];

export type SrsErrorCode = 'INVALID_RATING' | 'INVALID_TIMESTAMP' | 'INVALID_SRS_STATE' | 'INVALID_CONFIG';

export interface SrsError {
  readonly code: SrsErrorCode;
  readonly message: string;
}

export interface SrsSchedulerOptions {
  readonly desiredRetention?: number;
  readonly maximumInterval?: number;
  readonly enableShortTerm?: boolean;
  readonly learningSteps?: readonly StepUnit[];
  readonly relearningSteps?: readonly StepUnit[];
}

export interface SrsReviewResult {
  readonly srs: SrsState;
  readonly intervalDays: number;
  readonly due: string;
  readonly rating: ReviewRating;
  readonly previousDue: string;
  readonly elapsedDays: number;
  readonly elapsedMs: number;
}

export type SrsPreviewMap = Record<ReviewRating, SrsReviewResult>;

type ScheduleStatus = 'new' | 'learning' | 'review';

const STATE_TO_STATUS: Record<number, ScheduleStatus> = {
  0: 'new',
  1: 'learning',
  2: 'review',
  3: 'learning',
};

const fsrs6Definition = defineScheduler({
  model: FSRS6Model,
  chrono: dateChrono,
}).use(
  schedulerDesiredRetentionMiddleware,
  schedulerStatsMiddleware,
  schedulerScheduledDaysMiddleware,
  schedulerLearningStepsMiddleware,
  schedulerMaximumIntervalMiddleware,
  schedulerMonotonicIntervalMiddleware,
);

export const DEFAULT_SRS_CONFIG = {
  desiredRetention: 0.9,
  maximumInterval: DEFAULT_MAXIMUM_INTERVAL,
  enableShortTerm: false,
  learningSteps: [] as readonly StepUnit[],
  relearningSteps: [] as readonly StepUnit[],
} as const;

function buildScheduler(options?: SrsSchedulerOptions): Result<ReturnType<typeof fsrs6Definition.create>, SrsError> {
  const desiredRetention = options?.desiredRetention ?? DEFAULT_SRS_CONFIG.desiredRetention;
  const maximumInterval = options?.maximumInterval ?? DEFAULT_SRS_CONFIG.maximumInterval;
  const enableShortTerm = options?.enableShortTerm ?? DEFAULT_SRS_CONFIG.enableShortTerm;
  const learningSteps = options?.learningSteps ?? DEFAULT_SRS_CONFIG.learningSteps;
  const relearningSteps = options?.relearningSteps ?? DEFAULT_SRS_CONFIG.relearningSteps;

  if (!Number.isFinite(desiredRetention) || desiredRetention <= 0 || desiredRetention >= 1) {
    return {
      ok: false,
      error: {
        code: 'INVALID_CONFIG',
        message: `Expected desiredRetention in (0, 1), received ${String(desiredRetention)}.`,
      },
    };
  }

  if (!Number.isFinite(maximumInterval) || maximumInterval < 1) {
    return {
      ok: false,
      error: {
        code: 'INVALID_CONFIG',
        message: `Expected maximumInterval >= 1, received ${String(maximumInterval)}.`,
      },
    };
  }

  try {
    const weights = clipFSRS6Parameters(
      migrateFSRS6Parameters(),
      relearningSteps.length,
      enableShortTerm,
    );
    const scheduler = fsrs6Definition.create({
      config: {
        fractionalDays: false,
        weights,
        enableShortTerm,
        numRelearningSteps: relearningSteps.length,
        desiredRetention,
        learningSteps: [...learningSteps],
        relearningSteps: [...relearningSteps],
        allowModelOverride: false,
        maximumInterval,
      },
    });
    return { ok: true, value: scheduler };
  } catch (err) {
    return {
      ok: false,
      error: {
        code: 'INVALID_CONFIG',
        message: err instanceof Error ? err.message : 'Failed to initialize FSRS-6 scheduler.',
      },
    };
  }
}

const defaultSchedulerResult = buildScheduler(DEFAULT_SRS_CONFIG);
if (!defaultSchedulerResult.ok) {
  throw new Error(defaultSchedulerResult.error.message);
}
const defaultScheduler = defaultSchedulerResult.value;

function resolveScheduler(options?: SrsSchedulerOptions): Result<ReturnType<typeof fsrs6Definition.create>, SrsError> {
  if (!options) {
    return { ok: true, value: defaultScheduler };
  }
  return buildScheduler(options);
}

/**
 * Type guard accepting only integer FSRS ratings `1`, `2`, `3`, or `4`.
 */
export function isValidReviewRating(value: unknown): value is ReviewRating {
  return typeof value === 'number' && (value === 1 || value === 2 || value === 3 || value === 4);
}

function validateSrsState(state: SrsState): Result<{ dueMs: number; lastReviewMs: number | null; status: ScheduleStatus }, SrsError> {
  if (!isValidUtcIsoTimestamp(state.due)) {
    return {
      ok: false,
      error: {
        code: 'INVALID_SRS_STATE',
        message: `Invalid SRS due timestamp: "${state.due}".`,
      },
    };
  }

  let lastReviewMs: number | null = null;
  if (state.lastReview !== undefined) {
    if (!isValidUtcIsoTimestamp(state.lastReview)) {
      return {
        ok: false,
        error: {
          code: 'INVALID_SRS_STATE',
          message: `Invalid SRS lastReview timestamp: "${state.lastReview}".`,
        },
      };
    }
    lastReviewMs = Date.parse(state.lastReview);
  }

  const numericFields: ReadonlyArray<[string, number]> = [
    ['stability', state.stability],
    ['difficulty', state.difficulty],
    ['elapsedDays', state.elapsedDays],
    ['scheduledDays', state.scheduledDays],
    ['reps', state.reps],
    ['lapses', state.lapses],
  ];
  for (const [field, value] of numericFields) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      return {
        ok: false,
        error: {
          code: 'INVALID_SRS_STATE',
          message: `Invalid SRS field "${field}": expected a non-negative finite number, received ${String(value)}.`,
        },
      };
    }
  }

  if (state.learningSteps !== undefined) {
    if (typeof state.learningSteps !== 'number' || !Number.isFinite(state.learningSteps) || state.learningSteps < 0) {
      return {
        ok: false,
        error: {
          code: 'INVALID_SRS_STATE',
          message: `Invalid SRS field "learningSteps": received ${String(state.learningSteps)}.`,
        },
      };
    }
  }

  const status = STATE_TO_STATUS[state.state];
  if (!status) {
    return {
      ok: false,
      error: {
        code: 'INVALID_SRS_STATE',
        message: `Invalid SRS state code: ${String(state.state)}.`,
      },
    };
  }

  return {
    ok: true,
    value: {
      dueMs: Date.parse(state.due),
      lastReviewMs,
      status,
    },
  };
}

function toFsrsCard(
  srs: SrsState,
  validated: { dueMs: number; lastReviewMs: number | null; status: ScheduleStatus },
) {
  return {
    stability: srs.stability,
    difficulty: srs.difficulty,
    state: srs.state as 0 | 1 | 2 | 3,
    scheduleStatus: validated.status,
    dueAt: new Date(validated.dueMs),
    lastReviewAt: validated.lastReviewMs !== null ? new Date(validated.lastReviewMs) : null,
    reps: srs.reps,
    lapses: srs.lapses,
    scheduledDays: srs.scheduledDays,
    learningStep: srs.learningSteps ?? 0,
  };
}

/**
 * Initializes a fresh JSON-serializable `SrsState` at the explicit UTC ISO-8601 timestamp.
 * Never throws on invalid timestamps.
 */
export function createInitialSrsState(nowIso: string): Result<SrsState, SrsError> {
  const normalizedNow = normalizeUtcIsoTimestamp(nowIso);
  if (!normalizedNow) {
    return {
      ok: false,
      error: {
        code: 'INVALID_TIMESTAMP',
        message: `Expected a valid UTC ISO-8601 timestamp, received "${String(nowIso)}".`,
      },
    };
  }

  const card = defaultScheduler.newCard({ now: new Date(Date.parse(normalizedNow)) });
  return {
    ok: true,
    value: {
      due: card.dueAt.toISOString(),
      stability: card.stability,
      difficulty: card.difficulty,
      elapsedDays: 0,
      scheduledDays: card.scheduledDays,
      reps: card.reps,
      lapses: card.lapses,
      state: card.state,
      learningSteps: card.learningStep,
    },
  };
}

/**
 * Scores an SRS review rating (`1`–`4`) via `ts-fsrs` v6 using an explicit UTC ISO-8601 clock.
 * Returns a typed `{ ok: false, error }` envelope instead of throwing on invalid inputs.
 */
export function scheduleSrsReview(
  current: SrsState | undefined,
  rating: ReviewRating,
  nowIso: string,
  options?: SrsSchedulerOptions,
): Result<SrsReviewResult, SrsError> {
  if (!isValidReviewRating(rating)) {
    return {
      ok: false,
      error: {
        code: 'INVALID_RATING',
        message: `Expected rating in 1..4, received ${String(rating)}.`,
      },
    };
  }

  const normalizedNow = normalizeUtcIsoTimestamp(nowIso);
  if (!normalizedNow) {
    return {
      ok: false,
      error: {
        code: 'INVALID_TIMESTAMP',
        message: `Expected a valid UTC ISO-8601 timestamp, received "${String(nowIso)}".`,
      },
    };
  }

  const schedulerResult = resolveScheduler(options);
  if (!schedulerResult.ok) {
    return schedulerResult;
  }
  const scheduler = schedulerResult.value;
  const nowMs = Date.parse(normalizedNow);
  const nowDate = new Date(nowMs);

  let card;
  let previousDue = normalizedNow;
  let elapsedMs = 0;

  if (current === undefined) {
    card = scheduler.newCard({ now: nowDate });
  } else {
    const stateCheck = validateSrsState(current);
    if (!stateCheck.ok) {
      return stateCheck;
    }
    previousDue = new Date(stateCheck.value.dueMs).toISOString();
    if (stateCheck.value.lastReviewMs !== null) {
      elapsedMs = Math.max(0, nowMs - stateCheck.value.lastReviewMs);
    }
    card = toFsrsCard(current, stateCheck.value);
  }

  const elapsedDays = elapsedMs / MS_PER_DAY;

  try {
    const result = scheduler.review({
      card,
      grade: rating as Exclude<Rating, 0>,
      now: nowDate,
    });
    const nextCard = result.card;
    const dueMs = nextCard.dueAt.getTime();
    const lastReviewMs = nextCard.lastReviewAt ? nextCard.lastReviewAt.getTime() : nowMs;

    if (
      !Number.isFinite(dueMs) ||
      !Number.isFinite(lastReviewMs) ||
      !Number.isFinite(nextCard.stability) ||
      !Number.isFinite(nextCard.difficulty) ||
      !Number.isFinite(nextCard.scheduledDays) ||
      !Number.isFinite(nextCard.reps) ||
      !Number.isFinite(nextCard.lapses)
    ) {
      return {
        ok: false,
        error: {
          code: 'INVALID_SRS_STATE',
          message: 'FSRS-6 produced non-finite card state.',
        },
      };
    }

    const due = new Date(dueMs).toISOString();
    const lastReview = new Date(lastReviewMs).toISOString();
    const intervalDays =
      nextCard.scheduledDays > 0 ? nextCard.scheduledDays : Math.max(0, (dueMs - nowMs) / MS_PER_DAY);

    const nextSrs: SrsState = {
      due,
      stability: nextCard.stability,
      difficulty: nextCard.difficulty,
      elapsedDays,
      scheduledDays: nextCard.scheduledDays,
      reps: nextCard.reps,
      lapses: nextCard.lapses,
      state: nextCard.state,
      lastReview,
      learningSteps: nextCard.learningStep,
    };

    return {
      ok: true,
      value: {
        srs: nextSrs,
        intervalDays,
        due,
        rating,
        previousDue,
        elapsedDays,
        elapsedMs,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: {
        code: 'INVALID_SRS_STATE',
        message: err instanceof Error ? err.message : 'FSRS-6 scheduling failed.',
      },
    };
  }
}

/**
 * Computes next due states and interval previews for all four ratings (`1`–`4`)
 * without mutating `current`.
 */
export function previewSrsReviews(
  current: SrsState | undefined,
  nowIso: string,
  options?: SrsSchedulerOptions,
): Result<SrsPreviewMap, SrsError> {
  const results = {} as SrsPreviewMap;
  for (const rating of VALID_REVIEW_RATINGS) {
    const next = scheduleSrsReview(current, rating, nowIso, options);
    if (!next.ok) {
      return next;
    }
    results[rating] = next.value;
  }
  return { ok: true, value: results };
}

/**
 * Returns `true` when `srs.due` is at or before `nowIso`.
 * Returns `false` when `srs` is absent or either timestamp is invalid.
 */
export function isSrsDue(srs: SrsState | undefined, nowIso: string): boolean {
  if (!srs || !isValidUtcIsoTimestamp(srs.due) || !isValidUtcIsoTimestamp(nowIso)) {
    return false;
  }
  return Date.parse(srs.due) <= Date.parse(nowIso);
}

/**
 * Formats an interval in days into a compact label for FSRS rating buttons.
 */
export function formatIntervalLabel(intervalDays: number): string {
  if (!Number.isFinite(intervalDays) || intervalDays <= 0) {
    return '<1m';
  }
  if (intervalDays < 1) {
    const minutes = Math.round(intervalDays * 24 * 60);
    if (minutes < 60) {
      return `${Math.max(1, minutes)}m`;
    }
    return `${Math.round(minutes / 60)}h`;
  }
  if (intervalDays < 30) {
    return `${Math.round(intervalDays)}d`;
  }
  if (intervalDays < 365) {
    return `${Math.round(intervalDays / 30)}mo`;
  }
  const years = Math.round((intervalDays / 365) * 10) / 10;
  return `${years}y`;
}
