---
id: 2
type: story
title: "Keyboard-first #/place quiz flow, persistence & honest results"
parent: epic-adaptive-placement-quiz
covers: [E03-REQ-11, E03-REQ-12, E03-REQ-13, E03-REQ-14, E03-REQ-15, E03-REQ-16, E03-REQ-17]
okrs: [OKR-1]
invariants: [INV-1, INV-2, INV-3, INV-5]
context:
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-adaptive-placement-quiz/epic-adaptive-placement-quiz.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/tickets/story-app-shell-routing-ci.md
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/tickets/story-domain-types-storage-adapter.md
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-sharded-lexicon-pipeline/tickets/story-lexicon-loader-schema-cache.md
  - src/storage/adapter.ts
  - src/shared/useKeyBindings.ts
  - src/App.tsx
after: [1, "1.1", "1.2", "2.3"]
refined: true
hitl: false
risk: medium
---

# Keyboard-first #/place quiz flow, persistence & honest results

## Description

Wires the end-to-end keyboard-first placement experience (`src/features/placement/`) into `App.tsx`'s `#/place` route, connecting `LexiconLoader` (`2.3`), `useKeyBindings` (`1.1`), `StorageAdapter` (`1.2`), and the pure placement engine (Story `1`).

**Key outcomes:**
- **Keyboard-only quiz UX (`INV-5`):** Loads `placement-probes.json` lazily under `/vocab-builder/`, guides the learner through intro → `Know / Unsure / Don't know` self-report items (`1`/`2`/`3`) → 4-option multiple-choice sanity checks (`1`–`4` + `Enter`/`Space`) using centralized `useKeyBindings` (`AD-8`).
- **Local-first persistence (`INV-1`, `AD-2`, `AD-5`):** Appends immutable `ReviewEvent` rows on every answer, persists completed `PlacementRun` with `durationMs` (`OKR-1`), bulk-saves eligible `known_baseline` `WordProgress` rows, and surfaces inline retry errors if any storage call fails.
- **Honest results & handoff (`INV-3`):** Displays estimated lemma/percentile ranges, per-tier band confidence bars/curve, Brysbaert et al. (2016) benchmark note, completion duration, over-skip sanity-check summary, and keyboard-accessible links to `#/study` and `#/profile`.

## Requirements

