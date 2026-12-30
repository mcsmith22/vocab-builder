---
title: "Vocab Builder v1 — Architecture Spine"
template: arch-spine
label: "Architecture Spine"
version: 1.0.0
status: final
created: "2026-12-30"
updated: "2026-12-30"
sources:
  - "../initiative-vocab-builder-v1.md"
  - "../prd-vocab-builder-v1/prd-vocab-builder-v1.md"
  - "../../../AGENTS.md"
  - "../../../.github/workflows/deploy.yml"
---

# Vocab Builder v1 — Architecture Spine

## Table of Contents

- [Context and inherited invariants](#context-and-inherited-invariants) — Ticket links, OKR bounds, `INV-1`–`INV-8`
- [Coupling radar](#coupling-radar) — Cross-epic patterns swept from `Saved for this epic`
- [Design paradigm and boundaries](#design-paradigm-and-boundaries) — Module boundaries, entity ownership, dependency flow
- [Invariants and decisions](#invariants-and-decisions) — `AD-1`–`AD-8` verified against OKRs and invariants
- [Consistency conventions](#consistency-conventions) — Naming, IDs, dates, error envelopes, mutation rules
- [Stack](#stack) — Web-verified package versions and Node compatibility note
- [Structural seed and operations](#structural-seed-and-operations) — Hosting, CI, directory scaffold, ERD
- [Contract index](#contract-index) — Shared cross-epic contract pointers
- [Capability map](#capability-map) — `E01`–`E05` mapped to modules and governing ADs
- [Explicitly deferred decisions](#explicitly-deferred-decisions) — Choices parked for epic-level design
- [Open questions](#open-questions) — Unsettled spine calls for user confirmation

## Context and inherited invariants

Driving records: [initiative-vocab-builder-v1.md](../initiative-vocab-builder-v1.md), [prd-vocab-builder-v1.md](../prd-vocab-builder-v1/prd-vocab-builder-v1.md), [AGENTS.md](../../../AGENTS.md), and [deploy.yml](../../../.github/workflows/deploy.yml).

- **OKR bounds this spine must clear:**
  - `OKR-1` (Placement calibration): Passable ≤ 8 min / ≥ 60% unfamiliar in first 20 taught words; Good ≤ 5 min / ≥ 75% unfamiliar.
  - `OKR-2` (Short-burst velocity): Passable ≤ 2.5 s cold load / ≤ 5 min 10-item burst; Good ≤ 1.5 s cold load / ≤ 3 min keyboard-only burst.
  - `OKR-3` (Active-recall retention): Passable ≥ 70% at ≥ 7d; Good ≥ 82% at ≥ 14d.
  - `OKR-4` (Lexicon ceiling): Passable ≥ 50,000 lemmas; Good ≥ 65,000 lemmas; Stretch ≥ 75,000 lemmas.
  - `OKR-5` (Habit stickiness): Passable ≥ 7/14 days; Good ≥ 10/14 days with zero data loss.
- **Inherited binary invariants:** `INV-1` (local-first IndexedDB, never `localStorage`), `INV-2` (static `/vocab-builder/` Pages, zero backend/secrets), `INV-3` (honest estimated lemma/percentile ranges), `INV-4` (graduated active-recall + SRS gate before `mastered`), `INV-5` (full keyboard operability), `INV-6` (validated non-destructive JSON backup import), `INV-7` (drop incomplete source lexicon entries), `INV-8` (meet `OKR-4` Passable floor).
- **Canonical noun normalization:** PRD OKR prose mentions `StudyEvent` and `ReviewLog`; this spine standardizes on **`ReviewEvent`** (matching the PRD Shared Nouns table).
- **Pre-existing repo conventions:** Single-repo (`monorepo`) layout; feature branches → PR with passing CI → `develop` → PR → `main` (`deploy.yml`); Vite `base: '/vocab-builder/'`.

## Coupling radar

Cross-epic signals extracted from `Saved for this epic` notes across `E01`–`E05`:

| Signal | Epics coupled | Architectural response |
|---|---|---|
| Replaceable persistence seam (`StorageAdapter`) | `E01`, `E03`, `E04`, `E05` | Define async repository interface in `src/storage/` backed by Dexie (IndexedDB); UI and domain logic never import Dexie directly (`AD-2`). |
| Canonical lexeme identity & shard versioning | `E02`, `E03`, `E04`, `E05` | Stable `lexemeId` (`<lemma>__<pos>`) and versioned `LexiconManifest` allowing future 100k+ tier shards to append without migrating saved progress (`AD-3`, `AD-4`). |
| Placement → study frontier handoff | `E03`, `E04`, `E05` | Placement persists `PlacementRun` + `known_baseline` `WordProgress` rows via `StorageAdapter`; `E04` reads frontier directly and falls back to Tier 1 if unplaced. |
| Append-only `ReviewEvent` stream feeding profile & SRS | `E03`, `E04`, `E05` | Single canonical `ReviewEvent` record drives both SRS/counter-metric checks and recomputable `ProfileSnapshot` aggregations (`AD-5`). |
| Keyboard-first burst interaction shell | `E01`, `E03`, `E04` | Centralized key-binding helper (`useKeyBindings` / focus management) in app shell so `1–4`, `Enter`, `Space`, `Esc` behave consistently across placement and study (`AD-8`). |
| Daily backlog cap without losing due accuracy | `E04`, `E05` | Scheduler exposes explicit configurable daily review/new budgets in pure domain code so overdue queues never starve frontier words (`AD-6`). |

*(Note: AI and probabilistic boundaries section is omitted — v1 is 100% deterministic with zero runtime LLM/RAG calls.)*

## Design paradigm and boundaries

**Paradigm:** Local-first static Single-Page Application (React + TypeScript) with a **hexagonal / layered modular core**: pure TypeScript domain engines (placement, graduated SRS, profile aggregation) sit decoupled from both React UI and browser IndexedDB behind explicit ports (`StorageAdapter`, `LexiconLoader`).

| Module (`src/`) | Responsibility | Owns | Depends on |
|---|---|---|---|
| `src/domain/` | Pure, framework-free logic: canonical types, graduated state machine, FSRS wrapper, adaptive placement estimator, `ProfileSnapshot` aggregator | Business rules & invariants (`INV-3`, `INV-4`) | `ts-fsrs` only (zero DOM/React/Dexie) |
| `src/storage/` | `StorageAdapter` interface, Dexie IndexedDB implementation, Zod-validated `BackupBundle` export/import | `PlacementRun`, `WordProgress`, `StudySession`, `ReviewEvent` | `src/domain/`, `dexie`, `zod` |
| `src/lexicon/` | `LexiconLoader` reading `LexiconManifest` + lazy-fetched JSON shards with in-memory shard cache | Immutable `Lexeme`, `Tier`, `LexiconManifest` reads | `src/domain/`, `fetch`, `zod` (manifest check) |
| `src/features/placement/` | Adaptive intro quiz UI & keyboard flow | Placement session UX (`E03`) | `domain`, `storage`, `lexicon`, `shared` |
| `src/features/study/` | Short-burst teach → recognition → active recall → SRS review UI | Study burst UX (`E04`) | `domain`, `storage`, `lexicon`, `shared` |
| `src/features/profile/` | Dashboard metrics, band/domain/root breakdowns, word bank & backup controls | Read-only aggregations + manual reset/flag actions (`E05`) | `domain`, `storage`, `lexicon`, `shared` |
| `src/shared/` | Layout shell, keyboard hook, minimal routing, accessible components | Cross-feature UI primitives (`E01`) | React |
| `scripts/lexicon/` | Build-time Python ETL generating sharded JSON + `LexiconManifest` + quality report (`E02`) | Offline build artifact generation | Python + open lexical datasets |

**Telemetry hooks (100% local, zero external analytics):**
- `OKR-1`: `PlacementRun.durationMs` + `ReviewEvent.kind === 'skip_known'` ratio across the first 20 post-placement introduced lexemes.
- `OKR-2`: `performance.now()` cold-ready mark logged in dev/profile diagnostics + `StudySession.durationMs`.
- `OKR-3`: `ReviewEvent` grouped by `intervalDays` (`>= 7`, `>= 14`, `>= 30`).
- `OKR-4`: CI script verifies `LexiconManifest.totalLemmas` and zero invalid rows (`INV-7`, `INV-8`).
- `OKR-5`: Distinct local calendar dates (`YYYY-MM-DD`) in `StudySession` where `status === 'completed'`.

```mermaid
flowchart TD
    UI["features/ (placement, study, profile)"] --> Shared["shared/ (shell, keyboard hooks)"]
    UI --> Domain["domain/ (pure TS: types, SRS, placement, profile)"]
    UI --> Storage["storage/ (StorageAdapter -> Dexie)"]
    UI --> Lexicon["lexicon/ (LexiconLoader -> static shards)"]
    Storage --> Domain
    Lexicon --> Domain
    Scripts["scripts/lexicon/ (build-time Python ETL)"] -.->|generates public/lexicon/| Lexicon
```

## Invariants and decisions

### AD-1 — Static SPA + GitHub Pages subpath deployment `[ADOPTED]`
- **Binds:** `all` (`E01`–`E05`)
- **Prevents:** Broken asset URLs under `/vocab-builder/`, accidental SSR/backend assumptions, or secret leaks in client code (`INV-2`).
- **Rule:** Build as a static Vite SPA with `base: '/vocab-builder/'`, hash routing (`#/`, `#/place`, `#/study`, `#/profile`, `#/bank`) to avoid GitHub Pages SPA 404 rewrites, and zero runtime backend calls or embedded secrets.
- **Why:** Clears `OKR-2` cold load (tiny shell, no server round-trip) and satisfies `INV-2` with zero hosting cost.

### AD-2 — Dexie behind `StorageAdapter` port `[ADOPTED]`
- **Binds:** `E01`, `E03`, `E04`, `E05`
- **Prevents:** `localStorage` quota failures (`INV-1`), Dexie leakage into React/domain code, and destructive backup imports (`INV-6`).
- **Rule:** Persist all learner records in IndexedDB via Dexie v4 behind a narrow async `StorageAdapter` interface in `src/storage/`. Components and domain engines never import `dexie` directly. `BackupBundle` imports validate completely via Zod inside a single read-write transaction before replacing state; validation failure leaves existing data untouched.
- **Why:** Handles 70k+ `WordProgress` rows and append-only `ReviewEvent` logs effortlessly offline, while keeping a clean seam for a future `SyncAdapter`.

### AD-3 — Canonical `lexemeId` and append-only tier shards `[ADOPTED]`
- **Binds:** `E02`, `E03`, `E04`, `E05`
- **Prevents:** Rebuilding the lexicon reassigning IDs and orphaning saved `WordProgress` or `ReviewEvent` rows; giant monolithic JSON killing `OKR-2` load time.
- **Rule:** Key every `Lexeme` by a deterministic canonical slug `<normalized_lemma>__<pos>` (e.g., `perspicacious__adj`). Split static shards to ~5,000 lexemes each (`tier-01.json` .. `tier-15.json`, target ≤ ~450 KB gzipped per shard), indexed by a tiny `manifest.json` (`< 20 KB` gzipped). Future 100k+ rare/archaic packs append higher tier numbers without mutating existing `lexemeId` values.
- **Why:** Cold boot fetches only `manifest.json` + active shard (clears `OKR-2` Good ≤ 1.5 s cold load) and guarantees progress survival (`OKR-5`).

### AD-4 — Build-time open lexicon mix (`wordfreq` + Kaikki/Wiktionary, CC BY-SA 4.0) `[ADOPTED]`
- **Binds:** `E02`
- **Prevents:** Proper-noun/inflection bloat, stub definitions (`INV-7`), missing register/domain or etymology data needed by `E05`, and license violations.
- **Rule:** Rank candidate English lemmas with `wordfreq` (Zipf frequency scale), filter proper nouns/abbreviations/inflections, and enrich definitions, POS, example sentences, register/domain tags, and etymology templates from Kaikki/Wiktionary dumps (optionally cross-checked against Princeton WordNet synsets for core quality). Emit attribution notice (`CC BY-SA 4.0` + `wordfreq` + WordNet if used) in the app footer/about modal and `public/lexicon/ATTRIBUTION.md`. Build output runs offline via Python in `scripts/lexicon/`; pre-built validated shards are committed (or built from pinned release artifact) so GitHub Pages CI does not download multi-GB Wiktionary dumps on every PR.
- **Why:** Only open stack delivering ≥ 65k–75k lemmas (`OKR-4`) *plus* examples, registers, and roots cleanly with zero runtime API.

### AD-5 — Append-only `ReviewEvent` and recomputable `ProfileSnapshot` `[ADOPTED]`
- **Binds:** `E01`, `E03`, `E04`, `E05`
- **Prevents:** Drift between profile dashboard numbers and actual study history (`OKR-3`, `OKR-5`), and un-auditable mastery state changes.
- **Rule:** Record every placement answer, skip, recognition attempt, active-recall attempt, SRS review, and manual reset as an immutable `ReviewEvent` row. Compute `ProfileSnapshot` deterministically in `src/domain/profile.ts` from `WordProgress` + `ReviewEvent` (with optional in-memory memoization), never as a second mutable source of truth.
- **Why:** Makes `E05` reconcilable and debuggable in pure unit tests with zero hidden state drift.

### AD-6 — FSRS (`ts-fsrs`) scheduler + graduated mastery gate `[ADOPTED]`
- **Binds:** `E04`, `E05`
- **Prevents:** Hand-rolled SM-2 bugs, premature `mastered` promotion (`INV-4`), and overdue-queue lockout.
- **Rule:** Wrap `ts-fsrs` inside `src/domain/srs.ts` behind a thin scheduler helper. Enforce `INV-4` deterministically: a word transitions `unseen → introducing → recognition → recall → mastered` only after passing at least one active-recall check and at least one scheduled SRS review interval (default `>= 24h` elapsed review). Cap default burst composition (e.g., configurable `maxDueReviewsPerBurst` + reserved new-word slots) so overdue backlogs do not completely block frontier progress.
- **Why:** FSRS outperforms SM-2 on lapse recovery and retention (`OKR-3`), MIT-licensed, zero backend.

### AD-7 — Stratified adaptive placement estimator `[ADOPTED]`
- **Binds:** `E03`
- **Prevents:** Tedious > 8-minute placement (`OKR-1`), inflated estimates from blind guessing (`Over-skip inflation` counter-metric), and fake exact percentile claims (`INV-3`).
- **Rule:** Build a deterministic 1PL IRT / Elo-style adaptive placement engine in `src/domain/placement.ts` sampling a tiny bundled `placement-probes.json` (~300 curated probe words spanning all frequency tiers, ~20–30 per tier). Stop at high confidence or 40 items (~3–5 min keyboard-only), allow `Know / Unsure / Don't know` plus brief multiple-choice sanity checks on claimed-known frontier words, and output an **estimated lemma range** (e.g., `38,000–45,000 lemmas`) tied to Brysbaert et al. (2016) benchmark notes.
- **Why:** Deterministic, fast (`OKR-1`), unit-testable with synthetic learner curves, zero ML dependencies.

### AD-8 — Deterministic root/affix taxonomy & keyboard command layer `[ADOPTED]`
- **Binds:** `E01`, `E02`, `E03`, `E04`, `E05`
- **Prevents:** Hallucinated etymologies in `E05` root charts and inconsistent keyboard shortcuts breaking `INV-5`.
- **Rule:** In `E02`, map lexemes to a curated static list of ~250 high-value Greek/Latin roots, prefixes, and suffixes cross-matched against Kaikki etymology text; leave unmatched words untagged (`roots: []`) instead of guessing. In `E01`, expose a centralized `useKeyBindings` hook ignoring shortcuts while typing in text inputs unless explicitly mapped (`Enter`/`Esc`).

## Consistency conventions

| Concern | Convention |
|---|---|
| Naming (TS files & modules) | `kebab-case.ts` for utilities/modules, `PascalCase.tsx` for React components, `useX.ts` for hooks |
| Naming (domain nouns) | Exact canonical names: `Lexeme`, `Tier`, `LexiconManifest`, `PlacementRun`, `WordProgress`, `StudySession`, `ReviewEvent`, `ProfileSnapshot`, `BackupBundle` |
| Entity IDs | `lexemeId`: `<normalized_lemma>__<pos>`; session/run/event IDs: `crypto.randomUUID()` |
| Dates & timestamps | UTC ISO-8601 strings (`new Date().toISOString()`) in persisted JSON/IndexedDB; local `YYYY-MM-DD` helper solely for calendar-day streak/habit rollups (`OKR-5`) |
| Schema validation | `zod` schemas validate `LexiconManifest` fetches and `BackupBundle` imports; domain types derive via `z.infer` or shared TS interfaces |
| Pure domain boundary | Code in `src/domain/` must have zero imports from `react`, `dexie`, or `window`/`document` so Vitest runs it in plain Node/fast unit mode |
| Error handling | Return typed result objects (`{ ok: true, value } | { ok: false, error }`) for backup import, shard fetches, and storage calls; show actionable inline recovery UI without crashing the burst |
| Testing | Vitest unit tests for `src/domain/` and `src/storage/` (with `fake-indexeddb`); React Testing Library for key keyboard flows; CI runs lint + typecheck + test + build |
| Git & CI policy | Feature branches → PR with passing `.github/workflows/ci.yml` → `develop` → PR → `main` (`deploy.yml`) |

## Stack

Versions verified via web/npm search on 2026-12-30; exact patch versions lock in `package-lock.json` during `E01`.

| Name | Version | Purpose | Notes |
|---|---|---|---|
| Node.js (CI & local) | **24.x** | Dev, Vitest, Vite build | Required for `ts-fsrs` v6; bump `deploy.yml` and `ci.yml` (and local nvm) to Node 24 in `E01`. |
| Vite | `^8.4.6` | Static bundler & dev server | Set `base: '/vocab-builder/'` |
| React / React DOM | `^19.x` | UI rendering | Static SPA with hash routing |
| TypeScript | `^5.x` | Strict typing | `strict: true`, `noUncheckedIndexedAccess: true` |
| Dexie + `dexie-react-hooks` | `^4.4.7` / `^4.4.0` | IndexedDB wrapper behind `StorageAdapter` | Native `EntityTable` TS typing |
| `ts-fsrs` | `^6.0.0` (MIT) | FSRS spaced-repetition scheduler (`E04`) | Node 24 required (decided above) |
| `zod` | `^3.x` or `^4.x` (lock in `E01`) | `BackupBundle` & `LexiconManifest` validation | `INV-6` non-destructive import guard |
| Vitest + `fake-indexeddb` | Lock in `E01` | Fast unit & storage tests in CI | Zero browser required for core logic |
| Python (build-time only) | `3.11+` | `scripts/lexicon/` ETL pipeline (`E02`) | Uses `wordfreq` (Apache-2.0 code / CC BY-SA data notes) + Kaikki JSONL (CC BY-SA 4.0) |

## Structural seed and operations

- **Deployment & environments:** Production deploys automatically from `main` to `https://www.maxwellcsmith.com/vocab-builder/` via [.github/workflows/deploy.yml](../../../.github/workflows/deploy.yml). PR checks targeting `develop` and `main` run via `.github/workflows/ci.yml` (created in `E01`: `npm ci`, lint, `tsc --noEmit`, `vitest run`, `npm run build`, and lexicon manifest validation once `E02` lands).
- **Backup / recovery:** Zero server database; local JSON `BackupBundle` export/import (`INV-6`). Shards are immutable static assets versioned under GitHub Pages.
- **Cost envelope:** $0/month (GitHub Pages free public hosting + offline local-first IndexedDB + free open datasets).
- **Pre-ship verification gates:** CI blocks PR merges on lint, TypeScript check, Vitest suite, Vite production build, and (from `E02` onward) lexicon manifest checks (`>= 50,000` lemmas, zero missing POS/definitions).

```text
vocab-builder/
├── .github/workflows/
│   ├── ci.yml                 # E01: lint, typecheck, test, build on PRs
│   └── deploy.yml             # existing: Pages deploy from main
├── public/lexicon/            # E02: generated static shards + manifest + ATTRIBUTION.md
│   ├── manifest.json
│   ├── placement-probes.json
│   ├── ATTRIBUTION.md
│   └── shards/tier-01.json ...
├── scripts/lexicon/           # E02: reproducible Python ETL + validator
└── src/
    ├── domain/                # pure TS: types, srs, placement, profile, state machine
    ├── storage/               # StorageAdapter interface, Dexie impl, backup codec
    ├── lexicon/               # LexiconLoader + shard cache
    ├── features/
    │   ├── placement/         # E03
    │   ├── study/             # E04
    │   └── profile/           # E05
    ├── shared/                # shell, hash router, useKeyBindings, UI primitives
    └── main.tsx
```

```mermaid
erDiagram
    Tier ||--o{ Lexeme : groups
    Lexeme ||--o| WordProgress : tracks
    Lexeme ||--o{ ReviewEvent : records
    PlacementRun ||--o{ ReviewEvent : produces
    StudySession ||--o{ ReviewEvent : produces
    WordProgress ||--o{ ReviewEvent : updates
    WordProgress }o--|| ProfileSnapshot : aggregates
    ReviewEvent }o--|| ProfileSnapshot : aggregates
```

## Contract index

Cross-epic contracts are authored as TypeScript/Zod modules inside the owning epic and referenced by other epics:

| Contract | Status | Owning epic | Canonical path (planned) |
|---|---|---|---|
| `DomainTypes` (`Lexeme`, `WordProgress`, `ReviewEvent`, `PlacementRun`, `StudySession`, `ProfileSnapshot`) | Planned | `E01` | `src/domain/types.ts` |
| `StorageAdapter` & `BackupBundle` Zod schema | Planned | `E01` | `src/storage/adapter.ts`, `src/storage/backup.ts` |
| `LexiconManifest` & Shard JSON schema (+ `placement-probes.json`) | Planned | `E02` | `public/lexicon/manifest.json`, `src/lexicon/schema.ts` |
| `GraduatedStateMachine` & `SrsScheduler` wrapper | Planned | `E04` | `src/domain/srs.ts`, `src/domain/mastery.ts` |
| `PlacementEstimator` | Planned | `E03` | `src/domain/placement.ts` |
| `ProfileAggregator` | Planned | `E05` | `src/domain/profile.ts` |

## Capability map

| Epic | Capability | Primary location | Governing ADs / conventions |
|---|---|---|---|
| `E01` | `CAP-1` Static Hosting, Storage & CI | `src/shared/`, `src/storage/`, `src/domain/types.ts`, `.github/workflows/ci.yml` | `AD-1`, `AD-2`, `AD-5`, `AD-8` |
| `E02` | `CAP-2` Sharded Top-0.1% Lexicon | `scripts/lexicon/`, `public/lexicon/`, `src/lexicon/` | `AD-3`, `AD-4`, `AD-8`, `INV-7`, `INV-8` |
| `E03` | `CAP-3` Adaptive Placement Baseline | `src/domain/placement.ts`, `src/features/placement/` | `AD-2`, `AD-5`, `AD-7`, `AD-8`, `INV-3`, `INV-5` |
| `E04` | `CAP-4` Graduated Study & Spaced Repetition | `src/domain/srs.ts`, `src/domain/mastery.ts`, `src/features/study/` | `AD-2`, `AD-3`, `AD-5`, `AD-6`, `AD-8`, `INV-4`, `INV-5` |
| `E05` | `CAP-5` Learner Profile & Word Bank | `src/domain/profile.ts`, `src/features/profile/` | `AD-2`, `AD-3`, `AD-5`, `AD-8`, `INV-3` |

## Explicitly deferred decisions

| Deferred decision | Owning epic | Revisit trigger |
|---|---|---|
| Exact active-recall grading rules (exact match vs. typo/Levenshtein tolerance, hints, synonyms — `OQ-3`) | `E04` | During `E04` refinement / `arch-epic` |
| Concrete UI styling system, typography, chart library (Recharts vs. lightweight SVG) | `E01` / `E05` | When Sally (`ux-system`) runs or during `E05` implementation |
| Dexie secondary index definitions and exact shard JSON compression/field short-names | `E01` / `E02` | During `E01` / `E02` story implementation |
| Placement stopping thresholds, exact IRT step size, and spot-check ratio | `E03` | During `E03` refinement |
| Optional `SyncAdapter` cloud protocol (Supabase Auth + Postgres) | Post-v1 | When study moves to a second device |
| 100k+ rare/archaic/specialist expansion shards | Post-v1 | When learner nears the top tiers of v1 ladder |
| Offline PWA service worker / Web Speech pronunciation polish | Post-v1 | If offline commuting or audio gaps surface after week 2 |

## Open questions

None blocking — `OQ-A1` (Node 24 + `ts-fsrs` v6), `OQ-A2` (`wordfreq` + Kaikki/Wiktionary, CC BY-SA 4.0), and `OQ-A3` (`AD-2`–`AD-8`) were approved on 2026-12-30, resolving initiative questions `OQ-1`, `OQ-2`, and `OQ-5`. Remaining epic-scoped decisions sit in [Explicitly deferred decisions](#explicitly-deferred-decisions).
