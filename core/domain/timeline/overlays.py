"""Validation and compilation for A-side board screen feeds and foreground lecture overlays."""
from fractions import Fraction

from contracts.assets.evidence import validate_clip
from contracts.assets.model import URI
from contracts.generation.canonical import named, require, strict_json
from .timebase import LIMIT, parse_timeref, resolve_span

SCREEN_KINDS = ("image", "card", "thumbnail", "evidence")
OVERLAY_KINDS = (
    "keyword-pop",
    "data-contrast",
    "corner-evidence",
    "step-progress",
    "opinion-bubble",
    "pointer-callout",
)
OVERLAY_SLOTS = (
    "top-left",
    "top-center",
    "top-right",
    "mid-left",
    "mid-right",
    "bottom-left",
    "bottom-center",
    "bottom-right",
    "upper-split",
)
IMAGE_KINDS = ("png", "jpg", "jpeg", "image", "image/png", "image/jpeg")


def _validate_clip_keys(item, path, *, valid, shape, handle):
    valid(not ("sourceFrame" in item and "keys" in item), path + ".keys")
    if "sourceFrame" in item:
        sf = item["sourceFrame"]
        valid(type(sf) is int and 0 <= sf <= LIMIT, path + ".sourceFrame")
    if "keys" in item:
        keys = item["keys"]
        valid(isinstance(keys, list) and len(keys) > 0, path + ".keys")
        last_frame = -1
        for i, key in enumerate(keys):
            at = f"{path}.keys[{i}]"
            shape(key, at, "sourceFrame", "frame beatId")
            valid(("frame" in key) != ("beatId" in key), at + ".frame")
            sf = key["sourceFrame"]
            valid(type(sf) is int and 0 <= sf <= LIMIT, at + ".sourceFrame")
            if "frame" in key:
                fr = key["frame"]
                valid(type(fr) is int and last_frame < fr <= LIMIT, at + ".frame")
                last_frame = fr
            else:
                handle(key["beatId"], at + ".beatId")


def _validate_screen_payload(item, path, *, valid, shape, handle, color, is_feed):
    valid(isinstance(item, dict), path)
    kind = item.get("kind")
    valid(kind in SCREEN_KINDS, path + ".kind")
    common_req = "id kind" if is_feed else "kind"
    common_opt = "span beatId duration transitionFrames " if is_feed else ""
    if kind == "image":
        shape(item, path, common_req + " uri", common_opt + "fit background badge caption")
        if "fit" in item:
            valid(item["fit"] in ("cover", "contain"), path + ".fit")
        for field in ("badge", "caption"):
            if field in item:
                valid(named(item[field]), path + "." + field)
    elif kind == "card":
        shape(item, path, common_req + " title",
              common_opt + "kicker badge body lines metric metricLabel uri background accent textColor")
        valid(named(item["title"]), path + ".title")
        for field in ("kicker", "badge", "body", "metric", "metricLabel"):
            if field in item:
                valid(named(item[field]), path + "." + field)
        if "lines" in item:
            lines = item["lines"]
            valid(isinstance(lines, list) and 1 <= len(lines) <= 4 and all(named(x) for x in lines), path + ".lines")
        if "textColor" in item:
            color(item["textColor"], path + ".textColor")
    else:
        shape(item, path, common_req + " uri",
              common_opt + "sourceFrame keys label timestamp badge showBadge background accent")
        _validate_clip_keys(item, path, valid=valid, shape=shape, handle=handle)
        for field in ("label", "timestamp", "badge"):
            if field in item:
                valid(named(item[field]), path + "." + field)
        if "showBadge" in item:
            valid(type(item["showBadge"]) is bool, path + ".showBadge")
    if "uri" in item:
        valid(named(item["uri"]) and URI.fullmatch(item["uri"]), path + ".uri")
    if is_feed:
        handle(item["id"], path + ".id")
        valid("span" in item or "beatId" in item, path + ".span")
        if "beatId" in item:
            handle(item["beatId"], path + ".beatId")
        if "duration" in item:
            valid("beatId" in item and "span" not in item, path + ".duration")
            valid(type(item["duration"]) is int and 1 <= item["duration"] <= LIMIT, path + ".duration")
        if "transitionFrames" in item:
            tf = item["transitionFrames"]
            valid(type(tf) is int and 0 <= tf <= 30, path + ".transitionFrames")


