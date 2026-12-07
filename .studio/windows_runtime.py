"""Run a physical Windows root with one resolved configuration per command."""
from __future__ import annotations

from contextlib import contextmanager, nullcontext
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile

# Embedded CPython does not add the launcher's directory to sys.path.
sys.path.insert(0, str(Path(__file__).resolve().parent))


def read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8-sig"))


_BOUND_ID = re.compile(r"(?!-)[\w-]{1,128}")
_CARD_OR_ACCOUNT_ID = re.compile(r"[a-z0-9][a-z0-9._-]*")


def _readonly_options(tokens, *, flags, values, required=()):
    seen = set()
    remaining = iter(tokens)
    for token in remaining:
        if token in seen:
            return False
        seen.add(token)
        if token in flags:
            continue
        if token not in values:
            return False
        value = next(remaining, None)
        if value is None or value.startswith('-'):
            return False
        if token in {'--design', '--account'} and not _CARD_OR_ACCOUNT_ID.fullmatch(value):
            return False
    return all(token in seen for token in required)


def readonly_argv(argv: list[str]) -> bool:
    """Match raw arguments, without argparse aliases or abbreviations."""
    argv = tuple(argv)
    if len(argv) >= 4 and argv[0] == '--work' and argv[2] == '--variant':
        if not all(_BOUND_ID.fullmatch(value) for value in (argv[1], argv[3])):
            return False
        bound = argv[4:]
        if len(bound) == 4 and bound[:2] == ('workflow', 'stage') and bound[-1] == '--json':
            from workflow_config import STAGES
            return bound[2] in STAGES
        return bound in {('status', '--json'), ('workflow', 'show', '--json'), ('script', 'text'),
                         ('plan', 'check', '--json'), ('component', 'verify', '--json')}
    if (len(argv) == 6 and argv[0] == '--work' and argv[2:4] == ('workflow', 'stage')
            and argv[5] == '--json'):
        if not _BOUND_ID.fullmatch(argv[1]):
            return False
        from workflow_config import WORK_STAGES
        return argv[4] in WORK_STAGES
    if argv in {('doctor',), ('root', 'show', '--json'), ('status', '--json'), ('list', '--json'),
                ('current', '--json'), ('design', 'root', '--json'), ('design', 'list', '--json'),
                ('design', 'validate', '--json')}:
        return True
    if not argv or argv[-1] != '--json':
        return False
    if argv[:2] == ('design', 'validate') and len(argv) == 4:
        return bool(_CARD_OR_ACCOUNT_ID.fullmatch(argv[2]))
    if argv[:2] == ('component', 'list'):
        return _readonly_options(argv[2:-1], flags={'--audit', '--include-references'}, required={'--audit'},
                                 values={'--query', '--kind', '--ratio', '--tag', '--broll-role',
                                         '--recommendation', '--asset-layer', '--design'})
    if argv[:2] == ('component', 'trace'):
        return _readonly_options(argv[2:-1], flags=(), values={'--design', '--account'})
    return False


def paths_overlap(left: Path, right: Path) -> bool:
    left_parts = tuple(part.casefold() for part in left.resolve().parts)
    right_parts = tuple(part.casefold() for part in right.resolve().parts)
    return left_parts[:len(right_parts)] == right_parts or right_parts[:len(left_parts)] == left_parts


def validate_review_path(root: Path) -> None:
    for path in (root, *root.parents):
        try:
            info = path.lstat()
        except FileNotFoundError:
            continue
        if path.is_symlink() or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError(f"Review cannot use linked paths: {path}")


def validate_review_tree(root: Path) -> None:
    validate_review_path(root)
    if not root.is_dir():
        raise ValueError(f"Review requires an existing directory: {root}")
    for directory, folders, files in os.walk(root, followlinks=False):
        for name in folders + files:
            path = Path(directory) / name
            info = path.lstat()
            if (path.is_symlink() or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                    or stat.S_ISREG(info.st_mode) and info.st_nlink > 1):
                raise ValueError(f"Review requires real copies, not links: {path}")


