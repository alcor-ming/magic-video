from contracts.work.model import encode
from tests.work.fixture import wav
from .fixture import Managed


class Boundaries(Managed):
    def test_j12_draft_and_downgrade(self):
        self.ready()
        self.accept_cover()
        for verb in ("voice", "prepare", "cover", "accept", "render", "archive"):
            for flag in ("--dev", "--dev-root", "--watch"):
                self.cli(verb, flag, error="arguments")
        review = self.cli("check", "--final")
        original = review["evidence"]
        for mark in (dict(draft=True), dict(watermark="DRAFT"), dict(mode="dev-draft"),
                     dict(display=dict(original["display"], width=960)),
                     dict(display=dict(original["display"], mode="preview"))):
            forged = self.store.put(encode(dict(original, **mark)))
            self.cli("accept", "--target", "final", "--review", forged,
                     error="invalid-display" if "display" in mark else "invalid-review")
        preview = self.store.put(encode(self.cli("preview")))
        self.cli("accept", "--target", "final", "--review", preview, error="invalid-review")
        self.gen = self.fixture
        self.cli("render", error="managed-required")
        self.cli("accept", "--target", "final", "--review", review["review"], error="managed-required")

    def test_j11_precise_invalidation(self):
        self.ready()
        self.accept_cover()
        evidence = self.approve()
        initial = self.cli("show")
        self.show.write_text(self.show.read_text().replace("preset: dusk", "preset: night"))
        changed = self.add("show", self.show)
        self.assertEqual(changed["invalidatedAcceptances"], ["final"])
        after = self.cli("show")
        self.assertEqual(initial["accepted"]["cover"], after["accepted"]["cover"])
        self.assertEqual(initial["derived"]["alignment"], after["derived"]["alignment"])
        self.cli("render", error="acceptance-required")
        self.cli("accept", "--target", "final", "--review", evidence["review"], error="invalid-review")
        self.metadata.write_bytes(encode(dict(title="新标题")))
        self.assertEqual(self.add("metadata", self.metadata)["invalidatedAcceptances"], ["cover"])
        self.cli("check", "--final", error="cover-required")
        wav(self.wav, 2, 192000)
        self.assertIn("alignment", self.add("audio", self.wav)["invalidated"])
        self.cli("plan", error="realign-required")

    def test_archive_roots(self):
        self.ready()
        self.accept_cover()
        self.approve()
        self.cli("render")
        alias = self.base / "link"
        alias.symlink_to(self.root, target_is_directory=True)
        for path, error in ((self.root / "bad", "root-overlap"), (self.gen / "bad", "root-overlap"),
                            (self.base / "CON", "unsafe-path"), (self.base / "folder/../bad", "unsafe-path"),
                            (alias / "out", "unsafe-directory"), (alias, "archive-exists"),
                            (self.base / "WORKS", "path-collision")):
            self.cli("archive", "--out", path, error=error)
        rev, _, items = self.store.load()
        items["wide"]["deliveries"][-1]["../spoof"] = items["wide"]["inputs"]["script"]
        self.store.commit(rev, items)
        self.cli("archive", "--out", self.out, error="invalid-delivery")
        self.assertFalse((self.base / "spoof").exists())