def validate_board_surface_content(rect, path, *, valid, shape, handle, color, span_fn):
    if "defaultContent" in rect:
        _validate_screen_payload(rect["defaultContent"], path + ".defaultContent",
                                 valid=valid, shape=shape, handle=handle, color=color, is_feed=False)
    if "feeds" not in rect:
        return
    feeds = rect["feeds"]
    valid(isinstance(feeds, list), path + ".feeds")
    seen = set()
    for i, feed in enumerate(feeds):
        at = f"{path}.feeds[{i}]"
        _validate_screen_payload(feed, at, valid=valid, shape=shape, handle=handle, color=color, is_feed=True)
        valid(feed["id"] not in seen, at + ".id")
        seen.add(feed["id"])
        if "span" in feed:
            span_fn(feed, at, allow_ref=True)


def _validate_bounds(bounds, path, *, valid, vector):
    vector(bounds, 4, path)
    x, y, w, h = bounds
    valid(x >= 0 and y >= 0 and w > 0 and h > 0 and x + w <= 1920 and y + h <= 1080, path)


def validate_stage_overlays(stage, path, *, valid, shape, handle, color, vector, number, span_fn, timeref):
    if "overlays" not in stage:
        return
    items = stage["overlays"]
    valid(isinstance(items, list), path + ".overlays")
    seen = set()
    for i, item in enumerate(items):
        at = f"{path}.overlays[{i}]"
        valid(isinstance(item, dict), at)
        kind = item.get("kind")
        valid(kind in OVERLAY_KINDS, at + ".kind")
        base_opt = "span beatId duration slot bounds enterFrames exitFrames background accent textColor "
        if kind == "keyword-pop":
            shape(item, at, "id kind keyword", base_opt + "kicker detail emphasis")
            valid(named(item["keyword"]), at + ".keyword")
            for field in ("kicker", "detail"):
                if field in item:
                    valid(named(item[field]), at + "." + field)
            if "emphasis" in item:
                valid(item["emphasis"] in ("pop", "stamp", "slide"), at + ".emphasis")
        elif kind == "data-contrast":
            shape(item, at, "id kind left right", base_opt + "title delta")
            for field in ("title", "delta"):
                if field in item:
                    valid(named(item[field]), at + "." + field)
            for side in ("left", "right"):
                col = item[side]
                cat = f"{at}.{side}"
                shape(col, cat, "label value", "unit tone")
                val = col["value"]
                valid(named(col["label"]) and ((type(val) in (int, float) and -LIMIT <= val <= LIMIT) or named(val)),
                      cat + ".value")
                if "unit" in col:
                    valid(named(col["unit"]), cat + ".unit")
                if "tone" in col:
                    valid(col["tone"] in ("muted", "accent", "positive", "warning"), cat + ".tone")
        elif kind == "corner-evidence":
            shape(item, at, "id kind uri title", base_opt + "source date badge sourceFrame keys")
            valid(named(item["uri"]) and URI.fullmatch(item["uri"]), at + ".uri")
            valid(named(item["title"]), at + ".title")
            for field in ("source", "date", "badge"):
                if field in item:
                    valid(named(item[field]), at + "." + field)
            _validate_clip_keys(item, at, valid=valid, shape=shape, handle=handle)
        elif kind == "step-progress":
            shape(item, at, "id kind steps", base_opt + "activeIndex title")
            if "title" in item:
                valid(named(item["title"]), at + ".title")
            steps = item["steps"]
            valid(isinstance(steps, list) and 2 <= len(steps) <= 6, at + ".steps")
            step_ids = set()
            timed = []
            for j, step in enumerate(steps):
                sat = f"{at}.steps[{j}]"
                shape(step, sat, "label", "id frame beatId")
                valid(named(step["label"]), sat + ".label")
                if "id" in step:
                    handle(step["id"], sat + ".id")
                    valid(step["id"] not in step_ids, sat + ".id")
                    step_ids.add(step["id"])
                valid(not ("frame" in step and "beatId" in step), sat + ".frame")
                has_time = "frame" in step or "beatId" in step
                timed.append(has_time)
                if "frame" in step:
                    fr = step["frame"]
                    valid((type(fr) is int and 0 <= fr <= LIMIT) or timeref(fr), sat + ".frame")
                if "beatId" in step:
                    handle(step["beatId"], sat + ".beatId")
            valid(all(timed) or not any(timed), at + ".steps")
            if "activeIndex" in item:
                idx = item["activeIndex"]
                valid(type(idx) is int and 0 <= idx < len(steps), at + ".activeIndex")
        elif kind == "opinion-bubble":
            shape(item, at, "id kind items", base_opt + "staggerFrames")
            entries = item["items"]
            valid(isinstance(entries, list) and 1 <= len(entries) <= 2, at + ".items")
            for j, entry in enumerate(entries):
                eat = f"{at}.items[{j}]"
                shape(entry, eat, "speakerId text", "stance side")
                handle(entry["speakerId"], eat + ".speakerId")
                valid(named(entry["text"]), eat + ".text")
                if "stance" in entry:
                    valid(named(entry["stance"]), eat + ".stance")
                if "side" in entry:
                    valid(entry["side"] in ("left", "right"), eat + ".side")
            if "staggerFrames" in item:
                sf = item["staggerFrames"]
                valid(type(sf) is int and 0 <= sf <= 60, at + ".staggerFrames")
        elif kind == "pointer-callout":
            shape(item, at, "id kind text", base_opt + "detail targetAnchor targetPoint")
            valid(named(item["text"]), at + ".text")
            if "detail" in item:
                valid(named(item["detail"]), at + ".detail")
            valid(("targetAnchor" in item) != ("targetPoint" in item), at + ".targetAnchor")
            if "targetAnchor" in item:
                anchor = item["targetAnchor"]
                valid(isinstance(anchor, str) and anchor.count(".") == 1, at + ".targetAnchor")
                for part in anchor.split("."):
                    handle(part, at + ".targetAnchor")
            if "targetPoint" in item:
                pt = item["targetPoint"]
                vector(pt, 2, at + ".targetPoint")
                valid(0 <= pt[0] <= 100 and 0 <= pt[1] <= 100, at + ".targetPoint")

        handle(item["id"], at + ".id")
        valid(item["id"] not in seen, at + ".id")
        seen.add(item["id"])
        valid("span" in item or "beatId" in item, at + ".span")
        if "span" in item:
            span_fn(item, at, allow_ref=True)
        if "beatId" in item:
            handle(item["beatId"], at + ".beatId")
        if "duration" in item:
            valid("beatId" in item and "span" not in item, at + ".duration")
            valid(type(item["duration"]) is int and 1 <= item["duration"] <= LIMIT, at + ".duration")
        if "slot" in item:
            valid(item["slot"] in OVERLAY_SLOTS, at + ".slot")
        if "bounds" in item:
            _validate_bounds(item["bounds"], at + ".bounds", valid=valid, vector=vector)
        for field in ("enterFrames", "exitFrames"):
            if field in item:
                v = item[field]
                valid(type(v) is int and 0 <= v <= 60, at + "." + field)
        if "textColor" in item:
            color(item["textColor"], at + ".textColor")


