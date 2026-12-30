/**
 * Pure adaptive placement engine and Brysbaert et al. (2016) range estimator.
 *
 * Framework-free TypeScript module (`AD-7`, `INV-1`, `INV-3`):
 * - Imports only sibling `src/domain/` types/helpers.
 * - Zero imports from React, Dexie, or browser DOM globals.
 * - Deterministic across identical probe pools, configs, and answer sequences.
 */

import { normalizeUtcIsoTimestamp } from './date';
import type {
  LexemeId,
  PartOfSpeech,
  PlacementBandConfidence,
  Result,
  ReviewEvent,
  ReviewEventKind,
  WordProgress,
} from './types';

export type PlacementErrorCode =
  | 'EMPTY_POOL'
  | 'INVALID_PROBE'
  | 'DUPLICATE_LEXEME_ID'
  | 'INSUFFICIENT_PROBES'
  | 'INSUFFICIENT_DISTINCT_DEFINITIONS'
  | 'INVALID_CONFIG'
  | 'RUN_ALREADY_FINALIZED'
  | 'INVALID_STEP_KIND'
  | 'PROBE_MISMATCH'
  | 'CHOICE_OUT_OF_RANGE'
  | 'EVENT_NOT_PLACEMENT'
  | 'UNKNOWN_EVENT_PROBE';

export interface PlacementError {
  readonly code: PlacementErrorCode;
  readonly message: string;
  readonly details?: string;
}

export interface PlacementProbe {
  readonly lexemeId: LexemeId;
  readonly lemma: string;
  readonly pos: PartOfSpeech;
  readonly tierId: string;
  readonly tierIndex: number;
  readonly frequencyRank: number;
  readonly zipf: number;
  readonly definition: string;
}

export type PlacementSelfReportResponse = 'know' | 'unsure' | 'dont_know';

export type PlacementSelfReportEventKind =
  | 'placement_know'
  | 'placement_unsure'
  | 'placement_dont_know';

export type PlacementEventKind = PlacementSelfReportEventKind | 'placement_spot_check';

export type PlacementStopReason = 'confidence_reached' | 'max_items_reached' | 'pool_exhausted';

export interface PlacementAnchor {
  readonly theta: number;
  readonly lemmaMidpoint: number;
  readonly percentileMidpoint: number;
}

export interface PlacementConfig {
  /** Starting latent ability prior on the logit difficulty scale. */
  readonly initialTheta: number;
  /** Hard bounds for latent ability `theta`. */
  readonly thetaMin: number;
  readonly thetaMax: number;
  /** Span mapped linearly across sorted tier/rank positions in the probe pool. */
  readonly difficultyMin: number;
  readonly difficultyMax: number;
  /** 1PL IRT slope / logistic scaling parameter. */
  readonly discrimination: number;
  /** Prior precision (`1 / priorVariance`) before the first answered probe. */
  readonly priorPrecision: number;
  /** Initial Elo-style step size for online latent-ability updates. */
  readonly initialStepSize: number;
  /** Decay rate per self-report step for Elo step size. */
  readonly stepDecay: number;
  /** Minimum Elo-style step size floor. */
  readonly minStepSize: number;
  /** Maximum single-step `theta` delta magnitude. */
  readonly maxStepDelta: number;
  /** Response target scores (`Know` > `Unsure` > `Don't know`). */
  readonly knowScore: number;
  readonly unsureScore: number;
  readonly dontKnowScore: number;
  /** Fisher information weights for self-report categories. */
  readonly knowInfoWeight: number;
  readonly unsureInfoWeight: number;
  readonly dontKnowInfoWeight: number;
  /** Elo learning rate used when computing per-item fit adjustments. */
  readonly itemFitRate: number;
  /** Minimum answered items before early high-confidence stop is permitted (`OKR-1`). */
  readonly minItems: number;
  /** Hard cap on total answered items including sanity checks (`OKR-1`, `E03-REQ-07`). */
  readonly maxItems: number;
  /** Adjusted posterior SE threshold required to stop early after `minItems`. */
  readonly seStopThreshold: number;
  /** Number of consecutive claimed-known responses before scheduling a sanity check. */
  readonly spotCheckCadence: number;
  /** Logit margin below current `theta` that still qualifies as a frontier claim. */
  readonly frontierMargin: number;
  /** Number of choices in each multiple-choice definition sanity check. */
  readonly spotCheckChoiceCount: number;
  /** Small positive reinforcement on a passed sanity check. */
  readonly spotCheckPassBoost: number;
  /** Fisher information weight contributed by a sanity check. */
  readonly spotCheckInfoWeight: number;
  /** Base downward `theta` penalty on a failed sanity check (`E03-REQ-06`). */
  readonly spotCheckFailPenalty: number;
  /** Extra penalty applied per repeated sanity-check failure (capped at 4 steps). */
  readonly spotCheckRepeatPenalty: number;
  /** Downward `knownRatio` and `confidence` penalty on a tier with a failed sanity check. */
  readonly tierFailurePenalty: number;
  /** Over-skip failure ratio threshold matching the `OKR-1` counter-metric (`>= 0.30`). */
  readonly overSkipAlertThreshold: number;
  /** Minimum smoothed `knownRatio` required to consider a tier skippable. */
  readonly startingTierKnownThreshold: number;
  /** Prior pseudo-count smoothing empirical tier `knownRatio` toward the IRT model. */
  readonly bandPriorWeight: number;
  /** Minimum lemma range half-width to prevent point-estimate claims (`INV-3`). */
  readonly minLemmaHalfWidth: number;
  /** Upper bound for reported estimated lemma range. */
  readonly maxLemmaCeiling: number;
  /** Minimum percentile range half-width to prevent exact percentile claims (`INV-3`). */
  readonly minPercentileHalfWidth: number;
  /** Piecewise Brysbaert et al. (2016) benchmark calibration anchors (`OQ-4`). */
  readonly benchmarkAnchors: readonly PlacementAnchor[];
}

export const BRYSBAERT_2016_BENCHMARK_NOTE =
  'Estimated lemma and percentile ranges are calibrated against Brysbaert, Stevens, Mandera, & Keuleers (2016) ' +
  '(Frontiers in Psychology, 7:1116), which reported ~42,000 lemmas known by an average 20-year-old and ~48,200 ' +
  'by an average 60-year-old native American English speaker. Figures measure lemmas (not word families or inflected ' +
  'forms) and shift substantially with age, reading exposure, and multilingual background; these outputs are ' +
  'approximate ranges, never exact population percentiles.';

/**
 * Default calibration constants grouped in one object for week-1 recalibration (`OQ-4`).
 */
export const DEFAULT_PLACEMENT_CONFIG: PlacementConfig = {
  initialTheta: 0,
  thetaMin: -3.6,
  thetaMax: 3.6,
  difficultyMin: -3.0,
  difficultyMax: 3.0,
  discrimination: 1.5,
  priorPrecision: 1.0,
  initialStepSize: 1.65,
  stepDecay: 0.08,
  minStepSize: 0.45,
  maxStepDelta: 1.1,
  knowScore: 1.0,
  unsureScore: 0.5,
  dontKnowScore: 0.0,
  knowInfoWeight: 1.0,
  unsureInfoWeight: 0.65,
  dontKnowInfoWeight: 1.0,
  itemFitRate: 0.25,
  minItems: 14,
  maxItems: 40,
  seStopThreshold: 0.34,
  spotCheckCadence: 3,
  frontierMargin: 1.35,
  spotCheckChoiceCount: 4,
  spotCheckPassBoost: 0.28,
  spotCheckInfoWeight: 0.75,
  spotCheckFailPenalty: 0.95,
  spotCheckRepeatPenalty: 0.25,
  tierFailurePenalty: 0.28,
  overSkipAlertThreshold: 0.3,
  startingTierKnownThreshold: 0.7,
  bandPriorWeight: 1.5,
  minLemmaHalfWidth: 2000,
  maxLemmaCeiling: 80000,
  minPercentileHalfWidth: 4,
  benchmarkAnchors: [
    { theta: -3.0, lemmaMidpoint: 14000, percentileMidpoint: 3 },
    { theta: -2.0, lemmaMidpoint: 22000, percentileMidpoint: 8 },
    { theta: -1.0, lemmaMidpoint: 30000, percentileMidpoint: 20 },
    { theta: 0.0, lemmaMidpoint: 38000, percentileMidpoint: 40 },
    { theta: 0.5, lemmaMidpoint: 42000, percentileMidpoint: 50 },
    { theta: 1.0, lemmaMidpoint: 46500, percentileMidpoint: 66 },
    { theta: 2.0, lemmaMidpoint: 54000, percentileMidpoint: 86 },
    { theta: 3.0, lemmaMidpoint: 62000, percentileMidpoint: 95 },
  ],
};

