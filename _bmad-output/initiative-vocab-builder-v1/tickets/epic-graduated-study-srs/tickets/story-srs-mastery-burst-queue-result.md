---
title: "Pure graduated mastery state machine, ts-fsrs v6 wrapper & burst queue composer"
ticket: story-srs-mastery-burst-queue
status: built
interactive: false
review: "none"
baseline_revision: "NO_VCS"
---

# Result — E04 Story 4.1 (`src/domain/srs.ts`, `src/domain/mastery.ts`)

## Summary

- Installed `ts-fsrs@^6.0.0` (locked at **`ts-fsrs@6.0.1`** in `package.json` / `package-lock.json`).
- Implemented pure framework-free FSRS-6 scheduling wrapper in [srs.ts](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/domain/srs.ts) using the non-deprecated `ts-fsrs` v6 `defineScheduler` + `FSRS6Model` + `dateChrono` API (`enableShortTerm: false` default for day-level scheduling consistent with the `>= 24h` `INV-4` mastery gate, optional short-term step support).
- Implemented pure graduated mastery state machine, Levenshtein active-recall grader, reveal-first-letter hint helper, deterministic POS-preferring recognition option builder, and backlog-capped burst composer in [mastery.ts](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/domain/mastery.ts).
- Added unit test suites [srs.test.ts](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/domain/srs.test.ts) (8 tests) and [mastery.test.ts](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/domain/mastery.test.ts) (15 tests).
- **Concurrent-isolation ruling:** `src/domain/index.ts` was left untouched as instructed so concurrent Story `3.1` is unaffected. Story `4.2` / integration should import directly from `src/domain/srs` and `src/domain/mastery` or add the two `export *` re-exports to `src/domain/index.ts`.
- **Ruling:** `git rev-parse HEAD` is blocked in the sandbox (`xcode-select` data link unreadable); `baseline_revision` is recorded as `NO_VCS`. No git mutation commands were run.
- **Ruling:** `enableShortTerm: false` is used as the default FSRS-6 config so passing `recall` schedules `due >= 24h` (`Again=1d`, `Hard=2d`, `Good=3d`, `Easy=8d`), matching `E04-REQ-04` and keeping `Again < Hard <= Good <= Easy`. Callers can still opt into short-term learning steps via `SrsSchedulerOptions`.
- **Ruling:** In `ts-fsrs` v6, `scheduleStatus` only accepts `'new' | 'learning' | 'review'`; `State.Relearning` (`3`) maps to `scheduleStatus: 'learning'`. `migrateFSRS6Parameters()` takes 0–1 arguments, so weights are clipped via `clipFSRS6Parameters(migrateFSRS6Parameters(), relearningSteps.length, enableShortTerm)`.

## Node `v23.8.0` vs `>=24` Compatibility Note

- `npm install ts-fsrs@^6.0.0` succeeded (`ts-fsrs@6.0.1`), printing `npm warn EBADENGINE` (`required: { node: '>=24.0.0' }, current: { node: 'v23.8.0' }`). No `engine-strict=true` was enabled.
- Runtime execution on Node `v23.8.0` passed cleanly: smoke tests and all Vitest suites ran with zero errors, zero `NaN`, and zero `Invalid Date` across 6-review lapse/recovery JSON round-trips (both day-level FSRS-6 and short-term `state: 3` relearning mode).
- `NOT VERIFIED`: Execution under Node `24.x` (not installed in this environment).

## Verification & AC Proof

