---
id: 3
type: story
title: "Placement resume/restart, non-destructive retake & missing-probes fallback"
parent: epic-adaptive-placement-quiz
covers: [E03-REQ-18, E03-REQ-19, E03-REQ-20, E03-REQ-21, E03-REQ-22, E03-REQ-23]
okrs: [OKR-1]
invariants: [INV-1, INV-2, INV-5]
context:
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-adaptive-placement-quiz/epic-adaptive-placement-quiz.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-adaptive-placement-quiz/tickets/story-placement-quiz-flow-persistence.md
after: [2]
refined: true
hitl: false
risk: medium
---

# Placement resume/restart, non-destructive retake & missing-probes fallback

## Description

Hardens the `#/place` lifecycle built in Story `2` for real daily use: safe mid-run resume/restart across reloads, non-destructive retake preserving study history and reporting repeat-calibration drift (`OKR-1`), graceful fallback when `placement-probes.json` is not yet built or fails validation, and keyboard-guarded exit confirmation (`Esc`, `INV-5`).

**Key outcomes:**
- **Resume & restart safety:** Persists updated `in_progress` `PlacementRun` checkpoints after every answer so reloading `#/place` lets the learner `Resume` seamlessly from persisted `ReviewEvent` rows or `Start Over` (marking the prior run `abandoned`).
- **Non-destructive retake (`OKR-1`):** Retaking placement appends a new `PlacementRun`, never deletes historical runs/events or overwrites studied `WordProgress` stages (`introducing`/`recognition`/`recall`/`mastered`/`struggled`), and displays the estimated lemma midpoint percentage delta against the prior completed run.
- **Missing-probes fallback & exit guard:** Renders an actionable fallback screen (`Retry`, `Go to Study`, `Back to Home`) if `placement-probes.json` returns 404/network/validation errors — without creating empty `PlacementRun` records — and intercepts mid-run `Esc` with a keyboard-accessible confirm/cancel exit prompt.

## Requirements

- **E03-REQ-18 — Incremental in-progress checkpointing:** WHEN the learner answers a probe during an active run, the placement flow shall persist the updated `in_progress` `PlacementRun` snapshot via `StorageAdapter`.
- **E03-REQ-19 — Reload resume prompt:** WHEN the learner opens `#/place` with an existing `in_progress` `PlacementRun`, the placement UI shall offer keyboard-accessible `Resume` and `Start Over` actions restoring answered state from persisted `ReviewEvent` rows.
- **E03-REQ-20 — Explicit abandon and clean restart:** WHEN the learner chooses `Start Over` on an `in_progress` run, the placement flow shall mark the prior `PlacementRun` as `abandoned`, preserve its append-only `ReviewEvent` rows, and start a fresh `PlacementRun` with a new UUID.
- **E03-REQ-21 (OKR-1) — Non-destructive retake and calibration delta:** WHEN the learner completes a retake placement run after an earlier completed run, the placement flow shall preserve prior `PlacementRun` and `ReviewEvent` records, leave non-baseline `WordProgress` stages (`introducing`, `recognition`, `recall`, `mastered`, `struggled`) untouched, and display the midpoint percentage delta against the prior completed run (`OKR-1`).
- **E03-REQ-22 — Missing or invalid probes fallback:** IF `placement-probes.json` is missing (HTTP 404), fails to fetch, or fails Zod/engine validation, THEN the `#/place` screen shall render a clear fallback message with keyboard-accessible `Retry`, `Go to Study`, and `Back to Home` controls without writing an empty `PlacementRun`.
- **E03-REQ-23 — Mid-run exit guard and focus management:** WHEN the learner presses `Esc` during an active placement run, the placement UI shall present a keyboard-accessible confirm/cancel exit prompt before abandoning or navigating away, while managing focus predictably across screen transitions (`INV-5`).

## Invariants & Boundaries

- Binding invariants: `INV-1` (append-only `ReviewEvent` and `PlacementRun` state persisted solely through `StorageAdapter`, zero `localStorage`), `INV-2` (graceful static-asset failure with zero backend fallback calls), `INV-5` (full keyboard operability including focus restoration and `Esc` guard).
- Must not change: Pure estimator math (`src/domain/placement.ts` beyond Story `1`'s replay helper if needed), `src/storage/`, `src/lexicon/`, or non-`/place` routes.
- Out of scope: Study burst implementation (`E04`), profile dashboard visualization (`E05`), and offline PWA caching (post-v1).

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E03-REQ-18 | Answer 3 probes in active run and inspect `StorageAdapter` | `in_progress` `PlacementRun` updated with `itemCount = 3` and matching timestamps | Integration test (`fake-indexeddb`) |
| E03-REQ-19 | Unmount and remount `#/place` with saved `in_progress` run + 3 `ReviewEvent` rows | Shows `Resume` / `Start Over`; choosing `Resume` continues at probe 4 with zero duplicate events | React Testing Library + `fake-indexeddb` |
| E03-REQ-20 | Choose `Start Over` on `in_progress` run | Prior run transitions to `status: 'abandoned'`; prior `ReviewEvent` rows preserved; new run gets fresh UUID | Integration test (`fake-indexeddb`) |
| E03-REQ-21 | Seed prior completed run + `mastered`/`struggled`/`learning` words, then complete retake | Both runs & all events preserved; non-baseline stages untouched; results show midpoint `%` delta vs. prior run | Integration test (`fake-indexeddb`) |
| E03-REQ-22 | Mock `loadPlacementProbes()` returning HTTP 404, network error, and invalid pool; then succeed on `Retry` | Shows fallback with `Retry`, `Go to Study`, `Back to Home`; zero `PlacementRun` rows written; `Retry` starts quiz cleanly | Negative React Testing Library test |
| E03-REQ-23 | Press `Esc` mid-run, choose Cancel, then press `Esc` and confirm exit | Cancel stays on active item with restored focus; Confirm marks run `abandoned` and navigates home | React Testing Library keyboard test |

Verify: Run `npm run typecheck && npm test && npm run build` (Node 24) and confirm all resume, restart, non-destructive retake, missing-probes fallback, and `Esc` exit-guard tests pass cleanly alongside Stories `1` and `2`.

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-adaptive-placement-quiz/epic-adaptive-placement-quiz.md`, section Requirements
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-2`, `AD-5`, `AD-7`, `AD-8`
- dependency — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-adaptive-placement-quiz/tickets/story-placement-quiz-flow-persistence.md`, section Requirements

## Notes

- Note: Notice `OKR-1` Excellent asks that repeat calibration estimates stay within `±10%`; surfacing the midpoint percentage delta on retake results makes this directly observable by the owner without needing `E05` first.
- Note: On `Missing or invalid probes fallback`, avoid automatically firing backend retries or writing synthetic fallback probes to IndexedDB — simply show clear messaging so `#/place` works safely before `E02` ships `public/lexicon/placement-probes.json` or if static assets fail to load.
- Assumption: Focus moves to the primary heading/prompt (`tabIndex={-1}`) on phase transitions (`intro` → `resume-prompt` → `question` → `spot-check-feedback` → `exit-confirm` → `results` / `fallback`), consistent with `AppShell`'s route focus pattern.
