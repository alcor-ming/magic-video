"""Closed public page templates and custom offline GSAP scenes. Spatial coordinates use 1920 x 1080."""
import re

from contracts.assets.evidence import MAX_CLIP_FRAMES
from contracts.assets.model import URI
from contracts.generation.canonical import named
from core.domain.timeline.timebase import REFERENCE

HEX_COLOR = re.compile(r"#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})")

_EVIDENCE_ID = r"[A-Za-z][A-Za-z0-9_-]{0,63}"
_EVIDENCE_TIMEREF = re.compile(
    rf"(?:@cue:({_EVIDENCE_ID})|@word:({_EVIDENCE_ID})\.({_EVIDENCE_ID}))\.(start|end)"
    rf"(?: *([+-]) *(?:([0-9]+)f|([0-9]+(?:\.[0-9]+)?)s))?"
)
_EVIDENCE_HEX = re.compile(r"#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})")
EVIDENCE_EASES = ("smoothstep", "quintic", "hermite", "linear", "hold")
EVIDENCE_ANNOTATION_KINDS = ("box", "circle", "arrow", "callout", "loupe", "step-badge")
EVIDENCE_PLACEMENTS = ("center", "top-left", "top-right", "bottom-left", "bottom-right")

THEMES = ("editorial", "studio-dark", "blueprint")
SEMANTIC_ACTIONS = ("reveal", "focus", "highlight", "compare", "zoom", "advance", "diff", "morph", "pop", "stamp", "point")
FLOW_ICONS = ("input", "process", "filter", "model", "output", "check", "spark", "clock", "layers")
CELL_STATUS = ("good", "warn", "bad", "neutral")
DIFF_KINDS = ("context", "added", "removed", "changed")
SEMANTIC_TYPES = ("mechanism-flow", "compare-matrix", "data-chart", "anatomy-zoom", "timeline-story", "artifact-diff")
STAGE3D_TYPES = ("papercraft-board", "papercraft-notebook")
STAGE3D_ACTIONS = (
    "reveal", "focus", "highlight", "compare", "zoom", "advance", "diff",
    "morph", "pop", "flip", "impact", "extrude", "cut", "open", "close",
    "insert", "stamp", "point", "custom",
)
BOARD_ACTIONS = ("insert", "pop", "reveal", "impact", "focus", "highlight", "zoom", "morph", "point")
NOTEBOOK_ACTIONS = ("flip", "advance", "pop", "open", "reveal", "highlight", "stamp", "impact", "focus", "zoom", "morph")
DIORAMA_ACTIONS = ("open", "close", "extrude", "reveal", "focus", "highlight", "zoom", "point", "advance", "morph", "pop")
POPUP_KINDS = ("origami-prism", "arch-bridge", "layered-cards", "lantern-fold", "step-pyramid")
DESK_STYLES = ("studio", "cutting-mat", "blueprint", "wood")
LIGHTING_PRESETS = ("day", "dusk", "night")


def _is_timeref(value):
    return isinstance(value, str) and len(value) <= 224 and bool(REFERENCE.fullmatch(value))


def _hex_color(value, path, valid):
    valid(named(value) and bool(HEX_COLOR.fullmatch(value)), path)


def _timing_3d(event, at, *, valid, handle, number):
    valid(("frame" in event) != ("beatId" in event), at + ".frame")
    if "beatId" in event:
        handle(event["beatId"], at + ".beatId")
        return
    frame = event["frame"]
    if isinstance(frame, str):
        valid(_is_timeref(frame), at + ".frame")
    else:
        valid(type(frame) is int and number(frame) and frame >= 0, at + ".frame")


def _validate_camera_3d(page, path, *, valid, shape, handle, rows, vector, number, required=False):
    if required:
        valid(isinstance(page.get("camera"), list) and bool(page["camera"]), path + ".camera")
    for key, at in rows(page, "camera", path):
        shape(key, at, "eye aim fovY", "frame beatId")
        _timing_3d(key, at, valid=valid, handle=handle, number=number)
        vector(key["eye"], 3, at + ".eye")
        vector(key["aim"], 3, at + ".aim")
        valid(key["eye"] != key["aim"] and number(key["fovY"]) and 10 <= key["fovY"] <= 85, at)


def _validate_stage3d_events(page, path, valid_targets, actions, *, valid, shape, handle, rows, number):
    for event, at in rows(page, "events", path):
        shape(event, at, "action target", "frame beatId duration amount zoom")
        _timing_3d(event, at, valid=valid, handle=handle, number=number)
        handle(event["target"], at + ".target")
        valid(event["action"] in actions and event["target"] in valid_targets, at)
        duration = event.get("duration", 1)
        valid(type(duration) is int and number(duration) and duration > 0, at + ".duration")
        if "amount" in event:
            valid(number(event["amount"]) and 0 <= event["amount"] <= 2, at + ".amount")
        if "zoom" in event:
            valid(number(event["zoom"]) and 0.5 <= event["zoom"] <= 2.2, at + ".zoom")