def runtime_paths(root: Path) -> dict[str, Path]:
    npm = root / "runtime" / "npm" / "node_modules"
    manifest = root / ".release.json"
    target = read_json(manifest).get("target", "windows-x64") if manifest.is_file() else (
        "darwin-arm64" if sys.platform == "darwin" else "windows-x64")
    suffix = "" if target == "darwin-arm64" else ".exe"
    return {
        "HYPERFRAMES_NODE": root / ("runtime/node/node" + suffix),
        "HYPERFRAMES_CLI": npm / "hyperframes/bin/hyperframes.mjs",
        "HYPERFRAMES_DIST": npm / "hyperframes/dist",
        "HYPERFRAMES_BROWSER_PATH": root / ("runtime/chromium/chrome-headless-shell" + suffix),
        "HYPERFRAMES_FFMPEG_PATH": root / ("runtime/ffmpeg/bin/ffmpeg" + suffix),
        "HYPERFRAMES_FFPROBE_PATH": root / ("runtime/ffmpeg/bin/ffprobe" + suffix),
        "GSAP_FILE": npm / "gsap/dist/gsap.min.js",
        "THREE_FILE": npm / "three/build/three.min.js",
    }



def _open_existing_lock(path: Path):
    try:
        listed = path.lstat()
    except FileNotFoundError as error:
        raise ValueError('tool.lock missing; this root was not installed by release deploy') from error
    if not stat.S_ISREG(listed.st_mode) or listed.st_nlink != 1:
        raise ValueError(f'Expected a regular, unlinked tool.lock: {path}')
    if os.name == 'nt':
        handle = path.open('rb')
    else:
        def readonly_open(name, flags):
            return os.open(name, flags | os.O_NONBLOCK | os.O_NOFOLLOW)
        handle = open(path, 'rb', opener=readonly_open)
    try:
        opened = os.fstat(handle.fileno())
        if (not stat.S_ISREG(opened.st_mode) or opened.st_nlink != 1
                or (opened.st_dev, opened.st_ino) != (listed.st_dev, listed.st_ino)):
            raise ValueError(f'tool.lock changed while opening it: {path}')
    except BaseException:
        handle.close()
        raise
    return handle


@contextmanager
def file_lock(path: Path, *, shared: bool = False, create: bool = True):
    """Native shared reads / exclusive writes; closing the handle releases the lock."""
    validate_review_path(path)
    if create:
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.exists() and path.stat().st_nlink != 1:
            raise ValueError('Lock file cannot be hardlinked')
    with (path.open('a+b') if create else _open_existing_lock(path)) as handle:
        if os.name == 'nt':
            import ctypes
            from ctypes import wintypes
            import msvcrt
            class OVERLAPPED(ctypes.Structure):
                _fields_ = [('Internal', ctypes.c_size_t), ('InternalHigh', ctypes.c_size_t),
                            ('Offset', wintypes.DWORD), ('OffsetHigh', wintypes.DWORD), ('hEvent', wintypes.HANDLE)]
            kernel = ctypes.WinDLL('kernel32', use_last_error=True)
            lock = kernel.LockFileEx
            unlock = kernel.UnlockFileEx
            lock.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.DWORD, wintypes.DWORD,
                             wintypes.DWORD, ctypes.POINTER(OVERLAPPED)]
            unlock.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.DWORD,
                               wintypes.DWORD, ctypes.POINTER(OVERLAPPED)]
            lock.restype = unlock.restype = wintypes.BOOL
            overlapped = OVERLAPPED()
            native = msvcrt.get_osfhandle(handle.fileno())
            if not lock(native, 1 | (0 if shared else 2), 0, 1, 0, ctypes.byref(overlapped)):
                raise ValueError('Object is busy: ' + str(path)) from ctypes.WinError(ctypes.get_last_error())
        else:
            import fcntl
            try:
                fcntl.flock(handle, (fcntl.LOCK_SH if shared else fcntl.LOCK_EX) | fcntl.LOCK_NB)
            except OSError as error:
                raise ValueError('Object is busy: ' + str(path)) from error
        try:
            yield
        finally:
            if os.name == 'nt':
                if not unlock(native, 0, 1, 0, ctypes.byref(overlapped)):
                    raise ctypes.WinError(ctypes.get_last_error())
            else:
                fcntl.flock(handle, fcntl.LOCK_UN)


