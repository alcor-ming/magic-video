import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

from apps.creator.delivery import final
from apps.creator.entry.commands import commands
from contracts.receipt.chain import DOCUMENTS
from core.media.delivery.display import probe_video
from core.media.delivery.sync import pulse
from core.ports.creation import runtime
from tests.delivery.fixture import Managed

ROOT = Path(__file__).resolve().parents[2]
RUNTIME = "distribution.runtime.install"


def public_repo(path, env):
    def git(*args, data=None):
        subprocess.run(["git", *args], cwd=path, input=data, capture_output=True, check=True, env=env)

    path.mkdir()
    git("init", "-q", "-b", "public")
    stream = bytearray(b"commit refs/heads/public\nmark :1\n"
                       b"committer Test <test@example.invalid> 1700000000 +0000\ndata 6\ntracks\n")
    for track in ("R", "publicP"):
        for file in sorted((ROOT / "tracks" / track).rglob("*")):
            if file.is_file():
                data = file.read_bytes()
                name = file.relative_to(ROOT).as_posix()
                stream.extend(f"M 100644 inline {name}\ndata {len(data)}\n".encode() + data + b"\n")
    git("fast-import", "--quiet", data=stream + b"\nreset refs/tags/sample\nfrom :1\n\ndone\n")
    git("read-tree", "--reset", "-u", "HEAD")


