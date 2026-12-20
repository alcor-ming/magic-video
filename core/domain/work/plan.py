import base64
from collections.abc import Mapping
from dataclasses import fields
from fractions import Fraction
from importlib import import_module
from math import ceil, tau
from types import MappingProxyType

from contracts.assets.model import ResolvedAsset
from contracts.generation.canonical import plain, require, strict_json
from contracts.generation.view import WorkPin
from contracts.work.model import FormalSnapshot, alignment_track, encode, envelope
from core.domain.timeline.compiler import action_events, compile_show
from core.domain.timeline.overlays import compile_board_surface, compile_stage_overlays
from core.domain.timeline.pages import EVIDENCE_BEAT_ACTIONS, STAGE3D_ALL_TYPES, bind_pages
from core.domain.timeline.timebase import LIMIT, index_alignment, parse_timeref, resolve_span
from core.domain.work.overrides import resolve_layout_overrides
from core.store.catalog.resolver import Catalog, resolve_closure


class _WorkContent(Mapping):
    """Read-only lazy content view over WorkStore objects to keep large frame-packs out of RAM."""

    def __init__(self, base, store, hashes):
        self._base = base
        self._store = store
        self._hashes = hashes

    def __getitem__(self, uri):
        if uri in self._hashes:
            return self._store.get(self._hashes[uri])
        return self._base[uri]

    def __iter__(self):
        yield from self._base
        for uri in self._hashes:
            if uri not in self._base:
                yield uri

    def __len__(self):
        return len(self._base) + sum(1 for uri in self._hashes if uri not in self._base)


def context(store, variant, catalog):
    assets, hashes, auth = dict(catalog.assets), {}, set(catalog.authorization)
    verified = set()
    verify = getattr(store, "verify_object", None)
    for uri, record in variant["media"].items():
        asset = ResolvedAsset(**record)
        require(asset.domain == "work" and uri == asset.uri and asset.pack_id == store.work
                and asset.allowedPurposes == ("preview", "final-render"), "invalid-work-asset")
        assets[uri] = asset
        if asset.sha256 not in verified:
            if verify is not None:
                verify(asset.sha256)
            else:
                store.get(asset.sha256)
            verified.add(asset.sha256)
        hashes[uri] = asset.sha256
        auth.update((catalog.generation_id, catalog.policy_version, "work", uri, p) for p in asset.allowedPurposes)
    return Catalog(catalog.generation_id, catalog.policy_version, MappingProxyType(assets),
                   _WorkContent(catalog.content, store, hashes), frozenset(auth))


# Partial bundles may override the public example within its own kind only.
BUILTINS = dict(stages={"window-theatre"}, actors={"paper-host"}, props={"red-lantern"},
                pages={"lantern-cutaway"}, speakers={"mei", "lin"},
                texts={"opening", "stageLabel", "lineOne", "lineTwo", "lineThree", "lineFour"})


def check_bindings(spec, plan):
    inputs = import_module("core.media.import.inputs")
    config = spec.get("stages", {}).get(plan["stage"]["stageId"], {})
    bind_pages(spec, plan, inputs.valid)
    if "hookSkin" in spec:
        for title in plan["titles"]:
            if title["role"] == "hook":
                key = title["text"]
                text = spec.get("texts", {}).get(key, "").replace("\r\n", "\n")
                inputs.valid(text.count("\n") + text.count("\r") <= 1, "$.texts." + key)
    custom = bool(config)
    selected = {node["asset"] for node in plan["stage"]["nodes"]}
    for key, asset in plan["assets"].items():
        section = "speakers" if asset["kind"] == "portrait" else asset["kind"] + "s"
        at = f"$.{section}.{key}"
        inputs.handle(key, at)
        required = custom and section in ("actors", "props") and (config["type"] != "paper-stage" or key in selected)
        item = spec.get(section, {}).get(key)
        inputs.valid(item is not None or not required and key in BUILTINS[section], at)
        if required and section == "actors":
            inputs.valid("faceBox" in item, at + ".faceBox")
            if "speakerId" in item:
                inputs.valid(item["speakerId"] in plan["speakers"], at + ".speakerId")
    for key in plan["speakers"]:
        at = "$.speakers." + key
        inputs.handle(key, at)
        speaker = spec.get("speakers", {}).get(key, {})
        inputs.valid(key in BUILTINS["speakers"] or "displayName" in speaker or "name" in speaker, at + ".displayName")
    nodes = {node["id"]: plan["assets"][node["asset"]]["kind"] for node in plan["stage"]["nodes"]}
    scenery = {row["id"] for group in ("layers", "receivers") for row in config.get(group, [])
               if config.get("type") == "paper-stage"}
    for i, rule in enumerate(spec.get("allowedOcclusions", [])):
        at = f"$.allowedOcclusions[{i}]"
        inputs.valid(nodes.get(rule["target"]) == "actor", at + ".target")
        inputs.valid(rule["occluder"] in nodes or rule["occluder"] in scenery or
                     rule["occluder"] in ("brand", "hook", "label", "subtitle"), at + ".occluder")


