import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import azkar  # noqa: E402

AZKAR = azkar.load_default_azkar()


class MatchTests(unittest.TestCase):
    def test_single_zikr(self):
        self.assertEqual(azkar.match_azkar("سبحان الله", AZKAR), ["subhanallah"])

    def test_repeats_are_counted(self):
        self.assertEqual(azkar.match_azkar("سبحان الله سبحان الله سبحان الله", AZKAR), ["subhanallah"] * 3)

    def test_longer_phrase_wins(self):
        self.assertEqual(azkar.match_azkar("سُبْحَانَ اللَّهِ وَبِحَمْدِهِ", AZKAR), ["subhan_bihamdih"])
        self.assertEqual(azkar.match_azkar("سبحان الله العظيم", AZKAR), ["subhan_azim"])

    def test_spelling_variants(self):
        self.assertEqual(azkar.match_azkar("لا اله الا الله", AZKAR), ["la_ilaha"])
        self.assertEqual(azkar.match_azkar("لاحول ولا قوة الا بالله", AZKAR), ["hawqala"])

    def test_unrelated_text(self):
        self.assertEqual(azkar.match_azkar("مرحبا كيف حالك", AZKAR), [])

    def test_custom_zikr_and_removal(self):
        custom = AZKAR + [{"id": "c_1", "text": "ربنا آتنا في الدنيا حسنة"}]
        self.assertEqual(azkar.match_azkar("ربنا اتنا في الدنيا حسنه", custom), ["c_1"])
        self.assertEqual(azkar.match_azkar("ربنا اتنا في الدنيا حسنه", AZKAR), [])

    def test_aliases(self):
        text = "كلام غير مفهوم"
        self.assertEqual(azkar.match_azkar(text, AZKAR), [])
        learned = [dict(z, aliases=["كلام غير مفهوم"] if z["id"] == "istighfar" else []) for z in AZKAR]
        self.assertEqual(azkar.match_azkar(text, learned), ["istighfar"])


class PayloadTests(unittest.TestCase):
    def test_roundtrip(self):
        import json
        sys.modules.setdefault("asr", type(sys)("asr")).Recognizer = object
        import main
        meta = json.dumps({"azkar": [{"id": "a", "text": "سبحان الله"}]}, ensure_ascii=False).encode()
        body = len(meta).to_bytes(4, "big") + meta + b"\x01\x02\x03\x04"
        z, pcm = main.parse_payload(body)
        self.assertEqual(z[0]["id"], "a")
        self.assertEqual(pcm, b"\x01\x02\x03\x04")


if __name__ == "__main__":
    unittest.main()
