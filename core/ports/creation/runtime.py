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


def _offline_timeout(request):
    if request.get("check"):
        frames = int(request["plan"]["frames"])
        return 120 + max(0, frames) // 4
    return 120 + len(request.get("frames") or ()) * 2


def offline(**request):
    proc = subprocess.run([node(), Path(__file__).with_name("offline.mjs")], input=encode(request),
                          capture_output=True, timeout=_offline_timeout(request))
    require(proc.returncode == 0, "runtime-error", proc.stderr.decode(errors="replace").strip())
    return strict_json(proc.stdout)


def require_formal_preview(args):
    require(args.dev_root is None and not args.watch and not getattr(args, "tweak", False) and
            getattr(args, "draft_root", None) is None, "dev-isolation")


def managed_directory(path, works):
    root = directory(path, separate_from=works)
    temporary = Path(tempfile.gettempdir()).resolve()
    require(root != temporary and root.is_relative_to(temporary) and
            re.fullmatch(r"magic-draft-[a-zA-Z0-9_-]+", root.name), "draft-error", "dev isolation")
    return directory(root, separate_from=ROOT)


def preview_dev(args):
    draft_root = getattr(args, "draft_root", None)
    managed = draft_root is not None
    require(bool(args.generation) if managed else args.dev_root and not args.generation, "dev-isolation")
    dev_root = directory(args.dev_root) if args.dev_root is not None else None
    require(dev_root is None or dev_root == ROOT, "dev-root-mismatch")
    if managed:
        root = managed_directory(draft_root, args.root)
    else:
        root = directory(args.root)
        require(root.parent == Path(tempfile.gettempdir()).resolve() and
                re.fullmatch(r"magic-synthetic-[a-zA-Z0-9_-]+", root.name), "draft-error", "dev isolation")
    work, variant = handle(args.work), handle(args.variant)
    folder = directory(root / work / variant)
    for name in ("draft.json" if managed else "synthetic.json", "show.yaml", "alignment.yaml"):
        path = folder / name
        exact_name(path)
        regular(path.lstat(), False)
    command = [node(), ROOT / "web/dev/preview.mjs", str(dev_root) if dev_root else "", str(root), work, variant,
               sys.executable, *map(str, args.frames)]
    if managed:
        command += ["--managed", str(Path(args.generation).absolute()), str(directory(args.root))]
    if (sheet := getattr(args, "feed_sheet", None)) is not None:
        command += ["--feed-sheet", str(sheet)]
    if getattr(args, "tweak", False):
        command += ["--tweak"]
    if args.watch:
        return subprocess.call(command + ["--watch"], cwd=ROOT)
    proc = subprocess.run(command, cwd=ROOT, capture_output=True, timeout=90)
    if proc.returncode:
        raise ContractError("draft-error", proc.stderr.decode(errors="replace").strip())
    return strict_json(proc.stdout)
