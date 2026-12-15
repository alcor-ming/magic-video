import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from apps.creator.workflow.generation import open_generation
from contracts.generation.canonical import ContractError, strict_json
from contracts.work.model import encode
from core.domain.work.plan import assert_delivery_eligible, validate_formal_snapshot
from tests.work.fixture import EXAMPLE, Journey, fixture


class Isolation(Journey):
    def test_committed_draft_handles(self):
        self.work = "draft"
        self.ready()
        generation = open_generation(self.gen)
        self.cli("variant", "--source", "wide", "--from-rev", str(self.rev), variant="draft")
        for name in ("wide", "draft"):
            snapshot = self.cli("plan", variant=name)["formal"]
            expected = validate_formal_snapshot(self.store, name, generation, snapshot)
            for action in ("accept", "render"):
                self.assertEqual(assert_delivery_eligible(self.store, name, generation, snapshot, action=action),
                                 expected)
            for mark in (dict(schema="DraftSnapshot/v1"), dict(mode="dev-draft"), dict(stale=False), dict(watermark="DRAFT"),
                         dict(buildSeq=1), dict(devRoot="."), dict(draft=False), dict(deliveryEligible=True)):
                with self.assertRaisesRegex(ContractError, "uncommitted-snapshot"):
                    validate_formal_snapshot(self.store, name, generation, {**snapshot, **mark})

    def test_committed_plan_marker_ids(self):
        # Bind the renamed portrait in this generation's offline host as well as in Show/v1.
        self.assertEqual(self.code.count(b"lin:{name:"), 1)
        self.gen = fixture(self.base, self.code.replace(b"lin:{name:", b"draft:{name:"), "marker-ids")
        self.ready()
        source = self.show.read_text().replace("id: lin,", "id: draft,")
        source = source.replace("wick:", "watermark:").replace("lamp.wick", "lamp.watermark")
        self.show.write_text(source.replace("eyes:", "stale:").replace("host.eyes", "host.stale"))
        self.add("show", self.show)
        snapshot = self.cli("plan")["formal"]
        plan = snapshot["plan"]
        self.assertIn("draft", plan["assets"])
        self.assertIn("draft", plan["speakers"])
        self.assertIn("watermark", plan["stage"]["nodes"][1]["pivots"])
        self.assertEqual(len(self.cli("preview", "--frames", "0")["images"]), 1)
        self.assertEqual(self.cli("check")["opening"], 60)
        generation = open_generation(self.gen)
        expected = validate_formal_snapshot(self.store, "wide", generation, snapshot)
        for action in ("accept", "render"):
            self.assertEqual(assert_delivery_eligible(self.store, "wide", generation, snapshot, action=action),
                             expected)

    def test_dev_root_aliases(self):
        link = self.base / "alias"
        link.symlink_to(Path.cwd(), target_is_directory=True)
        for dev_root, codes in [(link, {"unsafe-directory", "reparse-point"}), (Path.cwd() / "docs/..", {"unsafe-path"})]:
            proc = subprocess.run([sys.executable, "-B", "-m", "apps.creator.entry", "preview", "--json",
                                   "--dev", "--dev-root", dev_root, "--root", self.root,
                                   "--work", "sample", "--variant", "wide"], capture_output=True, env=self.env)
            self.assertEqual(proc.returncode, 2)
            self.assertIn(json.loads(proc.stdout)["code"], codes)

    def synthetic(self, directory):
        root = Path(directory).resolve()
        folder = root / "sample/wide"
        folder.mkdir(parents=True)
        for name in ("alignment.yaml", "show.yaml"):
            shutil.copyfile(EXAMPLE / name, folder / name)
        (folder / "synthetic.json").write_text('{"schema":"SyntheticWork/v1","audioId":"synth-v1"}')
        return root

    def test_synthetic_path_aliases(self):
        temp = tempfile.TemporaryDirectory(prefix="magic-synthetic-lower-")
        self.addCleanup(temp.cleanup)
        root = self.synthetic(temp.name)
        folder = root / "sample/wide"

        def denied(path):
            proc = subprocess.run([sys.executable, "-B", "-m", "apps.creator.entry", "preview", "--json",
                                   "--dev", "--dev-root", Path.cwd(), "--root", path, "--work", "sample",
                                   "--variant", "wide", "--frames", "0"], capture_output=True, env=self.env)
            self.assertEqual(proc.returncode, 2)
            self.assertIn(json.loads(proc.stdout)["code"], {"path-collision", "io-error"})

        denied(root.with_name(root.name.replace("lower", "LOWER")))
        for path in (folder.parent, folder, folder / "synthetic.json", folder / "show.yaml", folder / "alignment.yaml"):
            with self.subTest(path=path.name):
                upper = path.rename(path.with_name(path.name.upper()))
                try:
                    denied(root)
                finally:
                    upper.rename(path)

    def test_reparse_and_reject_draft(self):
        self.ready()
        generation = open_generation(self.gen)
        formal = self.cli("plan")["formal"]
        validate_formal_snapshot(self.store, "wide", generation, formal)
        with tempfile.TemporaryDirectory(prefix="magic-synthetic-") as directory:
            root = self.synthetic(directory)
            args = [sys.executable, "-B", "-m", "apps.creator.entry", "preview", "--json", "--dev", "--dev-root",
                    Path.cwd(), "--work", "sample", "--variant", "wide", "--frames", "24", "--root"]
            before = self.store.index()
            output = subprocess.check_output([*args, root], env=self.env, timeout=60)
            draft = json.loads(output)["result"]["images"][0]["snapshot"]
            self.assertTrue(draft["draft"])
            for verb in ("accept", "render"):
                proc = subprocess.run([sys.executable, "-B", "-m", "apps.creator.entry", verb, "--json",
                                       "--dev", "--root", root], capture_output=True, env=self.env)
                self.assertEqual(json.loads(proc.stdout)["code"], "arguments")
                self.assertNotEqual(proc.returncode, 0)
            self.assertEqual(draft["watermark"], "DRAFT")
            self.assertEqual(before, self.store.index())
            denied = subprocess.run([*args, self.root], capture_output=True, env=self.env)
            self.assertEqual(json.loads(denied.stdout)["code"], "draft-error")
            cache = root / "review.json"
            cache.write_bytes(encode(draft))
            renamed = cache.rename(root / "formal.json")
            stripped = {"schema": "FormalSnapshot/v1", "plan": draft["plan"]}
            cases = [strict_json(renamed.read_bytes()), stripped, draft["plan"],
                     dict(formal, plan=draft["plan"]), dict(formal, snapshot="0"*64),
                     dict(formal, pin={}), dict(formal, deliveryEligible=False),
                     dict(formal, plan=dict(formal["plan"], watermark="DRAFT"))]
            for payload in cases:
                with self.assertRaisesRegex(ContractError, "uncommitted-snapshot"):
                    validate_formal_snapshot(self.store, "wide", generation, payload)
                for action in ("accept", "render"):
                    with self.assertRaisesRegex(ContractError, "uncommitted-snapshot"):
                        assert_delivery_eligible(self.store, "wide", generation, payload, action=action)
            self.accept_fixture()
            with self.assertRaisesRegex(ContractError, "uncommitted-snapshot"):
                validate_formal_snapshot(self.store, "wide", generation, formal)
