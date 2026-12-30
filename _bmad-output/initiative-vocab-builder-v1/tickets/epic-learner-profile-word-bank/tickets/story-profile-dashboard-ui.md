---
id: 2
type: story
title: "Keyboard-friendly learner profile dashboard UI"
parent: epic-learner-profile-word-bank
covers: [E05-REQ-11, E05-REQ-12, E05-REQ-13, E05-REQ-14, E05-REQ-15, E05-REQ-16, E05-REQ-17, E05-REQ-18]
okrs: [OKR-3, OKR-5]
invariants: [INV-1, INV-2, INV-3, INV-5]
context:
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-learner-profile-word-bank/epic-learner-profile-word-bank.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
  - src/domain/types.ts
  - src/storage/adapter.ts
  - src/lexicon/loader.ts
  - src/features/profile/BackupPanel.tsx
  - src/App.tsx
after: [1, "1.3", "epic-sharded-lexicon-pipeline", "epic-adaptive-placement-quiz", "epic-graduated-study-srs"]
refined: true
hitl: false
risk: medium
---

# Keyboard-friendly learner profile dashboard UI

## Description

Replaces the `#/profile` placeholder in `src/App.tsx` with a live, keyboard-friendly `ProfileView` dashboard powered by `computeProfileSnapshot` (Story 1), `StorageAdapter`, and `LexiconLoader` — keeping all four profile lenses front and center with lightweight zero-bloat SVG/HTML bars while preserving Story `1.3`'s `<BackupPanel>` intact.

**Key outcomes:**
- **All four lenses on one screen:** Estimated lemma/percentile range + tier completion bars (`INV-3`), retention (`OKR-3`) & weak frequency bands, domain/register breakdowns, and weak Greek/Latin roots/affixes (`AD-8`) with transparent uncategorized counts.
- **Health & counter-metric visibility:** Surfaces distinct active days (`OKR-5`), completed bursts, median burst duration, first-20 skip ratio, and inline warning alerts for over-skip inflation (`>= 30%`) and overdue backlog (`> 100`).
- **Immediate reconciliation & resilience:** Recomputes immediately after keyboard refresh (`r`) or `<BackupPanel>` import, and degrades gracefully on storage or lexicon errors while keeping backup recovery available.

## Requirements

- **E05-REQ-11 — Live `#/profile` dashboard preserving `<BackupPanel>`:** WHEN a learner navigates to `#/profile` (`d` shortcut), the app shell shall render the live `ProfileView` dashboard powered by `StorageAdapter`, `LexiconLoader`, and `computeProfileSnapshot` while preserving Story `1.3`'s `<BackupPanel>` export/import controls intact below the dashboard.
- **E05-REQ-12 — Honest estimate banner (`INV-3`):** WHEN `ProfileView` renders, it shall display the estimated lemma range, estimated percentile range, and visible Brysbaert et al. (2016) benchmark note (never as exact population percentiles); IF no completed `PlacementRun` exists, THEN it shall render an unplaced state linking directly to `#/place`.
- **E05-REQ-13 — Zero-bloat tier completion bars UI:** WHEN `ProfileView` renders tier progress summaries, it shall render accessible horizontal SVG/HTML stacked bars (adding zero external chart library dependencies) showing `known_baseline`, `learning`, `mastered`, `struggled`, and `unseen` counts per tier.
- **E05-REQ-14 (OKR-3) — Retention & weak frequency bands UI:** WHEN `ProfileView` renders accuracy lenses, it shall display `>= 7d`, `>= 14d`, and `>= 30d` retention buckets (`correct / attempts`, percentage, and empty-state text at zero attempts) alongside weak frequency bands ordered weakest-first.
- **E05-REQ-15 — Domain, register & root/affix lenses UI (`AD-8`):** WHEN `ProfileView` renders lexical breakdowns, it shall display domain accuracy, register accuracy, and weak Greek/Latin root/affix accuracy bars alongside explicit uncategorized rollup counts for unmatched words.
- **E05-REQ-16 (OKR-5) — Diagnostics & counter-metric alerts UI:** WHEN `ProfileView` renders study health, it shall display `distinctActiveDays`, `completedBurstsCount`, `dueReviewCount`, `medianBurstDurationMs` (when present), and `skipKnownRatioFirst20` (when present), surfacing prominent inline alerts when over-skip failure rate is `>= 30%` or overdue reviews exceed `100`.
- **E05-REQ-17 — Immediate refresh & backup reconciliation:** WHEN a learner presses `r` outside a text input (via `useKeyBindings`), clicks Refresh, or finishes a valid backup import in `<BackupPanel>`, `ProfileView` shall immediately recompute its displayed `ProfileSnapshot` from IndexedDB without requiring a manual page reload.
- **E05-REQ-18 — Profile storage & lexicon failure fallback:** IF `StorageAdapter` read calls return `{ ok: false, error }`, THEN `ProfileView` shall render an inline error with retry while keeping `<BackupPanel>` usable; IF `LexiconLoader` fails to load manifest or shards, THEN `ProfileView` shall show a degraded-metadata notice while still rendering IndexedDB-derived counts, retention, active days, and counter-metrics.

