"""Reproducible offline lexicon ETL runner and CLI."""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path
from typing import Any, Callable, Iterable

# Support direct execution (`python3 scripts/lexicon/etl.py`) as well as module
# execution (`python3 -m scripts.lexicon.etl`).
if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from scripts.lexicon.models import (
    ALL_EXCLUSION_REASONS,
    SCHEMA_VERSION,
    BuildReport,
    LexemeRecord,
)
from scripts.lexicon.normalize import normalize_entry
from scripts.lexicon.roots import DEFAULT_TAXONOMY_PATH, RootMatcher
from scripts.lexicon.sources import (
    ZipfLookup,
    iter_kaikki_entries,
    load_wordnet_lookup,
    load_zipf_lookup,
    sha256_file,
)


def _richness_key(candidate: dict[str, Any]) -> tuple[int, int, int, int, int, int, int]:
    """Deterministic richness score used to pick the primary entry on collision."""
    return (
        1 if candidate["examples"] else 0,
        len(candidate["definitions"]),
        len(candidate["examples"]),
        len(candidate["roots"]),
        len(candidate["domains"]) + len(candidate["registers"]),
        1 if candidate["etymologyText"] else 0,
        len(candidate["definition"]),
    )


def _merge_unique(first: list[str], second: list[str], limit: int | None = None) -> list[str]:
    seen: set[str] = set()
    merged: list[str] = []
    for item in (*first, *second):
        if item in seen:
            continue
        seen.add(item)
        merged.append(item)
        if limit is not None and len(merged) >= limit:
            break
    return merged


def _merge_candidates(existing: dict[str, Any], incoming: dict[str, Any]) -> dict[str, Any]:
    """Deterministically merge two entries sharing the same canonical lexemeId."""
    if _richness_key(incoming) > _richness_key(existing):
        primary, secondary = incoming, existing
    else:
        primary, secondary = existing, incoming

    definitions = _merge_unique(primary["definitions"], secondary["definitions"], limit=5)
    examples = _merge_unique(primary["examples"], secondary["examples"], limit=5)
    domains = sorted(set(primary["domains"]) | set(secondary["domains"]))
    registers = sorted(set(primary["registers"]) | set(secondary["registers"]))
    roots = sorted(set(primary["roots"]) | set(secondary["roots"]))
    wordnet_synsets = sorted(set(primary["wordnetSynsets"]) | set(secondary["wordnetSynsets"]))

    return {
        "lexemeId": primary["lexemeId"],
        "lemma": primary["lemma"],
        "normalizedLemma": primary["normalizedLemma"],
        "pos": primary["pos"],
        "definition": definitions[0],
        "definitions": definitions,
        "examples": examples,
        "domains": domains,
        "registers": registers,
        "tags": sorted(set(domains) | set(registers)),
        "roots": roots,
        "etymologyText": primary["etymologyText"] or secondary["etymologyText"],
        "ipa": primary["ipa"] or secondary["ipa"],
        "wordnetSynsets": wordnet_synsets,
    }


def _canonical_json_bytes(payload: Any) -> bytes:
    """Serialize JSON deterministically for byte-identical repeated runs."""
    return (
        json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    ).encode("utf-8")


