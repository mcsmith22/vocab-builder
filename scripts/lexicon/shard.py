"""Deterministic tier shard builder, manifest emitter, placement probes & attribution."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable, Sequence

# Support direct execution (`python3 scripts/lexicon/shard.py`) as well as module
# execution (`python3 -m scripts.lexicon.shard`).
if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from scripts.lexicon.models import SCHEMA_VERSION

DEFAULT_SHARD_SIZE = 5000
DEFAULT_TARGET_PROBES = 300
MIN_AUTO_PROBES_PER_TIER = 20
MAX_AUTO_PROBES_PER_TIER = 30
DEFAULT_BASE_PATH = "/vocab-builder/lexicon/"
MANIFEST_FILENAME = "manifest.json"
PROBES_FILENAME = "placement-probes.json"
ATTRIBUTION_FILENAME = "ATTRIBUTION.md"
SHARDS_DIRNAME = "shards"

# Preferred open-class POS tags for adaptive placement probes.
_PROBE_PREFERRED_POS = frozenset({"noun", "verb", "adj", "adv"})


@dataclass(frozen=True, slots=True)
class ShardBuildSummary:
    """Summary of generated static lexicon artifacts."""

    lexiconVersion: str
    outDir: Path
    totalLemmas: int
    tierCount: int
    probeCount: int
    manifestGzipBytes: int
    maxShardGzipBytes: int
    wordnetEnabled: bool


def compact_json_bytes(payload: Any) -> bytes:
    """Serialize JSON deterministically without insignificant whitespace."""
    return json.dumps(
        payload,
        ensure_ascii=False,
        separators=(",", ":"),
        sort_keys=True,
    ).encode("utf-8")


def pretty_json_bytes(payload: Any) -> bytes:
    """Serialize deterministic human-readable JSON for small metadata files."""
    return (
        json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    ).encode("utf-8")


def deterministic_gzip_bytes(raw: bytes, *, level: int = 9) -> bytes:
    """Compress bytes deterministically with zeroed header timestamp."""
    return gzip.compress(raw, compresslevel=level, mtime=0)


def shard_filename(tier: int) -> str:
    """Return canonical append-only shard filename for a 1-based tier number."""
    if tier < 1:
        raise ValueError(f"Tier number must be >= 1, got {tier}")
    return f"tier-{tier:02d}.json"


def shard_rel_url(tier: int) -> str:
    return f"{SHARDS_DIRNAME}/{shard_filename(tier)}"


def _string_list(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    return [str(item).strip() for item in value if isinstance(item, str) and item.strip()]


def project_shard_lexeme(entry: dict[str, Any], *, tier: int, rank: int) -> dict[str, Any]:
    """Project an ETL LexemeRecord dict into its compact published shard shape.

    Drops build-time-only verbose fields (``etymologyText``, ``wordnetSynsets``)
    so ~5,000-lemma shards stay well under the 450 KB gzipped budget while
    preserving all fields needed by placement, study, profile, and INV-7 checks.
    """
    lexeme_id = str(entry.get("lexemeId") or "").strip()
    lemma = str(entry.get("lemma") or "").strip()
    normalized = str(entry.get("normalizedLemma") or lemma.lower()).strip()
    pos = str(entry.get("pos") or "").strip()
    definition = str(entry.get("definition") or "").strip()
    if not lexeme_id or not lemma or not pos or not definition:
        raise ValueError(
            f"Incomplete lexeme record cannot be sharded (INV-7): "
            f"lexemeId={lexeme_id!r}, lemma={lemma!r}, pos={pos!r}"
        )

    zipf = round(float(entry.get("zipf", 0.0)), 4)
    examples = _string_list(entry.get("examples"))
    domains = sorted(set(_string_list(entry.get("domains"))))
    registers = sorted(set(_string_list(entry.get("registers"))))
    tags_raw = _string_list(entry.get("tags"))
    tags = sorted(set(tags_raw) | set(domains) | set(registers))
    roots = sorted(set(_string_list(entry.get("roots"))))
    ipa_raw = entry.get("ipa")
    ipa = str(ipa_raw).strip() if isinstance(ipa_raw, str) and ipa_raw.strip() else None

    return {
        "lexemeId": lexeme_id,
        "lemma": lemma,
        "normalizedLemma": normalized,
        "pos": pos,
        "zipf": zipf,
        "rank": int(rank),
        "tier": int(tier),
        "definition": definition,
        "examples": examples,
        "domains": domains,
        "registers": registers,
        "tags": tags,
        "roots": roots,
        "ipa": ipa,
    }


def load_lexemes(input_path: Path | str) -> list[dict[str, Any]]:
    """Load normalized lexemes JSON produced by Story 2.1 ETL."""
    path = Path(input_path)
    raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, list):
        raise ValueError(f"Expected JSON array of lexemes in {path}")
    for idx, item in enumerate(raw):
        if not isinstance(item, dict):
            raise ValueError(f"Lexeme at index {idx} in {path} is not a JSON object")
    return raw


def _detect_wordnet_enabled(
    explicit_flag: bool | None,
    report_path: Path | str | None,
    lexemes: Sequence[dict[str, Any]],
) -> bool:
    if explicit_flag is not None:
        return explicit_flag
    if report_path is not None:
        report_file = Path(report_path)
        if report_file.exists():
            report = json.loads(report_file.read_text(encoding="utf-8"))
            if isinstance(report, dict):
                source = report.get("source")
                if isinstance(source, dict) and source.get("wordnetEnabled") is True:
                    return True
    return any(bool(item.get("wordnetSynsets")) for item in lexemes)


def _sort_lexemes(lexemes: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Deterministically order lexemes by Zipf rank (or descending Zipf score)."""
    return sorted(
        lexemes,
        key=lambda item: (
            int(item["rank"]) if isinstance(item.get("rank"), int) and item["rank"] > 0 else 10**12,
            -float(item.get("zipf", 0.0)),
            str(item.get("normalizedLemma") or item.get("lemma") or "").lower(),
            str(item.get("pos") or ""),
            str(item.get("lexemeId") or ""),
        ),
    )


