import os
import subprocess
from pathlib import Path

from contracts.generation.canonical import ContractError, strict_json
from contracts.receipt.chain import DOCUMENTS
from core.media.delivery.display import probe_video
from core.media.delivery.sync import pulse
from core.ports.creation.runtime import ffprobe
from core.store.archive.bundle import verify_archive
from core.store.works.files import stream_digest
from .fixture import Managed


class Delivery(Managed):
    def test_j14_offline(self):
        self.ready()
        plan = self.cli("plan")["formal"]["plan"]
        signal = pulse(plan, 48000, 1)
        self.wav.write_bytes(signal)
        self.add("audio", self.wav)
        self.cli("align", "--file", self.alignfile)
        doctor = self.cli("doctor")
        self.assertTrue(doctor["R"]["prebuilt"])
        self.assertTrue(doctor["media"]["available"])
        self.assertTrue(self.cli("catalog")["cards"])
        self.assertEqual(self.cli("plan")["formal"]["plan"]["frames"], 8)
        self.assertFalse(self.cli("preview")["deliveryEligible"])
        self.assertEqual(self.cli("check")["opening"], 4)
        self.cli("render", error="acceptance-required")
        self.cli("check", "--final", error="cover-required")
        candidate = self.accept_cover()
        self.assertEqual(self.cli("cover")["candidate"], candidate["candidate"])
        evidence = self.approve()
        frames = evidence["evidence"]["display"]["frames"]
        self.assertTrue(all(frame["fonts"] for frame in frames))
        self.assertFalse(any((self.store.objects / frame["sha256"]).exists() for frame in frames))
        preview = Path(evidence["videoPath"])
        self.assertEqual(preview, self.store.path / "reviews" / (evidence["review"] + ".mp4"))
        meta = evidence["videoMeta"]
        self.assertEqual(probe_video(preview), meta)
        self.assertEqual(stream_digest(preview), (evidence["video"], meta["bytes"]))
        self.assertEqual(preview.stat().st_nlink, 1)

        # The encoded audio must cover the entire master, including the final pulse.
        audio = strict_json(subprocess.check_output([ffprobe(), "-v", "error", "-select_streams", "a:0",
                                                    "-show_entries", "stream=time_base,duration_ts", "-of", "json",
                                                    preview]))["streams"][0]
        self.assertEqual(audio, dict(time_base="1/48000", duration_ts=192000))
        result = self.cli("render")
        receipt = result["receipt"]
        self.assertEqual(receipt["frames"], [frame["sha256"] for frame in frames])
        self.assertEqual(result["video"], receipt["video"])
        self.assertEqual(receipt["video"], evidence["video"])
        self.assertEqual(receipt["videoMeta"], meta)
        self.assertEqual([r["n"] for r in receipt["sync"]["points"]], [0, 4, 6, 7])
        self.assertTrue(receipt["gpu"]["hardware"])
        self.assertEqual(receipt["thirdPartySkills"], 0)
        print("J14", receipt["gpu"]["renderer"], len(receipt["frames"]), receipt["sync"]["points"])
        archived = self.cli("archive", "--out", self.out)
        self.assertEqual({path.name for path in self.out.iterdir()},
                         {*DOCUMENTS, "manifest.json", "master.mp4", "master.wav", "cover.png"})
        mp4 = self.out / "master.mp4"
        self.assertEqual(stream_digest(mp4), (receipt["video"], meta["bytes"]))
        self.assertFalse(mp4.stat().st_mode & 0o222)
        self.assertEqual((self.out / "master.wav").read_bytes(), signal)
        self.assertEqual(receipt["sync"]["signal"], receipt["audio"])
        self.cli("archive", "--out", self.out, error="archive-exists")
        self.root.rename(self.base / "removed")
        self.gen.rename(self.base / "offline")
        self.assertEqual(self.verify()["result"], archived)
        for path in self.out.iterdir():
            with self.subTest(path=path.name):
                original = path.read_bytes()
                path.chmod(0o600)
                path.write_bytes(original + b" ")
                with self.assertRaises(ContractError) as failure:
                    verify_archive(self.out)
                self.assertEqual(failure.exception.rule_id, path.name)
                path.write_bytes(original)
                path.chmod(0o444)
        self.out.chmod(0o700)
        for name in ("master.wav", "master.mp4"):
            with self.subTest(name=name):
                path, alias = self.out / name, self.base / "alias"
                os.link(path, alias)
                self.assertEqual(self.verify(2)["field"], name)
                alias.unlink()
                path.rename(alias)
                path.symlink_to(alias)
                self.assertEqual(self.verify(2)["field"], name)
                path.unlink()
                alias.rename(path)
