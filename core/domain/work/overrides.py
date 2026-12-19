"""Work-scoped resolution and CAS-guarded persistence of LayoutOverrides/v1."""

from importlib import import_module

from contracts.assets.model import ResolvedAsset, domain_of
from contracts.generation.canonical import plain, require
from contracts.work.model import encode
from core.domain.work.impact import invalidate


def _overrides():
    return import_module("core.media.import.layout_overrides")


def resolve_layout_overrides(spec, catalog=None):
    """Resolve optional ShowResources/v1.layoutOverrides (inline or asset:// URI)."""
    raw = spec.get("layoutOverrides")
    if raw is None:
        return None
    mod = _overrides()
    if isinstance(raw, str):
        if catalog is None:
            return None
        require(raw in catalog.assets, "missing-asset", "$.layoutOverrides")
        asset = catalog.assets[raw]
        require(asset.kind == "json" and asset.size <= 1 << 20, "kind-mismatch", "$.layoutOverrides")
        return mod.parse_layout_overrides(catalog.content[raw], "$.layoutOverrides")
    return mod.validate_layout_overrides(raw, "$.layoutOverrides")


def commit_layout_overrides(store, variant_name, expected_rev, overrides, *, uri="asset://work/layout-overrides"):
    """Commit LayoutOverrides/v1 to a Work variant under CAS revision control."""
    require(domain_of(uri) == "work", "domain-mismatch", "$.layoutOverrides")
    canonical = _overrides().validate_layout_overrides(overrides)
    data = encode(canonical)
    rev, _, variants = store.load()
    require(expected_rev == rev, "cas-conflict")
    require(variant_name in variants, "unknown-variant")
    variant = variants[variant_name]
    sha = store.put(data)
    asset = plain(ResolvedAsset(
        uri, "work", store.work, "1", sha, len(data),
        source="layout-overrides", author="creator", owner=store.work,
        license="private", allowedPurposes=("preview", "final-render"), kind="json",
    ))
    changed = variant["media"].get(uri, {}).get("sha256") != sha
    variant["media"][uri] = asset
    if uri not in variant["references"]:
        variant["references"].append(uri)
        changed = True
    changes = invalidate(variant, ["resources"] if changed else [])
    committed = store.commit(rev, variants)
    return dict(asset=asset, overrides=canonical, **changes, **committed)
