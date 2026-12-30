// @vitest-environment node
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDistinctLocalActiveDays } from '../domain/date';
import type { PlacementRun, StudySession, WordProgress } from '../domain/types';
import { createDexieStorageAdapter, type StorageAdapter } from './index';

function makePlacementRun(overrides: Partial<PlacementRun> = {}): PlacementRun {
  return {
    id: crypto.randomUUID(),
    status: 'completed',
    startedAt: '2026-12-20T18:00:00.000Z',
    completedAt: '2026-12-20T18:04:12.000Z',
    durationMs: 252_000,
    itemCount: 28,
    estimatedLemmaLow: 41000,
    estimatedLemmaHigh: 48000,
    estimatedPercentileLow: 95,
    estimatedPercentileHigh: 99,
    startingTierId: 'tier-09',
    bandConfidences: [
      { tierId: 'tier-01', knownRatio: 1.0, sampleCount: 4, confidence: 0.98 },
      { tierId: 'tier-09', knownRatio: 0.5, sampleCount: 6, confidence: 0.72 },
    ],
    lexiconVersion: '1.0.0',
    ...overrides,
  };
}

function makeWordProgress(overrides: Partial<WordProgress> = {}): WordProgress {
  return {
    lexemeId: 'perspicacious__adj',
    stage: 'recall',
    tierId: 'tier-08',
    srs: {
      due: '2027-01-05T12:00:00.000Z',
      stability: 4.5,
      difficulty: 5.1,
      elapsedDays: 2,
      scheduledDays: 6,
      reps: 3,
      lapses: 0,
      state: 2,
      lastReview: '2026-12-30T12:00:00.000Z',
    },
    correctCount: 3,
    incorrectCount: 1,
    recognitionPassCount: 1,
    recallPassCount: 1,
    srsReviewPassCount: 1,
    skipKnownCount: 0,
    flaggedKnown: false,
    flaggedStruggled: false,
    lastReviewedAt: '2026-12-30T12:00:00.000Z',
    updatedAt: '2026-12-30T12:00:00.000Z',
    lexiconVersion: '1.0.0',
    ...overrides,
  };
}

function makeStudySession(overrides: Partial<StudySession> = {}): StudySession {
  return {
    id: crypto.randomUUID(),
    status: 'completed',
    startedAt: '2026-12-30T12:00:00.000Z',
    completedAt: '2026-12-30T12:03:00.000Z',
    durationMs: 180_000,
    dueReviewCount: 4,
    newWordCount: 6,
    completedItemCount: 10,
    correctCount: 8,
    incorrectCount: 2,
    tierId: 'tier-08',
    ...overrides,
  };
}

