from contracts.work.model import encode
from tests.work.test_resources import WORK, png
from .fixture import Managed


class StageDelivery(Managed):
    def test_offline_resources(self):
        self.ready()
        art = self.base / "art.png"
        art.write_bytes(png())
        self.add("media", art, "--uri", WORK)
        manifest = self.base / "resources.json"
        manifest.write_bytes(encode({
            "schema": "ShowResources/v1",
            "texts": {"opening": "小剧场", "lineOne": "开场了"},
            "speakers": {"mei": {"name": "阿梅", "portrait": WORK, "background": "#773443"}},
            "stages": {"window-theatre": {"type": "layered-stage", "layers": []}},
            "actors": {"paper-host": {"uri": WORK, "speakerId": "mei", "faceBox": [.3, .14, .64, .44]}},
            "props": {"red-lantern": {"uri": WORK}},
            "pages": {"lantern-cutaway": {"type": "card-page", "title": "纸偶", "subtitle": "分层",
                                          "cards": [{"title": "背景", "body": "窗光"}]}}
        }))
        self.add("resources", manifest)
        self.cli("align", "--file", self.alignfile)
        self.assertIn(WORK, self.cli("plan")["formal"]["closure"])
        preview = self.cli("preview", "--frames", "0", "4", "0")["images"]
        self.assertEqual(preview[0], preview[2])
        self.assertEqual(self.cli("check")["opening"], 4)
        self.cli("check", "--final", error="cover-required")
        self.accept_cover()
        evidence = self.approve()["evidence"]["display"]
        result = self.cli("render")["receipt"]
        self.assertEqual(result["frames"], [row["sha256"] for row in evidence["frames"]])
        self.assertEqual(len(result["frames"]), 8)
        archived = self.cli("archive", "--out", self.out)
        self.assertEqual(self.verify()["result"], archived)
