---
type: epic
title: "App Shell, Storage & CI Pipeline"
parent: initiative-vocab-builder-v1
covers: [CAP-1]
okrs: [OKR-2, OKR-5]
invariants: [INV-1, INV-2, INV-5, INV-6]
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

# E01: App Shell, Storage & CI Pipeline

## Description

Scaffolds the Vite + React + TypeScript application configured for GitHub Pages (`base: '/vocab-builder/'`), adds the PR CI workflow (`.github/workflows/ci.yml`) targeting `develop` and `main`, builds the routing/keyboard shell, implements IndexedDB persistence behind a replaceable `StorageAdapter` interface, and provides validated JSON `BackupBundle` export/import. Starting epic for [Vocab Builder v1](../../initiative-vocab-builder-v1.md).

## Outcome

A solo learner opens the live static app at `/vocab-builder/` with fast cold load, full keyboard shell navigation, reliable IndexedDB persistence decoupled for future sync, and non-destructive JSON backup/restore protected by PR CI.

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Stories |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-2 | Short-burst velocity — cold load and completion time for a standard study burst using keyboard only | None (new app) | Initial interactive load ≤ 2.5 s on broadband; 10-item burst completes in ≤ 5 min with mouse only optional | Initial load ≤ 1.5 s; 10-item burst completes in ≤ 3 min with zero mouse clicks | Initial load ≤ 1.0 s; 10-item burst completes in ≤ 2.5 min offline after first shard load | Browser Performance timing + local burst duration telemetry in `ProfileSnapshot`; read after week 2 | S1 |
| OKR-5 | Habit stickiness — days with ≥ 1 completed burst in the first 14 days of personal use | 0 | ≥ 7 of 14 days | ≥ 10 of 14 days | ≥ 12 of 14 days with zero lost progress across browser restarts | Distinct local calendar days with ≥ 1 completed burst in `StudySession`; read at day 14 | S2, S3 |

## Invariants

- **INV-1 — Local-first persistence:** The application shall store all learner profile data, word states, and review logs in IndexedDB through a replaceable storage interface, never in `localStorage`.
- **INV-2 — Static Pages compatibility:** The build output shall run from static files under `/vocab-builder/` with zero runtime backend server or secret keys embedded in client bundles.
- **INV-5 — Full keyboard operability:** The placement quiz and study burst screens shall allow starting, answering, grading, advancing, and exiting using keyboard inputs only.
- **INV-6 — Non-destructive backup round-trip:** IF the user imports a valid exported JSON backup, THEN the storage adapter shall validate the schema before overwriting local records and preserve existing data on validation failure.

## Requirements

Derived from [initiative-vocab-builder-v1.md](../../initiative-vocab-builder-v1.md) and [arch-spine-vocab-builder-v1.md](../../arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md) (`AD-1`, `AD-2`, `AD-5`, `AD-8`).

