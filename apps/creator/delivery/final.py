import os

from contracts.generation.canonical import is_digest, plain, require, strict_json
from contracts.receipt.chain import DOCUMENTS, check_chain, ref, validate_review
from contracts.work.model import encode
from core.domain.acceptance.candidates import cover_receipt
from core.domain.work.plan import assert_delivery_eligible, formal, stage_bundle
from core.media.delivery.display import capture, capture_markers, probe_video
from core.media.delivery.sync import markers, pulse, timeline, verify_sync
from core.ports.providers.verify import verify
from core.store.works.files import child, stream_digest
from core.store.works.store import exclusive


def snapshot(store, args, gen, item, rev, action):
    cover = cover_receipt(item)
    verify("cover.compose", {"cover.png": store.get(cover["outputs"]["cover.png"])})
    require(not gen.view.rules.contradictions, "rule-contradictions")
    snap, _ = formal(store, args.variant, gen, "final-render", expected_rev=rev)
    if action:
        snap = assert_delivery_eligible(store, args.variant, gen, snap, action=action)
    return plain(snap), cover


def inspect_final(store, args, gen, item, rev):
    snap, cover = snapshot(store, args, gen, item, rev, None)
    display, video_key, video_meta = capture(store, gen, snap["plan"], item["inputs"]["audio"], item["master"],
                                            bundle=stage_bundle(store, item, gen, "final-render"))
    review = dict(schema="FinalReview/v1", formal=store.put(encode(snap)), cover=ref(cover),
                  master=item["master"], video=video_key, videoMeta=video_meta, display=display)
    validate_review(review, snap, cover, item["master"])
    review_key = store.put(encode(review))
    with exclusive(child(store.path, "writer.lock")):
        folder = child(store.path, "reviews", create=True)
        video_path = child(folder, review_key + ".mp4")
        if os.path.lexists(video_path):
            actual, _ = stream_digest(video_path)
            require(actual == video_key, "digest-mismatch", video_path.name)
        else:
            store.export_object(video_key, video_path)
    return dict(review=review_key, video=video_key, videoPath=str(video_path), videoMeta=video_meta,
                evidence=review, objects=str(store.objects))


def verify_review(store, gen, item, review_key, snap, cover, *, spotcheck=True):
    require(is_digest(review_key), "review-required")
    review = strict_json(store.get(review_key))
    validate_review(review, snap, cover, item["master"])
    video_path, size = store.verify_object(review["video"])
    require(size == review["videoMeta"]["bytes"] and probe_video(video_path) == review["videoMeta"],
            "video-mismatch")
    if spotcheck:
        indices = markers(snap["plan"])
        display = capture_markers(gen, snap["plan"], indices, bundle=stage_bundle(store, item, gen, "final-render"))
        expected = review["display"]
        require(encode(display) == encode(dict(expected, frames=[expected["frames"][n] for n in indices])),
                "display-mismatch")
    return review


def accept_final(store, args, gen, item, rev):
    snap, cover = snapshot(store, args, gen, item, rev, "accept")
    review = verify_review(store, gen, item, args.review, snap, cover)
    receipt = dict(schema="AcceptanceReceipt/v1", target="final", review=args.review,
                   formal=review["formal"], cover=ref(cover))
    item["accepted"]["final"] = store.put(encode(receipt))
    item["invalid"] = sorted(set(item["invalid"]) - {"plan", "preview", "check", "final"})
    return dict(receipt=receipt)


def render(store, args, gen, item, rev):
    key = item["accepted"].get("final")
    require(is_digest(key) and "final" not in item["invalid"], "acceptance-required")
    current, cover = snapshot(store, args, gen, item, rev, "render")
    receipt = strict_json(store.get(key))
    snap = strict_json(store.get(receipt["formal"]))
    # The acceptance CAS itself advanced Work. Preserve its exact reviewed revision,
    # and recompile the current one even when another variant alone changed.
    require(store.load(snap["revision"])[1] == snap["snapshot"] and
            encode(dict(current, revision=snap["revision"], snapshot=snap["snapshot"])) == encode(snap),
            "stale-acceptance")
    review = verify_review(store, gen, item, receipt["review"], snap, cover, spotcheck=False)
    master, display, plan = item["master"], review["display"], snap["plan"]
    signal = pulse(plan, master["sampleRate"], master["channels"])
    report = verify_sync(plan, display, master, timeline(plan, display, master), signal)
    rules = plain(gen.view.rules)
    delivery = dict(schema="DeliveryReceipt/v1", acceptance=key, formal=ref(snap),
                    revision=rev, snapshot=current["snapshot"], pin=ref(snap["pin"]), rules=ref(rules),
                    master=master, audio=item["inputs"]["audio"], cover=cover["outputs"]["cover.png"],
                    video=review["video"], videoMeta=review["videoMeta"],
                    frames=[row["sha256"] for row in display["frames"]], gpu=display["gpu"],
                    sync=report, thirdPartySkills=0)
    docs = dict(zip(DOCUMENTS, (snap, receipt, review, delivery, cover, snap["pin"], rules)))
    check_chain(docs)
    refs = {name: store.put(encode(value)) for name, value in docs.items()}
    item["deliveries"].append(refs)
    return dict(receipt=delivery, delivery=refs["delivery.json"], video=review["video"],
                videoMeta=review["videoMeta"], objects=str(store.objects))
