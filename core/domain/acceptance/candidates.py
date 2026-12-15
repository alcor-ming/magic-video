from contracts.generation.canonical import require
from contracts.receipt.chain import ref
from contracts.work.model import encode
from core.domain.work.impact import invalidate
from core.ports.providers.host import Candidates, binding


def cover_receipt(item):
    receipt = item["accepted"].get("cover")
    require(receipt and receipt["schema"] == "AcceptanceReceipt/v1" and receipt["target"] == "cover"
            and receipt["snapshot"] == ref(binding(item, "cover.compose")), "cover-required")
    return receipt


def accept_candidate(store, item, target, key):
    row, files, info = Candidates(store).load(key, item, target)
    for data in files.values():
        store.put(data)
    changes = []
    inputs = item["inputs"]
    if target == "audio":
        audio = row["outputs"]["master.wav"]
        if inputs.get("audio") != audio:
            changes.append("audio")
        inputs["audio"], item["master"] = audio, info
    elif target == "alignment":
        table = store.put(encode(info))
        if item["derived"].get("alignment") != table:
            changes.append("alignment")
        inputs["table"] = table
        item["ambiguities"] = []
    elif target == "sprite":
        image, atlas = row["outputs"][info["image"]], row["outputs"]["sheet.atlas.json"]
        if (inputs.get("sprite"), inputs.get("sheet")) != (atlas, image):
            changes.append("resources")
        inputs.update(sprite=atlas, sheet=image)
    else:
        changes.append("cover")
    impact = invalidate(item, changes)
    if target == "alignment":
        item["derived"]["alignment"] = inputs["table"]
    receipt = dict(row, schema="AcceptanceReceipt/v1", target=target, candidate=key)
    item["accepted"][target] = receipt
    item["invalid"] = sorted(set(item["invalid"]) - {target})
    return dict(receipt=receipt, **impact)
