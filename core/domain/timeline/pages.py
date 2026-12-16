"""Resolve predeclared page cues into each edit's source-frame coordinates."""
from fractions import Fraction
from math import ceil


def bind_pages(spec, plan, valid):
    beats = {beat["beatId"]: beat for beat in plan.get("beats", ())}
    refs = set()
    for entry in plan["edit"]:
        surface = entry["primarySurface"]
        if "shell" in entry:
            shell = entry["shell"]
            ref = shell["shellRef"]
            valid(ref in spec.get("shells", {}), "$.shells."+ref)
            refs.add(ref)
            for side in ("left", "right"):
                who = shell[side]
                speaker = spec.get("speakers", {}).get(who, {})
                actor = spec.get("actors", {}).get(speaker.get("actorRef"), {})
                path = "$.speakers."+who
                valid(speaker.get("displayName"), path+".displayName")
                valid(actor.get("speakerId", who) == who and "uri" in actor, path+".actorRef")
                valid("portraitCrop" in speaker or "headBox" in actor, path+".portraitCrop")
                valid("faceMetrics" in actor or "faceBox" in actor, path+".actorRef")
        if surface["kind"] != "Page":
            continue
        name = surface["cardId"]
        page = spec.get("pages", {}).get(name, {})
        path = "$.pages."+name
        start, end = entry["span"]
        if page.get("type") == "save-card":
            fps = plan["fps"]
            valid(end == plan["frames"] and end-start >= ceil(Fraction(3*fps["p"], fps["q"])), path)
        if page.get("mode") == "window-extrude":
            targets = [event["target"] for event in page["events"]]
            valid(len(targets) == len(set(targets)), path+".events")
        tracks = [page.get("events", [])] + [node["keys"] for node in page.get("nodes", []) if "keys" in node]
        tracks.extend(page[key] for key in ("keys", "camera") if key in page)
        for track in tracks:
            last = -1
            for event in track:
                frame = event.get("frame")
                if "beatId" in event:
                    beat = beats.get(event["beatId"])
                    valid(beat and start <= beat["anchor"] and beat["span"][1] <= end, path+".beatId")
                    valid("duration" not in event or event["duration"] == beat["span"][1]-beat["anchor"],
                          path+".duration")
                    valid("readWindow" not in beat or beat["readWindow"][1] <= end, path+".readWindow")
                    valid(not beat.get("screenIds") or surface["instanceId"] in beat["screenIds"], path+".beatId")
                    valid(beat["action"] == event.get("action", "morph"), path+".action")
                    valid("cardId" not in beat or beat["cardId"] == event.get("target"), path+".target")
                    valid(page["type"] != "sim-ui" or not beat.get("evidenceRefs"), path+".evidenceRefs")
                    frame = surface["sourceIn"] + beat["anchor"] - start
                valid(last < frame < plan["assets"][name]["frames"], path+".frame")
                last = frame
    valid(len({spec["shells"][ref]["brandTextRef"] for ref in refs}) <= 1, "$.shells.brandTextRef")
