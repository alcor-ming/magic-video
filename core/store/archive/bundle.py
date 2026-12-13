import os
from pathlib import Path

from contracts.generation.canonical import ContractError, is_digest, require, strict_json
from contracts.receipt.chain import DOCUMENTS, check_chain, ref
from contracts.work.model import digest, encode
from core.media.delivery.sync import inputs, pulse, verify_sync
from core.store.catalog.files import register_path
from core.store.generations.native import seal
from core.store.works.files import child, directory, lineage, read
from distribution.admission.media import inspect_media

MANIFEST = "manifest.json"


def artifacts(delivery):
    frames = {"frame-%08d.png" % n: key for n, key in enumerate(delivery["frames"])}
    return dict(frames, **{"master.wav": delivery["audio"], "cover.png": delivery["cover"]})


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
        write(child(path, name), store.get(key))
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
    for name, key in expected.items():
        body = checked(root / name, key)
        if name == "master.wav":
            require(inputs.audio(body) == delivery["master"], "audio-mismatch", name)
        else:
            dimensions = inspect_media(name, body, 32_000_000)
            require(name == "cover.png" or dimensions == (plan["width"], plan["height"]), "frame-size", name)
    master = delivery["master"]
    signal = pulse(plan, master["sampleRate"], master["channels"])
    report = verify_sync(plan, review["display"], master, delivery["sync"]["transport"], signal)
    require(report == delivery["sync"], "invalid-sync")
    return dict(verified=True, archive=str(root), manifest=digest(raw),
                delivery=manifest["delivery"], files=len(files))
