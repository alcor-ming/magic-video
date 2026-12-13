import json
import os
import subprocess
import sys
from unittest.mock import patch

from contracts.generation.canonical import ContractError
from distribution.assembly import source
from distribution.assembly.service import sync
from distribution.launcher import acquire_generation, explain_rule, query_rules, verify_generation
from .fixture import ASSET, PRIVATE, ROOT, Installation


class Management(Installation):
    def cli(self, *args, code=0):
        process = subprocess.run([sys.executable, "-B", "-m", "apps.admin", *args, "--json"],
                                 capture_output=True, cwd=ROOT)
        self.assertEqual(process.returncode, code, process.stdout + process.stderr)
        body = json.loads(process.stdout)
        self.assertEqual(body["ok"], code == 0)
        self.assertTrue(body["impact"] and body["next"])
        return body

    def test_four_verbs(self):
        package = self.base / "card.pkg"
        built = self.cli("build", "--source", self.repo.path, "--track", "publicP", "--out", package)
        self.assertEqual(len(built["receipt"]["commit"]), 40)
        fresh = self.base / "empty"
        self.cli("sync", "--root", fresh, "--p", package, "--r", self.repo.path)
        self.assertFalse(fresh.exists())
        before = {p: p.stat().st_mtime_ns for p in self.root.rglob("*")}
        args = ["sync", "--root", self.root, "--p", package]
        self.assertEqual(self.cli(*args)["changed"], ["publicP"])
        self.assertEqual(before, {p: p.stat().st_mtime_ns for p in self.root.rglob("*")})
        b = self.cli(*args, "--apply")["pointer"]
        self.observe(b, b"two")
        self.assertEqual(self.cli("status", "--root", self.root)["pointer"], b)
        row = self.cli("rollback", "--root", self.root, "--to", self.a["currentGen"])["pointer"]
        self.assertEqual(row["seq"], 3)
        self.observe(row)
        self.assertEqual(self.cli("run", code=2)["error"], "usage")
        self.assertEqual(self.cli(*args, "--app", code=2)["error"], "usage")
        body = json.loads(package.read_bytes())
        body["descriptor"]["receipt"]["commit"] = "HEAD"
        package.write_bytes(source.encode(body))
        self.assertEqual(self.cli(*args, "--apply", code=2)["error"], "invalid-receipt")
        self.observe(row)

    def test_git_snapshot_independent_refs_and_dirty_tree(self):
        ref = self.repo.commit(["R"], b"new")
        self.repo.git("tag", "release-test", "HEAD~1")
        result = sync(self.root, {"R": (self.repo.path, ref), "publicP": (self.repo.path, "release-test")},
                      apply=True)
        r, p = (result["sources"][k] for k in ("R", "publicP"))
        self.assertEqual(r["commit"], ref)
        self.assertNotEqual(r["commit"], p["commit"])
        self.assertEqual(p["tag"], "release-test")
        self.assertEqual(result["changed"], ["R", "publicP"])
        self.observe(result["pointer"], b"two")
        foreign = self.repo.path / "untracked"
        foreign.write_text("dirty")
        with self.assertRaisesRegex(ContractError, "dirty-source"):
            self.apply()
        foreign.unlink()
        file = self.repo.path / "tracks/publicP/files/terrace.txt"
        git = source.git

        def mutate(root, *args, **kwargs):
            data = git(root, *args, **kwargs)
            if args[0] == "status":
                file.write_bytes(b"not committed")
            return data

        with patch.object(source, "git", mutate):
            self.assertEqual(source.verify_source("publicP", self.repo.path).files["terrace.txt"], b"two")
        with self.assertRaisesRegex(ContractError, "dirty-source"):
            self.apply()
        with self.assertRaisesRegex(ContractError, "invalid-git-source"):
            source.verify_source("R", self.base)

    def test_personal_policy_domains_and_object_reuse(self):
        private = source.verify_source("privateP", self.repo.path)
        objects = self.store.managed / "objects"
        original = {p: p.stat().st_ino for p in (objects / "public").iterdir()}
        result = self.apply("privateP", profile="personal", private_digest=private.pin,
                            work=dict(defaults=[dict(id="preview.scale", value=60)]))
        self.observe(result["pointer"])
        with acquire_generation(self.root) as reader:
            self.assertEqual(query_rules(reader).defaults["preview.scale"], 60)
            self.assertEqual([s["layer"] for s in explain_rule(reader, "preview.scale")],
                             ["product", "card", "personal", "work"])
            self.assertEqual(reader.asset(ASSET), reader.asset(PRIVATE))
            self.assertEqual(reader.view, verify_generation(self.root))
        public = next(p for p in original if p.read_bytes() == b"one")
        overlay = next((objects / "overlay").iterdir())
        self.assertFalse(public.samefile(overlay))
        self.assertEqual(public.stat().st_nlink, 1)
        self.assertEqual(original, {p: p.stat().st_ino for p in (objects / "public").iterdir()})
        self.assertFalse(public.stat().st_mode & 0o222)
        if os.name != "nt":
            self.assertFalse(self.store.generation(self.a["currentGen"]).stat().st_mode & 0o222)
        with self.assertRaisesRegex(ContractError, "unexpected-private-pack"):
            self.apply("privateP", profile="public")
        self.assertNotIn(PRIVATE, self.old.view.assets)

    def test_public_admission_runtime_and_lock(self):
        for track, edit, code in [
            ("publicP", lambda s, l: s["records"][0].update(owner="unknown"), "purpose-denied"),
            ("publicP", lambda s, l: s["sample"].update(audioId="mismatch"), "smoke-failed"),
            ("R", lambda s, l: l.update(three="0.0.0"), "three-lock"),
        ]:
            self.repo.commit([track], b"change", edit)
            with self.assertRaisesRegex(ContractError, code):
                self.apply(track)
            self.observe(self.a)

    def test_lfs_sources(self):
        lfs = b"version https://git-lfs.github.com/spec/v1\noid sha256:" + b"1" * 64 + b"\nsize 12345\n"
        private = source.verify_source("privateP", self.repo.path)
        self.repo.commit(source.TRACKS, lfs)
        for track in source.TRACKS:
            with self.subTest(track=track), self.assertRaisesRegex(ContractError, "lfs-pointer"):
                source.verify_source(track, self.repo.path)
        package = self.base / "private.pkg"
        result = self.cli("build", "--track", "privateP", "--source", self.repo.path, "--out", package, code=2)
        self.assertEqual(result["error"], "lfs-pointer")
        self.assertFalse(package.exists())
        private.files["terrace.txt"] = lfs
        private.spec["records"][0].update(sha256=source.sha(lfs), size=len(lfs))
        private.descriptor["receipt"]["content"] = source.digest(private.spec)
        private.export(package)
        for path in (self.repo.path, package):
            result = self.cli("sync", "--root", self.root, "--private", path, "--profile", "personal",
                              "--private-digest", private.pin, "--apply", code=2)
            self.assertEqual(result["error"], "lfs-pointer")
            self.assertFalse(any((self.store.managed / "objects/overlay").iterdir()))
            self.observe(self.a)

    def test_pointer_link_refused(self):
        if os.name == "nt":
            self.assertRaises(ContractError, self.store.generation, "CON")
            return
        outside = self.base / "outside"
        self.store.current.rename(outside)
        self.store.current.symlink_to(outside)
        with self.assertRaises(ContractError):
            acquire_generation(self.root)
        with self.assertRaises(ContractError):
            self.apply("publicP")
        self.assertEqual(json.loads(outside.read_bytes()), self.a)
