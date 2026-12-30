// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createInitialSrsState,
  formatIntervalLabel,
  isSrsDue,
  isValidReviewRating,
  MS_PER_DAY,
  previewSrsReviews,
  scheduleSrsReview,
} from './srs';
import type { ReviewRating, SrsState } from './types';

function assertValidSrsState(srs: SrsState): void {
  expect(Number.isNaN(Date.parse(srs.due))).toBe(false);
  expect(new Date(Date.parse(srs.due)).toISOString()).toBe(srs.due);
  if (srs.lastReview !== undefined) {
    expect(Number.isNaN(Date.parse(srs.lastReview))).toBe(false);
    expect(new Date(Date.parse(srs.lastReview)).toISOString()).toBe(srs.lastReview);
  }
  for (const field of [
    srs.stability,
    srs.difficulty,
    srs.elapsedDays,
    srs.scheduledDays,
    srs.reps,
    srs.lapses,
    srs.state,
  ]) {
    expect(typeof field).toBe('number');
    expect(Number.isFinite(field)).toBe(true);
    expect(Number.isNaN(field)).toBe(false);
  }
}

describe('ts-fsrs v6 wrapper (E04-REQ-01, E04-REQ-02, E04-REQ-03)', () => {
  const T0 = '2026-12-30T12:00:00.000Z';

  it('keeps src/domain/srs.ts pure without React, Dexie, or browser globals (E04-REQ-01)', () => {
    const source = readFileSync(join(process.cwd(), 'src/domain/srs.ts'), 'utf8');
    expect(source).not.toMatch(/from\s+['"](?:react|react-dom|dexie|dexie-react-hooks)/);
    expect(source).not.toMatch(/\b(?:window|document|localStorage|sessionStorage|indexedDB)\b/);
  });

  it('initializes a valid fresh SrsState at an explicit UTC ISO-8601 timestamp (E04-REQ-02)', () => {
    const result = createInitialSrsState(T0);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    assertValidSrsState(result.value);
    expect(result.value.due).toBe(T0);
    expect(result.value.reps).toBe(0);
    expect(result.value.lapses).toBe(0);
    expect(result.value.state).toBe(0);
    expect(result.value.lastReview).toBeUndefined();
  });

  it('normalizes second-precision UTC timestamps to canonical milliseconds', () => {
    const result = createInitialSrsState('2026-12-30T12:00:00Z');
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.due).toBe('2026-12-30T12:00:00.000Z');
  });

  it('schedules ratings 1..4 monotonically with finite metrics and exact intervalDays (E04-REQ-02)', () => {
    const initial = createInitialSrsState(T0);
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;

    const preview = previewSrsReviews(initial.value, T0);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;

    const r1 = preview.value[1];
    const r2 = preview.value[2];
    const r3 = preview.value[3];
    const r4 = preview.value[4];

    for (const item of [r1, r2, r3, r4]) {
      assertValidSrsState(item.srs);
      expect(item.intervalDays).toBeGreaterThanOrEqual(1);
      expect(item.due).toBe(item.srs.due);
      expect(item.srs.lastReview).toBe(T0);
      expect(item.srs.reps).toBe(1);
      expect(item.previousDue).toBe(T0);
      expect(Date.parse(item.due) - Date.parse(T0)).toBe(item.intervalDays * MS_PER_DAY);
    }

    expect(r1.intervalDays).toBeLessThan(r2.intervalDays);
    expect(r2.intervalDays).toBeLessThanOrEqual(r3.intervalDays);
    expect(r3.intervalDays).toBeLessThanOrEqual(r4.intervalDays);

    // Input card must remain unmutated
    expect(initial.value.reps).toBe(0);
    expect(initial.value.due).toBe(T0);

    // Direct call matches preview identically
    const directGood = scheduleSrsReview(initial.value, 3, T0);
    expect(directGood).toEqual({ ok: true, value: r3 });
  });

  it('rejects invalid ratings, timestamps, config, and corrupted SrsState without throwing (E04-REQ-03)', () => {
    const initial = createInitialSrsState(T0);
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;

    expect(isValidReviewRating(0)).toBe(false);
    expect(isValidReviewRating(5)).toBe(false);
    expect(isValidReviewRating(2.5)).toBe(false);
    expect(isValidReviewRating(NaN)).toBe(false);
    expect(isValidReviewRating(3)).toBe(true);

    const ratingZero = scheduleSrsReview(initial.value, 0 as ReviewRating, T0);
    expect(ratingZero.ok).toBe(false);
    if (!ratingZero.ok) expect(ratingZero.error.code).toBe('INVALID_RATING');

    const ratingFive = scheduleSrsReview(initial.value, 5 as ReviewRating, T0);
    expect(ratingFive.ok).toBe(false);
    if (!ratingFive.ok) expect(ratingFive.error.code).toBe('INVALID_RATING');

    // Rolled-over calendar date and non-UTC formats must be rejected
    for (const badTs of [
      '2026-02-30T00:00:00.000Z',
      '2026-12-30T12:00:00+00:00',
      '2026-12-30T12:00:00',
      '2026-12-30',
      'not-a-date',
    ]) {
      const initBad = createInitialSrsState(badTs);
      expect(initBad.ok).toBe(false);
      if (!initBad.ok) expect(initBad.error.code).toBe('INVALID_TIMESTAMP');

      const revBad = scheduleSrsReview(initial.value, 3, badTs);
      expect(revBad.ok).toBe(false);
      if (!revBad.ok) expect(revBad.error.code).toBe('INVALID_TIMESTAMP');
    }

    const badConfig = scheduleSrsReview(initial.value, 3, T0, { desiredRetention: 1.2 });
    expect(badConfig.ok).toBe(false);
    if (!badConfig.ok) expect(badConfig.error.code).toBe('INVALID_CONFIG');

    const badState: SrsState = { ...initial.value, stability: Number.NaN };
    const revBadState = scheduleSrsReview(badState, 3, T0);
    expect(revBadState.ok).toBe(false);
    if (!revBadState.ok) expect(revBadState.error.code).toBe('INVALID_SRS_STATE');
  });

  it('round-trips SrsState through JSON serialization over 6 reviews including lapse and recovery', () => {
    const start = createInitialSrsState(T0);
    expect(start.ok).toBe(true);
    if (!start.ok) return;

    let current: SrsState = JSON.parse(JSON.stringify(start.value)) as SrsState;
    let nowIso = T0;
    const sequence: ReviewRating[] = [3, 3, 1, 3, 4, 3];
    const observedIntervals: number[] = [];

    for (const rating of sequence) {
      const result = scheduleSrsReview(current, rating, nowIso);
      expect(result.ok).toBe(true);
      if (!result.ok) return;

      // Simulate IndexedDB / BackupBundle JSON round-trip after every review
      const serialized = JSON.stringify(result.value.srs);
      expect(serialized).not.toContain('NaN');
      expect(serialized).not.toContain('Invalid Date');
      expect(serialized).not.toContain('null');

      current = JSON.parse(serialized) as SrsState;
      assertValidSrsState(current);
      observedIntervals.push(result.value.intervalDays);
      nowIso = current.due;
    }

    expect(current.reps).toBe(6);
    expect(current.lapses).toBe(1);
    // Review 3 (lapse) resets interval shorter than review 2, then recovers upward
    expect(observedIntervals[2]).toBeLessThan(observedIntervals[1]!);
    expect(observedIntervals[4]).toBeGreaterThan(observedIntervals[3]!);
    expect(observedIntervals[5]).toBeGreaterThan(observedIntervals[4]!);
  });

  it('supports optional short-term learning steps including relearning (state 3) round-trip', () => {
    const opts = {
      enableShortTerm: true,
      learningSteps: ['1m', '10m'] as const,
      relearningSteps: ['10m'] as const,
    };
    const initial = createInitialSrsState(T0);
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;

    const preview = previewSrsReviews(initial.value, T0, opts);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;

    expect(preview.value[1].intervalDays).toBeLessThan(preview.value[2].intervalDays);
    expect(preview.value[2].intervalDays).toBeLessThanOrEqual(preview.value[3].intervalDays);
    expect(preview.value[3].intervalDays).toBeLessThanOrEqual(preview.value[4].intervalDays);
    expect(preview.value[3].intervalDays).toBeCloseTo(10 / (24 * 60), 6);

    // Graduate with Easy, lapse to state 3 (relearning), JSON round-trip, and recover
    const graduated = JSON.parse(JSON.stringify(preview.value[4].srs)) as SrsState;
    const lapsed = scheduleSrsReview(graduated, 1, graduated.due, opts);
    expect(lapsed.ok).toBe(true);
    if (!lapsed.ok) return;
    expect(lapsed.value.srs.state).toBe(3);

    const lapsedClone = JSON.parse(JSON.stringify(lapsed.value.srs)) as SrsState;
    const recovered = scheduleSrsReview(lapsedClone, 3, lapsedClone.due, opts);
    expect(recovered.ok).toBe(true);
    if (!recovered.ok) return;
    assertValidSrsState(recovered.value.srs);
    expect(recovered.value.srs.state).toBe(2);
    expect(recovered.value.srs.lapses).toBe(1);
  });

  it('checks due status accurately and formats interval button labels', () => {
    const initial = createInitialSrsState(T0);
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;

    expect(isSrsDue(undefined, T0)).toBe(false);
    expect(isSrsDue(initial.value, '2026-12-30T11:59:59.999Z')).toBe(false);
    expect(isSrsDue(initial.value, T0)).toBe(true);
    expect(isSrsDue(initial.value, '2026-12-31T00:00:00.000Z')).toBe(true);
    expect(isSrsDue(initial.value, 'invalid')).toBe(false);

    expect(formatIntervalLabel(0)).toBe('<1m');
    expect(formatIntervalLabel(10 / 1440)).toBe('10m');
    expect(formatIntervalLabel(2 / 24)).toBe('2h');
    expect(formatIntervalLabel(3)).toBe('3d');
    expect(formatIntervalLabel(60)).toBe('2mo');
    expect(formatIntervalLabel(400)).toBe('1.1y');
  });
});
