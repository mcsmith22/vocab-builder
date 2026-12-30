// @vitest-environment node
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BackupBundle,
  PlacementRun,
  ReviewEvent,
  StudySession,
  WordProgress,
} from '../domain/types';
import {
  BACKUP_SCHEMA_VERSION,
  createDexieStorageAdapter,
  parseBackupBundle,
  serializeBackupBundle,
  type StorageAdapter,
} from './index';

function makeSyntheticSeed(): {
  placementRuns: PlacementRun[];
  wordProgress: WordProgress[];
  studySessions: StudySession[];
  reviewEvents: ReviewEvent[];
} {
  const run1: PlacementRun = {
    id: '11111111-1111-4111-8111-111111111111',
    status: 'completed',
    startedAt: '2026-12-20T18:00:00.000Z',
    completedAt: '2026-12-20T18:04:12.000Z',
    durationMs: 252_000,
    itemCount: 30,
    estimatedLemmaLow: 41000,
    estimatedLemmaHigh: 48000,
    estimatedPercentileLow: 95,
    estimatedPercentileHigh: 99,
    startingTierId: 'tier-09',
    bandConfidences: [
      { tierId: 'tier-01', knownRatio: 1, sampleCount: 4, confidence: 0.98 },
      { tierId: 'tier-09', knownRatio: 0.5, sampleCount: 6, confidence: 0.72 },
    ],
    lexiconVersion: '1.0.0',
  };

  const run2: PlacementRun = {
    id: '22222222-2222-4222-8222-222222222222',
    status: 'abandoned',
    startedAt: '2026-12-21T09:00:00.000Z',
    itemCount: 5,
    bandConfidences: [],
  };

  const wp1: WordProgress = {
    lexemeId: 'perspicacious__adj',
    stage: 'mastered',
    tierId: 'tier-08',
    srs: {
      due: '2027-01-14T12:00:00.000Z',
      stability: 14.25,
      difficulty: 4.8,
      elapsedDays: 7,
      scheduledDays: 15,
      reps: 5,
      lapses: 1,
      state: 2,
      lastReview: '2026-12-30T12:00:00.000Z',
      learningSteps: 0,
    },
    correctCount: 5,
    incorrectCount: 1,
    recognitionPassCount: 1,
    recallPassCount: 2,
    srsReviewPassCount: 2,
    skipKnownCount: 0,
    flaggedKnown: false,
    flaggedStruggled: false,
    lastReviewedAt: '2026-12-30T12:00:00.000Z',
    updatedAt: '2026-12-30T12:00:00.000Z',
    lexiconVersion: '1.0.0',
  };

  const wp2: WordProgress = {
    lexemeId: 'recondite__adj',
    stage: 'struggled',
    tierId: 'tier-10',
    correctCount: 1,
    incorrectCount: 3,
    recognitionPassCount: 1,
    recallPassCount: 0,
    srsReviewPassCount: 0,
    skipKnownCount: 0,
    flaggedKnown: false,
    flaggedStruggled: true,
    updatedAt: '2026-12-29T16:45:10.500Z',
  };

  const session1: StudySession = {
    id: '33333333-3333-4333-8333-333333333333',
    status: 'completed',
    startedAt: '2026-12-29T16:30:00.000Z',
    completedAt: '2026-12-29T16:33:20.000Z',
    durationMs: 200_000,
    dueReviewCount: 3,
    newWordCount: 7,
    completedItemCount: 10,
    correctCount: 8,
    incorrectCount: 2,
    tierId: 'tier-08',
  };

  const session2: StudySession = {
    id: '44444444-4444-4444-8444-444444444444',
    status: 'active',
    startedAt: '2026-12-30T11:55:00.000Z',
    dueReviewCount: 2,
    newWordCount: 4,
    completedItemCount: 1,
    correctCount: 1,
    incorrectCount: 0,
  };

  const event1: ReviewEvent = {
    id: '55555555-5555-4555-8555-555555555555',
    lexemeId: wp1.lexemeId,
    kind: 'placement_spot_check',
    occurredAt: '2026-12-20T18:02:10.000Z',
    correct: true,
    responseMs: 1450,
    placementRunId: run1.id,
    stageBefore: 'unseen',
    stageAfter: 'known_baseline',
  };

  const event2: ReviewEvent = {
    id: '66666666-6666-4666-8666-666666666666',
    lexemeId: wp1.lexemeId,
    kind: 'srs_review',
    occurredAt: '2026-12-30T12:00:00.000Z',
    correct: true,
    rating: 3,
    responseMs: 2100,
    intervalDays: 15,
    sessionId: session1.id,
    stageBefore: 'recall',
    stageAfter: 'mastered',
    note: 'Confident recall',
  };

  const event3: ReviewEvent = {
    id: '77777777-7777-4777-8777-777777777777',
    lexemeId: wp2.lexemeId,
    kind: 'manual_flag_struggled',
    occurredAt: '2026-12-29T16:45:10.500Z',
    sessionId: session1.id,
    stageBefore: 'recognition',
    stageAfter: 'struggled',
  };

  return {
    placementRuns: [run1, run2],
    wordProgress: [wp1, wp2],
    studySessions: [session1, session2],
    reviewEvents: [event1, event2, event3],
  };
}

