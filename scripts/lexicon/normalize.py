"""Normalization, canonical IDs, bloat/stub filtering, and metadata extraction."""

from __future__ import annotations

import re
import unicodedata
from typing import Any

from .models import POS_ALIASES, VALID_POS

_WHITESPACE_RE = re.compile(r"\s+")
_DISALLOWED_CHARS_RE = re.compile(r"[^a-z0-9'\- ]")
_MULTIPLE_HYPHENS_RE = re.compile(r"-+")
_TOKEN_RE = re.compile(r"[a-z]+")

_PROPER_POS = frozenset({"name", "proper_noun", "proper noun", "proper-noun"})
_ABBREV_POS = frozenset(
    {"abbrev", "abbreviation", "acronym", "initialism", "contraction"}
)
_SYMBOL_POS = frozenset({"symbol", "punct", "punctuation", "character", "emoji"})

_PROPER_TAGS = frozenset({"proper", "proper-noun", "proper_noun"})
_ABBREV_TAGS = frozenset({"abbreviation", "acronym", "initialism", "contraction"})
_FORM_OF_TAGS = frozenset({"form-of", "alt-of"})

_INFLECTION_GLOSS_RE = re.compile(
    r"^(?:"
    r"plural\s+of\b|"
    r"simple\s+past(?:\s+tense)?(?:\s+and\s+past\s+participle)?\s+(?:form\s+)?of\b|"
    r"past\s+(?:tense|participle)(?:\s+form)?\s+of\b|"
    r"present\s+participle(?:\s+and\s+gerund)?(?:\s+form)?\s+of\b|"
    r"third[- ]person\s+singular(?:\s+simple\s+present(?:\s+indicative)?)?(?:\s+form)?\s+of\b|"
    r"second[- ]person\s+singular(?:\s+simple\s+present)?(?:\s+form)?\s+of\b|"
    r"first[- ]person\s+singular(?:\s+simple\s+present)?(?:\s+form)?\s+of\b|"
    r"(?:comparative|superlative)(?:\s+form)?\s+of\b|"
    r"(?:inflection|inflected\s+form|gerund|participle)\s+of\b|"
    r"(?:alternative|archaic|obsolete|dated|nonstandard|eye[- ]dialect|uncommon|rare|misspelled)?\s*(?:form|spelling|variant)\s+of\b|"
    r"misspelling\s+of\b|"
    r"superseded\s+spelling\s+of\b"
    r")",
    re.IGNORECASE,
)

_ABBREV_GLOSS_RE = re.compile(
    r"^(?:abbreviation|acronym|initialism|contraction|short\s+form)\s+of\b",
    re.IGNORECASE,
)

_STUB_EXACT = frozenset(
    {
        "tbd",
        "todo",
        "n/a",
        "na",
        "stub",
        "placeholder",
        "unknown",
        "definition",
        "definition needed",
        "definition pending",
        "unclassified",
        "none",
        "meaning",
        "see above",
        "see below",
        "fixme",
        "wip",
        "ellipsis",
        "empty",
    }
)

_STUB_PREFIX_RE = re.compile(
    r"^(?:"
    r"see\s+|"
    r"cf\.?\s+|"
    r"compare\s+|"
    r"redirect(?:s)?\s+to\s+|"
    r"same\s+as\s+|"
    r"stub\b|"
    r"todo\b|"
    r"tbd\b|"
    r"placeholder\b|"
    r"definition\s+(?:needed|pending|tbd|missing)\b|"
    r"fixme\b"
    r")",
    re.IGNORECASE,
)

_CIRCULAR_STOPWORDS = frozenset(
    {
        "a",
        "an",
        "the",
        "to",
        "of",
        "in",
        "on",
        "at",
        "by",
        "for",
        "with",
        "as",
        "is",
        "are",
        "be",
        "being",
        "or",
        "and",
        "that",
        "which",
        "who",
        "from",
        "into",
        "like",
        "very",
        "quite",
        "somewhat",
        "more",
        "most",
        "having",
        "relating",
        "pertaining",
        "characteristic",
        "quality",
        "state",
        "condition",
        "act",
        "action",
        "process",
        "manner",
        "thing",
        "something",
        "someone",
        "one",
        "person",
        "form",
        "type",
        "kind",
    }
)

# Curated register labels recognized from Kaikki tags.
REGISTER_TAGS: frozenset[str] = frozenset(
    {
        "archaic",
        "colloquial",
        "dated",
        "derogatory",
        "dialectal",
        "elevated",
        "euphemistic",
        "figurative",
        "formal",
        "historical",
        "humorous",
        "idiomatic",
        "informal",
        "ironic",
        "jargon",
        "literary",
        "nonstandard",
        "obsolete",
        "offensive",
        "pejorative",
        "poetic",
        "polite",
        "rare",
        "regional",
        "slang",
        "technical",
        "uncommon",
        "vulgar",
    }
)

