"""Offline data source loaders: Kaikki JSONL(.gz), wordfreq, and WordNet."""

from __future__ import annotations

import gzip
import hashlib
import json
from pathlib import Path
from typing import Any, Callable, Iterator

ZipfLookup = Callable[[str], float]

_WORDNET_POS_MAP = {
    "noun": "n",
    "verb": "v",
    "adj": "a",
    "adv": "r",
}


def sha256_file(path: Path) -> str:
    """Compute SHA-256 hex digest of a file without loading it fully into RAM."""
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def iter_kaikki_entries(path: Path | str) -> Iterator[dict[str, Any]]:
    """Stream JSON objects from a Kaikki/Wiktionary ``.jsonl`` or ``.jsonl.gz`` file."""
    file_path = Path(path)
    opener = gzip.open if file_path.suffix == ".gz" else open
    with opener(file_path, mode="rt", encoding="utf-8") as fh:
        for line_no, raw_line in enumerate(fh, start=1):
            line = raw_line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError as exc:
                raise ValueError(f"Invalid JSON at {file_path}:{line_no}: {exc}") from exc
            if isinstance(obj, dict):
                yield obj


def load_zipf_lookup(
    zipf_file: Path | str | None = None,
    lang: str = "en",
) -> tuple[ZipfLookup, str]:
    """Return a Zipf frequency lookup function and its source label.

    When ``zipf_file`` is provided, loads a local JSON mapping of
    ``{normalized_lemma: zipf_score}`` (used for offline fixture tests and
    reproducible snapshots). Otherwise imports ``wordfreq`` locally.
    """
    if zipf_file is not None:
        path = Path(zipf_file)
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            raise ValueError(f"Zipf fixture must be a JSON object: {path}")
        scores = {str(k).lower(): float(v) for k, v in data.items()}

        def _fixture_lookup(word: str) -> float:
            return scores.get(word.lower(), 0.0)

        return _fixture_lookup, f"fixture:{path.name}"

    try:
        from wordfreq import zipf_frequency  # type: ignore[import-not-found]
    except ImportError as exc:
        raise RuntimeError(
            "wordfreq is not installed. Install scripts/lexicon/requirements.txt "
            "or pass --zipf-file for offline fixture runs."
        ) from exc

    def _wordfreq_lookup(word: str) -> float:
        return float(zipf_frequency(word, lang))

    return _wordfreq_lookup, f"wordfreq:{lang}"


def load_wordnet_lookup() -> Callable[[str, str], list[str]]:
    """Load optional Princeton WordNet synset cross-check via NLTK."""
    try:
        from nltk.corpus import wordnet as wn  # type: ignore[import-not-found]
    except ImportError as exc:
        raise RuntimeError(
            "nltk is required for --wordnet. Install nltk==3.9.1 and download "
            "the wordnet corpus locally."
        ) from exc

    def _synsets(lemma: str, pos: str) -> list[str]:
        wn_pos = _WORDNET_POS_MAP.get(pos)
        if wn_pos is None:
            return []
        synsets = wn.synsets(lemma.replace("-", "_"), pos=wn_pos)
        return sorted({syn.name() for syn in synsets})

    return _synsets
