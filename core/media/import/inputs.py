import base64
from codecs import BOM_UTF8
import re
import struct
from fractions import Fraction
from pathlib import Path

from contracts.assets.model import domain_of
from contracts.generation.canonical import named, require, strict_json
from contracts.work.model import digest
from core.domain.timeline.source import Source
from core.domain.timeline.timebase import ID
from core.store.works.files import read
from distribution.admission.media import inspect_media


def imported(path):
    data = read(path)
    header = data.lstrip().removeprefix(BOM_UTF8).lstrip()
    pointer = (header.startswith(b"version https://git-lfs.github.com/spec/v1")
               or re.match(rb"version https://\S+/spec/v1\r?\noid sha256:[0-9a-f]{64}\r?\nsize [0-9]+\s*\Z", header))
    require(not pointer, "lfs-pointer")
    return data


def text(data):
    value = data.decode("utf-8-sig")
    require(named(value) and "\x00" not in value, "invalid-text")
    return value


def audio(data):
    require(data.startswith(b"RIFF"), "unknown-format")
    inspect_media("master.wav", data, 0)
    channels, rate, _, block, bits = struct.unpack_from("<HIIHH", data, 22)
    token = base64.b32encode(bytes.fromhex(digest(data))).decode().rstrip("=").lower()
    return dict(audioId="a" + token, sampleRate=rate, samples=(len(data) - 44) // block,
                channels=channels, bits=bits)


def srt(value, master):
    def sample(time):
        require(re.fullmatch(r"\d{2}:[0-5]\d:[0-5]\d,\d{3}", time), "invalid-srt")
        h, m, s, ms = map(int, re.split("[:,]", time))
        return round(Fraction(((h * 60 + m) * 60 + s) * 1000 + ms, 1000) * master["sampleRate"])

    cues, lines = [], {}
    for i, block in enumerate(re.split(r"\n\s*\n", value.replace("\r", "").strip()), 1):
        parts = block.split("\n")
        require(len(parts) >= 3 and parts[0] == str(i) and parts[1].count(" --> ") == 1, "invalid-srt")
        start, end = map(sample, parts[1].split(" --> "))
        lines[f"line{i}"] = "\n".join(parts[2:])
        cues.append(dict(id=f"cue{i}", start=start, end=end, speaker="speaker", text=f"line{i}"))
    return dict(cues=cues, lines=lines)


def alignment(path, master):
    value = text(imported(path))
    suffix = Path(path).suffix.lower()
    require(suffix in (".srt", ".json", ".yaml", ".yml"), "unknown-format")
    if suffix == ".srt":
        table = srt(value, master)
    elif suffix == ".json":
        table = strict_json(value)
    else:
        table = Source(value, "alignment.yaml").data
    require(isinstance(table, dict) and table.keys() <= {"audioId", "sampleRate", "samples", "cues", "lines"}
            and isinstance(table.get("cues"), list) and table["cues"], "invalid-alignment")
    for key in ("audioId", "sampleRate", "samples"):
        require(table.setdefault(key, master[key]) == master[key] and
                type(table[key]) is type(master[key]), "audio-mismatch", key)
    lines = table.get("lines", {})
    require(isinstance(lines, dict) and all(map(named, lines.values())), "invalid-lines")
    ambiguous, seen, cursor = [], set(), 0
    for i, cue in enumerate(table["cues"]):
        require(isinstance(cue, dict) and cue.keys() == {"id", "speaker", "text", "start", "end"}
                and all(named(cue[k]) and re.fullmatch(ID, cue[k]) for k in ("id", "speaker", "text"))
                and type(cue["start"]) is type(cue["end"]) is int
                and 0 <= cue["start"] < cue["end"] <= master["samples"], "invalid-cue", str(i))
        if cue["id"] in seen or cue["start"] < cursor:
            ambiguous.append(dict(index=i, id=cue["id"], reason="duplicate-or-overlap"))
        seen.add(cue["id"])
        cursor = max(cursor, cue["end"])
    return table, ambiguous


def resources(value):
    sections = {"texts", "speakers", "stages", "actors", "props", "pages"}
    require(isinstance(value, dict) and value.get("schema") == "ShowResources/v1"
            and all(key in sections and isinstance(item, dict)
                    for key, item in value.items() if key != "schema"), "invalid-resources")
    pending = [value]
    while pending:
        item = pending.pop()
        if isinstance(item, dict):
            for key, child in item.items():
                if key in ("uri", "maskUri", "portrait", "iconUri"):
                    domain_of(child)
                pending.append(child)
        elif isinstance(item, list):
            pending.extend(item)


def load(kind, path):
    data = imported(path)
    suffix = Path(path).suffix.lower()
    if kind == "audio":
        require(suffix == ".wav", "unknown-format")
        return data, audio(data)
    if kind == "media":
        require(suffix in (".png", ".jpg", ".jpeg", ".wav"), "unknown-format")
        size = inspect_media(Path(path).name, data, 8_000_000)
        return data, dict(kind=suffix[1:], dimensions=size or (), color="sRGB" if size else "")
    value = text(data)
    if kind == "show":
        require(suffix in (".yaml", ".yml"), "unknown-format")
        show = Source(value, "show.yaml").data
        require(show.get("schema") == "Show/v1" and isinstance(show.get("canvas"), dict), "invalid-show")
    elif kind == "resources":
        require(suffix == ".json", "unknown-format")
        resources(strict_json(value))
    elif kind == "metadata":
        require(suffix == ".json", "unknown-format")
        metadata = strict_json(value)
        require(isinstance(metadata, dict) and named(metadata.get("title")), "invalid-metadata")
    else:
        require(kind in ("source", "script") and suffix in (".txt", ".md"), "unknown-format")
    return data, {}
