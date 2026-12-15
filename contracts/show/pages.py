"""Closed public page templates. Spatial coordinates use the 1920 x 1080 design plane."""
from contracts.generation.canonical import named


def validate_page(page, path, *, valid, shape, handle, rows, vector, number):
    kind = page.get("type")
    common = "protectedRects title"
    if "title" in page:
        valid(named(page["title"]), path+".title")
    if kind == "save-card":
        shape(page, path, "type title", "points protectedRects")
        points = page.get("points", [])
        valid(isinstance(points, list) and len(points) <= 3 and all(map(named, points)), path+".points")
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

    def timing(event, at):
        valid(("frame" in event) != ("beatId" in event), at+".frame")
        if "beatId" in event:
            handle(event["beatId"], at+".beatId")
        else:
            frame = event["frame"]
            valid(type(frame) is int and number(frame) and frame >= 0, at+".frame")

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