async function seedAdapter(
  adapter: StorageAdapter,
  seed: ReturnType<typeof makeSyntheticSeed>,
): Promise<void> {
  for (const run of seed.placementRuns) {
    const res = await adapter.savePlacementRun(run);
    expect(res.ok).toBe(true);
  }
  const wpRes = await adapter.bulkSaveWordProgress(seed.wordProgress);
  expect(wpRes.ok).toBe(true);
  for (const session of seed.studySessions) {
    const res = await adapter.saveStudySession(session);
    expect(res.ok).toBe(true);
  }
  for (const event of seed.reviewEvents) {
    const res = await adapter.appendReviewEvent(event);
    expect(res.ok).toBe(true);
  }
}

async function snapshotAdapter(adapter: StorageAdapter) {
  const exported = await adapter.exportBackup();
  expect(exported.ok).toBe(true);
  if (!exported.ok) throw new Error('expected ok export');
  return {
    placementRuns: exported.value.placementRuns,
    wordProgress: exported.value.wordProgress,
    studySessions: exported.value.studySessions,
    reviewEvents: exported.value.reviewEvents,
  };
}

describe('BackupBundle validation, export, and atomic import (E01-REQ-16..20, INV-6)', () => {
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
    dbName = `vocab-builder-backup-test-${crypto.randomUUID()}`;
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

  it('exports versioned JSON and round-trips synthetic records field-for-field after DB clear (E01-REQ-16, E01-REQ-20)', async () => {
    const seed = makeSyntheticSeed();
    await seedAdapter(adapter, seed);

    const exportResult = await adapter.exportBackup();
    expect(exportResult.ok).toBe(true);
    if (!exportResult.ok) throw new Error('expected ok export');

    const bundle = exportResult.value;
    expect(bundle.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(bundle.exportedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(bundle.placementRuns).toHaveLength(2);
    expect(bundle.wordProgress).toHaveLength(2);
    expect(bundle.studySessions).toHaveLength(2);
    expect(bundle.reviewEvents).toHaveLength(3);

    const json = serializeBackupBundle(bundle);
    const parsed = JSON.parse(json) as BackupBundle;
    expect(parsed.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);

    // Clear database completely by opening a brand-new empty IndexedDB factory
    await adapter.close();
    idbFactory = new IDBFactory();
    dbName = `vocab-builder-backup-restored-${crypto.randomUUID()}`;
    adapter = createDexieStorageAdapter({ dbName, indexedDB: idbFactory, IDBKeyRange });

    const emptyCheck = await snapshotAdapter(adapter);
    expect(emptyCheck).toEqual({
      placementRuns: [],
      wordProgress: [],
      studySessions: [],
      reviewEvents: [],
    });

    const importResult = await adapter.importBackup(json);
    expect(importResult).toEqual({
      ok: true,
      value: {
        schemaVersion: BACKUP_SCHEMA_VERSION,
        exportedAt: bundle.exportedAt,
        placementRunCount: 2,
        wordProgressCount: 2,
        studySessionCount: 2,
        reviewEventCount: 3,
      },
    });

    await reopen();

    const restored = await snapshotAdapter(adapter);
    expect(restored.placementRuns).toEqual(bundle.placementRuns);
    expect(restored.wordProgress).toEqual(bundle.wordProgress);
    expect(restored.studySessions).toEqual(bundle.studySessions);
    expect(restored.reviewEvents).toEqual(bundle.reviewEvents);
    expect(localStorageAccessCount).toBe(0);
  });

  it('replaces existing records atomically and normalizes second-precision UTC timestamps (E01-REQ-17)', async () => {
    await seedAdapter(adapter, makeSyntheticSeed());

    const replacement: BackupBundle = {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: '2026-12-30T20:00:00Z',
      placementRuns: [
        {
          id: 'run-new',
          status: 'in_progress',
          startedAt: '2026-12-30T19:50:00Z',
          itemCount: 2,
          bandConfidences: [{ tierId: 'tier-02', knownRatio: 0.5, sampleCount: 2, confidence: 0.4 }],
        },
      ],
      wordProgress: [
        {
          lexemeId: 'ameliorate__verb',
          stage: 'introducing',
          tierId: 'tier-06',
          correctCount: 0,
          incorrectCount: 0,
          recognitionPassCount: 0,
          recallPassCount: 0,
          srsReviewPassCount: 0,
          skipKnownCount: 0,
          flaggedKnown: false,
          flaggedStruggled: false,
          updatedAt: '2026-12-30T19:55:00Z',
        },
      ],
      studySessions: [],
      reviewEvents: [],
    };

    const res = await adapter.importBackup(JSON.stringify(replacement));
    expect(res).toEqual({
      ok: true,
      value: {
        schemaVersion: BACKUP_SCHEMA_VERSION,
        exportedAt: '2026-12-30T20:00:00.000Z',
        placementRunCount: 1,
        wordProgressCount: 1,
        studySessionCount: 0,
        reviewEventCount: 0,
      },
    });

    await reopen();
    const after = await snapshotAdapter(adapter);
    expect(after.placementRuns).toEqual([
      {
        ...replacement.placementRuns[0],
        startedAt: '2026-12-30T19:50:00.000Z',
      },
    ]);
    expect(after.wordProgress).toEqual([
      {
        ...replacement.wordProgress[0],
        updatedAt: '2026-12-30T19:55:00.000Z',
      },
    ]);
    expect(after.studySessions).toEqual([]);
    expect(after.reviewEvents).toEqual([]);
  });

  it('rejects malformed, wrong-version, and invalid payloads without modifying existing IndexedDB data (E01-REQ-18, INV-6)', async () => {
    const seed = makeSyntheticSeed();
    await seedAdapter(adapter, seed);
    const before = await snapshotAdapter(adapter);

    const baseValid: BackupBundle = {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: '2026-12-30T12:00:00.000Z',
      placementRuns: seed.placementRuns,
      wordProgress: seed.wordProgress,
      studySessions: seed.studySessions,
      reviewEvents: seed.reviewEvents,
    };

    const invalidCases: Array<{ name: string; payload: string; messageMatch: RegExp }> = [
      {
        name: 'truncated JSON',
        payload: '{"schemaVersion": 1, "exportedAt": "2026-12-30T12:00:00.000Z"',
        messageMatch: /Malformed JSON/i,
      },
      {
        name: 'top-level array',
        payload: JSON.stringify([baseValid]),
        messageMatch: /JSON object/i,
      },
      {
        name: 'missing schemaVersion',
        payload: JSON.stringify({ ...baseValid, schemaVersion: undefined }),
        messageMatch: /schemaVersion/i,
      },
      {
        name: 'string schemaVersion',
        payload: JSON.stringify({ ...baseValid, schemaVersion: '1' }),
        messageMatch: /schemaVersion/i,
      },
      {
        name: 'unsupported schemaVersion',
        payload: JSON.stringify({ ...baseValid, schemaVersion: 2 }),
        messageMatch: /Unsupported backup schemaVersion 2/i,
      },
      {
        name: 'missing reviewEvents array',
        payload: JSON.stringify({
          schemaVersion: 1,
          exportedAt: baseValid.exportedAt,
          placementRuns: [],
          wordProgress: [],
          studySessions: [],
        }),
        messageMatch: /reviewEvents/i,
      },
      {
        name: 'unexpected extra top-level property',
        payload: JSON.stringify({ ...baseValid, extraUnexpectedField: true }),
        messageMatch: /Invalid backup bundle/i,
      },
      {
        name: 'non-UTC offset timestamp in exportedAt',
        payload: JSON.stringify({ ...baseValid, exportedAt: '2026-12-30T12:00:00+00:00' }),
        messageMatch: /UTC ISO-8601/i,
      },
      {
        name: 'impossible calendar date timestamp',
        payload: JSON.stringify({ ...baseValid, exportedAt: '2026-02-30T00:00:00.000Z' }),
        messageMatch: /UTC ISO-8601/i,
      },
      {
        name: 'malformed ReviewEvent kind',
        payload: JSON.stringify({
          ...baseValid,
          reviewEvents: [{ ...seed.reviewEvents[0], kind: 'not_a_real_kind' }],
        }),
        messageMatch: /reviewEvents\.0\.kind/i,
      },
      {
        name: 'out-of-range ReviewEvent rating',
        payload: JSON.stringify({
          ...baseValid,
          reviewEvents: [{ ...seed.reviewEvents[1], rating: 5 }],
        }),
        messageMatch: /reviewEvents\.0\.rating/i,
      },
      {
        name: 'invalid WordProgress stage',
        payload: JSON.stringify({
          ...baseValid,
          wordProgress: [{ ...seed.wordProgress[0], stage: 'fluent' }],
        }),
        messageMatch: /wordProgress\.0\.stage/i,
      },
      {
        name: 'invalid PlacementRun knownRatio > 1',
        payload: JSON.stringify({
          ...baseValid,
          placementRuns: [
            {
              ...seed.placementRuns[0],
              bandConfidences: [
                { tierId: 'tier-01', knownRatio: 1.2, sampleCount: 4, confidence: 0.9 },
              ],
            },
          ],
        }),
        messageMatch: /knownRatio/i,
      },
      {
        name: 'duplicate reviewEvents id',
        payload: JSON.stringify({
          ...baseValid,
          reviewEvents: [seed.reviewEvents[0], seed.reviewEvents[0]],
        }),
        messageMatch: /Duplicate reviewEvents id/i,
      },
      {
        name: 'duplicate wordProgress lexemeId',
        payload: JSON.stringify({
          ...baseValid,
          wordProgress: [seed.wordProgress[0], seed.wordProgress[0]],
        }),
        messageMatch: /Duplicate wordProgress lexemeId/i,
      },
    ];

    for (const testCase of invalidCases) {
      const result = await adapter.importBackup(testCase.payload);
      expect(result.ok, `expected "${testCase.name}" to fail`).toBe(false);
      if (!result.ok) {
        expect(result.error.code, testCase.name).toBe('VALIDATION_ERROR');
        expect(result.error.operation, testCase.name).toBe('importBackup');
        expect(result.error.message, testCase.name).toMatch(testCase.messageMatch);
      }
    }

    await reopen();
    const after = await snapshotAdapter(adapter);
    expect(after).toEqual(before);
    expect(localStorageAccessCount).toBe(0);
  });

  it('rolls back the entire single rw transaction on mid-transaction write failure (INV-6)', async () => {
    const initial = makeSyntheticSeed();
    await seedAdapter(adapter, initial);
    const before = await snapshotAdapter(adapter);

    const replacement: BackupBundle = {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: '2026-12-31T00:00:00.000Z',
      placementRuns: [
        {
          id: 'replacement-run-only',
          status: 'completed',
          startedAt: '2026-12-31T00:00:00.000Z',
          itemCount: 1,
          bandConfidences: [],
        },
      ],
      wordProgress: [
        {
          lexemeId: 'replacement__noun',
          stage: 'introducing',
          tierId: 'tier-01',
          correctCount: 0,
          incorrectCount: 0,
          recognitionPassCount: 0,
          recallPassCount: 0,
          srsReviewPassCount: 0,
          skipKnownCount: 0,
          flaggedKnown: false,
          flaggedStruggled: false,
          updatedAt: '2026-12-31T00:00:00.000Z',
        },
      ],
      studySessions: [
        {
          id: 'replacement-session-only',
          status: 'completed',
          startedAt: '2026-12-31T00:00:00.000Z',
          completedAt: '2026-12-31T00:01:00.000Z',
          dueReviewCount: 0,
          newWordCount: 1,
          completedItemCount: 1,
          correctCount: 1,
          incorrectCount: 0,
        },
      ],
      reviewEvents: [
        {
          id: 'replacement-event-only',
          lexemeId: 'replacement__noun',
          kind: 'teach_view',
          occurredAt: '2026-12-31T00:00:30.000Z',
        },
      ],
    };

    const internalDb = (
      adapter as unknown as {
        db: { reviewEvents: { bulkAdd: (items: ReviewEvent[]) => Promise<unknown> } };
      }
    ).db;

    // Fail on the final table write after all 4 tables were cleared and the first 3 were written
    const simulatedError = new Error('Simulated mid-transaction quota failure');
    simulatedError.name = 'QuotaExceededError';
    vi.spyOn(internalDb.reviewEvents, 'bulkAdd').mockRejectedValueOnce(simulatedError);

    const importResult = await adapter.importBackup(JSON.stringify(replacement));
    expect(importResult.ok).toBe(false);
    if (!importResult.ok) {
      expect(importResult.error.code).toBe('QUOTA_EXCEEDED');
      expect(importResult.error.operation).toBe('importBackup');
    }

    // Reopen to confirm the transaction aborted and rolled back cleanly on disk
    await reopen();
    const after = await snapshotAdapter(adapter);
    expect(after).toEqual(before);
    expect(localStorageAccessCount).toBe(0);
  });

  it('returns DATABASE_CLOSED when exporting or importing on a closed adapter', async () => {
    const validJson = serializeBackupBundle({
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: '2026-12-30T12:00:00.000Z',
      placementRuns: [],
      wordProgress: [],
      studySessions: [],
      reviewEvents: [],
    });
    expect(parseBackupBundle(validJson).ok).toBe(true);

    await adapter.close();

    const exportRes = await adapter.exportBackup();
    expect(exportRes.ok).toBe(false);
    if (!exportRes.ok) expect(exportRes.error.code).toBe('DATABASE_CLOSED');

    const importRes = await adapter.importBackup(validJson);
    expect(importRes.ok).toBe(false);
    if (!importRes.ok) expect(importRes.error.code).toBe('DATABASE_CLOSED');
  });
});
