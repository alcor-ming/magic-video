from importlib import import_module

from contracts.assets.model import ResolvedAsset, domain_of
from contracts.generation.canonical import named, plain, require, strict_json
from contracts.generation.view import WorkPin
from contracts.work.model import alignment_track, encode, envelope
from core.domain.work.impact import invalidate
from core.domain.work.plan import context, dependencies, references
from core.store.catalog.resolver import resolve

inputs = import_module("core.media.import.inputs")


def create(store, args, view):
    fps = args.fps
    require(args.width > 0 and args.height > 0 and fps > 0 and named(args.theme), "invalid-canvas")
    canvas = dict(width=args.width, height=args.height, fps=[fps.numerator, fps.denominator])
    pin = WorkPin.bind(store.work, args.variant, view)
    variant = dict(pin=plain(pin), canvas=canvas, theme=args.theme, inputs={"script": store.put(b"# Script\n")},
                   slots=args.slot or ["set.backdrop"], references=[], media={}, accepted={}, derived={},
                   invalid=[], deliveries=[])
    return store.commit(0, {args.variant: variant})


def fork(store, args, variants, view):
    require(args.variant not in variants, "variant-exists")
    _, _, previous = store.load(args.from_rev)
    require(args.source in previous, "unknown-variant")
    variant = previous[args.source]
    WorkPin(**variant["pin"]).validate(view, store.work, args.source)
    variant["pin"] = plain(WorkPin.bind(store.work, args.variant, view))
    if args.width is not None or args.height is not None:
        require(args.width and args.height and min(args.width, args.height) > 0, "invalid-canvas")
        variant["canvas"].update(width=args.width, height=args.height)
    invalid = dict.fromkeys([*variant["invalid"], "plan", "preview", "check", "cover", "final"])
    variant.update(accepted={}, deliveries=[], invalid=list(invalid))
    variant["derived"] = {k: v for k, v in variant["derived"].items() if k == "alignment"}
    variants[args.variant] = variant


def work_media(store, uri, data, source="import", **info):
    return plain(ResolvedAsset(uri, "work", store.work, "1", store.put(data), len(data), source=source,
                               author="creator", owner=store.work, license="private",
                               allowedPurposes=("preview", "final-render"), **info))


def import_input(store, variant, generation, args):
    kind = args.kind
    old, changes, detail = variant["inputs"], set(), {}
    if kind in ("public", "overlay"):
        require(domain_of(args.uri) == kind and args.file is None, "invalid-" + kind)
        asset = resolve(args.uri, generation.catalog, "preview")
        store.put(generation.catalog.content[asset.uri])
        detail["asset"] = plain(asset)
    elif kind == "alignment":
        table, ambiguous = inputs.alignment(args.file, alignment_track(variant))
        detail["ambiguities"] = ambiguous
        key = store.put(encode(table))
        if old.get("table") != key:
            changes.add("alignment")
        old["table"] = key
        variant["ambiguities"] = ambiguous
    else:
        require(args.file, "missing-file")
        if kind == "evidence":
            require(args.clip_spec and domain_of(args.uri) == "work", "evidence-input")
            spec = strict_json(inputs.imported(args.clip_spec))
            clip, images = import_module("core.media.import.evidence").extract(args.file, args.uri, spec)
            for uri, (image, size) in images.items():
                variant["media"][uri] = work_media(store, uri, image, clip["source"], kind="png",
                                                   dimensions=size, color="sRGB")
            detail["clip"] = clip
            data, info = encode(clip), dict(kind="json", source=clip["source"], dependencies=tuple(images))
        else:
            data, info = inputs.load(kind, args.file)
        if kind == "envelope":
            require("voice" in old, "missing-voice")
            envelope(data, variant["voice"])
        if kind in ("media", "evidence"):
            uri = args.uri
            require(domain_of(uri) == "work", "domain-mismatch")
            asset = work_media(store, uri, data, **info)
            if (uri in references(generation.view, variant, store)
                    and variant["media"].get(uri, {}).get("sha256") != asset["sha256"]):
                changes.add("resources")
            variant["media"][uri] = detail["asset"] = asset
        else:
            key = store.put(data)
            if old.get(kind) != key:
                changes.add(kind)
            old[kind] = key
            if kind == "voice":
                if kind in changes:
                    old.pop("envelope", None)
                variant["voice"] = detail["voice"] = info
            elif kind == "audio":
                variant["master"] = detail["master"] = info
    if args.reference:
        require(kind in ("public", "overlay", "media", "evidence"), "invalid-reference")
        if args.uri not in variant["references"]:
            variant["references"].append(args.uri)
            changes.add("resources")
    return {**detail, **invalidate(variant, changes)}


def align(store, variant, correction):
    track = alignment_track(variant)
    if correction:
        table, ambiguous = inputs.alignment(correction, track)
    else:
        require("table" in variant["inputs"], "missing-table")
        table = strict_json(store.get(variant["inputs"]["table"]))
        ambiguous = variant["ambiguities"]
    require(table["audioId"] == track["audioId"], "realign-required")
    if ambiguous:
        return dict(ambiguities=ambiguous)
    key = store.put(encode(table))
    changes = invalidate(variant, ["alignment"] if variant["derived"].get("alignment") != key else [])
    variant["inputs"]["table"] = variant["derived"]["alignment"] = key
    variant["ambiguities"] = []
    variant["invalid"] = sorted(set(variant["invalid"]) - {"alignment"})
    detailed = any("chars" in cue for cue in table["cues"])
    return dict(audio_id=table["audioId"], intervals=table["cues"], lines=table.get("lines", {}),
                granularity="character" if detailed else "sentence", wordHighlight=detailed, ambiguities=[], **changes)


def adopt(store, variant, name, current, target):
    old, new = current.view, target.view
    require(old.profile == new.profile, "profile-mismatch")
    before = dependencies(old, variant, context(store, variant, current.catalog), store=store)
    after = dependencies(new, variant, context(store, variant, target.catalog), store=store)
    delta = sorted(uri for uri in before.keys() | after.keys() if old.assets.get(uri) != new.assets.get(uri))
    changes = set()
    if delta:
        changes.add("resources")
    if old.runtime_id != new.runtime_id:
        changes.add("runtime")
    if old.rules != new.rules or old.policy_version != new.policy_version:
        changes.add("rules")
    variant["pin"] = plain(WorkPin.bind(store.work, name, new))
    packs = sorted(k for k in old.pack_pins.keys() | new.pack_pins.keys()
                   if old.pack_pins.get(k) != new.pack_pins.get(k))
    return dict(previous=old.generation_id, generation=new.generation_id, changed=sorted(changes),
                previousView=old.digest, view=new.digest, packs=packs, assets=delta, **invalidate(variant, changes))
