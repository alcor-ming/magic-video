import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from contracts.generation.canonical import ContractError
from contracts.work.model import digest, encode
from core.ports.creation import runtime
from core.store.works.files import stream_digest
from core.store.works.store import WorkStore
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

    def test_review_rejects_tampered_video_and_keyframe(self):
        self.ready()
        self.accept_cover()
        result = self.cli("check", "--final")
        review = result["evidence"]
        display, meta = review["display"], review["videoMeta"]
        frames = display["frames"].copy()
        frames[4] = dict(frames[4], sha256="f" * 64)
        for change, code in (
            (dict(display=dict(display, frames=frames)), "display-mismatch"),
            (dict(videoMeta=dict(meta, frames=meta["frames"] + 1)), "invalid-video-meta"),
            (dict(videoMeta=dict(meta, channels=True)), "invalid-video-meta"),
            (dict(videoMeta=dict(meta, bytes=meta["bytes"] + 1)), "video-mismatch"),
        ):
            with self.subTest(code=code, fields=change.keys()):
                forged = self.store.put(encode(dict(review, **change)))
                self.cli("accept", "--target", "final", "--review", forged, error=code)

        path = self.store.objects / review["video"]
        with path.open("r+b") as stream:
            first = stream.read(1)
            stream.seek(0)
            stream.write(bytes([first[0] ^ 1]))
        self.cli("accept", "--target", "final", "--review", result["review"], error="digest-mismatch")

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


class MediaBoundaries(unittest.TestCase):
    def test_media_runtime_lookup_and_missing_tools(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp).resolve()
            encoder = home / "encoder"
            sibling = home / "ffprobe"
            cached = home / ".t3/tools/ffmpeg/mac-arm64/bin/ffprobe"
            cached.parent.mkdir(parents=True)
            for path in (encoder, sibling, cached):
                path.touch(mode=0o700)
            with patch.object(Path, "home", return_value=home), patch.object(runtime.sys, "platform", "darwin"), \
                 patch.object(runtime.platform, "machine", return_value="arm64"), \
                 patch.object(runtime.shutil, "which", return_value=None), patch.dict(os.environ, clear=True):
                os.environ["MAGIC_VIDEO_FFMPEG"] = str(encoder)
                self.assertEqual(runtime.media_tools(), dict(ffmpeg=str(encoder), ffprobe=str(sibling), available=True))
                os.environ["MAGIC_VIDEO_FFPROBE"] = str(cached)
                self.assertEqual(runtime.ffprobe(), str(cached))
                del os.environ["MAGIC_VIDEO_FFPROBE"]
                sibling.unlink()
                self.assertEqual(runtime.ffprobe(), str(cached))
                cached.unlink()
                self.assertEqual(runtime.media_tools(), dict(ffmpeg=str(encoder), ffprobe=None, available=False))
                with self.assertRaisesRegex(ContractError, "missing-runtime ffprobe"):
                    runtime.ffprobe()

    def test_streamed_store_copy_and_path_safety(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            store = WorkStore(root, "sample", create=True)
            source, dest, alias = (root / name for name in ("source.mp4", "export.mp4", "alias.mp4"))
            data = b"video bytes" * 100_000
            source.write_bytes(data)
            key = store.put_file(source)
            path, size = store.verify_object(key)
            self.assertEqual((key, size), (digest(data), len(data)))
            self.assertEqual(store.put_file(source), key)
            with patch("core.store.works.files.clone_file", return_value=False):
                store.export_object(key, dest, seal_dest=True)
            self.assertEqual(stream_digest(dest), (key, size))
            self.assertFalse(os.path.samestat(path.stat(), dest.stat()))
            self.assertFalse(dest.stat().st_mode & 0o222)
            with self.assertRaisesRegex(ContractError, "byte-budget"):
                store.verify_object(key, limit=size - 1)
            with self.assertRaisesRegex(ContractError, "path-exists"):
                store.export_object(key, dest)
            alias.symlink_to(source)
            with self.assertRaisesRegex(ContractError, "unsafe-file"):
                store.put_file(alias)
            alias.unlink()
            os.link(source, alias)
            with self.assertRaisesRegex(ContractError, "unsafe-file"):
                store.put_file(source)
