# Lexicon ETL Pipeline (`scripts/lexicon/`)

Reproducible, offline Python 3.11+ ETL pipeline that ingests `wordfreq` (Zipf frequency scores) and a Kaikki/Wiktionary English JSONL dump (`.jsonl` or `.jsonl.gz`, optional Princeton WordNet synset cross-check), filters bloat and incomplete entries (`INV-7`), deterministically tags Greek/Latin roots and affixes (`AD-8`), packages append-only static tier shards (`public/lexicon/`), and validates quality, size budgets, hashes, placement probes, and the `OKR-4` lemma ceiling (`INV-8`).

No runtime dictionary API calls are made. Raw Wiktionary dumps must **never** be committed to git.

## Requirements

- Core pipeline, filtering, root matching, sharding, validation, and unit tests: **Python 3.11+ stdlib only**.
- Full real run (`wordfreq` ranking): install `scripts/lexicon/requirements.txt`:

```bash
python3 -m pip install -r scripts/lexicon/requirements.txt
```

- Optional WordNet cross-check: install `nltk==3.9.1` and ensure the `wordnet` corpus is downloaded locally beforehand (`python3 -m nltk.downloader wordnet`).

## End-to-End Build & Validate Commands (`wordfreq` + Kaikki JSONL)

### 1. Normalize, filter, deduplicate & rank (Story 2.1)

```bash
python3 -m scripts.lexicon.etl \
  --kaikki path/to/kaikki.org-dictionary-English.jsonl.gz \
  --out build/lexicon/lexemes.json \
  --report-out build/lexicon/report.json \
  --min-zipf 1.5
```

With optional Princeton WordNet synset cross-check (pass `--wordnet-strict` to exclude entries lacking a matching WordNet synset):

```bash
python3 -m scripts.lexicon.etl \
  --kaikki path/to/kaikki.org-dictionary-English.jsonl.gz \
  --out build/lexicon/lexemes.json \
  --report-out build/lexicon/report.json \
  --min-zipf 1.5 \
  --wordnet
```

### 2. Partition static tier shards, manifest, probes & attribution (Story 2.2)

```bash
python3 -m scripts.lexicon.shard \
  --input build/lexicon/lexemes.json \
  --report build/lexicon/report.json \
  --out-dir public/lexicon \
  --shard-size 5000
```

Options:
- `--probes-per-tier N`: override auto-scaling (~300 total probes, 20–30 per tier).
- `--lexicon-version <ver>`: override the deterministic content-hash version (`1.0.0+<hash12>`).
- `--wordnet`: force inclusion of the Princeton WordNet 3.0 notice in `ATTRIBUTION.md` (auto-detected from `--report` when `source.wordnetEnabled` is `true`).
- `--previous-manifest path/to/old-manifest.json`: append-only rebuild preserving existing tier numbers for previously published `lexemeId` values (`AD-3`).

Emits:
- `public/lexicon/shards/tier-01.json` .. `tier-NN.json` (compact JSON arrays, target ≤ 450 KB gzipped each)
- `public/lexicon/manifest.json` (`< 20 KB` gzipped, with `lexiconVersion`, shard URLs, word counts, tier boundaries, SHA-256 hashes, and coverage totals)
- `public/lexicon/placement-probes.json` (~300 stratified probes spanning all tiers for `E03`)
- `public/lexicon/ATTRIBUTION.md` (`CC BY-SA 4.0` + `wordfreq` + Princeton WordNet notice when enabled)

### 3. Validate published artifacts & inspect random sample audit (Story 2.2)

```bash
python3 -m scripts.lexicon.validate \
  --lexicon-dir public/lexicon
```

Enforces:
- `INV-8` / `OKR-4` ceiling (`--min-lemmas`, default `50000`; reports progress toward `65000` target and `75000` stretch)
- `INV-7` data-quality gate (non-empty `lexemeId`, headword `lemma`, supported `pos`, non-empty `definition`, finite `zipf`, valid `rank`)
- Zero duplicate `lexemeId` values across all shards
- Manifest SHA-256 hashes, `wordCount`, `totalLemmas`, and tier boundary (`rankStart`, `rankEnd`, `zipfMin`, `zipfMax`) integrity
- Gzipped size budgets: `manifest.json < 20,000 B` and each shard `<= 450,000 B` (pass `--warn-shard-size` to downgrade shard size breaches to warnings)
- Valid `placement-probes.json` references across every tier
- `ATTRIBUTION.md` completeness (`CC BY-SA 4.0`, Kaikki/Wiktionary, `wordfreq`, and WordNet when enabled)

Reproducible random sample audit for manual inspection against proper-noun or stub-card bloat:

```bash
python3 -m scripts.lexicon.validate \
  --lexicon-dir public/lexicon \
  --sample-per-tier 5 \
  --seed 42
```

## Offline Fixture Tests

```bash
python3 -m unittest discover -s scripts/lexicon/tests -v
```

Or run the ETL CLI directly against the checked-in fixture:

```bash
python3 -m scripts.lexicon.etl \
  --kaikki scripts/lexicon/tests/fixtures/sample_kaikki.jsonl \
  --zipf-file scripts/lexicon/tests/fixtures/sample_zipf.json \
  --out /tmp/vocab-lexemes.json \
  --report-out /tmp/vocab-report.json
```

## Curated Root/Affix Taxonomy

`data/roots_taxonomy.json` stores a curated, static taxonomy of Greek and Latin roots, prefixes, and suffixes (`AD-8`). The matcher (`roots.py`) inspects structured Kaikki `etymology_templates` first (ignoring cognates `cog`/`noncog`) and falls back strictly to Latin/Greek clauses or explicit hyphenated affixes in `etymology_text`. Entries with absent or non-matching etymologies emit `roots: []` with zero guessing.
