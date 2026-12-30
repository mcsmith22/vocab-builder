# Lexicon Data Attribution

This application's static English lexicon (`public/lexicon/`) is built offline from open lexical datasets. Zero runtime dictionary API calls are made.

- **Lexicon version:** `1.0.0+94d3cda3a47d`

## Sources & Licenses

### Kaikki.org / Wiktionary

- **Source:** [Kaikki.org](https://kaikki.org/) machine-readable English dictionary extract derived from [English Wiktionary](https://en.wiktionary.org/).
- **License:** **CC BY-SA 4.0** — [Creative Commons Attribution-ShareAlike 4.0 International](https://creativecommons.org/licenses/by-sa/4.0/).
- **Usage:** Definitions, parts of speech, example sentences, domain/register labels, IPA transcriptions, and etymology fields used for deterministic Greek/Latin root matching.
- **Modifications:** Filtered (removing proper nouns, abbreviations, symbol-only tokens, inflected duplicates, and incomplete/stub definitions), normalized to canonical `<normalized_lemma>__<pos>` IDs, deduplicated, ranked by frequency, and partitioned into static tier shards.
- **Share-alike note:** Derivative dictionary content distributed in `public/lexicon/shards/` and `public/lexicon/placement-probes.json` remains subject to CC BY-SA 4.0.

### wordfreq

- **Source:** [`wordfreq`](https://github.com/rspeer/wordfreq) by Robyn Speer / Luminoso Technologies.
- **License:** Code licensed under Apache-2.0; underlying word frequency list data is compiled from multiple open and public corpora (including Wikipedia, OpenSubtitles, Google Books Ngrams, and others) under **CC BY-SA 4.0** and source-specific terms noted in the `wordfreq` repository.
- **Usage:** Zipf-scale English frequency scores used to rank lemmas and partition tiers.

### Greek & Latin Root/Affix Taxonomy

- Curated static list in `scripts/lexicon/data/roots_taxonomy.json` matched deterministically against Kaikki etymology fields (`AD-8`). Entries without a verified match emit `roots: []`.

## Reproducibility

Rebuild and validate from a downloaded Kaikki JSONL dump with `scripts/lexicon/etl.py`, `scripts/lexicon/shard.py`, and `scripts/lexicon/validate.py` (see `scripts/lexicon/README.md`). Raw Wiktionary dumps are never committed to this repository.
