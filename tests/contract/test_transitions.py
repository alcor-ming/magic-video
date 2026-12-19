from copy import deepcopy
from importlib import import_module
import unittest

from contracts.generation.canonical import ContractError
from core.domain.timeline.compiler import compile_show
from core.domain.timeline.source import CompileError, Source
from core.domain.work.plan import bind_paper
from .test_timeline_j2 import INTEGER, AUDIO


def show():
    data = Source(INTEGER, "input").data
    data["stage"]["clock"] = "holdOnPage"
    data["stage"]["nodes"][1].pop("parent")
    data["stage"]["actions"][0]["span"] = [80, 345]
    data["stage"]["actions"][1]["keys"] = [dict(frame=0, value=0), dict(frame=345, value=1)]
    data["camera"] = [dict(data["camera"][0], up=[0, 1, .1], ease="hermite")]
    data["lighting"] = data["lighting"][:1]
    page = dict(surface="B", page="lantern-cutaway")
    portal = dict(kind="portal", carrier="lamp.screen")
    data["edit"] = [
        dict(span=[0, 210], surface="A"),
        dict(page, id="first", sourceIn=12, span=[210, 240],
             via=dict(portal, span=[150, 210], path=dict(mode="pivot", prerollFrames=12))),
        dict(page, id="second", sourceIn=0, span=[240, 270], via=dict(kind="disc", span=[232, 249])),
        dict(span=[270, 360], surface="A", via=dict(portal, span=[270, 318], path=dict(mode="reverse")))]
    return data


def compile_data(data):
    return compile_show(deepcopy(data), AUDIO, "synth-v1")[0]


