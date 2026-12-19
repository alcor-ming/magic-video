"""Closed public page templates and custom offline GSAP scenes. Spatial coordinates use 1920 x 1080."""
from contracts.assets.model import URI
from contracts.generation.canonical import named

THEMES = ("editorial", "studio-dark", "blueprint")
SEMANTIC_ACTIONS = ("reveal", "focus", "highlight", "compare", "zoom", "advance", "diff", "morph", "pop", "stamp", "point")
FLOW_ICONS = ("input", "process", "filter", "model", "output", "check", "spark", "clock", "layers")
CELL_STATUS = ("good", "warn", "bad", "neutral")
DIFF_KINDS = ("context", "added", "removed", "changed")
SEMANTIC_TYPES = ("mechanism-flow", "compare-matrix", "data-chart", "anatomy-zoom", "timeline-story", "artifact-diff")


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
        shape(page, path, "type uri", common+" keys layout bounds")
        layout = page.get("layout", "inset")
        valid(layout in ("inset", "full"), path+".layout")
        if layout == "inset" or "bounds" in page:
            bounds = page.get("bounds")
            vector(bounds, 4, path+".bounds")
            x, y, w, h = bounds
            if layout == "full":
                valid(bounds == [0, 0, 1920, 1080], path+".bounds")
            else:
                valid(480 <= w <= 864 and 240 <= h <= 480 and 0 <= x <= 1920-w and 0 <= y <= 864-h
                      and min(x, 1920-x-w) <= 120 and min(y, 864-y-h) <= 120, path+".bounds")
        for key, at in rows(page, "keys", path):
            shape(key, at, "sourceFrame", "frame beatId")
            timing(key, at)
            valid(type(key["sourceFrame"]) is int and 0 <= key["sourceFrame"] < 150, at+".sourceFrame")
        return
    if kind == "diorama-3d":
        shape(page, path, "type nodes camera", common+" lighting")
        valid(page.get("lighting", "dusk") in ("day", "dusk", "night"), path+".lighting")
        valid(page["camera"] and page["nodes"] and isinstance(page["nodes"], list)
              and len(page["nodes"]) <= 8, path)
        for key, at in rows(page, "camera", path):
            shape(key, at, "eye aim fovY", "frame beatId")
            timing(key, at)
            vector(key["eye"], 3, at+".eye")
            vector(key["aim"], 3, at+".aim")
            valid(key["eye"] != key["aim"] and number(key["fovY"]) and 10 <= key["fovY"] <= 85, at)
        ids = set()
        for node, at in rows(page, "nodes", path):
            shape(node, at, "id prop at keys", "label")
            handle(node["id"], at+".id")
            handle(node["prop"], at+".prop")
            valid(node["id"] not in ids and node["keys"] and named(node.get("label", "x")), at)
            ids.add(node["id"])
            vector(node["at"], 3, at+".at")
            for key, here in rows(node, "keys", at):
                shape(key, here, "yaw", "frame beatId section")
                timing(key, here)
                valid(number(key["yaw"]) and number(key.get("section", 0))
                      and 0 <= key.get("section", 0) <= 1, here)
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
