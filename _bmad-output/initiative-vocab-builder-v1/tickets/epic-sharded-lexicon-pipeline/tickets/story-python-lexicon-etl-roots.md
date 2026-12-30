---
id: 1
type: story
title: "Reproducible Python lexicon ETL & root/affix matcher"
parent: epic-sharded-lexicon-pipeline
covers: [E02-REQ-01, E02-REQ-02, E02-REQ-03, E02-REQ-04, E02-REQ-05, E02-REQ-06, E02-REQ-07, E02-REQ-08]
okrs: [OKR-4]
invariants: [INV-7]
context:
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-sharded-lexicon-pipeline/epic-sharded-lexicon-pipeline.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
after: []
refined: true
hitl: false
risk: high
---

# Reproducible Python lexicon ETL & root/affix matcher

## Description

Builds the offline, reproducible Python 3.11+ ETL pipeline under `scripts/lexicon/` that turns open lexical dumps into clean, frequency-ranked, canonical English `Lexeme` records (`AD-3`, `AD-4`, `AD-8`). Runs independently of `E01`.

**Key outcomes:**
- **Open-data ranking & canonical IDs:** Combines `wordfreq` (Zipf scale) and Kaikki/Wiktionary JSONL (`CC BY-SA 4.0`, optional Princeton WordNet synset cross-check) into deterministic `<normalized_lemma>__<pos>` entries with zero runtime API calls.
- **Anti-bloat quality gate:** Filters proper nouns, abbreviations, symbol-only tokens, inflected duplicates, and entries lacking headword, POS, or non-empty definitions (`INV-7`), logging per-reason exclusion counts to expose shallow-card padding.
- **Deterministic root/affix tagging:** Cross-matches Kaikki etymology text against a curated static taxonomy of ~250 Greek/Latin roots, prefixes, and suffixes, leaving unmatched words as `roots: []`.

## Requirements

- **E02-REQ-01 — Offline frequency-ranked ingestion:** WHEN the ETL pipeline in `scripts/lexicon/` runs against `wordfreq` and a Kaikki/Wiktionary JSONL dump (with optional Princeton WordNet synset cross-check), the pipeline shall rank candidate English lemmas by Zipf frequency score without calling runtime dictionary APIs.
- **E02-REQ-02 — Canonical lexeme IDs:** WHEN the ETL pipeline emits a `Lexeme` record, the pipeline shall assign a unique deterministic `lexemeId` formatted as `<normalized_lemma>__<pos>` and deduplicate collisions across source entries.
- **E02-REQ-03 — Bloat and inflection filtering:** WHEN the ETL pipeline encounters a proper noun, abbreviation, symbol-only token, or inflected duplicate of an existing lemma, the pipeline shall exclude that entry from published output.
- **E02-REQ-04 — Incomplete-entry exclusion:** IF a source dictionary entry lacks a lemma headword, part of speech, or non-empty definition (including stub or circular placeholders), THEN the ETL pipeline shall exclude that entry from published output (`INV-7`).
- **E02-REQ-05 — Exclusion audit metrics:** WHEN an ETL run completes, the pipeline shall emit per-reason exclusion counts to its build report so shallow-card padding remains measurable.
- **E02-REQ-06 — Rich lexical metadata preservation:** WHEN a source entry contains example sentences or domain/register labels, the pipeline shall preserve those values on the emitted `Lexeme` record.
- **E02-REQ-07 — Deterministic root/affix matching:** WHEN the ETL pipeline evaluates Kaikki etymology text against the curated static list of ~250 Greek/Latin roots, prefixes, and suffixes, the pipeline shall attach only deterministically matched root/affix IDs (`AD-8`).
- **E02-REQ-08 — Unmatched etymology safety:** IF a source entry lacks etymology text or matches none of the curated root/affix entries, THEN the ETL pipeline shall emit `roots: []` without guessing unverified etymologies.

## Invariants & Boundaries

- Binding invariants: `INV-7` (data quality floor — exclude entries lacking headword, POS, or non-empty definition).
- Must not change: App shell, `package.json`, `src/`, or `.github/workflows/` (`E01` lane).
- Out of scope: Tier shard splitting, `manifest.json`, `placement-probes.json`, `ATTRIBUTION.md`, and CI validator (Story 2); runtime TypeScript `LexiconLoader` (Story 3); committing multi-GB raw Wiktionary dumps to git.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E02-REQ-01 | Run ETL CLI against pinned sample Kaikki JSONL + `wordfreq` fixture (offline) | Outputs Zipf-ranked records sorted deterministically; zero outbound HTTP calls | Python unit test |
| E02-REQ-02 | Fixture contains mixed-case/whitespace variants and duplicate lemma+POS rows | Single unique `<normalized_lemma>__<pos>` ID emitted per collision | Python unit test |
| E02-REQ-03 | Fixture contains proper nouns, abbreviations, symbol tokens, and inflected forms | All excluded from normalized output | Negative unit test |
| E02-REQ-04 | Fixture contains missing headword, missing POS, blank/stub/circular definition | All excluded from normalized output (`INV-7`) | Negative unit test |
| E02-REQ-05 | Completed ETL run on fixture | Build report lists integer exclusion counts per reason (`proper_noun`, `abbreviation`, `inflection`, `missing_pos`, `missing_definition`, `stub_definition`, `duplicate`) | Unit test assertion |
| E02-REQ-06 | Fixture entries carry example sentences and register/domain tags (e.g., `literary`, `archaic`) | Examples and normalized domain/register tags preserved verbatim on emitted `Lexeme` | Python unit test |
| E02-REQ-07 | Fixture entry has Kaikki etymology matching curated Greek/Latin root list | Exact curated root/affix IDs attached; taxonomy file holds ~250 curated entries | Python unit test |
| E02-REQ-08 | Fixture entry has empty/absent or non-matching etymology text | Emits `roots: []` with zero inferred/guessed tags | Negative unit test |

Verify: Run the Python test suite in `scripts/lexicon/` twice on the pinned sample fixture and confirm byte-identical normalized output, zero duplicate `lexemeId` values, non-zero exclusion counts per invalid fixture class, and `roots: []` on unmatched etymologies.

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-sharded-lexicon-pipeline/epic-sharded-lexicon-pipeline.md`, section Requirements
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-3`, `AD-4`, `AD-8`

## Notes

- High-risk check (beyond criteria): Verify deterministic byte-identical JSON output across repeated runs on the fixture input, confirm zero duplicate `lexemeId` keys, and manually inspect a sample of normalized entries to confirm no proper nouns, abbreviations, or inflected duplicates slip past filter rules.
- Assumption: Keep Python dependencies minimal (`wordfreq` + stdlib `json`/`gzip`/`hashlib`/`re`, optional `nltk`/WordNet behind a flag) and include a `requirements.txt` or `pyproject.toml` strictly under `scripts/lexicon/`.
- Assumption: Raw Kaikki/Wiktionary JSONL dumps are ignored via `.gitignore` (never committed); unit tests rely on a tiny checked-in fixture under `scripts/lexicon/tests/fixtures/`.
