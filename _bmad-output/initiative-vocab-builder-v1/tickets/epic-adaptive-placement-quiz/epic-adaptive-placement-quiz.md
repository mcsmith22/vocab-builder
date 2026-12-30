---
type: epic
title: "Adaptive Placement Quiz"
parent: initiative-vocab-builder-v1
covers: [CAP-3]
okrs: [OKR-1]
invariants: [INV-1, INV-2, INV-3, INV-5]
sources:
  - _bmad-output/initiative-vocab-builder-v1/initiative-vocab-builder-v1.md
  - _bmad-output/initiative-vocab-builder-v1/prd-vocab-builder-v1/prd-vocab-builder-v1.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
companions:
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
after: []
refined: true
risk: medium
---

# E03: Adaptive Placement Quiz

## Description

Implements a short, keyboard-first adaptive baseline placement quiz (`#/place`) that probes stratified frequency bands from `E02` (`placement-probes.json`), applies a deterministic 1PL IRT / Elo-style estimator (`src/domain/placement.ts`, `AD-7`) with `Know / Unsure / Don't know` plus brief multiple-choice sanity checks against over-skip inflation, outputs an honest estimated lemma range and band confidence curve tied to Brysbaert et al. (2016) benchmark assumptions (`INV-3`), and seeds `known_baseline` versus the starting frontier in `E01` IndexedDB storage (`AD-2`, `AD-5`, `INV-1`). `S1` depends only on `E01` Story `1.2` (`src/domain/types.ts`); `S2` wires the `#/place` flow to `1.1`, `1.2`, and `2.3` (`LexiconLoader`).

## Outcome

On first run, the learner finishes baseline placement in ≤ 5 minutes using keyboard only (`INV-5`, `OKR-1`), receives an honest estimated vocabulary range and band confidence curve (`INV-3`), and immediately begins study bursts at their true frontier rather than known basics — with safe resume/restart, non-destructive retake, and graceful fallback when probes are unavailable.

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Stories |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-1 | Placement calibration — time and accuracy of initial baseline placement across frequency bands | None (new app) | Completes in ≤ 8 min; post-placement first 20 taught words contain ≥ 60% genuinely unfamiliar words | Completes in ≤ 5 min; first 20 taught words contain ≥ 75% unfamiliar words | Completes in ≤ 3 min; repeat calibration estimate stays within ±10% | Placement timer log (`PlacementRun.durationMs`) + "already know" skip rate in first 20 `ReviewEvent` records (`kind === 'skip_known'`, `AD-5`) + repeat-calibration midpoint delta; read after week 1 | S1, S2, S3 |

Counter-metric watched: **Over-skip inflation** (keeps `OKR-1` and downstream active-recall retention honest — flags if learner marks words "known" then fails ≥ 30% on later spot checks).

## Invariants

- **INV-1 — Local-first persistence:** The application shall store all learner profile data, word states, and review logs in IndexedDB through a replaceable storage interface, never in `localStorage`.
- **INV-2 — Static Pages compatibility:** The build output shall run from static files under `/vocab-builder/` with zero runtime backend server or secret keys embedded in client bundles.
- **INV-3 — Honest vocabulary estimates:** The learner profile shall present lemma counts and percentile bands as estimated ranges tied to documented benchmark assumptions, never as exact population percentiles.
- **INV-5 — Full keyboard operability:** The placement quiz and study burst screens shall allow starting, answering, grading, advancing, and exiting using keyboard inputs only.

## Requirements

