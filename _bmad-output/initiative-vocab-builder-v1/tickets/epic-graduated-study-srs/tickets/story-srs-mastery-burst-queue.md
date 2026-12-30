---
id: 1
type: story
title: "Pure graduated mastery state machine, ts-fsrs v6 wrapper & burst queue composer"
parent: epic-graduated-study-srs
covers: [E04-REQ-01, E04-REQ-02, E04-REQ-03, E04-REQ-04, E04-REQ-05, E04-REQ-06, E04-REQ-07, E04-REQ-08, E04-REQ-09, E04-REQ-10, E04-REQ-11, E04-REQ-12]
okrs: [OKR-2, OKR-3, OKR-5]
invariants: [INV-1, INV-2, INV-4]
context:
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-graduated-study-srs/epic-graduated-study-srs.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/tickets/story-domain-types-storage-adapter.md
  - src/domain/types.ts
  - src/domain/date.ts
  - package.json
after: ["1.2"]
refined: true
hitl: false
risk: high
---

# Pure graduated mastery state machine, ts-fsrs v6 wrapper & burst queue composer

## Description

Installs `ts-fsrs` v6 (`^6.0.0`, MIT — **requires Node 24**, already pinned in `package.json` via `"engines": { "node": ">=24" }`) and delivers the pure, framework-free domain engine behind Vocab Builder's study loop:

- **SRS scheduler wrapper (`src/domain/srs.ts`):** Maps `SrsState` to/from `ts-fsrs` v6 cards using explicit UTC ISO-8601 timestamps, computes next due state and `intervalDays` for ratings `1`–`4`, and previews intervals for rating buttons without throwing on bad inputs.
- **Graduated mastery state machine & active-recall grader (`src/domain/mastery.ts`):** Enforces the `INV-4` gate (`unseen`/`struggled` → `introducing` → `recognition` → `recall` → `mastered` only after active-recall pass AND `>= 24h` SRS review pass), handles `struggled` routing and `mastered` lapses, grades typed recall answers under the pragmatic `OQ-3` `Assumption:`, and generates deterministic recognition distractors.
- **Burst queue composer (`src/domain/mastery.ts` or re-exported via `src/domain/index.ts`):** Builds bounded bursts (default `burstSize: 10`, `maxDueReviewsPerBurst: 6`, `minNewWordsPerBurst: 2`) drawing due reviews oldest-first plus frontier new words (defaulting to `tier-01` when unplaced) so overdue backlogs never starve new words.

## Requirements

