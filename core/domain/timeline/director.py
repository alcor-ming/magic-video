from math import ceil

from .timebase import fields, identifier, integer, rows


def shell(show, speakers, item, path):
    if item is False:
        return None
    fields(show, path, item, "shellRef left right")
    for key in item:
        identifier(show, path+"."+key, item[key])
    for side in ("left", "right"):
        if speakers.get(item[side]) != side:
            show.fail(path+"."+side, "unknown speaker or wrong side")
    return item


def shell_runs(edit, fps):
    runs = []
    for side in ("left", "right"):
        previous = None
        for segment in edit:
            if "shell" not in segment:
                previous = None
                continue
            who = segment["shell"][side]
            start, end = segment["span"]
            if previous and previous["speakerId"] == who:
                previous["span"][1] = end
            else:
                previous = dict(side=side, speakerId=who, span=[start, end])
                runs.append(previous)
    for run in runs:
        start, end = run["span"]
        duration = min((end-start)//2, ceil(fps/5))
        run.update(enter=[start, start+duration], exit=[end-duration, end])
    return runs


CHAIN = ("draw", "place", "stamp", "sweep")
PHYSICAL = ("pop", "flip", "impact", "extrude", "cut", *CHAIN)
SEMANTIC = ("reveal", "focus", "highlight", "compare", "zoom", "advance", "diff", "custom")
ACTIONS = (*PHYSICAL, *SEMANTIC, "hook-burst", "morph", "insert", "open", "close", "store", "retrieve",
           "point", "click", "scroll", "error", "retry", "undo", "input")


def direct(show, clock, plan):
    runs = shell_runs(plan["edit"], clock.fps)
    if runs:
        plan["shellRuns"] = runs
    if "beats" not in show.data:
        return
    beats, sounds, chains, ids = [], [], {}, set()
    screens = {entry["primarySurface"]["instanceId"]: entry["span"] for entry in plan["edit"]
               if entry["primarySurface"]["kind"] == "Page"}
    optional = "sceneId who intent shot screenIds evidenceRefs sfxEvent readWindow cardId duration"
    for path, item in rows(show, "$.beats", show.data["beats"], "beatId anchor action", optional):
        for key in ("beatId", "sceneId", "who", "cardId", "sfxEvent", "shot", "action"):
            if key in item:
                identifier(show, path+"."+key, item[key])
        name, action = item["beatId"], item["action"]
        if name in ids:
            show.fail(path+".beatId", "duplicate beat")
        ids.add(name)
        if action not in ACTIONS:
            show.fail(path+".action", "unknown action")
        if "who" in item and item["who"] not in plan["speakers"]:
            show.fail(path+".who", "unknown speaker")
        if "intent" in item and (not isinstance(item["intent"], str) or not item["intent"].strip()):
            show.fail(path+".intent", "expected intent")
        for key in ("screenIds", "evidenceRefs"):
            values = item.get(key, [])
            if not isinstance(values, list):
                show.fail(path+"."+key, "expected ID list")
            for i, value in enumerate(values):
                identifier(show, f"{path}.{key}[{i}]", value)
            if len(set(values)) != len(values):
                show.fail(path+"."+key, "duplicate ID")
        start = clock.frame(item["anchor"], path+".anchor")
        end = start + integer(show, path+".duration", item.get("duration", 1), 1)
        if end > clock.frames:
            show.fail(path+".duration", "outside timeline")
        for screen in item.get("screenIds", []):
            if screen not in screens or not screens[screen][0] <= start < end <= screens[screen][1]:
                show.fail(path+".screenIds", "beat outside page instance")
        beat = dict(item, anchor=start, span=[start, end])
        if "readWindow" in item:
            read = beat["readWindow"] = clock.span(item["readWindow"], path+".readWindow")
            if read[0] < end:
                show.fail(path+".readWindow", "read after action")
        if "sfxEvent" in item:
            sounds.append(dict(beatId=name, frame=start, sfxEvent=item["sfxEvent"]))
        if action == "hook-burst" or item.get("intent") == "hook-burst":
            physical = item.get("intent") if action == "hook-burst" else action
            if physical not in PHYSICAL or end > ceil(2*clock.fps):
                show.fail(path+".anchor", "hook-burst requires physical action within first two seconds")
        if action in CHAIN:
            if "cardId" not in item:
                show.fail(path+".cardId", "physical card ID required")
            chain = chains.setdefault(item["cardId"], [])
            if len(chain) == len(CHAIN) or action != CHAIN[len(chain)] or chain and start < chain[-1]["span"][1]:
                show.fail(path+".anchor", "expected non-overlapping draw place stamp sweep")
            if "readWindow" in item and action not in ("place", "stamp"):
                show.fail(path+".readWindow", "read only after place or stamp")
            if chain and chain[-1].get("readWindow", [0, 0])[1] > start:
                show.fail(path+".anchor", "action interrupts reading")
            chain.append(beat)
        beats.append(beat)
    if any(len(chain) != len(CHAIN) for chain in chains.values()):
        show.fail("$.beats", "incomplete draw place stamp sweep")
    plan.update(beats=sorted(beats, key=lambda b: b["anchor"]), sfxEvents=sorted(sounds, key=lambda s: s["frame"]))
