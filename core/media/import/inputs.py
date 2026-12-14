import base64
from codecs import BOM_UTF8
import re
import struct
from fractions import Fraction
from pathlib import Path

from contracts.assets.model import FONT_HEADERS, URI
from contracts.generation.canonical import named, require, strict_json
from contracts.work.model import digest
from core.domain.timeline.source import Source
from core.domain.timeline.timebase import ID, LIMIT, alignment_detail
from core.store.works.files import read
from distribution.admission.media import font, inspect_media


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
    source = None
    if suffix == ".srt":
        table = srt(value, master)
    elif suffix == ".json":
        table = strict_json(value)
    else:
        source = Source(value, "alignment.yaml")
        table = source.data
    require(isinstance(table, dict) and table.keys() <= {"audioId", "sampleRate", "samples", "cues", "lines"}
            and isinstance(table.get("cues"), list) and table["cues"], "invalid-alignment")
    for key in ("audioId", "sampleRate", "samples"):
        require(table.setdefault(key, master[key]) == master[key] and
                type(table[key]) is type(master[key]), "audio-mismatch", key)
    lines = table.get("lines", {})
    require(isinstance(lines, dict) and all(map(named, lines.values())), "invalid-lines")
    source = source or Source(table, "alignment.json")
    ambiguous, seen, cursor = [], set(), 0
    for i, cue in enumerate(table["cues"]):
        require(isinstance(cue, dict) and {"id", "speaker", "text", "start", "end"} <= cue.keys()
                and cue.keys() <= {"id", "speaker", "text", "start", "end", "chars", "words"}
                and all(named(cue[k]) and re.fullmatch(ID, cue[k]) for k in ("id", "speaker", "text"))
                and type(cue["start"]) is type(cue["end"]) is int
                and 0 <= cue["start"] < cue["end"] <= master["samples"], "invalid-cue", str(i))
        alignment_detail(source, f"$.cues[{i}]", cue, lines)
        if cue["id"] in seen or cue["start"] < cursor:
            ambiguous.append(dict(index=i, id=cue["id"], reason="duplicate-or-overlap"))
        seen.add(cue["id"])
        cursor = max(cursor, cue["end"])
    return table, ambiguous


SECTIONS = {"fonts", "texts", "speakers", "stages", "actors", "props", "pages"}
RESERVED = {"__proto__", "constructor", "prototype", "toString", "toLocaleString", "valueOf",
            "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "__defineGetter__",
            "__defineSetter__", "__lookupGetter__", "__lookupSetter__"}


def valid(ok, path):
    require(ok, "invalid-resources", path)


def handle(key, path):
    valid(named(key) and re.fullmatch(ID, key) and key not in RESERVED, path)


def number(x):
    return type(x) in (int, float) and -LIMIT <= x <= LIMIT


def color(x, path):
    valid(named(x) and re.fullmatch(r"#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})", x), path)


def vector(x, size, path):
    valid(isinstance(x, list) and len(x) == size, path)
    for i, coord in enumerate(x):
        valid(number(coord), f"{path}[{i}]")


def box(x, path):
    vector(x, 4, path)
    valid(0 <= x[0] < x[2] <= 1 and 0 <= x[1] < x[3] <= 1, path)


def span(item, path):
    x = item.get("span")
    vector(x, 2, path + ".span")
    valid(type(x[0]) is type(x[1]) is int and 0 <= x[0] < x[1], path + ".span")
    return x


def rows(item, key, path):
    items = item.get(key, [])
    valid(isinstance(items, list), path + "." + key)
    for i, row in enumerate(items):
        at = f"{path}.{key}[{i}]"
        valid(isinstance(row, dict), at)
        yield row, at


