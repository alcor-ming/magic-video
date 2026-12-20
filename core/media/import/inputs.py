import base64
from codecs import BOM_UTF8
import re
import struct
from fractions import Fraction
from pathlib import Path

from contracts.assets.evidence import MAX_MANIFEST_BYTES_V1, MAX_MANIFEST_BYTES_V2, validate_clip
from contracts.assets.model import FONT_HEADERS, URI
from contracts.generation.canonical import named, require, strict_json
from contracts.show.pages import validate_page
from contracts.work.model import digest
from core.domain.timeline.overlays import (
    validate_board_surface_content,
    validate_media_item,
    validate_stage_overlays,
)
from core.domain.timeline.source import Source
from core.domain.timeline.timebase import ID, LIMIT, REFERENCE, alignment_detail
from core.store.works.files import read
from distribution.admission.media import font, inspect_media
from distribution.admission.scene_module import COMMENT_STRIP, inspect_scene_module
from distribution.admission.static import normalize
from .layout_overrides import parse_layout_overrides, validate_layout_overrides

STAGE3D_FORBIDDEN = re.compile(
    r"\b(?:WebGLRenderer|WebGL2RenderingContext|WebGLRenderingContext|OffscreenCanvas"
    r"|getContext|createElement|createElementNS|document|window|globalThis|self|top|parent)\b"
)


def inspect_stage3d_module(path, data):
    """Validate an offline custom Three.js + GSAP 3D case module on top of scene_module rules."""
    source = inspect_scene_module(path, data)
    stripped = COMMENT_STRIP.sub("", source)
    for view in dict.fromkeys((stripped, normalize(stripped, "js"))):
        require(not STAGE3D_FORBIDDEN.search(view), "scene-module-stage3d-guard")
    return source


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


SECTIONS = {"fonts", "texts", "speakers", "stages", "actors", "props", "pages", "shells"}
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


def timeref(x):
    return isinstance(x, str) and len(x) <= 224 and bool(REFERENCE.fullmatch(x))


def span(item, path, allow_ref=False):
    x = item.get("span")
    valid(isinstance(x, list) and len(x) == 2, path + ".span")
    for i, endpoint in enumerate(x):
        epath = f"{path}.span[{i}]"
        if type(endpoint) is int:
            valid(0 <= endpoint <= LIMIT, epath)
        else:
            valid(allow_ref and timeref(endpoint), epath)
    if type(x[0]) is type(x[1]) is int:
        valid(x[0] < x[1], path + ".span")
    return x


def rows(item, key, path):
    items = item.get(key, [])
    valid(isinstance(items, list), path + "." + key)
    for i, row in enumerate(items):
        at = f"{path}.{key}[{i}]"
        valid(isinstance(row, dict), at)
        yield row, at


def inspect_tree(item, path, uris, *, speaker_light=False):
    if isinstance(item, list):
        for i, child in enumerate(item):
            inspect_tree(child, f"{path}[{i}]", uris)
    elif isinstance(item, dict):
        for key, child in item.items():
            at = path + "." + key
            valid(key not in RESERVED, at)
            if key in ("uri", "portrait") or key.endswith("Uri"):
                require(named(child) and URI.fullmatch(child), "invalid-uri", at)
            if key in ("accent", "color", "tint") or (key == "background" and not speaker_light):
                color(child, at)
            if key != "voiceProfile":
                inspect_tree(child, at, uris, speaker_light=key == "speakerLight" and item.get("type") == "paper-stage")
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


def shape(item, path, required, optional=""):
    valid(isinstance(item, dict), path)
    for key in required.split():
        valid(key in item, path + "." + key)
    for key in item:
        valid(key in (required + " " + optional).split(), path + "." + key)


