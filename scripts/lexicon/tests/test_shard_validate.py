"""Offline unit, 50k ceiling, negative validator & determinism tests (E02 Story 2.2)."""

from __future__ import annotations

import hashlib
import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from typing import Any

from scripts.lexicon.etl import build_lexicon
from scripts.lexicon.roots import RootMatcher
from scripts.lexicon.shard import (
    build_shards,
    compact_json_bytes,
    deterministic_gzip_bytes,
    main as shard_main,
    render_attribution_markdown,
)
from scripts.lexicon.sources import iter_kaikki_entries, load_zipf_lookup
from scripts.lexicon.validate import (
    main as validate_main,
    validate_lexicon_dir,
)

FIXTURES_DIR = Path(__file__).parent / "fixtures"
SAMPLE_KAIKKI = FIXTURES_DIR / "sample_kaikki.jsonl"
SAMPLE_ZIPF = FIXTURES_DIR / "sample_zipf.json"

_POS_CYCLE = ("noun", "verb", "adj", "adv")
_DOMAIN_CYCLE = ("science", "law", "medicine", "arts", "philosophy")
_REGISTER_CYCLE = ("formal", "literary", "colloquial")
_ROOT_CYCLE = (["lat-spec"], ["grk-bio", "grk-logy"], ["lat-bene", "lat-vol"], [])


def _make_synthetic_lexemes(count: int) -> list[dict[str, Any]]:
    """Generate ``count`` realistic unique lexemes for shard/validator tests."""
    records: list[dict[str, Any]] = []
    for idx in range(count):
        pos = _POS_CYCLE[idx % len(_POS_CYCLE)]
        lemma = f"lex{idx:05d}"
        zipf = round(7.0 - (idx / max(count, 1)) * 5.0, 4)
        domain = _DOMAIN_CYCLE[idx % len(_DOMAIN_CYCLE)]
        register = _REGISTER_CYCLE[idx % len(_REGISTER_CYCLE)]
        roots = _ROOT_CYCLE[idx % len(_ROOT_CYCLE)]
        records.append(
            {
                "lexemeId": f"{lemma}__{pos}",
                "lemma": lemma,
                "normalizedLemma": lemma,
                "pos": pos,
                "zipf": zipf,
                "rank": idx + 1,
                "definition": (
                    f"Concise dictionary sense number {idx} describing a distinct {pos} concept."
                ),
                "definitions": [
                    f"Concise dictionary sense number {idx} describing a distinct {pos} concept."
                ],
                "examples": [f"The scholar used {lemma} accurately in context."]
                if idx % 2 == 0
                else [],
                "domains": [domain] if idx % 3 == 0 else [],
                "registers": [register] if idx % 4 == 0 else [],
                "tags": sorted(
                    ([domain] if idx % 3 == 0 else [])
                    + ([register] if idx % 4 == 0 else [])
                ),
                "roots": list(roots),
                "etymologyText": "From Latin exemplar etymology text that should be omitted in shards.",
                "ipa": f"/lɛks{idx}/" if idx % 5 == 0 else None,
                "wordnetSynsets": [f"{lemma}.{pos[0]}.01"] if idx % 10 == 0 else [],
            }
        )
    return records


def _build_temp_valid_corpus(tmp_dir: Path, count: int = 120, shard_size: int = 30) -> Path:
    out_dir = tmp_dir / "lexicon"
    lexemes = _make_synthetic_lexemes(count)
    build_shards(
        lexemes,
        out_dir,
        shard_size=shard_size,
        probes_per_tier=5,
        wordnet_enabled=False,
    )
    return out_dir


def _rewrite_shard_with_manifest_update(lexicon_dir: Path, tier: int, entries: list[dict[str, Any]]) -> None:
    manifest_path = lexicon_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    shard_meta = next(s for s in manifest["shards"] if s["tier"] == tier)
    shard_path = lexicon_dir / shard_meta["url"]

    raw = compact_json_bytes(entries)
    shard_path.write_bytes(raw)
    shard_meta["sha256"] = hashlib.sha256(raw).hexdigest()
    shard_meta["wordCount"] = len(entries)
    shard_meta["bytes"] = len(raw)
    shard_meta["gzipBytes"] = len(deterministic_gzip_bytes(raw))
    manifest["totalLemmas"] = sum(s["wordCount"] for s in manifest["shards"])
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


