from apps.creator.workflow.generation import open_generation
from contracts.work.model import encode
from core.domain.work.plan import stage_bundle
from tests.admission.test_glb import fixture as glb_fixture, pack as glb_pack
from tests.contract.test_stage3d_cases import CLEAN_STAGE3D_MODULE, sample_stage3d_pages
from tests.work.fixture import Journey
from tests.work.test_resources import png


class Stage3dCasesWork(Journey):
    def test_custom_stage3d_import_guard_closure_and_timeref_replan(self):
        self.ready()
        mod_uri = "asset://work/case3d"
        bad_uri = "asset://work/bad3d"
        glb_uri = "asset://work/model"
        card_uri = "asset://work/card"

        # Import clean 3D module, GLB, and PNG texture
        good_mod = self.base / "case3d.mjs"
        good_mod.write_bytes(CLEAN_STAGE3D_MODULE)
        reply = self.add("media", good_mod, "--uri", mod_uri)
        self.assertEqual(reply["asset"]["kind"], "scene-module")

        # A module that passes DOM scene_module import (uses document) must still be blocked when bound to custom-stage3d!
        dom_only_mod = self.base / "dom_only.mjs"
        dom_only_mod.write_bytes(b"export function mount({container}){ const x = document.title; return { seek(){} } }")
        self.add("media", dom_only_mod, "--uri", bad_uri)

        model_file = self.base / "model.glb"
        model_file.write_bytes(glb_pack(*glb_fixture(True)))
        self.add("media", model_file, "--uri", glb_uri)

        card_file = self.base / "card.png"
        card_file.write_bytes(png(160))
        self.add("media", card_file, "--uri", card_uri)

        # Reject DOM-touching module when bound to custom-stage3d
        bad_spec = {
            "schema": "ShowResources/v1",
            "pages": {"lantern-cutaway": {"type": "custom-stage3d", "uri": bad_uri}},
        }
        bad_manifest = self.base / "bad_resources.json"
        bad_manifest.write_bytes(encode(bad_spec))
        self.add("resources", bad_manifest)
        self.cli("plan", error="scene-module-stage3d-guard")

        # Commit clean custom-stage3d with GLB + PNG + exploded-lantern prop
        pages = sample_stage3d_pages()
        pages["custom3d"]["events"] = [{"action": "custom", "target": "cube", "frame": 1, "duration": 1}]
        spec = {
            "schema": "ShowResources/v1",
            "props": {"lanternAssembly": {"type": "paper-model", "shape": "exploded-lantern", "height": 1.1}},
            "pages": {"lantern-cutaway": pages["custom3d"]},
        }
        manifest = self.base / "resources.json"
        manifest.write_bytes(encode(spec))
        self.add("resources", manifest)

        planned = self.cli("plan")["formal"]
        self.assertTrue({mod_uri, glb_uri, card_uri} <= set(planned["closure"]))
        variant = self.store.load()[2]["wide"]
        bundle = stage_bundle(self.store, variant, open_generation(self.gen), "final-render")
        self.assertEqual(bundle["assets"][mod_uri]["kind"], "scene-module")
        self.assertEqual(bundle["assets"][glb_uri]["kind"], "glb")
        self.assertIn(card_uri, bundle["assets"])

        # Switch to papercraft-board with direct @cue TimeRef and verify CAS + replan
        self.accept_fixture()
        board = pages["board"]
        board["strips"][1]["enterFrame"] = "@cue:explain.start + 20f"
        board["events"] = [{"action": "focus", "target": "s2", "frame": "@cue:explain.start + 25f", "duration": 6}]
        board_spec = {"schema": "ShowResources/v1", "pages": {"lantern-cutaway": board}}
        board_manifest = self.base / "board_resources.json"
        board_manifest.write_bytes(encode(board_spec))
        self.add("resources", board_manifest)

        # Updating resources invalidates previous acceptances and computes exact stage3dSchedules
        planned_board = self.cli("plan")["formal"]
        self.assertIn("stage3dSchedules", planned_board["plan"])
        self.assertEqual(planned_board["plan"]["stage3dSchedules"]["section"]["strips"]["s2"], 5)
        self.assertEqual(planned_board["plan"]["stage3dSchedules"]["section"]["events"], [10])
