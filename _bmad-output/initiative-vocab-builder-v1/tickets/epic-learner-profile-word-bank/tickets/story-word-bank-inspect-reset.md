---
id: 3
type: story
title: "Inspectable, searchable, filterable and resettable word bank"
parent: epic-learner-profile-word-bank
covers: [E05-REQ-19, E05-REQ-20, E05-REQ-21, E05-REQ-22, E05-REQ-23, E05-REQ-24, E05-REQ-25, E05-REQ-26]
okrs: [OKR-3, OKR-5]
invariants: [INV-1, INV-2, INV-5]
context:
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-learner-profile-word-bank/epic-learner-profile-word-bank.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
  - src/domain/types.ts
  - src/storage/adapter.ts
  - src/lexicon/schema.ts
  - src/lexicon/loader.ts
  - src/shared/useKeyBindings.ts
  - src/App.tsx
after: [1, 2, "1.2", "epic-sharded-lexicon-pipeline", "epic-graduated-study-srs"]
refined: true
hitl: false
risk: high
---

# Inspectable, searchable, filterable and resettable word bank

## Description

Replaces the `#/bank` placeholder in `src/App.tsx` with a keyboard-friendly `WordBankView` letting the learner inspect, search, filter, and correct misclassified words across `known`, `learning`, `struggled`, `mastered`, and `unseen` stages — logging every manual change as an immutable append-only `ReviewEvent` (`AD-5`) so both `#/profile` and `#/study` queues update immediately.

**Key outcomes:**
- **Fast search & filtering:** Case-insensitive search across lemma, definition, domain/register, and root/affix; stage pills (`all`, `known`, `learning`, `struggled`, `mastered`, `unseen`), tier selector for lazy `unseen` shard browsing, and pagination (default 50 rows).
- **Detail inspection & history:** Expanding a row displays full lexical metadata, SRS due date, accuracy counts, and append-only `ReviewEvent` history from `StorageAdapter.getReviewEventsByLexeme`.
- **Safe manual mutations:** Reset to `unseen`/`introducing`, flag known, or flag struggled persists `WordProgress` and appends an immutable `ReviewEvent` with clear failure handling and keyboard-only navigation (`INV-5`).

## Requirements

- **E05-REQ-19 — `#/bank` stage filters & paginated list:** WHEN a learner navigates to `#/bank` (`b` shortcut), `WordBankView` shall display words filterable across `all`, `known` (`known_baseline` or `flaggedKnown`), `learning` (`introducing`, `recognition`, `recall`), `struggled` (`struggled` or `flaggedStruggled`), `mastered`, and `unseen` (loaded lazily per selected tier shard without eagerly fetching every shard), paginated cleanly (default 50 rows per page).
- **E05-REQ-20 — Search & tier filtering:** WHEN a learner enters text in the `#/bank` search input or selects a tier filter, `WordBankView` shall filter rows case-insensitively by lemma, definition, domain/register tag, or root/affix within loaded metadata and display an empty-state clear-filters action when zero rows match.
- **E05-REQ-21 — Word inspection detail & event history:** WHEN a learner selects or expands a word row, `WordBankView` shall show its definition, example, POS, rank/Zipf, tier, domains, registers, roots, mastery stage, SRS due date (if scheduled), accuracy counts, and append-only `ReviewEvent` history via `StorageAdapter.getReviewEventsByLexeme`.
- **E05-REQ-22 — Manual reset to `unseen` or `introducing` (`AD-5`):** WHEN a learner triggers Reset to `unseen` or Reset to `introducing` on a word, `WordBankView` shall persist the updated `WordProgress` (clearing active `srs` scheduling state and conflicting manual flags) via `StorageAdapter.saveWordProgress` and append an immutable `ReviewEvent` (`kind: 'manual_reset'`, `stageBefore`, `stageAfter`, UTC `occurredAt`) via `StorageAdapter.appendReviewEvent`.
- **E05-REQ-23 — Manual flag known / flag struggled (`AD-5`):** WHEN a learner triggers Flag known or Flag struggled on a word (including an `unseen` word lacking a prior `WordProgress` row), `WordBankView` shall persist the updated `WordProgress` via `StorageAdapter.saveWordProgress` and append an immutable `ReviewEvent` (`kind: 'manual_flag_known'` or `'manual_flag_struggled'`, `stageBefore`, `stageAfter`, UTC `occurredAt`) via `StorageAdapter.appendReviewEvent`.
- **E05-REQ-24 — Immediate queue & profile reconciliation:** WHEN a manual reset or flag succeeds in `#/bank`, the persisted `WordProgress` and append-only `ReviewEvent` shall immediately reflect in `#/bank`, subsequent `#/profile` recomputations, and subsequent `#/study` queues with zero separate summary cache to synchronize.
- **E05-REQ-25 — Word bank keyboard operability (`INV-5`, `AD-8`):** WHEN using `#/bank` by keyboard, pressing `/` outside inputs shall focus search, `Escape` shall clear/blur search or close the expanded detail panel, `ArrowDown`/`ArrowUp` (or `j`/`k` outside inputs) shall move focus across visible rows, and typing inside the search input shall NOT trigger global route shortcuts via `useKeyBindings`.
- **E05-REQ-26 — Word bank mutation & shard failure safety:** IF `saveWordProgress` fails, THEN `WordBankView` shall not append a `ReviewEvent`, shall leave row state unchanged, and shall show an inline error; IF `appendReviewEvent` fails after `saveWordProgress` succeeds, THEN it shall show an explicit inline partial-write alert instructing the learner to retry or inspect backup; IF a shard fails to load, THEN tracked `WordProgress` rows shall still render by `lexemeId` with an inline retry control.

