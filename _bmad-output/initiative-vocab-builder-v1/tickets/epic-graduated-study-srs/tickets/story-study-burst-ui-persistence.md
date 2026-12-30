---
id: 2
type: story
title: "Keyboard-first #/study burst UI & IndexedDB persistence"
parent: epic-graduated-study-srs
covers: [E04-REQ-13, E04-REQ-14, E04-REQ-15, E04-REQ-16, E04-REQ-17, E04-REQ-18, E04-REQ-19, E04-REQ-20]
okrs: [OKR-2, OKR-3, OKR-5]
invariants: [INV-1, INV-2, INV-4, INV-5]
context:
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-graduated-study-srs/epic-graduated-study-srs.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-graduated-study-srs/tickets/story-srs-mastery-burst-queue.md
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/tickets/story-app-shell-routing-ci.md
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/tickets/story-domain-types-storage-adapter.md
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-sharded-lexicon-pipeline/tickets/story-lexicon-loader-schema-cache.md
  - src/storage/adapter.ts
  - src/lexicon/loader.ts
  - src/shared/useKeyBindings.ts
  - src/App.tsx
after: [1, "1.1", "1.2", "2.3"]
refined: true
hitl: false
risk: medium
---

# Keyboard-first #/study burst UI & IndexedDB persistence

## Description

Replaces the `#/study` placeholder route in `src/App.tsx` with the keyboard-first short-burst experience in `src/features/study/`:

- **Frontier resolution & launch:** Reads the latest completed `PlacementRun.startingTierId` via `StorageAdapter` (falling back to `tier-01` when unplaced), lazy-loads only the needed shard via `LexiconLoader`, and launches a burst with `Enter` or `Space`.
- **Card stages:** Renders the teach card (lemma, POS, definition(s), example sentence, register/domain tags, Greek/Latin roots when present, plus "Already know" skip), 4-option recognition multiple-choice (`1`–`4`), active-recall typed input (auto-focused, reveal-first-letter Hint button, accepted-with-typo/hint badges), and post-answer FSRS rating shortcuts (`1`–`4` with interval previews; `Enter` accepts suggested rating).
- **Persistence & completion summary:** Writes `StudySession` (`active` → `completed`), updated `WordProgress`, and append-only `ReviewEvent` rows (`responseMs`, `intervalDays`, `rating`, `correct`, `stageBefore`, `stageAfter`, `note`) through `StorageAdapter` only, with inline Retry recovery on write errors and a fast completion summary.

## Requirements

- **E04-REQ-13 (OKR-2) — `#/study` launch and lazy shard loading:** WHEN the learner opens `#/study`, the study view shall read the latest completed `PlacementRun.startingTierId` (falling back to `tier-01` when unplaced) via `StorageAdapter`, lazy-load only the active shard via `LexiconLoader`, display due count and active tier, and start a burst on `Enter` or `Space`.
- **E04-REQ-14 — Teach card display and skip action:** WHEN a burst presents an `introducing` word, the study card shall show lemma, part of speech, definition(s), example sentence (when present), register/domain tags (when present), and Greek/Latin roots (omitted cleanly when `roots` is empty), with keyboard actions to advance (`Enter`/`Space`) or mark "Already know" (`skip_known`).
- **E04-REQ-15 — Recognition check flow:** WHEN a burst presents a `recognition` item, the study card shall display a definition prompt with 4 lemma options selectable via keys `1`–`4`, show immediate correctness feedback, and advance on `Enter` or `Space`.
- **E04-REQ-16 — Active-recall input, feedback, and FSRS rating shortcuts:** WHEN a burst presents a `recall` or due `srs_review` item, the study view shall auto-focus the typed input (submit on `Enter`), expose a keyboard-reachable Hint button, show accepted-with-typo or hint-downgrade feedback, and display FSRS ratings `1`–`4` (`Again`/`Hard`/`Good`/`Easy`) with next-interval previews and `Enter` accepting the suggested rating.
- **E04-REQ-17 (OKR-2) — Full keyboard operability (`INV-5`):** The `#/study` flow shall operate entirely via `useKeyBindings` and standard focusable controls with zero mouse clicks required, suppressing single-key shortcuts while typing inside the active-recall input.
- **E04-REQ-18 (OKR-3, OKR-5) — Append-only persistence (`INV-1`):** WHEN a learner completes an item or finishes a burst, the study view shall persist `StudySession` (`active` → `completed` with `completedAt` and `durationMs`), updated `WordProgress`, and append-only `ReviewEvent` rows (carrying `responseMs`, `intervalDays`, `rating`, `correct`, `stageBefore`, `stageAfter`, `note`) solely through `StorageAdapter`.
- **E04-REQ-19 (OKR-2, OKR-5) — Burst completion summary:** WHEN the final item in a burst completes, `#/study` shall display completed count, accuracy, newly mastered count, struggled count, `durationMs`, and keyboard actions to start another burst, open `#/profile`, or return to `#/`.
- **E04-REQ-20 — Inline storage-write error recovery:** IF any `StorageAdapter` write returns `{ ok: false, error }`, THEN `#/study` shall keep the in-memory burst state, show an inline error message with a Retry action, and never write to `localStorage`.

