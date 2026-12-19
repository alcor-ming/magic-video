import copy
from importlib import import_module
import json
import unittest

from contracts.generation.canonical import ContractError
from core.domain.timeline.compiler import compile_show
from core.domain.timeline.source import CompileError
from core.domain.work.plan import bind_paper


def make_alignment(shift=0):
    cues = [
        dict(
            id="intro", speaker="mei", text="lineOne", start=24000 + shift, end=72000 + shift,
            chars=[
                dict(c="纸", aligned=True, start=24000 + shift, end=48000 + shift),
                dict(c="灯", aligned=True, start=48000 + shift, end=72000 + shift),
            ],
            words=[dict(id="w1", range=[0, 1]), dict(id="w2", range=[1, 2])],
        ),
        dict(
            id="explain", speaker="lin", text="lineTwo", start=96000 + shift, end=144000 + shift,
            chars=[
                dict(c="光", aligned=True, start=96000 + shift, end=120000 + shift),
                dict(c="影", aligned=True, start=120000 + shift, end=144000 + shift),
            ],
            words=[dict(id="key", range=[0, 1]), dict(id="end", range=[1, 2])],
        ),
    ]
    return dict(audioId="synth", sampleRate=48000, samples=240000,
                lines=dict(lineOne="纸灯", lineTwo="光影"), cues=cues)


SHOW_TEMPLATE = """schema: Show/v1
id: assist-demo
canvas: {width: 960, height: 540, fps: 30000/1001, frames: 180}
assets:
  - {id: room, kind: stage}
  - {id: first, kind: actor}
  - {id: second, kind: actor}
  - {id: device, kind: prop}
  - {id: card, kind: prop}
  - {id: one, kind: page, frames: 60}
  - {id: lineOne, kind: text}
  - {id: lineTwo, kind: text}
speakers:
  - {id: mei, side: left}
  - {id: lin, side: right}
stage:
  set: room
  nodes:
    - {id: host, asset: first, at: [-1.2, 0, -1], pivots: {eyes: [0, 1.5, 0]}}
    - {id: guest, asset: second, at: [1.2, 0, -1], pivots: {eyes: [0, 1.5, 0]}}
    - {id: pc, asset: device, at: [0, 1, -0.35], pivots: {focus: [0, 0.28, 0]}}
    - {id: badge, asset: card, at: [0.6, 1, -0.2], pivots: {center: [0, 0.2, 0], move: [0, 0, 0], popUp: [0, 0, 0], flipY: [0, 0, 0]}}
  actions:
    - {target: badge.show, span: ["@word:intro.w1.start", "@word:intro.w2.end"], after: reset, enterFrames: 4, exitFrames: 4}
    - {target: badge.show, span: ["@word:explain.key.start", "@cue:explain.end"], after: hold, enterFrames: 5}
    - {target: badge.popUp, span: ["@word:intro.w1.start", "@word:intro.w1.end"], delta: [85, 0, 0], after: hold}
    - {target: badge.move, span: ["@word:intro.w2.start", "@word:intro.w2.end"], delta: [0.25, 0.05, 0.1], after: hold, ease: quintic}
    - {target: badge.move, span: ["@word:explain.key.start", "@word:explain.end.end"], delta: [-0.25, 0, -0.1], after: hold}
    - {target: badge.flipY, span: ["@word:explain.key.start", "@word:explain.key.end"], delta: [0, 180, 0], after: hold}
    - {target: badge.highlight, span: ["@word:explain.key.start", "@cue:explain.end"], after: reset, enterFrames: 3, exitFrames: 3, intensity: 0.9}
    - {target: badge.glow, keys: [{frame: "@cue:intro.start", value: 0}, {frame: "@word:intro.w2.start", value: 0.8}, {frame: "@cue:intro.end", value: 0}]}
lighting:
  - {frame: 0, preset: day}
camera:
  - {frame: 0, eye: [0, 1.3, 3.6], aim: pc.focus, fovY: 32}
beats:
  - {beatId: cardBeat, anchor: "@word:explain.key.start", action: pop, duration: 15}
edit:
  - {span: [0, 120], surface: A}
  - {span: [120, 150], surface: B, id: B1, page: one, sourceIn: 0}
  - {span: [150, 180], surface: A}
titles: []
captions: [intro, explain]
"""


