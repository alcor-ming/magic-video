import re
from datetime import date, datetime, timedelta, timezone

from contracts.assets.model import domain_of, known
from contracts.generation.canonical import ContractError, is_digest, require


def provenance(source, recorded):
    require(known(source) and source == source.strip() and len(source) <= 36 and source.isprintable()
            and any(c.isalnum() for c in source)
            and source.casefold() not in {"placeholder", "test", "tbd", "todo", "null", "待定", "占位", "待补充"},
            "evidence-source")
    require(isinstance(recorded, str) and re.fullmatch(r"\d{4}-\d\d-\d\d(?:T.+)?", recorded), "evidence-date")
    try:
        instant = datetime.fromisoformat(recorded.replace("Z", "+00:00"))
    except (ValueError, OverflowError):
        raise ContractError("evidence-date") from None
    now = datetime.now(instant.tzinfo or timezone.utc).replace(tzinfo=instant.tzinfo)
    if instant.tzinfo is None and len(recorded) == 10:
        now += timedelta(hours=14)
    require(instant.date() > date(1970, 1, 1) and instant <= now, "evidence-date")
    return instant.date().isoformat()


MAX_CLIP_FRAMES = 18000
MAX_FRAME_EDGE = 3840
MAX_FRAME_PIXELS = 8_000_000
MAX_CLIP_FPS = 60
MAX_MANIFEST_BYTES_V1 = 65536
MAX_MANIFEST_BYTES_V2 = 4 * 1024 * 1024


def bounds(width, height, count, redactions):
    require(all(type(i) is int and i > 0 for i in (width, height, count))
            and max(width, height) <= 1920 and width*height <= 960*540
            and count <= 150 and width*height*count <= 40_000_000, "evidence-size")
    check_rects(width, height, redactions)


def bounds_v2(width, height, count, fps, redactions):
    require(all(type(i) is int and i > 0 for i in (width, height, count, fps))
            and max(width, height) <= MAX_FRAME_EDGE and width*height <= MAX_FRAME_PIXELS
            and count <= MAX_CLIP_FRAMES and fps <= MAX_CLIP_FPS, "evidence-size")
    check_rects(width, height, redactions)


def check_rects(width, height, redactions):
    require(isinstance(redactions, list) and len(redactions) <= 64, "evidence-redactions")
    for rect in redactions:
        require(isinstance(rect, list) and len(rect) == 4 and all(type(v) is int for v in rect),
                "evidence-rect")
        x, y, w, h = rect
        require(min(x, y) >= 0 and min(w, h) > 0 and x+w <= width and y+h <= height, "evidence-rect")


def _validate_clip_v1(clip, assets, dependencies):
    require(set(clip) == set(
        "schema muted source recordedDate width height frames fps redactions tiles".split())
        and clip["muted"] is True and clip["fps"] == 30, "evidence-clip")
    require(provenance(clip["source"], clip["recordedDate"]) == clip["recordedDate"], "evidence-date")
    w, h = clip["width"], clip["height"]
    bounds(w, h, clip["frames"], clip["redactions"])
    require(isinstance(clip["tiles"], list), "evidence-tiles")
    cursor = 0
    for tile in clip["tiles"]:
        require(isinstance(tile, dict) and set(tile) == {"uri", "sha256", "first", "count", "cols", "rows"}
                and all(type(tile[k]) is int for k in ("first", "count", "cols", "rows")), "evidence-grid")
        domain_of(tile["uri"])
        image = assets.get(tile["uri"])
        cols, rows, count = tile["cols"], tile["rows"], tile["count"]
        require(tile["first"] == cursor and 0 < cols <= count <= cols*rows and (rows-1)*cols < count
                and cols*w*rows*h <= 8_000_000 and max(cols*w, rows*h) <= 4096, "evidence-grid")
        require(image and image.kind == "png" and image.dimensions == (cols*w, rows*h)
                and is_digest(tile["sha256"]) and image.sha256 == tile["sha256"], "evidence-asset")
        cursor += count
    require(cursor == clip["frames"], "evidence-frames")
    require(set(dependencies) == {tile["uri"] for tile in clip["tiles"]}, "evidence-closure")


def _validate_clip_v2(clip, assets, dependencies):
    require(set(clip) == set(
        "schema muted source recordedDate width height frames fps redactions storage palette frameRefs".split())
        and clip["muted"] is True and clip["storage"] == "frame-pack", "evidence-clip")
    require(provenance(clip["source"], clip["recordedDate"]) == clip["recordedDate"], "evidence-date")
    w, h, count, fps = clip["width"], clip["height"], clip["frames"], clip["fps"]
    bounds_v2(w, h, count, fps, clip["redactions"])
    palette = clip["palette"]
    refs = clip["frameRefs"]
    require(isinstance(palette, list) and 0 < len(palette) <= count, "evidence-frames")
    require(isinstance(refs, list) and len(refs) == count, "evidence-frames")
    seen_uris = set()
    for entry in palette:
        require(isinstance(entry, dict) and set(entry) == {"uri", "sha256"}, "evidence-asset")
        uri = entry["uri"]
        domain_of(uri)
        require(uri not in seen_uris, "evidence-asset")
        seen_uris.add(uri)
        image = assets.get(uri)
        require(image and image.kind == "png" and image.dimensions == (w, h)
                and is_digest(entry["sha256"]) and image.sha256 == entry["sha256"], "evidence-asset")
    used = set()
    limit = len(palette)
    for idx in refs:
        require(type(idx) is int and 0 <= idx < limit, "evidence-frames")
        used.add(idx)
    require(len(used) == limit, "evidence-closure")
    require(set(dependencies) == seen_uris, "evidence-closure")


def validate_clip(clip, assets, dependencies):
    require(isinstance(clip, dict), "evidence-clip")
    schema = clip.get("schema")
    if schema == "EvidenceClip/v1":
        _validate_clip_v1(clip, assets, dependencies)
    elif schema == "EvidenceClip/v2":
        _validate_clip_v2(clip, assets, dependencies)
    else:
        raise ContractError("evidence-clip")
