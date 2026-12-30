---
id: 1
type: story
title: "Pure deterministic ProfileSnapshot aggregator"
parent: epic-learner-profile-word-bank
covers: [E05-REQ-01, E05-REQ-02, E05-REQ-03, E05-REQ-04, E05-REQ-05, E05-REQ-06, E05-REQ-07, E05-REQ-08, E05-REQ-09, E05-REQ-10]
okrs: [OKR-3, OKR-5]
invariants: [INV-1, INV-3]
context:
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-learner-profile-word-bank/epic-learner-profile-word-bank.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
  - src/domain/types.ts
  - src/domain/date.ts
after: ["1.2"]
refined: true
hitl: false
risk: high
---

# Pure deterministic ProfileSnapshot aggregator

## Description

Implements `src/domain/profile.ts` (re-exported from `src/domain/index.ts`) as the single pure, deterministic aggregation engine computing `ProfileSnapshot` directly from raw IndexedDB records and optional lexicon metadata (`AD-5`), never as a second mutable store.

**Key outcomes:**
- **Honest estimates & tier progress:** Surfaces estimated lemma/percentile ranges tied to Brysbaert et al. (2016) benchmark notes (`INV-3`) plus per-tier counts across `known_baseline`, `learning`, `mastered`, `struggled`, and derived `unseen`.
- **Retention & lexical lenses:** Computes interval retention buckets (`>= 7d`, `>= 14d`, `>= 30d`, `OKR-3`), weakest-first frequency bands, domain/register accuracy, and weak Greek/Latin roots/affixes (`AD-8`) with transparent uncategorized rollups.
- **Counter-metrics & habit telemetry:** Computes over-skip inflation spot-check failure rate (`>= 30%` alert), overdue review backlog count (`> 100` alert), `skipKnownRatioFirst20`, `medianBurstDurationMs`, and distinct local active days (`OKR-5`) reusing `getDistinctLocalActiveDays` (`src/domain/date.ts`).

## Requirements

- **E05-REQ-01 — Pure domain boundary:** The `src/domain/profile.ts` module shall compute `ProfileSnapshot` as pure TypeScript with zero imports from React, Dexie, or browser DOM globals and zero writes to IndexedDB or `localStorage`.
- **E05-REQ-02 — Deterministic recomputation:** WHEN `computeProfileSnapshot` receives `WordProgress`, append-only `ReviewEvent`, `PlacementRun`, `StudySession`, optional lexicon tier/lexeme metadata, and explicit `nowIso`/`timezoneOffsetMinutes` parameters, the aggregator shall return identical outputs for identical inputs without mutating caller inputs or storing a second mutable summary table.
- **E05-REQ-03 — Honest lemma and percentile range (`INV-3`):** WHEN at least one completed `PlacementRun` exists, the aggregator shall output its estimated lemma range, estimated percentile range, and a non-empty `benchmarkNote` citing Brysbaert et al. (2016) benchmark assumptions; IF no completed `PlacementRun` exists, THEN it shall return zeroed estimate ranges with an unplaced benchmark note explaining that no baseline placement has run.
- **E05-REQ-04 — Tier completion bars data:** WHEN lexicon tier metadata and `WordProgress` rows are supplied, the aggregator shall output a `TierProgressSummary` per tier containing `totalWords`, `knownBaselineCount`, `learningCount` (`introducing`, `recognition`, `recall`), `masteredCount`, `struggledCount`, and derived `unseenCount` clamped at `>= 0`.
- **E05-REQ-05 (OKR-3) — Retention accuracy by interval:** WHEN graded `ReviewEvent` rows carry numeric `intervalDays` and boolean `correct`, the aggregator shall compute `retentionByInterval` buckets for `>= 7`, `>= 14`, and `>= 30` days (`attempts`, `correct`, `accuracy`), returning zeros (never `NaN`) when a bucket has zero attempts.
- **E05-REQ-06 — Weak frequency bands:** WHEN graded `ReviewEvent` rows resolve to a tier via `Lexeme` metadata (falling back to `WordProgress.tierId`), the aggregator shall compute `weakBands` ordered weakest-first (ascending `accuracy`, tie-broken by descending `attempts` then `tierId`), excluding zero-attempt bands from weakness ranking.
- **E05-REQ-07 — Domain, register & root/affix accuracy (`AD-8`):** WHEN graded `ReviewEvent` rows resolve to `Lexeme` entries carrying `domains`, `registers`, or `roots`, the aggregator shall compute `domainAccuracy`, `registerAccuracy`, and `rootAccuracy` ordered weakest-first; unmatched words lacking tags (`roots: []`, `domains: []`, `registers: []`) or missing lexicon metadata shall roll up transparently into explicit uncategorized counts outside root-specific weakness bars rather than being guessed or silently dropped.
- **E05-REQ-08 — Over-skip inflation counter-metric:** WHEN a lexeme has a prior `placement_know` or `skip_known` event followed chronologically by a graded `placement_spot_check`, `recall`, or `srs_review` event, the aggregator shall compute the post-skip spot-check failure rate and set an over-skip alert flag whenever `attempts > 0` and failure rate is `>= 0.30`.
- **E05-REQ-09 — Overdue review backlog counter-metric:** WHEN `WordProgress` records carry valid `srs.due` timestamps at or before `nowIso` with `stage` other than `unseen` or `known_baseline`, the aggregator shall count `dueReviewCount` and set an overdue backlog alert flag whenever `dueReviewCount > 100`.
- **E05-REQ-10 (OKR-5) — Active days and burst telemetry:** WHEN `StudySession` and post-placement `ReviewEvent` records are supplied, the aggregator shall delegate distinct local calendar-day (`YYYY-MM-DD`) calculation to `getDistinctLocalActiveDays` (`src/domain/date.ts`), populate `completedBurstsCount`, `distinctActiveDays`, `activeDayDates`, `medianBurstDurationMs` (when completed bursts record `durationMs`), and `skipKnownRatioFirst20` (ratio of `skip_known` across the first 20 distinct post-placement introduced lexemes, when available).

