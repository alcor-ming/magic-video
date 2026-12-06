import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch


REPO_ROOT = Path(__file__).resolve().parents[1]
STUB_MARKER = "__PUPPETEER_STUB_CAPTURED__"

SCRIPT_SPECS = (
    {
        "name": ".studio/cover.mjs",
        "path": REPO_ROOT / ".studio/cover.mjs",
        "loader": "hyperframes_cli",
        "base_args": [],
    },
    {
        "name": ".studio/design_preview.mjs",
        "path": REPO_ROOT / ".studio/design_preview.mjs",
        "loader": "hyperframes_cli",
        "base_args": [],
    },
    {
        "name": ".studio/text_inventory.mjs",
        "path": REPO_ROOT / ".studio/text_inventory.mjs",
        "loader": "hyperframes_cli",
        "base_args": [],
    },
    {
        "name": ".studio/visual_probe.mjs",
        "path": REPO_ROOT / ".studio/visual_probe.mjs",
        "loader": "input_cli",
        "base_args": [
            "--disable-dev-shm-usage",
            "--disable-background-networking",
            "--disable-component-update",
            "--no-first-run",
        ],
    },
    {
        "name": ".studio/designs/stage-full/tools/sample-frames.mjs",
        "path": REPO_ROOT / ".studio/designs/stage-full/tools/sample-frames.mjs",
        "loader": "puppeteer_flag",
        "base_args": [
            "--disable-dev-shm-usage",
            "--allow-file-access-from-files",
            "--hide-scrollbars",
            "--no-first-run",
        ],
    },
)

PLATFORMS = ("darwin", "linux")
ENV_STATES = (
    ("unset", None),
    ("empty", ""),
    ("zero", "0"),
    ("true", "true"),
    ("one", "1"),
)


def find_node() -> str:
    for candidate in (
        REPO_ROOT / ".studio/.runtime/node/node",
        REPO_ROOT / ".studio/.runtime/node/node.exe",
        REPO_ROOT / "runtime/node/node",
        REPO_ROOT / "runtime/node/node.exe",
    ):
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    node = shutil.which("node")
    if node:
        return node
    raise FileNotFoundError("node executable not found in repo runtime or PATH")


