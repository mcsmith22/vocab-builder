---
type: initiative
title: Vocab Builder v1
okrs: [OKR-1, OKR-2, OKR-3, OKR-4, OKR-5]
sources:
  - _bmad-output/initiative-vocab-builder-v1/prd-vocab-builder-v1/prd-vocab-builder-v1.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
  - AGENTS.md
  - README.md
companions:
  - _bmad-output/initiative-vocab-builder-v1/prd-vocab-builder-v1/prd-vocab-builder-v1.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
risk: high
---

# Vocab Builder v1

## Description

A personal, laptop-first, keyboard-driven static web app hosted on GitHub Pages at `https://www.maxwellcsmith.com/vocab-builder/` (`base: '/vocab-builder/'`) that estimates a solo power learner's English vocabulary baseline once, delivers 2–5 minute study bursts strictly at the true frontier of unknown words, graduates words from recognition to active recall under spaced repetition, and exposes concrete mastery gaps across frequency tiers, domains/registers, and roots/affixes — all stored locally in IndexedDB with validated JSON backup/restore. Derived from [prd-vocab-builder-v1.md](prd-vocab-builder-v1/prd-vocab-builder-v1.md) (v1.5.0, final), [AGENTS.md](../../AGENTS.md), and [README.md](../../README.md).

## Outcome

One solo power learner climbs honestly toward estimated top 0.1% English mastery (~60,000–75,000 lemmas, estimated from Brysbaert et al., 2016 benchmarks) through keyboard-only 2–5 minute bursts, reaching ≥ 75% unfamiliar words in the first 20 taught words (`OKR-1`), ≤ 3 min 10-item bursts (`OKR-2`), ≥ 82% 14-day active-recall retention (`OKR-3`), ≥ 65,000 curated lemmas (`OKR-4`), and ≥ 10 of 14 active days (`OKR-5`) with zero lost progress.

## OKRs

### Outcomes

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Children |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-1 | Placement calibration — time and accuracy of initial baseline placement across frequency bands | None (new app) | Completes in ≤ 8 min; post-placement first 20 taught words contain ≥ 60% genuinely unfamiliar words | Completes in ≤ 5 min; first 20 taught words contain ≥ 75% unfamiliar words | Completes in ≤ 3 min; repeat calibration estimate stays within ±10% | Placement timer log + "already know" skip rate in first 20 `ReviewEvent` records (`kind === 'skip_known'`, `AD-5`); read after week 1 | `E03`, `E02` |
| OKR-2 | Short-burst velocity — cold load and completion time for a standard study burst using keyboard only | None (new app) | Initial interactive load ≤ 2.5 s on broadband; 10-item burst completes in ≤ 5 min with mouse only optional | Initial load ≤ 1.5 s; 10-item burst completes in ≤ 3 min with zero mouse clicks | Initial load ≤ 1.0 s; 10-item burst completes in ≤ 2.5 min offline after first shard load | Browser Performance timing + local burst duration telemetry in `ProfileSnapshot`; read after week 2 | `E01`, `E02`, `E04` |
| OKR-3 | Active-recall retention — 14-day review accuracy on graduated words promoted past recognition | None (new app) | ≥ 70% correct on due reviews ≥ 7 days after graduation | ≥ 82% correct on due reviews ≥ 14 days after graduation | ≥ 90% correct on due reviews ≥ 30 days after graduation | Local `ReviewEvent` aggregation grouped by `intervalDays` (`>= 7`, `>= 14`, `>= 30`; `AD-5`); read at day 14 and day 30 | `E04`, `E05` |
| OKR-4 | Lexicon ceiling — unique, deduplicated, frequency-ranked English lemmas shipped with definitions | 0 | ≥ 50,000 lemmas with part of speech and definition | ≥ 65,000 lemmas covering estimated top 0.1% target range (60k–75k) | ≥ 75,000 lemmas with examples, domain/register tags, and root/affix links | Build-time lexicon manifest verification script in CI; read when `E02` merges | `E02` |
| OKR-5 | Habit stickiness — days with ≥ 1 completed burst in the first 14 days of personal use | 0 | ≥ 7 of 14 days | ≥ 10 of 14 days | ≥ 12 of 14 days with zero lost progress across browser restarts | Distinct local calendar days with ≥ 1 completed burst in `StudySession`; read at day 14 | `E04`, `E05`, `E01` |

### Counter-metrics

