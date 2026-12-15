import json
import struct
import subprocess
import zlib

from contracts.work.model import encode
from tests.admission.font_fixture import square_font
from .fixture import Managed


def cutout(width, height, paint):
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))
    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    rows = b"".join(b"\0"+b"".join(bytes(paint(x, y)) for x in range(width)) for y in range(height))
    return b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR", header)+chunk(b"IDAT", zlib.compress(rows))+chunk(b"IEND", b"")


class PaperDelivery(Managed):
    def test_managed_paper(self):
        self.ready()
        self.add("voice", self.wav)
        text = self.show.read_text()
        self.show.write_text(text[:text.index("    - {id: host")] + """
    - {id: host, asset: paper-host, at: [-0.6, 0, 0], pivots: {eyes: [0, 1.8, 0], shelf: [1.2, 0.88, 0.1]}}
    - {id: lamp, parent: host.shelf, asset: red-lantern, at: [0, 0, 0], pivots: {}}
  actions: []
""" + text[text.index("lighting:"):].replace("[0.8, 1.45, 6.4]", "[0, 1.50, 6.4]"))
        self.add("show", self.show)

        def media(name, data, ext=".png"):
            uri = "asset://work/" + name
            path = self.base / (name + ext)
            path.write_bytes(data)
            self.add("media", path, "--uri", uri)
            return uri

        actor = media("host", cutout(96, 128, lambda x, y: (160, 121, 84, 255*int(16 <= x < 80 and 8 <= y < 120))))
        patch = media("patch", cutout(12, 12, lambda x, y: (55, 30, 22, 255*int(3 <= x < 9 and 3 <= y < 9))))
        wall = media("wall", cutout(16, 16, lambda x, y: (92, 128, 144, 255)))
        atlas = media("atlas", cutout(256, 128, lambda x, y: (20, 30, 220, 255*int(8 <= x%128 < 120 and 8 <= y < 120))))
        font = media("square", square_font("AB"), ".ttf")
        spec = dict(schema="ShowResources/v1", fonts=dict(bold=dict(uri=font, family="Square", weight=700)),
                    texts=dict(opening="AAA", lineOne="AB", stageLabel="AB"), speakers=dict(mei=dict(displayName="A")),
                    actors={"paper-host": dict(uri=actor, height=2.24, feet=[[32, 120], [64, 120]], speakerId="mei",
                        receiver="floor", visibleBounds=[16, 8, 80, 120], headBox=[.17, .08, .83, .51],
                        faceBox=[.27, .1, .73, .46], faceMetrics=dict(eyeBox=[.35, .2, .65, .26875],
                        foreheadY=.16, chinY=.4), faceRig=dict(baseUri=actor, rect=[42, 34, 54, 46],
                        mouth=dict(halfUri=patch, openUri=patch)))},
                    props={"red-lantern": dict(uri=actor, height=.35, visibleBounds=[16, 8, 80, 120], feet=[[48, 120]],
                        states=[dict(sprite=dict(uri=atlas, cols=2, rows=1, frames=2, fps=2), span=[1, 4],
                                     height=.35, feet=[[64, 120]], visibleBounds=[8, 8, 120, 120])])},
                    stages={"window-theatre": dict(type="paper-stage", layers=[dict(id="wall", uri=wall, role="bg")],
                        receivers=[dict(id="floor", kind="floor", center=[0, 0, 0], size=[10, 8], color="#af9272")])},
                    pages={"lantern-cutaway": dict(type="card-page", cards=[dict(title="B"), dict(title="A"),
                                                                           dict(title="B"), dict(title="A")])})
        manifest = self.base / "resources.json"
        manifest.write_bytes(encode(spec))
        self.add("resources", manifest)
        self.cli("align", "--file", self.alignfile)
        self.cli("plan", error="invalid-resources")
        envelope = self.base / "env.json"
        envelope.write_bytes(encode(dict(voiceId=self.master["audioId"], stepSamples=24000, rms=[3500]*8)))
        self.add("envelope", envelope)
        result = self.cli("plan")["formal"]
        self.assertTrue({font, actor, patch, wall, atlas} <= set(result["closure"]))
        self.assertTrue(result["plan"]["stage"]["paper"]["voiced"])
        def pixel():
            shot = self.cli("preview", "--frames", "2")["images"][0]
            x, y, w, h = shot["projectionReport"]["props"][0]["bodyRect"]
            script = """
import {readFileSync} from 'node:fs'
import {decodePNG} from './tests/host/png.mjs'
const png = decodePNG(Buffer.from(readFileSync(0,'utf8'),'base64'))
console.log(JSON.stringify(png.pixel(...process.argv.slice(1).map(Number))))
"""
            return json.loads(subprocess.check_output(["node", "--input-type=module", "-e", script,
                str(round((x+w/2)*19.2)), str(round((y+h/2)*10.8))], input=shot["png"].encode(), env=self.env))
        prior = pixel()
        alignment = self.cli("show")["derived"]["alignment"]
        media("atlas", cutout(256, 128, lambda x, y: (220 if x >= 128 else 20, 30, 20 if x >= 128 else 220,
                                                       255*int(8 <= x%128 < 120 and 8 <= y < 120))))
        self.assertEqual(alignment, self.cli("show")["derived"]["alignment"])
        changed = pixel()
        self.assertGreater(prior[2], prior[0])
        self.assertGreater(changed[0], changed[2])
        check = self.cli("check")
        self.assertEqual(check["checkedFrames"], 8)
        self.accept_cover()
        display = self.approve()["evidence"]["display"]
        receipt = self.cli("render")["receipt"]
        self.assertEqual(receipt["frames"], [frame["sha256"] for frame in display["frames"]])
        self.assertEqual(self.cli("archive", "--out", self.out), self.verify()["result"])
