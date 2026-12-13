import shutil
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

from contracts.activation import sha
from contracts.generation.canonical import ContractError, require
from core.store.generations import native
from core.store.generations.store import Store, elapsed, error_code, exists, write
from distribution.launcher import content, load
from .combine import compatibility, documents, materialize, object_key, records, rules_for, smoke, view_for
from .source import verify_source


@contextmanager
def staging(store):
    path = Path(tempfile.mkdtemp(dir=store.managed, prefix=".candidate-"))
    try:
        yield path
    finally:
        for item in path.rglob("*"):
            native.writable(item)
        shutil.rmtree(path)


def publish(store, stage, components, recipe, files, gen):
    pending = []
    for name, row in records(recipe):
        key = object_key(row)
        target = store.object(row["domain"], key)
        if exists(target):
            content(store, row)
        else:
            source = stage / key
            write(source, components[name].files[row["path"]])
            pending.append((source, target))
    folder = stage / "generation"
    folder.mkdir()
    for name, body in files.items():
        write(folder / name, body)
    native.flush_dir(folder)
    destination = store.generation(gen)
    # Serialize only no-clobber renames. A concurrent identical build may have won.
    with store.serial():
        for source, target in pending:
            if not exists(target):
                source.rename(target)
        if not exists(destination):
            folder.rename(destination)
            native.seal(destination)
    for directory in {target.parent for _, target in pending} | {destination.parent}:
        native.flush_dir(directory)


def assemble(store, recipe, components, metrics, target=None):
    start = time.perf_counter()
    size = sum(row["size"] * 2 for _, row in records(recipe))
    require(shutil.disk_usage(store.managed).free >= size, "disk-full")
    with staging(store) as stage:
        rules, catalog, closure = materialize(stage, components, recipe)
        metrics["verify"] = elapsed(start)
        start = time.perf_counter()
        probe = smoke(catalog, recipe, rules)
        metrics["smoke"] = elapsed(start)
        start = time.perf_counter()
        files = documents(recipe, rules, catalog.assets, closure, probe)
        gen = sha(files["manifest.json"])
        view_for(gen, recipe, catalog.assets, rules)
        if target is None:
            publish(store, stage, components, recipe, files, gen)
        else:
            require(gen == target, "generation-mismatch")
        metrics["verify"] += elapsed(start)
    return gen


def sync(root, sources, *, profile=None, private_digest=None, work=None, apply=False,
         checkpoint=lambda step: None, replace=native.replace):
    start = time.perf_counter()
    store = Store(root, initialize=apply)
    try:
        current = store.recover() if apply else store.selected()
        previous, components = {}, {}
        if current:
            _, previous, components = load(store, current["currentGen"], current["manifestRef"])
        profile = profile or previous.get("profile", "public")
        if profile == "public":
            components.pop("privateP", None)
        for name, (source, ref) in sources.items():
            try:
                components[name] = verify_source(name, source, ref)
            except (OSError, ValueError, KeyError, TypeError) as exc:
                if name == "privateP" and error_code(exc) != "lfs-pointer":
                    raise ContractError("private-pack-invalid") from exc
                raise
        if private_digest is None:
            private_digest = previous.get("privateDigest", "") if profile == "personal" else ""
        tracks = {k: v.descriptor for k, v in components.items()}
        recipe = dict(profile=profile, tracks=tracks, privateDigest=private_digest,
                      work=previous.get("work") if work is None else work)
        compatibility(recipe)
        rules_for(recipe)
        old = previous.get("tracks", {})
        changed = sorted(k for k in tracks.keys() | old.keys() if tracks.get(k) != old.get(k))
        result = dict(pointer=current, changed=changed, profile=profile, pending=previous != recipe,
                      sources={k: v["receipt"] for k, v in tracks.items()})
        if not apply or previous == recipe:
            return result
        metrics = {"build": elapsed(start)}
        gen = assemble(store, recipe, components, metrics)
        checkpoint("staged")
        checking = time.perf_counter()
        load(store, gen)
        metrics["verify"] += elapsed(checking)
        row = store.activate(current, gen, gen, metrics, replace=replace, checkpoint=checkpoint)
        metrics["total"] = elapsed(start)
        return dict(result, pointer=row, pending=False, metrics=metrics)
    except Exception as exc:
        if apply:
            store.note(error_code(exc))
        raise


def rollback(root, target, *, repair=False, replace=native.replace):
    store = Store(root)
    require(store.installation, "generation-missing")
    try:
        with store.serial():
            if repair:
                history = store.history()
                try:
                    current = store.select_from(history)
                except (ContractError, FileNotFoundError):
                    current = None
                require(current is None or history.damaged, "repair-not-needed")
                expected = store.repair_base(history)
            else:
                expected = store.selected()
                require(expected, "generation-missing")
        _, recipe, components = load(store, target)
        metrics = {}
        assemble(store, recipe, components, metrics, target)
        row = store.activate(expected, target, target, metrics, repair=repair, replace=replace)
        if repair:
            store.note("pointer-repaired", row["operationId"])
        return dict(pointer=row, metrics=metrics)
    except Exception as exc:
        store.note(error_code(exc))
        raise


def status(root, recover=False):
    store = Store(root)
    if not store.installation:
        return dict(pointer=None)
    completed = ()
    try:
        with store.serial():
            history = store.history()
            completed = history.completed
            row = store.select_from(history, recover=recover)
            if history.damaged:
                raise ContractError(history.damaged[min(history.damaged)])
        if not row:
            return dict(pointer=None)
        view, recipe, _ = load(store, row["currentGen"], row["manifestRef"])
        return dict(pointer=row, profile=view.profile, view=view.digest,
                    sources={k: v["receipt"] for k, v in recipe["tracks"].items()})
    except (ContractError, OSError) as exc:
        trusted = None
        for entry in completed:
            try:
                load(store, entry["currentGen"], entry["manifestRef"])
                trusted = entry["currentGen"]
                break
            except (ContractError, OSError):
                continue
        return dict(error=error_code(exc), lastVerified=trusted)
