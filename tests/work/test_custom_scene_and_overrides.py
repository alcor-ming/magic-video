from apps.creator.workflow.generation import open_generation
from contracts.generation.canonical import ContractError
from contracts.work.model import encode
from core.domain.work.overrides import commit_layout_overrides
from core.domain.work.plan import stage_bundle
from tests.admission.test_scene_module import CLEAN_SCENE
from tests.work.fixture import Journey
from tests.work.test_resources import png


class CustomSceneAndOverridesWork(Journey):
    def test_import_custom_scene_and_layout_overrides_with_cas_and_closure(self):
        self.ready()
        scene_uri = "asset://work/custom-scene"
        diagram_uri = "asset://work/diagram"
        overrides_uri = "asset://work/layout-overrides"

        bad_scene = self.base / "bad.mjs"
        bad_scene.write_bytes(b"export function mount(){ fetch('https://evil.example'); return { seek(){} } }")
        self.add("media", bad_scene, "--uri", scene_uri, error="external-url")

        bad_media_scene = self.base / "bad_video.mjs"
        bad_media_scene.write_bytes(b"export function mount({container}){ container.innerHTML='<video></video>'; return { seek(){} } }")
        self.add("media", bad_media_scene, "--uri", scene_uri, error="scene-module-media")

        good_scene = self.base / "scene.mjs"
        good_scene.write_bytes(CLEAN_SCENE)
        reply = self.add("media", good_scene, "--uri", scene_uri)
        self.assertEqual(reply["asset"]["kind"], "scene-module")

        diagram = self.base / "diagram.png"
        diagram.write_bytes(png(180))
        self.add("media", diagram, "--uri", diagram_uri)

        bad_overrides = self.base / "bad_overrides.json"
        bad_overrides.write_bytes(encode({"schema": "Wrong/v1", "pages": {}}))
        self.add("media", bad_overrides, "--uri", overrides_uri, error="invalid-layout-overrides")

        overrides = {
            "schema": "LayoutOverrides/v1",
            "pages": {
                "section": {
                    "hero": {"x": 20, "y": -10, "fontSize": 48, "spacing": 12},
                }
            },
        }
        overrides_file = self.base / "layoutOverrides.json"
        overrides_file.write_bytes(encode(overrides))
        lo_reply = self.add("media", overrides_file, "--uri", overrides_uri)
        self.assertEqual(lo_reply["asset"]["kind"], "json")

        resources = {
            "schema": "ShowResources/v1",
            "layoutOverrides": overrides_uri,
            "pages": {
                "lantern-cutaway": {
                    "type": "custom-gsap",
                    "uri": scene_uri,
                    "title": "Custom Module",
                    "assets": {"diagram": diagram_uri},
                }
            },
        }
        manifest = self.base / "resources.json"
        manifest.write_bytes(encode(resources))
        self.add("resources", manifest)

        planned = self.cli("plan")["formal"]
        self.assertEqual(planned["plan"]["layoutOverrides"], overrides)
        self.assertTrue({scene_uri, diagram_uri, overrides_uri} <= set(planned["closure"]))

        variant = self.store.load()[2]["wide"]
        bundle = stage_bundle(self.store, variant, open_generation(self.gen), "final-render")
        self.assertEqual(bundle["assets"][scene_uri]["kind"], "scene-module")
        self.assertIn(diagram_uri, bundle["assets"])
        self.assertIn(overrides_uri, bundle["assets"])

        # CAS commit helper enforces expected_rev and invalidates plan/preview/check/final.
        self.accept_fixture()
        stale_rev = self.rev - 1
        updated = {
            "schema": "LayoutOverrides/v1",
            "pages": {"section": {"hero": {"x": 36, "y": -4, "fontSize": 52, "spacing": 16}}},
        }
        with self.assertRaisesRegex(ContractError, "cas-conflict"):
            commit_layout_overrides(self.store, "wide", stale_rev, updated, uri=overrides_uri)
        committed = commit_layout_overrides(self.store, "wide", self.rev, updated, uri=overrides_uri)
        self.rev = committed["rev"]
        self.assertEqual(committed["invalidatedAcceptances"], ["check", "final", "plan", "preview"])
        replanned = self.cli("plan")["formal"]
        self.assertEqual(replanned["plan"]["layoutOverrides"], updated)
