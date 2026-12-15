import os
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from contracts.generation.canonical import ContractError
from contracts.provider.protocol import CAPABILITIES
from contracts.work.model import encode
from core.ports.providers.host import Candidates, LOCAL, generate
from core.ports.providers.local import swatch
from core.ports.providers.verify import inputs, verify
from core.store.works.store import WorkStore
from tests.admission.test_admission_j7 import jpeg
from tests.fixtures.providers.fake import Controlled
from tests.work.fixture import wav


class Services(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.store = WorkStore(self.base, "sample", create=True)
        path = self.base / "master.wav"
        wav(path, frames=128)
        audio = path.read_bytes()
        self.item = dict(inputs=dict(audio=self.store.put(audio), script=self.store.put(b"script"),
                                     metadata=self.store.put(b'{"title":"Offline"}')),
                         master=inputs.audio(audio), pin=dict(work_id="sample", variant_id="wide",
                                                            runtime_id="r", rules_digest="p"))
        self.fake = Controlled()
        registry = patch.dict(LOCAL, {"controlled": lambda: self.fake})
        registry.start()
        self.addCleanup(registry.stop)

    def run_service(self, key="once", cap="speech.synthesize", **options):
        return generate(self.store, self.item, "controlled", cap, key, **options)

    def test_five_families_idempotency_and_provenance(self):
        for i, (cap, (target, _, _)) in enumerate(CAPABILITIES.items()):
            result = self.run_service(str(i), cap)
            self.assertEqual(result, self.run_service(str(i), cap))
            self.assertEqual(result["snapshot"], self.fake.calls[-1].snapshot)
            receipt, files, _ = Candidates(self.store).load(result["candidate"], self.item, target)
            self.assertEqual(receipt["provider"], "controlled")
            self.assertEqual(set(files), set(result["outputs"]))
        self.assertEqual(len(self.fake.calls), 6)
        self.assertFalse((self.store.path / "work.json").exists())
        with self.assertRaisesRegex(ContractError, "idempotency-conflict"):
            self.run_service("0", "sound.master")
        self.item["inputs"]["script"] = self.store.put(b"changed")
        with self.assertRaisesRegex(ContractError, "stale-candidate"):
            Candidates(self.store).load(result["candidate"], self.item, "cover")

    def test_denied_cancel_and_billing(self):
        for outcome in ("denied", "cancel", "interrupted"):
            self.fake.outcome = outcome
            for _ in range(2):
                expected = "unknown-billing" if outcome == "interrupted" else outcome
                with self.assertRaisesRegex(ContractError, expected):
                    self.run_service(outcome)
        self.assertEqual(len(self.fake.calls), 3)
        with self.assertRaisesRegex(ContractError, "denied"):
            generate(self.store, self.item, "external", "speech.align", "test")
        with self.assertRaisesRegex(ContractError, "invalid-key"):
            self.run_service("../key")

    def test_late_cancel_concurrent_retry(self):
        self.fake.proceed.clear()
        with ThreadPoolExecutor() as pool:
            current = pool.submit(self.run_service)
            self.assertTrue(self.fake.started.wait(3))
            with self.assertRaisesRegex(ContractError, "unknown-billing"):
                self.run_service()
            self.run_service(cancel=True)
            self.fake.proceed.set()
            with self.assertRaisesRegex(ContractError, "late-result"):
                current.result()
        self.assertEqual(len(self.fake.calls), 1)
        self.assertFalse(any(len(path.name) == 64 for path in Candidates(self.store).root.iterdir()))

    def test_negotiation_and_slots(self):
        self.fake.restrict("speech.transcribe")
        with self.assertRaisesRegex(ContractError, "capability-mismatch"):
            self.run_service(cap="speech.align")
        self.fake.restrict("speech.synthesize")
        for names in (["../master.wav"], ["/abs"], ["CON.wav"], ["master.wav", "MASTER.wav"],
                      ["master.wav", "ｍaster.wav"], ["á", "á"], ["other.wav"]):
            self.fake.description["capabilities"]["speech.synthesize"]["outputs"] = names
            with self.assertRaises(ContractError):
                self.run_service()
        self.assertFalse(self.fake.calls)

    def test_bad_bytes_and_aliases(self):
        path = self.base / "link"
        path.symlink_to(self.base / "master.wav")
        for i, bad in enumerate(({"../master.wav": b"x"}, {"master.wav": path}, {"master.wav": b"RIFF"},
                                 {"master.wav": b"version https://git-lfs.github.com/spec/v1\n"},
                                 {"master.wav": b"unknown"}, {"master.wav": b"x", "second.wav": b"y"})):
            self.fake.outcome = bad
            with self.assertRaises(ContractError):
                self.run_service(str(i))
        result = self.run_service_good()
        file = Candidates(self.store).root / result["outputs"]["master.wav"]
        os.link(file, self.base / "hard")
        with self.assertRaisesRegex(ContractError, "unsafe-file"):
            self.run_service_good()

    def run_service_good(self):
        self.fake.outcome = None
        return self.run_service("valid")

    def test_alignment_structure(self):
        for data in (b"{}", b"{", b'{"cues":[null]}', b'{"audioId":"other","cues":[{}]}'):
            with self.assertRaises(ContractError):
                verify("speech.align", {"alignment.json": data}, self.item["master"])

    def test_image_and_atlas(self):
        def sprite(name, data, bounds):
            atlas = encode(dict(image=name, frames={"idle": bounds}))
            return verify("sprite.build", {name: data, "sheet.atlas.json": atlas})

        self.assertTrue(sprite("sheet.jpg", jpeg(), [0, 0, 1, 1]))
        png = swatch(b"abc")
        for name, data, bounds in (("sheet.png", png, [0, 0, 33, 1]), ("sheet.png", png[:-2], [0, 0, 1, 1]),
                                   ("sheet.jpg", jpeg()[:-2], [0, 0, 1, 1]), ("sheet.png", png, [-1, 0, 2, 2])):
            with self.assertRaises(ContractError):
                sprite(name, data, bounds)
        with self.assertRaises(ContractError):
            verify("cover.compose", {"cover.png": b"garbage"})