def caption_skin(item, path):
    required = "stripBg stripBorder textUnread textRead plateBorder plateText"
    optional = "stripInner stripShadow plateBgTop plateBgMid plateBgBottom plateAccent"
    shape(item, path, required, optional + " frameStyle ornament")
    valid(item.get("frameStyle", "filigree") == "filigree", path + ".frameStyle")
    for key in (required + " " + optional).split():
        if key in item:
            color(item[key], path + "." + key)
    if "ornament" not in item:
        return
    art = item["ornament"]
    at = path + ".ornament"
    shape(art, at, "uri width height top edgeOffset overhang padNear padFar", "mirrorRight")
    valid(type(art.get("mirrorRight", True)) is bool, at + ".mirrorRight")
    for key in ("width", "height"):
        valid(number(art[key]) and 0 < art[key] <= 400, at + "." + key)
    for key in ("top", "edgeOffset"):
        valid(number(art[key]) and -200 <= art[key] <= 200, at + "." + key)
    for key in ("overhang", "padNear", "padFar"):
        valid(number(art[key]) and 0 <= art[key] <= 300, at + "." + key)


def hook_skin(item, path):
    required = "paperTop paperMid paperBot outerBorder innerBorder spineTop spineBot textMain textAccent"
    colors = "backBg backBorder cord eyeletRing ornament ornamentDot brush shadow"
    shape(item, path, required, colors + " style brushOpacity anchor width rotateDeg accentTerms")
    valid(item.get("style", "bookmark-filigree") == "bookmark-filigree", path + ".style")
    for key in (required + " " + colors).split():
        if key in item:
            color(item[key], path + "." + key)
    for key, lo, hi in (("brushOpacity", 0, 1), ("rotateDeg", -15, 15)):
        if key in item:
            valid(number(item[key]) and lo <= item[key] <= hi, path + "." + key)
    if "width" in item:
        valid(number(item["width"]) and 240 < item["width"] <= 1100, path + ".width")
    if "anchor" in item:
        vector(item["anchor"], 2, path + ".anchor")
        for i, limit in enumerate((1600, 800)):
            valid(0 <= item["anchor"][i] <= limit, f"{path}.anchor[{i}]")
    if "accentTerms" in item:
        terms = item["accentTerms"]
        valid(isinstance(terms, list) and 1 <= len(terms) <= 6, path + ".accentTerms")
        for i, term in enumerate(terms):
            valid(named(term), f"{path}.accentTerms[{i}]")


def brand_skin(item, path):
    required = "bgTop bgBottom innerBorder outerBorder primaryColor"
    colors = "outerGlow shadow secondaryColor separatorColor pillBorder pillBg pillColor"
    shape(item, path, required, "style " + colors + " height radiusLeft radiusRight padLeft padRight emblem")
    valid(item.get("style", "bookmark") == "bookmark", path + ".style")
    for key in (required + " " + colors).split():
        if key in item:
            color(item[key], path + "." + key)
    if "height" in item:
        valid(number(item["height"]) and 24 < item["height"] <= 140, path + ".height")
    for key, lo, hi in (("radiusLeft", 0, 60), ("radiusRight", 0, 60), ("padLeft", 8, 220), ("padRight", 8, 220)):
        if key in item:
            valid(number(item[key]) and lo <= item[key] <= hi, path + "." + key)
    if "emblem" in item:
        art = item["emblem"]
        at = path + ".emblem"
        shape(art, at, "uri size left top")
        valid(number(art["size"]) and 0 < art["size"] <= 200, at + ".size")
        for key in ("left", "top"):
            valid(number(art[key]) and -120 <= art[key] <= 120, at + "." + key)


def brand_style(item, path):
    valid("dots" in item or "skin" in item, path)
    if "dots" in item:
        valid(isinstance(item["dots"], list) and len(item["dots"]) == 2, path + ".dots")
        for i, dot in enumerate(item["dots"]):
            color(dot, f"{path}.dots[{i}]")
    if "anchor" in item:
        vector(item["anchor"], 2, path + ".anchor")
    if "skin" in item:
        brand_skin(item["skin"], path + ".skin")


