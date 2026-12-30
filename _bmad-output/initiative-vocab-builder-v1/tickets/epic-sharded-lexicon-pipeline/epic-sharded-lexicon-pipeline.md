---
type: epic
title: "Sharded Lexicon Pipeline"
parent: initiative-vocab-builder-v1
covers: [CAP-2]
okrs: [OKR-1, OKR-2, OKR-4]
invariants: [INV-2, INV-7, INV-8]
sources:
  - _bmad-output/initiative-vocab-builder-v1/initiative-vocab-builder-v1.md
  - _bmad-output/initiative-vocab-builder-v1/prd-vocab-builder-v1/prd-vocab-builder-v1.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
companions:
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
after: []
refined: true
risk: high
---

# E02: Sharded Lexicon Pipeline

## Description

Delivers a reproducible offline Python ETL pipeline (`scripts/lexicon/`) that curates, deduplicates, and frequency-ranks ~60,000–75,000 English lemmas into append-only static JSON tier shards (`public/lexicon/shards/tier-01.json` .. `tier-15.json`), a compact versioned `manifest.json`, stratified `placement-probes.json`, `ATTRIBUTION.md`, and a CI manifest/quality validator, plus the runtime TypeScript `LexiconLoader` and Zod schemas (`src/lexicon/`). `S1` and `S2` run in parallel with `E01`; `S3` connects to `E01` Story `1.1`/`1.2` scaffold and `DomainTypes` (`AD-3`, `AD-4`, `AD-8` settled).

## Outcome

Downstream placement (`E03`), study (`E04`), and profile (`E05`) epics lazy-load compact, high-quality static JSON lexicon shards and curated probes on demand under `/vocab-builder/` without bloating initial page load, while automated CI validation enforces the data-quality floor (`INV-7`) and lemma ceiling (`INV-8`, `OKR-4`).

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Stories |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-1 | Placement calibration — time and accuracy of initial baseline placement across frequency bands | None (new app) | Completes in ≤ 8 min; post-placement first 20 taught words contain ≥ 60% genuinely unfamiliar words | Completes in ≤ 5 min; first 20 taught words contain ≥ 75% unfamiliar words | Completes in ≤ 3 min; repeat calibration estimate stays within ±10% | Placement timer log + "already know" skip rate in first 20 `ReviewEvent` records (`kind === 'skip_known'`, `AD-5`); read after week 1 | S2, S3 |
| OKR-2 | Short-burst velocity — cold load and completion time for a standard study burst using keyboard only | None (new app) | Initial interactive load ≤ 2.5 s on broadband; 10-item burst completes in ≤ 5 min with mouse only optional | Initial load ≤ 1.5 s; 10-item burst completes in ≤ 3 min with zero mouse clicks | Initial load ≤ 1.0 s; 10-item burst completes in ≤ 2.5 min offline after first shard load | Browser Performance timing + local burst duration telemetry in `ProfileSnapshot`; read after week 2 | S2, S3 |
| OKR-4 | Lexicon ceiling — unique, deduplicated, frequency-ranked English lemmas shipped with definitions | 0 | ≥ 50,000 lemmas with part of speech and definition | ≥ 65,000 lemmas covering estimated top 0.1% target range (60k–75k) | ≥ 75,000 lemmas with examples, domain/register tags, and root/affix links | Build-time lexicon manifest verification script in CI; read when `E02` merges | S1, S2 |

Counter-metric watched: **Shallow-card padding** (keeps `OKR-4` honest — prevents proper nouns, inflected duplicates, or stub definitions inflating counts above 60k).

## Invariants

- **INV-2 — Static Pages compatibility:** The build output shall run from static files under `/vocab-builder/` with zero runtime backend server or secret keys embedded in client bundles.
- **INV-7 — Data quality floor:** IF a source dictionary entry lacks a lemma headword, part of speech, or non-empty definition, THEN the lexicon build pipeline shall exclude that entry from published shards.
- **INV-8 — Lexicon ceiling compliance:** The published v1 lexicon shall meet or exceed the Passable floor of Lexicon ceiling (`OKR-4`).

