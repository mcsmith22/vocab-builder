---
type: epic
title: "Graduated Study & SRS Loop"
parent: initiative-vocab-builder-v1
covers: [CAP-4]
okrs: [OKR-2, OKR-3, OKR-5]
invariants: [INV-1, INV-2, INV-4, INV-5]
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

# E04: Graduated Study & SRS Loop

## Description

Implements keyboard-first 2–5 minute study bursts mixing due spaced-repetition reviews with frontier new words drawn from lazy-loaded `E02` shards, progressing words through teach card → recognition → active recall/production → spaced-repetition review → `mastered` (or `struggled` on repeated misses) with persistence via `E01` `StorageAdapter`. Wraps `ts-fsrs` v6 (requires Node 24) behind pure domain modules (`src/domain/srs.ts`, `src/domain/mastery.ts`) and wires `#/study` (`src/features/study/`). Depends on `E01`, `E02`, and optionally `E03`'s seeded `PlacementRun.startingTierId` (falling back to `tier-01` when unplaced).

## Outcome

The learner completes fast, zero-mouse daily bursts strictly at the unknown frontier, promoting words to `mastered` only after genuine active recall and a `>= 24h` spaced-repetition review interval, building durable retention without overdue-queue burnout.

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Stories |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-2 | Short-burst velocity — cold load and completion time for a standard study burst using keyboard only | None (new app) | Initial interactive load ≤ 2.5 s on broadband; 10-item burst completes in ≤ 5 min with mouse only optional | Initial load ≤ 1.5 s; 10-item burst completes in ≤ 3 min with zero mouse clicks | Initial load ≤ 1.0 s; 10-item burst completes in ≤ 2.5 min offline after first shard load | Browser Performance timing + local burst duration telemetry (`StudySession.durationMs`); read after week 2 | S1, S2, S3 |
| OKR-3 | Active-recall retention — 14-day review accuracy on graduated words promoted past recognition | None (new app) | ≥ 70% correct on due reviews ≥ 7 days after graduation | ≥ 82% correct on due reviews ≥ 14 days after graduation | ≥ 90% correct on due reviews ≥ 30 days after graduation | Local `ReviewEvent` aggregation grouped by `intervalDays` (`>= 7`, `>= 14`, `>= 30`; `AD-5`); read at day 14 and day 30 | S1, S2 |
| OKR-5 | Habit stickiness — days with ≥ 1 completed burst in the first 14 days of personal use | 0 | ≥ 7 of 14 days | ≥ 10 of 14 days | ≥ 12 of 14 days with zero lost progress across browser restarts | Distinct local calendar days with ≥ 1 completed burst in `StudySession`; read at day 14 | S1, S2, S3 |

Counter-metrics watched: **Over-skip inflation** (≥ 30% fail on later spot checks — tracked via `skip_known` `ReviewEvent` rows) and **Review-queue burnout** (> 100 overdue reviews blocking new-word bursts after 14 days — prevented by `maxDueReviewsPerBurst` + reserved new-word slots).

## Invariants

- **INV-1 — Local-first persistence:** The application shall store all learner profile data, word states, and review logs in IndexedDB through a replaceable storage interface, never in `localStorage`.
- **INV-2 — Static Pages compatibility:** The build output shall run from static files under `/vocab-builder/` with zero runtime backend server or secret keys embedded in client bundles.
- **INV-4 — Graduated mastery gate:** The scheduler shall require at least one successful active-recall check and one spaced-repetition review interval before setting a word's state to `mastered`.
- **INV-5 — Full keyboard operability:** The placement quiz and study burst screens shall allow starting, answering, grading, advancing, and exiting using keyboard inputs only.

## Requirements