def load_resources(store, variant, catalog, plan=None):
    spec = strict_json(store.get(variant["inputs"]["resources"]))
    media = import_module("core.media.import.inputs")
    uris = media.resources(spec)
    if plan is not None:
        check_bindings(spec, plan)
    if catalog is not None:
        for uri, path in uris.items():
            require(uri in catalog.assets, "missing-asset", path)
        for key, speaker in spec.get("speakers", {}).items():
            ornament = speaker.get("captionSkin", {}).get("ornament")
            if ornament:
                require(catalog.assets[ornament["uri"]].kind in ("png", "jpg", "jpeg"),
                        "kind-mismatch", f"$.speakers.{key}.captionSkin.ornament.uri")
        brands = [("$.brand", spec.get("brand", {}))]
        brands.extend((f"$.shells.{key}", shell) for key, shell in spec.get("shells", {}).items())
        for path, brand in brands:
            emblem = brand.get("skin", {}).get("emblem")
            if emblem:
                require(catalog.assets[emblem["uri"]].kind in ("png", "jpg", "jpeg"),
                        "kind-mismatch", path + ".skin.emblem.uri")
        media.validate_fonts(spec, catalog)
        media.validate_teaching_assets(spec, catalog)
        resolve_layout_overrides(spec, catalog)
    for speaker in spec.get("speakers", {}).values():
        speaker.pop("voiceProfile", None)
    return spec, uris


def _deferred_evidence_uris(resources, catalog):
    uris = set()
    for page in resources.get("pages", {}).values():
        if not isinstance(page, dict) or page.get("type") != "evidence-inset":
            continue
        uri = page.get("uri")
        asset = catalog.assets.get(uri)
        if not asset or asset.kind != "json":
            continue
        clip = strict_json(catalog.content[uri])
        if isinstance(clip, dict) and clip.get("schema") == "EvidenceClip/v2":
            for entry in clip.get("palette", ()):
                uris.add(entry["uri"])
    return uris


def stage_bundle(store, variant, generation, purpose="preview", *, file_paths=None):
    if "resources" not in variant["inputs"]:
        return None
    catalog = context(store, variant, generation.catalog)
    resources, uris = load_resources(store, variant, catalog)
    closure = resolve_closure(uris, catalog, purpose)
    deferred = _deferred_evidence_uris(resources, catalog)
    objects_dir = getattr(store, "objects", None)
    assets = {}
    for uri in closure:
        asset = catalog.assets[uri]
        file_path = None
        if uri in deferred:
            if file_paths and uri in file_paths:
                file_path = str(file_paths[uri])
            elif objects_dir is not None and asset.domain == "work":
                file_path = str(objects_dir / asset.sha256)
        if file_path is not None:
            assets[uri] = dict(kind=asset.kind, sha256=asset.sha256, size=asset.size, file=file_path)
        else:
            assets[uri] = dict(kind=asset.kind,
                               base64=base64.b64encode(catalog.content[uri]).decode("ascii"))
    return dict(schema="StageBundle/v1", resources=resources, assets=assets)


def references(view, variant, store=None, catalog=None, plan=None, *, loaded=None):
    uris = set(variant["references"])
    if store is not None and "resources" in variant["inputs"]:
        uris.update((loaded or load_resources(store, variant, catalog, plan))[1])
    pending, seen = list(variant["slots"]), set()
    while pending:
        key = pending.pop()
        if key in seen:
            continue
        seen.add(key)
        slot = view.rules.slots.get(key)
        require(slot and "binding" in slot, "missing-slot", key)
        if "asset" in slot["binding"]:
            uris.add(slot["binding"]["asset"])
        pending.extend(slot["binding"].get("depends", ()))
    return uris


def dependencies(view, variant, catalog, purpose="preview", *, store=None, plan=None, loaded=None):
    return resolve_closure(references(view, variant, store, catalog, plan, loaded=loaded), catalog, purpose)


def compile_revision(store, variant, view, catalog, purpose="preview"):
    inputs = variant["inputs"]
    require("audio" in inputs and "show" in inputs, "missing-input")
    require("alignment" in variant["derived"], "realign-required")
    table = strict_json(store.get(variant["derived"]["alignment"]))
    media = import_module("core.media.import.inputs")
    master = media.audio(store.get(inputs["audio"]))
    track = media.audio(store.get(inputs["voice"])) if "voice" in inputs else master
    require(master == variant["master"] and track == alignment_track(variant)
            and all(table[k] == track[k] for k in ("audioId", "samples", "sampleRate")), "realign-required")
    require(all(master[k] == track[k] for k in ("sampleRate", "samples")), "voice-master-mismatch")
    for name, key in inputs.items():
        if name not in ("audio", "voice", "show", "resources", "envelope"):
            store.get(key)
    plan, report = compile_show(store.get(inputs["show"]).decode("utf-8-sig"), table, track["audioId"])
    if "envelope" in inputs:
        values = envelope(store.get(inputs["envelope"]), track)
        plan = dict(plan, voiceEnvelope=dict(sampleRate=track["sampleRate"], stepSamples=values["stepSamples"],
                                             rms=values["rms"]))
    canvas = variant["canvas"]
    fps = plan["fps"]
    require(all(plan[k] == canvas[k] for k in ("width", "height")) and
            (fps["p"], fps["q"]) == tuple(canvas["fps"]), "canvas-mismatch")
    catalog = context(store, variant, catalog)
    loaded = None
    require("resources" in inputs or not plan.get("shellRuns"), "invalid-resources", "$.shells")
    require("resources" in inputs or not any("carrier" in e.get("via", {}) for e in plan["edit"]),
            "invalid-resources", "$.props")
    if "resources" in inputs:
        loaded = load_resources(store, variant, catalog, plan)
        plan = bind_paper(loaded[0], plan, table, catalog, report=report)
        overrides = resolve_layout_overrides(loaded[0], catalog)
        if overrides is not None:
            plan = dict(plan, layoutOverrides=overrides)
    closure = dependencies(view, variant, catalog, purpose, store=store, plan=plan, loaded=loaded)
    return plain(plan), report, dict(closure)


