---
id: 1
type: story
title: "Pure adaptive placement engine & Brysbaert range estimator"
parent: epic-adaptive-placement-quiz
covers: [E03-REQ-01, E03-REQ-02, E03-REQ-03, E03-REQ-04, E03-REQ-05, E03-REQ-06, E03-REQ-07, E03-REQ-08, E03-REQ-09, E03-REQ-10]
okrs: [OKR-1]
invariants: [INV-1, INV-3]
context:
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-adaptive-placement-quiz/epic-adaptive-placement-quiz.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/tickets/story-domain-types-storage-adapter.md
  - src/domain/types.ts
after: ["1.2"]
refined: true
hitl: false
risk: high
---

# Pure adaptive placement engine & Brysbaert range estimator

## Description

Implements the deterministic, framework-free adaptive placement engine in `src/domain/placement.ts` (`AD-7`), exporting the core estimator contract consumed by Story 2 and unit-testable in plain Node without `placement-probes.json` or React/Dexie dependencies.

**Key outcomes:**
- **Adaptive 1PL IRT / Elo estimator:** Stratifies probes across frequency tiers, selects highest-information unseen probes around latent ability (`theta`), models `Know / Unsure / Don't know` deterministically, and stops at high confidence or 40 items (`OKR-1`, ≤ 5 min target).
- **Over-skip inflation defense:** Schedules deterministic 4-option multiple-choice definition sanity checks (`placement_spot_check`) on claimed-known frontier words and penalizes ability and frontier confidence when failed.
- **Honest Brysbaert (2016) output & seeding plan:** Emits estimated lemma/percentile ranges, per-tier `PlacementBandConfidence[]`, `startingTierId`, a documented Brysbaert et al. (2016) benchmark note (`INV-3`), and deterministic `known_baseline` `WordProgress` seed drafts while returning typed `{ ok: false, error }` results for invalid probe pools.

## Requirements

- **E03-REQ-01 — Pure framework-free engine boundary:** The `src/domain/placement.ts` module shall export the deterministic 1PL IRT / Elo-style placement engine importing only sibling `src/domain/` modules with zero imports from `react`, `dexie`, or browser DOM globals (`AD-7`, `INV-1`).
- **E03-REQ-02 — Stratified probe initialization:** WHEN a placement run initializes from a valid probe pool spanning frequency tiers, the placement engine shall stratify probes by tier, choose an opening probe near the mid-band prior, and avoid repeating probes within the run.
- **E03-REQ-03 — Adaptive next-probe selection:** WHEN the learner submits an answer, the placement engine shall update latent ability (`theta`), standard error, and Elo-style item fit deterministically and select the unseen probe with highest information nearest the current estimate.
- **E03-REQ-04 — Tri-state response modeling:** WHEN the learner submits a self-report answer (`Know`, `Unsure`, or `Don't know`), the placement engine shall apply deterministic ordered weights (`Know` > `Unsure` > `Don't know`) mapped to `placement_know`, `placement_unsure`, and `placement_dont_know` event kinds.
- **E03-REQ-05 — Claimed-known sanity checks:** WHEN the learner claims `Know` on frontier-band probes at the configured sanity-check cadence, the placement engine shall schedule a 4-option multiple-choice definition sanity check (`placement_spot_check`) using deterministic distractors from other pool probes.
- **E03-REQ-06 — Over-skip inflation adjustment:** IF the learner fails a multiple-choice sanity check on a claimed-known probe, THEN the placement engine shall penalize latent ability and frontier band confidence downward and increment the run's over-skip failure metrics.
- **E03-REQ-07 (OKR-1) — Stopping rule:** WHEN ability standard error drops below the high-confidence threshold after the minimum probe floor and pending sanity checks complete, OR when answered items reach the hard cap of 40 items, the placement engine shall mark the run ready to finalize (`OKR-1`).
- **E03-REQ-08 — Honest lemma and percentile range output:** WHEN the placement engine finalizes a run, the engine shall compute `estimatedLemmaLow`–`estimatedLemmaHigh`, `estimatedPercentileLow`–`estimatedPercentileHigh`, per-tier `PlacementBandConfidence[]`, `startingTierId`, and a benchmark note citing Brysbaert et al. (2016) assumptions (`INV-3`), never emitting a single exact population percentile.
- **E03-REQ-09 — Deterministic baseline seeding plan:** WHEN the placement engine finalizes a run, the engine shall emit `known_baseline` `WordProgress` seed drafts strictly for verified probes and tiers below the confidence-adjusted starting frontier while excluding probes failed in sanity checks.
- **E03-REQ-10 — Insufficient probe pool safety:** IF the probe pool is empty, contains entries missing definitions, or has fewer distinct probes than required for adaptive selection and 4-option distractors, THEN the placement engine shall return a typed `{ ok: false, error }` result instead of throwing or emitting `NaN`.

