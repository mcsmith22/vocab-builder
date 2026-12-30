---
title: "Placement resume/restart, non-destructive retake & missing-probes fallback"
ticket: story-placement-resume-retake-fallback
status: built
interactive: false
review: "low"
baseline_revision: "208e4789e11d7e7381fae1a93cda5d0495d069f2"
---

# Result: Placement resume/restart, non-destructive retake & missing-probes fallback

Hardened the `#/place` placement quiz flow inside `src/features/placement/` with per-answer `in_progress` checkpointing, reload resume/restart via `replayPlacementEvents`, non-destructive retakes with `OKR-1` midpoint `%` calibration delta, actionable missing/invalid probes fallback, and an `Esc` exit-confirm guard with deterministic focus restoration.

## Changed Files

- [adapter.ts](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/placement/adapter.ts) — added `buildInProgressPlacementRun`, `buildAbandonedPlacementRun`, `findLatestInProgressRun`, `findLatestCompletedRun`, `computeCalibrationDelta`, `formatSignedPercent`, and `formatProbeLoadError` (preserving `filterSafeBaselineSeeds` and `NON_BASELINE_STAGES`).
- [index.ts](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/placement/index.ts) — exported new Story `3.3` adapter helpers and `CalibrationDelta` type.
- [placement.css](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/placement/placement.css) — added semantic light/dark styles for the `Esc` exit confirmation dialog (`.placement-exit-overlay`, `.placement-exit-dialog`), calibration delta note (`.placement-delta-note`), and prior-run retake banner (`.placement-prior-note`).
- [PlacementView.tsx](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/placement/PlacementView.tsx) — added:
  - Per-answer `in_progress` `PlacementRun` checkpointing in `executeEventSave` with `eventSaved` / `checkpointSaved` retry flags so retries never duplicate `ReviewEvent` rows.
  - Reload `resume_prompt` using `replayPlacementEvents` from `src/domain/placement.ts` against persisted `ReviewEvent` rows filtered by `placementRunId`, including unreplayable-run safety (disables `Resume`, allows `Start Over`) and already-finalizable resumed run handling.
  - Explicit `Start Over` marking the prior `in_progress` run `abandoned`, preserving append-only `ReviewEvent` rows, and starting a fresh run with a new UUID.
  - Non-destructive retake detection and `OKR-1` midpoint `%` delta display (with `±10%` repeat-calibration target indicator) on results, leaving prior runs/events and all non-baseline `WordProgress` stages untouched.
  - Distinct fallback messaging for HTTP 404, network error, JSON parse error, Zod schema error, and engine validation error with keyboard-accessible `Retry`, `Go to Study`, and `Back to Home` controls and zero empty `PlacementRun` rows.
  - Mid-run `Esc` confirmation dialog (`role="dialog"`, `aria-modal="true"`) that blocks quiz hotkeys while open, restores focus deterministically on cancel (`Esc` or `Cancel`), and marks persisted active runs `abandoned` on confirm before navigating home.
  - Focus movement on both phase transitions and `question -> question` prompt changes (`currentPromptId`) after `useKeyBindings` registration so fast keyboard input and screen readers stay synchronized (`INV-5`).
- [PlacementView.test.tsx](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/placement/PlacementView.test.tsx) — expanded suite from 9 to 20 tests covering Story `3.3` unit helpers, `E03-REQ-18`–`E03-REQ-23` integration/negative/keyboard flows via RTL + `fake-indexeddb`, and updated the two Story `3.2` tests impacted by `in_progress` checkpointing and the `Esc` confirm dialog; tightened `driveKeyboardQuiz` to wait for focus and enabled choice buttons before dispatching key events.

## Rulings

- Ruling: Defer creating the first `in_progress` `PlacementRun` row until the first answered probe inside `executeEventSave` (instead of on `startQuiz()` click) — guarantees zero empty `PlacementRun` records on immediate exit before answering, on `load_error` fallback, and after `Start Over` before answering probe 1, while still checkpointing `in_progress` after every answered probe (`E03-REQ-18`, `E03-REQ-22`) — cost if wrong is negligible; an unanswered run holds zero replayable answers.
- Ruling: Keep `exitConfirmOpen` as a separate boolean dialog state rather than replacing `phase`, with its own `exitDialogHeadingRef` — preserves active quiz state (`question`, `spot_check_feedback`, or `save_error`) and `focusTargetRef` fallback while restoring `lastFocusedBeforeExitRef.current` deterministically on cancel — cost if wrong is none.
- Ruling: Only trigger `Enter`/`Space` resume shortcut on `resume_prompt` when `event.target` is not a `<button>` or `<a>` — prevents intercepting native activation when focus is on `Start Over` or `Back to Home` — cost if wrong is none.
- Ruling: Move focus to the active word heading on `question -> question` prompt ID changes (placed after `useKeyBindings`) without firing when `exitConfirmOpen` toggles — fixes a subtle timing race where a keypress between commit and passive `useEffect` could hit a stale `busy: true` binding and improves screen-reader item announcements without clobbering `Esc` cancel focus restoration — cost if wrong is none.
- Ruling: Note on `baseline_revision`: `git` in the sandbox fails with `xcode-select: error: unable to read data link at '/var/db/xcode_select_link'`, so Story `3.2`'s recorded baseline SHA (`208e4789e11d7e7381fae1a93cda5d0495d069f2`) is retained; no `git` or `tickets.py` mutations were run to preserve concurrent subagent isolation.