- **E04-REQ-01 — Pure domain isolation:** `src/domain/srs.ts` and `src/domain/mastery.ts` shall contain zero imports from `react`, `dexie`, `window`, `document`, or `localStorage`.
- **E04-REQ-02 — `ts-fsrs` v6 scheduling wrapper:** WHEN `src/domain/srs.ts` initializes a card or scores a review rating (`1`–`4`) under Node 24, the scheduler shall compute the next `SrsState` and `intervalDays` via `ts-fsrs` v6 using explicit injectable UTC ISO-8601 timestamps.
- **E04-REQ-03 — Invalid scheduling input rejection:** IF `src/domain/srs.ts` receives a rating outside `1`–`4` or an invalid UTC ISO-8601 timestamp, THEN the scheduler shall return a typed `{ ok: false, error }` result without throwing.
- **E04-REQ-04 — Graduated forward transitions (`INV-4`):** WHEN a learner completes `teach_view` on `unseen` or `struggled`, passes `recognition`, or passes `recall`, `src/domain/mastery.ts` shall advance the stage strictly in order (`unseen`/`struggled` → `introducing` → `recognition` → `recall`) without skipping straight to `mastered`.
- **E04-REQ-05 — Mastery promotion gate (`INV-4`):** WHEN a learner passes a due `srs_review` (`rating >= 2`) for a word in `recall`, `src/domain/mastery.ts` shall promote the word to `mastered` only when `recallPassCount >= 1` and elapsed review time since the prior review is at least 24 hours (`>= 86_400_000` ms).
- **E04-REQ-06 — Premature mastery guard (`INV-4`):** IF a word lacks either a passed active-recall check (`recallPassCount >= 1`) or a passed `srs_review` with elapsed time `>= 24h`, THEN `src/domain/mastery.ts` shall keep the word out of `mastered` regardless of `skip_known`, `recognition`, or rating inputs.
- **E04-REQ-07 — Struggled routing and mastered lapse:** WHEN a word in `recognition`, `recall`, or `srs_review` reaches the consecutive-miss threshold (`2`, per `Assumption:`), `src/domain/mastery.ts` shall transition it to `struggled`; WHEN a `mastered` word fails a due `srs_review` (`rating === 1`), `src/domain/mastery.ts` shall demote it to `recall`.
- **E04-REQ-08 — Active-recall grader (`OQ-3` `Assumption:`):** WHEN `gradeActiveRecall` evaluates typed input against a target lemma, the grader shall trim and lowercase both strings, accept exact matches (`distance === 0`), accept Levenshtein distance `1` only for target length `>= 5` flagged as `acceptedWithTypo: true` (rating capped at `Hard` / `2`), and grade all other inputs incorrect (`rating: 1`).
- **E04-REQ-09 — Reveal-first-letter hint downgrade (`OQ-3` `Assumption:`):** WHEN a learner requests the reveal-first-letter hint for an active-recall prompt, the grader shall return only the first character with remaining characters masked and cap the maximum allowed FSRS rating at `Hard` (`2`).
- **E04-REQ-10 — Recognition distractor selection:** WHEN `buildRecognitionOptions` builds a 4-option multiple-choice check for a target `Lexeme`, the helper shall pick 3 distinct distractors from the supplied shard preferring matching `pos` with deterministic ordering.
- **E04-REQ-11 (OKR-2, OKR-5) — Backlog-capped burst composer:** WHEN `composeStudyBurst` builds a burst (default `burstSize: 10`), the composer shall sort due reviews oldest-first up to `maxDueReviewsPerBurst` (default `6`) while reserving at least `minNewWordsPerBurst` (default `2`) slots for unseen frontier words whenever available so overdue backlogs never starve frontier progress.
- **E04-REQ-12 — Frontier tier selection and baseline exclusion:** WHEN `composeStudyBurst` picks new words, the composer shall draw from the active frontier tier (falling back to `tier-01` when unplaced), exclude `known_baseline` and `mastered` words, and report `totalDueCount` and `backlogCapped`.

## Invariants & Boundaries

