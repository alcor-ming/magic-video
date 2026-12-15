from dataclasses import fields

from contracts.generation.canonical import is_digest, require
from contracts.generation.view import WorkPin
from contracts.work.model import FormalSnapshot, digest, encode


def ref(value):
    return digest(encode(value))


def validate_display(display, plan):
    require(display.keys() == {"mode", "width", "height", "frames", "gpu", "pageAudioMuted", "color",
                               "dpr", "host", "lock", "drivers"}
            and display["mode"] == "final" and display["dpr"] == 1 and display["color"] == "sRGB"
            and display["pageAudioMuted"] is True and display["width"] == plan["width"]
            and display["height"] == plan["height"] and len(display["frames"]) == plan["frames"]
            and is_digest(display["host"]), "invalid-display")
    gpu = display["gpu"]
    require(gpu["schema"] == "GpuEvidence/v1" and gpu["hardware"] is True and gpu["trial"]["pass"]
            and gpu["backend"] in ("metal", "d3d11") and "ANGLE" in gpu["renderer"]
            and gpu["browser"] == display["lock"]["browser"], "invalid-gpu")
    for n, row in enumerate(display["frames"]):
        require(row.keys() == {"n", "pts", "sha256", "fonts"} and row["n"] == n
                and row["pts"] == n * plan["fps"]["q"] and is_digest(row["sha256"])
                and isinstance(row["fonts"], list), "invalid-frame", str(n))


def validate_video_meta(meta, plan, master):
    fixed = dict(schema="VideoMeta/v1", container="mp4", videoCodec="h264", pixFmt="yuv420p", audioCodec="aac")
    sizes = dict(width=plan["width"], height=plan["height"], frames=plan["frames"],
                 sampleRate=master["sampleRate"], channels=master["channels"])
    require(isinstance(meta, dict) and meta.keys() == fixed.keys() | sizes.keys() | {"bytes"}
            and all(meta[key] == value for key, value in fixed.items())
            and all(type(meta[key]) is int and meta[key] == value and value > 0 for key, value in sizes.items())
            and meta["width"] % 2 == meta["height"] % 2 == 0
            and type(meta["bytes"]) is int and meta["bytes"] > 0, "invalid-video-meta")


def validate_review(review, formal, cover, master):
    require(isinstance(review, dict) and
            review.keys() == {"schema", "formal", "cover", "master", "video", "videoMeta", "display"}
            and review["schema"] == "FinalReview/v1" and review["formal"] == ref(formal)
            and review["cover"] == ref(cover) and review["master"] == master
            and is_digest(review["video"]), "invalid-review")
    validate_video_meta(review["videoMeta"], formal["plan"], master)
    validate_display(review["display"], formal["plan"])


def check_chain(docs):
    formal, accepted, review, delivery, cover, pin, rules = (docs[name] for name in DOCUMENTS)
    require(formal.keys() == {field.name for field in fields(FormalSnapshot)}
            and formal["schema"] == "FormalSnapshot/v1" and formal["pin"] == pin
            and is_digest(formal["snapshot"]) and type(formal["revision"]) is int
            and 0 < formal["revision"] < delivery["revision"] and is_digest(delivery["snapshot"])
            and formal["plan"]["schema"] == "ShowPlan/v1" and WorkPin(**pin).rules_digest == ref(rules),
            "invalid-formal")
    for uri, bundle in formal["closure"].items():
        if not uri.startswith("asset://work/"):
            require(bundle == "/assets/" + pin["asset_pins"][uri], "invalid-closure", uri)
    require(cover["schema"] == "AcceptanceReceipt/v1" and cover["target"] == "cover"
            and cover["capability"] == "cover.compose" and set(cover["outputs"]) == {"cover.png"}
            and cover["outputs"]["cover.png"] == delivery["cover"], "invalid-cover")
    validate_review(review, formal, cover, delivery["master"])
    require(accepted == dict(schema="AcceptanceReceipt/v1", target="final", review=ref(review),
                             formal=ref(formal), cover=ref(cover)), "invalid-acceptance")
    display = review["display"]
    require(delivery["schema"] == "DeliveryReceipt/v1" and delivery["acceptance"] == ref(accepted)
            and delivery["formal"] == ref(formal) and delivery["pin"] == ref(pin)
            and delivery["rules"] == ref(rules) and delivery["gpu"] == display["gpu"]
            and delivery["frames"] == [row["sha256"] for row in display["frames"]]
            and delivery.get("video") == review["video"] and delivery.get("videoMeta") == review["videoMeta"]
            and is_digest(delivery["audio"]) and delivery["thirdPartySkills"] == 0, "invalid-delivery")


DOCUMENTS = ("formal.json", "acceptance.json", "review.json", "delivery.json",
             "cover-acceptance.json", "pin.json", "rules.json")
