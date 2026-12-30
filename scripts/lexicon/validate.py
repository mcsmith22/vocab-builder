"""Standalone CI-ready validator for published static lexicon shards (INV-7, INV-8)."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import math
import random
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

# Support direct execution (`python3 scripts/lexicon/validate.py`) as well as module
# execution (`python3 -m scripts.lexicon.validate`).
if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from scripts.lexicon.models import VALID_POS

DEFAULT_MIN_LEMMAS = 50_000  # OKR-4 Passable floor (INV-8)
DEFAULT_TARGET_LEMMAS = 65_000  # OKR-4 Good target
DEFAULT_STRETCH_LEMMAS = 75_000  # OKR-4 Stretch target
DEFAULT_MAX_SHARD_GZIP_BYTES = 450_000  # <= 450 KB gzipped target
DEFAULT_MAX_MANIFEST_GZIP_BYTES = 20_000  # < 20 KB gzipped ceiling
DEFAULT_SAMPLE_SEED = 42


@dataclass(slots=True)
class ValidationReport:
    """Structured result emitted by ``validate_lexicon_dir``."""

    ok: bool
    lexiconVersion: str | None = None
    totalLemmas: int = 0
    uniqueLexemes: int = 0
    tierCount: int = 0
    manifestGzipBytes: int = 0
    maxShardGzipBytes: int = 0
    probeCount: int = 0
    probesByTier: dict[int, int] = field(default_factory=dict)
    coverage: dict[str, int] = field(default_factory=dict)
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    samples: dict[int, list[dict[str, Any]]] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "lexiconVersion": self.lexiconVersion,
            "totalLemmas": self.totalLemmas,
            "uniqueLexemes": self.uniqueLexemes,
            "tierCount": self.tierCount,
            "manifestGzipBytes": self.manifestGzipBytes,
            "maxShardGzipBytes": self.maxShardGzipBytes,
            "probeCount": self.probeCount,
            "probesByTier": {str(k): v for k, v in sorted(self.probesByTier.items())},
            "coverage": self.coverage,
            "errors": self.errors,
            "warnings": self.warnings,
            "samples": {str(k): v for k, v in sorted(self.samples.items())},
        }


def _deterministic_gzip_size(raw: bytes) -> int:
    return len(gzip.compress(raw, compresslevel=9, mtime=0))


def _resolve_safe_child(root: Path, rel_path: str) -> Path | None:
    candidate = (root / rel_path).resolve()
    try:
        candidate.relative_to(root.resolve())
    except ValueError:
        return None
    return candidate


def _is_non_empty_str(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _is_finite_number(value: Any) -> bool:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    return math.isfinite(float(value))


def _validate_attribution(
    lexicon_dir: Path,
    attribution_path: str,
    *,
    wordnet_expected: bool,
    errors: list[str],
) -> None:
    attr_file = _resolve_safe_child(lexicon_dir, attribution_path)
    if attr_file is None:
        errors.append(f"ATTRIBUTION path escapes lexicon directory: {attribution_path!r}")
        return
    if not attr_file.is_file():
        errors.append(f"Missing attribution file: {attribution_path}")
        return
    content = attr_file.read_text(encoding="utf-8")
    lower = content.lower()
    if "cc by-sa 4.0" not in lower:
        errors.append(f"{attribution_path} missing required 'CC BY-SA 4.0' license notice")
    if "kaikki" not in lower and "wiktionary" not in lower:
        errors.append(f"{attribution_path} missing Kaikki/Wiktionary attribution")
    if "wordfreq" not in lower:
        errors.append(f"{attribution_path} missing wordfreq attribution")
    if wordnet_expected and "wordnet" not in lower:
        errors.append(
            f"{attribution_path} missing Princeton WordNet notice (manifest has wordnetEnabled=true)"
        )


def validate_lexicon_dir(
    lexicon_dir: Path | str,
    *,
    min_lemmas: int = DEFAULT_MIN_LEMMAS,
    target_lemmas: int = DEFAULT_TARGET_LEMMAS,
    stretch_lemmas: int = DEFAULT_STRETCH_LEMMAS,
    max_shard_gzip_bytes: int = DEFAULT_MAX_SHARD_GZIP_BYTES,
    max_manifest_gzip_bytes: int = DEFAULT_MAX_MANIFEST_GZIP_BYTES,
    warn_only_shard_size: bool = False,
    require_attribution: bool = True,
    sample_per_tier: int = 0,
    seed: int = DEFAULT_SAMPLE_SEED,
) -> ValidationReport:
    """Validate manifest, shards, INV-7 quality, INV-8 ceiling, probes, and attribution."""
    root = Path(lexicon_dir)
    report = ValidationReport(ok=False)
    errors = report.errors
    warnings = report.warnings

    if not root.is_dir():
        errors.append(f"Lexicon directory does not exist: {root}")
        return report

    manifest_file = root / "manifest.json"
    if not manifest_file.is_file():
        errors.append(f"Missing manifest.json in {root}")
        return report

    manifest_raw = manifest_file.read_bytes()
    manifest_gz = _deterministic_gzip_size(manifest_raw)
    report.manifestGzipBytes = manifest_gz
    if manifest_gz >= max_manifest_gzip_bytes:
        errors.append(
            f"manifest.json gzipped size {manifest_gz:,} B violates budget (< {max_manifest_gzip_bytes:,} B)"
        )

    try:
        manifest = json.loads(manifest_raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        errors.append(f"manifest.json is not valid UTF-8 JSON: {exc}")
        return report

    if not isinstance(manifest, dict):
        errors.append("manifest.json root must be a JSON object")
        return report

    lexicon_version = manifest.get("lexiconVersion")
    if not _is_non_empty_str(lexicon_version):
        errors.append("manifest.json missing non-empty 'lexiconVersion'")
    else:
        report.lexiconVersion = str(lexicon_version)

    shards = manifest.get("shards")
    if not isinstance(shards, list) or not shards:
        errors.append("manifest.json must contain a non-empty 'shards' list")
        return report

    declared_total = manifest.get("totalLemmas")
    if isinstance(declared_total, bool) or not isinstance(declared_total, int) or declared_total < 0:
        errors.append("manifest.json 'totalLemmas' must be a non-negative integer")
        declared_total = None

    report.tierCount = len(shards)

    coverage = {
        "withExamples": 0,
        "withDomains": 0,
        "withRegisters": 0,
        "withTags": 0,
        "withRoots": 0,
    }
    seen_ids: dict[str, str] = {}
    id_to_tier: dict[str, int] = {}
    id_to_url: dict[str, str] = {}
    seen_tiers: set[int] = set()
    prev_tier: int | None = None
    total_count = 0

    for idx, shard_meta in enumerate(shards):
        label = f"shards[{idx}]"
        if not isinstance(shard_meta, dict):
            errors.append(f"{label} must be a JSON object")
            continue

        tier = shard_meta.get("tier")
        url = shard_meta.get("url")
        expected_count = shard_meta.get("wordCount")
        expected_sha = shard_meta.get("sha256")
        expected_rank_start = shard_meta.get("rankStart")
        expected_rank_end = shard_meta.get("rankEnd")
        expected_zipf_min = shard_meta.get("zipfMin")
        expected_zipf_max = shard_meta.get("zipfMax")

        if isinstance(tier, bool) or not isinstance(tier, int) or tier < 1:
            errors.append(f"{label}.tier must be a positive integer, got {tier!r}")
            continue
        if tier in seen_tiers:
            errors.append(f"Duplicate tier number in manifest: {tier}")
            continue
        if prev_tier is not None and tier <= prev_tier:
            errors.append(f"Manifest tiers must be strictly increasing ({prev_tier} -> {tier})")
        seen_tiers.add(tier)
        prev_tier = tier

        if not _is_non_empty_str(url):
            errors.append(f"tier {tier}: missing non-empty shard 'url'")
            continue
        url_str = str(url)

        if not _is_non_empty_str(expected_sha) or len(str(expected_sha)) != 64:
            errors.append(f"tier {tier} ({url_str}): missing valid 64-char SHA-256 hash")
        if isinstance(expected_count, bool) or not isinstance(expected_count, int) or expected_count < 0:
            errors.append(f"tier {tier} ({url_str}): 'wordCount' must be a non-negative integer")
            expected_count = None

        shard_path = _resolve_safe_child(root, url_str)
        if shard_path is None:
            errors.append(f"tier {tier}: shard url escapes lexicon directory: {url_str!r}")
            continue
        if not shard_path.is_file():
            errors.append(f"tier {tier}: missing shard file {url_str}")
            continue

        raw_shard = shard_path.read_bytes()
        actual_sha = hashlib.sha256(raw_shard).hexdigest()
        if _is_non_empty_str(expected_sha) and actual_sha != expected_sha:
            errors.append(
                f"tier {tier} ({url_str}): SHA-256 mismatch (manifest={expected_sha}, actual={actual_sha})"
            )

        shard_gz = _deterministic_gzip_size(raw_shard)
        report.maxShardGzipBytes = max(report.maxShardGzipBytes, shard_gz)
        if shard_gz > max_shard_gzip_bytes:
            msg = (
                f"tier {tier} ({url_str}): gzipped size {shard_gz:,} B exceeds budget "
                f"(<= {max_shard_gzip_bytes:,} B)"
            )
            if warn_only_shard_size:
                warnings.append(msg)
            else:
                errors.append(msg)

        try:
            entries = json.loads(raw_shard.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            errors.append(f"tier {tier} ({url_str}): invalid UTF-8 JSON: {exc}")
            continue

        if not isinstance(entries, list):
            errors.append(f"tier {tier} ({url_str}): shard root must be a JSON array")
            continue

        actual_count = len(entries)
        total_count += actual_count
        if expected_count is not None and actual_count != expected_count:
            errors.append(
                f"tier {tier} ({url_str}): wordCount mismatch (manifest={expected_count}, actual={actual_count})"
            )

        ranks: list[int] = []
        zipfs: list[float] = []
        valid_entries_for_sample: list[dict[str, Any]] = []

        for row_idx, entry in enumerate(entries):
            if not isinstance(entry, dict):
                errors.append(f"tier {tier} ({url_str})[{row_idx}]: entry must be a JSON object")
                continue

            lexeme_id = entry.get("lexemeId")
            lemma = entry.get("lemma")
            pos = entry.get("pos")
            definition = entry.get("definition")
            zipf = entry.get("zipf")
            rank = entry.get("rank")

            entry_label = f"tier {tier} ({url_str})[{row_idx}]"
            if not _is_non_empty_str(lexeme_id):
                errors.append(f"{entry_label}: missing non-empty lexemeId")
                lexeme_id_str = ""
            else:
                lexeme_id_str = str(lexeme_id)
                entry_label = f"tier {tier} ({url_str}) {lexeme_id_str}"
                if lexeme_id_str in seen_ids:
                    errors.append(
                        f"Duplicate lexemeId {lexeme_id_str!r} in {url_str} (first seen in {seen_ids[lexeme_id_str]})"
                    )
                else:
                    seen_ids[lexeme_id_str] = url_str
                    id_to_tier[lexeme_id_str] = tier
                    id_to_url[lexeme_id_str] = url_str

            if not _is_non_empty_str(lemma):
                errors.append(f"{entry_label}: missing non-empty headword 'lemma' (INV-7)")
            if not _is_non_empty_str(pos):
                errors.append(f"{entry_label}: missing non-empty 'pos' (INV-7)")
            elif str(pos) not in VALID_POS:
                errors.append(f"{entry_label}: unsupported 'pos' {pos!r} (INV-7)")
            if not _is_non_empty_str(definition):
                errors.append(f"{entry_label}: missing non-empty 'definition' (INV-7)")

            if _is_finite_number(zipf):
                zipfs.append(float(zipf))
            else:
                errors.append(f"{entry_label}: invalid 'zipf' score {zipf!r}")

            if isinstance(rank, bool) or not isinstance(rank, int) or rank < 1:
                errors.append(f"{entry_label}: invalid 'rank' {rank!r}")
            else:
                ranks.append(rank)

            if entry.get("examples"):
                coverage["withExamples"] += 1
            if entry.get("domains"):
                coverage["withDomains"] += 1
            if entry.get("registers"):
                coverage["withRegisters"] += 1
            if entry.get("tags"):
                coverage["withTags"] += 1
            if entry.get("roots"):
                coverage["withRoots"] += 1

            if sample_per_tier > 0:
                valid_entries_for_sample.append(entry)

        if ranks:
            if _is_finite_number(expected_rank_start) and int(expected_rank_start) != min(ranks):
                errors.append(
                    f"tier {tier} ({url_str}): rankStart mismatch (manifest={expected_rank_start}, actual={min(ranks)})"
                )
            if _is_finite_number(expected_rank_end) and int(expected_rank_end) != max(ranks):
                errors.append(
                    f"tier {tier} ({url_str}): rankEnd mismatch (manifest={expected_rank_end}, actual={max(ranks)})"
                )
        if zipfs:
            if _is_finite_number(expected_zipf_min) and not math.isclose(
                float(expected_zipf_min), min(zipfs), abs_tol=1e-4
            ):
                errors.append(
                    f"tier {tier} ({url_str}): zipfMin mismatch (manifest={expected_zipf_min}, actual={min(zipfs)})"
                )
            if _is_finite_number(expected_zipf_max) and not math.isclose(
                float(expected_zipf_max), max(zipfs), abs_tol=1e-4
            ):
                errors.append(
                    f"tier {tier} ({url_str}): zipfMax mismatch (manifest={expected_zipf_max}, actual={max(zipfs)})"
                )

        if sample_per_tier > 0 and valid_entries_for_sample:
            rng = random.Random(seed + tier)
            k = min(sample_per_tier, len(valid_entries_for_sample))
            chosen = rng.sample(valid_entries_for_sample, k)
            report.samples[tier] = [
                {
                    "lexemeId": item.get("lexemeId"),
                    "lemma": item.get("lemma"),
                    "pos": item.get("pos"),
                    "zipf": item.get("zipf"),
                    "definition": item.get("definition"),
                    "tags": item.get("tags", []),
                    "roots": item.get("roots", []),
                }
                for item in chosen
            ]

    report.totalLemmas = total_count
    report.uniqueLexemes = len(seen_ids)
    report.coverage = coverage

    if declared_total is not None and declared_total != total_count:
        errors.append(
            f"manifest.json totalLemmas mismatch (manifest={declared_total}, actual={total_count})"
        )

    if total_count < min_lemmas:
        errors.append(
            f"INV-8 / OKR-4 floor failed: totalLemmas={total_count:,} < required minimum {min_lemmas:,}"
        )
    elif total_count < target_lemmas:
        warnings.append(
            f"OKR-4 progress: {total_count:,} meets {min_lemmas:,} floor "
            f"({target_lemmas - total_count:,} below {target_lemmas:,} target)"
        )
    elif total_count < stretch_lemmas:
        warnings.append(
            f"OKR-4 progress: {total_count:,} meets {target_lemmas:,} target "
            f"({stretch_lemmas - total_count:,} below {stretch_lemmas:,} stretch)"
        )

    # Validate placement-probes.json references (E02-REQ-11, E02-REQ-14).
    probes_rel = str(manifest.get("placementProbesPath") or "placement-probes.json")
    probes_file = _resolve_safe_child(root, probes_rel)
    if probes_file is None:
        errors.append(f"placementProbesPath escapes lexicon directory: {probes_rel!r}")
    elif not probes_file.is_file():
        errors.append(f"Missing placement probes file: {probes_rel}")
    else:
        try:
            probes_data = json.loads(probes_file.read_text(encoding="utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            errors.append(f"{probes_rel} is not valid UTF-8 JSON: {exc}")
            probes_data = None

        if isinstance(probes_data, dict):
            probes = probes_data.get("probes")
            if not isinstance(probes, list) or not probes:
                errors.append(f"{probes_rel} must contain a non-empty 'probes' list")
            else:
                probe_ids: set[str] = set()
                probes_by_tier: dict[int, int] = {t: 0 for t in seen_tiers}
                for p_idx, probe in enumerate(probes):
                    if not isinstance(probe, dict):
                        errors.append(f"{probes_rel}[{p_idx}]: probe must be a JSON object")
                        continue
                    pid = probe.get("lexemeId")
                    if not _is_non_empty_str(pid):
                        errors.append(f"{probes_rel}[{p_idx}]: missing non-empty lexemeId")
                        continue
                    pid_str = str(pid)
                    if pid_str in probe_ids:
                        errors.append(f"{probes_rel}: duplicate probe lexemeId {pid_str!r}")
                    probe_ids.add(pid_str)

                    if pid_str not in seen_ids:
                        errors.append(
                            f"{probes_rel}[{p_idx}]: unknown probe lexemeId {pid_str!r} not found in any shard"
                        )
                        continue

                    actual_tier = id_to_tier[pid_str]
                    actual_url = id_to_url[pid_str]
                    probes_by_tier[actual_tier] = probes_by_tier.get(actual_tier, 0) + 1

                    if "tier" in probe and probe["tier"] != actual_tier:
                        errors.append(
                            f"{probes_rel}[{p_idx}] ({pid_str}): tier mismatch "
                            f"(probe={probe['tier']!r}, shard={actual_tier})"
                        )
                    if "shardUrl" in probe and probe["shardUrl"] != actual_url:
                        errors.append(
                            f"{probes_rel}[{p_idx}] ({pid_str}): shardUrl mismatch "
                            f"(probe={probe['shardUrl']!r}, shard={actual_url!r})"
                        )

                report.probeCount = len(probes)
                report.probesByTier = probes_by_tier
                missing_tiers = [t for t in sorted(seen_tiers) if probes_by_tier.get(t, 0) == 0]
                if missing_tiers:
                    errors.append(
                        f"{probes_rel}: missing probes for tier(s) {missing_tiers}"
                    )
        elif probes_data is not None:
            errors.append(f"{probes_rel} root must be a JSON object")

    if require_attribution:
        attr_rel = str(manifest.get("attributionPath") or "ATTRIBUTION.md")
        _validate_attribution(
            root,
            attr_rel,
            wordnet_expected=bool(manifest.get("wordnetEnabled", False)),
            errors=errors,
        )

    report.ok = len(errors) == 0
    return report


def _format_summary(
    report: ValidationReport,
    *,
    min_lemmas: int,
    target_lemmas: int,
    stretch_lemmas: int,
) -> str:
    lines: list[str] = []
    status = "PASS" if report.ok else "FAIL"
    lines.append(f"[{status}] Lexicon validation ({report.lexiconVersion or 'unknown'})")
    lines.append(
        f"  Lemmas: {report.totalLemmas:,} total ({report.uniqueLexemes:,} unique) "
        f"| tiers: {report.tierCount} "
        f"| floor: {min_lemmas:,} | target: {target_lemmas:,} | stretch: {stretch_lemmas:,}"
    )
    if report.coverage:
        cov = report.coverage
        lines.append(
            "  Coverage: "
            f"examples={cov.get('withExamples', 0):,}, "
            f"domains={cov.get('withDomains', 0):,}, "
            f"registers={cov.get('withRegisters', 0):,}, "
            f"tags={cov.get('withTags', 0):,}, "
            f"roots={cov.get('withRoots', 0):,}"
        )
    lines.append(
        f"  Sizes: manifest={report.manifestGzipBytes:,} B gz "
        f"| max shard={report.maxShardGzipBytes:,} B gz "
        f"| probes={report.probeCount:,}"
    )
    for warning in report.warnings:
        lines.append(f"  WARN: {warning}")
    for error in report.errors:
        lines.append(f"  ERROR: {error}")

    if report.samples:
        lines.append("")
        lines.append("Random sample audit:")
        for tier in sorted(report.samples):
            lines.append(f"  Tier {tier:02d}:")
            for item in report.samples[tier]:
                tags = ",".join(item.get("tags") or []) or "-"
                roots = ",".join(item.get("roots") or []) or "-"
                lines.append(
                    f"    - {item['lemma']} ({item['pos']}, zipf={item['zipf']}) "
                    f"tags=[{tags}] roots=[{roots}]: {item['definition']}"
                )
    return "\n".join(lines)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="CI validator for public/lexicon/ shards, manifest, probes, and attribution."
    )
    parser.add_argument(
        "--lexicon-dir",
        default="public/lexicon",
        help="Path to published static lexicon directory (default: public/lexicon).",
    )
    parser.add_argument(
        "--min-lemmas",
        type=int,
        default=DEFAULT_MIN_LEMMAS,
        help="Minimum required unique lemmas (default: 50000 per INV-8 / OKR-4).",
    )
    parser.add_argument(
        "--target-lemmas",
        type=int,
        default=DEFAULT_TARGET_LEMMAS,
        help="OKR-4 Good target reported in output (default: 65000).",
    )
    parser.add_argument(
        "--stretch-lemmas",
        type=int,
        default=DEFAULT_STRETCH_LEMMAS,
        help="OKR-4 Stretch target reported in output (default: 75000).",
    )
    parser.add_argument(
        "--max-shard-gzip-bytes",
        type=int,
        default=DEFAULT_MAX_SHARD_GZIP_BYTES,
        help="Maximum gzipped bytes per shard (default: 450000).",
    )
    parser.add_argument(
        "--max-manifest-gzip-bytes",
        type=int,
        default=DEFAULT_MAX_MANIFEST_GZIP_BYTES,
        help="Strict upper bound on gzipped manifest.json bytes (default: 20000).",
    )
    parser.add_argument(
        "--warn-shard-size",
        action="store_true",
        help="Downgrade shard gzipped size limit violations from error to warning.",
    )
    parser.add_argument(
        "--skip-attribution",
        action="store_true",
        help="Skip ATTRIBUTION.md check (useful only for minimal unit fixtures).",
    )
    parser.add_argument(
        "--sample-per-tier",
        type=int,
        default=0,
        help="Print N deterministically sampled entries per tier for manual bloat audit.",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=DEFAULT_SAMPLE_SEED,
        help="PRNG seed for --sample-per-tier (default: 42).",
    )
    parser.add_argument(
        "--json-report",
        default=None,
        help="Optional path to write structured JSON validation report.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    report = validate_lexicon_dir(
        args.lexicon_dir,
        min_lemmas=args.min_lemmas,
        target_lemmas=args.target_lemmas,
        stretch_lemmas=args.stretch_lemmas,
        max_shard_gzip_bytes=args.max_shard_gzip_bytes,
        max_manifest_gzip_bytes=args.max_manifest_gzip_bytes,
        warn_only_shard_size=args.warn_shard_size,
        require_attribution=not args.skip_attribution,
        sample_per_tier=args.sample_per_tier,
        seed=args.seed,
    )

    if args.json_report:
        out_path = Path(args.json_report)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(
            json.dumps(report.to_dict(), ensure_ascii=False, indent=2, sort_keys=True) + "\n",
            encoding="utf-8",
        )

    print(
        _format_summary(
            report,
            min_lemmas=args.min_lemmas,
            target_lemmas=args.target_lemmas,
            stretch_lemmas=args.stretch_lemmas,
        )
    )
    return 0 if report.ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
