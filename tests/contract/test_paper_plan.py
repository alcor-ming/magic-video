import unittest
from contracts.generation.canonical import ContractError
from core.domain.work.plan import performance


class PaperSpeech(unittest.TestCase):
    def test_sample_clock(self):
        plan = dict(fps=dict(p=30000, q=1001), speakers={"mei": "left", "lin": "right"},
                    edit=[dict(primarySurface=dict(kind="Stage"), span=[0, 90])], captions=[])
        table = dict(sampleRate=48000, cues=[
            dict(speaker="mei", start=0, end=4800, chars=[
                dict(aligned=True, start=0, end=1), dict(aligned=True, start=1, end=3200), dict(aligned=False)]),
            dict(speaker="lin", start=4800, end=11200)])
        cast = dict(mei="a", lin="b")
        with self.assertRaisesRegex(ContractError, "voiceEnvelope"):
            performance(plan, table, cast, {})
        plan["voiceEnvelope"] = dict(stepSamples=1600, rms=[6000, 6000, 6000, 255, 2000, 2000, 2000])
        turns, voiced, keys = performance(plan, table, cast, {})
        self.assertEqual(turns[1]["span"], [3, 7])
        self.assertEqual(voiced, [dict(node="a", mouth=2, span=[0, 2]), dict(node="b", mouth=1, span=[4, 5]),
                                  dict(node="b", mouth=2, span=[5, 6]), dict(node="b", mouth=1, span=[6, 7])])
        self.assertEqual([k["frame"] for k in keys], [0, 4, 7])
        self.assertEqual(keys[-1]["from"], dict(a=.5, b=.5))
        self.assertFalse(performance(plan, table, cast, dict(enabled=False))[2])
        table["cues"][1]["start"] = 4700
        with self.assertRaisesRegex(ContractError, "start"):
            performance(plan, table, cast, {})

    def test_gap_threshold_in_original_samples(self):
        plan = dict(fps=dict(p=30, q=1), speakers={"mei": "left", "lin": "right"},
                    edit=[dict(primarySurface=dict(kind="Stage"), span=[0, 60])],
                    voiceEnvelope=dict(stepSamples=1600, rms=[6000]*60))
        for gap in (16799, 16800):
            table = dict(sampleRate=48000, cues=[dict(speaker="mei", start=0, end=4800),
                                                 dict(speaker="lin", start=4800+gap, end=32000)])
            _, _, keys = performance(plan, table, dict(mei="a", lin="b"), {})
            self.assertEqual(any(k["frame"] == 3 for k in keys), gap == 16800)

    def test_binding_conflicts_and_immutable_source(self):
        from core.domain.timeline.compiler import compile_show
        from core.domain.work.plan import bind_paper
        from tests.contract.test_timeline_j2 import INTEGER
        table = dict(audioId="test", sampleRate=48000, samples=552000, cues=[])
        show = INTEGER.replace("[intro, lift, explain, reveal]", "[]").replace("handR", "flipY")
        show = show.replace("[1.05, 1.18, 0.14]", "[0, 0, 0]").replace("parent: host.flipY", "parent: host.eyes")
        plan, _ = compile_show(show, table, "test")
        uri = "asset://work/sheet"
        host = dict(uri=uri, height=1, receiver="floor", feet=[[32, 120], [64, 120]], visibleBounds=[8, 8, 88, 120],
                    headBox=[.1, .1, .9, .6], faceBox=[.2, .2, .8, .5],
                    faceMetrics=dict(eyeBox=[.3, .25, .7, .35], foreheadY=.2, chinY=.5))
        spec = dict(actors={"paper-host": host}, props={"red-lantern": dict(uri=uri, height=1, feet=[[32, 120]],
                    visibleBounds=[8, 8, 88, 120])}, stages={"window-theatre": dict(type="paper-stage",
                    receivers=[dict(id="floor")], layers=[dict(id="wall")])})
        with self.assertRaisesRegex(ContractError, "flipY.delta"):
            bind_paper(spec, plan, table)
        valid, _ = compile_show(show.replace("[0.22, 0.46, 0.16]", "[0, 180, 0]"), table, "test")
        compiled = bind_paper(spec, valid, table)
        self.assertNotIn("paper", valid["stage"])
        self.assertNotIn(uri, str(compiled["stage"]["paper"]))
        self.assertFalse(compiled["stage"]["paper"]["voiced"])
        spec["stages"]["window-theatre"]["shots"] = [dict(frame=0, lead="host")]
        with self.assertRaisesRegex(ContractError, "shots"):
            bind_paper(spec, valid, table)

    def test_paper_timerefs_and_multi_actions(self):
        import copy
        import json
        from core.domain.timeline.compiler import compile_show
        from core.domain.work.plan import bind_paper
        from tests.contract.test_timeline_j2 import INTEGER

        def make_table(shift=0):
            chars = [
                dict(c="纸", aligned=True, start=48000 + shift, end=72000 + shift),
                dict(c="灯", aligned=True, start=72000 + shift, end=96000 + shift),
                dict(c="。", aligned=False),
            ]
            return dict(
                audioId="test", sampleRate=48000, samples=552000,
                lines=dict(lineOne="纸灯。"),
                cues=[dict(id="intro", speaker="mei", text="lineOne", start=48000 + shift, end=96000 + shift,
                           chars=chars, words=[dict(id="lamp", range=[0, 2]), dict(id="punct", range=[2, 3])])]
            )

        show = INTEGER.replace("fps: 30", "fps: 30000/1001").replace("[intro, lift, explain, reveal]", "[]")
        show = show.replace("handR: [1.05, 1.18, 0.14]", "handR: [1.05, 1.18, 0.14], flipY: [0, 0, 0], popUp: [0, 0, 0]")
        show = show.replace(
            "    - {target: host.handR, span: [90, 165], delta: [0.22, 0.46, 0.16], after: hold}",
            "    - {target: host.flipY, span: [10, 30], delta: [0, 180, 0], after: hold}\n"
            "    - {target: host.flipY, span: [40, 60], delta: [0, -180, 0], after: hold}\n"
            "    - {target: host.popUp, span: [10, 25], delta: [90, 0, 0], after: hold}\n"
            "    - {target: host.popUp, span: [70, 85], delta: [-90, 0, 0], after: hold}\n"
            "    - {target: host.popUp, span: [100, 115], delta: [90, 0, 0], after: hold}",
        )
        uri = "asset://work/sheet"
        mouth = dict(halfUri=uri, openUri=uri)
        rig = dict(baseUri=uri, rect=[10, 10, 20, 20], mouth=mouth,
                   expressions=dict(smile=dict(uri=uri, mouth=mouth)))
        base_actor = dict(uri=uri, height=1, receiver="floor", feet=[[32, 120], [64, 120]], visibleBounds=[8, 8, 88, 120],
                          headBox=[.1, .1, .9, .6], faceBox=[.2, .2, .8, .5],
                          faceMetrics=dict(eyeBox=[.3, .25, .7, .35], foreheadY=.2, chinY=.5), faceRig=rig)
        state = dict(uri=uri, height=1, feet=[[32, 120], [64, 120]], visibleBounds=[8, 8, 88, 120],
                     headBox=[.1, .1, .9, .6], faceBox=[.2, .2, .8, .5],
                     faceMetrics=dict(eyeBox=[.3, .25, .7, .35], foreheadY=.2, chinY=.5), faceRig=rig,
                     span=["@cue:intro.start", "@word:intro.lamp.end + 10f"])
        prop = dict(uri=uri, height=1, feet=[[32, 120]], visibleBounds=[8, 8, 88, 120],
                    states=[dict(uri=uri, height=1, feet=[[32, 120]], visibleBounds=[8, 8, 88, 120],
                                 span=["@word:intro.lamp.start + 5f", "@cue:intro.end"])])
        beat = dict(node="host", expression="smile", mixFrames=3,
                    span=["@word:intro.lamp.start + 2f", "@word:intro.lamp.end + 4f"])
        spec = dict(actors={"paper-host": dict(base_actor, speakerId="mei", states=[state])},
                    props={"red-lantern": prop},
                    stages={"window-theatre": dict(type="paper-stage", receivers=[dict(id="floor")],
                                                   layers=[dict(id="wall")], beats=[beat])})
        snapshot = copy.deepcopy(spec)
        env = dict(sampleRate=48000, stepSamples=480, rms=[4000] * 1200)
        t0 = make_table(0)
        plan0, report0 = compile_show(show, t0, "test")
        compiled0 = bind_paper(spec, dict(plan0, voiceEnvelope=env), t0, report=report0)
        self.assertEqual(spec, snapshot)
        self.assertNotIn("@cue", json.dumps(compiled0, default=dict))
        self.assertNotIn("@word", json.dumps(compiled0, default=dict))
        self.assertEqual(compiled0["stage"]["paper"]["actors"]["host"]["poses"][1]["span"], [30, 70])
        self.assertEqual(compiled0["stage"]["paper"]["actors"]["host"]["beats"][0]["span"], [32, 64])
        self.assertEqual(compiled0["stage"]["paper"]["props"]["lamp"]["poses"][1]["span"], [35, 60])
        self.assertIn("$.actors.paper-host.states[0].span[0]", report0["dependencies"]["intro.start"])
        self.assertIn("$.stages.window-theatre.beats[0].span[0]", report0["dependencies"]["intro.lamp.start"])

        t1 = make_table(14400)  # +0.3s shift
        plan1, _ = compile_show(show, t1, "test")
        compiled1 = bind_paper(spec, dict(plan1, voiceEnvelope=env), t1)
        self.assertEqual(compiled1["stage"]["paper"]["actors"]["host"]["poses"][1]["span"], [39, 79])
        self.assertEqual(compiled1["stage"]["paper"]["actors"]["host"]["beats"][0]["span"], [41, 73])
        self.assertEqual(compiled1["stage"]["paper"]["props"]["lamp"]["poses"][1]["span"], [44, 69])

        # Reject invalid TimeRefs, resolved conflicts, short beat mixFrames, and illegal popUp accumulation.
        bad_cases = [
            (lambda s: s["actors"]["paper-host"]["states"][0].__setitem__("span", ["@cue:missing.start", 50]), "span[0]"),
            (lambda s: s["actors"]["paper-host"]["states"][0].__setitem__("span", ["@word:intro.punct.start", 50]), "span[0]"),
            (lambda s: s["actors"]["paper-host"]["states"].append(dict(state, span=[65, 90])), "states[1].span"),
            (lambda s: s["stages"]["window-theatre"]["beats"][0].__setitem__("span", ["@cue:intro.start", "@cue:intro.start + 5f"]), "mixFrames"),
            (lambda s: s["stages"]["window-theatre"]["beats"][0].__setitem__("span", ["@cue:intro.start - 5f", "@cue:intro.end"]), "beats[0].span"),
        ]
        for mutate, regex in bad_cases:
            bad = copy.deepcopy(spec)
            mutate(bad)
            with self.subTest(regex=regex), self.assertRaisesRegex(ContractError, regex.replace("[", r"\[").replace("]", r"\]")):
                bind_paper(bad, dict(plan0, voiceEnvelope=env), t0)

        bad_popup, _ = compile_show(show.replace("delta: [-90, 0, 0]", "delta: [30, 0, 0]"), t0, "test")
        with self.assertRaisesRegex(ContractError, r"popUp\.events\[1\]\.delta"):
            bind_paper(spec, dict(bad_popup, voiceEnvelope=env), t0)

        layered = copy.deepcopy(spec)
        layered["stages"]["window-theatre"] = dict(type="layered-stage", layers=[dict(id="wall")])
        with self.assertRaisesRegex(ContractError, r"states\[0\]\.span"):
            bind_paper(layered, dict(plan0, voiceEnvelope=env), t0)
