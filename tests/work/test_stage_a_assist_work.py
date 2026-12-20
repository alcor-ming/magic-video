import struct
import subprocess
import zlib

from apps.creator.workflow.generation import open_generation
from contracts.work.model import encode
from core.domain.work.plan import stage_bundle
from core.ports.creation.runtime import ffmpeg
from .fixture import Journey, URI


def make_png(w, h, color=(210, 140, 72, 255)):
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    header = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    rows = (b"\0" + bytes(color) * w) * h
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


class StageAAssistWork(Journey):
    def test_board_feeds_and_overlays_closure_and_preview(self):
        self.ready()
        bg = self.base / "wall.png"
        bg.write_bytes(make_png(64, 36, (44, 72, 84, 255)))
        self.add("media", bg, "--uri", "asset://work/wall")
        actor = self.base / "actor.png"
        actor.write_bytes(make_png(32, 64, (220, 150, 110, 255)))
        self.add("media", actor, "--uri", "asset://work/actor")
        slide = self.base / "slide.png"
        slide.write_bytes(make_png(64, 36, (195, 88, 64, 255)))
        self.add("media", slide, "--uri", "asset://work/slide")

        movie = self.base / "clip.mov"
        subprocess.run([ffmpeg(), "-v", "error", "-f", "lavfi", "-i", "testsrc=size=160x90:rate=30",
                        "-t", "1", "-c:v", "png", str(movie)], check=True)
        clip_spec = self.base / "clip.json"
        clip_spec.write_bytes(encode(dict(source="Lab 04", recordedDate="2025-05-01",
                                          start=0, duration=0.5, redactions=[], format="legacy-tiles")))
        clip_reply = self.add("evidence", movie, "--uri", "asset://work/replay", "--clip-spec", clip_spec)
        tile_uri = clip_reply["clip"]["tiles"][0]["uri"]

        # Update show with hinged-board laptop, tabletop prop .show/.highlight, and A-side overlays.
        show_text = self.show.read_text()
        show_text = show_text.replace(
            "  - {id: red-lantern, kind: prop}",
            "  - {id: red-lantern, kind: prop}\n  - {id: laptop, kind: prop}",
        ).replace(
            "    - {id: lamp, asset: red-lantern, parent: host.handR, at: [0, -0.45, 0], pivots: {wick: [0, 0, 0]}}",
            "    - {id: lamp, asset: red-lantern, at: [0.55, 0.35, -0.15], pivots: {wick: [0, 0.14, 0], move: [0, 0, 0]}}\n"
            "    - {id: pc, asset: laptop, at: [0, 0.25, -0.35], pivots: {focus: [0, 0.28, 0]}}",
        ).replace(
            '    - {target: lamp.glow, keys: [{frame: "@cue:explain.start + 15f", value: 0}, {frame: "@cue:explain.end - 0.5s", value: 1}]}',
            '    - {target: lamp.show, span: ["@cue:intro.start", "@cue:intro.end"], after: hold, enterFrames: 3}\n'
            '    - {target: lamp.highlight, span: ["@cue:lift.start", "@cue:lift.end"], after: reset, intensity: 0.85}\n'
            '    - {target: lamp.move, span: ["@cue:lift.start", "@cue:lift.end"], delta: [0.15, 0.05, 0], after: hold}\n'
            '    - {target: lamp.glow, keys: [{frame: "@cue:explain.start + 15f", value: 0}, {frame: "@cue:explain.end - 0.5s", value: 1}]}',
        )
        self.assertIn("id: pc", show_text)
        self.assertIn("lamp.show", show_text)
        self.show.write_text(show_text)
        self.add("show", self.show)

        spec = dict(
            schema="ShowResources/v1",
            texts=dict(opening="OPEN", stageLabel="LAB", lineOne="ONE", lineTwo="TWO",
                       lineThree="THREE", lineFour="FOUR"),
            speakers=dict(mei=dict(displayName="MEI"), lin=dict(displayName="LIN")),
            actors={"paper-host": dict(uri="asset://work/actor", speakerId="mei", height=2.2,
                                       faceBox=[0.2, 0.15, 0.8, 0.45],
                                       faceMetrics=dict(foreheadY=0.16, chinY=0.44, eyeBox=[0.25, 0.22, 0.75, 0.32]))},
            props={
                "red-lantern": dict(uri="asset://work/actor", height=0.45),
                "laptop": dict(
                    type="hinged-board", baseSize=[0.936, 0.62, 0.035], lidSize=[0.936, 0.56, 0.022],
                    hinge=[0, 0.022, -0.288], restYawDeg=0, openDeg=97,
                    surfaces=dict(screen=dict(
                        center=[0, 0.28, 0.0115], right=[1, 0, 0], up=[0, 1, 0],
                        size=[0.864, 0.486], uvOrigin="top-left",
                        feeds=[
                            dict(id="s1", kind="image", uri="asset://work/slide",
                                 span=["@cue:intro.start", "@cue:lift.start"]),
                            dict(id="s2", kind="thumbnail", uri="asset://work/replay",
                                 span=["@cue:lift.start", "@cue:explain.start"], sourceFrame=4),
                        ],
                    )),
                ),
            },
            stages={"window-theatre": dict(
                type="layered-stage",
                layers=[dict(id="bg", role="bg", uri="asset://work/wall", z=-3)],
                overlays=[
                    dict(id="kw", kind="keyword-pop", keyword="PROOF",
                         span=["@cue:lift.start", "@cue:explain.start"], slot="top-right"),
                    dict(id="ce", kind="corner-evidence", uri="asset://work/replay", title="CAPTURE",
                         span=["@cue:lift.start", "@cue:explain.start"], sourceFrame=2, slot="bottom-right"),
                ],
            )},
        )
        res_file = self.base / "resources.json"
        res_file.write_bytes(encode(spec))
        self.add("resources", res_file)

        planned = self.cli("plan")
        closure = planned["formal"]["closure"]
        for expected in ("asset://work/slide", "asset://work/replay", tile_uri):
            self.assertIn(expected, closure)
        plan = planned["formal"]["plan"]
        self.assertEqual(len(plan["stage"]["boards"]["pc"]["surfaces"]["screen"]["feeds"]), 2)
        self.assertEqual(len(plan["stage"]["overlays"]), 2)
        self.assertIn("lamp.show", plan["stage"]["actions"])
        self.assertIn("lamp.highlight", plan["stage"]["actions"])

        variant = self.store.load()[2]["wide"]
        bundle = stage_bundle(self.store, variant, open_generation(self.gen), "final-render")
        for expected in ("asset://work/slide", "asset://work/replay", tile_uri):
            self.assertIn(expected, bundle["assets"])

        # Reject invalid sourceFrame >= clip.frames during planning
        bad = dict(spec)
        bad["props"] = dict(spec["props"])
        bad_laptop = dict(spec["props"]["laptop"])
        bad_screen = dict(bad_laptop["surfaces"]["screen"])
        bad_screen["feeds"] = [dict(bad_screen["feeds"][1], sourceFrame=99)]
        bad_laptop["surfaces"] = dict(screen=bad_screen)
        bad["props"]["laptop"] = bad_laptop
        res_file.write_bytes(encode(bad))
        self.add("resources", res_file)
        self.cli("plan", error="invalid-resources")

        # Reject non-image asset in image feed
        bad_screen["feeds"] = [dict(id="bad", kind="image", uri=URI, span=[0, 10])]
        res_file.write_bytes(encode(bad))
        self.add("resources", res_file)
        self.cli("plan", error="kind-mismatch")
