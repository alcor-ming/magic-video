import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unicodedata

from apps.creator.workflow.generation import open_generation
from apps.creator.workflow.review_sheet import decode_png
from contracts.generation.canonical import ContractError
from contracts.work.model import digest, encode
from core.domain.work.plan import assert_delivery_eligible
from tests.admission.font_fixture import square_font
from tests.delivery.fixture import Managed, short_show
from tests.delivery.test_paper_stage import cutout
from tests.work.fixture import EXAMPLE, Journey, wav
from tests.work.test_resources import OTHER, OVERLAY, WORK, png


def tree(root):
    return {str(path.relative_to(root)): (path.stat().st_size, path.stat().st_mtime_ns,
                                          path.read_bytes() if path.is_file() else None)
            for path in (root, *root.rglob("*"))}


def make_draft(test):
    temp = tempfile.TemporaryDirectory(prefix="magic-draft-example-")
    test.addCleanup(temp.cleanup)
    root = Path(temp.name).resolve()
    folder = root / "sample/wide"
    folder.mkdir(parents=True)
    for name in ("alignment.yaml", "show.yaml"):
        shutil.copyfile(EXAMPLE / name, folder / name)
    (folder / "draft.json").write_bytes(encode(dict(schema="ManagedDraft/v1", audioId="synth-v1")))
    return root, folder


