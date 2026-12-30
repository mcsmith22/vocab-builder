"""Data models and canonical constants for the lexicon ETL pipeline."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any

SCHEMA_VERSION = "1.0.0"

# Canonical POS tags emitted on published Lexeme records.
VALID_POS: frozenset[str] = frozenset(
    {
        "noun",
        "verb",
        "adj",
        "adv",
        "prep",
        "conj",
        "pron",
        "det",
        "num",
        "intj",
        "part",
    }
)

# Kaikki POS aliases mapped to canonical POS values.
POS_ALIASES: dict[str, str] = {
    "noun": "noun",
    "n": "noun",
    "verb": "verb",
    "v": "verb",
    "adj": "adj",
    "adjective": "adj",
    "adv": "adv",
    "adverb": "adv",
    "prep": "prep",
    "preposition": "prep",
    "conj": "conj",
    "conjunction": "conj",
    "pron": "pron",
    "pronoun": "pron",
    "det": "det",
    "determiner": "det",
    "article": "det",
    "art": "det",
    "num": "num",
    "numeral": "num",
    "intj": "intj",
    "interjection": "intj",
    "part": "part",
    "particle": "part",
}

# Every exclusion reason is initialized to 0 in every BuildReport so audit
# consumers see a stable, complete breakdown.
ALL_EXCLUSION_REASONS: tuple[str, ...] = (
    "unsupported_lang",
    "missing_headword",
    "missing_pos",
    "unsupported_pos",
    "proper_noun",
    "abbreviation",
    "symbol",
    "inflection",
    "missing_definition",
    "stub_definition",
    "wordnet_unverified",
    "below_zipf_floor",
    "duplicate",
)


@dataclass(frozen=True, slots=True)
class LexemeRecord:
    """Normalized, frequency-ranked canonical English Lexeme record."""

    lexemeId: str
    lemma: str
    normalizedLemma: str
    pos: str
    zipf: float
    rank: int
    definition: str
    definitions: list[str]
    examples: list[str]
    domains: list[str]
    registers: list[str]
    tags: list[str]
    roots: list[str]
    etymologyText: str | None = None
    ipa: str | None = None
    wordnetSynsets: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(slots=True)
class BuildReport:
    """Deterministic audit report emitted alongside normalized lexemes."""

    schemaVersion: str
    source: dict[str, Any]
    totalInputRecords: int
    totalEmitted: int
    totalExcluded: int
    exclusions: dict[str, int]
    coverage: dict[str, int]
    outputSha256: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)
