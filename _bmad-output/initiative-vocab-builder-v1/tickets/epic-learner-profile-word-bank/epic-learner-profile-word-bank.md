---
type: epic
title: "Learner Profile & Word Bank"
parent: initiative-vocab-builder-v1
covers: [CAP-5]
okrs: [OKR-3, OKR-5]
invariants: [INV-1, INV-2, INV-3, INV-5]
sources:
  - _bmad-output/initiative-vocab-builder-v1/initiative-vocab-builder-v1.md
  - _bmad-output/initiative-vocab-builder-v1/prd-vocab-builder-v1/prd-vocab-builder-v1.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
companions:
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
after: []
refined: true
risk: high
---

# E05: Learner Profile & Word Bank

## Description

Builds the learner profile dashboard (`#/profile`) and inspectable word bank (`#/bank`) powered by a pure, deterministic `ProfileSnapshot` aggregator (`src/domain/profile.ts`) over `E01` IndexedDB records, `E02` tier/domain/register/root metadata, `E03` `PlacementRun` data, and `E04` `WordProgress`/`ReviewEvent`/`StudySession` logs. Preserves Story `1.3`'s `<BackupPanel>` on `#/profile`, uses zero-bloat SVG/HTML bars, surfaces honest estimated ranges and counter-metric alerts, and logs append-only manual `ReviewEvent` mutations on word bank resets/flags.

## Outcome

The learner inspects real mastery progress and concrete gaps across all four profile lenses, reconciles every metric deterministically against raw study history, sees honest counter-metric alerts, and corrects misclassified words immediately with changes reflected in both the profile and study queue.

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Stories |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-3 | Active-recall retention — 14-day review accuracy on graduated words promoted past recognition | None (new app) | ≥ 70% correct on due reviews ≥ 7 days after graduation | ≥ 82% correct on due reviews ≥ 14 days after graduation | ≥ 90% correct on due reviews ≥ 30 days after graduation | Local `ReviewEvent` aggregation grouped by `intervalDays` (`>= 7`, `>= 14`, `>= 30`; `AD-5`); read at day 14 and day 30 | S1, S2 |
| OKR-5 | Habit stickiness — days with ≥ 1 completed burst in the first 14 days of personal use | 0 | ≥ 7 of 14 days | ≥ 10 of 14 days | ≥ 12 of 14 days with zero lost progress across browser restarts | Distinct local calendar days with ≥ 1 completed burst in `StudySession`; read at day 14 | S1, S2, S3 |

Counter-metrics surfaced: **Over-skip inflation** (≥ 30% fail on later spot checks) and **Review-queue burnout** (> 100 overdue reviews).

## Invariants

- **INV-1 — Local-first persistence:** The application shall store all learner profile data, word states, and review logs in IndexedDB through a replaceable storage interface, never in `localStorage`.
- **INV-2 — Static Pages compatibility:** The build output shall run from static files under `/vocab-builder/` with zero runtime backend server or secret keys embedded in client bundles.
- **INV-3 — Honest vocabulary estimates:** The learner profile shall present lemma counts and percentile bands as estimated ranges tied to documented benchmark assumptions, never as exact population percentiles.
- **INV-5 — Full keyboard operability:** The placement quiz and study burst screens shall allow starting, answering, grading, advancing, and exiting using keyboard inputs only. (Applied consistently to `#/profile` and `#/bank` inspection, filtering, refresh, and mutation controls via `useKeyBindings`.)

## Requirements

