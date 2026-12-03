import hashlib
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / ".studio"))
import explainer


def alignment(text, step=0.2):
    return json.dumps({"characters": [{"char": char, "start": round(index * step, 6),
                                      "end": round(index * step + 0.1, 6)}
                                     for index, char in enumerate(text)]}).encode()


class CuesTests(unittest.TestCase):
    def test_imported_text_field_and_explicit_unaligned_character(self):
        raw = json.dumps({"characters": [
            {"text": "你", "start": 0.1, "end": 0.2, "aligned": True},
            {"text": "，", "start": None, "end": None, "aligned": False},
            {"text": "好", "start": 0.3, "end": 0.4, "aligned": True}]}).encode()
        cues = explainer.build_cues("你，好", raw)
        self.assertEqual(0.3, explainer.find_cue(cues, "好"))
        self.assertFalse(cues["characters"][1]["aligned"])
        with self.assertRaisesRegex(explainer.ExplainerError, "cue_unaligned"):
            explainer.find_cue(cues, "，")

    def test_exact_query_mismatch_and_freeze_identity(self):
        raw = alignment("alpha alpha end")
        cues = explainer.build_cues("alpha alpha! end", raw)
        explainer.validate_cues(cues)
        self.assertEqual(hashlib.sha256(raw).hexdigest(), cues["sources"]["alignment_sha256"])
        self.assertEqual(1, len(cues["mismatches"]))
        self.assertEqual("!", cues["mismatches"][0]["script"])
        self.assertIsNone(cues["characters"][11]["start"])
        self.assertEqual(0, explainer.find_cue(cues, {"token": "alpha", "nth": 1}))
        self.assertEqual(1.2, explainer.find_cue(cues, {"token": "alpha", "within": [1, 3]}))
        self.assertEqual(2.1, explainer.find_cue(cues, {"token": "alpha", "nth": 2, "edge": "end"}))
        for query, error in [("alpha", "cue_ambiguous"), ("missing", "cue_not_found"),
                             ("alpha!", "cue_unaligned"), ({"token": "alpha", "nth": 3}, "cue_not_found")]:
            with self.subTest(query=query), self.assertRaisesRegex(explainer.ExplainerError, error):
                explainer.find_cue(cues, query)
        self.assertEqual([[0, 2.9]], cues["speech_intervals"])

    def test_unicode_silence_and_invalid_input(self):
        cues = explainer.build_cues("你好🌟", alignment("你好🌟", step=1))
        self.assertEqual(2, explainer.find_cue(cues, "🌟"))
        self.assertEqual(3, len(cues["speech_intervals"]))
        for raw in (b"{}", b"null", b"bad", b'{"characters":[{"char":"ab","start":0,"end":1}]}',
                    b'{"characters":[{"char":"a","start":1,"end":0}]}'):
            with self.subTest(raw=raw), self.assertRaises(explainer.ExplainerError):
                explainer.build_cues("a", raw)
        for query in ({"token": "你", "nth": True}, {"token": "你", "within": [-1, 5]},
                      {"token": "你", "edge": "middle"}):
            with self.assertRaises(explainer.ExplainerError):
                explainer.find_cue(cues, query)


# Shared with tests/cues-runtime.mjs: the JS runtime must return the same values and error codes.
ANCHOR_TEXT = "甲说好。乙也说好。好"
UNALIGNED = {3, 8, 9}


def anchor_fixture():
    characters = [{"char": char, "aligned": index not in UNALIGNED,
                   "start": None if index in UNALIGNED else round(index * 0.2, 6),
                   "end": None if index in UNALIGNED else round(index * 0.2 + 0.1, 6)}
                  for index, char in enumerate(ANCHOR_TEXT)]
    cues = explainer.validate_cues({"schema_version": 1, "text": ANCHOR_TEXT, "characters": characters,
                                    "speech_intervals": []})
    sections = [{"anchor": "P001", "start": 0, "end": 0.5, "char_start": 0, "char_end": 4},
                {"anchor": "P002", "start": 0.8, "end": 1.5, "char_start": 4, "char_end": 9},
                {"anchor": "P003", "start": 0, "end": 0, "char_start": 9, "char_end": 10}]
    return cues, sections