## Requirements

Derived from [initiative-vocab-builder-v1.md](../../initiative-vocab-builder-v1.md) and [arch-spine-vocab-builder-v1.md](../../arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md) (`AD-3`, `AD-4`, `AD-8`).

- **E02-REQ-01 — Offline frequency-ranked ingestion:** WHEN the ETL pipeline in `scripts/lexicon/` runs against `wordfreq` and a Kaikki/Wiktionary JSONL dump (with optional Princeton WordNet synset cross-check), the pipeline shall rank candidate English lemmas by Zipf frequency score without calling runtime dictionary APIs.
- **E02-REQ-02 — Canonical lexeme IDs:** WHEN the ETL pipeline emits a `Lexeme` record, the pipeline shall assign a unique deterministic `lexemeId` formatted as `<normalized_lemma>__<pos>` and deduplicate collisions across source entries.
- **E02-REQ-03 — Bloat and inflection filtering:** WHEN the ETL pipeline encounters a proper noun, abbreviation, symbol-only token, or inflected duplicate of an existing lemma, the pipeline shall exclude that entry from published output.
- **E02-REQ-04 — Incomplete-entry exclusion:** IF a source dictionary entry lacks a lemma headword, part of speech, or non-empty definition (including stub or circular placeholders), THEN the ETL pipeline shall exclude that entry from published output (`INV-7`).
- **E02-REQ-05 — Exclusion audit metrics:** WHEN an ETL run completes, the pipeline shall emit per-reason exclusion counts to its build report so shallow-card padding remains measurable.
- **E02-REQ-06 — Rich lexical metadata preservation:** WHEN a source entry contains example sentences or domain/register labels, the ETL pipeline shall preserve those values on the emitted `Lexeme` record.
- **E02-REQ-07 — Deterministic root/affix matching:** WHEN the ETL pipeline evaluates Kaikki etymology text against the curated static list of ~250 Greek/Latin roots, prefixes, and suffixes, the pipeline shall attach only deterministically matched root/affix IDs (`AD-8`).
- **E02-REQ-08 — Unmatched etymology safety:** IF a source entry lacks etymology text or matches none of the curated root/affix entries, THEN the ETL pipeline shall emit `roots: []` without guessing unverified etymologies.
- **E02-REQ-09 — Append-only tier shard partitioning:** WHEN the shard builder packages ranked lexemes, the builder shall write static JSON shards (`public/lexicon/shards/tier-01.json` through `tier-15.json`, targeting ~5,000 lexemes per shard and ≤ ~450 KB gzipped each) using append-only tier numbering that preserves existing `lexemeId` values (`AD-3`).
- **E02-REQ-10 (OKR-2) — Compact versioned manifest:** WHEN the shard builder finishes writing shards, the builder shall emit `public/lexicon/manifest.json` (< 20 KB gzipped) containing `lexiconVersion`, shard URLs, per-shard word counts, tier boundaries, and SHA-256 content hashes.
- **E02-REQ-11 (OKR-1) — Stratified placement probes:** WHEN the shard builder produces placement assets, the builder shall emit `public/lexicon/placement-probes.json` containing ~300 curated probe lexemes spanning all frequency tiers (~20–30 per tier) whose `lexemeId` values resolve in published shards.
- **E02-REQ-12 — Open-dataset attribution artifact:** WHEN the shard builder produces published assets, the builder shall emit `public/lexicon/ATTRIBUTION.md` documenting `CC BY-SA 4.0` (Kaikki/Wiktionary), `wordfreq`, and Princeton WordNet when enabled (`AD-4`).
- **E02-REQ-13 (OKR-4) — CI ceiling and richness check:** WHEN the manifest validator script runs in `scripts/lexicon/`, the validator shall assert `totalLemmas >= 50000` (`INV-8`, `OKR-4` Passable floor) and print coverage totals toward ≥ 65,000 target and ≥ 75,000 stretch (examples, domain/register tags, and root/affix links).
- **E02-REQ-14 — Validator data-quality gate:** IF any published shard entry lacks a headword, POS, or non-empty definition, duplicates a `lexemeId`, references an unknown probe ID, violates shard/manifest gzipped size budgets, or mismatches its manifest word count or SHA-256 hash, THEN the validator script shall print the failing details and exit non-zero (`INV-7`).
- **E02-REQ-15 — Per-tier random sample audit:** WHEN the validator script is invoked with its sample-audit flag, the validator shall output a reproducible random sample per tier (headword, POS, Zipf score, definition, tags, roots) for manual inspection against proper-noun and stub-card bloat.
- **E02-REQ-16 — Zod runtime schemas:** The `src/lexicon/schema.ts` module shall export Zod schemas validating `LexiconManifest`, shard `Lexeme` arrays, and `placement-probes.json` aligned with `src/domain/types.ts` (`DomainTypes`).
- **E02-REQ-17 (OKR-2) — Subpath lazy shard loading:** WHEN a caller requests the manifest or a single tier shard through `LexiconLoader`, the loader shall fetch static JSON relative to Vite's `/vocab-builder/` base path without downloading unrequested tier shards or calling any backend API (`INV-2`).
- **E02-REQ-18 (OKR-2) — In-memory shard caching and dedupe:** WHEN a caller requests a tier shard that is cached or currently in flight, `LexiconLoader` shall return the cached data or share the active promise without issuing a duplicate fetch.
- **E02-REQ-19 (OKR-1) — Placement probes loading:** WHEN `E03` or another caller invokes `loadPlacementProbes()` on `LexiconLoader`, the loader shall fetch, Zod-validate, and cache `placement-probes.json` once per session.
- **E02-REQ-20 — Typed fetch and HTTP error envelope:** IF fetching `manifest.json`, a tier shard, or `placement-probes.json` fails with a network error or non-OK HTTP status, THEN `LexiconLoader` shall return a typed `{ ok: false, error }` result instead of throwing an unhandled rejection or touching `localStorage`.
- **E02-REQ-21 — Schema rejection and cache hygiene:** IF a fetched manifest, shard, or probe file fails JSON parsing or Zod validation (including `INV-7` field requirements), THEN `LexiconLoader` shall return `{ ok: false, error }` without caching the invalid payload.

