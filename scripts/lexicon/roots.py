"""Deterministic Greek/Latin root, prefix, and suffix matcher (AD-8)."""

from __future__ import annotations

import json
import re
import unicodedata
from pathlib import Path
from typing import Any

DEFAULT_TAXONOMY_PATH = Path(__file__).parent / "data" / "roots_taxonomy.json"

# Source language codes representing Latin or Greek etymons in Kaikki templates.
_LATIN_LANG_CODES = frozenset(
    {
        "la",
        "ll.",
        "ml.",
        "nl.",
        "el.",
        "vl.",
        "la-med",
        "la-new",
        "la-ecc",
        "la-vul",
        "la-cla",
        "la-lat",
        "la-ren",
    }
)
_GREEK_LANG_CODES = frozenset(
    {
        "grc",
        "gkm",
        "grc-koi",
        "grc-att",
        "grc-ion",
        "el",
    }
)
_CLASSICAL_LANG_CODES = _LATIN_LANG_CODES | _GREEK_LANG_CODES

_LANG_ETYMON_TEMPLATES = frozenset(
    {
        "der",
        "derived",
        "bor",
        "borrowed",
        "lbor",
        "learned borrowing",
        "slbor",
        "semi-learned borrowing",
        "ubor",
        "unadapted borrowing",
        "inh",
        "inherited",
        "l",
        "link",
        "m",
        "mention",
        "m+",
    }
)

_FIRST_ARG_LANG_TEMPLATES = frozenset({"l", "link", "m", "mention", "m+"})

_AFFIX_TEMPLATES = frozenset(
    {
        "prefix",
        "pre",
        "suffix",
        "suf",
        "confix",
        "con",
        "circumfix",
        "af",
        "affix",
        "compound",
        "com",
        "surf",
    }
)

# Explicitly ignored templates that represent parallel cognates rather than
# direct etymological morphemes.
_IGNORED_TEMPLATES = frozenset({"cog", "noncog", "cognate", "noncognate"})

_CLASSICAL_TEXT_MARKER_RE = re.compile(
    r"\b(?:ancient\s+greek|medieval\s+greek|koine\s+greek|greek|"
    r"late\s+latin|medieval\s+latin|new\s+latin|ecclesiastical\s+latin|vulgar\s+latin|latin)\b",
    re.IGNORECASE,
)

# Explicit hyphenated affix citations in etymology prose, e.g. `pre-`, `-logy`.
_EXPLICIT_AFFIX_RE = re.compile(r"(?<![A-Za-z0-9])(-[a-z]{2,}|[a-z]{2,}-)(?![A-Za-z0-9])", re.IGNORECASE)

_GREEK_RANGE = re.compile(r"[\u0370-\u03ff\u1f00-\u1fff]")
_LATIN_WORD_RE = re.compile(r"[a-z]+")
_GREEK_WORD_RE = re.compile(r"[\u03b1-\u03c9]+")


def fold_etymon(text: str) -> str:
    """Fold macrons, polytonic Greek diacritics, and case for exact matching."""
    decomposed = unicodedata.normalize("NFD", text)
    stripped = "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")
    folded = stripped.lower().strip()
    # Normalize Greek final sigma to standard sigma for consistent comparison.
    folded = folded.replace("\u03c2", "\u03c3")
    return folded


def _split_clause_segments(text: str) -> list[str]:
    """Split etymology text into sentence/semicolon clauses."""
    return [seg.strip() for seg in re.split(r"[;\n]+|\.(?=\s+[A-Z])", text) if seg.strip()]


def load_taxonomy(path: Path | str = DEFAULT_TAXONOMY_PATH) -> list[dict[str, Any]]:
    """Load and validate the curated static Greek/Latin root/affix taxonomy."""
    taxonomy_path = Path(path)
    raw = json.loads(taxonomy_path.read_text(encoding="utf-8"))
    if not isinstance(raw, list) or not raw:
        raise ValueError(f"Taxonomy must be a non-empty JSON array: {taxonomy_path}")

    seen_ids: set[str] = set()
    entries: list[dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, dict):
            raise ValueError("Each taxonomy item must be an object")
        entry_id = item.get("id")
        kind = item.get("kind")
        origin = item.get("origin")
        match_terms = item.get("matchTerms")
        if (
            not isinstance(entry_id, str)
            or not entry_id
            or kind not in {"prefix", "root", "suffix"}
            or origin not in {"latin", "greek"}
            or not isinstance(match_terms, list)
            or not match_terms
        ):
            raise ValueError(f"Invalid taxonomy entry: {item!r}")
        if entry_id in seen_ids:
            raise ValueError(f"Duplicate taxonomy id: {entry_id}")
        seen_ids.add(entry_id)
        entries.append(item)
    return entries