- **E01-REQ-01 — Subpath static build:** WHEN the repository builds the application with Vite, the build pipeline shall output static assets configured with `base: '/vocab-builder/'` and zero runtime backend calls or embedded secrets.
- **E01-REQ-02 — Hash routing shell:** WHEN a learner opens or navigates to `#/`, `#/place`, `#/study`, `#/profile`, or `#/bank`, the app shell shall render the matching route view without issuing server-side path rewrites.
- **E01-REQ-03 — Unknown route fallback:** IF a learner navigates to an unrecognized hash route, THEN the app shell shall display a fallback navigation view returning to `#/`.
- **E01-REQ-04 — Centralized keyboard bindings:** WHEN a learner presses a registered shortcut key outside a text-input element, the `useKeyBindings` hook shall invoke the bound action handler for the active route or screen.
- **E01-REQ-05 — Text-input shortcut guard:** IF focus resides inside an `<input>`, `<textarea>`, or `[contenteditable]` element, THEN the `useKeyBindings` hook shall ignore non-explicit shortcut keys unless the binding opts in (such as `Enter` or `Escape`).
- **E01-REQ-06 (OKR-2) — Cold-load timing mark:** WHEN the app shell completes initial interactive mount, the shell shall record a local `performance.now()` cold-ready mark accessible to diagnostics without transmitting external analytics.
- **E01-REQ-07 — PR CI workflow on Node 24:** WHEN a pull request targets `develop` or `main`, `.github/workflows/ci.yml` shall run `npm ci`, lint, TypeScript typecheck, Vitest unit tests, and Vite production build on Node 24.
- **E01-REQ-08 — Pages deploy workflow Node 24 bump:** WHEN commits merge to `main` with a `package.json` present, `.github/workflows/deploy.yml` shall build `dist/` on Node 24 and deploy it to GitHub Pages.
- **E01-REQ-09 — CI failure gate:** IF lint, typecheck, tests, or build fails in `.github/workflows/ci.yml`, THEN the workflow shall exit non-zero and block merge readiness.
- **E01-REQ-10 — Canonical domain contracts:** The `src/domain/types.ts` module shall define framework-free TypeScript interfaces for `Lexeme`, `Tier`, `LexiconManifest`, `PlacementRun`, `WordProgress`, `StudySession`, `ReviewEvent`, `ProfileSnapshot`, and `BackupBundle` with zero imports from React, Dexie, or browser DOM globals.
- **E01-REQ-11 — StorageAdapter CRUD persistence:** WHEN a caller writes or reads `PlacementRun`, `WordProgress`, `StudySession`, or `ReviewEvent` records through `StorageAdapter`, the Dexie v4 implementation shall persist and retrieve those records in IndexedDB across re-opened database connections.
- **E01-REQ-12 — Append-only ReviewEvent log:** WHEN a caller appends a `ReviewEvent` through `StorageAdapter`, the adapter shall store the event immutably with a UTC ISO-8601 timestamp and expose query methods grouped by lexeme, session, or date range without mutating prior events.
- **E01-REQ-13 — Typed storage error envelope:** IF an IndexedDB operation fails or rejects, THEN `StorageAdapter` shall return a typed `{ ok: false, error }` result instead of throwing an unhandled rejection or falling back to `localStorage`.
- **E01-REQ-14 — Zero localStorage usage:** The `StorageAdapter` and app shell modules shall perform zero reads or writes against `window.localStorage` for learner progress, sessions, events, or lexicon data.
- **E01-REQ-15 (OKR-5) — Local active-day tracking readiness:** WHEN a caller queries completed `StudySession` records through `StorageAdapter`, the adapter shall return sessions with their UTC ISO-8601 timestamps and completion status so local calendar-day (`YYYY-MM-DD`) streak/habit rollups compute accurately across restarts.
- **E01-REQ-16 — BackupBundle export:** WHEN a learner triggers backup export, the `StorageAdapter` and backup UI control shall serialize a versioned `BackupBundle` JSON payload containing `schemaVersion`, `exportedAt`, `placementRuns`, `wordProgress`, `studySessions`, and `reviewEvents`.
- **E01-REQ-17 — BackupBundle import validation:** WHEN a learner submits a JSON backup file, `StorageAdapter` shall validate the entire payload against the Zod `BackupBundle` schema and replace local IndexedDB records inside a single read-write transaction.
- **E01-REQ-18 — Preserve state on invalid backup:** IF an imported backup fails JSON parsing, schema version check, or Zod validation, THEN `StorageAdapter` shall return a typed `{ ok: false, error }` result without modifying existing IndexedDB records.
- **E01-REQ-19 — Inline backup failure feedback:** IF `importBackup()` returns `{ ok: false, error }`, THEN the backup UI control shall display the validation error inline and keep current app state unchanged.
- **E01-REQ-20 (OKR-5) — Zero-loss round-trip verification:** WHEN a synthetic dataset of `PlacementRun`, `WordProgress`, `StudySession`, and `ReviewEvent` records is exported, cleared from IndexedDB, and re-imported, the restored IndexedDB records shall match the exported records field-for-field.

## Story Coverage Matrix

