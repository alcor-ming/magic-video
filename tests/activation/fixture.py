import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from contracts.activation import encode, sha
from core.store.generations import native
from core.store.generations.store import Store
from distribution.assembly.service import sync
from distribution.assembly.source import TRACKS
from distribution.launcher import acquire_generation

ROOT = Path(__file__).resolve().parents[2]
ASSET = "asset://public/stage/terrace"
FRAME = "asset://public/runtime/frame"
PRIVATE = "asset://overlay/stage/terrace"
SAMPLE = ROOT / "packs/public/examples/lantern-slice"
API = json.loads((ROOT / "tests/fixtures/generations/api.json").read_bytes())


def change(path, data):
    native.writable(path)
    path.write_bytes(data)
    native.seal(path)


def snapshot(track, value, edit=None):
    domain = "overlay" if track == "privateP" else "public"
    files, records = {}, []

    def add(uri, name, data):
        files["files/" + name] = data
        records.append(dict(path=name, uri=uri, domain=domain, pack_id=track, version="1", sha256=sha(data),
                            size=len(data), kind=name.split(".")[-1], source="studio", author="fixture",
                            license="CC0", owner="studio", allowedPurposes=["preview", "public-pack-distribute"]))

    spec = dict(pack=track, records=records, approvals=[], rules={})
    lock = dict(three=API["three"])
    if track == "R":
        spec.update(provides=API.copy(), rules=json.loads((ROOT / "policy/product.json").read_bytes()))
        add(FRAME, "frame.mjs", (ROOT / "web/stage3d-core/evaluate/frame.mjs").read_bytes())
        add("asset://public/runtime/version", "runtime.txt", value)
    elif track == "publicP":
        spec.update(requires=API.copy(), sample=dict(audioId="lantern-48k"),
                    rules=dict(defaults=[dict(id="preview.scale", value=90)]))
        add(ASSET, "terrace.txt", value)
        for role in ("show", "alignment"):
            spec["sample"][role] = "asset://public/sample/" + role
            name = role + ".yaml"
            add(spec["sample"][role], name, (SAMPLE / name).read_bytes())
    else:
        spec.update(requires=API.copy(), rules=dict(defaults=[dict(id="preview.scale", value=75)]))
        add(PRIVATE, "terrace.txt", value)
    if edit:
        edit(spec, lock)
    files.update({"manifest.json": encode(spec), "lock.json": encode(lock)})
    return {"tracks/" + track + "/" + path: data for path, data in files.items()}


class Repo:
    def __init__(self, path):
        self.path = path
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        self.env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
        self.git("init", "-q", "-b", "fixture", str(path))
        self.index = 0
        self.commit(TRACKS, b"one")

    def git(self, *args, data=None):
        return subprocess.run(["git", *args], cwd=self.path if self.path.exists() else self.path.parent,
                              input=data, capture_output=True, check=True, env=self.env).stdout

    def commit(self, tracks, value, edit=None):
        # fast-import keeps this synthetic repository independent of the checkout and Git identity.
        parent = b"from refs/heads/fixture^0\n" if self.index else b""
        self.index += 1
        stream = b"commit refs/heads/fixture\ncommitter Test <test@example.invalid> 1700000000 +0000\ndata 1\nx\n"
        stream += parent
        for track in tracks:
            for path, body in snapshot(track, value, edit).items():
                stream += b"M 100644 inline %s\ndata %d\n" % (path.encode(), len(body)) + body + b"\n"
        self.git("fast-import", "--quiet", data=stream + b"\ndone\n")
        self.git("read-tree", "--reset", "-u", "HEAD")
        return self.git("rev-parse", "HEAD").decode().strip()

    def sources(self, *tracks):
        return {k: (self.path, "HEAD") for k in tracks or TRACKS[:2]}


class Installation(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.repo = Repo(self.base / "source")
        self.root = self.base / "target"
        self.a = self.apply()["pointer"]
        self.store = Store(self.root)
        self.old = acquire_generation(self.root)
        self.addCleanup(self.old.__exit__, None, None, None)
        self.repo.commit(["publicP"], b"two")

    def apply(self, *tracks, **kwargs):
        return sync(self.root, self.repo.sources(*tracks), apply=True, **kwargs)

    def observe(self, row, data=b"one"):
        self.assertEqual(self.store.selected(), row)
        self.assertEqual(self.old.view.generation_id, self.a["currentGen"])
        self.assertEqual(self.old.asset(ASSET), b"one")
        with acquire_generation(self.root) as new:
            self.assertEqual(new.view.generation_id, row["currentGen"])
            self.assertEqual(new.asset(ASSET), data)

    def child(self, code, *args):
        return subprocess.run([sys.executable, "-B", "-c", code, self.root, *args], cwd=ROOT)
