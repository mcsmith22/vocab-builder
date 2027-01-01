import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type {
  Lexeme,
  LexemeId,
  MasteryStage,
  ReviewEvent,
  ReviewEventKind,
  Tier,
  WordProgress,
} from '../../domain/types.ts';
import { LexiconLoader, createLexiconLoader } from '../../lexicon/index.ts';
import { PronounceButton } from '../../shared/PronounceButton.tsx';
import type { AppRoute } from '../../shared/routes.ts';
import { useKeyBindings } from '../../shared/useKeyBindings.ts';
import {
  type ReviewEventInput,
  type StorageAdapter,
  createDexieStorageAdapter,
} from '../../storage/index.ts';
import './WordBankView.css';

export const DEFAULT_PAGE_SIZE = 50;

export type WordBankStageFilter =
  | 'all'
  | 'known'
  | 'learning'
  | 'struggled'
  | 'mastered'
  | 'unseen';

export type WordBankMutationAction =
  | 'reset_unseen'
  | 'reset_introducing'
  | 'flag_known'
  | 'flag_struggled';

export interface WordBankMutationInfo {
  readonly lexemeId: LexemeId;
  readonly action: WordBankMutationAction;
  readonly stageBefore: MasteryStage;
  readonly stageAfter: MasteryStage;
  readonly progress: WordProgress;
  readonly event: ReviewEvent;
}

export interface WordBankViewProps {
  readonly storage?: StorageAdapter;
  readonly lexicon?: LexiconLoader;
  /** Called after both `saveWordProgress` and `appendReviewEvent` succeed. */
  readonly onMutated?: (info: WordBankMutationInfo) => void;
  /** Optional navigation handler (e.g. to open `#/profile` for backup inspection). */
  readonly onNavigate?: (route: AppRoute) => void;
  /** Optional UTC ISO-8601 clock override for deterministic tests. */
  readonly nowIso?: string;
}

interface WordBankRow {
  readonly lexemeId: LexemeId;
  readonly lemma: string;
  readonly tierId: string;
  readonly stage: MasteryStage;
  readonly progress?: WordProgress;
  readonly lexeme?: Lexeme;
}

interface PendingAuditEvent {
  readonly lexemeId: LexemeId;
  readonly action: WordBankMutationAction;
  readonly stageBefore: MasteryStage;
  readonly stageAfter: MasteryStage;
  readonly progress: WordProgress;
  readonly eventInput: ReviewEventInput;
  readonly errorMessage: string;
}

type HistoryState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading'; readonly lexemeId: LexemeId }
  | { readonly kind: 'error'; readonly lexemeId: LexemeId; readonly message: string }
  | {
      readonly kind: 'ready';
      readonly lexemeId: LexemeId;
      readonly events: readonly ReviewEvent[];
    };

const STAGE_FILTERS: readonly {
  readonly id: WordBankStageFilter;
  readonly label: string;
}[] = [
  { id: 'all', label: 'All' },
  { id: 'known', label: 'Known' },
  { id: 'learning', label: 'Learning' },
  { id: 'struggled', label: 'Struggled' },
  { id: 'mastered', label: 'Mastered' },
  { id: 'unseen', label: 'Unseen' },
];

const LEARNING_STAGES: ReadonlySet<MasteryStage> = new Set([
  'introducing',
  'recognition',
  'recall',
]);

const STAGE_LABELS: Record<MasteryStage, string> = {
  unseen: 'Unseen',
  known_baseline: 'Known baseline',
  introducing: 'Introducing',
  recognition: 'Recognition',
  recall: 'Recall',
  mastered: 'Mastered',
  struggled: 'Struggled',
};

const MUTATION_META: Record<
  WordBankMutationAction,
  {
    readonly label: string;
    readonly stageAfter: MasteryStage;
    readonly eventKind: ReviewEventKind;
    readonly clearSrs: boolean;
    readonly flaggedKnown: boolean;
    readonly flaggedStruggled: boolean;
  }
