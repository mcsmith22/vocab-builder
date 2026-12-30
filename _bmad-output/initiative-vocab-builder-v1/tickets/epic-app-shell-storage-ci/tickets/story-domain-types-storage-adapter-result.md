---
title: "Canonical domain types & Dexie StorageAdapter"
ticket: 2
status: built
interactive: false
review: medium
baseline_revision: "208e4789e11d7e7381fae1a93cda5d0495d069f2"
---

# Story 1.2 Result — Canonical domain types & Dexie StorageAdapter

## Verification & AC Proof

| ID | Implementation (`file:line`) | Executed Test / Command | Observed Result |
| --- | --- | --- | --- |
| E01-REQ-10 | `src/domain/types.ts:1-251`, `src/domain/date.ts:1-92`, `src/domain/index.ts:1-2` | `npm run typecheck` + `src/domain/date.test.ts` + `src/storage/boundaries.test.ts` | All 9 canonical interfaces (`Lexeme`, `Tier`, `LexiconManifest`, `PlacementRun`, `WordProgress`, `StudySession`, `ReviewEvent`, `ProfileSnapshot`, `BackupBundle`) and `Result<T, E>` compile cleanly in plain Node with zero imports in `src/domain/types.ts` and zero React/Dexie/DOM/outer-layer imports in `src/domain/`. |
| E01-REQ-11 | `src/storage/adapter.ts:59-93`, `src/storage/dexie-adapter.ts:126-465`, `src/storage/index.ts:1-16` | `src/storage/dexie-adapter.test.ts` (Node + `fake-indexeddb`) | Passed. `PlacementRun`, `WordProgress` (single, bulk, by stage), `StudySession`, and `ReviewEvent` round-trip identically after closing and reopening a new Dexie v4 instance on the same DB name; deletes and missing reads return `{ ok: true, value: undefined }`. |
| E01-REQ-12 | `src/storage/dexie-adapter.ts:288-395` | `src/storage/dexie-adapter.test.ts` (`stores ReviewEvent rows append-only...`) | Passed. Uses `.add()` (never `.put()`) and `structuredClone`; auto-generates `crypto.randomUUID()` `id` and UTC `.sssZ` `occurredAt` when omitted; rejects duplicate IDs with `DUPLICATE_KEY` leaving prior events untouched; filters by `lexemeId`, `sessionId`, and inclusive UTC date range (inverted valid window returns `[]`; invalid bounds return `VALIDATION_ERROR`). |
| E01-REQ-13 | `src/storage/adapter.ts:13-30`, `src/storage/dexie-adapter.ts:68-100` | `src/storage/dexie-adapter.test.ts` (`returns typed error envelopes...`) | Passed. Closed DB returns `DATABASE_CLOSED`, simulated Dexie `QuotaExceededError` returns `QUOTA_EXCEEDED`, invalid IDs/timestamps return `VALIDATION_ERROR`, with zero unhandled rejections and zero `localStorage` fallback. |
| E01-REQ-14 | `eslint.config.js:51-118`, `src/storage/boundaries.test.ts:199-214` | `npm run lint` + `src/storage/boundaries.test.ts` + throwing `localStorage` getter trap in `dexie-adapter.test.ts` | Passed. Zero `localStorage` references across non-test `src/` files; `localStorageAccessCount === 0` across all storage CRUD and failure tests. |
| E01-REQ-15 / OKR-5 | `src/storage/dexie-adapter.ts:273-279`, `src/domain/date.ts:50-92` | `src/storage/dexie-adapter.test.ts` (`returns only completed StudySession records...`) + `src/domain/date.test.ts` | Passed. Reopening DB and calling `listCompletedStudySessions()` returns only `completed` sessions with normalized UTC ISO-8601 timestamps; `getDistinctLocalActiveDays()` computes accurate `YYYY-MM-DD` sets across UTC, UTC-8 (`480`), and UTC+9 (`-540`). |
| INV-1 | `src/storage/adapter.ts`, `src/storage/dexie-adapter.ts`, `eslint.config.js:29-118` | `npm run lint` + `src/storage/boundaries.test.ts` (AST) + `src/storage/dexie-adapter.test.ts` | Passed. Local-first IndexedDB behind replaceable `StorageAdapter`; zero `dexie` imports outside `src/storage/`; zero `localStorage` usage. |

