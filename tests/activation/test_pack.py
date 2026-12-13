import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from contracts.generation.canonical import ContractError
from core.store.catalog.files import register_path
from .windows_j16_pack import pack, validate


class PortablePack(unittest.TestCase):
    def test_offline_pack(self):
        with tempfile.TemporaryDirectory() as base:
            folder = Path(base) / "offline"
            profile = pack(folder)
            self.assertEqual(profile["target"], "win32-x64")
            self.assertEqual(profile["status"], "DEFERRED_WINDOWS")
            self.assertFalse(any(path.endswith((".dylib", ".exe", ".so", ".pyc")) for path in profile["files"]))
            if os.name != "nt":
                run = subprocess.run([sys.executable, "-B", "run_j16.py"], cwd=folder)
                self.assertEqual(run.returncode, 2)
            subprocess.run([sys.executable, "-B", "-m", "unittest", "-q",
                            "tests.activation.test_faults.Visibility.test_09_commit_without_tail"],
                           cwd=folder, check=True)
            (folder / "README.txt").write_bytes(b"changed")
            with self.assertRaisesRegex(ContractError, "invalid-pack"):
                validate(folder)

    def test_windows_names(self):
        for path in ("CON", "LPT1.txt", "x/Nul", "dir/COM¹.bin", "a:stream", "a.", "x ", "bad?"):
            with self.assertRaises(ContractError):
                register_path(path, {})
        names = {}
        register_path("Alpha/lib.py", names)
        with self.assertRaisesRegex(ContractError, "path-collision"):
            register_path("alpha/Lib.py", names)
