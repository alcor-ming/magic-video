import json
import subprocess
import sys
from pathlib import Path

from contracts.work.model import digest, encode
from core.store.works.store import WorkStore
from distribution.assembly.service import sync
from tests.activation.fixture import Repo
from tests.work.fixture import EXAMPLE, Journey, wav


def short_show():
    source = (EXAMPLE / "show.yaml").read_text()
    return source[:source.index("  actions:")].replace("fps: 30, frames: 360", "fps: 2, frames: 8") + """
  actions:
    - {target: lamp.glow, keys: [{frame: 0, value: 0}, {frame: 7, value: 1}]}
lighting:
  - {frame: 0, preset: day}
  - {frame: 7, preset: dusk}
camera:
  - {frame: 0, eye: [0.8, 1.45, 6.4], aim: host.eyes, fovY: 32}
edit:
  - {span: [0, 4], surface: A}
  - {span: [4, 6], surface: B, id: section, page: lantern-cutaway, sourceIn: 0}
  - {span: [6, 8], surface: A}
titles:
  - {span: [0, 4], role: hook, text: opening}
  - {span: [4, 8], role: label, text: stageLabel}
captions: [intro]
"""


class Managed(Journey):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        js = "import {browserRecipe} from './distribution/runtime/recipe.mjs'; console.log(JSON.stringify(browserRecipe()))"
        recipe = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", js], env=cls.env))
        packages = json.loads(Path("web/package-lock.json").read_bytes())["packages"]
        cls.lock = {name: packages["node_modules/" + name]["version"]
                    for name in ("three", "gsap", "esbuild", "@esbuild/" + recipe["target"])}
        cls.lock.update(hostSha256=digest(cls.code), browser=recipe["version"])

    def configure(self, spec, lock):
        for record in spec["records"]:
            record["allowedPurposes"].append("final-render")
        if spec["pack"] == "R":
            lock.update(self.lock)

    def setUp(self):
        super().setUp()
        self.fixture = self.gen
        self.gen = self.base / "install"
        self.repo = Repo(self.base / "source")
        self.repo.commit(["R", "publicP"], b"initial", self.configure)
        self.initial = sync(self.gen, self.repo.sources(), apply=True)["pointer"]
        self.runtime = self.gen / "runtime" / self.lock["hostSha256"] / "host.mjs"
        self.runtime.parent.mkdir(parents=True)
        self.runtime.write_bytes(self.code)
        self.out = self.base / "release"

    def cli(self, verb, *extra, **kwargs):
        if verb in ("voice", "prepare", "cover", "accept", "render"):
            extra += ("--expected-rev", str(self.rev))
        return super().cli(verb, *extra, **kwargs)

    def ready(self):
        self.cli("new", "--fps", "2")
        self.store = WorkStore(self.root, self.work)
        self.show = self.base / "show.yaml"
        self.show.write_text(short_show())
        self.add("show", self.show)
        self.wav = self.base / "local.wav"
        wav(self.wav, 1, 192000)
        self.master = self.add("audio", self.wav)["master"]
        self.alignfile = self.base / "correction.json"
        self.alignfile.write_bytes(encode(dict(cues=[dict(id="intro", start=0, end=192000,
                                                         speaker="mei", text="lineOne")])))
        self.cli("align", "--file", self.alignfile)
        self.metadata = self.base / "title.json"
        self.metadata.write_bytes(encode(dict(title="纸灯的光")))
        self.add("metadata", self.metadata)

    def accept_cover(self):
        generated = self.cli("cover")
        self.cli("accept", "--target", "cover", "--candidate", generated["candidate"])
        return generated

    def approve(self):
        evidence = self.cli("check", "--final")
        self.cli("accept", "--target", "final", "--review", evidence["review"])
        return evidence

    def verify(self, code=0):
        proc = subprocess.run([sys.executable, "-B", "-m", "apps.creator.entry", "archive", "--verify",
                               self.out, "--json"], capture_output=True, env=self.env)
        self.assertEqual(proc.returncode, code, (proc.stdout, proc.stderr))
        return json.loads(proc.stdout)
