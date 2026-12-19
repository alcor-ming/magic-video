from fractions import Fraction
from math import cos, hypot, radians, sin
from types import MappingProxyType

from .captions import compile_captions
from .director import direct, shell
from .source import Source
from .transitions import ease, transitions
from .timebase import Clock, LIMIT, fields, identifier, integer, rows


def freeze(value):
    if isinstance(value, dict):
        return MappingProxyType({key: freeze(value[key]) for key in sorted(value)})
    if isinstance(value, list):
        return tuple(map(freeze, value))
    return value


def vector(source, path, value):
    if not isinstance(value, list) or len(value) != 3 or any(
        type(number) not in (float, int) or not -LIMIT <= number <= LIMIT for number in value
    ):
        source.fail(path, "expected finite xyz")
    return value


def action_events(action):
    if not action:
        return ()
    if "events" in action:
        return action["events"]
    return (action,) if "span" in action else ()


def _ease_value(u, kind=None):
    if kind == "quintic":
        return u**3 * (10 + u * (-15 + 6 * u))
    if kind == "hermite":
        return u * (1 + u * (1 - u))
    return u * u * (3 - 2 * u)


def aim_position(nodes, actions, target, frame):
    def delta(channel):
        events = action_events(actions.get(channel))
        if not events:
            return (0, 0, 0)
        total = [0, 0, 0]
        for action in events:
            start, end = action["span"]
            if frame < start:
                amount = 0
            elif frame >= end:
                amount = int(action["after"] == "hold")
            else:
                amount = _ease_value((frame - start) / (end - start), action.get("ease"))
            if amount:
                for i, value in enumerate(action["delta"]):
                    total[i] += amount * value
        return tuple(total)

    # Lift the target through its parent pivots, applying local pitch before yaw.
    point = (0, 0, 0)
    while target:
        name, pivot = target.split(".")
        node = nodes[name]
        x, y, z = (a + b + c for a, b, c in zip(point, node["pivots"][pivot], delta(target)))
        pitch = name + ".popUp"
        if pitch in actions:
            angle = radians(delta(pitch)[0] - action_events(actions[pitch])[0]["delta"][0])
            y, z = y*cos(angle) - z*sin(angle), y*sin(angle) + z*cos(angle)
        yaw = radians(delta(name + ".flipY")[1])
        x, z = x*cos(yaw) + z*sin(yaw), z*cos(yaw) - x*sin(yaw)
        point = tuple(a + b + c for a, b, c in zip(node["at"], delta(name + ".move"), (x, y, z)))
        target = node.get("parent")
    return point


def check_camera(show, plan):
    stage = plan["stage"]
    nodes = {node["id"]: node for node in stage["nodes"]}
    for i, key in enumerate(plan["camera"]):
        path = f"$.camera[{i}].up"
        up = key.get("up", [0, 1, 0])
        aim = aim_position(nodes, stage["actions"], key["aim"], key["frame"])
        direction = [a - b for a, b in zip(key["eye"], aim)]
        distance, length = hypot(*direction), hypot(*up)
        if length <= 1e-9 or distance <= 1e-9:
            show.fail(path, "zero up vector or coincident camera eye and aim")
        x, y, z = (v / distance for v in direction)
        u, v, w = (a / length for a in up)
        if hypot(y*w - z*v, z*u - x*w, x*v - y*u) <= 1e-5:
            show.fail(path, "camera up parallel to view")


