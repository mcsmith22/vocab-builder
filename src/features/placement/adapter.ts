import type { PlacementProbe as DomainPlacementProbe } from '../../domain/placement.ts';
import type {
  MasteryStage,
  PlacementBandConfidence,
  PlacementRun,
  WordProgress,
} from '../../domain/types.ts';
import {
  formatTierId,
  toDomainPartOfSpeech,
  type LexiconError,
  type PlacementProbes,
} from '../../lexicon/index.ts';

/**
 * Non-baseline mastery stages preserved untouched during placement completion
 * (Story 3.2 note; prepares cleanly for Story 3.3 non-destructive retakes).
 */
export const NON_BASELINE_STAGES: ReadonlySet<MasteryStage> = new Set<MasteryStage>([
  'introducing',
  'recognition',
  'recall',
  'mastered',
  'struggled',
]);

export interface AdaptedProbePool {
  readonly lexiconVersion: string;
  readonly probes: readonly DomainPlacementProbe[];
  readonly tierCount: number;
}

/**
 * Adapts the wire `placement-probes.json` payload returned by
 * `LexiconLoader.loadPlacementProbes()` into the canonical pure engine shape.
 */
export function adaptPlacementProbes(payload: PlacementProbes): AdaptedProbePool {
  const tierIds = new Set<string>();
  const probes: DomainPlacementProbe[] = payload.probes.map((raw) => {
    const tierId = formatTierId(raw.tier);
    tierIds.add(tierId);
    return {
      lexemeId: raw.lexemeId,
      lemma: raw.lemma,
      pos: toDomainPartOfSpeech(raw.pos),
      tierId,
      tierIndex: raw.tier,
      frequencyRank: raw.rank,
      zipf: raw.zipf,
      definition: raw.definition,
    };
  });

  return {
    lexiconVersion: payload.lexiconVersion,
    probes,
    tierCount: tierIds.size,
  };
}

/**
 * Filters out `known_baseline` seed drafts for any word already beyond baseline
 * in local storage so existing study progress is never downgraded.
 */
export function filterSafeBaselineSeeds(
  seeds: readonly WordProgress[],
  existingProgress: readonly WordProgress[],
): WordProgress[] {
  const protectedIds = new Set<string>();
  for (const record of existingProgress) {
    if (NON_BASELINE_STAGES.has(record.stage)) {
      protectedIds.add(record.lexemeId);
    }
  }
  return seeds.filter((seed) => !protectedIds.has(seed.lexemeId));
}

export function formatDurationMs(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) {
    return `${seconds}s`;
  }
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}

export function formatTierLabel(tierId: string): string {
  const match = /^tier-0*(\d+)$/.exec(tierId);
  const digits = match?.[1];
  if (digits !== undefined) {
    return `Tier ${digits}`;
  }
  return tierId;
}

export function formatPercent(ratio: number): string {
  return `${Math.round(Math.min(1, Math.max(0, ratio)) * 100)}%`;
}

export function buildCompletedPlacementRun(input: {
  readonly id: string;
  readonly startedAt: string;
  readonly completedAt: string;
  readonly durationMs: number;
  readonly itemCount: number;
  readonly estimatedLemmaLow: number;
  readonly estimatedLemmaHigh: number;
  readonly estimatedPercentileLow: number;
  readonly estimatedPercentileHigh: number;
  readonly startingTierId: string;
  readonly bandConfidences: readonly PlacementBandConfidence[];
  readonly lexiconVersion?: string;
}): PlacementRun {
  const run: PlacementRun = {
    id: input.id,
    status: 'completed',
    startedAt: input.startedAt,
    completedAt: input.completedAt,
    durationMs: Math.max(0, Math.round(input.durationMs)),
    itemCount: input.itemCount,
    estimatedLemmaLow: input.estimatedLemmaLow,
    estimatedLemmaHigh: input.estimatedLemmaHigh,
    estimatedPercentileLow: input.estimatedPercentileLow,
    estimatedPercentileHigh: input.estimatedPercentileHigh,
    startingTierId: input.startingTierId,
    bandConfidences: input.bandConfidences.map((band) => ({ ...band })),
  };

  if (input.lexiconVersion && input.lexiconVersion.trim().length > 0) {
    run.lexiconVersion = input.lexiconVersion;
  }

  return run;
}

export function buildInProgressPlacementRun(input: {
  readonly id: string;
  readonly startedAt: string;
  readonly durationMs: number;
  readonly itemCount: number;
  readonly bandConfidences?: readonly PlacementBandConfidence[];
  readonly lexiconVersion?: string;
}): PlacementRun {
  const run: PlacementRun = {
    id: input.id,
    status: 'in_progress',
    startedAt: input.startedAt,
    durationMs: Math.max(0, Math.round(input.durationMs)),
    itemCount: input.itemCount,
    bandConfidences: (input.bandConfidences ?? []).map((band) => ({ ...band })),
  };

  if (input.lexiconVersion && input.lexiconVersion.trim().length > 0) {
    run.lexiconVersion = input.lexiconVersion;
  }

  return run;
}

