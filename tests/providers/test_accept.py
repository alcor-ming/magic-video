from contracts.work.model import encode
from tests.work.fixture import Journey


class Adoption(Journey):
    def generate(self, verb, key, *args, **kwargs):
        extra = () if verb == "align" else ("--expected-rev", str(self.rev))
        return self.cli(verb, "--provider", "offline-test", "--idempotency-key", key, *extra, *args, **kwargs)

    def accept(self, target, row, **kwargs):
        return self.cli("accept", "--expected-rev", str(self.rev), "--target", target,
                        "--candidate", row["candidate"], **kwargs)

    def test_seek_then_adopt_voice_and_realign(self):
        self.ready()
        initial = self.store.index()
        voice = self.generate("voice", "voice-1")
        before = list((self.store.path / "candidates").iterdir())
        self.cli("preview", "--frames", "0", "210", "0")
        self.assertEqual(before, list((self.store.path / "candidates").iterdir()))
        self.assertEqual(self.store.index(), initial)
        self.accept("cover", voice, error="target-mismatch")
        impact = self.accept("audio", voice)
        self.assertTrue({"alignment", "plan", "preview", "check", "final"} <= set(impact["invalidated"]))
        self.cli("plan", error="realign-required")
        self.cli("align", error="realign-required")
        for capability in ("speech.transcribe", "speech.align"):
            candidate = self.generate("align", capability.split(".")[1], "--capability", capability)
            self.accept("alignment", candidate)
            self.assertIn("alignment", self.cli("show")["derived"])

    def test_prepare_and_cover(self):
        self.ready()
        self.generate("align", "missing", error="arguments")
        metadata = self.base / "meta.json"
        metadata.write_bytes(encode(dict(title="Test")))
        self.add("metadata", metadata)
        for cap, target in (("sound.master", "audio"), ("sprite.build", "sprite")):
            candidate = self.generate("prepare", target, "--capability", cap)
            self.assertNotIn(target, self.cli("show")["accepted"])
            self.accept(target, candidate)
        row = self.generate("cover", "cover")
        self.accept("cover", row)
        self.assertEqual(self.cli("show")["accepted"]["cover"]["candidate"], row["candidate"])
        metadata.write_bytes(encode(dict(title="Changed")))
        self.add("metadata", metadata)
        self.accept("cover", row, error="stale-candidate")
