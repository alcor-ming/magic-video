import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
MARKER = "contracts/vnext.json"
ENTRY = "scripts/mh-check.sh"
SKILL = "skills/verify-magic-video/SKILL.md"
REQUIRED = (MARKER, ENTRY, SKILL, "LICENSE", "AGENTS.md", "CLAUDE.md", "FEATURE_MAP.md")
LFS_HEADER = b"version https://git-lfs.github.com/spec/v1"


class Skeleton(unittest.TestCase):
    def test_contract_and_journeys(self):
        for name in (*REQUIRED, "README.md", "pyproject.toml", ".gitignore", ".gitattributes"):
            path = ROOT / name
            self.assertTrue(path.is_file() and not path.is_symlink() and path.stat().st_size, name)
        self.assertIn("Apache License", (ROOT / "LICENSE").read_text())
        self.assertEqual(json.loads((ROOT / MARKER).read_text()), {
            "schema": "magic-video-vnext/v1", "line": "vnext", "checkEntrypoint": ENTRY,
            "featureMap": "FEATURE_MAP.md", "verifySkill": SKILL, "lfsPolicy": "forbidden-in-public-tree",
        })
        rows = re.findall(r"^\| (J\d+) \| (.+?) \| (.+?) \| (\w+) \| (.+?) \|$",
                          (ROOT / "FEATURE_MAP.md").read_text(), re.MULTILINE)
        self.assertEqual([row[0] for row in rows], [f"J{number}" for number in range(17)])
        self.assertEqual([row[3] for row in rows],
                         ["IMPLEMENTED"] * 15 + ["DEFERRED_WINDOWS"] * 2)
        for journey, owner, suites, _, result in rows:
            self.assertRegex(owner, r"S\w+/b-0(?:69|7[0-5])", journey)
            self.assertRegex(suites, r"`tests/\w+/`", journey)
            self.assertTrue(result.strip(), journey)

    def test_clean_public_tree(self):
        for pattern in ("work", "work.cmd", "work.ps1", "work-wsl.sh",
                        "release", "release.ps1", "export-stage-cards", "mac-compat-audit", "dev-macos",
                        "dev-storage", "*-npm.lock.json", "*-runtime.lock.json", "skills-lock.json", "share"):
            self.assertEqual(list(ROOT.glob(pattern)), [])
        for folder, directories, files in os.walk(ROOT):
            if Path(folder) == ROOT and ".git" in directories:
                directories.remove(".git")
            for name in (*directories, *files):
                self.assertNotIn(name.lower(), (".studio", ".agents", ".trellis"), Path(folder, name))
            for name in files:
                path = Path(folder, name)
                if path == ROOT / ".git" or path.is_symlink() or not path.is_file():
                    continue
                with path.open("rb") as stream:
                    if stream.readline(64).rstrip(b"\r\n") == LFS_HEADER:
                        body = stream.read()
                        self.assertFalse(b"oid sha256:" in body and b"size " in body, path)
                if name.lower() == ".gitattributes":
                    self.assertNotIn(b"filter=lfs", path.read_bytes().lower(), path)