def pixels(rect, path, size=4):
    vector(rect, size, path)
    valid(all(type(x) is int and x >= 0 for x in rect), path)
    if size == 4:
        valid(rect[0] < rect[2] and rect[1] < rect[3], path)


def patch(item, path, base):
    shape(item, path, "baseUri rect" if base else "uri", "blink mouth expressions" if base else "blink mouth")
    if base:
        pixels(item["rect"], path + ".rect")
        expressions = item.get("expressions", {})
        valid(isinstance(expressions, dict), path + ".expressions")
        for name, expr in expressions.items():
            at = path + ".expressions." + name
            handle(name, at)
            patch(expr, at, False)
    for key, fields in (("blink", "halfUri closedUri"), ("mouth", "halfUri openUri")):
        if key in item:
            shape(item[key], path + "." + key, fields)


def paper_art(item, path, actor, state=False):
    required = "height feet visibleBounds"
    optional = "thickness backUri"
    if actor:
        required += " headBox faceBox faceMetrics"
        optional += " faceRig joint"
    if state:
        required += " span"
        optional += " uri sprite"
    else:
        required += " uri"
        optional += " states flipX"
        if actor:
            required += " receiver"
            optional += " speakerId"
        else:
            optional += " receiver"
    shape(item, path, required, optional)
    valid(("uri" in item) != ("sprite" in item), path + ".uri")
    if "sprite" in item:
        shape(item["sprite"], path + ".sprite", "uri cols rows frames fps")
    if "receiver" in item:
        handle(item["receiver"], path + ".receiver")
    d = item.get("thickness", .0035)
    valid(number(d) and .002 <= d <= .005, path + ".thickness")
    pixels(item["visibleBounds"], path + ".visibleBounds")
    feet = item["feet"]
    valid(isinstance(feet, list) and (len(feet) == 2 if actor else len(feet) >= 1), path + ".feet")
    for i, foot in enumerate(feet):
        pixels(foot, f"{path}.feet[{i}]", 2)
        valid(foot[1] == feet[0][1], f"{path}.feet[{i}]")
    valid(len({f[0] for f in feet}) == len(feet), path + ".feet")
    if not actor:
        return
    box(item["headBox"], path + ".headBox")
    metrics = item["faceMetrics"]
    shape(metrics, path + ".faceMetrics", "foreheadY chinY eyeBox")
    def contains(a, b):
        return a[0] <= b[0] and a[1] <= b[1] and a[2] >= b[2] and a[3] >= b[3]
    face = item["faceBox"]
    valid(contains(item["headBox"], face), path + ".faceBox")
    valid(face[1] <= metrics["foreheadY"] < metrics["chinY"] <= face[3], path + ".faceMetrics")
    valid(contains([face[0], metrics["foreheadY"], face[2], metrics["chinY"]], metrics["eyeBox"]),
          path + ".faceMetrics.eyeBox")
    if "faceRig" in item:
        rig = item["faceRig"]
        patch(rig, path + ".faceRig", True)
        valid(rig["baseUri"] == item.get("uri", item.get("sprite", {}).get("uri")), path + ".faceRig.baseUri")
    if "joint" in item:
        joint = item["joint"]
        shape(joint, path + ".joint", "pivot bounds channel")
        pixels(joint["pivot"], path + ".joint.pivot", 2)
        pixels(joint["bounds"], path + ".joint.bounds")
        handle(joint["channel"], path + ".joint.channel")