@contextmanager
def command_lock(root: Path, *, shared: bool = False, create: bool = True):
    with file_lock(root / '.studio/.runtime/tool.lock', shared=shared, create=create):
        yield


def resolved_config(root: Path) -> dict:
    root = root.resolve()
    config_path = root / ".studio/.runtime/local.json"
    validate_review_path(config_path)
    config = read_json(config_path)
    export_mode = config.get("export_mode", "copy")
    if export_mode not in ("copy", "index"):
        raise ValueError("export_mode must be copy or index")
    config["export_mode"] = export_mode
    for key in ("work_root", "asset_root"):
        value = config.get(key, str(Path(config["work_root"]) / "asset-library/store") if key == "asset_root" else None)
        if not isinstance(value, str) or not Path(value).is_absolute():
            raise ValueError(f"Root configuration requires absolute {key}")
        config[key] = str(Path(value).resolve())
    design_root = config.get("design_root", str(Path(config["work_root"]) / "asset-library/designs"))
    if not isinstance(design_root, str) or not Path(design_root).is_absolute():
        raise ValueError("Root configuration requires absolute design_root")
    directory = Path(design_root)
    validate_review_path(directory)
    directory = directory.resolve()
    work_root = Path(config["work_root"])
    if (any(paths_overlap(directory, root / name) for name in (".studio", "runtime", ".agents"))
            or paths_overlap(directory, work_root) and not directory.is_relative_to(work_root / "asset-library")
            or paths_overlap(directory, Path(config["asset_root"]))):
        raise ValueError("design_root must be outside tool, Work and legacy AssetStore directories")
    config["design_root"] = str(directory)
    if not (work_root / "works").is_dir():
        raise ValueError("WorkStore missing works")
    # Retain explicit legacy settings without consulting a retired AssetStore.
    sources = config.get("asset_source_roots", [])
    if not isinstance(sources, list) or not all(isinstance(p, str) and Path(p).is_absolute() for p in sources):
        raise ValueError("Asset source roots must be an array of absolute directories")
    config["asset_source_roots"] = [str(Path(p).resolve()) for p in sources]
    if type(config.get("review", False)) is not bool:
        raise ValueError("review must be a boolean")
    manifest = read_json(root / ".release.json")
    if manifest.get("channel") == "candidate" and config.get("review") is not True:
        raise ValueError("Candidate root requires isolated Review configuration")
    if config.get("review"):
        asset_review = Path(config.get("asset_review_root", ""))
        protected = config.get("review_protected_roots")
        if (not asset_review.is_absolute() or not isinstance(protected, list) or not protected
                or not all(isinstance(p, str) and Path(p).is_absolute() for p in protected)):
            raise ValueError("Review requires explicit isolated assets and protected production roots")
        allowed = [Path(config["work_root"]), Path(config["asset_root"]), Path(config["design_root"]), asset_review,
                   *[Path(p) for p in config["asset_source_roots"]]]
        for path in [root, *allowed]:
            validate_review_path(path)
            if not path.resolve().is_relative_to(root) or any(paths_overlap(path, Path(p)) for p in protected):
                raise ValueError(f"Review path escapes the independent root or overlaps production: {path}")
        if Path(config["asset_root"]) != (asset_review / "store").resolve():
            raise ValueError("Review AssetStore must be asset_review_root/store")
        if any(not Path(p).is_relative_to(asset_review / "sources") for p in config["asset_source_roots"]):
            raise ValueError("Review sources must be isolated source copies")
    if "acceptance_protected_roots" in config:
        validate_acceptance_root(root, config, manifest)
    return config