## Invariants & Boundaries

- Binding invariants: `INV-1` (zero `localStorage`/IndexedDB coupling in domain code), `INV-3` (estimated ranges with documented Brysbaert et al., 2016 benchmark assumptions, never exact percentiles).
- Must not change: Existing required properties of `ProfileSnapshot` in `src/domain/types.ts` or AST rules in `src/storage/boundaries.test.ts`; any new fields for `unseenCount`, uncategorized counts, or alert flags must be additive optional fields or returned alongside `snapshot` in a companion result type.
- Out of scope: React dashboard UI (`S2`), word bank mutations (`S3`), placement algorithm (`E03`), or SRS scheduler (`E04`).

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E05-REQ-01 | Run AST boundary suite over `src/domain/profile.ts` | Zero React/Dexie/DOM/`localStorage` imports or globals | `src/storage/boundaries.test.ts` |
| E05-REQ-02 | Call `computeProfileSnapshot` twice with identical inputs and fixed `nowIso`; compare deep copies | Deep-equal results; input arrays/objects unmutated | Vitest unit test |
| E05-REQ-03 | (a) Empty input (no `PlacementRun`); (b) completed `PlacementRun` with estimate ranges | (a) Zeroed ranges + unplaced benchmark note; (b) exact range + Brysbaert et al. (2016) note | Vitest unit test |
| E05-REQ-04 | Tier with `wordCount: 5000` and tracked words across all stages (plus >5000 overflow fixture) | Exact counts per stage; `unseenCount` clamped at `>= 0` | Vitest unit test |
| E05-REQ-05 | Mix of graded events at `intervalDays` `3`, `7`, `14`, `35` and an empty dataset | Accurate cumulative buckets (`>= 7`, `>= 14`, `>= 30`); `0` accuracy (never `NaN`) when empty | Vitest unit test |
| E05-REQ-06 | Multiple tiers with distinct accuracies, equal tie, and one zero-attempt tier | Sorted ascending by accuracy, tie-broken by descending attempts then `tierId`; zero-attempt omitted | Vitest unit test |
| E05-REQ-07 | Lexemes with domains/registers/roots, lexemes with `[]`, and unknown `lexemeId` | Ranked breakdowns exclude untagged/unknown words; explicit uncategorized counts reconcile totals | Vitest unit test |
| E05-REQ-08 | `placement_know`/`skip_known` followed by later spot-check/recall/SRS misses at 29% vs. 30% | `overSkipAlert` is `false` at 29% and `true` at 30% | Vitest unit test |
| E05-REQ-09 | 100 vs. 101 due scheduled words (excluding `unseen`/`known_baseline` and future `due`) | `dueReviewCount` accurate; `overdueBacklogAlert` is `false` at 100 and `true` at 101 | Vitest unit test |
| E05-REQ-10 | Completed/abandoned sessions spanning UTC midnight with explicit `timezoneOffsetMinutes` + 25 post-placement words | Local `YYYY-MM-DD` dates deduplicated via `getDistinctLocalActiveDays`; median duration & first-20 skip ratio exact | Vitest unit test |

Verify: Run `npx vitest run src/domain/profile.test.ts src/storage/boundaries.test.ts` on Node 24 and confirm every reconciliation, edge-case, and boundary check passes.

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-learner-profile-word-bank/epic-learner-profile-word-bank.md`, section Requirements
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-3`, `AD-5`, `AD-8`, Contract index
- contract — `src/domain/types.ts`
- context — `src/domain/date.ts`

## Notes

- High-risk check (beyond criteria): Verify a full synthetic reconciliation test comparing manually tallied counts over mixed placement, skip, recognition, recall, SRS, and manual-reset events against every output field on `ProfileSnapshot` (including confirming manual resets do not corrupt prior `ReviewEvent` retention accuracy).
- Assumption: Expose `unseenCount`, uncategorized rollup counts (`domains`, `registers`, `roots`), and counter-metric diagnostics (`overSkipSpotCheck`, `overdueBacklogAlert`) as additive optional properties on `ProfileSnapshot` or a companion `ProfileDiagnostics` wrapper so existing `E01` consumers remain 100% compatible.
