from contracts.work.model import encode
from tests.admission.font_fixture import square_font
from tests.work.test_resources import png
from .fixture import Managed

DELIVERY_CUSTOM_SCENE = b"""
export function mount({ container, gsap, safeZone, assets, fps }) {
  const root = document.createElement('div')
  root.style.cssText = 'position:absolute;inset:0;background:#193e41;display:flex;align-items:center;justify-content:center'
  const card = document.createElement('div')
  card.dataset.nodeId = 'hero'
  card.dataset.readIntent = 'required'
  card.style.cssText = 'padding:28px 48px;background:#fff4d7;color:#282638;border-radius:16px;font-size:56px;font-weight:700'
  card.textContent = 'AB'
  if (assets.mark?.url) {
    const img = document.createElement('img')
    img.src = assets.mark.url
    img.style.cssText = 'width:32px;height:32px;margin-right:12px'
    card.prepend(img)
  }
  root.append(card)
  container.append(root)
  const tl = gsap.timeline({ paused: true })
  tl.fromTo(card, { y: 24, opacity: 0.7 }, { y: 0, opacity: 1, duration: 2 * fps.q / fps.p }, 0)
  return {
    seek(frame) {
      const t = Math.max(0, frame * fps.q / fps.p)
      tl.totalTime(t, false)
      tl.render(t, false, true)
    },
    dispose() {
      tl.kill()
      container.replaceChildren()
    }
  }
}
"""


class DomGsapDelivery(Managed):
    def test_custom_gsap_and_layout_overrides_offline_delivery_and_archive(self):
        self.ready()
        font_uri = "asset://work/letters"
        scene_uri = "asset://work/custom-scene"
        mark_uri = "asset://work/mark"
        overrides_uri = "asset://work/layout-overrides"

        font = self.base / "type.ttf"
        font.write_bytes(square_font("AB012"))
        self.add("media", font, "--uri", font_uri)

        mark = self.base / "mark.png"
        mark.write_bytes(png(180))
        self.add("media", mark, "--uri", mark_uri)

        scene = self.base / "custom.mjs"
        scene.write_bytes(DELIVERY_CUSTOM_SCENE)
        self.add("media", scene, "--uri", scene_uri)

        overrides = {
            "schema": "LayoutOverrides/v1",
            "pages": {"section": {"hero": {"x": 16, "y": -12, "fontSize": 60}}},
        }
        overrides_file = self.base / "layoutOverrides.json"
        overrides_file.write_bytes(encode(overrides))
        self.add("media", overrides_file, "--uri", overrides_uri)

        spec = {
            "schema": "ShowResources/v1",
            "fonts": {"bold": {"uri": font_uri, "family": "Square", "weight": 700}},
            "speakers": {"mei": {"displayName": "A"}},
            "texts": {"opening": "AAA", "stageLabel": "AB", "lineOne": "AB"},
            "layoutOverrides": overrides_uri,
            "pages": {
                "lantern-cutaway": {
                    "type": "custom-gsap",
                    "uri": scene_uri,
                    "assets": {"mark": mark_uri},
                }
            },
        }
        manifest = self.base / "resources.json"
        manifest.write_bytes(encode(spec))
        self.add("resources", manifest)
        self.cli("align", "--file", self.alignfile)

        planned = self.cli("plan")["formal"]
        self.assertEqual(planned["plan"]["layoutOverrides"], overrides)
        self.assertTrue({font_uri, scene_uri, mark_uri, overrides_uri} <= set(planned["closure"]))

        preview = self.cli("preview", "--frames", "4", "5", "4")["images"]
        self.assertEqual(preview[0], preview[2])
        self.assertNotEqual(preview[0]["png"], preview[1]["png"])

        self.accept_cover()
        frames = self.approve()["evidence"]["display"]["frames"]
        self.assertTrue(all(frame["fonts"] and all("Square" in f for f in frame["fonts"]) for frame in frames))
        self.assertEqual(self.cli("render")["receipt"]["frames"], [frame["sha256"] for frame in frames])
        self.assertEqual(self.cli("archive", "--out", self.out), self.verify()["result"])