def build_lexicon(
    entries: Iterable[dict[str, Any]],
    *,
    zipf_lookup: ZipfLookup,
    root_matcher: RootMatcher,
    wordnet_lookup: Callable[[str, str], list[str]] | None = None,
    wordnet_strict: bool = False,
    min_zipf: float = 0.0,
    source_meta: dict[str, Any] | None = None,
) -> tuple[list[LexemeRecord], BuildReport]:
    """Run normalization, filtering, root matching, deduplication, and ranking."""
    exclusions: dict[str, int] = {reason: 0 for reason in ALL_EXCLUSION_REASONS}
    deduped: dict[str, dict[str, Any]] = {}
    pending_capitalized: list[dict[str, Any]] = []
    total_input = 0

    def _insert_candidate(cand: dict[str, Any]) -> None:
        lexeme_id = cand["lexemeId"]
        if lexeme_id in deduped:
            exclusions["duplicate"] += 1
            deduped[lexeme_id] = _merge_candidates(deduped[lexeme_id], cand)
        else:
            deduped[lexeme_id] = cand

    for raw_entry in entries:
        total_input += 1
        candidate, reason = normalize_entry(raw_entry, allow_capitalized=True)
        if reason is not None or candidate is None:
            exclusions[reason or "missing_definition"] += 1
            continue

        is_capitalized = bool(candidate.pop("isCapitalized", False))
        etym_templates = candidate.pop("etymologyTemplates", [])
        candidate["roots"] = root_matcher.match(candidate["etymologyText"], etym_templates)

        if wordnet_lookup is not None:
            synsets = wordnet_lookup(candidate["normalizedLemma"], candidate["pos"])
            candidate["wordnetSynsets"] = synsets
            if wordnet_strict and not synsets:
                exclusions["wordnet_unverified"] += 1
                continue
        else:
            candidate["wordnetSynsets"] = []

        if is_capitalized:
            pending_capitalized.append(candidate)
        else:
            _insert_candidate(candidate)

    # Resolve ambiguous capitalized entries: merge if an identical lowercase
    # lexemeId already exists (case-variant duplicate), otherwise exclude as proper_noun.
    for candidate in pending_capitalized:
        if candidate["lexemeId"] in deduped:
            _insert_candidate(candidate)
        else:
            exclusions["proper_noun"] += 1

    # Score, apply optional Zipf floor, and sort deterministically.
    scored: list[tuple[float, dict[str, Any]]] = []
    for candidate in deduped.values():
        zipf_score = round(float(zipf_lookup(candidate["lemma"])), 4)
        if zipf_score == 0.0 and candidate["normalizedLemma"] != candidate["lemma"].lower():
            zipf_score = round(float(zipf_lookup(candidate["normalizedLemma"])), 4)
        if min_zipf > 0.0 and zipf_score < min_zipf:
            exclusions["below_zipf_floor"] += 1
            continue
        scored.append((zipf_score, candidate))

    scored.sort(key=lambda pair: (-pair[0], pair[1]["normalizedLemma"], pair[1]["pos"]))

    records: list[LexemeRecord] = []
    for rank, (zipf_score, cand) in enumerate(scored, start=1):
        records.append(
            LexemeRecord(
                lexemeId=cand["lexemeId"],
                lemma=cand["lemma"],
                normalizedLemma=cand["normalizedLemma"],
                pos=cand["pos"],
                zipf=zipf_score,
                rank=rank,
                definition=cand["definition"],
                definitions=cand["definitions"],
                examples=cand["examples"],
                domains=cand["domains"],
                registers=cand["registers"],
                tags=cand["tags"],
                roots=cand["roots"],
                etymologyText=cand["etymologyText"],
                ipa=cand["ipa"],
                wordnetSynsets=cand["wordnetSynsets"],
            )
        )

    coverage = {
        "withExamples": sum(1 for r in records if r.examples),
        "withDomains": sum(1 for r in records if r.domains),
        "withRegisters": sum(1 for r in records if r.registers),
        "withRoots": sum(1 for r in records if r.roots),
        "withEtymology": sum(1 for r in records if r.etymologyText),
        "withIpa": sum(1 for r in records if r.ipa),
        "withWordnetSynsets": sum(1 for r in records if r.wordnetSynsets),
    }

    output_bytes = _canonical_json_bytes([r.to_dict() for r in records])
    output_sha256 = hashlib.sha256(output_bytes).hexdigest()

    report = BuildReport(
        schemaVersion=SCHEMA_VERSION,
        source=dict(sorted((source_meta or {}).items())),
        totalInputRecords=total_input,
        totalEmitted=len(records),
        totalExcluded=sum(exclusions.values()),
        exclusions=exclusions,
        coverage=coverage,
        outputSha256=output_sha256,
    )
    return records, report


def write_outputs(
    records: list[LexemeRecord],
    report: BuildReport,
    out_path: Path | str,
    report_path: Path | str,
) -> None:
    """Write normalized lexemes and audit report as canonical deterministic JSON."""
    out = Path(out_path)
    rep = Path(report_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    rep.parent.mkdir(parents=True, exist_ok=True)

    out.write_bytes(_canonical_json_bytes([r.to_dict() for r in records]))
    rep.write_bytes(_canonical_json_bytes(report.to_dict()))


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Reproducible offline Python lexicon ETL pipeline (E02 Story 2.1)."
    )
    parser.add_argument(
        "--kaikki",
        required=True,
        help="Path to Kaikki/Wiktionary English JSONL or JSONL.gz dump.",
    )
    parser.add_argument(
        "--out",
        required=True,
        help="Output path for normalized frequency-ranked lexemes JSON.",
    )
    parser.add_argument(
        "--report-out",
        required=True,
        help="Output path for deterministic exclusion audit report JSON.",
    )
    parser.add_argument(
        "--zipf-file",
        default=None,
        help="Optional local JSON mapping of lemma -> Zipf score (bypasses wordfreq).",
    )
    parser.add_argument(
        "--taxonomy",
        default=str(DEFAULT_TAXONOMY_PATH),
        help="Path to curated Greek/Latin roots_taxonomy.json.",
    )
    parser.add_argument(
        "--min-zipf",
        type=float,
        default=0.0,
        help="Optional minimum Zipf frequency floor (0.0 disables cutoff).",
    )
    parser.add_argument(
        "--wordnet",
        action="store_true",
        help="Enable optional Princeton WordNet synset cross-check via NLTK.",
    )
    parser.add_argument(
        "--wordnet-strict",
        action="store_true",
        help="When --wordnet is enabled, exclude entries without a WordNet synset.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    kaikki_path = Path(args.kaikki)
    taxonomy_path = Path(args.taxonomy)

    zipf_lookup, freq_source = load_zipf_lookup(args.zipf_file)
    matcher = RootMatcher.from_file(taxonomy_path)
    wordnet_lookup = load_wordnet_lookup() if args.wordnet else None

    source_meta: dict[str, Any] = {
        "frequencySource": freq_source,
        "kaikkiFile": kaikki_path.name,
        "kaikkiSha256": sha256_file(kaikki_path),
        "minZipf": args.min_zipf,
        "taxonomyCount": len(matcher.taxonomy),
        "taxonomyFile": taxonomy_path.name,
        "taxonomySha256": sha256_file(taxonomy_path),
        "wordnetEnabled": bool(args.wordnet),
        "wordnetStrict": bool(args.wordnet and args.wordnet_strict),
    }

    records, report = build_lexicon(
        iter_kaikki_entries(kaikki_path),
        zipf_lookup=zipf_lookup,
        root_matcher=matcher,
        wordnet_lookup=wordnet_lookup,
        wordnet_strict=args.wordnet_strict,
        min_zipf=args.min_zipf,
        source_meta=source_meta,
    )
    write_outputs(records, report, args.out, args.report_out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