class RootMatcher:
    """Matches Kaikki etymology templates and text against the curated taxonomy."""

    def __init__(self, taxonomy: list[dict[str, Any]]) -> None:
        self.taxonomy = taxonomy
        # Exact folded morpheme/etymon maps -> set of root IDs
        self._latin_etymon_map: dict[str, set[str]] = {}
        self._greek_etymon_map: dict[str, set[str]] = {}
        self._prefix_map: dict[str, set[str]] = {}
        self._suffix_map: dict[str, set[str]] = {}
        self._root_affix_map: dict[str, set[str]] = {}

        for entry in taxonomy:
            root_id: str = entry["id"]
            kind: str = entry["kind"]
            origin: str = entry["origin"]
            for raw_term in entry["matchTerms"]:
                if not isinstance(raw_term, str) or not raw_term.strip():
                    continue
                folded = fold_etymon(raw_term)
                if not folded:
                    continue
                has_leading_hyphen = folded.startswith("-")
                has_trailing_hyphen = folded.endswith("-")
                bare = folded.strip("-")
                if not bare:
                    continue

                if _GREEK_RANGE.search(bare):
                    self._greek_etymon_map.setdefault(bare, set()).add(root_id)
                    continue

                if kind == "prefix" and has_trailing_hyphen:
                    self._prefix_map.setdefault(f"{bare}-", set()).add(root_id)
                elif kind == "suffix" and has_leading_hyphen:
                    self._suffix_map.setdefault(f"-{bare}", set()).add(root_id)
                elif has_leading_hyphen or has_trailing_hyphen:
                    self._root_affix_map.setdefault(folded, set()).add(root_id)
                else:
                    if origin == "latin":
                        self._latin_etymon_map.setdefault(bare, set()).add(root_id)
                    else:
                        self._greek_etymon_map.setdefault(bare, set()).add(root_id)

        # Precompile strict word-boundary token sets for fast deterministic lookup.
        self._latin_terms_by_len = sorted(self._latin_etymon_map.keys())
        self._greek_terms_by_len = sorted(self._greek_etymon_map.keys())

    @classmethod
    def from_file(cls, path: Path | str = DEFAULT_TAXONOMY_PATH) -> "RootMatcher":
        return cls(load_taxonomy(path))

    def _match_etymon_term(self, term: str, lang: str, matched: set[str]) -> None:
        folded = fold_etymon(term)
        if not folded:
            return
        if folded.startswith("-") and folded in self._suffix_map:
            matched.update(self._suffix_map[folded])
        if folded.endswith("-") and folded in self._prefix_map:
            matched.update(self._prefix_map[folded])
        if folded in self._root_affix_map:
            matched.update(self._root_affix_map[folded])

        bare = folded.strip("-")
        if not bare:
            return
        if lang in _LATIN_LANG_CODES:
            ids = self._latin_etymon_map.get(bare)
            if ids:
                matched.update(ids)
            for token in _LATIN_WORD_RE.findall(bare):
                ids = self._latin_etymon_map.get(token)
                if ids:
                    matched.update(ids)
        elif lang in _GREEK_LANG_CODES:
            ids = self._greek_etymon_map.get(bare)
            if ids:
                matched.update(ids)
            for token in _GREEK_WORD_RE.findall(bare):
                ids = self._greek_etymon_map.get(token)
                if ids:
                    matched.update(ids)
            # Some Kaikki entries transliterate Greek etymons in Latin script.
            for token in _LATIN_WORD_RE.findall(bare):
                ids = self._greek_etymon_map.get(token)
                if ids:
                    matched.update(ids)

    def _match_affix_arg(self, arg: str, matched: set[str]) -> None:
        folded = fold_etymon(arg)
        if not folded:
            return
        if folded in self._prefix_map:
            matched.update(self._prefix_map[folded])
        if folded in self._suffix_map:
            matched.update(self._suffix_map[folded])
        if folded in self._root_affix_map:
            matched.update(self._root_affix_map[folded])
        # Also allow bare morpheme match inside explicit affix templates only.
        bare = folded.strip("-")
        if not bare:
            return
        if f"{bare}-" in self._prefix_map:
            matched.update(self._prefix_map[f"{bare}-"])
        if f"-{bare}" in self._suffix_map:
            matched.update(self._suffix_map[f"-{bare}"])
        if f"{bare}-" in self._root_affix_map:
            matched.update(self._root_affix_map[f"{bare}-"])
        if f"-{bare}" in self._root_affix_map:
            matched.update(self._root_affix_map[f"-{bare}"])

    def _match_templates(self, templates: list[dict[str, Any]], matched: set[str]) -> None:
        for tpl in templates:
            if not isinstance(tpl, dict):
                continue
            name = tpl.get("name")
            args = tpl.get("args")
            if not isinstance(name, str) or not isinstance(args, dict):
                continue
            tpl_name = name.strip().lower()
            if tpl_name in _IGNORED_TEMPLATES:
                continue

            if tpl_name in _LANG_ETYMON_TEMPLATES:
                if tpl_name in _FIRST_ARG_LANG_TEMPLATES:
                    lang_raw = args.get("1")
                    term_candidates = [args.get("2"), args.get("3"), args.get("alt")]
                else:
                    lang_raw = args.get("2")
                    term_candidates = [args.get("3"), args.get("4"), args.get("alt")]

                if not isinstance(lang_raw, str):
                    continue
                lang = lang_raw.strip().lower()
                if lang not in _CLASSICAL_LANG_CODES:
                    continue
                for candidate in term_candidates:
                    if isinstance(candidate, str) and candidate.strip():
                        self._match_etymon_term(candidate, lang, matched)

            elif tpl_name in _AFFIX_TEMPLATES:
                # Arg "1" is target language code (e.g. "en"); morphemes start at "2".
                lang_raw = args.get("1")
                if isinstance(lang_raw, str) and lang_raw.strip().lower() not in {"en", "la", "grc", ""}:
                    continue
                for key in sorted(args.keys()):
                    if key.isdigit() and int(key) >= 2:
                        val = args[key]
                        if isinstance(val, str) and val.strip():
                            self._match_affix_arg(val, matched)

    def _match_text_fallback(self, etymology_text: str, matched: set[str]) -> None:
        """Strictly deterministic fallback on explicit classical clauses/affixes."""
        # 1. Match explicit hyphenated affixes anywhere in etymology prose.
        for affix_hit in _EXPLICIT_AFFIX_RE.findall(etymology_text):
            folded = fold_etymon(affix_hit)
            if folded in self._prefix_map:
                matched.update(self._prefix_map[folded])
            if folded in self._suffix_map:
                matched.update(self._suffix_map[folded])
            if folded in self._root_affix_map:
                matched.update(self._root_affix_map[folded])

        # 2. Match classical etymon tokens ONLY inside clauses naming Latin/Greek.
        for clause in _split_clause_segments(etymology_text):
            if not _CLASSICAL_TEXT_MARKER_RE.search(clause):
                continue
            folded_clause = fold_etymon(clause)
            low_clause = folded_clause.lower()
            has_latin = "latin" in low_clause
            has_greek = "greek" in low_clause

            if has_latin:
                for token in _LATIN_WORD_RE.findall(folded_clause):
                    ids = self._latin_etymon_map.get(token)
                    if ids:
                        matched.update(ids)
            if has_greek:
                for token in _GREEK_WORD_RE.findall(folded_clause):
                    ids = self._greek_etymon_map.get(token)
                    if ids:
                        matched.update(ids)
                for token in _LATIN_WORD_RE.findall(folded_clause):
                    ids = self._greek_etymon_map.get(token)
                    if ids:
                        matched.update(ids)

    def match(
        self,
        etymology_text: str | None,
        etymology_templates: list[dict[str, Any]] | None = None,
    ) -> list[str]:
        """Return sorted unique curated root/affix IDs, or [] if unmatched."""
        matched: set[str] = set()
        if etymology_templates:
            self._match_templates(etymology_templates, matched)
        if etymology_text and etymology_text.strip():
            self._match_text_fallback(etymology_text, matched)
        return sorted(matched)
