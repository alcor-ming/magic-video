from apps.creator.workflow import changes, creator
from contracts.generation.canonical import plain, require, strict_json
from contracts.generation.view import WorkPin
from contracts.receipt.chain import ref
from contracts.work.model import handle
from core.domain.acceptance.candidates import accept_candidate
from core.domain.work.impact import invalidate
from core.domain.work.plan import formal
from core.media.delivery.display import cover
from core.ports.providers.host import Candidates, binding, generate
from core.ports.providers.verify import verify
from core.store.archive.bundle import export, verify_archive
from core.store.works.files import directory
from core.store.works.store import WorkStore, exclusive
from distribution import launcher
from .final import accept_final, inspect_final, render
from .generation import previous, selection


def execute(args):
    verb = args.command
    if verb == "archive":
        if args.verify:
            return verify_archive(args.verify)
        require(all((args.root, args.generation, args.work, args.variant)), "arguments")
    if verb == "preview":
        if args.dev:
            return creator.preview_dev(args)
        creator.require_formal_preview(args)
    require(args.generation, "generation-missing")
    final = (verb == "render" or getattr(args, "final", False) or getattr(args, "target", "") == "final")
    executable = final or verb in ("doctor", "preview", "check") or getattr(args, "check", False) or (
        verb == "cover" and not args.provider)
    with selection(args.generation, args.root, executable=executable, final=final) as (gen, session):
        root = directory(args.root)
        if verb == "doctor":
            return creator.doctor(root, gen)
        handle(args.variant)
        store = WorkStore(root, args.work, create=verb == "new")
        if verb == "new":
            return changes.create(store, args, gen.view)
        rev, key, variants = store.load()
        require(getattr(args, "expected_rev", rev) == rev, "cas-conflict")
        if verb == "variant":
            changes.fork(store, args, variants, gen.view)
            return store.commit(rev, variants)
        require(args.variant in variants, "unknown-variant")
        item = variants[args.variant]
        pin = WorkPin(**item["pin"])
        if session is None:
            pin.validate(gen.view, store.work, args.variant)
        elif verb == "adopt" and pin.generation_id != gen.view.generation_id:
            require(pin.work_id == store.work and pin.variant_id == args.variant, "pin-mismatch")
            gen = previous(session, pin)
        else:
            launcher.open_work(session, pin, store.work, args.variant)
        if verb in ("show", "catalog", "plan", "preview", "check", "archive"):
            return query(store, args, gen, item, rev, key)
        if verb in ("voice", "prepare", "cover", "align") and args.provider:
            require(not getattr(args, "file", None) and args.capability, "arguments")
            return generate(store, item, args.provider, args.capability, args.idempotency_key, cancel=args.cancel)
        if verb in ("align", "cover"):
            require(not args.cancel and not args.idempotency_key, "arguments")
        if verb == "cover":
            return offline_cover(store, gen, item)
        if verb == "adopt":
            with selection(args.to, root) as (target, other):
                require((session is None) == (other is None), "generation-type")
                result = changes.adopt(store, item, args.variant, gen, target)
                if session and result["previous"] != result["generation"]:
                    extra = invalidate(item, ["final"])
                    for field in extra:
                        result[field] = sorted(set(result[field] + extra[field]))
                if not args.apply:
                    return dict(rev=rev, dryRun=True, **result)
                return {**result, **store.commit(rev, variants)}
        if verb == "import":
            result = changes.import_input(store, item, gen, args)
        elif verb == "align":
            require(not args.capability, "arguments")
            result = changes.align(store, item, args.file)
            if result["ambiguities"]:
                return dict(rev=rev, **result)
        elif verb == "accept":
            require((args.target == "final") == bool(args.review), "arguments")
            if args.review:
                result = accept_final(store, args, gen, item, rev)
            else:
                result = accept_candidate(store, item, args.target, args.candidate)
        else:
            require(verb == "render", "arguments")
            result = render(store, args, gen, item, rev)
        return {**result, **store.commit(rev, variants, candidate=result if verb == "render" else None)}


def offline_cover(store, gen, item):
    snapshot = ref(binding(item, "cover.compose"))
    title = strict_json(store.get(item["inputs"]["metadata"]))["title"]
    store.get(item["inputs"]["script"])
    outputs = {"cover.png": cover(title, snapshot, gen.runtime)}
    verify("cover.compose", outputs)
    candidates = Candidates(store)
    with exclusive(candidates.guard):
        return candidates.stage(dict(provider="builtin", capability="cover.compose", snapshot=snapshot,
                                     idempotencyKey=snapshot), outputs)


def query(store, args, gen, item, rev, key):
    verb, view = args.command, gen.view
    if verb == "archive":
        return export(store, item, args)
    if verb == "catalog":
        return creator.catalog(view, args.slot)
    if verb == "plan":
        snap, report = formal(store, args.variant, gen, expected_rev=rev)
        return dict(formal=snap, report=report, storyboard=snap.plan["edit"], invalid=item["invalid"])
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
            result["check"] = creator.review(store, args, gen, item, rev, True)
        return result
    if verb == "check" and args.final:
        protected = (store.path.parent, args.generation)
        sheet = creator.feed_target(getattr(args, "feed_sheet", None), *protected)
        result = inspect_final(store, args, gen, item, rev)
        if sheet:
            snap, _ = formal(store, args.variant, gen, expected_rev=rev)
            request = creator.review_request(store, item, gen, plain(snap.plan))
            result["feedSheet"] = creator.capture_feed(sheet, request, protected)
        return result
    return creator.review(store, args, gen, item, rev, verb == "check")
