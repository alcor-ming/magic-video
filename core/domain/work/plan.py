import base64
import json
from dataclasses import fields
from importlib import import_module
from types import MappingProxyType

from contracts.assets.model import ResolvedAsset
from contracts.generation.canonical import plain, require, strict_json
from contracts.generation.view import WorkPin
from contracts.work.model import FormalSnapshot, encode
from core.domain.timeline.compiler import compile_show
from core.store.catalog.resolver import Catalog, resolve_closure


def alignment_yaml(table):
    cues = []
    for row in table["cues"]:
        fields = ", ".join(key + ": " + json.dumps(value) for key, value in row.items())
        cues.append("  - {" + fields + "}")
    return "\n".join([f"{key}: {table[key]}" for key in ("audioId", "sampleRate", "samples")] + ["cues:"] + cues)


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


def resource_uris(resources):
    pending = [resources]
    while pending:
        value = pending.pop()
        if isinstance(value, dict):
            pending.extend(value.values())
        elif isinstance(value, list):
            pending.extend(value)
        elif isinstance(value, str) and value.startswith("asset://"):
            yield value


def stage_bundle(store, variant, generation, purpose="preview"):
    if "resources" not in variant["inputs"]:
        return None
    resources = strict_json(store.get(variant["inputs"]["resources"]))
    catalog = context(store, variant, generation.catalog)
    closure = resolve_closure(resource_uris(resources), catalog, purpose)
    assets = {uri: dict(kind=catalog.assets[uri].kind,
                        base64=base64.b64encode(catalog.content[uri]).decode("ascii")) for uri in closure}
    return dict(schema="StageBundle/v1", resources=resources, assets=assets)


def references(view, variant, store=None):
    uris = set(variant["references"])
    if store is not None and "resources" in variant["inputs"]:
        uris.update(resource_uris(strict_json(store.get(variant["inputs"]["resources"]))))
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


def dependencies(view, variant, catalog, purpose="preview", *, store=None):
    return resolve_closure(references(view, variant, store), catalog, purpose)


def compile_revision(store, variant, view, catalog, purpose="preview"):
    inputs = variant["inputs"]
    require("audio" in inputs and "show" in inputs, "missing-input")
    require("alignment" in variant["derived"], "realign-required")
    table = strict_json(store.get(variant["derived"]["alignment"]))
    master = import_module("core.media.import.inputs").audio(store.get(inputs["audio"]))
    require(master == variant["master"] and all(table[k] == master[k] for k in ("audioId", "samples", "sampleRate")), "realign-required")
    for name, key in inputs.items():
        if name not in ("audio", "show", "resources"):
            store.get(key)
    plan, report = compile_show(store.get(inputs["show"]).decode("utf-8-sig"),
                                alignment_yaml(table), master["audioId"])
    canvas = variant["canvas"]
    fps = plan["fps"]
    require(all(plan[k] == canvas[k] for k in ("width", "height")) and
            (fps["p"], fps["q"]) == tuple(canvas["fps"]), "canvas-mismatch")
    closure = dependencies(view, variant, context(store, variant, catalog), purpose, store=store)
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
