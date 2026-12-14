import base64
from dataclasses import fields
from importlib import import_module
from types import MappingProxyType

from contracts.assets.model import ResolvedAsset
from contracts.generation.canonical import plain, require, strict_json
from contracts.generation.view import WorkPin
from contracts.work.model import FormalSnapshot, alignment_track, encode, envelope
from core.domain.timeline.compiler import compile_show
from core.store.catalog.resolver import Catalog, resolve_closure


def context(store, variant, catalog):
    assets, content, auth = dict(catalog.assets), dict(catalog.content), set(catalog.authorization)
    for uri, record in variant["media"].items():
        asset = ResolvedAsset(**record)
        require(asset.domain == "work" and uri == asset.uri and asset.pack_id == store.work
                and asset.allowedPurposes == ("preview", "final-render"), "invalid-work-asset")
        assets[uri] = asset
        content[uri] = store.get(asset.sha256)
        auth.update((catalog.generation_id, catalog.policy_version, "work", uri, p) for p in asset.allowedPurposes)
    return Catalog(catalog.generation_id, catalog.policy_version, MappingProxyType(assets),
                   MappingProxyType(content), frozenset(auth))


# Partial bundles may override the public example within its own kind only.
BUILTINS = dict(stages={"window-theatre"}, actors={"paper-host"}, props={"red-lantern"},
                pages={"lantern-cutaway"}, speakers={"mei", "lin"},
                texts={"opening", "stageLabel", "lineOne", "lineTwo", "lineThree", "lineFour"})


def check_bindings(spec, plan):
    inputs = import_module("core.media.import.inputs")
    layered = plan["stage"]["stageId"] in spec.get("stages", {})
    for key, asset in plan["assets"].items():
        section = "speakers" if asset["kind"] == "portrait" else asset["kind"] + "s"
        at = f"$.{section}.{key}"
        inputs.handle(key, at)
        required = layered and section in ("actors", "props")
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
    for i, rule in enumerate(spec.get("allowedOcclusions", [])):
        at = f"$.allowedOcclusions[{i}]"
        inputs.valid(nodes.get(rule["target"]) == "actor", at + ".target")
        inputs.valid(rule["occluder"] in nodes or rule["occluder"] in ("brand", "hook", "label", "subtitle"),
                     at + ".occluder")


def load_resources(store, variant, catalog, plan=None):
    spec = strict_json(store.get(variant["inputs"]["resources"]))
    media = import_module("core.media.import.inputs")
    uris = media.resources(spec)
    if plan is not None:
        check_bindings(spec, plan)
    if catalog is not None:
        for uri, path in uris.items():
            require(uri in catalog.assets, "missing-asset", path)
        media.validate_fonts(spec, catalog)
    for speaker in spec.get("speakers", {}).values():
        speaker.pop("voiceProfile", None)
    return spec, uris


def stage_bundle(store, variant, generation, purpose="preview"):
    if "resources" not in variant["inputs"]:
        return None
    catalog = context(store, variant, generation.catalog)
    resources, uris = load_resources(store, variant, catalog)
    closure = resolve_closure(uris, catalog, purpose)
    assets = {uri: dict(kind=catalog.assets[uri].kind,
                        base64=base64.b64encode(catalog.content[uri]).decode("ascii")) for uri in closure}
    return dict(schema="StageBundle/v1", resources=resources, assets=assets)


def references(view, variant, store=None, catalog=None, plan=None):
    uris = set(variant["references"])
    if store is not None and "resources" in variant["inputs"]:
        uris.update(load_resources(store, variant, catalog, plan)[1])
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


def dependencies(view, variant, catalog, purpose="preview", *, store=None, plan=None):
    return resolve_closure(references(view, variant, store, catalog, plan), catalog, purpose)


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
    closure = dependencies(view, variant, context(store, variant, catalog), purpose, store=store, plan=plan)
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
