import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildRecognitionOptions } from '../../domain/mastery.ts';
import type {
  Lexeme,
  LexiconManifest,
  PlacementRun,
  StudySession,
  WordProgress,
} from '../../domain/types.ts';
import type { LexiconLoader, LexiconResult } from '../../lexicon/index.ts';
import { AppShell } from '../../shared/AppShell.tsx';
import type { AppRoute } from '../../shared/routes.ts';
import {
  createDexieStorageAdapter,
  type StorageAdapter,
  type StorageError,
} from '../../storage/index.ts';
import { StudyView } from './StudyView.tsx';

function makeLexeme(overrides: Partial<Lexeme> & Pick<Lexeme, 'id' | 'lemma'>): Lexeme {
  return {
    pos: 'adj',
    frequencyRank: 1000,
    zipf: 4.0,
    tierId: 'tier-01',
    definitions: [`definition of ${overrides.lemma}`],
    registers: [],
    domains: [],
    roots: [],
    lexiconVersion: 'test-v1',
    ...overrides,
  };
}

const TIER1_LEXEMES: Lexeme[] = [
  makeLexeme({
    id: 'perspicacious__adj',
    lemma: 'perspicacious',
    pos: 'adj',
    frequencyRank: 101,
    definitions: ['Having a ready insight into things', 'Mentally sharp and discerning'],
    example: 'Her perspicacious critique solved the design flaw immediately.',
    registers: ['formal'],
    domains: ['rhetoric'],
    roots: ['Latin per-', 'Latin specere'],
  }),
  makeLexeme({
    id: 'lucid__adj',
    lemma: 'lucid',
    pos: 'adj',
    frequencyRank: 102,
    definitions: ['Expressed clearly; easy to understand'],
  }),
  makeLexeme({
    id: 'astute__adj',
    lemma: 'astute',
    pos: 'adj',
    frequencyRank: 103,
    definitions: ['Accurately assessing situations or people'],
  }),
  makeLexeme({
    id: 'terse__adj',
    lemma: 'terse',
    pos: 'adj',
    frequencyRank: 104,
    definitions: ['Sparing in the use of words; abrupt'],
  }),
];

const TIER4_LEXEMES: Lexeme[] = [
  makeLexeme({
    id: 'ephemeral__adj',
    lemma: 'ephemeral',
    pos: 'adj',
    frequencyRank: 4001,
    tierId: 'tier-04',
    definitions: ['Lasting for a very short time'],
    roots: ['Greek epi-', 'Greek hemera'],
  }),
  makeLexeme({
    id: 'laconic__adj',
    lemma: 'laconic',
    pos: 'adj',
    frequencyRank: 4002,
    tierId: 'tier-04',
    definitions: ['Using very few words'],
  }),
  makeLexeme({
    id: 'verbose__adj',
    lemma: 'verbose',
    pos: 'adj',
    frequencyRank: 4003,
    tierId: 'tier-04',
    definitions: ['Using more words than needed'],
  }),
  makeLexeme({
    id: 'candid__adj',
    lemma: 'candid',
    pos: 'adj',
    frequencyRank: 4004,
    tierId: 'tier-04',
    definitions: ['Truthful and straightforward'],
  }),
];

const TEST_MANIFEST: LexiconManifest = {
  schemaVersion: 1,
  lexiconVersion: 'test-v1',
  generatedAt: '2026-12-01T00:00:00.000Z',
  totalLemmas: 8,
  tiers: [
    {
      id: 'tier-01',
      index: 1,
      label: 'Tier 1',
      minRank: 1,
      maxRank: 1000,
      wordCount: 4,
      shardPath: 'shards/tier-01.json',
    },
    {
      id: 'tier-04',
      index: 4,
      label: 'Tier 4',
      minRank: 3001,
      maxRank: 4000,
      wordCount: 4,
      shardPath: 'shards/tier-04.json',
    },
  ],
  shards: [
    { tierId: 'tier-01', path: 'shards/tier-01.json', wordCount: 4, sha256: 'abc' },
    { tierId: 'tier-04', path: 'shards/tier-04.json', wordCount: 4, sha256: 'def' },
  ],
};

function createMockLexicon(options?: {
  shards?: Record<string, Lexeme[]>;
  manifestResult?: LexiconResult<LexiconManifest>;
  shardError?: Record<string, string>;
}): LexiconLoader & { loadedShards: string[]; loadManifestMock: ReturnType<typeof vi.fn> } {
  const shards = options?.shards ?? {
    'tier-01': TIER1_LEXEMES,
    'tier-04': TIER4_LEXEMES,
  };
  const loadedShards: string[] = [];

  const loadManifestMock = vi.fn(async () => {
    if (options?.manifestResult) return options.manifestResult;
    return { ok: true as const, value: TEST_MANIFEST };
  });

  const loadShardMock = vi.fn(async (tierId: string): Promise<LexiconResult<Lexeme[]>> => {
    loadedShards.push(tierId);
    const errMsg = options?.shardError?.[tierId];
    if (errMsg) {
      return {
        ok: false,
        error: {
          code: 'HTTP_ERROR',
          url: `/vocab-builder/lexicon/shards/${tierId}.json`,
          message: errMsg,
          status: 404,
        },
      };
    }
    const entries = shards[tierId];
    if (!entries) {
      return {
        ok: false,
        error: {
          code: 'SHARD_NOT_FOUND',
          url: `/vocab-builder/lexicon/shards/${tierId}.json`,
          message: `Missing shard ${tierId}`,
        },
      };
    }
    return { ok: true, value: entries };
  });

  return {
    loadedShards,
    loadManifestMock,
    loadManifest: loadManifestMock,
    loadShard: loadShardMock,
    loadPlacementProbes: vi.fn(),
    clearCache: vi.fn(),
  } as unknown as LexiconLoader & {
    loadedShards: string[];
    loadManifestMock: ReturnType<typeof vi.fn>;
  };
}