# Domain tags recognized when placed in Kaikki `tags` instead of `topics`.
DOMAIN_TAGS: frozenset[str] = frozenset(
    {
        "anatomy",
        "architecture",
        "astronomy",
        "aviation",
        "biology",
        "botany",
        "chemistry",
        "computing",
        "culinary",
        "economics",
        "engineering",
        "finance",
        "geology",
        "grammar",
        "law",
        "legal",
        "linguistics",
        "mathematics",
        "medical",
        "medicine",
        "military",
        "music",
        "mythology",
        "nautical",
        "philosophy",
        "physics",
        "politics",
        "psychology",
        "religion",
        "sports",
        "theology",
        "zoology",
    }
)

_PROPER_CATEGORY_MARKERS = (
    "proper nouns",
    "given names",
    "surnames",
    "cities in ",
    "countries in ",
    "places in ",
)


def clean_display_text(value: str) -> str:
    """Apply Unicode NFC normalization and collapse internal whitespace."""
    return _WHITESPACE_RE.sub(" ", unicodedata.normalize("NFC", value)).strip()


def normalize_lemma(raw_word: str) -> str:
    """Convert a headword into its deterministic lowercase canonical slug."""
    cleaned = clean_display_text(raw_word)
    cleaned = cleaned.replace("\u2019", "'").replace("\u2018", "'")
    cleaned = cleaned.replace("\u2013", "-").replace("\u2014", "-")
    # Strip combining marks after NFKD decomposition for ASCII-stable IDs.
    decomposed = unicodedata.normalize("NFKD", cleaned)
    ascii_folded = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    lowered = ascii_folded.lower()
    lowered = _DISALLOWED_CHARS_RE.sub("", lowered)
    lowered = lowered.replace(" ", "-")
    lowered = _MULTIPLE_HYPHENS_RE.sub("-", lowered)
    return lowered.strip("-'")


def make_lexeme_id(normalized_lemma: str, pos: str) -> str:
    """Build canonical `<normalized_lemma>__<pos>` lexeme ID."""
    return f"{normalized_lemma}__{pos}"


def normalize_pos(raw_pos: str) -> str | None:
    """Map a Kaikki POS string to the canonical POS set, or None if unsupported."""
    key = clean_display_text(raw_pos).lower()
    canonical = POS_ALIASES.get(key)
    if canonical in VALID_POS:
        return canonical
    return None


def _extract_tags(obj: dict[str, Any]) -> list[str]:
    raw_tags = obj.get("tags")
    if not isinstance(raw_tags, list):
        return []
    result: list[str] = []
    for tag in raw_tags:
        if isinstance(tag, str):
            norm = clean_display_text(tag).lower()
            if norm:
                result.append(norm)
    return result


def _extract_topics(obj: dict[str, Any]) -> list[str]:
    raw_topics = obj.get("topics")
    if not isinstance(raw_topics, list):
        return []
    result: list[str] = []
    for topic in raw_topics:
        if isinstance(topic, str):
            norm = clean_display_text(topic).lower()
            if norm:
                result.append(norm)
    return result


def _has_proper_category(entry: dict[str, Any]) -> bool:
    categories = entry.get("categories")
    if not isinstance(categories, list):
        return False
    for cat in categories:
        if not isinstance(cat, str):
            continue
        low = cat.lower()
        if any(marker in low for marker in _PROPER_CATEGORY_MARKERS):
            return True
    return False


def _is_symbol_token(lemma: str) -> bool:
    if not any(ch.isalpha() for ch in lemma):
        return True
    for ch in lemma:
        if ch.isdigit():
            return True
        if ch.isalpha() or ch in (" ", "-", "'", "\u2019", "\u2018", "."):
            continue
        return True
    return False


def _is_abbreviation_token(lemma: str, raw_pos: str, entry_tags: set[str]) -> bool:
    if raw_pos in _ABBREV_POS:
        return True
    if entry_tags & _ABBREV_TAGS:
        return True
    if "." in lemma:
        return True
    letters = [ch for ch in lemma if ch.isalpha()]
    if len(letters) >= 2 and all(ch.isupper() for ch in letters):
        return True
    return False


def _is_explicit_proper_noun(
    raw_pos: str,
    entry_tags: set[str],
    entry: dict[str, Any],
) -> bool:
    if raw_pos in _PROPER_POS:
        return True
    if entry_tags & _PROPER_TAGS:
        return True
    if _has_proper_category(entry):
        return True
    return False


def _is_capitalized_non_pronoun(lemma: str, mapped_pos: str | None) -> bool:
    letters = [ch for ch in lemma if ch.isalpha()]
    return bool(
        letters
        and lemma[0].isupper()
        and not (len(letters) >= 2 and all(ch.isupper() for ch in letters))
        and mapped_pos != "pron"
        and lemma != "I"
    )


