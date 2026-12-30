---
title: "Keyboard-first #/place quiz flow, persistence & honest results"
ticket: story-placement-quiz-flow-persistence
status: built
interactive: false
review: "low"
baseline_revision: "208e4789e11d7e7381fae1a93cda5d0495d069f2"
---

# Result: Keyboard-first #/place quiz flow, persistence & honest results

Implemented the end-to-end keyboard-first placement experience (`src/features/placement/`) wired into `#/place` in `src/App.tsx`, connecting `src/domain/placement.ts`, `LexiconLoader.loadPlacementProbes()`, `StorageAdapter`, and `useKeyBindings`.

## Changed Files

- [adapter.ts](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/placement/adapter.ts) — wire-to-domain probe adapter (`formatTierId`, `toDomainPartOfSpeech`), safe non-baseline seed filter, completed `PlacementRun` builder, and duration/tier/percent formatters
- [BandConfidenceChart.tsx](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/placement/BandConfidenceChart.tsx) — accessible inline SVG knowledge curve (70% threshold line, starting frontier highlight) and per-tier `<progress>` bar breakdown
- [placement.css](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/placement/placement.css) — light/dark semantic styles using existing `src/index.css` custom properties
- [PlacementView.tsx](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/placement/PlacementView.tsx) — lazy probe loading, keyboard-only flow (`1`–`3`, `1`–`4`, `Enter`/`Space`, `Esc`), active-quiz shell shortcut guard (`h`/`p`/`s`/`d`/`b`), focus management, append-only `ReviewEvent` persistence, completed `PlacementRun` + safe `known_baseline` bulk-save, inline write-error retry with idempotent event IDs & per-step flags, and honest Brysbaert et al. (2016) results screen
- [index.ts](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/placement/index.ts) — barrel exports for `PlacementView` and adapter helpers
- [PlacementView.test.tsx](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/placement/PlacementView.test.tsx) — 9 unit & integration tests (`fake-indexeddb` + mocked `LexiconLoader`) covering `E03-REQ-11`–`E03-REQ-17`
- [App.tsx](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/App.tsx) — wired `#/place` to `<PlacementView storage={storage} lexicon={lexicon} onExit={() => onNavigate('/')} />` with optional `lexicon?: LexiconLoader` prop; preserved `#/profile` `<BackupPanel storage={storage} />` and all other routes

## Rulings

- Ruling: Guarded `AppShell` navigation shortcuts (`h`/`p`/`s`/`d`/`b`) inside `PlacementView` via a capture-phase `keydown` listener calling `event.preventDefault()` only during active quiz phases (`question`, `spot_check_feedback`, `saving`, `save_error`) — keeps `src/shared/` completely untouched and preserves `App.test.tsx` shell shortcut navigation from `intro`/`results`/`load_error` — cost if wrong is negligible; Story `3.3` can reuse the same `isQuizActive` guard when adding the `Esc` confirm modal.
- Ruling: Kept `loadPlacementProbes()` as the sole lazy lexicon request during placement (no `loadManifest()` or `loadShard()` calls) — satisfies `E03-REQ-11` in one HTTP request under `/vocab-builder/lexicon/` and works even when `manifest.json` is absent — cost if wrong is adding optional manifest tier labels in Story `3.3` if custom tier names are later introduced.
- Ruling: Tracked `runSaved` / `baselineSaved` flags and generated event `id` once before calling `appendReviewEvent` — guarantees retries after `{ ok: false, error }` never duplicate `ReviewEvent` rows or re-save an already-persisted `PlacementRun` — cost if wrong is negligible.
- Ruling: Moved the phase-transition focus `useEffect` directly below `useKeyBindings(keyBindings)` — ensures key bindings for the new phase are registered before focus moves to the active heading — cost if wrong is none.
- Ruling: Preserved existing `<h1>Placement Quiz</h1>` heading on `#/place` — keeps `src/test/App.test.tsx` passing untouched.
- Ruling: Skipped `tickets.py mark` and `git` commands to respect strict isolation constraints while concurrent subagents run.

## Verification & AC Proof

