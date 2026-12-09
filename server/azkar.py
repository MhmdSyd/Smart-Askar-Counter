"""Arabic normalisation + fuzzy matching of recognised text against an azkar list.

Stateless: the client (web / Android) owns the azkar list and the learned aliases and
sends them with every request, so users can add and remove azkar freely.

`azkar` is a list of dicts: {"id": str, "text": str, "aliases": [str, ...] (optional)}.
The JavaScript twin of this module is web/matcher.js (kept in sync by the tests).
"""
import os
import re
import json
import difflib

_DIACRITICS = re.compile(r"[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]")
THRESHOLD = 0.80


def load_default_azkar():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web", "azkar.json")
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def strip_diacritics(text: str) -> str:
    return _DIACRITICS.sub("", text)


def normalize_words(text: str):
    text = strip_diacritics(text)
    text = re.sub("[إأآٱ]", "ا", text)
    text = text.replace("ى", "ي").replace("ة", "ه").replace("ؤ", "و").replace("ئ", "ي")
    text = re.sub(r"[^\u0621-\u064A\s]", " ", text)
    return text.split()


def _entries(azkar):
    """Every phrase to look for: each zikr itself + its learned aliases."""
    entries = []
    for z in azkar:
        for phrase in [z["text"]] + list(z.get("aliases", [])):
            words = normalize_words(phrase)
            if words:
                entries.append({"id": z["id"], "words": words, "compact": "".join(words)})
    return entries


def scoring_variants(azkar):
    """Spellings of each zikr to score with the decoder (model-style spellings)."""
    out = {}
    for z in azkar:
        v = {strip_diacritics(z["text"]), " ".join(normalize_words(z["text"]))}
        v.update(z.get("aliases", []))
        out[z["id"]] = sorted(x for x in v if x)
    return out


def _window_sizes(n):
    sizes = [n, n + 1]
    if n >= 4:
        sizes.append(n - 1)
    return sizes


def match_azkar(text: str, azkar):
    """Return the ids of the azkar found in `text`, in order (repeats count separately)."""
    words = normalize_words(text)
    entries = _entries(azkar)
    found = []
    i = 0
    while i < len(words):
        best = None  # (score, id, size)
        for e in entries:
            n = len(e["words"])
            for size in _window_sizes(n):
                if i + size > len(words):
                    continue
                cand = "".join(words[i:i + size])
                ratio = difflib.SequenceMatcher(None, cand, e["compact"]).ratio()
                if ratio >= THRESHOLD:
                    score = ratio + 0.01 * n  # prefer the longer phrase on ties
                    if best is None or score > best[0]:
                        best = (score, e["id"], size)
        if best:
            found.append(best[1])
            i += best[2]
        else:
            i += 1
    return found
