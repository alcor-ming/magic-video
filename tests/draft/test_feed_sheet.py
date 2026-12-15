import base64
import json
from pathlib import Path
import random
import shutil
import struct
from time import perf_counter
import unittest
from unittest.mock import patch
import zlib

from apps.creator.workflow import review_sheet as sheet
from tests.work.fixture import Journey


def png_from_payload(width, height, channels, data):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    header = struct.pack(">IIBBBBB", width, height, 8, 2 if channels == 3 else 6, 0, 0, 0)
    return sheet.SIGNATURE + chunk(b"IHDR", header) + chunk(b"IDAT", data[:5]) + chunk(
        b"IDAT", data[5:]) + chunk(b"IEND", b"")


def with_filters(channels, width=3, height=5):
    rows = [bytes((i * 73 + j * 31 + j * i // 19) % 256 for i in range(width * channels))
            for j in range(height)]
    raw = bytearray()
    for y, current in enumerate(rows):
        previous = rows[y - 1] if y else bytes(len(current))
        filt = y % 5
        raw.append(filt)
        for i, value in enumerate(current):
            if filt == 0:
                predictor = 0
            elif filt == 2:
                predictor = previous[i]
            else:
                left = current[i - channels] if i >= channels else 0
                up = previous[i]
                if filt == 1:
                    predictor = left
                elif filt == 3:
                    predictor = (left + up) // 2
                else:
                    corner = previous[i - channels] if i >= channels else 0
                    estimate = left + up - corner
                    predictor = min((left, up, corner), key=lambda x: abs(x - estimate))
            raw.append((value - predictor) % 256)
    return rows, png_from_payload(width, height, channels, zlib.compress(raw))


class SheetCodec(unittest.TestCase):
    def test_rgb_rgba_and_all_filters(self):
        for channels in (3, 4):
            rows, png = with_filters(channels)
            self.assertEqual(sheet.decode_png(png), (3, 5, channels, rows))
            with self.assertRaises(ValueError):
                sheet.decode_png(png[:-1])

    def test_exact_area_for_integer_and_fractional_blocks(self):
        rgb = bytes([0, 60, 120, 80, 140, 200])
        line = rgb * 480
        data = sheet.encode_png(960, 540, [line] * 540)
        self.assertEqual(sheet.thumbnail(data), bytes([40, 100, 160]) * 480 * 270)
        lone = bytes([255, 0, 0]) + bytes(480 * 3)
        tile = sheet.thumbnail(sheet.encode_png(481, 1, [lone]))
        self.assertEqual(tile[:6], bytes([254, 0, 0, 0, 0, 0]))
        self.assertEqual(len(tile), 480 * 270 * 3)

    def test_node_batch_matches_python_for_both_colors_and_all_filters(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("Node runtime unavailable")
        cases = [(channels, width, height) for channels in (3, 4)
                 for width, height in [(960, 540), (481, 271), (3, 5)]]
        images = [with_filters(*case)[1] for case in cases]
        tiles = sheet._node_thumbnails(node, images)
        for case, image, tile in zip(cases, images, tiles):
            with self.subTest(channels=case[0], size=case[1:]):
                self.assertTrue(tile == sheet.thumbnail(image))

    def test_node_rejects_malformed_pngs(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("Node runtime unavailable")
        _, valid = with_filters(4)
        raw = b"\0" * 4
        payload = zlib.compress(raw)
        malformed = {
            "signature": valid[1:],
            "truncated end": valid[:-1],
            "trailing PNG data": valid + b"\0",
            "bad CRC": valid[:29] + bytes([valid[29] ^ 1]) + valid[30:],
            "invalid dimensions": png_from_payload(0, 1, 3, payload),
            "invalid zlib stream": png_from_payload(1, 1, 3, payload[2:]),
            "truncated zlib stream": png_from_payload(1, 1, 3, payload[:-1]),
            "trailing zlib data": png_from_payload(1, 1, 3, payload + b"\0"),
            "oversize stream": png_from_payload(1, 1, 3, zlib.compress(raw * 2)),
            "unknown filter": png_from_payload(1, 1, 3, zlib.compress(b"\5" + raw[1:])),
        }
        for name, image in malformed.items():
            with self.subTest(name=name):
                with self.assertRaises(ValueError):
                    sheet.decode_png(image)
                with self.assertRaises(ValueError):
                    sheet._node_thumbnails(node, [valid, image])

    def test_large_png_uses_python_when_node_is_missing(self):
        line = bytes([40, 100, 160]) * 960
        data = sheet.encode_png(960, 270, [line] * 270)
        with patch.object(sheet.shutil, "which", return_value=None):
            self.assertEqual(sheet._thumbnails([data]), [bytes([40, 100, 160]) * 480 * 270])

    def test_five_full_hd_paeth_rgba_frames_build_in_under_three_seconds(self):
        if not shutil.which("node"):
            self.skipTest("Node runtime unavailable")
        noise = random.Random(105)
        images = []
        for n in range(0, 61, 15):
            # A Paeth row with a varying prefix and correlated remainder.
            raw = b"".join(b"\4" + noise.randbytes(1024) + bytes(1920 * 4 - 1024) for _ in range(1080))
            png = png_from_payload(1920, 1080, 4, zlib.compress(raw, level=1))
            images.append(dict(n=n, png=base64.b64encode(png)))
        start = perf_counter()
        result, metadata = sheet.build_feed_sheet("sample.png", dict(p=30, q=1), 61, images)
        elapsed = perf_counter() - start
        print(f"5 × 1080p Paeth RGBA build_feed_sheet: {elapsed:.3f}s", flush=True)
        self.assertLess(elapsed, 3.0)
        self.assertEqual(sheet.decode_png(result)[:3], (2400, 298, 3))
        self.assertEqual([item["n"] for item in metadata["samples"]], [0, 15, 30, 45, 60])
        self.assertGreater(metadata["meanFrameDiff0to2s"], 0)

    def test_sampling_and_pairwise_mean(self):
        for rate in (dict(p=30, q=1), dict(p=30000, q=1001)):
            self.assertEqual([n for _, n in sheet.sample_frames(rate, 61)], [0, 15, 30, 45, 60])
        rate = dict(p=5, q=1)
        self.assertEqual([n for _, n in sheet.sample_frames(rate, 7)], [0, 2, 5, 6, 6])
        images = [dict(n=n, png=base64.b64encode(sheet.encode_png(1, 1, [bytes([color] * 3)])))
                  for n, color in [(0, 0), (2, 255), (5, 0), (6, 255)]]
        path = Path("sample.png")
        result, metadata = sheet.build_feed_sheet(path, rate, 7, images)
        w, h, _, rows = sheet.decode_png(result)
        self.assertEqual((w, h), (2400, 298))
        self.assertEqual([x["diffFromPrev"] for x in metadata["samples"]], [None, 1, 1, 1, 0])
        self.assertEqual(metadata["meanFrameDiff0to2s"], .75)
        self.assertNotEqual(rows[14], rows[0])
        self.assertEqual([rows[28][480 * 3 * i] for i in range(5)], [0, 255, 0, 255, 255])


class FeedCLI(Journey):
    def test_preview_check_and_output_isolation(self):
        self.ready()
        show = self.show.read_text().replace("  - {frame: 90, preset: day}",
            "  - {frame: 15, preset: dusk}\n  - {frame: 30, preset: night}\n"
            "  - {frame: 45, preset: dusk}\n  - {frame: 60, preset: day}")
        source = "  - {frame: 0, eye: [0.8, 1.45, 6.4], aim: host.eyes, fovY: 32}"
        camera = [source.replace("frame: 0", f"frame: {15*i}").replace("fovY: 32", f"fovY: {32 + i/2}")
                  for i in range(1, 5)]
        self.show.write_text(show.replace(source, "\n".join([source, *camera])))
        self.add("show", self.show)
        for verb in ("preview", "check"):
            output = self.base / (verb + ".png")
            result = self.cli(verb, "--feed-sheet", output)
            if verb == "check":
                self.assertEqual(result["opening"], 60)
            report = result["feedSheet"]
            self.assertEqual(report, json.loads(output.with_suffix(".json").read_bytes()))
            self.assertEqual(sheet.decode_png(output.read_bytes())[:3], (2400, 298, 3))
            self.assertEqual(report["tileSize"], [480, 270])
            self.assertEqual([x["n"] for x in report["samples"]], [0, 15, 30, 45, 60])
            self.assertEqual(len({x["sha256"] for x in report["samples"]}), 5)
            self.assertFalse(report["deliveryEligible"])
            self.assertEqual(report["source"], "preview")
            self.assertGreater(report["meanFrameDiff0to2s"], 0)
            self.assertLessEqual(report["meanFrameDiff0to2s"], 1)
        for target in (self.root / "nested.png", self.root / "../escape.png", self.gen / "override.png"):
            self.cli("preview", "--feed-sheet", target, error="feed-sheet-path")
        outside = self.base / "outside.png"
        outside.write_bytes(b"preserve")
        for ext in (".png", ".json"):
            symlink = (self.base / "linked").with_suffix(ext)
            symlink.symlink_to(outside)
            self.cli("preview", "--feed-sheet", symlink.with_suffix(".png"), error="unsafe-file")
            symlink.unlink()
        self.assertEqual(outside.read_bytes(), b"preserve")