class Transitions(unittest.TestCase):
    def test_clock_union_and_crossing_action(self):
        data = show()
        plan = compile_data(data)
        self.assertEqual(plan["stage"]["hold"], ((150, 318),))
        self.assertEqual(plan["stage"]["prefix"], (0, 168))
        self.assertEqual(plan["stage"]["actions"]["host.handR"]["span"], (80, 177))
        self.assertEqual(plan["stage"]["actions"]["lamp.glow"]["keys"][1]["frame"], 177)
        self.assertEqual(plan["captions"][2]["span"], (195, 285))
        data["stage"]["clock"] = "continuous"
        self.assertEqual(compile_data(data)["stage"]["actions"]["host.handR"]["span"], (80, 345))

    def test_camera_basis_at_action_key(self):
        data = show()
        host, lamp = data["stage"]["nodes"]
        host.update(at=[-1, 0, 0], pivots=dict(handR=[1, 1, 0], move=[0, 0, 0]))
        lamp.update(parent="host.handR", at=[0, 1, -1], pivots=dict(wick=[1, 0, 0]))
        data["stage"]["actions"] = [
            dict(target="host.handR", span=[120, 348], delta=[2, 0, 0], after="hold"),
            dict(target="host.move", span=[0, 80], delta=[0, 1, 0], after="hold"),
            dict(target="lamp.wick", span=[0, 80], delta=[3, 0, 0], after="reset")]
        data["camera"][0]["aim"] = "host.handR"
        key = dict(frame=318, eye=[2, 3, 4], aim="lamp.wick", fovY=44)
        data["camera"].append(key)
        data["lighting"].append(dict(frame=340, preset="night"))
        plan = compile_data(data)
        self.assertEqual((plan["camera"][1]["frame"], plan["lighting"][1]["frame"]), (150, 172))
        # The pause freezes the hand halfway. The world wick is [2, 3, -1].
        for up in ([0, 0, 1], [0, 0, -1], [0, 0, 0], [0, 1e-9, 0], [0, 1e-4, 10]):
            key["up"] = up
            with self.subTest(up=up), self.assertRaises(CompileError) as caught:
                compile_data(data)
            self.assertEqual(caught.exception.path, "$.camera[1].up")
        key["up"] = [0, .00011, 10]
        compile_data(data)
        del key["up"]
        for eye in ([2, 3, -1], [2, 4, -1], [2, 3, -1 + 1e-10]):
            key["eye"] = eye
            with self.subTest(eye=eye), self.assertRaisesRegex(CompileError, r"camera\[1\]\.up"):
                compile_data(data)

    def test_opening_fraction_and_legal_hold(self):
        for fps in (30, "30000/1001"):
            for kind in ("portal", "disc", "flat-to-depth"):
                data = show()
                data["canvas"]["fps"] = fps
                data["stage"]["actions"][0]["span"][0] = 70
                via = data["edit"][1]["via"]
                if kind == "disc":
                    via.clear()
                    via.update(kind=kind)
                    del data["edit"][-1]["via"]
                if kind == "flat-to-depth":
                    via = dict(kind=kind, path=dict(holdFrames=5))
                    data["edit"][:1] = [dict(span=[0, 74], surface="A"), dict(span=[74, 210], surface="A", via=via)]
                via["span"] = [74, 90 if kind == "flat-to-depth" else 210]
                with self.assertRaisesRegex(CompileError, "2.5s"):
                    compile_data(data)
                via["span"][0] = 75
                if kind == "flat-to-depth":
                    data["edit"][0]["span"][1] = data["edit"][1]["span"][0] = 75
                compile_data(data)
                if kind == "flat-to-depth":
                    via["path"]["holdFrames"] = 14
                    with self.assertRaisesRegex(CompileError, "flat hold"):
                        compile_data(data)

    def test_reject(self):
        for case, message in [
            (lambda d: d["edit"][1]["via"]["path"].update(prerollFrames=13), "overflow"),
            (lambda d: d["edit"][3]["via"]["path"].update(postrollFrames=91), "overflow"),
            (lambda d: d["edit"][3]["via"].update(carrier="lamp.other"), "carrier"),
            (lambda d: d["edit"][2].update(via=dict(d["edit"][1]["via"], span=[224, 240])), "A and B"),
            (lambda d: d["edit"][0].update(via=dict(kind="disc", span=[0, 90])), "2.5s"),
            (lambda d: d["edit"][1]["via"].update(span=[150, 243]), "adjacent"),
            (lambda d: d["edit"][1]["via"].update(span=[150, 234]), "overlapping"),
            (lambda d: d["edit"][1]["via"]["path"].update(mode="guess"), "path"),
            (lambda d: d["stage"]["actions"][0].update(span=[80, 160]), "pause"),
            (lambda d: d["camera"][0].update(frame=250), "pause"),
            (lambda d: d["lighting"].extend([dict(frame=f, preset="day") for f in (150, 318)]), "colliding"),
            (lambda d: d["camera"][0].update(up=[0, 0, 0]), "zero up"),
            (lambda d: d["camera"][0].update(ease="guess"), "easing"),
        ]:
            data = show()
            case(data)
            with self.subTest(message=message), self.assertRaisesRegex(CompileError, message):
                compile_data(data)

    def test_bind_geometry(self):
        plan = compile_data(show())
        media = import_module("core.media.import.inputs")
        rect = dict(size=[.864, .486], center=[0, .28, .0115], right=[1, 0, 0], up=[0, 1, 0], uvOrigin="top-left")
        device = dict(type="hinged-board", baseSize=[.936, .62, .035], lidSize=[.936, .56, .022],
                      hinge=[0, .02, -.3], restYawDeg=130, openDeg=102, surfaces=dict(screen=rect),
                      textures=dict(lidBack="asset://work/back"))
        spec = dict(schema="ShowResources/v1", props={"red-lantern": device},
                    stages={"window-theatre": dict(type="layered-stage", layers=[])})
        self.assertIn("asset://work/back", media.resources(spec))
        self.assertIn("lamp", bind_paper(spec, plan, {})["stage"]["boards"])
        for changes in [dict(up=[1, 0, 0]), dict(right=[-1, 0, 0]), dict(up=[0, 2, 0]),
                        dict(size=[0, 1]), dict(size=[1, 1]), dict(uvOrigin="bottom-left")]:
            device["surfaces"]["screen"] = dict(rect, **changes)
            with self.assertRaises(ContractError):
                bind_paper(spec, plan, {})
        device["surfaces"] = dict(other=rect)
        with self.assertRaisesRegex(ContractError, "carrier"):
            bind_paper(spec, plan, {})

    def test_flat_carrier_reuses_approach_and_reverse_path(self):
        data = show()
        data["edit"][1]["via"]["path"] = dict(mode="approach", ease="quintic", prerollFrames=12)
        plan = compile_data(data)
        self.assertEqual(plan["edit"][3]["via"]["motion"], dict(mode="approach", ease="quintic"))
        self.assertEqual(plan["edit"][3]["via"]["path"], dict(mode="reverse"))
        rect = dict(size=[.864, .486], center=[0, .28, 0], right=[1, 0, 0], up=[0, 1, 0],
                    uvOrigin="top-left")
        prop = dict(type="flat-screen", size=[.936, .56], surfaces=dict(screen=rect))
        spec = dict(props={"red-lantern": prop},
                    stages={"window-theatre": dict(type="paper-stage", layers=[], receivers=[])})
        for field, value in [("yawDeg", 12), ("baseDeltaDeg", -20), ("openDeg", 90)]:
            bad = deepcopy(data)
            bad["edit"][1]["via"]["path"][field] = value
            with self.subTest(field=field), self.assertRaisesRegex(ContractError, r"via.path."+field):
                bind_paper(spec, compile_data(bad), {})
        for surface, change in [("other", {}), ("screen", dict(size=[.49, .49]))]:
            prop["surfaces"] = {surface: dict(rect, **change)}
            with self.subTest(surface=surface), self.assertRaisesRegex(ContractError, "carrier"):
                bind_paper(spec, plan, {})
