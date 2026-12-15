import tempfile
from importlib import import_module
from pathlib import Path

from contracts.generation.canonical import require, strict_json
from contracts.provider.protocol import validate_slots
from core.store.catalog.files import register_path
from distribution.admission.media import inspect_media

inputs = import_module("core.media.import.inputs")


def verify(capability, outputs, master=None):
    require(isinstance(outputs, dict), "output-slot")
    validate_slots(capability, outputs)
    for name, body in outputs.items():
        require(type(body) is bytes and 0 < len(body) <= 64 << 20, "invalid-output", name)
        require(not body.lstrip().removeprefix(b"\xef\xbb\xbf").lstrip().startswith(
            b"version https://git-lfs.github.com/spec/v1"), "lfs-pointer", name)
    if "master.wav" in outputs:
        return inputs.audio(outputs["master.wav"])
    if "alignment.json" in outputs:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp).resolve() / "alignment.json"
            path.write_bytes(outputs[path.name])
            table, ambiguous = inputs.alignment(path, master)
            require(not ambiguous, "ambiguous-alignment")
            return table
    if "cover.png" in outputs:
        return inspect_media("cover.png", outputs["cover.png"], 8_000_000)
    image = next(name for name in outputs if name != "sheet.atlas.json")
    width, height = inspect_media(image, outputs[image], 8_000_000)
    data = outputs["sheet.atlas.json"]
    inspect_media("sheet.atlas.json", data, 0)
    atlas = strict_json(data)
    require(atlas["image"] == image, "atlas-image")
    names = {}
    for name, (x, y, w, h) in atlas["frames"].items():
        register_path(name, names)
        require(x + w <= width and y + h <= height, "atlas-bounds", name)
    return atlas
