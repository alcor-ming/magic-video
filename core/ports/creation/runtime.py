import os
import platform
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

from contracts.generation.canonical import ContractError, require, strict_json
from contracts.work.model import encode, handle
from core.store.catalog.files import regular
from core.store.works.files import directory, exact_name

ROOT = Path(__file__).resolve().parents[3]


def node():
    executable = shutil.which("node")
    require(executable, "missing-runtime", "node")
    return executable


def _executable(candidate):
    if not candidate:
        return None
    try:
        path = Path(candidate).absolute()
        if path.is_file() and os.access(path, os.X_OK):
            return str(path)
    except OSError:
        pass
    return None


def _media_executable(name):
    windows = sys.platform == "win32"
    exe = name + ".exe" if windows else name
    configured = os.environ.get("MAGIC_VIDEO_" + name.upper())
    executable = _executable(configured)
    if executable:
        return executable
    encoder = os.environ.get("MAGIC_VIDEO_FFMPEG")
    if name == "ffprobe" and not configured and encoder:
        for sibling in (exe, "ffprobe" if windows else "ffprobe.exe"):
            executable = _executable(Path(encoder).parent / sibling)
            if executable:
                return executable
    machine = platform.machine().lower()
    target = {"darwin": {"arm64": "mac-arm64"}, "win32": {"amd64": "win64", "x86_64": "win64"}}
    folder = target.get(sys.platform, {}).get(machine)
    if folder:
        try:
            executable = _executable(Path.home() / ".t3/tools/ffmpeg" / folder / "bin" / exe)
        except RuntimeError:
            executable = None
        if executable:
            return executable
    return _executable(shutil.which(name))


def ffmpeg():
    executable = _media_executable("ffmpeg")
    require(executable, "missing-runtime", "ffmpeg")
    return executable


def ffprobe():
    executable = _media_executable("ffprobe")
    require(executable, "missing-runtime", "ffprobe")
    return executable


def media_tools():
    encoder, probe = _media_executable("ffmpeg"), _media_executable("ffprobe")
    return dict(ffmpeg=encoder, ffprobe=probe, available=bool(encoder and probe))


def offline(**request):
    proc = subprocess.run([node(), Path(__file__).with_name("offline.mjs")], input=encode(request),
                          capture_output=True, timeout=120)
    require(proc.returncode == 0, "runtime-error", proc.stderr.decode(errors="replace").strip())
    return strict_json(proc.stdout)


def preview_dev(args):
    require(args.dev_root and not args.generation, "dev-isolation")
    dev_root = directory(args.dev_root)
    require(dev_root == ROOT, "dev-root-mismatch")
    root = directory(args.root)
    require(root.parent == Path(tempfile.gettempdir()).resolve() and
            re.fullmatch(r"magic-synthetic-[a-zA-Z0-9_-]+", root.name), "draft-error", "dev isolation")
    work, variant = handle(args.work), handle(args.variant)
    folder = directory(root / work / variant)
    for name in ("synthetic.json", "show.yaml", "alignment.yaml"):
        path = folder / name
        exact_name(path)
        regular(path.lstat(), False)
    command = [node(), ROOT / "web/dev/preview.mjs", str(dev_root), str(root), work, variant,
               sys.executable, *map(str, args.frames)]
    if args.watch:
        return subprocess.call(command + ["--watch"], cwd=ROOT)
    proc = subprocess.run(command, cwd=ROOT, capture_output=True, timeout=90)
    if proc.returncode:
        raise ContractError("draft-error", proc.stderr.decode(errors="replace").strip())
    return strict_json(proc.stdout)
