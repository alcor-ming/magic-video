import subprocess
import tempfile
from pathlib import Path

from contracts.generation.canonical import require, strict_json
from contracts.work.model import digest, encode
from core.ports.creation.runtime import ROOT, node
from core.store.works.files import read
from distribution.admission.media import inspect_media


def run(driver, folder, **options):
    script = Path(__file__).with_name(driver)
    proc = subprocess.run([node(), script], input=encode(dict(out=str(folder), **options)),
                          capture_output=True, timeout=120 + options.get("plan", {}).get("frames", 0))
    require(proc.returncode == 0, "runtime-error", proc.stderr.decode(errors="replace")[-1200:])
    return proc.stdout


def cover(title, seed, lock):
    require(0 < len(title) <= 96, "cover-title")
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp).resolve()
        run("cover.mjs", folder, title=title, seed=seed, browser=lock["browser"])
        return read(folder / "cover.png")


def capture(store, generation, plan, *, bundle=None):
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp).resolve()
        request = dict(code=generation.code.decode(), plan=plan, lock=generation.runtime)
        if bundle is not None:
            request["bundle"] = bundle
        result = strict_json(run("capture.mjs", folder, **request))
        for row in result["frames"]:
            data = read(folder / (str(row["n"]) + ".png"))
            require(inspect_media("frame.png", data, 32_000_000) == (plan["width"], plan["height"]),
                    "frame-size")
            row["sha256"] = store.put(data)
    drivers = [Path(__file__).with_name("capture.mjs"), ROOT / "web/host/cdp.mjs", ROOT / "web/host/gpu.mjs"]
    return dict(result, mode="final", width=plan["width"], height=plan["height"],
                host=digest(generation.code), lock=generation.runtime,
                drivers={path.name: digest(path.read_bytes()) for path in drivers})
