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
        self.assertEqual(reply["clip"]["redactions"], [[0, 0, 20, 40]])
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
