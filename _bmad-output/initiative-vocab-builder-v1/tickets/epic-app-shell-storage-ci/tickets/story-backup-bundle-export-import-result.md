---
title: "Validated JSON BackupBundle export and import"
ticket: 3
status: built
interactive: false
review: low
baseline_revision: "unknown (git blocked in sandbox)"
---

# Story 1.3 Result — Validated JSON BackupBundle export and import

## Verification & AC Proof

| ID | Implementation (`file:line`) | Executed Test / Command | Observed Result |
| --- | --- | --- | --- |
| E01-REQ-16 | `src/storage/backup.ts:18-174,209-211`, `src/storage/dexie-adapter.ts:413-444`, `src/features/profile/BackupPanel.tsx:76-114` | `src/storage/backup.test.ts` + `src/test/BackupPanel.test.tsx` | Passed. `exportBackup()` reads all four IndexedDB tables inside a single read transaction, sorts deterministically, stamps `schemaVersion: 1` and canonical UTC ISO `exportedAt`, and `BackupPanel` downloads `application/json` via `serializeBackupBundle()`. |
| E01-REQ-17 | `src/storage/backup.ts:213-267`, `src/storage/dexie-adapter.ts:446-491` | `src/storage/backup.test.ts` (`replaces existing records atomically...`) | Passed. `importBackup()` runs full Zod v4 schema + version + primary-key uniqueness validation before opening one `rw` transaction over `placementRuns`, `wordProgress`, `studySessions`, and `reviewEvents`, clearing and replacing all four tables atomically with canonical `.sssZ` UTC timestamps. |
| E01-REQ-18 / INV-6 | `src/storage/backup.ts:213-267`, `src/storage/dexie-adapter.ts:446-491` | `src/storage/backup.test.ts` (`rejects malformed...` + `rolls back the entire single rw transaction...`) | Passed. Malformed/truncated JSON, non-object JSON, missing/non-integer/unsupported `schemaVersion`, missing arrays, extra unexpected fields (`strictObject`), non-UTC/impossible timestamps, invalid enums/ranges, and duplicate primary keys return `{ ok: false, error: { code: 'VALIDATION_ERROR', operation: 'importBackup', ... } }` without opening a write transaction. Simulated `QuotaExceededError` on `reviewEvents.bulkAdd` (the 4th write after clearing all 4 tables and writing the first 3) rolled back cleanly on reopen so pre-existing records matched byte-for-byte. |
| E01-REQ-19 | `src/features/profile/BackupPanel.tsx:116-247`, `src/App.tsx:96-115` | `src/test/BackupPanel.test.tsx` | Passed. Uploading corrupted JSON or unsupported `schemaVersion: 99` renders an inline `role="alert"` error banner stating existing data was not changed, resets the file input value, leaves UI record counts unchanged, and preserves IndexedDB rows verbatim. Valid upload updates counts and shows `role="status"` confirmation. |
| E01-REQ-20 / OKR-5 | `src/storage/backup.ts`, `src/storage/dexie-adapter.ts:413-491` | `src/storage/backup.test.ts` (`exports versioned JSON and round-trips...`) | Passed. Synthetic dataset covering all four tables (including optional fields, `SrsState`, multiple statuses/kinds/ratings/notes) exported to JSON, restored into a brand-new empty IndexedDB factory, reopened, and matched field-for-field with zero loss. |
| INV-1 | `src/storage/backup.ts`, `src/storage/dexie-adapter.ts`, `src/features/profile/BackupPanel.tsx` | `npm run lint` + `src/storage/boundaries.test.ts` + throwing `localStorage` trap in `backup.test.ts` + spies in `BackupPanel.test.tsx` | Passed. Zero `localStorage` reads/writes and zero `dexie` imports outside `src/storage/`. |

## Verification Suite

Executed fresh after edits (Node `v23.8.0` locally; CI targets Node `24`):
- `npm run lint` — exit `0` (`eslint .`, 0 errors, 0 warnings)
- `npm run typecheck` — exit `0` (`tsc --noEmit && tsc -p tsconfig.node.json --noEmit`)
- `npm test` — exit `0` (`8` test files passed, `49` tests passed; `backup.test.ts`, `dexie-adapter.test.ts`, `date.test.ts`, and `boundaries.test.ts` in Node; `BackupPanel.test.tsx`, `App.test.tsx`, and `useKeyBindings.test.tsx` in jsdom)
- `npm run build` — exit `0` (`vite build` in `111ms`, `dist/index.html` `0.42 kB`, `dist/assets/index-DyAaRXuz.css` `2.45 kB` / `0.99 kB` gzip, `dist/assets/index-BggdRzJk.js` `427.28 kB` / `130.14 kB` gzip)

## Notes & Unverified Risks

- `Ruling`: Used `z.strictObject(...)` on `BackupBundle` and nested record schemas so typos in field names fail validation instead of silently stripping data - cost if wrong: future additive fields require bumping `BACKUP_SCHEMA_VERSION` or loosening to `z.object`.
- `Ruling`: Returned `BackupImportSummary` (counts + metadata) from `importBackup()` rather than echoing the full dataset back - avoids holding a redundant full copy of 70k+ rows in UI state.
- `NOT VERIFIED`: Real-browser IndexedDB download/upload and manual file picker interaction in the built app (`dist/`). All storage and UI behavior verified via `fake-indexeddb` + jsdom/RTL.
- `NOT VERIFIED`: Git baseline SHA / `git diff` could not run inside sandbox (`xcode-select` permission error on `/var/db/xcode_select_link`).
- `NOT VERIFIED`: Node 24 CI execution until pushed to GitHub.
- Observation: Main JS bundle grew from `225.49 kB` (`70.75 kB` gzip) to `427.28 kB` (`130.14 kB` gzip) because `BackupPanel` imports `dexie` + `zod` statically into the `#/profile` route; lazy-loading `#/profile` backup controls is a clean follow-up if cold-load budget tightens.
