"""A leased generation is the only selection used by a session."""
import os
from contextlib import ExitStack

from contracts.activation import encode, identifier, sha, token
from contracts.assets.model import ResolvedAsset
from contracts.generation.canonical import require, strict_json
from core.store.generations import native
from core.store.generations.store import Store, checked, exists, new_id, read
from distribution.assembly.combine import compatibility, documents, object_key, records, rules_for, view_for
from distribution.assembly.source import Component


def content(store, row):
    path = store.object(row["domain"], object_key(row))
    require(exists(path), "missing-object")
    data = read(path)
    require(sha(data) == row["sha256"] and len(data) == row["size"], "digest-mismatch")
    return data


def load(store, gen, reference=None):
    folder = store.generation(gen)
    require(exists(folder), "generation-missing")
    checked(folder, True, True)
    body = read(folder / "manifest.json")
    require(sha(body) == gen and reference in (None, gen), "manifest-mismatch")
    manifest = strict_json(body)
    require(manifest["schema"] == "generation/v1", "invalid-manifest")
    recipe = manifest["recipe"]
    compatibility(recipe)
    rules = rules_for(recipe)
    payload = {}
    for name in ("rules.json", "catalog.json", "offline.json", "receipt.json"):
        data = read(folder / name)
        require(sha(data) == manifest["files"][name], "receipt-mismatch")
        payload[name] = data
    assets = {uri: ResolvedAsset(**row) for uri, row in strict_json(payload["catalog.json"]).items()}
    closure = {uri: asset.bundle_path for uri, asset in assets.items()}
    probe = identifier(strict_json(payload["receipt.json"])["smoke"])
    expected = documents(recipe, rules, assets, closure, probe)
    require(payload == {k: v for k, v in expected.items() if k != "manifest.json"}
            and body == expected["manifest.json"] and {p.name for p in folder.iterdir()} == expected.keys(),
            "generation-mismatch")
    components = {name: Component(descriptor, {}) for name, descriptor in recipe["tracks"].items()}
    require(assets.keys() == {row["uri"] for _, row in records(recipe)}, "catalog-mismatch")
    for name, row in records(recipe):
        asset = assets[row["uri"]]
        require(asset.sha256 == row["sha256"] and asset.domain == row["domain"]
                and "preview" in asset.allowedPurposes
                and all(dep in assets for dep in asset.dependencies + asset.derivedFrom), "catalog-mismatch")
        components[name].files[row["path"]] = content(store, row)
    return view_for(gen, recipe, assets, rules), recipe, components


def verify_generation(root, generation_id=None):
    store = Store(root)
    if generation_id is not None:
        return load(store, generation_id)[0]
    row = store.selected()
    require(row, "generation-missing")
    return load(store, row["currentGen"], row["manifestRef"])[0]


def lease_active(root, generation_id, job):
    store = Store(root)
    path = checked(store.state / "leases" / identifier(generation_id), True) / token(job)
    with checked(path).open("r+b") as stream:
        try:
            with native.locked(stream, wait=False):
                return False
        except BlockingIOError:
            return True


class Session:
    def __init__(self, store, job, lease, view, recipe):
        self.store, self.session_id, self.view = store, job, view
        self.lease = lease
        self.rows = {row["uri"]: row for _, row in records(recipe)}

    def __enter__(self):
        return self

    def __exit__(self, *args):
        release_lease(self)

    def asset(self, uri, purpose="preview"):
        require(self.lease is not None, "lease-closed")
        require(uri in self.rows, "missing-asset")
        require(purpose in self.view.assets[uri].allowedPurposes, "purpose-denied")
        return content(self.store, self.rows[uri])


def acquire_generation(root):
    store = Store(root)
    require(store.installation, "generation-missing")
    job = new_id()
    with ExitStack() as lease:
        with store.serial():
            row = store.selected()
            require(row, "generation-missing")
            folder = store.state / "leases" / row["currentGen"]
            folder.mkdir(exist_ok=True)
            stream = lease.enter_context((checked(folder, True) / job).open("x+b"))
            stream.write(encode(dict(pid=os.getpid(), operationId=row["operationId"])))
            stream.flush()
            lease.enter_context(native.locked(stream))
        view, recipe, _ = load(store, row["currentGen"], row["manifestRef"])
        return Session(store, job, lease.pop_all(), view, recipe)


def release_lease(session):
    if session.lease is not None:
        session.lease.close()
        session.lease = None


def open_work(session, pin, work_id, variant_id):
    require(session.lease is not None, "lease-closed")
    pin.validate(session.view if pin.generation_id == session.view.generation_id else None, work_id, variant_id)
    return session.view


def query_rules(session):
    return session.view.rules


def explain_rule(session, key):
    return query_rules(session).explain(key)