| ID | Implementation (file:line) | Executed Test / Command | Observed Result |
| --- | --- | --- | --- |
| E04-REQ-01 | `src/domain/srs.ts:1-14`, `src/domain/mastery.ts:1-16` | `npx vitest run src/domain/srs.test.ts src/domain/mastery.test.ts src/storage/boundaries.test.ts` + `npx eslint src/domain/srs.ts src/domain/srs.test.ts src/domain/mastery.ts src/domain/mastery.test.ts` | PASS — 0 `react`/`dexie`/`window`/`document`/`localStorage` imports or globals; `boundaries.test.ts` 5/5 passed (allows `ts-fsrs` in `src/domain/`) |
| E04-REQ-02 | `src/domain/srs.ts:249-397` (`createInitialSrsState`, `scheduleSrsReview`, `previewSrsReviews`) | `srs.test.ts` ("schedules ratings 1..4 monotonically...", "round-trips SrsState through JSON serialization over 6 reviews...") | PASS — monotonic `intervalDays` (`1 < 2 <= 3 <= 8`), finite `stability`/`difficulty`, exact `intervalDays`, lossless JSON round-trip with lapse & recovery |
| E04-REQ-03 | `src/domain/srs.ts:144-224`, `src/domain/srs.ts:249-299` | `srs.test.ts` ("rejects invalid ratings, timestamps, config, and corrupted SrsState without throwing") | PASS — returns typed `{ ok: false, error }` for ratings `0`/`5`/`2.5`/`NaN`, `'2026-02-30T00:00:00.000Z'`, non-UTC strings, invalid config, and `NaN` state |
| E04-REQ-04 | `src/domain/mastery.ts:199-410` (`applyMasteryEvent`) | `mastery.test.ts` ("advances strictly unseen -> introducing -> recognition -> recall...") | PASS — strict forward progression with `due >= 24h` after `recall`, zero mutation of input |
| E04-REQ-05 | `src/domain/mastery.ts:446-477` (`srs_review` pass gate) | `mastery.test.ts` ("promotes recall -> mastered only after recallPassCount >= 1 and >= 24h elapsed SRS review") | PASS — promotes to `mastered`, increments `srsReviewPassCount`, `intervalDays >= 1` |
| E04-REQ-06 | `src/domain/mastery.ts:251-271`, `src/domain/mastery.ts:346-365`, `src/domain/mastery.ts:446-477` | `mastery.test.ts` ("blocks premature mastery for 23h59m elapsed, missing recall pass, recognition, or skip_known") | PASS — stays out of `mastered` at `23h 59m`, when `recallPassCount === 0`, on `recognition`, and on `skip_known` (`known_baseline`) |
| E04-REQ-07 | `src/domain/mastery.ts:154-192`, `src/domain/mastery.ts:304-322`, `src/domain/mastery.ts:380-409`, `src/domain/mastery.ts:479-507` | `mastery.test.ts` ("routes to struggled after 2 consecutive misses and lapses mastered words back to recall") | PASS — routes non-mastered words to `struggled` at 2 consecutive misses (explicit or `ReviewEvent` tail); demotes `mastered` lapse (`rating === 1`) to `recall` |
| E04-REQ-08 | `src/domain/mastery.ts:512-598` (`levenshteinDistance`, `gradeActiveRecall`) | `mastery.test.ts` ("grades exact, len >= 5 typo tolerance, len < 5 strictness, and wrong answers") | PASS — exact (`suggestedRating: 3`), len `>= 5` dist-1 typo (`acceptedWithTypo: true, maxRating: 2`), len `< 5` dist-1 / wrong (`correct: false, maxRating: 1`) |
| E04-REQ-09 | `src/domain/mastery.ts:547-598` (`revealFirstLetterHint`, `gradeActiveRecall`) | `mastery.test.ts` ("reveals only the first character and downgrades max rating to Hard (2) on hintUsed") | PASS — `'perspicacious'` → `'p____________'`, `maxRating: 2`, `note: 'hint_used'` |
| E04-REQ-10 | `src/domain/mastery.ts:612-667` (`buildRecognitionOptions`) | `mastery.test.ts` ("picks 3 distinct deterministic distractors preferring matching POS") | PASS — 4 unique options containing target, prefers matching `pos`, falls back to other POS, identical across repeated calls |
| E04-REQ-11 | `src/domain/mastery.ts:674-755` (`composeStudyBurst`) | `mastery.test.ts` ("caps 150 overdue reviews at 6 oldest-first and reserves 4 unseen frontier slots") | PASS — 6 oldest due + 4 new (`reservedNewSlots: 2`, `totalDueCount: 150`, `backlogCapped: true`); backfills when new < 4 or due < 6 |
| E04-REQ-12 | `src/domain/mastery.ts:674-755` (`composeStudyBurst`) | `mastery.test.ts` ("falls back to tier-01 when unplaced and excludes known_baseline and mastered words") | PASS — defaults to `'tier-01'`, excludes `known_baseline` and `mastered` from new words |
| INV-1, INV-2, INV-4 | `src/domain/srs.ts`, `src/domain/mastery.ts` | `boundaries.test.ts` + `srs.test.ts` + `mastery.test.ts` | PASS — zero `localStorage`, zero backend/LLM calls, strict graduated gate before `mastered` |
| OKR-2, OKR-3, OKR-5 | `src/domain/srs.ts`, `src/domain/mastery.ts` | Unit tests above | PASS (domain engine ready; UI telemetry/persistence belongs to Story `4.2` / `4.3`) |
| Full `npm run lint` | Entire repo | `npm run lint` | FAIL (unrelated concurrent file `src/features/placement/PlacementView.tsx:168:10` `react-hooks/set-state-in-effect`); 0 errors in our files |
| Full `npm run typecheck` | Entire repo | `npm run typecheck` | FAIL (unrelated concurrent file `src/features/placement/PlacementView.tsx:249:13` `TS4104`); 0 errors in our files |