class ExportGate(unittest.TestCase):
    def setUp(self):
        fixture = tempfile.TemporaryDirectory()
        self.addCleanup(fixture.cleanup)
        self.root = Path(fixture.name) / "export"
        for name in REQUIRED:
            target = self.root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / name, target)
        self.write("tests/__init__.py", "")

    def write(self, name, content):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        return path

    def check(self, code, expected, *args):
        result = subprocess.run(["sh", ENTRY, *args], cwd=self.root, text=True,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        self.assertEqual(result.returncode, code, result.stdout)
        self.assertIn(expected, result.stdout)
        return result.stdout

    def test_reject_legacy_and_lfs(self):
        self.write("tests/ok/run.sh", "exit 0")
        pointer = LFS_HEADER.decode() + "\r\noid sha256:" + "a" * 64 + "\r\nsize 42\r\n"
        for name, content, reason in [
            ("tests/fixtures/.hidden/image.png", pointer, "LFS pointer"),
            ("sub/.git/image.png", pointer, "LFS pointer: sub/.git/image.png"),
            ("sub/.git/.gitattributes", "*.png filter=lfs\n", "LFS filter: sub/.git/.gitattributes"),
            ("assets/.gitattributes", "*.png filter=lfs diff=lfs\n", "LFS filter"),
            ("assets/sub/.GITATTRIBUTES", "*.png filter=lfs diff=lfs merge=lfs -text\n", "LFS filter"),
            ("assets/sub/.GitAttributes", "*.png FILTER=LFS\n", "LFS filter"),
            ("custom-runtime.lock.json", "{}", "legacy path: custom-runtime.lock.json"),
        ]:
            with self.subTest(name=name):
                path = self.write(name, content)
                self.check(1, reason)
            path.unlink()
        self.write(".studio/work.py", "")
        self.check(1, "legacy path: .studio")

    def test_nested_legacy_entries(self):
        self.write(".git/.agents/.gitattributes", "*.png filter=lfs\n")
        self.write("tests/ok/run.sh", "exit 0")
        self.check(0, "PASS")
        for name in (".agents", ".trellis", ".studio"):
            with self.subTest(name=name):
                path = self.write(f"docs/{name}/leak.md", "")
                self.check(1, f"legacy path: docs/{name}")
            path.unlink()
            path.parent.rmdir()
        self.write("docs/.AGENTS", "")
        self.check(1, "legacy path: docs/.AGENTS")
        (self.root / "docs/.AGENTS").unlink()
        (self.root / "docs/.Trellis").symlink_to("missing")
        self.check(1, "legacy path: docs/.Trellis")

    def test_reject_suite_symlinks_before_execution(self):
        suite = self.write("tests/evil/__init__.py", "").parent
        external = self.root.parent / "outside"
        external.mkdir()
        for name, code in [
            ("run.sh", "touch executed"),
            ("test_escape.py", "from pathlib import Path\nPath('executed').touch()"),
            ("escape.test.mjs", "import {writeFileSync} from 'node:fs'; writeFileSync('executed', '');"),
        ]:
            with self.subTest(name=name):
                target = external / name
                target.write_text(code)
                link = suite / name
                link.symlink_to(target)
                self.check(1, f"symlink: tests/evil/{name}", "--suite", "evil")
                self.assertFalse((self.root / "executed").exists())
            link.unlink()
            (self.root / "executed").unlink(missing_ok=True)
        self.write("tests/evil/run.sh", "touch executed")
        for name in ("tests/linked", "tests/evil/sub/linked", "tests/evil/test_dangling.py"):
            with self.subTest(name=name):
                link = self.root / name
                link.parent.mkdir(parents=True, exist_ok=True)
                link.symlink_to(external if name.endswith("linked") else "missing")
                self.check(1, f"symlink: {name}")
                self.assertFalse((self.root / "executed").exists())
            link.unlink()
            (self.root / "executed").unlink(missing_ok=True)

    def test_node_requires_registration_per_file(self):
        name = "tests/zero_js/empty.test.mjs"
        self.write(name, "")
        self.check(1, f"no Node tests in {name}", "--suite", "zero_js")
        self.write("tests/zero_js/ok.test.mjs", "import {describe, it} from 'node:test'; "
                   "describe('suite', () => it('real', () => {}));")
        self.write(name, "import test from 'node:test'; // test('not registered', () => {});\n"
                   "console.log('tests 1');")
        self.check(1, f"no Node tests in {name}", "--suite", "zero_js")
        self.write(name, f"import test from 'node:test'; test('{name}', () => {{}});")
        self.check(0, "real", "--suite", "zero_js")

    def test_marker_and_required_files(self):
        for content, message in [("{", "invalid"), ('{"schema":"wrong"}', "unexpected schema in")]:
            self.write(MARKER, content)
            self.check(1, f"{message} {MARKER}")
        shutil.copyfile(ROOT / MARKER, self.root / MARKER)
        for name in (MARKER, SKILL, "LICENSE", "FEATURE_MAP.md", "AGENTS.md", "CLAUDE.md"):
            path = self.root / name
            saved = path.rename(path.with_name("saved"))
            path.symlink_to(saved.name)
            self.check(1, f"expected regular file: {name}")
            path.unlink()
            saved.rename(path)

    def test_empty_and_excluded_suites(self):
        for name in ("fixtures", ".hidden", "__pycache__"):
            self.write(f"tests/{name}/run.sh", "exit 1")
        self.write("tests/empty/README.md", "No tests")
        self.check(1, "no runnable suites")
        self.write("tests/ok/run.sh", "exit 0")
        for name in ("missing", "empty", "fixtures", "../tests/ok"):
            self.check(1, f"no runnable suite: {name}", "--suite", name)
        self.write("tests/empty/__init__.py", "")
        self.write("tests/empty/test_empty.py", "")
        self.check(1, "no Python tests", "--suite", "empty")

    def test_discovery_order_and_runner_priority(self):
        self.write("tests/both/__init__.py", "")
        self.write("tests/both/test_ok.py", "import unittest, os\nclass Demo(unittest.TestCase):\n"
                   "    def test_python_ok(self): self.assertFalse(os.path.exists('.git'))\n")
        self.write("tests/both/ok.test.mjs", "import test from 'node:test'; test('node_ok', () => {});")
        self.write("tests/alpha/run.sh", "echo shell_ok")
        self.write("tests/alpha/test_unused.py", "raise AssertionError")
        self.write("tests/alpha/unused.test.mjs", "throw Error()")
        output = self.check(0, "PASS (2 suites)")
        self.assertLess(output.index("shell_ok"), output.index("test_python_ok"))
        self.assertIn("node_ok", output)
        self.assertNotIn("tests/both", self.check(0, "shell_ok", "--suite", "alpha"))

    def test_full_check_runs_performance_first_and_keeps_every_suite(self):
        names = {
            path.parent.name
            for pattern in ("run.sh", "test_*.py", "*.test.mjs")
            for path in (ROOT / "tests").glob(f"*/{pattern}")
            if path.is_file() and not path.parent.name.startswith(".")
            and path.parent.name not in ("fixtures", "__pycache__")
        }
        self.assertTrue({"performance", "delivery", "draft", "host"} <= names)
        for name in sorted(names, reverse=True):
            self.write(f"tests/{name}/run.sh", 'echo "executed $0"\n')

        order = ["performance", *sorted(names - {"performance"})]
        summary = f"mh-check: PASS ({len(names)} suites)"
        expected = []
        for name in order:
            expected.extend([f"mh-check: tests/{name}", f"executed tests/{name}/run.sh"])
        self.assertEqual(self.check(0, summary).splitlines(), [*expected, summary])

    def test_child_failures_propagate(self):
        self.write("tests/bad/__init__.py", "")
        for name, content, command, failure in [
            ("test_bad.py", "import unittest\nclass Demo(unittest.TestCase):\n"
             "    def test_bad(self): self.fail('python_failure')", "python3", "python_failure"),
            ("bad.test.mjs", "import test from 'node:test'; test('bad', () => {throw Error('node_failure')});",
             "node", "node_failure"),
            ("run.sh", "echo sh_failure; exit 7", "sh", "sh_failure"),
        ]:
            with self.subTest(name=name):
                path = self.write(f"tests/bad/{name}", content)
                output = self.check(1, f"{command} failed in tests/bad")
                self.assertIn(failure, output)
                path.unlink()