def is_stub_or_circular_definition(gloss: str, normalized_lemma: str) -> bool:
    """Return True if a gloss is empty, a stub placeholder, or circular."""
    cleaned = clean_display_text(gloss)
    if not cleaned:
        return True

    stripped_punct = cleaned.strip(" \t\n\r.,;:!?()[]{}\"'-\u2014\u2013_")
    if not stripped_punct or not any(ch.isalpha() for ch in stripped_punct):
        return True

    low = stripped_punct.lower()
    if low in _STUB_EXACT:
        return True
    if _STUB_PREFIX_RE.match(stripped_punct):
        return True

    # Very short tokens (< 4 alpha chars) cannot carry a useful definition.
    alpha_chars = sum(1 for ch in stripped_punct if ch.isalpha())
    if alpha_chars < 4:
        return True

    # Circular check: all content words match the lemma itself (or trivial
    # inflectional echo like "<lemma>s" / "<lemma>ed").
    tokens = _TOKEN_RE.findall(low)
    lemma_tokens = set(_TOKEN_RE.findall(normalized_lemma))
    if not tokens:
        return True
    content_tokens = [tok for tok in tokens if tok not in _CIRCULAR_STOPWORDS]
    if not content_tokens:
        return True
    if lemma_tokens and all(tok in lemma_tokens for tok in content_tokens):
        return True
    return False


def _sense_glosses(sense: dict[str, Any]) -> list[str]:
    raw_glosses = sense.get("glosses")
    if not isinstance(raw_glosses, list):
        single = sense.get("gloss")
        if isinstance(single, str):
            raw_glosses = [single]
        else:
            return []
    out: list[str] = []
    for item in raw_glosses:
        if isinstance(item, str):
            cleaned = clean_display_text(item)
            if cleaned:
                out.append(cleaned)
    return out


def _is_form_of_sense(sense: dict[str, Any], glosses: list[str], tags: set[str]) -> bool:
    if tags & _FORM_OF_TAGS:
        return True
    if sense.get("form_of"):
        return True
    if sense.get("alt_of") and (
        not glosses or all(_INFLECTION_GLOSS_RE.match(g) for g in glosses)
    ):
        return True
    if glosses and all(_INFLECTION_GLOSS_RE.match(g) for g in glosses):
        return True
    return False


def _extract_examples(sense: dict[str, Any]) -> list[str]:
    raw_examples = sense.get("examples")
    if not isinstance(raw_examples, list):
        return []
    out: list[str] = []
    for ex in raw_examples:
        if isinstance(ex, str):
            text = ex.strip()
        elif isinstance(ex, dict) and isinstance(ex.get("text"), str):
            text = ex["text"].strip()
        else:
            continue
        if text:
            out.append(text)
    return out


def _extract_ipa(entry: dict[str, Any]) -> str | None:
    sounds = entry.get("sounds")
    if not isinstance(sounds, list):
        return None
    for sound in sounds:
        if isinstance(sound, dict):
            ipa = sound.get("ipa")
            if isinstance(ipa, str) and ipa.strip():
                return ipa.strip()
    return None


def _dedupe_preserve_order(items: list[str], limit: int | None = None) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for item in items:
        if item in seen:
            continue
        seen.add(item)
        result.append(item)
        if limit is not None and len(result) >= limit:
            break
    return result