def _load_previous_assignments(
    previous_manifest_path: Path | str,
) -> tuple[dict[int, list[str]], int]:
    """Load existing ``tier -> [lexemeId, ...]`` assignments for append-only rebuilds."""
    manifest_path = Path(previous_manifest_path)
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not isinstance(manifest, dict) or not isinstance(manifest.get("shards"), list):
        raise ValueError(f"Invalid previous manifest: {manifest_path}")

    base_dir = manifest_path.parent
    tier_to_ids: dict[int, list[str]] = {}
    max_tier = 0
    for shard_meta in manifest["shards"]:
        if not isinstance(shard_meta, dict):
            continue
        tier = int(shard_meta["tier"])
        max_tier = max(max_tier, tier)
        shard_path = (base_dir / str(shard_meta["url"])).resolve()
        if not shard_path.is_file():
            raise FileNotFoundError(
                f"Previous shard referenced by {manifest_path} is missing: {shard_path}"
            )
        entries = json.loads(shard_path.read_text(encoding="utf-8"))
        if not isinstance(entries, list):
            raise ValueError(f"Previous shard is not a JSON array: {shard_path}")
        tier_to_ids[tier] = [str(entry["lexemeId"]) for entry in entries if isinstance(entry, dict)]
    return tier_to_ids, max_tier