| Story | Chunky Vertical Slice | Requirements Covered | Binding Invariants | OKRs Moved |
| --- | --- | --- | --- | --- |
| **S1** (`id = 1`) | App shell, hash routing, `useKeyBindings` hook & Node 24 CI/deploy | `E01-REQ-01`–`E01-REQ-09` | `INV-2`, `INV-5` | `OKR-2` |
| **S2** (`id = 2`) | Canonical `src/domain/types.ts` & Dexie v4 `StorageAdapter` with `fake-indexeddb` tests | `E01-REQ-10`–`E01-REQ-15` | `INV-1` | `OKR-5` |
| **S3** (`id = 3`) | Zod-validated non-destructive `BackupBundle` JSON export/import UI & adapter | `E01-REQ-16`–`E01-REQ-20` | `INV-1`, `INV-6` | `OKR-5` |

## Done when

- A clean PR targeting `develop` or `main` passes `.github/workflows/ci.yml` (lint, typecheck, tests, build).
- Merging to `main` deploys static assets under `https://www.maxwellcsmith.com/vocab-builder/` via `.github/workflows/deploy.yml` with zero 404 asset URLs (`INV-2`).
- Synthetic `PlacementRun`, `WordProgress`, `StudySession`, and `ReviewEvent` records persist across browser restarts in IndexedDB (`INV-1`, `OKR-5`) and round-trip through JSON `BackupBundle` export/import; invalid JSON imports fail safely without overwriting existing data (`INV-6`).
- Shell initial interactive load meets the `OKR-2` Passable floor (≤ 2.5 s; target ≤ 1.5 s) with keyboard-only navigation hooks ready (`INV-5`).

## Boundaries

- Non-goal: Lexicon dataset curation and shard generation (owned by `E02` / `epic-sharded-lexicon-pipeline`).
- Non-goal: Adaptive placement quiz logic (owned by `E03`), graduated study/SRS engine (owned by `E04`), and profile visualizations/word bank (owned by `E05`).
- Non-goal: Runtime backend server, cloud sync implementation (only preserve the `SyncAdapter` seam), login, or `localStorage` persistence.
- Touch point: GitHub Pages static hosting (`mcsmith22/vocab-builder` `main`, `.github/workflows/deploy.yml`) — owner: this epic (`E01`).
- Touch point: Browser IndexedDB — owner: this epic (`E01`).
- Touch point: Local file system (`BackupBundle` JSON download/upload) — owner: this epic (`E01`).
- Touch point: Future `SyncAdapter` seam (interface boundary only, not v1) — owner: this epic (`E01`).

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/initiative-vocab-builder-v1.md`, sections Capabilities, Invariants, Shared Nouns and Seams, Architecture Spine Alignment, Epic Map
- prd — `_bmad-output/initiative-vocab-builder-v1/prd-vocab-builder-v1/prd-vocab-builder-v1.md`, section Epic map (`E01`)
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-1`, `AD-2`, `AD-5`, `AD-8`, Stack (Node 24), Contract index
- context — `AGENTS.md`, branching/PR CI policy and `/vocab-builder/` Vite base path requirement
- workflow — `.github/workflows/deploy.yml`, existing Node 22 GitHub Pages deploy workflow (bumped to Node 24 in S1)

## Notes

- Saved from PRD: Keep `StorageAdapter` cleanly decoupled from UI so a future sync backend can plug in without rewriting quiz/profile logic.
- Decision: 2026-12-30 — Refined `E01` directly from finalized Architecture Spine v1.0.0 (`AD-1`, `AD-2`, `AD-5`, `AD-8`, Node 24 pin) with personal-use stakes; sliced into three ordered vertical stories (`S1` → `S2` → `S3`) sharing the scaffolded `package.json`/Vitest/shell lane.
- Decision: 2026-12-30 — Epic risk raised from `medium` to `high` to match highest story risk (`S2` persistence boundary and `S3` atomic backup replacement).
- Decision: 2026-12-30 — `S1` includes refreshing `AGENTS.md` (or leaving a verification note) alongside bumping `.github/workflows/deploy.yml` from Node 22 to Node 24 and creating `.github/workflows/ci.yml`.
- Assumption: No `ux-system` exists yet; `S1` and `S3` use minimal accessible functional UI controls (route placeholders + Data/Backup export/import panel with inline errors) until Sally runs `ux-system`.