## Verification & AC Proof

| ID | Implementation | Executed Test / Command | Observed Result |
| --- | --- | --- | --- |
| E03-REQ-18 | `PlacementView.tsx` (`executeEventSave`), `adapter.ts` (`buildInProgressPlacementRun`) | `PlacementView.test.tsx` (`checkpoints in_progress PlacementRun after every answer`, `retries failed in_progress checkpoint without duplicating appendReviewEvent`) | Passed (`itemCount = 3`, `status: 'in_progress'`, `durationMs >= 0`, `lexiconVersion`; retry skips `appendReviewEvent`) |
| E03-REQ-19 | `PlacementView.tsx` (`fetchAndAdaptProbes`, `handleResume`, `resume_prompt`) | `PlacementView.test.tsx` (`resumes an in_progress run across remount via replayPlacementEvents...`, `disables Resume when saved events cannot be replayed...`) | Passed (resumes at Item 4 via `Enter`, completes same run UUID with zero duplicate events; invalid replay disables `Resume`) |
| E03-REQ-20 | `PlacementView.tsx` (`handleStartOver`), `adapter.ts` (`buildAbandonedPlacementRun`) | `PlacementView.test.tsx` (`marks prior run abandoned on Start Over, preserves events, and creates a new UUID`) | Passed (prior run `status: 'abandoned'`, 3 prior events preserved, new run gets fresh UUID) |
| E03-REQ-21 (OKR-1) | `PlacementView.tsx` (`persistFinalization`, `results`), `adapter.ts` (`computeCalibrationDelta`, `findLatestCompletedRun`, `formatSignedPercent`, `filterSafeBaselineSeeds`) | `PlacementView.test.tsx` (`preserves prior runs, events, and non-baseline stages on retake and displays midpoint % delta`, `computes repeat-calibration midpoint deltas...`) | Passed (both completed runs & all events preserved; `introducing`/`recognition`/`recall`/`mastered`/`struggled` untouched; midpoint `%` delta + `±10%` target band shown) |
| E03-REQ-22 | `PlacementView.tsx` (`load_error`), `adapter.ts` (`formatProbeLoadError`) | `PlacementView.test.tsx` (`renders fallback without writing empty runs on 404, network error, and invalid pool, then recovers on Retry`, `formats distinct fallback messages...`) | Passed (404, network error, invalid pool show fallback with `Retry`, `Go to Study`, `Back to Home`; 0 `PlacementRun` rows written; `Retry` starts quiz cleanly) |
| E03-REQ-23 | `PlacementView.tsx` (`openExitConfirm`, `cancelExitConfirm`, `confirmExit`, `exit-confirm` dialog) | `PlacementView.test.tsx` (`guards mid-run Escape with confirm/cancel dialog, restores focus on cancel, and abandons on confirm`, `exits active quiz cleanly on Escape without saving a completed run`) | Passed (focus moves to dialog heading, quiz keys blocked, `Esc` cancel restores focus on Item 2, confirm marks run `abandoned` and navigates home) |

## Verification Output

Command:
`cd /Users/maxwellsmith/Documents/GitHub/vocab-builder && npx vitest run src/features/placement/ && npx eslint src/features/placement/ && npx tsc --noEmit`

- Exit code: `0`
- `npx vitest run src/features/placement/`: `Test Files 1 passed (1)`, `Tests 20 passed (20)` (`Duration 2.49s`, `PlacementView.test.tsx 1888ms`)
- `npx eslint src/features/placement/`: 0 errors, 0 warnings
- `npx tsc --noEmit`: 0 errors

## Unverified / Isolation Notes

- Edited ONLY files inside `src/features/placement/` plus this result file. Did not touch `src/App.tsx`, `src/domain/`, `src/storage/`, `src/lexicon/`, `src/features/study/`, `src/features/profile/`, `src/shared/`, or `package.json`.
- Live browser walkthrough under `/vocab-builder/` (`#/place`) with real `public/lexicon/placement-probes.json`: **NOT VERIFIED** (`public/lexicon/placement-probes.json` is not yet present in this checkout).
- Full repo `npm run lint` / `npm test` / `npm run build`: **NOT VERIFIED** per isolation instructions while sibling subagents edit `src/features/study/` and `src/features/profile/`.

## E03 Status

- Story `3.1` (`src/domain/placement.ts`), Story `3.2` (`#/place` quiz flow & persistence), and Story `3.3` (resume/restart, non-destructive retake, missing-probes fallback, `Esc` exit guard) are all implemented and verified within their scopes. `E03` is fully built.
