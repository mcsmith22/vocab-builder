---
title: "Inspectable, searchable, filterable and resettable word bank"
ticket: "story-word-bank-inspect-reset"
epic: "epic-learner-profile-word-bank"
story_id: "5.3"
status: built
interactive: false
review: low
baseline_revision: "UNAVAILABLE_IN_SANDBOX_NO_GIT"
covers: [E05-REQ-19, E05-REQ-20, E05-REQ-21, E05-REQ-22, E05-REQ-23, E05-REQ-24, E05-REQ-25, E05-REQ-26]
okrs: [OKR-3, OKR-5]
invariants: [INV-1, INV-2, INV-5]
---

# Result: E05 Story 5.3 — WordBankView

## Summary

Implemented `WordBankView` (`src/features/profile/WordBankView.tsx` + `WordBankView.css`) and comprehensive Vitest + RTL tests (`src/features/profile/WordBankView.test.tsx`) in strict isolation without modifying `src/App.tsx`, `ProfileDashboard*`, `BackupPanel.tsx`, `src/domain/`, `src/storage/`, `src/lexicon/`, `src/shared/`, or other feature folders.

## Files Created

- `src/features/profile/WordBankView.tsx`
- `src/features/profile/WordBankView.css`
- `src/features/profile/WordBankView.test.tsx`

## Exported Contract for `src/App.tsx`

```ts
export const DEFAULT_PAGE_SIZE = 50;

export type WordBankStageFilter =
  | 'all'
  | 'known'
  | 'learning'
  | 'struggled'
  | 'mastered'
  | 'unseen';

export type WordBankMutationAction =
  | 'reset_unseen'
  | 'reset_introducing'
  | 'flag_known'
  | 'flag_struggled';

export interface WordBankMutationInfo {
  readonly lexemeId: LexemeId;
  readonly action: WordBankMutationAction;
  readonly stageBefore: MasteryStage;
  readonly stageAfter: MasteryStage;
  readonly progress: WordProgress;
  readonly event: ReviewEvent;
}

export interface WordBankViewProps {
  readonly storage?: StorageAdapter;
  readonly lexicon?: LexiconLoader;
  readonly onMutated?: (info: WordBankMutationInfo) => void;
  readonly onNavigate?: (route: AppRoute) => void;
  readonly nowIso?: string;
}

export function WordBankView(props: WordBankViewProps): JSX.Element;
```

Coordinator wiring for `#/bank` in `src/App.tsx`:
```tsx
<WordBankView
  storage={storage}
  lexicon={lexicon}
  onMutated={() => /* optional profile refresh trigger */}
  onNavigate={navigate}
/>
```

## Requirement Coverage

- **E05-REQ-19:** Stage filters (`all`, `known`, `learning`, `struggled`, `mastered`, `unseen`) matching `known_baseline || flaggedKnown`, `introducing | recognition | recall`, `struggled || flaggedStruggled`, `mastered`, and `unseen`; 50-row pagination; lazy single-shard loading only for tracked `WordProgress.tierId`s on mount and only the selected tier shard when browsing `unseen`.
- **E05-REQ-20:** Case-insensitive search across `lexemeId`, `lemma`, `definitions`, `domains`, `registers`, and `roots`; tier dropdown filter; zero-match empty state with `Clear filters`.
- **E05-REQ-21:** Expandable detail panel showing definitions, example, POS, rank/Zipf, tier, domains, registers, roots, mastery stage + flags, SRS due date (UTC), accuracy/pass/skip counts, and chronologically sorted append-only `ReviewEvent` history via `StorageAdapter.getReviewEventsByLexeme`.
- **E05-REQ-22:** `Reset to unseen` and `Reset to introducing` clear active `srs` and conflicting manual flags, preserve historical accuracy/pass counts, persist via `saveWordProgress`, and append immutable `manual_reset` `ReviewEvent` records.
- **E05-REQ-23:** `Flag known` (creates `WordProgress` if missing, clears `srs`, sets `flaggedKnown: true`, appends `manual_flag_known`) and `Flag struggled` (creates/updates `WordProgress`, sets `flaggedStruggled: true`, appends `manual_flag_struggled`).
- **E05-REQ-24:** Immediate local state update + `onMutated` callback + direct IndexedDB persistence verified via `WordBankView` → `computeProfileSnapshot` round-trip test.
- **E05-REQ-25:** `useKeyBindings` integration: `/` focuses search, `Escape` clears+blurs search or closes detail and returns focus to row button, `ArrowDown`/`ArrowUp`/`j`/`k` navigate visible rows, `Enter` opens detail, and typing inside search (`dsb`) does not trigger route shortcuts.
- **E05-REQ-26:** Failed `saveWordProgress` writes zero `ReviewEvent`s and leaves state unchanged with inline error; failed `appendReviewEvent` after successful `saveWordProgress` displays an explicit partial-write alert with `Retry audit event` and `Inspect backup` link; shard load failures keep tracked rows rendered by `lexemeId` with per-shard retry; `listWordProgress` failure shows inline error with retry.

## Rulings

- Ruling: Preserve existing `srs` state when triggering `Flag struggled` while clearing `srs` on `Reset to unseen`, `Reset to introducing`, and `Flag known` - E05-REQ-22 requires clearing `srs` on resets and `known_baseline` words should never remain scheduled for SRS reviews, whereas preserving FSRS stats on `Flag struggled` avoids silently erasing review history/scheduling state - cost if wrong is a one-line flag flip (`clearSrs: true`).
- Ruling: Default `unseen` shard selection to the first manifest tier (or first tracked tier when manifest fails) and never eagerly load all shards - honors E05-REQ-19's lazy loading contract - cost if wrong is the user picks another tier from the dropdown.

## Verification

- `npx vitest run src/features/profile/WordBankView.test.tsx src/storage/boundaries.test.ts` — exit `0`, **2 test files passed, 15/15 tests passed** (`WordBankView.test.tsx`: 10/10, `boundaries.test.ts`: 5/5).
- `npx eslint src/features/profile/WordBankView.tsx src/features/profile/WordBankView.test.tsx` — exit `0`, zero errors/warnings.
- `npx tsc --noEmit` — exit `0`, zero errors.
- Live `#/bank` browser route check — `NOT VERIFIED` (`src/App.tsx` wiring is intentionally deferred to the coordinator to avoid parallel edit conflicts with `5.2`/`4.2`/`3.3`).
