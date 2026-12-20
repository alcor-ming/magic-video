import json
import subprocess
import unittest
import zlib
from datetime import datetime, timezone
from importlib import import_module
from unittest.mock import patch

from apps.creator.workflow.generation import open_generation
from contracts.assets.evidence import provenance
from contracts.generation.canonical import ContractError
from contracts.work.model import encode
from core.domain.work.plan import stage_bundle
from core.ports.creation.runtime import ffmpeg
from distribution.admission.media import inspect_media
from .fixture import Journey

evidence = import_module("core.media.import.evidence")
URI = "asset://work/experiment"


class Freeze(unittest.TestCase):
    def test_source_and_budget(self):
        for source, day in [("", "2020-01-01"), ("unknown", "2020-01-01"), ("?", "2020-01-01"),
                            ("Lab", None), ("Lab", "2099-01-01"), ("Lab", "2020-02-31"), ("Lab", "1970-01-01")]:
            with self.assertRaises(ContractError):
                provenance(source, day)
        for count, rects in [(151, []), (0, []), (1, [[1, 1, 2, 1]]), (1, [[0, -1, 1, 1]])]:
            with self.assertRaises(ContractError):
                evidence.freeze(URI, "Lab", "2020-01-01", 2, 2, count, rects, bytes(12*count))

    def test_date_at_utc_plus_14_midnight(self):
        with patch("contracts.assets.evidence.datetime", wraps=datetime) as clock:
            clock.now.return_value = datetime(2025, 4, 4, 10, tzinfo=timezone.utc)
            self.assertEqual(provenance("Lab", "2025-04-05"), "2025-04-05")
            with self.assertRaises(ContractError):
                provenance("Lab", "2025-04-06")

    def test_tiles(self):
        args = URI, "Lab", "2020-05-06", 640, 360, 150, [[0, 0, 2, 1]]
        clip, images = evidence.freeze(*args, b"\xff"*(640*360*150*3))
        self.assertTrue(clip["muted"])
        self.assertEqual(sum(t["count"] for t in clip["tiles"]), 150)
        self.assertGreater(len(clip["tiles"]), 1)
        for data, size in images.values():
            self.assertEqual(inspect_media("tile.png", data, 8_000_000), size)
            self.assertEqual(zlib.decompress(data[41:-16])[:8], b"\0\x19\x20\x31\x19\x20\x31\xff")

    def test_v2_freeze_frames_hd_long_segment_and_dedup(self):
        w, h, count = 1920, 1080, 180
        f0 = b"\xff" * (w * h * 3)
        f1 = b"\x20" * (w * h * 3)
        clip, images = evidence.freeze_frames(
            URI, "Desk 01", "2025-05-06", w, h, count, [[0, 0, 4, 2]], f0 * 100 + f1 * 80, fps=30
        )
        self.assertEqual(clip["schema"], "EvidenceClip/v2")
        self.assertEqual(clip["storage"], "frame-pack")
        self.assertEqual((clip["width"], clip["height"], clip["frames"]), (1920, 1080, 180))
        self.assertEqual(len(clip["palette"]), 2)
        self.assertEqual(len(images), 2)
        for data, size in images.values():
            self.assertEqual(inspect_media("frame.png", data, 8_000_000), size)
            # First scanline: filter byte 0 followed by redacted 0x192031 pixels
            self.assertEqual(zlib.decompress(data[41:-16])[:13], b"\0" + b"\x19\x20\x31" * 4)