def _validate_stage3d_page(page, path, *, valid, shape, handle, rows, vector, number):
    kind = page["type"]
    common = "protectedRects title subtitle lighting camera events"
    if "subtitle" in page:
        valid(named(page["subtitle"]), path + ".subtitle")
    valid(page.get("lighting", "dusk") in LIGHTING_PRESETS, path + ".lighting")
    _validate_camera_3d(page, path, valid=valid, shape=shape, handle=handle,
                        rows=rows, vector=vector, number=number, required=False)

    if kind == "papercraft-board":
        shape(page, path, "type strips", common + " board links cameraFollow")
        valid(page.get("board", "chalkboard") in ("chalkboard", "cork"), path + ".board")
        if "cameraFollow" in page:
            valid(type(page["cameraFollow"]) is bool, path + ".cameraFollow")
        strip_ids = set()
        for strip, at in rows(page, "strips", path):
            shape(strip, at, "id text at",
                  "subtext badge color size thickness tiltDeg pinColor enterFrame enterBeatId")
            handle(strip["id"], at + ".id")
            valid(strip["id"] not in strip_ids and named(strip["text"]), at)
            for opt in ("subtext", "badge"):
                if opt in strip:
                    valid(named(strip[opt]), f"{at}.{opt}")
            pos = strip["at"]
            valid(isinstance(pos, list) and len(pos) in (2, 3), at + ".at")
            vector(pos, len(pos), at + ".at")
            valid(-2.2 <= pos[0] <= 2.2 and -1.2 <= pos[1] <= 1.2, at + ".at")
            if len(pos) == 3:
                valid(-0.2 <= pos[2] <= 0.6, at + ".at")
            if "size" in strip:
                vector(strip["size"], 2, at + ".size")
                w, h = strip["size"]
                valid(0.28 <= w <= 1.6 and 0.16 <= h <= 0.9, at + ".size")
            if "thickness" in strip:
                valid(number(strip["thickness"]) and 0.004 <= strip["thickness"] <= 0.03, at + ".thickness")
            if "tiltDeg" in strip:
                valid(number(strip["tiltDeg"]) and -20 <= strip["tiltDeg"] <= 20, at + ".tiltDeg")
            if "pinColor" in strip:
                _hex_color(strip["pinColor"], at + ".pinColor", valid)
            valid(not ("enterFrame" in strip and "enterBeatId" in strip), at + ".enterFrame")
            if "enterFrame" in strip:
                ef = strip["enterFrame"]
                if isinstance(ef, str):
                    valid(_is_timeref(ef), at + ".enterFrame")
                else:
                    valid(type(ef) is int and number(ef) and ef >= 0, at + ".enterFrame")
            if "enterBeatId" in strip:
                handle(strip["enterBeatId"], at + ".enterBeatId")
            strip_ids.add(strip["id"])
        valid(1 <= len(strip_ids) <= 8, path + ".strips")
        for link, at in rows(page, "links", path):
            shape(link, at, "from to", "color style")
            handle(link["from"], at + ".from")
            handle(link["to"], at + ".to")
            valid(link["from"] in strip_ids and link["to"] in strip_ids and link["from"] != link["to"], at)
            if "style" in link:
                valid(link["style"] in ("chalk", "yarn", "dashed"), at + ".style")
        targets = {"board", "all", *strip_ids}
        _validate_stage3d_events(page, path, targets, BOARD_ACTIONS,
                                 valid=valid, shape=shape, handle=handle, rows=rows, number=number)
        return

    # papercraft-notebook
    shape(page, path, "type spreads", common + " coverColor paperColor deskColor desk")
    for cfield in ("coverColor", "paperColor", "deskColor"):
        if cfield in page:
            _hex_color(page[cfield], f"{path}.{cfield}", valid)
    if "desk" in page:
        valid(page["desk"] in DESK_STYLES, path + ".desk")
    spread_ids = set()
    target_ids = {"all", "left", "right", "popup"}
    for spread, at in rows(page, "spreads", path):
        shape(spread, at, "id", "left right popup highlights stamps")
        handle(spread["id"], at + ".id")
        valid(spread["id"] not in spread_ids, at + ".id")
        spread_ids.add(spread["id"])
        target_ids.add(spread["id"])
        for side in ("left", "right"):
            if side not in spread:
                continue
            leaf = spread[side]
            lat = f"{at}.{side}"
            shape(leaf, lat, "", "heading body bullets tag accent diagram")
            for opt in ("heading", "body", "tag"):
                if opt in leaf:
                    valid(named(leaf[opt]), f"{lat}.{opt}")
            if "bullets" in leaf:
                bullets = leaf["bullets"]
                valid(isinstance(bullets, list) and len(bullets) <= 6 and all(map(named, bullets)), lat + ".bullets")
            if "diagram" in leaf:
                valid(leaf["diagram"] in ("grid", "bars", "flow", "sketch", "none"), lat + ".diagram")
        if "popup" in spread:
            pop = spread["popup"]
            pat = at + ".popup"
            shape(pop, pat, "kind", "label color accent height")
            valid(pop["kind"] in POPUP_KINDS, pat + ".kind")
            if "label" in pop:
                valid(named(pop["label"]), pat + ".label")
            if "height" in pop:
                valid(number(pop["height"]) and 0.12 <= pop["height"] <= 0.7, pat + ".height")
        hl_ids = set()
        for hl, hat in rows(spread, "highlights", at):
            shape(hl, hat, "id side", "lineIndex rect color")
            handle(hl["id"], hat + ".id")
            valid(hl["id"] not in hl_ids and hl["side"] in ("left", "right"), hat)
            if "lineIndex" in hl:
                valid(type(hl["lineIndex"]) is int and 0 <= hl["lineIndex"] <= 5, hat + ".lineIndex")
            if "rect" in hl:
                vector(hl["rect"], 4, hat + ".rect")
                rx, ry, rw, rh = hl["rect"]
                valid(0 <= rx < 1 and 0 <= ry < 1 and rw > 0 and rh > 0 and rx + rw <= 1 and ry + rh <= 1, hat + ".rect")
            hl_ids.add(hl["id"])
            target_ids.add(hl["id"])
        stamp_ids = set()
        for st, sat in rows(spread, "stamps", at):
            shape(st, sat, "id side text", "subtext at color rotateDeg")
            handle(st["id"], sat + ".id")
            valid(st["id"] not in stamp_ids and st["side"] in ("left", "right") and named(st["text"]), sat)
            if "subtext" in st:
                valid(named(st["subtext"]), sat + ".subtext")
            if "at" in st:
                vector(st["at"], 2, sat + ".at")
                valid(0.1 <= st["at"][0] <= 0.9 and 0.1 <= st["at"][1] <= 0.9, sat + ".at")
            if "rotateDeg" in st:
                valid(number(st["rotateDeg"]) and -35 <= st["rotateDeg"] <= 35, sat + ".rotateDeg")
            stamp_ids.add(st["id"])
            target_ids.add(st["id"])
    valid(1 <= len(spread_ids) <= 6, path + ".spreads")
    _validate_stage3d_events(page, path, target_ids, NOTEBOOK_ACTIONS,
                             valid=valid, shape=shape, handle=handle, rows=rows, number=number)