def make_resources():
    uri = "asset://work/art"
    mouth = dict(halfUri=uri, openUri=uri)
    rig = dict(baseUri=uri, rect=[10, 10, 20, 20], mouth=mouth)
    actor = dict(
        uri=uri, height=1.8, receiver="floor", speakerId="mei",
        feet=[[32, 120], [64, 120]], visibleBounds=[8, 8, 88, 120],
        headBox=[0.1, 0.1, 0.9, 0.6], faceBox=[0.2, 0.2, 0.8, 0.5],
        faceMetrics=dict(eyeBox=[0.3, 0.25, 0.7, 0.35], foreheadY=0.2, chinY=0.5),
        faceRig=rig,
    )
    prop = dict(uri=uri, height=0.45, feet=[[32, 120]], visibleBounds=[8, 8, 88, 120], receiver="desk")
    board = dict(
        type="hinged-board", baseSize=[0.936, 0.62, 0.035], lidSize=[0.936, 0.56, 0.022],
        hinge=[0, 0.022, -0.288], restYawDeg=0, openDeg=97, receiver="desk",
        surfaces=dict(
            screen=dict(
                center=[0, 0.28, 0.0115], right=[1, 0, 0], up=[0, 1, 0], size=[0.864, 0.486], uvOrigin="top-left",
                defaultContent=dict(kind="card", title="IDLE CARD", accent="#e59a3c"),
                feeds=[
                    dict(id="imgFeed", kind="image", uri=uri, span=["@cue:intro.start", "@word:intro.w2.start"],
                         fit="cover", badge="IMG", transitionFrames=4),
                    dict(id="cardFeed", kind="card", title="LIVE CARD", lines=["Line A", "Line B"],
                         metric="3.2X", span=["@word:intro.w2.start", "@cue:intro.end"], transitionFrames=3),
                    dict(id="beatFeed", kind="thumbnail", uri=uri, beatId="cardBeat", duration=20,
                         label="SAMPLE", timestamp="00:02"),
                ],
            )
        ),
    )
    overlays = [
        dict(id="kw1", kind="keyword-pop", keyword="LATENCY", kicker="KEY", detail="Zero drift",
             span=["@cue:intro.start", "@word:intro.w2.end"], slot="top-right", emphasis="pop"),
        dict(id="dc1", kind="data-contrast", title="BENCHMARK", delta="-72%",
             left=dict(label="BEFORE", value="420", unit="ms", tone="muted"),
             right=dict(label="AFTER", value="118", unit="ms", tone="positive"),
             span=["@word:explain.key.start", "@cue:explain.end"], slot="top-center"),
        dict(id="ce1", kind="corner-evidence", uri=uri, title="CAPTURE", source="LAB 04", date="2025-09-14",
             span=["@cue:intro.start", "@cue:intro.end"], slot="bottom-right"),
        dict(id="sp1", kind="step-progress", title="FLOW",
             steps=[
                 dict(id="s1", label="READ", frame="@cue:intro.start"),
                 dict(id="s2", label="DIFF", frame="@word:intro.w2.start"),
                 dict(id="s3", label="LOCK", beatId="cardBeat"),
             ],
             span=["@cue:intro.start", "@cue:explain.end"], slot="top-center"),
        dict(id="ob1", kind="opinion-bubble",
             items=[
                 dict(speakerId="mei", text="KEEP IT SIMPLE", stance="PRO"),
                 dict(speakerId="lin", text="CHECK CORNERS", stance="NOTE"),
             ],
             span=["@cue:intro.start", "@cue:intro.end"], staggerFrames=6),
        dict(id="pc1", kind="pointer-callout", text="DESK BADGE", detail="Flips on beat",
             targetAnchor="badge.center", span=["@word:explain.key.start", "@cue:explain.end"], slot="mid-right"),
    ]
    return dict(
        schema="ShowResources/v1",
        actors=dict(first=actor, second=dict(actor, speakerId="lin")),
        props=dict(card=prop, device=board),
        speakers=dict(mei=dict(displayName="MEI"), lin=dict(displayName="LIN")),
        pages=dict(one=dict(type="calibration-grid")),
        stages=dict(room=dict(
            type="paper-stage",
            layers=[dict(id="wall", role="bg", uri=uri)],
            receivers=[
                dict(id="floor", kind="floor", center=[0, 0, 0], size=[8, 6], color="#ac7552"),
                dict(id="desk", kind="table", center=[0, 1, -0.35], size=[2, 0.8], color="#d69252"),
            ],
            overlays=overlays,
        )),
        texts=dict(lineOne="纸灯", lineTwo="光影"),
    )