## Verification Suite

Executed fresh after post-review fixes (Node `v23.8.0` locally; CI targets Node `24`):
- `npm run lint` — exit `0` (0 errors, 0 warnings)
- `npm run typecheck` — exit `0` (`tsc --noEmit && tsc -p tsconfig.node.json --noEmit`)
- `npm test` — exit `0` (`6` test files passed, `43` tests passed; `date.test.ts`, `dexie-adapter.test.ts`, and `boundaries.test.ts` all ran under `@vitest-environment node`)
- `npm run build` — exit `0` (`vite build` in `87ms`, `dist/assets/index-DxmFZ3lC.js` `225.49 kB` / `70.75 kB` gzip)

## Review

- **Level requested / executed:** `medium` (independent fresh two-pass review via `research` subagent `0a18c4ae-66ec-4a53-b776-c00c2ed9fc72`, default session model fallback).
- **Verdict:** 0 Critical, 0 High, 1 Medium, 4 Low (3 Low + 1 Medium confirmed and fixed in one pass; 1 Low rejected).
- **Fixed findings:**
  1. `[Medium]` `src/storage/boundaries.test.ts`: Regex import scanner skipped side-effect imports (e.g., `import 'dexie';` before `import { x } from './x';`). Replaced regex scanner with TypeScript AST (`ts.createSourceFile`) inspection covering `ImportDeclaration`, `ExportDeclaration`, `ImportEqualsDeclaration`, dynamic `import()`, `require()`, and identifier references, plus self-tests proving side-effect imports, post-URL `localStorage`, and escaping relative imports are caught.
  2. `[Low]` `src/storage/boundaries.test.ts`: Regex `stripComments` dropped code after `//` inside string literals. Resolved automatically by switching to AST parsing.
  3. `[Low]` `src/storage/dexie-adapter.ts`: Timestamp normalization was applied only in `appendReviewEvent`, leaving indexed string keys (`startedAt`, `completedAt`, `updatedAt`, `lastReviewedAt`, `srs.due`, `srs.lastReview`) inconsistent between `Z` and `.000Z`. Normalized all validated UTC timestamps to canonical `.sssZ` across all 4 tables on write, with regression assertions added in `src/storage/dexie-adapter.test.ts`.
  4. `[Low]` `eslint.config.js` & `src/storage/boundaries.test.ts`: `src/domain/` rules did not block relative imports escaping into `src/storage/`, `src/lexicon/`, `src/shared/`, or `src/features/`. Added relative-path patterns to ESLint and resolved-path containment assertion to `boundaries.test.ts`.
- **Rejected findings:**
  1. `[Low]` `package.json`: Reviewer noted `zod` (`^4.6.7`) is unused in Story `1.2`. Rejected as not a Story `1.2` change — `zod` was already added and locked in Story `1.1` ahead of Story `1.3`.
- **Coverage gaps / NOT VERIFIED:**
  - Real-browser IndexedDB behavior (cross-restart eviction, private browsing, real `QuotaExceededError`) is `NOT VERIFIED` (tested via `fake-indexeddb` in Node).
  - `git diff` against `208e4789e11d7e7381fae1a93cda5d0495d069f2` could not run inside sandbox (`xcode-select` permission error on `/var/db/xcode_select_link`).
  - Node 24 CI execution is `NOT VERIFIED` until pushed to GitHub.

## Story 1.3 Handoff Notes

- Add `src/storage/backup.ts` with Zod schemas matching `BackupBundle` (`schemaVersion`, `exportedAt`, `placementRuns`, `wordProgress`, `studySessions`, `reviewEvents`) and all domain types in `src/domain/types.ts` (note: `zod` `^4.6.7` is already installed).
- Keep Dexie transaction rollback/import inside `src/storage/` (e.g., `exportBackup()` / `importBackup()` on `StorageAdapter` using a single `rw` transaction over `placementRuns`, `wordProgress`, `studySessions`, `reviewEvents` in `VocabBuilderDatabase`).
- Ensure Zod UTC timestamp validation in Story `1.3` aligns with `isValidUtcIsoTimestamp` / canonical `.sssZ` normalization in `src/domain/date.ts`.
- Do not install `dexie-react-hooks` unless `E03`–`E05` need reactive hooks; current `StorageAdapter` stays pure async TypeScript.