Derived from [initiative-vocab-builder-v1.md](../../initiative-vocab-builder-v1.md), [prd-vocab-builder-v1.md](../../prd-vocab-builder-v1/prd-vocab-builder-v1.md), and [arch-spine-vocab-builder-v1.md](../../arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md) (`AD-2`, `AD-3`, `AD-5`, `AD-8`).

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
- **E05-REQ-11 — Live `#/profile` dashboard preserving `<BackupPanel>`:** WHEN a learner navigates to `#/profile` (`d` shortcut), the app shell shall render the live `ProfileView` dashboard powered by `StorageAdapter`, `LexiconLoader`, and `computeProfileSnapshot` while preserving Story `1.3`'s `<BackupPanel>` export/import controls intact below the dashboard.
- **E05-REQ-12 — Honest estimate banner (`INV-3`):** WHEN `ProfileView` renders, it shall display the estimated lemma range, estimated percentile range, and visible Brysbaert et al. (2016) benchmark note (never as exact population percentiles); IF no completed `PlacementRun` exists, THEN it shall render an unplaced state linking directly to `#/place`.
- **E05-REQ-13 — Zero-bloat tier completion bars UI:** WHEN `ProfileView` renders tier progress summaries, it shall render accessible horizontal SVG/HTML stacked bars (adding zero external chart library dependencies) showing `known_baseline`, `learning`, `mastered`, `struggled`, and `unseen` counts per tier.
- **E05-REQ-14 (OKR-3) — Retention & weak frequency bands UI:** WHEN `ProfileView` renders accuracy lenses, it shall display `>= 7d`, `>= 14d`, and `>= 30d` retention buckets (`correct / attempts`, percentage, and empty-state text at zero attempts) alongside weak frequency bands ordered weakest-first.
- **E05-REQ-15 — Domain, register & root/affix lenses UI (`AD-8`):** WHEN `ProfileView` renders lexical breakdowns, it shall display domain accuracy, register accuracy, and weak Greek/Latin root/affix accuracy bars alongside explicit uncategorized rollup counts for unmatched words.
- **E05-REQ-16 (OKR-5) — Diagnostics & counter-metric alerts UI:** WHEN `ProfileView` renders study health, it shall display `distinctActiveDays`, `completedBurstsCount`, `dueReviewCount`, `medianBurstDurationMs` (when present), and `skipKnownRatioFirst20` (when present), surfacing prominent inline alerts when over-skip failure rate is `>= 30%` or overdue reviews exceed `100`.
- **E05-REQ-17 — Immediate refresh & backup reconciliation:** WHEN a learner presses `r` outside a text input (via `useKeyBindings`), clicks Refresh, or finishes a valid backup import in `<BackupPanel>`, `ProfileView` shall immediately recompute its displayed `ProfileSnapshot` from IndexedDB without requiring a manual page reload.
- **E05-REQ-18 — Profile storage & lexicon failure fallback:** IF `StorageAdapter` read calls return `{ ok: false, error }`, THEN `ProfileView` shall render an inline error with retry while keeping `<BackupPanel>` usable; IF `LexiconLoader` fails to load manifest or shards, THEN `ProfileView` shall show a degraded-metadata notice while still rendering IndexedDB-derived counts, retention, active days, and counter-metrics.
- **E05-REQ-19 — `#/bank` stage filters & paginated list:** WHEN a learner navigates to `#/bank` (`b` shortcut), `WordBankView` shall display words filterable across `all`, `known` (`known_baseline` or `flaggedKnown`), `learning` (`introducing`, `recognition`, `recall`), `struggled` (`struggled` or `flaggedStruggled`), `mastered`, and `unseen` (loaded lazily per selected tier shard without eagerly fetching every shard), paginated cleanly (default 50 rows per page).
- **E05-REQ-20 — Search & tier filtering:** WHEN a learner enters text in the `#/bank` search input or selects a tier filter, `WordBankView` shall filter rows case-insensitively by lemma, definition, domain/register tag, or root/affix within loaded metadata and display an empty-state clear-filters action when zero rows match.
- **E05-REQ-21 — Word inspection detail & event history:** WHEN a learner selects or expands a word row, `WordBankView` shall show its definition, example, POS, rank/Zipf, tier, domains, registers, roots, mastery stage, SRS due date (if scheduled), accuracy counts, and append-only `ReviewEvent` history via `StorageAdapter.getReviewEventsByLexeme`.
- **E05-REQ-22 — Manual reset to `unseen` or `introducing` (`AD-5`):** WHEN a learner triggers Reset to `unseen` or Reset to `introducing` on a word, `WordBankView` shall persist the updated `WordProgress` (clearing active `srs` scheduling state and conflicting manual flags) via `StorageAdapter.saveWordProgress` and append an immutable `ReviewEvent` (`kind: 'manual_reset'`, `stageBefore`, `stageAfter`, UTC `occurredAt`) via `StorageAdapter.appendReviewEvent`.
- **E05-REQ-23 — Manual flag known / flag struggled (`AD-5`):** WHEN a learner triggers Flag known or Flag struggled on a word (including an `unseen` word lacking a prior `WordProgress` row), `WordBankView` shall persist the updated `WordProgress` via `StorageAdapter.saveWordProgress` and append an immutable `ReviewEvent` (`kind: 'manual_flag_known'` or `'manual_flag_struggled'`, `stageBefore`, `stageAfter`, UTC `occurredAt`) via `StorageAdapter.appendReviewEvent`.
- **E05-REQ-24 — Immediate queue & profile reconciliation:** WHEN a manual reset or flag succeeds in `#/bank`, the persisted `WordProgress` and append-only `ReviewEvent` shall immediately reflect in `#/bank`, subsequent `#/profile` recomputations, and subsequent `#/study` queues with zero separate summary cache to synchronize.
- **E05-REQ-25 — Word bank keyboard operability (`INV-5`, `AD-8`):** WHEN using `#/bank` by keyboard, pressing `/` outside inputs shall focus search, `Escape` shall clear/blur search or close the expanded detail panel, `ArrowDown`/`ArrowUp` (or `j`/`k` outside inputs) shall move focus across visible rows, and typing inside the search input shall NOT trigger global route shortcuts via `useKeyBindings`.
- **E05-REQ-26 — Word bank mutation & shard failure safety:** IF `saveWordProgress` fails, THEN `WordBankView` shall not append a `ReviewEvent`, shall leave row state unchanged, and shall show an inline error; IF `appendReviewEvent` fails after `saveWordProgress` succeeds, THEN it shall show an explicit inline partial-write alert instructing the learner to retry or inspect backup; IF a shard fails to load, THEN tracked `WordProgress` rows shall still render by `lexemeId` with an inline retry control.