export interface PlacementTierSummary {
  readonly tierId: string;
  readonly tierIndex: number;
  readonly probeCount: number;
  readonly minDifficulty: number;
  readonly maxDifficulty: number;
  readonly midDifficulty: number;
}

export interface PlacementSpotCheckOption {
  readonly index: number;
  readonly lexemeId: LexemeId;
  readonly definition: string;
}

export interface PlacementSelfReportPrompt {
  readonly kind: 'self_report';
  readonly probe: PlacementProbe;
  readonly difficulty: number;
  readonly stepIndex: number;
}

export interface PlacementSpotCheckPrompt {
  readonly kind: 'spot_check';
  readonly probe: PlacementProbe;
  readonly difficulty: number;
  readonly stepIndex: number;
  readonly options: readonly PlacementSpotCheckOption[];
  readonly correctOptionIndex: number;
}

export type PlacementPrompt = PlacementSelfReportPrompt | PlacementSpotCheckPrompt;

export interface PlacementItemFit {
  readonly lexemeId: LexemeId;
  readonly tierId: string;
  readonly kind: PlacementEventKind;
  readonly difficulty: number;
  readonly expectedProb: number;
  readonly observedScore: number;
  readonly residual: number;
  readonly updatedDifficulty: number;
}

export interface PlacementAnswerRecord {
  readonly stepIndex: number;
  readonly kind: PlacementEventKind;
  readonly lexemeId: LexemeId;
  readonly tierId: string;
  readonly correct?: boolean;
  readonly selectedOptionIndex?: number;
  readonly correctOptionIndex?: number;
  readonly thetaBefore: number;
  readonly thetaAfter: number;
  readonly standardErrorAfter: number;
}

export interface PlacementState {
  readonly config: PlacementConfig;
  readonly tiers: readonly PlacementTierSummary[];
  readonly probes: readonly PlacementProbe[];
  readonly probeDifficulties: Readonly<Record<LexemeId, number>>;
  readonly theta: number;
  readonly standardError: number;
  readonly rawStandardError: number;
  readonly precision: number;
  readonly itemCount: number;
  readonly selfReportCount: number;
  readonly expectedSum: number;
  readonly varianceSum: number;
  readonly residualSqSum: number;
  readonly absResidualSum: number;
  readonly infitMsq: number;
  readonly meanAbsResidual: number;
  readonly claimedKnownCount: number;
  readonly claimedKnownSinceLastCheck: number;
  readonly unverifiedFrontierLexemeIds: readonly LexemeId[];
  readonly spotCheckAttempts: number;
  readonly spotCheckPasses: number;
  readonly spotCheckFailures: number;
  readonly overSkipFailureRatio: number;
  readonly overSkipFlagged: boolean;
  readonly failedSpotCheckLexemeIds: readonly LexemeId[];
  readonly verifiedSpotCheckLexemeIds: readonly LexemeId[];
  readonly spotCheckLexemeIds: readonly LexemeId[];
  readonly askedLexemeIds: readonly LexemeId[];
  readonly selfReportResponses: Readonly<Record<LexemeId, PlacementSelfReportResponse>>;
  readonly tierPenalties: Readonly<Record<string, number>>;
  readonly itemFits: readonly PlacementItemFit[];
  readonly history: readonly PlacementAnswerRecord[];
  readonly pendingSpotCheck: PlacementSpotCheckPrompt | null;
  readonly currentPrompt: PlacementPrompt | null;
  readonly readyToFinalize: boolean;
  readonly stopReason: PlacementStopReason | null;
}

export type PlacementAnswerInput =
  | { readonly kind: 'self_report'; readonly response: PlacementSelfReportResponse }
  | { readonly kind: 'spot_check'; readonly selectedOptionIndex: number };

export interface PlacementStepResult {
  readonly state: PlacementState;
  readonly eventKind: PlacementEventKind;
  readonly lexemeId: LexemeId;
  readonly correct?: boolean;
  readonly correctOptionIndex?: number;
  readonly readyToFinalize: boolean;
}

export interface PlacementFinalizeOptions {
  readonly completedAt?: string;
  readonly lexiconVersion?: string;
}

export interface PlacementResult {
  readonly estimatedLemmaLow: number;
  readonly estimatedLemmaHigh: number;
  readonly estimatedPercentileLow: number;
  readonly estimatedPercentileHigh: number;
  readonly benchmarkNote: string;
  readonly theta: number;
  readonly standardError: number;
  readonly infitMsq: number;
  readonly itemCount: number;
  readonly spotCheckAttempts: number;
  readonly spotCheckPasses: number;
  readonly spotCheckFailures: number;
  readonly overSkipFailureRatio: number;
  readonly overSkipFlagged: boolean;
  readonly stopReason: PlacementStopReason;
  readonly startingTierId: string;
  readonly startingTierIndex: number;
  readonly knownBaselineTierIds: readonly string[];
  readonly bandConfidences: readonly PlacementBandConfidence[];
  readonly knownBaselineSeeds: readonly WordProgress[];
}

