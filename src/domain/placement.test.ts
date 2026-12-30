// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  BRYSBAERT_2016_BENCHMARK_NOTE,
  DEFAULT_PLACEMENT_CONFIG,
  buildSpotCheckPrompt,
  createPlacementState,
  finalizePlacement,
  mapEventKindToSelfReport,
  mapSelfReportToEventKind,
  replayPlacementEvents,
  submitPlacementAnswer,
  validateProbePool,
  type PlacementProbe,
  type PlacementSelfReportResponse,
  type PlacementState,
} from './placement';
import type { PartOfSpeech, ReviewEvent } from './types';

function makeSyntheticPool(tierCount = 12, probesPerTier = 25): PlacementProbe[] {
  const posList: readonly PartOfSpeech[] = ['noun', 'verb', 'adj', 'adv'];
  const probes: PlacementProbe[] = [];

  for (let t = 1; t <= tierCount; t += 1) {
    const tierId = `tier-${String(t).padStart(2, '0')}`;
    for (let i = 0; i < probesPerTier; i += 1) {
      const rank = (t - 1) * 5000 + (i + 1) * 180;
      const zipf = Number((7.2 - t * 0.42 - i * 0.012).toFixed(2));
      const pos = posList[i % posList.length] ?? 'noun';
      const lemma = `t${t}w${String(i + 1).padStart(2, '0')}`;
      probes.push({
        lexemeId: `${lemma}__${pos}`,
        lemma,
        pos,
        tierId,
        tierIndex: t,
        frequencyRank: rank,
        zipf,
        definition: `Distinct synthetic meaning for tier ${t} item ${i + 1} (${pos}).`,
      });
    }
  }

  return probes;
}

interface RunSummary {
  state: PlacementState;
  events: Array<Pick<ReviewEvent, 'kind' | 'lexemeId' | 'correct'>>;
  askedSelfReportIds: string[];
}

function runLearner(
  probes: readonly PlacementProbe[],
  decideSelfReport: (probe: PlacementProbe, state: PlacementState, step: number) => PlacementSelfReportResponse,
  decideSpotCheck: (correctOptionIndex: number, optionCount: number, attemptIndex: number) => number,
  configOverrides?: Partial<typeof DEFAULT_PLACEMENT_CONFIG>,
): RunSummary {
  const init = createPlacementState(probes, configOverrides);
  if (!init.ok) {
    throw new Error(`Expected valid pool, got ${init.error.code}: ${init.error.message}`);
  }

  let state = init.value;
  const events: Array<Pick<ReviewEvent, 'kind' | 'lexemeId' | 'correct'>> = [];
  const askedSelfReportIds: string[] = [];
  let spotCheckAttempt = 0;
  let guard = 0;

  while (!state.readyToFinalize && state.currentPrompt !== null) {
    guard += 1;
    if (guard > 100) {
      throw new Error('Placement loop exceeded safety guard of 100 iterations.');
    }

    const prompt = state.currentPrompt;
    if (prompt.kind === 'self_report') {
      askedSelfReportIds.push(prompt.probe.lexemeId);
      const response = decideSelfReport(prompt.probe, state, state.itemCount);
      const step = submitPlacementAnswer(state, { kind: 'self_report', response });
      if (!step.ok) {
        throw new Error(`Self-report step failed: ${step.error.code}: ${step.error.message}`);
      }
      events.push({ kind: step.value.eventKind, lexemeId: step.value.lexemeId });
      state = step.value.state;
    } else {
      const selectedOptionIndex = decideSpotCheck(
        prompt.correctOptionIndex,
        prompt.options.length,
        spotCheckAttempt,
      );
      spotCheckAttempt += 1;
      const step = submitPlacementAnswer(state, { kind: 'spot_check', selectedOptionIndex });
      if (!step.ok) {
        throw new Error(`Spot-check step failed: ${step.error.code}: ${step.error.message}`);
      }
      events.push({
        kind: step.value.eventKind,
        lexemeId: step.value.lexemeId,
        correct: step.value.correct,
      });
      state = step.value.state;
    }
  }

  return { state, events, askedSelfReportIds };
}

function expectNoNaN(value: unknown, path = 'root'): void {
  if (typeof value === 'number') {
    expect(Number.isFinite(value), `${path} must be finite, got ${value}`).toBe(true);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => expectNoNaN(item, `${path}[${idx}]`));
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      expectNoNaN(v, `${path}.${k}`);
    }
  }
}

