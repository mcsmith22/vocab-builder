---
title: "Keyboard-first #/study burst UI & IndexedDB persistence"
ticket: story-study-burst-ui-persistence
status: built
interactive: false
review: "none"
baseline_revision: "NO_VCS"
---

# Result — E04 Story 4.2 (`src/features/study/`)

## Summary

- Built the keyboard-first `#/study` short-burst UI inside `src/features/study/` without touching `src/App.tsx` or any sibling feature/domain/storage/lexicon folder (concurrent isolation for Stories `3.2` and `5.2`).
- Exported `<StudyView storage={...} lexicon={...} onNavigate={...} />` (plus optional `now` and `burstSize` props for deterministic testing) from [index.ts](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/index.ts).
- **Files created:**
  - [helpers.ts](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/helpers.ts) — pure tier resolution (`resolveStartingTierId` falling back to `tier-01`), labels/formatters, `resolveInitialCardMode`, and `collectExtraDueTierIds`.
  - [study.css](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/study.css) — accessible theme-aware CSS aligned with `src/index.css` variables.
  - [StudyView.tsx](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/StudyView.tsx) — full keyboard-first burst UI with teach card, 4-option recognition (`1`–`4`), auto-focused active-recall input + Hint button (`revealFirstLetterHint`, capped at `Hard` / `2`), accepted-with-typo notice (capped at `Hard` / `2`), FSRS rating shortcuts (`1`–`4` with interval previews; `Enter` confirms suggested rating), inline `Esc` exit guard, completion summary, append-only `ReviewEvent`/`WordProgress`/`StudySession` persistence via `StorageAdapter`, and idempotent inline Retry on write failures.
  - [index.ts](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/index.ts) — barrel export for `src/App.tsx` wiring.
  - [StudyView.test.tsx](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/features/study/StudyView.test.tsx) — 12 Vitest + RTL tests using mocked `LexiconLoader` + `fake-indexeddb`-backed `DexieStorageAdapter`.

## Isolation & Contract Notes

- Zero `dexie` imports outside `src/storage/`, zero `localStorage` references, verified by `src/storage/boundaries.test.ts` (5/5 passed).
- `src/App.tsx` wiring left to coordinator:
  ```tsx
  import { StudyView } from './features/study/index.ts';
  // inside switch case '/study':
  return <StudyView storage={storage} lexicon={lexicon} onNavigate={navigate} />;
  ```
- **Ruling:** Included minimal, clean `Esc` exit guard, missing/empty-shard fallbacks (without creating empty `StudySession` rows), and isolated multi-shard due-review loading inside `StudyView.tsx`.
- **Ruling:** Avoided `react-hooks/set-state-in-effect` and `react-hooks/refs` ESLint errors cleanly by running async loading inside `useEffect` with `cancelled` guard + `reloadToken`, and returning literal key-binding arrays from `useMemo` instead of mutating via `.push`/`.map` over ref-closing handlers.
- **Ruling:** New words progress inside a burst through `teach` → `recognition` → `recall` (skipping directly out on `k` / `skip_known`), ensuring `INV-4` graduated progression with zero premature `mastered` state.

## Verification & AC Proof

| Check | Command | Observed Result |
| --- | --- | --- |
| ESLint (`src/features/study/`) | `npx eslint src/features/study/` | PASS — exit code 0, 0 errors, 0 warnings |
| Unit & integration tests | `npx vitest run src/features/study/ src/storage/boundaries.test.ts` | PASS — exit code 0, 2 files, 17/17 tests passed (`boundaries.test.ts` 5/5, `StudyView.test.tsx` 12/12) |
| TypeScript check | `npx tsc --noEmit` | PASS — exit code 0, 0 errors |
| Live `#/study` route in `App.tsx` | Deferred until coordinator wires `src/App.tsx` | NOT VERIFIED (isolation constraint prevented editing `src/App.tsx`) |

| Requirement | Coverage in `StudyView.test.tsx` | Result |
| --- | --- | --- |
| E04-REQ-13 | Unplaced `tier-01` fallback + latest completed `PlacementRun.startingTierId: 'tier-04'` lazy shard load + `Enter` launch | PASS |
| E04-REQ-14 | Full metadata teach card, omitted empty `roots`/`example`/tags, `k` `skip_known` → `known_baseline` | PASS |
| E04-REQ-15 | 4-option recognition (`1`–`4`), immediate feedback, `recognition` `ReviewEvent`, `Enter` advance | PASS |
| E04-REQ-16 | Auto-focused recall input, exact match, len>=5 typo cap (`Hard`/2), Hint reveal (`p____________`) & cap (`Hard`/2), due `srs_review` promoting `recall` → `mastered` | PASS |
| E04-REQ-17 | Typing `shdbp` in input does not trigger `AppShell` navigation; full keyboard-only burst completion | PASS |
| E04-REQ-18 | `fake-indexeddb` `DexieStorageAdapter` persistence of `StudySession`, `WordProgress`, `ReviewEvent` (`responseMs`, `intervalDays`, `rating`, `stageBefore`/`stageAfter`); zero `localStorage` calls | PASS |
| E04-REQ-19 | Summary screen with completed count, accuracy, mastered, struggled, `durationMs`, links to `#/profile`, `#/`, Start Another Burst | PASS |
| E04-REQ-20 | Simulated `saveWordProgress` + `appendReviewEvent` failures keep state, show inline `role="alert"` + Retry, and skip already-saved writes on retry (`toHaveBeenCalledTimes(2)`) | PASS |
| Story 4.3 hooks | Missing shard fallback (no empty session), `Esc` exit guard (Keep Studying / Save & Exit → `abandoned`), isolated extra due-review shard failure notice | PASS |

## Notes for Story `4.3`

Already included in `StudyView.tsx`:
- Missing/invalid frontier shard recovery with Retry, `#/place`, and `#/` (zero empty `StudySession` rows).
- Empty / "All caught up" state (zero empty `StudySession` rows).
- `Esc` mid-burst exit guard marking the session `abandoned` while preserving completed progress.
- Multi-shard due-review loading with per-shard error isolation notice.

Still remaining for Story `4.3`:
- **Reload recovery (`E04-REQ-24`):** Detect an existing `active` `StudySession` on load and offer keyboard-operable **Resume** (rebuilding remaining queue via `getReviewEventsBySession`) vs **Start Fresh** (marking prior session `abandoned`).
- **Frontier rollover (`E04-REQ-23`):** Advance automatically to the next tier in `manifest.json` when the active tier has zero remaining unseen words, and show the next scheduled due timestamp in the "All caught up" state.
- **Overdue-backlog cap banner (`E04-REQ-26`):** Non-blocking banner when `burst.backlogCapped` is true (displaying `totalDueCount`, `reservedNewSlots`, and a burnout warning when `totalDueCount > 100`).