class ManagedDraft(Journey):
    def test_isolation(self):
        root, folder = make_draft(self)
        command = [sys.executable, "-B", "-m", "apps.creator.entry", "preview", "--json",
                   "--root", self.root, "--work", "sample", "--variant", "wide"]

        def denied(*flags, codes):
            result = subprocess.run([*command, *flags], capture_output=True, env=self.env, timeout=30)
            self.assertEqual(result.returncode, 2)
            self.assertIn(json.loads(result.stdout)["code"], codes)

        denied("--draft-root", root, "--generation", self.gen, codes={"dev-isolation"})
        denied("--dev", "--draft-root", root, codes={"dev-isolation"})
        denied("--dev", "--generation", self.gen, "--dev-root", Path.cwd(), codes={"dev-isolation"})
        link = root.with_name(root.name + "-link")
        link.symlink_to(root, target_is_directory=True)
        self.addCleanup(link.unlink)
        for path, codes in [(self.root, {"root-overlap"}), (Path.cwd(), {"draft-error"}),
                            (root / "sample/..", {"unsafe-path"}), (link, {"unsafe-directory", "reparse-point"}),
                            (root.with_name(root.name.replace("example", "EXAMPLE")), {"path-collision", "io-error"})]:
            denied("--dev", "--draft-root", path, "--generation", self.gen, codes=codes)
        outside = self.base / "external.yaml"
        show = folder / "show.yaml"
        show.rename(outside)
        show.symlink_to(outside)
        denied("--dev", "--draft-root", root, "--generation", self.gen, codes={"unsafe-file", "reparse-point"})
        show.unlink()
        outside.rename(show)

        assets = folder / "assets"
        assets.mkdir()
        (self.base / "external.png").write_bytes(png())
        (assets / "link.png").symlink_to(self.base / "external.png")
        (assets / "caf\u00e9.png").write_bytes(png())
        physical = next(p.name for p in assets.iterdir() if p.name.startswith("caf"))
        alias = next(unicodedata.normalize(form, physical) for form in ("NFC", "NFD")
                     if unicodedata.normalize(form, physical) != physical)
        flags = ("--dev", "--draft-root", root, "--generation", self.gen)
        for path in ("assets/../draft.json", "assets/link.png", "../external.png", "assets/" + alias):
            (folder / "draft.json").write_bytes(encode(dict(schema="ManagedDraft/v1", audioId="synth-v1",
                                                           assets={WORK: path})))
            denied(*flags, codes={"draft-error"})

    def test_resources_hot_reload_and_read_only_work(self):
        self.ready()
        root, folder = make_draft(self)
        asset_dir = folder / "assets"
        asset_dir.mkdir()
        (asset_dir / "square.ttf").write_bytes(square_font("AB"))
        (asset_dir / "actor.png").write_bytes(png())
        wav(folder / "master.wav")
        font = "asset://work/square"
        (folder / "draft.json").write_bytes(encode(dict(schema="ManagedDraft/v1", audioId="synth-v1",
            resources="resources.json", audioFile="master.wav",
            assets={WORK: "assets/actor.png", font: "assets/square.ttf"})))

        manifest_path = self.gen / "generation.json"
        manifest = json.loads(manifest_path.read_bytes())
        (self.gen / "overlay/wall.png").write_bytes(png(90))
        manifest["records"].append(dict(manifest["records"][0], domain="overlay", uri=OVERLAY,
            pack_id="personal", kind="png", path="wall.png", dimensions=[4, 4], color="sRGB",
            sha256=digest(png(90)), size=len(png(90)), dependencies=[OTHER], allowedPurposes=["preview"]))
        manifest_path.write_bytes(encode(manifest))
        resources = dict(schema="ShowResources/v1",
            fonts=dict(bold=dict(uri=font, family="Square", weight=700)),
            brand=dict(text="AB", dots=["#448899", "#dd7733"]),
            texts=dict(opening="AAA", stageLabel="AB", lineOne="AB", lineTwo="BA", lineThree="AB", lineFour="BA"),
            speakers=dict(mei=dict(displayName="A", portrait=OVERLAY), lin=dict(displayName="B")),
            stages={"window-theatre": dict(type="layered-stage", layers=[dict(uri=OVERLAY, z=-3)])},
            actors={"paper-host": dict(uri=WORK, speakerId="mei", faceBox=[.3, .14, .64, .44])},
            props={"red-lantern": dict(uri=WORK)})
        (folder / "resources.json").write_bytes(encode(resources))
        show = folder / "show.yaml"
        show.write_text(show.read_text().replace("[90, 165]", '["@word:intro.ab.start", "@word:intro.ab.end"]'))
        alignment = folder / "alignment.yaml"
        alignment.write_text(alignment.read_text().replace("text: lineOne}", "text: lineOne, "
            "chars: [{c: A, aligned: true, start: 0, end: 72000}, "
            "{c: B, aligned: true, start: 72000, end: 144000}], words: [{id: ab, range: [0, 2]}]}"))
        replacement = self.base / "different.png"
        replacement.write_bytes(png(30))

        before, generation_before = tree(self.root), tree(self.gen)
        proc = subprocess.run(["node", "tests/draft/managed_chrome.mjs", root, self.root, self.gen, sys.executable,
                               replacement], env=self.env, capture_output=True, timeout=45)
        self.assertEqual(proc.returncode, 0, proc.stderr.decode())
        draft = json.loads(proc.stdout)
        for action in ("accept", "render"):
            with self.assertRaisesRegex(ContractError, "uncommitted-snapshot"):
                assert_delivery_eligible(self.store, "wide", open_generation(self.gen), draft, action=action)
        self.assertEqual(tree(self.root), before)
        self.assertEqual(tree(self.gen), generation_before)

    def test_paper_stage_envelope_reload_and_feed_sheet(self):
        root, folder = make_draft(self)
        show = short_show()
        start, end = show.index("    - {id: host"), show.index("lighting:")
        (folder / "show.yaml").write_text(show[:start] + """
    - {id: host, asset: paper-host, at: [-0.6, 0, 0], pivots: {eyes: [0, 1.8, 0], shelf: [1.2, 0.88, 0.1]}}
    - {id: lamp, parent: host.shelf, asset: red-lantern, at: [0, 0, 0], pivots: {}}
  actions: []
""" + show[end:].replace("[0.8, 1.45, 6.4]", "[0, 1.50, 6.4]"))
        (folder / "alignment.yaml").write_text("""audioId: synth-v1
sampleRate: 48000
samples: 192000
cues:
  - {id: intro, start: 0, end: 192000, speaker: mei, text: lineOne}
""")
        art = "asset://work/host"
        patch = "asset://work/mouth"
        wall = "asset://work/wall"
        font = "asset://work/paper-font"
        assets = folder / "assets"
        assets.mkdir()
        (assets / "host.png").write_bytes(cutout(96, 128,
            lambda x, y: (160, 121, 84, 255 * int(16 <= x < 80 and 8 <= y < 120))))
        (assets / "mouth.png").write_bytes(cutout(12, 12,
            lambda x, y: (55, 30, 22, 255 * int(3 <= x < 9 and 3 <= y < 9))))
        (assets / "wall.png").write_bytes(cutout(16, 16, lambda x, y: (92, 128, 144, 255)))
        (assets / "paper.ttf").write_bytes(square_font("AB012"))
        (folder / "draft.json").write_bytes(encode(dict(schema="ManagedDraft/v1", audioId="synth-v1",
            envelopeFile="voice.json", assets={art: "assets/host.png", patch: "assets/mouth.png",
                                               wall: "assets/wall.png", font: "assets/paper.ttf"})))
        envelope = folder / "voice.json"
        envelope.write_bytes(encode(dict(voiceId="synth-v1", stepSamples=24000, rms=[3500] * 8)))
        (folder / "resources.json").write_bytes(encode(dict(schema="ShowResources/v1",
            fonts=dict(bold=dict(uri=font, family="Square", weight=700)),
            texts=dict(opening="AAA", lineOne="AB", stageLabel="AB"), speakers=dict(mei=dict(displayName="A")),
            actors={"paper-host": dict(uri=art, height=2.24, feet=[[32, 120], [64, 120]], speakerId="mei",
                receiver="floor", visibleBounds=[16, 8, 80, 120], headBox=[.17, .08, .83, .51],
                faceBox=[.27, .1, .73, .46], faceMetrics=dict(eyeBox=[.35, .2, .65, .26875],
                foreheadY=.16, chinY=.4), faceRig=dict(baseUri=art, rect=[42, 34, 54, 46],
                mouth=dict(halfUri=patch, openUri=patch)))},
            props={"red-lantern": dict(uri=art, height=.35, visibleBounds=[16, 8, 80, 120], feet=[[48, 120]])},
            stages={"window-theatre": dict(type="paper-stage", layers=[dict(id="wall", uri=wall, role="bg")],
                receivers=[dict(id="floor", kind="floor", center=[0, 0, 0], size=[10, 8], color="#af9272")])},
            pages={"lantern-cutaway": dict(type="card-page", cards=[dict(title="A"), dict(title="B")])})))

        script = """
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { withDraft } from './web/dev/session.mjs'

const [directory, works, generation, python, envelope] = process.argv.slice(1)
await withDraft({ directory, works, generation, python, work: 'sample', variant: 'wide' }, async session => {
  const first = await session.seek(0)
  assert.equal(first.snapshot.plan.stage.type, 'paper-stage')
  assert.ok(first.snapshot.plan.stage.paper.voiced.length)
  assert.equal(first.mediaElements, 0)
  const voice = JSON.parse(readFileSync(envelope, 'utf8'))
  writeFileSync(envelope, JSON.stringify({ ...voice, voiceId: 'wrong' }))
  assert.ok(session.changed())
  const stale = await session.seek()
  assert.equal(stale.watermark, 'DRAFT · 已过期')
  assert.match(stale.error, /audio-mismatch/)
  assert.equal(stale.snapshot.buildSeq, first.snapshot.buildSeq)
  writeFileSync(envelope, JSON.stringify({ ...voice, rms: voice.rms.map(() => 0) }))
  const next = await session.seek()
  assert.equal(next.n, first.n)
  assert.equal(next.stale, false)
  assert.deepEqual(next.snapshot.plan.stage.paper.voiced, [])
  assert.notEqual(next.png, first.png)
})
"""
        before, generation_before = tree(self.root), tree(self.gen)
        proc = subprocess.run(["node", "--input-type=module", "-e", script, root, self.root, self.gen,
                               sys.executable, envelope], env=self.env, capture_output=True, timeout=45)
        self.assertEqual(proc.returncode, 0, proc.stderr.decode())
        output = self.base / "paper-feed.png"
        result = self.cli("preview", "--dev", "--draft-root", root, "--frames", "0", "--feed-sheet", output)
        self.assertEqual(decode_png(output.read_bytes())[:3], (2400, 298, 3))
        self.assertEqual([row["n"] for row in result["feedSheet"]["samples"]], [0, 1, 2, 3, 4])
        self.assertFalse(result["feedSheet"]["deliveryEligible"])
        self.assertEqual(tree(self.root), before)
        self.assertEqual(tree(self.gen), generation_before)