## Story Coverage Matrix

| Story | Chunky Vertical Slice | Requirements Covered | Binding Invariants | OKRs Moved |
| --- | --- | --- | --- | --- |
| **S1** (`id = 1`) | Pure deterministic `ProfileSnapshot` aggregator (`src/domain/profile.ts`) | `E05-REQ-01`–`E05-REQ-10` | `INV-1`, `INV-3` | `OKR-3`, `OKR-5` |
| **S2** (`id = 2`) | Keyboard-friendly `#/profile` dashboard UI (preserving `<BackupPanel>`) | `E05-REQ-11`–`E05-REQ-18` | `INV-1`, `INV-2`, `INV-3`, `INV-5` | `OKR-3`, `OKR-5` |
| **S3** (`id = 3`) | Inspectable, searchable, filterable & resettable `#/bank` word bank | `E05-REQ-19`–`E05-REQ-26` | `INV-1`, `INV-2`, `INV-5` | `OKR-3`, `OKR-5` |

## Done when

- Pure `ProfileSnapshot` aggregator (`src/domain/profile.ts`) passes Vitest unit tests in Node with zero React/Dexie/DOM imports (`src/storage/boundaries.test.ts`), covering honest unplaced/placed ranges (`INV-3`), tier completion (`unseen` included), interval retention buckets (`OKR-3`), weak bands, domain/register/root breakdowns with transparent uncategorized rollups (`AD-8`), over-skip/backlog counter-metrics, and local active days (`OKR-5`).
- `#/profile` displays all four profile lenses front and center with lightweight zero-bloat SVG/HTML bars, preserves Story `1.3`'s `<BackupPanel>`, recomputes immediately after backup import or `r` refresh, and gracefully handles storage/lexicon failures.
- `#/bank` supports keyboard-friendly search, tier filter, stage filtering (`all / known / learning / struggled / mastered / unseen`), lazy detail inspection with `ReviewEvent` history, and manual reset/flag mutations that append immutable `ReviewEvent` records and update both `#/profile` and `#/study` queues immediately.
- Every displayed metric reconciles cleanly with raw `WordProgress`, `ReviewEvent`, `PlacementRun`, and `StudySession` records in IndexedDB (`INV-1`).

