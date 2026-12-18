"""Compile exclusive transition windows and the stage's piecewise clock."""
from bisect import bisect_right
from fractions import Fraction
from math import ceil

from .timebase import fields, identifier, integer, LIMIT


def ease(show, path, key):
    if key.get("ease", "smoothstep") not in ("smoothstep", "quintic", "hermite"):
        show.fail(path+".ease", "unknown easing")


def transitions(show, clock, plan, action_paths=None):
    edits, stage = plan["edit"], plan["stage"]
    props = {n["id"] for n in stage["nodes"] if plan["assets"][n["asset"]]["kind"] == "prop"}
    occupied, entrance = 0, None
    pauses = []
    for i, entry in enumerate(edits):
        start, end = entry["span"]
        page = entry["primarySurface"]["kind"] == "Page"
        if page:
            pauses.append([start, end])
        previous = edits[i-1] if i else None
        old_page = bool(previous and previous["primarySurface"]["kind"] == "Page")
        if not old_page:
            entrance = None
        if "via" not in entry:
            continue
        at, via = f"$.edit[{i}].via", entry["via"]
        fields(show, at, via, "kind span", "carrier path")
        kind = via["kind"]
        a, b = via["span"] = clock.span(via["span"], at+".span")
        if kind == "cut":
            fields(show, at, via, "kind span")
        elif kind not in ("portal", "disc", "flat-to-depth"):
            show.fail(at+".kind", "unknown transition")
        elif a < ceil(Fraction(5, 2)*clock.fps):
            show.fail(at+".span", "slow transition in opening 2.5s")
        if not i or not (previous["span"][0] <= a <= start <= b <= end):
            show.fail(at+".span", "expected one adjacent cut")
        if kind == "cut":
            continue
        if a < occupied or b-a < 2:
            show.fail(at+".span", "overlapping or too short transition")
        occupied = b
        if kind == "disc":
            fields(show, at, via, "kind span")
            if not (old_page or page):
                show.fail(at, "disc needs a page")
            continue
        path = via.setdefault("path", {})
        here = at+".path"
        if kind == "flat-to-depth":
            fields(show, at, via, "kind span path")
            fields(show, here, path, "", "holdFrames W fov shift ease")
            hold = integer(show, here+".holdFrames", path.setdefault("holdFrames", 1), 1)
            if page or a != start or hold+2 > b-a:
                show.fail(at+".span", "invalid flat hold on entering stage")
            for key, limit in (("W", LIMIT), ("fov", 180), ("shift", 2)):
                if key in path:
                    value = path[key]
                    if type(value) not in (int, float) or not (-limit if key == "shift" else 0) < value < limit:
                        show.fail(here+"."+key, "invalid lens")
            ease(show, here, path)
            continue
        fields(show, at, via, "kind span carrier path")
        carrier = via["carrier"]
        if not isinstance(carrier, str) or carrier.count(".") != 1 or carrier.split(".")[0] not in props:
            show.fail(at+".carrier", "expected prop.surface")
        identifier(show, at+".carrier", carrier.split(".")[1])
        if page == old_page or (start-a if page else b-start) < 2:
            show.fail(at, "portal requires A and B with stage motion")
        fields(show, here, path, "mode", "yawDeg baseDeltaDeg openDeg ease prerollFrames postrollFrames")
        if path["mode"] not in ("pivot", "approach", "reverse"):
            show.fail(here+".mode", "unknown path")
        for key in ("yawDeg", "baseDeltaDeg", "openDeg"):
            if key in path:
                value = path[key]
                if type(value) not in (int, float) or not (-360 <= value <= 360) or (
                        key == "openDeg" and not 0 <= value <= 180):
                    show.fail(here+"."+key, "invalid angle")
        ease(show, here, path)
        if path["mode"] == "reverse":
            fields(show, here, path, "mode", "postrollFrames")
            if page or not entrance or entrance["carrier"] != carrier:
                show.fail(at+".carrier", "unmatched reverse carrier")
            via["motion"] = {k: v for k, v in entrance["path"].items() if k != "prerollFrames"}
        source = entry if page else previous
        surf = source["primarySurface"]
        last = surf["sourceIn"] + source["span"][1]-source["span"][0]-1
        for key, limit in (("prerollFrames", surf["sourceIn"] if page else -1),
                           ("postrollFrames", plan["assets"][surf["cardId"]]["frames"]-1-last if not page else -1)):
            if key in path and integer(show, here+"."+key, path[key]) > limit:
                show.fail(here+"."+key, "page source overflow")
        if page:
            entrance = via
        pauses.append([a, b])
    if stage.get("clock") == "holdOnPage":
        compile_holds(show, plan, pauses, action_paths)


def compile_holds(show, plan, pauses, action_paths=None):
    stage = plan["stage"]
    hold = stage["hold"] = []
    for left, right in sorted(pauses):
        if hold and hold[-1][1] >= left:
            hold[-1][1] = max(hold[-1][1], right)
        else:
            hold.append([left, right])
    prefix = stage["prefix"] = [0]
    for left, right in hold:
        prefix.append(prefix[-1]+right-left)
    def mapped(n, at):
        j = bisect_right(hold, [n, LIMIT])
        if j and hold[j-1][0] < n < hold[j-1][1]:
            show.fail(at, "key inside stage pause")
        return n-prefix[j]+(max(0, hold[j-1][1]-n) if j else 0)
    def keys(rows, at):
        last = -1
        for j, key in enumerate(rows):
            path = f"{at}[{j}].frame"
            key["frame"] = mapped(key["frame"], path)
            if key["frame"] <= last:
                show.fail(path, "colliding stage keys")
            last = key["frame"]
    keys(plan["camera"], "$.camera")
    keys(plan["lighting"], "$.lighting")
    for i, (target, action) in enumerate(stage["actions"].items()):
        paths = (action_paths or {}).get(target)
        if "keys" in action:
            at = paths[0] if paths else f"$.stage.actions[{i}]"
            keys(action["keys"], at + ".keys")
        else:
            events = action["events"] if "events" in action else [action]
            for j, event in enumerate(events):
                at = paths[j] if paths and j < len(paths) else f"$.stage.actions[{i}]"
                event["span"] = [mapped(n, at + ".span") for n in event["span"]]
                if event["span"][0] >= event["span"][1]:
                    show.fail(at + ".span", "colliding stage action")
                if j and event["span"][0] < events[j - 1]["span"][1]:
                    show.fail(at + ".span", "overlapping or out-of-order channel action")
