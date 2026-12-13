import os

from contracts.generation.canonical import ContractError
from core.media.delivery.sync import pulse
from core.store.archive.bundle import verify_archive
from .fixture import Managed


class Delivery(Managed):
    def test_j14_offline(self):
        self.ready()
        plan = self.cli("plan")["formal"]["plan"]
        signal = pulse(plan, 48000, 1)
        self.wav.write_bytes(signal)
        self.add("audio", self.wav)
        self.cli("align", "--file", self.alignfile)
        self.assertTrue(self.cli("doctor")["R"]["prebuilt"])
        self.assertTrue(self.cli("catalog")["cards"])
        self.assertEqual(self.cli("plan")["formal"]["plan"]["frames"], 8)
        self.assertFalse(self.cli("preview")["deliveryEligible"])
        self.assertEqual(self.cli("check")["opening"], 4)
        self.cli("render", error="acceptance-required")
        self.cli("check", "--final", error="cover-required")
        candidate = self.accept_cover()
        self.assertEqual(self.cli("cover")["candidate"], candidate["candidate"])
        evidence = self.approve()
        self.assertTrue(all(frame["fonts"] for frame in evidence["evidence"]["display"]["frames"]))
        result = self.cli("render")
        receipt = result["receipt"]
        self.assertEqual(receipt["frames"], [r["sha256"] for r in evidence["evidence"]["display"]["frames"]])
        self.assertEqual([r["n"] for r in receipt["sync"]["points"]], [0, 4, 6, 7])
        self.assertTrue(receipt["gpu"]["hardware"])
        self.assertEqual(receipt["thirdPartySkills"], 0)
        print("J14", receipt["gpu"]["renderer"], len(receipt["frames"]), receipt["sync"]["points"])
        archived = self.cli("archive", "--out", self.out)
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
        os.link(self.out / "master.wav", self.base / "duplicate")
        self.assertEqual(self.verify(2)["field"], "master.wav")
        (self.base / "duplicate").unlink()
        self.out.chmod(0o700)
        master = (self.out / "master.wav").rename(self.base / "outside")
        (self.out / "master.wav").symlink_to(master)
        self.assertEqual(self.verify(2)["field"], "master.wav")
