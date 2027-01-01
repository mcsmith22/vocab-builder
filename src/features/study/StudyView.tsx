import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  applyMasteryEvent,
  buildRecognitionOptions,
  composeStudyBurst,
  createInitialWordProgress,
  DEFAULT_BURST_SIZE,
  gradeActiveRecall,
  revealFirstLetterHint,
  type ActiveRecallGradeResult,
  type StudyBurst,
} from '../../domain/mastery.ts';
import {
  formatIntervalLabel,
  isSrsDue,
  previewSrsReviews,
  type SrsPreviewMap,
} from '../../domain/srs.ts';
import type {
  Lexeme,
  MasteryStage,
  ReviewEvent,
  ReviewRating,
  StudySession,
  WordProgress,
} from '../../domain/types.ts';
import { createLexiconLoader, type LexiconLoader } from '../../lexicon/index.ts';
import { PronounceButton } from '../../shared/PronounceButton.tsx';
import type { AppRoute } from '../../shared/routes.ts';
import { useKeyBindings, type KeyBinding } from '../../shared/useKeyBindings.ts';
import {
  createDexieStorageAdapter,
  type ReviewEventInput,
  type StorageAdapter,
} from '../../storage/index.ts';
import {
  buildResumeBurstItems,
  BURNOUT_WARNING_THRESHOLD,
  collectExtraDueTierIds,
  computeRemainingSessionItems,
  findLatestActiveSession,
  findNextScheduledDueAt,
  formatAccuracyPercent,
  formatDueTimestamp,
  formatDurationMs,
  formatPosLabel,
  formatTierLabel,
  getRolloverTierCandidates,
  RATING_LABELS,
  RATING_VALUES,
  resolveInitialCardMode,
  resolveStartingTierId,
  type ActiveBurstEntry,
  type BurstSummaryStats,
  type CardMode,
} from './helpers.ts';
import './study.css';

export interface StudyViewProps {
  readonly storage?: StorageAdapter;
  readonly lexicon?: LexiconLoader;
  readonly onNavigate?: (route: AppRoute) => void;
  /** Optional clock override returning a UTC ISO-8601 timestamp (for deterministic tests). */
  readonly now?: () => string;
  /** Optional burst size override (defaults to `DEFAULT_BURST_SIZE`). */
  readonly burstSize?: number;
}

type ViewPhase =
  | 'loading'
  | 'load_error'
  | 'resume_prompt'
  | 'empty'
  | 'ready'
  | 'active'
  | 'summary';

type CardSubPhase = 'prompt' | 'recognition_feedback' | 'rating';

interface RecognitionFeedback {
  readonly selectedLexemeId: string;
  readonly selectedLemma: string;
  readonly correct: boolean;
  readonly targetLemma: string;
  readonly stageAfter: MasteryStage;
}

interface PendingOutcome {
  readonly nextIndex: number;
  readonly nextMode: CardMode | null;
  readonly nextProgress: WordProgress;
  readonly completeBurst: boolean;
  readonly nextSummary: BurstSummaryStats;
  readonly recognitionFeedback: RecognitionFeedback | null;
  readonly nextSession: StudySession;
}

interface PendingPersist {
  readonly progress: WordProgress | null;
  readonly event: (ReviewEventInput & { readonly id: string }) | null;
  readonly session: StudySession;
  progressSaved: boolean;
  eventSaved: boolean;
  sessionSaved: boolean;
  readonly onSuccess:
    | { readonly kind: 'start_burst'; readonly queue: ActiveBurstEntry[]; readonly session: StudySession }
    | {
        readonly kind: 'complete_resumed_session';
        readonly session: StudySession;
        readonly summary: BurstSummaryStats;
      }
    | { readonly kind: 'start_fresh' }
    | { readonly kind: 'advance'; readonly outcome: PendingOutcome }
    | { readonly kind: 'exit_burst' };
}

interface LoadedStudyData {
  readonly activeTierId: string;
  readonly rolledOverFromTierId: string | null;
  readonly burst: StudyBurst;
  readonly nextDueAt: string | null;
  readonly loadedProgress: WordProgress[];
  readonly frontierLexemes: Lexeme[];
  readonly progressById: Map<string, WordProgress>;
  readonly lexemesById: Map<string, Lexeme>;
  readonly distractorPool: Lexeme[];
  readonly shardWarnings: string[];
  readonly reviewHistoryByLexeme: Map<string, ReviewEvent[]>;
  readonly activeSession: StudySession | null;
  readonly activeSessionEvents: ReviewEvent[];
}

const EMPTY_SUMMARY: BurstSummaryStats = {
  completedCount: 0,
  correctCount: 0,
  incorrectCount: 0,
  newlyMasteredCount: 0,
  struggledCount: 0,
  skippedKnownCount: 0,
  durationMs: 0,
};

function defaultNow(): string {
  return new Date().toISOString();
}