def inspect_tree(item, path, uris):
    if isinstance(item, list):
        for i, child in enumerate(item):
            inspect_tree(child, f"{path}[{i}]", uris)
    elif isinstance(item, dict):
        for key, child in item.items():
            at = path + "." + key
            valid(key not in RESERVED, at)
            if key in ("uri", "portrait") or key.endswith("Uri"):
                require(named(child) and URI.fullmatch(child), "invalid-uri", at)
            if key in ("background", "accent", "color", "tint"):
                color(child, at)
            if key != "voiceProfile":
                inspect_tree(child, at, uris)
    elif isinstance(item, str) and item.startswith("asset://"):
        require(URI.fullmatch(item), "invalid-uri", path)
        uris.setdefault(item, path)


def artwork(item, path):
    if "sprite" in item:
        sprite = item["sprite"]
        at = path + ".sprite"
        valid(isinstance(sprite, dict) and "uri" in sprite, at + ".uri")
        for key in ("cols", "rows", "frames", "fps"):
            x = sprite.get(key)
            valid(number(x) and x > 0 and (key == "fps" or type(x) is int), at + "." + key)
        valid(sprite["frames"] <= sprite["cols"] * sprite["rows"], at + ".frames")
    if "faceBox" in item:
        box(item["faceBox"], path + ".faceBox")
    if "faceMetrics" in item:
        m = item["faceMetrics"]
        at = path + ".faceMetrics"
        valid(isinstance(m, dict), at)
        for key in ("foreheadY", "chinY"):
            valid(number(m.get(key)) and 0 <= m[key] <= 1, at + "." + key)
        valid(m["foreheadY"] < m["chinY"], at + ".chinY")
        box(m.get("eyeBox"), at + ".eyeBox")
    for key in ("height", "anchorY", "paperBorder", "paperThickness", "tilt", "bounce", "z", "parallax", "opacity"):
        if key in item:
            x = item[key]
            valid(number(x) and (key != "height" or x > 0)
                  and (key not in ("anchorY", "opacity") or 0 <= x <= 1), path + "." + key)
    if "flipX" in item:
        valid(type(item["flipX"]) is bool, path + ".flipX")


def validate_fonts(spec, catalog):
    for key, face in spec.get("fonts", {}).items():
        uri = face["uri"]
        require(catalog.assets[uri].kind == "font", "kind-mismatch", f"$.fonts.{key}.uri")
        font(catalog.content[uri], weight=face.get("weight"))


