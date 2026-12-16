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


def bounds(width, height, count, redactions):
    require(all(type(i) is int and i > 0 for i in (width, height, count))
            and max(width, height) <= 1920 and width*height <= 960*540
            and count <= 150 and width*height*count <= 40_000_000, "evidence-size")
    check_rects(width, height, redactions)


def check_rects(width, height, redactions):
    require(isinstance(redactions, list) and len(redactions) <= 64, "evidence-redactions")
    for rect in redactions:
        require(isinstance(rect, list) and len(rect) == 4 and all(type(v) is int for v in rect),
                "evidence-rect")
        x, y, w, h = rect
        require(min(x, y) >= 0 and min(w, h) > 0 and x+w <= width and y+h <= height, "evidence-rect")


def validate_clip(clip, assets, dependencies):
    require(isinstance(clip, dict) and set(clip) == set(
        "schema muted source recordedDate width height frames fps redactions tiles".split())
        and clip["schema"] == "EvidenceClip/v1" and clip["muted"] is True and clip["fps"] == 30, "evidence-clip")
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
