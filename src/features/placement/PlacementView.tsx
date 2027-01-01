import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createPlacementState,
  finalizePlacement,
  replayPlacementEvents,
  submitPlacementAnswer,
  type PlacementPrompt,
  type PlacementResult,
  type PlacementSelfReportResponse,
  type PlacementState,
} from '../../domain/placement.ts';
import type { PlacementRun, WordProgress } from '../../domain/types.ts';
import { createLexiconLoader, type LexiconLoader } from '../../lexicon/index.ts';
import { PronounceButton } from '../../shared/PronounceButton.tsx';
import { isEditableTarget, useKeyBindings } from '../../shared/useKeyBindings.ts';
import {
  createDexieStorageAdapter,
  type ReviewEventInput,
  type StorageAdapter,
} from '../../storage/index.ts';
import {
  adaptPlacementProbes,
  buildAbandonedPlacementRun,
  buildCompletedPlacementRun,
  buildInProgressPlacementRun,
  computeCalibrationDelta,
  filterSafeBaselineSeeds,
  findLatestCompletedRun,
  findLatestInProgressRun,
  formatDurationMs,
  formatPercent,
  formatProbeLoadError,
  formatSignedPercent,
  formatTierLabel,
  type AdaptedProbePool,
  type CalibrationDelta,
} from './adapter.ts';
import { BandConfidenceChart } from './BandConfidenceChart.tsx';
import './placement.css';

interface PlacementViewProps {
  readonly storage?: StorageAdapter;
  readonly lexicon?: LexiconLoader;
  readonly onExit?: () => void;
}

type Phase =
  | 'loading'
  | 'load_error'
  | 'intro'
  | 'resume_prompt'
  | 'question'
  | 'spot_check_feedback'
  | 'saving'
  | 'save_error'
  | 'results';

interface SpotCheckFeedback {
  readonly word: string;
  readonly correct: boolean;
  readonly selectedDefinition: string;
  readonly correctDefinition: string;
}

type PendingSaveAction =
  | {
      readonly kind: 'save_event';
      readonly event: ReviewEventInput & { readonly id: string };
      readonly nextState: PlacementState;
      readonly readyToFinalize: boolean;
      readonly feedback: SpotCheckFeedback | null;
      readonly eventSaved: boolean;
      readonly checkpointSaved: boolean;
      readonly cachedCheckpointRun: PlacementRun | null;
    }
  | {
      readonly kind: 'finalize_run';
      readonly result: PlacementResult;
      readonly durationMs: number;
      readonly startedAt: string;
      readonly completedAt: string;
      readonly runId: string;
      readonly lexiconVersion: string;
      readonly runSaved: boolean;
      readonly baselineSaved: boolean;
      readonly cachedRun: PlacementRun | null;
      readonly cachedSeeds: readonly WordProgress[] | null;
    };

const SHELL_NAV_KEYS: ReadonlySet<string> = new Set(['h', 'p', 's', 'd', 'b']);

const SELF_REPORT_OPTIONS: readonly {
  readonly key: string;
  readonly label: string;
  readonly response: PlacementSelfReportResponse;
}[] = [
  { key: '1', label: 'Know', response: 'know' },
  { key: '2', label: 'Unsure', response: 'unsure' },
  { key: '3', label: "Don't know", response: 'dont_know' },
];

function isInteractiveControl(target: EventTarget | null): boolean {
  return target instanceof HTMLButtonElement || target instanceof HTMLAnchorElement;
}

