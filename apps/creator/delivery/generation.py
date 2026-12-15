import os
from contextlib import contextmanager
from types import MappingProxyType

from apps.creator.workflow.generation import Generation, open_generation
from contracts.generation.canonical import ContractError, is_digest, require, strict_json
from contracts.work.model import digest
from core.store.catalog.resolver import Catalog, resolve
from core.store.works.files import child, directory, read
from distribution import launcher

HOST = "asset://public/runtime/host"
FRAME = "asset://public/runtime/frame"


def catalog(view, content):
    auth = frozenset((view.generation_id, view.policy_version, asset.domain, uri, purpose)
                     for uri, asset in view.assets.items() for purpose in asset.allowedPurposes)
    return Catalog(view.generation_id, view.policy_version, view.assets, MappingProxyType(content), auth)


def runtime(session, content):
    view = session.view
    manifest = read(child(session.store.generation(view.generation_id), "manifest.json"))
    require(digest(manifest) == view.generation_id, "manifest-mismatch")
    track = strict_json(manifest)["recipe"]["tracks"]["R"]
    lock = track["lock"]
    if HOST in content:
        require(view.assets[HOST].pack_id == track["manifest"]["pack"], "runtime-mismatch")
        code = content[HOST]
    else:
        # Like Chrome, an independently installed offline executable can be pinned by R.
        key = lock.get("hostSha256")
        require(is_digest(key), "missing-runtime", "hostSha256")
        try:
            root = directory(child(session.store.root, "runtime"))
            host = child(directory(child(root, key)), "host.mjs")
            require(os.path.lexists(host), "missing-runtime", "host.mjs")
            code = read(host)
        except FileNotFoundError as exc:
            raise ContractError("missing-runtime", "host.mjs") from exc
    require(digest(code) == lock.get("hostSha256", view.asset_pins.get(HOST)), "runtime-mismatch")
    require(all(isinstance(lock.get(k), str) for k in ("browser", "three", "esbuild")), "runtime-mismatch")
    return code, lock


@contextmanager
def selection(path, works, *, executable=False, final=False):
    root = directory(path, separate_from=works)
    if not any(os.path.lexists(child(root, n)) for n in ("managed", "state")):
        require(not final, "managed-required")
        yield open_generation(root), None
        return
    with launcher.acquire_generation(root) as session:
        view = session.view
        content = {uri: session.asset(uri) for uri in view.assets}
        assets = catalog(view, content)
        if final:
            resolve(FRAME, assets, "final-render")
            if HOST in content:
                resolve(HOST, assets, "final-render")
        code, lock = runtime(session, content) if executable else (b"", {})
        yield Generation(view, assets, code, lock), session


def previous(session, pin):
    # Short verification only. No historical execution, lazy reads or selection by directory scan.
    view = launcher.verify_generation(session.store.root, pin.generation_id)
    pin.validate(view, pin.work_id, pin.variant_id)
    return Generation(view, catalog(view, {}), b"", {})
