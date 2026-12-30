import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WordProgress } from '../../domain/types.ts';
import {
  LexiconLoader,
  type RawLexiconManifest,
  type RawShardLexeme,
} from '../../lexicon/index.ts';
import { type StorageAdapter, createDexieStorageAdapter } from '../../storage/index.ts';
import { ProfileDashboard } from './ProfileDashboard.tsx';

const NOW_ISO = '2026-12-30T16:00:00.000Z';
const SHA_1 = '1'.repeat(64);
const SHA_2 = '2'.repeat(64);
const SHA_3 = '3'.repeat(64);

function makeManifest(): RawLexiconManifest {
  return {
    schemaVersion: '1.0.0',
    lexiconVersion: '1.0.0+deadbeef1234',
    basePath: '/vocab-builder/lexicon/',
    shardSize: 5000,
    tierCount: 3,
    totalLemmas: 15,
    placementProbesPath: 'placement-probes.json',
    attributionPath: 'ATTRIBUTION.md',
    wordnetEnabled: false,
    coverage: {
      withExamples: 4,
      withDomains: 2,
      withRegisters: 2,
      withTags: 2,
      withRoots: 2,
    },
    shards: [
      {
        tier: 1,
        id: 'tier-01',
        url: 'shards/tier-01.json',
        wordCount: 5,
        rankStart: 1,
        rankEnd: 5,
        zipfMin: 6.0,
        zipfMax: 7.0,
        sha256: SHA_1,
        bytes: 400,
        gzipBytes: 200,
      },
      {
        tier: 2,
        id: 'tier-02',
        url: 'shards/tier-02.json',
        wordCount: 5,
        rankStart: 6,
        rankEnd: 10,
        zipfMin: 5.0,
        zipfMax: 5.9,
        sha256: SHA_2,
        bytes: 400,
        gzipBytes: 200,
      },
      {
        tier: 3,
        id: 'tier-03',
        url: 'shards/tier-03.json',
        wordCount: 5,
        rankStart: 11,
        rankEnd: 15,
        zipfMin: 4.0,
        zipfMax: 4.9,
        sha256: SHA_3,
        bytes: 400,
        gzipBytes: 200,
      },
    ],
  };
}

function makeTier1Shard(): RawShardLexeme[] {
  return [
    {
      lexemeId: 'benevolent__adj',
      lemma: 'benevolent',
      normalizedLemma: 'benevolent',
      pos: 'adj',
      zipf: 6.5,
      rank: 1,
      tier: 1,
      definition: 'Well meaning and kindly.',
      examples: ['A benevolent mentor guided the team.'],
      domains: ['ethics'],
      registers: ['formal'],
      tags: ['formal'],
      roots: ['lat-bene'],
      ipa: '/bəˈnɛvələnt/',
    },
    {
      lexemeId: 'plain__adj',
      lemma: 'plain',
      normalizedLemma: 'plain',
      pos: 'adj',
      zipf: 6.8,
      rank: 2,
      tier: 1,
      definition: 'Simple or ordinary.',
      examples: ['She chose a plain notebook.'],
      domains: [],
      registers: [],
      tags: [],
      roots: [],
      ipa: '/pleɪn/',
    },
  ];
}

function makeTier2Shard(): RawShardLexeme[] {
  return [
    {
      lexemeId: 'photosynthesis__noun',
      lemma: 'photosynthesis',
      normalizedLemma: 'photosynthesis',
      pos: 'noun',
      zipf: 5.4,
      rank: 6,
      tier: 2,
      definition: 'Process by which green plants convert light into energy.',
      examples: ['Photosynthesis requires sunlight.'],
      domains: ['biology'],
      registers: ['scientific'],
      tags: ['scientific'],
      roots: ['grk-photo'],
      ipa: '/ˌfoʊtoʊˈsɪnθəsɪs/',
    },
  ];
}

function makeWordProgress(overrides: Partial<WordProgress> & Pick<WordProgress, 'lexemeId' | 'stage' | 'tierId'>): WordProgress {
  return {
    correctCount: 0,
    incorrectCount: 0,
    recognitionPassCount: 0,
    recallPassCount: 0,
    srsReviewPassCount: 0,
    skipKnownCount: 0,
    flaggedKnown: false,
    flaggedStruggled: false,
    updatedAt: '2026-12-29T12:00:00.000Z',
    ...overrides,
  };
}

