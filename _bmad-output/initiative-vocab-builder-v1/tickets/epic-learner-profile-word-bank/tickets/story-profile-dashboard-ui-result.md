---
title: "Keyboard-friendly learner profile dashboard UI"
ticket: story-profile-dashboard-ui
parent: "epic-learner-profile-word-bank"
status: built
interactive: false
review: low
baseline_revision: "UNAVAILABLE_IN_SANDBOX"
covers:
  - E05-REQ-11
  - E05-REQ-12
  - E05-REQ-13
  - E05-REQ-14
  - E05-REQ-15
  - E05-REQ-16
  - E05-REQ-17
  - E05-REQ-18
okrs:
  - OKR-3
  - OKR-5
invariants:
  - INV-1
  - INV-2
  - INV-3
  - INV-5
---

# Story 5.2 Result — Learner profile dashboard UI

## Summary

Implemented the live, keyboard-friendly `#/profile` dashboard (`ProfileDashboard`) strictly inside `src/features/profile/` using pure `computeProfileSnapshotWithDiagnostics` (`src/domain/profile.ts`), `StorageAdapter`, lazy `LexiconLoader`, and `useKeyBindings`. Added zero external charting dependencies, zero `dexie` imports outside `src/storage/`, and zero `localStorage` usage.

Left `src/features/profile/BackupPanel.tsx`, `src/App.tsx`, `src/shared/`, `src/domain/`, `src/storage/`, `src/lexicon/`, `src/features/study/`, `src/features/placement/`, and `package.json` untouched per concurrent-agent isolation constraints.

## Files Created

- `src/features/profile/ProfileDashboard.tsx` — Live dashboard container loading IndexedDB records in parallel via `StorageAdapter`, lazy-loading only tracked `WordProgress` tier shards via `LexiconLoader`, handling `r` keyboard refresh via `useKeyBindings`, exposing `refreshTrigger` for backup-import reconciliation, rendering all 4 profile lenses, and degrading gracefully on storage or lexicon errors.
- `src/features/profile/ProfileCharts.tsx` — Pure presentational zero-dependency accessible chart components: `TierStackedBars` (SVG horizontal stacked bars for `known_baseline`, `learning`, `mastered`, `struggled`, `unseen`), `RetentionBuckets` (`>= 7d`, `>= 14d`, `>= 30d` with empty-state text at zero attempts), and `AccuracyBreakdownList` (weakest-first `<progress>` bars with explicit uncategorized rollup notice).
- `src/features/profile/profile.css` — Responsive light/dark styles reusing `src/index.css` theme tokens (`--surface`, `--bg`, `--border`, `--accent`, `--accent-bg`, `--muted`, `--fg`, `--focus`).
- `src/features/profile/ProfileDashboard.test.tsx` — 6 React Testing Library tests covering unplaced/placed estimate banner (`INV-3`), all 4 lenses, lazy shard loading, overdue backlog alert (`> 100`), over-skip alert (`>= 30%`), `r` shortcut + editable input guard + Refresh button + `refreshTrigger`, storage failure + Retry recovery, and manifest/shard degraded-metadata fallback.

## Exported Props for `src/App.tsx` Integration

```ts
import { ProfileDashboard, type ProfileDashboardProps } from './features/profile/ProfileDashboard.tsx';

export interface ProfileDashboardProps {
  readonly storage?: StorageAdapter;
  readonly lexicon?: LexiconLoader;
  readonly onNavigate?: (route: AppRoute) => void;
  /** Increment to trigger an immediate recomputation (e.g. after a backup import). */
  readonly refreshTrigger?: number;
  /** Optional fixed UTC ISO-8601 timestamp override for deterministic display/testing. */
  readonly nowIso?: string;
  /** Optional local timezone offset override in minutes (defaults to browser local time). */
  readonly timezoneOffsetMinutes?: number;
}
```

Suggested `App.tsx` wiring once `BackupPanel` exposes an optional `onImportSuccess?: () => void` callback:
- Keep `<BackupPanel storage={storage} onImportSuccess={() => setProfileRefresh((n) => n + 1)} />` below `<ProfileDashboard storage={storage} lexicon={lexicon} onNavigate={navigate} refreshTrigger={profileRefresh} />`.

## Rulings

- Ruling: Exposed `refreshTrigger?: number` prop on `ProfileDashboard` instead of modifying `BackupPanel.tsx` or rendering a duplicate `<BackupPanel>` internally - preserves `BackupPanel.tsx` and `src/App.tsx` isolation while supporting immediate post-import reconciliation (`E05-REQ-17`) once the coordinator wires `onImportSuccess` - cost if wrong: one-line wiring in `App.tsx` and optional prop in `BackupPanel.tsx`.
- Ruling: Lazy-loaded only shards whose `tierId` appears in tracked `WordProgress` rows (`E05-REQ-18` / story note) and skipped shard requests when `loadManifest()` fails - avoids eagerly fetching unused shards or spamming failing network requests - cost if wrong: low; reviews referencing a lexeme without a `WordProgress` row fall back cleanly to uncategorized rollup counts.
- Ruling: Performed all async reads inside `useEffect` and called `setState` only in async resolution callbacks (never synchronously in effect body) - satisfies React 19 `react-hooks/set-state-in-effect` ESLint rule with zero warnings.

## Verification Output

- `./node_modules/.bin/vitest run src/features/profile/`:
  - `src/features/profile/ProfileDashboard.test.tsx`: **6 passed (6)** (307ms)
  - Total: **1 test file passed (1), 6 tests passed (6)**
- `./node_modules/.bin/eslint src/features/profile/`:
  - Exited with code **0** (0 errors, 0 warnings)
- `./node_modules/.bin/tsc --noEmit`:
  - Exited with code **0** (0 errors across the project)
- `./node_modules/.bin/vitest run src/storage/boundaries.test.ts`:
  - `src/storage/boundaries.test.ts`: **5 passed (5)** (220ms)
- `./node_modules/.bin/tsc -p tsconfig.node.json --noEmit`:
  - Exited with code **0** (0 errors)
- `./node_modules/.bin/vite build`:
  - Exited with code **0** (`132 modules transformed`, built in 111ms)
- Note: Full `App.tsx` wiring and live browser screenshot check under `/vocab-builder/#/profile` are deferred until the coordinator integrates `<ProfileDashboard>` and `BackupPanel` `onImportSuccess` into `src/App.tsx`.