- Binding invariants: `INV-1` (local-first persistence — zero `localStorage`), `INV-2` (static client bundle — zero backend/LLM calls), `INV-4` (graduated mastery gate before `mastered`).
- Node runtime requirement: `ts-fsrs` v6 (`^6.0.0`) requires **Node 24** (`package.json` `"engines": { "node": ">=24" }`); verify tests and build pass on Node 24.
- Must not change: `src/domain/types.ts` contracts, `src/domain/date.ts` helpers, `src/storage/`, `src/lexicon/`, or UI components (`src/App.tsx`). Re-export new public domain helpers from `src/domain/index.ts`.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E04-REQ-01 | Import scan of `src/domain/srs.ts` & `src/domain/mastery.ts` | Zero `react`, `dexie`, `window`, `document`, or `localStorage` references | Static import assertion test / Vitest in Node |
| E04-REQ-02 | Fresh card → ratings `1`, `2`, `3`, `4` with fixed UTC ISO clock | Valid `SrsState` with monotonic due intervals (`Again < Hard <= Good <= Easy`), finite `stability`/`difficulty`, exact `intervalDays` | Vitest unit test |
| E04-REQ-03 | Rating `0` or `5`, or invalid timestamp `'2026-02-30T00:00:00.000Z'` | `{ ok: false, error }` without throwing | Negative Vitest unit test |
| E04-REQ-04 | `unseen` → `teach_view` → `recognition` pass → `recall` pass | Stages move `introducing` → `recognition` → `recall`; stays `recall` with due `>= 24h` | Vitest unit test |
| E04-REQ-05 | Word in `recall` with `recallPassCount = 1`, due `srs_review` after `24h` with rating `3` | Stage promotes to `mastered`, `srsReviewPassCount` increments, `intervalDays >= 1` | Vitest unit test |
| E04-REQ-06 | `recall` word reviewed at `23h 59m`, or `recognition` / `skip_known` rated `4` | Stage does NOT become `mastered`; `skip_known` transitions to `known_baseline` | Negative Vitest unit test |
| E04-REQ-07 | 2 consecutive misses in `recognition`/`recall`; or rating `1` on `mastered` word | Transitions to `struggled` (consecutive misses) or `recall` (`mastered` lapse); `incorrectCount` increments | Vitest unit test |
| E04-REQ-08 | `'  Perspicacious '` vs `'perspicacious'`; `'perspicacous'` (dist 1, len >= 5); `'catt'` vs `'cat'` (dist 1, len < 5); `'wrong'` | Exact: `correct: true, suggestedRating: 3`; typo len >= 5: `correct: true, acceptedWithTypo: true, maxRating: 2`; len < 5 dist 1 or wrong: `correct: false, maxRating: 1` | Vitest unit test |
| E04-REQ-09 | `revealFirstLetterHint('perspicacious')` + exact match with `hintUsed: true` | Hint returns `'p' + masked remainder`; `maxRating: 2` (`Hard`), `note` flags `'hint_used'` | Vitest unit test |
| E04-REQ-10 | Shard of 20 lexemes across mixed `pos` | 4 unique options containing target, 3 distractors preferring same `pos`, identical output across repeated calls | Vitest unit test |
| E04-REQ-11 | 150 overdue reviews + 20 unseen frontier words, default options | 10-item burst contains oldest 6 due reviews + 4 unseen frontier words (at least 2 new reserved); `totalDueCount: 150`, `backlogCapped: true` | Vitest unit test |
| E04-REQ-12 | Unplaced (`startingTierId: undefined`), shard containing `known_baseline` & `mastered` | Falls back to `tier-01`, excludes `known_baseline` and `mastered` from new words | Vitest unit test |

Verify: Run `npm test` (Vitest) and `npm run typecheck` on Node 24; confirm all `src/domain/srs.test.ts` and `src/domain/mastery.test.ts` cases pass and `ts-fsrs` round-trips cleanly with zero DOM dependencies.

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-graduated-study-srs/epic-graduated-study-srs.md`, section Requirements
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-5`, `AD-6`, Consistency conventions, Stack (Node 24 + `ts-fsrs` v6)
- dependency — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/tickets/story-domain-types-storage-adapter.md`, section Requirements
- contract — `src/domain/types.ts`, `src/domain/date.ts`, `package.json`

## Notes

- High-risk extra check: Verify `ts-fsrs` v6 card serialization round-trips losslessly through `JSON.parse(JSON.stringify(srsState))` (matching IndexedDB/`BackupBundle` persistence) across at least 5 consecutive reviews including a lapse and recovery, and confirm zero `NaN` or `Invalid Date` fields appear.
- Assumption: `OQ-3` active-recall grading rules — case-insensitive trimmed exact lemma match; Levenshtein distance-1 typo tolerance flagged as accepted-with-typo for normalized target length `>= 5` (capped at `Hard` / `2`); optional reveal-first-letter hint downgrading max allowed rating to `Hard` (`2`); no paid/runtime LLM synonym engine.
- Assumption: Default `struggledMissThreshold = 2` consecutive misses computed from the word's graded `ReviewEvent` tail (or passed explicitly to the pure transition helper), avoiding breaking changes to `WordProgress` in `src/domain/types.ts`.
- Assumption: Default burst settings are `burstSize = 10`, `maxDueReviewsPerBurst = 6`, `minNewWordsPerBurst = 2` when unseen frontier words exist (remaining slots fill with extra due reviews if unseen frontier words are fewer than `burstSize - dueCount`, or extra new words if fewer than `maxDueReviewsPerBurst` reviews are due).
