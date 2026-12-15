import json
import os
import sys
from pathlib import Path

from contracts.generation.canonical import plain, require
from contracts.generation.view import WorkPin
from contracts.work.model import encode, handle
from core.domain.work.plan import formal, stage_bundle
from core.ports.creation.draft import generation_location
from core.ports.creation.runtime import media_tools, offline, preview_dev as run_draft, require_formal_preview
from core.store.catalog.files import regular
from core.store.works.files import child, directory, publish, staged
from core.store.works.store import WorkStore
from . import review_sheet
from .changes import adopt, align, create, fork, import_input
from .generation import open_generation


def doctor(root, generation):
    require(os.access(root, os.R_OK | os.W_OK | os.X_OK) and root.stat().st_mode & 0o222, "work-permission")
    view = generation.view
    missing = [key for key, slot in view.rules.slots.items() if not slot.get("binding")
               or ("asset" in slot["binding"] and slot["binding"]["asset"] not in view.assets)]
    require(not missing, "missing-slot", ",".join(missing))
    receipt = generation.runtime
    require(isinstance(receipt, dict) and receipt, "missing-runtime", "offline receipt")
    return dict(generation=view.generation_id, view=view.digest, R=offline(doctor=receipt), media=media_tools(),
                P=dict(packs=plain(view.pack_pins), assets=len(view.assets), slots=sorted(view.rules.slots)))


def catalog(view, slot):
    slots = view.rules.slots
    if slot:
        require(slot in slots, "missing-slot", slot)
        slots = {slot: slots[slot]}
    bindings = [item["binding"] for item in slots.values() if "binding" in item]
    selected = {binding.get("asset") for binding in bindings}
    return dict(slots=plain(slots), cards=plain(tuple(bindings)),
                capabilities=sorted({cap for binding in bindings for cap in binding["provides"]}),
                assets={uri: plain(asset) for uri, asset in view.assets.items() if not slot or uri in selected})


def feed_target(value, *protected):
    if value is None:
        return None
    path = Path(value).absolute()
    require(".." not in path.parts and path.suffix.lower() != ".json", "feed-sheet-path")
    parent = directory(path.parent)
    require(not any(path == root or path.is_relative_to(root) for root in map(directory, protected)), "feed-sheet-path")
    for name in (path.name, path.with_suffix(".json").name):
        target = child(parent, name)
        if os.path.lexists(target):
            regular(target.lstat(), False)
    return path


def write_feed(path, plan, images, protected=()):
    data, result = review_sheet.build_feed_sheet(path, plan["fps"], plan["frames"], images)
    path = feed_target(path, *protected)
    sidecar = path.with_suffix(".json")
    with staged(path, data) as png, staged(sidecar, encode(result)) as metadata:
        publish(png, path)
        publish(metadata, sidecar)
    return result


def capture_feed(path, request, protected=()):
    plan = request["plan"]
    frames = sorted({n for _, n in review_sheet.sample_frames(plan["fps"], plan["frames"])})
    result = offline(**{**request, "frames": frames, "check": False})
    return write_feed(path, plan, result["images"], protected)


def preview_dev(args):
    if getattr(args, "feed_sheet", None) is not None:
        draft = getattr(args, "draft_root", None)
        require(bool(args.generation) if draft is not None else args.dev_root and not args.generation, "dev-isolation")
        protected = [args.root]
        if draft is not None:
            protected += [draft, generation_location(args.generation)[0]]
        args.feed_sheet = feed_target(args.feed_sheet, *protected)
    return run_draft(args)


def review_request(store, variant, generation, plan):
    request = dict(code=generation.code.decode(), plan=plan)
    bundle = stage_bundle(store, variant, generation)
    if bundle is not None:
        request["bundle"] = bundle
    return request