## Invariants & Boundaries

- Binding invariants: `INV-1` (IndexedDB via `StorageAdapter`, zero `localStorage`), `INV-2` (static client bundle under `/vocab-builder/`, zero backend/LLM calls), `INV-4` (graduated mastery gate enforced via S1 engine), `INV-5` (full keyboard operability).
- Must not change: `src/storage/` Dexie implementation, `src/lexicon/` loader internals, `src/domain/types.ts`, or other routes (`#/`, `#/place`, `#/profile`, `#/bank`). Do not import `dexie` inside `src/features/study/`.
- Note: Pass optional `lexiconLoader?: LexiconLoader` prop to `App` / `StudyView` (matching existing `storage?: StorageAdapter` pattern in `src/App.tsx`) so tests inject mocks cleanly without globals.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E04-REQ-13 | Open `#/study` unplaced, or with completed `PlacementRun` (`startingTierId: 'tier-04'`) | Loads only `tier-01` (unplaced) or `tier-04` (placed); displays due count & tier label; `Enter`/`Space` launches burst | React Testing Library + mocked `LexiconLoader` |
| E04-REQ-14 | Teach card with full metadata vs `roots: []` / missing example | Renders lemma, POS, definition, example, tags, roots when present; omits empty sections cleanly; "Already know" logs `skip_known` | React Testing Library |
| E04-REQ-15 | Recognition item pressed with `1`–`4` then `Enter` | Instant right/wrong feedback, logs `recognition` `ReviewEvent`, advances stage/item | React Testing Library |
| E04-REQ-16 | Active-recall exact, typo (len >= 5), hint-used, and due `srs_review` | Input auto-focused; typo shows accepted-with-typo notice & caps rating at `Hard` (`2`); hint reveals first letter & caps rating at `Hard` (`2`); `1`–`4` displays interval previews; `Enter` submits/confirms suggested rating | React Testing Library |
| E04-REQ-17 | Typing letters `s`, `h`, `d`, `b`, `p` inside active-recall input; completing burst with keyboard only | No route navigation triggered while typing; full burst completes with zero pointer clicks | React Testing Library (`userEvent.keyboard`) |
| E04-REQ-18 | Complete burst against `fake-indexeddb` `DexieStorageAdapter` | `StudySession` has `status: 'completed'`, `durationMs >= 0`, `completedAt`; `ReviewEvent` rows carry `responseMs`, `intervalDays` (for `srs_review`), `rating`, `stageBefore`/`stageAfter`; zero `localStorage` writes | Integration test with `fake-indexeddb` |
| E04-REQ-19 | Finish last item in burst | Summary renders items completed, accuracy, mastered delta, struggled delta, elapsed duration, and Start Another / Profile / Home links | React Testing Library |
| E04-REQ-20 | Mock `saveWordProgress` or `appendReviewEvent` returning `{ ok: false, error }` | Inline error banner + Retry shown; in-memory item preserved; retry succeeds and persists cleanly | Negative React Testing Library test |

Verify: Run `npm test`, `npm run typecheck`, `npm run lint`, and `npm run build` on Node 24; confirm `#/study` completes a full seeded burst keyboard-only in React Testing Library with `fake-indexeddb`.

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-graduated-study-srs/epic-graduated-study-srs.md`, section Requirements
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-1`, `AD-2`, `AD-3`, `AD-5`, `AD-6`, `AD-8`
- dependency — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-graduated-study-srs/tickets/story-srs-mastery-burst-queue.md`, section Requirements
- dependency — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/tickets/story-app-shell-routing-ci.md`, section Requirements
- dependency — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/tickets/story-domain-types-storage-adapter.md`, section Requirements
- dependency — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-sharded-lexicon-pipeline/tickets/story-lexicon-loader-schema-cache.md`, section Requirements
- contract — `src/storage/adapter.ts`, `src/lexicon/loader.ts`, `src/shared/useKeyBindings.ts`, `src/App.tsx`

## Notes

- Assumption: For teach-card "Already know" (`skip_known`), shortcut `k` (active only when not typing in an input) plus a focusable button gives fast zero-mouse triage without colliding with shell navigation shortcuts (`h`, `p`, `s`, `d`, `b` in `src/shared/routes.ts`).
- Assumption: Recognition prompts show definition + POS and ask the learner to pick the matching lemma (`1`–`4`), minimizing reading time per burst item (`OKR-2`).
- Assumption: Missing/invalid shard recovery, multi-shard due-review loading, reload resume, `Esc` exit guard, and overdue-backlog banners are intentionally sequenced into Story `3` so this story stays focused and reviewable.
