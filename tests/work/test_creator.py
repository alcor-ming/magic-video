import base64
import json
import os

from contracts.work.model import encode
from .fixture import EXAMPLE, Journey, URI, fixture, wav


class Creator(Journey):
    def test_j8_j11_j12_cli(self):
        self.ready()
        self.assertTrue(self.cli("doctor")["R"]["prebuilt"])
        show = self.cli("show", "--rules", "--explain", "preview.scale")
        self.assertEqual([row["layer"] for row in show["rules"]], ["product", "card", "personal", "work"])
        catalog = self.cli("catalog", "--slot", "set.backdrop")
        self.assertEqual(list(catalog["assets"]), [URI])
        self.assertIn("preview", catalog["assets"][URI]["allowedPurposes"])
        self.assertEqual(catalog["capabilities"], ["stage"])
        self.cli("catalog", "--slot", "absent", error="missing-slot")
        self.cli("import", "--kind", "public", "--uri", URI, "--reference")
        plan = self.cli("plan")
        self.assertIn(URI, plan["formal"]["closure"])
        self.assertEqual(plan["formal"]["plan"]["fps"], dict(p=30000, q=1001))
        self.assertIn("explain.start", plan["report"]["dependencies"])
        initial = self.store.index()
        preview = self.cli("preview", "--frames", "0", "210", "0")
        first, second, third = preview["images"]
        self.assertEqual(first, third)
        self.assertNotEqual(first["sha256"], second["sha256"])
        self.assertTrue(base64.b64decode(first["png"]).startswith(b"\x89PNG"))
        check = self.cli("check")
        self.assertEqual(check["opening"], 60)
        self.assertGreaterEqual(len(check["images"]), 3)
        self.assertFalse(check["deliveryEligible"])
        self.assertEqual(initial, self.store.index())
        self.accept_fixture()
        self.cli("variant", "--source", "wide", "--from-rev", str(self.rev),
                 "--width", "1080", "--height", "1920", variant="tall")
        fork = self.cli("show", variant="tall")
        self.assertEqual(fork["inputs"], self.cli("show")["inputs"])
        self.assertEqual(fork["canvas"]["width"], 1080)
        self.assertFalse(fork["accepted"])
        self.assertEqual(list(fork["derived"]), ["alignment"])
        self.cli("plan", variant="tall", error="canvas-mismatch")
        target = fixture(self.base, self.code, "two", asset=b"changed")
        before = self.store.index()
        dry = self.cli("adopt", "--to", target)
        self.assertEqual(dry["assets"], [URI])
        self.assertEqual(before, self.store.index())
        result = self.cli("adopt", "--to", target, "--apply")
        self.assertEqual(result["invalidatedAcceptances"], ["check", "final", "plan", "preview"])
        self.assertEqual(self.store.load(self.rev - 1)[2]["wide"]["pin"]["generation_id"], "one")
        self.cli("show", error="pin-mismatch")
        self.gen = target
        self.assertEqual(self.cli("show")["pin"]["generation_id"], "two")

    def test_j2_j11_changes(self):
        self.ready()
        before = self.cli("plan")["formal"]["plan"]
        self.accept_fixture()
        self.show.write_text(self.show.read_text().replace("preset: day", "preset: night"))
        changed = self.add("show", self.show)
        self.assertEqual(changed["invalidatedAcceptances"], ["check", "final", "plan", "preview"])
        self.assertIn("alignment", self.cli("show")["accepted"])
        self.assertEqual(self.cli("plan")["formal"]["plan"]["lighting"][0]["preset"], "night")
        self.accept_fixture()
        target = fixture(self.base, self.code, "other", unused=b"unused changed")
        self.assertEqual(self.cli("adopt", "--to", target, "--apply")["invalidated"], [])
        self.gen = target
        asset = self.add("media", self.wav, "--uri", "asset://work/sound")
        self.assertFalse(asset["invalidated"])
        self.assertNotIn("public-pack-distribute", asset["asset"]["allowedPurposes"])
        metadata = self.base / "meta.json"
        metadata.write_text('{"title":"new"}')
        self.assertEqual(self.add("metadata", metadata)["invalidatedAcceptances"], ["cover", "final"])
        self.assertIn("plan", self.cli("show")["accepted"])
        self.accept_fixture()
        wav(self.wav, 1, 566400)
        result = self.add("audio", self.wav)
        self.assertEqual(result["invalidatedAcceptances"], ["alignment", "audio", "check", "final", "plan", "preview"])
        self.cli("plan", error="realign-required")
        self.cli("align", error="realign-required")
        self.add("alignment", self.alignfile, error="audio-mismatch")
        self.table.update(audioId=result["master"]["audioId"], samples=566400)
        for row in self.table["cues"]:
            row["start"] += 14400
            row["end"] += 14400
        self.alignfile.write_bytes(encode(self.table))
        self.cli("align", "--file", self.alignfile)
        after = self.cli("plan")["formal"]["plan"]
        self.assertEqual(after["edit"][0]["span"][1] - before["edit"][0]["span"][1], 9)
        self.assertEqual(after["captions"][0]["span"][0], 9)
        self.assertEqual(after["camera"][0], before["camera"][0])

    def test_import_boundaries_and_alignment(self):
        self.cli("new")
        master = self.base / "track.wav"
        wav(master)
        data = master.read_bytes()
        for bad, code in [(data[:44], "wav-format"), (data[:-1], "wav-size"),
                          (data[:22] + b"\0\0" + data[24:], "wav-pcm"),
                          (data[:24] + bytes(4) + data[28:], "wav-pcm"),
                          (b"bad", "unknown-format"),
                          (b"version https://git-lfs.github.com/spec/v1\n", "lfs-pointer")]:
            master.write_bytes(bad)
            self.add("audio", master, error=code)
        master.write_bytes(data)
        link = self.base / "link.wav"
        link.symlink_to(master)
        self.add("audio", link, error="unsafe-file")
        link.unlink()
        os.link(master, link)
        self.add("audio", master, error="unsafe-file")
        link.unlink()
        self.add("audio", master)
        self.cli("show", error="invalid-id", variant="../wide")
        self.cli("show", error="unsafe-path", variant="con")
        for kind in ("script", "source"):
            path = self.base / (kind + ".md")
            path.write_text("Test")
            self.add(kind, path)
        table = self.base / "alignment.srt"
        table.write_text("1\n00:00:00,000 --> 00:00:01,100\nA\n\n2\n00:00:01,000 --> 00:00:03,000\nB")
        self.assertTrue(self.add("alignment", table)["ambiguities"])
        self.assertTrue(self.cli("align")["ambiguities"])
        table.write_text(table.read_text().replace("01,100", "01,000"))
        self.assertEqual(self.cli("align", "--file", table)["intervals"][0]["end"], 48000)
        self.cli("align", rev=1, error="cas-conflict")

    def test_physical_roots_and_case_aliases(self):
        generation, works = self.gen, self.root
        nested = fixture(works, self.code, "nested")
        alias = self.base / "WORKS"
        self.gen = nested
        self.cli("doctor", error="root-overlap")
        self.root, self.gen = nested, works
        self.cli("doctor", error="root-overlap")
        self.root = self.gen = generation
        self.cli("doctor", error="root-overlap")
        self.root = works
        if alias.exists():
            self.gen = alias / nested.name
            self.cli("doctor", error="root-overlap")
            self.cli("new", error="root-overlap")
            self.root, self.gen = generation, self.base / "ONE"
            self.cli("doctor", error="root-overlap")
            self.root = works
            self.cli("doctor", error="path-collision")
        self.gen = generation
        self.cli("new")
        target = alias / nested.name if alias.exists() else nested
        self.cli("adopt", "--to", target, "--apply", error="root-overlap")
        wav(self.base / "track.wav", frames=48000)
        self.add("audio", self.base / "TRACK.WAV", error="path-collision")
        self.assertEqual(self.cli("show")["rev"], 1)

    def test_nested_overlaps(self):
        self.cli("new")
        master = self.base / "track.wav"
        wav(master, frames=200000)
        self.add("audio", master)
        table = self.base / "nested.json"
        spans = [(0, 100000), (10000, 20000), (30000, 40000), (100000, 120000)]
        table.write_bytes(encode(dict(cues=[dict(id=f"c{i}", speaker="mei", text=f"t{i}", start=a, end=b)
                                            for i, (a, b) in enumerate(spans)])))
        result = self.cli("align", "--file", table)
        self.assertEqual(result["ambiguities"], [dict(index=i, id=f"c{i}", reason="duplicate-or-overlap")
                                                 for i in (1, 2)])

    def test_fork_unaligned_audio(self):
        self.ready()
        self.accept_fixture()
        wav(self.wav, 1)
        self.add("audio", self.wav)
        audio = self.cli("show")
        self.cli("variant", "--source", "wide", "--from-rev", str(self.rev), variant="square")
        self.assertEqual(self.cli("show", variant="square")["invalid"], [*audio["invalid"], "cover"])
        script = self.base / "script.md"
        script.write_text("Changed script")
        self.add("script", script)
        source = self.cli("show")
        self.cli("variant", "--source", "wide", "--from-rev", str(self.rev), variant="tall")
        fork = self.cli("show", variant="tall")
        self.assertEqual(fork["invalid"], source["invalid"])
        self.assertEqual(set(fork["invalid"]),
                         {"script", "alignment", "audio", "plan", "preview", "check", "cover", "final"})
        self.assertFalse(fork["derived"] or fork["accepted"] or fork["deliveries"])
        self.cli("plan", variant="tall", error="realign-required")

    def test_bom_lfs_pointer(self):
        self.cli("new")
        text = self.base / "pointer.md"
        pointer = b"version https://git-lfs.github.com/spec/v1\noid sha256:" + b"0" * 64 + b"\nsize 10\n"
        for kind in ("script", "source"):
            text.write_bytes(b"\xef\xbb\xbf" + pointer)
            self.add(kind, text, error="lfs-pointer")
        text.write_bytes(b"\xef\xbb\xbf" + pointer.replace(b"git-lfs.github.com", b"hawser.github.com"))
        self.add("source", text, error="lfs-pointer")
        text.write_bytes(b"\xef\xbb\xbf# Script")
        self.add("script", text)

    def test_yaml_alignment_compile_errors_and_integrity(self):
        self.ready()
        table = self.base / "alignment.yaml"
        table.write_text((EXAMPLE / "alignment.yaml").read_text().replace("synth-v1", self.master["audioId"]))
        self.add("alignment", table)
        self.cli("align")
        source = self.show.read_text()
        for old, new, field in (("host.handR", "host.bad", "$.stage.nodes[1].parent"),
                                ("@cue:explain.start", "@word:explain.start", "$.stage.actions[1].keys[0].frame")):
            self.show.write_text(source.replace(old, new))
            self.add("show", self.show)
            self.assertEqual(self.cli("plan", error="compile-error")["field"], field)
        self.show.write_text(source)
        self.add("show", self.show)
        key = self.cli("show")["inputs"]["script"]
        (self.store.objects / key).write_bytes(b"tamper")
        self.cli("plan", error="digest-mismatch")

    def test_no_fallback_or_missing_capability(self):
        self.cli("new")
        self.cli("import", "--kind", "public", "--uri", "asset://overlay/stage/terrace", error="invalid-public")
        self.cli("import", "--kind", "public", "--uri", "asset://public/absent", error="missing-asset")
        manifest = self.gen / "generation.json"
        current = json.loads(manifest.read_bytes())
        current["runtime"]["three"] = "wrong"
        manifest.write_bytes(encode(current))
        self.assertIn("three@", self.cli("doctor", error="runtime-error")["field"])
        current["layers"]["product"]["slots"][0]["binding"]["provides"] = []
        manifest.write_bytes(encode(current))
        self.cli("doctor", error="missing-capability")
        self.cli("run", error="arguments")

    def test_policy_and_identity_failures(self):
        self.cli("new")
        manifest = self.gen / "generation.json"
        current = json.loads(manifest.read_bytes())
        current["verified_private_digest"] = "b"*64
        manifest.write_bytes(encode(current))
        self.cli("show", error="private-pack-invalid")
        current["layers"]["work"] = {"boundaries": [dict(id="distribution", allow=["work"])]}
        manifest.write_bytes(encode(current))
        self.cli("show", error="boundary-relaxed")
