import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeProfileSnapshot } from '../../domain/profile.ts';
import type { MasteryStage, ReviewEvent, WordProgress } from '../../domain/types.ts';
import {
  LexiconLoader,
  type RawLexiconManifest,
  type RawShardLexeme,
} from '../../lexicon/index.ts';
import { useKeyBindings } from '../../shared/useKeyBindings.ts';
import { type StorageAdapter, createDexieStorageAdapter } from '../../storage/index.ts';
import { WordBankView } from './WordBankView.tsx';

const NOW_ISO = '2026-12-30T17:00:00.000Z';
const SHA_1 = 'a'.repeat(64);
const SHA_2 = 'b'.repeat(64);
const SHA_3 = 'c'.repeat(64);

function makeManifest(): RawLexiconManifest {
  return {
    schemaVersion: '1.0.0',
    lexiconVersion: '1.0.0+test1234',
    basePath: '/vocab-builder/lexicon/',
    shardSize: 5000,
    tierCount: 3,
    totalLemmas: 8,
    placementProbesPath: 'placement-probes.json',
    attributionPath: 'ATTRIBUTION.md',
    wordnetEnabled: false,
    coverage: {
      withExamples: 4,
      withDomains: 4,
      withRegisters: 4,
      withTags: 0,
      withRoots: 3,
    },
    shards: [
      {
        tier: 1,
        id: 'tier-01',
        url: 'shards/tier-01.json',
        wordCount: 4,
        rankStart: 1,
        rankEnd: 4,
        zipfMin: 5.5,
        zipfMax: 6.5,
        sha256: SHA_1,
        bytes: 400,
        gzipBytes: 200,
      },
      {
        tier: 2,
        id: 'tier-02',
        url: 'shards/tier-02.json',
        wordCount: 2,
        rankStart: 5,
        rankEnd: 6,
        zipfMin: 4.5,
        zipfMax: 5.0,
        sha256: SHA_2,
        bytes: 200,
        gzipBytes: 100,
      },
      {
        tier: 3,
        id: 'tier-03',
        url: 'shards/tier-03.json',
        wordCount: 2,
        rankStart: 7,
        rankEnd: 8,
        zipfMin: 3.5,
        zipfMax: 4.0,
        sha256: SHA_3,
        bytes: 200,
        gzipBytes: 100,
      },
    ],
  };
}