| ID | Implementation | Executed Test / Command | Observed Result |
| --- | --- | --- | --- |
| E03-REQ-11 | `PlacementView.tsx` (`fetchAndAdaptProbes`), `adapter.ts` (`adaptPlacementProbes`) | `PlacementView.test.tsx` (`loads placement-probes.json lazily...`) | Passed (fetches only `/vocab-builder/lexicon/placement-probes.json`; zero `loadShard` calls) |
| E03-REQ-12 | `PlacementView.tsx` (`useKeyBindings` + `guardShellShortcuts`) | `PlacementView.test.tsx` (`completes the entire quiz via keyboard only...`, `exits active quiz cleanly on Escape...`) | Passed (zero mouse clicks; `h`/`s` ignored mid-quiz; `Esc` exits to `#/`) |
| E03-REQ-13 | `PlacementView.tsx` (`spot_check` & `spot_check_feedback` phases) | `PlacementView.test.tsx` (both passing and failing spot-check runs) | Passed (4 unique options, inline `Correct`/`Not quite` + definition, `Enter`/`Space` advance) |
| E03-REQ-14 | `PlacementView.tsx` (`executeEventSave`) | `PlacementView.test.tsx` (`fake-indexeddb` inspection) | Passed (1 event per item; matching `kind`, `placementRunId`, `lexemeId`, `responseMs >= 0`, boolean `correct`) |
| E03-REQ-15 (OKR-1) | `PlacementView.tsx` (`persistFinalization`), `adapter.ts` (`buildCompletedPlacementRun`, `filterSafeBaselineSeeds`) | `PlacementView.test.tsx` + `src/storage/boundaries.test.ts` | Passed (completed `PlacementRun` with `durationMs`, ranges, `startingTierId`, `bandConfidences`, `lexiconVersion`; pre-existing `recall` preserved; zero `localStorage`) |
| E03-REQ-16 (INV-3) | `PlacementView.tsx` (`results` phase), `BandConfidenceChart.tsx` | `PlacementView.test.tsx` (honest results + over-skip caution tests) | Passed (lemma/percentile ranges, SVG curve + `<progress>` bars, Brysbaert 2016 note, duration, over-skip summary & caution, `#/study` & `#/profile` links) |
| E03-REQ-17 | `PlacementView.tsx` (`pendingSave` retry state) | `PlacementView.test.tsx` (failed `appendReviewEvent`, `savePlacementRun`, `bulkSaveWordProgress`) | Passed (inline `role="alert"` error, state preserved, same event `id` retried, `savePlacementRun` not duplicated on retry) |

## Verification Commands

- `npx vitest run src/features/placement/ src/test/App.test.tsx src/storage/boundaries.test.ts`: exit `0` — `Test Files 3 passed (3)`, `Tests 20 passed (20)` (`boundaries.test.ts`: 5/5, `App.test.tsx`: 6/6, `PlacementView.test.tsx`: 9/9).
- `npx eslint src/features/placement/ src/App.tsx`: exit `0` — 0 errors, 0 warnings.
- `npm run lint` (full repo): exit `1` — 8 `react-hooks/refs` errors solely in concurrent WIP `src/features/study/StudyView.tsx` (untouched by this story); 0 errors in our files.
- `npm run typecheck`: exit `0` — `tsc --noEmit && tsc -p tsconfig.node.json --noEmit` passed cleanly.
- Live built static app browser walkthrough under `/vocab-builder/` (`#/place`): **NOT VERIFIED** (`public/lexicon/placement-probes.json` is not yet generated in this checkout).

## Notes for Story 3.3

- `PlacementView` already accepts `storage?: StorageAdapter` and `lexicon?: LexiconLoader` and isolates `NON_BASELINE_STAGES` / `filterSafeBaselineSeeds` in `src/features/placement/adapter.ts`.
- Story `3.3` can plug in:
  - Incremental `in_progress` `PlacementRun` checkpointing inside `executeEventSave` (and initial creation inside `startQuiz`).
  - `Resume` / `Start Over` intro prompt using `replayPlacementEvents` from `src/domain/placement.ts` against persisted `ReviewEvent` rows filtered by `placementRunId`.
  - Retake midpoint delta comparing the new completed run against the most recent prior `status === 'completed'` run.
  - `Esc` confirmation dialog (reusing `isQuizActive` and `guardShellShortcuts`) and HTTP 404 / Zod failure polish on `load_error`.
  - Note: in production, `createLexiconLoader()` already resolves `import.meta.env.BASE_URL` (`/vocab-builder/lexicon/`); in Vitest, tests pass `baseUrl: '/vocab-builder/lexicon/'` explicitly because Vitest defaults `BASE_URL` to `'/'`.