def load_windows_runtime():
    module_path = REPO_ROOT / ".studio/windows_runtime.py"
    spec = importlib.util.spec_from_file_location("windows_runtime", module_path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def create_stub_fixtures(base: Path) -> dict[str, Path]:
    preload = base / "preload.mjs"
    preload.write_text(
        "\n".join([
            "const targetPlatform = process.env.TEST_TARGET_PLATFORM;",
            "if (!targetPlatform) throw new Error('TEST_TARGET_PLATFORM is required');",
            "Object.defineProperty(process, 'platform', { value: targetPlatform, configurable: true });",
            "if (process.platform !== targetPlatform) {",
            "  throw new Error(`platform override failed: expected ${targetPlatform}, got ${process.platform}`);",
            "}",
        ]) + "\n",
        encoding="utf-8",
    )

    cli_dir = base / "cli"
    cli_dir.mkdir(parents=True)
    cli_entry = cli_dir / "hyperframes.mjs"
    cli_entry.write_text("", encoding="utf-8")

    puppeteer_dir = cli_dir / "node_modules/puppeteer-core"
    puppeteer_dir.mkdir(parents=True)
    (puppeteer_dir / "package.json").write_text(
        json.dumps({"name": "puppeteer-core", "version": "0.0.0", "main": "index.cjs"}),
        encoding="utf-8",
    )
    (puppeteer_dir / "index.cjs").write_text(
        "\n".join([
            "const fs = require('node:fs');",
            f"const marker = {STUB_MARKER!r};",
            "module.exports = {",
            "  async launch(options) {",
            "    const expected = process.env.TEST_TARGET_PLATFORM;",
            "    if (process.platform !== expected) {",
            "      throw new Error(`platform mismatch in CJS stub: ${process.platform} !== ${expected}`);",
            "    }",
            "    fs.writeFileSync(",
            "      process.env.STUB_CAPTURE_FILE,",
            "      JSON.stringify({ platform: process.platform, args: options.args })",
            "    );",
            "    throw new Error(marker);",
            "  },",
            "};",
        ]) + "\n",
        encoding="utf-8",
    )

    esm_dir = puppeteer_dir / "lib/esm/puppeteer"
    esm_dir.mkdir(parents=True)
    (esm_dir / "package.json").write_text(json.dumps({"type": "module"}), encoding="utf-8")
    (esm_dir / "puppeteer-core.js").write_text(
        "\n".join([
            "import fs from 'node:fs';",
            f"const marker = {STUB_MARKER!r};",
            "export default {",
            "  async launch(options) {",
            "    const expected = process.env.TEST_TARGET_PLATFORM;",
            "    if (process.platform !== expected) {",
            "      throw new Error(`platform mismatch in ESM stub: ${process.platform} !== ${expected}`);",
            "    }",
            "    fs.writeFileSync(",
            "      process.env.STUB_CAPTURE_FILE,",
            "      JSON.stringify({ platform: process.platform, args: options.args })",
            "    );",
            "    throw new Error(marker);",
            "  },",
            "};",
        ]) + "\n",
        encoding="utf-8",
    )

    cover_dir = base / "cover-project"
    cover_dir.mkdir()
    design_dir = base / "design-dir"
    design_dir.mkdir()
    design_out = base / "design-out"

    text_project = base / "text-project"
    text_project.mkdir()
    text_input = base / "text-input.json"
    text_input.write_text(
        json.dumps({"project": str(text_project), "scenes": []}),
        encoding="utf-8",
    )

    fake_browser = base / "fake-chrome"
    fake_browser.write_text("", encoding="utf-8")

    sample_dir = base / "sample-project"
    sample_dir.mkdir()
    (sample_dir / "index.html").write_text("<html></html>", encoding="utf-8")
    sample_out = base / "sample-out"

    return {
        "preload": preload,
        "cli_entry": cli_entry,
        "puppeteer_dir": puppeteer_dir,
        "cover_dir": cover_dir,
        "design_dir": design_dir,
        "design_out": design_out,
        "text_input": text_input,
        "fake_browser": fake_browser,
        "sample_dir": sample_dir,
        "sample_out": sample_out,
    }


class BrowserNoSandboxTest(unittest.TestCase):
    def test_browser_no_sandbox_matrix(self):
        node = find_node()
        cases_run = 0
        with tempfile.TemporaryDirectory() as temporary:
            base = Path(temporary).resolve()
            fixtures = create_stub_fixtures(base)
            capture_index = 0

            for spec in SCRIPT_SPECS:
                script_path = spec["path"]
                self.assertTrue(script_path.is_file(), f"missing script: {script_path}")
                for platform in PLATFORMS:
                    for env_label, env_value in ENV_STATES:
                        cases_run += 1
                        capture_index += 1
                        capture_file = base / f"capture-{capture_index}.json"
                        with self.subTest(
                            script=spec["name"],
                            platform=platform,
                            env_state=env_label,
                        ):
                            env = os.environ.copy()
                            env.pop("HYPERFRAMES_BROWSER_NO_SANDBOX", None)
                            if env_value is not None:
                                env["HYPERFRAMES_BROWSER_NO_SANDBOX"] = env_value
                            env["TEST_TARGET_PLATFORM"] = platform
                            env["STUB_CAPTURE_FILE"] = str(capture_file)

                            cmd = [
                                node,
                                "--import",
                                fixtures["preload"].as_uri(),
                                str(script_path),
                            ]
                            stdin_text = None
                            if spec["name"] == ".studio/cover.mjs":
                                env["HYPERFRAMES_CLI"] = str(fixtures["cli_entry"])
                                cmd.extend([str(fixtures["cover_dir"]), "1280", "720"])
                            elif spec["name"] == ".studio/design_preview.mjs":
                                env["HYPERFRAMES_CLI"] = str(fixtures["cli_entry"])
                                cmd.extend([str(fixtures["design_dir"]), str(fixtures["design_out"])])
                            elif spec["name"] == ".studio/text_inventory.mjs":
                                env["HYPERFRAMES_CLI"] = str(fixtures["cli_entry"])
                                cmd.append(str(fixtures["text_input"]))
                            elif spec["name"] == ".studio/visual_probe.mjs":
                                stdin_text = json.dumps({
                                    "url": "http://127.0.0.1:4321/",
                                    "cli": str(fixtures["cli_entry"]),
                                    "browser": str(fixtures["fake_browser"]),
                                })
                            elif spec["name"] == ".studio/designs/stage-full/tools/sample-frames.mjs":
                                cmd.extend([
                                    str(fixtures["sample_dir"]),
                                    str(fixtures["sample_out"]),
                                    "--times",
                                    "0",
                                    "--browser",
                                    str(fixtures["fake_browser"]),
                                    "--puppeteer",
                                    str(fixtures["puppeteer_dir"]),
                                ])
                            else:
                                self.fail(f"unhandled script spec: {spec['name']}")

                            completed = subprocess.run(
                                cmd,
                                input=stdin_text,
                                text=True,
                                capture_output=True,
                                env=env,
                                check=False,
                            )
                            self.assertEqual(
                                completed.returncode,
                                1,
                                f"unexpected exit code for {spec['name']} ({platform}, {env_label}): "
                                f"stdout={completed.stdout!r}, stderr={completed.stderr!r}",
                            )
                            self.assertIn(
                                STUB_MARKER,
                                completed.stdout + "\n" + completed.stderr,
                                f"stub launch marker missing for {spec['name']} ({platform}, {env_label})",
                            )
                            self.assertTrue(
                                capture_file.is_file(),
                                f"capture file not written for {spec['name']} ({platform}, {env_label})",
                            )
                            captured = json.loads(capture_file.read_text(encoding="utf-8"))
                            self.assertEqual(captured["platform"], platform)

                            expect_no_sandbox = platform == "linux" or env_value == "1"
                            expected_args = list(spec["base_args"])
                            if expect_no_sandbox:
                                expected_args.append("--no-sandbox")
                            self.assertEqual(captured["args"], expected_args)
                            if expect_no_sandbox:
                                self.assertIn("--no-sandbox", captured["args"])
                            else:
                                self.assertNotIn("--no-sandbox", captured["args"])

            self.assertEqual(cases_run, 50)

    def test_windows_runtime_environment_preserves_browser_no_sandbox(self):
        runtime = load_windows_runtime()
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            (root / ".studio/.runtime").mkdir(parents=True)
            (root / ".release.json").write_text(
                json.dumps({"release": "local-test", "channel": "local", "target": "darwin-arm64"}),
                encoding="utf-8",
            )
            (root / "windows-runtime.lock.json").write_text("{}", encoding="utf-8")
            (root / "works/active").mkdir(parents=True)
            (root / "asset-library/store").mkdir(parents=True)
            (root / "asset-library/sources").mkdir(parents=True)
            config = {
                "work_root": str(root),
                "asset_root": str(root / "asset-library/store"),
                "asset_source_roots": [str(root / "asset-library/sources")],
            }
            (root / ".studio/.runtime/local.json").write_text(json.dumps(config), encoding="utf-8")

            with patch.dict(os.environ, {"HYPERFRAMES_BROWSER_NO_SANDBOX": "1"}, clear=True):
                env_with_flag = runtime.environment(root)
            self.assertEqual(env_with_flag.get("HYPERFRAMES_BROWSER_NO_SANDBOX"), "1")

            with patch.dict(os.environ, {}, clear=True):
                env_without_flag = runtime.environment(root)
            self.assertNotIn("HYPERFRAMES_BROWSER_NO_SANDBOX", env_without_flag)


if __name__ == "__main__":
    unittest.main()
