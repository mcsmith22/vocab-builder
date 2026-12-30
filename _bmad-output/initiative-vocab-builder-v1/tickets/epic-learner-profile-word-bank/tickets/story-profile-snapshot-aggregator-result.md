---
title: "Pure deterministic ProfileSnapshot aggregator"
ticket: story-profile-snapshot-aggregator
parent: "epic-learner-profile-word-bank"
status: built
interactive: false
review: low
baseline_revision: "UNAVAILABLE_IN_SANDBOX"
covers:
  - E05-REQ-01
  - E05-REQ-02
  - E05-REQ-03
  - E05-REQ-04
  - E05-REQ-05
  - E05-REQ-06
  - E05-REQ-07
  - E05-REQ-08
  - E05-REQ-09
  - E05-REQ-10
okrs:
  - OKR-3
  - OKR-5
invariants:
  - INV-1
  - INV-3
---

# Story 5.1 Result — Pure deterministic ProfileSnapshot aggregator

## Summary

Implemented `src/domain/profile.ts` and `src/domain/profile.test.ts` strictly within isolation constraints (zero edits to `src/domain/types.ts`, `src/domain/date.ts`, `src/domain/index.ts`, concurrent domain modules, storage, lexicon, features, or `package.json`).

## Files Created

- `src/domain/profile.ts` — Pure, framework-free deterministic aggregator importing only `./types` and `./date`.
- `src/domain/profile.test.ts` — 13 Node-environment Vitest unit tests reconciling every metric, threshold, boundary, tie-breaker, uncategorized rollup, manual-reset isolation, and order-independence rule.

## Exported API Summary (for Story 5.2 / 5.3)

- Functions:
  - `computeProfileSnapshotWithDiagnostics(input: ComputeProfileSnapshotInput): ProfileSnapshotResult` — returns `{ snapshot, diagnostics }` where `snapshot` strictly matches canonical `ProfileSnapshot` in `src/domain/types.ts` and `diagnostics` provides additive fields (`tiers` with `unseenCount`, `uncategorizedCounts`, `overSkipSpotCheck`, `overdueBacklogAlert`, `hasCompletedPlacement`, optional `latestPlacementRunId`).
  - `computeProfileSnapshot(input: ComputeProfileSnapshotInput): ProfileSnapshot` — convenience wrapper returning only `ProfileSnapshot`.
- Constants:
  - `RETENTION_INTERVAL_THRESHOLDS = [7, 14, 30] as const`
  - `OVER_SKIP_FAILURE_THRESHOLD = 0.3`
  - `OVERDUE_BACKLOG_THRESHOLD = 100`
  - `FIRST_N_POST_PLACEMENT_WORDS = 20`
  - `UNPLACED_BENCHMARK_NOTE`, `PLACED_BENCHMARK_NOTE` (both citing Brysbaert et al., 2016)
- Types:
  - `ComputeProfileSnapshotInput` (`wordProgress`, `reviewEvents`, `placementRuns`, `studySessions`, optional `tiers`, optional `lexemes` as `ReadonlyArray<Lexeme> | ReadonlyMap<LexemeId, Lexeme>`, `nowIso`, optional `timezoneOffsetMinutes`)
  - `ProfileTierProgressSummary` (`TierProgressSummary & { unseenCount: number }`)
  - `UncategorizedBreakdownCounts` (`{ domains, registers, roots }`)
  - `OverSkipSpotCheckDiagnostics` (`{ attempts, failures, failureRate, overSkipAlert }`)
  - `ProfileDiagnostics`
  - `ProfileSnapshotResult`

Note: `src/domain/index.ts` was left untouched per concurrent-subagent isolation rules; Story `5.2` / `5.3` can import directly from `../../domain/profile` (or re-export from `src/domain/index.ts` once concurrent domain edits settle).

## Rulings