## Story Coverage Matrix

| Story | Chunky Vertical Slice | Requirements Covered | Binding Invariants | OKRs Moved |
| --- | --- | --- | --- | --- |
| **S1** (`id = 1`) | Reproducible Python lexicon ETL, bloat filtering & curated root/affix matcher (`scripts/lexicon/`) | `E02-REQ-01`–`E02-REQ-08` | `INV-7` | `OKR-4` |
| **S2** (`id = 2`) | Static tier shards, `manifest.json`, `placement-probes.json`, `ATTRIBUTION.md` & CI quality validator | `E02-REQ-09`–`E02-REQ-15` | `INV-2`, `INV-7`, `INV-8` | `OKR-1`, `OKR-2`, `OKR-4` |
| **S3** (`id = 3`) | Runtime TypeScript `LexiconLoader`, Zod manifest/shard schemas & in-memory shard cache (`src/lexicon/`) | `E02-REQ-16`–`E02-REQ-21` | `INV-2`, `INV-7` | `OKR-1`, `OKR-2` |

## Done when

- The manifest/quality validator script (`scripts/lexicon/`) confirms ≥ 50,000 valid lemmas (target ≥ 65,000; stretch ≥ 75,000 with examples, domain/register tags, and root/affix links) (`OKR-4`, `INV-8`).
- Validator verifies zero published entries lack a headword, POS, or non-empty definition (`INV-7`), zero duplicate `lexemeId` values, valid `placement-probes.json` references (~300 probes across all tiers), and clean random-sample inspection per tier against proper-noun and inflected-duplicate bloat.
- Static shard gzipped sizes (≤ ~450 KB target per ~5k-lemma shard) and `manifest.json` (< 20 KB gzipped) stay compact for fast lazy loading under `/vocab-builder/` (`INV-2`, `OKR-2`), with `ATTRIBUTION.md` committed and append-only tier numbering ready for 100k+ expansion (`AD-3`).
- `LexiconLoader` (`src/lexicon/loader.ts`) and Zod schemas (`src/lexicon/schema.ts`) pass Vitest tests verifying `/vocab-builder/` subpath fetches, in-memory shard caching/dedupe, placement-probe loading, and typed `{ ok: false, error }` handling on HTTP or schema failures.

