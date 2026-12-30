---
id: 3
type: story
title: "Validated JSON BackupBundle export and import"
parent: epic-app-shell-storage-ci
covers: [E01-REQ-16, E01-REQ-17, E01-REQ-18, E01-REQ-19, E01-REQ-20]
okrs: [OKR-5]
invariants: [INV-1, INV-6]
context:
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/epic-app-shell-storage-ci.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
after: [1, 2]
refined: true
hitl: false
risk: high
---

# Validated JSON BackupBundle export and import

## Description

Adds a Zod-validated, non-destructive `BackupBundle` JSON export and atomic import pipeline on `StorageAdapter` (`src/storage/backup.ts`) wired to minimal keyboard-accessible export/import controls inside the app shell.

**Key outcomes:**
- **Versioned export:** Serializes `schemaVersion`, `exportedAt`, `placementRuns`, `wordProgress`, `studySessions`, and `reviewEvents` to downloadable JSON (`INV-6`).
- **Atomic validated import:** Validates the full payload via Zod and checks `schemaVersion` before opening a single read-write transaction to replace IndexedDB tables (`AD-2`).
- **Failure safety & feedback:** Returns typed `{ ok: false, error }` results on malformed JSON, wrong version, or invalid record shapes, displaying an inline recovery message while preserving all existing learner data (`OKR-5`).

## Requirements

- **E01-REQ-16 — BackupBundle export:** WHEN a learner triggers backup export, the `StorageAdapter` and backup UI control shall serialize a versioned `BackupBundle` JSON payload containing `schemaVersion`, `exportedAt`, `placementRuns`, `wordProgress`, `studySessions`, and `reviewEvents`.
- **E01-REQ-17 — BackupBundle import validation:** WHEN a learner submits a JSON backup file, `StorageAdapter` shall validate the entire payload against the Zod `BackupBundle` schema and replace local IndexedDB records inside a single read-write transaction.
- **E01-REQ-18 — Preserve state on invalid backup:** IF an imported backup fails JSON parsing, schema version check, or Zod validation, THEN `StorageAdapter` shall return a typed `{ ok: false, error }` result without modifying existing IndexedDB records.
- **E01-REQ-19 — Inline backup failure feedback:** IF `importBackup()` returns `{ ok: false, error }`, THEN the backup UI control shall display the validation error inline and keep current app state unchanged.
- **E01-REQ-20 (OKR-5) — Zero-loss round-trip verification:** WHEN a synthetic dataset of `PlacementRun`, `WordProgress`, `StudySession`, and `ReviewEvent` records is exported, cleared from IndexedDB, and re-imported, the restored IndexedDB records shall match the exported records field-for-field.

## Invariants & Boundaries

- Binding invariants: `INV-1` (local-first IndexedDB, zero `localStorage`), `INV-6` (validate schema before overwrite; preserve existing data on validation failure).
- Must not change: `StorageAdapter` interface boundary (UI never imports Dexie directly) or hash routing shell behavior from Story 1.
- Out of scope: Cloud sync implementation (`SyncAdapter` post-v1), automatic scheduled exports, or full learner profile dashboard charts (`E05`).

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E01-REQ-16 | Seed synthetic records and click Export (or call `exportBackup()`) | Produces valid JSON with `schemaVersion`, UTC ISO `exportedAt`, and all four record arrays | Vitest + RTL test |
| E01-REQ-17 | Call `importBackup()` with valid `BackupBundle` JSON over existing data | Existing records replaced atomically in one read-write transaction with imported records | Vitest + `fake-indexeddb` |
| E01-REQ-18 | Import truncated JSON, unsupported `schemaVersion`, missing array, or malformed `ReviewEvent` | Returns `{ ok: false, error }`; pre-existing records stay byte-for-byte identical | Negative Vitest tests |
| E01-REQ-19 | Upload invalid JSON file in backup UI control | Inline error banner renders readable reason; prior record counts/state remain unchanged | React Testing Library test |
| E01-REQ-20 | Export synthetic dataset → clear DB → import exported JSON | Restored `PlacementRun`, `WordProgress`, `StudySession`, and `ReviewEvent` match original field-for-field | Vitest round-trip test |

Verify: Open `#/profile` in the built app (or run the backup integration test), export a backup JSON, attempt importing a corrupted JSON file to confirm the inline error preserves existing data, then clear and re-import the valid backup and verify all record counts match.

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/epic-app-shell-storage-ci.md`, section Requirements
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-2`, `AD-5`, Consistency conventions, Contract index

## Notes

- High-risk check (beyond criteria): Verify a simulated mid-transaction write failure rolls back Dexie cleanly so pre-existing record counts and values remain intact rather than leaving partially cleared tables.
- Assumption: No `ux-system` exists yet; place the minimal keyboard-accessible Export/Import Backup controls and inline error/success status banner inside the `#/profile` route placeholder until Sally designs `ux-system` / `E05`.
- Note: Lock `zod` version in `package-lock.json` (`zod` v3 or v4 per Architecture Spine Stack).
