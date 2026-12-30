import { type MouseEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  OVERDUE_BACKLOG_THRESHOLD,
  type ProfileSnapshotResult,
  computeProfileSnapshotWithDiagnostics,
} from '../../domain/profile.ts';
import type { Lexeme, LexemeId, Tier } from '../../domain/types.ts';
import { LexiconLoader, createLexiconLoader } from '../../lexicon/index.ts';
import type { AppRoute } from '../../shared/routes.ts';
import { useKeyBindings } from '../../shared/useKeyBindings.ts';
import { type StorageAdapter, createDexieStorageAdapter } from '../../storage/index.ts';
import {
  AccuracyBreakdownList,
  RetentionBuckets,
  TierStackedBars,
} from './ProfileCharts.tsx';
import './profile.css';

export interface ProfileDashboardProps {
  readonly storage?: StorageAdapter;
  readonly lexicon?: LexiconLoader;
  readonly onNavigate?: (route: AppRoute) => void;
  /** Increment to trigger an immediate recomputation (e.g. after a backup import). */
  readonly refreshTrigger?: number;
  /** Optional fixed UTC ISO-8601 timestamp override for deterministic display/testing. */
  readonly nowIso?: string;
  /** Optional local timezone offset override in minutes (defaults to browser local time). */
  readonly timezoneOffsetMinutes?: number;
}

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly message: string }
  | {
      readonly kind: 'ready';
      readonly result: ProfileSnapshotResult;
      readonly lexiconWarning: string | null;
      readonly refreshing: boolean;
    };

function formatDurationMs(durationMs: number): string {
  const totalSeconds = Math.round(Math.max(0, durationMs) / 1000);
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
}

function formatRatioPercent(ratio: number): string {
  if (!Number.isFinite(ratio)) return '0%';
  return `${Math.round(Math.min(1, Math.max(0, ratio)) * 100)}%`;
}

function formatTimestamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

interface FetchProfileDataResult {
  readonly ok: true;
  readonly result: ProfileSnapshotResult;
  readonly lexiconWarning: string | null;
}

interface FetchProfileDataError {
  readonly ok: false;
  readonly message: string;
}

async function fetchProfileData(
  storage: StorageAdapter,
  lexicon: LexiconLoader,
  nowIso: string,
  timezoneOffsetMinutes: number | undefined,
): Promise<FetchProfileDataResult | FetchProfileDataError> {
  const [runsRes, progressRes, sessionsRes, eventsRes] = await Promise.all([
    storage.listPlacementRuns(),
    storage.listWordProgress(),
    storage.listStudySessions(),
    storage.listReviewEvents(),
  ]);

  if (!runsRes.ok) {
    return {
      ok: false,
      message: `Failed to read placement runs (${runsRes.error.operation}): ${runsRes.error.message}`,
    };
  }
  if (!progressRes.ok) {
    return {
      ok: false,
      message: `Failed to read word progress (${progressRes.error.operation}): ${progressRes.error.message}`,
    };
  }
  if (!sessionsRes.ok) {
    return {
      ok: false,
      message: `Failed to read study sessions (${sessionsRes.error.operation}): ${sessionsRes.error.message}`,
    };
  }
  if (!eventsRes.ok) {
    return {
      ok: false,
      message: `Failed to read review events (${eventsRes.error.operation}): ${eventsRes.error.message}`,
    };
  }

  let tiers: Tier[] | undefined;
  const lexemeMap = new Map<LexemeId, Lexeme>();
  const warningParts: string[] = [];

  try {
    const manifestRes = await lexicon.loadManifest();
    if (!manifestRes.ok) {
      warningParts.push(`Manifest unavailable (${manifestRes.error.message})`);
    } else {
      tiers = manifestRes.value.tiers;

      // Lazy-load only shards referenced by tracked WordProgress tier IDs.
      const tierIdSet = new Set<string>();
      for (const wp of progressRes.value) {
        const trimmed = wp.tierId.trim();
        if (trimmed.length > 0) {
          tierIdSet.add(trimmed);
        }
      }
      const trackedTierIds = Array.from(tierIdSet).sort();

      if (trackedTierIds.length > 0) {
        const shardResults = await Promise.all(
          trackedTierIds.map(async (tierId) => {
            try {
              const res = await lexicon.loadShard(tierId);
              return { tierId, res };
            } catch (error) {
              return {
                tierId,
                res: {
                  ok: false as const,
                  error: { message: error instanceof Error ? error.message : String(error) },
                },
              };
            }
          }),
        );

        const failedTiers: string[] = [];
        for (const { tierId, res } of shardResults) {
          if (res.ok) {
            for (const lexeme of res.value) {
              lexemeMap.set(lexeme.id, lexeme);
            }
          } else {
            failedTiers.push(tierId);
          }
        }
        if (failedTiers.length > 0) {
          warningParts.push(`Shard metadata unavailable for: ${failedTiers.join(', ')}`);
        }
      }
    }
  } catch (error) {
    warningParts.push(
      `Lexicon metadata unavailable (${error instanceof Error ? error.message : String(error)})`,
    );
  }

  const result = computeProfileSnapshotWithDiagnostics({
    placementRuns: runsRes.value,
    wordProgress: progressRes.value,
    studySessions: sessionsRes.value,
    reviewEvents: eventsRes.value,
    ...(tiers !== undefined ? { tiers } : {}),
    lexemes: lexemeMap,
    nowIso,
    timezoneOffsetMinutes,
  });

  const lexiconWarning =
    warningParts.length > 0
      ? `${warningParts.join('. ')}. Showing IndexedDB-derived counts, retention, active days, and counter-metrics.`
      : null;

  return { ok: true, result, lexiconWarning };
}

