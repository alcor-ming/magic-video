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