## Invariants & Boundaries

- Binding invariants: `INV-1` (reads exclusively via `StorageAdapter`, zero `localStorage`), `INV-2` (static `/vocab-builder/` bundle, zero runtime backend or heavy chart dependencies), `INV-3` (honest estimated ranges with Brysbaert et al., 2016 benchmark note), `INV-5` (keyboard-accessible controls and `r` refresh via `useKeyBindings`).
- Must not change: `<BackupPanel>` export/import validation behavior or existing `BackupPanel.test.tsx` contracts (add only an optional callback prop such as `onImportSuccess?: () => void`).
- Out of scope: External charting libraries (Recharts, Chart.js, D3), `#/bank` word list/mutation UI (`S3`), social leaderboards, or streak guilt notifications.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E05-REQ-11 | Render `App` at `#/profile` with seeded `StorageAdapter` | Live `ProfileView` sections render alongside `<BackupPanel>` export/import controls | React Testing Library test |
| E05-REQ-12 | Render with no `PlacementRun` vs. completed `PlacementRun` | Unplaced state links to `#/place`; placed state displays lemma/percentile range + Brysbaert et al. (2016) note | RTL test |
| E05-REQ-13 | Seed tiers with mixed stage counts; check `package.json` | Accessible stacked SVG/HTML bars show all 5 counts; zero charting libraries added | RTL test + `package.json` check |
| E05-REQ-14 | Render with graded reviews (`>= 7d`, `>= 14d`, `>= 30d`) and empty reviews | Accurate percentages and counts; empty-state text at zero attempts; weak bands weakest-first | RTL test |
| E05-REQ-15 | Render with tagged and untagged (`roots: []`) lexemes | Domain/register/root bars display plus explicit uncategorized count outside root weakness ranking | RTL test |
| E05-REQ-16 | Seed healthy state vs. `>= 30%` over-skip and `> 100` overdue reviews | Habit/burst metrics visible; inline warning alerts appear only when thresholds are crossed | RTL test |
| E05-REQ-17 | Press `r`, click Refresh, or import valid backup via `<BackupPanel>` | Displayed counts and snapshot metrics update immediately without page reload | RTL integration test |
| E05-REQ-18 | Mock failing `StorageAdapter` and failing `LexiconLoader` | Storage error shows retry while `<BackupPanel>` stays interactive; lexicon error degrades gracefully with IDB counts visible | Negative RTL tests |

Verify: Run the built app under `/vocab-builder/#/profile` (or RTL integration suite), confirm all four profile lenses, `<BackupPanel>`, and keyboard `r` refresh work with zero console errors or horizontal overflow, and import a valid backup to see profile numbers update immediately.

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-learner-profile-word-bank/epic-learner-profile-word-bank.md`, section Requirements
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-1`, `AD-2`, `AD-5`, `AD-8`
- contract — `src/storage/adapter.ts`
- contract — `src/lexicon/loader.ts`
- context — `src/features/profile/BackupPanel.tsx`
- context — `src/App.tsx`

## Notes

- Assumption: No `ux-epic` exists yet; reuse existing `src/index.css` light/dark theme tokens (`--surface`, `--border`, `--accent`, `--muted`, `--fg`, `--focus`) and semantic HTML landmarks (`<section>`, `<dl>`, `<table>`, `role="progressbar"`).
- Assumption: Lazy-load only shards referenced by tracked `WordProgress`/`ReviewEvent` tier IDs when enriching metadata so `#/profile` does not eagerly download all lexicon shards.
