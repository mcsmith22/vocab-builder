import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App.tsx';
import type { WordProgress } from '../../domain/types.ts';
import {
  createLexiconLoader,
  type LexiconLoader,
  type PlacementProbe as WirePlacementProbe,
  type PlacementProbes,
} from '../../lexicon/index.ts';
import {
  createDexieStorageAdapter,
  type ReviewEventInput,
  type StorageAdapter,
} from '../../storage/index.ts';
import {
  adaptPlacementProbes,
  computeCalibrationDelta,
  filterSafeBaselineSeeds,
  findLatestCompletedRun,
  findLatestInProgressRun,
  formatDurationMs,
  formatProbeLoadError,
  formatSignedPercent,
} from './adapter.ts';
import type { PlacementRun } from '../../domain/types.ts';

function buildWireProbePool(tiers = 12, perTier = 4): PlacementProbes {
  const probes: WirePlacementProbe[] = [];
  const probesPerTier: Record<string, number> = {};
  const posList: WirePlacementProbe['pos'][] = ['noun', 'verb', 'adj', 'adv', 'intj', 'part'];

  for (let tier = 1; tier <= tiers; tier += 1) {
    probesPerTier[String(tier)] = perTier;
    for (let i = 0; i < perTier; i += 1) {
      const rank = (tier - 1) * 500 + (i + 1) * 100;
      const pos = posList[(tier + i) % posList.length]!;
      const lemma = `t${tier}word${i + 1}`;
      probes.push({
        lexemeId: `${lemma}__${pos}`,
        lemma,
        pos,
        tier,
        rank,
        zipf: Number((6.2 - tier * 0.28 - i * 0.03).toFixed(2)),
        definition: `Distinct meaning for tier ${tier} probe ${i + 1} (${pos})`,
        shardUrl: `shards/tier-${String(tier).padStart(2, '0')}.json`,
      });
    }
  }

  return {
    schemaVersion: '1.0.0',
    lexiconVersion: 'test-lex-2026-12',
    totalProbes: probes.length,
    probesPerTier,
    probes,
  };
}

function createMockLexicon(payload: PlacementProbes) {
  const loadPlacementProbes = vi.fn(async () => ({ ok: true as const, value: payload }));
  const loadShard = vi.fn(async () => ({
    ok: false as const,
    error: {
      code: 'SHARD_NOT_FOUND' as const,
      url: '/vocab-builder/lexicon/shards/tier-01.json',
      message: 'Should not load shards during placement',
    },
  }));
  const loadManifest = vi.fn(async () => ({
    ok: false as const,
    error: {
      code: 'HTTP_ERROR' as const,
      url: '/vocab-builder/lexicon/manifest.json',
      message: 'Manifest optional',
      status: 404,
    },
  }));

  const loader = {
    loadPlacementProbes,
    loadShard,
    loadManifest,
    clearCache: vi.fn(),
  } as unknown as LexiconLoader;

  return { loader, loadPlacementProbes, loadShard, loadManifest };
}

function makeDefinitionLookup(payload: PlacementProbes): Map<string, string> {
  return new Map(payload.probes.map((probe) => [probe.lemma, probe.definition]));
}

function createTestAdapter(): StorageAdapter {
  return createDexieStorageAdapter({
    dbName: `vocab-builder-placement-test-${crypto.randomUUID()}`,
    indexedDB: new IDBFactory(),
    IDBKeyRange,
  });
}

async function driveKeyboardQuiz(
  payload: PlacementProbes,
  options: {
    readonly knowBelowTier?: number;
    readonly missSpotChecks?: boolean;
    readonly advanceKey?: 'Enter' | ' ';
  } = {},
) {
  const { knowBelowTier = 8, missSpotChecks = false, advanceKey = 'Enter' } = options;
  const defByLemma = makeDefinitionLookup(payload);
  let sawSpotCheck = false;
  let lastProgressText = '';

  for (let answered = 0; answered < 50; answered += 1) {
    const screenKind = await waitFor(() => {
      if (screen.queryByRole('heading', { level: 2, name: 'Placement Results' })) {
        return 'results' as const;
      }
      const progress = screen.queryByTestId('placement-progress');
      if (progress && progress.textContent !== lastProgressText) {
        const heading = screen.queryByRole('heading', { level: 2 });
        const buttons = screen.queryAllByRole('button');
        const choiceEnabled = buttons.some(
          (btn) => btn.classList.contains('placement-choice-button') && !btn.hasAttribute('disabled'),
        );
        if (heading && heading === document.activeElement && choiceEnabled) {
          return 'question' as const;
        }
      }
      throw new Error(`Waiting for item after "${lastProgressText}"`);
    });

    if (screenKind === 'results') {
      return { sawSpotCheck };
    }

    lastProgressText = screen.getByTestId('placement-progress').textContent ?? '';

    const spotCheckGroup = screen.queryByRole('group', { name: 'Definition choices' });
    if (spotCheckGroup) {
      sawSpotCheck = true;
      const buttons = within(spotCheckGroup).getAllByRole('button');
      expect(buttons).toHaveLength(4);
      const uniqueDefs = new Set(buttons.map((btn) => btn.textContent?.replace(/^[1-4]/, '').trim()));
      expect(uniqueDefs.size).toBe(4);

      const word = screen.getByRole('heading', { level: 2 }).textContent?.trim() ?? '';
      const correctDef = defByLemma.get(word);
      expect(correctDef).toBeTruthy();

      const targetIndex = buttons.findIndex((btn) => {
        const text = btn.textContent?.trim() ?? '';
        const matches = text.includes(correctDef!);
        return missSpotChecks ? !matches : matches;
      });
      expect(targetIndex).toBeGreaterThanOrEqual(0);

      fireEvent.keyDown(document.body, { key: String(targetIndex + 1) });

      await waitFor(() => {
        expect(screen.getByRole('status')).toHaveTextContent(
          missSpotChecks ? /Not quite/i : /Correct/i,
        );
        expect(screen.getByRole('heading', { level: 2 })).toHaveFocus();
      });
      expect(screen.getByRole('status')).toHaveTextContent(correctDef!);

      fireEvent.keyDown(document.body, { key: advanceKey });
    } else {
      const word = screen.getByRole('heading', { level: 2 }).textContent?.trim() ?? '';
      const tierMatch = /^t(\d+)word/.exec(word);
      const tier = Number.parseInt(tierMatch?.[1] ?? '1', 10);
      const key = tier < knowBelowTier ? '1' : tier === knowBelowTier ? '2' : '3';
      fireEvent.keyDown(document.body, { key });
    }
  }

  throw new Error('Placement quiz did not reach results within 50 answered items');
}