def formal(store, name, generation, purpose="preview", *, expected_rev=None):
    rev, key, variants = store.load()
    require(expected_rev is None or expected_rev == rev, "cas-conflict")
    require(name in variants, "unknown-variant")
    catalog, view = generation.catalog, generation.view
    require(catalog.generation_id == view.generation_id and catalog.policy_version == view.policy_version
            and catalog.assets == view.assets, "catalog-mismatch")
    variant = variants[name]
    pin = WorkPin(**variant["pin"])
    pin.validate(generation.view, store.work, name)
    plan, report, closure = compile_revision(store, variant, generation.view, generation.catalog, purpose)
    return FormalSnapshot(rev, key, plain(pin), plan, closure), report


FORMAL_FIELDS = frozenset(field.name for field in fields(FormalSnapshot))


def validate_formal_snapshot(store, name, generation, payload):
    require(isinstance(payload, (dict, FormalSnapshot)), "uncommitted-snapshot")
    envelope = plain(payload)
    require(envelope.keys() == FORMAL_FIELDS and envelope["schema"] == "FormalSnapshot/v1", "uncommitted-snapshot")
    # Plan keys include user IDs. Verify the full plan against the committed compilation below.
    expected, _ = formal(store, name, generation, "final-render")
    require(encode(payload) == encode(expected), "uncommitted-snapshot")
    return expected


def assert_delivery_eligible(store, name, generation, payload, *, action):
    require(action in ("accept", "render"), "invalid-action")
    return validate_formal_snapshot(store, name, generation, payload)


def intersects(a, b):
    return a[0] < b[1] and b[0] < a[1]


def seed(node, channel):
    x = 71
    for byte in (channel + ":" + node).encode():
        x = (1664525*x + 1013904223 + byte) % 2**32
    return x / 2**32


def blinks(node, fps, frames, turns):
    length = round(.22*fps)
    if length < 3:
        return []
    edge = max(1, round(length/4))
    start, result = 0, []
    while start + ceil(2.2*fps) + length <= frames:
        lo, hi = start + ceil(2.2*fps), start + int(4.6*fps)
        ideal = round(lo + (hi-lo)*seed(node, "blink" + str(start)))
        candidates = (r for t in turns for r in [t["span"][1]] if lo <= r <= hi)
        start = min(candidates, key=lambda x: abs(x-ideal), default=ideal)
        if start + length > frames:
            break
        for a, b, level in [(0, edge, 1), (edge, length-edge, 2), (length-edge, length, 1)]:
            result.append(dict(span=[start+a, start+b], level=level))
    return result