- Ruling: `totalTrackedWords` equals `knownBaselineCount + learningCount + masteredCount + struggledCount` (excluding `stage === 'unseen'`) - ensures reset-to-unseen words reconcile cleanly between top-level totals and tier `unseenCount` without double-counting - cost if wrong: trivial one-line adjustment if a UI ever wants raw row count including `unseen` rows.
- Ruling: Returned extended fields (`unseenCount`, `uncategorizedCounts`, `overSkipSpotCheck`, `overdueBacklogAlert`, `hasCompletedPlacement`, `latestPlacementRunId`) via companion `ProfileDiagnostics` from `computeProfileSnapshotWithDiagnostics` while keeping `snapshot` strictly typed to `ProfileSnapshot` - avoids modifying `src/domain/types.ts` - cost if wrong: none; additive and 100% backward-compatible.
- Ruling: Used exact integer cross-multiplication (`overSkipFailures * 10 >= overSkipAttempts * 3`) for the `>= 0.30` alert threshold - prevents IEEE-754 boundary rounding errors (e.g. `21/70`, `9/30`) - cost if wrong: none; mathematically exact for `0.30`.
- Ruling: Synthesized fallback `ProfileTierProgressSummary` rows when `wordProgress` references a `tierId` absent from supplied `tiers` metadata (e.g. degraded lexicon load in `E05-REQ-18`) - preserves reconciliation with `totalTrackedWords` - cost if wrong: low; only triggers when tier metadata is missing.
- Ruling: In `skipKnownRatioFirst20`, counted a lexeme among the first 20 distinct post-placement introduced lexemes (`teach_view`, `recognition`, `recall`, `srs_review`, `skip_known`, excluding `placementRunId` and manual events) as skipped if it received any post-placement `skip_known` event - correctly captures both `teach_view -> skip_known` and direct `skip_known` flows - cost if wrong: low; matches study-burst skip UX.
- Ruling: Used `Array.isArray`-based type guard `isLexemeMap` instead of `instanceof Map` - narrows `ReadonlyArray<Lexeme> | ReadonlyMap<LexemeId, Lexeme>` strictly and supports structural `ReadonlyMap` objects - cost if wrong: none.

## Verification Output

- `npx vitest run src/domain/profile.test.ts src/storage/boundaries.test.ts`:
  - `src/domain/profile.test.ts`: **13 passed (13)** (11ms)
  - `src/storage/boundaries.test.ts`: **5 passed (5)** (161ms)
  - Total: **2 test files passed (2), 18 tests passed (18)**
- `npm run lint` (`eslint .`):
  - Exited with 0 errors and 0 warnings (verified zero violations against `src/domain/` restricted-imports and restricted-globals rules).
- `npm run typecheck` (`tsc --noEmit && tsc -p tsconfig.node.json --noEmit`):
  - **0 errors** in `src/domain/profile.ts` and `src/domain/profile.test.ts`.
  - Exit code 2 due to 2 transient WIP errors in concurrent subagent file `src/domain/srs.ts` (`lines 104, 340`).

## Unverified / Deferred Notes

- Full repository `npm test` and `npm run build` were not run while concurrent subagents have active WIP in `src/domain/srs.ts`.
- `src/domain/index.ts` re-export deferred per isolation rule (must not edit `src/domain/index.ts` in this task).
- `git rev-parse HEAD` / `git status` could not run inside the sandbox due to `xcode-select` permission error (`baseline_revision: "UNAVAILABLE_IN_SANDBOX"`).

## Review

- Requested: `low` (inline two-pass review over `src/domain/profile.ts` and `src/domain/profile.test.ts`).
- Findings fixed in-place: replaced `instanceof Map` narrowing in `buildLexemeMap` with `isLexemeMap` type guard caught by `tsc --noEmit`, and added coverage for `ReadonlyMap`, fallback tier synthesis, odd median duration, partial `<20` skip ratio, and shuffled event order independence.
- Remaining risks: concurrent `src/domain/srs.ts` WIP blocks repo-wide `typecheck` until the `E04` subagent finishes.