describe('placement adapter helpers', () => {
  it('adapts wire probes including intj/part POS tags and tier IDs', () => {
    const payload: PlacementProbes = {
      schemaVersion: '1.0.0',
      lexiconVersion: 'v1',
      totalProbes: 2,
      probesPerTier: { '1': 1, '12': 1 },
      probes: [
        {
          lexemeId: 'alas__intj',
          lemma: 'alas',
          pos: 'intj',
          tier: 1,
          rank: 1200,
          zipf: 4.5,
          definition: 'An expression of grief.',
          shardUrl: 'shards/tier-01.json',
        },
        {
          lexemeId: 'to__part',
          lemma: 'to',
          pos: 'part',
          tier: 12,
          rank: 20000,
          zipf: 2.1,
          definition: 'Infinitive marker.',
          shardUrl: 'shards/tier-12.json',
        },
      ],
    };

    const adapted = adaptPlacementProbes(payload);
    expect(adapted.lexiconVersion).toBe('v1');
    expect(adapted.tierCount).toBe(2);
    expect(adapted.probes[0]).toMatchObject({
      tierId: 'tier-01',
      tierIndex: 1,
      pos: 'interj',
      frequencyRank: 1200,
    });
    expect(adapted.probes[1]).toMatchObject({
      tierId: 'tier-12',
      tierIndex: 12,
      pos: 'other',
      frequencyRank: 20000,
    });
  });

  it('filters out non-baseline existing progress while allowing unseen/baseline updates', () => {
    const makeSeed = (lexemeId: string): WordProgress => ({
      lexemeId,
      stage: 'known_baseline',
      tierId: 'tier-01',
      correctCount: 0,
      incorrectCount: 0,
      recognitionPassCount: 0,
      recallPassCount: 0,
      srsReviewPassCount: 0,
      skipKnownCount: 0,
      flaggedKnown: false,
      flaggedStruggled: false,
      updatedAt: '2026-12-30T00:00:00.000Z',
    });

    const existing: WordProgress[] = [
      { ...makeSeed('a__noun'), stage: 'recall' },
      { ...makeSeed('b__verb'), stage: 'mastered' },
      { ...makeSeed('c__adj'), stage: 'unseen' },
      { ...makeSeed('d__adv'), stage: 'known_baseline' },
    ];

    const safe = filterSafeBaselineSeeds(
      [makeSeed('a__noun'), makeSeed('b__verb'), makeSeed('c__adj'), makeSeed('d__adv'), makeSeed('e__noun')],
      existing,
    );

    expect(safe.map((s) => s.lexemeId)).toEqual(['c__adj', 'd__adv', 'e__noun']);
  });

  it('formats durations cleanly', () => {
    expect(formatDurationMs(0)).toBe('0s');
    expect(formatDurationMs(42_400)).toBe('42s');
    expect(formatDurationMs(125_000)).toBe('2m 05s');
  });

  it('computes repeat-calibration midpoint deltas and formats signed percentages', () => {
    const prior: PlacementRun = {
      id: 'prior-1',
      status: 'completed',
      startedAt: '2026-12-20T00:00:00.000Z',
      completedAt: '2026-12-20T00:03:00.000Z',
      durationMs: 180_000,
      itemCount: 16,
      estimatedLemmaLow: 36_000,
      estimatedLemmaHigh: 44_000,
      estimatedPercentileLow: 42,
      estimatedPercentileHigh: 58,
      startingTierId: 'tier-07',
      bandConfidences: [],
    };

    const within = computeCalibrationDelta(
      { estimatedLemmaLow: 40_000, estimatedLemmaHigh: 48_000 },
      prior,
    );
    expect(within).toMatchObject({
      priorRunId: 'prior-1',
      priorMidpoint: 40_000,
      currentMidpoint: 44_000,
      deltaLemmas: 4_000,
      deltaPercent: 10,
      withinTolerance: true,
    });
    expect(formatSignedPercent(within!.deltaPercent)).toBe('+10.0%');

    const outside = computeCalibrationDelta(
      { estimatedLemmaLow: 30_000, estimatedLemmaHigh: 40_000 },
      prior,
    );
    expect(outside?.withinTolerance).toBe(false);
    expect(formatSignedPercent(outside!.deltaPercent)).toBe('-12.5%');
    expect(formatSignedPercent(-0.01)).toBe('0.0%');
    expect(computeCalibrationDelta({ estimatedLemmaLow: 30_000, estimatedLemmaHigh: 40_000 }, null)).toBeNull();
  });

  it('selects latest in-progress and completed runs by timestamp', () => {
    const runs: PlacementRun[] = [
      {
        id: 'old-ip',
        status: 'in_progress',
        startedAt: '2026-12-20T00:00:00.000Z',
        itemCount: 2,
        bandConfidences: [],
      },
      {
        id: 'new-ip',
        status: 'in_progress',
        startedAt: '2026-12-25T00:00:00.000Z',
        itemCount: 5,
        bandConfidences: [],
      },
      {
        id: 'old-done',
        status: 'completed',
        startedAt: '2026-12-19T00:00:00.000Z',
        completedAt: '2026-12-19T00:04:00.000Z',
        itemCount: 16,
        estimatedLemmaLow: 30_000,
        estimatedLemmaHigh: 38_000,
        bandConfidences: [],
      },
      {
        id: 'new-done',
        status: 'completed',
        startedAt: '2026-12-22T00:00:00.000Z',
        completedAt: '2026-12-22T00:04:00.000Z',
        itemCount: 15,
        estimatedLemmaLow: 34_000,
        estimatedLemmaHigh: 42_000,
        bandConfidences: [],
      },
    ];

    expect(findLatestInProgressRun(runs)?.id).toBe('new-ip');
    expect(findLatestCompletedRun(runs)?.id).toBe('new-done');
    expect(findLatestCompletedRun(runs, 'new-done')?.id).toBe('old-done');
  });

  it('formats distinct fallback messages for probe load errors', () => {
    expect(
      formatProbeLoadError({
        code: 'HTTP_ERROR',
        url: '/vocab-builder/lexicon/placement-probes.json',
        message: 'Not Found',
        status: 404,
      }),
    ).toMatch(/404/);
    expect(
      formatProbeLoadError({
        code: 'NETWORK_ERROR',
        url: '/vocab-builder/lexicon/placement-probes.json',
        message: 'Failed to fetch',
      }),
    ).toMatch(/Network error/i);
    expect(
      formatProbeLoadError({
        code: 'PARSE_ERROR',
        url: '/vocab-builder/lexicon/placement-probes.json',
        message: 'Unexpected token',
      }),
    ).toMatch(/valid JSON/i);
    expect(
      formatProbeLoadError({
        code: 'SCHEMA_ERROR',
        url: '/vocab-builder/lexicon/placement-probes.json',
        message: 'Expected array',
      }),
    ).toMatch(/validation/i);
  });
});

