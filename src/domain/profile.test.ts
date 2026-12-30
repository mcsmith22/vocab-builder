// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  computeProfileSnapshot,
  computeProfileSnapshotWithDiagnostics,
  type ComputeProfileSnapshotInput,
} from './profile';
import type {
  Lexeme,
  MasteryStage,
  PlacementRun,
  ReviewEvent,
  StudySession,
  Tier,
  WordProgress,
} from './types';

const NOW_ISO = '2026-12-30T12:00:00.000Z';

function makeTier(overrides: Partial<Tier> & Pick<Tier, 'id' | 'index' | 'label'>): Tier {
  return {
    minRank: overrides.index * 5000 - 4999,
    maxRank: overrides.index * 5000,
    wordCount: 5000,
    shardPath: `shards/${overrides.id}.json`,
    status: 'active',
    ...overrides,
  };
}

function makeLexeme(overrides: Partial<Lexeme> & Pick<Lexeme, 'id' | 'lemma' | 'tierId'>): Lexeme {
  return {
    pos: 'adj',
    frequencyRank: 1000,
    zipf: 4.5,
    definitions: [`Definition of ${overrides.lemma}.`],
    registers: [],
    domains: [],
    roots: [],
    lexiconVersion: '1.0.0',
    ...overrides,
  };
}

function makeProgress(
  overrides: Partial<WordProgress> & Pick<WordProgress, 'lexemeId' | 'tierId' | 'stage'>,
): WordProgress {
  return {
    correctCount: 0,
    incorrectCount: 0,
    recognitionPassCount: 0,
    recallPassCount: 0,
    srsReviewPassCount: 0,
    skipKnownCount: 0,
    flaggedKnown: false,
    flaggedStruggled: false,
    updatedAt: NOW_ISO,
    ...overrides,
  };
}

function makeSrs(due: string) {
  return {
    due,
    stability: 4,
    difficulty: 5,
    elapsedDays: 1,
    scheduledDays: 4,
    reps: 2,
    lapses: 0,
    state: 2,
    lastReview: '2026-12-26T12:00:00.000Z',
  };
}

function makeEvent(
  overrides: Partial<ReviewEvent> & Pick<ReviewEvent, 'id' | 'lexemeId' | 'kind' | 'occurredAt'>,
): ReviewEvent {
  return { ...overrides };
}

function makeSession(
  overrides: Partial<StudySession> & Pick<StudySession, 'id' | 'status' | 'startedAt'>,
): StudySession {
  return {
    dueReviewCount: 0,
    newWordCount: 0,
    completedItemCount: 0,
    correctCount: 0,
    incorrectCount: 0,
    ...overrides,
  };
}

function makePlacement(
  overrides: Partial<PlacementRun> & Pick<PlacementRun, 'id' | 'status' | 'startedAt'>,
): PlacementRun {
  return {
    itemCount: 30,
    bandConfidences: [],
    ...overrides,
  };
}

function makeEmptyInput(nowIso: string = NOW_ISO): ComputeProfileSnapshotInput {
  return {
    wordProgress: [],
    reviewEvents: [],
    placementRuns: [],
    studySessions: [],
    nowIso,
  };
}

