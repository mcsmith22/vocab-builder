// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  getDistinctLocalActiveDays,
  isValidUtcIsoTimestamp,
  normalizeUtcIsoTimestamp,
  toLocalCalendarDate,
  type BackupBundle,
  type Lexeme,
  type LexiconManifest,
  type PlacementRun,
  type ProfileSnapshot,
  type Result,
  type ReviewEvent,
  type StudySession,
  type Tier,
  type WordProgress,
} from './index';

describe('canonical domain types (E01-REQ-10)', () => {
  it('exposes all nine canonical nouns and typed Result envelopes in plain Node', () => {
    const tier: Tier = {
      id: 'tier-01',
      index: 1,
      label: 'Core',
      minRank: 1,
      maxRank: 5000,
      wordCount: 5000,
      shardPath: 'shards/tier-01.json',
      status: 'active',
    };

    const lexeme: Lexeme = {
      id: 'perspicacious__adj',
      lemma: 'perspicacious',
      pos: 'adj',
      frequencyRank: 34210,
      zipf: 2.9,
      tierId: tier.id,
      definitions: ['Having a ready insight into things.'],
      example: 'A perspicacious reader notices subtle irony.',
      registers: ['literary'],
      domains: ['general'],
      roots: ['spec'],
      lexiconVersion: '1.0.0',
    };

    const manifest: LexiconManifest = {
      schemaVersion: 1,
      lexiconVersion: '1.0.0',
      generatedAt: '2026-12-30T12:00:00.000Z',
      totalLemmas: 5000,
      tiers: [tier],
      shards: [
        {
          tierId: tier.id,
          path: tier.shardPath,
          wordCount: 5000,
          sha256: 'abc123',
        },
      ],
    };

    const placementRun: PlacementRun = {
      id: '11111111-1111-4111-8111-111111111111',
      status: 'completed',
      startedAt: '2026-12-30T12:00:00.000Z',
      completedAt: '2026-12-30T12:04:00.000Z',
      durationMs: 240_000,
      itemCount: 32,
      estimatedLemmaLow: 38000,
      estimatedLemmaHigh: 45000,
      startingTierId: 'tier-08',
      bandConfidences: [{ tierId: 'tier-01', knownRatio: 1, sampleCount: 4, confidence: 0.96 }],
    };

    const progress: WordProgress = {
      lexemeId: lexeme.id,
      stage: 'recall',
      tierId: tier.id,
      correctCount: 2,
      incorrectCount: 0,
      recognitionPassCount: 1,
      recallPassCount: 1,
      srsReviewPassCount: 0,
      skipKnownCount: 0,
      flaggedKnown: false,
      flaggedStruggled: false,
      updatedAt: '2026-12-30T12:05:00.000Z',
    };

    const session: StudySession = {
      id: '22222222-2222-4222-8222-222222222222',
      status: 'completed',
      startedAt: '2026-12-30T12:05:00.000Z',
      completedAt: '2026-12-30T12:08:00.000Z',
      durationMs: 180_000,
      dueReviewCount: 3,
      newWordCount: 7,
      completedItemCount: 10,
      correctCount: 9,
      incorrectCount: 1,
    };

    const event: ReviewEvent = {
      id: '33333333-3333-4333-8333-333333333333',
      lexemeId: lexeme.id,
      kind: 'recall',
      occurredAt: '2026-12-30T12:07:00.000Z',
      correct: true,
      sessionId: session.id,
    };

    const snapshot: ProfileSnapshot = {
      computedAt: '2026-12-30T12:10:00.000Z',
      estimatedLemmaLow: 38000,
      estimatedLemmaHigh: 45000,
      estimatedPercentileLow: 95,
      estimatedPercentileHigh: 99,
      benchmarkNote: 'Estimated range based on Brysbaert et al. (2016).',
      totalTrackedWords: 1,
      masteredCount: 0,
      knownBaselineCount: 0,
      learningCount: 1,
      struggledCount: 0,
      dueReviewCount: 0,
      completedBurstsCount: 1,
      distinctActiveDays: 1,
      activeDayDates: ['2026-12-30'],
      tiers: [
        {
          tierId: tier.id,
          label: tier.label,
          status: 'active',
          totalWords: 5000,
          knownBaselineCount: 0,
          learningCount: 1,
          masteredCount: 0,
          struggledCount: 0,
        },
      ],
      retentionByInterval: [],
      weakBands: [],
      domainAccuracy: [],
      registerAccuracy: [],
      rootAccuracy: [],
    };

    const bundle: BackupBundle = {
      schemaVersion: 1,
      exportedAt: '2026-12-30T12:10:00.000Z',
      placementRuns: [placementRun],
      wordProgress: [progress],
      studySessions: [session],
      reviewEvents: [event],
    };

    const okResult: Result<BackupBundle, string> = { ok: true, value: bundle };
    const errResult: Result<BackupBundle, string> = { ok: false, error: 'boom' };

    expect(manifest.totalLemmas).toBe(5000);
    expect(snapshot.activeDayDates).toEqual(['2026-12-30']);
    expect(okResult.ok).toBe(true);
    expect(errResult.ok).toBe(false);
  });
});

