import subprocess
import unittest
import zlib
from datetime import datetime, timezone
from importlib import import_module
from unittest.mock import patch

from contracts.assets.evidence import provenance
from contracts.generation.canonical import ContractError
from contracts.work.model import encode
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


class ClipImport(Journey):
    def test_cut_and_plan(self):
        self.ready()
        movie = self.base/"source.mov"
        subprocess.run([ffmpeg(), "-v", "error", "-f", "lavfi", "-i", "testsrc=size=160x90:rate=30",
                        "-f", "lavfi", "-i", "sine=frequency=440", "-t", "2", "-c:v", "png",
                        "-c:a", "pcm_s16le", str(movie)], check=True)
        opts = self.base/"clip.json"
        spec = dict(source="Lab", capturedAt="2025-04-05T12:00:00Z", start=.5, duration=1, redactions=[[2, 2, 30, 20]])
        opts.write_bytes(encode(dict(spec, duration=6)))
        args = "evidence", movie, "--uri", URI, "--clip-spec", opts
        self.add(*args, error="evidence-duration")
        opts.write_bytes(encode(spec))
        reply = self.add(*args)
        clip = reply["clip"]
        self.assertEqual((clip["frames"], clip["recordedDate"], clip["muted"]), (30, "2025-04-05", True))
        resources = self.base/"resources.json"
        page = dict(type="evidence-inset", uri=URI, title="Test", bounds=[1040, 90, 800, 480])
        resources.write_bytes(encode(dict(schema="ShowResources/v1", pages={"lantern-cutaway": page})))
        self.add("resources", resources)
        closure = self.cli("plan")["formal"]["closure"]
        self.assertIn(URI, closure)
        self.assertIn(clip["tiles"][0]["uri"], closure)
        preview = self.cli("preview", "--frames", "218", "230", "218")["images"]
        self.assertEqual(preview[0], preview[2])
        self.assertNotEqual(preview[0]["sha256"], preview[1]["sha256"])