def normalize_entry(
    entry: dict[str, Any],
    *,
    max_definitions: int = 5,
    max_examples: int = 5,
    allow_capitalized: bool = False,
) -> tuple[dict[str, Any] | None, str | None]:
    """Validate and normalize a single Kaikki JSONL entry.

    Returns ``(candidate_dict, None)`` when accepted or ``(None, reason)`` when
    excluded. ``roots``, ``zipf``, ``rank``, and ``wordnetSynsets`` are attached
    in the orchestration layer.
    """
    if not isinstance(entry, dict):
        return None, "missing_headword"

    lang_code = entry.get("lang_code")
    lang_name = entry.get("lang")
    if isinstance(lang_code, str) and lang_code.strip().lower() != "en":
        return None, "unsupported_lang"
    if isinstance(lang_name, str) and lang_name.strip().lower() != "english":
        return None, "unsupported_lang"

    raw_word = entry.get("word")
    if not isinstance(raw_word, str) or not raw_word.strip():
        return None, "missing_headword"
    lemma = clean_display_text(raw_word)

    raw_pos_val = entry.get("pos")
    if not isinstance(raw_pos_val, str) or not raw_pos_val.strip():
        return None, "missing_pos"
    raw_pos = clean_display_text(raw_pos_val).lower()
    mapped_pos = normalize_pos(raw_pos)

    entry_tags_list = _extract_tags(entry)
    entry_tags = set(entry_tags_list)
    entry_topics = _extract_topics(entry)

    # Check bloat classes in deterministic priority order.
    if raw_pos in _SYMBOL_POS or _is_symbol_token(lemma):
        return None, "symbol"

    if _is_abbreviation_token(lemma, raw_pos, entry_tags):
        return None, "abbreviation"

    if _is_explicit_proper_noun(raw_pos, entry_tags, entry):
        return None, "proper_noun"

    is_capitalized_variant = _is_capitalized_non_pronoun(lemma, mapped_pos)
    if is_capitalized_variant and not allow_capitalized:
        return None, "proper_noun"

    if mapped_pos is None:
        return None, "unsupported_pos"

    normalized_lemma = normalize_lemma(lemma)
    if not normalized_lemma or not any(ch.isalpha() for ch in normalized_lemma):
        return None, "symbol"

    raw_senses = entry.get("senses")
    if not isinstance(raw_senses, list) or not raw_senses:
        return None, "missing_definition"

    # Evaluate senses individually so polysemous entries keep genuine senses
    # even when one sense is a form-of pointer.
    surviving_definitions: list[str] = []
    surviving_examples: list[str] = []
    domains: set[str] = set()
    registers: set[str] = set()

    for topic in entry_topics:
        domains.add(topic)
    for tag in entry_tags_list:
        if tag in REGISTER_TAGS:
            registers.add(tag)
        elif tag in DOMAIN_TAGS:
            domains.add(tag)

    saw_any_gloss = False
    saw_form_of = False
    saw_abbrev_sense = False
    saw_proper_sense = False
    saw_stub = False
    non_skipped_senses = 0

    for sense in raw_senses:
        if not isinstance(sense, dict):
            continue
        sense_tags_list = _extract_tags(sense)
        sense_tags = set(sense_tags_list)
        sense_topics = _extract_topics(sense)
        glosses = _sense_glosses(sense)

        if glosses:
            saw_any_gloss = True

        if sense_tags & _PROPER_TAGS:
            saw_proper_sense = True
            continue

        if (sense_tags & _ABBREV_TAGS) or (
            glosses and all(_ABBREV_GLOSS_RE.match(g) for g in glosses)
        ):
            saw_abbrev_sense = True
            continue

        if _is_form_of_sense(sense, glosses, sense_tags):
            saw_form_of = True
            continue

        non_skipped_senses += 1
        valid_sense_glosses: list[str] = []
        for gloss in glosses:
            if is_stub_or_circular_definition(gloss, normalized_lemma):
                saw_stub = True
            else:
                valid_sense_glosses.append(gloss)

        if not valid_sense_glosses:
            continue

        surviving_definitions.extend(valid_sense_glosses)
        surviving_examples.extend(_extract_examples(sense))

        for topic in sense_topics:
            domains.add(topic)
        for tag in sense_tags_list:
            if tag in REGISTER_TAGS:
                registers.add(tag)
            elif tag in DOMAIN_TAGS:
                domains.add(tag)

    deduped_defs = _dedupe_preserve_order(surviving_definitions, limit=max_definitions)
    if not deduped_defs:
        if non_skipped_senses == 0:
            if saw_form_of:
                return None, "inflection"
            if saw_abbrev_sense:
                return None, "abbreviation"
            if saw_proper_sense:
                return None, "proper_noun"
        if saw_stub:
            return None, "stub_definition"
        if not saw_any_gloss:
            return None, "missing_definition"
        return None, "missing_definition"

    deduped_examples = _dedupe_preserve_order(surviving_examples, limit=max_examples)
    sorted_domains = sorted(domains)
    sorted_registers = sorted(registers)
    sorted_tags = sorted(domains | registers)

    raw_etym = entry.get("etymology_text")
    etymology_text = (
        clean_display_text(raw_etym) if isinstance(raw_etym, str) and raw_etym.strip() else None
    )
    etymology_templates = entry.get("etymology_templates")
    if not isinstance(etymology_templates, list):
        etymology_templates = []

    lexeme_id = make_lexeme_id(normalized_lemma, mapped_pos)
    return (
        {
            "lexemeId": lexeme_id,
            "lemma": lemma,
            "normalizedLemma": normalized_lemma,
            "pos": mapped_pos,
            "definition": deduped_defs[0],
            "definitions": deduped_defs,
            "examples": deduped_examples,
            "domains": sorted_domains,
            "registers": sorted_registers,
            "tags": sorted_tags,
            "etymologyText": etymology_text,
            "etymologyTemplates": etymology_templates,
            "ipa": _extract_ipa(entry),
            "isCapitalized": is_capitalized_variant,
        },
        None,
    )
