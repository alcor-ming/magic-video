from contracts.work.model import encode
from tests.admission.font_fixture import square_font
from tests.admission.test_glb import fixture as glb_fixture, pack as glb_pack
from .fixture import Managed

DELIVERY_CUSTOM_3D = b"""
export function mount({ THREE, group, paints, assets, createDeskSurface, createTimeline }) {
  const desk = createDeskSurface({ style: 'cutting-mat', width: 12, depth: 10 })
  group.add(desk.mesh)
  const geo = new THREE.BoxGeometry(0.55, 0.55, 0.55)
  const block = new THREE.Mesh(geo, paints.ink('#e56f49', 'PAGE'))
  block.castShadow = true
  block.receiveShadow = true
  block.position.set(-0.45, 0.35, 0)
  group.add(block)
  let glb = null
  if (assets.model?.cloneModel) {
    glb = assets.model.cloneModel()
    glb.traverse(m => { if (m.isMesh) { m.material = paints.ink('#ffca54', 'PAGE'); m.castShadow = m.receiveShadow = true } })
    glb.position.set(0.55, 0.28, 0)
    glb.scale.setScalar(0.55)
    group.add(glb)
  }
  const state = { rot: 0, lift: 0.35 }
  const motion = createTimeline(tl => {
    tl.to(state, { rot: 1.2, lift: 0.58, duration: 0.08, ease: 'power2.out' }, 0)
  })
  return {
    seek(frame) {
      motion.seekFrame(frame)
      block.rotation.y = state.rot
      block.position.y = state.lift
      if (glb) glb.rotation.y = -state.rot
      return {
        view: { eye: [0.3, 1.4, 3.2], aim: [0, 0.42, 0], fovY: 34 },
        transforms: [{ id: 'block', rot: Number(state.rot.toFixed(3)) }],
        callouts: [{ id: 'c1', label: 'AB', world: [-0.45, state.lift + 0.3, 0], side: 'left', color: '#ffca54' }],
      }
    },
    dispose() {
      geo.dispose()
    },
  }
}
"""


class Stage3dCasesDelivery(Managed):
    def test_custom_stage3d_with_glb_and_font_offline_delivery_and_archive(self):
        self.ready()
        font_uri = "asset://work/letters"
        mod_uri = "asset://work/case3d"
        glb_uri = "asset://work/model"

        font = self.base / "type.ttf"
        font.write_bytes(square_font("AB012"))
        self.add("media", font, "--uri", font_uri)

        model = self.base / "model.glb"
        model.write_bytes(glb_pack(*glb_fixture(True)))
        self.add("media", model, "--uri", glb_uri)

        scene = self.base / "case3d.mjs"
        scene.write_bytes(DELIVERY_CUSTOM_3D)
        self.add("media", scene, "--uri", mod_uri)

        spec = {
            "schema": "ShowResources/v1",
            "fonts": {"bold": {"uri": font_uri, "family": "Square", "weight": 700}},
            "speakers": {"mei": {"displayName": "A"}},
            "texts": {"opening": "AAA", "stageLabel": "AB", "lineOne": "AB"},
            "pages": {
                "lantern-cutaway": {
                    "type": "custom-stage3d",
                    "uri": mod_uri,
                    "title": "AB",
                    "lighting": "dusk",
                    "assets": {"model": glb_uri},
                }
            },
        }
        manifest = self.base / "resources.json"
        manifest.write_bytes(encode(spec))
        self.add("resources", manifest)
        self.cli("align", "--file", self.alignfile)

        planned = self.cli("plan")["formal"]
        self.assertTrue({font_uri, mod_uri, glb_uri} <= set(planned["closure"]))

        preview = self.cli("preview", "--frames", "4", "5", "4")["images"]
        self.assertEqual(preview[0], preview[2])
        self.assertNotEqual(preview[0]["png"], preview[1]["png"])

        self.accept_cover()
        frames = self.approve()["evidence"]["display"]["frames"]
        self.assertTrue(all(frame["fonts"] and all("Square" in f for f in frame["fonts"]) for frame in frames))
        self.assertEqual(self.cli("render")["receipt"]["frames"], [frame["sha256"] for frame in frames])
        self.assertEqual(self.cli("archive", "--out", self.out), self.verify()["result"])