## Boundaries

- Non-goal: 100k+ rare/archaic/specialist expansion shards (deferred past v1 until learner nears top tiers).
- Non-goal: Runtime dictionary API calls, embedded paid LLM generation, or shipping raw Wiktionary/WordNet source dumps to the browser.
- Non-goal: App shell/UI/IndexedDB persistence/footer attribution modal UI (`E01` / `E05`), placement quiz engine (`E03`), study loop (`E04`), and profile dashboard (`E05`).
- Non-goal: Editing `.github/workflows/ci.yml` directly inside `S1`/`S2` (owned by `E01` Story `1.1`; once `ci.yml` merges, wire `scripts/lexicon/validate.py` into PR CI).
- Touch point: Open lexical datasets (build-time only: `wordfreq` + Kaikki/Wiktionary, CC BY-SA 4.0; optional WordNet cross-check — `AD-4`) — owner: this epic (`E02`).

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/initiative-vocab-builder-v1.md`, sections Capabilities, Invariants, Shared Nouns and Seams, Architecture Spine Alignment, Epic Map
- prd — `_bmad-output/initiative-vocab-builder-v1/prd-vocab-builder-v1/prd-vocab-builder-v1.md`, section Epic map (`E02`)
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-3`, `AD-4`, `AD-8`, Capability map, Contract index

## Notes

- Saved from PRD: Design tier numbering/manifest versioning so 100k+ rare/archaic/specialist shards can append later without breaking saved `WordProgress` IDs (`AD-3`).
- Decision: 2026-12-30 — `OQ-1` settled by Architecture Spine `AD-4` (`wordfreq` + Kaikki/Wiktionary, CC BY-SA 4.0; optional Princeton WordNet core cross-check; offline Python ETL in `scripts/lexicon/` with attribution notice).
- Decision: 2026-12-30 — `OQ-5` settled by Architecture Spine `AD-8` (~250 curated Greek/Latin roots/affixes matched deterministically against Kaikki etymologies; unmatched words left `roots: []`).
- Decision: 2026-12-30 — Refined `E02` from finalized Architecture Spine v1.0.0 (`AD-3`, `AD-4`, `AD-8`) with personal-use stakes; sliced into three ordered vertical stories (`S1` → `S2` → `S3`). `S1` and `S2` stay completely independent of `E01` so Python ETL/shard work runs in parallel with `E01`. `S3` declares cross-epic prerequisites `1.1` (Vite/Vitest/Zod scaffold) and `1.2` (`src/domain/types.ts` `DomainTypes`).
- Decision: 2026-12-30 — Wiring `scripts/lexicon/validate.py` into `.github/workflows/ci.yml` is explicitly deferred to a post-`1.1` integration step so `E02` does not collide with `E01` Story `1.1` while both execute in parallel.
- Assumption: Pre-built validated static shards under `public/lexicon/` are committed to the repo (or fetched from a pinned release artifact per `AD-4`) so PR CI validates output in seconds instead of downloading multi-GB Wiktionary dumps on every PR.
- Assumption: App footer/about modal rendering of the `CC BY-SA 4.0` attribution text from `public/lexicon/ATTRIBUTION.md` lands in `E01`/`E05` UI once those shells exist; `E02` owns producing the canonical `ATTRIBUTION.md` artifact.