describe('UTC ISO-8601 & local calendar-day helpers (OKR-5)', () => {
  it('accepts strict UTC ISO-8601 timestamps and rejects non-UTC or impossible dates', () => {
    expect(isValidUtcIsoTimestamp('2026-12-30T12:34:56.789Z')).toBe(true);
    expect(isValidUtcIsoTimestamp('2026-12-30T12:34:56Z')).toBe(true);

    // Format conversions that Date.parse would broaden must be rejected
    expect(isValidUtcIsoTimestamp('2026-12-30T12:34:56+00:00')).toBe(false);
    expect(isValidUtcIsoTimestamp('2026-12-30T12:34:56-05:00')).toBe(false);
    expect(isValidUtcIsoTimestamp('2026-12-30T12:34:56')).toBe(false);
    expect(isValidUtcIsoTimestamp('2026-12-30')).toBe(false);
    expect(isValidUtcIsoTimestamp('2026-02-30T00:00:00.000Z')).toBe(false);
    expect(isValidUtcIsoTimestamp('2026-13-01T00:00:00.000Z')).toBe(false);
    expect(isValidUtcIsoTimestamp('not-a-timestamp')).toBe(false);
  });

  it('normalizes second-precision UTC timestamps to canonical milliseconds', () => {
    expect(normalizeUtcIsoTimestamp('2026-12-30T09:15:00Z')).toBe('2026-12-30T09:15:00.000Z');
    expect(normalizeUtcIsoTimestamp('2026-12-30T09:15:00.250Z')).toBe('2026-12-30T09:15:00.250Z');
    expect(normalizeUtcIsoTimestamp('2026-12-30T09:15:00+02:00')).toBeUndefined();
  });

  it('maps UTC timestamps across timezone boundaries accurately', () => {
    const instant = '2026-12-31T02:30:00.000Z';

    expect(toLocalCalendarDate(instant, 0)).toBe('2026-12-31'); // UTC
    expect(toLocalCalendarDate(instant, 480)).toBe('2026-12-30'); // UTC-8 (18:30 local prev day)
    expect(toLocalCalendarDate('2026-12-30T22:30:00.000Z', -540)).toBe('2026-12-31'); // UTC+9 (07:30 next day)
  });

  it('throws RangeError for invalid timestamps or non-finite timezone offsets', () => {
    expect(() => toLocalCalendarDate('2026-12-30T00:00:00+05:00')).toThrow(RangeError);
    expect(() => toLocalCalendarDate('2026-12-30T00:00:00.000Z', Number.NaN)).toThrow(RangeError);
  });

  it('counts sorted distinct local calendar days from completed sessions only', () => {
    const sessions: Array<Pick<StudySession, 'status' | 'startedAt' | 'completedAt'>> = [
      {
        status: 'active',
        startedAt: '2026-12-28T10:00:00.000Z',
      },
      {
        status: 'abandoned',
        startedAt: '2026-12-29T10:00:00.000Z',
        completedAt: '2026-12-29T10:02:00.000Z',
      },
      {
        status: 'completed',
        startedAt: '2026-12-30T15:00:00.000Z',
        completedAt: '2026-12-30T15:03:00.000Z',
      },
      // In UTC-8 this completes at 2026-12-30 18:30 local (same local day as above)
      {
        status: 'completed',
        startedAt: '2026-12-31T02:27:00.000Z',
        completedAt: '2026-12-31T02:30:00.000Z',
      },
      // Fallback to startedAt when completedAt is omitted
      {
        status: 'completed',
        startedAt: '2027-01-01T12:00:00.000Z',
      },
    ];

    expect(getDistinctLocalActiveDays(sessions, 0)).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
    ]);
    expect(getDistinctLocalActiveDays(sessions, 480)).toEqual(['2026-12-30', '2027-01-01']);
  });
});