def _validate_semantic_events(page, path, valid_targets, *, valid, shape, handle, rows, number, timing, actions=SEMANTIC_ACTIONS):
    for event, at in rows(page, "events", path):
        shape(event, at, "action target", "frame beatId duration")
        timing(event, at)
        handle(event["target"], at+".target")
        valid(event["action"] in actions and event["target"] in valid_targets, at)
        duration = event.get("duration", 1)
        valid(type(duration) is int and number(duration) and duration > 0, at+".duration")


def _validate_semantic_header(page, path, *, valid):
    for field in ("subtitle", "badge"):
        if field in page:
            valid(named(page[field]), f"{path}.{field}")
    valid(page.get("theme", "editorial") in THEMES, path+".theme")


def _validate_semantic_page(page, path, *, valid, shape, handle, rows, vector, number, timing):
    kind = page["type"]
    common = "protectedRects title subtitle badge theme events"
    _validate_semantic_header(page, path, valid=valid)
    ids = {"title", "subtitle", "badge", "all"}

    if kind == "mechanism-flow":
        shape(page, path, "type steps", common+" direction links")
        valid(page.get("direction", "horizontal") in ("horizontal", "vertical"), path+".direction")
        step_ids = set()
        for step, at in rows(page, "steps", path):
            shape(step, at, "id label", "detail tag metric icon color")
            handle(step["id"], at+".id")
            valid(step["id"] not in step_ids and named(step["label"]), at)
            for opt in ("detail", "tag", "metric"):
                if opt in step:
                    valid(named(step[opt]), f"{at}.{opt}")
            if "icon" in step:
                valid(step["icon"] in FLOW_ICONS, at+".icon")
            step_ids.add(step["id"])
        valid(1 <= len(step_ids) <= 8, path+".steps")
        for link, at in rows(page, "links", path):
            shape(link, at, "from to", "label")
            handle(link["from"], at+".from")
            handle(link["to"], at+".to")
            valid(link["from"] in step_ids and link["to"] in step_ids and link["from"] != link["to"], at)
            if "label" in link:
                valid(named(link["label"]), at+".label")
        ids.update(step_ids)
    elif kind == "compare-matrix":
        shape(page, path, "type columns rows", common+" winner")
        col_ids = set()
        for col, at in rows(page, "columns", path):
            shape(col, at, "id label", "tag accent highlight")
            handle(col["id"], at+".id")
            valid(col["id"] not in col_ids and named(col["label"]), at)
            if "tag" in col:
                valid(named(col["tag"]), at+".tag")
            if "highlight" in col:
                valid(type(col["highlight"]) is bool, at+".highlight")
            col_ids.add(col["id"])
        valid(2 <= len(col_ids) <= 5, path+".columns")
        if "winner" in page:
            handle(page["winner"], path+".winner")
            valid(page["winner"] in col_ids, path+".winner")
        row_ids = set()
        for row, at in rows(page, "rows", path):
            shape(row, at, "id label cells", "note")
            handle(row["id"], at+".id")
            valid(row["id"] not in row_ids and row["id"] not in col_ids and named(row["label"]), at)
            if "note" in row:
                valid(named(row["note"]), at+".note")
            cells = row["cells"]
            valid(isinstance(cells, list) and len(cells) == len(col_ids), at+".cells")
            for idx, cell in enumerate(cells):
                cat = f"{at}.cells[{idx}]"
                if isinstance(cell, str):
                    valid(named(cell), cat)
                else:
                    shape(cell, cat, "text", "status")
                    valid(named(cell["text"]), cat+".text")
                    if "status" in cell:
                        valid(cell["status"] in CELL_STATUS, cat+".status")
            row_ids.add(row["id"])
        valid(1 <= len(row_ids) <= 6, path+".rows")
        ids.update(col_ids | row_ids)
    elif kind == "data-chart":
        shape(page, path, "type series", common+" chartKind unit baseline callout")
        valid(page.get("chartKind", "bar") in ("bar", "horizontal-bar", "line", "donut"), path+".chartKind")
        if "unit" in page:
            valid(named(page["unit"]), path+".unit")
        item_ids = set()
        for item, at in rows(page, "series", path):
            shape(item, at, "id label value", "color note highlight")
            handle(item["id"], at+".id")
            valid(item["id"] not in item_ids and named(item["label"]) and number(item["value"]), at)
            if "note" in item:
                valid(named(item["note"]), at+".note")
            if "highlight" in item:
                valid(type(item["highlight"]) is bool, at+".highlight")
            item_ids.add(item["id"])
        valid(1 <= len(item_ids) <= 10, path+".series")
        if "baseline" in page:
            base = page["baseline"]
            shape(base, path+".baseline", "label value")
            valid(named(base["label"]) and number(base["value"]), path+".baseline")
        if "callout" in page:
            callout = page["callout"]
            shape(callout, path+".callout", "label", "value target")
            valid(named(callout["label"]), path+".callout.label")
            if "value" in callout:
                valid(named(callout["value"]), path+".callout.value")
            if "target" in callout:
                handle(callout["target"], path+".callout.target")
                valid(callout["target"] in item_ids, path+".callout.target")
            ids.add("callout")
        ids.update(item_ids)
    elif kind == "anatomy-zoom":
        shape(page, path, "type subject callouts", common)
        subject = page["subject"]
        sat = path+".subject"
        shape(subject, sat, "title", "subtitle uri parts")
        valid(named(subject["title"]), sat+".title")
        if "subtitle" in subject:
            valid(named(subject["subtitle"]), sat+".subtitle")
        part_ids = set()
        for part, at in rows(subject, "parts", sat):
            shape(part, at, "id label box", "color")
            handle(part["id"], at+".id")
            valid(part["id"] not in part_ids and named(part["label"]), at)
            vector(part["box"], 4, at+".box")
            x, y, w, h = part["box"]
            valid(0 <= x < 1 and 0 <= y < 1 and w > 0 and h > 0 and x+w <= 1 and y+h <= 1, at+".box")
            part_ids.add(part["id"])
        valid(len(part_ids) <= 8, sat+".parts")
        call_ids = set()
        for callout, at in rows(page, "callouts", path):
            shape(callout, at, "id label anchor", "detail side partId color")
            handle(callout["id"], at+".id")
            valid(callout["id"] not in call_ids and named(callout["label"]), at)
            vector(callout["anchor"], 2, at+".anchor")
            ax, ay = callout["anchor"]
            valid(0 <= ax <= 1 and 0 <= ay <= 1, at+".anchor")
            if "detail" in callout:
                valid(named(callout["detail"]), at+".detail")
            if "side" in callout:
                valid(callout["side"] in ("left", "right"), at+".side")
            if "partId" in callout:
                handle(callout["partId"], at+".partId")
                valid(callout["partId"] in part_ids, at+".partId")
            call_ids.add(callout["id"])
        valid(1 <= len(call_ids) <= 6, path+".callouts")
        ids.update({"subject"} | part_ids | call_ids)
    elif kind == "timeline-story":
        shape(page, path, "type milestones", common+" orientation")
        valid(page.get("orientation", "horizontal") in ("horizontal", "stepped"), path+".orientation")
        mile_ids = set()
        for item, at in rows(page, "milestones", path):
            shape(item, at, "id time label", "detail tag metric color")
            handle(item["id"], at+".id")
            valid(item["id"] not in mile_ids and named(item["time"]) and named(item["label"]), at)
            for opt in ("detail", "tag", "metric"):
                if opt in item:
                    valid(named(item[opt]), f"{at}.{opt}")
            mile_ids.add(item["id"])
        valid(1 <= len(mile_ids) <= 7, path+".milestones")
        ids.update(mile_ids)
    elif kind == "artifact-diff":
        shape(page, path, "type before after", common+" summary")
        if "summary" in page:
            valid(named(page["summary"]), path+".summary")
            ids.add("summary")
        line_ids = {"before", "after"}
        for side in ("before", "after"):
            panel = page[side]
            pat = f"{path}.{side}"
            shape(panel, pat, "label lines", "tag")
            valid(named(panel["label"]), pat+".label")
            if "tag" in panel:
                valid(named(panel["tag"]), pat+".tag")
            count = 0
            for idx, line in enumerate(panel["lines"] if isinstance(panel.get("lines"), list) else ()):
                lat = f"{pat}.lines[{idx}]"
                valid(isinstance(line, dict), lat)
                shape(line, lat, "text", "id kind")
                valid(named(line["text"]), lat+".text")
                if "id" in line:
                    handle(line["id"], lat+".id")
                    valid(line["id"] not in line_ids, lat+".id")
                    line_ids.add(line["id"])
                if "kind" in line:
                    valid(line["kind"] in DIFF_KINDS, lat+".kind")
                count += 1
            valid(isinstance(panel.get("lines"), list) and 1 <= count <= 12, pat+".lines")
        ids.update(line_ids)

    _validate_semantic_events(page, path, ids, valid=valid, shape=shape, handle=handle,
                              rows=rows, number=number, timing=timing)