describe('PlacementView in #/place (E03-REQ-11..E03-REQ-17)', () => {
  let adapter: StorageAdapter;

  beforeEach(() => {
    window.location.hash = '#/place';
    adapter = createTestAdapter();
    vi.restoreAllMocks();
  });

  afterEach(async () => {
    await adapter.close();
  });

  it('loads placement-probes.json lazily via LexiconLoader relative to /vocab-builder/ without fetching shards (E03-REQ-11)', async () => {
    const payload = buildWireProbePool(12, 4);
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const lexicon = createLexiconLoader({
      baseUrl: '/vocab-builder/lexicon/',
      fetchImpl: fetchMock,
    });
    render(<App storage={adapter} lexicon={lexicon} />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Start placement/i })).toBeInTheDocument();
    });

    expect(requestedUrls).toEqual(['/vocab-builder/lexicon/placement-probes.json']);
    expect(screen.getByText(/Loaded/i)).toHaveTextContent('48');
    expect(screen.getByText(/Loaded/i)).toHaveTextContent('12 frequency tiers');
  });

  it('completes the entire quiz via keyboard only, persists immutable ReviewEvents + completed PlacementRun + safe known_baseline rows, and renders honest results (E03-REQ-12..E03-REQ-16)', async () => {
    const payload = buildWireProbePool(12, 4);
    const { loader, loadPlacementProbes, loadShard } = createMockLexicon(payload);
    const localStorageGetSpy = vi.spyOn(Storage.prototype, 'getItem');
    const localStorageSetSpy = vi.spyOn(Storage.prototype, 'setItem');

    // Pre-seed a word already at 'recall' to prove non-baseline progress is never downgraded.
    await adapter.saveWordProgress({
      lexemeId: 't1word1__verb',
      stage: 'recall',
      tierId: 'tier-01',
      correctCount: 3,
      incorrectCount: 0,
      recognitionPassCount: 1,
      recallPassCount: 2,
      srsReviewPassCount: 0,
      skipKnownCount: 0,
      flaggedKnown: false,
      flaggedStruggled: false,
      updatedAt: '2026-12-20T00:00:00.000Z',
    });

    render(<App storage={adapter} lexicon={loader} />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Start placement/i })).toBeInTheDocument();
    });

    expect(loadPlacementProbes).toHaveBeenCalledTimes(1);
    expect(loadShard).not.toHaveBeenCalled();

    // Start placement with Enter (zero mouse clicks).
    fireEvent.keyDown(document.body, { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByTestId('placement-progress')).toBeInTheDocument();
    });

    // Shell navigation shortcuts must be guarded during an active quiz run.
    fireEvent.keyDown(document.body, { key: 's' });
    fireEvent.keyDown(document.body, { key: 'h' });
    expect(window.location.hash).toBe('#/place');
    expect(screen.getByTestId('placement-progress')).toBeInTheDocument();

    const { sawSpotCheck } = await driveKeyboardQuiz(payload, {
      knowBelowTier: 8,
      missSpotChecks: false,
      advanceKey: ' ',
    });
    expect(sawSpotCheck).toBe(true);

    // Honest results checks (E03-REQ-16, INV-3)
    const resultsHeading = screen.getByRole('heading', { level: 2, name: 'Placement Results' });
    expect(document.activeElement).toBe(resultsHeading);
    expect(screen.getByTestId('placement-lemma-range')).toHaveTextContent(/\d[\d,]*–\d[\d,]* lemmas/);
    expect(screen.getByTestId('placement-percentile-range')).toHaveTextContent(
      /\d+–\d+th percentile band/,
    );
    expect(screen.getByTestId('placement-starting-tier')).toHaveTextContent(/Tier \d+/);
    expect(screen.getByTestId('placement-duration')).toHaveTextContent(/\d+s|\d+m \d{2}s/);
    expect(screen.getByTestId('placement-overskip-summary')).toHaveTextContent(/Passed/i);
    expect(screen.getByTestId('placement-benchmark-note')).toHaveTextContent(
      /Brysbaert, Stevens, Mandera, & Keuleers \(2016\)/i,
    );
    expect(
      screen.getByRole('img', { name: /Estimated knowledge curve across frequency tiers/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('list', { name: /Per-tier band confidence breakdown/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to Study' })).toHaveAttribute('href', '#/study');
    expect(screen.getByRole('link', { name: 'View Profile' })).toHaveAttribute('href', '#/profile');

    // Persistence checks against fake-indexeddb (E03-REQ-14, E03-REQ-15)
    const runsResult = await adapter.listPlacementRuns();
    expect(runsResult.ok).toBe(true);
    if (!runsResult.ok) return;
    expect(runsResult.value).toHaveLength(1);
    const run = runsResult.value[0]!;
    expect(run.status).toBe('completed');
    expect(run.durationMs).toBeGreaterThanOrEqual(0);
    expect(run.itemCount).toBeGreaterThanOrEqual(14);
    expect(run.estimatedLemmaLow).toBeLessThan(run.estimatedLemmaHigh!);
    expect(run.estimatedPercentileLow).toBeLessThan(run.estimatedPercentileHigh!);
    expect(run.startingTierId).toMatch(/^tier-\d{2}$/);
    expect(run.bandConfidences).toHaveLength(12);
    expect(run.lexiconVersion).toBe('test-lex-2026-12');

    const eventsResult = await adapter.listReviewEvents();
    expect(eventsResult.ok).toBe(true);
    if (!eventsResult.ok) return;
    expect(eventsResult.value).toHaveLength(run.itemCount);
    const spotChecks = eventsResult.value.filter((evt) => evt.kind === 'placement_spot_check');
    expect(spotChecks.length).toBeGreaterThanOrEqual(1);
    for (const evt of eventsResult.value) {
      expect(evt.placementRunId).toBe(run.id);
      expect(evt.responseMs).toBeGreaterThanOrEqual(0);
      expect(evt.lexemeId).toBeTruthy();
      expect([
        'placement_know',
        'placement_unsure',
        'placement_dont_know',
        'placement_spot_check',
      ]).toContain(evt.kind);
      if (evt.kind === 'placement_spot_check') {
        expect(typeof evt.correct).toBe('boolean');
      }
    }

    const progressResult = await adapter.listWordProgress();
    expect(progressResult.ok).toBe(true);
    if (!progressResult.ok) return;
    const preservedRecall = progressResult.value.find((p) => p.lexemeId === 't1word1__verb');
    expect(preservedRecall?.stage).toBe('recall');
    expect(preservedRecall?.correctCount).toBe(3);

    const baselineRows = progressResult.value.filter((p) => p.stage === 'known_baseline');
    expect(baselineRows.length).toBeGreaterThan(0);

    expect(localStorageGetSpy).not.toHaveBeenCalled();
    expect(localStorageSetSpy).not.toHaveBeenCalled();
  });

  it('shows over-skip caution when claimed-known sanity checks fail (E03-REQ-13, E03-REQ-16)', async () => {
    const payload = buildWireProbePool(12, 4);
    const { loader } = createMockLexicon(payload);

    render(<App storage={adapter} lexicon={loader} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Start placement/i })).toBeInTheDocument();
    });

    fireEvent.keyDown(document.body, { key: 'Enter' });
    const { sawSpotCheck } = await driveKeyboardQuiz(payload, {
      knowBelowTier: 12,
      missSpotChecks: true,
    });
    expect(sawSpotCheck).toBe(true);
    expect(screen.getByTestId('placement-overskip-summary')).toHaveTextContent(/Over-skip caution/i);
  });

  it('exits active quiz cleanly on Escape without saving a completed run (E03-REQ-12)', async () => {
    const payload = buildWireProbePool(12, 4);
    const { loader } = createMockLexicon(payload);

    render(<App storage={adapter} lexicon={loader} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Start placement/i })).toBeInTheDocument();
    });

    fireEvent.keyDown(document.body, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByTestId('placement-progress')).toBeInTheDocument();
    });

    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: /Exit placement quiz\?/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Exit and abandon/i }));
    act(() => {
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: 'Vocab Builder' })).toBeInTheDocument();
    });

    const runs = await adapter.listPlacementRuns();
    expect(runs).toEqual({ ok: true, value: [] });
  });

  it('surfaces inline error on failed appendReviewEvent and retries cleanly with the same event id (E03-REQ-17)', async () => {
    const payload = buildWireProbePool(12, 4);
    const { loader } = createMockLexicon(payload);

    const seenIds: string[] = [];
    let shouldFailEvent = true;
    const originalAppend = adapter.appendReviewEvent.bind(adapter);
    const appendSpy = vi
      .spyOn(adapter, 'appendReviewEvent')
      .mockImplementation(async (event: ReviewEventInput) => {
        if (event.id) seenIds.push(event.id);
        if (shouldFailEvent) {
          shouldFailEvent = false;
          return {
            ok: false,
            error: {
              code: 'QUOTA_EXCEEDED',
              message: 'Simulated storage quota error',
              operation: 'appendReviewEvent',
            },
          };
        }
        return originalAppend(event);
      });

    render(<App storage={adapter} lexicon={loader} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Start placement/i })).toBeInTheDocument();
    });

    fireEvent.keyDown(document.body, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByTestId('placement-progress')).toHaveTextContent('Item 1');
    });

    const firstWord = screen.getByRole('heading', { level: 2 }).textContent;
    fireEvent.keyDown(document.body, { key: '1' });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Simulated storage quota error/);
    });
    // Must retain current item while save is pending retry.
    expect(screen.getByTestId('placement-progress')).toHaveTextContent('Item 1');
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(firstWord);

    fireEvent.keyDown(document.body, { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByTestId('placement-progress')).toHaveTextContent('Item 2');
    });

    expect(appendSpy).toHaveBeenCalledTimes(2);
    expect(seenIds).toHaveLength(2);
    expect(seenIds[0]).toBe(seenIds[1]);

    const events = await adapter.listReviewEvents();
    expect(events.ok).toBe(true);
    if (events.ok) {
      expect(events.value).toHaveLength(1);
    }
  });

  it('surfaces inline error on failed savePlacementRun and bulkSaveWordProgress without duplicating writes on retry (E03-REQ-17)', async () => {
    const payload = buildWireProbePool(12, 4);
    const { loader } = createMockLexicon(payload);

    let failRunSave = true;
    const originalSaveRun = adapter.savePlacementRun.bind(adapter);
    const saveRunSpy = vi.spyOn(adapter, 'savePlacementRun').mockImplementation(async (run) => {
      if (run.status === 'completed' && failRunSave) {
        failRunSave = false;
        return {
          ok: false,
          error: {
            code: 'TRANSACTION_FAILED',
            message: 'Simulated run write failure',
            operation: 'savePlacementRun',
          },
        };
      }
      return originalSaveRun(run);
    });

    let failBulkSave = true;
    const originalBulkSave = adapter.bulkSaveWordProgress.bind(adapter);
    const bulkSaveSpy = vi
      .spyOn(adapter, 'bulkSaveWordProgress')
      .mockImplementation(async (items) => {
        if (failBulkSave) {
          failBulkSave = false;
          return {
            ok: false,
            error: {
              code: 'TRANSACTION_FAILED',
              message: 'Simulated baseline write failure',
              operation: 'bulkSaveWordProgress',
            },
          };
        }
        return originalBulkSave(items);
      });

    render(<App storage={adapter} lexicon={loader} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Start placement/i })).toBeInTheDocument();
    });

    fireEvent.keyDown(document.body, { key: 'Enter' });

    // Drive answers until finalization error triggers on savePlacementRun.
    const defByLemma = makeDefinitionLookup(payload);
    let lastProgress = '';
    for (let step = 0; step < 50; step += 1) {
      const state = await waitFor(() => {
        if (screen.queryByRole('alert')) return 'alert' as const;
        const progress = screen.queryByTestId('placement-progress');
        if (progress && progress.textContent !== lastProgress) return 'question' as const;
        throw new Error(`waiting after "${lastProgress}"`);
      });
      if (state === 'alert') break;

      lastProgress = screen.getByTestId('placement-progress').textContent ?? '';

      const spotCheckGroup = screen.queryByRole('group', { name: 'Definition choices' });
      if (spotCheckGroup) {
        const buttons = within(spotCheckGroup).getAllByRole('button');
        const word = screen.getByRole('heading', { level: 2 }).textContent?.trim() ?? '';
        const correctDef = defByLemma.get(word)!;
        const idx = buttons.findIndex((b) => b.textContent?.includes(correctDef));
        fireEvent.keyDown(document.body, { key: String(idx + 1) });
        await waitFor(() => {
          expect(screen.getByRole('status')).toHaveTextContent(/Correct/i);
          expect(screen.getByRole('heading', { level: 2 })).toHaveFocus();
        });
        fireEvent.keyDown(document.body, { key: 'Enter' });
      } else {
        const word = screen.getByRole('heading', { level: 2 }).textContent?.trim() ?? '';
        const tier = Number.parseInt(/^t(\d+)word/.exec(word)?.[1] ?? '1', 10);
        fireEvent.keyDown(document.body, { key: tier < 8 ? '1' : '3' });
      }
    }

    expect(screen.getByRole('alert')).toHaveTextContent(/Simulated run write failure/);
    expect(saveRunSpy.mock.calls.filter(([r]) => r.status === 'completed')).toHaveLength(1);
    // Retry 1: savePlacementRun (completed) succeeds, bulkSaveWordProgress fails.
    fireEvent.click(screen.getByRole('button', { name: /Retry save/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Simulated baseline write failure/);
    });
    expect(saveRunSpy.mock.calls.filter(([r]) => r.status === 'completed')).toHaveLength(2);
    expect(bulkSaveSpy).toHaveBeenCalledTimes(1);

    // Retry 2: skips already-saved completed PlacementRun and completes bulkSaveWordProgress.
    fireEvent.keyDown(document.body, { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Placement Results' })).toBeInTheDocument();
    });

    expect(saveRunSpy.mock.calls.filter(([r]) => r.status === 'completed')).toHaveLength(2);
    expect(bulkSaveSpy).toHaveBeenCalledTimes(2);

    const runs = await adapter.listPlacementRuns();
    expect(runs.ok).toBe(true);
    if (runs.ok) {
      expect(runs.value).toHaveLength(1);
    }
  });
});