def resources(value):
    valid(isinstance(value, dict) and value.get("schema") == "ShowResources/v1", "$.schema")
    uris = {}
    faces = set()
    for section, entries in value.items():
        root = "$." + section
        if section in ("schema", "brand", "allowedOcclusions"):
            continue
        valid(section in SECTIONS and isinstance(entries, dict), root)
        for key, item in entries.items():
            path = root + "." + key
            handle(key, path)
            inspect_tree(item, path, uris)
            if section == "texts":
                valid(named(item), path)
                continue
            valid(isinstance(item, dict), path)
            if section == "fonts":
                valid({"uri", "family"} <= item.keys() <= {"uri", "family", "weight", "style"}, path)
                family, style = item["family"], item.get("style", "normal")
                valid(named(family) and re.fullmatch(r"[\w -]{1,128}", family), path + ".family")
                valid(style in ("normal", "italic", "oblique"), path + ".style")
                weight = item.get("weight", 400)
                valid(type(weight) in (int, str) and re.fullmatch(r"[1-9][0-9]{0,2}|1000", str(weight)),
                      path + ".weight")
                face = family.casefold(), int(weight), style
                valid(face not in faces, path)
                faces.add(face)
            elif section == "speakers":
                for field in ("displayName", "name", "voiceProfile"):
                    if field in item:
                        valid(named(item[field]), path + "." + field)
            elif section in ("actors", "props"):
                if "speakerId" in item:
                    handle(item["speakerId"], path + ".speakerId")
                intervals = []
                for pose, at in [(item, path), *rows(item, "states", path)]:
                    artwork(pose, at)
                    scale = pose.get("scale", 1)
                    valid(number(scale) and scale > 0, at + ".scale")
                    if pose is not item:
                        valid("speakerId" not in pose, at + ".speakerId")
                        intervals.append((*span(pose, at), at))
                end = 0
                for start, stop, at in sorted(intervals):
                    valid(start >= end, at + ".span")
                    end = stop
                valid("uri" in item or "sprite" in item, path + ".uri")
            elif section == "stages":
                valid(item.get("type") == "layered-stage", path + ".type")
                valid("layers" in item, path + ".layers")
                for layer, at in rows(item, "layers", path):
                    artwork(layer, at)
                    valid(layer.get("blend", "normal") in ("normal", "screen", "add"), at + ".blend")
                    valid(named(layer.get("role", "layer")), at + ".role")
                    valid("uri" in layer or "sprite" in layer, at + ".uri")
                    vector(layer.get("offset", [0, 0]), 2, at + ".offset")
                    scale = layer.get("scale", 1)
                    if isinstance(scale, list):
                        vector(scale, 2, at + ".scale")
                        valid(min(scale) > 0, at + ".scale")
                    else:
                        valid(number(scale) and scale > 0, at + ".scale")
            elif section == "pages":
                valid(item.get("type") == "card-page", path + ".type")
                valid(item.get("cards"), path + ".cards")
                for card, at in [(item, path), *rows(item, "cards", path)]:
                    for field in ("title", "body", "subtitle", "badge"):
                        if field in card:
                            valid(named(card[field]), at + "." + field)
                    n = card.get("enterFrame", 0)
                    valid(type(n) is int and 0 <= n <= LIMIT, at + ".enterFrame")
                rects = item.get("protectedRects", [])
                valid(isinstance(rects, list), path + ".protectedRects")
                for i, rect in enumerate(rects):
                    vector(rect, 4, f"{path}.protectedRects[{i}]")
    if "brand" in value:
        b = value["brand"]
        valid(isinstance(b, dict) and set(b) in ({"text", "dots"}, {"textRef", "dots"}), "$.brand")
        if "textRef" in b:
            handle(b["textRef"], "$.brand.textRef")
            valid(b["textRef"] in value.get("texts", {}), "$.brand.textRef")
        else:
            valid(named(b["text"]), "$.brand.text")
        valid(isinstance(b["dots"], list) and len(b["dots"]) == 2, "$.brand.dots")
        for i, dot in enumerate(b["dots"]):
            color(dot, f"$.brand.dots[{i}]")
    for rule, at in rows(value, "allowedOcclusions", "$"):
        valid(set(rule) == {"target", "occluder", "span", "reason"}, at)
        handle(rule["target"], at + ".target")
        handle(rule["occluder"], at + ".occluder")
        valid(rule["target"] != rule["occluder"], at + ".occluder")
        valid(named(rule["reason"]), at + ".reason")
        span(rule, at)
    return uris


def load(kind, path):
    data = imported(path)
    suffix = Path(path).suffix.lower()
    if kind in ("audio", "voice"):
        require(suffix == ".wav", "unknown-format")
        return data, audio(data)
    if kind == "media":
        require(suffix in (".png", ".jpg", ".jpeg", ".wav") or suffix[1:] in FONT_HEADERS, "unknown-format")
        size = inspect_media(Path(path).name, data, 8_000_000)
        if suffix[1:] in FONT_HEADERS:
            return data, dict(kind="font")
        return data, dict(kind=suffix[1:], dimensions=size or (), color="sRGB" if size else "")
    value = text(data)
    if kind == "show":
        require(suffix in (".yaml", ".yml"), "unknown-format")
        show = Source(value, "show.yaml").data
        require(show.get("schema") == "Show/v1" and isinstance(show.get("canvas"), dict), "invalid-show")
    elif kind == "envelope":
        require(suffix == ".json", "unknown-format")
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
