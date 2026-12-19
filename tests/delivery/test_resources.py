from contracts.work.model import encode
from tests.work.test_resources import WORK, brand_skin, hook_skin, png
from .fixture import Managed


class StageDelivery(Managed):
    def test_hook_skin_delivery(self):
        self.ready()
        manifest = self.base / "resources.json"
        skin = dict(hook_skin(), anchor=[1100, 150], width=660, rotateDeg=0, accentTerms=["亮"])
        manifest.write_bytes(encode(dict(schema="ShowResources/v1", texts=dict(opening="纸灯\\n亮了"), hookSkin=skin)))
        self.add("resources", manifest)
        first, cut, replay = self.cli("preview", "--frames", "0", "4", "0")["images"]
        self.assertEqual(first, replay)
        rect = next(row["rect"] for row in first["projectionReport"]["dom"] if row["id"] == "hook")
        for actual, expected in zip(rect, [1100 / 19.2, 150 / 10.8, 660 / 19.2, 660 * 360 / 726 / 10.8]):
            self.assertAlmostEqual(actual, expected, delta=.01)
        self.assertFalse(any(row["id"] == "hook" for row in cut["projectionReport"]["dom"]))
        self.accept_cover()
        evidence = self.approve()["evidence"]["display"]
        self.assertEqual(self.cli("render")["receipt"]["frames"], [row["sha256"] for row in evidence["frames"]])

    def test_brand_emblem_delivery(self):
        self.ready()
        art = self.base / "mark.png"
        art.write_bytes(png())
        self.add("media", art, "--uri", WORK)
        manifest = self.base / "resources.json"
        manifest.write_bytes(encode(dict(schema="ShowResources/v1", brand=dict(text="纸艺 · 灯影 · 01", skin=brand_skin()))))
        self.add("resources", manifest)
        self.assertIn(WORK, self.cli("plan")["formal"]["closure"])
        for frame in self.cli("preview", "--frames", "0", "4")["images"]:
            rect = next(row["rect"] for row in frame["projectionReport"]["dom"] if row["id"] == "brand")
            self.assertAlmostEqual(rect[0], (72 - 44) / 19.2, delta=.01)
            self.assertAlmostEqual(rect[1], (46 - 16) / 10.8, delta=.01)
            self.assertAlmostEqual(rect[3], 100 / 10.8, delta=.01)
        self.accept_cover()
        evidence = self.approve()["evidence"]["display"]
        self.assertEqual(self.cli("render")["receipt"]["frames"], [row["sha256"] for row in evidence["frames"]])

    def test_offline_resources(self):
        self.ready()
        art = self.base / "art.png"
        art.write_bytes(png())
        self.add("media", art, "--uri", WORK)
        manifest = self.base / "resources.json"
        manifest.write_bytes(encode({
            "schema": "ShowResources/v1",
            "texts": {"opening": "小剧场", "lineOne": "开场了"},
            "speakers": {"mei": {"displayName": "阿梅", "voiceProfile": "test-profile", "portrait": WORK, "background": "#773443"}},
            "brand": {"text": "纸艺 · 01", "dots": ["#448899", "#dd7733"]},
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
        check = self.cli("check")
        self.assertEqual((check["opening"], check["checkedFrames"]), (4, 8))
        self.assertNotIn("test-profile", str(check))
        report = preview[0]["projectionReport"]
        self.assertEqual(report["schema"], "ProjectionReport/v1")
        self.assertEqual(report, check["images"][0]["projectionReport"])
        self.assertEqual(report["actors"][0]["id"], "host")
        self.assertEqual(report["props"][0]["id"], "lamp")
        self.assertIn("brand", [b["id"] for b in report["dom"]])
        self.cli("check", "--final", error="cover-required")
        self.accept_cover()
        review = self.approve()
        evidence = review["evidence"]["display"]
        self.assertFalse(any((self.store.objects / frame["sha256"]).exists() for frame in evidence["frames"]))
        result = self.cli("render")["receipt"]
        self.assertEqual(result["frames"], [row["sha256"] for row in evidence["frames"]])
        self.assertEqual(len(result["frames"]), 8)
        self.assertEqual(result["video"], review["video"])
        self.assertEqual(result["videoMeta"], review["videoMeta"])
        archived = self.cli("archive", "--out", self.out)
        self.assertEqual(self.verify()["result"], archived)
