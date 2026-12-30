---
id: 2
type: story
title: "Canonical domain types & Dexie StorageAdapter"
parent: epic-app-shell-storage-ci
covers: [E01-REQ-10, E01-REQ-11, E01-REQ-12, E01-REQ-13, E01-REQ-14, E01-REQ-15]
okrs: [OKR-5]
invariants: [INV-1]
context:
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/epic-app-shell-storage-ci.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
after: [1]
refined: true
hitl: false
risk: high
---

# Canonical domain types & Dexie StorageAdapter

## Description

Establishes the single canonical TypeScript domain contract (`src/domain/types.ts`) and implements local-first IndexedDB persistence via Dexie v4 behind a narrow async `StorageAdapter` port (`src/storage/`).

**Key outcomes:**
- **Pure domain types:** Defines `Lexeme`, `Tier`, `LexiconManifest`, `PlacementRun`, `WordProgress`, `StudySession`, `ReviewEvent` (replacing legacy PRD `StudyEvent`/`ReviewLog` prose per `AD-5`), `ProfileSnapshot`, and `BackupBundle` with zero React, Dexie, or DOM imports.
- **Decoupled persistence:** Exposes `StorageAdapter` CRUD and append-only `ReviewEvent` / completed-`StudySession` query methods backed by Dexie v4 and typed `{ ok: true, value } | { ok: false, error }` envelopes (`AD-2`), keeping a clean seam for a future `SyncAdapter`.
- **Storage safety:** Enforces zero `localStorage` usage (`INV-1`) and ships fast Node unit tests via `fake-indexeddb`.

## Requirements

- **E01-REQ-10 — Canonical domain contracts:** The `src/domain/types.ts` module shall define framework-free TypeScript interfaces for `Lexeme`, `Tier`, `LexiconManifest`, `PlacementRun`, `WordProgress`, `StudySession`, `ReviewEvent`, `ProfileSnapshot`, and `BackupBundle` with zero imports from React, Dexie, or browser DOM globals.
- **E01-REQ-11 — StorageAdapter CRUD persistence:** WHEN a caller writes or reads `PlacementRun`, `WordProgress`, `StudySession`, or `ReviewEvent` records through `StorageAdapter`, the Dexie v4 implementation shall persist and retrieve those records in IndexedDB across re-opened database connections.
- **E01-REQ-12 — Append-only ReviewEvent log:** WHEN a caller appends a `ReviewEvent` through `StorageAdapter`, the adapter shall store the event immutably with a UTC ISO-8601 timestamp and expose query methods grouped by lexeme, session, or date range without mutating prior events.
- **E01-REQ-13 — Typed storage error envelope:** IF an IndexedDB operation fails or rejects, THEN `StorageAdapter` shall return a typed `{ ok: false, error }` result instead of throwing an unhandled rejection or falling back to `localStorage`.
- **E01-REQ-14 — Zero localStorage usage:** The `StorageAdapter` and app shell modules shall perform zero reads or writes against `window.localStorage` for learner progress, sessions, events, or lexicon data.
- **E01-REQ-15 (OKR-5) — Local active-day tracking readiness:** WHEN a caller queries completed `StudySession` records through `StorageAdapter`, the adapter shall return sessions with their UTC ISO-8601 timestamps and completion status so local calendar-day (`YYYY-MM-DD`) streak/habit rollups compute accurately across restarts.

## Invariants & Boundaries

- Binding invariants: `INV-1` (local-first IndexedDB behind replaceable interface, never `localStorage`).
- Must not change: Hash routing, `useKeyBindings`, and CI workflows from Story 1 (only add `dexie` and `fake-indexeddb` dependencies plus storage tests).
- Out of scope: `BackupBundle` Zod codec and UI import/export controls (Story 3), FSRS scheduling logic (`E04`), placement estimator (`E03`), and `ProfileSnapshot` aggregator (`E05`).

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E01-REQ-10 | Inspect `src/domain/types.ts` + run `tsc --noEmit` | All 9 canonical interfaces compile cleanly with zero `react`, `dexie`, or DOM imports | TypeScript check + static import check |
| E01-REQ-11 | Save records, close Dexie instance, reopen same DB name, read back | Exact `PlacementRun`, `WordProgress`, `StudySession`, and `ReviewEvent` records match | Vitest + `fake-indexeddb` |
| E01-REQ-12 | Append multiple `ReviewEvent` rows; query by `lexemeId`, `sessionId`, and date window | Correct filtered sets returned; prior events remain unchanged | Vitest + `fake-indexeddb` |
| E01-REQ-13 | Simulate closed/errored Dexie transaction or write failure | Returns `{ ok: false, error }` without unhandled rejection or `localStorage` fallback | Negative Vitest test |
| E01-REQ-14 | Spy on `localStorage` during shell + storage operations and grep `src/` | Zero `localStorage` calls or references in runtime code | Unit test spy + source check |
| E01-REQ-15 | Save mix of `active`, `completed`, and `abandoned` `StudySession` rows across UTC dates; reopen DB and query completed | Only `completed` sessions returned with intact UTC ISO-8601 timestamps for `YYYY-MM-DD` local-day rollup | Vitest + `fake-indexeddb` |

Verify: Run `npm test` (with `fake-indexeddb`) and confirm CRUD round-trips, append-only `ReviewEvent` queries, error envelopes, and completed-session queries pass in plain Node without a browser.

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/epic-app-shell-storage-ci.md`, section Requirements
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-2`, `AD-5`, Consistency conventions, Contract index

## Notes

- High-risk check (beyond criteria): Verify zero `dexie` imports exist outside `src/storage/` and zero `react`/`dexie`/`window`/`document` imports exist inside `src/domain/` (add an automated test or lint rule so downstream epics cannot leak Dexie or DOM globals across the boundary).
- Assumption: Keep `dexie-react-hooks` optional/uninstalled until `E03`–`E05` actually need reactive hooks; core `StorageAdapter` stays pure async TypeScript.
- Note: Use `crypto.randomUUID()` for session/run/event IDs and `<normalized_lemma>__<pos>` for `lexemeId` per Architecture Spine Consistency conventions.