def paper_stage(item, path):
    shape(item, path, "type layers receivers", "background windowLight window speakerLight shots lamp beats nonFrontal overlays")
    mode = item.get("windowLight", "baked")
    valid(mode in ("baked", "projected"), path + ".windowLight")
    valid(("window" in item) == (mode == "projected"), path + ".window")
    if "window" in item:
        shape(item["window"], path + ".window", "maskUri", "drift")
        drift = item["window"].get("drift", .017)
        valid(number(drift) and 0 <= drift <= .1, path + ".window.drift")
    if "lamp" in item:
        shape(item["lamp"], path + ".lamp", "wick glow")
        for key, ref in item["lamp"].items():
            valid(named(ref), path + ".lamp." + key)
    light = item.get("speakerLight", {})
    shape(light, path + ".speakerLight", "", "enabled key listener background handoff holdGap")
    valid(type(light.get("enabled", True)) is bool, path + ".speakerLight.enabled")
    for key, lo, hi in (("key", 1.05, 1.12), ("listener", .55, .7), ("background", .85, .85),
                        ("handoff", .18, .25), ("holdGap", .35, .35)):
        x = light.get(key, lo)
        valid(number(x) and lo <= x <= hi, path + ".speakerLight." + key)
    ids = set()
    for group in ("layers", "receivers"):
        for row, at in rows(item, group, path):
            handle(row.get("id"), at + ".id")
            valid(row["id"] not in ids, at + ".id")
            ids.add(row["id"])
            if group == "layers":
                shape(row, at, "id role uri", "z scale offset parallax opacity maskUri maskChannel castShadow exteriorBox")
                if "castShadow" in row:
                    valid(row["role"] in ("mid", "fg") and type(row["castShadow"]) is bool, at + ".castShadow")
                if "exteriorBox" in row:
                    valid(row["role"] == "bg", at + ".exteriorBox")
                    box(row["exteriorBox"], at + ".exteriorBox")
                valid(row["role"] in ("bg", "mid", "fg", "glass"), at + ".role")
                opacity = row.get("opacity", 1)
                valid(0 < opacity < 1 if row["role"] == "glass" else opacity == 1, at + ".opacity")
            else:
                shape(row, at, "id kind center size color")
                valid(row["kind"] in ("floor", "table"), at + ".kind")
                vector(row["center"], 3, at + ".center")
                vector(row["size"], 2, at + ".size")
                valid(min(row["size"]) > 0, at + ".size")
    valid(any(x["role"] == "bg" and "maskUri" not in x for x in item["layers"]), path + ".layers")
    valid(any(x["kind"] == "floor" for x in item["receivers"]), path + ".receivers")
    for shot, at in rows(item, "shots", path):
        shape(shot, at, "frame preset lead", "partner prop focus radius")
        valid(type(shot["frame"]) is int and shot["frame"] >= 0, at + ".frame")
        valid(shot["preset"] in ("full", "two-shot-prop", "closeup-punch"), at + ".preset")
        for key in ("lead", "partner", "prop"):
            if key in shot or shot["preset"] == "two-shot-prop":
                handle(shot.get(key), at + "." + key)
        if "focus" in shot:
            valid(named(shot["focus"]), at + ".focus")
        radius = shot.get("radius", 5)
        valid(number(radius) and 0 <= radius <= 5, at + ".radius")
    for group in ("beats", "nonFrontal"):
        for row, at in rows(item, group, path):
            handle(row.get("node"), at + ".node")
            start, end = span(row, at, allow_ref=(group == "beats"))
            if group == "beats":
                shape(row, at, "node span expression", "mixFrames")
                handle(row["expression"], at + ".expression")
                k = row.get("mixFrames", 4)
                valid(type(k) is int and 3 <= k <= 5, at + ".mixFrames")
                if type(start) is type(end) is int:
                    valid(2*k <= end-start, at + ".mixFrames")
            else:
                shape(row, at, "node span reason")
                valid(named(row["reason"]), at + ".reason")


def validate_fonts(spec, catalog):
    for key, face in spec.get("fonts", {}).items():
        uri = face["uri"]
        require(catalog.assets[uri].kind == "font", "kind-mismatch", f"$.fonts.{key}.uri")
        font(catalog.content[uri], weight=face.get("weight"))