function createMockLexicon(options?: {
  failManifest?: boolean;
  failShards?: ReadonlySet<string>;
  requestedUrls?: string[];
}): LexiconLoader {
  const manifest = makeManifest();
  const shards: Record<string, RawShardLexeme[]> = {
    'tier-01': makeTier1Shard(),
    'tier-02': makeTier2Shard(),
    'tier-03': [],
  };

  const fetchImpl: typeof fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    options?.requestedUrls?.push(url);

    if (url.endsWith('/manifest.json')) {
      if (options?.failManifest) {
        return new Response('boom', { status: 503 });
      }
      return new Response(JSON.stringify(manifest), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    for (const [tierId, payload] of Object.entries(shards)) {
      if (url.endsWith(`/shards/${tierId}.json`)) {
        if (options?.failShards?.has(tierId)) {
          return new Response('missing', { status: 404 });
        }
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
    }

    return new Response('not found', { status: 404 });
  });

  return new LexiconLoader({
    baseUrl: '/vocab-builder/lexicon/',
    fetchImpl,
  });
}

describe('ProfileDashboard (E05-REQ-11 to E05-REQ-18)', () => {
  let adapter: StorageAdapter;

  beforeEach(() => {
    adapter = createDexieStorageAdapter({
      dbName: `vocab-builder-profile-test-${crypto.randomUUID()}`,
      indexedDB: new IDBFactory(),
      IDBKeyRange,
    });
  });

  afterEach(async () => {
    await adapter.close();
    vi.restoreAllMocks();
  });

  it('renders unplaced state linking to #/place with Brysbaert note and zero-attempt retention empty states', async () => {
    const localStorageGetSpy = vi.spyOn(Storage.prototype, 'getItem');
    const localStorageSetSpy = vi.spyOn(Storage.prototype, 'setItem');
    const onNavigate = vi.fn();
    const lexicon = createMockLexicon();

    render(
      <StrictMode>
        <ProfileDashboard
          storage={adapter}
          lexicon={lexicon}
          onNavigate={onNavigate}
          nowIso={NOW_ISO}
          timezoneOffsetMinutes={0}
        />
      </StrictMode>,
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Learner Profile' })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('profile-unplaced-state')).toBeInTheDocument();
    });

    const placeLink = screen.getByRole('link', { name: 'Start placement quiz' });
    expect(placeLink).toHaveAttribute('href', '#/place');
    fireEvent.click(placeLink);
    expect(onNavigate).toHaveBeenCalledWith('/place');

    expect(screen.getByTestId('profile-benchmark-note')).toHaveTextContent(/Brysbaert et al\. \(2016\)/);
    expect(screen.getByTestId('profile-retention-7d')).toHaveTextContent('No reviews yet');
    expect(screen.getByTestId('profile-retention-14d')).toHaveTextContent('0 / 0 attempts');
    expect(screen.getByTestId('profile-retention-30d')).toHaveTextContent('No reviews yet');

    expect(screen.queryByTestId('profile-alert-over-skip')).not.toBeInTheDocument();
    expect(screen.queryByTestId('profile-alert-overdue-backlog')).not.toBeInTheDocument();

    expect(localStorageGetSpy).not.toHaveBeenCalled();
    expect(localStorageSetSpy).not.toHaveBeenCalled();
  });

  it('renders all four profile lenses, lazy-loads only tracked shards, and displays transparent uncategorized counts', async () => {
    const requestedUrls: string[] = [];
    const lexicon = createMockLexicon({ requestedUrls });

    await adapter.savePlacementRun({
      id: 'run-placed-1',
      status: 'completed',
      startedAt: '2026-12-01T10:00:00.000Z',
      completedAt: '2026-12-01T10:04:00.000Z',
      durationMs: 240_000,
      itemCount: 24,
      estimatedLemmaLow: 28_000,
      estimatedLemmaHigh: 34_000,
      estimatedPercentileLow: 40,
      estimatedPercentileHigh: 55,
      bandConfidences: [],
    });

    // Tracked words ONLY in tier-01 and tier-02 (tier-03 must NOT be fetched!)
    await adapter.bulkSaveWordProgress([
      makeWordProgress({ lexemeId: 'benevolent__adj', stage: 'mastered', tierId: 'tier-01' }),
      makeWordProgress({ lexemeId: 'plain__adj', stage: 'known_baseline', tierId: 'tier-01' }),
      makeWordProgress({
        lexemeId: 'extra-learning__noun',
        stage: 'recall',
        tierId: 'tier-01',
        srs: {
          due: '2026-12-30T12:00:00.000Z',
          stability: 8,
          difficulty: 5,
          elapsedDays: 7,
          scheduledDays: 8,
          reps: 2,
          lapses: 0,
          state: 2,
        },
      }),
      makeWordProgress({ lexemeId: 'photosynthesis__noun', stage: 'struggled', tierId: 'tier-02' }),
    ]);

    await adapter.saveStudySession({
      id: 'sess-1',
      status: 'completed',
      startedAt: '2026-12-28T09:00:00.000Z',
      completedAt: '2026-12-28T09:02:00.000Z',
      durationMs: 120_000,
      dueReviewCount: 0,
      newWordCount: 2,
      completedItemCount: 2,
      correctCount: 2,
      incorrectCount: 0,
    });
    await adapter.saveStudySession({
      id: 'sess-2',
      status: 'completed',
      startedAt: '2026-12-29T09:00:00.000Z',
      completedAt: '2026-12-29T09:03:00.000Z',
      durationMs: 180_000,
      dueReviewCount: 1,
      newWordCount: 1,
      completedItemCount: 2,
      correctCount: 1,
      incorrectCount: 1,
    });

    // Review events:
    // - tier-01 benevolent: interval 35d, correct -> hits >=7, >=14, >=30
    // - tier-01 plain (untagged): interval 10d, correct -> hits >=7, uncategorized=1
    // - tier-02 photosynthesis: interval 15d, incorrect -> hits >=7, >=14
    //   => >=7d: 2/3 (67%), >=14d: 1/2 (50%), >=30d: 1/1 (100%)
    //   => weakBands: tier-02 (0%) before tier-01 (100%)
    await adapter.appendReviewEvent({
      id: 'evt-1',
      lexemeId: 'benevolent__adj',
      kind: 'srs_review',
      occurredAt: '2026-12-28T09:01:00.000Z',
      correct: true,
      intervalDays: 35,
    });
    await adapter.appendReviewEvent({
      id: 'evt-2',
      lexemeId: 'plain__adj',
      kind: 'recall',
      occurredAt: '2026-12-28T09:02:00.000Z',
      correct: true,
      intervalDays: 10,
    });
    await adapter.appendReviewEvent({
      id: 'evt-3',
      lexemeId: 'photosynthesis__noun',
      kind: 'srs_review',
      occurredAt: '2026-12-29T09:01:00.000Z',
      correct: false,
      intervalDays: 15,
    });
    await adapter.appendReviewEvent({
      id: 'evt-4',
      lexemeId: 'photosynthesis__noun',
      kind: 'skip_known',
      occurredAt: '2026-12-28T09:01:30.000Z',
    });

    render(
      <ProfileDashboard
        storage={adapter}
        lexicon={lexicon}
        nowIso={NOW_ISO}
        timezoneOffsetMinutes={0}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('profile-lemma-range')).toBeInTheDocument();
    });

    // Lens 1: Honest estimates & Brysbaert note
    expect(screen.getByTestId('profile-lemma-range')).toHaveTextContent('28,000');
    expect(screen.getByTestId('profile-lemma-range')).toHaveTextContent('34,000');
    expect(screen.getByTestId('profile-percentile-range')).toHaveTextContent('40th');
    expect(screen.getByTestId('profile-percentile-range')).toHaveTextContent('55th');
    expect(screen.getByTestId('profile-benchmark-note')).toHaveTextContent(/Brysbaert et al\. \(2016\)/);
    expect(screen.queryByTestId('profile-unplaced-state')).not.toBeInTheDocument();

    // Tier stacked bars show all 5 counts and accessible SVG image role
    const tier1Row = screen.getByTestId('profile-tier-tier-01');
    expect(tier1Row).toHaveTextContent('Known baseline: 1');
    expect(tier1Row).toHaveTextContent('Learning: 1');
    expect(tier1Row).toHaveTextContent('Mastered: 1');
    expect(tier1Row).toHaveTextContent('Struggled: 0');
    expect(tier1Row).toHaveTextContent('Unseen: 2');
    expect(within(tier1Row).getByRole('img')).toHaveAccessibleName(/2 unseen/i);

    // Lazy shard loading: only tier-01 and tier-02 requested, NOT tier-03
    expect(requestedUrls.some((url) => url.endsWith('/shards/tier-01.json'))).toBe(true);
    expect(requestedUrls.some((url) => url.endsWith('/shards/tier-02.json'))).toBe(true);
    expect(requestedUrls.some((url) => url.endsWith('/shards/tier-03.json'))).toBe(false);

    // Lens 2: Retention buckets & weakest-first frequency bands
    expect(screen.getByTestId('profile-retention-7d')).toHaveTextContent('67%');
    expect(screen.getByTestId('profile-retention-7d')).toHaveTextContent('2 / 3 correct');
    expect(screen.getByTestId('profile-retention-14d')).toHaveTextContent('50%');
    expect(screen.getByTestId('profile-retention-14d')).toHaveTextContent('1 / 2 correct');
    expect(screen.getByTestId('profile-retention-30d')).toHaveTextContent('100%');
    expect(screen.getByTestId('profile-retention-30d')).toHaveTextContent('1 / 1 correct');

    const bandList = screen.getByRole('list', { name: /Weak frequency bands/i });
    const bandItems = within(bandList).getAllByRole('listitem');
    expect(bandItems[0]).toHaveAttribute('data-testid', 'profile-band-tier-02');
    expect(bandItems[1]).toHaveAttribute('data-testid', 'profile-band-tier-01');

    // Lens 3: Domain / Register / Roots + uncategorized rollup
    const rootList = screen.getByRole('list', { name: /Root and affix accuracy/i });
    const rootItems = within(rootList).getAllByRole('listitem');
    expect(rootItems[0]).toHaveAttribute('data-testid', 'profile-root-grk-photo');
    expect(rootItems[1]).toHaveAttribute('data-testid', 'profile-root-lat-bene');
    expect(screen.getByTestId('profile-uncategorized-domains')).toHaveTextContent('1');
    expect(screen.getByTestId('profile-uncategorized-registers')).toHaveTextContent('1');
    expect(screen.getByTestId('profile-uncategorized-roots')).toHaveTextContent('1');

    // Lens 4: Diagnostics & counter-metric alert (skip_known on photosynthesis followed by fail => 1/1 = 100%)
    expect(screen.getByTestId('profile-active-days')).toHaveTextContent('2');
    expect(screen.getByTestId('profile-completed-bursts')).toHaveTextContent('2');
    expect(screen.getByTestId('profile-due-reviews')).toHaveTextContent('1');
    expect(screen.getByTestId('profile-median-burst-duration')).toHaveTextContent('2m 30s');
    expect(screen.getByTestId('profile-skip-known-ratio')).toHaveTextContent('33%');

    expect(screen.getByTestId('profile-alert-over-skip')).toHaveTextContent('100%');
    expect(screen.queryByTestId('profile-alert-overdue-backlog')).not.toBeInTheDocument();
  });

  it('surfaces overdue backlog alert only when overdue reviews exceed 100', async () => {
    const lexicon = createMockLexicon();
    const overdueItems: WordProgress[] = [];
    for (let i = 0; i < 101; i += 1) {
      overdueItems.push(
        makeWordProgress({
          lexemeId: `word-${i}__noun`,
          stage: 'recall',
          tierId: 'tier-01',
          srs: {
            due: '2026-12-20T00:00:00.000Z',
            stability: 5,
            difficulty: 5,
            elapsedDays: 5,
            scheduledDays: 5,
            reps: 1,
            lapses: 0,
            state: 2,
          },
        }),
      );
    }
    await adapter.bulkSaveWordProgress(overdueItems);

    render(<ProfileDashboard storage={adapter} lexicon={lexicon} nowIso={NOW_ISO} />);

    await waitFor(() => {
      expect(screen.getByTestId('profile-alert-overdue-backlog')).toBeInTheDocument();
    });
    expect(screen.getByTestId('profile-alert-overdue-backlog')).toHaveTextContent('101 overdue reviews');
    expect(screen.getByTestId('profile-due-reviews')).toHaveTextContent('101');
  });

  it('refreshes immediately on r key (ignoring editable inputs), Refresh button, and refreshTrigger updates', async () => {
    const lexicon = createMockLexicon();

    const { rerender } = render(
      <div>
        <input aria-label="Search mock" type="text" />
        <ProfileDashboard
          storage={adapter}
          lexicon={lexicon}
          refreshTrigger={0}
          nowIso={NOW_ISO}
        />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('profile-total-tracked')).toHaveTextContent('0');
    });

    // Add a word in IndexedDB while dashboard is mounted
    await adapter.saveWordProgress(
      makeWordProgress({ lexemeId: 'benevolent__adj', stage: 'mastered', tierId: 'tier-01' }),
    );

    // Pressing 'r' inside an input must NOT refresh
    const input = screen.getByLabelText('Search mock');
    input.focus();
    fireEvent.keyDown(input, { key: 'r' });
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(screen.getByTestId('profile-total-tracked')).toHaveTextContent('0');

    // Pressing 'r' outside inputs MUST refresh immediately
    fireEvent.keyDown(window, { key: 'r' });
    await waitFor(() => {
      expect(screen.getByTestId('profile-total-tracked')).toHaveTextContent('1');
    });

    // Add another word and click Refresh button
    await adapter.saveWordProgress(
      makeWordProgress({ lexemeId: 'plain__adj', stage: 'known_baseline', tierId: 'tier-01' }),
    );
    fireEvent.click(screen.getByRole('button', { name: /Refresh/i }));
    await waitFor(() => {
      expect(screen.getByTestId('profile-total-tracked')).toHaveTextContent('2');
    });

    // Add a third word and bump refreshTrigger (simulating BackupPanel import)
    await adapter.saveWordProgress(
      makeWordProgress({ lexemeId: 'photosynthesis__noun', stage: 'struggled', tierId: 'tier-02' }),
    );
    rerender(
      <div>
        <input aria-label="Search mock" type="text" />
        <ProfileDashboard
          storage={adapter}
          lexicon={lexicon}
          refreshTrigger={1}
          nowIso={NOW_ISO}
        />
      </div>,
    );
    await waitFor(() => {
      expect(screen.getByTestId('profile-total-tracked')).toHaveTextContent('3');
    });
  });

  it('renders inline error with Retry when StorageAdapter fails and recovers on retry', async () => {
    const lexicon = createMockLexicon();
    const listSpy = vi
      .spyOn(adapter, 'listWordProgress')
      .mockResolvedValueOnce({
        ok: false,
        error: {
          code: 'TRANSACTION_FAILED',
          message: 'IndexedDB read failed',
          operation: 'listWordProgress',
        },
      });

    await adapter.saveWordProgress(
      makeWordProgress({ lexemeId: 'benevolent__adj', stage: 'mastered', tierId: 'tier-01' }),
    );

    render(<ProfileDashboard storage={adapter} lexicon={lexicon} nowIso={NOW_ISO} />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/IndexedDB read failed/);
    });

    // Retry succeeds against real IndexedDB
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(screen.getByTestId('profile-total-tracked')).toHaveTextContent('1');
    });
    expect(listSpy).toHaveBeenCalledTimes(2);
  });

  it('degrades gracefully on manifest or shard failure while keeping IndexedDB-derived counts visible', async () => {
    await adapter.saveWordProgress(
      makeWordProgress({ lexemeId: 'benevolent__adj', stage: 'mastered', tierId: 'tier-01' }),
    );
    await adapter.appendReviewEvent({
      id: 'evt-deg-1',
      lexemeId: 'benevolent__adj',
      kind: 'srs_review',
      occurredAt: '2026-12-29T10:00:00.000Z',
      correct: true,
      intervalDays: 14,
    });

    // Case 1: manifest fails completely
    const failingManifestLexicon = createMockLexicon({ failManifest: true });
    const { unmount } = render(
      <ProfileDashboard storage={adapter} lexicon={failingManifestLexicon} nowIso={NOW_ISO} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('profile-lexicon-warning')).toBeInTheDocument();
    });
    expect(screen.getByTestId('profile-lexicon-warning')).toHaveTextContent(/Manifest unavailable/i);
    expect(screen.getByTestId('profile-total-tracked')).toHaveTextContent('1');
    expect(screen.getByTestId('profile-count-mastered')).toHaveTextContent('1');
    expect(screen.getByTestId('profile-retention-14d')).toHaveTextContent('100%');
    expect(screen.getByTestId('profile-uncategorized-roots')).toHaveTextContent('1');
    unmount();

    // Case 2: manifest loads, shard tier-01 fails
    const failingShardLexicon = createMockLexicon({ failShards: new Set(['tier-01']) });
    render(<ProfileDashboard storage={adapter} lexicon={failingShardLexicon} nowIso={NOW_ISO} />);

    await waitFor(() => {
      expect(screen.getByTestId('profile-lexicon-warning')).toBeInTheDocument();
    });
    expect(screen.getByTestId('profile-lexicon-warning')).toHaveTextContent(/tier-01/);
    expect(screen.getByTestId('profile-total-tracked')).toHaveTextContent('1');
    expect(screen.getByTestId('profile-retention-14d')).toHaveTextContent('100%');
  });
});
