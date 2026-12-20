import subprocess

from contracts.work.model import encode
from core.ports.creation.runtime import ffmpeg
from tests.admission.font_fixture import square_font
from tests.admission.test_glb import fixture, pack
from .fixture import Managed


class EvidenceDelivery(Managed):
    def test_mixed_pages_in_final(self):
        self.ready()
        self.show.write_text(self.show.read_text().replace("  - {id: lantern-cutaway,", """  - {id: lab, kind: page, frames: 60}
  - {id: lantern-cutaway,""").replace("  - {span: [4, 6], surface: B", """  - {span: [4, 5], surface: B, id: demo, page: lab, sourceIn: 0}
  - {span: [5, 6], surface: B"""))
        self.add("show", self.show)
        font = self.base/"letters.ttf"
        font.write_bytes(square_font("AB0123456789-"))
        self.add("media", font, "--uri", "asset://work/font")
        model = self.base/"stand.glb"
        model.write_bytes(pack(*fixture(True)))
        self.add("media", model, "--uri", "asset://work/stand")
        source, options = self.base/"test.mov", self.base/"spec.json"
        subprocess.run([ffmpeg(), "-v", "error", "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=30",
                        "-t", "1", "-c:v", "png", str(source)], check=True)
        options.write_bytes(encode(dict(source="AB", recordedDate="2024-02-12", redactions=[[0, 0, 40, 80]],
                                        start=0, duration=1)))
        reply = self.add("evidence", source, "--uri", "asset://work/run", "--clip-spec", options)
        # Native HD 1280x720 preserved without blurry 640px downscale
        self.assertEqual(reply["clip"]["schema"], "EvidenceClip/v2")
        self.assertEqual((reply["clip"]["width"], reply["clip"]["height"]), (1280, 720))
        self.assertEqual(reply["clip"]["redactions"], [[0, 0, 40, 80]])
        spec = dict(schema="ShowResources/v1", fonts=dict(bold=dict(uri="asset://work/font", family="Square", weight=700)),
                    speakers=dict(mei=dict(displayName="A")), texts=dict(opening="AAA", stageLabel="AB", lineOne="AB"),
                    props=dict(stand=dict(type="glb", uri="asset://work/stand", height=1)),
                    pages={"lab": dict(type="diorama-3d", title="AA",
                                      camera=[dict(frame=0, eye=[0, 1, 4], aim=[0, .5, 0], fovY=32)],
                                      nodes=[dict(id="base", prop="stand", at=[0, 0, 0], keys=[dict(frame=0, yaw=0)])]),
                           "lantern-cutaway": dict(type="evidence-inset", title="AB", uri="asset://work/run",
                                                   bounds=[1010, 100, 832, 480])})
        manifest = self.base/"resources.json"
        manifest.write_bytes(encode(spec))
        self.add("resources", manifest)
        self.cli("align", "--file", self.alignfile)
        self.accept_cover()
        frames = self.approve()["evidence"]["display"]["frames"]
        self.assertNotEqual(frames[4]["sha256"], frames[5]["sha256"])
        self.assertEqual(self.cli("render")["receipt"]["frames"], [f["sha256"] for f in frames])

    def test_hd_frame_pack_zoom_annotations_final_delivery_and_archive(self):
        self.ready()
        font = self.base/"letters.ttf"
        font.write_bytes(square_font("ABHDZOMPIN1234567890-x. "))
        self.add("media", font, "--uri", "asset://work/font")
        source, options = self.base/"hd-long.mov", self.base/"hd-spec.json"
        subprocess.run([ffmpeg(), "-v", "error", "-f", "lavfi",
                        "-i", "testsrc2=size=1920x1080:rate=30",
                        "-t", "6", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "24",
                        "-pix_fmt", "yuv420p", str(source)], check=True)
        options.write_bytes(encode(dict(
            source="HD01", recordedDate="2025-11-20",
            redactions=[[20, 20, 120, 60]], start=0, duration=6,
        )))
        reply = self.add("evidence", source, "--uri", "asset://work/hd", "--clip-spec", options)
        self.assertEqual(reply["clip"]["schema"], "EvidenceClip/v2")
        self.assertEqual((reply["clip"]["width"], reply["clip"]["height"], reply["clip"]["frames"]), (1920, 1080, 180))

        spec = dict(
            schema="ShowResources/v1",
            fonts=dict(bold=dict(uri="asset://work/font", family="Square", weight=700)),
            speakers=dict(mei=dict(displayName="A")),
            texts=dict(opening="AAA", stageLabel="AB", lineOne="AB"),
            pages={
                "lantern-cutaway": dict(
                    type="evidence-inset", layout="full", uri="asset://work/hd", title="HD",
                    keys=[
                        dict(frame=0, sourceFrame=0),
                        dict(frame=1, sourceFrame=90),
                        dict(frame=2, sourceFrame=90),
                    ],
                    camera=[
                        dict(frame=0, zoom=1),
                        dict(frame=1, roi=[480, 270, 960, 540], ease="linear", dim=0.5),
                    ],
                    spotlights=[
                        dict(id="s1", span=[0, 2], shape="rect", rect=[520, 300, 760, 420], dim=0.5,
                             borderColor="#ffca54", borderWidth=3),
                    ],
                    annotations=[
                        dict(id="b1", kind="box", span=[0, 2], rect=[560, 320, 320, 140], style="corners", label="HD"),
                        dict(id="c1", kind="circle", span=[0, 2], center=[1020, 460], radius=48, style="pulse"),
                        {"id": "a1", "kind": "arrow", "span": [0, 2], "from": [540, 520], "to": [720, 420]},
                        dict(id="k1", kind="callout", span=[0, 2], anchor=[760, 390], text="HD PIN", detail="2.0x"),
                        dict(id="l1", kind="loupe", span=[0, 2], target=[1020, 460], sourceRadius=44, label="2x"),
                        dict(id="p1", kind="step-badge", span=[0, 2], anchor=[560, 320], step=1, label="1"),
                    ],
                )
            },
        )
        manifest = self.base/"resources.json"
        manifest.write_bytes(encode(spec))
        self.add("resources", manifest)
        self.cli("align", "--file", self.alignfile)
        self.accept_cover()
        approved = self.approve()
        frames = approved["evidence"]["display"]["frames"]
        self.assertNotEqual(frames[4]["sha256"], frames[5]["sha256"])
        delivered = self.cli("render")
        self.assertEqual(delivered["receipt"]["frames"], [f["sha256"] for f in frames])
        archive_dir = self.base/"archive-out"
        archived = self.cli("archive", "--out", str(archive_dir))
        self.assertTrue(archived["verified"])