def hinged_board(item, path):
    shape(item, path, "type baseSize lidSize hinge restYawDeg openDeg surfaces", "receiver textures flipX")
    valid(type(item.get("flipX", False)) is bool, path+".flipX")
    for name in ("baseSize", "lidSize", "hinge"):
        vector(item[name], 3, path+"."+name)
        if name != "hinge":
            valid(min(item[name]) > 0, path+"."+name)
    valid(number(item["restYawDeg"]), path+".restYawDeg")
    valid(number(item["openDeg"]) and 0 <= item["openDeg"] <= 180, path+".openDeg")
    if "receiver" in item:
        handle(item["receiver"], path+".receiver")
    textures = item.get("textures", {})
    shape(textures, path+".textures", "", "lidBack screenBezel keyboardBase")
    for key, uri in textures.items():
        valid(named(uri) and URI.fullmatch(uri), path+".textures."+key)
    board_surfaces(item["surfaces"], path, allow_content=True)


def flat_screen(item, path):
    shape(item, path, "type size surfaces", "uri restYawDeg receiver flipX")
    vector(item["size"], 2, path+".size")
    valid(min(item["size"]) > 0, path+".size")
    yaw = item.get("restYawDeg", 0)
    valid(number(yaw) and -180 <= yaw <= 180, path+".restYawDeg")
    valid(type(item.get("flipX", False)) is bool, path+".flipX")
    if "uri" in item:
        valid(named(item["uri"]) and URI.fullmatch(item["uri"]), path+".uri")
    if "receiver" in item:
        handle(item["receiver"], path+".receiver")
    board_surfaces(item["surfaces"], path)
    for name, rect in item["surfaces"].items():
        w, h = rect["size"]
        bottom = rect["center"][1] - (w*abs(rect["right"][1])+h*abs(rect["up"][1]))/2
        valid(bottom >= -1e-9, path+".surfaces."+name+".center")


def board_surfaces(surfaces, path, *, allow_content=False):
    valid(isinstance(surfaces, dict) and surfaces, path+".surfaces")
    for name, rect in surfaces.items():
        at = path+".surfaces."+name
        handle(name, at)
        shape(rect, at, "center right up size uvOrigin", "defaultContent feeds" if allow_content else "")
        for key in ("center", "right", "up", "size"):
            vector(rect[key], 2 if key == "size" else 3, at+"."+key)
        valid(min(rect["size"]) > 0 and rect["uvOrigin"] == "top-left", at)
        right, up = rect["right"], rect["up"]
        for a, b, expected in ((right, right, 1), (up, up, 1), (right, up, 0)):
            valid(abs(sum(x*y for x, y in zip(a, b))-expected) < 1e-6, at+".basis")
        valid(right[0]*up[1]-right[1]*up[0] > 0, at+".normal")
        if allow_content:
            validate_board_surface_content(rect, at, valid=valid, shape=shape, handle=handle, color=color, span_fn=span)


