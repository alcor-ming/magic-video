"""Resolve predeclared page cues into each edit's source-frame coordinates."""
from fractions import Fraction
from math import ceil


EVIDENCE_BEAT_ACTIONS = ("morph", "zoom", "focus", "highlight", "reveal", "advance", "point", "impact", "pop", "flip", "stamp")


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
        page_frames = plan["assets"][name]["frames"]
        if page.get("type") == "save-card":
            fps = plan["fps"]
            valid(end == plan["frames"] and end-start >= ceil(Fraction(3*fps["p"], fps["q"])), path)
        if page.get("mode") == "window-extrude":
            targets = [event["target"] for event in page["events"]]
            valid(len(targets) == len(set(targets)), path+".events")
        is_evidence = page.get("type") == "evidence-inset"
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
                    if is_evidence:
                        valid(beat["action"] in EVIDENCE_BEAT_ACTIONS, path+".action")
                    else:
                        valid(beat["action"] == event.get("action", "morph"), path+".action")
                        valid("cardId" not in beat or beat["cardId"] == event.get("target"), path+".target")
                        valid(page["type"] != "sim-ui" or not beat.get("evidenceRefs"), path+".evidenceRefs")
                    frame = surface["sourceIn"] + beat["anchor"] - start
                if is_evidence and isinstance(frame, str):
                    # @cue/@word TimeRefs are quantized against alignment in bind_paper.
                    continue
                valid(last < frame < page_frames, path+".frame")
                last = frame
        if is_evidence:
            for group in ("spotlights", "annotations"):
                for item in page.get(group, ()):
                    gpath = f"{path}.{group}"
                    if "beatId" in item:
                        beat = beats.get(item["beatId"])
                        valid(beat and start <= beat["anchor"] and beat["span"][1] <= end, gpath+".beatId")
                        valid("readWindow" not in beat or beat["readWindow"][1] <= end, gpath+".readWindow")
                        valid(not beat.get("screenIds") or surface["instanceId"] in beat["screenIds"], gpath+".beatId")
                        valid(beat["action"] in EVIDENCE_BEAT_ACTIONS, gpath+".action")
                        if "span" not in item:
                            if "duration" in item:
                                local_start = surface["sourceIn"] + beat["anchor"] - start
                                local_end = local_start + item["duration"]
                            elif "readWindow" in beat:
                                local_start = surface["sourceIn"] + beat["readWindow"][0] - start
                                local_end = surface["sourceIn"] + beat["readWindow"][1] - start
                            else:
                                local_start = surface["sourceIn"] + beat["span"][0] - start
                                local_end = surface["sourceIn"] + beat["span"][1] - start
                            valid(0 <= local_start < local_end <= page_frames, gpath+".span")
                    if "span" in item:
                        s0, s1 = item["span"]
                        if type(s0) is int:
                            valid(0 <= s0 < page_frames, gpath+".span")
                        if type(s1) is int:
                            valid(0 < s1 <= page_frames, gpath+".span")
                        if type(s0) is int and type(s1) is int:
                            valid(s0 < s1, gpath+".span")
    valid(len({spec["shells"][ref]["brandTextRef"] for ref in refs}) <= 1, "$.shells.brandTextRef")
