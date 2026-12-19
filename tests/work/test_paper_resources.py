from importlib import import_module
from types import SimpleNamespace
import unittest
from contracts.generation.canonical import ContractError

inputs = import_module("core.media.import.inputs")
resources = inputs.resources


class PaperResources(unittest.TestCase):
    def test_strict_stage(self):
        uri = "asset://work/art"
        stage = dict(type="paper-stage", layers=[dict(id="wall", role="bg", uri=uri)],
                     receivers=[dict(id="floor", kind="floor", center=[0, 0, 0], size=[3, 4], color="#abc")])
        spec = dict(schema="ShowResources/v1", stages=dict(room=stage), actors=dict(old=dict(uri=uri)))
        self.assertEqual(set(resources(spec)), {uri})
        light = dict(enabled=True, key=1.1, listener=.68, background=.85)
        wall = dict(stage["layers"][0], exteriorBox=[0, .1, .4, .9])
        desk = dict(id="desk", role="mid", uri=uri, castShadow=True)
        configured = dict(stage, speakerLight=light, layers=[wall, desk])
        self.assertEqual(set(resources(dict(spec, stages=dict(room=configured)))), {uri})
        for layer, field in [(dict(wall, exteriorBox=[0, .5, .5, .4]), "exteriorBox"),
                             (dict(wall, exteriorBox=[0, 0, 1.1, 1]), "exteriorBox"),
                             (dict(desk, exteriorBox=[0, 0, 1, 1]), "exteriorBox"),
                             (dict(desk, castShadow=1), "castShadow"), (dict(wall, castShadow=True), "castShadow")]:
            with self.assertRaisesRegex(ContractError, field):
                layers = [layer] if layer["id"] == "wall" else [wall, layer]
                resources(dict(spec, stages=dict(room=dict(stage, layers=layers))))
        for bad in [dict(background=.85), dict(speakerLight=dict(background=.9)), dict(windowLight="projected"), dict(window=dict(maskUri=uri)), dict(gobo=True),
                    dict(speakerLight=dict(enabled=False, listener=.8)), dict(shots=[dict(frame=True)])]:
            with self.assertRaisesRegex(ContractError, "stages.room"):
                resources(dict(spec, stages=dict(room=dict(stage, **bad))))
        for mode in ("layered-stage", "paper-stage"):
            stage["type"] = mode
            stage["layers"][0]["maskChannel"] = "luma"
            with self.assertRaisesRegex(ContractError, "maskChannel"):
                resources(spec)

    def test_pose_and_state_boundaries(self):
        uri = "asset://work/sheet"
        actor = dict(height=1, feet=[[32, 120], [64, 120]], visibleBounds=[8, 8, 88, 120],
                     headBox=[.1, .1, .9, .6], faceBox=[.2, .2, .8, .5],
                     faceMetrics=dict(eyeBox=[.3, .25, .7, .35], foreheadY=.2, chinY=.5))
        sprite = dict(uri=uri, cols=2, rows=2, frames=4, fps=6)
        pose = dict(actor, sprite=sprite, span=[12, 32])
        host = dict(actor, uri=uri, receiver="floor", states=[pose])

        def check(item):
            return resources(dict(schema="ShowResources/v1", actors=dict(host=item)))

        self.assertEqual(set(check(host)), {uri})
        for invalid, field in [
            (dict(thickness=.0019), "thickness"), (dict(thickness=.0051), "thickness"),
            (dict(feet=[[32, 120], [64, 118]]), "feet"), (dict(bounce=0), "bounce"),
            (dict(states=[dict(pose, speakerId="me")]), "speakerId"),
            (dict(states=[dict(pose, uri=uri)]), "uri"),
            (dict(states=[dict(pose, visibleBounds=[0, 1, 3, False])]), "visibleBounds"),
            (dict(faceRig=dict(baseUri="asset://work/other", rect=[10, 10, 18, 24])), "baseUri"),
            (dict(headBox=[.2, .3, .9, .6]), "faceBox")
        ]:
            with self.subTest(field=field), self.assertRaisesRegex(ContractError, field):
                check(dict(host, **invalid))

    def test_paper_timeref_syntax(self):
        uri = "asset://work/sheet"
        actor = dict(height=1, feet=[[32, 120], [64, 120]], visibleBounds=[8, 8, 88, 120],
                     headBox=[.1, .1, .9, .6], faceBox=[.2, .2, .8, .5],
                     faceMetrics=dict(eyeBox=[.3, .25, .7, .35], foreheadY=.2, chinY=.5))
        state = dict(actor, uri=uri, span=["@cue:intro.start", "@word:intro.w1.end + 4f"])
        stage = dict(type="paper-stage", layers=[dict(id="wall", role="bg", uri=uri)],
                     receivers=[dict(id="floor", kind="floor", center=[0, 0, 0], size=[3, 4], color="#abc")],
                     beats=[dict(node="host", expression="smile", mixFrames=4,
                                 span=["@word:intro.w1.start - 0.1s", "@cue:intro.end"])])
        spec = dict(schema="ShowResources/v1", stages=dict(room=stage),
                    actors=dict(host=dict(actor, uri=uri, receiver="floor", states=[state])))
        self.assertEqual(set(resources(spec)), {uri})

        # Invalid TimeRef syntax in paper states/beats, and TimeRef disallowed on layered-stage actors.
        for bad_span in (["@cue:bad", 10], ["@word:intro.start", 10], ["not-a-ref", 10], [20, 10]):
            bad = dict(spec, stages=dict(room=dict(stage, beats=[dict(stage["beats"][0], span=bad_span)])))
            with self.assertRaisesRegex(ContractError, "beats"):
                resources(bad)
        layered_actor = dict(uri=uri, faceBox=[.2, .2, .8, .5],
                             states=[dict(uri=uri, span=["@cue:intro.start", "@cue:intro.end"])])
        with self.assertRaisesRegex(ContractError, r"states\[0\]\.span\[0\]"):
            resources(dict(schema="ShowResources/v1", actors=dict(host=layered_actor)))

    def test_flat_screen_resource_and_frame_kind(self):
        uri = "asset://work/bezel"
        screen = dict(center=[0, .28, 0], right=[1, 0, 0], up=[0, 1, 0],
                      size=[.864, .486], uvOrigin="top-left")
        prop = dict(type="flat-screen", size=[.936, .56], surfaces=dict(screen=screen))

        def spec(item):
            return dict(schema="ShowResources/v1", props=dict(display=item))

        self.assertEqual(resources(spec(prop)), {})
        framed = spec(dict(prop, uri=uri, restYawDeg=180, flipX=True, receiver="deskSurface"))
        self.assertEqual(resources(framed), {uri: "$.props.display.uri"})
        for kind in ("png", "image/png", "image", "glb"):
            catalog = SimpleNamespace(assets={uri: SimpleNamespace(kind=kind)})
            if kind == "glb":
                with self.assertRaisesRegex(ContractError, "kind-mismatch"):
                    inputs.validate_teaching_assets(framed, catalog)
            else:
                inputs.validate_teaching_assets(framed, catalog)
        for key, value in [("size", [0, 1]), ("size", [True, 1]), ("restYawDeg", -181),
                           ("flipX", 1), ("receiver", "bad.id"), ("textures", {"frame": uri}), ("surfaces", {})]:
            with self.subTest(key=key, value=value), self.assertRaises(ContractError):
                resources(spec(dict(prop, **{key: value})))
        for change in [dict(right=[2, 0, 0]), dict(up=[1, 0, 0]), dict(right=[-1, 0, 0]),
                       dict(center=[0, .02, 0]), dict(uvOrigin="bottom-left")]:
            item = dict(prop, surfaces=dict(screen=dict(screen, **change)))
            with self.subTest(change=change), self.assertRaisesRegex(ContractError, "surfaces.screen"):
                resources(spec(item))
