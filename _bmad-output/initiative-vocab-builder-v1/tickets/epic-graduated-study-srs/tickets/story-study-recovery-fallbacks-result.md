---
title: "Burst reload recovery, Esc exit guard, backlog cap UX & missing-shard fallbacks"
ticket: story-study-recovery-fallbacks
status: built
interactive: false
review: "none"
baseline_revision: "NO_VCS"
---

# Result — E04 Story 4.3 (`src/features/study/`)

## Summary

Completed the remaining three Story `4.3` requirements strictly inside `src/features/study/` without modifying `src/App.tsx`, `src/domain/`, `src/storage/`, `src/lexicon/`, `src/features/placement/`, `src/features/profile/`, `src/shared/`, or `package.json`:

1. **Reload recovery for active `StudySession` (`E04-REQ-24`):**
   - Added pure helpers in [helpers.ts](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/helpers.ts): `findLatestActiveSession`, `computeRemainingSessionItems`, `partitionSessionEventLexemes`, and `buildResumeBurstItems`.
   - Updated `resolveInitialCardMode` in [helpers.ts](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/helpers.ts#L100) so mid-card `new_word` items in `introducing` or `recognition` resume directly at `recognition` or `recall`.
   - Added `phase === 'resume_prompt'` in [StudyView.tsx](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/StudyView.tsx#L1476) with auto-focused **Resume** and **Start Fresh** actions (native keyboard activation via `Enter`/`Space` and `Tab` so global shortcuts never hijack **Start Fresh**).
   - **Resume** reconstructs remaining items deterministically via `getReviewEventsBySession` (excluding already-completed lexemes, resuming mid-card items after `teach_view` or passed `recognition`, and completing the session cleanly into `summary` when `0` items remain).
   - **Start Fresh** marks the prior session `abandoned` while preserving all persisted `ReviewEvent` and `WordProgress` rows, then reloads the frontier cleanly.

2. **Multi-tier frontier rollover & next scheduled due timestamp (`E04-REQ-23`):**
   - Added `getRolloverTierCandidates`, `findNextScheduledDueAt`, and `formatDueTimestamp` in [helpers.ts](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/helpers.ts).
   - Updated `loadStudyFrontier` in [StudyView.tsx](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/StudyView.tsx#L275) to walk forward through `manifest.json` tiers when the active tier has zero unseen words, skip re-fetching already-loaded shards when gathering extra due-review shards, and display `tier-rollover-notice` when rolled over.
   - Passed `minNewWordsPerBurst: 0` when `burstSize <= 1` so rolling over into a subsequent tier never starves a due review in a 1-item burst.
   - Updated the `empty` / "All caught up" screen in [StudyView.tsx](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/StudyView.tsx#L1554) to display the earliest future `srs.due` timestamp using `<time dateTime={...}>` (UTC-formatted) with zero empty `StudySession` rows.

3. **Non-blocking overdue-backlog banner & burnout warning (`E04-REQ-26`):**
   - Added `BURNOUT_WARNING_THRESHOLD = 100` in [helpers.ts](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/helpers.ts#L17).
   - Rendered a non-blocking `role="status"` banner (`data-testid="backlog-banner"`) on the `ready` screen in [StudyView.tsx](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/StudyView.tsx#L1609) whenever `burst.backlogCapped` (or `totalDueCount > 100`), showing total overdue count, due cap, reserved new-word slots, and a burnout warning (`data-testid="burnout-warning"`) when `totalDueCount > 100`. Burst launch remains enabled.
   - Added theme-aware styling in [study.css](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/study.css).

## Files Modified

- [helpers.ts](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/helpers.ts)
- [study.css](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/study.css)
- [StudyView.tsx](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/StudyView.tsx)
- [StudyView.test.tsx](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/StudyView.test.tsx)

## Verification & AC Proof

| ID | Implementation | Executed Test / Command | Observed Result |
| --- | --- | --- | --- |
| E04-REQ-21 | `StudyView.tsx` (`load_error` fallback, from Story 4.2) | `npx vitest run src/features/study/` — `renders inline load error with Retry, Placement, and Home without creating empty StudySession` | PASS (0 empty `StudySession` rows) |
| E04-REQ-22 | `StudyView.tsx` (isolated extra due-review shard loading, skips already-loaded rollover tiers) | `npx vitest run src/features/study/` — `isolates a failed extra due-review shard while keeping healthy frontier burst items usable` | PASS |
| E04-REQ-23 | `helpers.ts:208,227`, `StudyView.tsx:275,390,1554,1599` | `npx vitest run src/features/study/` — rollover + All caught up earliest future `due` timestamp tests | PASS (2/2) |
| E04-REQ-24 | `helpers.ts:100,184,318`, `StudyView.tsx:254,438,466,736,1476` | `npx vitest run src/features/study/` — Resume excluding done lexemes, mid-card `teach_view` resume, 0-remaining completion, Start Fresh `abandoned` preserving rows | PASS (4/4) |
| E04-REQ-25 | `StudyView.tsx` (`exitGuardOpen`, from Story 4.2) | `npx vitest run src/features/study/` — `opens Esc exit guard, keeps studying on Keep Studying, and abandons cleanly on Save & Exit` | PASS |
| E04-REQ-26 | `helpers.ts:17`, `StudyView.tsx:1609-1635`, `study.css` | `npx vitest run src/features/study/` — 12 due reviews (backlog banner, no burnout) & 105 due reviews (burnout warning, launch still enabled) | PASS (2/2) |
| INV-1 | Zero `localStorage` / zero `dexie` imports in `src/features/study/` | `grep` boundary check on `helpers.ts` and `StudyView.tsx` | PASS (0 matches) |
| INV-4 | Existing graduated mastery tests preserved | `npx vitest run src/features/study/` (full 20-test suite) | PASS (20/20) |
| INV-5 | Deterministic focus on Resume button; native `Enter`/`Space` + `Tab` operability | RTL focus assertions in `StudyView.test.tsx` | PASS |

| Check | Command | Observed Result |
| --- | --- | --- |
| ESLint (`src/features/study/`) | `npx --prefix /Users/maxwellsmith/Documents/GitHub/vocab-builder eslint /Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/` | PASS — exit code 0, 0 errors, 0 warnings |
| Vitest (`src/features/study/`) | `cd /Users/maxwellsmith/Documents/GitHub/vocab-builder && npx vitest run src/features/study/` | PASS — exit code 0, 1 file, 20/20 tests passed (884ms) |
| TypeScript | `cd /Users/maxwellsmith/Documents/GitHub/vocab-builder && npx tsc --noEmit` | PASS — exit code 0, 0 errors |
| Live `#/study` route in `App.tsx` | Deferred until coordinator wires `src/App.tsx` | NOT VERIFIED (isolation constraint prevented editing `src/App.tsx`) |

## Rulings

- **Ruling:** Used native button focus + `Enter`/`Space` (instead of a global `window` `Enter` binding) on `resume_prompt` so `Tab` → `Start Fresh` → `Enter` never gets intercepted by **Resume** — preserves `INV-5` and zero keyboard-trap cost.
- **Ruling:** Passed `minNewWordsPerBurst: 0` when `burstSize <= 1` so rolling over an exhausted tier into the next unseen tier does not starve a single due review — no effect on normal `burstSize = 10` bursts.
- **Ruling:** Updated `resolveInitialCardMode` so `new_word` items already in `introducing` or `recognition` resume directly at `recognition` or `recall` — avoids re-showing `teach_view` after a reload.

## Completion Note

Epic `E04` (`4.1` domain/SRS, `4.2` keyboard-first burst UI & persistence, `4.3` reload recovery, rollover, backlog cap UX & shard fallbacks) is fully built inside `src/features/study/`. Remaining integration step for the coordinator is wiring `<StudyView storage={storage} lexicon={lexicon} onNavigate={navigate} />` into `src/App.tsx` under `/study`.
