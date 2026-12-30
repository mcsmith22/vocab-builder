---
id: 3
type: story
title: "Burst reload recovery, Esc exit guard, backlog cap UX & missing-shard fallbacks"
parent: epic-graduated-study-srs
covers: [E04-REQ-21, E04-REQ-22, E04-REQ-23, E04-REQ-24, E04-REQ-25, E04-REQ-26]
okrs: [OKR-2, OKR-3, OKR-5]
invariants: [INV-1, INV-2, INV-4, INV-5]
context:
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-graduated-study-srs/epic-graduated-study-srs.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-graduated-study-srs/tickets/story-study-burst-ui-persistence.md
  - src/storage/adapter.ts
  - src/lexicon/loader.ts
  - src/shared/useKeyBindings.ts
after: [2]
refined: true
hitl: false
risk: medium
---

# Burst reload recovery, Esc exit guard, backlog cap UX & missing-shard fallbacks

## Description

Hardens `#/study` for real daily use across reloads, interrupted bursts, large overdue backlogs, and missing or partial lexicon shards:

- **Shard & frontier resilience:** Surfaces actionable recovery when `manifest.json` or an active shard fails to load (zero empty `StudySession` rows), lazily fetches only the distinct earlier-tier shards referenced by due reviews with fault isolation, and rolls over cleanly across exhausted tiers to an "All caught up" state.
- **Session continuity:** Detects an `active` `StudySession` on reload to offer keyboard-operable **Resume** (reconstructing remaining items deterministically from `getReviewEventsBySession` without changing `src/domain/types.ts`) or **Start Fresh**, and guards `Esc` mid-burst with an inline confirmation prompt that preserves completed item progress.
- **Backlog pressure transparency:** Displays a non-blocking banner whenever total due reviews exceed `maxDueReviewsPerBurst`, including a burnout warning above `100` overdue reviews, reassuring the learner that new frontier words remain reserved.

## Requirements

- **E04-REQ-21 — Missing or invalid shard fallback:** IF `LexiconLoader` fails to fetch or validate `manifest.json` or the active frontier shard, THEN `#/study` shall render an inline recovery screen with Retry, `#/place`, and `#/` actions without creating an empty `StudySession` row.
- **E04-REQ-22 — Multi-shard due-review loading and fault isolation:** WHEN due reviews reference lexemes in earlier tiers not yet cached, `#/study` shall lazily fetch only those distinct tier shards and isolate any single failed review shard with a notice without crashing healthy burst items.
- **E04-REQ-23 — Frontier rollover and all-caught-up state:** WHEN the active tier contains zero remaining unseen words, `#/study` shall advance frontier selection to the next tier in `manifest.json`, and when zero due reviews and zero unseen words remain across all tiers, render an "All caught up" state with the next scheduled due timestamp and zero empty `StudySession` rows.
- **E04-REQ-24 — Unfinished burst reload recovery:** WHEN the learner opens `#/study` while an `active` `StudySession` exists in IndexedDB, `#/study` shall offer keyboard-operable **Resume** (rebuilding the remaining queue deterministically via `getReviewEventsBySession` without changing `src/domain/types.ts`) and **Start Fresh** (marking the prior session `abandoned` while keeping persisted `ReviewEvent` and `WordProgress` rows).
- **E04-REQ-25 — `Esc` mid-burst exit guard (`INV-5`):** WHEN the learner presses `Esc` during an active burst, `#/study` shall render an inline confirmation prompt (Keep Studying / Save & Exit) with deterministic focus movement, and on confirmation mark the session `abandoned` while retaining all previously graded progress.
- **E04-REQ-26 (OKR-5) — Backlog cap banner and burnout signal:** WHEN total due reviews exceed `maxDueReviewsPerBurst`, `#/study` shall display a non-blocking banner showing total overdue count, reserved new-word slots, and a burnout warning whenever overdue reviews exceed `100`.

## Invariants & Boundaries

- Binding invariants: `INV-1` (IndexedDB via `StorageAdapter`, zero `localStorage`), `INV-2` (static client bundle under `/vocab-builder/`), `INV-4` (graduated mastery gate unchanged), `INV-5` (full keyboard operability with predictable focus management).
- Must not change: `src/domain/types.ts` schema (reload resume derives remaining items solely from `StudySession`, `WordProgress`, and `getReviewEventsBySession`), `src/storage/` DB version, or `src/lexicon/` loader internals.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E04-REQ-21 | Mock `loadManifest` / `loadShard` returning `HTTP_ERROR` (404) or `SCHEMA_ERROR` | Inline recovery with Retry, `#/place`, `#/`; `listStudySessions()` remains empty; Retry succeeds once fixed | React Testing Library |
| E04-REQ-22 | Due reviews spanning `tier-01`, `tier-02`, and active `tier-03`; `tier-02` fails | Calls `loadShard` once per distinct needed tier only; skips unavailable `tier-02` items with inline notice; healthy `tier-01`/`tier-03` items still run | React Testing Library |
| E04-REQ-23 | Active tier 100% `known_baseline`/`mastered`; then all tiers exhausted with future `due` | First rolls over to next tier; when all exhausted renders "All caught up" with earliest next `due` date and zero empty `StudySession` rows | React Testing Library |
| E04-REQ-24 | Seed `active` `StudySession` (3 of 10 done) + 3 `ReviewEvent` rows; mount `#/study` | Shows Resume / Start Fresh; Resume queues remaining items excluding already-done lexemes; Start Fresh marks prior session `abandoned` and keeps all 3 `ReviewEvent` rows | Integration test with `fake-indexeddb` |
| E04-REQ-25 | Press `Esc` mid-burst → Keep Studying; press `Esc` → Save & Exit | Focus moves to confirmation; Keep Studying restores burst & focus; Save & Exit marks session `abandoned`, keeps graded `WordProgress`/`ReviewEvent` rows, returns to idle/home | React Testing Library (`userEvent.keyboard`) |
| E04-REQ-26 | Seed `12` due reviews (capped) and `105` overdue reviews (burnout threshold) | Banner displays overdue count + reserved new-word slots; `105` triggers burnout warning while still allowing burst launch | React Testing Library |

Verify: Run `npm test`, `npm run typecheck`, `npm run lint`, and `npm run build` on Node 24; confirm all S2 and S3 `#/study` flows and negative recovery paths pass with zero warnings.

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-graduated-study-srs/epic-graduated-study-srs.md`, section Requirements
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-2`, `AD-3`, `AD-5`, `AD-6`, `AD-8`
- dependency — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-graduated-study-srs/tickets/story-study-burst-ui-persistence.md`, section Requirements
- contract — `src/storage/adapter.ts`, `src/lexicon/loader.ts`, `src/shared/useKeyBindings.ts`

## Notes

- Assumption: On **Resume**, the remaining item target equals `Math.max(0, activeSession.dueReviewCount + activeSession.newWordCount - activeSession.completedItemCount)`; if `0` items remain (e.g., tab closed right before finalizing summary), Resume completes the session cleanly instead of looping.
- Assumption: Focus returns to the active card's primary interactive element (typed input on recall, option container on recognition, primary button on teach card) after dismissing the `Esc` guard or recovering from an inline error banner.