class ClipImport(Journey):
    def test_cut_and_plan(self):
        self.ready()
        movie = self.base/"source.mov"
        subprocess.run([ffmpeg(), "-v", "error", "-f", "lavfi", "-i", "testsrc=size=160x90:rate=30",
                        "-f", "lavfi", "-i", "sine=frequency=440", "-t", "2", "-c:v", "png",
                        "-c:a", "pcm_s16le", str(movie)], check=True)
        opts = self.base/"clip.json"
        spec = dict(source="Lab", capturedAt="2025-04-05T12:00:00Z", start=.5, duration=1, redactions=[[2, 2, 30, 20]])
        opts.write_bytes(encode(dict(spec, duration=601)))
        args = "evidence", movie, "--uri", URI, "--clip-spec", opts
        self.add(*args, error="evidence-duration")
        opts.write_bytes(encode(dict(spec, duration=6, format="legacy-tiles")))
        self.add(*args, error="evidence-duration")
        opts.write_bytes(encode(spec))
        reply = self.add(*args)
        clip = reply["clip"]
        self.assertEqual(clip["schema"], "EvidenceClip/v2")
        self.assertEqual((clip["frames"], clip["recordedDate"], clip["muted"]), (30, "2025-04-05", True))
        resources = self.base/"resources.json"
        page = dict(type="evidence-inset", uri=URI, title="Test", bounds=[1040, 90, 800, 480])
        resources.write_bytes(encode(dict(schema="ShowResources/v1", pages={"lantern-cutaway": page})))
        self.add("resources", resources)
        closure = self.cli("plan")["formal"]["closure"]
        self.assertIn(URI, closure)
        self.assertIn(clip["palette"][0]["uri"], closure)
        preview = self.cli("preview", "--frames", "218", "230", "218")["images"]
        self.assertEqual(preview[0], preview[2])
        self.assertNotEqual(preview[0]["sha256"], preview[1]["sha256"])

        # Legacy format=legacy-tiles stays backward compatible (EvidenceClip/v1)
        legacy_uri = "asset://work/legacy"
        opts.write_bytes(encode(dict(spec, format="legacy-tiles")))
        legacy_clip = self.add("evidence", movie, "--uri", legacy_uri, "--clip-spec", opts)["clip"]
        self.assertEqual(legacy_clip["schema"], "EvidenceClip/v1")
        self.assertTrue(legacy_clip["tiles"])

    def test_hd_long_segment_on_demand_bundle_and_zoom_annotations(self):
        self.ready()
        # Generate a 7-second (> 5s!) 1920x1080 (> 640px!) clip with clean color transitions
        movie = self.base/"hd-long.mov"
        subprocess.run([ffmpeg(), "-v", "error", "-f", "lavfi",
                        "-i", "testsrc2=size=1920x1080:rate=30",
                        "-t", "7", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "23",
                        "-pix_fmt", "yuv420p", str(movie)], check=True)
        opts = self.base/"hd.json"
        opts.write_bytes(encode(dict(
            source="HD Recorder 02", recordedDate="2025-11-18",
            start=0, duration=6.5, redactions=[[48, 24, 180, 48]],
        )))
        reply = self.add("evidence", movie, "--uri", URI, "--clip-spec", opts)
        clip = reply["clip"]
        self.assertEqual(clip["schema"], "EvidenceClip/v2")
        self.assertEqual((clip["width"], clip["height"], clip["frames"]), (1920, 1080, 195))
        self.assertEqual(clip["redactions"], [[48, 24, 180, 48]])

        # Verify stage_bundle keeps payload tiny via on-demand file descriptors (no base64 blowup)
        resources = self.base/"resources.json"
        page = dict(
            type="evidence-inset", layout="full", uri=URI, title="HD Zoom",
            keys=[
                dict(frame=0, sourceFrame=0),
                dict(frame=15, sourceFrame=45),
                dict(frame=35, sourceFrame=45),
                dict(frame=55, sourceFrame=20),
            ],
            camera=[
                dict(frame=0, zoom=1),
                dict(frame=15, roi=[420, 200, 960, 540], ease="quintic", dim=0.45),
                dict(frame=35, focus=[1200, 480], zoom=2.4, ease="smoothstep"),
            ],
            spotlights=[
                dict(id="roi", span=[12, 48], shape="rect", rect=[460, 220, 880, 460], dim=0.55,
                     borderColor="#ffca54", borderWidth=3),
            ],
            annotations=[
                dict(id="b1", kind="box", span=[12, 48], rect=[520, 260, 380, 140], style="corners"),
                dict(id="c1", kind="circle", span=[15, 48], center=[1200, 480], radius=45, style="pulse"),
                {"id": "a1", "kind": "arrow", "span": [15, 48], "from": [500, 460], "to": [660, 380], "curve": 0.2},
                dict(id="k1", kind="callout", span=[15, 48], anchor=[720, 330], text="HD Focus", detail="1920x1080"),
                dict(id="l1", kind="loupe", span=[15, 48], target=[1200, 480], sourceRadius=44, label="2.4x"),
                dict(id="s1", kind="step-badge", span=[15, 48], anchor=[520, 260], step=1, label="Pin"),
            ],
        )
        resources.write_bytes(encode(dict(schema="ShowResources/v1", pages={"lantern-cutaway": page})))
        self.add("resources", resources)
        plan_reply = self.cli("plan")
        self.assertIn("evidenceSchedules", plan_reply["formal"]["plan"])
        _, _, variants = self.store.load()
        bundle = stage_bundle(self.store, variants["wide"], open_generation(self.gen))
        # Every v2 frame asset uses {kind, sha256, size, file} rather than inline base64
        frame_uri = clip["palette"][0]["uri"]
        self.assertIn("file", bundle["assets"][frame_uri])
        self.assertNotIn("base64", bundle["assets"][frame_uri])
        # Serialized IPC payload for 195 HD 1080p frames stays tiny (< 256 KB instead of > 50 MB!)
        self.assertLess(len(json.dumps(bundle)), 256_000)

        # Random out-of-order preview seek produces deterministic hashes
        preview = self.cli("preview", "--frames", "212", "232", "248", "212")["images"]
        self.assertEqual(preview[0]["sha256"], preview[3]["sha256"])
        self.assertNotEqual(preview[0]["sha256"], preview[1]["sha256"])
        self.assertNotEqual(preview[1]["sha256"], preview[2]["sha256"])
