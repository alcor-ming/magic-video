from fractions import Fraction
from types import MappingProxyType

from .captions import compile_captions
from .director import direct, shell
from .source import Source
from .timebase import Clock, LIMIT, fields, identifier, integer, rows


def freeze(value):
    if isinstance(value, dict):
        return MappingProxyType({key: freeze(value[key]) for key in sorted(value)})
    if isinstance(value, list):
        return tuple(map(freeze, value))
    return value


def vector(source, path, value):
    if not isinstance(value, list) or len(value) != 3 or any(
        type(number) not in (float, int) or abs(number) > LIMIT for number in value
    ):
        source.fail(path, "expected finite xyz")
    return value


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
        fields(self.show, "$.stage", stage, "set nodes actions")
        self.stage_id = self.resource("$.stage.set", stage["set"], "stage")
        nodes, paths, self.pivots = {}, {}, set()
        for path, node in rows(self.show, "$.stage.nodes", stage["nodes"], "id asset at pivots", "parent"):
            name = self.unique(path, node, nodes)
            kind = "prop" if "parent" in node else "actor"
            self.resource(path + ".asset", node["asset"], kind)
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
        actions = {}
        for path, action in rows(self.show, "$.stage.actions", stage["actions"], "target", "span after delta keys"):
            target = action["target"]
            if not isinstance(target, str) or target in actions:
                self.show.fail(path + ".target", "invalid or duplicate channel")
            if target.endswith(".glow") and target[:-5] in nodes:
                fields(self.show, path, action, "target keys")
                action["keys"] = self.keys(path + ".keys", action["keys"], "value")
            else:
                self.anchor(path + ".target", target)
                fields(self.show, path, action, "target span delta after")
                vector(self.show, path + ".delta", action["delta"])
                if action["after"] not in ("hold", "reset"):
                    self.show.fail(path + ".after", "expected hold or reset")
                action["span"] = self.clock.span(action["span"], path + ".span")
            actions[target] = action
        return dict(stageId=self.stage_id, nodes=list(ordered.values()), actions=actions)

    def keys(self, path, items, extra):
        result = []
        for here, key in rows(self.show, path, items, "frame " + extra):
            key["frame"] = self.clock.frame(key["frame"], here + ".frame")
            if result and key["frame"] <= result[-1]["frame"]:
                self.show.fail(here + ".frame", "keys must increase, merge colliding keys")
            if "aim" in key:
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
        for path, item in rows(self.show, "$.edit", self.data["edit"], "span surface", "id page sourceIn portrait shell"):
            start, end = self.clock.span(item["span"], path + ".span")
            if start != cursor:
                self.show.fail(path + ".span[0]", "surface gap" if start > cursor else "surface overlap")
            cursor = end
            entry = {"span": [start, end]}
            if item["surface"] == "A":
                fields(self.show, path, item, "span surface")
                surface = dict(kind="Stage", stageId=self.stage_id)
            elif item["surface"] == "B":
                fields(self.show, path, item, "span surface id page sourceIn", "portrait shell")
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
        for index, name in enumerate(names):
            path = f"$.captions[{index}]"
            if identifier(self.show, path, name) not in self.clock.cues:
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
        if self.holds or any("chars" in self.clock.cues[name][0] for name in names):
            return compile_captions(self.clock, {c["id"]: c for c in result}, self.holds)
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
        direct(self.show, clock, plan)
        report = dict(schema="CompileReport/v1", lines={self.show.name: self.show.lines,
                                                       clock.voice.name: clock.voice.lines},
                      positions=clock.positions, dependencies=clock.dependencies)
        return freeze(plan), report


def compile_show(text, alignment, audio_id):
    return Compiler(Source(text, "show.yaml"), Source(alignment, "alignment.yaml"), audio_id).compile()
