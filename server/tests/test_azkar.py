import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import azkar  # noqa: E402


class MatchTests(unittest.TestCase):
    def test_single_zikr(self):
        self.assertEqual(azkar.match_azkar("سبحان الله"), ["subhanallah"])

    def test_repeats_are_counted(self):
        self.assertEqual(azkar.match_azkar("سبحان الله سبحان الله سبحان الله"), ["subhanallah"] * 3)

    def test_longer_phrase_wins(self):
        self.assertEqual(azkar.match_azkar("سُبْحَانَ اللَّهِ وَبِحَمْدِهِ"), ["subhan_bihamdih"])
        self.assertEqual(azkar.match_azkar("سبحان الله العظيم"), ["subhan_azim"])

    def test_spelling_variants(self):
        self.assertEqual(azkar.match_azkar("لا اله الا الله"), ["la_ilaha"])
        self.assertEqual(azkar.match_azkar("لاحول ولا قوة الا بالله"), ["hawqala"])

    def test_unrelated_text(self):
        self.assertEqual(azkar.match_azkar("مرحبا كيف حالك"), [])


class AliasTests(unittest.TestCase):
    def setUp(self):
        self._file, self._aliases = azkar.ALIASES_FILE, dict(azkar.ALIASES)
        azkar.ALIASES_FILE = os.path.join(tempfile.mkdtemp(), "aliases.json")
        azkar.ALIASES.clear()

    def tearDown(self):
        azkar.ALIASES_FILE = self._file
        azkar.ALIASES.clear()
        azkar.ALIASES.update(self._aliases)

    def test_learn_and_forget(self):
        text = "كلام غير مفهوم"
        self.assertEqual(azkar.match_azkar(text), [])
        self.assertTrue(azkar.add_alias("istighfar", text))
        self.assertEqual(azkar.match_azkar(text), ["istighfar"])
        self.assertTrue(azkar.remove_alias("istighfar", " ".join(azkar.normalize_words(text))))
        self.assertEqual(azkar.match_azkar(text), [])

    def test_unknown_id_is_rejected(self):
        self.assertFalse(azkar.add_alias("nope", "سبحان الله"))


if __name__ == "__main__":
    unittest.main()