class Deployment(Managed):
    @classmethod
    def setUpClass(cls):
        cls.env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        cls.env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        self.gen = self.base / "install"
        self.root = self.base / "works"
        self.root.mkdir()
        self.out = self.base / "archive"
        self.rev = 0

    def command(self, module, *args, error=None):
        proc = subprocess.run([sys.executable, "-B", "-m", module, *args, "--json"],
                              cwd=ROOT, env=self.env, timeout=90, capture_output=True)
        self.assertEqual(proc.returncode, 2 if error else 0, (proc.stdout, proc.stderr))
        result = json.loads(proc.stdout)
        self.assertEqual(result["ok"], not error)
        if error:
            self.assertEqual(result["error"], error)
        return result

    def test_check_tracks(self):
        result = self.command(RUNTIME, "check-tracks")
        self.assertEqual(result["tracks"], ["R", "publicP"])
        source = self.base / "source"
        for folder in ("tracks", "policy", "web/stage3d-core/evaluate", "packs/public/examples/lantern-slice"):
            shutil.copytree(ROOT / folder, source / folder)
        for file, code in [("web/stage3d-core/evaluate/frame.mjs", "source-mismatch"),
                           ("packs/public/examples/lantern-slice/show.yaml", "source-mismatch"),
                           ("packs/public/examples/lantern-slice/alignment.yaml", "source-mismatch"),
                           ("policy/product.json", "policy-mismatch")]:
            with self.subTest(file=file):
                path = source / file
                path.write_bytes(b"{}")
                self.command(RUNTIME, "check-tracks", "--source", source, error=code)
                shutil.copyfile(ROOT / file, path)
        manifest = source / "tracks/publicP/manifest.json"
        spec = json.loads(manifest.read_bytes())
        spec["approvals"][0]["preview_sha256"] = "0" * 64
        manifest.write_text(json.dumps(spec))
        self.command(RUNTIME, "check-tracks", "--source", source, error="approval-preview")

    def test_lock_drift_blocks_publication(self):
        source = self.base / "source"
        for folder in ("tracks", "web", "distribution/runtime", "packs/public/examples", "policy"):
            shutil.copytree(ROOT / folder, source / folder, ignore=shutil.ignore_patterns("node_modules"))
        path = source / "tracks/R/lock.json"
        lock = json.loads(path.read_bytes())
        for key in ("@esbuild/win32-x64", "browser", "hostSha256"):
            with self.subTest(key=key):
                path.write_text(json.dumps({**lock, key: "0" * 64}))
                self.command(RUNTIME, "check-tracks", "--source", source, error="runtime-mismatch")
        self.command(RUNTIME, "install", "--source", source, "--root", self.gen,
                     "--skip-browser-check", error="runtime-mismatch")
        self.assertFalse(self.gen.exists())

    def test_install_refuses_mismatch_and_links(self):
        args = (RUNTIME, "install", "--root", self.gen, "--skip-browser-check")
        result = self.command(*args, "--source", ROOT)
        self.assertTrue(result["installed"])
        self.assertFalse(result["browserChecked"])
        host = self.gen / "runtime" / result["hostSha256"] / "host.mjs"
        self.assertFalse(host.stat().st_mode & 0o222)
        host.chmod(0o600)
        host.write_bytes(b"tampered")
        self.command(*args, error="runtime-mismatch")
        self.assertEqual(host.read_bytes(), b"tampered")
        other = host.rename(self.base / "outside")
        host.symlink_to(other)
        self.command(*args, error="unsafe-file")
        self.assertTrue(host.is_symlink())
        self.assertEqual(other.read_bytes(), b"tampered")
        runtime = self.gen / "runtime"
        runtime.rename(self.base / "original")
        runtime.symlink_to(self.root, target_is_directory=True)
        self.command(*args, error="unsafe-directory")
        self.assertEqual(list(self.root.iterdir()), [])

    def test_deploy_deliver_rollback(self):
        repo = self.base / "repo"
        public_repo(repo, self.env)
        admin = "apps.admin"
        packages = {}
        for track in ("R", "publicP"):
            packages[track] = self.base / (track + ".json")
            receipt = self.command(admin, "build", "--track", track, "--source", repo,
                                   "--out", packages[track])["receipt"]
            self.assertEqual(receipt["track"], track)
        sync = (admin, "sync", "--root", self.gen, "--profile", "public", "--apply")
        first = self.command(*sync, "--r", packages["R"], "--p", packages["publicP"])["pointer"]
        status = self.command(admin, "status", "--root", self.gen)
        self.assertEqual(status["pointer"], first)
        self.assertEqual(status["profile"], "public")

        setup = (RUNTIME, "install", "--root", self.gen, "--from-install")
        installed = self.command(*setup)
        self.assertTrue(installed["installed"] and installed["browserChecked"])
        host = self.gen / "runtime" / installed["hostSha256"] / "host.mjs"
        before = host.stat()
        self.assertFalse(self.command(*setup)["installed"])
        self.assertTrue(os.path.samestat(before, host.stat()))
        self.assertTrue(self.cli("doctor")["R"]["prebuilt"])
        doctor = commands().parse_args(["doctor", "--root", str(self.root), "--generation", str(self.gen)])
        with patch.object(runtime, "_media_executable", return_value=None):
            report = doctor.run(doctor)
        self.assertEqual(report.keys(), {"generation", "view", "R", "P", "media"})
        self.assertEqual(report["media"], dict(ffmpeg=None, ffprobe=None, available=False))

        self.ready()
        plan = self.cli("plan")["formal"]["plan"]
        signal = pulse(plan, 48000, 1)
        self.wav.write_bytes(signal)
        self.add("audio", self.wav)
        self.cli("align", "--file", self.alignfile)
        self.assertFalse(self.cli("preview")["deliveryEligible"])
        self.assertEqual(self.cli("check")["opening"], 4)
        self.accept_cover()
        review = self.approve()
        frames = review["evidence"]["display"]["frames"]
        self.assertEqual(probe_video(Path(review["videoPath"])), review["videoMeta"])
        options = commands().parse_args(["render", "--root", str(self.root), "--generation", str(self.gen),
                                         "--work", self.work, "--variant", "wide", "--expected-rev", str(self.rev)])
        with patch.object(final, "capture") as full, patch.object(final, "capture_markers") as markers:
            receipt = options.run(options)["receipt"]
        full.assert_not_called()
        markers.assert_not_called()
        self.assertEqual(len(frames), 8)
        self.assertEqual(receipt["frames"], [frame["sha256"] for frame in frames])
        self.assertEqual([point["n"] for point in receipt["sync"]["points"]], [0, 4, 6, 7])
        self.assertTrue(receipt["gpu"]["hardware"])
        archive = self.cli("archive", "--out", self.out)
        self.assertEqual((self.out / "master.wav").read_bytes(), signal)
        self.assertEqual(receipt["video"], review["video"])
        self.assertEqual(probe_video(self.out / "master.mp4"), review["videoMeta"])
        self.assertEqual({path.name for path in self.out.iterdir()},
                         {*DOCUMENTS, "manifest.json", "master.mp4", "master.wav", "cover.png"})

        # A tag changes the source receipt while preserving the approved sample bytes.
        second = self.command(*sync, "--p", repo, "--p-ref", "sample")["pointer"]
        self.assertNotEqual(second["currentGen"], first["currentGen"])
        restored = self.command(admin, "rollback", "--root", self.gen, "--to", first["currentGen"])["pointer"]
        self.assertEqual(restored["currentGen"], first["currentGen"])
        self.assertGreater(restored["seq"], second["seq"])
        self.assertEqual(self.command(admin, "status", "--root", self.gen)["pointer"], restored)
        self.root.rename(self.base / "removed")
        self.gen.rename(self.base / "offline")
        self.assertEqual(self.verify()["result"], archive)