def review(store, args, generation, variant, rev, check):
    protected = (store.path.parent, args.generation)
    sheet = feed_target(getattr(args, "feed_sheet", None), *protected)
    snap, report = formal(store, args.variant, generation, expected_rev=rev)
    plan = plain(snap.plan)
    master, fps = variant["master"], plan["fps"]
    tail = plan["frames"] * fps["q"] * master["sampleRate"] - master["samples"] * fps["p"]
    require(tail >= 0, "master-truncated")
    frames = args.frames
    if check:
        frames = sorted(set([0, plan["frames"] - 1] + [cut["span"][0] for cut in plan["edit"]]))
        require(not generation.view.rules.contradictions, "rule-contradictions")
        require(len(frames) > 1 and plan["assets"], "missing-content")
    request = review_request(store, variant, generation, plan)
    result = offline(**request, frames=frames, check=check)
    if sheet:
        result["feedSheet"] = capture_feed(sheet, request, protected)
    return dict(schema="Check/v1" if check else "Review/v1", deliveryEligible=False, snapshot=snap.snapshot,
                revision=snap.revision, pin=snap.pin, closure=snap.closure, report=report,
                boundaries=generation.view.rules.boundaries, master=master,
                tailSeconds=[tail, fps["p"] * master["sampleRate"]], **result)


def execute(args):
    verb = args.command
    if verb == "preview":
        if args.dev:
            return preview_dev(args)
        require_formal_preview(args)
    require(args.generation, "generation-missing")
    generation = open_generation(args.generation, args.root)
    root = directory(args.root)
    view = generation.view
    if verb == "doctor":
        return doctor(root, generation)
    handle(args.variant)
    store = WorkStore(root, args.work, create=verb == "new")
    if verb == "new":
        return create(store, args, view)
    rev, key, variants = store.load()
    if hasattr(args, "expected_rev"):
        require(args.expected_rev == rev, "cas-conflict")
    if verb == "variant":
        fork(store, args, variants, view)
        return store.commit(rev, variants)
    require(args.variant in variants, "unknown-variant")
    item = variants[args.variant]
    WorkPin(**item["pin"]).validate(view, store.work, args.variant)
    if verb == "show":
        require(not args.explain or args.rules, "rules-required")
        prior = store.load(rev - 1)[2].get(args.variant, {}) if rev > 1 else {}
        old, new = prior.get("inputs", {}), item["inputs"]
        result = dict(rev=rev, snapshot=key, **item,
                      changedInputs=sorted(k for k in old.keys() | new.keys() if old.get(k) != new.get(k)),
                      check=item["derived"].get("check"))
        if args.rules:
            result["rules"] = view.rules.explain(args.explain) if args.explain else view.rules
        if args.check:
            result["check"] = review(store, args, generation, item, rev, True)
        return result
    if verb == "catalog":
        return catalog(view, args.slot)
    if verb == "plan":
        snap, report = formal(store, args.variant, generation, expected_rev=rev)
        return dict(formal=snap, report=report, storyboard=snap.plan["edit"], invalid=item["invalid"])
    if verb in ("preview", "check"):
        return review(store, args, generation, item, rev, verb == "check")
    if verb == "import":
        result = import_input(store, item, generation, args)
    elif verb == "align":
        result = align(store, item, args.file)
        if result["ambiguities"]:
            return dict(rev=rev, **result)
    elif verb == "adopt":
        result = adopt(store, item, args.variant, generation, open_generation(args.to, root))
        if not args.apply:
            return dict(rev=rev, dryRun=True, **result)
    return {**result, **store.commit(rev, variants)}


if __name__ == "__main__":
    request = json.load(sys.stdin)
    plan = request["plan"]
    if "path" in request:
        protected = tuple(generation_location(p["generation"])[0] if isinstance(p, dict) else Path(p)
                          for p in request["protected"])
        target = feed_target(request["path"], *protected)
        result = write_feed(target, plan, request["images"], protected)
    else:
        result = sorted({n for _, n in review_sheet.sample_frames(plan["fps"], plan["frames"])})
    print(json.dumps(result))