class Compiler:
    def __init__(self, show, voice, audio_id):
        self.show, self.data = show, show.data
        fields(show, "$", self.data, "schema id canvas assets stage lighting camera edit speakers captions titles", "shell beats")
        if self.data["schema"] != "Show/v1":
            show.fail("$.schema", "expected Show/v1")
        self.clock = Clock(show, voice, audio_id)
        self.assets = {}
        for path, item in rows(show, "$.assets", self.data["assets"], "id kind", "frames"):
            name = self.unique(path, item, self.assets)
            if item["kind"] not in ("stage", "actor", "prop", "portrait", "page", "text"):
                show.fail(path + ".kind", "unknown resource type")
            if item["kind"] == "page":
                integer(show, path + ".frames", item.get("frames"), 1)
            elif "frames" in item:
                show.fail(path + ".frames", "only page resources have frames")
            self.assets[name] = item
        self.speakers, self.holds = {}, {}
        for path, item in rows(show, "$.speakers", self.data["speakers"], "id side", "hold"):
            name = self.unique(path, item, self.speakers)
            if item["side"] not in ("left", "right"):
                show.fail(path + ".side", "unknown speaker side")
            if "hold" in item:
                hold = item["hold"]
                if type(hold) not in (int, float) or not 2.5 <= hold <= LIMIT:
                    show.fail(path + ".hold", "hold must be at least 2.5 seconds")
                self.holds[name] = Fraction(str(hold))
            self.speakers[name] = item["side"]

    def unique(self, path, item, table):
        name = identifier(self.show, path + ".id", item["id"])
        if name in table:
            self.show.fail(path + ".id", "duplicate ID")
        return name

    def resource(self, path, name, kind):
        identifier(self.show, path, name)
        if name not in self.assets or self.assets[name]["kind"] != kind:
            self.show.fail(path, f"missing {kind} resource {name}")
        return name

    def anchor(self, path, ref):
        if not isinstance(ref, str) or ref not in self.pivots:
            self.show.fail(path, f"unknown anchor {ref}")
        return ref

    def stage(self):
        stage = self.data["stage"]
        fields(self.show, "$.stage", stage, "set nodes actions", "clock")
        if stage.get("clock", "continuous") not in ("continuous", "holdOnPage"):
            self.show.fail("$.stage.clock", "unknown stage clock")
        self.stage_id = self.resource("$.stage.set", stage["set"], "stage")
        nodes, paths, self.pivots = {}, {}, set()
        for path, node in rows(self.show, "$.stage.nodes", stage["nodes"], "id asset at pivots", "parent"):
            name = self.unique(path, node, nodes)
            key = identifier(self.show, path+".asset", node["asset"])
            kind = self.assets.get(key, {}).get("kind")
            if kind not in ("actor", "prop") or ("parent" in node and kind != "prop"):
                self.show.fail(path+".asset", "missing actor or prop, only props attach")
            vector(self.show, path + ".at", node["at"])
            if not isinstance(node["pivots"], dict):
                self.show.fail(path + ".pivots", "expected pivot mapping")
            for pivot, offset in node["pivots"].items():
                identifier(self.show, path + ".pivots", pivot)
                vector(self.show, path + ".pivots." + pivot, offset)
                self.pivots.add(name + "." + pivot)
            nodes[name], paths[name] = node, path
        ordered = {}
        for name in sorted(nodes):
            chain = {}
            while name not in ordered:
                node = nodes[name]
                chain[name] = node
                if "parent" not in node:
                    break
                path = paths[name] + ".parent"
                name = self.anchor(path, node["parent"]).split(".")[0]
                if name in chain:
                    self.show.fail(path, "parent cycle")
            ordered.update(reversed(list(chain.items())))
        actions, self._action_paths = {}, {}
        action_optional = "span after delta keys enterFrames exitFrames intensity ease"
        for path, action in rows(self.show, "$.stage.actions", stage["actions"], "target", action_optional):
            target = action["target"]
            if not isinstance(target, str):
                self.show.fail(path + ".target", "invalid or duplicate channel")
            if target.endswith(".glow") and target[:-5] in nodes:
                if target in actions:
                    self.show.fail(path + ".target", "invalid or duplicate channel")
                fields(self.show, path, action, "target keys")
                action["keys"] = self.keys(path + ".keys", action["keys"], "value")
                actions[target] = action
                self._action_paths[target] = [path]
            elif (target.endswith(".show") and target[:-5] in nodes) or (
                    target.endswith(".highlight") and target[:-10] in nodes):
                is_show = target.endswith(".show")
                owner = target[:-5] if is_show else target[:-10]
                if self.assets[nodes[owner]["asset"]]["kind"] != "prop":
                    self.show.fail(path + ".target", "show/highlight actions apply to props only")
                fields(self.show, path, action, "target span after",
                       "enterFrames exitFrames" if is_show else "enterFrames exitFrames intensity")
                if action["after"] not in ("hold", "reset"):
                    self.show.fail(path + ".after", "expected hold or reset")
                action["span"] = self.clock.span(action["span"], path + ".span")
                for edge_key in ("enterFrames", "exitFrames"):
                    if edge_key in action:
                        val = integer(self.show, path + "." + edge_key, action[edge_key], 0)
                        if val > 600:
                            self.show.fail(path + "." + edge_key, "transition exceeds 600 frames")
                if "intensity" in action:
                    val = action["intensity"]
                    if type(val) not in (int, float) or not 0 < val <= 1:
                        self.show.fail(path + ".intensity", "expected intensity in (0, 1]")
                event_keys = ("span", "after", "enterFrames", "exitFrames", "intensity")
                if target not in actions:
                    actions[target] = action
                    self._action_paths[target] = [path]
                else:
                    existing = actions[target]
                    if "keys" in existing or "delta" in existing:
                        self.show.fail(path + ".target", "invalid or duplicate channel")
                    if "events" in existing:
                        events = existing["events"]
                    else:
                        events = [{k: existing[k] for k in event_keys if k in existing}]
                        actions[target] = dict(target=target, events=events)
                    if action["span"][0] < events[-1]["span"][1]:
                        self.show.fail(path + ".span[0]", "overlapping or out-of-order channel action")
                    events.append({k: action[k] for k in event_keys if k in action})
                    self._action_paths[target].append(path)
            else:
                self.anchor(path + ".target", target)
                fields(self.show, path, action, "target span delta after", "ease")
                vector(self.show, path + ".delta", action["delta"])
                if action["after"] not in ("hold", "reset"):
                    self.show.fail(path + ".after", "expected hold or reset")
                if "ease" in action:
                    ease(self.show, path, action)
                action["span"] = self.clock.span(action["span"], path + ".span")
                event_keys = ("span", "delta", "after", "ease")
                if target not in actions:
                    actions[target] = action
                    self._action_paths[target] = [path]
                else:
                    existing = actions[target]
                    if "keys" in existing or ("delta" not in existing and "events" not in existing):
                        self.show.fail(path + ".target", "invalid or duplicate channel")
                    if "events" in existing:
                        events = existing["events"]
                    else:
                        events = [{k: existing[k] for k in event_keys if k in existing}]
                        actions[target] = dict(target=target, events=events)
                    if action["span"][0] < events[-1]["span"][1]:
                        self.show.fail(path + ".span[0]", "overlapping or out-of-order channel action")
                    events.append({k: action[k] for k in event_keys if k in action})
                    self._action_paths[target].append(path)
        return dict(stageId=self.stage_id, nodes=list(ordered.values()), actions=actions,
                    **({"clock": stage["clock"]} if "clock" in stage else {}))

    def keys(self, path, items, extra):
        result = []
        for here, key in rows(self.show, path, items, "frame " + extra, "up ease" if path == "$.camera" else ""):
            key["frame"] = self.clock.frame(key["frame"], here + ".frame")
            if result and key["frame"] <= result[-1]["frame"]:
                self.show.fail(here + ".frame", "keys must increase, merge colliding keys")
            if "aim" in key:
                ease(self.show, here, key)
                if "up" in key:
                    vector(self.show, here + ".up", key["up"])
                self.anchor(here + ".aim", key["aim"])
                vector(self.show, here + ".eye", key["eye"])
                if type(key["fovY"]) not in (float, int) or not 0 < key["fovY"] < 180:
                    self.show.fail(here + ".fovY", "invalid field of view")
            if "preset" in key and key["preset"] not in ("day", "dusk", "night"):
                self.show.fail(here + ".preset", "unknown mood")
            if "value" in key and (type(key["value"]) not in (float, int) or not 0 <= key["value"] <= 1):
                self.show.fail(here + ".value", "expected unit intensity")
            result.append(key)
        if not result:
            self.show.fail(path, "empty keys")
        return result

    def edit(self):
        result, instances, cursor = [], set(), 0
        default = shell(self.show, self.speakers, self.data.get("shell", False), "$.shell")
        for path, item in rows(self.show, "$.edit", self.data["edit"], "span surface", "id page sourceIn portrait shell via"):
            start, end = self.clock.span(item["span"], path + ".span")
            if start != cursor:
                self.show.fail(path + ".span[0]", "surface gap" if start > cursor else "surface overlap")
            cursor = end
            entry = {"span": [start, end]}
            if item["surface"] == "A":
                fields(self.show, path, item, "span surface", "via")
                surface = dict(kind="Stage", stageId=self.stage_id)
            elif item["surface"] == "B":
                fields(self.show, path, item, "span surface id page sourceIn", "portrait shell via")
                instance = self.unique(path, item, instances)
                instances.add(instance)
                card = self.resource(path + ".page", item["page"], "page")
                offset = self.clock.frame(item["sourceIn"], path + ".sourceIn", local=True)
                if offset + end - start > self.assets[card]["frames"]:
                    self.show.fail(path + ".sourceIn", "page source overflow")
                surface = dict(kind="Page", instanceId=instance, cardId=card, inFrame=start, sourceIn=offset)
                selected = shell(self.show, self.speakers, item["shell"], path+".shell") if "shell" in item else default
                if selected:
                    if "portrait" in item:
                        self.show.fail(path+".portrait", "shell conflicts with portrait")
                    entry["shell"] = selected
                if "portrait" in item:
                    portrait = item["portrait"]
                    fields(self.show, path + ".portrait", portrait, "speakerId assetHandle identifiesSpeaker")
                    self.resource(path + ".portrait.assetHandle", portrait["assetHandle"], "portrait")
                    if identifier(self.show, path + ".portrait.speakerId", portrait["speakerId"]) not in self.speakers:
                        self.show.fail(path + ".portrait.speakerId", "unknown speaker")
                    if type(portrait["identifiesSpeaker"]) is not bool:
                        self.show.fail(path + ".portrait.identifiesSpeaker", "expected boolean")
                    entry["portrait"] = portrait
            else:
                self.show.fail(path + ".surface", "expected A or B")
            if "via" in item:
                entry["via"] = item["via"]
            entry["primarySurface"] = surface
            result.append(entry)
        if cursor != self.clock.frames:
            self.show.fail(f"$.edit[{len(result)-1}].span[1]" if result else "$.edit", "surface gap at end")
        return result

    def captions(self):
        intervals = []
        names = self.data["captions"]
        if not isinstance(names, list):
            self.show.fail("$.captions", "expected cue list")
        overrides = {}
        for index, item in enumerate(names):
            path = f"$.captions[{index}]"
            if isinstance(item, dict):
                fields(self.show, path, item, "cue side")
                if item["side"] not in ("left", "right"):
                    self.show.fail(path + ".side", "unknown speaker side")
                path += ".cue"
                name = identifier(self.show, path, item["cue"])
                overrides[name] = item["side"]
            else:
                name = identifier(self.show, path, item)
            if name not in self.clock.cues:
                self.show.fail(path, f"unknown cue {name}")
            cue, source = self.clock.cues[name]
            if cue["speaker"] not in self.speakers:
                self.clock.voice.fail(source + ".speaker", "unknown speaker")
            if self.assets.get(cue["text"], {}).get("kind") != "text":
                self.clock.voice.fail(source + ".text", "missing text resource")
            raw_start, start = self.clock.resolve(f"@cue:{name}.start", path)
            raw_end, end = self.clock.resolve(f"@cue:{name}.end", path)
            caption = dict(id=name, span=[start, end], speakerId=cue["speaker"], text=cue["text"])
            intervals.append(((raw_start, raw_end), source, caption))
        intervals.sort(key=lambda item: item[0])
        previous_end = 0
        for (raw_start, raw_end), source, _ in intervals:
            if previous_end > raw_start:
                self.clock.voice.fail(source + ".start", "simultaneous captions unsupported")
            previous_end = raw_end
        result = []
        for _, source, caption in intervals:
            start, end = caption["span"]
            if start >= end and "chars" not in self.clock.cues[caption["id"]][0]:
                self.clock.voice.fail(source + ".end", f"{caption['id']} collides, merge adjacent cues")
            if result and result[-1]["span"][1] > start:
                self.clock.voice.fail(source + ".start", "simultaneous captions unsupported")
            result.append(caption)
        if overrides or self.holds or any("chars" in self.clock.cues[c["id"]][0] for c in result):
            return compile_captions(self.clock, {c["id"]: c for c in result}, self.holds, self.speakers, overrides)
        return result, None

    def compile(self):
        canvas, clock = self.data["canvas"], self.clock
        plan = dict(schema="ShowPlan/v1", id=identifier(self.show, "$.id", self.data["id"]),
                    frames=clock.frames, fps=dict(p=clock.fps.numerator, q=clock.fps.denominator),
                    assets=self.assets, speakers=self.speakers, stage=self.stage(),
                    camera=self.keys("$.camera", self.data["camera"], "eye aim fovY"),
                    lighting=self.keys("$.lighting", self.data["lighting"], "preset"),
                    edit=self.edit(), titles=[])
        plan["captions"], plates = self.captions()
        if plates:
            plan["speakerPlates"] = plates
        for key in ("width", "height"):
            plan[key] = integer(self.show, "$.canvas." + key, canvas[key], 1)
        for path, item in rows(self.show, "$.titles", self.data["titles"], "span text role"):
            item["span"] = clock.span(item["span"], path + ".span")
            self.resource(path + ".text", item["text"], "text")
            if item["role"] not in ("hook", "label"):
                self.show.fail(path + ".role", "unknown title role")
            plan["titles"].append(item)
        plan["titles"].sort(key=lambda item: (item["span"], item["role"]))
        transitions(self.show, clock, plan, self._action_paths)
        check_camera(self.show, plan)  # Keys and action spans now share stage time.
        direct(self.show, clock, plan)
        report = dict(schema="CompileReport/v1", lines={self.show.name: self.show.lines,
                                                       clock.voice.name: clock.voice.lines},
                      positions=clock.positions, dependencies=clock.dependencies)
        return freeze(plan), report


def compile_show(text, alignment, audio_id):
    return Compiler(Source(text, "show.yaml"), Source(alignment, "alignment.yaml"), audio_id).compile()