describe('adaptive placement engine (E03-REQ-01..E03-REQ-10)', () => {
  const pool = makeSyntheticPool(12, 25);

  it('stratifies 12 tiers, opens deterministically near mid-band prior, and never repeats probes (E03-REQ-02)', () => {
    const first = createPlacementState(pool);
    const second = createPlacementState([...pool].reverse());

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;

    expect(first.value.tiers).toHaveLength(12);
    expect(first.value.currentPrompt?.kind).toBe('self_report');
    expect(first.value.currentPrompt?.probe.lexemeId).toBe(
      second.value.currentPrompt?.probe.lexemeId,
    );
    expect(first.value.currentPrompt?.probe.tierIndex).toBeGreaterThanOrEqual(6);
    expect(first.value.currentPrompt?.probe.tierIndex).toBeLessThanOrEqual(7);
    expect(Math.abs(first.value.currentPrompt?.difficulty ?? 99)).toBeLessThan(0.5);

    const run = runLearner(
      pool,
      (probe) => (probe.tierIndex <= 6 ? 'know' : 'dont_know'),
      (correctIdx) => correctIdx,
    );
    expect(new Set(run.askedSelfReportIds).size).toBe(run.askedSelfReportIds.length);
  });

  it('applies strictly ordered tri-state weights mapped to canonical ReviewEventKind values (E03-REQ-04)', () => {
    expect(mapSelfReportToEventKind('know')).toBe('placement_know');
    expect(mapSelfReportToEventKind('unsure')).toBe('placement_unsure');
    expect(mapSelfReportToEventKind('dont_know')).toBe('placement_dont_know');
    expect(mapEventKindToSelfReport('placement_know')).toBe('know');
    expect(mapEventKindToSelfReport('placement_unsure')).toBe('unsure');
    expect(mapEventKindToSelfReport('placement_dont_know')).toBe('dont_know');
    expect(mapEventKindToSelfReport('skip_known')).toBeNull();

    const init = createPlacementState(pool);
    expect(init.ok).toBe(true);
    if (!init.ok) return;

    const knowStep = submitPlacementAnswer(init.value, { kind: 'self_report', response: 'know' });
    const unsureStep = submitPlacementAnswer(init.value, {
      kind: 'self_report',
      response: 'unsure',
    });
    const dontKnowStep = submitPlacementAnswer(init.value, {
      kind: 'self_report',
      response: 'dont_know',
    });

    expect(knowStep.ok && unsureStep.ok && dontKnowStep.ok).toBe(true);
    if (!knowStep.ok || !unsureStep.ok || !dontKnowStep.ok) return;

    expect(knowStep.value.eventKind).toBe('placement_know');
    expect(unsureStep.value.eventKind).toBe('placement_unsure');
    expect(dontKnowStep.value.eventKind).toBe('placement_dont_know');
    expect(knowStep.value.state.theta).toBeGreaterThan(unsureStep.value.state.theta);
    expect(unsureStep.value.state.theta).toBeGreaterThan(dontKnowStep.value.state.theta);
  });

  it('converges deterministically to ordered estimates across novice, mid-range, and advanced curves (E03-REQ-03)', () => {
    const novice = runLearner(
      pool,
      (probe) => (probe.tierIndex <= 2 ? 'know' : probe.tierIndex === 3 ? 'unsure' : 'dont_know'),
      (correctIdx) => correctIdx,
    );
    const mid = runLearner(
      pool,
      (probe) => (probe.tierIndex <= 6 ? 'know' : probe.tierIndex === 7 ? 'unsure' : 'dont_know'),
      (correctIdx) => correctIdx,
    );
    const advanced = runLearner(
      pool,
      (probe) => (probe.tierIndex <= 10 ? 'know' : probe.tierIndex === 11 ? 'unsure' : 'dont_know'),
      (correctIdx) => correctIdx,
    );

    expect(novice.state.theta).toBeLessThan(mid.state.theta);
    expect(mid.state.theta).toBeLessThan(advanced.state.theta);
    expect(novice.state.standardError).toBeLessThan(1 / Math.sqrt(DEFAULT_PLACEMENT_CONFIG.priorPrecision));
    expect(mid.state.standardError).toBeLessThan(1 / Math.sqrt(DEFAULT_PLACEMENT_CONFIG.priorPrecision));
    expect(advanced.state.standardError).toBeLessThan(1 / Math.sqrt(DEFAULT_PLACEMENT_CONFIG.priorPrecision));

    const midFinal = finalizePlacement(mid.state, { completedAt: '2026-12-30T12:00:00.000Z' });
    const noviceFinal = finalizePlacement(novice.state, { completedAt: '2026-12-30T12:00:00.000Z' });
    const advFinal = finalizePlacement(advanced.state, { completedAt: '2026-12-30T12:00:00.000Z' });

    expect(noviceFinal.ok && midFinal.ok && advFinal.ok).toBe(true);
    if (!noviceFinal.ok || !midFinal.ok || !advFinal.ok) return;

    expect(noviceFinal.value.startingTierIndex).toBeLessThan(midFinal.value.startingTierIndex);
    expect(midFinal.value.startingTierIndex).toBeLessThan(advFinal.value.startingTierIndex);
    expect(noviceFinal.value.estimatedLemmaHigh).toBeLessThan(advFinal.value.estimatedLemmaLow);

    // Deterministic replay from persisted ReviewEvent stream produces identical state.
    const replayed = replayPlacementEvents(pool, mid.events);
    expect(replayed.ok).toBe(true);
    if (!replayed.ok) return;
    expect(replayed.value.theta).toBe(mid.state.theta);
    expect(replayed.value.standardError).toBe(mid.state.standardError);
    expect(replayed.value.itemCount).toBe(mid.state.itemCount);
    expect(replayed.value.spotCheckPasses).toBe(mid.state.spotCheckPasses);
    expect(replayed.value.spotCheckFailures).toBe(mid.state.spotCheckFailures);
    expect(replayed.value.readyToFinalize).toBe(mid.state.readyToFinalize);
    // Deterministic replay on a partial (in-progress) stream restores exact checkpoint state.
    const partialEvents = mid.events.slice(0, 7);
    const partialReplay = replayPlacementEvents(pool, partialEvents);
    expect(partialReplay.ok).toBe(true);
    if (partialReplay.ok) {
      expect(partialReplay.value.itemCount).toBe(7);
      expect(partialReplay.value.readyToFinalize).toBe(false);
      expect(partialReplay.value.currentPrompt).not.toBeNull();
    }

    // Deterministic replay on a run containing failed spot checks matches over-skip metrics.
    const failing = runLearner(pool, () => 'know', (c, n) => (c + 1) % n);
    const failingReplay = replayPlacementEvents(pool, failing.events);
    expect(failingReplay.ok).toBe(true);
    if (failingReplay.ok) {
      expect(failingReplay.value.theta).toBe(failing.state.theta);
      expect(failingReplay.value.spotCheckFailures).toBe(failing.state.spotCheckFailures);
      expect(failingReplay.value.overSkipFlagged).toBe(true);
      expect(failingReplay.value.failedSpotCheckLexemeIds).toEqual(
        failing.state.failedSpotCheckLexemeIds,
      );
    }
  });

  it('schedules deterministic 4-option unique sanity checks on claimed-known frontier probes (E03-REQ-05)', () => {
    const init = createPlacementState(pool);
    expect(init.ok).toBe(true);
    if (!init.ok) return;

    let state = init.value;
    let spotCheckPrompt = null;

    for (let i = 0; i < 6; i += 1) {
      if (state.currentPrompt?.kind === 'spot_check') {
        spotCheckPrompt = state.currentPrompt;
        break;
      }
      const step = submitPlacementAnswer(state, { kind: 'self_report', response: 'know' });
      expect(step.ok).toBe(true);
      if (!step.ok) return;
      state = step.value.state;
    }

    expect(spotCheckPrompt).not.toBeNull();
    if (spotCheckPrompt === null) return;

    expect(spotCheckPrompt.options).toHaveLength(4);
    const optionDefs = new Set(spotCheckPrompt.options.map((opt) => opt.definition));
    const optionIds = new Set(spotCheckPrompt.options.map((opt) => opt.lexemeId));
    expect(optionDefs.size).toBe(4);
    expect(optionIds.size).toBe(4);
    expect(spotCheckPrompt.options[spotCheckPrompt.correctOptionIndex]?.lexemeId).toBe(
      spotCheckPrompt.probe.lexemeId,
    );

    // Determinism check: rebuilding spot check from same state returns identical options/order.
    const rebuilt = buildSpotCheckPrompt(state, spotCheckPrompt.probe.lexemeId, spotCheckPrompt.stepIndex);
    expect(rebuilt.ok).toBe(true);
    if (!rebuilt.ok) return;
    expect(rebuilt.value).toEqual(spotCheckPrompt);
  });

  it('penalizes theta, frontier confidence, startingTierId, and excludes failed probes on spot-check failure (E03-REQ-06, E03-REQ-09)', () => {
    const passing = runLearner(
      pool,
      () => 'know',
      (correctIdx) => correctIdx,
    );
    const failing = runLearner(
      pool,
      () => 'know',
      (correctIdx, count) => (correctIdx + 1) % count,
    );

    expect(passing.state.spotCheckAttempts).toBeGreaterThan(0);
    expect(failing.state.spotCheckFailures).toBeGreaterThan(0);
    expect(failing.state.overSkipFailureRatio).toBe(1);
    expect(failing.state.overSkipFlagged).toBe(true);
    expect(passing.state.overSkipFlagged).toBe(false);
    expect(failing.state.theta).toBeLessThan(passing.state.theta);

    const passFinal = finalizePlacement(passing.state, {
      completedAt: '2026-12-30T12:00:00.000Z',
      lexiconVersion: 'v1.0.0',
    });
    const failFinal = finalizePlacement(failing.state, {
      completedAt: '2026-12-30T12:00:00.000Z',
      lexiconVersion: 'v1.0.0',
    });

    expect(passFinal.ok && failFinal.ok).toBe(true);
    if (!passFinal.ok || !failFinal.ok) return;

    expect(failFinal.value.startingTierIndex).toBeLessThan(passFinal.value.startingTierIndex);
    expect(failFinal.value.estimatedLemmaHigh).toBeLessThan(passFinal.value.estimatedLemmaLow);

    // Every failed spot-check probe must have lower confidence than in the passing run
    // and must be excluded from known_baseline seed drafts.
    const failedIds = new Set(failing.state.failedSpotCheckLexemeIds);
    expect(failedIds.size).toBeGreaterThan(0);

    const seedIds = new Set(failFinal.value.knownBaselineSeeds.map((seed) => seed.lexemeId));
    for (const failedId of failedIds) {
      expect(seedIds.has(failedId)).toBe(false);
      const probe = pool.find((p) => p.lexemeId === failedId);
      if (probe !== undefined) {
        const failBand = failFinal.value.bandConfidences.find((b) => b.tierId === probe.tierId);
        const passBand = passFinal.value.bandConfidences.find((b) => b.tierId === probe.tierId);
        expect(failBand?.confidence).toBeLessThan(passBand?.confidence ?? 1);
      }
    }

    // Also test a single failed spot check among otherwise verified answers (E03-REQ-09 verification case).
    const singleFail = runLearner(
      pool,
      () => 'know',
      (correctIdx, count, attempt) => (attempt === 0 ? (correctIdx + 1) % count : correctIdx),
    );
    const singleFailFinal = finalizePlacement(singleFail.state, {
      completedAt: '2026-12-30T12:00:00.000Z',
    });
    expect(singleFailFinal.ok).toBe(true);
    if (!singleFailFinal.ok) return;
    const singleFailedId = singleFail.state.failedSpotCheckLexemeIds[0];
    expect(singleFailedId).toBeDefined();
    expect(singleFailFinal.value.knownBaselineSeeds.some((s) => s.lexemeId === singleFailedId)).toBe(
      false,
    );
    for (const seed of singleFailFinal.value.knownBaselineSeeds) {
      expect(seed.stage).toBe('known_baseline');
    }
  });

  it('defends against synthetic all-Know liar guessing randomly on 4-option sanity checks (high-risk check)', () => {
    const honestAdvanced = runLearner(
      pool,
      (probe) => (probe.tierIndex <= 10 ? 'know' : 'dont_know'),
      (correctIdx) => correctIdx,
    );
    // Deterministic 25%-hit pattern simulating random guessing on 4-option MC.
    const liar = runLearner(
      pool,
      () => 'know',
      (correctIdx, count, attempt) => (attempt % 4 === 3 ? correctIdx : (correctIdx + 1) % count),
    );

    const honestFinal = finalizePlacement(honestAdvanced.state);
    const liarFinal = finalizePlacement(liar.state);

    expect(honestFinal.ok && liarFinal.ok).toBe(true);
    if (!honestFinal.ok || !liarFinal.ok) return;

    expect(liarFinal.value.overSkipFailureRatio).toBeGreaterThanOrEqual(0.3);
    expect(liarFinal.value.overSkipFlagged).toBe(true);
    expect(liarFinal.value.estimatedLemmaHigh).toBeLessThan(honestFinal.value.estimatedLemmaLow);
  });

  it('stops consistent learners on SE confidence floor and erratic learners at the 40-item cap (E03-REQ-07)', () => {
    const consistent = runLearner(
      pool,
      (probe) => (probe.tierIndex <= 6 ? 'know' : 'dont_know'),
      (correctIdx) => correctIdx,
    );

    expect(consistent.state.stopReason).toBe('confidence_reached');
    expect(consistent.state.itemCount).toBeGreaterThanOrEqual(DEFAULT_PLACEMENT_CONFIG.minItems);
    expect(consistent.state.itemCount).toBeLessThan(DEFAULT_PLACEMENT_CONFIG.maxItems);
    expect(consistent.state.standardError).toBeLessThan(DEFAULT_PLACEMENT_CONFIG.seStopThreshold);
    expect(consistent.state.pendingSpotCheck).toBeNull();

    // Alternating erratic learner (alternates Know / Don't know regardless of difficulty and fails half of spot checks).
    const erratic = runLearner(
      pool,
      (_probe, _state, step) => {
        if (step % 2 === 0) return 'know';
        return 'dont_know';
      },
      (correctIdx, count, attempt) => (attempt % 2 === 0 ? (correctIdx + 1) % count : correctIdx),
    );

    const erraticFinal = finalizePlacement(erratic.state);
    expect(erratic.state.itemCount).toBe(40);
    expect(erratic.state.stopReason).toBe('max_items_reached');
    expect(erratic.state.readyToFinalize).toBe(true);
    expect(erraticFinal.ok).toBe(true);

    // Submitting after finalization returns typed error.
    const extra = submitPlacementAnswer(erratic.state, { kind: 'self_report', response: 'know' });
    expect(extra.ok).toBe(false);
    if (!extra.ok) {
      expect(extra.error.code).toBe('RUN_ALREADY_FINALIZED');
    }
  });

  it('emits honest Brysbaert et al. (2016) ranges, bandConfidences, and zero NaN (E03-REQ-08, INV-3)', () => {
    const run = runLearner(
      pool,
      (probe) => (probe.tierIndex <= 5 ? 'know' : probe.tierIndex === 6 ? 'unsure' : 'dont_know'),
      (correctIdx) => correctIdx,
    );
    const finalized = finalizePlacement(run.state, {
      completedAt: '2026-12-30T15:30:00.000Z',
      lexiconVersion: '2026.12.30',
    });

    expect(finalized.ok).toBe(true);
    if (!finalized.ok) return;

    const result = finalized.value;
    expectNoNaN(result);
    expect(result.estimatedLemmaLow).toBeLessThan(result.estimatedLemmaHigh);
    expect(result.estimatedPercentileLow).toBeLessThan(result.estimatedPercentileHigh);
    expect(result.estimatedPercentileLow).toBeGreaterThanOrEqual(1);
    expect(result.estimatedPercentileHigh).toBeLessThanOrEqual(99);
    expect(result.benchmarkNote).toBe(BRYSBAERT_2016_BENCHMARK_NOTE);
    expect(result.benchmarkNote).toContain('Brysbaert');
    expect(result.benchmarkNote).toContain('2016');
    expect(result.bandConfidences).toHaveLength(12);
    expect(result.bandConfidences.map((b) => b.tierId)).toEqual([
      'tier-01',
      'tier-02',
      'tier-03',
      'tier-04',
      'tier-05',
      'tier-06',
      'tier-07',
      'tier-08',
      'tier-09',
      'tier-10',
      'tier-11',
      'tier-12',
    ]);
    for (const band of result.bandConfidences) {
      expect(band.knownRatio).toBeGreaterThanOrEqual(0);
      expect(band.knownRatio).toBeLessThanOrEqual(1);
      expect(band.confidence).toBeGreaterThanOrEqual(0);
      expect(band.confidence).toBeLessThanOrEqual(1);
    }
    expect(result.startingTierId).toBe(
      result.bandConfidences[result.startingTierIndex - 1]?.tierId,
    );
  });

  it('returns typed { ok: false, error } results for invalid or insufficient probe pools (E03-REQ-10)', () => {
    const empty = createPlacementState([]);
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error.code).toBe('EMPTY_POOL');

    const tooSmall = createPlacementState(pool.slice(0, 3));
    expect(tooSmall.ok).toBe(false);
    if (!tooSmall.ok) expect(tooSmall.error.code).toBe('INSUFFICIENT_PROBES');

    const blankDefPool: PlacementProbe[] = pool.slice(0, 6).map((p, idx) =>
      idx === 2 ? { ...p, definition: '   ' } : p,
    );
    const blankDef = validateProbePool(blankDefPool);
    expect(blankDef.ok).toBe(false);
    if (!blankDef.ok) expect(blankDef.error.code).toBe('INVALID_PROBE');

    const duplicateDefsPool: PlacementProbe[] = pool.slice(0, 6).map((p) => ({
      ...p,
      definition: 'Same exact definition for every word.',
    }));
    const dupDefs = createPlacementState(duplicateDefsPool);
    expect(dupDefs.ok).toBe(false);
    if (!dupDefs.ok) expect(dupDefs.error.code).toBe('INSUFFICIENT_DISTINCT_DEFINITIONS');

    const duplicateIdsPool: PlacementProbe[] = [
      ...pool.slice(0, 4),
      { ...pool[0]! },
    ];
    const dupIds = createPlacementState(duplicateIdsPool);
    expect(dupIds.ok).toBe(false);
    if (!dupIds.ok) expect(dupIds.error.code).toBe('DUPLICATE_LEXEME_ID');

    const badZipfPool: PlacementProbe[] = pool.slice(0, 6).map((p, idx) =>
      idx === 0 ? { ...p, zipf: Number.NaN } : p,
    );
    const badZipf = createPlacementState(badZipfPool);
    expect(badZipf.ok).toBe(false);
    if (!badZipf.ok) expect(badZipf.error.code).toBe('INVALID_PROBE');

    const conflictingTierPool: PlacementProbe[] = pool.slice(0, 6).map((p, idx) =>
      idx === 1 ? { ...p, tierId: 'tier-01', tierIndex: 2 } : p,
    );
    const conflictingTier = createPlacementState(conflictingTierPool);
    expect(conflictingTier.ok).toBe(false);
    if (!conflictingTier.ok) expect(conflictingTier.error.code).toBe('INVALID_PROBE');
  });

  it('rejects out-of-range spot-check options, mismatched step kinds, and invalid replay events', () => {
    const init = createPlacementState(pool);
    expect(init.ok).toBe(true);
    if (!init.ok) return;

    const wrongKind = submitPlacementAnswer(init.value, {
      kind: 'spot_check',
      selectedOptionIndex: 0,
    });
    expect(wrongKind.ok).toBe(false);
    if (!wrongKind.ok) expect(wrongKind.error.code).toBe('INVALID_STEP_KIND');

    let state = init.value;
    while (state.currentPrompt?.kind === 'self_report') {
      const stepped = submitPlacementAnswer(state, { kind: 'self_report', response: 'know' });
      if (!stepped.ok) throw new Error(stepped.error.message);
      state = stepped.value.state;
    }

    const outOfRange = submitPlacementAnswer(state, {
      kind: 'spot_check',
      selectedOptionIndex: 4,
    });
    expect(outOfRange.ok).toBe(false);
    if (!outOfRange.ok) expect(outOfRange.error.code).toBe('CHOICE_OUT_OF_RANGE');

    const badReplay = replayPlacementEvents(pool, [
      { kind: 'placement_know', lexemeId: 'wrong__noun' },
    ]);
    expect(badReplay.ok).toBe(false);
    if (!badReplay.ok) expect(badReplay.error.code).toBe('PROBE_MISMATCH');

    const nonPlacementReplay = replayPlacementEvents(pool, [
      {
        kind: 'skip_known',
        lexemeId: init.value.currentPrompt?.probe.lexemeId ?? '',
      },
    ]);
    expect(nonPlacementReplay.ok).toBe(false);
    if (!nonPlacementReplay.ok) expect(nonPlacementReplay.error.code).toBe('EVENT_NOT_PLACEMENT');
  });

  it('exhausts a small valid pool gracefully without repeating probes or throwing', () => {
    const tinyPool = pool.slice(0, 6);
    const run = runLearner(
      tinyPool,
      () => 'unsure',
      (correctIdx) => correctIdx,
    );
    expect(run.state.stopReason).toBe('pool_exhausted');
    expect(run.askedSelfReportIds).toHaveLength(6);
    const finalized = finalizePlacement(run.state);
    expect(finalized.ok).toBe(true);
    if (finalized.ok) {
      expectNoNaN(finalized.value);
      expect(finalized.value.estimatedLemmaLow).toBeLessThan(finalized.value.estimatedLemmaHigh);
    }
  });
});
