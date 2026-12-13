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
