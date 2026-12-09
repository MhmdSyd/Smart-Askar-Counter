"""Azkar list + fuzzy matching of recognized Arabic text (with learnable aliases)."""
import os
import re
import json
import difflib

BASE = os.path.dirname(os.path.abspath(__file__))
ALIASES_FILE = os.path.join(BASE, "aliases.json")

# id, display text, target count
AZKAR = [
    {"id": "subhanallah",     "text": "سبحان الله",                    "target": 33},
    {"id": "alhamdulillah",   "text": "الحمد لله",                      "target": 33},
    {"id": "allahuakbar",     "text": "الله أكبر",                      "target": 34},
    {"id": "la_ilaha",        "text": "لا إله إلا الله",                "target": 100},
    {"id": "istighfar",       "text": "أستغفر الله",                    "target": 100},
    {"id": "subhan_bihamdih", "text": "سبحان الله وبحمده",              "target": 100},
    {"id": "subhan_azim",     "text": "سبحان الله العظيم",              "target": 100},
    {"id": "hawqala",         "text": "لا حول ولا قوة إلا بالله",       "target": 100},
    {"id": "salawat",         "text": "اللهم صل وسلم على نبينا محمد",   "target": 100},
]

_DIACRITICS = re.compile(r"[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]")
THRESHOLD = 0.80


def strip_diacritics(text: str) -> str:
    return _DIACRITICS.sub("", text)


def normalize_words(text: str):
    text = strip_diacritics(text)
    text = re.sub("[إأآٱ]", "ا", text)
    text = text.replace("ى", "ي").replace("ة", "ه").replace("ؤ", "و").replace("ئ", "ي")
    text = re.sub(r"[^\u0621-\u064A\s]", " ", text)
    return text.split()


# ---------- aliases: misrecognitions the user taught the app ----------
def _load_aliases():
    try:
        with open(ALIASES_FILE, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


ALIASES = _load_aliases()


def add_alias(zid: str, text: str):
    norm = " ".join(normalize_words(text))
    if not norm or zid not in {z["id"] for z in AZKAR}:
        return False
    lst = ALIASES.setdefault(zid, [])
    if norm not in lst:
        lst.append(norm)
        with open(ALIASES_FILE, "w", encoding="utf-8") as f:
            json.dump(ALIASES, f, ensure_ascii=False, indent=2)
    return True


def _entries():
    """All phrases to look for: the zikr itself + its learned aliases."""
    entries = []
    for z in AZKAR:
        for phrase in [z["text"]] + ALIASES.get(z["id"], []):
            words = normalize_words(phrase)
            if words:
                entries.append({"id": z["id"], "words": words, "compact": "".join(words)})
    return entries


def scoring_variants():
    """Spellings of each zikr to score with the decoder (model-style spellings)."""
    out = {}
    for z in AZKAR:
        v = {strip_diacritics(z["text"]), " ".join(normalize_words(z["text"]))}
        v.update(ALIASES.get(z["id"], []))
        out[z["id"]] = sorted(v)
    return out


def _window_sizes(n):
    sizes = [n, n + 1]
    if n >= 4:
        sizes.append(n - 1)
    return sizes


def match_azkar(text: str):
    """Return list of zikr ids found in `text` (in order; repeats count separately)."""
    words = normalize_words(text)
    entries = _entries()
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


def _save():
    with open(ALIASES_FILE, "w", encoding="utf-8") as f:
        json.dump(ALIASES, f, ensure_ascii=False, indent=2)


def remove_alias(zid: str, text: str):
    lst = ALIASES.get(zid, [])
    if text not in lst:
        return False
    lst.remove(text)
    if not lst:
        ALIASES.pop(zid, None)
    _save()
    return True
