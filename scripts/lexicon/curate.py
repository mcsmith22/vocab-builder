"""Curated common-to-rare English vocabulary builder (one primary sense per word).

Fixes four real-world ranking bugs discovered when scoring raw Kaikki entries with
spelling-level ``wordfreq`` frequencies:
1. Duplicate POS homonyms sharing one spelling's Zipf score (e.g. ``event__verb``
   "to evaporate" next to ``event__noun``, ``or__prep`` "Before; ere" next to ``or__conj``).
2. Cross-sense tag pollution where one obsolete sense marks the whole common word obsolete.
3. Proper-name frequency collisions (e.g. ``diego``, ``ruth``, ``josh`` inheriting proper-noun
   Zipf scores from ``wordfreq``).
4. Variant/British spelling redirects (e.g. "British standard spelling of behavior").

Usage:
    python3 -m scripts.lexicon.curate \\
      --kaikki /tmp/kaikki-english.jsonl.gz \\
      --out /tmp/vb-lex-build/curated-lexemes.json \\
      --report-out /tmp/vb-lex-build/curated-report.json \\
      --min-zipf 1.5
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any

from .models import SCHEMA_VERSION
from .normalize import (
    DOMAIN_TAGS,
    REGISTER_TAGS,
    clean_display_text,
    is_stub_or_circular_definition,
    make_lexeme_id,
    normalize_lemma,
    normalize_pos,
    _extract_examples,
    _extract_ipa,
    _extract_tags,
    _extract_topics,
    _is_abbreviation_token,
    _is_explicit_proper_noun,
    _is_form_of_sense,
    _sense_glosses,
)
from .roots import RootMatcher
from .sources import iter_kaikki_entries, load_zipf_lookup, sha256_file

_SINGLE_ALPHA_RE = re.compile(r"^[a-z]{2,}$")

_VARIANT_REDIRECT_RE = re.compile(
    r"^(?:"
    r"(?:non[- ]oxford\s+)?(?:british|uk|us|u\.s\.|american|australian|canadian|"
    r"new\s+zealand|irish|scottish|indian|south\s+african|commonwealth|"
    r"north\s+american|english|standard|preferred|alternative|alternate|"
    r"archaic|obsolete|dated|older|former|early|modern|regional|dialectal|"
    r"colloquial|informal|rare|uncommon|nonstandard|eye[- ]dialect|misspelled|"
    r"superseded|variant|shortened|clipped|contracted|simplified)\s+"
    r")*"
    r"(?:standard\s+)?"
    r"(?:spelling|form|variant|contraction|abbreviation|shortening|clipping|"
    r"misspelling|rendering|transcription|capitalization)\s+of\b",
    re.IGNORECASE,
)

# Tags indicating a sense is NOT modern standard everyday/literary/academic English.
_NON_MODERN_TAGS = frozenset(
    {
        "obsolete",
        "archaic",
        "dated",
        "dialectal",
        "nonstandard",
        "rare",
        "uncommon",
        "eye-dialect",
        "misspelling",
        "proscribed",
    }
)
_HARD_OBSOLETE_TAGS = frozenset({"obsolete", "archaic", "dialectal", "nonstandard"})
_SLANG_VULGAR_TAGS = frozenset({"slang", "vulgar", "offensive", "derogatory", "pejorative"})
_NOISY_PRIMARY_DOMAIN_MARKERS = frozenset({"heraldry", "bdsm", "pornography"})
_PROPER_SENSE_TAGS = frozenset({"proper", "proper-noun", "proper_noun"})
_ABBREV_SENSE_TAGS = frozenset({"abbreviation", "acronym", "initialism", "contraction"})

_POS_PRIORITY: dict[str, int] = {
    "noun": 0,
    "verb": 1,
    "adj": 2,
    "adv": 3,
    "conj": 4,
    "prep": 5,
    "pron": 6,
    "det": 7,
    "num": 8,
    "part": 9,
    "interj": 10,
    "other": 11,
}


def _is_variant_redirect(gloss: str) -> bool:
    return bool(_VARIANT_REDIRECT_RE.match(gloss))


def _is_synonym_pointer(gloss: str) -> bool:
    return gloss.lower().startswith("synonym of ")


def _score_sense(sense_tags: set[str], gloss: str, examples: list[str], topics: list[str]) -> tuple[int, int, int, int, int]:
    """Higher tuple = better primary sense for a learner."""
    not_hard_obsolete = 0 if (sense_tags & _HARD_OBSOLETE_TAGS) else 1
    not_non_modern = 0 if (sense_tags & _NON_MODERN_TAGS) else 1
    not_noisy_domain = 0 if (set(topics) & _NOISY_PRIMARY_DOMAIN_MARKERS) else 1
    not_synonym_only = 0 if _is_synonym_pointer(gloss) else 1
    has_example = 1 if examples else 0
    return (not_hard_obsolete, not_non_modern, not_noisy_domain, not_synonym_only, has_example)


def _extract_candidate(
    entry: dict[str, Any],
    root_matcher: RootMatcher,
) -> tuple[dict[str, Any] | None, str | None]:
    raw_word = entry.get("word")
    if not isinstance(raw_word, str) or not raw_word.strip():
        return None, "missing_headword"

    lemma = clean_display_text(raw_word)
    if not _SINGLE_ALPHA_RE.match(lemma):
        return None, "not_single_alpha"

    raw_pos = str(entry.get("pos") or "").strip().lower()
    entry_tags_list = _extract_tags(entry)
    entry_tags = set(entry_tags_list)
    entry_topics = _extract_topics(entry)

    if _is_abbreviation_token(lemma, raw_pos, entry_tags):
        return None, "abbreviation"

    if _is_explicit_proper_noun(raw_pos, entry_tags, entry):
        return None, "proper_noun"

    mapped_pos = normalize_pos(raw_pos)
    if mapped_pos is None:
        return None, "unsupported_pos"

    raw_senses = entry.get("senses")
    if not isinstance(raw_senses, list) or not raw_senses:
        return None, "missing_definition"

    sense_records: list[dict[str, Any]] = []
    saw_redirect = False
    saw_form_of = False
    saw_stub = False

    for sense in raw_senses:
        if not isinstance(sense, dict):
            continue
        sense_tags_list = _extract_tags(sense)
        sense_tags = set(sense_tags_list) | entry_tags
        sense_topics = sorted(set(_extract_topics(sense)) | set(entry_topics))
        glosses = _sense_glosses(sense)
        if not glosses:
            continue
        if sense_tags & _PROPER_SENSE_TAGS:
            continue
        if sense_tags & _ABBREV_SENSE_TAGS:
            continue
        if _is_form_of_sense(sense, glosses, sense_tags):
            saw_form_of = True
            continue

        kept_glosses: list[str] = []
        for g in glosses:
            if _is_variant_redirect(g):
                saw_redirect = True
                continue
            if is_stub_or_circular_definition(g, lemma):
                saw_stub = True
                continue
            kept_glosses.append(g)

        if not kept_glosses:
            continue

        primary_gloss = kept_glosses[0]
        examples = _extract_examples(sense)
        domains = sorted(
            set(sense_topics) | {t for t in sense_tags_list if t in DOMAIN_TAGS}
        )
        registers = sorted({t for t in sense_tags_list if t in REGISTER_TAGS})
        score = _score_sense(sense_tags, primary_gloss, examples, sense_topics)

        is_hard_obsolete = bool(sense_tags & _HARD_OBSOLETE_TAGS)
        is_modern = not bool(sense_tags & _NON_MODERN_TAGS) and not bool(
            set(sense_topics) & _NOISY_PRIMARY_DOMAIN_MARKERS
        )
        is_slang_vulgar = bool(sense_tags & _SLANG_VULGAR_TAGS)

        sense_records.append(
            {
                "gloss": primary_gloss,
                "glosses": kept_glosses,
                "examples": examples,
                "domains": domains,
                "registers": registers,
                "score": score,
                "isModern": is_modern,
                "isHardObsolete": is_hard_obsolete,
                "isSlangVulgar": is_slang_vulgar,
            }
        )

    if not sense_records:
        if saw_redirect:
            return None, "spelling_redirect"
        if saw_form_of:
            return None, "inflection"
        if saw_stub:
            return None, "stub_definition"
        return None, "missing_definition"

    # Sort best primary sense first (stable order preserves Wiktionary's primary sense ordering on ties).
    best_sense = max(sense_records, key=lambda s: s["score"])

    modern_count = sum(1 for s in sense_records if s["isModern"])
    non_obsolete_count = sum(1 for s in sense_records if not s["isHardObsolete"])
    total_count = len(sense_records)
    all_slang_vulgar = all(s["isSlangVulgar"] for s in sense_records)

    # Gather up to 2 crisp definitions and 2 examples, preferring best sense first.
    defs: list[str] = []
    examples: list[str] = []
    ordered_senses = [best_sense] + [s for s in sense_records if s is not best_sense]
    for s in ordered_senses:
        for g in s["glosses"]:
            if g not in defs:
                defs.append(g)
            if len(defs) >= 2:
                break
        if len(defs) >= 2:
            break
    for s in ordered_senses:
        for ex in s["examples"]:
            if ex not in examples:
                examples.append(ex)
            if len(examples) >= 2:
                break
        if len(examples) >= 2:
            break

    raw_etym = entry.get("etymology_text")
    etymology_text = (
        clean_display_text(raw_etym) if isinstance(raw_etym, str) and raw_etym.strip() else None
    )
    etymology_templates = entry.get("etymology_templates")
    if not isinstance(etymology_templates, list):
        etymology_templates = []
    roots = root_matcher.match(etymology_text, etymology_templates)

    # Keep ONLY the primary sense's registers & domains so rare secondary senses
    # never pollute a common word's tags.
    primary_domains = best_sense["domains"]
    primary_registers = best_sense["registers"]
    primary_tags = sorted(set(primary_domains) | set(primary_registers))

    return (
        {
            "lexemeId": make_lexeme_id(lemma, mapped_pos),
            "lemma": lemma,
            "normalizedLemma": lemma,
            "pos": mapped_pos,
            "definition": defs[0],
            "definitions": defs,
            "examples": examples,
            "domains": primary_domains,
            "registers": primary_registers,
            "tags": primary_tags,
            "etymologyText": etymology_text,
            "ipa": _extract_ipa(entry),
            "roots": roots,
            "modernSenseCount": modern_count,
            "nonObsoleteSenseCount": non_obsolete_count,
            "totalSenseCount": total_count,
            "allSlangVulgar": all_slang_vulgar,
        },
        None,
    )


def _pos_quality_key(cand: dict[str, Any]) -> tuple[Any, ...]:
    has_non_obs = 1 if cand["nonObsoleteSenseCount"] > 0 else 0
    not_slang_only = 0 if cand["allSlangVulgar"] else 1
    return (
        has_non_obs,
        not_slang_only,
        cand["modernSenseCount"],
        cand["nonObsoleteSenseCount"],
        cand["totalSenseCount"],
        1 if cand["examples"] else 0,
        1 if cand["roots"] else 0,
        -_POS_PRIORITY.get(cand["pos"], 99),
    )


def curate_lexicon(
    kaikki_path: Path,
    *,
    min_zipf: float = 1.5,
    max_lemmas: int | None = None,
    high_freq_obsolete_cutoff: float = 3.5,
    taxonomy_path: Path | None = None,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    root_matcher = RootMatcher.from_file(taxonomy_path) if taxonomy_path else RootMatcher.from_file()
    zipf_fn, frequency_source = load_zipf_lookup()

    exclusions: Counter[str] = Counter()
    total_input = 0
    proper_name_words: set[str] = set()
    # Best candidate per (lemma, pos) first so duplicate Kaikki rows for same POS merge cleanly.
    by_lemma_pos: dict[tuple[str, str], dict[str, Any]] = {}

    for record in iter_kaikki_entries(kaikki_path):
        total_input += 1
        lang_code = str(record.get("lang_code") or "").strip().lower()
        lang = str(record.get("lang") or "").strip().lower()
        if (lang_code and lang_code != "en") or (not lang_code and lang and lang != "english"):
            exclusions["unsupported_lang"] += 1
            continue

        raw_word = record.get("word")
        raw_pos = str(record.get("pos") or "").strip().lower()
        if isinstance(raw_word, str) and raw_pos in {"name", "proper_noun", "proper noun", "proper-noun"}:
            norm = normalize_lemma(raw_word)
            if _SINGLE_ALPHA_RE.match(norm):
                proper_name_words.add(norm)

        cand, reason = _extract_candidate(record, root_matcher)
        if cand is None:
            exclusions[reason or "missing_definition"] += 1
            continue

        key = (cand["lemma"], cand["pos"])
        existing = by_lemma_pos.get(key)
        if existing is None:
            by_lemma_pos[key] = cand
        else:
            exclusions["duplicate_pos_row"] += 1
            if _pos_quality_key(cand) > _pos_quality_key(existing):
                by_lemma_pos[key] = cand

    # Collapse to ONE primary POS per English spelling (`lemma`).
    best_by_lemma: dict[str, dict[str, Any]] = {}
    for (lemma, _pos), cand in by_lemma_pos.items():
        existing = best_by_lemma.get(lemma)
        if existing is None:
            best_by_lemma[lemma] = cand
        else:
            exclusions["secondary_pos_collapsed"] += 1
            if _pos_quality_key(cand) > _pos_quality_key(existing):
                best_by_lemma[lemma] = cand

    # Apply Zipf floor + proper-name-collision guard + obsolete high-freq guard.
    survivors: list[dict[str, Any]] = []
    for lemma, cand in best_by_lemma.items():
        zipf = round(float(zipf_fn(lemma)), 2)
        if zipf < min_zipf:
            exclusions["below_zipf_floor"] += 1
            continue

        # Proper-name frequency inflation guard (e.g. "diego", "ruth", "josh").
        if lemma in proper_name_words and (
            cand["nonObsoleteSenseCount"] == 0
            or cand["allSlangVulgar"]
            or cand["modernSenseCount"] <= 1
        ):
            exclusions["proper_name_collision"] += 1
            continue

        # Prevent obsolete/archaic/dialectal-only homonyms from sitting in common tiers.
        if cand["nonObsoleteSenseCount"] == 0 and zipf >= high_freq_obsolete_cutoff:
            exclusions["high_freq_obsolete_homonym"] += 1
            continue

        if cand["modernSenseCount"] == 0 and cand["allSlangVulgar"]:
            exclusions["slang_vulgar_only"] += 1
            continue

        cand["zipf"] = zipf
        survivors.append(cand)

    survivors.sort(key=lambda r: (-r["zipf"], r["lemma"], r["pos"]))
    if max_lemmas is not None and len(survivors) > max_lemmas:
        exclusions["above_max_lemmas"] += len(survivors) - max_lemmas
        survivors = survivors[:max_lemmas]

    output_records: list[dict[str, Any]] = []
    coverage = Counter()
    for rank, cand in enumerate(survivors, start=1):
        if cand["examples"]:
            coverage["withExamples"] += 1
        if cand["domains"]:
            coverage["withDomains"] += 1
        if cand["registers"]:
            coverage["withRegisters"] += 1
        if cand["roots"]:
            coverage["withRoots"] += 1
        if cand["etymologyText"]:
            coverage["withEtymology"] += 1
        if cand["ipa"]:
            coverage["withIpa"] += 1

        output_records.append(
            {
                "lexemeId": cand["lexemeId"],
                "lemma": cand["lemma"],
                "normalizedLemma": cand["normalizedLemma"],
                "pos": cand["pos"],
                "zipf": cand["zipf"],
                "rank": rank,
                "definition": cand["definition"],
                "definitions": cand["definitions"],
                "examples": cand["examples"],
                "domains": cand["domains"],
                "registers": cand["registers"],
                "tags": cand["tags"],
                "roots": cand["roots"],
                "etymologyText": cand["etymologyText"],
                "ipa": cand["ipa"],
                "wordnetSynsets": [],
            }
        )

    report = {
        "schemaVersion": SCHEMA_VERSION,
        "source": {
            "frequencySource": frequency_source,
            "kaikkiFile": kaikki_path.name,
            "kaikkiSha256": sha256_file(kaikki_path),
            "minZipf": min_zipf,
            "maxLemmas": max_lemmas,
            "onePrimaryPosPerLemma": True,
            "singleWordAlphaOnly": True,
            "highFreqObsoleteCutoff": high_freq_obsolete_cutoff,
            "wordnetEnabled": False,
            "taxonomyCount": len(root_matcher.taxonomy),
        },
        "totalInputRecords": total_input,
        "totalEmitted": len(output_records),
        "totalExcluded": sum(exclusions.values()),
        "properNameWordsSeen": len(proper_name_words),
        "exclusions": dict(sorted(exclusions.items())),
        "coverage": dict(sorted(coverage.items())),
    }
    return output_records, report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Curate one primary sense per English word, strictly ranked by commonness.")
    parser.add_argument("--kaikki", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--report-out", required=True, type=Path)
    parser.add_argument("--min-zipf", type=float, default=1.5)
    parser.add_argument("--max-lemmas", type=int, default=None)
    parser.add_argument("--high-freq-obsolete-cutoff", type=float, default=3.5)
    args = parser.parse_args(argv)

    records, report = curate_lexicon(
        args.kaikki,
        min_zipf=args.min_zipf,
        max_lemmas=args.max_lemmas,
        high_freq_obsolete_cutoff=args.high_freq_obsolete_cutoff,
    )

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(records, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    args.report_out.parent.mkdir(parents=True, exist_ok=True)
    args.report_out.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