describe('DexieStorageAdapter (E01-REQ-11..15)', () => {
  let idbFactory: IDBFactory;
  let dbName: string;
  let adapter: StorageAdapter;
  let localStorageAccessCount: number;

  const reopen = async (): Promise<StorageAdapter> => {
    await adapter.close();
    adapter = createDexieStorageAdapter({ dbName, indexedDB: idbFactory, IDBKeyRange });
    return adapter;
  };

  beforeEach(() => {
    idbFactory = new IDBFactory();
    dbName = `vocab-builder-test-${crypto.randomUUID()}`;
    adapter = createDexieStorageAdapter({ dbName, indexedDB: idbFactory, IDBKeyRange });
    localStorageAccessCount = 0;

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        localStorageAccessCount += 1;
        throw new Error('localStorage must never be accessed (INV-1)');
      },
    });
  });

  afterEach(async () => {
    await adapter.close();
    delete (globalThis as { localStorage?: unknown }).localStorage;
    vi.restoreAllMocks();
  });

  it('persists and retrieves PlacementRun, WordProgress, StudySession, and ReviewEvent across reopened connections (E01-REQ-11, E01-REQ-14)', async () => {
    const run = makePlacementRun();
    const progress = makeWordProgress();
    const progress2 = makeWordProgress({ lexemeId: 'recondite__adj', stage: 'struggled' });
    const session = makeStudySession();

    const saveRun = await adapter.savePlacementRun(run);
    expect(saveRun).toEqual({ ok: true, value: run });

    const saveProg = await adapter.saveWordProgress(progress);
    expect(saveProg).toEqual({ ok: true, value: progress });

    const bulkSave = await adapter.bulkSaveWordProgress([progress2]);
    expect(bulkSave).toEqual({ ok: true, value: 1 });

    const saveSess = await adapter.saveStudySession(session);
    expect(saveSess).toEqual({ ok: true, value: session });

    const appendEvt = await adapter.appendReviewEvent({
      id: 'evt-fixed-1',
      lexemeId: progress.lexemeId,
      kind: 'recall',
      occurredAt: '2026-12-30T12:02:15.000Z',
      correct: true,
      rating: 3,
      responseMs: 2100,
      intervalDays: 6,
      sessionId: session.id,
      stageBefore: 'recognition',
      stageAfter: 'recall',
    });
    expect(appendEvt.ok).toBe(true);

    // Close and reopen IndexedDB using a brand-new Dexie adapter instance
    await reopen();

    expect(await adapter.getPlacementRun(run.id)).toEqual({ ok: true, value: run });
    expect(await adapter.listPlacementRuns()).toEqual({ ok: true, value: [run] });
    expect(await adapter.getWordProgress(progress.lexemeId)).toEqual({ ok: true, value: progress });
    expect(await adapter.listWordProgressByStage('struggled')).toEqual({
      ok: true,
      value: [progress2],
    });
    expect((await adapter.listWordProgress())).toEqual({
      ok: true,
      value: expect.arrayContaining([progress, progress2]),
    });
    expect(await adapter.getStudySession(session.id)).toEqual({ ok: true, value: session });
    expect(await adapter.getReviewEvent('evt-fixed-1')).toEqual(appendEvt);

    // Delete & missing lookups return ok: true with undefined
    expect(await adapter.deleteWordProgress(progress2.lexemeId)).toEqual({ ok: true, value: undefined });
    expect(await adapter.getWordProgress(progress2.lexemeId)).toEqual({
      ok: true,
      value: undefined,
    });
    expect(await adapter.deletePlacementRun(run.id)).toEqual({ ok: true, value: undefined });
    expect(await adapter.getPlacementRun(run.id)).toEqual({ ok: true, value: undefined });
    expect(await adapter.deleteStudySession(session.id)).toEqual({ ok: true, value: undefined });
    expect(await adapter.getStudySession(session.id)).toEqual({ ok: true, value: undefined });

    expect(localStorageAccessCount).toBe(0);
  });

  it('stores ReviewEvent rows append-only with UTC timestamps and filters by lexeme, session, and date range (E01-REQ-12)', async () => {
    const s1 = 'session-a';
    const s2 = 'session-b';

    const autoEvt = await adapter.appendReviewEvent({
      lexemeId: 'apocryphal__adj',
      kind: 'teach_view',
      sessionId: s1,
    });
    expect(autoEvt.ok).toBe(true);
    if (!autoEvt.ok) throw new Error('expected ok');
    expect(autoEvt.value.id.length).toBeGreaterThan(0);
    expect(autoEvt.value.occurredAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

    // Input with second-precision `Z` normalizes to `.000Z` for chronological range queries
    const e1 = await adapter.appendReviewEvent({
      id: 'evt-1',
      lexemeId: 'sesquipedalian__adj',
      kind: 'recognition',
      occurredAt: '2026-12-20T10:00:00Z',
      correct: true,
      sessionId: s1,
    });
    expect(e1.ok).toBe(true);
    if (e1.ok) expect(e1.value.occurredAt).toBe('2026-12-20T10:00:00.000Z');

    const e2Input = {
      id: 'evt-2',
      lexemeId: 'sesquipedalian__adj',
      kind: 'recall' as const,
      occurredAt: '2026-12-25T14:30:00.000Z',
      correct: false,
      sessionId: s2,
      note: 'initial',
    };
    const e2 = await adapter.appendReviewEvent(e2Input);
    expect(e2.ok).toBe(true);

    // Mutating caller input or returned value must not mutate persisted event
    e2Input.note = 'mutated-caller';
    if (e2.ok) e2.value.note = 'mutated-returned';

    const e3 = await adapter.appendReviewEvent({
      id: 'evt-3',
      lexemeId: 'lachrymose__adj',
      kind: 'srs_review',
      occurredAt: '2026-12-28T08:00:00.000Z',
      correct: true,
      intervalDays: 14,
      sessionId: s2,
    });
    expect(e3.ok).toBe(true);

    // Attempt to overwrite an existing event id must fail without mutating the prior row
    const duplicate = await adapter.appendReviewEvent({
      id: 'evt-2',
      lexemeId: 'sesquipedalian__adj',
      kind: 'manual_reset',
      occurredAt: '2026-12-29T00:00:00.000Z',
      note: 'overwrite-attempt',
    });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) {
      expect(duplicate.error.code).toBe('DUPLICATE_KEY');
      expect(duplicate.error.operation).toBe('appendReviewEvent');
    }

    await reopen();

    const loadedE2 = await adapter.getReviewEvent('evt-2');
    expect(loadedE2.ok).toBe(true);
    if (loadedE2.ok) {
      expect(loadedE2.value?.kind).toBe('recall');
      expect(loadedE2.value?.note).toBe('initial');
    }

    const byLexeme = await adapter.getReviewEventsByLexeme('sesquipedalian__adj');
    expect(byLexeme.ok).toBe(true);
    if (byLexeme.ok) expect(byLexeme.value.map((e) => e.id)).toEqual(['evt-1', 'evt-2']);

    const bySession = await adapter.getReviewEventsBySession(s2);
    expect(bySession.ok).toBe(true);
    if (bySession.ok) expect(bySession.value.map((e) => e.id)).toEqual(['evt-2', 'evt-3']);

    // Inclusive boundary match across `Z` vs `.000Z` representations
    const byRange = await adapter.getReviewEventsByDateRange({
      from: '2026-12-20T10:00:00.000Z',
      to: '2026-12-25T14:30:00Z',
    });
    expect(byRange.ok).toBe(true);
    if (byRange.ok) expect(byRange.value.map((e) => e.id)).toEqual(['evt-1', 'evt-2']);

    // Inverted valid window returns empty array
    const emptyRange = await adapter.getReviewEventsByDateRange({
      from: '2026-12-26T00:00:00.000Z',
      to: '2026-12-20T00:00:00.000Z',
    });
    expect(emptyRange).toEqual({ ok: true, value: [] });

    const allEvents = await adapter.listReviewEvents();
    expect(allEvents.ok).toBe(true);
    if (allEvents.ok) expect(allEvents.value).toHaveLength(4);

    expect(localStorageAccessCount).toBe(0);
  });

  it('returns typed error envelopes on closed DB, validation errors, and write failures without touching localStorage (E01-REQ-13, E01-REQ-14)', async () => {
    // Validation errors
    const badLexeme = await adapter.appendReviewEvent({ lexemeId: '   ', kind: 'recall' });
    expect(badLexeme.ok).toBe(false);
    if (!badLexeme.ok) expect(badLexeme.error.code).toBe('VALIDATION_ERROR');

    const badTimestamp = await adapter.appendReviewEvent({
      lexemeId: 'verisimilitude__noun',
      kind: 'recall',
      occurredAt: '2026-12-30T10:00:00+05:00',
    });
    expect(badTimestamp.ok).toBe(false);
    if (!badTimestamp.ok) expect(badTimestamp.error.code).toBe('VALIDATION_ERROR');

    const badRange = await adapter.getReviewEventsByDateRange({
      from: '2026-02-30T00:00:00.000Z',
      to: '2026-12-30T00:00:00.000Z',
    });
    expect(badRange.ok).toBe(false);
    if (!badRange.ok) expect(badRange.error.code).toBe('VALIDATION_ERROR');

    const badSrs = await adapter.saveWordProgress(
      makeWordProgress({
        srs: {
          due: 'not-a-date',
          stability: 1,
          difficulty: 1,
          elapsedDays: 0,
          scheduledDays: 1,
          reps: 1,
          lapses: 0,
          state: 1,
        },
      }),
    );
    expect(badSrs.ok).toBe(false);
    if (!badSrs.ok) expect(badSrs.error.code).toBe('VALIDATION_ERROR');

    // Simulate a rejected IndexedDB write inside Dexie (e.g. QuotaExceededError)
    const internalDb = (adapter as unknown as { db: { wordProgress: { put: () => Promise<unknown> } } }).db;
    const quotaError = new Error('Storage quota exceeded');
    quotaError.name = 'QuotaExceededError';
    vi.spyOn(internalDb.wordProgress, 'put').mockRejectedValueOnce(quotaError);

    const quotaResult = await adapter.saveWordProgress(makeWordProgress());
    expect(quotaResult.ok).toBe(false);
    if (!quotaResult.ok) {
      expect(quotaResult.error.code).toBe('QUOTA_EXCEEDED');
      expect(quotaResult.error.operation).toBe('saveWordProgress');
    }

    // Save second-precision UTC timestamps and confirm consistent `.000Z` normalization across stores
    const secondPrecisionRun = await adapter.savePlacementRun(
      makePlacementRun({
        id: 'run-sec-precision',
        startedAt: '2026-12-21T08:00:00Z',
        completedAt: '2026-12-21T08:03:00Z',
      }),
    );
    expect(secondPrecisionRun.ok).toBe(true);
    if (secondPrecisionRun.ok) {
      expect(secondPrecisionRun.value.startedAt).toBe('2026-12-21T08:00:00.000Z');
      expect(secondPrecisionRun.value.completedAt).toBe('2026-12-21T08:03:00.000Z');
    }

    const secondPrecisionProg = await adapter.saveWordProgress(
      makeWordProgress({
        lexemeId: 'sagacious__adj',
        updatedAt: '2026-12-21T09:00:00Z',
        lastReviewedAt: '2026-12-21T09:00:00Z',
        srs: {
          due: '2026-12-28T09:00:00Z',
          stability: 2,
          difficulty: 5,
          elapsedDays: 1,
          scheduledDays: 7,
          reps: 2,
          lapses: 0,
          state: 2,
          lastReview: '2026-12-21T09:00:00Z',
        },
      }),
    );
    expect(secondPrecisionProg.ok).toBe(true);
    if (secondPrecisionProg.ok) {
      expect(secondPrecisionProg.value.updatedAt).toBe('2026-12-21T09:00:00.000Z');
      expect(secondPrecisionProg.value.srs?.due).toBe('2026-12-28T09:00:00.000Z');
    }

    const secondPrecisionSession = await adapter.saveStudySession(
      makeStudySession({
        id: 'sess-sec-precision',
        startedAt: '2026-12-21T10:00:00Z',
        completedAt: '2026-12-21T10:03:00Z',
      }),
    );
    expect(secondPrecisionSession.ok).toBe(true);
    if (secondPrecisionSession.ok) {
      expect(secondPrecisionSession.value.startedAt).toBe('2026-12-21T10:00:00.000Z');
      expect(secondPrecisionSession.value.completedAt).toBe('2026-12-21T10:03:00.000Z');
    }

    // Closed database returns DATABASE_CLOSED without throwing unhandled rejection
    await adapter.close();
    const closedWrite = await adapter.saveStudySession(makeStudySession());
    expect(closedWrite.ok).toBe(false);
    if (!closedWrite.ok) expect(closedWrite.error.code).toBe('DATABASE_CLOSED');

    const closedRead = await adapter.listReviewEvents();
    expect(closedRead.ok).toBe(false);
    if (!closedRead.ok) expect(closedRead.error.code).toBe('DATABASE_CLOSED');

    expect(localStorageAccessCount).toBe(0);
  });

  it('returns only completed StudySession records with intact UTC timestamps for OKR-5 local-day rollups (E01-REQ-15)', async () => {
    const active = makeStudySession({
      id: 'sess-active',
      status: 'active',
      startedAt: '2026-12-29T09:00:00.000Z',
      completedAt: undefined,
    });
    const abandoned = makeStudySession({
      id: 'sess-abandoned',
      status: 'abandoned',
      startedAt: '2026-12-29T18:00:00.000Z',
      completedAt: '2026-12-29T18:01:00.000Z',
    });
    const completed1 = makeStudySession({
      id: 'sess-completed-1',
      status: 'completed',
      startedAt: '2026-12-30T15:00:00.000Z',
      completedAt: '2026-12-30T15:03:10.000Z',
    });
    const completed2 = makeStudySession({
      id: 'sess-completed-2',
      status: 'completed',
      startedAt: '2026-12-31T02:15:00.000Z',
      completedAt: '2026-12-31T02:18:00.000Z',
    });
    const completed3 = makeStudySession({
      id: 'sess-completed-3',
      status: 'completed',
      startedAt: '2027-01-02T07:50:00.000Z',
      completedAt: '2027-01-02T07:53:00.000Z',
    });

    for (const session of [completed3, active, completed1, abandoned, completed2]) {
      const saved = await adapter.saveStudySession(session);
      expect(saved.ok).toBe(true);
    }

    await reopen();

    const completedResult = await adapter.listCompletedStudySessions();
    expect(completedResult.ok).toBe(true);
    if (!completedResult.ok) throw new Error('expected ok');

    expect(completedResult.value.map((s) => s.id)).toEqual([
      'sess-completed-1',
      'sess-completed-2',
      'sess-completed-3',
    ]);
    expect(completedResult.value.every((s) => s.status === 'completed')).toBe(true);
    expect(completedResult.value[1]?.completedAt).toBe('2026-12-31T02:18:00.000Z');

    // Feed directly into OKR-5 local calendar-day rollup helper
    expect(getDistinctLocalActiveDays(completedResult.value, 0)).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-02',
    ]);
    // UTC-8 shifts `2026-12-31T02:18Z` to `2026-12-30` and `2027-01-02T07:53Z` to `2027-01-01`
    expect(getDistinctLocalActiveDays(completedResult.value, 480)).toEqual([
      '2026-12-30',
      '2027-01-01',
    ]);
  });
});