- **E03-REQ-11 — `#/place` lazy probe loading:** WHEN the learner opens `#/place`, the placement feature wired into `App.tsx` shall fetch `placement-probes.json` (and manifest tier metadata when available) through `LexiconLoader` relative to `/vocab-builder/` without downloading all tier shards (`INV-2`, `AD-3`).
- **E03-REQ-12 — Keyboard-only quiz controls:** The placement screen shall allow starting placement, answering self-report probes (`1` Know, `2` Unsure, `3` Don't know), answering multiple-choice sanity checks (`1`–`4`), advancing (`Enter` / `Space`), and triggering exit (`Esc`) using keyboard inputs only via `useKeyBindings` (`INV-5`, `AD-8`).
- **E03-REQ-13 — Multiple-choice sanity-check UI:** WHEN the placement engine schedules a `placement_spot_check` item, the placement UI shall present the target word with four deterministic definition options, show brief inline correctness feedback after selection, and advance by keyboard without revealing upcoming items.
- **E03-REQ-14 — Append-only `ReviewEvent` persistence:** WHEN the learner submits any self-report response or sanity-check answer, the placement flow shall append an immutable `ReviewEvent` (`placement_know`, `placement_unsure`, `placement_dont_know`, or `placement_spot_check`) carrying `placementRunId`, `lexemeId`, `responseMs`, and `correct` (for sanity checks) via `StorageAdapter` (`INV-1`, `AD-2`, `AD-5`).
- **E03-REQ-15 (OKR-1) — Completed run and baseline seeding persistence:** WHEN placement finishes, the placement flow shall persist the completed `PlacementRun` (`durationMs`, `itemCount`, estimated ranges, `startingTierId`, `bandConfidences`, `lexiconVersion`) and bulk-save eligible `known_baseline` `WordProgress` rows via `StorageAdapter` without referencing `localStorage` (`INV-1`, `AD-2`, `OKR-1`).
- **E03-REQ-16 — Honest results view and handoff:** WHEN placement finishes, the placement results view shall display the estimated lemma range, estimated percentile range, per-tier confidence curve, Brysbaert et al. (2016) benchmark note (`INV-3`), completion duration (`OKR-1`), over-skip sanity-check summary, and keyboard-accessible links to `#/study` and `#/profile`.
- **E03-REQ-17 — Storage write error surfacing:** IF saving a `PlacementRun`, `ReviewEvent`, or `WordProgress` batch returns `{ ok: false, error }` from `StorageAdapter`, THEN the placement UI shall show an actionable inline error message and retain current in-memory run state for retry.

## Invariants & Boundaries

- Binding invariants: `INV-1` (all persistence via `StorageAdapter`, zero `localStorage`), `INV-2` (static `/vocab-builder/` fetches only, zero backend/secrets), `INV-3` (estimated ranges + Brysbaert et al. 2016 assumptions, never exact population percentiles), `INV-5` (full keyboard operability).
- Must not change: `src/domain/types.ts`, `src/storage/`, `src/lexicon/`, `src/shared/useKeyBindings.ts`, or non-`/place` routes in `src/App.tsx`.
- Out of scope: Reload resume/restart of `in_progress` runs, retake midpoint delta, full missing-probes HTTP 404 fallback UI, and `Esc` confirmation dialog (Story `3`); ongoing study bursts (`E04`); profile dashboard (`E05`).

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E03-REQ-11 | Render `#/place` with mocked `LexiconLoader` | Loads `placement-probes.json` (and manifest if requested) only; zero tier shard fetches | React Testing Library (`vi.fn()`) |
| E03-REQ-12 | Complete entire quiz using only keyboard events (`Enter`, `1`–`4`, `Space`) | Starts, answers probes & sanity checks, advances, reaches results with zero mouse clicks | React Testing Library keyboard test |
| E03-REQ-13 | Reach scheduled `placement_spot_check` item | Renders 4 unique definition options; shows inline correct/incorrect feedback; advances on `Enter`/`Space` | React Testing Library |
| E03-REQ-14 | Inspect `ReviewEvent` rows via `fake-indexeddb` after quiz | One immutable row per answer with matching `kind`, `placementRunId`, `lexemeId`, `responseMs >= 0`, and `correct` boolean on spot checks | Integration test (`fake-indexeddb`) |
| E03-REQ-15 | Inspect `PlacementRun` and `WordProgress` rows after completion | Completed run stores `durationMs`, `itemCount`, ranges, `startingTierId`, `bandConfidences`; `known_baseline` rows seeded; zero `localStorage` calls | Integration test + `boundaries.test.ts` |
| E03-REQ-16 | Inspect rendered results screen | Shows lemma & percentile ranges (never exact single percentile), per-tier confidence bars/curve, Brysbaert (2016) note, duration, over-skip summary, `#/study` & `#/profile` links | React Testing Library |
| E03-REQ-17 | Mock `StorageAdapter` returning `{ ok: false, error }` on append/save | Inline error alert shown, run state preserved, retry succeeds cleanly without duplicate corruption | Negative React Testing Library test |

Verify: Run `npm run typecheck && npm test && npm run build` (Node 24) and confirm all `#/place` keyboard-flow, `fake-indexeddb` persistence, honest-results, and negative storage-error tests pass, then inspect `#/place` in the built static app with keyboard navigation only.

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-adaptive-placement-quiz/epic-adaptive-placement-quiz.md`, section Requirements
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-1`, `AD-2`, `AD-3`, `AD-5`, `AD-7`, `AD-8`
- dependency — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/tickets/story-app-shell-routing-ci.md`, section Requirements (`E01-REQ-03`, `E01-REQ-05` routing & `useKeyBindings`)
- dependency — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/tickets/story-domain-types-storage-adapter.md`, section Requirements (`E01-REQ-11`–`E01-REQ-14` `StorageAdapter`)
- dependency — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-sharded-lexicon-pipeline/tickets/story-lexicon-loader-schema-cache.md`, section Requirements (`E02-REQ-19` `loadPlacementProbes()`)

## Notes

- Assumption: No `ux-epic` or `ux-system` exists yet; use clean, minimal accessible semantic HTML/CSS (buttons with visible key hints, `<progress>` / SVG confidence curve, `aria-live` feedback) consistent with `src/shared/AppShell.tsx` until Sally runs `ux-system`.
- Assumption: When bulk-seeding `known_baseline` `WordProgress` rows on completion, skip any existing record whose stage is already beyond baseline (`introducing`, `recognition`, `recall`, `mastered`, `struggled`) so `S2` stays safe ahead of `S3`'s full retake lifecycle.
- Note: Do not import `dexie` directly anywhere in `src/features/placement/`; accept a `StorageAdapter` (and `LexiconLoader`) prop with sensible default production instances so tests inject `fake-indexeddb` and mocked loaders cleanly.
- Note: Map `E02` `placement-probes.json` entries to Story `1`'s `PlacementProbe` shape in a tiny adapter inside `src/features/placement/` if field names differ.