> = {
  reset_unseen: {
    label: 'Reset to unseen',
    stageAfter: 'unseen',
    eventKind: 'manual_reset',
    clearSrs: true,
    flaggedKnown: false,
    flaggedStruggled: false,
  },
  reset_introducing: {
    label: 'Reset to introducing',
    stageAfter: 'introducing',
    eventKind: 'manual_reset',
    clearSrs: true,
    flaggedKnown: false,
    flaggedStruggled: false,
  },
  flag_known: {
    label: 'Flag known',
    stageAfter: 'known_baseline',
    eventKind: 'manual_flag_known',
    clearSrs: true,
    flaggedKnown: true,
    flaggedStruggled: false,
  },
  flag_struggled: {
    label: 'Flag struggled',
    stageAfter: 'struggled',
    eventKind: 'manual_flag_struggled',
    clearSrs: false,
    flaggedKnown: false,
    flaggedStruggled: true,
  },
};

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function formatTimestampUtc(iso: string | undefined): string {
  if (!iso) return 'Not scheduled';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return `${parsed.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

function sortEventsChronologically(events: readonly ReviewEvent[]): ReviewEvent[] {
  return [...events].sort((a, b) => {
    const aMs = Date.parse(a.occurredAt);
    const bMs = Date.parse(b.occurredAt);
    const aValid = Number.isFinite(aMs);
    const bValid = Number.isFinite(bMs);
    if (aValid && bValid && aMs !== bMs) return aMs - bMs;
    if (a.occurredAt !== b.occurredAt) return compareStrings(a.occurredAt, b.occurredAt);
    return compareStrings(a.id, b.id);
  });
}

function matchesStageFilter(row: WordBankRow, filter: WordBankStageFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'known':
      return row.stage === 'known_baseline' || row.progress?.flaggedKnown === true;
    case 'learning':
      return LEARNING_STAGES.has(row.stage);
    case 'struggled':
      return row.stage === 'struggled' || row.progress?.flaggedStruggled === true;
    case 'mastered':
      return row.stage === 'mastered';
    case 'unseen':
      return row.stage === 'unseen';
  }
}

function matchesSearchQuery(row: WordBankRow, normalizedQuery: string): boolean {
  if (normalizedQuery.length === 0) return true;
  if (row.lexemeId.toLowerCase().includes(normalizedQuery)) return true;
  if (row.lemma.toLowerCase().includes(normalizedQuery)) return true;

  const lexeme = row.lexeme;
  if (!lexeme) return false;

  if (lexeme.definitions.some((def) => def.toLowerCase().includes(normalizedQuery))) return true;
  if (lexeme.domains.some((domain) => domain.toLowerCase().includes(normalizedQuery))) return true;
  if (lexeme.registers.some((reg) => reg.toLowerCase().includes(normalizedQuery))) return true;
  if (lexeme.roots.some((root) => root.toLowerCase().includes(normalizedQuery))) return true;
  return false;
}

function buildNextProgress(
  row: WordBankRow,
  action: WordBankMutationAction,
  occurredAt: string,
): WordProgress {
  const meta = MUTATION_META[action];
  const existing = row.progress;

  const base: WordProgress = {
    lexemeId: row.lexemeId,
    stage: meta.stageAfter,
    tierId: existing?.tierId ?? row.tierId,
    correctCount: existing?.correctCount ?? 0,
    incorrectCount: existing?.incorrectCount ?? 0,
    recognitionPassCount: existing?.recognitionPassCount ?? 0,
    recallPassCount: existing?.recallPassCount ?? 0,
    srsReviewPassCount: existing?.srsReviewPassCount ?? 0,
    skipKnownCount: existing?.skipKnownCount ?? 0,
    flaggedKnown: meta.flaggedKnown,
    flaggedStruggled: meta.flaggedStruggled,
    updatedAt: occurredAt,
    ...(existing?.lastReviewedAt !== undefined ? { lastReviewedAt: existing.lastReviewedAt } : {}),
    ...(existing?.lexiconVersion !== undefined
      ? { lexiconVersion: existing.lexiconVersion }
      : row.lexeme?.lexiconVersion !== undefined
        ? { lexiconVersion: row.lexeme.lexiconVersion }
        : {}),
  };

  if (!meta.clearSrs && existing?.srs !== undefined) {
    base.srs = existing.srs;
  }

  return base;
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function WordBankView({
  storage,
  lexicon,
  onMutated,
  onNavigate,
  nowIso,
}: WordBankViewProps) {
  const headingId = useId();
  const searchInputId = useId();
  const tierSelectId = useId();
  const detailHeadingId = useId();

  const ownsStorageRef = useRef(false);
  const activeStorageRef = useRef<StorageAdapter | null>(null);
  const activeLexiconRef = useRef<LexiconLoader | null>(null);
  const isMountedRef = useRef(true);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const rowButtonRefs = useRef<Map<LexemeId, HTMLButtonElement>>(new Map());
  const loadedShardsRef = useRef<Set<string>>(new Set());
  const inFlightShardsRef = useRef<Set<string>>(new Set());

  const [loading, setLoading] = useState(true);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [manifestError, setManifestError] = useState<string | null>(null);
  const [shardErrors, setShardErrors] = useState<Readonly<Record<string, string>>>({});
  const [loadingShards, setLoadingShards] = useState<Readonly<Record<string, boolean>>>({});

  const [progressById, setProgressById] = useState<ReadonlyMap<LexemeId, WordProgress>>(
    () => new Map(),
  );
  const [tiers, setTiers] = useState<readonly Tier[]>([]);
  const [lexemesById, setLexemesById] = useState<ReadonlyMap<LexemeId, Lexeme>>(() => new Map());
  const [lexemesByTier, setLexemesByTier] = useState<ReadonlyMap<string, readonly Lexeme[]>>(
    () => new Map(),
  );

  const [stageFilter, setStageFilter] = useState<WordBankStageFilter>('all');
  const [tierFilter, setTierFilter] = useState<string>('all');
  const [selectedUnseenTier, setSelectedUnseenTier] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  const [activeLexemeId, setActiveLexemeId] = useState<LexemeId | null>(null);
  const [selectedLexemeId, setSelectedLexemeId] = useState<LexemeId | null>(null);

  const [historyState, setHistoryState] = useState<HistoryState>({ kind: 'idle' });
  const [mutating, setMutating] = useState(false);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [mutationSuccess, setMutationSuccess] = useState<string | null>(null);
  const [pendingAuditEvent, setPendingAuditEvent] = useState<PendingAuditEvent | null>(null);

  const loadSingleShard = useCallback(async (tierId: string, force = false) => {
    const trimmed = tierId.trim();
    if (trimmed.length === 0) return;
    const loader = activeLexiconRef.current;
    if (!loader) return;
    if (!force && (loadedShardsRef.current.has(trimmed) || inFlightShardsRef.current.has(trimmed))) {
      return;
    }

    inFlightShardsRef.current.add(trimmed);
    setLoadingShards((prev) => ({ ...prev, [trimmed]: true }));
    setShardErrors((prev) => {
      if (!(trimmed in prev)) return prev;
      const next = { ...prev };
      delete next[trimmed];
      return next;
    });

    try {
      const result = await loader.loadShard(trimmed);
      if (!isMountedRef.current) return;

      if (!result.ok) {
        setShardErrors((prev) => ({ ...prev, [trimmed]: result.error.message }));
        return;
      }

      loadedShardsRef.current.add(trimmed);
      setLexemesByTier((prev) => {
        const next = new Map(prev);
        next.set(trimmed, result.value);
        return next;
      });
      setLexemesById((prev) => {
        const next = new Map(prev);
        for (const lexeme of result.value) {
          next.set(lexeme.id, lexeme);
        }
        return next;
      });
    } catch (error) {
      if (!isMountedRef.current) return;
      setShardErrors((prev) => ({ ...prev, [trimmed]: formatError(error) }));
    } finally {
      inFlightShardsRef.current.delete(trimmed);
      if (isMountedRef.current) {
        setLoadingShards((prev) => {
          if (!(trimmed in prev)) return prev;
          const next = { ...prev };
          delete next[trimmed];
          return next;
        });
      }
    }
  }, []);

  const loadInitialData = useCallback(async () => {
    const activeStorage = activeStorageRef.current;
    const activeLexicon = activeLexiconRef.current;
    if (!activeStorage || !activeLexicon) return;

    setLoading(true);
    setStorageError(null);
    setManifestError(null);

    try {
      const progressRes = await activeStorage.listWordProgress();
      if (!isMountedRef.current) return;

      if (!progressRes.ok) {
        setStorageError(
          `Failed to load word progress (${progressRes.error.operation}): ${progressRes.error.message}`,
        );
        setLoading(false);
        return;
      }

      const nextProgressMap = new Map<LexemeId, WordProgress>();
      const trackedTierIds = new Set<string>();
      for (const wp of progressRes.value) {
        nextProgressMap.set(wp.lexemeId, wp);
        const trimmedTier = wp.tierId.trim();
        if (trimmedTier.length > 0) {
          trackedTierIds.add(trimmedTier);
        }
      }
      setProgressById(nextProgressMap);

      let loadedTiers: readonly Tier[] = [];
      try {
        const manifestRes = await activeLexicon.loadManifest();
        if (!isMountedRef.current) return;
        if (!manifestRes.ok) {
          setManifestError(manifestRes.error.message);
        } else {
          loadedTiers = manifestRes.value.tiers;
          setTiers(loadedTiers);
        }
      } catch (error) {
        if (!isMountedRef.current) return;
        setManifestError(formatError(error));
      }

      const firstTierId =
        loadedTiers[0]?.id ?? Array.from(trackedTierIds).sort(compareStrings)[0] ?? '';
      setSelectedUnseenTier((prev) => (prev.length > 0 ? prev : firstTierId));

      setLoading(false);

      // Load only shards referenced by tracked WordProgress rows (never eagerly fetch unused shards).
      const tiersToLoad = Array.from(trackedTierIds).sort(compareStrings);
      await Promise.all(tiersToLoad.map((tierId) => loadSingleShard(tierId)));
    } catch (error) {
      if (!isMountedRef.current) return;
      setStorageError(`Failed to load word progress: ${formatError(error)}`);
      setLoading(false);
    }
  }, [loadSingleShard]);

  useEffect(() => {
    isMountedRef.current = true;
    const ownsStorage = storage === undefined;
    ownsStorageRef.current = ownsStorage;
    const activeStorage = storage ?? createDexieStorageAdapter();
    const activeLexicon = lexicon ?? createLexiconLoader();

    activeStorageRef.current = activeStorage;
    activeLexiconRef.current = activeLexicon;
    loadedShardsRef.current = new Set();
    inFlightShardsRef.current = new Set();
    setLexemesById(new Map());
    setLexemesByTier(new Map());
    setShardErrors({});
    setLoadingShards({});
    setTiers([]);
    setSelectedUnseenTier('');

    void loadInitialData();

    return () => {
      isMountedRef.current = false;
      activeStorageRef.current = null;
      activeLexiconRef.current = null;
      if (ownsStorage) {
        void activeStorage.close();
      }
    };
  }, [storage, lexicon, loadInitialData]);

  // Available tier options (union of manifest tiers and any tierId present in WordProgress).
  const tierOptions = useMemo(() => {
    const byId = new Map<string, { readonly id: string; readonly label: string; readonly index: number }>();
    for (const tier of tiers) {
      byId.set(tier.id, { id: tier.id, label: tier.label, index: tier.index });
    }
    for (const wp of progressById.values()) {
      const trimmed = wp.tierId.trim();
      if (trimmed.length > 0 && !byId.has(trimmed)) {
        byId.set(trimmed, { id: trimmed, label: trimmed, index: Number.MAX_SAFE_INTEGER });
      }
    }
    return Array.from(byId.values()).sort((a, b) => {
      if (a.index !== b.index) return a.index - b.index;
      return compareStrings(a.id, b.id);
    });
  }, [tiers, progressById]);

  const effectiveUnseenTier = useMemo(() => {
    if (selectedUnseenTier.length > 0) return selectedUnseenTier;
    return tierOptions[0]?.id ?? '';
  }, [selectedUnseenTier, tierOptions]);

  // Lazily load ONLY the selected tier shard when the user switches to `unseen`.
  useEffect(() => {
    if (loading || stageFilter !== 'unseen') return;
    if (effectiveUnseenTier.length === 0) return;
    void loadSingleShard(effectiveUnseenTier);
  }, [loading, stageFilter, effectiveUnseenTier, loadSingleShard]);

  const loadHistory = useCallback(async (lexemeId: LexemeId) => {
    const activeStorage = activeStorageRef.current;
    if (!activeStorage) return;

    setHistoryState({ kind: 'loading', lexemeId });
    try {
      const result = await activeStorage.getReviewEventsByLexeme(lexemeId);
      if (!isMountedRef.current) return;
      if (!result.ok) {
        setHistoryState({
          kind: 'error',
          lexemeId,
          message: `Failed to load review history: ${result.error.message}`,
        });
        return;
      }
      setHistoryState({
        kind: 'ready',
        lexemeId,
        events: sortEventsChronologically(result.value),
      });
    } catch (error) {
      if (!isMountedRef.current) return;
      setHistoryState({
        kind: 'error',
        lexemeId,
        message: `Failed to load review history: ${formatError(error)}`,
      });
    }
  }, []);

  useEffect(() => {
    if (selectedLexemeId === null) {
      setHistoryState({ kind: 'idle' });
      return;
    }
    void loadHistory(selectedLexemeId);
  }, [selectedLexemeId, loadHistory]);

  // Build rows for all tracked words plus unseen rows from the lazily loaded tier shard.
  const trackedRows = useMemo<readonly WordBankRow[]>(() => {
    const rows: WordBankRow[] = [];
    for (const wp of progressById.values()) {
      const lexeme = lexemesById.get(wp.lexemeId);
      rows.push({
        lexemeId: wp.lexemeId,
        lemma: lexeme?.lemma ?? wp.lexemeId,
        tierId: lexeme?.tierId ?? wp.tierId,
        stage: wp.stage,
        progress: wp,
        ...(lexeme !== undefined ? { lexeme } : {}),
      });
    }
    rows.sort((a, b) => {
      const lemmaCmp = compareStrings(a.lemma.toLowerCase(), b.lemma.toLowerCase());
      if (lemmaCmp !== 0) return lemmaCmp;
      return compareStrings(a.lexemeId, b.lexemeId);
    });
    return rows;
  }, [progressById, lexemesById]);

  const unseenRowsForSelectedTier = useMemo<readonly WordBankRow[]>(() => {
    const rows: WordBankRow[] = [];
    const seenIds = new Set<LexemeId>();

    // Include tracked rows explicitly reset to `unseen` (matching selected tier when set).
    for (const wp of progressById.values()) {
      if (wp.stage !== 'unseen') continue;
      const lexeme = lexemesById.get(wp.lexemeId);
      const rowTier = lexeme?.tierId ?? wp.tierId;
      if (effectiveUnseenTier.length > 0 && rowTier !== effectiveUnseenTier) continue;
      seenIds.add(wp.lexemeId);
      rows.push({
        lexemeId: wp.lexemeId,
        lemma: lexeme?.lemma ?? wp.lexemeId,
        tierId: rowTier,
        stage: 'unseen',
        progress: wp,
        ...(lexeme !== undefined ? { lexeme } : {}),
      });
    }

    // Include lexemes from the lazily loaded selected tier shard without a WordProgress row.
    const shardLexemes =
      effectiveUnseenTier.length > 0 ? lexemesByTier.get(effectiveUnseenTier) : undefined;
    if (shardLexemes !== undefined) {
      for (const lexeme of shardLexemes) {
        if (seenIds.has(lexeme.id)) continue;
        const existing = progressById.get(lexeme.id);
        if (existing && existing.stage !== 'unseen') continue;
        seenIds.add(lexeme.id);
        rows.push({
          lexemeId: lexeme.id,
          lemma: lexeme.lemma,
          tierId: lexeme.tierId,
          stage: 'unseen',
          ...(existing !== undefined ? { progress: existing } : {}),
          lexeme,
        });
      }
    }

    rows.sort((a, b) => {
      const lemmaCmp = compareStrings(a.lemma.toLowerCase(), b.lemma.toLowerCase());
      if (lemmaCmp !== 0) return lemmaCmp;
      return compareStrings(a.lexemeId, b.lexemeId);
    });
    return rows;
  }, [progressById, lexemesById, lexemesByTier, effectiveUnseenTier]);

  const stageCounts = useMemo<Record<WordBankStageFilter, number>>(() => {
    const counts: Record<WordBankStageFilter, number> = {
      all: trackedRows.length,
      known: 0,
      learning: 0,
      struggled: 0,
      mastered: 0,
      unseen: unseenRowsForSelectedTier.length,
    };
    for (const row of trackedRows) {
      if (matchesStageFilter(row, 'known')) counts.known += 1;
      if (matchesStageFilter(row, 'learning')) counts.learning += 1;
      if (matchesStageFilter(row, 'struggled')) counts.struggled += 1;
      if (matchesStageFilter(row, 'mastered')) counts.mastered += 1;
    }
    return counts;
  }, [trackedRows, unseenRowsForSelectedTier]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredRows = useMemo<readonly WordBankRow[]>(() => {
    const source = stageFilter === 'unseen' ? unseenRowsForSelectedTier : trackedRows;
    return source.filter((row) => {
      if (!matchesStageFilter(row, stageFilter)) return false;
      if (stageFilter !== 'unseen' && tierFilter !== 'all' && row.tierId !== tierFilter) {
        return false;
      }
      return matchesSearchQuery(row, normalizedQuery);
    });
  }, [stageFilter, unseenRowsForSelectedTier, trackedRows, tierFilter, normalizedQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / DEFAULT_PAGE_SIZE));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const pageStartIndex = (safePage - 1) * DEFAULT_PAGE_SIZE;
  const pageRows = useMemo(
    () => filteredRows.slice(pageStartIndex, pageStartIndex + DEFAULT_PAGE_SIZE),
    [filteredRows, pageStartIndex],
  );

  // Locate selected word even if its stage changed and moved out of the current filter view.
  const selectedRow = useMemo<WordBankRow | null>(() => {
    if (selectedLexemeId === null) return null;
    const fromFiltered = filteredRows.find((row) => row.lexemeId === selectedLexemeId);
    if (fromFiltered) return fromFiltered;
    const fromTracked = trackedRows.find((row) => row.lexemeId === selectedLexemeId);
    if (fromTracked) return fromTracked;
    const fromUnseen = unseenRowsForSelectedTier.find((row) => row.lexemeId === selectedLexemeId);
    if (fromUnseen) return fromUnseen;
    const lexeme = lexemesById.get(selectedLexemeId);
    if (!lexeme) return null;
    return {
      lexemeId: lexeme.id,
      lemma: lexeme.lemma,
      tierId: lexeme.tierId,
      stage: 'unseen',
      lexeme,
    };
  }, [selectedLexemeId, filteredRows, trackedRows, unseenRowsForSelectedTier, lexemesById]);

  const focusRowAtIndex = useCallback(
    (index: number) => {
      const target = pageRows[index];
      if (!target) return;
      setActiveLexemeId(target.lexemeId);
      const button = rowButtonRefs.current.get(target.lexemeId);
      button?.focus();
    },
    [pageRows],
  );

  const moveActiveRow = useCallback(
    (delta: 1 | -1) => {
      if (pageRows.length === 0) return;
      const currentIndex =
        activeLexemeId !== null
          ? pageRows.findIndex((row) => row.lexemeId === activeLexemeId)
          : -1;
      let nextIndex: number;
      if (currentIndex === -1) {
        nextIndex = delta > 0 ? 0 : pageRows.length - 1;
      } else {
        nextIndex = Math.min(Math.max(0, currentIndex + delta), pageRows.length - 1);
      }
      focusRowAtIndex(nextIndex);
    },
    [pageRows, activeLexemeId, focusRowAtIndex],
  );

  useKeyBindings([
    {
      key: '/',
      preventDefault: true,
      handler: () => {
        searchInputRef.current?.focus();
      },
    },
    {
      key: 'Escape',
      allowInInputs: true,
      handler: () => {
        if (document.activeElement === searchInputRef.current) {
          if (searchQuery.length > 0) {
            setSearchQuery('');
            setCurrentPage(1);
          }
          searchInputRef.current?.blur();
          return;
        }
        if (selectedLexemeId !== null) {
          const closingId = selectedLexemeId;
          setSelectedLexemeId(null);
          setMutationError(null);
          setMutationSuccess(null);
          rowButtonRefs.current.get(closingId)?.focus();
          return;
        }
        if (searchQuery.length > 0) {
          setSearchQuery('');
          setCurrentPage(1);
        }
      },
    },
    {
      key: 'ArrowDown',
      preventDefault: true,
      handler: () => moveActiveRow(1),
    },
    {
      key: 'ArrowUp',
      preventDefault: true,
      handler: () => moveActiveRow(-1),
    },
    {
      key: 'j',
      preventDefault: true,
      handler: () => moveActiveRow(1),
    },
    {
      key: 'k',
      preventDefault: true,
      handler: () => moveActiveRow(-1),
    },
  ]);

  const handleToggleRow = (lexemeId: LexemeId) => {
    setActiveLexemeId(lexemeId);
    setMutationError(null);
    setMutationSuccess(null);
    setSelectedLexemeId((prev) => (prev === lexemeId ? null : lexemeId));
  };

  const handleClearFilters = () => {
    setSearchQuery('');
    setStageFilter('all');
    setTierFilter('all');
    setCurrentPage(1);
  };

  const handleStageSelect = (nextStage: WordBankStageFilter) => {
    setStageFilter(nextStage);
    setCurrentPage(1);
    if (nextStage === 'unseen' && tierFilter !== 'all') {
      setSelectedUnseenTier(tierFilter);
    }
  };

  const handleTierChange = (nextTier: string) => {
    setCurrentPage(1);
    if (stageFilter === 'unseen') {
      setSelectedUnseenTier(nextTier);
      return;
    }
    setTierFilter(nextTier);
  };

  const handleManualMutation = async (row: WordBankRow, action: WordBankMutationAction) => {
    const activeStorage = activeStorageRef.current;
    if (!activeStorage || mutating) return;

    const meta = MUTATION_META[action];
    const stageBefore = row.stage;
    const occurredAt = nowIso ?? new Date().toISOString();
    const nextProgress = buildNextProgress(row, action, occurredAt);
    const eventInput: ReviewEventInput = {
      lexemeId: row.lexemeId,
      kind: meta.eventKind,
      occurredAt,
      stageBefore,
      stageAfter: meta.stageAfter,
    };

    setMutating(true);
    setMutationError(null);
    setMutationSuccess(null);
    setPendingAuditEvent(null);

    try {
      let saveResult;
      try {
        saveResult = await activeStorage.saveWordProgress(nextProgress);
      } catch (error) {
        if (!isMountedRef.current) return;
        setMutationError(
          `Could not save "${row.lemma}" (${meta.label}): ${formatError(error)}. No review event was appended and word state is unchanged.`,
        );
        return;
      }

      if (!isMountedRef.current) return;
      if (!saveResult.ok) {
        setMutationError(
          `Could not save "${row.lemma}" (${meta.label}): ${saveResult.error.message}. No review event was appended and word state is unchanged.`,
        );
        return;
      }

      const savedProgress = saveResult.value;

      let eventResult;
      try {
        eventResult = await activeStorage.appendReviewEvent(eventInput);
      } catch (error) {
        if (!isMountedRef.current) return;
        setProgressById((prev) => {
          const next = new Map(prev);
          next.set(savedProgress.lexemeId, savedProgress);
          return next;
        });
        setPendingAuditEvent({
          lexemeId: row.lexemeId,
          action,
          stageBefore,
          stageAfter: meta.stageAfter,
          progress: savedProgress,
          eventInput,
          errorMessage: formatError(error),
        });
        return;
      }

      if (!isMountedRef.current) return;
      if (!eventResult.ok) {
        setProgressById((prev) => {
          const next = new Map(prev);
          next.set(savedProgress.lexemeId, savedProgress);
          return next;
        });
        setPendingAuditEvent({
          lexemeId: row.lexemeId,
          action,
          stageBefore,
          stageAfter: meta.stageAfter,
          progress: savedProgress,
          eventInput,
          errorMessage: eventResult.error.message,
        });
        return;
      }

      const appendedEvent = eventResult.value;
      setProgressById((prev) => {
        const next = new Map(prev);
        next.set(savedProgress.lexemeId, savedProgress);
        return next;
      });
      setHistoryState((prev) => {
        if (prev.kind === 'ready' && prev.lexemeId === row.lexemeId) {
          return {
            kind: 'ready',
            lexemeId: row.lexemeId,
            events: sortEventsChronologically([...prev.events, appendedEvent]),
          };
        }
        return prev;
      });
      setMutationSuccess(
        `Updated "${row.lemma}" from ${stageBefore} to ${meta.stageAfter} (${meta.eventKind} logged).`,
      );
      onMutated?.({
        lexemeId: row.lexemeId,
        action,
        stageBefore,
        stageAfter: meta.stageAfter,
        progress: savedProgress,
        event: appendedEvent,
      });
    } finally {
      if (isMountedRef.current) {
        setMutating(false);
      }
    }
  };

  const handleRetryPendingAuditEvent = async () => {
    const activeStorage = activeStorageRef.current;
    const pending = pendingAuditEvent;
    if (!activeStorage || !pending || mutating) return;

    setMutating(true);
    setMutationError(null);
    setMutationSuccess(null);

    try {
      const eventResult = await activeStorage.appendReviewEvent(pending.eventInput);
      if (!isMountedRef.current) return;

      if (!eventResult.ok) {
        setPendingAuditEvent({
          ...pending,
          errorMessage: eventResult.error.message,
        });
        return;
      }

      const appendedEvent = eventResult.value;
      setPendingAuditEvent(null);
      setHistoryState((prev) => {
        if (prev.kind === 'ready' && prev.lexemeId === pending.lexemeId) {
          return {
            kind: 'ready',
            lexemeId: pending.lexemeId,
            events: sortEventsChronologically([...prev.events, appendedEvent]),
          };
        }
        return prev;
      });
      setMutationSuccess(
        `Recorded pending ${pending.eventInput.kind} event (${pending.stageBefore} → ${pending.stageAfter}).`,
      );
      onMutated?.({
        lexemeId: pending.lexemeId,
        action: pending.action,
        stageBefore: pending.stageBefore,
        stageAfter: pending.stageAfter,
        progress: pending.progress,
        event: appendedEvent,
      });
    } catch (error) {
      if (!isMountedRef.current) return;
      setPendingAuditEvent({
        ...pending,
        errorMessage: formatError(error),
      });
    } finally {
      if (isMountedRef.current) {
        setMutating(false);
      }
    }
  };

  const failedShardEntries = Object.entries(shardErrors);
  const tierSelectValue = stageFilter === 'unseen' ? effectiveUnseenTier : tierFilter;
  const activeTierLoading =
    stageFilter === 'unseen' &&
    effectiveUnseenTier.length > 0 &&
    loadingShards[effectiveUnseenTier] === true;

  const tierLabelById = useMemo(() => {
    const map = new Map<string, string>();
    for (const option of tierOptions) {
      map.set(option.id, option.label);
    }
    return map;
  }, [tierOptions]);

  const showStart = filteredRows.length === 0 ? 0 : pageStartIndex + 1;
  const showEnd = Math.min(filteredRows.length, pageStartIndex + pageRows.length);

  return (
    <section className="word-bank" aria-labelledby={headingId}>
      <header className="word-bank-header">
        <div>
          <h1 id={headingId}>Word Bank</h1>
          <p className="word-bank-subtitle">
            Search, inspect, and manually adjust mastery stages with append-only audit logging.
          </p>
        </div>
        <div className="word-bank-header-actions">
          <a
            href="#/profile"
            className="word-bank-link"
            onClick={(event) => {
              if (onNavigate) {
                event.preventDefault();
                onNavigate('/profile');
              }
            }}
          >
            Back to Profile
          </a>
        </div>
      </header>

      {storageError !== null && (
        <div className="word-bank-alert" role="alert">
          <p>{storageError}</p>
          <div className="word-bank-alert-actions">
            <button
              type="button"
              className="word-bank-button"
              onClick={() => void loadInitialData()}
            >
              Retry loading word bank
            </button>
          </div>
        </div>
      )}

      {manifestError !== null && (
        <div className="word-bank-notice" role="status">
          <p>Lexicon manifest unavailable ({manifestError}). Tracked words remain visible by ID.</p>
          <div className="word-bank-alert-actions">
            <button
              type="button"
              className="word-bank-button"
              onClick={() => void loadInitialData()}
            >
              Retry loading manifest
            </button>
          </div>
        </div>
      )}

      {failedShardEntries.map(([tierId, message]) => (
        <div key={tierId} className="word-bank-notice" role="alert">
          <p>
            Failed to load shard <code>{tierId}</code> ({message}). Tracked words are shown by{' '}
            <code>lexemeId</code>.
          </p>
          <div className="word-bank-alert-actions">
            <button
              type="button"
              className="word-bank-button"
              onClick={() => void loadSingleShard(tierId, true)}
            >
              Retry shard {tierId}
            </button>
          </div>
        </div>
      ))}

      {pendingAuditEvent !== null && (
        <div className="word-bank-alert" role="alert" data-testid="partial-write-alert">
          <p>
            <strong>Partial write warning:</strong> Word progress for{' '}
            <code>{pendingAuditEvent.lexemeId}</code> was updated to{' '}
            <strong>{pendingAuditEvent.stageAfter}</strong>, but appending the immutable{' '}
            <code>{pendingAuditEvent.eventInput.kind}</code> review event failed (
            {pendingAuditEvent.errorMessage}). Retry logging the audit event or inspect your backup
            on Profile.
          </p>
          <div className="word-bank-alert-actions">
            <button
              type="button"
              className="word-bank-button word-bank-button-primary"
              disabled={mutating}
              onClick={() => void handleRetryPendingAuditEvent()}
            >
              Retry audit event
            </button>
            <a
              href="#/profile"
              className="word-bank-link"
              onClick={(event) => {
                if (onNavigate) {
                  event.preventDefault();
                  onNavigate('/profile');
                }
              }}
            >
              Inspect backup
            </a>
          </div>
        </div>
      )}

      <div className="word-bank-card word-bank-controls">
        <div className="word-bank-search-row">
          <div className="word-bank-field word-bank-field-grow">
            <label htmlFor={searchInputId} className="word-bank-label">
              Search lemma, definition, domain, register, or root
            </label>
            <input
              ref={searchInputRef}
              id={searchInputId}
              type="search"
              className="word-bank-input"
              placeholder="Press / to search..."
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.currentTarget.value);
                setCurrentPage(1);
              }}
            />
          </div>

          <div className="word-bank-field">
            <label htmlFor={tierSelectId} className="word-bank-label">
              {stageFilter === 'unseen' ? 'Unseen tier shard' : 'Tier filter'}
            </label>
            <select
              id={tierSelectId}
              className="word-bank-select"
              value={tierSelectValue}
              onChange={(event) => handleTierChange(event.currentTarget.value)}
            >
              {stageFilter !== 'unseen' && <option value="all">All tiers</option>}
              {tierOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label} ({option.id})
                </option>
              ))}
              {stageFilter === 'unseen' && tierOptions.length === 0 && (
                <option value="">No tiers available</option>
              )}
            </select>
          </div>
        </div>

        <div
          className="word-bank-stage-pills"
          role="group"
          aria-label="Filter by mastery stage"
        >
          {STAGE_FILTERS.map((filter) => (
            <button
              key={filter.id}
              type="button"
              className="word-bank-pill"
              aria-pressed={stageFilter === filter.id}
              onClick={() => handleStageSelect(filter.id)}
            >
              <span>{filter.label}</span>
              <span className="word-bank-pill-count">({stageCounts[filter.id]})</span>
            </button>
          ))}
        </div>

        <p className="word-bank-hints">
          Keyboard: <kbd>/</kbd> search · <kbd>j</kbd>/<kbd>k</kbd> or <kbd>↑</kbd>/<kbd>↓</kbd>{' '}
          move · <kbd>Enter</kbd> inspect · <kbd>Esc</kbd> clear or close
        </p>
      </div>

      {selectedRow !== null && (
        <section
          className="word-bank-card"
          aria-labelledby={detailHeadingId}
          data-testid="word-bank-detail"
        >
          <div className="word-bank-detail-header">
            <div>
              <h2 id={detailHeadingId} className="word-bank-detail-title">
                {selectedRow.lemma}
              </h2>
              <PronounceButton
                word={selectedRow.lemma}
                ipa={selectedRow.lexeme?.ipa}
              />
              <p className="word-bank-subtitle">
                <code>{selectedRow.lexemeId}</code>
                {selectedRow.lexeme ? ` · ${selectedRow.lexeme.pos}` : ''}
              </p>
            </div>
            <button
              type="button"
              className="word-bank-button"
              onClick={() => {
                const closingId = selectedRow.lexemeId;
                setSelectedLexemeId(null);
                setMutationError(null);
                setMutationSuccess(null);
                rowButtonRefs.current.get(closingId)?.focus();
              }}
            >
              Close detail
            </button>
          </div>

          {selectedRow.lexeme ? (
            <>
              <ul className="word-bank-definitions">
                {selectedRow.lexeme.definitions.map((def, index) => (
                  <li key={`${selectedRow.lexemeId}-def-${index}`}>{def}</li>
                ))}
              </ul>
              {selectedRow.lexeme.example && (
                <p className="word-bank-example">{selectedRow.lexeme.example}</p>
              )}
            </>
          ) : (
            <p className="word-bank-muted">
              Lexical metadata is not loaded for this word. Tracking data and review history are
              shown below.
            </p>
          )}

          <dl className="word-bank-detail-grid">
            <div>
              <dt>Stage</dt>
              <dd>
                <span className={`word-bank-stage-badge word-bank-stage-${selectedRow.stage}`}>
                  {STAGE_LABELS[selectedRow.stage]}
                </span>
                {selectedRow.progress?.flaggedKnown && (
                  <span className="word-bank-flag-tag">flaggedKnown</span>
                )}
                {selectedRow.progress?.flaggedStruggled && (
                  <span className="word-bank-flag-tag">flaggedStruggled</span>
                )}
              </dd>
            </div>
            <div>
              <dt>Tier</dt>
              <dd>
                {tierLabelById.get(selectedRow.tierId) ?? selectedRow.tierId} (
                <code>{selectedRow.tierId}</code>)
              </dd>
            </div>
            <div>
              <dt>Part of speech</dt>
              <dd>{selectedRow.lexeme?.pos ?? 'Unavailable'}</dd>
            </div>
            <div>
              <dt>Rank / Zipf</dt>
              <dd>
                {selectedRow.lexeme
                  ? `#${selectedRow.lexeme.frequencyRank} · ${selectedRow.lexeme.zipf.toFixed(2)}`
                  : 'Unavailable'}
              </dd>
            </div>
            <div>
              <dt>Domains</dt>
              <dd>
                {selectedRow.lexeme && selectedRow.lexeme.domains.length > 0
                  ? selectedRow.lexeme.domains.join(', ')
                  : 'None'}
              </dd>
            </div>
            <div>
              <dt>Registers</dt>
              <dd>
                {selectedRow.lexeme && selectedRow.lexeme.registers.length > 0
                  ? selectedRow.lexeme.registers.join(', ')
                  : 'None'}
              </dd>
            </div>
            <div>
              <dt>Roots / affixes</dt>
              <dd>
                {selectedRow.lexeme && selectedRow.lexeme.roots.length > 0
                  ? selectedRow.lexeme.roots.join(', ')
                  : 'None'}
              </dd>
            </div>
            <div>
              <dt>SRS due</dt>
              <dd>
                {selectedRow.progress?.srs
                  ? formatTimestampUtc(selectedRow.progress.srs.due)
                  : 'Not scheduled'}
              </dd>
            </div>
            <div>
              <dt>Accuracy counts</dt>
              <dd>
                {selectedRow.progress?.correctCount ?? 0} correct /{' '}
                {selectedRow.progress?.incorrectCount ?? 0} incorrect
              </dd>
            </div>
            <div>
              <dt>Pass / skip counts</dt>
              <dd>
                recog {selectedRow.progress?.recognitionPassCount ?? 0} · recall{' '}
                {selectedRow.progress?.recallPassCount ?? 0} · srs{' '}
                {selectedRow.progress?.srsReviewPassCount ?? 0} · skip{' '}
                {selectedRow.progress?.skipKnownCount ?? 0}
              </dd>
            </div>
          </dl>

          {mutationError !== null && (
            <div className="word-bank-alert" role="alert">
              <p>{mutationError}</p>
            </div>
          )}

          {mutationSuccess !== null && (
            <div className="word-bank-status" role="status">
              <p>{mutationSuccess}</p>
            </div>
          )}

          <div className="word-bank-actions" role="group" aria-label="Manual word actions">
            <button
              type="button"
              className="word-bank-button"
              disabled={mutating}
              onClick={() => void handleManualMutation(selectedRow, 'reset_unseen')}
            >
              Reset to unseen
            </button>
            <button
              type="button"
              className="word-bank-button"
              disabled={mutating}
              onClick={() => void handleManualMutation(selectedRow, 'reset_introducing')}
            >
              Reset to introducing
            </button>
            <button
              type="button"
              className="word-bank-button word-bank-button-primary"
              disabled={mutating}
              onClick={() => void handleManualMutation(selectedRow, 'flag_known')}
            >
              Flag known
            </button>
            <button
              type="button"
              className="word-bank-button word-bank-button-danger"
              disabled={mutating}
              onClick={() => void handleManualMutation(selectedRow, 'flag_struggled')}
            >
              Flag struggled
            </button>
          </div>

          <div className="word-bank-history">
            <h3>Review event history</h3>
            {historyState.kind === 'loading' && (
              <p className="word-bank-muted">Loading review events…</p>
            )}
            {historyState.kind === 'error' && (
              <div className="word-bank-alert" role="alert">
                <p>{historyState.message}</p>
                <div className="word-bank-alert-actions">
                  <button
                    type="button"
                    className="word-bank-button"
                    onClick={() => void loadHistory(selectedRow.lexemeId)}
                  >
                    Retry history
                  </button>
                </div>
              </div>
            )}
            {historyState.kind === 'ready' && historyState.events.length === 0 && (
              <p className="word-bank-muted">No review events recorded yet.</p>
            )}
            {historyState.kind === 'ready' && historyState.events.length > 0 && (
              <ol className="word-bank-history-list">
                {historyState.events.map((event) => (
                  <li key={event.id} className="word-bank-history-item">
                    <div className="word-bank-history-head">
                      <span>{event.kind}</span>
                      <span className="word-bank-muted">{formatTimestampUtc(event.occurredAt)}</span>
                    </div>
                    <div className="word-bank-history-meta">
                      {(event.stageBefore !== undefined || event.stageAfter !== undefined) && (
                        <span>
                          {event.stageBefore ?? '—'} → {event.stageAfter ?? '—'}
                        </span>
                      )}
                      {event.correct !== undefined && (
                        <span>{event.correct ? 'Correct' : 'Incorrect'}</span>
                      )}
                      {event.rating !== undefined && <span>Rating {event.rating}</span>}
                      {event.intervalDays !== undefined && (
                        <span>Interval {event.intervalDays}d</span>
                      )}
                      {event.note && <span>Note: {event.note}</span>}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </section>
      )}

      <div className="word-bank-card">
        {loading ? (
          <p className="word-bank-muted">Loading word bank…</p>
        ) : activeTierLoading && pageRows.length === 0 ? (
          <p className="word-bank-muted">Loading shard {effectiveUnseenTier}…</p>
        ) : filteredRows.length === 0 ? (
          <div className="word-bank-empty">
            <p>No words match your current search and filters.</p>
            <button type="button" className="word-bank-button" onClick={handleClearFilters}>
              Clear filters
            </button>
          </div>
        ) : (
          <>
            <div className="word-bank-table-wrap">
              <table className="word-bank-table">
                <thead>
                  <tr>
                    <th scope="col">Word</th>
                    <th scope="col">Stage</th>
                    <th scope="col">Tier</th>
                    <th scope="col">Definition</th>
                    <th scope="col">Accuracy</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((row) => {
                    const isSelected = selectedLexemeId === row.lexemeId;
                    const primaryDef = row.lexeme?.definitions[0];
                    return (
                      <tr
                        key={row.lexemeId}
                        className={isSelected ? 'word-bank-row is-selected' : 'word-bank-row'}
                      >
                        <td>
                          <button
                            ref={(el) => {
                              if (el) {
                                rowButtonRefs.current.set(row.lexemeId, el);
                              } else {
                                rowButtonRefs.current.delete(row.lexemeId);
                              }
                            }}
                            type="button"
                            className="word-bank-row-button"
                            aria-expanded={isSelected}
                            onClick={() => handleToggleRow(row.lexemeId)}
                            onFocus={() => setActiveLexemeId(row.lexemeId)}
                          >
                            <span className="word-bank-lemma">{row.lemma}</span>
                            {row.lemma !== row.lexemeId && (
                              <span className="word-bank-lexeme-id">{row.lexemeId}</span>
                            )}
                          </button>
                        </td>
                        <td>
                          <span className={`word-bank-stage-badge word-bank-stage-${row.stage}`}>
                            {STAGE_LABELS[row.stage]}
                          </span>
                          {row.progress?.flaggedKnown && (
                            <span className="word-bank-flag-tag">known</span>
                          )}
                          {row.progress?.flaggedStruggled && (
                            <span className="word-bank-flag-tag">struggled</span>
                          )}
                        </td>
                        <td>{row.tierId}</td>
                        <td className="word-bank-def-preview">
                          {primaryDef ?? (
                            <span className="word-bank-muted">Metadata unavailable</span>
                          )}
                        </td>
                        <td>
                          {row.progress
                            ? `${row.progress.correctCount} / ${row.progress.incorrectCount}`
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="word-bank-pagination">
              <span>
                Showing {showStart}–{showEnd} of {filteredRows.length} words (Page {safePage} of{' '}
                {totalPages})
              </span>
              <div className="word-bank-pagination-controls">
                <button
                  type="button"
                  className="word-bank-button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="word-bank-button"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))}
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