| Counter-metric | Keeps honest | Signal of failure | Owning Children |
| --- | --- | --- | --- |
| Over-skip inflation | `OKR-1`, `OKR-3` | Learner marks words "known" during placement or study, then fails ≥ 30% on later spot checks. | `E03`, `E04`, `E05` |
| Shallow-card padding | `OKR-4` | Lemma count climbs above 60k by admitting proper nouns, inflected duplicates, or blank/stub definitions. | `E02` |
| Review-queue burnout | `OKR-5`, `OKR-3` | Overdue review backlog exceeds 100 words after 14 days and blocks new-word bursts. | `E04`, `E05` |

## Capabilities

| ID | Capability / Workstream | Owning Children | OKRs Moved |
| --- | --- | --- | --- |
| CAP-1 | Static Hosting, Storage & CI — Vite + React + TS shell deployed to `/vocab-builder/`, PR CI pipeline, IndexedDB `StorageAdapter`, and JSON backup/restore | `E01` (`epic-app-shell-storage-ci`) | `OKR-2`, `OKR-5` |
| CAP-2 | Sharded Top-0.1% Lexicon — build-time curated, deduplicated ~60k–75k lemma dataset split into lazy-loaded static JSON shards with POS, definitions, examples, registers, and roots/affixes | `E02` (`epic-sharded-lexicon-pipeline`) | `OKR-1`, `OKR-2`, `OKR-4` |
| CAP-3 | Adaptive Placement Baseline — short keyboard-first adaptive quiz estimating lemma range, band confidence, and starting frontier while skipping already-known bands | `E03` (`epic-adaptive-placement-quiz`) | `OKR-1` |
| CAP-4 | Graduated Study & Spaced Repetition — keyboard-first 2–5 minute bursts graduating words from teach card → recognition → active recall/production → SRS review → mastered | `E04` (`epic-graduated-study-srs`) | `OKR-2`, `OKR-3`, `OKR-5` |
| CAP-5 | Learner Profile & Word Bank — profile dashboard with estimated lemma count/percentile range, tier bars, retention/weak bands, domain/register & root/affix breakdowns, and inspectable/resettable word bank | `E05` (`epic-learner-profile-word-bank`) | `OKR-3`, `OKR-5` |

## Invariants

- **INV-1 — Local-first persistence:** The application shall store all learner profile data, word states, and review logs in IndexedDB through a replaceable storage interface, never in `localStorage`.
- **INV-2 — Static Pages compatibility:** The build output shall run from static files under `/vocab-builder/` with zero runtime backend server or secret keys embedded in client bundles.
- **INV-3 — Honest vocabulary estimates:** The learner profile shall present lemma counts and percentile bands as estimated ranges tied to documented benchmark assumptions, never as exact population percentiles.
- **INV-4 — Graduated mastery gate:** The scheduler shall require at least one successful active-recall check and one spaced-repetition review interval before setting a word's state to `mastered`.
- **INV-5 — Full keyboard operability:** The placement quiz and study burst screens shall allow starting, answering, grading, advancing, and exiting using keyboard inputs only.
- **INV-6 — Non-destructive backup round-trip:** IF the user imports a valid exported JSON backup, THEN the storage adapter shall validate the schema before overwriting local records and preserve existing data on validation failure.
- **INV-7 — Data quality floor:** IF a source dictionary entry lacks a lemma headword, part of speech, or non-empty definition, THEN the lexicon build pipeline shall exclude that entry from published shards.
- **INV-8 — Lexicon ceiling compliance:** The published v1 lexicon shall meet or exceed the Passable floor of Lexicon ceiling (`OKR-4`).

## Shared Nouns and Seams