## Separate Concurrent Issues Observed (Not Edited)

- `src/features/placement/PlacementView.tsx:168:10` — ESLint `react-hooks/set-state-in-effect` error (`void loadProbes()` inside `useEffect`).
- `src/features/placement/PlacementView.tsx:249:13` — TypeScript `TS4104` (`readonly PlacementBandConfidence[]` assigned to mutable `PlacementBandConfidence[]`).

## Exported API Summary for Story `4.2`

- **`src/domain/srs.ts`:**
  - Constants: `MS_PER_DAY`, `VALID_REVIEW_RATINGS`, `DEFAULT_SRS_CONFIG`
  - Types: `SrsErrorCode`, `SrsError`, `SrsSchedulerOptions`, `SrsReviewResult`, `SrsPreviewMap`
  - Functions: `isValidReviewRating`, `createInitialSrsState(nowIso)`, `scheduleSrsReview(current, rating, nowIso, options?)`, `previewSrsReviews(current, nowIso, options?)`, `isSrsDue(srs, nowIso)`, `formatIntervalLabel(intervalDays)`
- **`src/domain/mastery.ts`:**
  - Constants: `MASTERY_MIN_ELAPSED_MS`, `DEFAULT_STRUGGLED_MISS_THRESHOLD`, `DEFAULT_BURST_SIZE`, `DEFAULT_MAX_DUE_REVIEWS_PER_BURST`, `DEFAULT_MIN_NEW_WORDS_PER_BURST`, `DEFAULT_FRONTIER_TIER_ID`, `TYPO_TOLERANCE_MIN_LENGTH`
  - Types: `MasteryEventInput`, `MasteryTransition`, `ActiveRecallGradeOptions`, `ActiveRecallGradeResult`, `BurstItemKind`, `StudyBurstItem`, `ComposeStudyBurstInput`, `StudyBurst`
  - Functions: `createInitialWordProgress(lexemeId, tierId, nowIso, lexiconVersion?)`, `countTrailingMisses(events)`, `applyMasteryEvent(current, event, options?)`, `levenshteinDistance(a, b)`, `revealFirstLetterHint(targetLemma, maskChar?)`, `gradeActiveRecall(input, targetLemma, options?)`, `buildRecognitionOptions(target, pool, optionCount?)`, `composeStudyBurst(input)`