## Invariants & Boundaries

- Binding invariants: `INV-1` (persisted via `StorageAdapter` in IndexedDB, zero `localStorage`), `INV-2` (static `/vocab-builder/` bundle, zero runtime backend), `INV-5` (full keyboard operability without breaking input typing).
- Must not change: Existing global navigation shortcuts (`h`, `p`, `s`, `d`, `b`) or append-only immutability of prior `ReviewEvent` records.
- Out of scope: Bulk delete/wipe of review history, inline definition editing, or study card grading UI (`E04`).

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E05-REQ-19 | Seed >50 tracked words across all stages + one tier shard | Stage filters isolate exact subsets; pagination caps visible rows at 50; `unseen` loads only selected shard | RTL + `fake-indexeddb` test |
| E05-REQ-20 | Search by lemma, definition substring, domain, root; select tier; enter non-matching query | Matching subset updates live; zero-match shows empty state with Clear filters button | RTL test |
| E05-REQ-21 | Click or press `Enter` on a word row | Detail panel shows lexical fields, SRS due date, counts, and chronological `ReviewEvent` history | RTL test |
| E05-REQ-22 | Trigger Reset → `unseen` and Reset → `introducing` on a `mastered` word with SRS state | `srs` cleared, flags cleared, stage updated, immutable `manual_reset` `ReviewEvent` appended | RTL + `fake-indexeddb` test |
| E05-REQ-23 | Trigger Flag known on an `unseen` word and Flag struggled on a `learning` word | `WordProgress` created/updated with matching flag and `manual_flag_known` / `manual_flag_struggled` event appended | RTL + `fake-indexeddb` test |
| E05-REQ-24 | Mutate a word in `#/bank`, then navigate to `#/profile` | Profile counts and `ReviewEvent`-derived state immediately reflect the manual change | Integration RTL test |
| E05-REQ-25 | Press `/`, type `dsb`, press `Escape`, press `ArrowDown`/`j`, press `Enter` | Search focuses & ignores route keys while typing; `Escape` clears/closes; row selection moves & opens detail | RTL keyboard test |
| E05-REQ-26 | Mock `saveWordProgress` error, `appendReviewEvent` error, and shard fetch failure | Failed save writes zero events; partial write shows explicit alert; shard failure keeps raw `lexemeId` rows + retry | Negative RTL tests |

Verify: Open `#/bank`, search for a word with `/` and type characters including `s` and `d` without navigating away, reset a `mastered` word to `introducing`, switch to `#/profile` (`d`), and verify counts update immediately and the `manual_reset` event appears in the word's history.

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-learner-profile-word-bank/epic-learner-profile-word-bank.md`, section Requirements
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-2`, `AD-3`, `AD-5`, `AD-8`
- contract — `src/storage/adapter.ts`
- contract — `src/lexicon/schema.ts`
- contract — `src/lexicon/loader.ts`
- context — `src/shared/useKeyBindings.ts`
- context — `src/App.tsx`

## Notes

- High-risk check (beyond criteria): Verify across a full `WordBankView` → `computeProfileSnapshot` round-trip using `fake-indexeddb` that resetting a `known_baseline` word to `introducing` or flagging an `unseen` word as `known_baseline` never deletes prior `ReviewEvent` rows and produces accurate `stageBefore`/`stageAfter` audit records.
- Assumption: Historical `correctCount`/`incorrectCount` on `WordProgress` remain visible after a reset (with `srs` cleared and stage changed) while keeping `ReviewEvent` strictly append-only; never delete prior `ReviewEvent` rows.
- Assumption: Ordered after Story `2` (`S2`) solely to avoid concurrent edits to `src/App.tsx` and to share the profile/lexicon metadata loading helper cleanly.