def _resolve_timed_span(item, path, *, frames, cues, words, rate, fps_frac, beats, valid, cache, report):
    beat = None
    if "beatId" in item:
        beat = beats.get(item["beatId"])
        valid(beat is not None, path + ".beatId")
    if "span" in item:
        return resolve_span(item["span"], path + ".span", frames=frames, cues=cues, words=words,
                            rate=rate, fps=fps_frac, valid=valid, cache=cache, report=report)
    start = beat["anchor"]
    if "duration" in item:
        end = start + item["duration"]
        valid(0 <= start < end <= frames, path + ".duration")
        return [start, end]
    if "readWindow" in beat:
        return list(beat["readWindow"])
    return list(beat["span"])


def _resolve_frame_ref(ref, path, *, frames, cues, words, rate, fps_frac, valid, cache, report):
    if type(ref) is int:
        valid(0 <= ref < frames, path)
        return ref
    try:
        value, number, dep = parse_timeref(ref, cues, words, rate, fps_frac, cache)
    except ValueError:
        valid(False, path)
    valid(0 <= value <= Fraction(frames) and 0 <= number < frames and 0 <= number <= LIMIT, path)
    if report is not None:
        report["positions"][path] = number
        report["dependencies"].setdefault(dep, []).append(path)
    return number


def _resolve_clip_keys(item, path, span_start, beats, valid):
    if "keys" not in item:
        return None
    resolved = []
    last = -1
    for i, key in enumerate(item["keys"]):
        at = f"{path}.keys[{i}]"
        if "beatId" in key:
            beat = beats.get(key["beatId"])
            valid(beat is not None, at + ".beatId")
            fr = beat["anchor"] - span_start
        else:
            fr = key["frame"]
        valid(type(fr) is int and fr > last and fr >= 0, at + ".frame")
        last = fr
        resolved.append(dict(frame=fr, sourceFrame=key["sourceFrame"]))
    return resolved


def validate_media_item(item, path, catalog, *, valid):
    if not catalog or "uri" not in item:
        return
    kind = item["kind"]
    allow_image = kind in ("image", "card", "thumbnail", "corner-evidence")
    allow_clip = kind in ("thumbnail", "evidence", "corner-evidence")
    asset = catalog.assets.get(item["uri"])
    require(asset is not None, "missing-asset", path + ".uri")
    if asset.kind == "json":
        valid(allow_clip, path + ".uri")
        valid(asset.size <= 65536, path + ".uri")
        clip = strict_json(catalog.content[asset.uri])
        validate_clip(clip, catalog.assets, asset.dependencies)
        if "sourceFrame" in item:
            valid(item["sourceFrame"] < clip["frames"], path + ".sourceFrame")
        if "keys" in item:
            valid(all(k["sourceFrame"] < clip["frames"] for k in item["keys"]), path + ".keys")
    else:
        require(allow_image and asset.kind in IMAGE_KINDS, "kind-mismatch", path + ".uri")
        valid("sourceFrame" not in item and "keys" not in item, path + ".sourceFrame")