def validate_acceptance_root(root: Path, config: dict, manifest: dict) -> None:
    """Normal local delivery is allowed only after proving physical isolation."""
    protected = config.get("acceptance_protected_roots")
    if (manifest.get("channel") != "local" or config.get("review")
            or not isinstance(protected, list) or not protected
            or any(not isinstance(p, str) or not Path(p).is_absolute() for p in protected)):
        raise ValueError("Acceptance requires a local package and explicit protected roots")
    if any(os.environ.get(key) for key in ("HYPERFRAMES_AI_SESSION", "SESSION_DIR")):
        raise ValueError("Acceptance refuses inherited session configuration")
    paths = [root, Path(config["work_root"]), Path(config["asset_root"]), Path(config["design_root"]),
             *[Path(p) for p in config["asset_source_roots"]],
             Path(config.get("export_root", root / "exports")), root / ".studio/.runtime/cache"]
    for path in paths:
        validate_review_path(path)
        if (not path.is_absolute() or not path.resolve().is_relative_to(root.resolve())
                or any(paths_overlap(path, Path(p)) for p in protected)):
            raise ValueError(f"Acceptance path escapes isolated root or overlaps a protected root: {path}")
    validate_review_tree(root)


def readonly_protected_roots(root: Path, config: dict) -> list[Path]:
    return [root, *(Path(config[key]) for key in ('work_root', 'asset_root', 'design_root')),
            *(Path(path) for key in ('review_protected_roots', 'acceptance_protected_roots')
              for path in config.get(key, []))]


@contextmanager
def readonly_tempdir(protected):
    # A candidate may be an ancestor of a protected root.
    protected_parts = [tuple(part.casefold() for part in Path(path).resolve().parts) for path in protected]

    def outside(path):
        parts = tuple(part.casefold() for part in path.parts)
        return all(parts[:len(root)] != root for root in protected_parts)

    default = Path('/tmp') if os.name != 'nt' else (
        Path(os.environ['LOCALAPPDATA']) / 'Temp' if os.environ.get('LOCALAPPDATA') else None)
    candidates = [os.environ.get(key) for key in ('TMPDIR', 'TEMP', 'TMP')] + [default]
    for value in candidates:
        if not value or not Path(value).is_absolute():
            continue
        try:
            candidate = Path(value).resolve(strict=True)
            if not candidate.is_dir() or not outside(candidate):
                continue
            directory = Path(tempfile.mkdtemp(prefix='work-ro-', dir=candidate))
        except (OSError, RuntimeError):
            continue
        try:
            if not outside(directory.resolve(strict=True)):
                continue
            yield directory
            return
        finally:
            shutil.rmtree(directory)
    raise ValueError('No writable temporary directory outside protected roots')