function makeShards(): Record<string, RawShardLexeme[]> {
  return {
    'tier-01': [
      {
        lexemeId: 'benevolent__adj',
        lemma: 'benevolent',
        normalizedLemma: 'benevolent',
        pos: 'adj',
        zipf: 5.6,
        rank: 1,
        tier: 1,
        definition: 'Well meaning and kindly.',
        examples: ['A benevolent mentor supported the team.'],
        domains: ['ethics'],
        registers: ['formal'],
        tags: [],
        roots: ['bene', 'vol'],
        ipa: null,
      },
      {
        lexemeId: 'lucid__adj',
        lemma: 'lucid',
        normalizedLemma: 'lucid',
        pos: 'adj',
        zipf: 5.7,
        rank: 2,
        tier: 1,
        definition: 'Expressed clearly; easy to understand.',
        examples: ['She gave a lucid explanation of the protocol.'],
        domains: ['rhetoric'],
        registers: ['literary'],
        tags: [],
        roots: ['luc'],
        ipa: null,
      },
      {
        lexemeId: 'candor__noun',
        lemma: 'candor',
        normalizedLemma: 'candor',
        pos: 'noun',
        zipf: 5.5,
        rank: 3,
        tier: 1,
        definition: 'The quality of being open and honest.',
        examples: ['His candor earned everyone’s trust.'],
        domains: ['social'],
        registers: ['neutral'],
        tags: [],
        roots: [],
        ipa: null,
      },
      {
        lexemeId: 'zenith__noun',
        lemma: 'zenith',
        normalizedLemma: 'zenith',
        pos: 'noun',
        zipf: 5.5,
        rank: 4,
        tier: 1,
        definition: 'The time at which something is most powerful.',
        examples: ['At the zenith of her career.'],
        domains: ['astronomy'],
        registers: ['literary'],
        tags: [],
        roots: [],
        ipa: null,
      },
    ],
    'tier-02': [
      {
        lexemeId: 'ephemeral__adj',
        lemma: 'ephemeral',
        normalizedLemma: 'ephemeral',
        pos: 'adj',
        zipf: 4.8,
        rank: 5,
        tier: 2,
        definition: 'Lasting for a very short time.',
        examples: ['Ephemeral blossoms fade quickly.'],
        domains: ['botany'],
        registers: ['academic'],
        tags: [],
        roots: ['hemer'],
        ipa: null,
      },
      {
        lexemeId: 'mitigate__verb',
        lemma: 'mitigate',
        normalizedLemma: 'mitigate',
        pos: 'verb',
        zipf: 4.9,
        rank: 6,
        tier: 2,
        definition: 'Make less severe or painful.',
        examples: ['Steps to mitigate risk.'],
        domains: ['law'],
        registers: ['formal'],
        tags: [],
        roots: [],
        ipa: null,
      },
    ],
    'tier-03': [
      {
        lexemeId: 'recondite__adj',
        lemma: 'recondite',
        normalizedLemma: 'recondite',
        pos: 'adj',
        zipf: 3.7,
        rank: 7,
        tier: 3,
        definition: 'Little known; abstruse.',
        examples: ['Recondite footnotes filled the margin.'],
        domains: ['philosophy'],
        registers: ['archaic'],
        tags: [],
        roots: ['cond'],
        ipa: null,
      },
      {
        lexemeId: 'verisimilitude__noun',
        lemma: 'verisimilitude',
        normalizedLemma: 'verisimilitude',
        pos: 'noun',
        zipf: 3.6,
        rank: 8,
        tier: 3,
        definition: 'The appearance of being true or real.',
        examples: ['Fine detail adds verisimilitude.'],
        domains: ['literature'],
        registers: ['academic'],
        tags: [],
        roots: ['ver', 'simil'],
        ipa: null,
      },
    ],
  };
}