ANCHOR_CASES = [
    ({"token": "好"}, "cue_ambiguous"),
    ({"anchor": "P002", "token": "好"}, 1.4),
    ({"anchor": "P002", "token": "说", "nth": 1}, 1.2),
    ({"anchor": "P002", "token": "说", "nth": 2}, "cue_not_found"),
    ({"anchor": "P001"}, 0),
    ({"anchor": "P002", "edge": "end"}, 1.5),
    ({"anchor": "P003"}, "anchor_unaligned"),
    ({"anchor": "P009"}, "anchor_not_found"),
    ({"token": "。", "within": [0, 5]}, "cue_not_found"),
    ({"token": "乙", "within": [0.8, 1]}, 0.8),
    # An explicit null is the same as leaving the field out, in Python and in the page runtime.
    ({"anchor": "P002", "token": "好", "nth": None}, 1.4),
    ({"token": "乙", "within": None, "anchor": None}, 0.8),
]


def overlap_fixture():
    """Valid alignment whose first character ends after the second: a [0, 3], b [1, 2]."""
    return explainer.validate_cues({"schema_version": 1, "text": "ab", "speech_intervals": [], "characters": [
        {"char": "a", "aligned": True, "start": 0, "end": 3}, {"char": "b", "aligned": True, "start": 1, "end": 2}]})


OVERLAP_CASES = [
    ({"token": "ab", "within": [0, 2]}, "cue_not_found"),
    ({"token": "ab", "within": [0, 3]}, 0),
    ({"token": "b", "within": [0, 2]}, 1),
]


class AnchorCueTests(unittest.TestCase):
    def test_within_holds_every_timed_character(self):
        for query, expected in OVERLAP_CASES:
            with self.subTest(query=query):
                if isinstance(expected, str):
                    with self.assertRaisesRegex(explainer.ExplainerError, expected):
                        explainer.find_cue(overlap_fixture(), query)
                else:
                    self.assertEqual(expected, explainer.find_cue(overlap_fixture(), query))

    def test_anchor_queries_match_the_shared_fixture(self):
        cues, sections = anchor_fixture()
        for query, expected in ANCHOR_CASES:
            with self.subTest(query=query):
                if isinstance(expected, str):
                    with self.assertRaisesRegex(explainer.ExplainerError, expected):
                        explainer.find_cue(cues, query, sections)
                else:
                    self.assertEqual(expected, explainer.find_cue(cues, query, sections))

    def test_anchor_errors_and_legacy_section_maps(self):
        cues, sections = anchor_fixture()
        with self.assertRaisesRegex(explainer.ExplainerError, "anchor_requires_section_map"):
            explainer.find_cue(cues, {"anchor": "P001"})
        with self.assertRaisesRegex(explainer.ExplainerError, "anchor_ambiguous"):
            explainer.find_cue(cues, {"anchor": "P001"}, sections + [sections[0]])
        legacy = {"sections": [{key: value for key, value in item.items() if not key.startswith("char_")}
                               for item in sections], "characters": cues["characters"]}
        self.assertEqual(1.4, explainer.find_cue(cues, {"anchor": "P002", "token": "好"}, legacy))
        self.assertEqual(0.8, explainer.find_cue(cues, {"anchor": "P002"}, legacy))
        with self.assertRaisesRegex(explainer.ExplainerError, "anchor_unaligned"):
            explainer.find_cue(cues, {"anchor": "P003"}, legacy)
        with self.assertRaises(explainer.ExplainerError):
            explainer.find_cue(cues, {"anchor": "P001", "nth": 1}, sections)

    def test_plan_cue_short_forms_and_tts_character_ranges(self):
        from visual_plan import VisualPlanError, plan_cue
        self.assertEqual({"anchor": "P003"}, plan_cue("P003"))
        self.assertEqual({"anchor": "P003", "token": "好"}, plan_cue("P003「好」"))
        self.assertEqual({"anchor": "P003", "token": "好", "nth": 2}, plan_cue("P003「好」#2"))
        self.assertEqual({"token": "好", "nth": 2}, plan_cue("好#2"))
        self.assertEqual({"anchor": "P003", "edge": "end"}, plan_cue('{"anchor":"P003","edge":"end"}'))
        for value in ('{"anchor":"P003","nth":2}', '{"anchor":"X1"}', '{"within":[0,1]}'):
            with self.subTest(value=value), self.assertRaises(VisualPlanError):
                plan_cue(value)
        import tts
        text = "甲说好。乙也说好。"
        rows = [{"anchor": "P001", "text": "甲说好。"}, {"anchor": "P002", "text": "乙也说好。"}]
        _, sections = tts.aligned_sections(text, rows, alignment(text), 2)
        self.assertEqual([(0, 4), (4, 9)], [(item["char_start"], item["char_end"]) for item in sections["sections"]])
        cues = explainer.build_cues(text, alignment(text))
        self.assertEqual(1.4, explainer.find_cue(cues, {"anchor": "P002", "token": "好"}, sections))


if __name__ == "__main__":
    unittest.main()