def performance(plan, table, cast, light):
    valid = import_module("core.media.import.inputs").valid
    p, q = plan["fps"]["p"], plan["fps"]["q"]
    rate = table["sampleRate"]
    env = plan.get("voiceEnvelope")
    def quantize(s):
        return -(-s*p // (rate*q))
    cursor, turns, values = 0, [], []
    for i, cue in sorted(enumerate(table["cues"]), key=lambda pair: pair[1]["start"]):
        at = f"$.cues[{i}]"
        speaker = cue["speaker"]
        valid(speaker in plan["speakers"], at + ".speaker")
        valid(cue["start"] >= cursor, at + ".start")
        cursor = cue["end"]
        span = [quantize(cue[k]) for k in ("start", "end")]
        if span[0] == span[1]:
            continue
        turns.append(dict(speakerId=speaker, span=span))
        node = cast.get(speaker)
        on_stage = any(e["primarySurface"]["kind"] == "Stage" and intersects(e["span"], span)
                       for e in plan["edit"])
        valid(node or not on_stage, at + ".speaker")
        if not node:
            continue
        valid(env, "$.voiceEnvelope")
        step, rms = env["stepSamples"], env["rms"]
        support = []
        for char in cue.get("chars", [cue]):
            if not char.get("aligned", True):
                continue
            if support and char["start"] == support[-1][1]:
                support[-1][1] = char["end"]
            else:
                support.append([char["start"], char["end"]])
        for left, right in support:
            def neighbour(j):
                return rms[j] if 0 <= j < len(rms) and left <= j*step < right and rms[j] >= 256 else 0
            gate_end = 0
            for n in range(quantize(left), quantize(right)):
                j = n*q*rate // p // step
                if rms[j] >= 256:
                    value = (neighbour(j-1) + 2*rms[j] + neighbour(j+1))/4
                    if j >= gate_end:
                        first, gate_end = j, j+1
                        while first*step > left and rms[first-1] >= 256:
                            first -= 1
                        while gate_end*step < right and rms[gate_end] >= 256:
                            gate_end += 1
                    values.append((n, node, value, max(left, first*step), min(right, gate_end*step)))
    thresholds = {}
    for name in cast.values():
        samples = sorted(v for _, actor, v, *_ in values if actor == name)
        if samples:
            lo, hi = (samples[ceil(len(samples)*k/100)-1] for k in (35, 85))
            thresholds[name] = (lo, hi) if hi-lo >= 128 else (1024, 4096)
    voiced, targets = [], {}
    last_end = 0
    for n, node, value, start, end in values:
        lo, hi = thresholds[node]
        mouth = int(value >= lo) + int(value >= hi)
        if not voiced or voiced[-1]["node"] != node or voiced[-1]["span"][1] != n:
            if voiced and (start-last_end)*100 >= 35*rate:
                targets[voiced[-1]["span"][1]] = {}
            targets[n] = {node: 1}
        if voiced and voiced[-1]["node"] == node and voiced[-1]["mouth"] == mouth and voiced[-1]["span"][1] == n:
            voiced[-1]["span"][1] += 1
        else:
            voiced.append(dict(node=node, mouth=mouth, span=[n, n+1]))
        last_end = end
    if voiced:
        targets[voiced[-1]["span"][1]] = {}
    duration = ceil(Fraction(str(light.get("handoff", .2)))*p/q)
    keys = []
    if light.get("enabled", True):
        for n, target in targets.items():
            source = target if n == 0 else {}
            if keys:
                prev = keys[-1]
                if target == prev["to"]:
                    continue
                u = min(1, (n-prev["frame"])/duration)
                s = u*u*(3-2*u)
                for actor in cast.values():
                    weight = (1-s)*prev["from"].get(actor, 0) + s*prev["to"].get(actor, 0)
                    if weight:
                        source[actor] = weight
            keys.append({"frame": n, "from": source, "to": target, "duration": duration})
    return turns, voiced, keys


def _compile_evidence_pages(spec, plan, *, cues, words, rate, fps_frac, beats_map, valid, time_cache, report):
    pages = spec.get("pages", {})
    total_frames = plan["frames"]
    compiled = {}
    for entry in plan["edit"]:
        surface = entry["primarySurface"]
        if surface["kind"] != "Page":
            continue
        card_id = surface["cardId"]
        page = pages.get(card_id)
        if not isinstance(page, dict) or page.get("type") != "evidence-inset":
            continue
        has_timeref = any(isinstance(k.get("frame"), str) for k in page.get("keys", ()))
        if not has_timeref and not any(k in page for k in ("camera", "spotlights", "annotations")):
            continue
        inst_id = surface["instanceId"]
        start, end = entry["span"]
        source_in = surface["sourceIn"]
        offset = source_in - start
        page_frames = plan["assets"][card_id]["frames"]
        base_path = "$.pages." + card_id

        def resolve_local_frame(ref, at, *, right=False):
            if type(ref) is int:
                valid(0 <= ref <= (page_frames if right else page_frames - 1), at)
                return ref
            try:
                value, global_frame, dep = parse_timeref(ref, cues, words, rate, fps_frac, time_cache)
            except ValueError:
                valid(False, at)
            valid(Fraction(start) <= value <= Fraction(end) and 0 <= global_frame <= total_frames
                  and (right or global_frame < end) and 0 <= global_frame <= LIMIT, at)
            local_frame = global_frame + offset
            valid(0 <= local_frame <= (page_frames if right else page_frames - 1), at)
            if report is not None:
                report["positions"][at] = global_frame
                report["dependencies"].setdefault(dep, []).append(at)
            return local_frame

        def compile_key_track(track_name):
            items = page.get(track_name)
            if not items:
                return None
            out = []
            last = -1
            for i, row in enumerate(items):
                at = f"{base_path}.{track_name}[{i}]"
                if "beatId" in row:
                    beat = beats_map.get(row["beatId"])
                    valid(beat is not None and start <= beat["anchor"] and beat["span"][1] <= end, at + ".beatId")
                    valid(not beat.get("screenIds") or inst_id in beat["screenIds"], at + ".beatId")
                    valid(beat["action"] in EVIDENCE_BEAT_ACTIONS, at + ".action")
                    fr = beat["anchor"] + offset
                else:
                    fr = resolve_local_frame(row["frame"], at + ".frame")
                valid(last < fr < page_frames, at + ".frame")
                last = fr
                out.append({**row, "frame": fr})
            return out

        def compile_span_track(track_name):
            items = page.get(track_name)
            if not items:
                return None
            out = []
            for i, row in enumerate(items):
                at = f"{base_path}.{track_name}[{i}]"
                beat = None
                if "beatId" in row:
                    beat = beats_map.get(row["beatId"])
                    valid(beat is not None and start <= beat["anchor"] and beat["span"][1] <= end, at + ".beatId")
                    valid(not beat.get("screenIds") or inst_id in beat["screenIds"], at + ".beatId")
                    valid(beat["action"] in EVIDENCE_BEAT_ACTIONS, at + ".action")
                    valid("readWindow" not in beat or beat["readWindow"][1] <= end, at + ".readWindow")
                if "span" in row:
                    s0 = resolve_local_frame(row["span"][0], at + ".span[0]")
                    s1 = resolve_local_frame(row["span"][1], at + ".span[1]", right=True)
                elif "duration" in row:
                    s0 = beat["anchor"] + offset
                    s1 = s0 + row["duration"]
                elif "readWindow" in beat:
                    s0 = beat["readWindow"][0] + offset
                    s1 = beat["readWindow"][1] + offset
                else:
                    s0 = beat["span"][0] + offset
                    s1 = beat["span"][1] + offset
                valid(0 <= s0 < s1 <= page_frames, at + ".span")
                out.append({k: v for k, v in row.items() if k != "duration"} | {"span": [s0, s1]})
            return out

        record = {}
        for name in ("keys", "camera"):
            res = compile_key_track(name)
            if res is not None:
                record[name] = res
        for name in ("spotlights", "annotations"):
            res = compile_span_track(name)
            if res is not None:
                record[name] = res
        if record:
            compiled[inst_id] = record
    return compiled


def compile_stage3d_schedules(spec, plan, cues, words, rate, fps_frac, valid, cache, report):
    """Resolve direct @cue/@word TimeRefs inside 3D Side B pages into deterministic local frames."""
    beats_map = {beat["beatId"]: beat for beat in plan.get("beats", ())}
    frames = plan["frames"]
    end_limit = Fraction(frames)
    schedules = {}

    for entry in plan["edit"]:
        surface = entry["primarySurface"]
        if surface["kind"] != "Page":
            continue
        name = surface["cardId"]
        page = spec.get("pages", {}).get(name)
        if not isinstance(page, dict) or page.get("type") not in STAGE3D_ALL_TYPES:
            continue
        start, end = entry["span"]
        source_in = surface["sourceIn"]
        page_frames = plan["assets"][name]["frames"]
        base_path = f"$.pages.{name}"
        resolved_any = False

        def resolve_local(ref, ref_path):
            nonlocal resolved_any
            if type(ref) is int:
                return ref
            resolved_any = True
            try:
                value, global_n, dep = parse_timeref(ref, cues, words, rate, fps_frac, cache)
            except ValueError:
                valid(False, ref_path)
            valid(0 <= value <= end_limit and 0 <= global_n < frames and global_n <= LIMIT, ref_path)
            valid(start <= global_n < end, ref_path)
            local_n = source_in + global_n - start
            valid(0 <= local_n < page_frames, ref_path)
            if report is not None:
                report["positions"][ref_path] = global_n
                report["dependencies"].setdefault(dep, []).append(ref_path)
            return local_n

        def resolve_track(items, track_path, *, strict=True):
            out = []
            last = -1
            for idx, item in enumerate(items):
                at = f"{track_path}[{idx}]"
                if "beatId" in item:
                    beat = beats_map.get(item["beatId"])
                    valid(beat is not None, at + ".beatId")
                    local_n = source_in + beat["anchor"] - start
                else:
                    local_n = resolve_local(item["frame"], at + ".frame")
                valid((last < local_n if strict else last <= local_n) and local_n < page_frames, at + ".frame")
                last = local_n
                out.append(local_n)
            return out

        sched = {}
        if page.get("camera"):
            sched["camera"] = resolve_track(page["camera"], base_path + ".camera", strict=True)
        if page.get("events"):
            sched["events"] = resolve_track(page["events"], base_path + ".events", strict=False)
        if page.get("nodes"):
            node_keys = {}
            for idx, node in enumerate(page["nodes"]):
                if node.get("keys"):
                    node_keys[node["id"]] = resolve_track(node["keys"], f"{base_path}.nodes[{idx}].keys", strict=True)
            if node_keys:
                sched["nodeKeys"] = node_keys
        for group in ("strips", "callouts"):
            entries = {}
            for idx, item in enumerate(page.get(group, ())):
                if "enterFrame" in item:
                    entries[item["id"]] = resolve_local(item["enterFrame"], f"{base_path}.{group}[{idx}].enterFrame")
                elif "enterBeatId" in item:
                    beat = beats_map.get(item["enterBeatId"])
                    valid(beat is not None, f"{base_path}.{group}[{idx}].enterBeatId")
                    local_n = source_in + beat["anchor"] - start
                    valid(0 <= local_n < page_frames, f"{base_path}.{group}[{idx}].enterBeatId")
                    entries[item["id"]] = local_n
            if entries:
                sched[group] = entries
        if resolved_any:
            schedules[surface["instanceId"]] = sched
    return schedules or None


def bind_paper(spec, plan, table, catalog=None, report=None):
    media = import_module("core.media.import.inputs")
    valid = media.valid
    stage, frames = plan["stage"], plan["frames"]
    config = spec.get("stages", {}).get(stage["stageId"], {})
    cues, words = index_alignment(table) if table else ({}, {})
    rate = table.get("sampleRate") if table else None
    fps_frac = Fraction(plan["fps"]["p"], plan["fps"]["q"])
    time_cache = {}
    beats_map = {b["beatId"]: b for b in plan.get("beats", ())}
    boards, rotations = {}, {}
    for node in stage["nodes"]:
        if plan["assets"][node["asset"]]["kind"] != "prop":
            continue
        art = spec.get("props", {}).get(node["asset"], {})
        if art.get("type") in ("paper-model", "glb"):
            valid(config.get("type") == "paper-stage", "$.stage.set")
            if art.get("yaw"):
                rotations[node["id"]] = art["yaw"]
        if art.get("type") == "hinged-board":
            at_prop = "$.props." + node["asset"]
            media.hinged_board(art, at_prop)
            valid(config, "$.stage.set")
            board = {k: v for k, v in art.items() if k not in ("textures", "receiver", "surfaces")}
            surfaces = {}
            for sname, rect in art["surfaces"].items():
                surfaces[sname] = compile_board_surface(
                    rect, f"{at_prop}.surfaces.{sname}",
                    frames=frames, cues=cues, words=words, rate=rate, fps_frac=fps_frac,
                    beats=beats_map, catalog=catalog, valid=valid, cache=time_cache, report=report,
                )
            board["surfaces"] = surfaces
            boards[node["id"]] = board
        elif art.get("type") == "flat-screen":
            at = "$.props."+node["asset"]
            media.flat_screen(art, at)
            valid(config.get("type") == "paper-stage", "$.stage.set")
            board = {k: v for k, v in art.items() if k not in ("uri", "receiver")}
            board.setdefault("restYawDeg", 0)
            board.setdefault("flipX", False)
            if "receiver" in art:
                receiver = next((r for r in config["receivers"] if r["id"] == art["receiver"]), None)
                valid(receiver, at+".receiver")
                board["receiverY"] = receiver["center"][1]
            boards[node["id"]] = board
    for i, edit in enumerate(plan["edit"]):
        via = edit.get("via", {})
        if via.get("kind") == "portal":
            name, surface = via["carrier"].split(".")
            rect = boards.get(name, {}).get("surfaces", {}).get(surface)
            at = f"$.edit[{i}].via.carrier"
            valid(rect, at)
            w, h = rect["size"]
            valid(abs(w/h-plan["width"]/plan["height"]) < 1e-6, at+".aspect")
            if boards[name]["type"] == "flat-screen":
                path = via.get("motion", via["path"])
                here = f"$.edit[{i}].via.path"
                valid("openDeg" not in path, here+".openDeg")
                if path["mode"] == "approach":
                    for key in ("yawDeg", "baseDeltaDeg"):
                        valid(path.get(key, 0) == 0, here+"."+key)
    stage_anchors = {
        f"{node['id']}.{pivot}"
        for node in stage["nodes"]
        for pivot in node["pivots"]
        if pivot not in ("flipY", "popUp", "move", "glow", "show", "highlight")
    }
    compiled_overlays = None
    if config and config.get("overlays"):
        compiled_overlays = compile_stage_overlays(
            config, "$.stages." + stage["stageId"], plan,
            cues=cues, words=words, rate=rate, fps_frac=fps_frac,
            catalog=catalog, valid=valid, cache=time_cache, report=report, anchors=stage_anchors,
        )
    compiled_evidence = _compile_evidence_pages(
        spec, plan, cues=cues, words=words, rate=rate, fps_frac=fps_frac,
        beats_map=beats_map, valid=valid, time_cache=time_cache, report=report,
    )
    stage3d_schedules = compile_stage3d_schedules(
        spec, plan, cues, words, rate, fps_frac, valid, time_cache, report
    )
    if boards or rotations or compiled_overlays:
        stage = dict(stage)
        if rotations:
            stage["rotations"] = rotations
        if boards:
            stage["boards"] = boards
        if compiled_overlays:
            stage["overlays"] = compiled_overlays
        plan = dict(plan, stage=stage)
    if compiled_evidence:
        plan = dict(plan, evidenceSchedules=compiled_evidence)
    if stage3d_schedules:
        plan = dict(plan, stage3dSchedules=stage3d_schedules)
    if config.get("type") != "paper-stage":
        for node in stage["nodes"]:
            section = plan["assets"][node["asset"]]["kind"] + "s"
            art = spec.get(section, {}).get(node["asset"], {})
            for pose, path in media.rows(art, "states", f"$.{section}.{node['asset']}"):
                valid(all(type(x) is int for x in pose["span"]), path + ".span")
        if plan.get("shellRuns"):
            return bind_shell_cast(spec, plan, table)
        return plan
    root = "$.stages." + stage["stageId"]
    actors, props, cast, arts, anchors = {}, set(), {}, {}, set()
    state_spans, prop_poses = {}, {}
    receivers = {r["id"] for r in config["receivers"]}
    ids = receivers | {l["id"] for l in config["layers"]}
    fps = plan["fps"]["p"]/plan["fps"]["q"]

    def resolve_item_span(item, path):
        return resolve_span(item["span"], path + ".span", frames=frames, cues=cues, words=words,
                            rate=rate, fps=fps_frac, valid=valid, cache=time_cache, report=report)

    def images(item, at, skip=()):
        if catalog:
            uris = {}
            target = {k: v for k, v in item.items() if k not in skip} if skip else item
            media.inspect_tree(target, at, uris)
            for uri, path in uris.items():
                require(catalog.assets[uri].kind in ("png", "image", "image/png"), "kind-mismatch", path)

    images(config, root, skip=("overlays",))
    for i, node in enumerate(stage["nodes"]):
        name, key = node["id"], node["asset"]
        here = f"$.stage.nodes[{i}]"
        media.handle(name, here + ".id")
        valid(name not in ids, here + ".id")
        actor = plan["assets"][key]["kind"] == "actor"
        section = "actors" if actor else "props"
        at = f"$.{section}.{key}"
        art = spec.get(section, {}).get(key)
        valid(art, at)
        if actor or art.get("type") not in ("paper-model", "glb"):
            if name not in boards:
                media.paper_art(art, at, actor)
                images(art, at)
            else:
                images(art, at, skip=("surfaces",))
        if "receiver" in art:
            valid(art["receiver"] in receivers, at + ".receiver")
        if not actor:
            valid("parent" not in node or node["parent"] in anchors, here + ".parent")
            props.add(name)
        else:
            speaker = art.get("speakerId")
            if speaker:
                valid(speaker in plan["speakers"] and speaker not in cast, at + ".speakerId")
                cast[speaker] = name
            actors[name] = dict(speakerId=speaker, phase=[tau*seed(name, str(j)) for j in range(4)],
                                fb=.22+.06*seed(name, "fb"), ft=.5+.3*seed(name, "ft"), beats=[])
        arts[name] = art, at
        resolved_states = []
        intervals = []
        for pose, path in [(art, at), *media.rows(art, "states", at)]:
            if pose is not art:
                pair = resolve_item_span(pose, path)
                resolved_states.append(pair)
                intervals.append((*pair, path))
            if "joint" in pose:
                channel = pose["joint"]["channel"]
                valid(channel in node["pivots"] and channel not in ("flipY", "popUp", "move", "eyes", "glow", "show", "highlight"),
                      path + ".joint.channel")
        end_cursor = 0
        for start, stop, path in sorted(intervals):
            valid(start >= end_cursor, path + ".span")
            end_cursor = stop
        state_spans[name] = resolved_states
        if not actor and resolved_states:
            prop_poses[name] = dict(poses=[dict(span=None), *[dict(span=s) for s in resolved_states]])
        for pivot, offset in node["pivots"].items():
            ref = name + "." + pivot
            if pivot in ("flipY", "popUp"):
                valid(not any(offset), here + ".pivots." + pivot)
                if ref in stage["actions"]:
                    channel = stage["actions"][ref]
                    base, held = None, 0
                    for j, ev in enumerate(action_events(channel)):
                        x, y, z = ev["delta"]
                        epath = f"$.stage.actions.{ref}.events[{j}].delta" if "events" in channel else f"$.stage.actions.{ref}.delta"
                        if pivot == "flipY":
                            valid(not x and abs(y) == 180 and not z, epath)
                        else:
                            if j == 0:
                                valid(0 < x <= 90 and not y and not z, epath)
                                base = x
                            else:
                                valid(0 < abs(x) <= 90 and not y and not z, epath)
                            peak = held + x
                            valid(0 <= peak <= base, epath)
                            if ev["after"] == "hold":
                                held = peak
            elif pivot not in ("move", "glow", "show", "highlight"):
                anchors.add(ref)
    valid(actors, "$.stage.nodes")
    for i, key in enumerate(plan["camera"]):
        valid(key["aim"] in anchors, f"$.camera[{i}].aim")
    if "lamp" in config:
        lamp = config["lamp"]
        valid(lamp["wick"] in anchors, root + ".lamp.wick")
        valid(lamp["glow"] == lamp["wick"].split(".")[0]+".glow" and lamp["glow"] in stage["actions"],
              root + ".lamp.glow")
    shots = config.get("shots", [])
    if "shots" in config:
        valid(len(shots) == len(plan["camera"]) and shots[0]["frame"] == 0, root + ".shots")
    for i, shot in enumerate(shots):
        at = f"{root}.shots[{i}]"
        frame = shot["frame"]
        mapped = frame - sum(max(0, min(frame, b)-a) for a, b in stage.get("hold", ()))
        valid(mapped == plan["camera"][i]["frame"] and not any(a < frame < b for a, b in stage.get("hold", ())),
              at + ".frame")
        valid(shot["lead"] in actors, at + ".lead")
        if "partner" in shot:
            valid(shot["partner"] in actors and shot["partner"] != shot["lead"], at + ".partner")
        if "prop" in shot:
            valid(shot["prop"] in props, at + ".prop")
        if "focus" in shot:
            valid(shot["focus"] in anchors, at + ".focus")
    for rule, at in media.rows(spec, "allowedOcclusions", "$"):
        valid(rule["span"][1] <= frames, at + ".span")
    turns, voiced, keys = performance(plan, table, cast, config.get("speakerLight", {}))
    for name, actor in actors.items():
        art, at = arts[name]
        states = art.get("states", [])
        spans = state_spans[name]
        actor["poses"] = []
        for idx, pose in enumerate([art, *states]):
            rig = pose.get("faceRig", {})
            joint = pose.get("joint")
            if joint:
                scale = pose["height"]/(pose["visibleBounds"][3]-pose["visibleBounds"][1])
                pivot = next(n for n in stage["nodes"] if n["id"] == name)["pivots"][joint["channel"]]
                x, y = joint["pivot"]
                l, t, r, b = joint["bounds"]
                left, right = sorted((pivot[0]+(u-x)*scale*(-1 if art.get("flipX") else 1) for u in (l, r)))
                joint = dict(channel=joint["channel"], scale=scale, pivot=list(pivot[:2]),
                             bounds=[left, pivot[1]+(y-t)*scale, right, pivot[1]+(y-b)*scale])
            actor["poses"].append(dict(height=pose["height"], span=spans[idx-1] if idx else None, blink="blink" in rig,
                                       joint=joint, flipX=art.get("flipX", False),
                                       expressionBlinks=[k for k, v in rig.get("expressions", {}).items() if "blink" in v]))
        actor["blinks"] = blinks(name, fps, frames, turns)
        for turn in turns:
            if actor["speakerId"] != turn["speakerId"]:
                continue
            a, b = turn["span"]
            covered = 0
            for j, pose in enumerate(states):
                left, right = spans[j]
                if intersects([a, b], spans[j]):
                    valid("mouth" in pose.get("faceRig", {}), f"{at}.states[{j}].faceRig.mouth")
                    covered += min(right, b)-max(left, a)
            if covered < b-a:
                valid("mouth" in art.get("faceRig", {}), at + ".faceRig.mouth")
    for group in ("beats", "nonFrontal"):
        seen = {}
        for event, at in media.rows(config, group, root):
            name = event["node"]
            span = resolve_item_span(event, at) if group == "beats" else event["span"]
            valid(name in actors, at + ".node")
            prior = seen.setdefault(name, [])
            valid(span[1] <= frames and not any(intersects(span, x) for x in prior), at + ".span")
            prior.append(span)
            speaking = any(t["speakerId"] == actors[name]["speakerId"] and intersects(t["span"], span)
                           for t in turns)
            if group == "beats":
                k = event.get("mixFrames", 4)
                valid(type(k) is int and 3 <= k <= 5 and 2*k <= span[1]-span[0], at + ".mixFrames")
                art = arts[name][0]
                pose = art
                for j, alt in enumerate(art.get("states", [])):
                    alt_span = state_spans[name][j]
                    if intersects(span, alt_span):
                        valid(alt_span[0] <= span[0] and span[1] <= alt_span[1], at + ".span")
                        pose = alt
                expr = pose.get("faceRig", {}).get("expressions", {}).get(event["expression"])
                valid(expr and (not speaking or "mouth" in expr), at + ".expression")
                actors[name]["beats"].append(dict(event, span=span, mixFrames=k))
            else:
                valid(not speaking and any(name+"."+k in stage["actions"] for k in ("flipY", "popUp")), at + ".node")
                if not shots:
                    valid(name != next(iter(actors)) or span[0] >= ceil(2*fps), at + ".span")
                for j, shot in enumerate(shots):
                    end = shots[j+1]["frame"] if j+1 < len(shots) else frames
                    if intersects(span, [shot["frame"], end]):
                        valid(shot["preset"] != "full" and name not in (shot["lead"], shot.get("partner")), at + ".span")
    shots = [dict(s, frame=plan["camera"][i]["frame"]) for i, s in enumerate(shots)]
    paper = dict(version=1, shots=shots, actors=actors, turns=turns, voiced=voiced, lightKeys=keys,
                 nonFrontal=config.get("nonFrontal", []),
                 **({"props": prop_poses} if prop_poses else {}))
    return dict(plan, stage=dict(stage, type="paper-stage", paper=paper))


def bind_shell_cast(spec, plan, table):
    cast = {run["speakerId"] for run in plan["shellRuns"]}
    if "voiceEnvelope" in plan:
        turns, voiced, _ = performance(plan, table, {k: k for k in plan["speakers"]}, {"enabled": False})
    else:
        turns, voiced = plan["captions"], []
    actors = {}
    for who in sorted(cast):
        art = spec["actors"][spec["speakers"][who]["actorRef"]]
        fps = plan["fps"]["p"]/plan["fps"]["q"]
        actors[who] = dict(beats=[], blinks=blinks(who, fps, plan["frames"], turns),
                           poses=[dict(blink="blink" in art.get("faceRig", {}))])
    return dict(plan, shellCast=dict(actors=actors, voiced=voiced))