function makeMockLexicon(options?: {
  shards?: Record<string, RawShardLexeme[]>;
  failShardOnce?: string;
  failShardAlways?: string;
  manifest?: RawLexiconManifest;
}): { loader: LexiconLoader; requestedUrls: string[] } {
  const requestedUrls: string[] = [];
  const manifest = options?.manifest ?? makeManifest();
  const shards = options?.shards ?? makeShards();
  let failedOnce = false;

  const fetchImpl: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    requestedUrls.push(url);

    if (url.endsWith('/manifest.json')) {
      return new Response(JSON.stringify(manifest), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    const shardMatch = /\/shards\/(tier-\d+)\.json$/.exec(url);
    const tierId = shardMatch?.[1];
    if (tierId !== undefined) {
      if (options?.failShardAlways === tierId) {
        return new Response('server error', { status: 500 });
      }
      if (options?.failShardOnce === tierId && !failedOnce) {
        failedOnce = true;
        return new Response('temporary failure', { status: 503 });
      }
      const payload = shards[tierId];
      if (payload !== undefined) {
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
    }

    return new Response('not found', { status: 404 });
  };

  return {
    loader: new LexiconLoader({
      baseUrl: '/vocab-builder/lexicon/',
      fetchImpl,
    }),
    requestedUrls,
  };
}

function makeWordProgress(
  lexemeId: string,
  tierId: string,
  stage: MasteryStage,
  overrides?: Partial<WordProgress>,
): WordProgress {
  return {
    lexemeId,
    tierId,
    stage,
    correctCount: 0,
    incorrectCount: 0,
    recognitionPassCount: 0,
    recallPassCount: 0,
    srsReviewPassCount: 0,
    skipKnownCount: 0,
    flaggedKnown: false,
    flaggedStruggled: false,
    updatedAt: '2026-12-20T12:00:00.000Z',
    ...overrides,
  };
}

describe('WordBankView (E05-S3)', () => {
  let storage: StorageAdapter;
  let dbCounter = 0;

  beforeEach(() => {
    dbCounter += 1;
    storage = createDexieStorageAdapter({
      dbName: `word-bank-test-${dbCounter}`,
      indexedDB: new IDBFactory(),
      IDBKeyRange,
    });
  });

  afterEach(async () => {
    await storage.close();
  });

  it('filters by stage (including manual flags), paginates at 50 rows, and lazily loads only selected unseen shard (E05-REQ-19)', async () => {
    const bulk: WordProgress[] = [
      makeWordProgress('benevolent__adj', 'tier-01', 'mastered', {
        correctCount: 4,
        incorrectCount: 1,
        srs: {
          due: '2027-01-10T00:00:00.000Z',
          stability: 12,
          difficulty: 4.5,
          elapsedDays: 5,
          scheduledDays: 14,
          reps: 3,
          lapses: 0,
          state: 2,
        },
      }),
      makeWordProgress('lucid__adj', 'tier-01', 'known_baseline'),
      makeWordProgress('candor__noun', 'tier-01', 'recognition', { flaggedKnown: true }),
      makeWordProgress('ephemeral__adj', 'tier-02', 'recall', { flaggedStruggled: true }),
      makeWordProgress('mitigate__verb', 'tier-02', 'struggled'),
    ];

    for (let i = 1; i <= 50; i += 1) {
      const padded = String(i).padStart(2, '0');
      bulk.push(makeWordProgress(`filler_${padded}__noun`, 'tier-01', 'introducing'));
    }

    const saveRes = await storage.bulkSaveWordProgress(bulk);
    expect(saveRes.ok).toBe(true);

    const { loader, requestedUrls } = makeMockLexicon();
    render(<WordBankView storage={storage} lexicon={loader} nowIso={NOW_ISO} />);

    // Wait for initial load and verify 50-row cap on page 1 of 55 rows
    expect(await screen.findByText(/Showing 1–50 of 55 words \(Page 1 of 2\)/i)).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(51); // 1 header + 50 data rows

    // tier-03 shard must NOT have been fetched eagerly
    expect(requestedUrls.some((url) => url.endsWith('/shards/tier-03.json'))).toBe(false);

    // Go to page 2 -> 5 rows
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText(/Showing 51–55 of 55 words \(Page 2 of 2\)/i)).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(6);

    // Filter: Known (known_baseline OR flaggedKnown => lucid + candor = 2)
    await userEvent.click(screen.getByRole('button', { name: /Known/i }));
    expect(screen.getByRole('button', { name: /lucid/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /candor/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /benevolent/i })).not.toBeInTheDocument();

    // Filter: Struggled (struggled OR flaggedStruggled => ephemeral + mitigate = 2)
    await userEvent.click(screen.getByRole('button', { name: /Struggled/i }));
    expect(screen.getByRole('button', { name: /ephemeral/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /mitigate/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /lucid/i })).not.toBeInTheDocument();

    // Filter: Learning (introducing/recognition/recall => 50 filler + candor + ephemeral = 52)
    await userEvent.click(screen.getByRole('button', { name: /Learning/i }));
    expect(screen.getByText(/Showing 1–50 of 52 words \(Page 1 of 2\)/i)).toBeInTheDocument();

    // Filter: Mastered (benevolent = 1)
    await userEvent.click(screen.getByRole('button', { name: /Mastered/i }));
    expect(screen.getByRole('button', { name: /benevolent/i })).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(2);

    // Filter: Unseen -> select tier-03 explicitly and confirm lazy single-shard load
    await userEvent.click(screen.getByRole('button', { name: /Unseen/i }));
    // Still tier-01 by default (zenith is unseen in tier-01)
    expect(await screen.findByRole('button', { name: /zenith/i })).toBeInTheDocument();
    expect(requestedUrls.some((url) => url.endsWith('/shards/tier-03.json'))).toBe(false);

    const tierSelect = screen.getByLabelText(/Unseen tier shard/i);
    await userEvent.selectOptions(tierSelect, 'tier-03');
    expect(await screen.findByRole('button', { name: /recondite/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /verisimilitude/i })).toBeInTheDocument();
    expect(requestedUrls.filter((url) => url.endsWith('/shards/tier-03.json'))).toHaveLength(1);
  });

  it('searches case-insensitively by lemma, definition, domain, register, and root and supports clear filters (E05-REQ-20)', async () => {
    await storage.bulkSaveWordProgress([
      makeWordProgress('benevolent__adj', 'tier-01', 'mastered'),
      makeWordProgress('lucid__adj', 'tier-01', 'recognition'),
      makeWordProgress('ephemeral__adj', 'tier-02', 'recall'),
    ]);

    const { loader } = makeMockLexicon();
    render(<WordBankView storage={storage} lexicon={loader} nowIso={NOW_ISO} />);
    await screen.findByRole('button', { name: /benevolent/i });

    const searchInput = screen.getByRole('searchbox');

    // Lemma
    fireEvent.change(searchInput, { target: { value: 'BENEV' } });
    expect(screen.getByRole('button', { name: /benevolent/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /lucid/i })).not.toBeInTheDocument();

    // Definition substring
    fireEvent.change(searchInput, { target: { value: 'VERY SHORT TIME' } });
    expect(screen.getByRole('button', { name: /ephemeral/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /benevolent/i })).not.toBeInTheDocument();

    // Domain
    fireEvent.change(searchInput, { target: { value: 'RHETORIC' } });
    expect(screen.getByRole('button', { name: /lucid/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /ephemeral/i })).not.toBeInTheDocument();

    // Register
    fireEvent.change(searchInput, { target: { value: 'ACADEMIC' } });
    expect(screen.getByRole('button', { name: /ephemeral/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /lucid/i })).not.toBeInTheDocument();

    // Root
    fireEvent.change(searchInput, { target: { value: 'VOL' } });
    expect(screen.getByRole('button', { name: /benevolent/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /ephemeral/i })).not.toBeInTheDocument();

    // Tier filter narrows further
    fireEvent.change(searchInput, { target: { value: '' } });
    await userEvent.selectOptions(screen.getByLabelText(/Tier filter/i), 'tier-02');
    expect(screen.getByRole('button', { name: /ephemeral/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /benevolent/i })).not.toBeInTheDocument();

    // Zero-match empty state + Clear filters
    fireEvent.change(searchInput, { target: { value: 'nonexistent-xyzzy' } });
    expect(screen.getByText(/No words match your current search and filters/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByRole('button', { name: /benevolent/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /lucid/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /ephemeral/i })).toBeInTheDocument();
  });

  it('opens detail panel showing lexical metadata, SRS due date, counts, and chronological ReviewEvent history (E05-REQ-21)', async () => {
    await storage.saveWordProgress(
      makeWordProgress('benevolent__adj', 'tier-01', 'mastered', {
        correctCount: 5,
        incorrectCount: 2,
        recognitionPassCount: 1,
        recallPassCount: 2,
        srsReviewPassCount: 2,
        skipKnownCount: 0,
        srs: {
          due: '2027-01-15T08:30:00.000Z',
          stability: 15,
          difficulty: 4,
          elapsedDays: 6,
          scheduledDays: 16,
          reps: 4,
          lapses: 1,
          state: 2,
        },
      }),
    );

    // Insert events out of order to confirm chronological sort
    await storage.appendReviewEvent({
      lexemeId: 'benevolent__adj',
      kind: 'srs_review',
      occurredAt: '2026-12-25T10:00:00.000Z',
      correct: true,
      rating: 3,
      intervalDays: 16,
      stageBefore: 'recall',
      stageAfter: 'mastered',
    });
    await storage.appendReviewEvent({
      lexemeId: 'benevolent__adj',
      kind: 'recognition',
      occurredAt: '2026-12-10T10:00:00.000Z',
      correct: true,
      stageBefore: 'introducing',
      stageAfter: 'recognition',
    });

    const { loader } = makeMockLexicon();
    render(<WordBankView storage={storage} lexicon={loader} nowIso={NOW_ISO} />);

    const rowBtn = await screen.findByRole('button', { name: /benevolent/i });
    await userEvent.click(rowBtn);

    const detail = await screen.findByTestId('word-bank-detail');
    expect(within(detail).getByText('Well meaning and kindly.')).toBeInTheDocument();
    expect(within(detail).getByText('A benevolent mentor supported the team.')).toBeInTheDocument();
    expect(within(detail).getByText('#1 · 5.60')).toBeInTheDocument();
    expect(within(detail).getByText('ethics')).toBeInTheDocument();
    expect(within(detail).getByText('formal')).toBeInTheDocument();
    expect(within(detail).getByText('bene, vol')).toBeInTheDocument();
    expect(within(detail).getByText('2027-01-15 08:30:00 UTC')).toBeInTheDocument();
    expect(within(detail).getByText('5 correct / 2 incorrect')).toBeInTheDocument();

    const detailHistorySection = within(detail).getByRole('heading', {
      name: 'Review event history',
    }).parentElement;
    expect(detailHistorySection).not.toBeNull();
    const orderedItems = within(detailHistorySection as HTMLElement).getAllByRole('listitem');
    expect(orderedItems).toHaveLength(2);
    expect(orderedItems[0]).toHaveTextContent('recognition');
    expect(orderedItems[1]).toHaveTextContent('srs_review');
  });

  it('resets a mastered word to introducing and unseen, clearing SRS/flags and appending immutable manual_reset events (E05-REQ-22)', async () => {
    await storage.saveWordProgress(
      makeWordProgress('benevolent__adj', 'tier-01', 'mastered', {
        correctCount: 6,
        incorrectCount: 1,
        flaggedKnown: true,
        srs: {
          due: '2027-02-01T00:00:00.000Z',
          stability: 20,
          difficulty: 3.5,
          elapsedDays: 10,
          scheduledDays: 30,
          reps: 5,
          lapses: 0,
          state: 2,
        },
      }),
    );
    const priorEvent = await storage.appendReviewEvent({
      lexemeId: 'benevolent__adj',
      kind: 'srs_review',
      occurredAt: '2026-12-18T12:00:00.000Z',
      correct: true,
      rating: 4,
      intervalDays: 30,
      stageBefore: 'recall',
      stageAfter: 'mastered',
    });
    expect(priorEvent.ok).toBe(true);

    const onMutated = vi.fn();
    const { loader } = makeMockLexicon();
    render(
      <WordBankView storage={storage} lexicon={loader} onMutated={onMutated} nowIso={NOW_ISO} />,
    );

    await userEvent.click(await screen.findByRole('button', { name: /benevolent/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Reset to introducing' }));

    await waitFor(async () => {
      const wp = await storage.getWordProgress('benevolent__adj');
      expect(wp.ok && wp.value?.stage).toBe('introducing');
      expect(wp.ok && wp.value?.srs).toBeUndefined();
      expect(wp.ok && wp.value?.flaggedKnown).toBe(false);
      expect(wp.ok && wp.value?.flaggedStruggled).toBe(false);
      expect(wp.ok && wp.value?.correctCount).toBe(6);
      expect(wp.ok && wp.value?.incorrectCount).toBe(1);
    });

    await userEvent.click(screen.getByRole('button', { name: 'Reset to unseen' }));

    await waitFor(async () => {
      const wp = await storage.getWordProgress('benevolent__adj');
      expect(wp.ok && wp.value?.stage).toBe('unseen');
      expect(wp.ok && wp.value?.srs).toBeUndefined();
      expect(wp.ok && wp.value?.flaggedKnown).toBe(false);
      expect(wp.ok && wp.value?.flaggedStruggled).toBe(false);
    });

    const eventsRes = await storage.getReviewEventsByLexeme('benevolent__adj');
    expect(eventsRes.ok).toBe(true);
    if (!eventsRes.ok) return;
    expect(eventsRes.value).toHaveLength(3);
    const sorted = [...eventsRes.value].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
    expect(sorted[0]?.kind).toBe('srs_review'); // prior event preserved
    const manualEvents = eventsRes.value.filter((e) => e.kind === 'manual_reset');
    expect(manualEvents).toHaveLength(2);
    expect(
      manualEvents.some((e) => e.stageBefore === 'mastered' && e.stageAfter === 'introducing'),
    ).toBe(true);
    expect(
      manualEvents.some((e) => e.stageBefore === 'introducing' && e.stageAfter === 'unseen'),
    ).toBe(true);
    expect(onMutated).toHaveBeenCalledTimes(2);
  });

  it('flags an unseen word as known and a learning word as struggled, reconciling immediately with computeProfileSnapshot (E05-REQ-23, E05-REQ-24)', async () => {
    await storage.bulkSaveWordProgress([
      makeWordProgress('lucid__adj', 'tier-01', 'known_baseline'),
      makeWordProgress('ephemeral__adj', 'tier-02', 'recognition'),
    ]);
    await storage.appendReviewEvent({
      lexemeId: 'lucid__adj',
      kind: 'placement_know',
      occurredAt: '2026-12-01T12:00:00.000Z',
      stageBefore: 'unseen',
      stageAfter: 'known_baseline',
    });

    const { loader } = makeMockLexicon();
    render(<WordBankView storage={storage} lexicon={loader} nowIso={NOW_ISO} />);

    // 1. Flag an unseen word (zenith__noun) lacking a prior WordProgress row as known
    await userEvent.click(await screen.findByRole('button', { name: /Unseen/i }));
    await userEvent.click(await screen.findByRole('button', { name: /zenith/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Flag known' }));

    await waitFor(async () => {
      const wp = await storage.getWordProgress('zenith__noun');
      expect(wp.ok && wp.value?.stage).toBe('known_baseline');
      expect(wp.ok && wp.value?.flaggedKnown).toBe(true);
      expect(wp.ok && wp.value?.flaggedStruggled).toBe(false);
    });

    // 2. Switch to Learning, reset lucid from known? First flag ephemeral as struggled
    await userEvent.click(screen.getByRole('button', { name: /Learning/i }));
    await userEvent.click(await screen.findByRole('button', { name: /ephemeral/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Flag struggled' }));

    await waitFor(async () => {
      const wp = await storage.getWordProgress('ephemeral__adj');
      expect(wp.ok && wp.value?.stage).toBe('struggled');
      expect(wp.ok && wp.value?.flaggedStruggled).toBe(true);
      expect(wp.ok && wp.value?.flaggedKnown).toBe(false);
    });

    // 3. Reset known_baseline word (lucid) to introducing
    const stageGroup = screen.getByRole('group', { name: 'Filter by mastery stage' });
    await userEvent.click(within(stageGroup).getByRole('button', { name: /Known/i }));
    await userEvent.click(await screen.findByRole('button', { name: /lucid/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Reset to introducing' }));

    await waitFor(async () => {
      const wp = await storage.getWordProgress('lucid__adj');
      expect(wp.ok && wp.value?.stage).toBe('introducing');
    });

    // Round-trip into computeProfileSnapshot directly from IndexedDB records
    const [allProgress, allEvents, allRuns, allSessions] = await Promise.all([
      storage.listWordProgress(),
      storage.listReviewEvents(),
      storage.listPlacementRuns(),
      storage.listStudySessions(),
    ]);
    expect(allProgress.ok && allEvents.ok && allRuns.ok && allSessions.ok).toBe(true);
    if (!allProgress.ok || !allEvents.ok || !allRuns.ok || !allSessions.ok) return;

    const snapshot = computeProfileSnapshot({
      wordProgress: allProgress.value,
      reviewEvents: allEvents.value,
      placementRuns: allRuns.value,
      studySessions: allSessions.value,
      nowIso: NOW_ISO,
    });

    expect(snapshot.knownBaselineCount).toBe(1); // zenith
    expect(snapshot.learningCount).toBe(1); // lucid
    expect(snapshot.struggledCount).toBe(1); // ephemeral

    const lucidEvents = allEvents.value.filter((e) => e.lexemeId === 'lucid__adj');
    expect(lucidEvents.some((e) => e.kind === 'placement_know')).toBe(true);
    expect(
      lucidEvents.some(
        (e) =>
          e.kind === 'manual_reset' &&
          e.stageBefore === 'known_baseline' &&
          e.stageAfter === 'introducing',
      ),
    ).toBe(true);
    expect(
      allEvents.value.some(
        (e) =>
          e.lexemeId === 'zenith__noun' &&
          e.kind === 'manual_flag_known' &&
          e.stageBefore === 'unseen' &&
          e.stageAfter === 'known_baseline',
      ),
    ).toBe(true);
    expect(
      allEvents.value.some(
        (e) =>
          e.lexemeId === 'ephemeral__adj' &&
          e.kind === 'manual_flag_struggled' &&
          e.stageBefore === 'recognition' &&
          e.stageAfter === 'struggled',
      ),
    ).toBe(true);
  });

  it('supports full keyboard navigation while preventing route shortcuts inside search input (E05-REQ-25)', async () => {
    await storage.bulkSaveWordProgress([
      makeWordProgress('benevolent__adj', 'tier-01', 'mastered'),
      makeWordProgress('candor__noun', 'tier-01', 'introducing'),
      makeWordProgress('lucid__adj', 'tier-01', 'recognition'),
    ]);

    const onRouteShortcut = vi.fn();
    function Harness() {
      useKeyBindings([
        { key: 'd', handler: () => onRouteShortcut('d') },
        { key: 's', handler: () => onRouteShortcut('s') },
        { key: 'b', handler: () => onRouteShortcut('b') },
      ]);
      return <WordBankView storage={storage} lexicon={loader} nowIso={NOW_ISO} />;
    }

    const { loader } = makeMockLexicon();
    render(<Harness />);
    await screen.findByRole('button', { name: /benevolent/i });

    const searchInput = screen.getByRole('searchbox');

    // `/` focuses search
    fireEvent.keyDown(document.body, { key: '/' });
    expect(searchInput).toHaveFocus();

    // Typing `dsb` inside search must NOT trigger route shortcuts
    await userEvent.type(searchInput, 'dsb');
    expect(searchInput).toHaveValue('dsb');
    expect(onRouteShortcut).not.toHaveBeenCalled();

    // `Escape` clears and blurs search
    fireEvent.keyDown(searchInput, { key: 'Escape' });
    expect(searchInput).toHaveValue('');
    expect(searchInput).not.toHaveFocus();

    // `ArrowDown` and `j` move row focus across visible rows (alphabetical: benevolent -> candor -> lucid)
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect(screen.getByRole('button', { name: /benevolent/i })).toHaveFocus();

    fireEvent.keyDown(document.body, { key: 'j' });
    expect(screen.getByRole('button', { name: /candor/i })).toHaveFocus();

    fireEvent.keyDown(document.body, { key: 'k' });
    expect(screen.getByRole('button', { name: /benevolent/i })).toHaveFocus();

    // `Enter` opens detail panel
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByTestId('word-bank-detail')).toBeInTheDocument();

    // `Escape` closes detail panel and restores focus to the row button
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByTestId('word-bank-detail')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /benevolent/i })).toHaveFocus();
  });

  it('does not append ReviewEvent or mutate row state when saveWordProgress fails (E05-REQ-26)', async () => {
    await storage.saveWordProgress(makeWordProgress('benevolent__adj', 'tier-01', 'mastered'));

    const appendSpy = vi.spyOn(storage, 'appendReviewEvent');
    const saveSpy = vi.spyOn(storage, 'saveWordProgress').mockResolvedValueOnce({
      ok: false,
      error: {
        code: 'QUOTA_EXCEEDED',
        message: 'Disk quota exceeded',
        operation: 'saveWordProgress',
      },
    });

    const { loader } = makeMockLexicon();
    render(<WordBankView storage={storage} lexicon={loader} nowIso={NOW_ISO} />);

    await userEvent.click(await screen.findByRole('button', { name: /benevolent/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Reset to introducing' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Disk quota exceeded/i);
    expect(appendSpy).not.toHaveBeenCalled();

    saveSpy.mockRestore();
    const wp = await storage.getWordProgress('benevolent__adj');
    expect(wp.ok && wp.value?.stage).toBe('mastered');
    const detail = screen.getByTestId('word-bank-detail');
    expect(within(detail).getByText('Mastered')).toBeInTheDocument();
  });

  it('surfaces explicit partial-write alert with retry when appendReviewEvent fails after saveWordProgress succeeds (E05-REQ-26)', async () => {
    await storage.saveWordProgress(makeWordProgress('benevolent__adj', 'tier-01', 'mastered'));

    const originalAppend = storage.appendReviewEvent.bind(storage);
    let failNext = true;
    const appendSpy = vi
      .spyOn(storage, 'appendReviewEvent')
      .mockImplementation(async (input) => {
        if (failNext) {
          failNext = false;
          return {
            ok: false,
            error: {
              code: 'TRANSACTION_FAILED',
              message: 'Event store temporarily locked',
              operation: 'appendReviewEvent',
            },
          };
        }
        return originalAppend(input);
      });

    const onNavigate = vi.fn();
    const { loader } = makeMockLexicon();
    render(
      <WordBankView storage={storage} lexicon={loader} onNavigate={onNavigate} nowIso={NOW_ISO} />,
    );

    await userEvent.click(await screen.findByRole('button', { name: /benevolent/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Reset to introducing' }));

    const alert = await screen.findByTestId('partial-write-alert');
    expect(alert).toHaveTextContent(/Partial write warning/i);
    expect(alert).toHaveTextContent(/Event store temporarily locked/i);
    expect(within(alert).getByRole('link', { name: /Inspect backup/i })).toBeInTheDocument();

    // Retry audit event succeeds and clears the partial-write alert
    await userEvent.click(within(alert).getByRole('button', { name: 'Retry audit event' }));
    await waitFor(() => {
      expect(screen.queryByTestId('partial-write-alert')).not.toBeInTheDocument();
    });

    const eventsRes = await storage.getReviewEventsByLexeme('benevolent__adj');
    expect(eventsRes.ok).toBe(true);
    if (eventsRes.ok) {
      const recovered = eventsRes.value.filter(
        (e: ReviewEvent) => e.kind === 'manual_reset' && e.stageAfter === 'introducing',
      );
      expect(recovered).toHaveLength(1);
    }
    appendSpy.mockRestore();
  });

  it('keeps tracked rows visible by lexemeId when a shard fails to load and hydrates after retry (E05-REQ-26)', async () => {
    await storage.saveWordProgress(makeWordProgress('benevolent__adj', 'tier-01', 'mastered'));

    const { loader } = makeMockLexicon({ failShardOnce: 'tier-01' });
    render(<WordBankView storage={storage} lexicon={loader} nowIso={NOW_ISO} />);

    // Tracked word renders by lexemeId even though tier-01 failed
    expect(await screen.findByRole('button', { name: 'benevolent__adj' })).toBeInTheDocument();
    expect(screen.getByText(/Failed to load shard/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Retry shard tier-01/i }));
    expect(await screen.findByText('Well meaning and kindly.')).toBeInTheDocument();
    expect(screen.queryByText(/Failed to load shard/i)).not.toBeInTheDocument();
  });

  it('shows inline error with retry when listWordProgress fails (E05-REQ-26)', async () => {
    const originalList = storage.listWordProgress.bind(storage);
    let failOnce = true;
    vi.spyOn(storage, 'listWordProgress').mockImplementation(async () => {
      if (failOnce) {
        failOnce = false;
        return {
          ok: false,
          error: {
            code: 'DATABASE_CLOSED',
            message: 'Database connection closed',
            operation: 'listWordProgress',
          },
        };
      }
      return originalList();
    });

    await storage.saveWordProgress(makeWordProgress('lucid__adj', 'tier-01', 'known_baseline'));
    const { loader } = makeMockLexicon();
    render(<WordBankView storage={storage} lexicon={loader} nowIso={NOW_ISO} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(/Database connection closed/i);
    await userEvent.click(screen.getByRole('button', { name: /Retry loading word bank/i }));
    expect(await screen.findByRole('button', { name: /lucid/i })).toBeInTheDocument();
  });
});