def environment(root: Path, config: dict | None = None, *, readonly_temp: Path | None = None) -> dict[str, str]:
    root = root.resolve()
    config = resolved_config(root) if config is None else config
    config_path = root / ".studio/.runtime/local.json"
    manifest = read_json(root / ".release.json")
    cache = readonly_temp if readonly_temp is not None else root / ".studio/.runtime/cache"
    if readonly_temp is None:
        validate_review_path(cache)
        cache.mkdir(parents=True, exist_ok=True)
    env = {key: value for key, value in os.environ.items() if not key.upper().startswith("HYPERFRAMES_AI_")}
    env.update({key: str(value) for key, value in runtime_paths(root).items()})
    env.update({
        "HYPERFRAMES_AI_HOME": str(root / ".studio/.runtime"),
        "HYPERFRAMES_AI_ROOT": str(root),
        "HYPERFRAMES_AI_CONFIG": str(config_path),
        "HYPERFRAMES_AI_ASSET_CONFIG": str(config_path),
        "HYPERFRAMES_AI_DEFAULT_CONFIG": str(config_path),
        "HYPERFRAMES_AI_RESOLVED_CONFIG": json.dumps(config),
        "HYPERFRAMES_AI_REVIEW": "1" if config.get("review") else "0",
        "HYPERFRAMES_AI_VERSION": manifest["release"],
        "PYTHONDONTWRITEBYTECODE": "1", "PYTHONUTF8": "1",
        "TMP": str(cache), "TEMP": str(cache),
        "HYPERFRAMES_EXTRACT_CACHE_DIR": str(cache / "frames"),
        "PUPPETEER_CACHE_DIR": str(cache / "browser"),
        "HYPERFRAMES_NO_TELEMETRY": "1", "DO_NOT_TRACK": "1",
    })
    env["PATH"] = os.pathsep.join([str(root / "runtime/node"), str(root / "runtime/ffmpeg/bin"), env.get("PATH", "")])
    # Every Node child uses this physical root, not a caller's preload from another installation.
    if manifest.get("target") == "darwin-arm64":
        env.pop("NODE_OPTIONS", None)
        env.pop("PYTHONHOME", None)
        env.pop("PYTHONPATH", None)
        env["PYTHONNOUSERSITE"] = "1"
        env["HYPERFRAMES_DEPENDENCY_MODULE_ROOT"] = str(root / "runtime/npm")
        # Interactive Studio needs a GUI browser; its existing macOS lookup selects Chrome.
        env.pop("HYPERFRAMES_STUDIO_BROWSER_PATH", None)
        env["TMPDIR"] = str(cache)
    else:
        env["NODE_OPTIONS"] = "--require " + json.dumps(str(root / ".studio/windows_node.cjs"), ensure_ascii=False)
    if readonly_temp is not None:
        env.update({key: str(cache) for key in ("TMPDIR", "HYPERFRAMES_EXTRACT_CACHE_DIR", "PUPPETEER_CACHE_DIR")})
    env["FFMPEG_PATH"] = env["HYPERFRAMES_FFMPEG_PATH"]
    env["FFPROBE_PATH"] = env["HYPERFRAMES_FFPROBE_PATH"]
    for key in ("work_root", "asset_root"):
        env[f"HYPERFRAMES_AI_{key.upper()}"] = config[key]
    if config.get("review"):
        env["HYPERFRAMES_AI_REVIEW_ROOT"] = config["work_root"]
        env["HYPERFRAMES_AI_ASSET_REVIEW_ROOT"] = config["asset_review_root"]
        env["HYPERFRAMES_AI_REVIEW_PROTECTED_ROOTS"] = json.dumps(config["review_protected_roots"])
    return env