def validate_teaching_assets(spec, catalog):
    image_kinds = ("png", "jpg", "jpeg", "image", "image/png", "image/jpg", "image/jpeg", "svg", "image/svg+xml")
    scene_asset_kinds = (*image_kinds, "json", "text", "font")
    stage3d_asset_kinds = (*scene_asset_kinds, "glb", "model/gltf-binary")
    for name, prop in spec.get("props", {}).items():
        if prop.get("type") == "glb":
            valid(catalog.assets[prop["uri"]].kind in ("glb", "model/gltf-binary"), "$.props."+name+".uri")
        elif prop.get("type") == "flat-screen" and "uri" in prop:
            require(catalog.assets[prop["uri"]].kind in ("png", "image/png", "image"),
                    "kind-mismatch", "$.props."+name+".uri")
        elif prop.get("type") == "hinged-board":
            for sname, rect in prop.get("surfaces", {}).items():
                base = f"$.props.{name}.surfaces.{sname}"
                if "defaultContent" in rect:
                    validate_media_item(rect["defaultContent"], base + ".defaultContent", catalog, valid=valid)
                for i, feed in enumerate(rect.get("feeds", ())):
                    validate_media_item(feed, f"{base}.feeds[{i}]", catalog, valid=valid)
    for sname, stage in spec.get("stages", {}).items():
        for i, overlay in enumerate(stage.get("overlays", ())):
            if overlay.get("kind") == "corner-evidence":
                validate_media_item(overlay, f"$.stages.{sname}.overlays[{i}]", catalog, valid=valid)
    for name, page in spec.get("pages", {}).items():
        kind = page.get("type")
        if kind == "custom-gsap":
            asset = catalog.assets[page["uri"]]
            valid(asset.kind == "scene-module", "$.pages."+name+".uri")
            inspect_scene_module(page["uri"], catalog.content[asset.uri])
            for alias, uri in page.get("assets", {}).items():
                item = catalog.assets[uri]
                valid(item.kind.strip().casefold() in scene_asset_kinds, f"$.pages.{name}.assets.{alias}")
            continue
        if kind == "custom-stage3d":
            asset = catalog.assets[page["uri"]]
            valid(asset.kind == "scene-module", "$.pages."+name+".uri")
            inspect_stage3d_module(page["uri"], catalog.content[asset.uri])
            for alias, uri in page.get("assets", {}).items():
                item = catalog.assets[uri]
                valid(item.kind.strip().casefold() in stage3d_asset_kinds, f"$.pages.{name}.assets.{alias}")
            continue
        if kind == "anatomy-zoom" and "uri" in page.get("subject", {}):
            item = catalog.assets[page["subject"]["uri"]]
            valid(item.kind.strip().casefold() in image_kinds, f"$.pages.{name}.subject.uri")
            continue
        if kind != "evidence-inset":
            continue
        asset = catalog.assets[page["uri"]]
        valid(asset.kind == "json" and asset.size <= MAX_MANIFEST_BYTES_V2, "$.pages."+name+".uri")
        clip = strict_json(catalog.content[asset.uri])
        if isinstance(clip, dict) and clip.get("schema") == "EvidenceClip/v1":
            valid(asset.size <= MAX_MANIFEST_BYTES_V1, "$.pages."+name+".uri")
        validate_clip(clip, catalog.assets, asset.dependencies)
        valid(all(k["sourceFrame"] < clip["frames"] for k in page.get("keys", [])), "$.pages."+name+".keys")
        w, h = clip["width"], clip["height"]
        for i, key in enumerate(page.get("camera", [])):
            at = f"$.pages.{name}.camera[{i}]"
            if "roi" in key:
                rx, ry, rw, rh = key["roi"]
                valid(rx + rw <= w and ry + rh <= h, at + ".roi")
            if "focus" in key:
                fx, fy = key["focus"]
                valid(fx <= w and fy <= h, at + ".focus")
        for i, spot in enumerate(page.get("spotlights", [])):
            at = f"$.pages.{name}.spotlights[{i}]"
            if spot.get("shape", "rect") == "rect":
                rx, ry, rw, rh = spot["rect"]
                valid(rx + rw <= w and ry + rh <= h, at + ".rect")
            else:
                cx, cy = spot["center"]
                valid(cx <= w and cy <= h, at + ".center")
        for i, ann in enumerate(page.get("annotations", [])):
            at = f"$.pages.{name}.annotations[{i}]"
            ak = ann["kind"]
            if ak == "box":
                rx, ry, rw, rh = ann["rect"]
                valid(rx + rw <= w and ry + rh <= h, at + ".rect")
            elif ak == "circle":
                cx, cy = ann["center"]
                valid(cx <= w and cy <= h, at + ".center")
            elif ak == "arrow":
                valid(ann["from"][0] <= w and ann["from"][1] <= h, at + ".from")
                valid(ann["to"][0] <= w and ann["to"][1] <= h, at + ".to")
            elif ak in ("callout", "step-badge"):
                ax, ay = ann["anchor"]
                valid(ax <= w and ay <= h, at + ".anchor")
            elif ak == "loupe":
                tx, ty = ann["target"]
                sr = ann["sourceRadius"]
                valid(tx <= w and ty <= h and sr <= max(w, h), at + ".target")