## Invariants & Boundaries

- Binding invariants: `INV-1` (pure domain logic; zero `localStorage`/IndexedDB imports), `INV-3` (honest estimated lemma/percentile ranges tied to Brysbaert et al., 2016 assumptions, never exact population percentiles).
- Must not change: `src/domain/types.ts`, `src/storage/`, `src/shared/`, `src/App.tsx`, or existing boundary test rules (`src/storage/boundaries.test.ts`).
- Out of scope: Loading `placement-probes.json` over HTTP (`E02` Story `2.3`), React `#/place` UI and `StorageAdapter` writes (Story `2`), and resume/retake/fallback UI (Story `3`).

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E03-REQ-01 | Run `src/storage/boundaries.test.ts` AST scanner across `src/domain/placement.ts` | Zero imports from `react`, `dexie`, DOM globals, or outside `src/domain/` | Vitest (Node env) |
| E03-REQ-02 | Initialize engine with synthetic 12-tier / 300-probe pool twice | Identical opening mid-band probe; zero repeated `lexemeId` values across full run | Vitest unit test |
| E03-REQ-03 | Replay novice, mid-range, and advanced synthetic learner curves | Converges monotonically to ordered `theta` estimates (novice < mid < advanced) with shrinking SE | Vitest unit test |
| E03-REQ-04 | Submit `Know` vs. `Unsure` vs. `Don't know` from identical state | Resulting `theta` strictly ordered (`Know` > `Unsure` > `Don't know`); event kinds match canonical enum | Vitest unit test |
| E03-REQ-05 | Claim `Know` across consecutive frontier probes | Schedules `placement_spot_check` with exactly 4 unique choices (1 correct + 3 deterministic distractors) | Vitest unit test |
| E03-REQ-06 | Identical claimed-known curve: pass vs. fail sanity checks | Failing sanity checks lowers final `theta`, frontier confidence, `startingTierId`, and records over-skip count/ratio | Vitest unit test |
| E03-REQ-07 | Consistent learner vs. alternating erratic learner | Consistent learner stops once SE < threshold after min floor & pending spot checks; erratic learner stops at 40 items | Vitest unit test |
| E03-REQ-08 | Finalize completed run across tiers | `low < high` for lemma and percentile ranges, ordered `bandConfidences`, valid `startingTierId`, non-empty Brysbaert et al. (2016) note, zero `NaN` | Vitest unit test |
| E03-REQ-09 | Finalize run where one claimed-known probe failed spot check | Failed probe excluded from `known_baseline` seed drafts; only verified below-frontier probes/tiers seeded | Vitest unit test |
| E03-REQ-10 | Empty pool, blank definition, and < 4 distinct probes | Returns `{ ok: false, error }` with descriptive code/message; zero thrown exceptions or `NaN` | Negative Vitest tests |

Verify: Run `npm run typecheck && npm test` (Node 24, Vitest) and confirm all `src/domain/placement.test.ts` synthetic learner-curve tests (including over-skip inflation defense and deterministic replay) plus `src/storage/boundaries.test.ts` pass cleanly.

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-adaptive-placement-quiz/epic-adaptive-placement-quiz.md`, section Requirements
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-5`, `AD-7`, Consistency conventions, Contract index
- dependency — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/tickets/story-domain-types-storage-adapter.md`, section Requirements (`E01-REQ-10` `DomainTypes`)

## Notes

- High-risk check (beyond criteria): Verify synthetic **all-`Know` liar/over-skipper** curve (claims `Know` on every probe, answers sanity checks randomly/incorrectly) against honest advanced learner — over-skipper's final estimated lemma range must drop sharply below the honest advanced learner and flag high over-skip failure ratio (`≥ 0.30` counter-metric threshold).
- Assumption: Export a pure `PlacementProbe` interface and `PlacementConfig` constants directly from `src/domain/placement.ts` (avoiding edits to `src/domain/types.ts`). Also export a pure replay helper (e.g., `replayPlacementEvents(...)`) so Story `3` can reconstruct `in_progress` engine state deterministically from persisted `ReviewEvent` rows.
- Assumption: Default calibration constants (prior midpoint, Elo/IRT learning rate, `minItems`, `maxItems = 40`, SE stop threshold, sanity-check cadence ~1 per 3–4 claimed-known frontier probes, and Brysbaert et al. 2016 range/percentile lookup curve) are documented in one config object for week-1 recalibration (`OQ-4`).
- Note: Cross-epic dependency `1.2` (`src/domain/types.ts`) is required; no dependency on `E02` Story `2.2`/`2.3` exists for this pure domain module.
