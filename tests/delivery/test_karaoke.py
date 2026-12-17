from contracts.work.model import encode
from tests.admission.font_fixture import square_font
from tests.work.test_resources import WORK, caption_skin, png
from .fixture import Managed


class KaraokeDelivery(Managed):
    def test_themed_ornament_final_closure(self):
        self.ready()
        self.show.write_text(self.show.read_text().replace("[intro]", "[{cue: intro, side: right}]"))
        self.add("show", self.show)
        self.alignfile.write_bytes(encode(dict(cues=[dict(id="intro", start=0, end=96000,
                                                         speaker="mei", text="lineOne")])))
        self.cli("align", "--file", self.alignfile)
        image = self.base / "crest.png"
        image.write_bytes(png())
        self.add("media", image, "--uri", WORK)
        spec = dict(schema="ShowResources/v1", speakers=dict(mei=dict(displayName="A", captionSkin=caption_skin())))
        manifest = self.base / "resources.json"
        manifest.write_bytes(encode(spec))
        self.add("resources", manifest)
        self.assertIn(WORK, self.cli("plan")["formal"]["closure"])
        self.accept_cover()
        self.assertTrue(self.approve()["evidence"]["display"]["frames"])

    def test_work_font_closure_and_final_capture(self):
        self.ready()
        uri = "asset://work/square"
        font = self.base / "square.ttf"
        font.write_bytes(b"OTTO" + bytes(120))
        self.add("media", font, "--uri", uri, error="magic-mismatch")
        font.write_bytes(square_font("AB"))
        asset = self.add("media", font, "--uri", uri)["asset"]
        self.assertEqual(asset["kind"], "font")
        spec = dict(schema="ShowResources/v1", fonts=dict(bold=dict(uri=uri, family="Square", weight=700)),
                    speakers=dict(mei=dict(displayName="A")), texts=dict(opening="AAA", stageLabel="AB", lineOne="AB"),
                    pages={"lantern-cutaway": dict(type="card-page", cards=[dict(title="B"), dict(title="A"),
                                                                          dict(title="B"), dict(title="A")])})
        manifest = self.base / "resources.json"
        manifest.write_bytes(encode(spec))
        self.add("resources", manifest)
        row = dict(id="intro", start=0, end=192000, speaker="mei", text="lineOne",
                   chars=[dict(c="A", aligned=True, start=0, end=96000),
                          dict(c="B", aligned=True, start=96000, end=192000)])
        self.alignfile.write_bytes(encode(dict(cues=[row])))
        self.cli("align", "--file", self.alignfile)
        self.assertIn(uri, self.cli("plan")["formal"]["closure"])
        self.accept_cover()
        display = self.approve()["evidence"]["display"]
        self.assertTrue(all(any("Square" in name for name in frame["fonts"]) for frame in display["frames"]))