def compile_board_surface(rect, path, *, frames, cues, words, rate, fps_frac, beats, catalog, valid, cache, report):
    has_default = "defaultContent" in rect
    has_feeds = "feeds" in rect and len(rect["feeds"]) > 0
    if not has_default and not has_feeds:
        return {k: v for k, v in rect.items() if k not in ("feeds", "defaultContent")}
    compiled = {k: v for k, v in rect.items() if k not in ("feeds", "defaultContent")}
    if has_default:
        default = dict(rect["defaultContent"])
        if "keys" in default:
            default["keys"] = _resolve_clip_keys(default, path + ".defaultContent", 0, beats, valid)
        validate_media_item(default, path + ".defaultContent", catalog, valid=valid)
        compiled["defaultContent"] = default
    if has_feeds:
        rows = []
        for i, feed in enumerate(rect["feeds"]):
            at = f"{path}.feeds[{i}]"
            span = _resolve_timed_span(feed, at, frames=frames, cues=cues, words=words, rate=rate,
                                       fps_frac=fps_frac, beats=beats, valid=valid, cache=cache, report=report)
            entry = {k: v for k, v in feed.items() if k not in ("duration",)}
            entry["span"] = span
            if "keys" in entry:
                entry["keys"] = _resolve_clip_keys(entry, at, span[0], beats, valid)
            validate_media_item(entry, at, catalog, valid=valid)
            rows.append((span, at, entry))
        rows.sort(key=lambda item: (item[0][0], item[0][1]))
        cursor = 0
        ordered = []
        for span, at, entry in rows:
            valid(span[0] >= cursor, at + ".span")
            cursor = span[1]
            ordered.append(entry)
        compiled["feeds"] = ordered
    return compiled


def compile_stage_overlays(config, root, plan, *, cues, words, rate, fps_frac, catalog, valid, cache, report, anchors):
    raw = config.get("overlays")
    if not raw:
        return None
    frames = plan["frames"]
    beats = {b["beatId"]: b for b in plan.get("beats", ())}
    speakers = plan["speakers"]
    compiled = []
    for i, item in enumerate(raw):
        at = f"{root}.overlays[{i}]"
        span = _resolve_timed_span(item, at, frames=frames, cues=cues, words=words, rate=rate,
                                   fps_frac=fps_frac, beats=beats, valid=valid, cache=cache, report=report)
        entry = {k: v for k, v in item.items() if k not in ("duration",)}
        entry["span"] = span
        kind = entry["kind"]
        if kind == "corner-evidence":
            if "keys" in entry:
                entry["keys"] = _resolve_clip_keys(entry, at, span[0], beats, valid)
            validate_media_item(entry, at, catalog, valid=valid)
        elif kind == "step-progress":
            steps = []
            last = span[0] - 1
            for j, step in enumerate(entry["steps"]):
                sat = f"{at}.steps[{j}]"
                row = dict(step)
                if "beatId" in step:
                    beat = beats.get(step["beatId"])
                    valid(beat is not None, sat + ".beatId")
                    fr = beat["anchor"]
                    valid(span[0] <= fr < span[1] and fr > last, sat + ".beatId")
                    row["frame"] = fr
                    last = fr
                elif "frame" in step:
                    fr = _resolve_frame_ref(step["frame"], sat + ".frame", frames=frames, cues=cues, words=words,
                                            rate=rate, fps_frac=fps_frac, valid=valid, cache=cache, report=report)
                    valid(span[0] <= fr < span[1] and fr > last, sat + ".frame")
                    row["frame"] = fr
                    last = fr
                steps.append(row)
            entry["steps"] = steps
        elif kind == "opinion-bubble":
            entries = []
            for j, row in enumerate(entry["items"]):
                eat = f"{at}.items[{j}]"
                who = row["speakerId"]
                valid(who in speakers, eat + ".speakerId")
                entries.append(dict(row, side=row.get("side", speakers[who])))
            entry["items"] = entries
        elif kind == "pointer-callout" and "targetAnchor" in entry:
            valid(entry["targetAnchor"] in anchors, at + ".targetAnchor")
        compiled.append(entry)
    compiled.sort(key=lambda row: (row["span"][0], row["span"][1], row["id"]))
    return compiled
