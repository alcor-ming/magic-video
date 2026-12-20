import tempfile
import unittest
from importlib import import_module
from pathlib import Path

from contracts.generation.canonical import ContractError
from contracts.work.model import encode
from distribution.admission.gates import admit, allowlist_gate, binary_gate
from .test_admission_j7 import approve, archive, record

evidence = import_module("core.media.import.evidence")


class EvidenceFramePackAdmission(unittest.TestCase):
    def test_v2_hd_frame_pack_passes_four_gates(self):
        # 6 seconds (180 frames > old 150 cap) at 1920x1080 (> old 640px cap) with deduplicated frames.
        w, h, count = 1920, 1080, 180
        f0 = bytes([24, 48, 72]) * (w * h)
        f1 = bytes([44, 92, 118]) * (w * h)
        rgb = f0 * 90 + f1 * 90
        clip, images = evidence.freeze_frames(
            "asset://public/hd-demo", "Screen 01", "2025-11-02", w, h, count,
            [[40, 20, 160, 48]], rgb, fps=30,
        )
        self.assertEqual(clip["schema"], "EvidenceClip/v2")
        self.assertEqual(clip["storage"], "frame-pack")
        self.assertEqual((clip["width"], clip["height"], clip["frames"]), (1920, 1080, 180))
        self.assertEqual(len(clip["palette"]), 2)
        self.assertEqual(len(images), 2)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            records, approvals = [], []
            for idx, (uri, (data, size)) in enumerate(images.items()):
                name = f"frame-{idx}.png"
                (root / name).write_bytes(data)
                records.append(record(name, data, uri=uri, dimensions=size))
                approvals.append(approve(name, data))
            manifest_bytes = encode(clip)
            (root / "hd-demo.json").write_bytes(manifest_bytes)
            records.append(record("hd-demo.json", manifest_bytes, key="hd-demo",
                                  dependencies=list(images)))
            approvals.append(approve("hd-demo.json", manifest_bytes))
            entries = admit(root, records, approvals)
            self.assertEqual(len(entries), 3)

            # Missing closure dependency must fail admission
            broken = [dict(r) for r in records]
            broken[-1]["dependencies"] = [list(images)[0]]
            with self.assertRaisesRegex(ContractError, "evidence-closure"):
                admit(root, broken, approvals)

            # Tampered frameRefs out-of-range must fail admission
            bad_clip = dict(clip, frameRefs=[*clip["frameRefs"][:-1], 99])
            bad_bytes = encode(bad_clip)
            (root / "hd-demo.json").write_bytes(bad_bytes)
            bad_records = [*records[:-1], record("hd-demo.json", bad_bytes, key="hd-demo", dependencies=list(images))]
            bad_approvals = [*approvals[:-1], approve("hd-demo.json", bad_bytes)]
            with self.assertRaisesRegex(ContractError, "evidence-frames"):
                admit(root, bad_records, bad_approvals)

            # Unreferenced palette entry must fail closure
            unused_clip = dict(clip, frameRefs=[0] * count)
            unused_bytes = encode(unused_clip)
            (root / "hd-demo.json").write_bytes(unused_bytes)
            unused_records = [*records[:-1], record("hd-demo.json", unused_bytes, key="hd-demo", dependencies=list(images))]
            unused_approvals = [*approvals[:-1], approve("hd-demo.json", unused_bytes)]
            with self.assertRaisesRegex(ContractError, "evidence-closure"):
                admit(root, unused_records, unused_approvals)

            # Nested EvidenceClip/v2 inside zip archive must fail depth closure check
            zip_root = Path(tmp).resolve() / "nested"
            zip_root.mkdir()
            zip_bytes = archive({"hd-demo.json": manifest_bytes})
            (zip_root / "bundle.zip").write_bytes(zip_bytes)
            with self.assertRaisesRegex(ContractError, "evidence-closure"):
                binary_gate(allowlist_gate(zip_root, [record("bundle.zip", zip_bytes, key="bundle")]))