Derived from [initiative-vocab-builder-v1.md](../../initiative-vocab-builder-v1.md), [arch-spine-vocab-builder-v1.md](../../arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md) (`AD-2`, `AD-3`, `AD-5`, `AD-6`, `AD-8`), live contracts (`src/domain/types.ts`, `src/storage/adapter.ts`), and the pragmatic `OQ-3` grading `Assumption:` in Notes.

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
- **E04-REQ-13 (OKR-2) — `#/study` launch and lazy shard loading:** WHEN the learner opens `#/study`, the study view shall read the latest completed `PlacementRun.startingTierId` (falling back to `tier-01` when unplaced) via `StorageAdapter`, lazy-load only the active shard via `LexiconLoader`, display due count and active tier, and start a burst on `Enter` or `Space`.
- **E04-REQ-14 — Teach card display and skip action:** WHEN a burst presents an `introducing` word, the study card shall show lemma, part of speech, definition(s), example sentence (when present), register/domain tags (when present), and Greek/Latin roots (omitted cleanly when `roots` is empty), with keyboard actions to advance (`Enter`/`Space`) or mark "Already know" (`skip_known`).
- **E04-REQ-15 — Recognition check flow:** WHEN a burst presents a `recognition` item, the study card shall display a definition prompt with 4 lemma options selectable via keys `1`–`4`, show immediate correctness feedback, and advance on `Enter` or `Space`.
- **E04-REQ-16 — Active-recall input, feedback, and FSRS rating shortcuts:** WHEN a burst presents a `recall` or due `srs_review` item, the study view shall auto-focus the typed input (submit on `Enter`), expose a keyboard-reachable Hint button, show accepted-with-typo or hint-downgrade feedback, and display FSRS ratings `1`–`4` (`Again`/`Hard`/`Good`/`Easy`) with next-interval previews and `Enter` accepting the suggested rating.
- **E04-REQ-17 (OKR-2) — Full keyboard operability (`INV-5`):** The `#/study` flow shall operate entirely via `useKeyBindings` and standard focusable controls with zero mouse clicks required, suppressing single-key shortcuts while typing inside the active-recall input.
- **E04-REQ-18 (OKR-3, OKR-5) — Append-only persistence (`INV-1`):** WHEN a learner completes an item or finishes a burst, the study view shall persist `StudySession` (`active` → `completed` with `completedAt` and `durationMs`), updated `WordProgress`, and append-only `ReviewEvent` rows (carrying `responseMs`, `intervalDays`, `rating`, `correct`, `stageBefore`, `stageAfter`, `note`) solely through `StorageAdapter`.
- **E04-REQ-19 (OKR-2, OKR-5) — Burst completion summary:** WHEN the final item in a burst completes, `#/study` shall display completed count, accuracy, newly mastered count, struggled count, `durationMs`, and keyboard actions to start another burst, open `#/profile`, or return to `#/`.
- **E04-REQ-20 — Inline storage-write error recovery:** IF any `StorageAdapter` write returns `{ ok: false, error }`, THEN `#/study` shall keep the in-memory burst state, show an inline error message with a Retry action, and never write to `localStorage`.
- **E04-REQ-21 — Missing or invalid shard fallback:** IF `LexiconLoader` fails to fetch or validate `manifest.json` or the active frontier shard, THEN `#/study` shall render an inline recovery screen with Retry, `#/place`, and `#/` actions without creating an empty `StudySession` row.
- **E04-REQ-22 — Multi-shard due-review loading and fault isolation:** WHEN due reviews reference lexemes in earlier tiers not yet cached, `#/study` shall lazily fetch only those distinct tier shards and isolate any single failed review shard with a notice without crashing healthy burst items.
- **E04-REQ-23 — Frontier rollover and all-caught-up state:** WHEN the active tier contains zero remaining unseen words, `#/study` shall advance frontier selection to the next tier in `manifest.json`, and when zero due reviews and zero unseen words remain across all tiers, render an "All caught up" state with the next scheduled due timestamp and zero empty `StudySession` rows.
- **E04-REQ-24 — Unfinished burst reload recovery:** WHEN the learner opens `#/study` while an `active` `StudySession` exists in IndexedDB, `#/study` shall offer keyboard-operable **Resume** (rebuilding the remaining queue deterministically via `getReviewEventsBySession` without changing `src/domain/types.ts`) and **Start Fresh** (marking the prior session `abandoned` while keeping persisted `ReviewEvent` and `WordProgress` rows).
- **E04-REQ-25 — `Esc` mid-burst exit guard (`INV-5`):** WHEN the learner presses `Esc` during an active burst, `#/study` shall render an inline confirmation prompt (Keep Studying / Save & Exit) with deterministic focus movement, and on confirmation mark the session `abandoned` while retaining all previously graded progress.
- **E04-REQ-26 (OKR-5) — Backlog cap banner and burnout signal:** WHEN total due reviews exceed `maxDueReviewsPerBurst`, `#/study` shall display a non-blocking banner showing total overdue count, reserved new-word slots, and a burnout warning whenever overdue reviews exceed `100`.

## Story Coverage Matrix

| Story | Chunky Vertical Slice | Requirements Covered | Binding Invariants | OKRs Moved |
| --- | --- | --- | --- | --- |
| **S1** (`id = 1`) | Pure graduated mastery state machine, `ts-fsrs` v6 wrapper (Node 24) & burst queue composer (`src/domain/srs.ts`, `src/domain/mastery.ts`) | `E04-REQ-01`–`E04-REQ-12` | `INV-1`, `INV-2`, `INV-4` | `OKR-2`, `OKR-3`, `OKR-5` |
| **S2** (`id = 2`) | Keyboard-first `#/study` short-burst UI & IndexedDB persistence (`src/features/study/`, `src/App.tsx`) | `E04-REQ-13`–`E04-REQ-20` | `INV-1`, `INV-2`, `INV-4`, `INV-5` | `OKR-2`, `OKR-3`, `OKR-5` |
| **S3** (`id = 3`) | Burst reload recovery, `Esc` exit guard, backlog cap UX & empty/missing-shard fallbacks | `E04-REQ-21`–`E04-REQ-26` | `INV-1`, `INV-2`, `INV-4`, `INV-5` | `OKR-2`, `OKR-3`, `OKR-5` |

