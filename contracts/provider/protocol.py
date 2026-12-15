from dataclasses import dataclass
from typing import Mapping, Protocol

from contracts.generation.canonical import require
from core.store.catalog.files import register_path

# Exact output names are capabilities. Providers never receive filesystem handles.
CAPABILITIES = {
    "speech.synthesize": ("audio", ("script",), ("master.wav",)),
    "speech.transcribe": ("alignment", ("audio",), ("alignment.json",)),
    "speech.align": ("alignment", ("audio", "script"), ("alignment.json",)),
    "sound.master": ("audio", ("audio",), ("master.wav",)),
    "sprite.build": ("sprite", ("script",), ("sheet.png", "sheet.atlas.json")),
    "cover.compose": ("cover", ("metadata", "script"), ("cover.png",)),
}


def describe(capabilities):
    return dict(schema="Provider/v1", capabilities={
        key: dict(inputs=list(CAPABILITIES[key][1]), outputs=list(CAPABILITIES[key][2]))
        for key in capabilities})


def validate_slots(capability, names):
    seen = {}
    for name in names:
        register_path(name, seen)
    expected = set(CAPABILITIES[capability][2])
    if capability == "sprite.build":
        require(set(names) in ({"sheet." + ext, "sheet.atlas.json"} for ext in ("png", "jpg", "jpeg")),
                "output-slot")
    else:
        require(set(names) == expected, "output-slot")


@dataclass(frozen=True)
class Request:
    capability: str
    idempotencyKey: str
    snapshot: str
    inputs: Mapping[str, bytes]
    slots: tuple


class Provider(Protocol):
    def describe(self) -> Mapping: ...
    def execute(self, request: Request) -> Mapping[str, bytes]: ...
