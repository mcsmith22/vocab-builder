---
title: "Vocab Builder v1 — Initiative PRD"
template: prd
label: "Initiative PRD"
version: 1.5.0
status: final
created: "2026-12-29"
updated: "2026-12-29"
sources:
  - "../initiative-vocab-builder-v1.md"
  - "../../../AGENTS.md"
  - "../../../README.md"
---

# Vocab Builder v1 — Initiative PRD

## Table of Contents

- [Problem and users](#problem-and-users) — Solo learner, laptop short-burst habit, non-users
- [OKRs](#okrs) — Three-band outcomes, measurement methods, counter-metrics
- [Scope and non-goals](#scope-and-non-goals) — In now, later, never
- [Invariants](#invariants) — Binary EARS rules inherited by every epic
- [Shared nouns and seams](#shared-nouns-and-seams) — Core domain nouns, ER diagram, external seams
- [Journeys](#journeys) — Baseline placement, daily burst, profile review flows
- [Capabilities Matrix](#capabilities-matrix) — Durable `CAP-N` mapped to epics and OKRs
- [Epic map](#epic-map) — Vertical slices `E01`–`E05` and recommended starting epic
- [Deferred decisions and risks](#deferred-decisions-and-risks) — Open questions and initiative-wide risks
- [Assumptions](#assumptions) — Baseline defaults accepted pending real-use calibration

## Problem and users

Audience: the repository owner (solo builder and sole learner) plus coding agents implementing downstream epics. Inputs: [initiative-vocab-builder-v1.md](../initiative-vocab-builder-v1.md), [AGENTS.md](../../../AGENTS.md), [README.md](../../../README.md), and the 2026-12-29 scoping session.

- **Problem:** General vocabulary apps either drill basic words a fluent native speaker already knows, hide real progress behind vague streaks, or lock learning data in vendor clouds. None provide a laptop-first, short-burst climb aimed at top 0.1% English mastery (~60,000–75,000 lemmas, estimated from Brysbaert et al., 2016 benchmarks).
- **Primary user:** One power learner — the repository owner — studying primarily on a laptop in 2–5 minute keyboard-driven bursts.
- **Job to be done:** Measure a realistic baseline once, spend short bursts exclusively at the true frontier of unknown words, graduate words from recognition to active recall under spaced repetition, and inspect concrete gaps by band, domain/register, and root/affix.
- **Non-users (v1):** General public audiences, classrooms, multi-user accounts, social learners, and mobile-first casual streak users.

## OKRs

### Objective 1: Place accurately and make every short burst worth opening

| ID | Measure | Today | Passable (floor) | Good (target) | Excellent (stretch) | How measured & when read | Epics |
|---|---|---|---|---|---|---|---|
| **OKR-1 — Placement calibration** | Time and accuracy of initial baseline placement across frequency bands | None (new app) | Completes in ≤ 8 min; post-placement first 20 taught words contain ≥ 60% genuinely unfamiliar words | Completes in ≤ 5 min; first 20 taught words contain ≥ 75% unfamiliar words | Completes in ≤ 3 min; repeat calibration estimate stays within ±10% | Placement timer log + "already know" skip rate in first 20 `StudyEvent` records; read after week 1 | `E03`, `E02` |
| **OKR-2 — Short-burst velocity** | Cold load and completion time for a standard study burst using keyboard only | None (new app) | Initial interactive load ≤ 2.5 s on broadband; 10-item burst completes in ≤ 5 min with mouse only optional | Initial load ≤ 1.5 s; 10-item burst completes in ≤ 3 min with zero mouse clicks | Initial load ≤ 1.0 s; 10-item burst completes in ≤ 2.5 min offline after first shard load | Browser Performance timing + local burst duration telemetry in `ProfileSnapshot`; read after week 2 | `E01`, `E02`, `E04` |

### Objective 2: Build durable, measurable mastery toward top 0.1% coverage

| ID | Measure | Today | Passable (floor) | Good (target) | Excellent (stretch) | How measured & when read | Epics |
|---|---|---|---|---|---|---|---|
| **OKR-3 — Active-recall retention** | 14-day review accuracy on graduated words promoted past recognition | None (new app) | ≥ 70% correct on due reviews ≥ 7 days after graduation | ≥ 82% correct on due reviews ≥ 14 days after graduation | ≥ 90% correct on due reviews ≥ 30 days after graduation | Local `ReviewLog` aggregation grouped by interval length; read at day 14 and day 30 | `E04`, `E05` |
| **OKR-4 — Lexicon ceiling** | Unique, deduplicated, frequency-ranked English lemmas shipped with definitions | 0 | ≥ 50,000 lemmas with part of speech and definition | ≥ 65,000 lemmas covering estimated top 0.1% target range (60k–75k) | ≥ 75,000 lemmas with examples, domain/register tags, and root/affix links | Build-time lexicon manifest verification script in CI; read when `E02` merges | `E02` |
| **OKR-5 — Habit stickiness** | Days with ≥ 1 completed burst in the first 14 days of personal use | 0 | ≥ 7 of 14 days | ≥ 10 of 14 days | ≥ 12 of 14 days with zero lost progress across browser restarts | Distinct local calendar days with ≥ 1 completed burst in `StudySession`; read at day 14 | `E04`, `E05`, `E01` |

### Counter-metrics

| Counter-metric | Keeps honest | Signal of failure |
|---|---|---|
| **Over-skip inflation** | `OKR-1`, `OKR-3` | Learner marks words "known" during placement or study, then fails ≥ 30% on later spot checks. |
| **Shallow-card padding** | `OKR-4` | Lemma count climbs above 60k by admitting proper nouns, inflected duplicates, or blank/stub definitions. |
| **Review-queue burnout** | `OKR-5`, `OKR-3` | Overdue review backlog exceeds 100 words after 14 days and blocks new-word bursts. |

## Scope and non-goals

### In now (v1)
- Static Vite + React + TypeScript app hosted on GitHub Pages at `https://www.maxwellcsmith.com/vocab-builder/` (`base: '/vocab-builder/'`).
- PR CI pipeline running checks on feature branches targeting `develop`, and production deploys from `main` via `.github/workflows/deploy.yml`.
- Sharded, lazy-loaded static lexicon covering ~60,000–75,000 frequency-ranked English lemmas (labeled honestly as an estimated top 0.1% range, not an exact population percentile).
- Adaptive placement quiz estimating baseline lemma count, confidence across bands, and starting frontier.
- Keyboard-first 2–5 minute study bursts (`1–4`, `Enter`, `Space`, typed input).
- Graduated mastery progression: teach card → recognition check → active recall/production → spaced-repetition review → mastered.
- Learner profile displaying:
  - Estimated lemma count, percentile range, and tier completion bars
  - Retention/review accuracy and weak frequency bands
  - Domain/register breakdown (literary, academic, scientific, archaic, etc.) and weak roots/prefixes/suffixes
  - Inspectable and resettable `known / learning / struggled` word bank
- Local-first IndexedDB persistence behind a clean `StorageAdapter` interface, plus JSON export/import backup and restore.

### Later (trigger to bring in)
- **Expandable rare/archaic/specialist shards (100k+ lemmas)** — bring in once the learner finishes or approaches the top tiers of the ~60k–75k ladder.
- **Optional cloud sync adapter (e.g., Supabase)** — bring in if study expands to a second device and manual JSON export/import becomes annoying.
- **Browser audio pronunciation polish / offline PWA caching** — bring in if offline laptop commutes or spoken pronunciation gaps matter after week 2.

### Never (v1 non-goals)
- Multi-user accounts, login walls, billing, or marketing onboarding funnels.
- Social features, leaderboards, or push-notification streak guilt mechanics.
- Runtime backend server or server-side database hosted on GitHub Pages.
- Secrets, API keys, or live paid LLM calls embedded in the public client bundle.
- `localStorage` persistence for per-word state or dictionary content.

## Invariants

Binary pass or fail rules inherited by every epic, written in EARS Ubiquitous or Unwanted syntax.

- **INV-1 — Local-first persistence:** The application shall store all learner profile data, word states, and review logs in IndexedDB through a replaceable storage interface, never in `localStorage`.
- **INV-2 — Static Pages compatibility:** The build output shall run from static files under `/vocab-builder/` with zero runtime backend server or secret keys embedded in client bundles.
- **INV-3 — Honest vocabulary estimates:** The learner profile shall present lemma counts and percentile bands as estimated ranges tied to documented benchmark assumptions, never as exact population percentiles.
- **INV-4 — Graduated mastery gate:** The scheduler shall require at least one successful active-recall check and one spaced-repetition review interval before setting a word's state to `mastered`.
- **INV-5 — Full keyboard operability:** The placement quiz and study burst screens shall allow starting, answering, grading, advancing, and exiting using keyboard inputs only.
- **INV-6 — Non-destructive backup round-trip:** IF the user imports a valid exported JSON backup, THEN the storage adapter shall validate the schema before overwriting local records and preserve existing data on validation failure.
- **INV-7 — Data quality floor:** IF a source dictionary entry lacks a lemma headword, part of speech, or non-empty definition, THEN the lexicon build pipeline shall exclude that entry from published shards.
- **INV-8 — Lexicon ceiling compliance:** The published v1 lexicon shall meet or exceed the Passable floor of Lexicon ceiling (`OKR-4`).

## Shared nouns and seams

### Core shared nouns

| Noun | What it is | Major states | Record owner |
|---|---|---|---|
| **Lexeme** | One deduplicated lemma entry with frequency rank, Zipf score, tier ID, POS, definition(s), example, register/domain tags, and root/affix tags | Static immutable (versioned by `lexiconVersion`) | Lexicon shards (`E02`) |
| **Tier** | Frequency-ranked band grouping ~5,000 lexemes (e.g., Core → Fluent → Educated → Scholarly → Top-0.1% frontier) | `locked` / `active` / `skipped_by_placement` / `completed` | Derived from `LexiconManifest` (`E02`) + `WordProgress` (`E04`) |
| **LexiconManifest** | Index listing `lexiconVersion`, shard URLs, word counts, tier boundaries, and content hashes | Static immutable | `E02` build output |
| **PlacementRun** | One adaptive baseline assessment session producing band confidence scores and an estimated lemma range | `in_progress` / `completed` / `abandoned` | IndexedDB via `StorageAdapter` (`E01`, `E03`) |
| **WordProgress** | Per-lexeme learner record holding mastery stage, SRS scheduling state, accuracy counts, and manual flags | `unseen` / `known_baseline` / `introducing` / `recognition` / `recall` / `mastered` / `struggled` | IndexedDB via `StorageAdapter` (`E01`, `E04`, `E05`) |
| **StudySession** | One short burst (2–5 min) mixing due reviews and frontier new words | `active` / `completed` / `abandoned` | IndexedDB via `StorageAdapter` (`E01`, `E04`) |
| **ReviewEvent** | Immutable graded attempt (recognition, recall, skip, or manual reset) with response time and correctness | Append-only | IndexedDB via `StorageAdapter` (`E01`, `E03`, `E04`) |
| **ProfileSnapshot** | Aggregated read model for estimated lemma range, tier bars, retention, weak bands, domain/register accuracy, and weak roots/affixes | Derived / recomputable from `WordProgress` + `ReviewEvent` | Computed layer (`E05`) |
| **BackupBundle** | Versioned JSON snapshot exporting profile, placement runs, word progress, and review events | `exported` / `validated` / `imported` | `StorageAdapter` (`E01`) |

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

```mermaid
stateDiagram-v2
    [*] --> unseen
    unseen --> known_baseline: placement knows
    unseen --> introducing: burst introduces
    introducing --> recognition: card studied
    recognition --> recall: recognition passed
    recall --> mastered: recall + SRS review passed
    recognition --> struggled: repeated misses
    recall --> struggled: repeated misses
    mastered --> recall: due review missed
    struggled --> introducing: re-study
    known_baseline --> introducing: manual reset
    mastered --> unseen: manual reset
```

### External seams

| Seam | What crosses | Owner of other side |
|---|---|---|
| **GitHub Pages static hosting** | Built HTML/CSS/JS bundle and chunked JSON lexicon shards served under `/vocab-builder/` | GitHub Pages (`mcsmith22/vocab-builder` `main` branch) |
| **Open lexical datasets (build-time only)** | Raw word frequencies, definitions, POS, examples, register labels, etymology/roots | Upstream open datasets (WordNet / Kaikki / `wordfreq` — settled in `OQ-1`) |
| **Browser IndexedDB** | Structured local learner data (`PlacementRun`, `WordProgress`, `StudySession`, `ReviewEvent`) | User's browser |
| **Local file system** | User-initiated JSON `BackupBundle` download and upload | User's laptop |
| **Future `SyncAdapter` (not v1)** | Versioned `BackupBundle` / event delta contract | Future cloud backend (e.g., Supabase) |

```mermaid
flowchart LR
    Datasets["Open Lexical Datasets (build-time)"] -->|E02 build script| Shards["Static JSON Shards + Manifest"]
    Shards -->|GitHub Pages deploy| App["Vocab Builder SPA (React + TS)"]
    App -->|StorageAdapter| IDB["Browser IndexedDB"]
    App -->|JSON export/import| File["Local BackupBundle JSON"]
    App -.->|future v2 seam| Sync["Optional SyncAdapter"]
```

## Journeys

### UJ-1 — First-run baseline placement
1. Owner opens `www.maxwellcsmith.com/vocab-builder/` on a laptop; app loads `LexiconManifest` and initial placement shard (`E01`, `E02`).
2. Owner completes an adaptive keyboard-driven placement quiz spanning frequency bands (`E03`).
3. App records `PlacementRun`, marks lower bands `skipped_by_placement` / `known_baseline`, sets the starting frontier, and displays estimated lemma count and confidence curve (`E03`, `E05`).

### UJ-2 — Daily 2–5 minute study burst
1. Owner opens the app and launches a burst with one keystroke (`E01`, `E04`).
2. App mixes due spaced-repetition reviews with frontier new words drawn from the active shard (`E02`, `E04`).
3. Owner studies teach cards, answers recognition checks, and types active-recall answers using keyboard shortcuts (`E04`).
4. App logs `ReviewEvent` entries, updates `WordProgress` mastery stages and next due dates, and updates summary stats immediately (`E01`, `E04`, `E05`).

### UJ-3 — Profile inspection, reset, and backup
1. Owner opens the learner profile to review estimated lemma range, tier completion bars, retention rate, weak frequency bands, domain/register accuracy, and weak roots/affixes (`E05`).
2. Owner filters the `known / learning / struggled` word bank, resets a misclassified word (or flags a known word), and exports a JSON `BackupBundle` (`E05`, `E01`).

```mermaid
flowchart TD
    Open["Open app on laptop"] --> Placed{"Baseline exists?"}
    Placed -->|No| Place["UJ-1: Adaptive placement quiz (E03)"]
    Place --> Frontier["Seed frontier & profile (E03, E05)"]
    Placed -->|Yes| Burst["UJ-2: Keyboard 2-5 min burst (E04)"]
    Frontier --> Burst
    Burst --> Teach["Teach -> Recognition -> Active Recall -> SRS"]
    Teach --> Save["Persist WordProgress + ReviewEvent (E01)"]
    Save --> Profile["UJ-3: Inspect profile, word bank & backup (E05, E01)"]
```

## Capabilities Matrix

| ID | Capability | Owning Epics | OKRs Moved |
|---|---|---|---|
| **CAP-1 — Static Hosting, Storage & CI** | Vite + React + TS shell deployed to `/vocab-builder/`, PR CI pipeline, IndexedDB `StorageAdapter`, and JSON backup/restore | `E01` | `OKR-2`, `OKR-5` |
| **CAP-2 — Sharded Top-0.1% Lexicon** | Build-time curated, deduplicated ~60k–75k lemma dataset split into lazy-loaded static JSON shards with POS, definitions, examples, registers, and roots/affixes | `E02` | `OKR-1`, `OKR-2`, `OKR-4` |
| **CAP-3 — Adaptive Placement Baseline** | Short keyboard-first adaptive quiz estimating lemma range, band confidence, and starting frontier while skipping already-known bands | `E03` | `OKR-1` |
| **CAP-4 — Graduated Study & Spaced Repetition** | Keyboard-first 2–5 minute bursts graduating words from teach card → recognition → active recall/production → SRS review → mastered | `E04` | `OKR-2`, `OKR-3`, `OKR-5` |
| **CAP-5 — Learner Profile & Word Bank** | Profile dashboard with estimated lemma count/percentile range, tier bars, retention/weak bands, domain/register & root/affix breakdowns, and inspectable/resettable word bank | `E05` | `OKR-3`, `OKR-5` |

## Epic map

### E01: App Shell, Storage & CI Pipeline
- **Owns:** `CAP-1` | **Moves:** `OKR-2`, `OKR-5` | **Needs:** None (starting epic)
- **Delivers:** Vite + React + TypeScript scaffold with `base: '/vocab-builder/'`, `.github/workflows/ci.yml` for PR checks on `develop`/`main`, routing/keyboard shell, `StorageAdapter` over IndexedDB, and validated JSON `BackupBundle` export/import.
- **Done when:** A clean PR passes CI, deploys to `www.maxwellcsmith.com/vocab-builder/` via `main`, and round-trips synthetic progress records through IndexedDB export/import without data loss.
- **Saved for this epic:** Keep `StorageAdapter` cleanly decoupled from UI so a future sync backend can plug in without rewriting quiz/profile logic.

### E02: Sharded Lexicon Pipeline
- **Owns:** `CAP-2` | **Moves:** `OKR-1`, `OKR-2`, `OKR-4` | **Needs:** None (can run in parallel with `E01`)
- **Delivers:** Reproducible build script producing `LexiconManifest` and ~5k-lemma static JSON shards covering ~60k–75k deduplicated English lemmas with POS, definitions, examples, register/domain tags, and root/affix metadata, plus a CI manifest validation check.
- **Done when:** Manifest validator confirms ≥ 50,000 (target ≥ 65,000) valid lemmas with zero missing definitions, proper-noun bloat filtered out, and chunk sizes small enough for fast lazy loading.
- **Saved for this epic:** Design tier numbering/manifest versioning so 100k+ rare/archaic/specialist shards can append later without breaking saved `WordProgress` IDs.

### E03: Adaptive Placement Quiz
- **Owns:** `CAP-3` | **Moves:** `OKR-1` | **Needs:** `E01` (`StorageAdapter`), `E02` (`LexiconManifest` + probe shard)
- **Delivers:** Keyboard-first adaptive intro placement quiz probing stratified frequency bands, computing an estimated lemma range and band confidence curve, and seeding `known_baseline` vs. active frontier in IndexedDB.
- **Done when:** Owner finishes placement in ≤ 5 minutes using keyboard only, sees an honest estimated lemma range, and starts study bursts at the predicted frontier band.
- **Saved for this epic:** Consider an anti-over-skip sanity check or optional "unsure" choice so guessing/confidence is modeled cleanly.

### E04: Graduated Study & SRS Loop
- **Owns:** `CAP-4` | **Moves:** `OKR-2`, `OKR-3`, `OKR-5` | **Needs:** `E01` (`StorageAdapter`), `E02` (lazy shards), `E03` (seeded frontier; fallback default tier allowed during dev)
- **Delivers:** Keyboard-first 2–5 minute bursts mixing due reviews and frontier new words, progressing each word through teach card → recognition → active recall/production → spaced-repetition review → `mastered` (or `struggled` on repeated misses).
- **Done when:** Owner completes a full burst strictly by keyboard, sees words advance only after active recall + spaced review, and due dates survive browser reloads.
- **Saved for this epic:** Include etymology/roots and concise example sentences on teach cards; cap daily review backlog pressure so overdue queues do not stall new words indefinitely.

### E05: Learner Profile & Word Bank
- **Owns:** `CAP-5` | **Moves:** `OKR-3`, `OKR-5` | **Needs:** `E01` (`StorageAdapter`), `E02` (tier/domain/root metadata), `E03` (`PlacementRun`), `E04` (`WordProgress` + `ReviewEvent`)
- **Delivers:** Profile dashboard displaying estimated lemma count/percentile range, tier completion bars, retention/review accuracy, weak frequency bands, domain/register breakdown, weak roots/prefixes/suffixes, and a searchable/filterable/resettable `known / learning / struggled` word bank.
- **Done when:** Every metric reconciles cleanly with raw `ReviewEvent` and `WordProgress` rows, and manually resetting or flagging a word updates both the queue and profile immediately.
- **Saved for this epic:** Keep all four requested profile lenses front and center without hiding them behind paywalls or bloated sub-menus.

**Recommended first epic:** **`E01` (App Shell, Storage & CI Pipeline)** — establishes the PR CI gate required by [AGENTS.md](../../../AGENTS.md), locks down `/vocab-builder/` deployment early, and creates the `StorageAdapter` contract that `E03`, `E04`, and `E05` depend on. (`E02` can start immediately afterward or in parallel once `OQ-1` settles.)

## Deferred decisions and risks

| ID | Decision / Question | Owner | Needed by |
|---|---|---|---|
| **OQ-1** | Which exact open lexical datasets combine cleanly with permissive licenses for ~60k–75k lemmas including definitions, examples, register/domain tags, and roots/affixes (e.g., `wordfreq` + Kaikki/Wiktionary + WordNet)? | Winston (Architect) / `E02` | Before `E02` build |
| **OQ-2** | FSRS (`ts-fsrs`) vs. SM-2 for spaced repetition, and IRT / Elo / stratified binary search for adaptive placement? | Winston (Architect) / `E03`, `E04` | Before `E03` / `E04` build |
| **OQ-3** | Exact active-recall grading rules (exact lemma match vs. minor typo tolerance / Levenshtein distance, hint levels, synonym handling)? | `E04` epic PRD / Owner | Before `E04` build |
| **OQ-4** | Revisit `OKR-1`–`OKR-5` band thresholds, counter-metric cutoffs, and `INV-1`–`INV-8` wording if real week-1/week-2 study bursts reveal miscalibration. | Owner | After week 2 of live use |
| **OQ-5** | Exact root/affix taxonomy and how words without clean etymology data roll up on the profile chart. | `E02` / `E05` | Before `E02` schema freeze |

### Initiative-wide risks

| Risk | Mitigation |
|---|---|
| **Lexicon bloat or noisy definitions** — raw Wiktionary/dictionary dumps contain obscure inflections, proper nouns, and circular/stub definitions. | Enforce build-time quality gates (`INV-7`) and frequency-rank filtering in `E02`, inspected manually on random samples per tier. |
| **Browser storage eviction or laptop wipe** — IndexedDB lives in one browser profile. | Provide prominent one-click JSON `BackupBundle` export/import (`E01`) and remind owner after milestone bursts; preserve `SyncAdapter` seam for future cloud backup. |
| **Lexicon ID drift across dataset updates** — re-running `E02` could reassign IDs and orphan saved progress. | Assign stable canonical lemma keys (`lemma + pos` slug) and version `LexiconManifest` (`E02`). |
| **Static bundle size slowing short bursts** — shipping 70k rich entries in one file kills initial load (`OKR-2`). | Split into lazy-loaded ~5k-lemma JSON shards with a tiny `LexiconManifest` index (`E02`). |
| **Scope creep in `E05` or `E04`** — polishing charts or exotic quiz modes before the core climb works. | Ship `E01` → `E02` → `E03` → `E04` → `E05` vertically; test real 2–5 minute daily bursts as soon as `E04` lands. |

## Assumptions

The following proposed defaults were accepted via blanket approval on 2026-12-29 and remain tracked here for recalibration during build and early use:

- **`OKRs` (`OKR-1`–`OKR-5`, counter-metrics):** Numeric Passable / Good / Excellent bands, 30% over-skip failure threshold, and > 100 overdue review backlog threshold.
- **`Scope and non-goals` (Later):** Browser Web Speech audio pronunciation and offline PWA caching deferred past v1.
- **`Invariants` (`INV-1`–`INV-8`):** Exact EARS invariant phrasing inherited across `E01`–`E05`.