def partition_into_tiers(
    lexemes: Sequence[dict[str, Any]],
    *,
    shard_size: int = DEFAULT_SHARD_SIZE,
    previous_manifest: Path | str | None = None,
) -> list[tuple[int, list[dict[str, Any]]]]:
    """Partition unique ranked lexemes into ordered append-only tiers."""
    if shard_size < 1:
        raise ValueError(f"shard_size must be >= 1, got {shard_size}")

    ordered = _sort_lexemes(lexemes)
    by_id: dict[str, dict[str, Any]] = {}
    for entry in ordered:
        lexeme_id = str(entry.get("lexemeId") or "").strip()
        if not lexeme_id:
            raise ValueError("Cannot shard lexeme with empty lexemeId")
        if lexeme_id in by_id:
            raise ValueError(f"Duplicate lexemeId in input stream: {lexeme_id}")
        by_id[lexeme_id] = entry

    if previous_manifest is None:
        tiers: list[tuple[int, list[dict[str, Any]]]] = []
        for idx in range(0, len(ordered), shard_size):
            tier_num = (idx // shard_size) + 1
            tiers.append((tier_num, ordered[idx : idx + shard_size]))
        return tiers

    prev_assignments, max_prev_tier = _load_previous_assignments(previous_manifest)
    assigned_ids: set[str] = set()
    tiers = []

    for tier_num in sorted(prev_assignments):
        tier_items: list[dict[str, Any]] = []
        for lexeme_id in prev_assignments[tier_num]:
            if lexeme_id in by_id and lexeme_id not in assigned_ids:
                tier_items.append(by_id[lexeme_id])
                assigned_ids.add(lexeme_id)
        if tier_items:
            tiers.append((tier_num, tier_items))

    new_items = [item for item in ordered if str(item["lexemeId"]) not in assigned_ids]
    next_tier = max_prev_tier + 1
    for idx in range(0, len(new_items), shard_size):
        tiers.append((next_tier, new_items[idx : idx + shard_size]))
        next_tier += 1

    return tiers


def resolve_probes_per_tier(
    tier_count: int,
    *,
    probes_per_tier: int | None = None,
    target_probes: int = DEFAULT_TARGET_PROBES,
) -> int:
    """Choose deterministic per-tier probe count (~20-30/tier targeting ~300 total)."""
    if probes_per_tier is not None:
        if probes_per_tier < 1:
            raise ValueError(f"probes_per_tier must be >= 1, got {probes_per_tier}")
        return probes_per_tier
    if tier_count <= 0:
        return 0
    raw = round(target_probes / tier_count)
    return max(MIN_AUTO_PROBES_PER_TIER, min(MAX_AUTO_PROBES_PER_TIER, raw))


def select_placement_probes(
    tiered_lexemes: Sequence[tuple[int, Sequence[dict[str, Any]]]],
    *,
    probes_per_tier: int | None = None,
    target_probes: int = DEFAULT_TARGET_PROBES,
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """Select stratified, quality-preferred placement probes spanning every tier."""
    per_tier = resolve_probes_per_tier(
        len(tiered_lexemes),
        probes_per_tier=probes_per_tier,
        target_probes=target_probes,
    )
    probes: list[dict[str, Any]] = []
    counts_by_tier: dict[str, int] = {}

    for tier_num, items in tiered_lexemes:
        count = min(per_tier, len(items))
        if count == 0:
            counts_by_tier[str(tier_num)] = 0
            continue

        selected: list[dict[str, Any]] = []
        total = len(items)
        url = shard_rel_url(tier_num)

        # Divide the tier into `count` equal-width rank strata and pick the
        # clearest, richest candidate inside each stratum deterministically.
        for bucket_idx in range(count):
            start = (bucket_idx * total) // count
            end = ((bucket_idx + 1) * total) // count
            if end <= start:
                end = min(total, start + 1)
            bucket = items[start:end]
            best = max(
                bucket,
                key=lambda item: (
                    1 if item["pos"] in _PROBE_PREFERRED_POS else 0,
                    1 if item["examples"] else 0,
                    1 if 18 <= len(item["definition"]) <= 160 else 0,
                    1 if item["lemma"].isalpha() else 0,
                    -int(item["rank"]),
                ),
            )
            selected.append(best)

        for item in selected:
            probes.append(
                {
                    "lexemeId": item["lexemeId"],
                    "lemma": item["lemma"],
                    "pos": item["pos"],
                    "tier": tier_num,
                    "rank": item["rank"],
                    "zipf": item["zipf"],
                    "definition": item["definition"],
                    "shardUrl": url,
                }
            )
        counts_by_tier[str(tier_num)] = len(selected)

    return probes, counts_by_tier


def render_attribution_markdown(
    *,
    wordnet_enabled: bool = False,
    lexicon_version: str | None = None,
) -> str:
    """Render canonical open-dataset attribution notice (E02-REQ-12, AD-4)."""
    lines = [
        "# Lexicon Data Attribution",
        "",
        "This application's static English lexicon (`public/lexicon/`) is built offline from open lexical datasets. Zero runtime dictionary API calls are made.",
        "",
    ]
    if lexicon_version:
        lines.extend([f"- **Lexicon version:** `{lexicon_version}`", ""])

    lines.extend(
        [
            "## Sources & Licenses",
            "",
            "### Kaikki.org / Wiktionary",
            "",
            "- **Source:** [Kaikki.org](https://kaikki.org/) machine-readable English dictionary extract derived from [English Wiktionary](https://en.wiktionary.org/).",
            "- **License:** **CC BY-SA 4.0** — [Creative Commons Attribution-ShareAlike 4.0 International](https://creativecommons.org/licenses/by-sa/4.0/).",
            "- **Usage:** Definitions, parts of speech, example sentences, domain/register labels, IPA transcriptions, and etymology fields used for deterministic Greek/Latin root matching.",
            "- **Modifications:** Filtered (removing proper nouns, abbreviations, symbol-only tokens, inflected duplicates, and incomplete/stub definitions), normalized to canonical `<normalized_lemma>__<pos>` IDs, deduplicated, ranked by frequency, and partitioned into static tier shards.",
            "- **Share-alike note:** Derivative dictionary content distributed in `public/lexicon/shards/` and `public/lexicon/placement-probes.json` remains subject to CC BY-SA 4.0.",
            "",
            "### wordfreq",
            "",
            "- **Source:** [`wordfreq`](https://github.com/rspeer/wordfreq) by Robyn Speer / Luminoso Technologies.",
            "- **License:** Code licensed under Apache-2.0; underlying word frequency list data is compiled from multiple open and public corpora (including Wikipedia, OpenSubtitles, Google Books Ngrams, and others) under **CC BY-SA 4.0** and source-specific terms noted in the `wordfreq` repository.",
            "- **Usage:** Zipf-scale English frequency scores used to rank lemmas and partition tiers.",
            "",
        ]
    )

    if wordnet_enabled:
        lines.extend(
            [
                "### Princeton WordNet",
                "",
                "- **Source:** [Princeton WordNet](https://wordnet.princeton.edu/) (accessed offline via NLTK).",
                "- **License:** WordNet 3.0 License — WordNet Release 3.0. This software and database is being provided to you, the LICENSEE, by Princeton University under the following license. By obtaining, using and/or copying this software and database, you agree that you have read, understood, and will comply with these terms and conditions: permission to use, copy, modify and distribute this software and database and its documentation for any purpose and without fee or royalty is hereby granted, provided that you agree to comply with the copyright notice and statements appearing on all copies.",
                "- **Usage:** Optional build-time synset cross-check for core lemma quality.",
                "",
            ]
        )

    lines.extend(
        [
            "### Greek & Latin Root/Affix Taxonomy",
            "",
            "- Curated static list in `scripts/lexicon/data/roots_taxonomy.json` matched deterministically against Kaikki etymology fields (`AD-8`). Entries without a verified match emit `roots: []`.",
            "",
            "## Reproducibility",
            "",
            "Rebuild and validate from a downloaded Kaikki JSONL dump with `scripts/lexicon/etl.py`, `scripts/lexicon/shard.py`, and `scripts/lexicon/validate.py` (see `scripts/lexicon/README.md`). Raw Wiktionary dumps are never committed to this repository.",
            "",
        ]
    )
    return "\n".join(lines)


def _compute_coverage(tiered_lexemes: Iterable[tuple[int, Sequence[dict[str, Any]]]]) -> dict[str, int]:
    coverage = {
        "withExamples": 0,
        "withDomains": 0,
        "withRegisters": 0,
        "withTags": 0,
        "withRoots": 0,
    }
    for _, items in tiered_lexemes:
        for item in items:
            if item["examples"]:
                coverage["withExamples"] += 1
            if item["domains"]:
                coverage["withDomains"] += 1
            if item["registers"]:
                coverage["withRegisters"] += 1
            if item["tags"]:
                coverage["withTags"] += 1
            if item["roots"]:
                coverage["withRoots"] += 1
    return coverage


def build_shards(
    lexemes: Sequence[dict[str, Any]],
    out_dir: Path | str,
    *,
    shard_size: int = DEFAULT_SHARD_SIZE,
    probes_per_tier: int | None = None,
    target_probes: int = DEFAULT_TARGET_PROBES,
    lexicon_version: str | None = None,
    base_path: str = DEFAULT_BASE_PATH,
    wordnet_enabled: bool = False,
    previous_manifest: Path | str | None = None,
) -> ShardBuildSummary:
    """Write static shards, manifest.json, placement-probes.json, and ATTRIBUTION.md."""
    target_dir = Path(out_dir)
    shards_dir = target_dir / SHARDS_DIRNAME
    shards_dir.mkdir(parents=True, exist_ok=True)

    raw_tiers = partition_into_tiers(
        lexemes,
        shard_size=shard_size,
        previous_manifest=previous_manifest,
    )
    if not raw_tiers:
        raise ValueError("Cannot build shards from an empty lexeme list")

    # Project records and assign contiguous sequential ranks inside published order.
    projected_tiers: list[tuple[int, list[dict[str, Any]]]] = []
    running_rank = 1
    for tier_num, items in raw_tiers:
        projected: list[dict[str, Any]] = []
        for entry in items:
            projected.append(project_shard_lexeme(entry, tier=tier_num, rank=running_rank))
            running_rank += 1
        projected_tiers.append((tier_num, projected))

    # Write shards and gather manifest metadata.
    shard_entries: list[dict[str, Any]] = []
    version_hasher = hashlib.sha256()
    max_shard_gzip = 0

    for tier_num, items in projected_tiers:
        filename = shard_filename(tier_num)
        rel_url = shard_rel_url(tier_num)
        shard_path = shards_dir / filename

        raw_bytes = compact_json_bytes(items)
        gz_bytes = deterministic_gzip_bytes(raw_bytes)
        sha256_hex = hashlib.sha256(raw_bytes).hexdigest()
        shard_path.write_bytes(raw_bytes)

        max_shard_gzip = max(max_shard_gzip, len(gz_bytes))
        version_hasher.update(f"{rel_url}:{sha256_hex}\n".encode("utf-8"))

        zipfs = [float(item["zipf"]) for item in items]
        ranks = [int(item["rank"]) for item in items]
        shard_entries.append(
            {
                "tier": tier_num,
                "id": f"tier-{tier_num:02d}",
                "url": rel_url,
                "wordCount": len(items),
                "rankStart": min(ranks),
                "rankEnd": max(ranks),
                "zipfMin": round(min(zipfs), 4),
                "zipfMax": round(max(zipfs), 4),
                "sha256": sha256_hex,
                "bytes": len(raw_bytes),
                "gzipBytes": len(gz_bytes),
            }
        )

    resolved_version = lexicon_version or f"1.0.0+{version_hasher.hexdigest()[:12]}"
    total_lemmas = sum(entry["wordCount"] for entry in shard_entries)
    coverage = _compute_coverage(projected_tiers)

    normalized_base = base_path if base_path.endswith("/") else f"{base_path}/"
    manifest = {
        "schemaVersion": SCHEMA_VERSION,
        "lexiconVersion": resolved_version,
        "basePath": normalized_base,
        "shardSize": shard_size,
        "tierCount": len(shard_entries),
        "totalLemmas": total_lemmas,
        "placementProbesPath": PROBES_FILENAME,
        "attributionPath": ATTRIBUTION_FILENAME,
        "wordnetEnabled": bool(wordnet_enabled),
        "coverage": coverage,
        "shards": shard_entries,
    }
    manifest_bytes = pretty_json_bytes(manifest)
    manifest_gz_bytes = deterministic_gzip_bytes(manifest_bytes)
    (target_dir / MANIFEST_FILENAME).write_bytes(manifest_bytes)

    probes, probes_by_tier = select_placement_probes(
        projected_tiers,
        probes_per_tier=probes_per_tier,
        target_probes=target_probes,
    )
    probes_payload = {
        "schemaVersion": SCHEMA_VERSION,
        "lexiconVersion": resolved_version,
        "totalProbes": len(probes),
        "probesPerTier": probes_by_tier,
        "probes": probes,
    }
    (target_dir / PROBES_FILENAME).write_bytes(pretty_json_bytes(probes_payload))

    attribution_md = render_attribution_markdown(
        wordnet_enabled=wordnet_enabled,
        lexicon_version=resolved_version,
    )
    (target_dir / ATTRIBUTION_FILENAME).write_text(attribution_md, encoding="utf-8")

    return ShardBuildSummary(
        lexiconVersion=resolved_version,
        outDir=target_dir,
        totalLemmas=total_lemmas,
        tierCount=len(shard_entries),
        probeCount=len(probes),
        manifestGzipBytes=len(manifest_gz_bytes),
        maxShardGzipBytes=max_shard_gzip,
        wordnetEnabled=bool(wordnet_enabled),
    )


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Partition normalized lexemes.json into static tier shards, manifest, probes & attribution."
    )
    parser.add_argument(
        "--input",
        required=True,
        help="Path to normalized lexemes.json emitted by scripts/lexicon/etl.py.",
    )
    parser.add_argument(
        "--out-dir",
        default="public/lexicon",
        help="Output directory for manifest.json, placement-probes.json, ATTRIBUTION.md, and shards/.",
    )
    parser.add_argument(
        "--shard-size",
        type=int,
        default=DEFAULT_SHARD_SIZE,
        help="Target lexemes per tier shard (default: 5000).",
    )
    parser.add_argument(
        "--probes-per-tier",
        type=int,
        default=None,
        help="Exact probes selected per tier. When omitted, auto-scales to ~300 total (20-30/tier).",
    )
    parser.add_argument(
        "--target-probes",
        type=int,
        default=DEFAULT_TARGET_PROBES,
        help="Target total placement probes when --probes-per-tier is omitted (default: 300).",
    )
    parser.add_argument(
        "--lexicon-version",
        default=None,
        help="Optional explicit lexiconVersion string (defaults to deterministic 1.0.0+<hash12>).",
    )
    parser.add_argument(
        "--base-path",
        default=DEFAULT_BASE_PATH,
        help="Static base path recorded in manifest.json (default: /vocab-builder/lexicon/).",
    )
    parser.add_argument(
        "--report",
        default=None,
        help="Optional Story 2.1 ETL report.json used to auto-detect whether WordNet was enabled.",
    )
    parser.add_argument(
        "--wordnet",
        action="store_true",
        help="Force inclusion of the Princeton WordNet attribution notice in ATTRIBUTION.md.",
    )
    parser.add_argument(
        "--previous-manifest",
        default=None,
        help="Optional prior manifest.json for append-only rebuilds preserving existing tier assignments.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    lexemes = load_lexemes(args.input)
    explicit_wordnet = True if args.wordnet else None
    wordnet_enabled = _detect_wordnet_enabled(explicit_wordnet, args.report, lexemes)

    summary = build_shards(
        lexemes,
        args.out_dir,
        shard_size=args.shard_size,
        probes_per_tier=args.probes_per_tier,
        target_probes=args.target_probes,
        lexicon_version=args.lexicon_version,
        base_path=args.base_path,
        wordnet_enabled=wordnet_enabled,
        previous_manifest=args.previous_manifest,
    )
    print(
        f"Built lexicon {summary.lexiconVersion}: "
        f"{summary.totalLemmas:,} lemmas across {summary.tierCount} tiers, "
        f"{summary.probeCount} placement probes, "
        f"manifest.json={summary.manifestGzipBytes:,} B gz, "
        f"max shard={summary.maxShardGzipBytes:,} B gz, "
        f"wordnet={summary.wordnetEnabled}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