## Done when

- Owner completes a 10-item burst strictly by keyboard in ≤ 5 min (target ≤ 3 min) with cold interactive load ≤ 2.5 s (target ≤ 1.5 s) (`OKR-2`, `INV-5`).
- Scheduler enforces graduated mastery: no word reaches `mastered` without passing both active recall and at least one spaced-repetition review interval `>= 24h` (`INV-4`), repeated misses route words to `struggled`, and missed `mastered` reviews lapse to `recall`.
- `StudySession`, `WordProgress`, `ReviewEvent` (with `intervalDays`, `responseMs`, `rating`, `note`), and due dates persist across browser restarts in IndexedDB (`INV-1`, `OKR-5`), and `maxDueReviewsPerBurst` + reserved new-word slots prevent overdue backlogs from stalling new words indefinitely.
- Day-14/day-30 local telemetry supports reading `OKR-3` retention accuracy (`intervalDays >= 7 / 14 / 30`) and `OKR-5` distinct completed-burst days.
- Missing/invalid shards, exhausted tiers, unfinished sessions on reload, and `Esc` mid-burst exits recover cleanly without crashes, lost progress, or empty `StudySession` rows.

## Boundaries

- Prerequisite (in initiative `tickets.toml`): `E01` (`StorageAdapter`, `useKeyBindings`, `AppShell`), `E02` (`LexiconLoader` + static shards), and `E03` (seeded `PlacementRun.startingTierId`; `tier-01` fallback allowed during dev).
- Non-goal: Adaptive initial placement (`E03`), learner profile dashboard and word bank management (`E05`), audio pronunciation polish / offline PWA caching (deferred past v1).
- Non-goal: Paid/runtime LLM synonym grading or external dictionary API calls (`INV-2`).
- Non-goal: Modifying `src/domain/types.ts` schema or bumping Dexie DB version (existing fields support all `E04` requirements, including reload resume and consecutive-miss checks).

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/initiative-vocab-builder-v1.md`, sections Capabilities, Invariants, Shared Nouns and Seams, Epic Map
- prd — `_bmad-output/initiative-vocab-builder-v1/prd-vocab-builder-v1/prd-vocab-builder-v1.md`, section Epic map (`E04`) and Journeys (`UJ-2`)
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-2`, `AD-3`, `AD-5`, `AD-6`, `AD-8`, Stack (Node 24 + `ts-fsrs` v6)
- contract — `src/domain/types.ts`, canonical `WordProgress`, `SrsState`, `StudySession`, `ReviewEvent`, `PlacementRun`, `Lexeme` types
- contract — `src/storage/adapter.ts`, async `StorageAdapter` port
- contract — `src/lexicon/loader.ts`, lazy-loading `LexiconLoader` client
- contract — `src/shared/useKeyBindings.ts`, centralized keyboard hook

## Notes

- Saved from PRD: Include etymology/roots and concise example sentences on teach cards; cap daily review backlog pressure so overdue queues do not stall new words indefinitely.
- Decision: 2026-12-30 — `OQ-2` (SRS portion) settled by Architecture Spine `AD-6`: `ts-fsrs` v6 (Node 24) wrapped in `src/domain/srs.ts` with deterministic `INV-4` graduated mastery gate and configurable daily due/new burst caps.
- Decision: 2026-12-30 — Refined `E04` with personal-use stakes into three ordered vertical stories (`S1` → `S2` → `S3`). `S1` owns installing `ts-fsrs` v6 (Node 24) and pure domain code (`after = ["1.2"]`); `S2` wires `#/study` (`after = [1, "1.1", "1.2", "2.3"]`, with `tier-01` fallback when `E03` placement is absent); `S3` adds reload recovery, `Esc` guard, backlog UX, and multi-shard/empty fallbacks (`after = [2]`).
- Assumption: `OQ-3` (active-recall grading rules) — pragmatic deterministic default adopted so `E04` is build-ready while trivial to tune later: case-insensitive trimmed exact lemma match (`distance === 0`); minor Levenshtein distance-1 typo tolerance flagged as accepted-with-typo for normalized target length `>= 5` (capping suggested/max rating at `Hard` / `2`); optional reveal-first-letter hint downgrading max allowed rating to `Hard` (`2`); no paid/runtime LLM synonym engine.
- Assumption: Default burst composition constants are `burstSize = 10`, `maxDueReviewsPerBurst = 6`, `minNewWordsPerBurst = 2` (when unseen frontier words exist), and `struggledMissThreshold = 2` consecutive misses computed from the word's graded `ReviewEvent` tail (avoiding any breaking change to `WordProgress`).
- Assumption: `E04` uses personal-use stakes, so no separate `ux-epic` companion is blocking build; styling reuses the minimal accessible shell from `E01`, and Sally can be consulted later if layout polish is desired.