export function PlacementView({ storage, lexicon, onExit }: PlacementViewProps) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pool, setPool] = useState<AdaptedProbePool | null>(null);
  const [priorCompletedRun, setPriorCompletedRun] = useState<PlacementRun | null>(null);
  const [resumableRun, setResumableRun] = useState<PlacementRun | null>(null);
  const [resumableState, setResumableState] = useState<PlacementState | null>(null);
  const [resumableEventCount, setResumableEventCount] = useState<number>(0);
  const [resumeReplayError, setResumeReplayError] = useState<string | null>(null);
  const [resumeActionError, setResumeActionError] = useState<string | null>(null);
  const [engineState, setEngineState] = useState<PlacementState | null>(null);
  const [pendingFeedback, setPendingFeedback] = useState<SpotCheckFeedback | null>(null);
  const [pendingAfterFeedback, setPendingAfterFeedback] = useState<{
    readonly nextState: PlacementState;
    readonly readyToFinalize: boolean;
  } | null>(null);
  const [finalResult, setFinalResult] = useState<PlacementResult | null>(null);
  const [calibrationDelta, setCalibrationDelta] = useState<CalibrationDelta | null>(null);
  const [completedDurationMs, setCompletedDurationMs] = useState<number>(0);
  const [pendingSave, setPendingSave] = useState<PendingSaveAction | null>(null);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [exitError, setExitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const adapterRef = useRef<StorageAdapter | null>(null);
  const loaderRef = useRef<LexiconLoader | null>(null);
  const isMountedRef = useRef(true);
  const busyRef = useRef(false);
  const runIdRef = useRef<string>('');
  const runStartedAtIsoRef = useRef<string>('');
  const runStartedPerfRef = useRef<number>(0);
  const elapsedBeforeResumeMsRef = useRef<number>(0);
  const itemShownPerfRef = useRef<number>(0);
  const hasPersistedRunRef = useRef<boolean>(false);
  const activeRunRecordRef = useRef<PlacementRun | null>(null);
  const loadAttemptRef = useRef(0);

  const focusTargetRef = useRef<HTMLElement | null>(null);
  const exitDialogHeadingRef = useRef<HTMLElement | null>(null);
  const lastFocusedBeforeExitRef = useRef<HTMLElement | null>(null);
  const prevPhaseRef = useRef<Phase>('loading');
  const prevPromptIdRef = useRef<string | null>(null);
  const prevExitConfirmOpenRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    const ownsAdapter = storage === undefined;
    const activeAdapter = storage ?? createDexieStorageAdapter();
    adapterRef.current = activeAdapter;

    const activeLoader = lexicon ?? createLexiconLoader();
    loaderRef.current = activeLoader;

    return () => {
      isMountedRef.current = false;
      adapterRef.current = null;
      loaderRef.current = null;
      if (ownsAdapter) {
        void activeAdapter.close();
      }
    };
  }, [storage, lexicon]);

  const getElapsedRunMs = useCallback((): number => {
    return (
      elapsedBeforeResumeMsRef.current +
      Math.max(0, Math.round(performance.now() - runStartedPerfRef.current))
    );
  }, []);

  const fetchAndAdaptProbes = useCallback(
    async (attemptId: number, activeLoader: LexiconLoader): Promise<void> => {
      const response = await activeLoader.loadPlacementProbes();
      if (!isMountedRef.current || loadAttemptRef.current !== attemptId) {
        return;
      }

      if (!response.ok) {
        setLoadError(formatProbeLoadError(response.error));
        setPhase('load_error');
        return;
      }

      const adapted = adaptPlacementProbes(response.value);
      const check = createPlacementState(adapted.probes);
      if (!check.ok) {
        setLoadError(`Placement probes pool failed validation: ${check.error.message}`);
        setPhase('load_error');
        return;
      }

      setPool(adapted);
      setStorageWarning(null);
      setResumableRun(null);
      setResumableState(null);
      setResumableEventCount(0);
      setResumeReplayError(null);
      setResumeActionError(null);

      const activeAdapter = adapterRef.current;
      if (!activeAdapter) {
        setPhase('intro');
        return;
      }

      const runsResult = await activeAdapter.listPlacementRuns();
      if (!isMountedRef.current || loadAttemptRef.current !== attemptId) {
        return;
      }

      if (!runsResult.ok) {
        setStorageWarning(
          `Could not inspect prior placement runs: ${runsResult.error.message}`,
        );
        setPhase('intro');
        return;
      }

      setPriorCompletedRun(findLatestCompletedRun(runsResult.value));

      const inProgress = findLatestInProgressRun(runsResult.value);
      if (inProgress === null) {
        setPhase('intro');
        return;
      }

      const eventsResult = await activeAdapter.listReviewEvents();
      if (!isMountedRef.current || loadAttemptRef.current !== attemptId) {
        return;
      }

      if (!eventsResult.ok) {
        setResumableRun(inProgress);
        setResumableEventCount(inProgress.itemCount);
        setResumeReplayError(
          `Could not read saved review events to restore this run: ${eventsResult.error.message}`,
        );
        setPhase('resume_prompt');
        return;
      }

      const runEvents = eventsResult.value.filter(
        (evt) => evt.placementRunId === inProgress.id,
      );
      setResumableRun(inProgress);
      setResumableEventCount(runEvents.length);

      const replayed = replayPlacementEvents(adapted.probes, runEvents);
      if (!replayed.ok) {
        setResumeReplayError(
          `Saved run could not be replayed against the current probes (${replayed.error.message}). Start over to begin a fresh run; your logged events are preserved.`,
        );
        setPhase('resume_prompt');
        return;
      }

      setResumableState(replayed.value);
      setPhase('resume_prompt');
    },
    [],
  );

  const loadProbes = useCallback(() => {
    const activeLoader = loaderRef.current ?? lexicon ?? createLexiconLoader();
    loaderRef.current = activeLoader;
    const attemptId = (loadAttemptRef.current += 1);

    setPhase('loading');
    setLoadError(null);
    void fetchAndAdaptProbes(attemptId, activeLoader);
  }, [fetchAndAdaptProbes, lexicon]);

  useEffect(() => {
    const activeLoader = loaderRef.current ?? lexicon ?? createLexiconLoader();
    loaderRef.current = activeLoader;
    const attemptId = (loadAttemptRef.current += 1);
    void fetchAndAdaptProbes(attemptId, activeLoader);
  }, [fetchAndAdaptProbes, lexicon]);

  // Guard shell single-letter navigation shortcuts while a quiz run is active
  // so accidental key presses never jump away from an active placement session.
  const isQuizActive =
    phase === 'question' ||
    phase === 'spot_check_feedback' ||
    phase === 'saving' ||
    phase === 'save_error';

  useEffect(() => {
    if (!isQuizActive) return;

    const guardShellShortcuts = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      if (event.key.length === 1 && SHELL_NAV_KEYS.has(event.key.toLowerCase())) {
        event.preventDefault();
      }
    };

    window.addEventListener('keydown', guardShellShortcuts, true);
    return () => {
      window.removeEventListener('keydown', guardShellShortcuts, true);
    };
  }, [isQuizActive]);

  const setBusyState = useCallback((next: boolean) => {
    busyRef.current = next;
    if (isMountedRef.current) {
      setBusy(next);
    }
  }, []);

  const performExit = useCallback(() => {
    if (onExit) {
      onExit();
      return;
    }
    window.location.hash = '#/';
  }, [onExit]);

  const persistFinalization = useCallback(
    async (action: Extract<PendingSaveAction, { kind: 'finalize_run' }>) => {
      const activeAdapter = adapterRef.current;
      if (!activeAdapter) return;

      setBusyState(true);
      setSaveError(null);
      setPhase('saving');

      try {
        let seedsToSave = action.cachedSeeds;
        if (seedsToSave === null) {
          const existing = await activeAdapter.listWordProgress();
          if (!isMountedRef.current) return;
          if (!existing.ok) {
            setPendingSave(action);
            setSaveError(
              `Could not inspect existing word progress before saving placement baseline: ${existing.error.message}`,
            );
            setPhase('save_error');
            return;
          }
          seedsToSave = filterSafeBaselineSeeds(
            action.result.knownBaselineSeeds,
            existing.value,
          );
        }

        const runRecord =
          action.cachedRun ??
          buildCompletedPlacementRun({
            id: action.runId,
            startedAt: action.startedAt,
            completedAt: action.completedAt,
            durationMs: action.durationMs,
            itemCount: action.result.itemCount,
            estimatedLemmaLow: action.result.estimatedLemmaLow,
            estimatedLemmaHigh: action.result.estimatedLemmaHigh,
            estimatedPercentileLow: action.result.estimatedPercentileLow,
            estimatedPercentileHigh: action.result.estimatedPercentileHigh,
            startingTierId: action.result.startingTierId,
            bandConfidences: action.result.bandConfidences,
            lexiconVersion: action.lexiconVersion,
          });

        let runSaved = action.runSaved;
        if (!runSaved) {
          const savedRun = await activeAdapter.savePlacementRun(runRecord);
          if (!isMountedRef.current) return;
          if (!savedRun.ok) {
            setPendingSave({
              ...action,
              cachedRun: runRecord,
              cachedSeeds: seedsToSave,
              runSaved: false,
            });
            setSaveError(`Could not save completed placement run: ${savedRun.error.message}`);
            setPhase('save_error');
            return;
          }
          runSaved = true;
          hasPersistedRunRef.current = true;
          activeRunRecordRef.current = runRecord;
        }

        let baselineSaved = action.baselineSaved;
        if (!baselineSaved && seedsToSave.length > 0) {
          const savedSeeds = await activeAdapter.bulkSaveWordProgress(seedsToSave);
          if (!isMountedRef.current) return;
          if (!savedSeeds.ok) {
            setPendingSave({
              ...action,
              cachedRun: runRecord,
              cachedSeeds: seedsToSave,
              runSaved: true,
              baselineSaved: false,
            });
            setSaveError(`Could not save baseline word progress: ${savedSeeds.error.message}`);
            setPhase('save_error');
            return;
          }
        }
        baselineSaved = true;

        let latestPrior = priorCompletedRun;
        const runsCheck = await activeAdapter.listPlacementRuns();
        if (!isMountedRef.current) return;
        if (runsCheck.ok) {
          latestPrior = findLatestCompletedRun(runsCheck.value, action.runId);
          setPriorCompletedRun(latestPrior);
        }

        setCalibrationDelta(computeCalibrationDelta(action.result, latestPrior));
        setPendingSave(null);
        setSaveError(null);
        setFinalResult(action.result);
        setCompletedDurationMs(action.durationMs);
        setPhase('results');
      } finally {
        setBusyState(false);
      }
    },
    [priorCompletedRun, setBusyState],
  );

  const beginFinalization = useCallback(
    async (stateToFinalize: PlacementState) => {
      const completedAt = new Date().toISOString();
      const durationMs = getElapsedRunMs();
      const lexiconVersion = pool?.lexiconVersion ?? '';

      const finalized = finalizePlacement(stateToFinalize, {
        completedAt,
        ...(lexiconVersion.length > 0 ? { lexiconVersion } : {}),
      });

      if (!finalized.ok) {
        setSaveError(finalized.error.message);
        setPhase('save_error');
        return;
      }

      const action: Extract<PendingSaveAction, { kind: 'finalize_run' }> = {
        kind: 'finalize_run',
        result: finalized.value,
        durationMs,
        startedAt: runStartedAtIsoRef.current,
        completedAt,
        runId: runIdRef.current,
        lexiconVersion,
        runSaved: false,
        baselineSaved: false,
        cachedRun: null,
        cachedSeeds: null,
      };

      await persistFinalization(action);
    },
    [getElapsedRunMs, persistFinalization, pool],
  );

  const startQuiz = useCallback(() => {
    if (!pool || busyRef.current) return;

    const initialized = createPlacementState(pool.probes);
    if (!initialized.ok) {
      setLoadError(`Placement probes pool failed validation: ${initialized.error.message}`);
      setPhase('load_error');
      return;
    }

    runIdRef.current = crypto.randomUUID();
    runStartedAtIsoRef.current = new Date().toISOString();
    runStartedPerfRef.current = performance.now();
    elapsedBeforeResumeMsRef.current = 0;
    itemShownPerfRef.current = performance.now();
    hasPersistedRunRef.current = false;
    activeRunRecordRef.current = null;

    setResumableRun(null);
    setResumableState(null);
    setResumableEventCount(0);
    setResumeReplayError(null);
    setResumeActionError(null);
    setExitConfirmOpen(false);
    setExitError(null);
    setSaveError(null);
    setPendingSave(null);
    setPendingFeedback(null);
    setPendingAfterFeedback(null);
    setFinalResult(null);
    setCalibrationDelta(null);
    setCompletedDurationMs(0);
    setEngineState(initialized.value);
    setPhase('question');
  }, [pool]);

  const handleResume = useCallback(() => {
    if (!resumableRun || !resumableState || resumeReplayError !== null || busyRef.current) {
      return;
    }

    runIdRef.current = resumableRun.id;
    runStartedAtIsoRef.current = resumableRun.startedAt;
    elapsedBeforeResumeMsRef.current = Math.max(0, resumableRun.durationMs ?? 0);
    runStartedPerfRef.current = performance.now();
    itemShownPerfRef.current = performance.now();
    hasPersistedRunRef.current = true;
    activeRunRecordRef.current = resumableRun;

    setResumableRun(null);
    setResumableState(null);
    setResumableEventCount(0);
    setResumeActionError(null);
    setExitConfirmOpen(false);
    setExitError(null);
    setSaveError(null);
    setPendingSave(null);
    setPendingFeedback(null);
    setPendingAfterFeedback(null);
    setFinalResult(null);
    setCalibrationDelta(null);
    setCompletedDurationMs(0);

    if (resumableState.readyToFinalize || resumableState.currentPrompt === null) {
      void beginFinalization(resumableState);
      return;
    }

    setEngineState(resumableState);
    setPhase('question');
  }, [beginFinalization, resumableRun, resumableState, resumeReplayError]);

  const handleStartOver = useCallback(async () => {
    if (!resumableRun || !pool || busyRef.current) return;
    const activeAdapter = adapterRef.current;
    if (!activeAdapter) return;

    setBusyState(true);
    setResumeActionError(null);

    try {
      const abandoned = buildAbandonedPlacementRun(resumableRun);
      const saved = await activeAdapter.savePlacementRun(abandoned);
      if (!isMountedRef.current) return;

      if (!saved.ok) {
        setResumeActionError(
          `Could not abandon the prior run before starting over: ${saved.error.message}`,
        );
        return;
      }
    } finally {
      setBusyState(false);
    }

    if (isMountedRef.current) {
      startQuiz();
    }
  }, [pool, resumableRun, setBusyState, startQuiz]);

  const executeEventSave = useCallback(
    async (action: Extract<PendingSaveAction, { kind: 'save_event' }>) => {
      const activeAdapter = adapterRef.current;
      if (!activeAdapter) return;

      setBusyState(true);
      setSaveError(null);

      try {
        let eventSaved = action.eventSaved;
        if (!eventSaved) {
          const persisted = await activeAdapter.appendReviewEvent(action.event);
          if (!isMountedRef.current) return;

          if (!persisted.ok) {
            setPendingSave({ ...action, eventSaved: false });
            setSaveError(`Could not save your answer: ${persisted.error.message}`);
            return;
          }
          eventSaved = true;
        }

        let checkpointSaved = action.checkpointSaved;
        if (!checkpointSaved) {
          const checkpointRun =
            action.cachedCheckpointRun ??
            buildInProgressPlacementRun({
              id: runIdRef.current,
              startedAt: runStartedAtIsoRef.current,
              durationMs: getElapsedRunMs(),
              itemCount: action.nextState.itemCount,
              bandConfidences: [],
              lexiconVersion: pool?.lexiconVersion ?? '',
            });

          const savedCheckpoint = await activeAdapter.savePlacementRun(checkpointRun);
          if (!isMountedRef.current) return;

          if (!savedCheckpoint.ok) {
            setPendingSave({
              ...action,
              eventSaved: true,
              checkpointSaved: false,
              cachedCheckpointRun: checkpointRun,
            });
            setSaveError(`Could not checkpoint your placement progress: ${savedCheckpoint.error.message}`);
            return;
          }
          checkpointSaved = true;
          hasPersistedRunRef.current = true;
          activeRunRecordRef.current = checkpointRun;
        }

        setPendingSave(null);
        setSaveError(null);

        if (action.feedback !== null) {
          setPendingFeedback(action.feedback);
          setPendingAfterFeedback({
            nextState: action.nextState,
            readyToFinalize: action.readyToFinalize,
          });
          setPhase('spot_check_feedback');
          return;
        }

        setEngineState(action.nextState);
        if (action.readyToFinalize) {
          setBusyState(false);
          await beginFinalization(action.nextState);
          return;
        }

        itemShownPerfRef.current = performance.now();
        setPhase('question');
      } finally {
        setBusyState(false);
      }
    },
    [beginFinalization, getElapsedRunMs, pool, setBusyState],
  );

  const handleSelfReport = useCallback(
    (response: PlacementSelfReportResponse) => {
      if (phase !== 'question' || busyRef.current || pendingSave !== null || exitConfirmOpen) return;
      if (!engineState || engineState.currentPrompt?.kind !== 'self_report') return;

      const prompt = engineState.currentPrompt;
      const stepped = submitPlacementAnswer(engineState, { kind: 'self_report', response });
      if (!stepped.ok) {
        setSaveError(stepped.error.message);
        return;
      }

      const responseMs = Math.max(0, Math.round(performance.now() - itemShownPerfRef.current));
      const event: ReviewEventInput & { readonly id: string } = {
        id: crypto.randomUUID(),
        lexemeId: prompt.probe.lexemeId,
        kind: stepped.value.eventKind,
        occurredAt: new Date().toISOString(),
        responseMs,
        placementRunId: runIdRef.current,
      };

      void executeEventSave({
        kind: 'save_event',
        event,
        nextState: stepped.value.state,
        readyToFinalize: stepped.value.readyToFinalize,
        feedback: null,
        eventSaved: false,
        checkpointSaved: false,
        cachedCheckpointRun: null,
      });
    },
    [engineState, executeEventSave, exitConfirmOpen, pendingSave, phase],
  );

  const handleSpotCheckAnswer = useCallback(
    (selectedOptionIndex: number) => {
      if (phase !== 'question' || busyRef.current || pendingSave !== null || exitConfirmOpen) return;
      if (!engineState || engineState.currentPrompt?.kind !== 'spot_check') return;

      const prompt = engineState.currentPrompt;
      const selectedOption = prompt.options[selectedOptionIndex];
      const correctOption = prompt.options[prompt.correctOptionIndex];
      if (!selectedOption || !correctOption) return;

      const stepped = submitPlacementAnswer(engineState, {
        kind: 'spot_check',
        selectedOptionIndex,
      });
      if (!stepped.ok) {
        setSaveError(stepped.error.message);
        return;
      }

      const responseMs = Math.max(0, Math.round(performance.now() - itemShownPerfRef.current));
      const isCorrect = stepped.value.correct === true;
      const event: ReviewEventInput & { readonly id: string } = {
        id: crypto.randomUUID(),
        lexemeId: prompt.probe.lexemeId,
        kind: 'placement_spot_check',
        occurredAt: new Date().toISOString(),
        correct: isCorrect,
        responseMs,
        placementRunId: runIdRef.current,
      };

      const feedback: SpotCheckFeedback = {
        word: prompt.probe.lemma,
        correct: isCorrect,
        selectedDefinition: selectedOption.definition,
        correctDefinition: correctOption.definition,
      };

      void executeEventSave({
        kind: 'save_event',
        event,
        nextState: stepped.value.state,
        readyToFinalize: stepped.value.readyToFinalize,
        feedback,
        eventSaved: false,
        checkpointSaved: false,
        cachedCheckpointRun: null,
      });
    },
    [engineState, executeEventSave, exitConfirmOpen, pendingSave, phase],
  );

  const handleAdvanceFromFeedback = useCallback(() => {
    if (phase !== 'spot_check_feedback' || busyRef.current || exitConfirmOpen || !pendingAfterFeedback) {
      return;
    }

    const { nextState, readyToFinalize } = pendingAfterFeedback;
    setPendingFeedback(null);
    setPendingAfterFeedback(null);
    setEngineState(nextState);

    if (readyToFinalize) {
      void beginFinalization(nextState);
      return;
    }

    itemShownPerfRef.current = performance.now();
    setPhase('question');
  }, [beginFinalization, exitConfirmOpen, pendingAfterFeedback, phase]);

  const handleRetrySave = useCallback(() => {
    if (busyRef.current || exitConfirmOpen || !pendingSave) return;
    if (pendingSave.kind === 'save_event') {
      void executeEventSave(pendingSave);
    } else {
      void persistFinalization(pendingSave);
    }
  }, [executeEventSave, exitConfirmOpen, pendingSave, persistFinalization]);

  const openExitConfirm = useCallback(() => {
    if (!isQuizActive || phase === 'saving' || exitConfirmOpen) return;
    lastFocusedBeforeExitRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setExitError(null);
    setExitConfirmOpen(true);
  }, [exitConfirmOpen, isQuizActive, phase]);

  const cancelExitConfirm = useCallback(() => {
    if (busyRef.current) return;
    setExitError(null);
    setExitConfirmOpen(false);
  }, []);

  const confirmExit = useCallback(async () => {
    if (busyRef.current) return;

    const activeAdapter = adapterRef.current;
    if (activeAdapter && hasPersistedRunRef.current && runIdRef.current.length > 0) {
      setBusyState(true);
      setExitError(null);
      try {
        const baseRun =
          activeRunRecordRef.current ??
          buildInProgressPlacementRun({
            id: runIdRef.current,
            startedAt: runStartedAtIsoRef.current,
            durationMs: getElapsedRunMs(),
            itemCount: engineState?.itemCount ?? 0,
            bandConfidences: [],
            lexiconVersion: pool?.lexiconVersion ?? '',
          });
        const abandoned = buildAbandonedPlacementRun(baseRun, getElapsedRunMs());
        const saved = await activeAdapter.savePlacementRun(abandoned);
        if (!isMountedRef.current) return;
        if (!saved.ok) {
          setExitError(`Could not mark run as abandoned: ${saved.error.message}`);
          return;
        }
        activeRunRecordRef.current = abandoned;
      } finally {
        setBusyState(false);
      }
    }

    setExitConfirmOpen(false);
    setExitError(null);
    performExit();
  }, [engineState, getElapsedRunMs, performExit, pool, setBusyState]);

  const currentPrompt: PlacementPrompt | null = engineState?.currentPrompt ?? null;
  const isSelfReport = phase === 'question' && currentPrompt?.kind === 'self_report';
  const isSpotCheck = phase === 'question' && currentPrompt?.kind === 'spot_check';

  const keyBindings = useMemo(
    () => [
      {
        key: 'Enter',
        enabled:
          !busy &&
          !exitConfirmOpen &&
          (phase === 'intro' ||
            phase === 'resume_prompt' ||
            phase === 'spot_check_feedback' ||
            phase === 'load_error' ||
            ((phase === 'save_error' || phase === 'question') && pendingSave !== null)),
        preventDefault: false,
        handler: (event: KeyboardEvent) => {
          if (phase === 'intro') {
            if (event.target instanceof HTMLAnchorElement) return;
            event.preventDefault();
            startQuiz();
          } else if (phase === 'resume_prompt') {
            if (isInteractiveControl(event.target)) return;
            if (resumeReplayError !== null) return;
            event.preventDefault();
            handleResume();
          } else if (phase === 'spot_check_feedback') {
            event.preventDefault();
            handleAdvanceFromFeedback();
          } else if (phase === 'load_error') {
            if (event.target instanceof HTMLAnchorElement) return;
            event.preventDefault();
            void loadProbes();
          } else if (pendingSave !== null) {
            event.preventDefault();
            handleRetrySave();
          }
        },
      },
      {
        key: ' ',
        enabled:
          !busy &&
          !exitConfirmOpen &&
          (phase === 'intro' ||
            phase === 'resume_prompt' ||
            phase === 'spot_check_feedback' ||
            ((phase === 'save_error' || phase === 'question') && pendingSave !== null)),
        preventDefault: false,
        handler: (event: KeyboardEvent) => {
          if (phase === 'intro') {
            if (event.target instanceof HTMLAnchorElement) return;
            event.preventDefault();
            startQuiz();
          } else if (phase === 'resume_prompt') {
            if (isInteractiveControl(event.target)) return;
            if (resumeReplayError !== null) return;
            event.preventDefault();
            handleResume();
          } else if (phase === 'spot_check_feedback') {
            event.preventDefault();
            handleAdvanceFromFeedback();
          } else if (pendingSave !== null) {
            event.preventDefault();
            handleRetrySave();
          }
        },
      },
      {
        key: '1',
        enabled: !busy && !exitConfirmOpen && pendingSave === null && (isSelfReport || isSpotCheck),
        preventDefault: true,
        handler: () => {
          if (isSelfReport) {
            handleSelfReport('know');
          } else if (isSpotCheck) {
            handleSpotCheckAnswer(0);
          }
        },
      },
      {
        key: '2',
        enabled: !busy && !exitConfirmOpen && pendingSave === null && (isSelfReport || isSpotCheck),
        preventDefault: true,
        handler: () => {
          if (isSelfReport) {
            handleSelfReport('unsure');
          } else if (isSpotCheck) {
            handleSpotCheckAnswer(1);
          }
        },
      },
      {
        key: '3',
        enabled: !busy && !exitConfirmOpen && pendingSave === null && (isSelfReport || isSpotCheck),
        preventDefault: true,
        handler: () => {
          if (isSelfReport) {
            handleSelfReport('dont_know');
          } else if (isSpotCheck) {
            handleSpotCheckAnswer(2);
          }
        },
      },
      {
        key: '4',
        enabled: !busy && !exitConfirmOpen && pendingSave === null && isSpotCheck,
        preventDefault: true,
        handler: () => {
          handleSpotCheckAnswer(3);
        },
      },
      {
        key: 'Escape',
        enabled: (isQuizActive && phase !== 'saving') || exitConfirmOpen,
        preventDefault: true,
        handler: () => {
          if (exitConfirmOpen) {
            cancelExitConfirm();
          } else {
            openExitConfirm();
          }
        },
      },
    ],
    [
      busy,
      cancelExitConfirm,
      exitConfirmOpen,
      handleAdvanceFromFeedback,
      handleResume,
      handleRetrySave,
      handleSelfReport,
      handleSpotCheckAnswer,
      isQuizActive,
      isSelfReport,
      isSpotCheck,
      loadProbes,
      openExitConfirm,
      pendingSave,
      phase,
      resumeReplayError,
      startQuiz,
    ],
  );

  useKeyBindings(keyBindings);

  const currentPromptId = phase === 'question' ? (currentPrompt?.probe.lexemeId ?? null) : null;

  useEffect(() => {
    const phaseChanged = prevPhaseRef.current !== phase && phase !== 'loading';
    const promptChanged =
      phase === 'question' &&
      currentPromptId !== null &&
      prevPromptIdRef.current !== null &&
      prevPromptIdRef.current !== currentPromptId;

    if (phaseChanged || promptChanged) {
      focusTargetRef.current?.focus();
    }
    prevPhaseRef.current = phase;
    prevPromptIdRef.current = currentPromptId;
  }, [currentPromptId, phase]);

  useEffect(() => {
    if (exitConfirmOpen && !prevExitConfirmOpenRef.current) {
      exitDialogHeadingRef.current?.focus();
    } else if (!exitConfirmOpen && prevExitConfirmOpenRef.current) {
      const priorTarget = lastFocusedBeforeExitRef.current;
      lastFocusedBeforeExitRef.current = null;
      if (priorTarget && priorTarget.isConnected) {
        priorTarget.focus();
      } else {
        focusTargetRef.current?.focus();
      }
    }
    prevExitConfirmOpenRef.current = exitConfirmOpen;
  }, [exitConfirmOpen]);

  return (
    <section aria-labelledby="page-heading">
      <h1 id="page-heading">Placement Quiz</h1>

      {phase === 'loading' && (
        <div className="placement-card" role="status" aria-live="polite">
          <p>Loading placement probes…</p>
        </div>
      )}

      {phase === 'load_error' && (
        <div className="placement-card" role="alert">
          <h2 tabIndex={-1}>Placement Probes Unavailable</h2>
          <p>
            <strong>Could not load placement probes.</strong> {loadError}
          </p>
          <p className="placement-prompt-label">
            No placement run was created. You can retry loading, jump straight into study, or go
            back home.
          </p>
          <div className="placement-actions">
            <button
              ref={(el) => {
                focusTargetRef.current = el;
              }}
              type="button"
              className="placement-primary-button"
              onClick={() => void loadProbes()}
            >
              Retry <kbd>Enter</kbd>
            </button>
            <a href="#/study" className="placement-secondary-button">
              Go to Study
            </a>
            <a href="#/">Back to Home</a>
          </div>
        </div>
      )}

      {phase === 'intro' && pool && (
        <div className="placement-card">
          <p>
            Estimate your current English lemma range across frequency tiers in a short adaptive
            quiz (typically 15–20 items, hard cap of 40, usually under 5 minutes).
          </p>
          <p className="placement-prompt-label">
            Loaded <strong>{pool.probes.length}</strong> stratified probes across{' '}
            <strong>{pool.tierCount}</strong> frequency {pool.tierCount === 1 ? 'tier' : 'tiers'}.
            Use <kbd>1</kbd>–<kbd>3</kbd> for self-report, <kbd>1</kbd>–<kbd>4</kbd> for quick
            sanity checks, <kbd>Enter</kbd>/<kbd>Space</kbd> to advance, and <kbd>Esc</kbd> to exit.
          </p>
          {priorCompletedRun &&
            typeof priorCompletedRun.estimatedLemmaLow === 'number' &&
            typeof priorCompletedRun.estimatedLemmaHigh === 'number' && (
              <p className="placement-prior-note">
                Previous completed placement:{' '}
                <strong>
                  {priorCompletedRun.estimatedLemmaLow.toLocaleString()}–
                  {priorCompletedRun.estimatedLemmaHigh.toLocaleString()} lemmas
                </strong>
                . Retaking creates a new run and preserves your past runs, review events, and study
                progress.
              </p>
            )}
          {storageWarning && (
            <p className="placement-alert" role="note">
              {storageWarning}
            </p>
          )}
          <div className="placement-actions">
            <button
              ref={(el) => {
                focusTargetRef.current = el;
              }}
              type="button"
              className="placement-primary-button"
              onClick={startQuiz}
            >
              {priorCompletedRun ? 'Retake placement' : 'Start placement'} <kbd>Enter</kbd>
            </button>
            <a href="#/">Back to Home</a>
          </div>
        </div>
      )}

      {phase === 'resume_prompt' && resumableRun && (
        <div className="placement-card">
          <h2
            ref={(el) => {
              focusTargetRef.current = el;
            }}
            tabIndex={-1}
          >
            Resume Placement Quiz?
          </h2>
          <p>
            You have an in-progress placement run with{' '}
            <strong>{resumableEventCount}</strong>{' '}
            {resumableEventCount === 1 ? 'answered item' : 'answered items'} (
            {formatDurationMs(resumableRun.durationMs ?? 0)} elapsed).
          </p>
          <p className="placement-prompt-label">
            Choose <strong>Resume</strong> to continue where you left off without duplicating
            events, or <strong>Start Over</strong> to mark the prior run as abandoned and start
            fresh (your logged events stay preserved).
          </p>
          {resumeReplayError && (
            <div className="placement-alert" role="alert">
              <p>{resumeReplayError}</p>
            </div>
          )}
          {resumeActionError && (
            <div className="placement-alert" role="alert">
              <p>{resumeActionError}</p>
            </div>
          )}
          <div className="placement-actions">
            <button
              type="button"
              className="placement-primary-button"
              disabled={busy || resumeReplayError !== null}
              onClick={handleResume}
            >
              Resume <kbd>Enter</kbd>
            </button>
            <button
              type="button"
              className="placement-secondary-button"
              disabled={busy}
              onClick={() => void handleStartOver()}
            >
              Start Over
            </button>
            <a href="#/">Back to Home</a>
          </div>
        </div>
      )}

      {phase === 'question' && engineState && currentPrompt && (
        <div className="placement-card">
          <div className="placement-meta" aria-live="polite">
            <span data-testid="placement-progress">
              Item {engineState.itemCount + 1} (max {engineState.config.maxItems})
            </span>
            <span className="placement-badge">{currentPrompt.probe.pos}</span>
            <span className="placement-badge">{formatTierLabel(currentPrompt.probe.tierId)}</span>
            {currentPrompt.kind === 'spot_check' && (
              <span className="placement-badge">Sanity check</span>
            )}
          </div>

          <h2
            ref={(el) => {
              focusTargetRef.current = el;
            }}
            tabIndex={-1}
            className="placement-word"
          >
            {currentPrompt.probe.lemma}
          </h2>
          <PronounceButton
            word={currentPrompt.probe.lemma}
            shortcutEnabled={!exitConfirmOpen}
          />

          {currentPrompt.kind === 'self_report' ? (
            <>
              <p className="placement-prompt-label">Do you know this word?</p>
              <div className="placement-choices" role="group" aria-label="Self-report knowledge">
                {SELF_REPORT_OPTIONS.map((option) => (
                  <button
                    key={option.response}
                    type="button"
                    className="placement-choice-button"
                    disabled={busy || pendingSave !== null}
                    onClick={() => handleSelfReport(option.response)}
                  >
                    <kbd className="placement-choice-key">{option.key}</kbd>
                    <span>{option.label}</span>
                  </button>
                ))}
              </div>
              <p className="placement-key-hint">
                Press <kbd>1</kbd> Know, <kbd>2</kbd> Unsure, <kbd>3</kbd> Don&apos;t know, or{' '}
                <kbd>Esc</kbd> to exit.
              </p>
            </>
          ) : (
            <>
              <p className="placement-prompt-label">
                Quick check: pick the best definition for <strong>{currentPrompt.probe.lemma}</strong>.
              </p>
              <div className="placement-choices" role="group" aria-label="Definition choices">
                {currentPrompt.options.map((option, index) => (
                  <button
                    key={option.lexemeId}
                    type="button"
                    className="placement-choice-button"
                    disabled={busy || pendingSave !== null}
                    onClick={() => handleSpotCheckAnswer(index)}
                  >
                    <kbd className="placement-choice-key">{index + 1}</kbd>
                    <span>{option.definition}</span>
                  </button>
                ))}
              </div>
              <p className="placement-key-hint">
                Press <kbd>1</kbd>–<kbd>{currentPrompt.options.length}</kbd> to answer, or{' '}
                <kbd>Esc</kbd> to exit.
              </p>
            </>
          )}

          {saveError && (
            <div className="placement-alert" role="alert">
              <p>
                <strong>Save failed:</strong> {saveError}
              </p>
              <div className="placement-actions">
                <button
                  type="button"
                  className="placement-primary-button"
                  disabled={busy}
                  onClick={handleRetrySave}
                >
                  Retry save <kbd>Enter</kbd>
                </button>
              </div>
            </div>
          )}

          <div className="placement-actions">
            <button type="button" className="placement-secondary-button" onClick={openExitConfirm}>
              Exit <kbd>Esc</kbd>
            </button>
          </div>
        </div>
      )}

      {phase === 'spot_check_feedback' && pendingFeedback && (
        <div className="placement-card">
          <h2
            ref={(el) => {
              focusTargetRef.current = el;
            }}
            tabIndex={-1}
            className="placement-word"
          >
            {pendingFeedback.word}
          </h2>
          <PronounceButton
            word={pendingFeedback.word}
            shortcutEnabled={!exitConfirmOpen}
          />
          <div
            className={
              pendingFeedback.correct
                ? 'placement-feedback is-correct'
                : 'placement-feedback is-incorrect'
            }
            role="status"
            aria-live="polite"
          >
            <p>
              <strong>{pendingFeedback.correct ? 'Correct' : 'Not quite'}</strong>
            </p>
            {!pendingFeedback.correct && (
              <p>Your answer: {pendingFeedback.selectedDefinition}</p>
            )}
            <p>Definition: {pendingFeedback.correctDefinition}</p>
          </div>
          <div className="placement-actions">
            <button
              type="button"
              className="placement-primary-button"
              disabled={busy}
              onClick={handleAdvanceFromFeedback}
            >
              Continue <kbd>Enter</kbd>
            </button>
            <button type="button" className="placement-secondary-button" onClick={openExitConfirm}>
              Exit <kbd>Esc</kbd>
            </button>
          </div>
          <p className="placement-key-hint">
            Press <kbd>Enter</kbd> or <kbd>Space</kbd> to continue, or <kbd>Esc</kbd> to exit.
          </p>
        </div>
      )}

      {phase === 'saving' && (
        <div className="placement-card" role="status" aria-live="polite">
          <p>Saving placement results…</p>
        </div>
      )}

      {phase === 'save_error' && (
        <div className="placement-card" role="alert">
          <p>
            <strong>Could not finish saving placement results.</strong> {saveError}
          </p>
          <p className="placement-prompt-label">
            Your answers are preserved in memory. Retry to complete saving your placement run.
          </p>
          <div className="placement-actions">
            <button
              ref={(el) => {
                focusTargetRef.current = el;
              }}
              type="button"
              className="placement-primary-button"
              disabled={busy || pendingSave === null}
              onClick={handleRetrySave}
            >
              Retry save <kbd>Enter</kbd>
            </button>
            <button type="button" className="placement-secondary-button" onClick={openExitConfirm}>
              Exit <kbd>Esc</kbd>
            </button>
          </div>
        </div>
      )}

      {phase === 'results' && finalResult && (
        <div className="placement-card">
          <h2
            ref={(el) => {
              focusTargetRef.current = el;
            }}
            tabIndex={-1}
          >
            Placement Results
          </h2>
          <p className="placement-prompt-label">
            Here is your approximate baseline range based on your adaptive session.
          </p>

          <dl className="placement-stats">
            <div className="placement-stat-card">
              <dt>Estimated lemma range</dt>
              <dd data-testid="placement-lemma-range">
                {finalResult.estimatedLemmaLow.toLocaleString()}–
                {finalResult.estimatedLemmaHigh.toLocaleString()} lemmas
              </dd>
            </div>
            <div className="placement-stat-card">
              <dt>Estimated percentile range</dt>
              <dd data-testid="placement-percentile-range">
                {finalResult.estimatedPercentileLow}–{finalResult.estimatedPercentileHigh}th
                percentile band
              </dd>
            </div>
            <div className="placement-stat-card">
              <dt>Recommended starting tier</dt>
              <dd data-testid="placement-starting-tier">
                {formatTierLabel(finalResult.startingTierId)}
              </dd>
            </div>
            <div className="placement-stat-card">
              <dt>Completion duration</dt>
              <dd data-testid="placement-duration">
                {formatDurationMs(completedDurationMs)} ({finalResult.itemCount} items)
              </dd>
            </div>
            {calibrationDelta && (
              <div className="placement-stat-card">
                <dt>Retake midpoint delta</dt>
                <dd data-testid="placement-calibration-delta">
                  {formatSignedPercent(calibrationDelta.deltaPercent)} vs. prior run
                  <span className="placement-delta-note">
                    {calibrationDelta.deltaLemmas >= 0 ? '+' : ''}
                    {calibrationDelta.deltaLemmas.toLocaleString()} lemmas (prior midpoint{' '}
                    {calibrationDelta.priorMidpoint.toLocaleString()}) ·{' '}
                    {calibrationDelta.withinTolerance
                      ? 'Within ±10% repeat-calibration target'
                      : 'Outside ±10% repeat-calibration target'}
                  </span>
                </dd>
              </div>
            )}
          </dl>

          <section aria-label="Sanity-check summary" data-testid="placement-overskip-summary">
            <h3>Over-skip sanity-check summary</h3>
            {finalResult.spotCheckAttempts === 0 ? (
              <p>No sanity checks were triggered during this run.</p>
            ) : (
              <p>
                Passed <strong>{finalResult.spotCheckPasses}</strong> of{' '}
                <strong>{finalResult.spotCheckAttempts}</strong> sanity checks (
                {finalResult.spotCheckFailures}{' '}
                {finalResult.spotCheckFailures === 1 ? 'miss' : 'misses'},{' '}
                {formatPercent(finalResult.overSkipFailureRatio)} miss rate).
              </p>
            )}
            {finalResult.overSkipFlagged && (
              <p className="placement-alert" role="note">
                Over-skip caution: 30% or more of sanity checks were missed, so your starting tier
                and estimated range were adjusted conservatively downward.
              </p>
            )}
          </section>

          <BandConfidenceChart
            bandConfidences={finalResult.bandConfidences}
            startingTierId={finalResult.startingTierId}
          />

          <p className="placement-benchmark-note" data-testid="placement-benchmark-note">
            {finalResult.benchmarkNote}
          </p>

          <div className="placement-actions">
            <a href="#/study" className="placement-primary-button">
              Go to Study
            </a>
            <a href="#/profile" className="placement-secondary-button">
              View Profile
            </a>
            <a href="#/">Back to Home</a>
          </div>
        </div>
      )}

      {exitConfirmOpen && (
        <div
          className="placement-exit-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="exit-confirm-heading"
        >
          <div className="placement-exit-dialog">
            <h2
              id="exit-confirm-heading"
              ref={(el) => {
                exitDialogHeadingRef.current = el;
              }}
              tabIndex={-1}
            >
              Exit placement quiz?
            </h2>
            <p>
              Leaving now will exit the current session
              {engineState && engineState.itemCount > 0
                ? ' and mark this in-progress run as abandoned (your logged review events stay preserved).'
                : '.'}
            </p>
            {exitError && (
              <p className="placement-alert" role="alert">
                {exitError}
              </p>
            )}
            <div className="placement-actions">
              <button
                type="button"
                className="placement-primary-button"
                disabled={busy}
                onClick={cancelExitConfirm}
              >
                Cancel <kbd>Esc</kbd>
              </button>
              <button
                type="button"
                className="placement-secondary-button"
                disabled={busy}
                onClick={() => void confirmExit()}
              >
                Exit and abandon
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