export function StudyView({
  storage,
  lexicon,
  onNavigate,
  now = defaultNow,
  burstSize = DEFAULT_BURST_SIZE,
}: StudyViewProps) {
  const [phase, setPhase] = useState<ViewPhase>('loading');
  const [reloadToken, setReloadToken] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadedData, setLoadedData] = useState<LoadedStudyData | null>(null);

  const [session, setSession] = useState<StudySession | null>(null);
  const [queue, setQueue] = useState<ActiveBurstEntry[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [cardSubPhase, setCardSubPhase] = useState<CardSubPhase>('prompt');
  const [summary, setSummary] = useState<BurstSummaryStats>(EMPTY_SUMMARY);

  const [typedAnswer, setTypedAnswer] = useState('');
  const [hintUsed, setHintUsed] = useState(false);
  const [recallGrade, setRecallGrade] = useState<ActiveRecallGradeResult | null>(null);
  const [ratingPreviews, setRatingPreviews] = useState<SrsPreviewMap | null>(null);
  const [pendingRecallNow, setPendingRecallNow] = useState<string | null>(null);
  const [recognitionFeedback, setRecognitionFeedback] = useState<RecognitionFeedback | null>(null);
  const [pendingAfterRecFeedback, setPendingAfterRecFeedback] = useState<{
    readonly nextIndex: number;
    readonly nextMode: CardMode | null;
    readonly nextProgress: WordProgress;
    readonly completeBurst: boolean;
  } | null>(null);

  const [exitGuardOpen, setExitGuardOpen] = useState(false);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [pendingPersist, setPendingPersist] = useState<PendingPersist | null>(null);
  const [busy, setBusy] = useState(false);

  const adapterRef = useRef<StorageAdapter | null>(null);
  const loaderRef = useRef<LexiconLoader | null>(null);
  const nowRef = useRef(now);
  const burstSizeRef = useRef(burstSize);
  const isMountedRef = useRef(true);
  const busyRef = useRef(false);
  const itemShownPerfRef = useRef<number>(0);

  const recallInputRef = useRef<HTMLInputElement | null>(null);
  const lemmaFocusRef = useRef<HTMLHeadingElement | null>(null);
  const exitKeepButtonRef = useRef<HTMLButtonElement | null>(null);
  const startButtonRef = useRef<HTMLButtonElement | null>(null);
  const resumeButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    nowRef.current = now;
  }, [now]);

  useEffect(() => {
    burstSizeRef.current = burstSize;
  }, [burstSize]);

  useEffect(() => {
    isMountedRef.current = true;
    const ownsAdapter = storage === undefined;
    const activeAdapter = storage ?? createDexieStorageAdapter();
    const activeLoader = lexicon ?? createLexiconLoader();
    adapterRef.current = activeAdapter;
    loaderRef.current = activeLoader;

    return () => {
      isMountedRef.current = false;
      if (ownsAdapter) {
        void activeAdapter.close();
      }
    };
  }, [storage, lexicon]);

  // Initial load & reload trigger without calling setState synchronously inside the effect.
  useEffect(() => {
    let cancelled = false;

    async function loadStudyFrontier() {
      const activeAdapter = adapterRef.current ?? storage ?? createDexieStorageAdapter();
      const activeLoader = loaderRef.current ?? lexicon ?? createLexiconLoader();
      adapterRef.current = activeAdapter;
      loaderRef.current = activeLoader;

      const [runsRes, progressRes, sessionsRes] = await Promise.all([
        activeAdapter.listPlacementRuns(),
        activeAdapter.listWordProgress(),
        activeAdapter.listStudySessions(),
      ]);

      if (cancelled || !isMountedRef.current) return;

      if (!runsRes.ok) {
        setLoadError(`Could not read placement history: ${runsRes.error.message}`);
        setPhase('load_error');
        return;
      }
      if (!progressRes.ok) {
        setLoadError(`Could not read word progress: ${progressRes.error.message}`);
        setPhase('load_error');
        return;
      }
      if (!sessionsRes.ok) {
        setLoadError(`Could not read study sessions: ${sessionsRes.error.message}`);
        setPhase('load_error');
        return;
      }

      const activeSession = findLatestActiveSession(sessionsRes.value);
      const initialTierId =
        activeSession?.tierId && activeSession.tierId.trim().length > 0
          ? activeSession.tierId.trim()
          : resolveStartingTierId(runsRes.value);
      const currentNow = nowRef.current();

      const manifestRes = await activeLoader.loadManifest();
      if (cancelled || !isMountedRef.current) return;
      if (!manifestRes.ok) {
        setLoadError(`Could not load lexicon manifest: ${manifestRes.error.message}`);
        setPhase('load_error');
        return;
      }

      const progressById = new Map<string, WordProgress>();
      for (const record of progressRes.value) {
        progressById.set(record.lexemeId, record);
      }

      // Roll forward across manifest tiers when the active tier has zero unseen words (E04-REQ-23).
      const candidateTierIds = getRolloverTierCandidates(manifestRes.value.tiers, initialTierId);
      const lexemesById = new Map<string, Lexeme>();
      const loadedShardTiers = new Set<string>();
      const shardWarnings: string[] = [];

      let activeTierId = initialTierId;
      let frontierLexemes: Lexeme[] = [];
      let rolledOverFromTierId: string | null = null;
      let rolloverErrorMessage: string | null = null;

      for (let i = 0; i < candidateTierIds.length; i += 1) {
        const candidateTierId = candidateTierIds[i];
        if (!candidateTierId) continue;

        const shardRes = await activeLoader.loadShard(candidateTierId);
        if (cancelled || !isMountedRef.current) return;

        if (!shardRes.ok) {
          if (i === 0) {
            setLoadError(
              `Could not load vocabulary shard for ${formatTierLabel(candidateTierId)}: ${shardRes.error.message}`,
            );
            setPhase('load_error');
            return;
          }
          rolloverErrorMessage = `Could not load vocabulary shard for ${formatTierLabel(candidateTierId)}: ${shardRes.error.message}`;
          break;
        }

        loadedShardTiers.add(candidateTierId);
        for (const lex of shardRes.value) {
          lexemesById.set(lex.id, lex);
        }

        const unseenInTier = shardRes.value.some((lex) => {
          const existing = progressById.get(lex.id);
          return !existing || existing.stage === 'unseen';
        });

        activeTierId = candidateTierId;
        frontierLexemes = shardRes.value;
        if (unseenInTier) {
          if (candidateTierId !== initialTierId) {
            rolledOverFromTierId = initialTierId;
          }
          break;
        }
      }

      // Lazily load only distinct extra tier shards referenced by due reviews not yet fetched.
      const extraTierIds = collectExtraDueTierIds(
        progressRes.value,
        activeTierId,
        (record) =>
          record.stage !== 'known_baseline' &&
          record.stage !== 'unseen' &&
          isSrsDue(record.srs, currentNow),
      ).filter((tierId) => !loadedShardTiers.has(tierId));

      if (extraTierIds.length > 0) {
        const extraResults = await Promise.all(
          extraTierIds.map(async (tierId) => ({
            tierId,
            result: await activeLoader.loadShard(tierId),
          })),
        );
        if (cancelled || !isMountedRef.current) return;

        for (const entry of extraResults) {
          if (entry.result.ok) {
            loadedShardTiers.add(entry.tierId);
            for (const lex of entry.result.value) {
              lexemesById.set(lex.id, lex);
            }
          } else {
            shardWarnings.push(
              `Skipped due reviews in ${formatTierLabel(entry.tierId)}: ${entry.result.error.message}`,
            );
          }
        }
      }

      // Only include progress rows whose lexeme is loaded so missing review shards are isolated cleanly.
      const loadedProgress = progressRes.value.filter(
        (record) =>
          record.stage === 'known_baseline' ||
          record.stage === 'unseen' ||
          lexemesById.has(record.lexemeId),
      );

      if (rolloverErrorMessage) {
        const hasLoadedDueReviews = loadedProgress.some(
          (record) =>
            record.stage !== 'known_baseline' &&
            record.stage !== 'unseen' &&
            isSrsDue(record.srs, currentNow),
        );
        if (!hasLoadedDueReviews && !activeSession) {
          setLoadError(rolloverErrorMessage);
          setPhase('load_error');
          return;
        }
        shardWarnings.push(rolloverErrorMessage);
      }

      const burst = composeStudyBurst({
        now: currentNow,
        progress: loadedProgress,
        frontierLexemes,
        activeTierId,
        burstSize: burstSizeRef.current,
        // Avoid starving due reviews when a tiny 1-item burst rolls over into a new tier.
        ...(burstSizeRef.current <= 1 ? { minNewWordsPerBurst: 0 } : {}),
      });

      const nextDueAt = findNextScheduledDueAt(progressRes.value, currentNow);

      let activeSessionEvents: ReviewEvent[] = [];
      if (activeSession) {
        const sessionEventsRes = await activeAdapter.getReviewEventsBySession(activeSession.id);
        if (cancelled || !isMountedRef.current) return;
        if (!sessionEventsRes.ok) {
          setLoadError(`Could not read saved session history: ${sessionEventsRes.error.message}`);
          setPhase('load_error');
          return;
        }
        activeSessionEvents = sessionEventsRes.value;
      }

      const historyLexemeIds = new Set<string>(burst.items.map((item) => item.lexemeId));
      for (const ev of activeSessionEvents) {
        historyLexemeIds.add(ev.lexemeId);
      }

      const historyEntries = await Promise.all(
        [...historyLexemeIds].map(async (lexemeId) => {
          const histRes = await activeAdapter.getReviewEventsByLexeme(lexemeId);
          return [lexemeId, histRes.ok ? histRes.value : []] as const;
        }),
      );
      if (cancelled || !isMountedRef.current) return;

      const reviewHistoryByLexeme = new Map<string, ReviewEvent[]>(historyEntries);
      const distractorPool =
        frontierLexemes.length >= 4 ? [...frontierLexemes] : [...lexemesById.values()];

      setLoadedData({
        activeTierId,
        rolledOverFromTierId,
        burst,
        nextDueAt,
        loadedProgress,
        frontierLexemes: [...frontierLexemes],
        progressById,
        lexemesById,
        distractorPool,
        shardWarnings,
        reviewHistoryByLexeme,
        activeSession,
        activeSessionEvents,
      });
      setLoadError(null);
      if (activeSession) {
        setPhase('resume_prompt');
      } else {
        setPhase(burst.items.length === 0 ? 'empty' : 'ready');
      }
    }

    void loadStudyFrontier();

    return () => {
      cancelled = true;
    };
  }, [storage, lexicon, reloadToken]);

  const currentEntry = queue[currentIndex] ?? null;

  const recognitionOptions = useMemo(() => {
    if (!currentEntry || !loadedData || currentEntry.mode !== 'recognition') {
      return [];
    }
    return buildRecognitionOptions(currentEntry.lexeme, loadedData.distractorPool, 4);
  }, [currentEntry, loadedData]);

  // Deterministic focus movement across states (INV-5).
  useEffect(() => {
    if (exitGuardOpen) {
      exitKeepButtonRef.current?.focus();
      return;
    }
    if (phase === 'resume_prompt') {
      resumeButtonRef.current?.focus();
      return;
    }
    if (phase === 'ready') {
      startButtonRef.current?.focus();
      return;
    }
    if (phase !== 'active' || !currentEntry) {
      return;
    }
    if (
      cardSubPhase === 'prompt' &&
      (currentEntry.mode === 'recall' || currentEntry.mode === 'srs_review')
    ) {
      recallInputRef.current?.focus();
    } else if (cardSubPhase === 'prompt' && currentEntry.mode === 'teach') {
      lemmaFocusRef.current?.focus();
    }
  }, [phase, currentIndex, currentEntry, cardSubPhase, exitGuardOpen]);

  const applyPersistSuccess = useCallback(
    (onSuccess: PendingPersist['onSuccess']) => {
      setWriteError(null);
      setPendingPersist(null);

      if (onSuccess.kind === 'start_burst') {
        itemShownPerfRef.current = performance.now();
        setQueue(onSuccess.queue);
        setSession(onSuccess.session);
        setCurrentIndex(0);
        setCardSubPhase('prompt');
        setSummary(EMPTY_SUMMARY);
        setTypedAnswer('');
        setHintUsed(false);
        setRecallGrade(null);
        setRatingPreviews(null);
        setPendingRecallNow(null);
        setRecognitionFeedback(null);
        setPendingAfterRecFeedback(null);
        setExitGuardOpen(false);
        setPhase('active');
        return;
      }

      if (onSuccess.kind === 'complete_resumed_session') {
        setSession(onSuccess.session);
        setSummary(onSuccess.summary);
        setQueue([]);
        setCurrentIndex(0);
        setCardSubPhase('prompt');
        setExitGuardOpen(false);
        setPhase('summary');
        return;
      }

      if (onSuccess.kind === 'start_fresh') {
        setSession(null);
        setQueue([]);
        setCurrentIndex(0);
        setCardSubPhase('prompt');
        setSummary(EMPTY_SUMMARY);
        setExitGuardOpen(false);
        setPhase('loading');
        setReloadToken((prev) => prev + 1);
        return;
      }

      if (onSuccess.kind === 'exit_burst') {
        setExitGuardOpen(false);
        if (onNavigate) {
          onNavigate('/');
        } else {
          setPhase('loading');
          setReloadToken((prev) => prev + 1);
        }
        return;
      }

      const { outcome } = onSuccess;
      setSession(outcome.nextSession);
      setSummary(outcome.nextSummary);

      setLoadedData((prev) => {
        if (!prev) return prev;
        const nextProgressMap = new Map(prev.progressById);
        nextProgressMap.set(outcome.nextProgress.lexemeId, outcome.nextProgress);
        return { ...prev, progressById: nextProgressMap };
      });

      if (outcome.recognitionFeedback) {
        setRecognitionFeedback(outcome.recognitionFeedback);
        setPendingAfterRecFeedback({
          nextIndex: outcome.nextIndex,
          nextMode: outcome.nextMode,
          nextProgress: outcome.nextProgress,
          completeBurst: outcome.completeBurst,
        });
        setCardSubPhase('recognition_feedback');
        return;
      }

      setTypedAnswer('');
      setHintUsed(false);
      setRecallGrade(null);
      setRatingPreviews(null);
      setPendingRecallNow(null);
      setRecognitionFeedback(null);
      setPendingAfterRecFeedback(null);

      if (outcome.completeBurst) {
        setPhase('summary');
        return;
      }

      setQueue((prev) => {
        const next = [...prev];
        const existing = next[currentIndex];
        if (existing && outcome.nextIndex === currentIndex && outcome.nextMode !== null) {
          next[currentIndex] = {
            ...existing,
            progress: outcome.nextProgress,
            mode: outcome.nextMode,
          };
        }
        return next;
      });
      itemShownPerfRef.current = performance.now();
      setCurrentIndex(outcome.nextIndex);
      setCardSubPhase('prompt');
    },
    [currentIndex, onNavigate],
  );

  const executePersist = useCallback(
    async (task: PendingPersist) => {
      const activeAdapter = adapterRef.current;
      if (!activeAdapter) {
        setWriteError('Storage adapter is unavailable.');
        setPendingPersist(task);
        return;
      }

      busyRef.current = true;
      setBusy(true);
      setWriteError(null);

      const working: PendingPersist = { ...task };

      if (working.progress && !working.progressSaved) {
        const res = await activeAdapter.saveWordProgress(working.progress);
        if (!isMountedRef.current) return;
        if (!res.ok) {
          busyRef.current = false;
          setBusy(false);
          setPendingPersist(working);
          setWriteError(`Failed to save word progress: ${res.error.message}`);
          return;
        }
        working.progressSaved = true;
      }

      if (working.event && !working.eventSaved) {
        const res = await activeAdapter.appendReviewEvent(working.event);
        if (!isMountedRef.current) return;
        if (!res.ok) {
          busyRef.current = false;
          setBusy(false);
          setPendingPersist(working);
          setWriteError(`Failed to append review event: ${res.error.message}`);
          return;
        }
        working.eventSaved = true;
        const appendedEvent = res.value;
        setLoadedData((prev) => {
          if (!prev) return prev;
          const nextHistory = new Map(prev.reviewHistoryByLexeme);
          const existing = nextHistory.get(appendedEvent.lexemeId) ?? [];
          nextHistory.set(appendedEvent.lexemeId, [...existing, appendedEvent]);
          return { ...prev, reviewHistoryByLexeme: nextHistory };
        });
      }

      if (!working.sessionSaved) {
        const res = await activeAdapter.saveStudySession(working.session);
        if (!isMountedRef.current) return;
        if (!res.ok) {
          busyRef.current = false;
          setBusy(false);
          setPendingPersist(working);
          setWriteError(`Failed to save study session: ${res.error.message}`);
          return;
        }
        working.sessionSaved = true;
      }

      busyRef.current = false;
      setBusy(false);
      applyPersistSuccess(working.onSuccess);
    },
    [applyPersistSuccess],
  );

  const handleRetryWrite = useCallback(() => {
    if (!pendingPersist || busyRef.current) return;
    void executePersist(pendingPersist);
  }, [pendingPersist, executePersist]);

  const handleRetryLoad = useCallback(() => {
    setLoadError(null);
    setPhase('loading');
    setReloadToken((prev) => prev + 1);
  }, []);

  const handleStartBurst = useCallback(() => {
    if (!loadedData || loadedData.burst.items.length === 0 || busyRef.current) return;
    const startedAt = nowRef.current();

    const entries: ActiveBurstEntry[] = [];
    for (const item of loadedData.burst.items) {
      const lexeme = loadedData.lexemesById.get(item.lexemeId);
      if (!lexeme) continue;
      const progress =
        loadedData.progressById.get(item.lexemeId) ??
        createInitialWordProgress(item.lexemeId, item.tierId, startedAt, lexeme.lexiconVersion);
      entries.push({
        item,
        lexeme,
        progress,
        mode: resolveInitialCardMode(item, progress.stage),
      });
    }

    if (entries.length === 0) {
      setPhase('empty');
      return;
    }

    const newSession: StudySession = {
      id: crypto.randomUUID(),
      status: 'active',
      startedAt,
      dueReviewCount: entries.filter((entry) => entry.item.kind === 'due_review').length,
      newWordCount: entries.filter((entry) => entry.item.kind === 'new_word').length,
      completedItemCount: 0,
      correctCount: 0,
      incorrectCount: 0,
      tierId: loadedData.activeTierId,
    };

    void executePersist({
      progress: null,
      event: null,
      session: newSession,
      progressSaved: true,
      eventSaved: true,
      sessionSaved: false,
      onSuccess: {
        kind: 'start_burst',
        queue: entries,
        session: newSession,
      },
    });
  }, [loadedData, executePersist]);

  const handleResumeSession = useCallback(() => {
    if (!loadedData || !loadedData.activeSession || busyRef.current) return;
    const activeSession = loadedData.activeSession;
    const resumeNow = nowRef.current();

    const remainingItems = buildResumeBurstItems({
      session: activeSession,
      sessionEvents: loadedData.activeSessionEvents,
      now: resumeNow,
      loadedProgress: loadedData.loadedProgress,
      progressById: loadedData.progressById,
      frontierLexemes: loadedData.frontierLexemes,
      lexemesById: loadedData.lexemesById,
      activeTierId: loadedData.activeTierId,
    });

    const entries: ActiveBurstEntry[] = [];
    for (const item of remainingItems) {
      const lexeme = loadedData.lexemesById.get(item.lexemeId);
      if (!lexeme) continue;
      const progress =
        loadedData.progressById.get(item.lexemeId) ??
        createInitialWordProgress(item.lexemeId, item.tierId, resumeNow, lexeme.lexiconVersion);
      entries.push({
        item,
        lexeme,
        progress,
        mode: resolveInitialCardMode(item, progress.stage),
      });
    }

    if (entries.length === 0) {
      const durationMs = Math.max(0, Date.parse(resumeNow) - Date.parse(activeSession.startedAt));
      const completedSession: StudySession = {
        ...activeSession,
        status: 'completed',
        completedAt: resumeNow,
        durationMs,
      };
      const finalSummary: BurstSummaryStats = {
        completedCount: activeSession.completedItemCount,
        correctCount: activeSession.correctCount,
        incorrectCount: activeSession.incorrectCount,
        newlyMasteredCount: 0,
        struggledCount: 0,
        skippedKnownCount: 0,
        durationMs,
      };
      void executePersist({
        progress: null,
        event: null,
        session: completedSession,
        progressSaved: true,
        eventSaved: true,
        sessionSaved: false,
        onSuccess: {
          kind: 'complete_resumed_session',
          session: completedSession,
          summary: finalSummary,
        },
      });
      return;
    }

    itemShownPerfRef.current = performance.now();
    setWriteError(null);
    setPendingPersist(null);
    setQueue(entries);
    setSession(activeSession);
    setCurrentIndex(0);
    setCardSubPhase('prompt');
    setSummary({
      completedCount: activeSession.completedItemCount,
      correctCount: activeSession.correctCount,
      incorrectCount: activeSession.incorrectCount,
      newlyMasteredCount: 0,
      struggledCount: 0,
      skippedKnownCount: 0,
      durationMs: 0,
    });
    setTypedAnswer('');
    setHintUsed(false);
    setRecallGrade(null);
    setRatingPreviews(null);
    setPendingRecallNow(null);
    setRecognitionFeedback(null);
    setPendingAfterRecFeedback(null);
    setExitGuardOpen(false);
    setPhase('active');
  }, [loadedData, executePersist]);

  const handleStartFresh = useCallback(() => {
    if (!loadedData || !loadedData.activeSession || busyRef.current) return;
    const activeSession = loadedData.activeSession;
    const abandonNow = nowRef.current();
    const durationMs = Math.max(0, Date.parse(abandonNow) - Date.parse(activeSession.startedAt));
    const abandonedSession: StudySession = {
      ...activeSession,
      status: 'abandoned',
      completedAt: abandonNow,
      durationMs,
    };

    void executePersist({
      progress: null,
      event: null,
      session: abandonedSession,
      progressSaved: true,
      eventSaved: true,
      sessionSaved: false,
      onSuccess: { kind: 'start_fresh' },
    });
  }, [loadedData, executePersist]);

  const handleStartAnotherBurst = useCallback(() => {
    setSession(null);
    setQueue([]);
    setCurrentIndex(0);
    setCardSubPhase('prompt');
    setWriteError(null);
    setPendingPersist(null);
    setPhase('loading');
    setReloadToken((prev) => prev + 1);
  }, []);

  const handleTeachAdvance = useCallback(() => {
    if (!currentEntry || !session || busyRef.current || pendingPersist) return;
    const eventNow = nowRef.current();
    const responseMs = Math.max(0, Math.round(performance.now() - itemShownPerfRef.current));
    const transitionResult = applyMasteryEvent(currentEntry.progress, {
      kind: 'teach_view',
      now: eventNow,
    });
    if (!transitionResult.ok) {
      setWriteError(transitionResult.error.message);
      return;
    }

    const transition = transitionResult.value;
    const event: ReviewEventInput & { readonly id: string } = {
      id: crypto.randomUUID(),
      lexemeId: currentEntry.lexeme.id,
      kind: 'teach_view',
      occurredAt: eventNow,
      responseMs,
      sessionId: session.id,
      stageBefore: transition.stageBefore,
      stageAfter: transition.stageAfter,
      ...(transition.note ? { note: transition.note } : {}),
    };

    const outcome: PendingOutcome = {
      nextIndex: currentIndex,
      nextMode: 'recognition',
      nextProgress: transition.progress,
      completeBurst: false,
      nextSummary: summary,
      recognitionFeedback: null,
      nextSession: session,
    };

    void executePersist({
      progress: transition.progress,
      event,
      session,
      progressSaved: false,
      eventSaved: false,
      sessionSaved: true,
      onSuccess: { kind: 'advance', outcome },
    });
  }, [currentEntry, session, pendingPersist, currentIndex, summary, executePersist]);

  const handleSkipKnown = useCallback(() => {
    if (!currentEntry || !session || busyRef.current || pendingPersist) return;
    const eventNow = nowRef.current();
    const responseMs = Math.max(0, Math.round(performance.now() - itemShownPerfRef.current));
    const transitionResult = applyMasteryEvent(currentEntry.progress, {
      kind: 'skip_known',
      now: eventNow,
    });
    if (!transitionResult.ok) {
      setWriteError(transitionResult.error.message);
      return;
    }

    const transition = transitionResult.value;
    const isLast = currentIndex >= queue.length - 1;
    const durationMs = Math.max(0, Date.parse(eventNow) - Date.parse(session.startedAt));

    const nextSession: StudySession = {
      ...session,
      completedItemCount: session.completedItemCount + 1,
      ...(isLast ? { status: 'completed' as const, completedAt: eventNow, durationMs } : {}),
    };

    const nextSummary: BurstSummaryStats = {
      ...summary,
      completedCount: summary.completedCount + 1,
      skippedKnownCount: summary.skippedKnownCount + 1,
      durationMs: isLast ? durationMs : summary.durationMs,
    };

    const event: ReviewEventInput & { readonly id: string } = {
      id: crypto.randomUUID(),
      lexemeId: currentEntry.lexeme.id,
      kind: 'skip_known',
      occurredAt: eventNow,
      responseMs,
      sessionId: session.id,
      stageBefore: transition.stageBefore,
      stageAfter: transition.stageAfter,
      ...(transition.note ? { note: transition.note } : {}),
    };

    const outcome: PendingOutcome = {
      nextIndex: isLast ? currentIndex : currentIndex + 1,
      nextMode: null,
      nextProgress: transition.progress,
      completeBurst: isLast,
      nextSummary,
      recognitionFeedback: null,
      nextSession,
    };

    void executePersist({
      progress: transition.progress,
      event,
      session: nextSession,
      progressSaved: false,
      eventSaved: false,
      sessionSaved: false,
      onSuccess: { kind: 'advance', outcome },
    });
  }, [currentEntry, session, pendingPersist, currentIndex, queue.length, summary, executePersist]);

  const handleSelectRecognition = useCallback(
    (optionIndex: number) => {
      if (
        !currentEntry ||
        !session ||
        !loadedData ||
        currentEntry.mode !== 'recognition' ||
        cardSubPhase !== 'prompt' ||
        busyRef.current ||
        pendingPersist
      ) {
        return;
      }

      const selected = recognitionOptions[optionIndex];
      if (!selected) return;

      const eventNow = nowRef.current();
      const responseMs = Math.max(0, Math.round(performance.now() - itemShownPerfRef.current));
      const correct = selected.id === currentEntry.lexeme.id;
      const history = loadedData.reviewHistoryByLexeme.get(currentEntry.lexeme.id) ?? [];

      const transitionResult = applyMasteryEvent(
        currentEntry.progress,
        {
          kind: 'recognition',
          now: eventNow,
          correct,
        },
        { eventHistory: history },
      );
      if (!transitionResult.ok) {
        setWriteError(transitionResult.error.message);
        return;
      }

      const transition = transitionResult.value;
      const isLast = currentIndex >= queue.length - 1;
      const completeBurst = !correct && isLast;
      const durationMs = Math.max(0, Date.parse(eventNow) - Date.parse(session.startedAt));

      const nextSession: StudySession = {
        ...session,
        correctCount: session.correctCount + (correct ? 1 : 0),
        incorrectCount: session.incorrectCount + (correct ? 0 : 1),
        completedItemCount: session.completedItemCount + (!correct ? 1 : 0),
        ...(completeBurst ? { status: 'completed' as const, completedAt: eventNow, durationMs } : {}),
      };

      const nextSummary: BurstSummaryStats = {
        ...summary,
        completedCount: summary.completedCount + (!correct ? 1 : 0),
        correctCount: summary.correctCount + (correct ? 1 : 0),
        incorrectCount: summary.incorrectCount + (correct ? 0 : 1),
        struggledCount: summary.struggledCount + (transition.routedToStruggled ? 1 : 0),
        durationMs: completeBurst ? durationMs : summary.durationMs,
      };

      const event: ReviewEventInput & { readonly id: string } = {
        id: crypto.randomUUID(),
        lexemeId: currentEntry.lexeme.id,
        kind: 'recognition',
        occurredAt: eventNow,
        correct,
        responseMs,
        sessionId: session.id,
        stageBefore: transition.stageBefore,
        stageAfter: transition.stageAfter,
        ...(transition.note ? { note: transition.note } : {}),
      };

      const outcome: PendingOutcome = {
        nextIndex: correct ? currentIndex : isLast ? currentIndex : currentIndex + 1,
        nextMode: correct ? 'recall' : null,
        nextProgress: transition.progress,
        completeBurst,
        nextSummary,
        recognitionFeedback: {
          selectedLexemeId: selected.id,
          selectedLemma: selected.lemma,
          correct,
          targetLemma: currentEntry.lexeme.lemma,
          stageAfter: transition.stageAfter,
        },
        nextSession,
      };

      void executePersist({
        progress: transition.progress,
        event,
        session: nextSession,
        progressSaved: false,
        eventSaved: false,
        sessionSaved: false,
        onSuccess: { kind: 'advance', outcome },
      });
    },
    [
      currentEntry,
      session,
      loadedData,
      cardSubPhase,
      pendingPersist,
      recognitionOptions,
      currentIndex,
      queue.length,
      summary,
      executePersist,
    ],
  );

  const handleContinueAfterRecognition = useCallback(() => {
    if (!pendingAfterRecFeedback || busyRef.current || pendingPersist) return;
    const pending = pendingAfterRecFeedback;
    setRecognitionFeedback(null);
    setPendingAfterRecFeedback(null);
    setTypedAnswer('');
    setHintUsed(false);
    setRecallGrade(null);
    setRatingPreviews(null);
    setPendingRecallNow(null);

    if (pending.completeBurst) {
      setPhase('summary');
      return;
    }

    setQueue((prev) => {
      const next = [...prev];
      const existing = next[currentIndex];
      if (existing && pending.nextIndex === currentIndex && pending.nextMode !== null) {
        next[currentIndex] = {
          ...existing,
          progress: pending.nextProgress,
          mode: pending.nextMode,
        };
      }
      return next;
    });
    itemShownPerfRef.current = performance.now();
    setCurrentIndex(pending.nextIndex);
    setCardSubPhase('prompt');
  }, [pendingAfterRecFeedback, pendingPersist, currentIndex]);

  const handleRevealHint = useCallback(() => {
    setHintUsed(true);
    recallInputRef.current?.focus();
  }, []);

  const handleSubmitRecall = useCallback(
    (event?: FormEvent<HTMLFormElement>) => {
      event?.preventDefault();
      if (
        !currentEntry ||
        cardSubPhase !== 'prompt' ||
        (currentEntry.mode !== 'recall' && currentEntry.mode !== 'srs_review') ||
        busyRef.current ||
        pendingPersist
      ) {
        return;
      }

      const evalNow = nowRef.current();
      const grade = gradeActiveRecall(typedAnswer, currentEntry.lexeme.lemma, { hintUsed });
      const previewsResult = previewSrsReviews(currentEntry.progress.srs, evalNow);
      if (!previewsResult.ok) {
        setWriteError(previewsResult.error.message);
        return;
      }

      setRecallGrade(grade);
      setRatingPreviews(previewsResult.value);
      setPendingRecallNow(evalNow);
      setCardSubPhase('rating');
    },
    [currentEntry, cardSubPhase, pendingPersist, typedAnswer, hintUsed],
  );

  const handleConfirmRating = useCallback(
    (rating: ReviewRating) => {
      if (
        !currentEntry ||
        !session ||
        !loadedData ||
        !recallGrade ||
        cardSubPhase !== 'rating' ||
        busyRef.current ||
        pendingPersist
      ) {
        return;
      }

      if (rating > recallGrade.maxRating) {
        return;
      }

      const eventNow = pendingRecallNow ?? nowRef.current();
      const responseMs = Math.max(0, Math.round(performance.now() - itemShownPerfRef.current));
      const history = loadedData.reviewHistoryByLexeme.get(currentEntry.lexeme.id) ?? [];
      const eventKind = currentEntry.mode === 'srs_review' ? 'srs_review' : 'recall';

      const transitionResult = applyMasteryEvent(
        currentEntry.progress,
        eventKind === 'srs_review'
          ? {
              kind: 'srs_review',
              now: eventNow,
              rating,
              hintUsed: recallGrade.hintUsed,
              acceptedWithTypo: recallGrade.acceptedWithTypo,
              ...(recallGrade.note ? { note: recallGrade.note } : {}),
            }
          : {
              kind: 'recall',
              now: eventNow,
              correct: recallGrade.correct,
              rating,
              hintUsed: recallGrade.hintUsed,
              acceptedWithTypo: recallGrade.acceptedWithTypo,
              ...(recallGrade.note ? { note: recallGrade.note } : {}),
            },
        { eventHistory: history },
      );

      if (!transitionResult.ok) {
        setWriteError(transitionResult.error.message);
        return;
      }

      const transition = transitionResult.value;
      const isPass = transition.correct ?? rating >= 2;
      const isLast = currentIndex >= queue.length - 1;
      const durationMs = Math.max(0, Date.parse(eventNow) - Date.parse(session.startedAt));

      const nextSession: StudySession = {
        ...session,
        completedItemCount: session.completedItemCount + 1,
        correctCount: session.correctCount + (isPass ? 1 : 0),
        incorrectCount: session.incorrectCount + (isPass ? 0 : 1),
        ...(isLast ? { status: 'completed' as const, completedAt: eventNow, durationMs } : {}),
      };

      const nextSummary: BurstSummaryStats = {
        ...summary,
        completedCount: summary.completedCount + 1,
        correctCount: summary.correctCount + (isPass ? 1 : 0),
        incorrectCount: summary.incorrectCount + (isPass ? 0 : 1),
        newlyMasteredCount: summary.newlyMasteredCount + (transition.promotedToMastered ? 1 : 0),
        struggledCount: summary.struggledCount + (transition.routedToStruggled ? 1 : 0),
        durationMs: isLast ? durationMs : summary.durationMs,
      };

      const event: ReviewEventInput & { readonly id: string } = {
        id: crypto.randomUUID(),
        lexemeId: currentEntry.lexeme.id,
        kind: eventKind,
        occurredAt: eventNow,
        correct: isPass,
        rating: transition.effectiveRating ?? rating,
        responseMs,
        ...(transition.intervalDays !== undefined ? { intervalDays: transition.intervalDays } : {}),
        sessionId: session.id,
        stageBefore: transition.stageBefore,
        stageAfter: transition.stageAfter,
        ...(transition.note ? { note: transition.note } : {}),
      };

      const outcome: PendingOutcome = {
        nextIndex: isLast ? currentIndex : currentIndex + 1,
        nextMode: null,
        nextProgress: transition.progress,
        completeBurst: isLast,
        nextSummary,
        recognitionFeedback: null,
        nextSession,
      };

      void executePersist({
        progress: transition.progress,
        event,
        session: nextSession,
        progressSaved: false,
        eventSaved: false,
        sessionSaved: false,
        onSuccess: { kind: 'advance', outcome },
      });
    },
    [
      currentEntry,
      session,
      loadedData,
      recallGrade,
      cardSubPhase,
      pendingPersist,
      pendingRecallNow,
      currentIndex,
      queue.length,
      summary,
      executePersist,
    ],
  );

  const handleConfirmExit = useCallback(() => {
    if (!session || busyRef.current) return;
    const exitNow = nowRef.current();
    const durationMs = Math.max(0, Date.parse(exitNow) - Date.parse(session.startedAt));
    const abandonedSession: StudySession = {
      ...session,
      status: 'abandoned',
      completedAt: exitNow,
      durationMs,
    };

    void executePersist({
      progress: null,
      event: null,
      session: abandonedSession,
      progressSaved: true,
      eventSaved: true,
      sessionSaved: false,
      onSuccess: { kind: 'exit_burst' },
    });
  }, [session, executePersist]);

  const keyBindings = useMemo<readonly KeyBinding[]>(() => {
    if (exitGuardOpen) {
      return [
        {
          key: 'Escape',
          allowInInputs: true,
          preventDefault: true,
          handler: () => setExitGuardOpen(false),
        },
      ];
    }

    if (phase === 'ready') {
      return [
        {
          key: 'Enter',
          preventDefault: true,
          enabled: !busy && !pendingPersist,
          handler: () => handleStartBurst(),
        },
        {
          key: ' ',
          preventDefault: true,
          enabled: !busy && !pendingPersist,
          handler: () => handleStartBurst(),
        },
      ];
    }

    if (phase === 'summary') {
      return [
        {
          key: 'Enter',
          preventDefault: true,
          handler: () => handleStartAnotherBurst(),
        },
      ];
    }

    if (phase !== 'active' || !currentEntry) {
      return [];
    }

    const escBinding: KeyBinding = {
      key: 'Escape',
      allowInInputs: true,
      preventDefault: true,
      handler: () => setExitGuardOpen(true),
    };

    if (pendingPersist || busy) {
      return [escBinding];
    }

    if (cardSubPhase === 'prompt' && currentEntry.mode === 'teach') {
      return [
        escBinding,
        {
          key: 'Enter',
          preventDefault: true,
          handler: () => handleTeachAdvance(),
        },
        {
          key: ' ',
          preventDefault: true,
          handler: () => handleTeachAdvance(),
        },
        {
          key: 'k',
          preventDefault: true,
          handler: () => handleSkipKnown(),
        },
      ];
    }

    if (cardSubPhase === 'prompt' && currentEntry.mode === 'recognition') {
      return [
        escBinding,
        {
          key: '1',
          preventDefault: true,
          handler: () => handleSelectRecognition(0),
        },
        {
          key: '2',
          preventDefault: true,
          handler: () => handleSelectRecognition(1),
        },
        {
          key: '3',
          preventDefault: true,
          handler: () => handleSelectRecognition(2),
        },
        {
          key: '4',
          preventDefault: true,
          handler: () => handleSelectRecognition(3),
        },
      ];
    }

    if (cardSubPhase === 'recognition_feedback') {
      return [
        escBinding,
        {
          key: 'Enter',
          preventDefault: true,
          handler: () => handleContinueAfterRecognition(),
        },
        {
          key: ' ',
          preventDefault: true,
          handler: () => handleContinueAfterRecognition(),
        },
      ];
    }

    if (cardSubPhase === 'rating' && recallGrade) {
      return [
        escBinding,
        ...RATING_VALUES.map((rating) => ({
          key: String(rating),
          preventDefault: true,
          enabled: rating <= recallGrade.maxRating,
          handler: () => handleConfirmRating(rating),
        })),
        {
          key: 'Enter',
          preventDefault: true,
          handler: () => handleConfirmRating(recallGrade.suggestedRating),
        },
      ];
    }

    return [escBinding];
  }, [
    exitGuardOpen,
    phase,
    busy,
    pendingPersist,
    currentEntry,
    cardSubPhase,
    recallGrade,
    handleStartBurst,
    handleStartAnotherBurst,
    handleTeachAdvance,
    handleSkipKnown,
    handleSelectRecognition,
    handleContinueAfterRecognition,
    handleConfirmRating,
  ]);

  useKeyBindings(keyBindings);

  const hintMasked =
    currentEntry && hintUsed ? revealFirstLetterHint(currentEntry.lexeme.lemma) : null;

  return (
    <section aria-labelledby="page-heading">
      <h1 id="page-heading">Study Burst</h1>

      {phase === 'loading' && (
        <div className="study-card" role="status" aria-live="polite">
          <p>Loading your active vocabulary frontier and due reviews…</p>
        </div>
      )}

      {phase === 'load_error' && (
        <div className="study-card">
          <div className="study-alert" role="alert">
            <p>{loadError ?? 'Unable to load study data.'}</p>
          </div>
          <div className="study-actions">
            <button type="button" className="study-primary-button" onClick={handleRetryLoad}>
              Retry
            </button>
            <a href="#/place" className="study-secondary-button">
              Placement Quiz
            </a>
            <a href="#/" className="study-secondary-button">
              Back to Home
            </a>
          </div>
        </div>
      )}

      {phase === 'resume_prompt' && loadedData && loadedData.activeSession && (
        <div className="study-card">
          <div className="study-meta">
            <span className="study-badge is-accent">
              {formatTierLabel(loadedData.activeSession.tierId ?? loadedData.activeTierId)}
            </span>
            <span className="study-badge">
              {loadedData.activeSession.completedItemCount} of{' '}
              {loadedData.activeSession.dueReviewCount + loadedData.activeSession.newWordCount}{' '}
              completed
            </span>
            <span className="study-badge">
              {computeRemainingSessionItems(loadedData.activeSession)} remaining
            </span>
          </div>

          <h2>Unfinished burst found</h2>
          <p>
            You have an unfinished study burst from an earlier visit. Resume where you left off, or
            start fresh — all saved reviews and word progress are preserved either way.
          </p>

          {loadedData.shardWarnings.length > 0 && (
            <div className="study-notice" role="status">
              {loadedData.shardWarnings.map((warning) => (
                <p key={warning}>{warning}</p>
              ))}
            </div>
          )}

          {writeError && (
            <div className="study-alert" role="alert">
              <p>{writeError}</p>
              <button
                type="button"
                className="study-secondary-button"
                onClick={handleRetryWrite}
                disabled={busy}
              >
                Retry
              </button>
            </div>
          )}

          <div className="study-actions">
            <button
              ref={resumeButtonRef}
              type="button"
              className="study-primary-button"
              onClick={handleResumeSession}
              disabled={busy}
            >
              Resume
            </button>
            <button
              type="button"
              className="study-secondary-button"
              onClick={handleStartFresh}
              disabled={busy}
            >
              Start Fresh
            </button>
          </div>
          <p className="study-key-hint">
            Press <kbd>Enter</kbd> to resume · <kbd>Tab</kbd> then <kbd>Enter</kbd> to start fresh.
          </p>
        </div>
      )}

      {phase === 'empty' && loadedData && (
        <div className="study-card">
          <p className="study-meta">
            <span className="study-badge">{formatTierLabel(loadedData.activeTierId)}</span>
            <span className="study-badge">0 due reviews</span>
          </p>
          <h2>All caught up</h2>
          <p>No due reviews or unseen words remain across your vocabulary tiers.</p>
          {loadedData.nextDueAt ? (
            <p data-testid="next-due-at">
              Next review scheduled for{' '}
              <time dateTime={loadedData.nextDueAt}>
                {formatDueTimestamp(loadedData.nextDueAt)}
              </time>
              .
            </p>
          ) : (
            <p>No future reviews are scheduled yet.</p>
          )}
          <div className="study-actions">
            <button type="button" className="study-secondary-button" onClick={handleRetryLoad}>
              Check Again
            </button>
            <a href="#/profile" className="study-secondary-button">
              View Profile
            </a>
            <a href="#/" className="study-secondary-button">
              Back to Home
            </a>
          </div>
        </div>
      )}

      {phase === 'ready' && loadedData && (
        <div className="study-card">
          <div className="study-meta">
            <span className="study-badge is-accent">
              {formatTierLabel(loadedData.activeTierId)}
            </span>
            <span className="study-badge">
              {loadedData.burst.totalDueCount} due{' '}
              {loadedData.burst.totalDueCount === 1 ? 'review' : 'reviews'}
            </span>
            <span className="study-badge">
              {loadedData.burst.newItems.length} new{' '}
              {loadedData.burst.newItems.length === 1 ? 'word' : 'words'} queued
            </span>
            <span className="study-badge">
              {loadedData.burst.items.length}{' '}
              {loadedData.burst.items.length === 1 ? 'item' : 'items'} in burst
            </span>
          </div>

          {loadedData.rolledOverFromTierId && (
            <div className="study-notice" role="status" data-testid="tier-rollover-notice">
              <p>
                Rolled over from {formatTierLabel(loadedData.rolledOverFromTierId)} to{' '}
                {formatTierLabel(loadedData.activeTierId)} because all words in{' '}
                {formatTierLabel(loadedData.rolledOverFromTierId)} have been seen or mastered.
              </p>
            </div>
          )}

          {(loadedData.burst.backlogCapped ||
            loadedData.burst.totalDueCount > BURNOUT_WARNING_THRESHOLD) && (
            <div
              className={
                loadedData.burst.totalDueCount > BURNOUT_WARNING_THRESHOLD
                  ? 'study-backlog-banner is-burnout'
                  : 'study-backlog-banner'
              }
              role="status"
              data-testid="backlog-banner"
            >
              <p>
                <strong>Overdue backlog capped:</strong> {loadedData.burst.totalDueCount} overdue{' '}
                {loadedData.burst.totalDueCount === 1 ? 'review is' : 'reviews are'} waiting. This
                burst caps due reviews at {loadedData.burst.dueItems.length} and preserves{' '}
                <strong>
                  {loadedData.burst.reservedNewSlots} reserved new-word{' '}
                  {loadedData.burst.reservedNewSlots === 1 ? 'slot' : 'slots'}
                </strong>{' '}
                so your frontier keeps moving forward.
              </p>
              {loadedData.burst.totalDueCount > BURNOUT_WARNING_THRESHOLD && (
                <p className="study-burnout-warning" data-testid="burnout-warning">
                  <strong>Burnout warning:</strong> You have {loadedData.burst.totalDueCount}{' '}
                  overdue reviews (above {BURNOUT_WARNING_THRESHOLD}). Work through them in short
                  bursts at your own pace — you can still start right now.
                </p>
              )}
            </div>
          )}

          {loadedData.shardWarnings.length > 0 && (
            <div className="study-notice" role="status">
              {loadedData.shardWarnings.map((warning) => (
                <p key={warning}>{warning}</p>
              ))}
            </div>
          )}

          {writeError && (
            <div className="study-alert" role="alert">
              <p>{writeError}</p>
              <button
                type="button"
                className="study-secondary-button"
                onClick={handleRetryWrite}
                disabled={busy}
              >
                Retry
              </button>
            </div>
          )}

          <p>
            Short keyboard-first burst mixing due spaced-repetition reviews with new frontier words.
          </p>
          <div className="study-actions">
            <button
              ref={startButtonRef}
              type="button"
              className="study-primary-button"
              onClick={handleStartBurst}
              disabled={busy}
            >
              Start Burst
            </button>
            <a href="#/place" className="study-secondary-button">
              Retake Placement
            </a>
          </div>
          <p className="study-key-hint">
            Press <kbd>Enter</kbd> or <kbd>Space</kbd> to start.
          </p>
        </div>
      )}

      {phase === 'active' && currentEntry && loadedData && (
        <div className="study-card">
          <div className="study-meta">
            <span className="study-badge is-accent">
              Item {currentIndex + 1} of {queue.length}
            </span>
            <span className="study-badge">{formatTierLabel(currentEntry.lexeme.tierId)}</span>
            <span className="study-badge">
              {currentEntry.mode === 'teach'
                ? 'Teach'
                : currentEntry.mode === 'recognition'
                  ? 'Recognition'
                  : currentEntry.mode === 'srs_review'
                    ? 'SRS Review'
                    : 'Active Recall'}
            </span>
          </div>

          {writeError && (
            <div className="study-alert" role="alert">
              <p>{writeError}</p>
              <button
                type="button"
                className="study-secondary-button"
                onClick={handleRetryWrite}
                disabled={busy}
              >
                Retry
              </button>
            </div>
          )}

          {exitGuardOpen && (
            <div className="study-exit-guard" role="dialog" aria-label="Exit study burst">
              <p>Exit this burst? Progress on completed cards is already saved.</p>
              <div className="study-actions">
                <button
                  ref={exitKeepButtonRef}
                  type="button"
                  className="study-primary-button"
                  onClick={() => setExitGuardOpen(false)}
                >
                  Keep Studying
                </button>
                <button
                  type="button"
                  className="study-secondary-button"
                  onClick={handleConfirmExit}
                  disabled={busy}
                >
                  Save &amp; Exit
                </button>
              </div>
            </div>
          )}

          {currentEntry.mode === 'teach' && (
            <div>
              <h2 ref={lemmaFocusRef} tabIndex={-1} className="study-lemma">
                {currentEntry.lexeme.lemma}
              </h2>
              <PronounceButton
                word={currentEntry.lexeme.lemma}
                ipa={currentEntry.lexeme.ipa}
                shortcutEnabled={!exitGuardOpen}
              />
              <p className="study-pos">{formatPosLabel(currentEntry.lexeme.pos)}</p>

              <ul className="study-definitions">
                {currentEntry.lexeme.definitions.map((def, idx) => (
                  <li key={`${currentEntry.lexeme.id}-def-${idx}`}>{def}</li>
                ))}
              </ul>

              {currentEntry.lexeme.example && (
                <blockquote className="study-example">{currentEntry.lexeme.example}</blockquote>
              )}

              {(currentEntry.lexeme.registers.length > 0 ||
                currentEntry.lexeme.domains.length > 0) && (
                <ul className="study-detail-list" aria-label="Tags">
                  {currentEntry.lexeme.registers.map((reg) => (
                    <li key={`reg-${reg}`} className="study-badge">
                      {reg}
                    </li>
                  ))}
                  {currentEntry.lexeme.domains.map((domain) => (
                    <li key={`dom-${domain}`} className="study-badge">
                      {domain}
                    </li>
                  ))}
                </ul>
              )}

              {currentEntry.lexeme.roots.length > 0 && (
                <p className="study-roots">
                  <strong>Roots:</strong> {currentEntry.lexeme.roots.join(', ')}
                </p>
              )}

              <div className="study-actions">
                <button
                  type="button"
                  className="study-primary-button"
                  onClick={handleTeachAdvance}
                  disabled={busy || pendingPersist !== null}
                >
                  Continue
                </button>
                <button
                  type="button"
                  className="study-secondary-button"
                  onClick={handleSkipKnown}
                  disabled={busy || pendingPersist !== null}
                >
                  Already know
                </button>
              </div>
              <p className="study-key-hint">
                <kbd>Enter</kbd> / <kbd>Space</kbd> continue · <kbd>a</kbd> listen ·{' '}
                <kbd>k</kbd> already know · <kbd>Esc</kbd> exit
              </p>
            </div>
          )}

          {currentEntry.mode === 'recognition' && (
            <div>
              <p className="study-pos">{formatPosLabel(currentEntry.lexeme.pos)}</p>
              <p className="study-prompt">
                {currentEntry.lexeme.definitions[0] ?? 'Choose the matching word.'}
              </p>

              <div className="study-choices" role="group" aria-label="Recognition options">
                {recognitionOptions.map((option, idx) => {
                  const isSelected = recognitionFeedback?.selectedLexemeId === option.id;
                  const className =
                    cardSubPhase === 'recognition_feedback' && isSelected
                      ? recognitionFeedback.correct
                        ? 'study-choice-button is-selected-correct'
                        : 'study-choice-button is-selected-incorrect'
                      : 'study-choice-button';
                  return (
                    <button
                      key={option.id}
                      type="button"
                      className={className}
                      onClick={() => handleSelectRecognition(idx)}
                      disabled={
                        cardSubPhase !== 'prompt' || busy || pendingPersist !== null
                      }
                    >
                      <kbd className="study-choice-key">{idx + 1}</kbd>
                      <span>{option.lemma}</span>
                    </button>
                  );
                })}
              </div>

              {cardSubPhase === 'recognition_feedback' && recognitionFeedback && (
                <div
                  className={
                    recognitionFeedback.correct
                      ? 'study-feedback is-correct'
                      : 'study-feedback is-incorrect'
                  }
                  role="status"
                  aria-live="polite"
                >
                  {recognitionFeedback.correct ? (
                    <p>
                      Correct — <strong>{recognitionFeedback.targetLemma}</strong>.
                    </p>
                  ) : (
                    <p>
                      Incorrect — you picked <strong>{recognitionFeedback.selectedLemma}</strong>.
                      The word is <strong>{recognitionFeedback.targetLemma}</strong>.
                    </p>
                  )}
                  <PronounceButton
                    word={currentEntry.lexeme.lemma}
                    ipa={currentEntry.lexeme.ipa}
                    shortcutEnabled={!exitGuardOpen}
                  />
                  <div className="study-actions">
                    <button
                      type="button"
                      className="study-primary-button"
                      onClick={handleContinueAfterRecognition}
                      disabled={busy || pendingPersist !== null}
                    >
                      Continue
                    </button>
                  </div>
                </div>
              )}

              <p className="study-key-hint">
                {cardSubPhase === 'prompt' ? (
                  <>
                    Press <kbd>1</kbd>–<kbd>4</kbd> to answer · <kbd>Esc</kbd> exit
                  </>
                ) : (
                  <>
                    Press <kbd>Enter</kbd> or <kbd>Space</kbd> to continue
                  </>
                )}
              </p>
            </div>
          )}

          {(currentEntry.mode === 'recall' || currentEntry.mode === 'srs_review') && (
            <div>
              <p className="study-pos">{formatPosLabel(currentEntry.lexeme.pos)}</p>
              <p className="study-prompt">
                {currentEntry.lexeme.definitions[0] ?? 'Type the matching word.'}
              </p>

              {hintMasked && (
                <p className="study-hint-display" data-testid="hint-display">
                  Hint: {hintMasked}
                </p>
              )}

              {cardSubPhase === 'prompt' && (
                <form className="study-recall-form" onSubmit={handleSubmitRecall}>
                  <label htmlFor="recall-answer-input" className="study-recall-label">
                    Type the word
                  </label>
                  <input
                    ref={recallInputRef}
                    id="recall-answer-input"
                    type="text"
                    className="study-recall-input"
                    autoComplete="off"
                    spellCheck={false}
                    value={typedAnswer}
                    onChange={(e) => setTypedAnswer(e.target.value)}
                    disabled={busy || pendingPersist !== null}
                  />
                  <div className="study-actions">
                    <button
                      type="submit"
                      className="study-primary-button"
                      disabled={busy || pendingPersist !== null}
                    >
                      Check Answer
                    </button>
                    <button
                      type="button"
                      className="study-secondary-button"
                      onClick={handleRevealHint}
                      disabled={hintUsed || busy || pendingPersist !== null}
                    >
                      Hint
                    </button>
                  </div>
                  <p className="study-key-hint">
                    Press <kbd>Enter</kbd> to submit · <kbd>Esc</kbd> exit
                  </p>
                </form>
              )}

              {cardSubPhase === 'rating' && recallGrade && ratingPreviews && (
                <div
                  className={
                    recallGrade.correct
                      ? 'study-feedback is-correct'
                      : 'study-feedback is-incorrect'
                  }
                  role="status"
                  aria-live="polite"
                >
                  <p>
                    {recallGrade.exactMatch
                      ? `Correct — ${currentEntry.lexeme.lemma}.`
                      : recallGrade.acceptedWithTypo
                        ? `Accepted with typo — ${currentEntry.lexeme.lemma}. Rating capped at Hard (2).`
                        : `Not quite — the word is ${currentEntry.lexeme.lemma}.`}
                  </p>
                  <PronounceButton
                    word={currentEntry.lexeme.lemma}
                    ipa={currentEntry.lexeme.ipa}
                    shortcutEnabled={!exitGuardOpen}
                  />
                  {recallGrade.hintUsed && (
                    <p>
                      <span className="study-badge is-warn">
                        Hint used — max rating capped at Hard (2)
                      </span>
                    </p>
                  )}

                  <div className="study-ratings" role="group" aria-label="FSRS rating">
                    {RATING_VALUES.map((rating) => {
                      const disabled =
                        rating > recallGrade.maxRating || busy || pendingPersist !== null;
                      const isSuggested = rating === recallGrade.suggestedRating;
                      const intervalLabel = formatIntervalLabel(
                        ratingPreviews[rating].intervalDays,
                      );
                      return (
                        <button
                          key={rating}
                          type="button"
                          className={
                            isSuggested
                              ? 'study-rating-button is-suggested'
                              : 'study-rating-button'
                          }
                          disabled={disabled}
                          onClick={() => handleConfirmRating(rating)}
                        >
                          <span>
                            <kbd>{rating}</kbd> {RATING_LABELS[rating]}
                          </span>
                          <span className="study-rating-interval">{intervalLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="study-key-hint">
                    Press <kbd>1</kbd>–<kbd>4</kbd> to rate or <kbd>Enter</kbd> to accept{' '}
                    <strong>{RATING_LABELS[recallGrade.suggestedRating]}</strong>.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {phase === 'summary' && (
        <div className="study-card">
          <h2>Burst complete</h2>
          <dl className="study-stats">
            <div className="study-stat-card">
              <dt>Completed</dt>
              <dd>{summary.completedCount}</dd>
            </div>
            <div className="study-stat-card">
              <dt>Accuracy</dt>
              <dd>
                {formatAccuracyPercent(
                  summary.correctCount,
                  summary.correctCount + summary.incorrectCount,
                )}
              </dd>
            </div>
            <div className="study-stat-card">
              <dt>Mastered</dt>
              <dd>{summary.newlyMasteredCount}</dd>
            </div>
            <div className="study-stat-card">
              <dt>Struggled</dt>
              <dd>{summary.struggledCount}</dd>
            </div>
            <div className="study-stat-card">
              <dt>Duration</dt>
              <dd data-testid="burst-duration">
                {formatDurationMs(summary.durationMs)} ({summary.durationMs} ms)
              </dd>
            </div>
          </dl>

          <div className="study-actions">
            <button
              type="button"
              className="study-primary-button"
              onClick={handleStartAnotherBurst}
            >
              Start Another Burst
            </button>
            <a href="#/profile" className="study-secondary-button">
              View Profile
            </a>
            <a href="#/" className="study-secondary-button">
              Back to Home
            </a>
          </div>
          <p className="study-key-hint">
            Press <kbd>Enter</kbd> to start another burst.
          </p>
        </div>
      )}
    </section>
  );
}
