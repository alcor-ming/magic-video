import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import wave

from contracts.work.model import digest, encode
from core.domain.timeline.source import Source
from core.store.works.store import WorkStore

EXAMPLE = Path("packs/public/examples/lantern-contract")
URI = "asset://public/stage/terrace"


def wav(path, value=0, frames=552000):
    with wave.open(str(path), "wb") as stream:
        stream.setparams((1, 2, 48000, 0, "NONE", ""))
        stream.writeframes(bytes([value, 0]) * frames)


def fixture(root, code, version="one", asset=b"terrace", unused=b"other"):
    folder = root / version
    public = folder / "public"
    public.mkdir(parents=True)
    (folder / "host.mjs").write_bytes(code)
    records = []
    for name, data in (("terrace", asset), ("other", unused)):
        (public / name).write_bytes(data)
        records.append(dict(uri="asset://public/stage/" + name, domain="public", pack_id="stage", version="1",
                            sha256=digest(data), size=len(data), kind="stage", source="fixture", author="test",
                            license="Apache-2.0", owner="fixture", allowedPurposes=["preview", "final-render"],
                            path=name))
    layers = dict(product=json.loads(Path("policy/product.json").read_text()),
                  card={"defaults": [dict(id="preview.scale", value=95)]},
                  personal={"defaults": [dict(id="preview.scale", value=90)]},
                  work={"defaults": [dict(id="preview.scale", value=80)]})
    (folder / "overlay").mkdir()
    versions = json.loads(Path("web/package-lock.json").read_text())["packages"]
    runtime = {k[13:]: v["version"] for k, v in versions.items() if k}
    manifest = dict(schema="FixtureGeneration/v1", generation_id=version, policy_version="1",
                    runtime_id=digest(code), runtime=runtime, profile="personal", layers=layers, records=records,
                    private_pack="personal", verified_private_digest="a"*64,
                    pack_pins=dict(stage=digest(asset + unused), personal="a"*64))
    (folder / "generation.json").write_bytes(encode(manifest))
    return folder


class Journey(unittest.TestCase):
    work = "sample"

    @classmethod
    def setUpClass(cls):
        cls.env = dict(os.environ)
        if not shutil.which("node"):
            cls.env["PATH"] += os.pathsep + str(Path.home() / ".local/bin")
        cls.code = subprocess.check_output(["node", "--input-type=module", "-e",
            "import {bundle} from './web/build/bundle.mjs'; process.stdout.write((await bundle()).code)"],
            env=cls.env, timeout=45)

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        self.root = self.base / "works"
        self.root.mkdir()
        self.gen = fixture(self.base, self.code)
        self.rev = 0

    def cli(self, verb, *extra, error=None, variant="wide", rev=None):
        args = [sys.executable, "-B", "-m", "apps.creator.entry", verb, "--json",
                "--root", self.root, "--generation", self.gen]
        if verb != "doctor":
            args.extend(["--work", self.work, "--variant", variant])
        if verb in ("import", "align", "adopt", "variant"):
            args.extend(["--expected-rev", str(self.rev if rev is None else rev)])
        proc = subprocess.run([*args, *extra], capture_output=True, env=self.env, timeout=90)
        self.assertEqual(proc.returncode, 2 if error else 0, (proc.stderr, proc.stdout[:500]))
        reply = json.loads(proc.stdout)
        if error:
            self.assertEqual(reply["code"], error, reply)
            return reply
        result = reply["result"]
        self.rev = result.get("rev", self.rev)
        return result

    def add(self, kind, path, *extra, **kwargs):
        return self.cli("import", "--kind", kind, "--file", path, *extra, **kwargs)

    def ready(self):
        self.cli("new", "--fps", "30000/1001")
        self.store = WorkStore(self.root, self.work)
        self.show = self.base / "show.yaml"
        self.show.write_text((EXAMPLE / "show.yaml").read_text().replace("fps: 30", "fps: 30000/1001"))
        self.add("show", self.show)
        self.wav = self.base / "track.wav"
        wav(self.wav)
        self.master = self.add("audio", self.wav)["master"]
        self.table = Source((EXAMPLE / "alignment.yaml").read_text(), "alignment.yaml").data
        self.table.update(audioId=self.master["audioId"])
        self.alignfile = self.base / "alignment.json"
        self.alignfile.write_bytes(encode(self.table))
        self.add("alignment", self.alignfile)
        self.assertFalse(self.cli("align")["wordHighlight"])

    def accept_fixture(self):
        rev, _, variants = self.store.load()
        variants["wide"].update(accepted={k: "fixture" for k in
            ("script", "audio", "alignment", "plan", "preview", "check", "cover", "final")}, invalid=[])
        self.rev = self.store.commit(rev, variants)["rev"]
