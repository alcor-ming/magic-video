import json
from pathlib import Path
import unittest

from core.domain.timeline.compiler import compile_show
from core.domain.timeline.source import CompileError
from core.domain.timeline.timebase import playback_frame


ROOT = Path("packs/public/examples/lantern-contract")
SHOW, INTEGER, AUDIO = [(ROOT / name).read_text(encoding="utf-8")
                        for name in ("show.yaml", "show-integer.yaml", "alignment.yaml")]


def compile_pair(show=SHOW, audio=AUDIO):
    return compile_show(show, audio, "synth-v1")


class Timeline(unittest.TestCase):
    def test_minimal_contract(self):
        source = Path("contracts/show/minimal.yaml").read_text(encoding="utf-8")
        audio = "audioId: silent-v1\nsampleRate: 48000\nsamples: 1600\ncues: []"
        plan, report = compile_show(source, audio, "silent-v1")
        self.assertEqual(plan["edit"][0]["span"], (0, 1))
        self.assertEqual(report["positions"]["$.edit[0].span[1]"], 1)
        self.assertEqual(report["dependencies"], {})
        with self.assertRaisesRegex(CompileError, "merge"):
            compile_show(source.replace("[0, 1]", "[0, 0]"), audio, "silent-v1")

    def test_equivalence(self):
        for rate in ("30", "30000/1001"):
            with self.subTest(rate=rate):
                plan, report = compile_pair(SHOW.replace("fps: 30", "fps: " + rate))
                expected, numeric = compile_pair(INTEGER.replace("fps: 30", "fps: " + rate))
                self.assertEqual(plan, expected)
                self.assertEqual([item["span"] for item in plan["edit"]], [(0, 210), (210, 270), (270, 360)])
                self.assertEqual(plan["captions"][2]["span"], (195, 285))
                self.assertEqual(plan["stage"]["actions"]["lamp.glow"]["keys"][1]["frame"], 270)
                self.assertIn("$.edit[1].span[1]", report["dependencies"]["explain.end"])
                self.assertNotEqual(numeric, report)
                with self.assertRaises(TypeError):
                    plan["edit"][1]["span"] = (0, 1)
                for forbidden in ("audioTime", "@cue", "yaml", "312000", "synth-v1"):
                    self.assertNotIn(forbidden, json.dumps(plan, default=dict))

    def test_insertion_and_tail(self):
        for start, expected in ((326400, 219), (312000, 210)):
            audio = AUDIO.replace("start: 312000", f"start: {start}").replace("456000", "470400").replace("552000", "566400")
            plan, _ = compile_pair(audio=audio)
            self.assertEqual(plan["captions"][2]["span"], (expected - 15, 294))
            self.assertEqual(plan["edit"][1]["span"], (expected, 279))
            self.assertEqual([key["frame"] for key in plan["lighting"]], [0, 90, 135, expected, 279])
            self.assertEqual(plan["camera"][3]["frame"], 279)
            self.assertEqual(plan["stage"]["actions"]["lamp.glow"]["keys"][1]["frame"], 279)
            self.assertEqual(plan["stage"]["actions"]["host.handR"]["span"], (90, 165))

    def test_quantize_once_and_playback(self):
        audio = AUDIO.replace("start: 312000", "start: 312001")
        plan, _ = compile_pair(SHOW.replace("- 0.5s", "- 0.4s"), audio)
        self.assertEqual(plan["edit"][1]["span"], (211, 273))
        plan, _ = compile_pair(SHOW.replace("+ 15f", "+ 0.033s"), audio)
        self.assertEqual(plan["edit"][1]["span"][0], 196)
        self.assertEqual(playback_frame("6.50001", 30), 195)
        self.assertEqual(playback_frame("300", "30000/1001"), 8991)
        show = SHOW.replace("fps: 30", "fps: 30000/1001").replace("360", "9000")
        audio = AUDIO.replace("552000", "14414400")
        plan, _ = compile_pair(show, audio)
        self.assertEqual(plan["captions"][-1]["span"][1], 9000)
        self.assertEqual(plan["fps"], {"p": 30000, "q": 1001})

    def test_end_and_master_policy(self):
        self.assertEqual(compile_pair(SHOW.replace("frames: 360", 'end: "@cue:reveal.end + 15f"'))[0]["frames"], 360)
        plan, _ = compile_pair(SHOW.replace(", frames: 360", "").replace("frame: 345", "frame: 344").replace("360", "345"))
        self.assertEqual(plan["frames"], 345)

    def failure(self, show, audio, path, message, source="show.yaml"):
        with self.assertRaisesRegex(CompileError, message) as caught:
            compile_pair(show, audio)
        error = caught.exception
        self.assertEqual((error.source, error.path), (source, path))
        self.assertIn(f"{source}:{error.line} {path}", str(error))
        self.assertGreater(error.line, 0)
        return error

    def test_syntax_and_time_errors(self):
        for old, new, path, message in [
            ("fps: 30", "fps: 30, fps: 30", "$.canvas.fps", "duplicate"),
            ("fps: 30", "fps: 30, extra: 1", "$.canvas.extra", "unknown"),
            ("frames: 360", 'frames: 360, end: "@cue:lift.end"', "$.canvas.end", "exclusive"),
            ("frames: 360", "frames: 9007199254740992", "$.canvas.frames", "safe integer"),
            ("frames: 360", "frames: 340", "$.canvas.frames", "truncates"),
            ("[90, 165]", "[90.0, 165]", "$.stage.actions[0].span[0]", "integer"),
            ("[90, 165]", "[-1, 165]", "$.stage.actions[0].span[0]", "integer"),
            ("[90, 165]", '["@word:one.start", 165]', "$.stage.actions[0].span[0]", "word alignment"),
            ("[90, 165]", '["@cue:bad.end", 165]', "$.stage.actions[0].span[0]", "unknown cue"),
            ("[90, 165]", '["@cue:intro.start - 0.001s", 165]', "$.stage.actions[0].span[0]", "outside"),
            ("[90, 165]", '["@cue:intro.start + 1f + 2f", 165]', "$.stage.actions[0].span[0]", "TimeRef"),
            ("[90, 165]", '["@cue:intro.start + 0.001s", 1]', "$.stage.actions[0].span[1]", "merge"),
            ("frame: 135", "frame: 90", "$.lighting[2].frame", "increase"),
            ("frame: 345", "frame: 360", "$.camera[4].frame", "outside"),
        ]:
            with self.subTest(new=new):
                error = self.failure(SHOW.replace(old, new), AUDIO, path, message)
                self.assertIn(old, SHOW.splitlines()[error.line - 1])
        for token in ("&x 1", "*x", "2026-12-12", "!!python", "@cue:intro.end", "1+1"):
            self.failure(SHOW.replace("frames: 360", "frames: " + token), AUDIO, "$.canvas.frames", "unsafe")
        self.failure(SHOW + "id: second\n", AUDIO, "$.id", "duplicate")

    def test_structure_errors(self):
        for old, new, path, message in [
            ("[210, 270]", "[211, 270]", "$.edit[1].span[0]", "gap"),
            ("[210, 270]", "[209, 270]", "$.edit[1].span[0]", "overlap"),
            ("[270, 360]", "[270, 359]", "$.edit[2].span[1]", "gap"),
            ("sourceIn: 0", "sourceIn: 61", "$.edit[1].sourceIn", "overflow"),
            ("page: lantern-cutaway", "page: missing", "$.edit[1].page", "missing page"),
            ("aim: host.eyes", "aim: host.nose", "$.camera[0].aim", "anchor"),
            ("parent: host.handR", "parent: lamp.wick", "$.stage.nodes[1].parent", "cycle"),
            ("asset: paper-host", "asset: missing", "$.stage.nodes[0].asset", "missing actor"),
            ("id: lamp,", "id: host,", "$.stage.nodes[1].id", "duplicate"),
            ("target: lamp.glow", "target: host.handR", "$.stage.actions[1].keys", "unknown"),
        ]:
            with self.subTest(new=new):
                self.failure(INTEGER.replace(old, new), AUDIO, path, message)
        dup_glow = INTEGER.replace(
            "    - {target: lamp.glow, keys: [{frame: 210, value: 0}, {frame: 270, value: 1}]}",
            "    - {target: lamp.glow, keys: [{frame: 210, value: 0}, {frame: 270, value: 1}]}\n"
            "    - {target: lamp.glow, keys: [{frame: 280, value: 1}, {frame: 300, value: 0}]}",
        )
        self.failure(dup_glow, AUDIO, "$.stage.actions[2].target", "duplicate")

    def test_multistep_stage_actions(self):
        multi = SHOW.replace(
            "    - {target: host.handR, span: [90, 165], delta: [0.22, 0.46, 0.16], after: hold}",
            "    - {target: host.handR, span: [30, 60], delta: [0.1, 0.2, 0], after: reset}\n"
            "    - {target: host.handR, span: [60, 120], delta: [0.22, 0.46, 0.16], after: hold}\n"
            '    - {target: host.handR, span: ["@cue:explain.end - 0.5s", "@cue:reveal.start + 30f"], delta: [-0.22, -0.46, -0.16], after: hold}',
        )
        plan, report = compile_pair(multi, AUDIO)
        channel = plan["stage"]["actions"]["host.handR"]
        self.assertEqual(channel["target"], "host.handR")
        self.assertEqual([ev["span"] for ev in channel["events"]], [(30, 60), (60, 120), (270, 315)])
        self.assertEqual([ev["after"] for ev in channel["events"]], ["reset", "hold", "hold"])
        self.assertEqual(report["positions"]["$.stage.actions[2].span[0]"], 270)
        self.assertIn("$.stage.actions[2].span[0]", report["dependencies"]["explain.end"])
        overlap = SHOW.replace(
            "    - {target: host.handR, span: [90, 165], delta: [0.22, 0.46, 0.16], after: hold}",
            "    - {target: host.handR, span: [90, 165], delta: [0.1, 0.1, 0], after: hold}\n"
            "    - {target: host.handR, span: [164, 190], delta: [-0.1, -0.1, 0], after: hold}",
        )
        self.failure(overlap, AUDIO, "$.stage.actions[1].span[0]", "overlapping")
        unordered = SHOW.replace(
            "    - {target: host.handR, span: [90, 165], delta: [0.22, 0.46, 0.16], after: hold}",
            "    - {target: host.handR, span: [120, 165], delta: [0.1, 0.1, 0], after: hold}\n"
            "    - {target: host.handR, span: [30, 60], delta: [-0.1, -0.1, 0], after: hold}",
        )
        self.failure(unordered, AUDIO, "$.stage.actions[1].span[0]", "out-of-order")
        held = (multi.replace("  set: window-theatre", "  clock: holdOnPage\n  set: window-theatre")
                .replace('  - {frame: "@cue:explain.start + 15f", preset: dusk}\n', "")
                .replace('frame: "@cue:explain.start + 15f", value: 0', "frame: 180, value: 0"))
        held_plan, _ = compile_pair(held, AUDIO)
        self.assertEqual([ev["span"] for ev in held_plan["stage"]["actions"]["host.handR"]["events"]],
                         [(30, 60), (60, 120), (210, 255)])
        inside_pause = (INTEGER.replace("  set: window-theatre", "  clock: holdOnPage\n  set: window-theatre")
                        .replace("  - {frame: 210, preset: dusk}\n", "")
                        .replace("frame: 210, value: 0", "frame: 180, value: 0")
                        .replace(
                            "    - {target: host.handR, span: [90, 165], delta: [0.22, 0.46, 0.16], after: hold}",
                            "    - {target: host.handR, span: [90, 120], delta: [0.1, 0.1, 0], after: hold}\n"
                            "    - {target: host.handR, span: [220, 250], delta: [-0.1, -0.1, 0], after: hold}",
                        ))
        self.failure(inside_pause, AUDIO, "$.stage.actions[1].span", "pause")

    def test_caption_overlap_hidden_by_rounding(self):
        audio = AUDIO.replace("start: 312000", "start: 310401").replace(
            "speaker: mei, text: lineThree", "speaker: lin, text: lineThree")
        for order in ("lift, explain", "explain, lift"):
            with self.subTest(order=order):
                show = SHOW.replace("lift, explain", order)
                self.failure(show, audio, "$.cues[2].start", "simultaneous captions unsupported", "alignment.yaml")

    def test_alignment_errors(self):
        for old, new, path, message in [
            ("synth-v1", "obsolete", "$.audioId", "re-align"),
            ("id: explain", "id: lift", "$.cues[2].id", "duplicate"),
            ("start: 312000", "start: 310000", "$.cues[2].start", "simultaneous"),
            ("312000, end: 456000", "312001, end: 312002", "$.cues[2].end", "merge"),
        ]:
            with self.subTest(new=new):
                self.failure(INTEGER, AUDIO.replace(old, new), path, message, "alignment.yaml")