## Boundaries

- Prerequisite (in initiative `tickets.toml`): `E01` (`StorageAdapter`, `DomainTypes`, `date.ts`, `<BackupPanel>`), `E02` (tier, domain/register, and root/affix metadata via `LexiconLoader`), `E03` (`PlacementRun`), and `E04` (`WordProgress`, `ReviewEvent`, `StudySession`).
- Non-goal: Core placement algorithm (`E03`), spaced-repetition burst runner (`E04`), heavy charting libraries (e.g., Recharts/Chart.js), social leaderboards, streak guilt notifications, or cloud sync dashboard.

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/initiative-vocab-builder-v1.md`, sections Capabilities, Invariants, Shared Nouns and Seams, Architecture Spine Alignment, Epic Map
- prd — `_bmad-output/initiative-vocab-builder-v1/prd-vocab-builder-v1/prd-vocab-builder-v1.md`, section Epic map (`E05`) and Journeys (`UJ-3`)
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-2`, `AD-3`, `AD-5`, `AD-8`, Capability map, Contract index
- contract — `src/domain/types.ts`, canonical `ProfileSnapshot`, `WordProgress`, `ReviewEvent`, `PlacementRun`, `StudySession`, `Lexeme`, `Tier`
- contract — `src/storage/adapter.ts`, async `StorageAdapter` interface
- contract — `src/lexicon/schema.ts`, `LexemeSchema`, `LexiconManifestSchema`, and wire-to-domain adapters
- contract — `src/lexicon/loader.ts`, `LexiconLoader` lazy shard fetching and in-memory cache
- context — `src/features/profile/BackupPanel.tsx`, existing Story `1.3` backup export/import UI preserved on `#/profile`
- context — `src/domain/date.ts`, existing `getDistinctLocalActiveDays` and `toLocalCalendarDate` helpers (`OKR-5`)
- context — `src/shared/routes.ts`, `#/profile` (`d`) and `#/bank` (`b`) route definitions
- context — `src/shared/useKeyBindings.ts`, centralized keyboard hook with input guard (`AD-8`, `INV-5`)

## Notes

- Saved from PRD: Keep all four requested profile lenses front and center without hiding them behind paywalls or bloated sub-menus.
- Decision: 2026-12-30 — `OQ-5` settled by Architecture Spine `AD-8`: ~250 curated Greek/Latin roots/affixes matched deterministically against Kaikki etymologies; unmatched words remain `roots: []` and roll up cleanly outside root-specific weakness bars.
- Decision: 2026-12-30 — `ProfileSnapshot` is computed deterministically from `WordProgress` + append-only `ReviewEvent` (`AD-5`), never stored as a second mutable source of truth.
- Decision: 2026-12-30 — Refined `E05` directly from finalized Architecture Spine v1.0.0 (`AD-2`, `AD-3`, `AD-5`, `AD-8`) and live contracts (`src/domain/types.ts`, `src/storage/adapter.ts`, `src/lexicon/schema.ts`) with personal-use stakes; sliced into one ordered lane (`S1` → `S2` → `S3`) so `S1` builds pure testable aggregation first, `S2` swaps `#/profile` while preserving `<BackupPanel>`, and `S3` swaps `#/bank` without colliding on `src/App.tsx`.
- Decision: 2026-12-30 — Epic risk raised from `low` to `high` to match highest story risk (`S1` metric/counter-metric source of truth and `S3` mutating `WordProgress` resets/flags + append-only `ReviewEvent` logs).
- Assumption: No `ux-system` or `ux-epic` exists yet; `S2` and `S3` use clean semantic HTML, existing `src/index.css` light/dark theme tokens, and lightweight zero-bloat SVG/HTML bars until Sally designs UX if desired.
- Assumption: Additive optional fields on `ProfileSnapshot` (or a companion `ProfileDiagnostics` return field) expose `unseenCount`, uncategorized counts, and counter-metric alert booleans/rates while keeping all existing `E01` `ProfileSnapshot` properties 100% backward-compatible.
