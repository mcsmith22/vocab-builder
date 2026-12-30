---
id: 2
type: story
title: "Static tier shards, manifest, placement probes & CI validator"
parent: epic-sharded-lexicon-pipeline
covers: [E02-REQ-09, E02-REQ-10, E02-REQ-11, E02-REQ-12, E02-REQ-13, E02-REQ-14, E02-REQ-15]
okrs: [OKR-1, OKR-2, OKR-4]
invariants: [INV-2, INV-7, INV-8]
context:
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-sharded-lexicon-pipeline/epic-sharded-lexicon-pipeline.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
after: [1]
refined: true
hitl: false
risk: high
---

# Static tier shards, manifest, placement probes & CI validator

## Description

Packages the normalized `Lexeme` stream from Story 1 into static GitHub Pages-compatible artifacts under `public/lexicon/` and ships a standalone CI-ready validator script enforcing quality, ceiling, and size budgets (`AD-3`, `AD-4`, `AD-7`, `INV-7`, `INV-8`).

**Key outcomes:**
- **Sharded static assets:** Emits append-only ~5k-lemma shards (`public/lexicon/shards/tier-01.json` .. `tier-15.json`, ≤ ~450 KB gzipped target), compact `manifest.json` (< 20 KB gzipped with SHA-256 hashes), stratified `placement-probes.json` (~300 curated probes across all tiers for `E03`), and `ATTRIBUTION.md` (`CC BY-SA 4.0` + `wordfreq` + WordNet if used).
- **CI quality & ceiling validator:** Verifies `totalLemmas >= 50000` (`OKR-4` floor, reporting progress toward 65k/75k), zero `INV-7` defects, zero duplicate IDs, valid probe references, hash/count integrity, and gzipped size budgets — exiting non-zero on failure.
- **Manual bloat audit support:** Emits a reproducible random sample per tier so the owner can spot-check for proper-noun or stub-definition padding.

## Requirements

- **E02-REQ-09 — Append-only tier shard partitioning:** WHEN the shard builder packages ranked lexemes, the builder shall write static JSON shards (`public/lexicon/shards/tier-01.json` through `tier-15.json`, targeting ~5,000 lexemes per shard and ≤ ~450 KB gzipped each) using append-only tier numbering that preserves existing `lexemeId` values (`AD-3`).
- **E02-REQ-10 (OKR-2) — Compact versioned manifest:** WHEN the shard builder finishes writing shards, the builder shall emit `public/lexicon/manifest.json` (< 20 KB gzipped) containing `lexiconVersion`, shard URLs, per-shard word counts, tier boundaries, and SHA-256 content hashes.
- **E02-REQ-11 (OKR-1) — Stratified placement probes:** WHEN the shard builder produces placement assets, the builder shall emit `public/lexicon/placement-probes.json` containing ~300 curated probe lexemes spanning all frequency tiers (~20–30 per tier) whose `lexemeId` values resolve in published shards.
- **E02-REQ-12 — Open-dataset attribution artifact:** WHEN the shard builder produces published assets, the builder shall emit `public/lexicon/ATTRIBUTION.md` documenting `CC BY-SA 4.0` (Kaikki/Wiktionary), `wordfreq`, and Princeton WordNet when enabled (`AD-4`).
- **E02-REQ-13 (OKR-4) — CI ceiling and richness check:** WHEN the manifest validator script runs in `scripts/lexicon/`, the validator shall assert `totalLemmas >= 50000` (`INV-8`, `OKR-4` Passable floor) and print coverage totals toward ≥ 65,000 target and ≥ 75,000 stretch (examples, domain/register tags, and root/affix links).
- **E02-REQ-14 — Validator data-quality gate:** IF any published shard entry lacks a headword, POS, or non-empty definition, duplicates a `lexemeId`, references an unknown probe ID, violates shard/manifest gzipped size budgets, or mismatches its manifest word count or SHA-256 hash, THEN the validator script shall print the failing details and exit non-zero (`INV-7`).
- **E02-REQ-15 — Per-tier random sample audit:** WHEN the validator script is invoked with its sample-audit flag, the validator shall output a reproducible random sample per tier (headword, POS, Zipf score, definition, tags, roots) for manual inspection against proper-noun and stub-card bloat.

