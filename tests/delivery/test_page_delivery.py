from contracts.work.model import encode
from tests.admission.font_fixture import square_font
from .fixture import Managed


class PageDelivery(Managed):
    def test_offline_page_in_final_receipt(self):
        self.ready()
        uri = "asset://work/letters"
        font = self.base / "type.ttf"
        font.write_bytes(square_font("ABSIM"))
        self.add("media", font, "--uri", uri)
        page = dict(type="sim-ui", title="AB", nodes=[dict(id="chat", kind="chat", text="AB",
                    bounds=[510, 345, 700, 116])], events=[dict(action="click", frame=1, target="chat")])
        spec = dict(schema="ShowResources/v1", fonts=dict(bold=dict(uri=uri, family="Square", weight=700)),
                    speakers=dict(mei=dict(displayName="A", voiceProfile="private-voice")),
                    texts=dict(opening="AAA", stageLabel="AB", lineOne="AB"), pages={"lantern-cutaway": page})
        manifest = self.base / "resources.json"
        manifest.write_bytes(encode(spec))
        self.add("resources", manifest)
        self.cli("align", "--file", self.alignfile)
        preview = self.cli("preview", "--frames", "4", "5", "4")["images"]
        self.assertEqual(preview[0], preview[2])
        self.assertNotEqual(preview[0]["png"], preview[1]["png"])
        self.assertIn("simulation", [b["id"] for b in preview[0]["projectionReport"]["dom"]])
        self.assertNotIn("private-voice", str(preview))
        self.accept_cover()
        frames = self.approve()["evidence"]["display"]["frames"]
        self.assertTrue(all(frame["fonts"] and all("Square" in f for f in frame["fonts"]) for frame in frames))
        self.assertEqual(self.cli("render")["receipt"]["frames"], [frame["sha256"] for frame in frames])
        self.assertEqual(self.cli("archive", "--out", self.out), self.verify()["result"])