export function ProfileDashboard({
  storage,
  lexicon,
  onNavigate,
  refreshTrigger = 0,
  nowIso,
  timezoneOffsetMinutes,
}: ProfileDashboardProps) {
  const headingId = useId();
  const estimateHeadingId = useId();
  const retentionHeadingId = useId();
  const metadataHeadingId = useId();
  const diagnosticsHeadingId = useId();

  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [manualNonce, setManualNonce] = useState(0);

  const storageRef = useRef<StorageAdapter | null>(null);
  const lexiconRef = useRef<LexiconLoader | null>(null);
  const requestIdRef = useRef(0);
  const isMountedRef = useRef(true);

  const handleRefresh = useCallback(() => {
    setManualNonce((n) => n + 1);
  }, []);

  const isBusy =
    state.kind === 'loading' || (state.kind === 'ready' && state.refreshing);

  const keyBindings = useMemo(
    () => [
      {
        key: 'r',
        handler: () => {
          handleRefresh();
        },
        enabled: !isBusy,
      },
    ],
    [handleRefresh, isBusy],
  );
  useKeyBindings(keyBindings);

  useEffect(() => {
    isMountedRef.current = true;
    const ownsStorage = storage === undefined;
    const activeStorage = storage ?? createDexieStorageAdapter();
    const activeLexicon = lexicon ?? createLexiconLoader();
    storageRef.current = activeStorage;
    lexiconRef.current = activeLexicon;

    const currentRequestId = requestIdRef.current + 1;
    requestIdRef.current = currentRequestId;

    let cancelled = false;
    const effectiveNowIso = nowIso ?? new Date().toISOString();

    void fetchProfileData(activeStorage, activeLexicon, effectiveNowIso, timezoneOffsetMinutes).then(
      (outcome) => {
        if (cancelled || !isMountedRef.current || requestIdRef.current !== currentRequestId) {
          return;
        }
        if (!outcome.ok) {
          setState({ kind: 'error', message: outcome.message });
          return;
        }
        setState({
          kind: 'ready',
          result: outcome.result,
          lexiconWarning: outcome.lexiconWarning,
          refreshing: false,
        });
      },
    );

    return () => {
      cancelled = true;
      isMountedRef.current = false;
      storageRef.current = null;
      lexiconRef.current = null;
      if (ownsStorage) {
        void activeStorage.close();
      }
    };
  }, [storage, lexicon, refreshTrigger, manualNonce, nowIso, timezoneOffsetMinutes]);

  const handleRouteClick = (event: MouseEvent<HTMLAnchorElement>, route: AppRoute) => {
    if (!onNavigate) return;
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    onNavigate(route);
  };

  const triggerManualRefresh = () => {
    setState((prev) => (prev.kind === 'ready' ? { ...prev, refreshing: true } : { kind: 'loading' }));
    handleRefresh();
  };

  const tierLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    if (state.kind === 'ready') {
      for (const tier of state.result.diagnostics.tiers) {
        map.set(tier.tierId, tier.label);
      }
    }
    return map;
  }, [state]);

  return (
    <div className="profile-dashboard">
      <header className="profile-header">
        <div>
          <h1 id={headingId}>Learner Profile</h1>
          <p className="profile-subtitle">
            Recomputed deterministically from local IndexedDB history.
            {state.kind === 'ready' && (
              <> Updated {formatTimestamp(state.result.snapshot.computedAt)}.</>
            )}
          </p>
        </div>

        <div className="profile-header-actions">
          <button
            type="button"
            className="profile-button"
            onClick={triggerManualRefresh}
            disabled={isBusy}
          >
            {isBusy ? 'Refreshing...' : 'Refresh'} <kbd>r</kbd>
          </button>
          <a
            href="#/bank"
            className="profile-button"
            onClick={(event) => handleRouteClick(event, '/bank')}
          >
            Word Bank
          </a>
        </div>
      </header>

      {state.kind === 'loading' && (
        <section className="profile-card" aria-live="polite" aria-busy="true">
          <p className="profile-empty">Loading learner profile from IndexedDB...</p>
        </section>
      )}

      {state.kind === 'error' && (
        <section className="profile-alert" role="alert">
          <p>
            <strong>Could not load learner profile.</strong> {state.message}
          </p>
          <div className="profile-alert-actions">
            <button type="button" className="profile-button" onClick={triggerManualRefresh}>
              Retry
            </button>
            <span className="profile-meta-note">
              Backup export and import below remain available.
            </span>
          </div>
        </section>
      )}

      {state.kind === 'ready' && (
        <>
          {state.lexiconWarning !== null && (
            <div
              className="profile-notice"
              role="status"
              data-testid="profile-lexicon-warning"
            >
              <p>
                <strong>Degraded lexicon metadata:</strong> {state.lexiconWarning}
              </p>
            </div>
          )}

          {(state.result.diagnostics.overSkipSpotCheck.overSkipAlert ||
            state.result.diagnostics.overdueBacklogAlert) && (
            <div className="profile-alert-stack" aria-label="Study health alerts">
              {state.result.diagnostics.overSkipSpotCheck.overSkipAlert && (
                <div
                  className="profile-alert"
                  role="alert"
                  data-testid="profile-alert-over-skip"
                >
                  <p>
                    <strong>Over-skip alert:</strong>{' '}
                    {formatRatioPercent(state.result.diagnostics.overSkipSpotCheck.failureRate)} of
                    post-skip spot checks failed (
                    {state.result.diagnostics.overSkipSpotCheck.failures} /{' '}
                    {state.result.diagnostics.overSkipSpotCheck.attempts}, threshold &ge; 30%).
                    Consider resetting skipped words in{' '}
                    <a
                      href="#/bank"
                      onClick={(event) => handleRouteClick(event, '/bank')}
                    >
                      Word Bank
                    </a>
                    .
                  </p>
                </div>
              )}

              {state.result.diagnostics.overdueBacklogAlert && (
                <div
                  className="profile-alert"
                  role="alert"
                  data-testid="profile-alert-overdue-backlog"
                >
                  <p>
                    <strong>Overdue backlog alert:</strong>{' '}
                    {state.result.snapshot.dueReviewCount} overdue reviews exceed the{' '}
                    {OVERDUE_BACKLOG_THRESHOLD}-word threshold. Focus on clearing due reviews in{' '}
                    <a
                      href="#/study"
                      onClick={(event) => handleRouteClick(event, '/study')}
                    >
                      Study
                    </a>{' '}
                    before adding new words.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Lens 1: Honest Estimate Banner & Tier Completion Bars */}
          <section className="profile-card" aria-labelledby={estimateHeadingId}>
            <h2 id={estimateHeadingId}>Vocabulary Estimate &amp; Tier Progress</h2>

            {state.result.diagnostics.hasCompletedPlacement ? (
              <dl className="profile-estimate-grid" aria-label="Estimated vocabulary range">
                <div className="profile-stat-card" data-testid="profile-lemma-range">
                  <dt>Estimated lemma range</dt>
                  <dd>
                    {state.result.snapshot.estimatedLemmaLow.toLocaleString()} &ndash;{' '}
                    {state.result.snapshot.estimatedLemmaHigh.toLocaleString()}
                  </dd>
                </div>
                <div className="profile-stat-card" data-testid="profile-percentile-range">
                  <dt>Estimated percentile band</dt>
                  <dd>
                    {state.result.snapshot.estimatedPercentileLow}th &ndash;{' '}
                    {state.result.snapshot.estimatedPercentileHigh}th
                  </dd>
                </div>
              </dl>
            ) : (
              <div className="profile-unplaced" data-testid="profile-unplaced-state">
                <p>
                  No completed placement run yet. Take the adaptive placement quiz to estimate your
                  vocabulary range and starting tier.
                </p>
                <div>
                  <a
                    href="#/place"
                    className="profile-link-button"
                    onClick={(event) => handleRouteClick(event, '/place')}
                  >
                    Start placement quiz
                  </a>
                </div>
              </div>
            )}

            <p className="profile-benchmark-note" data-testid="profile-benchmark-note">
              {state.result.snapshot.benchmarkNote}
            </p>

            <h3 style={{ marginTop: '1.1rem' }}>Tracked Overview</h3>
            <dl className="profile-summary-stats" aria-label="Tracked word totals">
              <div className="profile-stat-card">
                <dt>Tracked words</dt>
                <dd data-testid="profile-total-tracked">
                  {state.result.snapshot.totalTrackedWords}
                </dd>
              </div>
              <div className="profile-stat-card">
                <dt>Mastered</dt>
                <dd data-testid="profile-count-mastered">
                  {state.result.snapshot.masteredCount}
                </dd>
              </div>
              <div className="profile-stat-card">
                <dt>Known baseline</dt>
                <dd data-testid="profile-count-known-baseline">
                  {state.result.snapshot.knownBaselineCount}
                </dd>
              </div>
              <div className="profile-stat-card">
                <dt>Learning</dt>
                <dd data-testid="profile-count-learning">
                  {state.result.snapshot.learningCount}
                </dd>
              </div>
              <div className="profile-stat-card">
                <dt>Struggled</dt>
                <dd data-testid="profile-count-struggled">
                  {state.result.snapshot.struggledCount}
                </dd>
              </div>
            </dl>

            <h3>Tier Completion</h3>
            <TierStackedBars tiers={state.result.diagnostics.tiers} />
          </section>

          {/* Lens 2: Retention (OKR-3) & Weak Frequency Bands */}
          <section className="profile-card" aria-labelledby={retentionHeadingId}>
            <h2 id={retentionHeadingId}>Retention &amp; Weak Frequency Bands</h2>
            <div className="profile-two-col">
              <div>
                <h3>Active-Recall Retention</h3>
                <RetentionBuckets buckets={state.result.snapshot.retentionByInterval} />
              </div>

              <div className="profile-subpanel">
                <h3>Weak Frequency Bands</h3>
                <AccuracyBreakdownList
                  items={state.result.snapshot.weakBands}
                  emptyText="No graded reviews recorded yet."
                  ariaLabel="Weak frequency bands ordered weakest first"
                  testIdPrefix="profile-band"
                  labelMap={tierLabelMap}
                />
              </div>
            </div>
          </section>

          {/* Lens 3: Domain, Register & Weak Greek/Latin Roots/Affixes */}
          <section className="profile-card" aria-labelledby={metadataHeadingId}>
            <h2 id={metadataHeadingId}>Domains, Registers &amp; Roots</h2>
            <div className="profile-three-col">
              <div className="profile-subpanel">
                <h3>Domain Accuracy</h3>
                <AccuracyBreakdownList
                  items={state.result.snapshot.domainAccuracy}
                  emptyText="No domain-tagged reviews yet."
                  ariaLabel="Domain accuracy ordered weakest first"
                  testIdPrefix="profile-domain"
                  uncategorizedCount={state.result.diagnostics.uncategorizedCounts.domains}
                  uncategorizedLabel="no domain"
                  uncategorizedTestId="profile-uncategorized-domains"
                />
              </div>

              <div className="profile-subpanel">
                <h3>Register Accuracy</h3>
                <AccuracyBreakdownList
                  items={state.result.snapshot.registerAccuracy}
                  emptyText="No register-tagged reviews yet."
                  ariaLabel="Register accuracy ordered weakest first"
                  testIdPrefix="profile-register"
                  uncategorizedCount={state.result.diagnostics.uncategorizedCounts.registers}
                  uncategorizedLabel="no register"
                  uncategorizedTestId="profile-uncategorized-registers"
                />
              </div>

              <div className="profile-subpanel">
                <h3>Greek / Latin Roots &amp; Affixes</h3>
                <AccuracyBreakdownList
                  items={state.result.snapshot.rootAccuracy}
                  emptyText="No root-tagged reviews yet."
                  ariaLabel="Root and affix accuracy ordered weakest first"
                  testIdPrefix="profile-root"
                  uncategorizedCount={state.result.diagnostics.uncategorizedCounts.roots}
                  uncategorizedLabel="no root"
                  uncategorizedTestId="profile-uncategorized-roots"
                />
              </div>
            </div>
          </section>

          {/* Lens 4: Diagnostics, Habit Telemetry (OKR-5) & Counter-Metrics */}
          <section className="profile-card" aria-labelledby={diagnosticsHeadingId}>
            <h2 id={diagnosticsHeadingId}>Study Health &amp; Diagnostics</h2>
            <dl className="profile-diagnostics-grid" aria-label="Study health and habit metrics">
              <div className="profile-stat-card" data-testid="profile-active-days">
                <dt>Local active days (OKR-5)</dt>
                <dd>{state.result.snapshot.distinctActiveDays}</dd>
                {state.result.snapshot.activeDayDates.length > 0 && (
                  <p className="profile-stat-detail">
                    Latest: {state.result.snapshot.activeDayDates[state.result.snapshot.activeDayDates.length - 1]}
                  </p>
                )}
              </div>

              <div className="profile-stat-card" data-testid="profile-completed-bursts">
                <dt>Completed bursts</dt>
                <dd>{state.result.snapshot.completedBurstsCount}</dd>
              </div>

              <div className="profile-stat-card" data-testid="profile-due-reviews">
                <dt>Due reviews</dt>
                <dd>{state.result.snapshot.dueReviewCount}</dd>
              </div>

              {state.result.snapshot.medianBurstDurationMs !== undefined && (
                <div className="profile-stat-card" data-testid="profile-median-burst-duration">
                  <dt>Median burst duration</dt>
                  <dd>{formatDurationMs(state.result.snapshot.medianBurstDurationMs)}</dd>
                </div>
              )}

              {state.result.snapshot.skipKnownRatioFirst20 !== undefined && (
                <div className="profile-stat-card" data-testid="profile-skip-known-ratio">
                  <dt>First-20 skip ratio</dt>
                  <dd>{formatRatioPercent(state.result.snapshot.skipKnownRatioFirst20)}</dd>
                </div>
              )}

              <div className="profile-stat-card" data-testid="profile-over-skip-metric">
                <dt>Post-skip spot-check fail rate</dt>
                <dd>
                  {state.result.diagnostics.overSkipSpotCheck.attempts === 0
                    ? '0 / 0'
                    : formatRatioPercent(state.result.diagnostics.overSkipSpotCheck.failureRate)}
                </dd>
                {state.result.diagnostics.overSkipSpotCheck.attempts > 0 && (
                  <p className="profile-stat-detail">
                    {state.result.diagnostics.overSkipSpotCheck.failures} /{' '}
                    {state.result.diagnostics.overSkipSpotCheck.attempts} failed
                  </p>
                )}
              </div>
            </dl>

            <div className="profile-footer-links">
              <a
                href="#/bank"
                onClick={(event) => handleRouteClick(event, '/bank')}
              >
                Inspect &amp; manage words in Word Bank &rarr;
              </a>
              <a
                href="#/study"
                onClick={(event) => handleRouteClick(event, '/study')}
              >
                Start a study burst &rarr;
              </a>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