class InstalledDraft(Managed):
    def test_installed_pointer_and_dev_source(self):
        root, folder = make_draft(self)
        self.assertTrue((folder / "show.yaml").is_file())
        before, generation_before = tree(self.root), tree(self.gen)
        flags = ("--dev", "--draft-root", root, "--frames", "24")
        pointer = self.gen / "managed/current.json"
        fixed = self.gen / "managed/generations" / self.initial["currentGen"]
        feed = self.base / "draft-feed.png"
        for generation, extra in [(pointer, ("--feed-sheet", feed)), (fixed, ("--dev-root", Path.cwd()))]:
            proc = subprocess.run([sys.executable, "-B", "-m", "apps.creator.entry", "preview", "--json",
                                   "--root", self.root, "--generation", generation, "--work", "sample",
                                   "--variant", "wide", *flags, *extra], capture_output=True, env=self.env, timeout=30)
            self.assertEqual(proc.returncode, 0, proc.stderr or proc.stdout[:500])
            result = json.loads(proc.stdout)["result"]
            image = result["images"][0]
            self.assertEqual((image["n"], image["mediaElements"], image["watermark"]), (24, 0, "DRAFT"))
            if generation == pointer:
                self.assertEqual(result["feedSheet"], json.loads(feed.with_suffix(".json").read_bytes()))
                self.assertTrue(feed.is_file())
        audio = subprocess.check_output(["node", "web/dev/preview.mjs", "", root, "sample", "wide", sys.executable,
                                         "0", "24", "--managed", fixed, self.root, "--audio-sync"],
                                        env=self.env, timeout=30)
        states = json.loads(audio)["audioSync"]
        self.assertEqual([(item["frame"], item["sample"]) for item in states], [(0, 0), (24, 38400)])
        self.assertTrue(all(item["draft"] and item["revision"] == 1 for item in states))
        self.assertEqual(tree(self.root), before)
        self.assertEqual(tree(self.gen), generation_before)
