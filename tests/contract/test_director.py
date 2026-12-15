from fractions import Fraction
from math import ceil
import unittest

from core.domain.timeline.source import CompileError
from .test_karaoke import compile_lines, cue, INTEGER
from .test_timeline_j2 import compile_pair


SHELL = "shell: {shellRef: club, left: mei, right: lin}"
PLAIN = INTEGER.replace(", portrait: {speakerId: mei, assetHandle: mei, identifiesSpeaker: true}", "")
CUTS = PLAIN.replace("  - {id: lin, side: right}", "  - {id: lin, side: right}\n  - {id: guest, side: right}").replace(
    "  - {span: [210, 270]", """  - {span: [210, 220], surface: B, id: chat, page: lantern-cutaway, sourceIn: 0}
  - {span: [220, 230], surface: B, id: more, page: lantern-cutaway, sourceIn: 2}
  - {span: [230, 250], surface: B, id: alt, page: lantern-cutaway, sourceIn: 0, shell: {shellRef: club, left: mei, right: guest}}
  - {span: [250, 270], shell: false""") + "\n"+SHELL


class Director(unittest.TestCase):
    def test_runs(self):
        plan, _ = compile_pair(CUTS)
        self.assertEqual([(r["speakerId"], r["span"], r["enter"], r["exit"]) for r in plan["shellRuns"]], [
            ("mei", (210, 250), (210, 216), (244, 250)),
            ("lin", (210, 230), (210, 216), (224, 230)),
            ("guest", (230, 250), (230, 236), (244, 250))])
        self.assertNotIn("shell", plan["edit"][-2])
        for show in (INTEGER+"\n"+SHELL, CUTS.replace("right: lin", "right: mei"), CUTS.replace("left: mei", "left: no")):
            with self.assertRaises(CompileError):
                compile_pair(show)

    def test_rational_clock_propagates_through_word_and_cue(self):
        for fps in ("30", "30000/1001"):
            for shift in (0, 300):
                anchor = 7021+shift
                row = dict(cue("line", anchor, "字", 1200), words=[dict(id="hit", range=[0, 1])])
                plan, report = compile_lines(row, fps=fps, show=INTEGER+"""
beats:
  - {beatId: push, sceneId: paper, action: insert, anchor: "@word:line.hit.start + 2f", sfxEvent: pop, evidenceRefs: [lab], readWindow: ["@word:line.hit.start + 0.3s", "@cue:line.end"]}
""")
                start = ceil(Fraction(anchor, 1000)*Fraction(fps))
                beat = plan["beats"][0]
                self.assertEqual(beat["anchor"], start+2)
                self.assertEqual(beat["evidenceRefs"], ("lab",))
                self.assertEqual(beat["readWindow"], tuple(ceil(Fraction(anchor+n, 1000)*Fraction(fps)) for n in (300, 1200)))
                self.assertEqual(plan["sfxEvents"][0]["frame"], start+2)
                self.assertEqual(report["positions"]["$.beats[0].anchor"], start+2)
                self.assertEqual(report["dependencies"]["line.hit.start"],
                                 ["$.beats[0].anchor", "$.beats[0].readWindow[0]"])
                self.assertIn("$.beats[0].readWindow[1]", report["dependencies"]["line.end"])

    def test_page_anchor(self):
        for screen, start in (("other", 215), ("section", 209), ("section", 270)):
            with self.assertRaisesRegex(CompileError, "outside page"):
                compile_pair(PLAIN+f"\nbeats:\n  - {{beatId: a, action: cut, anchor: {start}, screenIds: [{screen}]}}")

    def test_opening_and_physical_card(self):
        show = INTEGER+"""
beats:
  - {beatId: hook, action: hook-burst, intent: pop, anchor: 45, duration: 15}
  - {beatId: a, cardId: tag, action: draw, anchor: 104, duration: 7}
  - {beatId: b, cardId: tag, action: place, anchor: 111, duration: 4, readWindow: [115, 133]}
  - {beatId: c, cardId: tag, action: stamp, anchor: 133, duration: 3, readWindow: [136, 159], sfxEvent: thud}
  - {beatId: d, cardId: tag, action: sweep, anchor: 160}
"""
        self.assertEqual(compile_pair(show)[0]["sfxEvents"][0]["frame"], 133)
        for a, b in [("45,", "46,"), ("intent: pop", "intent: point"), ("anchor: 111", "anchor: 110"),
                     ("action: place", "action: sweep"), ("[115,", "[114,"), ("159]", "161]"),
                     ("beatId: d", "beatId: a"), ("anchor: 160", "anchor: 360"), ("cardId: tag", "bad: a")]:
            with self.subTest(b=b), self.assertRaises(CompileError):
                compile_pair(show.replace(a, b))
        with self.assertRaisesRegex(CompileError, "incomplete"):
            compile_pair(show[:show.index("  - {beatId: d")])
