#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
export PYTHONDONTWRITEBYTECODE=1
exec python3 - "$@" <<'PY'
import json
import os
from pathlib import Path
import subprocess
import sys
from urllib.parse import quote


NODE_REGISTRATION = r"""
import { relative } from 'node:path';
export default async function* (events) {
    const missing = new Set(process.argv.slice(1));
    for await (const {type, data} of events) {
        if (type === 'test:summary' && data.file && data.counts.topLevel) {
            missing.delete(relative(process.cwd(), data.file));
        }
    }
    if (missing.size && !process.exitCode) {
        process.exitCode = 1;
        yield `mh-check: no Node tests in ${[...missing].join(', ')}\n`;
    }
}
"""


def fail(message):
    sys.exit(f"mh-check: {message}")


def check_skeleton():
    marker = Path("contracts/vnext.json")
    for path in (marker, Path("scripts/mh-check.sh"), Path("LICENSE"), Path("FEATURE_MAP.md"),
                 Path("skills/verify-magic-video/SKILL.md"), Path("AGENTS.md"), Path("CLAUDE.md")):
        if path.is_symlink() or not path.is_file() or any(parent.is_symlink() for parent in path.parents):
            fail(f"expected regular file: {path}")
    try:
        data = json.loads(marker.read_text(encoding="utf-8"))
    except ValueError as error:
        fail(f"invalid {marker}: {error}")
    if not isinstance(data, dict) or data.get("schema") != "magic-video-vnext/v1":
        fail(f"unexpected schema in {marker}")


def check_public_tree():
    legacy = {"work", "work.cmd", "work.ps1", "work-wsl.sh",
              "release", "release.ps1", "export-stage-cards", "mac-compat-audit", "dev-macos",
              "dev-storage", "skills-lock.json", "share"}
    for root, directories, files in os.walk(".", onerror=fail):
        if root == "." and ".git" in directories:
            directories.remove(".git")
        directories.sort()
        for name in sorted(directories + files):
            path = Path(root, name)
            if name.lower() in (".studio", ".agents", ".trellis"):
                fail(f"legacy path: {path}")
            if root == "." and (name in legacy or name.endswith(("-npm.lock.json", "-runtime.lock.json"))):
                fail(f"legacy path: {path}")
            if path.parts[0].lower() == "tests" and path.is_symlink():
                fail(f"symlink: {path}")
        for name in sorted(files):
            path = Path(root, name)
            if path == Path(".git") or path.is_symlink() or not path.is_file():
                continue
            with path.open("rb") as stream:
                if name.lower() == ".gitattributes":
                    if any(b"filter=lfs" in line.lower() for line in stream):
                        fail(f"LFS filter: {path}")
                    stream.seek(0)
                if stream.readline(64).rstrip(b"\r\n") == b"version https://git-lfs.github.com/spec/v1":
                    body = stream.read()
                    if b"oid sha256:" in body and b"size " in body:
                        fail(f"LFS pointer: {path}")


def commands(suite):
    runner = suite / "run.sh"
    if runner.is_file():
        yield ["sh", runner]
        return
    if any(path.is_file() for path in suite.glob("test_*.py")):
        yield ["python3", "-m", "unittest", "discover", "-s", suite, "-p", "test_*.py", "-t", ".", "-v"]
    modules = sorted(path for path in suite.glob("*.test.mjs") if path.is_file())
    if modules:
        yield ["node", "--test", "--test-reporter=spec", "--test-reporter-destination=stdout",
               "--test-reporter=data:text/javascript," + quote(NODE_REGISTRATION),
               "--test-reporter-destination=stderr", *modules]


def run_suites(selected):
    tests = Path("tests")
    if not tests.is_dir() or tests.is_symlink():
        fail("missing tests directory")
    count = 0
    for suite in sorted(tests.iterdir(), key=lambda p: (0 if p.name == "performance" else 1, p.name)):
        if suite.name.startswith(".") or suite.name in ("fixtures", "__pycache__"):
            continue
        if not suite.is_dir() or selected not in (None, suite.name):
            continue
        jobs = list(commands(suite))
        if not jobs:
            continue
        print(f"mh-check: {suite}", flush=True)
        for job in jobs:
            result = subprocess.run(job, stderr=subprocess.PIPE if job[0] == "python3" else None)
            if result.stderr:
                sys.stderr.buffer.write(result.stderr)
                sys.stderr.flush()
                if b"\nRan 0 tests in " in result.stderr:
                    fail(f"no Python tests in {suite}")
            if result.returncode:
                fail(f"{job[0]} failed in {suite} (exit {result.returncode})")
        count += 1
    if not count:
        fail(f"no runnable suite: {selected}" if selected is not None else "no runnable suites")
    print(f"mh-check: PASS ({count} suites)")


args = sys.argv[1:]
if args and (len(args) != 2 or args[0] != "--suite"):
    fail("usage: sh scripts/mh-check.sh [--suite <name>]")
check_skeleton()
check_public_tree()
run_suites(args[1] if args else None)
PY
