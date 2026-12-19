import struct
import zlib

from contracts.work.model import encode
from tests.admission.font_fixture import square_font
from .fixture import Managed


def png_rgba(w, h, rgba):
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    header = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    rows = (b"\0" + bytes(rgba) * w) * h
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


class StageAAssistDelivery(Managed):
    def test_offline_delivery_with_board_screen_prop_beats_and_overlay(self):
        self.ready()
        show_text = self.show.read_text()
        show_text = show_text.replace(
            "  - {id: red-lantern, kind: prop}",
            "  - {id: red-lantern, kind: prop}\n  - {id: laptop, kind: prop}",
        ).replace(
            "    - {id: lamp, asset: red-lantern, parent: host.handR, at: [0, -0.45, 0], pivots: {wick: [0, 0, 0]}}",
            "    - {id: lamp, asset: red-lantern, at: [1.15, 0.45, -0.2], pivots: {wick: [0, 0.14, 0], move: [0, 0, 0]}}\n"
            "    - {id: pc, asset: laptop, at: [0.35, 0.35, -0.45], pivots: {focus: [0, 0.28, 0]}}",
        ).replace(
            "    - {target: lamp.glow, keys: [{frame: 0, value: 0}, {frame: 7, value: 1}]}",
            "    - {target: lamp.show, span: [1, 8], after: hold}\n"
            "    - {target: lamp.highlight, span: [6, 8], after: hold, intensity: 0.9}\n"
            "    - {target: lamp.move, span: [6, 8], delta: [0.2, 0.05, 0], after: hold}\n"
            "    - {target: lamp.glow, keys: [{frame: 0, value: 0}, {frame: 7, value: 1}]}",
        )
        self.assertIn("id: pc", show_text)
        self.assertIn("lamp.show", show_text)
        self.show.write_text(show_text)
        self.add("show", self.show)

        font = self.base / "font.ttf"
        font.write_bytes(square_font("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 -"))
        self.add("media", font, "--uri", "asset://work/font")
        wall = self.base / "wall.png"
        wall.write_bytes(png_rgba(64, 36, (42, 66, 78, 255)))
        self.add("media", wall, "--uri", "asset://work/wall")
        actor = self.base / "actor.png"
        actor.write_bytes(png_rgba(40, 80, (232, 168, 128, 255)))
        self.add("media", actor, "--uri", "asset://work/actor")
        prop_img = self.base / "prop.png"
        prop_img.write_bytes(png_rgba(32, 32, (230, 180, 74, 255)))
        self.add("media", prop_img, "--uri", "asset://work/prop")
        slide = self.base / "slide.png"
        slide.write_bytes(png_rgba(64, 36, (44, 152, 132, 255)))
        self.add("media", slide, "--uri", "asset://work/slide")

        spec = dict(
            schema="ShowResources/v1",
            fonts=dict(bold=dict(uri="asset://work/font", family="Square", weight=700)),
            texts=dict(opening="OPEN", stageLabel="LAB", lineOne="HELLO"),
            speakers=dict(mei=dict(displayName="MEI")),
            actors={"paper-host": dict(
                uri="asset://work/actor", speakerId="mei", height=2.2,
                faceBox=[0.2, 0.14, 0.8, 0.44],
                faceMetrics=dict(foreheadY=0.16, chinY=0.42, eyeBox=[0.26, 0.22, 0.74, 0.30]),
            )},
            props={
                "red-lantern": dict(uri="asset://work/prop", height=0.35),
                "laptop": dict(
                    type="hinged-board", baseSize=[0.78, 0.52, 0.03], lidSize=[0.78, 0.46, 0.02],
                    hinge=[0, 0.02, -0.24], restYawDeg=0, openDeg=97,
                    surfaces=dict(screen=dict(
                        center=[0, 0.23, 0.011], right=[1, 0, 0], up=[0, 1, 0],
                        size=[0.72, 0.405], uvOrigin="top-left",
                        feeds=[
                            dict(id="img0", kind="image", uri="asset://work/slide", span=[0, 4]),
                            dict(id="card0", kind="card", title="READY", span=[6, 8], accent="#e59a3c"),
                        ],
                    )),
                ),
            },
            stages={"window-theatre": dict(
                type="layered-stage",
                layers=[dict(id="bg", role="bg", uri="asset://work/wall", z=-3)],
                overlays=[
                    dict(id="kw1", kind="keyword-pop", keyword="KEY", span=[6, 8],
                         bounds=[1320, 420, 440, 140]),
                ],
            )},
            pages={"lantern-cutaway": dict(type="card-page", cards=[
                dict(title="A"), dict(title="B"), dict(title="A"), dict(title="B"),
            ])},
        )
        manifest = self.base / "resources.json"
        manifest.write_bytes(encode(spec))
        self.add("resources", manifest)
        self.cli("align", "--file", self.alignfile)
        self.accept_cover()
        evidence = self.approve()
        frames = evidence["evidence"]["display"]["frames"]
        self.assertNotEqual(frames[0]["sha256"], frames[1]["sha256"])  # prop hidden at 0, shown at 1
        self.assertNotEqual(frames[6]["sha256"], frames[0]["sha256"])  # board card + prop highlight + overlay at 6
        receipt = self.cli("render")["receipt"]
        self.assertEqual(receipt["frames"], [f["sha256"] for f in frames])
        self.cli("archive", "--out", str(self.out))
        verified = self.verify()
        self.assertTrue(verified["ok"])