function fail(
  code: PlacementErrorCode,
  message: string,
  details?: string,
): Result<never, PlacementError> {
  return details !== undefined
    ? { ok: false, error: { code, message, details } }
    : { ok: false, error: { code, message } };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function roundToNearest(value: number, step: number): number {
  return Math.round(value / step) * step;
}

function sigmoid(x: number): number {
  const bounded = clamp(x, -30, 30);
  return 1 / (1 + Math.exp(-bounded));
}

function normalizeDefinition(definition: string): string {
  return definition.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Deterministic 32-bit FNV-1a hash for stable distractor ordering and option shuffling.
 */
function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function resolveConfig(overrides?: Partial<PlacementConfig>): Result<PlacementConfig, PlacementError> {
  const config: PlacementConfig = {
    ...DEFAULT_PLACEMENT_CONFIG,
    ...overrides,
  };

  if (
    !Number.isFinite(config.initialTheta) ||
    !Number.isFinite(config.thetaMin) ||
    !Number.isFinite(config.thetaMax) ||
    config.thetaMin >= config.thetaMax ||
    !Number.isFinite(config.difficultyMin) ||
    !Number.isFinite(config.difficultyMax) ||
    config.difficultyMin >= config.difficultyMax ||
    !Number.isFinite(config.discrimination) ||
    config.discrimination <= 0 ||
    !Number.isFinite(config.priorPrecision) ||
    config.priorPrecision <= 0 ||
    !Number.isFinite(config.seStopThreshold) ||
    config.seStopThreshold <= 0 ||
    config.minItems < 1 ||
    config.maxItems < config.minItems ||
    config.spotCheckCadence < 1 ||
    config.spotCheckChoiceCount < 2 ||
    !(config.knowScore > config.unsureScore && config.unsureScore > config.dontKnowScore) ||
    config.benchmarkAnchors.length < 2
  ) {
    return fail('INVALID_CONFIG', 'Placement configuration contains invalid or inconsistent bounds.');
  }

  for (let i = 1; i < config.benchmarkAnchors.length; i += 1) {
    const prev = config.benchmarkAnchors[i - 1];
    const curr = config.benchmarkAnchors[i];
    if (prev === undefined || curr === undefined) continue;
    if (
      !Number.isFinite(prev.theta) ||
      !Number.isFinite(curr.theta) ||
      curr.theta <= prev.theta ||
      !Number.isFinite(prev.lemmaMidpoint) ||
      !Number.isFinite(curr.lemmaMidpoint) ||
      curr.lemmaMidpoint < prev.lemmaMidpoint ||
      !Number.isFinite(prev.percentileMidpoint) ||
      !Number.isFinite(curr.percentileMidpoint) ||
      curr.percentileMidpoint < prev.percentileMidpoint
    ) {
      return fail(
        'INVALID_CONFIG',
        'Placement benchmarkAnchors must be finite and monotonically ordered by theta.',
      );
    }
  }

  return { ok: true, value: config };
}

function compareProbes(a: PlacementProbe, b: PlacementProbe): number {
  if (a.tierIndex !== b.tierIndex) return a.tierIndex - b.tierIndex;
  if (a.tierId !== b.tierId) return a.tierId.localeCompare(b.tierId);
  if (a.frequencyRank !== b.frequencyRank) return a.frequencyRank - b.frequencyRank;
  return a.lexemeId.localeCompare(b.lexemeId);
}

/**
 * Maps tri-state self-report answers to canonical `ReviewEventKind` values (`E03-REQ-04`).
 */
export function mapSelfReportToEventKind(
  response: PlacementSelfReportResponse,
): PlacementSelfReportEventKind {
  switch (response) {
    case 'know':
      return 'placement_know';
    case 'unsure':
      return 'placement_unsure';
    case 'dont_know':
      return 'placement_dont_know';
  }
}

/**
 * Maps canonical placement self-report `ReviewEventKind` values back to tri-state answers.
 */
export function mapEventKindToSelfReport(
  kind: ReviewEventKind,
): PlacementSelfReportResponse | null {
  switch (kind) {
    case 'placement_know':
      return 'know';
    case 'placement_unsure':
      return 'unsure';
    case 'placement_dont_know':
      return 'dont_know';
    default:
      return null;
  }
}

/**
 * Validates and canonically sorts a placement probe pool (`E03-REQ-10`).
 * Never throws or emits `NaN` on malformed or insufficient inputs.
 */
export function validateProbePool(
  probes: readonly PlacementProbe[],
  configOverrides?: Partial<PlacementConfig>,
): Result<readonly PlacementProbe[], PlacementError> {
  const configResult = resolveConfig(configOverrides);
  if (!configResult.ok) return configResult;
  const config = configResult.value;

  if (probes.length === 0) {
    return fail('EMPTY_POOL', 'Placement probe pool is empty.');
  }

  const seenIds = new Set<string>();
  const distinctDefinitions = new Set<string>();
  const tierIndexById = new Map<string, number>();
  const normalized: PlacementProbe[] = [];

  for (let i = 0; i < probes.length; i += 1) {
    const raw = probes[i];
    if (raw === undefined) {
      return fail('INVALID_PROBE', `Probe at index ${i} is undefined.`);
    }

    const lexemeId = raw.lexemeId.trim();
    const lemma = raw.lemma.trim();
    const tierId = raw.tierId.trim();
    const definition = raw.definition.trim();

    if (lexemeId.length === 0) {
      return fail('INVALID_PROBE', `Probe at index ${i} is missing lexemeId.`);
    }
    if (lemma.length === 0) {
      return fail('INVALID_PROBE', `Probe "${lexemeId}" is missing lemma.`);
    }
    if (tierId.length === 0) {
      return fail('INVALID_PROBE', `Probe "${lexemeId}" is missing tierId.`);
    }
    if (definition.length === 0) {
      return fail('INVALID_PROBE', `Probe "${lexemeId}" is missing definition.`);
    }
    if (!Number.isInteger(raw.tierIndex) || raw.tierIndex < 1) {
      return fail(
        'INVALID_PROBE',
        `Probe "${lexemeId}" must have a positive integer tierIndex.`,
      );
    }
    if (!Number.isInteger(raw.frequencyRank) || raw.frequencyRank < 1) {
      return fail(
        'INVALID_PROBE',
        `Probe "${lexemeId}" must have a positive integer frequencyRank.`,
      );
    }
    if (!Number.isFinite(raw.zipf)) {
      return fail('INVALID_PROBE', `Probe "${lexemeId}" must have a finite zipf value.`);
    }

    if (seenIds.has(lexemeId)) {
      return fail('DUPLICATE_LEXEME_ID', `Duplicate probe lexemeId "${lexemeId}".`);
    }
    seenIds.add(lexemeId);

    const existingTierIndex = tierIndexById.get(tierId);
    if (existingTierIndex !== undefined && existingTierIndex !== raw.tierIndex) {
      return fail(
        'INVALID_PROBE',
        `Tier "${tierId}" has conflicting tierIndex values (${existingTierIndex} vs ${raw.tierIndex}).`,
      );
    }
    tierIndexById.set(tierId, raw.tierIndex);

    distinctDefinitions.add(normalizeDefinition(definition));

    normalized.push({
      lexemeId,
      lemma,
      pos: raw.pos,
      tierId,
      tierIndex: raw.tierIndex,
      frequencyRank: raw.frequencyRank,
      zipf: raw.zipf,
      definition,
    });
  }

  if (normalized.length < config.spotCheckChoiceCount) {
    return fail(
      'INSUFFICIENT_PROBES',
      `Placement requires at least ${config.spotCheckChoiceCount} distinct probes for adaptive selection and sanity checks, received ${normalized.length}.`,
    );
  }

  if (distinctDefinitions.size < config.spotCheckChoiceCount) {
    return fail(
      'INSUFFICIENT_DISTINCT_DEFINITIONS',
      `Placement requires at least ${config.spotCheckChoiceCount} distinct probe definitions for ${config.spotCheckChoiceCount}-option sanity checks, received ${distinctDefinitions.size}.`,
    );
  }

  normalized.sort(compareProbes);
  return { ok: true, value: normalized };
}

function buildStratifiedTiersAndDifficulties(
  sortedProbes: readonly PlacementProbe[],
  config: PlacementConfig,
): {
  tiers: readonly PlacementTierSummary[];
  probeDifficulties: Readonly<Record<LexemeId, number>>;
} {
  const grouped = new Map<string, PlacementProbe[]>();
  for (const probe of sortedProbes) {
    let bucket = grouped.get(probe.tierId);
    if (bucket === undefined) {
      bucket = [];
      grouped.set(probe.tierId, bucket);
    }
    bucket.push(probe);
  }

  const orderedGroups = Array.from(grouped.entries()).sort((a, b) => {
    const firstA = a[1][0];
    const firstB = b[1][0];
    if (firstA === undefined || firstB === undefined) return a[0].localeCompare(b[0]);
    if (firstA.tierIndex !== firstB.tierIndex) return firstA.tierIndex - firstB.tierIndex;
    return firstA.tierId.localeCompare(firstB.tierId);
  });

  const tierCount = orderedGroups.length;
  const span = config.difficultyMax - config.difficultyMin;
  const probeDifficulties: Record<LexemeId, number> = {};
  const tiers: PlacementTierSummary[] = [];

  for (let t = 0; t < tierCount; t += 1) {
    const entry = orderedGroups[t];
    if (entry === undefined) continue;
    const [tierId, groupProbes] = entry;
    const first = groupProbes[0];
    if (first === undefined) continue;

    let minDifficulty = Infinity;
    let maxDifficulty = -Infinity;
    let difficultySum = 0;

    for (let i = 0; i < groupProbes.length; i += 1) {
      const probe = groupProbes[i];
      if (probe === undefined) continue;
      const intraPos = (i + 0.5) / groupProbes.length;
      const normalizedPos = (t + intraPos) / tierCount;
      const difficulty = roundTo(config.difficultyMin + normalizedPos * span, 4);
      probeDifficulties[probe.lexemeId] = difficulty;
      minDifficulty = Math.min(minDifficulty, difficulty);
      maxDifficulty = Math.max(maxDifficulty, difficulty);
      difficultySum += difficulty;
    }

    tiers.push({
      tierId,
      tierIndex: first.tierIndex,
      probeCount: groupProbes.length,
      minDifficulty,
      maxDifficulty,
      midDifficulty: roundTo(difficultySum / groupProbes.length, 4),
    });
  }

  return { tiers, probeDifficulties };
}

function computeExpectedProb(theta: number, difficulty: number, config: PlacementConfig): number {
  return sigmoid(config.discrimination * (theta - difficulty));
}

function computeFisherInformation(
  theta: number,
  difficulty: number,
  config: PlacementConfig,
): number {
  const p = computeExpectedProb(theta, difficulty, config);
  return config.discrimination * config.discrimination * p * (1 - p);
}

function computeAdjustedSe(
  precision: number,
  infitMsq: number,
  config: PlacementConfig,
): { rawSe: number; adjustedSe: number } {
  const safePrecision = Math.max(config.priorPrecision, precision);
  const rawSe = 1 / Math.sqrt(safePrecision);
  // Inflate SE when responses contradict the 1PL IRT model (infit > 1.0) so erratic runs gather more items.
  const overdispersion = infitMsq > 1 ? infitMsq : 1;
  return { rawSe, adjustedSe: rawSe * overdispersion };
}

function selectNextSelfReportPrompt(
  probes: readonly PlacementProbe[],
  probeDifficulties: Readonly<Record<LexemeId, number>>,
  askedIds: ReadonlySet<LexemeId>,
  tierSampleCounts: ReadonlyMap<string, number>,
  theta: number,
  stepIndex: number,
  config: PlacementConfig,
): PlacementSelfReportPrompt | null {
  let bestProbe: PlacementProbe | null = null;
  let bestDifficulty = 0;
  let bestScore = -Infinity;
  let bestDist = Infinity;
  let bestTierCount = Infinity;

  for (const probe of probes) {
    if (askedIds.has(probe.lexemeId)) continue;
    const difficulty = probeDifficulties[probe.lexemeId] ?? 0;
    const info = computeFisherInformation(theta, difficulty, config);
    const dist = Math.abs(difficulty - theta);
    const tierCount = tierSampleCounts.get(probe.tierId) ?? 0;

    // Prioritize highest Fisher information nearest theta; mildly reward less-sampled tiers on near-ties.
    const score = info - tierCount * 0.0025;
    const isBetter =
      score > bestScore + 1e-9 ||
      (Math.abs(score - bestScore) <= 1e-9 && dist < bestDist - 1e-9) ||
      (Math.abs(score - bestScore) <= 1e-9 &&
        Math.abs(dist - bestDist) <= 1e-9 &&
        tierCount < bestTierCount) ||
      (Math.abs(score - bestScore) <= 1e-9 &&
        Math.abs(dist - bestDist) <= 1e-9 &&
        tierCount === bestTierCount &&
        bestProbe !== null &&
        compareProbes(probe, bestProbe) < 0);

    if (bestProbe === null || isBetter) {
      bestProbe = probe;
      bestDifficulty = difficulty;
      bestScore = score;
      bestDist = dist;
      bestTierCount = tierCount;
    }
  }

  if (bestProbe === null) return null;

  return {
    kind: 'self_report',
    probe: bestProbe,
    difficulty: bestDifficulty,
    stepIndex,
  };
}

/**
 * Builds a deterministic 4-option (configurable) multiple-choice definition sanity check
 * for a claimed-known probe using distinct distractors from other pool probes (`E03-REQ-05`).
 */
export function buildSpotCheckPrompt(
  state: PlacementState,
  targetLexemeId: LexemeId,
  stepIndex: number = state.itemCount,
): Result<PlacementSpotCheckPrompt, PlacementError> {
  const target = state.probes.find((probe) => probe.lexemeId === targetLexemeId);
  if (target === undefined) {
    return fail(
      'UNKNOWN_EVENT_PROBE',
      `Cannot build sanity check for unknown probe "${targetLexemeId}".`,
    );
  }

  const targetNormDef = normalizeDefinition(target.definition);
  const targetDifficulty = state.probeDifficulties[target.lexemeId] ?? 0;
  const neededDistractors = state.config.spotCheckChoiceCount - 1;

  const candidates = state.probes
    .filter((probe) => {
      if (probe.lexemeId === target.lexemeId) return false;
      return normalizeDefinition(probe.definition) !== targetNormDef;
    })
    .map((probe) => {
      const candidateDifficulty = state.probeDifficulties[probe.lexemeId] ?? 0;
      const samePosRank = probe.pos === target.pos ? 0 : 1;
      const difficultyGap = Math.round(Math.abs(candidateDifficulty - targetDifficulty) * 2);
      const tieHash = hashString(`${target.lexemeId}:${stepIndex}:${probe.lexemeId}`);
      return { probe, samePosRank, difficultyGap, tieHash };
    })
    .sort((a, b) => {
      if (a.samePosRank !== b.samePosRank) return a.samePosRank - b.samePosRank;
      if (a.difficultyGap !== b.difficultyGap) return a.difficultyGap - b.difficultyGap;
      if (a.tieHash !== b.tieHash) return a.tieHash - b.tieHash;
      return compareProbes(a.probe, b.probe);
    });

  const usedDefs = new Set<string>([targetNormDef]);
  const distractors: PlacementProbe[] = [];

  for (const candidate of candidates) {
    const normDef = normalizeDefinition(candidate.probe.definition);
    if (usedDefs.has(normDef)) continue;
    usedDefs.add(normDef);
    distractors.push(candidate.probe);
    if (distractors.length === neededDistractors) break;
  }

  if (distractors.length < neededDistractors) {
    return fail(
      'INSUFFICIENT_DISTINCT_DEFINITIONS',
      `Could not find ${neededDistractors} distinct distractor definitions for "${target.lexemeId}".`,
    );
  }

  const rawOptions = [target, ...distractors]
    .map((probe) => ({
      probe,
      sortHash: hashString(`opt:${target.lexemeId}:${stepIndex}:${probe.lexemeId}`),
    }))
    .sort((a, b) => {
      if (a.sortHash !== b.sortHash) return a.sortHash - b.sortHash;
      return a.probe.lexemeId.localeCompare(b.probe.lexemeId);
    });

  const options: PlacementSpotCheckOption[] = rawOptions.map((item, index) => ({
    index,
    lexemeId: item.probe.lexemeId,
    definition: item.probe.definition,
  }));

  const correctOptionIndex = rawOptions.findIndex((item) => item.probe.lexemeId === target.lexemeId);

  return {
    ok: true,
    value: {
      kind: 'spot_check',
      probe: target,
      difficulty: targetDifficulty,
      stepIndex,
      options,
      correctOptionIndex,
    },
  };
}

/**
 * Initializes a stratified adaptive placement run from a valid probe pool (`E03-REQ-02`).
 * Picks an opening probe near the mid-band prior (`config.initialTheta`).
 */
export function createPlacementState(
  probes: readonly PlacementProbe[],
  configOverrides?: Partial<PlacementConfig>,
): Result<PlacementState, PlacementError> {
  const configResult = resolveConfig(configOverrides);
  if (!configResult.ok) return configResult;
  const config = configResult.value;

  const validated = validateProbePool(probes, config);
  if (!validated.ok) return validated;
  const sortedProbes = validated.value;

  const { tiers, probeDifficulties } = buildStratifiedTiersAndDifficulties(sortedProbes, config);
  const openingPrompt = selectNextSelfReportPrompt(
    sortedProbes,
    probeDifficulties,
    new Set(),
    new Map(),
    config.initialTheta,
    0,
    config,
  );

  const initialSe = 1 / Math.sqrt(config.priorPrecision);

  const state: PlacementState = {
    config,
    tiers,
    probes: sortedProbes,
    probeDifficulties,
    theta: config.initialTheta,
    standardError: roundTo(initialSe, 4),
    rawStandardError: roundTo(initialSe, 4),
    precision: config.priorPrecision,
    itemCount: 0,
    selfReportCount: 0,
    expectedSum: 0,
    varianceSum: 0,
    residualSqSum: 0,
    absResidualSum: 0,
    infitMsq: 1,
    meanAbsResidual: 0,
    claimedKnownCount: 0,
    claimedKnownSinceLastCheck: 0,
    unverifiedFrontierLexemeIds: [],
    spotCheckAttempts: 0,
    spotCheckPasses: 0,
    spotCheckFailures: 0,
    overSkipFailureRatio: 0,
    overSkipFlagged: false,
    failedSpotCheckLexemeIds: [],
    verifiedSpotCheckLexemeIds: [],
    spotCheckLexemeIds: [],
    askedLexemeIds: [],
    selfReportResponses: {},
    tierPenalties: {},
    itemFits: [],
    history: [],
    pendingSpotCheck: null,
    currentPrompt: openingPrompt,
    readyToFinalize: openingPrompt === null,
    stopReason: openingPrompt === null ? 'pool_exhausted' : null,
  };

  return { ok: true, value: state };
}

function getSelfReportWeight(
  response: PlacementSelfReportResponse,
  config: PlacementConfig,
): { score: number; infoWeight: number } {
  switch (response) {
    case 'know':
      return { score: config.knowScore, infoWeight: config.knowInfoWeight };
    case 'unsure':
      return { score: config.unsureScore, infoWeight: config.unsureInfoWeight };
    case 'dont_know':
      return { score: config.dontKnowScore, infoWeight: config.dontKnowInfoWeight };
  }
}

function pickNextSpotCheckTarget(
  unverifiedIds: readonly LexemeId[],
  checkedIds: ReadonlySet<LexemeId>,
  probeDifficulties: Readonly<Record<LexemeId, number>>,
): LexemeId | null {
  let bestId: LexemeId | null = null;
  let bestDifficulty = -Infinity;

  for (const lexemeId of unverifiedIds) {
    if (checkedIds.has(lexemeId)) continue;
    const difficulty = probeDifficulties[lexemeId] ?? 0;
    if (
      bestId === null ||
      difficulty > bestDifficulty + 1e-9 ||
      (Math.abs(difficulty - bestDifficulty) <= 1e-9 && lexemeId.localeCompare(bestId) < 0)
    ) {
      bestId = lexemeId;
      bestDifficulty = difficulty;
    }
  }

  return bestId;
}

function buildTierSampleCountMap(
  probes: readonly PlacementProbe[],
  askedIds: readonly LexemeId[],
): Map<string, number> {
  const probeTierById = new Map<string, string>();
  for (const probe of probes) {
    probeTierById.set(probe.lexemeId, probe.tierId);
  }
  const counts = new Map<string, number>();
  for (const lexemeId of askedIds) {
    const tierId = probeTierById.get(lexemeId);
    if (tierId === undefined) continue;
    counts.set(tierId, (counts.get(tierId) ?? 0) + 1);
  }
  return counts;
}

/**
 * Applies a single self-report or multiple-choice sanity-check answer to `state`,
 * returning a new immutable `PlacementState` plus the canonical event kind (`E03-REQ-03`–`07`).
 */
export function submitPlacementAnswer(
  state: PlacementState,
  answer: PlacementAnswerInput,
): Result<PlacementStepResult, PlacementError> {
  if (state.readyToFinalize || state.currentPrompt === null) {
    return fail('RUN_ALREADY_FINALIZED', 'Placement run is already ready to finalize.');
  }

  const prompt = state.currentPrompt;
  const config = state.config;
  const thetaBefore = state.theta;
  const itemDifficulty = state.probeDifficulties[prompt.probe.lexemeId] ?? prompt.difficulty;
  const expectedProb = computeExpectedProb(thetaBefore, itemDifficulty, config);
  const variance = Math.max(0.01, expectedProb * (1 - expectedProb));

  let eventKind: PlacementEventKind;
  let observedScore: number;
  let infoWeight: number;
  let thetaAfter: number;
  let correct: boolean | undefined;
  let selectedOptionIndex: number | undefined;
  let correctOptionIndex: number | undefined;

  let selfReportCount = state.selfReportCount;
  let claimedKnownCount = state.claimedKnownCount;
  let claimedKnownSinceLastCheck = state.claimedKnownSinceLastCheck;
  let unverifiedFrontierLexemeIds = [...state.unverifiedFrontierLexemeIds];
  let spotCheckAttempts = state.spotCheckAttempts;
  let spotCheckPasses = state.spotCheckPasses;
  let spotCheckFailures = state.spotCheckFailures;
  const failedSpotCheckLexemeIds = [...state.failedSpotCheckLexemeIds];
  const verifiedSpotCheckLexemeIds = [...state.verifiedSpotCheckLexemeIds];
  const spotCheckLexemeIds = [...state.spotCheckLexemeIds];
  const askedLexemeIds = [...state.askedLexemeIds];
  const selfReportResponses: Record<LexemeId, PlacementSelfReportResponse> = {
    ...state.selfReportResponses,
  };
  const tierPenalties: Record<string, number> = { ...state.tierPenalties };
  let precision = state.precision;
  let expectedSum = state.expectedSum;
  let varianceSum = state.varianceSum;
  let residualSqSum = state.residualSqSum;
  let absResidualSum = state.absResidualSum;

  if (prompt.kind === 'self_report') {
    if (answer.kind !== 'self_report') {
      return fail(
        'INVALID_STEP_KIND',
        'Expected a self_report answer for the current placement probe.',
      );
    }

    eventKind = mapSelfReportToEventKind(answer.response);
    const weights = getSelfReportWeight(answer.response, config);
    observedScore = weights.score;
    infoWeight = weights.infoWeight;

    const rawStep = Math.max(
      config.minStepSize,
      config.initialStepSize / (1 + config.stepDecay * selfReportCount),
    );
    // Discount upward `Know` credibility if prior sanity checks failed (over-skip defense).
    const credibility =
      answer.response === 'know' && spotCheckAttempts > 0
        ? clamp(1 - 0.8 * (spotCheckFailures / spotCheckAttempts), 0.18, 1)
        : 1;
    const rawDelta = rawStep * (observedScore - expectedProb) * credibility;
    const clampedDelta = clamp(rawDelta, -config.maxStepDelta, config.maxStepDelta);

    thetaAfter = clamp(thetaBefore + clampedDelta, config.thetaMin, config.thetaMax);
    precision += infoWeight * computeFisherInformation(thetaBefore, itemDifficulty, config);

    selfReportCount += 1;
    askedLexemeIds.push(prompt.probe.lexemeId);
    selfReportResponses[prompt.probe.lexemeId] = answer.response;

    const residual = observedScore - expectedProb;
    expectedSum += expectedProb;
    varianceSum += variance;
    residualSqSum += residual * residual;
    absResidualSum += Math.abs(residual);

    if (answer.response === 'know') {
      claimedKnownCount += 1;
      const isFrontierClaim = itemDifficulty >= thetaBefore - config.frontierMargin;
      if (isFrontierClaim || claimedKnownSinceLastCheck >= config.spotCheckCadence - 1) {
        if (!unverifiedFrontierLexemeIds.includes(prompt.probe.lexemeId)) {
          unverifiedFrontierLexemeIds.push(prompt.probe.lexemeId);
        }
        claimedKnownSinceLastCheck += 1;
      }
    }
  } else {
    if (answer.kind !== 'spot_check') {
      return fail(
        'INVALID_STEP_KIND',
        'Expected a spot_check answer for the pending multiple-choice sanity check.',
      );
    }
    if (
      !Number.isInteger(answer.selectedOptionIndex) ||
      answer.selectedOptionIndex < 0 ||
      answer.selectedOptionIndex >= prompt.options.length
    ) {
      return fail(
        'CHOICE_OUT_OF_RANGE',
        `Sanity-check option index must be between 0 and ${prompt.options.length - 1}.`,
      );
    }

    eventKind = 'placement_spot_check';
    selectedOptionIndex = answer.selectedOptionIndex;
    correctOptionIndex = prompt.correctOptionIndex;
    correct = selectedOptionIndex === correctOptionIndex;
    observedScore = correct ? 1.0 : 0.0;
    infoWeight = config.spotCheckInfoWeight;

    spotCheckAttempts += 1;
    spotCheckLexemeIds.push(prompt.probe.lexemeId);
    unverifiedFrontierLexemeIds = unverifiedFrontierLexemeIds.filter(
      (id) => id !== prompt.probe.lexemeId,
    );

    if (correct) {
      spotCheckPasses += 1;
      verifiedSpotCheckLexemeIds.push(prompt.probe.lexemeId);
      const boost = config.spotCheckPassBoost * Math.max(0.25, 1 - expectedProb);
      thetaAfter = clamp(thetaBefore + boost, config.thetaMin, config.thetaMax);
      precision += infoWeight * computeFisherInformation(thetaBefore, itemDifficulty, config);
    } else {
      spotCheckFailures += 1;
      failedSpotCheckLexemeIds.push(prompt.probe.lexemeId);
      const repeatEscalation = config.spotCheckRepeatPenalty * Math.min(spotCheckFailures - 1, 4);
      const penalty = config.spotCheckFailPenalty + repeatEscalation;
      thetaAfter = clamp(thetaBefore - penalty, config.thetaMin, config.thetaMax);

      // Penalize failed tier directly and slightly soften precision so confidence stays honest.
      tierPenalties[prompt.probe.tierId] = clamp(
        (tierPenalties[prompt.probe.tierId] ?? 0) + config.tierFailurePenalty,
        0,
        0.95,
      );
      precision = Math.max(
        config.priorPrecision,
        precision - 0.35 * computeFisherInformation(thetaBefore, itemDifficulty, config),
      );
    }

    // Spot check tests a claimed `Know`; failing it injects a full surprise residual into infit.
    const residual = observedScore - (correct ? expectedProb : Math.max(0.85, expectedProb));
    expectedSum += correct ? expectedProb : Math.max(0.85, expectedProb);
    varianceSum += variance;
    residualSqSum += residual * residual;
    absResidualSum += Math.abs(residual);
  }

  const itemCount = state.itemCount + 1;
  const residual = observedScore - expectedProb;
  const updatedDifficulty = clamp(
    itemDifficulty - config.itemFitRate * residual,
    config.difficultyMin - 0.5,
    config.difficultyMax + 0.5,
  );
  const nextProbeDifficulties: Record<LexemeId, number> = {
    ...state.probeDifficulties,
    [prompt.probe.lexemeId]: roundTo(updatedDifficulty, 4),
  };

  const infitMsq = varianceSum > 0 ? residualSqSum / varianceSum : 1;
  const meanAbsResidual = itemCount > 0 ? absResidualSum / itemCount : 0;
  const { rawSe, adjustedSe } = computeAdjustedSe(precision, infitMsq, config);
  const overSkipFailureRatio = spotCheckAttempts > 0 ? spotCheckFailures / spotCheckAttempts : 0;
  const overSkipFlagged =
    spotCheckAttempts > 0 && overSkipFailureRatio >= config.overSkipAlertThreshold;

  const itemFit: PlacementItemFit = {
    lexemeId: prompt.probe.lexemeId,
    tierId: prompt.probe.tierId,
    kind: eventKind,
    difficulty: roundTo(updatedDifficulty, 4),
    expectedProb: roundTo(expectedProb, 4),
    observedScore: roundTo(observedScore, 4),
    residual: roundTo(residual, 4),
    updatedDifficulty: roundTo(updatedDifficulty, 4),
  };

  const historyEntry: PlacementAnswerRecord = {
    stepIndex: state.itemCount,
    kind: eventKind,
    lexemeId: prompt.probe.lexemeId,
    tierId: prompt.probe.tierId,
    ...(correct !== undefined ? { correct } : {}),
    ...(selectedOptionIndex !== undefined ? { selectedOptionIndex } : {}),
    ...(correctOptionIndex !== undefined ? { correctOptionIndex } : {}),
    thetaBefore: roundTo(thetaBefore, 4),
    thetaAfter: roundTo(thetaAfter, 4),
    standardErrorAfter: roundTo(adjustedSe, 4),
  };

  const intermediateState: PlacementState = {
    config,
    tiers: state.tiers,
    probes: state.probes,
    probeDifficulties: nextProbeDifficulties,
    theta: roundTo(thetaAfter, 4),
    standardError: roundTo(adjustedSe, 4),
    rawStandardError: roundTo(rawSe, 4),
    precision: roundTo(precision, 4),
    itemCount,
    selfReportCount,
    expectedSum: roundTo(expectedSum, 4),
    varianceSum: roundTo(varianceSum, 4),
    residualSqSum: roundTo(residualSqSum, 4),
    absResidualSum: roundTo(absResidualSum, 4),
    infitMsq: roundTo(infitMsq, 4),
    meanAbsResidual: roundTo(meanAbsResidual, 4),
    claimedKnownCount,
    claimedKnownSinceLastCheck,
    unverifiedFrontierLexemeIds,
    spotCheckAttempts,
    spotCheckPasses,
    spotCheckFailures,
    overSkipFailureRatio: roundTo(overSkipFailureRatio, 4),
    overSkipFlagged,
    failedSpotCheckLexemeIds,
    verifiedSpotCheckLexemeIds,
    spotCheckLexemeIds,
    askedLexemeIds,
    selfReportResponses,
    tierPenalties,
    itemFits: [...state.itemFits, itemFit],
    history: [...state.history, historyEntry],
    pendingSpotCheck: null,
    currentPrompt: null,
    readyToFinalize: false,
    stopReason: null,
  };

  // Hard cap check (`E03-REQ-07`): never exceed `config.maxItems`.
  if (itemCount >= config.maxItems) {
    const finalState: PlacementState = {
      ...intermediateState,
      readyToFinalize: true,
      stopReason: 'max_items_reached',
    };
    return {
      ok: true,
      value: {
        state: finalState,
        eventKind,
        lexemeId: prompt.probe.lexemeId,
        ...(correct !== undefined ? { correct } : {}),
        ...(correctOptionIndex !== undefined ? { correctOptionIndex } : {}),
        readyToFinalize: true,
      },
    };
  }

  // Schedule a deterministic multiple-choice sanity check if cadence threshold is reached.
  const checkedSet = new Set(spotCheckLexemeIds);
  let pendingSpotCheck: PlacementSpotCheckPrompt | null = null;
  if (
    prompt.kind === 'self_report' &&
    claimedKnownSinceLastCheck >= config.spotCheckCadence
  ) {
    const targetId = pickNextSpotCheckTarget(
      unverifiedFrontierLexemeIds,
      checkedSet,
      nextProbeDifficulties,
    );
    if (targetId !== null) {
      const built = buildSpotCheckPrompt(intermediateState, targetId, itemCount);
      if (!built.ok) return built;
      pendingSpotCheck = built.value;
      claimedKnownSinceLastCheck = 0;
    }
  }

  if (pendingSpotCheck !== null) {
    const nextState: PlacementState = {
      ...intermediateState,
      claimedKnownSinceLastCheck,
      pendingSpotCheck,
      currentPrompt: pendingSpotCheck,
    };
    return {
      ok: true,
      value: {
        state: nextState,
        eventKind,
        lexemeId: prompt.probe.lexemeId,
        ...(correct !== undefined ? { correct } : {}),
        ...(correctOptionIndex !== undefined ? { correctOptionIndex } : {}),
        readyToFinalize: false,
      },
    };
  }

  // Early high-confidence stop once minimum probe floor is cleared and no sanity check is pending.
  if (itemCount >= config.minItems && adjustedSe < config.seStopThreshold) {
    const finalState: PlacementState = {
      ...intermediateState,
      claimedKnownSinceLastCheck,
      readyToFinalize: true,
      stopReason: 'confidence_reached',
    };
    return {
      ok: true,
      value: {
        state: finalState,
        eventKind,
        lexemeId: prompt.probe.lexemeId,
        ...(correct !== undefined ? { correct } : {}),
        ...(correctOptionIndex !== undefined ? { correctOptionIndex } : {}),
        readyToFinalize: true,
      },
    };
  }

  const askedSet = new Set(askedLexemeIds);
  const tierSampleCounts = buildTierSampleCountMap(state.probes, askedLexemeIds);
  const nextSelfReport = selectNextSelfReportPrompt(
    state.probes,
    nextProbeDifficulties,
    askedSet,
    tierSampleCounts,
    thetaAfter,
    itemCount,
    config,
  );

  if (nextSelfReport === null) {
    const finalState: PlacementState = {
      ...intermediateState,
      claimedKnownSinceLastCheck,
      readyToFinalize: true,
      stopReason: 'pool_exhausted',
    };
    return {
      ok: true,
      value: {
        state: finalState,
        eventKind,
        lexemeId: prompt.probe.lexemeId,
        ...(correct !== undefined ? { correct } : {}),
        ...(correctOptionIndex !== undefined ? { correctOptionIndex } : {}),
        readyToFinalize: true,
      },
    };
  }

  const nextState: PlacementState = {
    ...intermediateState,
    claimedKnownSinceLastCheck,
    currentPrompt: nextSelfReport,
  };

  return {
    ok: true,
    value: {
      state: nextState,
      eventKind,
      lexemeId: prompt.probe.lexemeId,
      ...(correct !== undefined ? { correct } : {}),
      ...(correctOptionIndex !== undefined ? { correctOptionIndex } : {}),
      readyToFinalize: false,
    },
  };
}

function interpolateAnchors(
  theta: number,
  anchors: readonly PlacementAnchor[],
): { lemmaMidpoint: number; percentileMidpoint: number } {
  const first = anchors[0];
  const last = anchors[anchors.length - 1];
  if (first === undefined || last === undefined) {
    return { lemmaMidpoint: 38000, percentileMidpoint: 40 };
  }

  if (theta <= first.theta) {
    return {
      lemmaMidpoint: first.lemmaMidpoint,
      percentileMidpoint: first.percentileMidpoint,
    };
  }
  if (theta >= last.theta) {
    return {
      lemmaMidpoint: last.lemmaMidpoint,
      percentileMidpoint: last.percentileMidpoint,
    };
  }

  for (let i = 1; i < anchors.length; i += 1) {
    const low = anchors[i - 1];
    const high = anchors[i];
    if (low === undefined || high === undefined) continue;
    if (theta <= high.theta) {
      const t = (theta - low.theta) / (high.theta - low.theta);
      return {
        lemmaMidpoint: low.lemmaMidpoint + t * (high.lemmaMidpoint - low.lemmaMidpoint),
        percentileMidpoint:
          low.percentileMidpoint + t * (high.percentileMidpoint - low.percentileMidpoint),
      };
    }
  }

  return {
    lemmaMidpoint: last.lemmaMidpoint,
    percentileMidpoint: last.percentileMidpoint,
  };
}

function computeBandConfidences(state: PlacementState): readonly PlacementBandConfidence[] {
  const config = state.config;
  const failedSet = new Set(state.failedSpotCheckLexemeIds);
  const failedTierIndexes = new Set<number>();
  const probesByTier = new Map<string, PlacementProbe[]>();

  for (const probe of state.probes) {
    let bucket = probesByTier.get(probe.tierId);
    if (bucket === undefined) {
      bucket = [];
      probesByTier.set(probe.tierId, bucket);
    }
    bucket.push(probe);
    if (failedSet.has(probe.lexemeId)) {
      failedTierIndexes.add(probe.tierIndex);
    }
  }

  const lowestFailedTierIndex =
    failedTierIndexes.size > 0 ? Math.min(...failedTierIndexes) : Infinity;

  const priorSe = 1 / Math.sqrt(config.priorPrecision);
  const globalConf = clamp(1 - state.standardError / priorSe, 0, 1);

  return state.tiers.map((tier) => {
    const tierProbes = probesByTier.get(tier.tierId) ?? [];
    const pModel = computeExpectedProb(state.theta, tier.midDifficulty, config);

    let sampleCount = 0;
    let empiricalKnownSum = 0;
    let failedInTier = 0;

    for (const probe of tierProbes) {
      const response = state.selfReportResponses[probe.lexemeId];
      if (response === undefined) continue;
      sampleCount += 1;
      if (failedSet.has(probe.lexemeId)) {
        failedInTier += 1;
        // Failed sanity check overrides the claimed `Know` to zero knowledge.
        empiricalKnownSum += 0;
      } else {
        empiricalKnownSum += getSelfReportWeight(response, config).score;
      }
    }

    const smoothedRatio =
      (config.bandPriorWeight * pModel + empiricalKnownSum) /
      (config.bandPriorWeight + sampleCount);

    const directPenalty = state.tierPenalties[tier.tierId] ?? 0;
    const cascadePenalty =
      tier.tierIndex >= lowestFailedTierIndex ? 0.12 * state.overSkipFailureRatio : 0;
    const knownRatio = roundTo(clamp(smoothedRatio - directPenalty - cascadePenalty, 0, 1), 4);

    const sampleFactor = sampleCount / (sampleCount + 1.5);
    const rawConfidence = 0.45 * globalConf + 0.55 * sampleFactor;
    const confidencePenalty =
      failedInTier * config.tierFailurePenalty +
      (tier.tierIndex >= lowestFailedTierIndex ? 0.15 * state.overSkipFailureRatio : 0);
    const confidence = roundTo(clamp(rawConfidence - confidencePenalty, 0.05, 0.98), 4);

    return {
      tierId: tier.tierId,
      knownRatio,
      sampleCount,
      confidence,
    };
  });
}

function determineStartingTier(
  tiers: readonly PlacementTierSummary[],
  bandConfidences: readonly PlacementBandConfidence[],
  state: PlacementState,
): { startingTierId: string; startingTierIndex: number } {
  const failedSet = new Set(state.failedSpotCheckLexemeIds);
  const failedTiers = new Set<string>();
  for (const probe of state.probes) {
    if (failedSet.has(probe.lexemeId)) {
      failedTiers.add(probe.tierId);
    }
  }

  for (let i = 0; i < tiers.length; i += 1) {
    const tier = tiers[i];
    const band = bandConfidences[i];
    if (tier === undefined || band === undefined) continue;

    if (
      band.knownRatio < state.config.startingTierKnownThreshold ||
      failedTiers.has(tier.tierId)
    ) {
      return { startingTierId: tier.tierId, startingTierIndex: tier.tierIndex };
    }
  }

  const last = tiers[tiers.length - 1];
  if (last !== undefined) {
    return { startingTierId: last.tierId, startingTierIndex: last.tierIndex };
  }

  return { startingTierId: '', startingTierIndex: 1 };
}

/**
 * Finalizes a placement state into honest Brysbaert et al. (2016) estimated ranges,
 * per-tier `PlacementBandConfidence[]`, `startingTierId`, and deterministic
 * `known_baseline` `WordProgress` seed drafts (`E03-REQ-08`, `E03-REQ-09`).
 */
export function finalizePlacement(
  state: PlacementState,
  options: PlacementFinalizeOptions = {},
): Result<PlacementResult, PlacementError> {
  if (state.tiers.length === 0 || state.probes.length === 0) {
    return fail('EMPTY_POOL', 'Cannot finalize placement with an empty probe pool.');
  }

  const config = state.config;
  const completedAt =
    options.completedAt !== undefined
      ? (normalizeUtcIsoTimestamp(options.completedAt) ?? '')
      : '';

  const { lemmaMidpoint, percentileMidpoint } = interpolateAnchors(
    state.theta,
    config.benchmarkAnchors,
  );

  const lemmaHalfWidth = Math.max(
    config.minLemmaHalfWidth,
    roundToNearest(
      lemmaMidpoint * (0.07 + 0.14 * state.standardError + 0.1 * state.overSkipFailureRatio),
      500,
    ),
  );
  let estimatedLemmaLow = Math.max(
    500,
    roundToNearest(lemmaMidpoint - lemmaHalfWidth, 500),
  );
  let estimatedLemmaHigh = Math.min(
    config.maxLemmaCeiling,
    roundToNearest(lemmaMidpoint + lemmaHalfWidth, 500),
  );
  if (estimatedLemmaLow >= estimatedLemmaHigh) {
    estimatedLemmaLow = Math.max(500, estimatedLemmaHigh - 1000);
    if (estimatedLemmaLow >= estimatedLemmaHigh) {
      estimatedLemmaHigh = estimatedLemmaLow + 1000;
    }
  }

  const percentileHalfWidth = Math.max(
    config.minPercentileHalfWidth,
    Math.round(4 + 14 * state.standardError + 10 * state.overSkipFailureRatio),
  );
  let estimatedPercentileLow = Math.max(1, Math.round(percentileMidpoint - percentileHalfWidth));
  let estimatedPercentileHigh = Math.min(99, Math.round(percentileMidpoint + percentileHalfWidth));
  if (estimatedPercentileLow >= estimatedPercentileHigh) {
    if (estimatedPercentileHigh >= 99) {
      estimatedPercentileLow = 95;
    } else {
      estimatedPercentileHigh = Math.min(99, estimatedPercentileLow + config.minPercentileHalfWidth);
    }
  }

  const bandConfidences = computeBandConfidences(state);
  const { startingTierId, startingTierIndex } = determineStartingTier(
    state.tiers,
    bandConfidences,
    state,
  );

  const knownBaselineTierIds = state.tiers
    .filter((tier) => tier.tierIndex < startingTierIndex)
    .map((tier) => tier.tierId);
  const baselineTierSet = new Set(knownBaselineTierIds);
  const failedSet = new Set(state.failedSpotCheckLexemeIds);
  const verifiedSet = new Set(state.verifiedSpotCheckLexemeIds);

  const knownBaselineSeeds: WordProgress[] = [];
  for (const probe of state.probes) {
    if (failedSet.has(probe.lexemeId)) continue;

    const response = state.selfReportResponses[probe.lexemeId];
    const isVerified = verifiedSet.has(probe.lexemeId);
    const isBelowFrontier = baselineTierSet.has(probe.tierId);
    const explicitlyNotKnown = response === 'dont_know' || response === 'unsure';

    if ((isBelowFrontier && !explicitlyNotKnown) || isVerified) {
      const seed: WordProgress = {
        lexemeId: probe.lexemeId,
        stage: 'known_baseline',
        tierId: probe.tierId,
        correctCount: isVerified ? 1 : 0,
        incorrectCount: 0,
        recognitionPassCount: 0,
        recallPassCount: 0,
        srsReviewPassCount: 0,
        skipKnownCount: 0,
        flaggedKnown: false,
        flaggedStruggled: false,
        updatedAt: completedAt,
        ...(options.lexiconVersion !== undefined ? { lexiconVersion: options.lexiconVersion } : {}),
      };
      knownBaselineSeeds.push(seed);
    }
  }

  const stopReason: PlacementStopReason =
    state.stopReason ??
    (state.itemCount >= config.maxItems
      ? 'max_items_reached'
      : state.standardError < config.seStopThreshold && state.itemCount >= config.minItems
        ? 'confidence_reached'
        : 'pool_exhausted');

  return {
    ok: true,
    value: {
      estimatedLemmaLow,
      estimatedLemmaHigh,
      estimatedPercentileLow,
      estimatedPercentileHigh,
      benchmarkNote: BRYSBAERT_2016_BENCHMARK_NOTE,
      theta: state.theta,
      standardError: state.standardError,
      infitMsq: state.infitMsq,
      itemCount: state.itemCount,
      spotCheckAttempts: state.spotCheckAttempts,
      spotCheckPasses: state.spotCheckPasses,
      spotCheckFailures: state.spotCheckFailures,
      overSkipFailureRatio: state.overSkipFailureRatio,
      overSkipFlagged: state.overSkipFlagged,
      stopReason,
      startingTierId,
      startingTierIndex,
      knownBaselineTierIds,
      bandConfidences,
      knownBaselineSeeds,
    },
  };
}

/**
 * Reconstructs deterministic in-progress (or completed) placement engine state
 * from persisted append-only `ReviewEvent` rows (consumed by Story `3.3` resume).
 */
export function replayPlacementEvents(
  probes: readonly PlacementProbe[],
  events: readonly Pick<ReviewEvent, 'kind' | 'lexemeId' | 'correct'>[],
  configOverrides?: Partial<PlacementConfig>,
): Result<PlacementState, PlacementError> {
  const initial = createPlacementState(probes, configOverrides);
  if (!initial.ok) return initial;

  let state = initial.value;
  for (let i = 0; i < events.length; i += 1) {
    const event = events[i];
    if (event === undefined) continue;

    if (state.currentPrompt === null) {
      return fail(
        'RUN_ALREADY_FINALIZED',
        `Cannot replay event ${i} (${event.kind}): placement run already finalized.`,
      );
    }

    if (state.currentPrompt.probe.lexemeId !== event.lexemeId) {
      return fail(
        'PROBE_MISMATCH',
        `Replay mismatch at event ${i}: expected probe "${state.currentPrompt.probe.lexemeId}", received "${event.lexemeId}".`,
      );
    }

    const selfReport = mapEventKindToSelfReport(event.kind);
    if (selfReport !== null) {
      const stepped = submitPlacementAnswer(state, {
        kind: 'self_report',
        response: selfReport,
      });
      if (!stepped.ok) return stepped;
      state = stepped.value.state;
      continue;
    }

    if (event.kind === 'placement_spot_check') {
      if (state.currentPrompt.kind !== 'spot_check') {
        return fail(
          'INVALID_STEP_KIND',
          `Replay mismatch at event ${i}: received placement_spot_check when self_report was expected.`,
        );
      }
      if (event.correct === undefined) {
        return fail(
          'EVENT_NOT_PLACEMENT',
          `Replay event ${i} (placement_spot_check) is missing boolean "correct".`,
        );
      }
      const correctIdx = state.currentPrompt.correctOptionIndex;
      const optionCount = state.currentPrompt.options.length;
      const selectedOptionIndex = event.correct ? correctIdx : (correctIdx + 1) % optionCount;
      const stepped = submitPlacementAnswer(state, {
        kind: 'spot_check',
        selectedOptionIndex,
      });
      if (!stepped.ok) return stepped;
      state = stepped.value.state;
      continue;
    }

    return fail(
      'EVENT_NOT_PLACEMENT',
      `Event kind "${event.kind}" at index ${i} is not a placement event.`,
    );
  }

  return { ok: true, value: state };
}