def resources(value):
    valid(isinstance(value, dict) and value.get("schema") == "ShowResources/v1", "$.schema")
    uris = {}
    faces = set()
    for section, entries in value.items():
        root = "$." + section
        if section == "hookSkin":
            hook_skin(entries, root)
            continue
        if section in ("schema", "brand", "allowedOcclusions", "layoutOverrides"):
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
            elif section == "shells":
                shape(item, path, "brandTextRef", "dots anchor skin")
                handle(item["brandTextRef"], path+".brandTextRef")
                valid(item["brandTextRef"] in value.get("texts", {}), path+".brandTextRef")
                brand_style(item, path)
                if "brand" in value:
                    valid(isinstance(value["brand"], dict) and value["brand"].get("textRef") == item["brandTextRef"],
                          path+".brandTextRef")
                    if "skin" in item and "skin" in value["brand"]:
                        valid(value["brand"]["skin"] == item["skin"], path + ".skin")
            elif section == "speakers":
                if "captionSkin" in item:
                    caption_skin(item["captionSkin"], path + ".captionSkin")
                if "actorRef" in item:
                    handle(item["actorRef"], path+".actorRef")
                if "portraitCrop" in item:
                    box(item["portraitCrop"], path+".portraitCrop")
                for field in ("displayName", "name", "voiceProfile"):
                    if field in item:
                        valid(named(item[field]), path + "." + field)
            elif section == "props" and item.get("type") in ("paper-model", "glb"):
                glb = item["type"] == "glb"
                shape(item, path, "type height "+("uri" if glb else "shape"), "receiver yaw color")
                valid(number(item["height"]) and .01 <= item["height"] <= 3, path+".height")
                valid(number(item.get("yaw", 0)), path+".yaw")
                if not glb:
                    valid(item["shape"] in ("crystal", "section-box", "fold", "exploded-lantern"), path+".shape")
                if "receiver" in item:
                    handle(item["receiver"], path+".receiver")
            elif section == "props" and item.get("type") == "hinged-board":
                hinged_board(item, path)
            elif section == "props" and item.get("type") == "flat-screen":
                flat_screen(item, path)
            elif section in ("actors", "props"):
                if "speakerId" in item:
                    handle(item["speakerId"], path + ".speakerId")
                paper = any(set(row) & {"feet", "visibleBounds", "thickness", "headBox", "faceRig", "joint", "receiver"}
                            for row, _ in [(item, path), *rows(item, "states", path)])
                intervals = []
                for pose, at in [(item, path), *rows(item, "states", path)]:
                    artwork(pose, at)
                    if paper:
                        paper_art(pose, at, section == "actors", pose is not item)
                    scale = pose.get("scale", 1)
                    valid(number(scale) and scale > 0, at + ".scale")
                    if pose is not item:
                        valid("speakerId" not in pose, at + ".speakerId")
                        pair = span(pose, at, allow_ref=paper)
                        if type(pair[0]) is type(pair[1]) is int:
                            intervals.append((*pair, at))
                end = 0
                for start, stop, at in sorted(intervals):
                    valid(start >= end, at + ".span")
                    end = stop
                valid("uri" in item or "sprite" in item, path + ".uri")
            elif section == "stages":
                valid(item.get("type") in ("layered-stage", "paper-stage"), path + ".type")
                valid("layers" in item, path + ".layers")
                for layer, at in rows(item, "layers", path):
                    artwork(layer, at)
                    if "maskChannel" in layer:
                        valid("maskUri" in layer and layer["maskChannel"] in ("luma", "alpha"), at + ".maskChannel")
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
                if item["type"] == "paper-stage":
                    paper_stage(item, path)
                validate_stage_overlays(item, path, valid=valid, shape=shape, handle=handle, color=color,
                                        vector=vector, number=number, span_fn=span, timeref=timeref)
            elif section == "pages" and item.get("type") == "calibration-grid":
                shape(item, path, "type", "background")
            elif section == "pages":
                rects = item.get("protectedRects", [])
                valid(isinstance(rects, list), path + ".protectedRects")
                for i, rect in enumerate(rects):
                    vector(rect, 4, f"{path}.protectedRects[{i}]")
                    x, y, w, h = rect
                    valid(min(x, y) >= 0 and min(w, h) > 0 and x+w <= 100 and y+h <= 100, path+".protectedRects")
                if item.get("type") != "card-page":
                    validate_page(item, path, valid=valid, shape=shape, handle=handle, rows=rows,
                                  vector=vector, number=number)
                    if item.get("type") == "diorama-3d":
                        for node in item["nodes"]:
                            valid(isinstance(value.get("props"), dict), path+".nodes.prop")
                            prop = value["props"].get(node["prop"])
                            valid(isinstance(prop, dict) and prop.get("type") in ("paper-model", "glb"), path+".nodes.prop")
                    elif item.get("type") == "custom-stage3d":
                        for pid in item.get("props", ()):
                            valid(isinstance(value.get("props"), dict), path+".props")
                            prop = value["props"].get(pid)
                            valid(isinstance(prop, dict) and prop.get("type") in ("paper-model", "glb"), path+".props")
                    continue
                valid(item.get("cards"), path + ".cards")
                for card, at in [(item, path), *rows(item, "cards", path)]:
                    for field in ("title", "body", "subtitle", "badge"):
                        if field in card:
                            valid(named(card[field]), at + "." + field)
                    n = card.get("enterFrame", 0)
                    valid(type(n) is int and 0 <= n <= LIMIT, at + ".enterFrame")
    if "brand" in value:
        b = value["brand"]
        inspect_tree(b, "$.brand", uris)
        shape(b, "$.brand", "", "text textRef dots anchor skin")
        valid(("text" in b) != ("textRef" in b), "$.brand")
        if "textRef" in b:
            handle(b["textRef"], "$.brand.textRef")
            valid(b["textRef"] in value.get("texts", {}), "$.brand.textRef")
        else:
            valid(named(b["text"]), "$.brand.text")
        brand_style(b, "$.brand")
    for rule, at in rows(value, "allowedOcclusions", "$"):
        valid(set(rule) == {"target", "occluder", "span", "reason"}, at)
        handle(rule["target"], at + ".target")
        handle(rule["occluder"], at + ".occluder")
        valid(rule["target"] != rule["occluder"], at + ".occluder")
        valid(named(rule["reason"]), at + ".reason")
        span(rule, at)
    if "layoutOverrides" in value:
        overrides = value["layoutOverrides"]
        if isinstance(overrides, str):
            require(named(overrides) and URI.fullmatch(overrides), "invalid-uri", "$.layoutOverrides")
            uris.setdefault(overrides, "$.layoutOverrides")
        else:
            validate_layout_overrides(overrides, "$.layoutOverrides")
    return uris


def load(kind, path):
    data = imported(path)
    suffix = Path(path).suffix.lower()
    if kind in ("audio", "voice"):
        require(suffix == ".wav", "unknown-format")
        return data, audio(data)
    if kind == "media":
        require(suffix in (".png", ".jpg", ".jpeg", ".wav", ".glb", ".svg", ".mjs", ".js", ".json")
                or suffix[1:] in FONT_HEADERS, "unknown-format")
        if suffix in (".mjs", ".js"):
            inspect_scene_module(Path(path).name, data)
            return data, dict(kind="scene-module")
        if suffix == ".json":
            parse_layout_overrides(data)
            return data, dict(kind="json")
        if suffix == ".glb":
            from .model import clean_model
            data = clean_model(data)
        size = inspect_media(Path(path).name, data, 8_000_000)
        if suffix[1:] in FONT_HEADERS:
            return data, dict(kind="font")
        if suffix == ".svg":
            return data, dict(kind="svg")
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
