import os
from pathlib import Path

from contracts.generation.canonical import ContractError, is_digest, require, strict_json
from contracts.receipt.chain import DOCUMENTS, check_chain, ref
from contracts.work.model import digest, encode
from core.media.delivery.display import probe_video
from core.media.delivery.sync import inputs, pulse, verify_sync
from core.store.catalog.files import register_path
from core.store.generations.native import seal
from core.store.works.files import MEDIA_LIMIT, child, directory, lineage, read, stream_digest
from distribution.admission.media import inspect_media

MANIFEST = "manifest.json"


def artifacts(delivery):
    return {"master.mp4": delivery["video"], "master.wav": delivery["audio"], "cover.png": delivery["cover"]}


def physical(path):
    root = directory(path)
    for part in (root, *root.parents):
        if part.name and not part.name.startswith("."):
            child(part.parent, part.name)
    return root


def export(store, item, args):
    require(item["deliveries"], "missing-delivery")
    refs = item["deliveries"][-1]
    require(isinstance(refs, dict) and refs.keys() == set(DOCUMENTS), "invalid-delivery")
    docs = {name: strict_json(store.get(key)) for name, key in refs.items()}
    check_chain(docs)
    receipt = docs["delivery.json"]
    files = {**refs, **artifacts(receipt)}
    target = Path(args.out).absolute()
    parent = physical(target.parent)
    ancestors = lineage(parent)[1]
    for root in (args.root, args.generation):
        require(lineage(root)[1][-1] not in ancestors, "root-overlap")
    path = child(parent, target.name)
    require(not os.path.lexists(path), "archive-exists")
    path.mkdir(mode=0o700)
    directory(path)
    manifest = dict(schema="ArchiveManifest/v1", files=files, delivery=refs["delivery.json"])
    for name, key in files.items():
        dest = child(path, name)
        if name == "master.mp4":
            store.export_object(key, dest, seal_dest=True)
        else:
            write(dest, store.get(key))
    write(path / MANIFEST, encode(dict(manifest, checksum=ref(manifest))))
    seal(path)
    return verify_archive(path)


def write(path, data):
    with path.open("xb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())
    seal(path)


def checked(path, expected):
    try:
        data = read(path)
        require(digest(data) == expected, "digest-mismatch")
        return data
    except (OSError, ContractError) as exc:
        raise ContractError("archive-file", path.name) from exc


def verify_archive(path):
    root = physical(path)
    child(root.parent, root.name)
    try:
        raw = read(child(root, MANIFEST))
        manifest = strict_json(raw)
        require(encode(manifest) == raw and manifest.pop("checksum") == ref(manifest)
                and manifest.keys() == {"schema", "files", "delivery"}
                and manifest["schema"] == "ArchiveManifest/v1", "invalid-manifest")
        files = manifest["files"]
        require(set(DOCUMENTS) <= files.keys() and all(map(is_digest, files.values()))
                and manifest["delivery"] == files["delivery.json"], "invalid-manifest")
    except (KeyError, TypeError, ValueError, AttributeError, OSError) as exc:
        raise ContractError("invalid-manifest", MANIFEST) from exc
    names = {}
    for entry in root.iterdir():
        register_path(entry.name, names)
        require(entry.name in files or entry.name == MANIFEST, "unlisted-file", entry.name)
    docs = {name: strict_json(checked(root / name, files[name])) for name in DOCUMENTS}
    check_chain(docs)
    delivery, review = docs["delivery.json"], docs["review.json"]
    plan = docs["formal.json"]["plan"]
    expected = artifacts(delivery)
    require(files.keys() == set(DOCUMENTS) | expected.keys() and
            all(files[name] == key for name, key in expected.items()), "invalid-manifest", MANIFEST)
    master = delivery["master"]
    video = root / "master.mp4"
    try:
        actual, size = stream_digest(video, limit=MEDIA_LIMIT)
        require(actual == delivery["video"] and size == delivery["videoMeta"]["bytes"], "digest-mismatch")
        meta = probe_video(video)
        require(meta == delivery["videoMeta"], "video-mismatch")
    except (OSError, ContractError) as exc:
        raise ContractError("archive-file", video.name) from exc
    require(inputs.audio(checked(root / "master.wav", expected["master.wav"])) == master,
            "audio-mismatch", "master.wav")
    inspect_media("cover.png", checked(root / "cover.png", expected["cover.png"]), 32_000_000)
    signal = pulse(plan, master["sampleRate"], master["channels"])
    report = verify_sync(plan, review["display"], master, delivery["sync"]["transport"], signal)
    require(report == delivery["sync"], "invalid-sync")
    return dict(verified=True, archive=str(root), manifest=digest(raw),
                delivery=manifest["delivery"], files=len(files))