## Invariants & Boundaries

- Binding invariants: `INV-2` (static files under `/vocab-builder/`, zero backend/secrets), `INV-7` (data quality floor), `INV-8` (`OKR-4` ≥ 50,000 lemma floor).
- Must not change: `.github/workflows/ci.yml` or `deploy.yml` (owned by `E01` Story `1.1`); Story 1 normalization/filtering rules beyond integrating the shard builder entry point.
- Out of scope: Wiring the validator command into `.github/workflows/ci.yml` (follow-up integration after `E01` Story `1.1` merges); runtime TypeScript `LexiconLoader` (Story 3); app footer/about UI modal rendering `ATTRIBUTION.md` (`E01`/`E05`).

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E02-REQ-09 | Run shard builder + inspect `public/lexicon/shards/` | `tier-01.json`..`tier-15.json` created (~5k lexemes each, ≤ ~450 KB gzipped target), stable append-only numbering | CLI output + gzip size check |
| E02-REQ-10 | Inspect `public/lexicon/manifest.json` gzipped size and fields | `< 20 KB` gzipped; contains `lexiconVersion`, shard URLs, word counts, tier boundaries, and valid SHA-256 hashes | Validator check + Python unit test |
| E02-REQ-11 | Inspect `public/lexicon/placement-probes.json` | ~300 probes distributed (~20–30/tier) spanning all tiers; 100% of `lexemeId` entries exist in shards | Validator check |
| E02-REQ-12 | Inspect `public/lexicon/ATTRIBUTION.md` | Contains `CC BY-SA 4.0`, Kaikki/Wiktionary, `wordfreq` attribution (and WordNet notice if enabled) | File inspection + validator check |
| E02-REQ-13 | Run validator against published `public/lexicon/` | Exits `0`; asserts `totalLemmas >= 50000` and reports counts vs 65k target & 75k stretch (examples, tags, roots) | Validator CLI run |
| E02-REQ-14 | Mutate fixture copies (49,999 lemmas, blank definition, duplicate ID, bad hash, unknown probe, oversized manifest) | Validator prints failing item/reason and exits non-zero on every negative case | Negative Python unit tests |
| E02-REQ-15 | Run validator with `--sample-per-tier` and fixed seed | Emits identical deterministic random sample per tier including headword, POS, Zipf, definition, tags, roots | CLI determinism check |

Verify: Run `scripts/lexicon/validate.py` against `public/lexicon/` confirming exit code `0`, `totalLemmas >= 50000`, compact gzipped sizes, valid probes, and `ATTRIBUTION.md`, then run the validator negative test suite confirming non-zero exit codes for every injected failure.

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-sharded-lexicon-pipeline/epic-sharded-lexicon-pipeline.md`, section Requirements
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-3`, `AD-4`, `AD-7`, Contract index

## Notes

- High-risk check (beyond criteria): After the validator exits `0`, generate a deterministic random sample per tier (`--sample-per-tier`) and inspect entries manually across early, middle, and top tiers to verify proper-noun, abbreviation, inflected-duplicate, and stub-definition bloat are excluded (counter-metric: shallow-card padding).
- Note: Once `E01` Story `1.1` merges `.github/workflows/ci.yml`, add a one-line CI step invoking `python3 scripts/lexicon/validate.py` (with zero multi-GB dump downloads) so PR CI enforces `INV-7` and `INV-8` automatically.
- Assumption: If the full ~60k–75k Kaikki/Wiktionary dump is generated offline before PR merge, `public/lexicon/` holds the validated static JSON artifacts committed directly per `AD-4` so GitHub Pages deploys cleanly.