Derived from [initiative-vocab-builder-v1.md](../../initiative-vocab-builder-v1.md), [prd-vocab-builder-v1.md](../../prd-vocab-builder-v1/prd-vocab-builder-v1.md), and [arch-spine-vocab-builder-v1.md](../../arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md) (`AD-2`, `AD-5`, `AD-7`, `AD-8`).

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
- **E03-REQ-11 — `#/place` lazy probe loading:** WHEN the learner opens `#/place`, the placement feature wired into `App.tsx` shall fetch `placement-probes.json` (and manifest tier metadata when available) through `LexiconLoader` relative to `/vocab-builder/` without downloading all tier shards (`INV-2`, `AD-3`).
- **E03-REQ-12 — Keyboard-only quiz controls:** The placement screen shall allow starting placement, answering self-report probes (`1` Know, `2` Unsure, `3` Don't know), answering multiple-choice sanity checks (`1`–`4`), advancing (`Enter` / `Space`), and triggering exit (`Esc`) using keyboard inputs only via `useKeyBindings` (`INV-5`, `AD-8`).
- **E03-REQ-13 — Multiple-choice sanity-check UI:** WHEN the placement engine schedules a `placement_spot_check` item, the placement UI shall present the target word with four deterministic definition options, show brief inline correctness feedback after selection, and advance by keyboard without revealing upcoming items.
- **E03-REQ-14 — Append-only `ReviewEvent` persistence:** WHEN the learner submits any self-report response or sanity-check answer, the placement flow shall append an immutable `ReviewEvent` (`placement_know`, `placement_unsure`, `placement_dont_know`, or `placement_spot_check`) carrying `placementRunId`, `lexemeId`, `responseMs`, and `correct` (for sanity checks) via `StorageAdapter` (`INV-1`, `AD-2`, `AD-5`).
- **E03-REQ-15 (OKR-1) — Completed run and baseline seeding persistence:** WHEN placement finishes, the placement flow shall persist the completed `PlacementRun` (`durationMs`, `itemCount`, estimated ranges, `startingTierId`, `bandConfidences`, `lexiconVersion`) and bulk-save eligible `known_baseline` `WordProgress` rows via `StorageAdapter` without referencing `localStorage` (`INV-1`, `AD-2`, `OKR-1`).
- **E03-REQ-16 — Honest results view and handoff:** WHEN placement finishes, the placement results view shall display the estimated lemma range, estimated percentile range, per-tier confidence curve, Brysbaert et al. (2016) benchmark note (`INV-3`), completion duration (`OKR-1`), over-skip sanity-check summary, and keyboard-accessible links to `#/study` and `#/profile`.
- **E03-REQ-17 — Storage write error surfacing:** IF saving a `PlacementRun`, `ReviewEvent`, or `WordProgress` batch returns `{ ok: false, error }` from `StorageAdapter`, THEN the placement UI shall show an actionable inline error message and retain current in-memory run state for retry.
- **E03-REQ-18 — Incremental in-progress checkpointing:** WHEN the learner answers a probe during an active run, the placement flow shall persist the updated `in_progress` `PlacementRun` snapshot via `StorageAdapter`.
- **E03-REQ-19 — Reload resume prompt:** WHEN the learner opens `#/place` with an existing `in_progress` `PlacementRun`, the placement UI shall offer keyboard-accessible `Resume` and `Start Over` actions restoring answered state from persisted `ReviewEvent` rows.
- **E03-REQ-20 — Explicit abandon and clean restart:** WHEN the learner chooses `Start Over` on an `in_progress` run, the placement flow shall mark the prior `PlacementRun` as `abandoned`, preserve its append-only `ReviewEvent` rows, and start a fresh `PlacementRun` with a new UUID.
- **E03-REQ-21 (OKR-1) — Non-destructive retake and calibration delta:** WHEN the learner completes a retake placement run after an earlier completed run, the placement flow shall preserve prior `PlacementRun` and `ReviewEvent` records, leave non-baseline `WordProgress` stages (`introducing`, `recognition`, `recall`, `mastered`, `struggled`) untouched, and display the midpoint percentage delta against the prior completed run (`OKR-1`).
- **E03-REQ-22 — Missing or invalid probes fallback:** IF `placement-probes.json` is missing (HTTP 404), fails to fetch, or fails Zod/engine validation, THEN the `#/place` screen shall render a clear fallback message with keyboard-accessible `Retry`, `Go to Study`, and `Back to Home` controls without writing an empty `PlacementRun`.
- **E03-REQ-23 — Mid-run exit guard and focus management:** WHEN the learner presses `Esc` during an active placement run, the placement UI shall present a keyboard-accessible confirm/cancel exit prompt before abandoning or navigating away, while managing focus predictably across screen transitions (`INV-5`).

## Story Coverage Matrix

| Story | Chunky Vertical Slice | Requirements Covered | Binding Invariants | OKRs Moved |
| --- | --- | --- | --- | --- |
| **S1** (`id = 1`) | Pure adaptive placement engine, sanity checks & Brysbaert range estimator (`src/domain/placement.ts`) | `E03-REQ-01`–`E03-REQ-10` | `INV-1`, `INV-3` | `OKR-1` |
| **S2** (`id = 2`) | Keyboard-first `#/place` quiz flow, IndexedDB persistence & honest results (`src/features/placement/`) | `E03-REQ-11`–`E03-REQ-17` | `INV-1`, `INV-2`, `INV-3`, `INV-5` | `OKR-1` |
| **S3** (`id = 3`) | Resume/restart lifecycle, non-destructive retake & missing-probes fallback (`src/features/placement/`) | `E03-REQ-18`–`E03-REQ-23` | `INV-1`, `INV-2`, `INV-5` | `OKR-1` |

## Done when

- Pure engine unit tests (`src/domain/placement.ts`) pass in plain Node Vitest across synthetic learner curves (novice, mid-range, advanced, random guesser, and over-skipper), proving deterministic convergence, stopping rule (high confidence or 40 items), over-skip penalty, valid Brysbaert et al. (2016) estimated ranges (`INV-3`), zero DOM/React/Dexie leakage, and clean `{ ok: false, error }` handling on bad probe pools.
- Owner completes the `#/place` placement quiz from start to finish in ≤ 8 min (target ≤ 5 min) using keyboard inputs only (`INV-5`, `OKR-1`), including at least one multiple-choice sanity check when claiming `Know` on frontier words.
- Results display an estimated lemma range, estimated percentile range, per-tier band confidence curve, Brysbaert et al. (2016) benchmark assumptions note, completion duration, and over-skip summary — never an exact population percentile (`INV-3`).
- `PlacementRun`, append-only `ReviewEvent` rows, and eligible `known_baseline` `WordProgress` rows persist in IndexedDB via `StorageAdapter` (`INV-1`, `AD-2`, `AD-5`) and hand off cleanly to `#/study` (`E04`) and `#/profile` (`E05`).
- Reloading mid-run offers `Resume` / `Start Over` without losing logged `ReviewEvent` rows; retaking placement preserves history and non-baseline study stages while surfacing the repeat-calibration midpoint delta (`OKR-1`); missing/invalid `placement-probes.json` renders a clear fallback with `Retry` and Home/Study links.
- First 20 post-placement taught words meet ≥ 60% unfamiliarity (target ≥ 75%) measured via placement timer log and `skip_known` rate after week 1 (`OKR-1`, read alongside `E04`/`E05`).

## Boundaries

- Prerequisite (in initiative `tickets/tickets.toml`): `E01` (`StorageAdapter` over IndexedDB, `useKeyBindings`, hash routing) and `E02` (`LexiconManifest`, `LexiconLoader`, and `placement-probes.json`).
- Non-goal: Modifying `src/domain/types.ts`, `src/storage/`, `src/lexicon/`, or Python lexicon ETL scripts (`E01` / `E02` own those contracts).
- Non-goal: Ongoing spaced-repetition study bursts (`E04`), full learner profile dashboard and word bank (`E05`), or visual design-system styling (`ux-system` deferred).
- Non-goal: Embedding runtime LLM/RAG calls, external analytics, or `localStorage` state (`INV-1`, `INV-2`).

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/initiative-vocab-builder-v1.md`, sections Capabilities, Invariants, Shared Nouns and Seams, Architecture Spine Alignment, Epic Map
- prd — `_bmad-output/initiative-vocab-builder-v1/prd-vocab-builder-v1/prd-vocab-builder-v1.md`, section Epic map (`E03`) and Journeys (`UJ-1`)
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-2`, `AD-3`, `AD-5`, `AD-7`, `AD-8`, Consistency conventions, Contract index, Capability map

## Notes

- Saved from PRD: Consider an anti-over-skip sanity check or optional "unsure" choice so guessing/confidence is modeled cleanly (satisfied via `Unsure` + `placement_spot_check` in `E03-REQ-04`–`E03-REQ-06`).
- Decision: 2026-12-30 — `OQ-2` (placement portion) settled by Architecture Spine `AD-7`: deterministic 1PL IRT / Elo adaptive placement sampling ~300 bundled `placement-probes.json` probes (`Know / Unsure / Don't know` plus brief multiple-choice sanity checks) outputting estimated lemma ranges tied to Brysbaert et al. (2016).
- Decision: 2026-12-30 — Refined `E03` with personal-use stakes (`risk: medium` overall; `S1` `high` due to calibration/over-skip impact on `OKR-1`, `S2`/`S3` `medium`) and sliced into three ordered vertical stories (`S1` → `S2` → `S3`). `S1` pins only `after = ["1.2"]` so the pure placement engine can proceed before `E02` finishes `placement-probes.json`; `S2` pins `after = [1, "1.1", "1.2", "2.3"]`; `S3` pins `after = [2]`.
- Assumption: No `ux-epic` or `ux-system` exists yet; `S2` and `S3` use clean, accessible, minimal functional UI controls consistent with `E01`'s `AppShell` until Sally runs `ux-system` / `ux-epic`.
- Assumption: `src/domain/types.ts` does not define a `PlacementProbe` interface; `S1` defines and exports its own pure `PlacementProbe` contract inside `src/domain/placement.ts` aligned with `E02`'s `placement-probes.json` fields, and `S2` maps `LexiconLoader.loadPlacementProbes()` output cleanly at the boundary without modifying `src/domain/types.ts`.
- Assumption: Initial calibration parameters (starting mid-band prior, Elo/IRT step size, SE stopping threshold, minimum 12–15 probes before early stop, 40-item hard cap, sanity-check cadence ~1 per 3–4 claimed-known frontier words) are deterministic constants exported from `src/domain/placement.ts` for easy week-1 recalibration (`OQ-4`).
- Note: Cross-epic leaf dependencies (`1.1`, `1.2`, `2.3`) match the whole-epic prerequisites already declared in `initiative-vocab-builder-v1/tickets/tickets.toml`; `epic-adaptive-placement-quiz.md` keeps `after: []` matching `E02` conventions until initiative-level reconciliation.