def _is_evidence_timeref(value):
    return isinstance(value, str) and len(value) <= 224 and bool(_EVIDENCE_TIMEREF.fullmatch(value))


def _is_evidence_color(value):
    return named(value) and bool(_EVIDENCE_HEX.fullmatch(value))


def _validate_evidence_inset(page, path, common, *, valid, shape, handle, rows, vector, number):
    shape(page, path, "type uri", common+" keys layout bounds fit camera spotlights annotations showBadge")
    layout = page.get("layout", "inset")
    valid(layout in ("inset", "full"), path+".layout")
    if "fit" in page:
        valid(page["fit"] in ("cover", "contain"), path+".fit")
    if "showBadge" in page:
        valid(type(page["showBadge"]) is bool, path+".showBadge")
    if layout == "inset" or "bounds" in page:
        bounds = page.get("bounds")
        vector(bounds, 4, path+".bounds")
        x, y, w, h = bounds
        if layout == "full":
            valid(bounds == [0, 0, 1920, 1080], path+".bounds")
        else:
            valid(480 <= w <= 864 and 240 <= h <= 480 and 0 <= x <= 1920-w and 0 <= y <= 864-h
                  and min(x, 1920-x-w) <= 120 and min(y, 864-y-h) <= 120, path+".bounds")

    def check_key_time(item, at):
        valid(("frame" in item) != ("beatId" in item), at+".frame")
        if "beatId" in item:
            handle(item["beatId"], at+".beatId")
        else:
            fr = item["frame"]
            valid((type(fr) is int and number(fr) and fr >= 0) or _is_evidence_timeref(fr), at+".frame")

    def check_span_time(item, at):
        valid("span" in item or "beatId" in item, at+".span")
        if "beatId" in item:
            handle(item["beatId"], at+".beatId")
        if "duration" in item:
            valid("beatId" in item and "span" not in item, at+".duration")
            dur = item["duration"]
            valid(type(dur) is int and number(dur) and dur > 0, at+".duration")
        if "span" in item:
            pair = item["span"]
            valid(isinstance(pair, list) and len(pair) == 2, at+".span")
            for idx, endpoint in enumerate(pair):
                ep = f"{at}.span[{idx}]"
                valid((type(endpoint) is int and number(endpoint) and endpoint >= 0)
                      or _is_evidence_timeref(endpoint), ep)
            if type(pair[0]) is int and type(pair[1]) is int:
                valid(pair[0] < pair[1], at+".span")

    def check_fade(item, at):
        for field in ("enterFrames", "exitFrames"):
            if field in item:
                v = item[field]
                valid(type(v) is int and 0 <= v <= 60, f"{at}.{field}")

    def check_video_rect(rect, at):
        vector(rect, 4, at)
        rx, ry, rw, rh = rect
        valid(rx >= 0 and ry >= 0 and rw > 0 and rh > 0, at)

    def check_video_point(pt, at):
        vector(pt, 2, at)
        valid(pt[0] >= 0 and pt[1] >= 0, at)

    def check_screen_pos(pos, at):
        vector(pos, 2, at)
        valid(0 <= pos[0] <= 1920 and 0 <= pos[1] <= 1080, at)

    for key, at in rows(page, "keys", path):
        shape(key, at, "sourceFrame", "frame beatId hold")
        check_key_time(key, at)
        valid(type(key["sourceFrame"]) is int and 0 <= key["sourceFrame"] < MAX_CLIP_FRAMES, at+".sourceFrame")
        if "hold" in key:
            valid(type(key["hold"]) is bool, at+".hold")

    for key, at in rows(page, "camera", path):
        shape(key, at, "", "frame beatId roi focus zoom ease clamp dim dimColor radius")
        check_key_time(key, at)
        has_roi = "roi" in key
        has_focus = "focus" in key
        has_zoom = "zoom" in key
        valid(has_roi != (has_focus or has_zoom), at+".roi")
        if has_roi:
            check_video_rect(key["roi"], at+".roi")
        else:
            if has_focus:
                check_video_point(key["focus"], at+".focus")
            if has_zoom:
                z = key["zoom"]
                valid(number(z) and 1 <= z <= 8, at+".zoom")
        if "ease" in key:
            valid(key["ease"] in EVIDENCE_EASES, at+".ease")
        if "clamp" in key:
            valid(type(key["clamp"]) is bool, at+".clamp")
        if "dim" in key:
            valid(number(key["dim"]) and 0 <= key["dim"] <= 0.92, at+".dim")
        if "dimColor" in key:
            valid(_is_evidence_color(key["dimColor"]), at+".dimColor")
        if "radius" in key:
            valid(number(key["radius"]) and 0 <= key["radius"] <= 400, at+".radius")

    spot_ids = set()
    for spot, at in rows(page, "spotlights", path):
        shape(spot, at, "id", "span beatId duration shape rect center radius dim dimColor borderColor borderWidth enterFrames exitFrames")
        handle(spot["id"], at+".id")
        valid(spot["id"] not in spot_ids, at+".id")
        spot_ids.add(spot["id"])
        check_span_time(spot, at)
        check_fade(spot, at)
        kind = spot.get("shape", "rect")
        valid(kind in ("rect", "circle"), at+".shape")
        if kind == "rect":
            valid("rect" in spot and "center" not in spot, at+".rect")
            check_video_rect(spot["rect"], at+".rect")
            if "radius" in spot:
                valid(number(spot["radius"]) and 0 <= spot["radius"] <= 400, at+".radius")
        else:
            valid("center" in spot and "radius" in spot and "rect" not in spot, at+".center")
            check_video_point(spot["center"], at+".center")
            valid(number(spot["radius"]) and spot["radius"] > 0, at+".radius")
        if "dim" in spot:
            valid(number(spot["dim"]) and 0 < spot["dim"] <= 0.92, at+".dim")
        for cf in ("dimColor", "borderColor"):
            if cf in spot:
                valid(_is_evidence_color(spot[cf]), f"{at}.{cf}")
        if "borderWidth" in spot:
            valid(number(spot["borderWidth"]) and 0 <= spot["borderWidth"] <= 16, at+".borderWidth")
    valid(len(spot_ids) <= 32, path+".spotlights")

    ann_ids = set()
    for ann, at in rows(page, "annotations", path):
        ak = ann.get("kind")
        valid(ak in EVIDENCE_ANNOTATION_KINDS, at+".kind")
        base_opt = "span beatId duration color lineWidth enterFrames exitFrames"
        if ak == "box":
            shape(ann, at, "id kind rect", base_opt+" label radius fillAlpha style")
            check_video_rect(ann["rect"], at+".rect")
            if "label" in ann:
                valid(named(ann["label"]), at+".label")
            if "radius" in ann:
                valid(number(ann["radius"]) and 0 <= ann["radius"] <= 120, at+".radius")
            if "fillAlpha" in ann:
                valid(number(ann["fillAlpha"]) and 0 <= ann["fillAlpha"] <= 0.5, at+".fillAlpha")
            if "style" in ann:
                valid(ann["style"] in ("solid", "dashed", "corners"), at+".style")
        elif ak == "circle":
            shape(ann, at, "id kind center radius", base_opt+" label fillAlpha style")
            check_video_point(ann["center"], at+".center")
            rad = ann["radius"]
            if isinstance(rad, list):
                vector(rad, 2, at+".radius")
                valid(rad[0] > 0 and rad[1] > 0, at+".radius")
            else:
                valid(number(rad) and rad > 0, at+".radius")
            if "label" in ann:
                valid(named(ann["label"]), at+".label")
            if "fillAlpha" in ann:
                valid(number(ann["fillAlpha"]) and 0 <= ann["fillAlpha"] <= 0.5, at+".fillAlpha")
            if "style" in ann:
                valid(ann["style"] in ("solid", "dashed", "pulse"), at+".style")
        elif ak == "arrow":
            shape(ann, at, "id kind from to", base_opt+" curve headSize label")
            check_video_point(ann["from"], at+".from")
            check_video_point(ann["to"], at+".to")
            valid(ann["from"] != ann["to"], at+".to")
            if "curve" in ann:
                valid(number(ann["curve"]) and -1 <= ann["curve"] <= 1, at+".curve")
            if "headSize" in ann:
                valid(number(ann["headSize"]) and 8 <= ann["headSize"] <= 48, at+".headSize")
            if "label" in ann:
                valid(named(ann["label"]), at+".label")
        elif ak == "callout":
            shape(ann, at, "id kind anchor text", base_opt+" detail offset position background textColor")
            check_video_point(ann["anchor"], at+".anchor")
            valid(named(ann["text"]), at+".text")
            if "detail" in ann:
                valid(named(ann["detail"]), at+".detail")
            if "offset" in ann:
                vector(ann["offset"], 2, at+".offset")
            if "position" in ann:
                check_screen_pos(ann["position"], at+".position")
            for cf in ("background", "textColor"):
                if cf in ann:
                    valid(_is_evidence_color(ann[cf]), f"{at}.{cf}")
        elif ak == "loupe":
            shape(ann, at, "id kind target sourceRadius", base_opt+" magnification displayRadius offset position label crosshair")
            check_video_point(ann["target"], at+".target")
            valid(number(ann["sourceRadius"]) and ann["sourceRadius"] > 0, at+".sourceRadius")
            if "magnification" in ann:
                valid(number(ann["magnification"]) and 1.2 <= ann["magnification"] <= 6, at+".magnification")
            if "displayRadius" in ann:
                valid(number(ann["displayRadius"]) and 48 <= ann["displayRadius"] <= 260, at+".displayRadius")
            if "offset" in ann:
                vector(ann["offset"], 2, at+".offset")
            if "position" in ann:
                check_screen_pos(ann["position"], at+".position")
            if "label" in ann:
                valid(named(ann["label"]), at+".label")
            if "crosshair" in ann:
                valid(type(ann["crosshair"]) is bool, at+".crosshair")
        elif ak == "step-badge":
            shape(ann, at, "id kind anchor step", base_opt+" label size placement textColor")
            check_video_point(ann["anchor"], at+".anchor")
            valid(type(ann["step"]) is int and 1 <= ann["step"] <= 99, at+".step")
            if "label" in ann:
                valid(named(ann["label"]), at+".label")
            if "size" in ann:
                valid(number(ann["size"]) and 22 <= ann["size"] <= 64, at+".size")
            if "placement" in ann:
                valid(ann["placement"] in EVIDENCE_PLACEMENTS, at+".placement")
            if "textColor" in ann:
                valid(_is_evidence_color(ann["textColor"]), at+".textColor")
        handle(ann["id"], at+".id")
        valid(ann["id"] not in ann_ids, at+".id")
        ann_ids.add(ann["id"])
        check_span_time(ann, at)
        check_fade(ann, at)
        if "lineWidth" in ann:
            valid(number(ann["lineWidth"]) and 1 <= ann["lineWidth"] <= 16, at+".lineWidth")
    valid(len(ann_ids) <= 64, path+".annotations")


