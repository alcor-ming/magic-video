from copy import deepcopy
from fractions import Fraction
from math import ceil
import unittest

from core.domain.timeline.captions import width
from core.domain.timeline.compiler import compile_show
from core.domain.timeline.source import CompileError
from .test_timeline_j2 import INTEGER


def cue(name, start, text, step=100, speaker="mei"):
    chars = []
    cursor = start
    for c in text:
        if c in "，。！ ":
            chars.append(dict(char=c, aligned=False))
        else:
            chars.append(dict(c=c, aligned=True, start=cursor, end=cursor+step))
            cursor += step
    return dict(id=name, speaker=speaker, text="lineOne", start=start, end=cursor, chars=chars)


def compile_lines(*cues, fps="30", show=INTEGER, visible=None, frames=360):
    names = visible if visible is not None else [x["id"] for x in cues]
    show = show.replace("[intro, lift, explain, reveal]", "[" + ", ".join(names) + "]")
    show = show.replace("fps: 30", f"fps: {fps}").replace("360", str(frames))
    table = dict(audioId="test", sampleRate=1000, samples=max(x["end"] for x in cues), cues=list(cues))
    return compile_show(show, table, "test")


def text(line):
    return "".join(r["text"] for r in line["runs"])


class Karaoke(unittest.TestCase):
    def test_turns_follow_effective_side(self):
        rows = [cue(name, i*1000, name, 900) for i, name in enumerate("abcd")]
        visible = ["a", "{cue: b, side: right}", "{cue: c, side: right}", "d"]
        for detailed in (True, False):
            if not detailed:
                for row in rows:
                    del row["chars"]
            plan, _ = compile_lines(*rows, visible=visible)
            self.assertEqual([line["side"] for line in plan["captions"]], ["left", "right", "right", "left"])
            self.assertEqual([(p["on"], p["side"]) for p in plan["speakerPlates"]],
                             [(0, "left"), (30, "right"), (90, "left")])
            plain, _ = compile_lines(*rows)
            self.assertTrue(all("side" not in line for line in plain["captions"]))
            self.assertEqual("speakerPlates" in plain, detailed)
        a, b = cue("a", 0, "A", 300), cue("b", 300, "B", 500)
        merged, _ = compile_lines(a, b, visible=["a", "{cue: b, side: left}"])
        self.assertEqual(merged["captions"][0]["anchorIds"], ("a", "b"))
        with self.assertRaisesRegex(CompileError, "CAPTION_TIMING_CONFLICT anchor=a "):
            compile_lines(a, b, visible=visible[:2])

    def test_override_fields(self):
        for item, key in [("{cue: a}", "side"), ("{side: left}", "cue"),
                          ("{cue: a, side: center}", "side"), ("{cue: a, side: right, extra: 1}", "extra"),
                          ("{cue: absent, side: left}", "cue")]:
            with self.subTest(item=item), self.assertRaises(CompileError) as caught:
                compile_lines(cue("a", 0, "A"), visible=[item])
            self.assertEqual(caught.exception.path, "$.captions[0]." + key)

    def test_word_offsets_and_dependencies(self):
        row = cue("intro", 201, "，甲乙。", 300)
        row["words"] = [dict(id="w", range=[0, 4])]
        for rate in ("30", "30000/1001"):
            show = INTEGER.replace("[90, 165]", '["@word:intro.w.start + 0.3s", "@word:intro.w.end - 1f"]')
            plan, report = compile_lines(row, fps=rate, show=show)
            span = (ceil(Fraction(501, 1000)*Fraction(rate)), ceil(Fraction(801, 1000)*Fraction(rate))-1)
            self.assertEqual(plan["stage"]["actions"]["host.handR"]["span"], span)
            self.assertEqual(report["dependencies"]["intro.w.start"], ["$.stage.actions[0].span[0]"])
            shifted = cue("intro", 501, "，甲乙。", 300)
            shifted["words"] = row["words"]
            plain, _ = compile_lines(shifted, fps=rate, show=show.replace(" + 0.3s", ""))
            self.assertEqual(plain["stage"]["actions"]["host.handR"]["span"][0], span[0])
            runs = plan["captions"][0]["runs"]
            self.assertEqual(runs[0]["highlightFrame"], runs[1]["highlightFrame"])
            self.assertEqual(runs[-1]["highlightFrame"], span[1]+1)

    def test_word_errors(self):
        show = INTEGER.replace("[90, 165]", '["@word:a.w.start", 165]')
        for words, reason in [([], "word alignment"), ([dict(id="z", range=[0, 1])], "unknown word"),
                              ([dict(id="w", range=[1, 2])], "no aligned time")]:
            row = dict(cue("a", 0, "甲，乙"), words=words)
            with self.assertRaisesRegex(CompileError, reason) as caught:
                compile_lines(row, show=show)
            self.assertEqual(caught.exception.path, "$.stage.actions[0].span[0]")
        row = cue("a", 0, "甲乙")
        for change, path in [
            (dict(words=[dict(id="w", range=[0, 3])]), "words[0].range"),
            (dict(words=[dict(id="w", range=[0, 1]), dict(id="w", range=[1, 2])]), "words[1].id"),
            (dict(chars=[dict(c="甲", aligned=False)]), "chars[0].aligned"),
            (dict(chars=[dict(c="！", aligned=False)]), "chars"),
            (dict(chars=[row["chars"][0], dict(row["chars"][1], start=99)]), "chars[1].start"),
        ]:
            with self.assertRaises(CompileError) as caught:
                compile_lines(dict(row, **change))
            self.assertEqual(caught.exception.path, "$.cues[0]." + path)

    def test_width_breaks_and_tail(self):
        self.assertEqual(width(" 字A"), 188)
        for value, first in [("甲"*16, 16), ("甲"*14 + " AAB乙丙", 17), ("甲"*9 + "，" + "乙"*11, 9)]:
            lines = compile_lines(cue("a", 0, value))[0]["captions"]
            self.assertEqual(len(text(lines[0])), first)
            self.assertEqual("".join(map(text, lines)), value)
            self.assertTrue(all(width(text(line)) <= 1600 for line in lines))
        row = cue("a", 0, "甲"*19)
        row["end"] += 200
        for item in row["chars"][10:]:
            item["start"] += 200
            item["end"] += 200
        lines = compile_lines(row)[0]["captions"]
        self.assertEqual([len(text(x)) for x in lines], [10, 9])
        self.assertEqual(lines[0]["span"], (0, 36))
        self.assertEqual(lines[1]["span"], (36, 77))

    def test_complete_cue_beats_an_internal_pause(self):
        first = cue("a", 0, "甲，乙", 900)
        second = cue("b", 2500, "丙", 200)
        lines = compile_lines(first, second)[0]["captions"]
        self.assertEqual([text(x) for x in lines], ["甲，乙", "丙"])
        self.assertEqual([r["highlightFrame"] for r in lines[0]["runs"]], [0, 27, 27])
        self.assertEqual(lines[0]["span"], (0, 68))

    def test_silence_merge_reverse_dp_and_switch(self):
        self.assertEqual(compile_lines(cue("a", 0, "甲"))[0]["captions"][0]["span"], (0, 24))
        a, b = cue("a", 0, "甲。", 300), cue("b", 300, "乙", 500)
        line, = compile_lines(a, b)[0]["captions"]
        self.assertEqual((line["anchorIds"], text(line)), (("a", "b"), "甲。乙"))
        for rate in ("30", "30000/1001"):
            # Greedy 16+1 and any whole-screen merge fail. Only a suffix-aware cut works.
            turn = cue("a", 0, "甲"*17)
            next_turn = cue("b", 1700, "乙", 1000, "lin")
            plan, _ = compile_lines(turn, next_turn, fps=rate)
            self.assertEqual([len(text(x)) for x in plan["captions"]], [9, 8, 1])
            self.assertTrue(all(x["span"][1]-x["span"][0] >= 24 for x in plan["captions"]))
        for other in [dict(b, speaker="lin"), dict(b, id="hidden")]:
            with self.assertRaisesRegex(CompileError, "CAPTION_TIMING_CONFLICT anchor=a text=.*甲。.*duration=0.300"):
                compile_lines(a, other, visible=["a"] if other["id"] == "hidden" else None)
        # 0.8 seconds fits in raw samples but spans only 23 frames at this phase.
        row = cue("a", 1, "字", 800)
        with self.assertRaisesRegex(CompileError, "CAPTION_TIMING_CONFLICT"):
            compile_lines(row, cue("b", 801, "乙", 500, "lin"), fps="29")

    def test_gap_threshold_before_rounding_hold_and_hidden(self):
        rows = [cue("a", 0, "A", 1550), cue("b", 2990, "B", 560), cue("c", 5000, "C", 900)]
        before = deepcopy(rows)
        plan, _ = compile_lines(*rows)
        plate, = plan["speakerPlates"]
        self.assertEqual((plate["on"], plate["off"], plate["gaps"]), (0, 191, ((120, 150),)))
        self.assertEqual(rows, before)
        show = INTEGER.replace("side: left", "side: left, hold: 2.5")
        plan, _ = compile_lines(*rows, show=show)
        self.assertEqual(plan["speakerPlates"][0]["off"], 120)
        plan, _ = compile_lines(*rows, visible=[])
        self.assertNotIn("speakerPlates", plan)
        self.assertFalse(plan["captions"])
