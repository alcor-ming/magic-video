from pathlib import Path
import tempfile
import unittest
from unittest import mock
import json
import os
import stat

from test_work_cli import WORK_CLI
import storage


class StorageTest(unittest.TestCase):
    def test_explicit_closure_excludes_unreferenced_files_and_rejects_escape(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "project-config.json").write_text(json.dumps({"snapshot_dependencies": ["dynamic.js"]}))
            (root / "DESIGN.md").write_text("design")
            (root / "index.html").write_text('<script src="entry.js"></script>')
            (root / "entry.js").write_text("import './shared.js'")
            (root / "shared.js").write_text("// required")
            (root / "dynamic.js").write_text("// explicit dynamic dependency")
            (root / "unused.bin").write_bytes(b"unused")
            self.assertEqual({"project-config.json", "DESIGN.md", "index.html", "entry.js", "shared.js", "dynamic.js"},
                             set(storage.snapshot_files(root)))
            frozen = root / "frozen"
            WORK_CLI.copy_snapshot(root, frozen)
            self.assertTrue(WORK_CLI.validate_snapshot_closure(root, frozen)["closed"])
            self.assertEqual(WORK_CLI.snapshot_digest(root), WORK_CLI.snapshot_digest(frozen))
            self.assertFalse((frozen / "unused.bin").exists())
            (frozen / "dynamic.js").write_text("tampered")
            with self.assertRaises(WORK_CLI.ComponentError):
                WORK_CLI.validate_snapshot_closure(root, frozen)
            (root / "index.html").write_text('<img src="small.png" srcset="large.png 2x">')
            (root / "small.png").write_bytes(b"small")
            (root / "large.png").write_bytes(b"large")
            with self.assertRaisesRegex(storage.StorageError, "srcset"):
                storage.snapshot_files(root)
            (root / "index.html").write_text('<script src="entry.js"></script>')
            (root / "entry.js").write_text("import '../escape.js'")
            with self.assertRaises(storage.StorageError):
                storage.snapshot_files(root)

    def test_reclaim_preserves_active_failed_referenced_unknown_and_external_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            runtime = root / "runtime"
            runtime.mkdir()
            records = []
            for name in ("finished", "active", "failed", "referenced", "unknown"):
                (runtime / name).write_text(name)
                records.append({"path": name, "state": "succeeded", "rebuildable": True})
            records[1]["pid"] = os.getpid()
            records[2]["state"] = "failed"
            records[4]["rebuildable"] = False
            self.assertEqual(["finished"], storage.reclaim(runtime, records, {"referenced"}))
            self.assertEqual({"active", "failed", "referenced", "unknown"}, {p.name for p in runtime.iterdir()})
            source = root / "source"
            source.write_text("irreplaceable")
            for name in ("../source", str(source)):
                with self.assertRaises(storage.StorageError):
                    storage.reclaim(runtime, [{"path": name, "state": "succeeded", "rebuildable": True}], set())
            (runtime / "linked").symlink_to(source)
            with self.assertRaises(storage.StorageError):
                storage.reclaim(runtime, [{"path": "linked", "state": "succeeded", "rebuildable": True}], set())
            self.assertEqual("irreplaceable", source.read_text())

    def test_verified_read_rejects_links_fifo_and_directories(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            (root / 'inside').mkdir()
            (root / 'inside/file.png').write_bytes(b'fixture')
            self.assertEqual(b'fixture', storage.read_verified_file(root, 'inside/file.png')[0])
            with self.assertRaises(IsADirectoryError):
                storage.read_verified_file(root, 'inside')
            with self.assertRaises(FileNotFoundError):
                storage.read_verified_file(root, 'inside/missing.png')
            (root / 'linked').symlink_to(root / 'inside', target_is_directory=True)
            os.link(root / 'inside/file.png', root / 'hard.png')
            for rel in ('linked/file.png', 'hard.png', '../outside.png'):
                with self.subTest(rel=rel), self.assertRaises(storage.StorageError):
                    storage.read_verified_file(root, rel)
            if hasattr(os, 'mkfifo'):
                os.mkfifo(root / 'fifo.png')
                with self.assertRaises(storage.StorageError):
                    storage.read_verified_file(root, 'fifo.png')
            if os.name == 'posix':
                import socket

                with socket.socket(socket.AF_UNIX) as stream:
                    stream.bind(str(root / 'socket'))
                    with self.assertRaises(storage.StorageError):
                        storage.read_verified_file(root, 'socket')

    @unittest.skipIf(os.name == 'nt', 'Windows holds the directory against replacement')
    def test_cover_manifest_and_members_share_the_fixed_directory(self):
        import cover

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            inputs = {'title': 'Fixture'}
            identity = cover.digest(cover.json_bytes(inputs))
            path = root / identity
            path.mkdir()
            files = {'index.html': b'index', 'cover.png': b'original'}
            for name, data in files.items():
                (path / name).write_bytes(data)
            manifest = {'id': identity, 'inputs': inputs, 'files': {name: cover.digest(data) for name, data in files.items()}}
            (path / 'manifest.json').write_bytes(cover.json_bytes(manifest))
            read = storage._PosixDirectory.read_file

            def replace_after_manifest(handle, name):
                result = read(handle, name)
                if name == 'manifest.json':
                    path.rename(root / 'old')
                    path.mkdir()
                    (path / 'cover.png').write_bytes(b'replacement')
                return result

            with mock.patch.object(storage._PosixDirectory, 'read_file', replace_after_manifest):
                self.assertEqual(manifest['files'], cover.verify(path, root=root)['files'])
            self.assertEqual(b'replacement', (path / 'cover.png').read_bytes())
            path.rename(root / 'replacement')
            (root / 'old').rename(path)
            open_directory = cover.open_verified_dir

            def link_before_open(*args):
                path.rename(root / 'old')
                path.symlink_to(root / 'old', target_is_directory=True)
                return open_directory(*args)

            with (mock.patch.object(cover, 'open_verified_dir', side_effect=link_before_open),
                  self.assertRaises(storage.StorageError)):
                cover.verify(path)

    @unittest.skipIf(os.name == 'nt', 'POSIX symbolic link fixture')
    def test_cover_verification_accepts_linked_prefix_and_rejects_internal_link(self):
        import cover

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            actual_parent = root / 'actual'
            resolved_variant = actual_parent / 'variant'
            resolved_variant.mkdir(parents=True)
            linked_parent = root / 'alias'
            linked_parent.symlink_to(actual_parent, target_is_directory=True)
            unresolved_variant = linked_parent / 'variant'
            font = root / 'font.ttf'
            logo = root / 'logo.svg'
            font.write_bytes(b'font fixture')
            logo.write_text('<svg/>')
            recipe = {'width': 640, 'height': 360, **{
                role: {'path': str(path), 'sha256': cover.digest(path.read_bytes())}
                for role, path in {'font': font, 'logo': logo}.items()
            }}

            def screenshot(command, **kwargs):
                (Path(command[2]) / 'cover.png').write_bytes(b'cover fixture')

            with mock.patch.object(cover.subprocess, 'run', side_effect=screenshot) as renderer:
                first = cover.render(unresolved_variant, 'Fixture', recipe)
                self.assertEqual(first, cover.render(unresolved_variant, 'Fixture', recipe))
            renderer.assert_called_once()

            relative = f'covers/{first["id"]}'
            resolved_target = storage.scoped_path(unresolved_variant, relative)
            unresolved_target = unresolved_variant / relative
            self.assertEqual(first, cover.verify(resolved_target, root=unresolved_variant))
            self.assertEqual({**first, 'path': str(unresolved_target)},
                             cover.verify(unresolved_target, root=resolved_variant))

            original = resolved_variant / 'original'
            resolved_target.rename(original)
            resolved_target.symlink_to(original, target_is_directory=True)
            for target, variant in ((resolved_target, unresolved_variant), (unresolved_target, resolved_variant)):
                with self.subTest(target=target), self.assertRaises(storage.StorageError):
                    cover.verify(target, root=variant)
            with self.assertRaises(storage.StorageError):
                cover.render(unresolved_variant, 'Fixture', recipe)

    def test_win32_directory_and_leaf_handles_deny_delete_sharing(self):
        import ctypes
        import sys

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            opened = {}
            kernel = mock.Mock()
            attributes = {'entry': stat.FILE_ATTRIBUTE_DIRECTORY}

            def create(path, access, share, security, disposition, flags, template):
                handle = len(opened) + 1
                opened[handle] = path
                self.assertEqual(0x03, share)
                self.assertEqual(0x02200000, flags)
                self.assertEqual(3, disposition)
                return handle

            def information(handle, info):
                info._obj.attributes = attributes.get(Path(opened[handle]).name, stat.FILE_ATTRIBUTE_DIRECTORY)
                info._obj.links = 1
                return True

            def final_name(handle, buffer, size, flags):
                buffer.value = opened[handle]
                return len(buffer.value)

            kernel.CreateFileW.side_effect = create
            kernel.GetFileInformationByHandle.side_effect = information
            kernel.GetFinalPathNameByHandleW.side_effect = final_name
            with (mock.patch.object(storage.sys, 'platform', 'win32'),
                  mock.patch.object(ctypes, 'WinDLL', return_value=kernel, create=True),
                  mock.patch.dict(sys.modules, {'msvcrt': mock.Mock()})):
                with storage.open_verified_dir(root, 'parent') as directory_handle:
                    with self.assertRaises(IsADirectoryError):
                        directory_handle.read_file('entry')
                    attributes['entry'] |= stat.FILE_ATTRIBUTE_REPARSE_POINT
                    with self.assertRaises(storage.StorageError):
                        directory_handle.read_file('entry')
                    self.assertEqual([3, 4], [call.args[0] for call in kernel.CloseHandle.call_args_list])
            self.assertEqual([3, 4, 2, 1], [call.args[0] for call in kernel.CloseHandle.call_args_list])

    def test_windows_liveness_never_calls_destructive_os_kill(self):
        import ctypes
        kernel = mock.Mock()
        kernel.OpenProcess.return_value = 42
        with mock.patch.object(storage.sys, "platform", "win32"), mock.patch.object(storage.os, "kill") as kill, \
                mock.patch.object(ctypes, "WinDLL", return_value=kernel, create=True), \
                mock.patch.object(ctypes, "get_last_error", return_value=5, create=True) as error:
            for state, stopped in ((258, False), (0, True), (0xFFFFFFFF, False)):
                kernel.WaitForSingleObject.return_value = state
                self.assertEqual(stopped, storage.process_stopped(123))
            kernel.OpenProcess.return_value = None
            self.assertFalse(storage.process_stopped(123))
            error.return_value = 87
            self.assertTrue(storage.process_stopped(123))
            kernel.CloseHandle.assert_called_with(42)
            kill.assert_not_called()


if __name__ == "__main__":
    unittest.main()