def validate_page(page, path, *, valid, shape, handle, rows, vector, number):
    kind = page.get("type")
    common = "protectedRects title"
    if "title" in page:
        valid(named(page["title"]), path+".title")

    def timing(event, at):
        valid(("frame" in event) != ("beatId" in event), at+".frame")
        if "beatId" in event:
            handle(event["beatId"], at+".beatId")
        else:
            frame = event["frame"]
            valid(type(frame) is int and number(frame) and frame >= 0, at+".frame")

    if kind in SEMANTIC_TYPES:
        _validate_semantic_page(page, path, valid=valid, shape=shape, handle=handle,
                                rows=rows, vector=vector, number=number, timing=timing)
        return
    if kind == "custom-gsap":
        shape(page, path, "type uri", common+" subtitle assets config events")
        if "subtitle" in page:
            valid(named(page["subtitle"]), path+".subtitle")
        if "assets" in page:
            assets = page["assets"]
            valid(isinstance(assets, dict) and len(assets) <= 32, path+".assets")
            for alias, uri in assets.items():
                handle(alias, f"{path}.assets.{alias}")
                valid(named(uri) and bool(URI.fullmatch(uri)), f"{path}.assets.{alias}")
        if "config" in page:
            valid(isinstance(page["config"], dict), path+".config")
        for event, at in rows(page, "events", path):
            shape(event, at, "action target", "frame beatId duration")
            timing(event, at)
            handle(event["target"], at+".target")
            valid(event["action"] in (*SEMANTIC_ACTIONS, "custom"), at+".action")
            duration = event.get("duration", 1)
            valid(type(duration) is int and number(duration) and duration > 0, at+".duration")
        return
    if kind == "evidence-inset":
        _validate_evidence_inset(page, path, common, valid=valid, shape=shape, handle=handle,
                                 rows=rows, vector=vector, number=number)
        return
    if kind in STAGE3D_TYPES:
        _validate_stage3d_page(page, path, valid=valid, shape=shape, handle=handle,
                               rows=rows, vector=vector, number=number)
        return
    if kind == "custom-stage3d":
        shape(page, path, "type uri", common + " subtitle lighting props assets config events")
        if "subtitle" in page:
            valid(named(page["subtitle"]), path + ".subtitle")
        valid(page.get("lighting", "dusk") in LIGHTING_PRESETS, path + ".lighting")
        if "props" in page:
            plist = page["props"]
            valid(isinstance(plist, list) and len(plist) <= 16, path + ".props")
            for idx, pid in enumerate(plist):
                handle(pid, f"{path}.props[{idx}]")
        if "assets" in page:
            assets = page["assets"]
            valid(isinstance(assets, dict) and len(assets) <= 32, path + ".assets")
            for alias, uri in assets.items():
                handle(alias, f"{path}.assets.{alias}")
                valid(named(uri) and bool(URI.fullmatch(uri)), f"{path}.assets.{alias}")
        if "config" in page:
            valid(isinstance(page["config"], dict), path + ".config")
        for event, at in rows(page, "events", path):
            shape(event, at, "action target", "frame beatId duration amount")
            _timing_3d(event, at, valid=valid, handle=handle, number=number)
            handle(event["target"], at + ".target")
            valid(event["action"] in STAGE3D_ACTIONS, at + ".action")
            duration = event.get("duration", 1)
            valid(type(duration) is int and number(duration) and duration > 0, at + ".duration")
            if "amount" in event:
                valid(number(event["amount"]) and 0 <= event["amount"] <= 2, at + ".amount")
        return
    if kind == "diorama-3d":
        shape(page, path, "type nodes camera", common + " subtitle lighting desk callouts events")
        if "subtitle" in page:
            valid(named(page["subtitle"]), path + ".subtitle")
        valid(page.get("lighting", "dusk") in LIGHTING_PRESETS, path + ".lighting")
        if "desk" in page:
            valid(page["desk"] in DESK_STYLES, path + ".desk")
        valid(page["camera"] and page["nodes"] and isinstance(page["nodes"], list)
              and len(page["nodes"]) <= 8, path)
        _validate_camera_3d(page, path, valid=valid, shape=shape, handle=handle,
                            rows=rows, vector=vector, number=number, required=True)
        ids = set()
        part_ids_by_node = {}
        all_targets = {"all", "scene"}
        for node, at in rows(page, "nodes", path):
            shape(node, at, "id prop at keys", "label explode")
            handle(node["id"], at + ".id")
            handle(node["prop"], at + ".prop")
            valid(node["id"] not in ids and node["keys"] and named(node.get("label", "x")), at)
            ids.add(node["id"])
            all_targets.add(node["id"])
            vector(node["at"], 3, at + ".at")
            part_ids = set()
            if "explode" in node:
                ex = node["explode"]
                eat = at + ".explode"
                shape(ex, eat, "", "vector distance parts")
                if "vector" in ex:
                    vector(ex["vector"], 3, eat + ".vector")
                if "distance" in ex:
                    valid(number(ex["distance"]) and 0 <= ex["distance"] <= 2.5, eat + ".distance")
                for part, pat in rows(ex, "parts", eat):
                    shape(part, pat, "id offset", "meshName label color")
                    handle(part["id"], pat + ".id")
                    valid(part["id"] not in part_ids, pat + ".id")
                    vector(part["offset"], 3, pat + ".offset")
                    if "meshName" in part:
                        valid(named(part["meshName"]), pat + ".meshName")
                    if "label" in part:
                        valid(named(part["label"]), pat + ".label")
                    part_ids.add(part["id"])
                    all_targets.add(part["id"])
                valid(len(part_ids) <= 12, eat + ".parts")
            part_ids_by_node[node["id"]] = part_ids
            for key, here in rows(node, "keys", at):
                shape(key, here, "yaw", "frame beatId section explode lift scale highlight")
                _timing_3d(key, here, valid=valid, handle=handle, number=number)
                valid(number(key["yaw"]) and number(key.get("section", 0))
                      and 0 <= key.get("section", 0) <= 1, here)
                if "explode" in key:
                    valid(number(key["explode"]) and 0 <= key["explode"] <= 1, here + ".explode")
                if "lift" in key:
                    valid(number(key["lift"]) and -1 <= key["lift"] <= 2, here + ".lift")
                if "scale" in key:
                    valid(number(key["scale"]) and 0.1 <= key["scale"] <= 4, here + ".scale")
                if "highlight" in key:
                    valid(number(key["highlight"]) and 0 <= key["highlight"] <= 1, here + ".highlight")
        callout_ids = set()
        for callout, cat in rows(page, "callouts", path):
            shape(callout, cat, "id nodeId label",
                  "partId localAnchor detail side color badge enterFrame enterBeatId")
            handle(callout["id"], cat + ".id")
            handle(callout["nodeId"], cat + ".nodeId")
            valid(callout["id"] not in callout_ids and callout["nodeId"] in ids and named(callout["label"]), cat)
            if "partId" in callout:
                handle(callout["partId"], cat + ".partId")
                valid(callout["partId"] in part_ids_by_node[callout["nodeId"]], cat + ".partId")
            if "localAnchor" in callout:
                vector(callout["localAnchor"], 3, cat + ".localAnchor")
            for opt in ("detail", "badge"):
                if opt in callout:
                    valid(named(callout[opt]), f"{cat}.{opt}")
            if "side" in callout:
                valid(callout["side"] in ("left", "right", "auto"), cat + ".side")
            valid(not ("enterFrame" in callout and "enterBeatId" in callout), cat + ".enterFrame")
            if "enterFrame" in callout:
                ef = callout["enterFrame"]
                if isinstance(ef, str):
                    valid(_is_timeref(ef), cat + ".enterFrame")
                else:
                    valid(type(ef) is int and number(ef) and ef >= 0, cat + ".enterFrame")
            if "enterBeatId" in callout:
                handle(callout["enterBeatId"], cat + ".enterBeatId")
            callout_ids.add(callout["id"])
            all_targets.add(callout["id"])
        valid(len(callout_ids) <= 8, path + ".callouts")
        _validate_stage3d_events(page, path, all_targets, DIORAMA_ACTIONS,
                                 valid=valid, shape=shape, handle=handle, rows=rows, number=number)
        return
    if kind == "save-card":
        shape(page, path, "type title", "points protectedRects channel subtitle badge footer theme accent events")
        points = page.get("points", [])
        valid(isinstance(points, list) and len(points) <= 3 and all(map(named, points)), path+".points")
        if "channel" in page:
            valid(page["channel"] in ("dom", "canvas"), path+".channel")
        _validate_semantic_header(page, path, valid=valid)
        if "footer" in page:
            valid(named(page["footer"]), path+".footer")
        targets = {"title", "subtitle", "badge", "footer", "all", *(f"point-{i}" for i in range(len(points)))}
        _validate_semantic_events(page, path, targets, valid=valid, shape=shape, handle=handle,
                                  rows=rows, number=number, timing=timing)
        return
    actions = {
        "window-extrude": ("insert", "extrude"),
        "drawer": ("open", "close", "store", "retrieve", "draw", "place", "stamp", "sweep"),
        "cutter": ("insert", "cut"),
        "sim-ui": ("point", "click", "scroll", "error", "retry", "undo", "input"),
    }
    if kind == "desk-machine":
        shape(page, path, "type mode strips events", common+" capacity")
        mode = page["mode"]
        valid(isinstance(mode, str) and mode in actions and mode != "sim-ui", path+".mode")
        limit = page.get("capacity", 3)
        valid(type(limit) is int and 1 <= limit <= 4, path+".capacity")
        group = "strips"
    elif kind == "blueprint-board":
        shape(page, path, "type nodes", common+" links board")
        valid(page.get("board", "chalkboard") in ("chalkboard", "cork"), path+".board")
        group = "nodes"
    else:
        valid(kind == "sim-ui", path+".type")
        shape(page, path, "type nodes events", common)
        mode, group = kind, "nodes"

    ids = set()
    for node, at in rows(page, group, path):
        extra = {"blueprint-board": " keys", "desk-machine": "", "sim-ui": " kind bounds"}[kind]
        shape(node, at, "id text"+extra, "color")
        handle(node["id"], at+".id")
        valid(node["id"] not in ids and named(node["text"]), at)
        ids.add(node["id"])
        if kind == "blueprint-board":
            valid(node["keys"], at+".keys")
            for key, here in rows(node, "keys", at):
                shape(key, here, "bounds", "frame beatId")
                timing(key, here)
                vector(key["bounds"], 4, here+".bounds")
                valid(min(key["bounds"][2:]) > 0, here+".bounds")
        if kind == "sim-ui":
            valid(node["kind"] in ("chat", "setting", "card", "toast", "input"), at+".kind")
            vector(node["bounds"], 4, at+".bounds")
            valid(min(node["bounds"][2:]) > 0, at+".bounds")
    valid(ids, path+"."+group)
    for link, at in rows(page, "links", path):
        shape(link, at, "from to")
        for key in link:
            handle(link[key], at+"."+key)
            valid(link[key] in ids, at+"."+key)
    for event, at in rows(page, "events", path):
        shape(event, at, "action target", "frame beatId duration text dy")
        timing(event, at)
        handle(event["target"], at+".target")
        valid(event["action"] in actions[mode] and event["target"] in ids, at)
        duration = event.get("duration", 1)
        valid(type(duration) is int and number(duration) and duration > 0, at+".duration")
        if event["action"] == "scroll":
            valid(number(event.get("dy")), at+".dy")
        if event["action"] == "input" or "text" in event:
            valid(named(event.get("text")), at+".text")
