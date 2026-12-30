"""Offline reproducible English lexicon ETL pipeline for vocab-builder."""

from __future__ import annotations

from typing import Any

__all__ = [
    "ALL_EXCLUSION_REASONS",
    "VALID_POS",
    "BuildReport",
    "LexemeRecord",
    "RootMatcher",
    "build_lexicon",
    "load_taxonomy",
    "make_lexeme_id",
    "normalize_entry",
    "normalize_lemma",
    "write_outputs",
]


def __getattr__(name: str) -> Any:
    if name in ("build_lexicon", "write_outputs"):
        from . import etl

        return getattr(etl, name)
    if name in ("ALL_EXCLUSION_REASONS", "VALID_POS", "BuildReport", "LexemeRecord"):
        from . import models

        return getattr(models, name)
    if name in ("make_lexeme_id", "normalize_entry", "normalize_lemma"):
        from . import normalize

        return getattr(normalize, name)
    if name in ("RootMatcher", "load_taxonomy"):
        from . import roots

        return getattr(roots, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