def doctor(root: Path, env: dict[str, str]) -> dict:
    from root_deploy import runtime_lock_path
    lock_path = runtime_lock_path(root, target=read_json(root / ".release.json").get("target", "windows-x64"))
    lock = read_json(lock_path)
    backend = "darwin-native" if lock.get("target") == "darwin-arm64" else "windows-native"
    config = json.loads(env["HYPERFRAMES_AI_RESOLVED_CONFIG"])
    result = {"release": read_json(root / ".release.json")["release"], "backend": backend,
              "invocation": "wsl-forwarded" if env.get("HYPERFRAMES_INVOCATION") == "wsl-forwarded" else backend,
              "review": env["HYPERFRAMES_AI_REVIEW"] == "1", "runtime": str(root),
              "rules_root": str(root / "AGENTS.md"),
              "skills_root": str(root / ".agents/skills"), "runtime_lock": str(lock_path),
              "release_manifest_sha256": hashlib.sha256((root / ".release.json").read_bytes()).hexdigest(),
              "config": env["HYPERFRAMES_AI_CONFIG"], "asset_config": env["HYPERFRAMES_AI_ASSET_CONFIG"],
              "work_root": config.get("work_root", "not-configured"),
              "asset_root": config.get("asset_root", "not-configured"),
              "design_root": config.get("design_root", "not-configured"),
              "asset_source_roots": config.get("asset_source_roots", []),
              "asset_review_root": config.get("asset_review_root"), "cache_root": env["TEMP"], "checks": {}}
    commands = {"node": [env["HYPERFRAMES_NODE"], "--version"],
                "hyperframes": [env["HYPERFRAMES_NODE"], env["HYPERFRAMES_CLI"], "--version"],
                "chromium": [env["HYPERFRAMES_BROWSER_PATH"], "--version"],
                "ffmpeg": [env["FFMPEG_PATH"], "-version"], "ffprobe": [env["FFPROBE_PATH"], "-version"]}
    for key, path in runtime_paths(root).items():
        result["checks"][key] = "available" if path.exists() else "not-installed"
    for relative in lock.get("required_files", []):
        result["checks"][relative] = "available" if (root / relative).is_file() else "not-installed"
    npm = root / "runtime/npm/node_modules"
    commands["native-modules"] = [env["HYPERFRAMES_NODE"], "-e",
        "const {createRequire}=require('node:module');const r=createRequire(process.argv[1]);"
        "for(const p of ['sharp','esbuild','onnxruntime-node'])r(p);console.log('available');",
        str(npm / "hyperframes/package.json")]
    commands["encoders"] = [env["FFMPEG_PATH"], "-hide_banner", "-encoders"]
    for name, command in commands.items():
        try:
            completed = subprocess.run(command, env=env, capture_output=True, text=True, timeout=30)
            result["checks"][name] = {"status": "available" if completed.returncode == 0 else "failed",
                                      "output": (completed.stdout or completed.stderr).splitlines()[:2]}
            expected = lock.get("versions", {}).get(name)
            if expected and expected not in completed.stdout + completed.stderr:
                result["checks"][name]["status"] = "version-mismatch"
            if name == "encoders":
                found = [codec for codec in ("libx264", "aac") if codec in completed.stdout]
                result["checks"][name] = {"status": "available" if len(found) == 2 and completed.returncode == 0 else "failed", "output": found}
        except (OSError, subprocess.TimeoutExpired) as error:
            result["checks"][name] = {"status": "unavailable", "error": str(error)}
    result["gpu"] = "pending-native-render-verification"
    result["fonts"] = "system-fonts; validate actual Work line breaks and glyph coverage"
    inherited = os.environ.copy()
    try:
        # In-process audits must use the same resolved context as Work subprocesses.
        os.environ.clear()
        os.environ.update(env)
        if config.get("asset_root"):
            from asset_store import ComponentError, discover_components
            try:
                audit = discover_components(root, audit=True, config=config)["audit"]
                result["asset_audit"] = {key: audit[key] for key in ("warning_count", "error_count")}
            except (ComponentError, OSError, ValueError) as error:
                result["asset_audit"] = {"status": "unavailable", "error": str(error)}
        else:
            result["asset_audit"] = {"status": "not-configured"}
        try:
            import designs
            result["design_root_vcs"] = designs.root_report(root, config=config)
        except Exception as error:  # doctor must keep reporting the rest
            result["design_root_vcs"] = {"status": "unavailable", "error": str(error)}
    finally:
        os.environ.clear()
        os.environ.update(inherited)
    return result



def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    root = Path(__file__).resolve().parent.parent
    readonly = readonly_argv(argv)
    with command_lock(root, shared=True, create=not readonly):
        if (root / ".studio/.runtime/deploy-pending.json").exists():
            raise ValueError("An update is incomplete; recover it with the verified package installer before running tools")
        config = resolved_config(root)
        temp = readonly_tempdir(readonly_protected_roots(root, config)) if readonly else nullcontext()
        with temp as directory:
            env = environment(root, config, readonly_temp=directory)
            if argv == ["doctor"]:
                result = doctor(root, env)
                print(json.dumps(result, indent=2))
                return int(any(value == "not-installed" or isinstance(value, dict) and value["status"] != "available"
                               for value in result["checks"].values()))
            return subprocess.call([sys.executable, *(["-I"] if read_json(root / ".release.json").get("target") == "darwin-arm64" else []),
                                    "-B", str(root / ".studio/work.py"), *(argv or ["--help"])], env=env)


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (ValueError, OSError, KeyError) as error:
        print(f"work: {error}", file=sys.stderr)
        raise SystemExit(1)