export function buildAbandonedPlacementRun(
  run: PlacementRun,
  elapsedMs?: number,
): PlacementRun {
  const nextDurationMs = Math.max(
    run.durationMs ?? 0,
    elapsedMs !== undefined ? Math.max(0, Math.round(elapsedMs)) : 0,
  );
  return {
    ...run,
    status: 'abandoned',
    durationMs: nextDurationMs,
    bandConfidences: run.bandConfidences.map((band) => ({ ...band })),
  };
}

export function findLatestInProgressRun(
  runs: readonly PlacementRun[],
): PlacementRun | null {
  const inProgress = runs.filter((run) => run.status === 'in_progress');
  if (inProgress.length === 0) return null;
  inProgress.sort((a, b) => {
    const timeDiff = Date.parse(b.startedAt) - Date.parse(a.startedAt);
    if (timeDiff !== 0) return timeDiff;
    return b.id.localeCompare(a.id);
  });
  return inProgress[0] ?? null;
}

export function findLatestCompletedRun(
  runs: readonly PlacementRun[],
  excludeRunId?: string,
): PlacementRun | null {
  const completed = runs.filter(
    (run) =>
      run.status === 'completed' &&
      (excludeRunId === undefined || run.id !== excludeRunId) &&
      typeof run.estimatedLemmaLow === 'number' &&
      Number.isFinite(run.estimatedLemmaLow) &&
      typeof run.estimatedLemmaHigh === 'number' &&
      Number.isFinite(run.estimatedLemmaHigh),
  );
  if (completed.length === 0) return null;
  completed.sort((a, b) => {
    const timeA = Date.parse(a.completedAt ?? a.startedAt);
    const timeB = Date.parse(b.completedAt ?? b.startedAt);
    if (timeB !== timeA) return timeB - timeA;
    return b.id.localeCompare(a.id);
  });
  return completed[0] ?? null;
}

export interface CalibrationDelta {
  readonly priorRunId: string;
  readonly priorCompletedAt?: string;
  readonly priorMidpoint: number;
  readonly currentMidpoint: number;
  readonly deltaLemmas: number;
  readonly deltaPercent: number;
  readonly withinTolerance: boolean;
}

/**
 * Computes repeat-calibration midpoint delta against a prior completed run
 * for `OKR-1` (±10% repeat-calibration tolerance).
 */
export function computeCalibrationDelta(
  current: { readonly estimatedLemmaLow: number; readonly estimatedLemmaHigh: number },
  priorRun: PlacementRun | null,
): CalibrationDelta | null {
  if (
    priorRun === null ||
    typeof priorRun.estimatedLemmaLow !== 'number' ||
    !Number.isFinite(priorRun.estimatedLemmaLow) ||
    typeof priorRun.estimatedLemmaHigh !== 'number' ||
    !Number.isFinite(priorRun.estimatedLemmaHigh)
  ) {
    return null;
  }

  const priorMidpoint = (priorRun.estimatedLemmaLow + priorRun.estimatedLemmaHigh) / 2;
  const currentMidpoint = (current.estimatedLemmaLow + current.estimatedLemmaHigh) / 2;
  const deltaLemmas = Math.round(currentMidpoint - priorMidpoint);
  const deltaPercent = priorMidpoint > 0 ? ((currentMidpoint - priorMidpoint) / priorMidpoint) * 100 : 0;

  return {
    priorRunId: priorRun.id,
    ...(priorRun.completedAt !== undefined ? { priorCompletedAt: priorRun.completedAt } : {}),
    priorMidpoint: Math.round(priorMidpoint),
    currentMidpoint: Math.round(currentMidpoint),
    deltaLemmas,
    deltaPercent,
    withinTolerance: Math.abs(deltaPercent) <= 10,
  };
}

export function formatSignedPercent(percent: number): string {
  const rounded = Math.round(percent * 10) / 10;
  const normalized = Math.abs(rounded) < 0.05 ? 0 : rounded;
  const sign = normalized > 0 ? '+' : '';
  return `${sign}${normalized.toFixed(1)}%`;
}

export function formatProbeLoadError(error: LexiconError): string {
  if (error.code === 'HTTP_ERROR' && error.status === 404) {
    return 'Placement probes file (placement-probes.json) was not found (HTTP 404). It may not be built yet.';
  }
  if (error.code === 'HTTP_ERROR') {
    const statusText = error.status !== undefined ? ` (HTTP ${error.status})` : '';
    return `Could not fetch placement probes${statusText}. ${error.message}`;
  }
  if (error.code === 'NETWORK_ERROR') {
    return 'Network error while loading placement probes. Check your connection or local assets and try again.';
  }
  if (error.code === 'PARSE_ERROR') {
    return 'Placement probes file could not be parsed as valid JSON.';
  }
  if (error.code === 'SCHEMA_ERROR') {
    return `Placement probes file failed validation: ${error.message}`;
  }
  return error.message;
}