class StageAAssistContract(unittest.TestCase):
    def test_compile_and_audio_shift_propagation(self):
        validate = import_module("core.media.import.inputs").resources
        spec = make_resources()
        snapshot = copy.deepcopy(spec)
        uris = validate(spec)
        self.assertIn("asset://work/art", uris)

        env = dict(sampleRate=48000, stepSamples=480, rms=[4000] * 600)
        t0 = make_alignment(0)
        plan0, report0 = compile_show(SHOW_TEMPLATE, t0, "synth")
        bound0 = bind_paper(spec, dict(plan0, voiceEnvelope=env), t0, report=report0)
        self.assertEqual(spec, snapshot)

        serialized = json.dumps(bound0, default=dict)
        self.assertNotIn("@cue", serialized)
        self.assertNotIn("@word", serialized)

        # Multi-segment show, move, highlight compiled cleanly.
        self.assertEqual(len(bound0["stage"]["actions"]["badge.show"]["events"]), 2)
        self.assertEqual(len(bound0["stage"]["actions"]["badge.move"]["events"]), 2)
        self.assertEqual(bound0["stage"]["actions"]["badge.highlight"]["intensity"], 0.9)

        # Board feeds compiled with integer spans + beatId duration.
        feeds0 = bound0["stage"]["boards"]["pc"]["surfaces"]["screen"]["feeds"]
        self.assertEqual([f["id"] for f in feeds0], ["imgFeed", "cardFeed", "beatFeed"])
        self.assertEqual(feeds0[0]["span"], [15, 30])
        self.assertEqual(feeds0[1]["span"], [30, 45])
        self.assertEqual(feeds0[2]["span"], [60, 80])

        # All 6 overlay kinds compiled with resolved integer spans & step frames.
        ov0 = {o["id"]: o for o in bound0["stage"]["overlays"]}
        self.assertEqual(set(ov0), {"kw1", "dc1", "ce1", "sp1", "ob1", "pc1"})
        self.assertEqual([s["frame"] for s in ov0["sp1"]["steps"]], [15, 30, 60])
        self.assertEqual([i["side"] for i in ov0["ob1"]["items"]], ["left", "right"])
        self.assertIn("$.props.device.surfaces.screen.feeds[0].span[0]", report0["dependencies"]["intro.start"])
        self.assertIn("$.stages.room.overlays[0].span[0]", report0["dependencies"]["intro.start"])
        self.assertIn("$.stages.room.overlays[3].steps[1].frame", report0["dependencies"]["intro.w2.start"])

        # Audio shift by +0.3s (14400 samples @ 48kHz -> +9 frames at 30000/1001).
        t1 = make_alignment(14400)
        plan1, _ = compile_show(SHOW_TEMPLATE, t1, "synth")
        bound1 = bind_paper(spec, dict(plan1, voiceEnvelope=env), t1)
        feeds1 = bound1["stage"]["boards"]["pc"]["surfaces"]["screen"]["feeds"]
        self.assertEqual(feeds1[0]["span"], [24, 39])
        self.assertEqual(feeds1[2]["span"], [69, 89])
        ov1 = {o["id"]: o for o in bound1["stage"]["overlays"]}
        self.assertEqual([s["frame"] for s in ov1["sp1"]["steps"]], [24, 39, 69])
        self.assertEqual(bound1["stage"]["actions"]["badge.show"]["events"][0]["span"], (24, 54))

    def test_reject_invalid_prop_actions_feeds_and_overlays(self):
        t0 = make_alignment(0)
        # Actor cannot use .show or .highlight
        bad_actor_show = SHOW_TEMPLATE.replace("target: badge.show", "target: host.show", 1)
        with self.assertRaises(CompileError):
            compile_show(bad_actor_show, t0, "synth")
        # Overlapping .show segments rejected
        bad_overlap = SHOW_TEMPLATE.replace(
            'span: ["@word:explain.key.start", "@cue:explain.end"]',
            'span: ["@word:intro.w2.start", "@cue:explain.end"]',
            1,
        )
        with self.assertRaises(CompileError):
            compile_show(bad_overlap, t0, "synth")
        # Invalid highlight intensity rejected
        with self.assertRaises(CompileError):
            compile_show(SHOW_TEMPLATE.replace("intensity: 0.9", "intensity: 1.5"), t0, "synth")

        validate = import_module("core.media.import.inputs").resources
        plan0, _ = compile_show(SHOW_TEMPLATE, t0, "synth")
        env = dict(sampleRate=48000, stepSamples=480, rms=[4000] * 600)

        # Overlapping board feeds rejected during binding
        bad_feeds = make_resources()
        bad_feeds["props"]["device"]["surfaces"]["screen"]["feeds"][1]["span"] = [20, 45]
        with self.assertRaisesRegex(ContractError, r"feeds\[1\]\.span"):
            bind_paper(bad_feeds, dict(plan0, voiceEnvelope=env), t0)

        # Unknown pointer-callout targetAnchor rejected
        bad_anchor = make_resources()
        bad_anchor["stages"]["room"]["overlays"][-1]["targetAnchor"] = "badge.missing"
        with self.assertRaisesRegex(ContractError, "targetAnchor"):
            bind_paper(bad_anchor, dict(plan0, voiceEnvelope=env), t0)

        # Unknown opinion-bubble speaker rejected
        bad_speaker = make_resources()
        bad_speaker["stages"]["room"]["overlays"][4]["items"][0]["speakerId"] = "ghost"
        with self.assertRaisesRegex(ContractError, "speakerId"):
            bind_paper(bad_speaker, dict(plan0, voiceEnvelope=env), t0)

        # Step-progress out-of-order step frames rejected
        bad_steps = make_resources()
        bad_steps["stages"]["room"]["overlays"][3]["steps"][1]["frame"] = 10
        with self.assertRaisesRegex(ContractError, r"steps\[1\]\.frame"):
            bind_paper(bad_steps, dict(plan0, voiceEnvelope=env), t0)

        # Invalid overlay kind rejected by inputs validator
        bad_kind = make_resources()
        bad_kind["stages"]["room"]["overlays"][0]["kind"] = "unknown-card"
        with self.assertRaisesRegex(ContractError, "kind"):
            validate(bad_kind)

        # Pointer-callout requires exactly one of targetAnchor or targetPoint
        bad_ptr = make_resources()
        bad_ptr["stages"]["room"]["overlays"][-1]["targetPoint"] = [50, 50]
        with self.assertRaisesRegex(ContractError, "targetAnchor"):
            validate(bad_ptr)


if __name__ == "__main__":
    unittest.main()