function makeClock(startIso = '2026-12-30T12:00:00.000Z', stepMs = 5000): () => string {
  let current = Date.parse(startIso);
  return () => {
    const iso = new Date(current).toISOString();
    current += stepMs;
    return iso;
  };
}

function findOptionKeyForLemma(target: Lexeme, pool: Lexeme[], lemma: string): string {
  const options = buildRecognitionOptions(target, pool, 4);
  const idx = options.findIndex((opt) => opt.lemma === lemma);
  if (idx === -1) throw new Error(`Option "${lemma}" not found`);
  return String(idx + 1);
}

describe('StudyView (#/study)', () => {
  let adapter: StorageAdapter;
  let dbName: string;
  let localStorageSetSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    dbName = `study-test-${crypto.randomUUID()}`;
    adapter = createDexieStorageAdapter({ dbName, indexedDB, IDBKeyRange });
    localStorageSetSpy = vi.spyOn(Storage.prototype, 'setItem');
  });

  afterEach(async () => {
    localStorageSetSpy.mockRestore();
    await adapter.close();
  });

  it('falls back to tier-01 when unplaced, loads only tier-01, and launches burst with Enter (E04-REQ-13)', async () => {
    const user = userEvent.setup();
    const lexicon = createMockLexicon();
    const clock = makeClock();

    render(<StudyView storage={adapter} lexicon={lexicon} now={clock} burstSize={1} />);

    expect(await screen.findByText('Tier 1')).toBeInTheDocument();
    expect(screen.getByText('0 due reviews')).toBeInTheDocument();
    expect(lexicon.loadedShards).toEqual(['tier-01']);

    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: 'perspicacious' })).toBeInTheDocument();
    expect(localStorageSetSpy).not.toHaveBeenCalled();
  });

  it('uses latest completed PlacementRun.startingTierId and loads only that shard (E04-REQ-13)', async () => {
    const olderRun: PlacementRun = {
      id: 'run-1',
      status: 'completed',
      startedAt: '2026-12-20T10:00:00.000Z',
      completedAt: '2026-12-20T10:03:00.000Z',
      itemCount: 15,
      startingTierId: 'tier-01',
      bandConfidences: [],
    };
    const latestRun: PlacementRun = {
      id: 'run-2',
      status: 'completed',
      startedAt: '2026-12-25T10:00:00.000Z',
      completedAt: '2026-12-25T10:03:00.000Z',
      itemCount: 15,
      startingTierId: 'tier-04',
      bandConfidences: [],
    };
    const abandonedRun: PlacementRun = {
      id: 'run-3',
      status: 'abandoned',
      startedAt: '2026-12-28T10:00:00.000Z',
      itemCount: 5,
      startingTierId: 'tier-01',
      bandConfidences: [],
    };
    await adapter.savePlacementRun(olderRun);
    await adapter.savePlacementRun(latestRun);
    await adapter.savePlacementRun(abandonedRun);

    const lexicon = createMockLexicon();
    render(<StudyView storage={adapter} lexicon={lexicon} now={makeClock()} burstSize={1} />);

    expect(await screen.findByText('Tier 4')).toBeInTheDocument();
    expect(lexicon.loadedShards).toEqual(['tier-04']);
    expect(screen.getByText('1 new word queued')).toBeInTheDocument();
  });

  it('renders full teach metadata, omits empty roots/example cleanly, and handles skip_known via k (E04-REQ-14)', async () => {
    const user = userEvent.setup();
    const lexicon = createMockLexicon();
    const clock = makeClock();

    render(<StudyView storage={adapter} lexicon={lexicon} now={clock} burstSize={2} />);
    await screen.findByText('Tier 1');
    await user.keyboard('{Enter}');

    // First word: full metadata
    expect(await screen.findByRole('heading', { name: 'perspicacious' })).toBeInTheDocument();
    expect(screen.getByText('adjective')).toBeInTheDocument();
    expect(screen.getByText('Having a ready insight into things')).toBeInTheDocument();
    expect(
      screen.getByText('Her perspicacious critique solved the design flaw immediately.'),
    ).toBeInTheDocument();
    expect(screen.getByText('formal')).toBeInTheDocument();
    expect(screen.getByText('rhetoric')).toBeInTheDocument();
    expect(screen.getByText(/Latin per-, Latin specere/)).toBeInTheDocument();

    // Skip as already known via `k`
    await user.keyboard('k');

    // Second word: roots empty, no example, no tags
    expect(await screen.findByRole('heading', { name: 'lucid' })).toBeInTheDocument();
    expect(screen.queryByText(/Roots:/)).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Tags' })).not.toBeInTheDocument();
    expect(screen.queryByRole('blockquote')).not.toBeInTheDocument();

    const progress = await adapter.getWordProgress('perspicacious__adj');
    expect(progress.ok && progress.value?.stage).toBe('known_baseline');
    const events = await adapter.getReviewEventsByLexeme('perspicacious__adj');
    expect(events.ok && events.value[0]?.kind).toBe('skip_known');
  });

  it('completes teach -> recognition -> recall (exact) keyboard-only with IndexedDB persistence (E04-REQ-15..19)', async () => {
    const user = userEvent.setup();
    const lexicon = createMockLexicon();
    const clock = makeClock('2026-12-30T12:00:00.000Z', 10_000);

    render(<StudyView storage={adapter} lexicon={lexicon} now={clock} burstSize={1} />);
    await screen.findByText('Tier 1');
    await user.keyboard('{Enter}');

    // Teach
    expect(await screen.findByRole('heading', { name: 'perspicacious' })).toBeInTheDocument();
    await user.keyboard('{Enter}');

    // Recognition
    expect(await screen.findByRole('group', { name: 'Recognition options' })).toBeInTheDocument();
    const correctKey = findOptionKeyForLemma(TIER1_LEXEMES[0]!, TIER1_LEXEMES, 'perspicacious');
    await user.keyboard(correctKey);
    expect(await screen.findByText(/Correct —/)).toBeInTheDocument();
    await user.keyboard('{Enter}');

    // Recall (auto-focused input)
    const input = await screen.findByLabelText('Type the word');
    expect(input).toHaveFocus();
    await user.keyboard('perspicacious{Enter}');

    // Rating previews shown
    const ratingGroup = await screen.findByRole('group', { name: 'FSRS rating' });
    expect(within(ratingGroup).getByRole('button', { name: /Again/ })).toBeInTheDocument();
    expect(within(ratingGroup).getByRole('button', { name: /Hard/ })).toBeInTheDocument();
    expect(within(ratingGroup).getByRole('button', { name: /Good/ })).toBeInTheDocument();
    expect(within(ratingGroup).getByRole('button', { name: /Easy/ })).toBeInTheDocument();

    // Confirm suggested rating (Good = 3) with Enter
    await user.keyboard('{Enter}');

    // Summary screen
    expect(await screen.findByRole('heading', { name: 'Burst complete' })).toBeInTheDocument();
    expect(screen.getByTestId('burst-duration')).toHaveTextContent(/\d+ ms/);
    expect(screen.getByRole('link', { name: 'View Profile' })).toHaveAttribute('href', '#/profile');
    expect(screen.getByRole('link', { name: 'Back to Home' })).toHaveAttribute('href', '#/');
    expect(screen.getByRole('button', { name: 'Start Another Burst' })).toBeInTheDocument();

    // Verify IndexedDB persistence (INV-1)
    const sessions = await adapter.listCompletedStudySessions();
    expect(sessions.ok && sessions.value).toHaveLength(1);
    const savedSession = sessions.ok ? sessions.value[0] : undefined;
    expect(savedSession?.status).toBe('completed');
    expect(savedSession?.completedAt).toBeDefined();
    expect(savedSession?.durationMs).toBeGreaterThanOrEqual(0);

    const events = await adapter.getReviewEventsByLexeme('perspicacious__adj');
    expect(events.ok).toBe(true);
    if (events.ok) {
      expect(events.value.map((e) => e.kind)).toEqual(['teach_view', 'recognition', 'recall']);
      const recallEv = events.value[2];
      expect(recallEv?.rating).toBe(3);
      expect(recallEv?.correct).toBe(true);
      expect(recallEv?.intervalDays).toBeGreaterThanOrEqual(1);
      expect(recallEv?.responseMs).toBeGreaterThanOrEqual(0);
      expect(recallEv?.stageBefore).toBe('recognition');
      expect(recallEv?.stageAfter).toBe('recall');
    }

    const wp = await adapter.getWordProgress('perspicacious__adj');
    expect(wp.ok && wp.value?.stage).toBe('recall');
    expect(localStorageSetSpy).not.toHaveBeenCalled();
  });

  it('shows accepted-with-typo notice and caps rating at Hard (2) (E04-REQ-16)', async () => {
    const user = userEvent.setup();
    const lexicon = createMockLexicon();
    const clock = makeClock();

    const recallWord: WordProgress = {
      lexemeId: 'perspicacious__adj',
      stage: 'recognition',
      tierId: 'tier-01',
      correctCount: 1,
      incorrectCount: 0,
      recognitionPassCount: 1,
      recallPassCount: 0,
      srsReviewPassCount: 0,
      skipKnownCount: 0,
      flaggedKnown: false,
      flaggedStruggled: false,
      srs: {
        due: '2026-12-29T12:00:00.000Z',
        stability: 1,
        difficulty: 5,
        elapsedDays: 0,
        scheduledDays: 1,
        reps: 1,
        lapses: 0,
        state: 2,
        lastReview: '2026-12-28T12:00:00.000Z',
      },
      lastReviewedAt: '2026-12-28T12:00:00.000Z',
      updatedAt: '2026-12-28T12:00:00.000Z',
    };
    // Mark other tier-01 words as known_baseline so the burst contains only the single due review.
    for (const lex of TIER1_LEXEMES.slice(1)) {
      await adapter.saveWordProgress({
        lexemeId: lex.id,
        stage: 'known_baseline',
        tierId: 'tier-01',
        correctCount: 0,
        incorrectCount: 0,
        recognitionPassCount: 0,
        recallPassCount: 0,
        srsReviewPassCount: 0,
        skipKnownCount: 1,
        flaggedKnown: true,
        flaggedStruggled: false,
        updatedAt: '2026-12-28T12:00:00.000Z',
      });
    }
    await adapter.saveWordProgress(recallWord);

    render(<StudyView storage={adapter} lexicon={lexicon} now={clock} burstSize={1} />);
    await screen.findByText('1 due review');
    await user.keyboard('{Enter}');

    // Distance 1 typo for 'perspicacious' (length 13 >= 5)
    const input = await screen.findByLabelText('Type the word');
    expect(input).toHaveFocus();
    await user.keyboard('perspicacous{Enter}');

    expect(await screen.findByText(/Accepted with typo/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Good/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Easy/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Hard/ })).toBeEnabled();

    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: 'Burst complete' })).toBeInTheDocument();

    const events = await adapter.getReviewEventsByLexeme('perspicacious__adj');
    expect(events.ok && events.value[0]?.rating).toBe(2);
    expect(events.ok && events.value[0]?.note).toContain('accepted_with_typo');
  });

  it('reveals first-letter hint and caps max rating at Hard (2) (E04-REQ-16)', async () => {
    const user = userEvent.setup();
    const lexicon = createMockLexicon();
    const clock = makeClock();

    const dueReview: WordProgress = {
      lexemeId: 'perspicacious__adj',
      stage: 'recognition',
      tierId: 'tier-01',
      correctCount: 1,
      incorrectCount: 0,
      recognitionPassCount: 1,
      recallPassCount: 0,
      srsReviewPassCount: 0,
      skipKnownCount: 0,
      flaggedKnown: false,
      flaggedStruggled: false,
      srs: {
        due: '2026-12-29T12:00:00.000Z',
        stability: 1,
        difficulty: 5,
        elapsedDays: 0,
        scheduledDays: 1,
        reps: 1,
        lapses: 0,
        state: 2,
        lastReview: '2026-12-28T12:00:00.000Z',
      },
      lastReviewedAt: '2026-12-28T12:00:00.000Z',
      updatedAt: '2026-12-28T12:00:00.000Z',
    };
    for (const lex of TIER1_LEXEMES.slice(1)) {
      await adapter.saveWordProgress({
        lexemeId: lex.id,
        stage: 'known_baseline',
        tierId: 'tier-01',
        correctCount: 0,
        incorrectCount: 0,
        recognitionPassCount: 0,
        recallPassCount: 0,
        srsReviewPassCount: 0,
        skipKnownCount: 1,
        flaggedKnown: true,
        flaggedStruggled: false,
        updatedAt: '2026-12-28T12:00:00.000Z',
      });
    }
    await adapter.saveWordProgress(dueReview);

    render(<StudyView storage={adapter} lexicon={lexicon} now={clock} burstSize={1} />);
    await screen.findByText('1 due review');
    await user.keyboard('{Enter}');

    await screen.findByLabelText('Type the word');
    // Reach Hint via Tab + Enter (keyboard-only)
    await user.tab(); // Check Answer
    await user.tab(); // Hint
    await user.keyboard('{Enter}');

    expect(await screen.findByTestId('hint-display')).toHaveTextContent('Hint: p____________');
    expect(screen.getByLabelText('Type the word')).toHaveFocus();

    await user.keyboard('perspicacious{Enter}');
    expect(await screen.findByText(/Hint used — max rating capped at Hard/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Good/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Easy/ })).toBeDisabled();

    await user.keyboard('{Enter}');
    await screen.findByRole('heading', { name: 'Burst complete' });

    const events = await adapter.getReviewEventsByLexeme('perspicacious__adj');
    expect(events.ok && events.value[0]?.rating).toBe(2);
    expect(events.ok && events.value[0]?.note).toContain('hint_used');
  });

  it('promotes a recall word to mastered on a due srs_review >= 24h after recall pass (INV-4, E04-REQ-18)', async () => {
    const user = userEvent.setup();
    const lexicon = createMockLexicon();
    const clock = makeClock('2026-12-30T12:00:00.000Z', 5000);

    const recallReady: WordProgress = {
      lexemeId: 'perspicacious__adj',
      stage: 'recall',
      tierId: 'tier-01',
      correctCount: 2,
      incorrectCount: 0,
      recognitionPassCount: 1,
      recallPassCount: 1,
      srsReviewPassCount: 0,
      skipKnownCount: 0,
      flaggedKnown: false,
      flaggedStruggled: false,
      srs: {
        due: '2026-12-30T10:00:00.000Z',
        stability: 3,
        difficulty: 4.5,
        elapsedDays: 1,
        scheduledDays: 2,
        reps: 1,
        lapses: 0,
        state: 2,
        lastReview: '2026-12-28T10:00:00.000Z',
      },
      lastReviewedAt: '2026-12-28T10:00:00.000Z',
      updatedAt: '2026-12-28T10:00:00.000Z',
    };
    for (const lex of TIER1_LEXEMES.slice(1)) {
      await adapter.saveWordProgress({
        lexemeId: lex.id,
        stage: 'known_baseline',
        tierId: 'tier-01',
        correctCount: 0,
        incorrectCount: 0,
        recognitionPassCount: 0,
        recallPassCount: 0,
        srsReviewPassCount: 0,
        skipKnownCount: 1,
        flaggedKnown: true,
        flaggedStruggled: false,
        updatedAt: '2026-12-28T12:00:00.000Z',
      });
    }
    await adapter.saveWordProgress(recallReady);

    render(<StudyView storage={adapter} lexicon={lexicon} now={clock} burstSize={1} />);
    await screen.findByText('1 due review');
    await user.keyboard('{Enter}');

    expect(await screen.findByText('SRS Review')).toBeInTheDocument();
    await user.keyboard('perspicacious{Enter}');
    await user.keyboard('3');

    expect(await screen.findByRole('heading', { name: 'Burst complete' })).toBeInTheDocument();
    const masteredDt = screen.getByText('Mastered');
    expect(masteredDt.nextElementSibling).toHaveTextContent('1');

    const wp = await adapter.getWordProgress('perspicacious__adj');
    expect(wp.ok && wp.value?.stage).toBe('mastered');

    const events = await adapter.getReviewEventsByLexeme('perspicacious__adj');
    expect(events.ok && events.value[0]?.kind).toBe('srs_review');
    expect(events.ok && events.value[0]?.stageBefore).toBe('recall');
    expect(events.ok && events.value[0]?.stageAfter).toBe('mastered');
    expect(events.ok && events.value[0]?.intervalDays).toBeGreaterThanOrEqual(1);
  });

  it('suppresses shell navigation shortcuts (s, h, d, b, p) while typing inside active-recall input (E04-REQ-17)', async () => {
    const user = userEvent.setup();
    const lexicon = createMockLexicon();
    const onNavigate = vi.fn<(route: AppRoute) => void>();

    const dueItem: WordProgress = {
      lexemeId: 'perspicacious__adj',
      stage: 'recognition',
      tierId: 'tier-01',
      correctCount: 1,
      incorrectCount: 0,
      recognitionPassCount: 1,
      recallPassCount: 0,
      srsReviewPassCount: 0,
      skipKnownCount: 0,
      flaggedKnown: false,
      flaggedStruggled: false,
      srs: {
        due: '2026-12-29T12:00:00.000Z',
        stability: 1,
        difficulty: 5,
        elapsedDays: 0,
        scheduledDays: 1,
        reps: 1,
        lapses: 0,
        state: 2,
        lastReview: '2026-12-28T12:00:00.000Z',
      },
      lastReviewedAt: '2026-12-28T12:00:00.000Z',
      updatedAt: '2026-12-28T12:00:00.000Z',
    };
    for (const lex of TIER1_LEXEMES.slice(1)) {
      await adapter.saveWordProgress({
        lexemeId: lex.id,
        stage: 'known_baseline',
        tierId: 'tier-01',
        correctCount: 0,
        incorrectCount: 0,
        recognitionPassCount: 0,
        recallPassCount: 0,
        srsReviewPassCount: 0,
        skipKnownCount: 1,
        flaggedKnown: true,
        flaggedStruggled: false,
        updatedAt: '2026-12-28T12:00:00.000Z',
      });
    }
    await adapter.saveWordProgress(dueItem);

    render(
      <AppShell match={{ kind: 'matched', route: '/study' }} onNavigate={onNavigate}>
        <StudyView
          storage={adapter}
          lexicon={lexicon}
          now={makeClock()}
          burstSize={1}
          onNavigate={onNavigate}
        />
      </AppShell>,
    );

    await screen.findByText('1 due review');
    await user.keyboard('{Enter}');

    const input = await screen.findByLabelText('Type the word');
    expect(input).toHaveFocus();
    await user.keyboard('shdbp');
    expect(input).toHaveValue('shdbp');
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('shows inline Retry on write failure, keeps state, and persists cleanly on retry (E04-REQ-20)', async () => {
    const user = userEvent.setup();
    const lexicon = createMockLexicon();

    let failProgressOnce = true;
    let failEventOnce = true;
    const origSaveProgress = adapter.saveWordProgress.bind(adapter);
    const origAppendEvent = adapter.appendReviewEvent.bind(adapter);

    const saveProgressSpy = vi
      .spyOn(adapter, 'saveWordProgress')
      .mockImplementation(async (progress) => {
        if (failProgressOnce) {
          failProgressOnce = false;
          const error: StorageError = {
            code: 'QUOTA_EXCEEDED',
            operation: 'saveWordProgress',
            message: 'Simulated disk full',
          };
          return { ok: false, error };
        }
        return origSaveProgress(progress);
      });
    const appendEventSpy = vi
      .spyOn(adapter, 'appendReviewEvent')
      .mockImplementation(async (event) => {
        if (failEventOnce) {
          failEventOnce = false;
          const error: StorageError = {
            code: 'TRANSACTION_FAILED',
            operation: 'appendReviewEvent',
            message: 'Simulated write abort',
          };
          return { ok: false, error };
        }
        return origAppendEvent(event);
      });

    render(<StudyView storage={adapter} lexicon={lexicon} now={makeClock()} burstSize={1} />);
    await screen.findByText('Tier 1');
    await user.keyboard('{Enter}');

    expect(await screen.findByRole('heading', { name: 'perspicacious' })).toBeInTheDocument();
    await user.keyboard('{Enter}');

    // First failure: saveWordProgress
    expect(await screen.findByRole('alert')).toHaveTextContent('Simulated disk full');
    expect(screen.getByRole('heading', { name: 'perspicacious' })).toBeInTheDocument();

    // Retry succeeds saveWordProgress, hits appendReviewEvent failure
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Simulated write abort');

    // Second retry succeeds and advances to Recognition
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('group', { name: 'Recognition options' })).toBeInTheDocument();

    expect(saveProgressSpy).toHaveBeenCalledTimes(2);
    expect(appendEventSpy).toHaveBeenCalledTimes(2);
    saveProgressSpy.mockRestore();
    appendEventSpy.mockRestore();

    const events = await adapter.getReviewEventsByLexeme('perspicacious__adj');
    expect(events.ok && events.value).toHaveLength(1);
    expect(localStorageSetSpy).not.toHaveBeenCalled();
  });

  it('renders inline load error with Retry, Placement, and Home without creating empty StudySession', async () => {
    const lexicon = createMockLexicon({
      shardError: { 'tier-01': 'HTTP 404 while fetching shard' },
    });

    render(<StudyView storage={adapter} lexicon={lexicon} now={makeClock()} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('HTTP 404 while fetching shard');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Placement Quiz' })).toHaveAttribute('href', '#/place');
    expect(screen.getByRole('link', { name: 'Back to Home' })).toHaveAttribute('href', '#/');

    const sessions = await adapter.listStudySessions();
    expect(sessions.ok && sessions.value).toHaveLength(0);
  });

  it('opens Esc exit guard, keeps studying on Keep Studying, and abandons cleanly on Save & Exit', async () => {
    const user = userEvent.setup();
    const lexicon = createMockLexicon();
    const onNavigate = vi.fn();

    render(
      <StudyView
        storage={adapter}
        lexicon={lexicon}
        onNavigate={onNavigate}
        now={makeClock()}
        burstSize={2}
      />,
    );
    await screen.findByText('Tier 1');
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: 'perspicacious' })).toBeInTheDocument();

    // Skip first item so progress is persisted before exiting
    await user.keyboard('k');
    expect(await screen.findByRole('heading', { name: 'lucid' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    const dialog = await screen.findByRole('dialog', { name: 'Exit study burst' });
    expect(dialog).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Keep Studying' }));
    expect(screen.queryByRole('dialog', { name: 'Exit study burst' })).not.toBeInTheDocument();

    await user.keyboard('{Escape}');
    const dialogAgain = await screen.findByRole('dialog', { name: 'Exit study burst' });
    await user.click(within(dialogAgain).getByRole('button', { name: 'Save & Exit' }));

    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith('/'));

    const sessions = await adapter.listStudySessions();
    expect(sessions.ok && sessions.value[0]?.status).toBe('abandoned');
    const kept = await adapter.getWordProgress('perspicacious__adj');
    expect(kept.ok && kept.value?.stage).toBe('known_baseline');
  });

  it('isolates a failed extra due-review shard while keeping healthy frontier burst items usable', async () => {
    const user = userEvent.setup();
    const brokenDue: WordProgress = {
      lexemeId: 'ghost__noun',
      stage: 'recall',
      tierId: 'tier-03',
      correctCount: 2,
      incorrectCount: 0,
      recognitionPassCount: 1,
      recallPassCount: 1,
      srsReviewPassCount: 0,
      skipKnownCount: 0,
      flaggedKnown: false,
      flaggedStruggled: false,
      srs: {
        due: '2026-12-29T12:00:00.000Z',
        stability: 2,
        difficulty: 5,
        elapsedDays: 1,
        scheduledDays: 1,
        reps: 1,
        lapses: 0,
        state: 2,
        lastReview: '2026-12-28T12:00:00.000Z',
      },
      lastReviewedAt: '2026-12-28T12:00:00.000Z',
      updatedAt: '2026-12-28T12:00:00.000Z',
    };
    await adapter.saveWordProgress(brokenDue);

    const lexicon = createMockLexicon({
      shardError: { 'tier-03': 'Tier 3 offline' },
    });

    render(<StudyView storage={adapter} lexicon={lexicon} now={makeClock()} burstSize={1} />);

    expect(await screen.findByText(/Skipped due reviews in Tier 3/)).toBeInTheDocument();
    expect(screen.getByText('1 new word queued')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: 'perspicacious' })).toBeInTheDocument();
  });

  it('recovers an active StudySession on reload and Resume excludes already-done lexemes (E04-REQ-24)', async () => {
    const user = userEvent.setup();
    const extraTier1: Lexeme[] = Array.from({ length: 10 }, (_, idx) =>
      makeLexeme({
        id: `word${idx + 1}__adj`,
        lemma: `word${idx + 1}`,
        pos: 'adj',
        frequencyRank: 200 + idx,
        tierId: 'tier-01',
        definitions: [`definition for word ${idx + 1}`],
      }),
    );

    const activeSession: StudySession = {
      id: 'session-active-1',
      status: 'active',
      startedAt: '2026-12-30T11:50:00.000Z',
      dueReviewCount: 0,
      newWordCount: 10,
      completedItemCount: 3,
      correctCount: 2,
      incorrectCount: 1,
      tierId: 'tier-01',
    };
    await adapter.saveStudySession(activeSession);

    const doneIds = ['word1__adj', 'word2__adj', 'word3__adj'];
    const kinds: Array<'skip_known' | 'recall' | 'recognition'> = [
      'skip_known',
      'recall',
      'recognition',
    ];
    for (let i = 0; i < doneIds.length; i += 1) {
      const lexemeId = doneIds[i]!;
      await adapter.saveWordProgress({
        lexemeId,
        stage: i === 0 ? 'known_baseline' : i === 1 ? 'recall' : 'introducing',
        tierId: 'tier-01',
        correctCount: i === 1 ? 1 : 0,
        incorrectCount: i === 2 ? 1 : 0,
        recognitionPassCount: i === 1 ? 1 : 0,
        recallPassCount: i === 1 ? 1 : 0,
        srsReviewPassCount: 0,
        skipKnownCount: i === 0 ? 1 : 0,
        flaggedKnown: i === 0,
        flaggedStruggled: false,
        updatedAt: '2026-12-30T11:55:00.000Z',
      });
      await adapter.appendReviewEvent({
        lexemeId,
        kind: kinds[i]!,
        occurredAt: `2026-12-30T11:5${i + 1}:00.000Z`,
        sessionId: activeSession.id,
        ...(kinds[i] === 'recognition' ? { correct: false } : {}),
        ...(kinds[i] === 'recall' ? { correct: true, rating: 3 } : {}),
      });
    }

    const lexicon = createMockLexicon({
      shards: { 'tier-01': extraTier1, 'tier-04': TIER4_LEXEMES },
    });

    render(<StudyView storage={adapter} lexicon={lexicon} now={makeClock()} />);

    expect(await screen.findByRole('heading', { name: 'Unfinished burst found' })).toBeInTheDocument();
    expect(screen.getByText('3 of 10 completed')).toBeInTheDocument();
    expect(screen.getByText('7 remaining')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resume' })).toHaveFocus();

    await user.keyboard('{Enter}');

    // First remaining unseen item should be word4 (word1..word3 excluded)
    expect(await screen.findByText('Item 1 of 7')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'word4' })).toBeInTheDocument();

    const sessions = await adapter.listStudySessions();
    expect(sessions.ok && sessions.value).toHaveLength(1);
    expect(sessions.ok && sessions.value[0]?.id).toBe(activeSession.id);
    expect(sessions.ok && sessions.value[0]?.status).toBe('active');
  });

  it('resumes a mid-card lexeme after teach_view directly at recognition (E04-REQ-24)', async () => {
    const user = userEvent.setup();
    const activeSession: StudySession = {
      id: 'session-mid-card',
      status: 'active',
      startedAt: '2026-12-30T11:50:00.000Z',
      dueReviewCount: 0,
      newWordCount: 2,
      completedItemCount: 0,
      correctCount: 0,
      incorrectCount: 0,
      tierId: 'tier-01',
    };
    await adapter.saveStudySession(activeSession);
    await adapter.saveWordProgress({
      lexemeId: 'perspicacious__adj',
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
      updatedAt: '2026-12-30T11:51:00.000Z',
    });
    await adapter.appendReviewEvent({
      lexemeId: 'perspicacious__adj',
      kind: 'teach_view',
      occurredAt: '2026-12-30T11:51:00.000Z',
      sessionId: activeSession.id,
      stageBefore: 'unseen',
      stageAfter: 'introducing',
    });

    const lexicon = createMockLexicon();
    render(<StudyView storage={adapter} lexicon={lexicon} now={makeClock()} />);

    await screen.findByRole('heading', { name: 'Unfinished burst found' });
    await user.keyboard('{Enter}');

    expect(await screen.findByText('Recognition')).toBeInTheDocument();
    expect(screen.getByText('Having a ready insight into things')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Recognition options' })).toBeInTheDocument();
  });

  it('completes an active session cleanly on Resume when 0 items remain (E04-REQ-24)', async () => {
    const user = userEvent.setup();
    const activeSession: StudySession = {
      id: 'session-done-edge',
      status: 'active',
      startedAt: '2026-12-30T11:58:00.000Z',
      dueReviewCount: 1,
      newWordCount: 1,
      completedItemCount: 2,
      correctCount: 2,
      incorrectCount: 0,
      tierId: 'tier-01',
    };
    await adapter.saveStudySession(activeSession);

    const lexicon = createMockLexicon();
    render(<StudyView storage={adapter} lexicon={lexicon} now={makeClock()} />);

    expect(await screen.findByText('0 remaining')).toBeInTheDocument();
    await user.keyboard('{Enter}');

    expect(await screen.findByRole('heading', { name: 'Burst complete' })).toBeInTheDocument();
    expect(screen.getByText('Completed').nextElementSibling).toHaveTextContent('2');
    expect(screen.getByText('Accuracy').nextElementSibling).toHaveTextContent('100%');

    const updated = await adapter.getStudySession(activeSession.id);
    expect(updated.ok && updated.value?.status).toBe('completed');
    expect(updated.ok && updated.value?.completedAt).toBeDefined();
  });

  it('marks prior active session abandoned on Start Fresh via keyboard while keeping ReviewEvent and WordProgress rows (E04-REQ-24)', async () => {
    const user = userEvent.setup();
    const activeSession: StudySession = {
      id: 'session-abandon-me',
      status: 'active',
      startedAt: '2026-12-30T11:45:00.000Z',
      dueReviewCount: 0,
      newWordCount: 4,
      completedItemCount: 3,
      correctCount: 2,
      incorrectCount: 1,
      tierId: 'tier-01',
    };
    await adapter.saveStudySession(activeSession);

    for (const lex of TIER1_LEXEMES.slice(0, 3)) {
      await adapter.saveWordProgress({
        lexemeId: lex.id,
        stage: 'known_baseline',
        tierId: 'tier-01',
        correctCount: 0,
        incorrectCount: 0,
        recognitionPassCount: 0,
        recallPassCount: 0,
        srsReviewPassCount: 0,
        skipKnownCount: 1,
        flaggedKnown: true,
        flaggedStruggled: false,
        updatedAt: '2026-12-30T11:46:00.000Z',
      });
      await adapter.appendReviewEvent({
        lexemeId: lex.id,
        kind: 'skip_known',
        occurredAt: '2026-12-30T11:46:00.000Z',
        sessionId: activeSession.id,
      });
    }

    const lexicon = createMockLexicon();
    render(<StudyView storage={adapter} lexicon={lexicon} now={makeClock()} burstSize={1} />);

    expect(await screen.findByRole('button', { name: 'Resume' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Start Fresh' })).toHaveFocus();
    await user.keyboard('{Enter}');

    // Reloads cleanly into fresh ready view
    expect(await screen.findByRole('button', { name: 'Start Burst' })).toBeInTheDocument();

    const abandoned = await adapter.getStudySession(activeSession.id);
    expect(abandoned.ok && abandoned.value?.status).toBe('abandoned');
    const keptEvents = await adapter.getReviewEventsBySession(activeSession.id);
    expect(keptEvents.ok && keptEvents.value).toHaveLength(3);
    const keptProgress = await adapter.getWordProgress('perspicacious__adj');
    expect(keptProgress.ok && keptProgress.value?.stage).toBe('known_baseline');
  });

  it('rolls over automatically to the next manifest tier when active tier has zero unseen words (E04-REQ-23)', async () => {
    for (const lex of TIER1_LEXEMES) {
      await adapter.saveWordProgress({
        lexemeId: lex.id,
        stage: 'known_baseline',
        tierId: 'tier-01',
        correctCount: 0,
        incorrectCount: 0,
        recognitionPassCount: 0,
        recallPassCount: 0,
        srsReviewPassCount: 0,
        skipKnownCount: 1,
        flaggedKnown: true,
        flaggedStruggled: false,
        updatedAt: '2026-12-28T12:00:00.000Z',
      });
    }

    const lexicon = createMockLexicon();
    render(<StudyView storage={adapter} lexicon={lexicon} now={makeClock()} burstSize={2} />);

    expect(await screen.findByText('Tier 4')).toBeInTheDocument();
    expect(screen.getByTestId('tier-rollover-notice')).toHaveTextContent(
      'Rolled over from Tier 1 to Tier 4',
    );
    expect(lexicon.loadedShards).toEqual(['tier-01', 'tier-04']);
    expect(screen.getByText('2 new words queued')).toBeInTheDocument();
  });

  it('renders All caught up with earliest future due timestamp and zero empty StudySession rows when all tiers are exhausted (E04-REQ-23)', async () => {
    const allLexemes = [...TIER1_LEXEMES, ...TIER4_LEXEMES];
    for (let i = 0; i < allLexemes.length; i += 1) {
      const lex = allLexemes[i]!;
      const isLaterFuture = i === 0;
      const isEarliestFuture = i === 1;
      await adapter.saveWordProgress({
        lexemeId: lex.id,
        stage: isLaterFuture || isEarliestFuture ? 'mastered' : 'known_baseline',
        tierId: lex.tierId,
        correctCount: isLaterFuture || isEarliestFuture ? 3 : 0,
        incorrectCount: 0,
        recognitionPassCount: isLaterFuture || isEarliestFuture ? 1 : 0,
        recallPassCount: isLaterFuture || isEarliestFuture ? 1 : 0,
        srsReviewPassCount: isLaterFuture || isEarliestFuture ? 1 : 0,
        skipKnownCount: isLaterFuture || isEarliestFuture ? 0 : 1,
        flaggedKnown: !(isLaterFuture || isEarliestFuture),
        flaggedStruggled: false,
        ...(isLaterFuture
          ? {
              srs: {
                due: '2027-01-05T14:30:00.000Z',
                stability: 8,
                difficulty: 4,
                elapsedDays: 2,
                scheduledDays: 6,
                reps: 2,
                lapses: 0,
                state: 2,
                lastReview: '2026-12-29T14:30:00.000Z',
              },
            }
          : isEarliestFuture
            ? {
                srs: {
                  due: '2027-01-02T09:15:00.000Z',
                  stability: 4,
                  difficulty: 5,
                  elapsedDays: 1,
                  scheduledDays: 3,
                  reps: 2,
                  lapses: 0,
                  state: 2,
                  lastReview: '2026-12-29T09:15:00.000Z',
                },
              }
            : {}),
        updatedAt: '2026-12-29T12:00:00.000Z',
      });
    }

    const lexicon = createMockLexicon();
    render(<StudyView storage={adapter} lexicon={lexicon} now={makeClock()} />);

    expect(await screen.findByRole('heading', { name: 'All caught up' })).toBeInTheDocument();
    const nextDue = screen.getByTestId('next-due-at');
    const timeEl = nextDue.querySelector('time');
    expect(timeEl).toHaveAttribute('dateTime', '2027-01-02T09:15:00.000Z');
    expect(nextDue).toHaveTextContent('2027');

    const sessions = await adapter.listStudySessions();
    expect(sessions.ok && sessions.value).toHaveLength(0);
  });

  it('displays non-blocking backlog cap banner with overdue count and reserved new-word slots for 12 due reviews (E04-REQ-26)', async () => {
    const user = userEvent.setup();
    const shard: Lexeme[] = Array.from({ length: 16 }, (_, idx) =>
      makeLexeme({
        id: `due${idx + 1}__adj`,
        lemma: `dueword${idx + 1}`,
        pos: 'adj',
        frequencyRank: 100 + idx,
        tierId: 'tier-01',
      }),
    );

    for (let i = 0; i < 12; i += 1) {
      await adapter.saveWordProgress({
        lexemeId: shard[i]!.id,
        stage: 'recall',
        tierId: 'tier-01',
        correctCount: 2,
        incorrectCount: 0,
        recognitionPassCount: 1,
        recallPassCount: 1,
        srsReviewPassCount: 0,
        skipKnownCount: 0,
        flaggedKnown: false,
        flaggedStruggled: false,
        srs: {
          due: `2026-12-${String(10 + i).padStart(2, '0')}T12:00:00.000Z`,
          stability: 2,
          difficulty: 5,
          elapsedDays: 1,
          scheduledDays: 1,
          reps: 1,
          lapses: 0,
          state: 2,
          lastReview: '2026-12-09T12:00:00.000Z',
        },
        lastReviewedAt: '2026-12-09T12:00:00.000Z',
        updatedAt: '2026-12-09T12:00:00.000Z',
      });
    }

    const lexicon = createMockLexicon({
      shards: { 'tier-01': shard, 'tier-04': TIER4_LEXEMES },
    });
    render(<StudyView storage={adapter} lexicon={lexicon} now={makeClock()} />);

    const banner = await screen.findByTestId('backlog-banner');
    expect(banner).toHaveTextContent('12 overdue reviews');
    expect(banner).toHaveTextContent('2 reserved new-word slots');
    expect(screen.queryByTestId('burnout-warning')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start Burst' })).toBeEnabled();

    await user.keyboard('{Enter}');
    expect(await screen.findByText('Item 1 of 10')).toBeInTheDocument();
  });

  it('triggers burnout warning above 100 overdue reviews while keeping burst launch non-blocking (E04-REQ-26)', async () => {
    const user = userEvent.setup();
    const shard: Lexeme[] = Array.from({ length: 110 }, (_, idx) =>
      makeLexeme({
        id: `b${idx + 1}__adj`,
        lemma: `burnword${idx + 1}`,
        pos: 'adj',
        frequencyRank: 100 + idx,
        tierId: 'tier-01',
      }),
    );

    const bulkItems: WordProgress[] = Array.from({ length: 105 }, (_, idx) => ({
      lexemeId: shard[idx]!.id,
      stage: 'recall',
      tierId: 'tier-01',
      correctCount: 2,
      incorrectCount: 0,
      recognitionPassCount: 1,
      recallPassCount: 1,
      srsReviewPassCount: 0,
      skipKnownCount: 0,
      flaggedKnown: false,
      flaggedStruggled: false,
      srs: {
        due: new Date(Date.parse('2026-11-01T00:00:00.000Z') + idx * 3600_000).toISOString(),
        stability: 2,
        difficulty: 5,
        elapsedDays: 1,
        scheduledDays: 1,
        reps: 1,
        lapses: 0,
        state: 2,
        lastReview: '2026-10-30T00:00:00.000Z',
      },
      lastReviewedAt: '2026-10-30T00:00:00.000Z',
      updatedAt: '2026-10-30T00:00:00.000Z',
    }));
    await adapter.bulkSaveWordProgress(bulkItems);

    const lexicon = createMockLexicon({
      shards: { 'tier-01': shard, 'tier-04': TIER4_LEXEMES },
    });
    render(<StudyView storage={adapter} lexicon={lexicon} now={makeClock()} />);

    const banner = await screen.findByTestId('backlog-banner');
    expect(banner).toHaveTextContent('105 overdue reviews');
    expect(banner).toHaveTextContent('2 reserved new-word slots');
    expect(screen.getByTestId('burnout-warning')).toHaveTextContent('Burnout warning');
    expect(screen.getByTestId('burnout-warning')).toHaveTextContent('105');

    const startButton = screen.getByRole('button', { name: 'Start Burst' });
    expect(startButton).toBeEnabled();
    await user.keyboard('{Enter}');
    expect(await screen.findByText('Item 1 of 10')).toBeInTheDocument();
  });
});