describe('PlacementView resume, retake, fallback & exit guard (E03-REQ-18..E03-REQ-23)', () => {
  let adapter: StorageAdapter;

  beforeEach(() => {
    window.location.hash = '#/place';
    adapter = createTestAdapter();
    vi.restoreAllMocks();
  });

  afterEach(async () => {
    await adapter.close();
  });

  async function answerNProbes(count: number, keySequence: readonly string[] = ['1', '2', '3']) {
    for (let i = 0; i < count; i += 1) {
      await waitFor(() => {
        expect(screen.getByTestId('placement-progress')).toHaveTextContent(`Item ${i + 1}`);
      });
      const spotCheckGroup = screen.queryByRole('group', { name: 'Definition choices' });
      if (spotCheckGroup) {
        fireEvent.keyDown(document.body, { key: '1' });
        await waitFor(() => {
          expect(screen.getByRole('status')).toBeInTheDocument();
        });
        fireEvent.keyDown(document.body, { key: 'Enter' });
      } else {
        fireEvent.keyDown(document.body, { key: keySequence[i % keySequence.length]! });
      }
    }
  }

  it('checkpoints in_progress PlacementRun after every answer (E03-REQ-18)', async () => {
    const payload = buildWireProbePool(12, 4);
    const { loader } = createMockLexicon(payload);

    render(<App storage={adapter} lexicon={loader} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Start placement/i })).toBeInTheDocument();
    });

    fireEvent.keyDown(document.body, { key: 'Enter' });
    await answerNProbes(3, ['2', '3', '2']);

    await waitFor(() => {
      expect(screen.getByTestId('placement-progress')).toHaveTextContent('Item 4');
    });

    const runs = await adapter.listPlacementRuns();
    expect(runs.ok).toBe(true);
    if (!runs.ok) return;
    expect(runs.value).toHaveLength(1);
    expect(runs.value[0]).toMatchObject({
      status: 'in_progress',
      itemCount: 3,
      lexiconVersion: 'test-lex-2026-12',
    });
    expect(runs.value[0]!.durationMs).toBeGreaterThanOrEqual(0);
    expect(runs.value[0]!.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const events = await adapter.listReviewEvents();
    expect(events.ok).toBe(true);
    if (events.ok) {
      expect(events.value).toHaveLength(3);
      for (const evt of events.value) {
        expect(evt.placementRunId).toBe(runs.value[0]!.id);
      }
    }
  });

  it('resumes an in_progress run across remount via replayPlacementEvents with zero duplicate events (E03-REQ-19)', async () => {
    const payload = buildWireProbePool(12, 4);
    const { loader } = createMockLexicon(payload);

    const firstMount = render(<App storage={adapter} lexicon={loader} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Start placement/i })).toBeInTheDocument();
    });

    fireEvent.keyDown(document.body, { key: 'Enter' });
    await answerNProbes(3, ['2', '3', '2']);
    await waitFor(() => {
      expect(screen.getByTestId('placement-progress')).toHaveTextContent('Item 4');
    });
    const fourthWord = screen.getByRole('heading', { level: 2 }).textContent?.trim();

    const runsBefore = await adapter.listPlacementRuns();
    expect(runsBefore.ok).toBe(true);
    const savedRunId = runsBefore.ok ? runsBefore.value[0]!.id : '';

    // Simulate page reload by unmounting and remounting against the same IndexedDB instance.
    firstMount.unmount();
    render(<App storage={adapter} lexicon={loader} />);

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { level: 2, name: /Resume Placement Quiz\?/i }),
      ).toBeInTheDocument();
    });
    expect(screen.getByText('3', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /Resume Placement Quiz\?/i })).toHaveFocus();

    // Resume via keyboard Enter.
    fireEvent.keyDown(screen.getByRole('heading', { level: 2 }), { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByTestId('placement-progress')).toHaveTextContent('Item 4');
    });
    expect(screen.getByRole('heading', { level: 2 }).textContent?.trim()).toBe(fourthWord);

    // Finish quiz and confirm zero duplicate events and same run ID completed.
    await driveKeyboardQuiz(payload, { knowBelowTier: 8, missSpotChecks: false });

    const runsAfter = await adapter.listPlacementRuns();
    expect(runsAfter.ok).toBe(true);
    if (!runsAfter.ok) return;
    expect(runsAfter.value).toHaveLength(1);
    expect(runsAfter.value[0]!.id).toBe(savedRunId);
    expect(runsAfter.value[0]!.status).toBe('completed');

    const eventsAfter = await adapter.listReviewEvents();
    expect(eventsAfter.ok).toBe(true);
    if (!eventsAfter.ok) return;
    expect(eventsAfter.value).toHaveLength(runsAfter.value[0]!.itemCount);
    const uniqueEventIds = new Set(eventsAfter.value.map((e) => e.id));
    expect(uniqueEventIds.size).toBe(eventsAfter.value.length);
  });

  it('disables Resume when saved events cannot be replayed and allows Start Over (E03-REQ-19, E03-REQ-20)', async () => {
    const payload = buildWireProbePool(12, 4);
    const { loader } = createMockLexicon(payload);

    await adapter.savePlacementRun({
      id: 'corrupt-run-1',
      status: 'in_progress',
      startedAt: '2026-12-28T10:00:00.000Z',
      durationMs: 15_000,
      itemCount: 1,
      bandConfidences: [],
    });
    await adapter.appendReviewEvent({
      id: 'corrupt-evt-1',
      lexemeId: 'nonexistent__noun',
      kind: 'placement_know',
      occurredAt: '2026-12-28T10:00:05.000Z',
      placementRunId: 'corrupt-run-1',
    });

    render(<App storage={adapter} lexicon={loader} />);
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/could not be replayed/i);
    });
    expect(screen.getByRole('button', { name: /Resume/i })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /Start Over/i }));
    await waitFor(() => {
      expect(screen.getByTestId('placement-progress')).toHaveTextContent('Item 1');
    });

    const runs = await adapter.listPlacementRuns();
    expect(runs.ok).toBe(true);
    if (runs.ok) {
      expect(runs.value.find((r) => r.id === 'corrupt-run-1')?.status).toBe('abandoned');
    }
    const events = await adapter.listReviewEvents();
    expect(events.ok).toBe(true);
    if (events.ok) {
      expect(events.value.some((e) => e.id === 'corrupt-evt-1')).toBe(true);
    }
  });

  it('retries failed in_progress checkpoint without duplicating appendReviewEvent (E03-REQ-18, E03-REQ-17)', async () => {
    const payload = buildWireProbePool(12, 4);
    const { loader } = createMockLexicon(payload);

    let failCheckpoint = true;
    const originalSaveRun = adapter.savePlacementRun.bind(adapter);
    const saveRunSpy = vi.spyOn(adapter, 'savePlacementRun').mockImplementation(async (run) => {
      if (run.status === 'in_progress' && failCheckpoint) {
        failCheckpoint = false;
        return {
          ok: false,
          error: {
            code: 'TRANSACTION_FAILED',
            message: 'Simulated checkpoint failure',
            operation: 'savePlacementRun',
          },
        };
      }
      return originalSaveRun(run);
    });
    const appendSpy = vi.spyOn(adapter, 'appendReviewEvent');

    render(<App storage={adapter} lexicon={loader} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Start placement/i })).toBeInTheDocument();
    });

    fireEvent.keyDown(document.body, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByTestId('placement-progress')).toHaveTextContent('Item 1');
    });

    fireEvent.keyDown(document.body, { key: '2' });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Simulated checkpoint failure/i);
    });
    expect(appendSpy).toHaveBeenCalledTimes(1);
    expect(saveRunSpy).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document.body, { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByTestId('placement-progress')).toHaveTextContent('Item 2');
    });
    expect(appendSpy).toHaveBeenCalledTimes(1);
    expect(saveRunSpy).toHaveBeenCalledTimes(2);
  });

  it('marks prior run abandoned on Start Over, preserves events, and creates a new UUID (E03-REQ-20)', async () => {
    const payload = buildWireProbePool(12, 4);
    const { loader } = createMockLexicon(payload);

    const firstMount = render(<App storage={adapter} lexicon={loader} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Start placement/i })).toBeInTheDocument();
    });

    fireEvent.keyDown(document.body, { key: 'Enter' });
    await answerNProbes(3, ['2', '3', '2']);
    await waitFor(() => {
      expect(screen.getByTestId('placement-progress')).toHaveTextContent('Item 4');
    });

    const initialRuns = await adapter.listPlacementRuns();
    expect(initialRuns.ok).toBe(true);
    const priorRunId = initialRuns.ok ? initialRuns.value[0]!.id : '';

    firstMount.unmount();
    render(<App storage={adapter} lexicon={loader} />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Start Over/i })).toBeInTheDocument();
    });

    // Activate Start Over cleanly.
    const startOverBtn = screen.getByRole('button', { name: /Start Over/i });
    startOverBtn.focus();
    fireEvent.click(startOverBtn);

    await waitFor(() => {
      expect(screen.getByTestId('placement-progress')).toHaveTextContent('Item 1');
    });

    // Answer item 1 on the fresh run to persist its UUID.
    fireEvent.keyDown(document.body, { key: '2' });
    await waitFor(() => {
      expect(screen.getByTestId('placement-progress')).toHaveTextContent('Item 2');
    });

    const runsAfter = await adapter.listPlacementRuns();
    expect(runsAfter.ok).toBe(true);
    if (!runsAfter.ok) return;
    expect(runsAfter.value).toHaveLength(2);
    const prior = runsAfter.value.find((r) => r.id === priorRunId);
    const fresh = runsAfter.value.find((r) => r.id !== priorRunId);
    expect(prior?.status).toBe('abandoned');
    expect(fresh?.status).toBe('in_progress');
    expect(fresh?.itemCount).toBe(1);

    const eventsAfter = await adapter.listReviewEvents();
    expect(eventsAfter.ok).toBe(true);
    if (!eventsAfter.ok) return;
    expect(eventsAfter.value.filter((e) => e.placementRunId === priorRunId)).toHaveLength(3);
    expect(eventsAfter.value.filter((e) => e.placementRunId === fresh!.id)).toHaveLength(1);
  });

  it('preserves prior runs, events, and non-baseline stages on retake and displays midpoint % delta (E03-REQ-21, OKR-1)', async () => {
    const payload = buildWireProbePool(12, 4);
    const { loader } = createMockLexicon(payload);

    // Seed prior completed run and prior review event.
    await adapter.savePlacementRun({
      id: 'prior-completed-1',
      status: 'completed',
      startedAt: '2026-12-10T00:00:00.000Z',
      completedAt: '2026-12-10T00:03:00.000Z',
      durationMs: 180_000,
      itemCount: 15,
      estimatedLemmaLow: 36_000,
      estimatedLemmaHigh: 44_000,
      estimatedPercentileLow: 42,
      estimatedPercentileHigh: 58,
      startingTierId: 'tier-07',
      bandConfidences: [],
      lexiconVersion: 'test-lex-2026-12',
    });
    await adapter.appendReviewEvent({
      id: 'prior-evt-1',
      lexemeId: 't1word1__verb',
      kind: 'placement_know',
      occurredAt: '2026-12-10T00:00:10.000Z',
      placementRunId: 'prior-completed-1',
    });

    // Seed all five non-baseline mastery stages.
    const protectedStages: Array<{ lexemeId: string; stage: WordProgress['stage'] }> = [
      { lexemeId: 't1word1__verb', stage: 'introducing' },
      { lexemeId: 't1word2__adj', stage: 'recognition' },
      { lexemeId: 't1word3__adv', stage: 'recall' },
      { lexemeId: 't1word4__intj', stage: 'mastered' },
      { lexemeId: 't2word1__adj', stage: 'struggled' },
    ];
    for (const item of protectedStages) {
      await adapter.saveWordProgress({
        lexemeId: item.lexemeId,
        stage: item.stage,
        tierId: 'tier-01',
        correctCount: 2,
        incorrectCount: 1,
        recognitionPassCount: 1,
        recallPassCount: 1,
        srsReviewPassCount: 0,
        skipKnownCount: 0,
        flaggedKnown: false,
        flaggedStruggled: item.stage === 'struggled',
        updatedAt: '2026-12-15T00:00:00.000Z',
      });
    }

    render(<App storage={adapter} lexicon={loader} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Retake placement/i })).toBeInTheDocument();
    });
    expect(screen.getByText(/36,000–44,000 lemmas/i)).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: 'Enter' });
    await driveKeyboardQuiz(payload, { knowBelowTier: 8, missSpotChecks: false });

    const deltaEl = screen.getByTestId('placement-calibration-delta');
    expect(deltaEl).toHaveTextContent(/[+-]?\d+\.\d+% vs\. prior run/i);
    expect(deltaEl).toHaveTextContent(/prior midpoint 40,000/i);
    expect(deltaEl).toHaveTextContent(/±10% repeat-calibration target/i);

    const runs = await adapter.listPlacementRuns();
    expect(runs.ok).toBe(true);
    if (!runs.ok) return;
    expect(runs.value).toHaveLength(2);
    expect(runs.value.filter((r) => r.status === 'completed')).toHaveLength(2);

    const events = await adapter.listReviewEvents();
    expect(events.ok).toBe(true);
    if (!events.ok) return;
    expect(events.value.some((e) => e.id === 'prior-evt-1')).toBe(true);
    expect(events.value.length).toBeGreaterThan(1);

    for (const item of protectedStages) {
      const record = await adapter.getWordProgress(item.lexemeId);
      expect(record.ok).toBe(true);
      if (record.ok) {
        expect(record.value?.stage).toBe(item.stage);
      }
    }
  });

  it('renders fallback without writing empty runs on 404, network error, and invalid pool, then recovers on Retry (E03-REQ-22)', async () => {
    const payload = buildWireProbePool(12, 4);
    const loadPlacementProbes = vi
      .fn<LexiconLoader['loadPlacementProbes']>()
      .mockResolvedValueOnce({
        ok: false,
        error: {
          code: 'HTTP_ERROR',
          url: '/vocab-builder/lexicon/placement-probes.json',
          message: 'Not Found',
          status: 404,
        },
      })
      .mockResolvedValueOnce({
        ok: false,
        error: {
          code: 'NETWORK_ERROR',
          url: '/vocab-builder/lexicon/placement-probes.json',
          message: 'Offline',
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        value: {
          schemaVersion: '1.0.0',
          lexiconVersion: 'bad',
          totalProbes: 2,
          probesPerTier: { '1': 2 },
          probes: payload.probes.slice(0, 2),
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        value: payload,
      });

    const loader = {
      loadPlacementProbes,
      loadShard: vi.fn(),
      loadManifest: vi.fn(),
      clearCache: vi.fn(),
    } as unknown as LexiconLoader;

    render(<App storage={adapter} lexicon={loader} />);

    // Attempt 1: HTTP 404
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/404/);
    });
    expect(screen.getByRole('button', { name: /Retry/i })).toHaveFocus();
    expect(screen.getByRole('link', { name: 'Go to Study' })).toHaveAttribute('href', '#/study');
    expect(screen.getByRole('link', { name: 'Back to Home' })).toHaveAttribute('href', '#/');

    // Attempt 2: network error via keyboard Enter
    fireEvent.keyDown(document.body, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Network error/i);
    });

    // Attempt 3: invalid pool (< 4 distinct probes)
    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/validation/i);
    });

    const runsWhileFailing = await adapter.listPlacementRuns();
    expect(runsWhileFailing).toEqual({ ok: true, value: [] });

    // Attempt 4: succeeds and starts cleanly
    fireEvent.keyDown(document.body, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Start placement/i })).toBeInTheDocument();
    });
    fireEvent.keyDown(document.body, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByTestId('placement-progress')).toHaveTextContent('Item 1');
    });
  });

  it('guards mid-run Escape with confirm/cancel dialog, restores focus on cancel, and abandons on confirm (E03-REQ-23)', async () => {
    const payload = buildWireProbePool(12, 4);
    const { loader } = createMockLexicon(payload);

    render(<App storage={adapter} lexicon={loader} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Start placement/i })).toBeInTheDocument();
    });

    fireEvent.keyDown(document.body, { key: 'Enter' });
    await answerNProbes(1, ['2']);

    await waitFor(() => {
      expect(screen.getByTestId('placement-progress')).toHaveTextContent('Item 2');
    });

    const activeWordHeading = screen.getByRole('heading', { level: 2 });
    activeWordHeading.focus();
    expect(activeWordHeading).toHaveFocus();

    // Open exit confirm with Esc.
    fireEvent.keyDown(document.body, { key: 'Escape' });
    const dialog = await screen.findByRole('dialog', { name: /Exit placement quiz\?/i });
    const dialogHeading = within(dialog).getByRole('heading', { level: 2, name: /Exit placement quiz\?/i });
    expect(dialogHeading).toHaveFocus();

    // Quiz keys must be ignored while the dialog is open.
    fireEvent.keyDown(document.body, { key: '1' });
    expect(screen.getByTestId('placement-progress')).toHaveTextContent('Item 2');

    // Cancel via Esc: stays on Item 2 and restores focus deterministically.
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('placement-progress')).toHaveTextContent('Item 2');
    expect(activeWordHeading).toHaveFocus();

    // Open again via Esc and confirm abandon.
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await screen.findByRole('dialog', { name: /Exit placement quiz\?/i });
    fireEvent.click(screen.getByRole('button', { name: /Exit and abandon/i }));
    act(() => {
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: 'Vocab Builder' })).toBeInTheDocument();
    });

    const runs = await adapter.listPlacementRuns();
    expect(runs.ok).toBe(true);
    if (!runs.ok) return;
    expect(runs.value).toHaveLength(1);
    expect(runs.value[0]!.status).toBe('abandoned');
    expect(runs.value[0]!.itemCount).toBe(1);

    const events = await adapter.listReviewEvents();
    expect(events.ok).toBe(true);
    if (events.ok) {
      expect(events.value).toHaveLength(1);
      expect(events.value[0]!.placementRunId).toBe(runs.value[0]!.id);
    }
  });
});
