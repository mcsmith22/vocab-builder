"""Offline unit & determinism tests covering E02-REQ-01 through E02-REQ-08."""

from __future__ import annotations

import gzip
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from scripts.lexicon.etl import build_lexicon, main
from scripts.lexicon.models import ALL_EXCLUSION_REASONS
from scripts.lexicon.normalize import (
    is_stub_or_circular_definition,
    make_lexeme_id,
    normalize_entry,
    normalize_lemma,
)
from scripts.lexicon.roots import RootMatcher, load_taxonomy
from scripts.lexicon.sources import iter_kaikki_entries, load_zipf_lookup

FIXTURES_DIR = Path(__file__).parent / "fixtures"
SAMPLE_KAIKKI = FIXTURES_DIR / "sample_kaikki.jsonl"
SAMPLE_ZIPF = FIXTURES_DIR / "sample_zipf.json"


class TestLexiconETL(unittest.TestCase):
    def setUp(self) -> None:
        self.matcher = RootMatcher.from_file()
        self.zipf_lookup, self.freq_source = load_zipf_lookup(SAMPLE_ZIPF)

    def _run_fixture(self):
        return build_lexicon(
            iter_kaikki_entries(SAMPLE_KAIKKI),
            zipf_lookup=self.zipf_lookup,
            root_matcher=self.matcher,
            source_meta={"frequencySource": self.freq_source},
        )

    def test_req01_offline_zipf_ranking_no_network(self) -> None:
        # Fail if anything tries to open outbound sockets/HTTP during ETL.
        with mock.patch("urllib.request.urlopen", side_effect=AssertionError("network call!")):
            records, report = self._run_fixture()

        self.assertGreater(len(records), 0)
        zipf_scores = [r.zipf for r in records]
        self.assertEqual(zipf_scores, sorted(zipf_scores, reverse=True))
        ranks = [r.rank for r in records]
        self.assertEqual(ranks, list(range(1, len(records) + 1)))
        self.assertEqual(records[0].lexemeId, "running__adj")
        self.assertEqual(report.totalEmitted, len(records))

    def test_req01_gzip_input_supported(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            gz_path = Path(tmp) / "sample.jsonl.gz"
            gz_path.write_bytes(gzip.compress(SAMPLE_KAIKKI.read_bytes()))
            records_gz, _ = build_lexicon(
                iter_kaikki_entries(gz_path),
                zipf_lookup=self.zipf_lookup,
                root_matcher=self.matcher,
            )
        records_plain, _ = self._run_fixture()
        self.assertEqual([r.to_dict() for r in records_gz], [r.to_dict() for r in records_plain])

    def test_req02_canonical_ids_and_deduplication(self) -> None:
        self.assertEqual(normalize_lemma("  Well\u2013Being  "), "well-being")
        self.assertEqual(normalize_lemma("caf\u00e9"), "cafe")
        self.assertEqual(make_lexeme_id("perspicacious", "adj"), "perspicacious__adj")

        records, report = self._run_fixture()
        ids = [r.lexemeId for r in records]
        self.assertEqual(len(ids), len(set(ids)), "Duplicate lexemeId found!")

        by_id = {r.lexemeId: r for r in records}
        # Mixed-case whitespace variant + alias POS "adjective" merged cleanly.
        self.assertIn("ephemeral__adj", by_id)
        eph = by_id["ephemeral__adj"]
        self.assertEqual(len(eph.definitions), 2)
        self.assertEqual(len(eph.examples), 2)
        self.assertIn("philosophy", eph.domains)
        self.assertIn("literary", eph.registers)

        # Diacritic variant `café` and `cafe` collapse to a single canonical ID.
        self.assertIn("cafe__noun", by_id)
        # 2 duplicate collisions in fixture: Ephemeral/adjective + cafe/café
        self.assertEqual(report.exclusions["duplicate"], 2)

    def test_req03_bloat_and_inflection_filtering(self) -> None:
        records, _ = self._run_fixture()
        ids = {r.lexemeId for r in records}
        lemmas = {r.lemma for r in records}

        for excluded in ("London", "Shakespeare", "NASA", "e.g.", "etc.", "!!!", "404", "dogs", "walked"):
            self.assertNotIn(excluded, lemmas)

        # Pure inflection verb entry for "running" excluded, genuine adj sense kept.
        self.assertNotIn("running__verb", ids)
        self.assertIn("running__adj", ids)
        self.assertEqual(
            next(r for r in records if r.lexemeId == "running__adj").definition,
            "Continuous or ongoing over a period of time.",
        )

        # Unsupported language filtered out.
        self.assertNotIn("bonjour__intj", ids)

    def test_req04_incomplete_stub_and_circular_entries_excluded(self) -> None:
        records, _ = self._run_fixture()
        lemmas = {r.lemma for r in records}

        for bad in ("", "headless", "blankdef", "stubword", "florp", "circularx", "seeother"):
            self.assertNotIn(bad, lemmas)

        # Verify unit behavior on stub/circular helper directly.
        self.assertTrue(is_stub_or_circular_definition("TBD", "foo"))
        self.assertTrue(is_stub_or_circular_definition("See bar.", "foo"))
        self.assertTrue(is_stub_or_circular_definition("A foo.", "foo"))
        self.assertTrue(is_stub_or_circular_definition("Pertaining to foo.", "foo"))
        self.assertTrue(is_stub_or_circular_definition("...", "foo"))
        self.assertFalse(
            is_stub_or_circular_definition(
                "Having a ready insight into and understanding of things.",
                "perspicacious",
            )
        )

        # Verify missing headword / POS / definition direct results.
        self.assertEqual(normalize_entry({"pos": "noun", "senses": [{"glosses": ["A thing."]}]})[1], "missing_headword")
        self.assertEqual(normalize_entry({"word": "alpha", "senses": [{"glosses": ["First letter."]}]})[1], "missing_pos")
        self.assertEqual(normalize_entry({"word": "alpha", "pos": "noun", "senses": []})[1], "missing_definition")

    def test_req05_exclusion_audit_report_counts(self) -> None:
        _, report = self._run_fixture()

        for reason in ALL_EXCLUSION_REASONS:
            self.assertIn(reason, report.exclusions)
            self.assertIsInstance(report.exclusions[reason], int)

        self.assertEqual(report.exclusions["proper_noun"], 2)       # London, Shakespeare
        self.assertEqual(report.exclusions["abbreviation"], 3)      # NASA, e.g., etc.
        self.assertEqual(report.exclusions["symbol"], 2)            # !!!, 404
        self.assertEqual(report.exclusions["inflection"], 3)        # running(v), dogs, walked
        self.assertEqual(report.exclusions["missing_headword"], 1)  # ""
        self.assertEqual(report.exclusions["missing_pos"], 1)       # headless
        self.assertEqual(report.exclusions["missing_definition"], 1)  # blankdef
        self.assertEqual(report.exclusions["stub_definition"], 4)   # stubword, florp, circularx, seeother
        self.assertEqual(report.exclusions["unsupported_lang"], 1)  # bonjour
        self.assertEqual(report.exclusions["duplicate"], 2)         # Ephemeral, cafe
        self.assertEqual(
            report.totalEmitted + report.totalExcluded,
            report.totalInputRecords,
        )

    def test_req06_rich_metadata_preserved(self) -> None:
        records, report = self._run_fixture()
        by_id = {r.lexemeId: r for r in records}

        persp = by_id["perspicacious__adj"]
        self.assertEqual(
            persp.examples,
            ["A perspicacious observer quickly spotted the hidden flaw."],
        )
        self.assertEqual(persp.registers, ["formal", "literary"])
        self.assertEqual(persp.domains, ["psychology"])
        self.assertEqual(persp.tags, ["formal", "literary", "psychology"])
        self.assertEqual(persp.ipa, "/ˌpɜːspɪˈkeɪʃəs/")

        sooth = by_id["sooth__noun"]
        self.assertEqual(sooth.registers, ["archaic", "literary"])
        self.assertGreater(report.coverage["withExamples"], 0)
        self.assertGreater(report.coverage["withRegisters"], 0)
        self.assertGreater(report.coverage["withDomains"], 0)

    def test_req07_curated_root_taxonomy_and_matching(self) -> None:
        taxonomy = load_taxonomy()
        # Curated static taxonomy targets ~250 Greek/Latin roots, prefixes, suffixes.
        self.assertGreaterEqual(len(taxonomy), 240)
        self.assertLessEqual(len(taxonomy), 350)

        records, _ = self._run_fixture()
        by_id = {r.lexemeId: r for r in records}

        self.assertEqual(by_id["perspicacious__adj"].roots, ["lat-per", "lat-spec"])
        self.assertEqual(by_id["biology__noun"].roots, ["grk-bio", "grk-logy"])
        # Note: cognate template `cog` with Greek λόγος MUST be ignored!
        self.assertEqual(by_id["benevolent__adj"].roots, ["lat-bene", "lat-vol"])
        # Fallback text match inside Latin/Greek clause + explicit hyphenated affixes.
        self.assertEqual(
            by_id["telegraph__noun"].roots,
            ["grk-graph", "grk-graphy", "grk-tele"],
        )

    def test_req08_unmatched_etymology_emits_empty_roots(self) -> None:
        records, _ = self._run_fixture()
        by_id = {r.lexemeId: r for r in records}

        # Non-classical (Old English) etymology -> [].
        self.assertEqual(by_id["sooth__noun"].roots, [])
        # Absent etymology -> [].
        self.assertEqual(by_id["running__adj"].roots, [])
        # Uncertain non-matching etymology -> [].
        self.assertEqual(by_id["peruse__verb"].roots, [])
        # Direct call with empty/None inputs.
        self.assertEqual(self.matcher.match(None, None), [])
        self.assertEqual(self.matcher.match("", []), [])
        self.assertEqual(self.matcher.match("Derived from an unknown local word."), [])

    def test_determinism_byte_identical_cli_runs(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out1 = Path(tmp) / "run1" / "lexemes.json"
            rep1 = Path(tmp) / "run1" / "report.json"
            out2 = Path(tmp) / "run2" / "lexemes.json"
            rep2 = Path(tmp) / "run2" / "report.json"

            args1 = [
                "--kaikki", str(SAMPLE_KAIKKI),
                "--zipf-file", str(SAMPLE_ZIPF),
                "--out", str(out1),
                "--report-out", str(rep1),
            ]
            args2 = [
                "--kaikki", str(SAMPLE_KAIKKI),
                "--zipf-file", str(SAMPLE_ZIPF),
                "--out", str(out2),
                "--report-out", str(rep2),
            ]
            self.assertEqual(main(args1), 0)
            self.assertEqual(main(args2), 0)

            self.assertEqual(out1.read_bytes(), out2.read_bytes())
            self.assertEqual(rep1.read_bytes(), rep2.read_bytes())

            # Verify valid JSON and zero duplicate lexemeId values on disk.
            parsed = json.loads(out1.read_text(encoding="utf-8"))
            ids = [row["lexemeId"] for row in parsed]
            self.assertEqual(len(ids), len(set(ids)))

    def test_min_zipf_and_wordnet_strict_hooks(self) -> None:
        def fake_wordnet(lemma: str, pos: str) -> list[str]:
            return [f"{lemma}.{pos}.01"] if lemma == "perspicacious" else []

        records, report = build_lexicon(
            iter_kaikki_entries(SAMPLE_KAIKKI),
            zipf_lookup=self.zipf_lookup,
            root_matcher=self.matcher,
            wordnet_lookup=fake_wordnet,
            wordnet_strict=True,
            min_zipf=2.5,
        )
        self.assertEqual([r.lexemeId for r in records], ["perspicacious__adj"])
        self.assertEqual(records[0].wordnetSynsets, ["perspicacious.adj.01"])
        self.assertGreater(report.exclusions["wordnet_unverified"], 0)

    def test_capitalized_proper_noun_not_admitted_by_other_pos(self) -> None:
        entries = [
            {"word": "march", "pos": "verb", "senses": [{"glosses": ["To walk with regular measured steps."]}]},
            {"word": "March", "pos": "noun", "senses": [{"glosses": ["The third month of the Gregorian calendar."]}]},
        ]
        records, report = build_lexicon(
            entries,
            zipf_lookup=lambda w: 4.5,
            root_matcher=self.matcher,
        )
        self.assertEqual([r.lexemeId for r in records], ["march__verb"])
        self.assertEqual(report.exclusions["proper_noun"], 1)


if __name__ == "__main__":
    unittest.main()
