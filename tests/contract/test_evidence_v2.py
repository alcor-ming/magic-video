import unittest
from importlib import import_module

from contracts.assets.evidence import validate_clip
from contracts.assets.model import ResolvedAsset
from contracts.generation.canonical import ContractError
from core.domain.timeline.pages import bind_pages
from core.domain.work.plan import bind_paper
from .test_karaoke import INTEGER, compile_lines, cue

media = import_module("core.media.import.inputs")
evidence = import_module("core.media.import.evidence")


def make_asset(uri, data, *, kind="png", dims=(1920, 1080), deps=()):
    from contracts.work.model import digest
    return ResolvedAsset(
        uri=uri, domain="work", pack_id="demo", version="1",
        sha256=digest(data), size=len(data), kind=kind,
        source="Lab", author="creator", owner="demo", license="private",
        allowedPurposes=("preview", "final-render"),
        dependencies=tuple(deps),
        dimensions=dims if kind == "png" else (),
        color="sRGB" if kind == "png" else "",
    )


class EvidenceV2Contract(unittest.TestCase):
    def test_v2_bounds_and_v1_compat(self):
        # v2 accepts > 150 frames and 1920x1080 HD
        w, h, count = 1920, 1080, 240
        f0 = bytes([12, 34, 56]) * (w * h)
        f1 = bytes([90, 120, 150]) * (w * h)
        clip, images = evidence.freeze_frames(
            "asset://work/hd", "Desk Cam", "2025-10-01", w, h, count,
            [[10, 20, 120, 60]], f0 * 120 + f1 * 120, fps=60,
        )
        assets = {uri: make_asset(uri, data, dims=size) for uri, (data, size) in images.items()}
        validate_clip(clip, assets, list(images))

        # v1 still rejects > 150 frames
        with self.assertRaisesRegex(ContractError, "evidence-size"):
            evidence.freeze("asset://work/old", "Lab", "2025-10-01", 64, 36, 151, [], bytes(64 * 36 * 3 * 151))

        # v2 rejects > 18000 frames, fps > 60, muted=False, bad storage
        for change in (
            {"muted": False},
            {"storage": "tiles"},
            {"fps": 61},
            {"frames": 18001},
        ):
            with self.subTest(change=change), self.assertRaises(ContractError):
                validate_clip({**clip, **change}, assets, list(images))

    def test_evidence_camera_spotlights_annotations_and_audio_shift(self):
        show = INTEGER + """
beats:
  - {beatId: focusBeat, action: zoom, anchor: "@word:line.focus.start", duration: 15, screenIds: [section]}
  - {beatId: calloutBeat, action: highlight, anchor: "@word:line.call.start", duration: 12, screenIds: [section], readWindow: ["@word:line.call.start + 12f", "@word:line.call.start + 24f"]}
"""
        def build_alignment(shift_ms=0):
            # compile_lines uses sampleRate=1000 (ms); page section starts at frame 210 = 7000 ms at 30fps
            base = 7000 + shift_ms
            chars = [
                dict(c="定", aligned=True, start=base + 200, end=base + 400),
                dict(c="格", aligned=True, start=base + 400, end=base + 600),
                dict(c="标", aligned=True, start=base + 700, end=base + 900),
                dict(c="注", aligned=True, start=base + 900, end=base + 1100),
            ]
            words = [
                dict(id="focus", range=[0, 2]),
                dict(id="call", range=[2, 4]),
            ]
            return dict(id="line", speaker="mei", text="lineOne",
                        start=base + 200, end=base + 1100, chars=chars, words=words)

        page = dict(
            type="evidence-inset",
            layout="full",
            uri="asset://work/hd",
            title="HD Inspection",
            fit="cover",
            keys=[
                dict(frame=0, sourceFrame=0),
                dict(frame="@word:line.focus.start", sourceFrame=30),
                dict(frame="@word:line.call.start", sourceFrame=30),
                dict(frame="@word:line.call.end", sourceFrame=10),
            ],
            camera=[
                dict(frame=0, zoom=1),
                dict(beatId="focusBeat", roi=[400, 200, 960, 540], ease="quintic", dim=0.45),
                dict(frame="@word:line.call.start", focus=[920, 460], zoom=2.4, ease="smoothstep"),
            ],
            spotlights=[
                dict(id="panel", span=["@word:line.focus.start", "@word:line.call.end"],
                     shape="rect", rect=[420, 220, 880, 440], dim=0.55, borderColor="#ffca54", borderWidth=3),
                dict(id="dotSpot", beatId="calloutBeat", duration=18,
                     shape="circle", center=[920, 460], radius=90, dim=0.5),
            ],
            annotations=[
                dict(id="b1", kind="box", span=["@word:line.focus.start", "@word:line.call.end"],
                     rect=[500, 280, 420, 120], style="corners", color="#ffca54", label="Metric"),
                dict(id="c1", kind="circle", beatId="focusBeat", duration=20,
                     center=[920, 460], radius=48, style="pulse", color="#58c7a9"),
                {"id": "a1", "kind": "arrow", "span": ["@word:line.focus.start", "@word:line.call.end"],
                 "from": [460, 520], "to": [640, 400], "curve": 0.2, "headSize": 20, "color": "#ff7b54"},
                dict(id="k1", kind="callout", beatId="calloutBeat",
                     anchor=[780, 340], text="Exact Pixel Lock", detail="Zero drift under 2.4x zoom"),
                dict(id="l1", kind="loupe", span=["@word:line.focus.start", "@word:line.call.end"],
                     target=[920, 460], sourceRadius=44, magnification=2.5, crosshair=True, label="HD 2.5x"),
                dict(id="s1", kind="step-badge", span=["@word:line.focus.start", "@word:line.call.end"],
                     anchor=[500, 280], step=1, label="Freeze"),
            ],
        )

        spec = dict(schema="ShowResources/v1", pages={"lantern-cutaway": page})
        media.resources(spec)

        line0 = build_alignment(0)
        plan0, report0 = compile_lines(line0, show=show)
        bind_pages(spec, plan0, media.valid)
        voice0 = dict(audioId="test", sampleRate=1000, samples=line0["end"], cues=[line0])
        compiled0 = bind_paper(spec, plan0, voice0, report=report0)
        ev0 = compiled0["evidenceSchedules"]["section"]
        # focus.start = 7200ms -> frame 216 (local 6); call.start = 7700ms -> frame 231 (local 21); call.end = 8100ms -> frame 243 (local 33)
        self.assertEqual([k["frame"] for k in ev0["keys"]], [0, 6, 21, 33])
        self.assertEqual([k["frame"] for k in ev0["camera"]], [0, 6, 21])
        self.assertEqual(ev0["spotlights"][0]["span"], [6, 33])
        self.assertEqual(ev0["spotlights"][1]["span"], [21, 39])
        self.assertEqual(ev0["annotations"][3]["span"], [33, 45])  # inherits calloutBeat readWindow!
        self.assertIn("line.focus.start", report0["dependencies"])
        self.assertIn("line.call.start", report0["dependencies"])

        # Shift audio by +0.3s (+300 ms = +9 frames at 30fps) -> all @word & beatId timings shift by +9 frames!
        line1 = build_alignment(300)
        plan1, report1 = compile_lines(line1, show=show)
        bind_pages(spec, plan1, media.valid)
        voice1 = dict(audioId="test", sampleRate=1000, samples=line1["end"], cues=[line1])
        compiled1 = bind_paper(spec, plan1, voice1, report=report1)
        ev1 = compiled1["evidenceSchedules"]["section"]
        self.assertEqual([k["frame"] for k in ev1["keys"]], [0, 15, 30, 42])
        self.assertEqual([k["frame"] for k in ev1["camera"]], [0, 15, 30])
        self.assertEqual(ev1["spotlights"][0]["span"], [15, 42])
        self.assertEqual(ev1["spotlights"][1]["span"], [30, 48])
        self.assertEqual(ev1["annotations"][3]["span"], [42, 54])

    def test_reject_invalid_evidence_camera_and_annotations(self):
        base = dict(type="evidence-inset", layout="full", uri="asset://work/hd")
        bad_pages = [
            dict(base, camera=[dict(frame=0)]),
            dict(base, camera=[dict(frame=0, roi=[0, 0, 100, 100], zoom=2)]),
            dict(base, camera=[dict(frame=0, zoom=0.5)]),
            dict(base, camera=[dict(frame=0, zoom=2, ease="bounce")]),
            dict(base, spotlights=[dict(id="s", span=[0, 10], shape="rect")]),
            dict(base, spotlights=[dict(id="s", span=[0, 10], shape="circle", center=[10, 10])]),
            dict(base, spotlights=[dict(id="s", span=[10, 10], shape="rect", rect=[0, 0, 10, 10])]),
            dict(base, annotations=[dict(id="a", kind="unknown", span=[0, 10])]),
            dict(base, annotations=[{"id": "a", "kind": "arrow", "span": [0, 10], "from": [5, 5], "to": [5, 5]}]),
            dict(base, annotations=[dict(id="a", kind="step-badge", span=[0, 10], anchor=[10, 10], step=0)]),
            dict(base, annotations=[dict(id="a", kind="loupe", span=[0, 10], target=[10, 10], sourceRadius=0)]),
            dict(base, annotations=[
                dict(id="dup", kind="box", span=[0, 10], rect=[0, 0, 20, 20]),
                dict(id="dup", kind="box", span=[0, 10], rect=[0, 0, 20, 20]),
            ]),
        ]
        for bad in bad_pages:
            with self.subTest(bad=bad), self.assertRaises(ContractError):
                media.resources(dict(schema="ShowResources/v1", pages={"p": bad}))

    def test_reject_disallowed_beat_action_on_spotlights_and_annotations(self):
        show = INTEGER + """
beats:
  - {beatId: compareBeat, action: compare, anchor: "@word:line.focus.start", duration: 15, screenIds: [section]}
"""
        chars = [
            dict(c="定", aligned=True, start=7200, end=7400),
            dict(c="格", aligned=True, start=7400, end=7600),
        ]
        line = dict(
            id="line", speaker="mei", text="lineOne",
            start=7200, end=7600, chars=chars, words=[dict(id="focus", range=[0, 2])],
        )
        plan, _ = compile_lines(line, show=show)
        voice = dict(audioId="test", sampleRate=1000, samples=line["end"], cues=[line])
        cases = [
            ("spotlight", dict(
                type="evidence-inset", layout="full", uri="asset://work/hd",
                spotlights=[dict(id="sp1", beatId="compareBeat", shape="rect", rect=[100, 100, 400, 200])],
            )),
            ("annotation", dict(
                type="evidence-inset", layout="full", uri="asset://work/hd",
                annotations=[dict(id="an1", kind="box", beatId="compareBeat", rect=[100, 100, 400, 200])],
            )),
        ]
        for label, page in cases:
            spec = dict(schema="ShowResources/v1", pages={"lantern-cutaway": page})
            media.resources(spec)
            with self.subTest(layer=label, stage="bind_pages"), self.assertRaises(ContractError):
                bind_pages(spec, plan, media.valid)
            with self.subTest(layer=label, stage="bind_paper"), self.assertRaises(ContractError):
                bind_paper(spec, plan, voice)