Full ER, state transition, and seam diagrams live in [prd-vocab-builder-v1.md](prd-vocab-builder-v1/prd-vocab-builder-v1.md#shared-nouns-and-seams).

### Core shared nouns

| Noun | What it is | Major states | Record owner |
| --- | --- | --- | --- |
| `Lexeme` | One deduplicated lemma entry with frequency rank, Zipf score, tier ID, POS, definition(s), example, register/domain tags, and root/affix tags | Static immutable (`lexiconVersion`) | Lexicon shards (`E02`) |
| `Tier` | Frequency-ranked band grouping ~5,000 lexemes (Core → Fluent → Educated → Scholarly → Top-0.1% frontier) | `locked` / `active` / `skipped_by_placement` / `completed` | Derived from `LexiconManifest` (`E02`) + `WordProgress` (`E04`) |
| `LexiconManifest` | Index listing `lexiconVersion`, shard URLs, word counts, tier boundaries, and content hashes | Static immutable | `E02` build output |
| `PlacementRun` | One adaptive baseline assessment session producing band confidence scores and an estimated lemma range | `in_progress` / `completed` / `abandoned` | IndexedDB via `StorageAdapter` (`E01`, `E03`) |
| `WordProgress` | Per-lexeme learner record holding mastery stage, SRS scheduling state, accuracy counts, and manual flags | `unseen` / `known_baseline` / `introducing` / `recognition` / `recall` / `mastered` / `struggled` | IndexedDB via `StorageAdapter` (`E01`, `E04`, `E05`) |
| `StudySession` | One short burst (2–5 min) mixing due reviews and frontier new words | `active` / `completed` / `abandoned` | IndexedDB via `StorageAdapter` (`E01`, `E04`) |
| `ReviewEvent` | Immutable graded attempt (recognition, recall, skip, or manual reset) with response time and correctness | Append-only | IndexedDB via `StorageAdapter` (`E01`, `E03`, `E04`) |
| `ProfileSnapshot` | Aggregated read model for estimated lemma range, tier bars, retention, weak bands, domain/register accuracy, and weak roots/affixes | Derived / recomputable from `WordProgress` + `ReviewEvent` | Computed layer (`E05`) |
| `BackupBundle` | Versioned JSON snapshot exporting profile, placement runs, word progress, and review events | `exported` / `validated` / `imported` | `StorageAdapter` (`E01`) |

### External seams

| Seam | What crosses | Owner of other side |
| --- | --- | --- |
| GitHub Pages static hosting | Built HTML/CSS/JS bundle and chunked JSON lexicon shards served under `/vocab-builder/` | GitHub Pages (`mcsmith22/vocab-builder` `main` branch) |
| Open lexical datasets (build-time only) | Raw word frequencies, definitions, POS, examples, register labels, etymology/roots | Upstream open datasets (`wordfreq` + Kaikki/Wiktionary, CC BY-SA 4.0; optional WordNet cross-check — `AD-4`) |
| Browser IndexedDB | Structured local learner data (`PlacementRun`, `WordProgress`, `StudySession`, `ReviewEvent`) | User's browser |
| Local file system | User-initiated JSON `BackupBundle` download and upload | User's laptop |
| Future `SyncAdapter` (not v1) | Versioned `BackupBundle` / event delta contract | Future cloud backend (e.g., Supabase) |

## Architecture Spine Alignment

Adopted verbatim from [arch-spine-vocab-builder-v1.md](arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md) (v1.0.0, final, Node 24 runtime pin):

| Decision | Summary | Binds |
| --- | --- | --- |
| `AD-1` | Static Vite SPA with `base: '/vocab-builder/'`, hash routing (`#/`, `#/place`, `#/study`, `#/profile`, `#/bank`), zero backend/secrets (`INV-2`) | `E01`–`E05` |
| `AD-2` | Dexie v4 IndexedDB behind async `StorageAdapter` port; Zod-validated atomic `BackupBundle` import (`INV-1`, `INV-6`) | `E01`, `E03`, `E04`, `E05` |
| `AD-3` | Deterministic `lexemeId` (`<normalized_lemma>__<pos>`) and append-only ~5k-lemma tier shards indexed by `manifest.json` | `E02`, `E03`, `E04`, `E05` |
| `AD-4` | Build-time Python ETL combining `wordfreq` + Kaikki/Wiktionary (`CC BY-SA 4.0`; optional WordNet core cross-check) with attribution notice | `E02` |
| `AD-5` | Append-only canonical `ReviewEvent` stream (replacing PRD `StudyEvent`/`ReviewLog` prose) + recomputable `ProfileSnapshot` | `E01`, `E03`, `E04`, `E05` |
| `AD-6` | `ts-fsrs` v6 scheduler (Node 24) enforcing graduated active-recall + SRS gate (`INV-4`) and daily backlog cap | `E04`, `E05` |
| `AD-7` | Deterministic 1PL IRT / Elo adaptive placement on ~300 bundled `placement-probes.json` probes outputting estimated ranges (`INV-3`) | `E03` |
| `AD-8` | ~250 curated Greek/Latin roots/affixes matched deterministically against Kaikki etymologies (`roots: []` if unmatched) + centralized `useKeyBindings` hook (`INV-5`) | `E01`, `E02`, `E03`, `E04`, `E05` |

## Epic Map

Adopted verbatim in build order from [prd-vocab-builder-v1.md](prd-vocab-builder-v1/prd-vocab-builder-v1.md#epic-map). Recommended starting epic: **E01 (`epic-app-shell-storage-ci`)**; **E02 (`epic-sharded-lexicon-pipeline`)** is unblocked in parallel (`AD-4`, `AD-8`).

1. **`E01` — [App Shell, Storage & CI Pipeline](tickets/epic-app-shell-storage-ci/epic-app-shell-storage-ci.md)** (`CAP-1` | `OKR-2`, `OKR-5` | Needs: None) — Vite + React + TS scaffold (`base: '/vocab-builder/'`), `.github/workflows/ci.yml`, routing/keyboard shell, IndexedDB `StorageAdapter`, and validated JSON `BackupBundle` export/import.
2. **`E02` — [Sharded Lexicon Pipeline](tickets/epic-sharded-lexicon-pipeline/epic-sharded-lexicon-pipeline.md)** (`CAP-2` | `OKR-1`, `OKR-2`, `OKR-4` | Needs: None; parallel with `E01`) — Reproducible build script producing `LexiconManifest` and ~5k-lemma static JSON shards for ~60k–75k lemmas plus CI manifest validator.
3. **`E03` — [Adaptive Placement Quiz](tickets/epic-adaptive-placement-quiz/epic-adaptive-placement-quiz.md)** (`CAP-3` | `OKR-1` | Needs: `E01`, `E02`) — Keyboard-first adaptive baseline quiz estimating lemma range, band confidence curve, and starting frontier.
4. **`E04` — [Graduated Study & SRS Loop](tickets/epic-graduated-study-srs/epic-graduated-study-srs.md)** (`CAP-4` | `OKR-2`, `OKR-3`, `OKR-5` | Needs: `E01`, `E02`, `E03`) — Keyboard-first 2–5 minute bursts graduating words through teach card → recognition → active recall → SRS review → `mastered` (or `struggled`).
5. **`E05` — [Learner Profile & Word Bank](tickets/epic-learner-profile-word-bank/epic-learner-profile-word-bank.md)** (`CAP-5` | `OKR-3`, `OKR-5` | Needs: `E01`, `E02`, `E03`, `E04`) — Profile dashboard (lemma range, tier bars, retention, weak bands, domain/register & root/affix lenses) plus searchable/filterable/resettable word bank.

## Done when

- A clean PR passes `.github/workflows/ci.yml`, deploys static assets under `/vocab-builder/` via `main` (`INV-2`), and round-trips synthetic records through IndexedDB export/import without data loss (`INV-1`, `INV-6`).
- CI manifest validator confirms the published lexicon meets at least the `OKR-4` Passable floor (≥ 50,000 lemmas; target ≥ 65,000) with zero missing headwords, POS, or definitions (`INV-7`, `INV-8`) and proper-noun/duplicate bloat filtered out.
- Owner completes adaptive placement in ≤ 8 min (target ≤ 5 min) by keyboard only (`INV-5`), sees an honest estimated lemma range (`INV-3`), and starts study bursts at the predicted frontier (`OKR-1`).
- Owner completes 10-item keyboard-only bursts in ≤ 5 min (target ≤ 3 min) with cold interactive load ≤ 2.5 s (target ≤ 1.5 s) (`OKR-2`), and words graduate to `mastered` only after active recall + one spaced-repetition review (`INV-4`).
- After 14 days of live use, `ReviewEvent` / `StudySession` aggregations verify retention (`OKR-3` ≥ 70% at ≥ 7d / target ≥ 82% at ≥ 14d), habit stickiness (`OKR-5` ≥ 7 / target ≥ 10 of 14 days), counter-metrics stay healthy, and every profile metric reconciles with raw IndexedDB records.

## Boundaries

- In now (v1): Static Vite + React + TS app on GitHub Pages (`/vocab-builder/`), PR CI (`develop`/`main`), sharded ~60k–75k lemma lexicon, adaptive placement quiz, keyboard-first 2–5 min study bursts, graduated mastery + SRS, learner profile & resettable word bank, IndexedDB `StorageAdapter`, and JSON `BackupBundle` export/import.
- Later (deferred trigger): Expandable rare/archaic/specialist shards (100k+ lemmas, once approaching top tiers); optional cloud sync adapter e.g. Supabase (if moving to a second device); browser Web Speech audio pronunciation polish / offline PWA caching (if needed after week 2).
- Non-goal: Multi-user accounts, login walls, billing, or marketing onboarding funnels.
- Non-goal: Social features, leaderboards, or push-notification streak guilt mechanics.
- Non-goal: Runtime backend server or server-side database hosted on GitHub Pages.
- Non-goal: Secrets, API keys, or live paid LLM calls embedded in the public client bundle.
- Non-goal: `localStorage` persistence for per-word state or dictionary content.
- Touch point: GitHub Pages static hosting (`mcsmith22/vocab-builder` `main`, `.github/workflows/deploy.yml`) — serves static bundle and JSON shards under `/vocab-builder/`; owner: `epic-app-shell-storage-ci` (`E01`).
- Touch point: Open lexical datasets (build-time only: `wordfreq` + Kaikki/Wiktionary, CC BY-SA 4.0; optional WordNet cross-check — `AD-4`) — raw frequencies, definitions, POS, examples, registers, roots; owner: `epic-sharded-lexicon-pipeline` (`E02`).
- Touch point: Browser IndexedDB — local persistence of learner records; owner: `epic-app-shell-storage-ci` (`E01`).
- Touch point: Local file system — user-initiated JSON `BackupBundle` download/upload; owner: `epic-app-shell-storage-ci` (`E01`).
- Touch point: Future `SyncAdapter` seam (not v1) — preserved interface contract for future cloud sync; owner: `epic-app-shell-storage-ci` (`E01`).

## References

- prd — `_bmad-output/initiative-vocab-builder-v1/prd-vocab-builder-v1/prd-vocab-builder-v1.md`, sections Problem and users, OKRs, Scope and non-goals, Invariants, Shared nouns and seams, Journeys, Capabilities Matrix, Epic map, Deferred decisions and risks, Assumptions
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections Invariants and decisions (`AD-1`–`AD-8`), Stack (Node 24), Contract index, Capability map
- companion — `_bmad-output/initiative-vocab-builder-v1/prd-vocab-builder-v1/prd-vocab-builder-v1.md`
- companion — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`
- context — `AGENTS.md`, repository policy, branching/PR rules, `/vocab-builder/` base path, storage/lexicon conventions
- context — `README.md`, live site URL, decided stack, layout
- workflow — `.github/workflows/deploy.yml`, existing GitHub Pages deployment workflow

## Notes

- Decision: 2026-12-30 — Adopted finalized Initiative PRD v1.5.0 verbatim into `initiative-vocab-builder-v1.md` and sliced into five thin child epics (`E01`–`E05`) matching the PRD Epic Map in build order. Stakes: personal use (solo builder and sole learner).
- Decision: 2026-12-30 — Adopted finalized Architecture Spine v1.0.0 (`arch-spine-vocab-builder-v1.md`, `AD-1`–`AD-8`, Node 24 runtime pin for `ts-fsrs` v6). Closed `OQ-1` (`AD-4`: `wordfreq` + Kaikki/Wiktionary, CC BY-SA 4.0, optional WordNet cross-check), `OQ-2` (`AD-6`: `ts-fsrs` v6; `AD-7`: 1PL IRT / Elo adaptive placement on ~300 bundled probes), and `OQ-5` (`AD-8`: ~250 curated Greek/Latin roots/affixes matched deterministically against Kaikki etymologies; unmatched left `roots: []`). Normalized PRD `StudyEvent`/`ReviewLog` prose to canonical noun **`ReviewEvent`** (`AD-5`).
- Assumption: `OKR-1`–`OKR-5` numeric Passable/Good/Excellent bands, 30% over-skip failure cutoff, and > 100 overdue review backlog cutoff were blanket-approved on 2026-12-29 pending real-use recalibration (`OQ-4`).
- Assumption: Browser Web Speech audio pronunciation and offline PWA caching are deferred past v1 (Later scope).
- Assumption: Exact EARS phrasing for `INV-1`–`INV-8` is inherited across `E01`–`E05` pending week-2 recalibration (`OQ-4`).
- Open question: `OQ-3` — Exact active-recall grading rules (exact lemma match vs. minor typo tolerance / Levenshtein distance, hint levels, synonym handling)? Owner: `E04` epic PRD / Owner. Needed by: before `E04` build.
- Open question: `OQ-4` — Revisit `OKR-1`–`OKR-5` band thresholds, counter-metric cutoffs, and `INV-1`–`INV-8` wording if real week-1/week-2 study bursts reveal miscalibration. Owner: Owner. Needed by: after week 2 of live use.
- Initiative-wide risks (full mitigations in [prd-vocab-builder-v1.md](prd-vocab-builder-v1/prd-vocab-builder-v1.md#initiative-wide-risks)): lexicon bloat or noisy definitions, browser storage eviction / laptop wipe, lexicon ID drift across dataset updates, static bundle size slowing short bursts, and scope creep in `E04`/`E05`.
