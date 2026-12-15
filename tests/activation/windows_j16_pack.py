"""Build a platform-neutral directory or validate a previous export."""
import argparse
import json
import re
from pathlib import Path

from contracts.activation import encode, sha
from contracts.generation.canonical import require, strict_json
from core.store.catalog.files import register_path, regular
from .fixture import ROOT

MODULES = ("contracts/activation", "contracts/assets", "contracts/generation", "contracts/policy",
           "core/store/catalog", "core/store/generations", "core/domain/policy", "core/domain/timeline",
           "distribution/admission", "distribution/assembly", "distribution/launcher", "apps/admin",
           "tests/activation")
DATA = ("LICENSE", "web/package-lock.json", "tests/__init__.py", "policy/product.json", "tests/fixtures/generations/api.json",
        "web/stage3d-core/evaluate/frame.mjs", "distribution/assembly/probe.mjs",
        "packs/public/examples/lantern-slice/show.yaml", "packs/public/examples/lantern-slice/alignment.yaml")
README = """DEFERRED_WINDOWS / J16. Extract to a short local NTFS path.
Requires offline Python 3.9+, Node 24 and Git on PATH. No downloads or GPU.
Run run-j16.cmd. It uses a temporary installation on this volume.
Capture stdout/stderr and the exit code for review. Exit 2 means unsupported platform,
1 means a failed check, 0 means J9/J10 and real handle tests passed on this machine.
"""
CMD = '@echo off\r\nsetlocal\r\ncd /d "%~dp0"\r\npython -B run_j16.py\r\nexit /b %errorlevel%\r\n'


def inventory(folder):
    regular(folder.lstat(), True)
    names, files = {}, {}
    for item in folder.rglob("*"):
        directory = item.is_dir()
        regular(item.lstat(), directory)
        path = item.relative_to(folder).as_posix()
        require(not re.fullmatch(r"(conin\$|conout\$|com0|lpt0)(\..*)?", item.name, re.I), "unsafe-path")
        register_path(path, names, directory=directory)
        if not directory and path != "profile.json":
            files[path] = sha(item.read_bytes())
    return files


def validate(folder):
    files = inventory(folder)
    profile = strict_json((folder / "profile.json").read_bytes())
    require(profile["status"] == "DEFERRED_WINDOWS" and profile["target"] == "win32-x64"
            and profile["files"] == files and set(DATA) <= files.keys()
            and {"run_j16.py", "run-j16.cmd", "README.txt", "tests/activation/test_faults.py",
                 "tests/activation/test_admin.py", "tests/activation/test_transport.py", "tests/activation/test_budget.py"} <= files.keys(),
            "invalid-pack")
    return profile


def pack(folder):
    folder.mkdir()
    sources = [ROOT / name for name in DATA]
    for module in MODULES:
        sources.extend((ROOT / module).glob("*.py"))
    for src in sources:
        regular(src.lstat(), False)
        path = folder / src.relative_to(ROOT)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(src.read_bytes())
    (folder / "run_j16.py").write_bytes((ROOT / "tests/activation/run_j16.py").read_bytes())
    (folder / "run-j16.cmd").write_bytes(CMD.encode())
    (folder / "README.txt").write_bytes(README.encode())
    profile = dict(status="DEFERRED_WINDOWS", target="win32-x64", files=inventory(folder))
    (folder / "profile.json").write_bytes(encode(profile))
    return validate(folder)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    profile = (validate if args.check else pack)(args.folder)
    print(json.dumps({k: profile[k] for k in ("status", "target")}, sort_keys=True))