class TestShardAndValidate(unittest.TestCase):
    def test_full_50000_lexeme_positive_path_and_budgets(self) -> None:
        lexemes = _make_synthetic_lexemes(50_000)
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "lexicon"
            summary = build_shards(lexemes, out_dir, shard_size=5_000, wordnet_enabled=False)

            self.assertEqual(summary.totalLemmas, 50_000)
            self.assertEqual(summary.tierCount, 10)
            # Auto-scaled probes across 10 tiers -> 30 per tier = 300 probes.
            self.assertEqual(summary.probeCount, 300)
            self.assertLess(summary.manifestGzipBytes, 20_000)
            self.assertLessEqual(summary.maxShardGzipBytes, 450_000)

            # Verify shard files are numbered tier-01.json .. tier-10.json and compact.
            shard_files = sorted(p.name for p in (out_dir / "shards").glob("*.json"))
            self.assertEqual(
                shard_files,
                [f"tier-{i:02d}.json" for i in range(1, 11)],
            )

            # Verify build-time-only verbose fields are omitted from published shards.
            tier1 = json.loads((out_dir / "shards" / "tier-01.json").read_text(encoding="utf-8"))
            self.assertEqual(len(tier1), 5_000)
            self.assertNotIn("etymologyText", tier1[0])
            self.assertNotIn("wordnetSynsets", tier1[0])

            # Run standalone validator CLI with default 50,000 floor!
            buf = io.StringIO()
            with redirect_stdout(buf):
                exit_code = validate_main(["--lexicon-dir", str(out_dir)])
            output = buf.getvalue()
            self.assertEqual(exit_code, 0, msg=output)
            self.assertIn("[PASS]", output)
            self.assertIn("50,000 total", output)
            self.assertIn("target: 65,000", output)
            self.assertIn("stretch: 75,000", output)
            self.assertIn("probes=300", output)

    def test_negative_49999_lemmas_fails_default_floor(self) -> None:
        lexemes = _make_synthetic_lexemes(49_999)
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "lexicon"
            build_shards(lexemes, out_dir, shard_size=5_000, wordnet_enabled=False)

            buf = io.StringIO()
            with redirect_stdout(buf):
                exit_code = validate_main(["--lexicon-dir", str(out_dir)])
            output = buf.getvalue()
            self.assertNotEqual(exit_code, 0)
            self.assertIn("INV-8 / OKR-4 floor failed", output)
            self.assertIn("49,999", output)

    def test_negative_blank_definition_fails_inv7(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = _build_temp_valid_corpus(Path(tmp))
            shard_path = out_dir / "shards" / "tier-01.json"
            entries = json.loads(shard_path.read_text(encoding="utf-8"))
            entries[2]["definition"] = "   "
            _rewrite_shard_with_manifest_update(out_dir, 1, entries)

            report = validate_lexicon_dir(out_dir, min_lemmas=100)
            self.assertFalse(report.ok)
            self.assertTrue(any("definition" in err for err in report.errors), report.errors)

    def test_negative_missing_headword_and_pos_fail_inv7(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = _build_temp_valid_corpus(Path(tmp))
            shard_path = out_dir / "shards" / "tier-01.json"
            entries = json.loads(shard_path.read_text(encoding="utf-8"))
            entries[0]["lemma"] = ""
            entries[1]["pos"] = ""
            _rewrite_shard_with_manifest_update(out_dir, 1, entries)

            report = validate_lexicon_dir(out_dir, min_lemmas=100)
            self.assertFalse(report.ok)
            self.assertTrue(any("lemma" in err for err in report.errors), report.errors)
            self.assertTrue(any("pos" in err for err in report.errors), report.errors)

    def test_negative_duplicate_lexeme_id_fails(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = _build_temp_valid_corpus(Path(tmp))
            tier1 = json.loads((out_dir / "shards" / "tier-01.json").read_text(encoding="utf-8"))
            tier2 = json.loads((out_dir / "shards" / "tier-02.json").read_text(encoding="utf-8"))
            tier2[0]["lexemeId"] = tier1[0]["lexemeId"]
            _rewrite_shard_with_manifest_update(out_dir, 2, tier2)

            report = validate_lexicon_dir(out_dir, min_lemmas=100)
            self.assertFalse(report.ok)
            self.assertTrue(
                any("Duplicate lexemeId" in err for err in report.errors),
                report.errors,
            )

    def test_negative_bad_sha256_hash_fails(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = _build_temp_valid_corpus(Path(tmp))
            manifest_path = out_dir / "manifest.json"
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            manifest["shards"][0]["sha256"] = "0" * 64
            manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

            report = validate_lexicon_dir(out_dir, min_lemmas=100)
            self.assertFalse(report.ok)
            self.assertTrue(any("SHA-256 mismatch" in err for err in report.errors), report.errors)

    def test_negative_word_count_mismatch_fails(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = _build_temp_valid_corpus(Path(tmp))
            manifest_path = out_dir / "manifest.json"
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            manifest["shards"][0]["wordCount"] += 1
            manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

            report = validate_lexicon_dir(out_dir, min_lemmas=100)
            self.assertFalse(report.ok)
            self.assertTrue(any("wordCount mismatch" in err for err in report.errors), report.errors)

    def test_negative_unknown_probe_lexeme_id_fails(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = _build_temp_valid_corpus(Path(tmp))
            probes_path = out_dir / "placement-probes.json"
            probes = json.loads(probes_path.read_text(encoding="utf-8"))
            probes["probes"][0]["lexemeId"] = "does_not_exist__noun"
            probes_path.write_text(json.dumps(probes, indent=2) + "\n", encoding="utf-8")

            report = validate_lexicon_dir(out_dir, min_lemmas=100)
            self.assertFalse(report.ok)
            self.assertTrue(
                any("unknown probe lexemeId" in err for err in report.errors),
                report.errors,
            )

    def test_negative_oversized_manifest_gzip_fails(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = _build_temp_valid_corpus(Path(tmp))
            manifest_path = out_dir / "manifest.json"
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            # Add incompressible pseudo-random hex padding to push gzipped size >= 20 KB.
            blocks = [hashlib.sha256(f"pad-{i}".encode("utf-8")).hexdigest() for i in range(600)]
            manifest["padding"] = "".join(blocks)
            raw_manifest = json.dumps(manifest).encode("utf-8")
            self.assertGreaterEqual(len(deterministic_gzip_bytes(raw_manifest)), 20_000)
            manifest_path.write_bytes(raw_manifest)

            report = validate_lexicon_dir(out_dir, min_lemmas=100)
            self.assertFalse(report.ok)
            self.assertTrue(
                any("manifest.json gzipped size" in err for err in report.errors),
                report.errors,
            )

    def test_negative_oversized_shard_size_fails_and_warn_flag_passes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = _build_temp_valid_corpus(Path(tmp))
            strict_report = validate_lexicon_dir(
                out_dir,
                min_lemmas=100,
                max_shard_gzip_bytes=100,
            )
            self.assertFalse(strict_report.ok)
            self.assertTrue(
                any("exceeds budget" in err for err in strict_report.errors),
                strict_report.errors,
            )

            warn_report = validate_lexicon_dir(
                out_dir,
                min_lemmas=100,
                max_shard_gzip_bytes=100,
                warn_only_shard_size=True,
            )
            self.assertTrue(warn_report.ok, warn_report.errors)
            self.assertTrue(any("exceeds budget" in w for w in warn_report.warnings))

    def test_deterministic_sample_per_tier_audit(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = _build_temp_valid_corpus(Path(tmp))
            buf1, buf2 = io.StringIO(), io.StringIO()
            with redirect_stdout(buf1):
                rc1 = validate_main(
                    ["--lexicon-dir", str(out_dir), "--min-lemmas", "100", "--sample-per-tier", "3", "--seed", "7"]
                )
            with redirect_stdout(buf2):
                rc2 = validate_main(
                    ["--lexicon-dir", str(out_dir), "--min-lemmas", "100", "--sample-per-tier", "3", "--seed", "7"]
                )
            self.assertEqual(rc1, 0)
            self.assertEqual(rc2, 0)
            self.assertEqual(buf1.getvalue(), buf2.getvalue())
            self.assertIn("Random sample audit:", buf1.getvalue())
            self.assertIn("Tier 01:", buf1.getvalue())
            self.assertIn("tags=[", buf1.getvalue())
            self.assertIn("roots=[", buf1.getvalue())
            self.assertIn("zipf=", buf1.getvalue())

    def test_append_only_previous_manifest_preserves_existing_tiers(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            v1_lexemes = _make_synthetic_lexemes(40)
            v1_dir = base / "v1"
            build_shards(v1_lexemes, v1_dir, shard_size=20, probes_per_tier=2)

            v1_tier1_ids = [
                r["lexemeId"]
                for r in json.loads((v1_dir / "shards" / "tier-01.json").read_text(encoding="utf-8"))
            ]
            v1_tier2_ids = [
                r["lexemeId"]
                for r in json.loads((v1_dir / "shards" / "tier-02.json").read_text(encoding="utf-8"))
            ]

            # Add 15 brand-new ultra-high-Zipf lexemes; existing IDs must stay in tiers 1 & 2!
            new_entries = _make_synthetic_lexemes(15)
            for idx, entry in enumerate(new_entries):
                entry["lexemeId"] = f"added{idx:03d}__noun"
                entry["lemma"] = f"added{idx:03d}"
                entry["normalizedLemma"] = f"added{idx:03d}"
                entry["pos"] = "noun"
                entry["zipf"] = 8.5 - idx * 0.01
                entry["rank"] = 1

            v2_dir = base / "v2"
            build_shards(
                v1_lexemes + new_entries,
                v2_dir,
                shard_size=20,
                probes_per_tier=2,
                previous_manifest=v1_dir / "manifest.json",
            )

            v2_tier1_ids = [
                r["lexemeId"]
                for r in json.loads((v2_dir / "shards" / "tier-01.json").read_text(encoding="utf-8"))
            ]
            v2_tier2_ids = [
                r["lexemeId"]
                for r in json.loads((v2_dir / "shards" / "tier-02.json").read_text(encoding="utf-8"))
            ]
            v2_tier3_ids = [
                r["lexemeId"]
                for r in json.loads((v2_dir / "shards" / "tier-03.json").read_text(encoding="utf-8"))
            ]
            self.assertEqual(v2_tier1_ids, v1_tier1_ids)
            self.assertEqual(v2_tier2_ids, v1_tier2_ids)
            self.assertEqual(len(v2_tier3_ids), 15)
            self.assertTrue(validate_lexicon_dir(v2_dir, min_lemmas=55).ok)

    def test_attribution_matches_checked_in_file_and_wordnet_flag(self) -> None:
        checked_in = Path(__file__).resolve().parents[3] / "public" / "lexicon" / "ATTRIBUTION.md"
        self.assertTrue(checked_in.is_file(), f"Missing {checked_in}")
        manifest_path = checked_in.parent / "manifest.json"
        lex_ver = (
            json.loads(manifest_path.read_text(encoding="utf-8"))["lexiconVersion"]
            if manifest_path.is_file()
            else None
        )
        content = checked_in.read_text(encoding="utf-8")
        self.assertEqual(
            content,
            render_attribution_markdown(wordnet_enabled=False, lexicon_version=lex_ver),
        )
        self.assertIn("CC BY-SA 4.0", content)
        self.assertIn("Kaikki", content)
        self.assertIn("wordfreq", content)
        self.assertNotIn("Princeton WordNet", content)

        wn_content = render_attribution_markdown(wordnet_enabled=True, lexicon_version="1.0.0+test")
        self.assertIn("Princeton WordNet", wn_content)
        self.assertIn("WordNet 3.0 License", wn_content)
        self.assertIn("1.0.0+test", wn_content)

        # Missing WordNet notice when manifest claims wordnetEnabled=true fails validation.
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = _build_temp_valid_corpus(Path(tmp))
            manifest_path = out_dir / "manifest.json"
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            manifest["wordnetEnabled"] = True
            manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
            report = validate_lexicon_dir(out_dir, min_lemmas=100)
            self.assertFalse(report.ok)
            self.assertTrue(any("WordNet" in err for err in report.errors), report.errors)

    def test_end_to_end_etl_fixture_to_shards_and_validate_cli(self) -> None:
        matcher = RootMatcher.from_file()
        zipf_lookup, _ = load_zipf_lookup(SAMPLE_ZIPF)
        records, _ = build_lexicon(
            iter_kaikki_entries(SAMPLE_KAIKKI),
            zipf_lookup=zipf_lookup,
            root_matcher=matcher,
        )
        with tempfile.TemporaryDirectory() as tmp:
            lexemes_path = Path(tmp) / "lexemes.json"
            lexemes_path.write_text(
                json.dumps([r.to_dict() for r in records], ensure_ascii=False),
                encoding="utf-8",
            )
            out1 = Path(tmp) / "pub1"
            out2 = Path(tmp) / "pub2"

            buf = io.StringIO()
            with redirect_stdout(buf):
                self.assertEqual(
                    shard_main(["--input", str(lexemes_path), "--out-dir", str(out1), "--shard-size", "4", "--probes-per-tier", "2"]),
                    0,
                )
                self.assertEqual(
                    shard_main(["--input", str(lexemes_path), "--out-dir", str(out2), "--shard-size", "4", "--probes-per-tier", "2"]),
                    0,
                )

            # Byte-identical deterministic build output across repeated runs.
            for rel in ("manifest.json", "placement-probes.json", "ATTRIBUTION.md"):
                self.assertEqual((out1 / rel).read_bytes(), (out2 / rel).read_bytes())

            report = validate_lexicon_dir(out1, min_lemmas=len(records))
            self.assertTrue(report.ok, report.errors)


if __name__ == "__main__":
    unittest.main()