describe('computeProfileSnapshot / computeProfileSnapshotWithDiagnostics', () => {
  it('returns identical deep outputs and never mutates caller inputs (E05-REQ-02)', () => {
    const input: ComputeProfileSnapshotInput = {
      tiers: [
        makeTier({ id: 'tier-02', index: 2, label: 'Band 2' }),
        makeTier({ id: 'tier-01', index: 1, label: 'Band 1' }),
      ],
      lexemes: [
        makeLexeme({
          id: 'b__adj',
          lemma: 'b',
          tierId: 'tier-02',
          domains: ['law'],
          registers: ['formal'],
          roots: ['jur'],
        }),
        makeLexeme({
          id: 'a__adj',
          lemma: 'a',
          tierId: 'tier-01',
          domains: ['science'],
          registers: ['academic'],
          roots: ['spec'],
        }),
      ],
      placementRuns: [
        makePlacement({
          id: 'p-1',
          status: 'completed',
          startedAt: '2026-12-20T10:00:00.000Z',
          completedAt: '2026-12-20T10:04:00.000Z',
          estimatedLemmaLow: 30000,
          estimatedLemmaHigh: 36000,
          estimatedPercentileLow: 70,
          estimatedPercentileHigh: 82,
        }),
      ],
      wordProgress: [
        makeProgress({ lexemeId: 'b__adj', tierId: 'tier-02', stage: 'recall' }),
        makeProgress({ lexemeId: 'a__adj', tierId: 'tier-01', stage: 'mastered' }),
      ],
      reviewEvents: [
        makeEvent({
          id: 'e-2',
          lexemeId: 'b__adj',
          kind: 'srs_review',
          occurredAt: '2026-12-29T12:00:00.000Z',
          correct: false,
          intervalDays: 14,
        }),
        makeEvent({
          id: 'e-1',
          lexemeId: 'a__adj',
          kind: 'srs_review',
          occurredAt: '2026-12-28T12:00:00.000Z',
          correct: true,
          intervalDays: 30,
        }),
      ],
      studySessions: [
        makeSession({
          id: 's-2',
          status: 'completed',
          startedAt: '2026-12-29T10:00:00.000Z',
          completedAt: '2026-12-29T10:03:00.000Z',
          durationMs: 180_000,
        }),
        makeSession({
          id: 's-1',
          status: 'completed',
          startedAt: '2026-12-28T10:00:00.000Z',
          completedAt: '2026-12-28T10:02:00.000Z',
          durationMs: 120_000,
        }),
      ],
      nowIso: '2026-12-30T12:00:00Z',
      timezoneOffsetMinutes: 0,
    };

    const beforeSnapshot = structuredClone(input);
    const first = computeProfileSnapshotWithDiagnostics(input);
    const second = computeProfileSnapshotWithDiagnostics(input);

    expect(first).toEqual(second);
    expect(computeProfileSnapshot(input)).toEqual(first.snapshot);
    expect(first.snapshot.computedAt).toBe('2026-12-30T12:00:00.000Z');
    expect(input).toEqual(beforeSnapshot);
  });

  it('produces zeroed unplaced estimates and zero-attempt buckets without NaN (E05-REQ-03, E05-REQ-05)', () => {
    const { snapshot, diagnostics } = computeProfileSnapshotWithDiagnostics(makeEmptyInput());

    expect(diagnostics.hasCompletedPlacement).toBe(false);
    expect(diagnostics.latestPlacementRunId).toBeUndefined();
    expect(snapshot.estimatedLemmaLow).toBe(0);
    expect(snapshot.estimatedLemmaHigh).toBe(0);
    expect(snapshot.estimatedPercentileLow).toBe(0);
    expect(snapshot.estimatedPercentileHigh).toBe(0);
    expect(snapshot.benchmarkNote.toLowerCase()).toContain('no baseline placement');
    expect(snapshot.benchmarkNote).toContain('Brysbaert et al. (2016)');
    expect(snapshot.totalTrackedWords).toBe(0);
    expect(snapshot.dueReviewCount).toBe(0);
    expect(snapshot.completedBurstsCount).toBe(0);
    expect(snapshot.distinctActiveDays).toBe(0);
    expect(snapshot.activeDayDates).toEqual([]);
    expect(snapshot.medianBurstDurationMs).toBeUndefined();
    expect(snapshot.skipKnownRatioFirst20).toBeUndefined();
    expect(diagnostics.overSkipSpotCheck).toEqual({
      attempts: 0,
      failures: 0,
      failureRate: 0,
      overSkipAlert: false,
    });
    expect(diagnostics.overdueBacklogAlert).toBe(false);
    expect(snapshot.retentionByInterval).toEqual([
      { minIntervalDays: 7, attempts: 0, correct: 0, accuracy: 0 },
      { minIntervalDays: 14, attempts: 0, correct: 0, accuracy: 0 },
      { minIntervalDays: 30, attempts: 0, correct: 0, accuracy: 0 },
    ]);
  });

  it('picks the latest completed PlacementRun and cites Brysbaert et al. (2016) (E05-REQ-03, INV-3)', () => {
    const { snapshot, diagnostics } = computeProfileSnapshotWithDiagnostics({
      ...makeEmptyInput(),
      placementRuns: [
        makePlacement({
          id: 'old',
          status: 'completed',
          startedAt: '2026-12-01T10:00:00.000Z',
          completedAt: '2026-12-01T10:05:00.000Z',
          estimatedLemmaLow: 20000,
          estimatedLemmaHigh: 25000,
          estimatedPercentileLow: 40,
          estimatedPercentileHigh: 55,
        }),
        makePlacement({
          id: 'latest',
          status: 'completed',
          startedAt: '2026-12-10T10:00:00.000Z',
          completedAt: '2026-12-10T10:04:00.000Z',
          estimatedLemmaLow: 38000,
          estimatedLemmaHigh: 45000,
          estimatedPercentileLow: 82,
          estimatedPercentileHigh: 93,
        }),
        makePlacement({
          id: 'abandoned-newer',
          status: 'abandoned',
          startedAt: '2026-12-20T10:00:00.000Z',
          estimatedLemmaLow: 60000,
          estimatedLemmaHigh: 65000,
        }),
      ],
    });

    expect(diagnostics.hasCompletedPlacement).toBe(true);
    expect(diagnostics.latestPlacementRunId).toBe('latest');
    expect(snapshot.estimatedLemmaLow).toBe(38000);
    expect(snapshot.estimatedLemmaHigh).toBe(45000);
    expect(snapshot.estimatedPercentileLow).toBe(82);
    expect(snapshot.estimatedPercentileHigh).toBe(93);
    expect(snapshot.benchmarkNote).toContain('Brysbaert et al. (2016)');
    expect(snapshot.benchmarkNote.toLowerCase()).toContain('estimated range');
  });

  it('rejects invalid nowIso timestamps consistent with date.ts', () => {
    expect(() =>
      computeProfileSnapshot({
        ...makeEmptyInput('2026-12-30T12:00:00+00:00'),
      }),
    ).toThrow(RangeError);
  });

  it('computes per-tier stage counts and clamps unseenCount at >= 0 on overflow (E05-REQ-04)', () => {
    const stages: MasteryStage[] = [
      'known_baseline',
      'known_baseline',
      'introducing',
      'recognition',
      'recall',
      'mastered',
      'struggled',
      'unseen',
    ];
    const tierOneProgress = stages.map((stage, i) =>
      makeProgress({ lexemeId: `t1-${i}__noun`, tierId: 'tier-01', stage }),
    );
    const tierTwoOverflow = [
      makeProgress({ lexemeId: 't2-0__noun', tierId: 'tier-02', stage: 'mastered' }),
      makeProgress({ lexemeId: 't2-1__noun', tierId: 'tier-02', stage: 'recall' }),
      makeProgress({ lexemeId: 't2-2__noun', tierId: 'tier-02', stage: 'struggled' }),
    ];

    const { snapshot, diagnostics } = computeProfileSnapshotWithDiagnostics({
      ...makeEmptyInput(),
      tiers: [
        makeTier({ id: 'tier-01', index: 1, label: 'Core 1', wordCount: 5000, status: 'completed' }),
        makeTier({ id: 'tier-02', index: 2, label: 'Overflow', wordCount: 2, status: 'active' }),
      ],
      wordProgress: [...tierOneProgress, ...tierTwoOverflow],
    });

    expect(snapshot.totalTrackedWords).toBe(10);
    expect(snapshot.knownBaselineCount).toBe(2);
    expect(snapshot.learningCount).toBe(4);
    expect(snapshot.masteredCount).toBe(2);
    expect(snapshot.struggledCount).toBe(2);

    expect(diagnostics.tiers[0]).toEqual({
      tierId: 'tier-01',
      label: 'Core 1',
      status: 'completed',
      totalWords: 5000,
      knownBaselineCount: 2,
      learningCount: 3,
      masteredCount: 1,
      struggledCount: 1,
      unseenCount: 4993,
    });
    expect(diagnostics.tiers[1]).toEqual({
      tierId: 'tier-02',
      label: 'Overflow',
      status: 'active',
      totalWords: 2,
      knownBaselineCount: 0,
      learningCount: 1,
      masteredCount: 1,
      struggledCount: 1,
      unseenCount: 0,
    });
  });

  it('computes cumulative retention buckets for >=7d, >=14d, >=30d (E05-REQ-05, OKR-3)', () => {
    const events: ReviewEvent[] = [
      makeEvent({
        id: 'e-3',
        lexemeId: 'w1__adj',
        kind: 'srs_review',
        occurredAt: '2026-12-20T12:00:00.000Z',
        intervalDays: 3,
        correct: false,
      }),
      makeEvent({
        id: 'e-7',
        lexemeId: 'w2__adj',
        kind: 'srs_review',
        occurredAt: '2026-12-21T12:00:00.000Z',
        intervalDays: 7,
        correct: true,
      }),
      makeEvent({
        id: 'e-14',
        lexemeId: 'w3__adj',
        kind: 'srs_review',
        occurredAt: '2026-12-22T12:00:00.000Z',
        intervalDays: 14,
        correct: false,
      }),
      makeEvent({
        id: 'e-35',
        lexemeId: 'w4__adj',
        kind: 'srs_review',
        occurredAt: '2026-12-23T12:00:00.000Z',
        intervalDays: 35,
        correct: true,
      }),
      makeEvent({
        id: 'e-invalid',
        lexemeId: 'w5__adj',
        kind: 'srs_review',
        occurredAt: '2026-12-24T12:00:00.000Z',
        intervalDays: Number.NaN,
        correct: true,
      }),
    ];

    const snapshot = computeProfileSnapshot({ ...makeEmptyInput(), reviewEvents: events });

    expect(snapshot.retentionByInterval).toEqual([
      { minIntervalDays: 7, attempts: 3, correct: 2, accuracy: 2 / 3 },
      { minIntervalDays: 14, attempts: 2, correct: 1, accuracy: 0.5 },
      { minIntervalDays: 30, attempts: 1, correct: 1, accuracy: 1 },
    ]);
  });

  it('orders weakBands weakest-first with attempts then tierId tie-breakers and omits zero-attempt bands (E05-REQ-06)', () => {
    const lexemes = [
      makeLexeme({ id: 'l-t1__noun', lemma: 'alpha', tierId: 'tier-01' }),
      makeLexeme({ id: 'l-t2__noun', lemma: 'beta', tierId: 'tier-02' }),
      makeLexeme({ id: 'l-t3__noun', lemma: 'gamma', tierId: 'tier-03' }),
    ];
    const progress = [
      makeProgress({ lexemeId: 'l-fallback__noun', tierId: 'tier-04', stage: 'recall' }),
    ];
    const events: ReviewEvent[] = [
      // tier-01: 1/2 = 0.5 (2 attempts)
      makeEvent({ id: 'e1', lexemeId: 'l-t1__noun', kind: 'recall', occurredAt: '2026-12-20T01:00:00.000Z', correct: true }),
      makeEvent({ id: 'e2', lexemeId: 'l-t1__noun', kind: 'recall', occurredAt: '2026-12-20T02:00:00.000Z', correct: false }),
      // tier-02: 2/4 = 0.5 (4 attempts -> should come BEFORE tier-01)
      makeEvent({ id: 'e3', lexemeId: 'l-t2__noun', kind: 'recall', occurredAt: '2026-12-20T03:00:00.000Z', correct: true }),
      makeEvent({ id: 'e4', lexemeId: 'l-t2__noun', kind: 'recall', occurredAt: '2026-12-20T04:00:00.000Z', correct: true }),
      makeEvent({ id: 'e5', lexemeId: 'l-t2__noun', kind: 'recall', occurredAt: '2026-12-20T05:00:00.000Z', correct: false }),
      makeEvent({ id: 'e6', lexemeId: 'l-t2__noun', kind: 'recall', occurredAt: '2026-12-20T06:00:00.000Z', correct: false }),
      // tier-03: 1/1 = 1.0
      makeEvent({ id: 'e7', lexemeId: 'l-t3__noun', kind: 'recall', occurredAt: '2026-12-20T07:00:00.000Z', correct: true }),
      // tier-04 (resolved via WordProgress fallback): 0/2 = 0.0 (weakest)
      makeEvent({ id: 'e8', lexemeId: 'l-fallback__noun', kind: 'recall', occurredAt: '2026-12-20T08:00:00.000Z', correct: false }),
      makeEvent({ id: 'e9', lexemeId: 'l-fallback__noun', kind: 'recall', occurredAt: '2026-12-20T09:00:00.000Z', correct: false }),
      // Equal tie with tier-01: tier-00 has 1/2 = 0.5 (2 attempts -> sorts before tier-01 by tierId)
      makeEvent({ id: 'e10', lexemeId: 'l-t0__noun', kind: 'recall', occurredAt: '2026-12-20T10:00:00.000Z', correct: true }),
      makeEvent({ id: 'e11', lexemeId: 'l-t0__noun', kind: 'recall', occurredAt: '2026-12-20T11:00:00.000Z', correct: false }),
    ];

    const snapshot = computeProfileSnapshot({
      ...makeEmptyInput(),
      tiers: [
        makeTier({ id: 'tier-00', index: 0, label: 'T0' }),
        makeTier({ id: 'tier-01', index: 1, label: 'T1' }),
        makeTier({ id: 'tier-02', index: 2, label: 'T2' }),
        makeTier({ id: 'tier-03', index: 3, label: 'T3' }),
        makeTier({ id: 'tier-04', index: 4, label: 'T4' }),
        makeTier({ id: 'tier-05', index: 5, label: 'Zero Attempts' }),
      ],
      lexemes,
      wordProgress: [
        ...progress,
        makeProgress({ lexemeId: 'l-t0__noun', tierId: 'tier-00', stage: 'recall' }),
      ],
      reviewEvents: events,
    });

    expect(snapshot.weakBands).toEqual([
      { key: 'tier-04', attempts: 2, correct: 0, accuracy: 0 },
      { key: 'tier-02', attempts: 4, correct: 2, accuracy: 0.5 },
      { key: 'tier-00', attempts: 2, correct: 1, accuracy: 0.5 },
      { key: 'tier-01', attempts: 2, correct: 1, accuracy: 0.5 },
      { key: 'tier-03', attempts: 1, correct: 1, accuracy: 1 },
    ]);
  });

  it('aggregates domain, register, and root accuracy with transparent uncategorized rollups (E05-REQ-07, AD-8)', () => {
    const lexemes = [
      makeLexeme({
        id: 'tagged__adj',
        lemma: 'perspicacious',
        tierId: 'tier-07',
        domains: ['literature', 'literature'],
        registers: ['literary'],
        roots: ['spec', 'per'],
      }),
      makeLexeme({
        id: 'untagged__noun',
        lemma: 'thing',
        tierId: 'tier-01',
        domains: [],
        registers: [],
        roots: [],
      }),
    ];

    const events: ReviewEvent[] = [
      makeEvent({ id: 'e1', lexemeId: 'tagged__adj', kind: 'recall', occurredAt: '2026-12-20T01:00:00.000Z', correct: false }),
      makeEvent({ id: 'e2', lexemeId: 'tagged__adj', kind: 'srs_review', occurredAt: '2026-12-21T01:00:00.000Z', correct: true }),
      makeEvent({ id: 'e3', lexemeId: 'untagged__noun', kind: 'recall', occurredAt: '2026-12-22T01:00:00.000Z', correct: true }),
      makeEvent({ id: 'e4', lexemeId: 'unknown__verb', kind: 'recall', occurredAt: '2026-12-23T01:00:00.000Z', correct: false }),
    ];

    const { snapshot, diagnostics } = computeProfileSnapshotWithDiagnostics({
      ...makeEmptyInput(),
      lexemes,
      reviewEvents: events,
    });

    // Duplicate domain tag on one lexeme counts once per event.
    expect(snapshot.domainAccuracy).toEqual([
      { key: 'literature', attempts: 2, correct: 1, accuracy: 0.5 },
    ]);
    expect(snapshot.registerAccuracy).toEqual([
      { key: 'literary', attempts: 2, correct: 1, accuracy: 0.5 },
    ]);
    expect(snapshot.rootAccuracy).toEqual([
      { key: 'per', attempts: 2, correct: 1, accuracy: 0.5 },
      { key: 'spec', attempts: 2, correct: 1, accuracy: 0.5 },
    ]);
    // Both untagged__noun and unknown__verb roll up cleanly into uncategorized counts.
    expect(diagnostics.uncategorizedCounts).toEqual({
      domains: 2,
      registers: 2,
      roots: 2,
    });
  });

  it('triggers overSkipAlert at >= 30% post-skip failure rate and stays false at 29% (E05-REQ-08)', () => {
    const buildEvents = (failures: number): ReviewEvent[] => {
      const events: ReviewEvent[] = [];
      // Pre-skip failure must NOT count.
      events.push(
        makeEvent({
          id: 'pre-skip-miss',
          lexemeId: 'w-0__noun',
          kind: 'recall',
          occurredAt: '2026-12-01T00:00:00.000Z',
          correct: false,
        }),
      );
      for (let i = 0; i < 100; i += 1) {
        const lexemeId = `w-${i}__noun`;
        events.push(
          makeEvent({
            id: `skip-${String(i).padStart(3, '0')}`,
            lexemeId,
            kind: i % 2 === 0 ? 'placement_know' : 'skip_known',
            occurredAt: '2026-12-02T00:00:00.000Z',
          }),
        );
        // Post-skip recognition event must NOT count toward spot-check metric.
        events.push(
          makeEvent({
            id: `recog-${String(i).padStart(3, '0')}`,
            lexemeId,
            kind: 'recognition',
            occurredAt: '2026-12-03T00:00:00.000Z',
            correct: false,
          }),
        );
        events.push(
          makeEvent({
            id: `check-${String(i).padStart(3, '0')}`,
            lexemeId,
            kind: i % 3 === 0 ? 'placement_spot_check' : i % 3 === 1 ? 'recall' : 'srs_review',
            occurredAt: '2026-12-04T00:00:00.000Z',
            correct: i >= failures,
          }),
        );
      }
      return events;
    };

    const at29 = computeProfileSnapshotWithDiagnostics({
      ...makeEmptyInput(),
      reviewEvents: buildEvents(29),
    });
    expect(at29.diagnostics.overSkipSpotCheck).toEqual({
      attempts: 100,
      failures: 29,
      failureRate: 0.29,
      overSkipAlert: false,
    });

    const at30 = computeProfileSnapshotWithDiagnostics({
      ...makeEmptyInput(),
      reviewEvents: buildEvents(30),
    });
    expect(at30.diagnostics.overSkipSpotCheck).toEqual({
      attempts: 100,
      failures: 30,
      failureRate: 0.3,
      overSkipAlert: true,
    });
  });

  it('triggers overdueBacklogAlert strictly above 100 due scheduled words (E05-REQ-09)', () => {
    const buildProgress = (dueCount: number): WordProgress[] => {
      const rows: WordProgress[] = [];
      for (let i = 0; i < dueCount; i += 1) {
        rows.push(
          makeProgress({
            lexemeId: `due-${i}__noun`,
            tierId: 'tier-01',
            stage: i === 0 ? 'mastered' : 'recall',
            srs: makeSrs(i === 0 ? NOW_ISO : '2026-12-29T12:00:00.000Z'),
          }),
        );
      }
      // Excluded rows: unseen, known_baseline, future due, invalid due
      rows.push(
        makeProgress({
          lexemeId: 'excl-unseen__noun',
          tierId: 'tier-01',
          stage: 'unseen',
          srs: makeSrs('2026-12-20T00:00:00.000Z'),
        }),
        makeProgress({
          lexemeId: 'excl-known__noun',
          tierId: 'tier-01',
          stage: 'known_baseline',
          srs: makeSrs('2026-12-20T00:00:00.000Z'),
        }),
        makeProgress({
          lexemeId: 'excl-future__noun',
          tierId: 'tier-01',
          stage: 'recall',
          srs: makeSrs('2026-12-30T12:00:00.001Z'),
        }),
        makeProgress({
          lexemeId: 'excl-invalid__noun',
          tierId: 'tier-01',
          stage: 'recall',
          srs: makeSrs('2026-12-29T12:00:00+02:00'),
        }),
      );
      return rows;
    };

    const at100 = computeProfileSnapshotWithDiagnostics({
      ...makeEmptyInput(),
      wordProgress: buildProgress(100),
    });
    expect(at100.snapshot.dueReviewCount).toBe(100);
    expect(at100.diagnostics.overdueBacklogAlert).toBe(false);

    const at101 = computeProfileSnapshotWithDiagnostics({
      ...makeEmptyInput(),
      wordProgress: buildProgress(101),
    });
    expect(at101.snapshot.dueReviewCount).toBe(101);
    expect(at101.diagnostics.overdueBacklogAlert).toBe(true);
  });

  it('computes distinct local active days, median burst duration, and first-20 skip ratio (E05-REQ-10, OKR-5)', () => {
    const placementRun = makePlacement({
      id: 'place-1',
      status: 'completed',
      startedAt: '2026-12-20T08:00:00.000Z',
      completedAt: '2026-12-20T08:05:00.000Z',
    });

    const sessions: StudySession[] = [
      makeSession({
        id: 's-active',
        status: 'active',
        startedAt: '2026-12-28T10:00:00.000Z',
        durationMs: 999_999,
      }),
      makeSession({
        id: 's-abandoned',
        status: 'abandoned',
        startedAt: '2026-12-29T10:00:00.000Z',
        completedAt: '2026-12-29T10:05:00.000Z',
        durationMs: 999_999,
      }),
      // UTC 2026-12-30 15:00 -> UTC-8 2026-12-30 07:00
      makeSession({
        id: 's-1',
        status: 'completed',
        startedAt: '2026-12-30T14:58:00.000Z',
        completedAt: '2026-12-30T15:00:00.000Z',
        durationMs: 120_000,
      }),
      // UTC 2026-12-31 02:30 -> UTC-8 2026-12-30 18:30 (same local day in UTC-8)
      makeSession({
        id: 's-2',
        status: 'completed',
        startedAt: '2026-12-31T02:26:00.000Z',
        completedAt: '2026-12-31T02:30:00.000Z',
        durationMs: 240_000,
      }),
      makeSession({
        id: 's-3',
        status: 'completed',
        startedAt: '2027-01-01T12:00:00.000Z',
        durationMs: 180_000,
      }),
      makeSession({
        id: 's-4',
        status: 'completed',
        startedAt: '2027-01-02T12:00:00.000Z',
        completedAt: '2027-01-02T12:05:00.000Z',
        durationMs: 300_000,
      }),
    ];

    const events: ReviewEvent[] = [
      // Placement event (must not count toward post-placement first 20)
      makeEvent({
        id: 'p-ev',
        lexemeId: 'placed__noun',
        kind: 'skip_known',
        placementRunId: 'place-1',
        occurredAt: '2026-12-20T08:04:00.000Z',
      }),
    ];

    // 25 distinct post-placement words:
    // Words 0..4 are skipped (5 of first 20 -> 0.25); words 20..24 are also skipped (must NOT affect first 20).
    for (let i = 0; i < 25; i += 1) {
      const minute = String(i).padStart(2, '0');
      const lexemeId = `post-${String(i).padStart(2, '0')}__noun`;
      events.push(
        makeEvent({
          id: `teach-${minute}`,
          lexemeId,
          kind: 'teach_view',
          occurredAt: `2026-12-21T10:${minute}:00.000Z`,
        }),
      );
      if (i < 5 || i >= 20) {
        events.push(
          makeEvent({
            id: `skip-${minute}`,
            lexemeId,
            kind: 'skip_known',
            occurredAt: `2026-12-21T10:${minute}:10.000Z`,
          }),
        );
      }
    }

    const snapshot = computeProfileSnapshot({
      ...makeEmptyInput(),
      placementRuns: [placementRun],
      studySessions: sessions,
      reviewEvents: events,
      timezoneOffsetMinutes: 480, // UTC-8
    });

    expect(snapshot.completedBurstsCount).toBe(4);
    expect(snapshot.activeDayDates).toEqual(['2026-12-30', '2027-01-01', '2027-01-02']);
    expect(snapshot.distinctActiveDays).toBe(3);
    // Median of [120_000, 180_000, 240_000, 300_000] = 210_000
    expect(snapshot.medianBurstDurationMs).toBe(210_000);
    // 5 skipped out of first 20 distinct post-placement lexemes
    expect(snapshot.skipKnownRatioFirst20).toBe(0.25);
  });

  it('reconciles a mixed synthetic history including manual resets without corrupting prior retention', () => {
    const tiers = [
      makeTier({ id: 'tier-01', index: 1, label: 'Core', wordCount: 100 }),
      makeTier({ id: 'tier-02', index: 2, label: 'Academic', wordCount: 100 }),
    ];
    const lexemes = [
      makeLexeme({
        id: 'alpha__noun',
        lemma: 'alpha',
        tierId: 'tier-01',
        domains: ['general'],
        registers: ['neutral'],
        roots: ['alph'],
      }),
      makeLexeme({
        id: 'beta__adj',
        lemma: 'beta',
        tierId: 'tier-02',
        domains: ['science'],
        registers: ['academic'],
        roots: ['spec'],
      }),
      makeLexeme({
        id: 'gamma__verb',
        lemma: 'gamma',
        tierId: 'tier-02',
        domains: [],
        registers: [],
        roots: [],
      }),
    ];

    const placementRuns = [
      makePlacement({
        id: 'pl-1',
        status: 'completed',
        startedAt: '2026-12-01T10:00:00.000Z',
        completedAt: '2026-12-01T10:04:00.000Z',
        estimatedLemmaLow: 35000,
        estimatedLemmaHigh: 41000,
        estimatedPercentileLow: 72,
        estimatedPercentileHigh: 85,
      }),
    ];

    // gamma was reset manually to unseen after having a graded 14-day review event.
    const wordProgress: WordProgress[] = [
      makeProgress({ lexemeId: 'alpha__noun', tierId: 'tier-01', stage: 'known_baseline' }),
      makeProgress({
        lexemeId: 'beta__adj',
        tierId: 'tier-02',
        stage: 'mastered',
        srs: makeSrs('2026-12-28T12:00:00.000Z'),
      }),
      makeProgress({
        lexemeId: 'gamma__verb',
        tierId: 'tier-02',
        stage: 'unseen',
        srs: undefined,
      }),
    ];

    const reviewEvents: ReviewEvent[] = [
      makeEvent({
        id: 'r1',
        lexemeId: 'alpha__noun',
        kind: 'placement_know',
        placementRunId: 'pl-1',
        occurredAt: '2026-12-01T10:01:00.000Z',
      }),
      makeEvent({
        id: 'r2',
        lexemeId: 'alpha__noun',
        kind: 'placement_spot_check',
        placementRunId: 'pl-1',
        occurredAt: '2026-12-01T10:02:00.000Z',
        correct: false,
      }),
      makeEvent({
        id: 'r3',
        lexemeId: 'beta__adj',
        kind: 'recognition',
        occurredAt: '2026-12-05T12:00:00.000Z',
        correct: true,
      }),
      makeEvent({
        id: 'r4',
        lexemeId: 'beta__adj',
        kind: 'srs_review',
        occurredAt: '2026-12-20T12:00:00.000Z',
        intervalDays: 15,
        correct: true,
      }),
      makeEvent({
        id: 'r5',
        lexemeId: 'gamma__verb',
        kind: 'srs_review',
        occurredAt: '2026-12-22T12:00:00.000Z',
        intervalDays: 14,
        correct: false,
      }),
      makeEvent({
        id: 'r6',
        lexemeId: 'gamma__verb',
        kind: 'manual_reset',
        occurredAt: '2026-12-25T12:00:00.000Z',
        stageBefore: 'struggled',
        stageAfter: 'unseen',
      }),
    ];

    const { snapshot, diagnostics } = computeProfileSnapshotWithDiagnostics({
      tiers,
      lexemes,
      placementRuns,
      wordProgress,
      reviewEvents,
      studySessions: [
        makeSession({
          id: 'ss-1',
          status: 'completed',
          startedAt: '2026-12-20T11:55:00.000Z',
          completedAt: '2026-12-20T12:00:00.000Z',
          durationMs: 300_000,
        }),
      ],
      nowIso: NOW_ISO,
      timezoneOffsetMinutes: 0,
    });

    // Reset gamma counts as unseen in tier-02 (100 - 1 mastered = 99 unseen), not tracked.
    expect(snapshot.totalTrackedWords).toBe(2);
    expect(snapshot.knownBaselineCount).toBe(1);
    expect(snapshot.masteredCount).toBe(1);
    expect(snapshot.learningCount).toBe(0);
    expect(snapshot.struggledCount).toBe(0);
    expect(diagnostics.tiers[1]?.unseenCount).toBe(99);

    // Prior graded SRS review for gamma stays intact in >=7d and >=14d retention buckets!
    expect(snapshot.retentionByInterval).toEqual([
      { minIntervalDays: 7, attempts: 2, correct: 1, accuracy: 0.5 },
      { minIntervalDays: 14, attempts: 2, correct: 1, accuracy: 0.5 },
      { minIntervalDays: 30, attempts: 0, correct: 0, accuracy: 0 },
    ]);

    // alpha had placement_know followed by placement_spot_check miss -> 100% failure alert.
    expect(diagnostics.overSkipSpotCheck).toEqual({
      attempts: 1,
      failures: 1,
      failureRate: 1,
      overSkipAlert: true,
    });

    // beta is overdue (due 2026-12-28 <= 2026-12-30).
    expect(snapshot.dueReviewCount).toBe(1);
    expect(diagnostics.overdueBacklogAlert).toBe(false);

    // gamma has empty domain/register/root tags -> counted in uncategorizedCounts.
    expect(diagnostics.uncategorizedCounts).toEqual({
      domains: 1,
      registers: 1,
      roots: 1,
    });

    // Weak bands: tier-01 (0/1=0), tier-02 (2/3=0.6667)
    expect(snapshot.weakBands).toEqual([
      { key: 'tier-01', attempts: 1, correct: 0, accuracy: 0 },
      { key: 'tier-02', attempts: 3, correct: 2, accuracy: 2 / 3 },
    ]);
  });

  it('supports ReadonlyMap lexemes, fallback tiers, odd median duration, and partial first-20 skip ratio', () => {
    const lexemeMap = new Map<string, Lexeme>([
      [
        'solo__noun',
        makeLexeme({
          id: 'solo__noun',
          lemma: 'solo',
          tierId: 'tier-03',
          domains: ['music'],
          registers: ['neutral'],
          roots: ['sol'],
        }),
      ],
    ]);

    const eventsA: ReviewEvent[] = [
      makeEvent({ id: 'e1', lexemeId: 'w1__noun', kind: 'teach_view', occurredAt: '2026-12-21T10:00:00.000Z' }),
      makeEvent({ id: 'e2', lexemeId: 'w1__noun', kind: 'skip_known', occurredAt: '2026-12-21T10:00:05.000Z' }),
      makeEvent({ id: 'e3', lexemeId: 'w2__noun', kind: 'teach_view', occurredAt: '2026-12-21T10:01:00.000Z' }),
      makeEvent({ id: 'e4', lexemeId: 'w3__noun', kind: 'skip_known', occurredAt: '2026-12-21T10:02:00.000Z' }),
      makeEvent({ id: 'e5', lexemeId: 'w4__noun', kind: 'recognition', occurredAt: '2026-12-21T10:03:00.000Z', correct: true }),
      makeEvent({ id: 'e6', lexemeId: 'solo__noun', kind: 'srs_review', occurredAt: '2026-12-21T10:04:00.000Z', correct: true }),
      makeEvent({ id: 'e7', lexemeId: 'solo__noun', kind: 'skip_known', occurredAt: '2026-12-21T10:04:10.000Z' }),
      // Manual event must not count as an introduced word.
      makeEvent({ id: 'e8', lexemeId: 'manual__noun', kind: 'manual_flag_known', occurredAt: '2026-12-21T10:05:00.000Z' }),
    ];
    const eventsShuffled = [...eventsA].reverse();

    const baseInput: ComputeProfileSnapshotInput = {
      ...makeEmptyInput(),
      lexemes: lexemeMap,
      wordProgress: [
        makeProgress({ lexemeId: 'solo__noun', tierId: 'tier-03', stage: 'mastered' }),
      ],
      studySessions: [
        makeSession({ id: 's1', status: 'completed', startedAt: '2026-12-21T10:00:00.000Z', durationMs: 90_000 }),
        makeSession({ id: 's2', status: 'completed', startedAt: '2026-12-21T10:10:00.000Z', durationMs: 150_000 }),
        makeSession({ id: 's3', status: 'completed', startedAt: '2026-12-21T10:20:00.000Z', durationMs: 240_000 }),
      ],
      reviewEvents: eventsA,
    };

    const resA = computeProfileSnapshotWithDiagnostics(baseInput);
    const resB = computeProfileSnapshotWithDiagnostics({ ...baseInput, reviewEvents: eventsShuffled });

    expect(resA).toEqual(resB);
    expect(resA.diagnostics.tiers).toEqual([
      {
        tierId: 'tier-03',
        label: 'tier-03',
        status: 'active',
        totalWords: 1,
        knownBaselineCount: 0,
        learningCount: 0,
        masteredCount: 1,
        struggledCount: 0,
        unseenCount: 0,
      },
    ]);
    expect(resA.snapshot.domainAccuracy).toEqual([
      { key: 'music', attempts: 1, correct: 1, accuracy: 1 },
    ]);
    expect(resA.snapshot.medianBurstDurationMs).toBe(150_000);
    // 5 distinct introduced words (w1, w2, w3, w4, solo); 3 skipped (w1, w3, solo) => 0.6
    expect(resA.snapshot.skipKnownRatioFirst20).toBe(0.6);
  });
});
