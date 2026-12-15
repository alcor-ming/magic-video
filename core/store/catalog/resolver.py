from collections.abc import Mapping
from dataclasses import dataclass, replace
from graphlib import CycleError, TopologicalSorter
from types import MappingProxyType

from contracts.assets.model import DISTRIBUTE, ResolvedAsset, domain_of, known
from contracts.generation.canonical import ContractError, named, require
from .files import snapshot


@dataclass(frozen=True)
class Catalog:
    generation_id: str
    policy_version: str
    assets: Mapping
    content: Mapping
    authorization: frozenset


def install(roots, records, generation_id, policy_version, *, public_build=False):
    require(named(generation_id) and named(policy_version), "invalid-context")
    require(isinstance(roots, Mapping) and set(roots) <= {"public", "overlay", "work"}, "invalid-roots")
    require(not public_build or set(roots) == {"public"}, "private-root")
    manifests = {domain: {} for domain in roots}
    assets, paths, graph, packs = {}, {}, {}, {}
    for record in records:
        require(isinstance(record, Mapping) and "path" in record, "invalid-record")
        try:
            asset = ResolvedAsset(**{key: value for key, value in record.items() if key != "path"})
        except TypeError:
            raise ContractError("invalid-record") from None
        uri, domain, path = asset.uri, asset.domain, record["path"]
        require(domain in manifests and isinstance(path, str), "unavailable-domain")
        require(packs.setdefault(asset.pack_id, (domain, asset.version)) == (domain, asset.version), "pack-conflict")
        require(uri not in assets, "duplicate-uri")
        require(path not in manifests[domain], "duplicate-path")
        assets[uri], paths[uri] = asset, path
        manifests[domain][path] = (asset.size, asset.sha256)
        graph[uri] = asset.dependencies + asset.derivedFrom
    try:
        order = tuple(TopologicalSorter(graph).static_order())
    except CycleError:
        raise ContractError("dependency-cycle") from None
    authorization = set()
    for uri in order:
        require(uri in assets, "missing-dependency")
        asset = assets[uri]
        require(all(target in assets for target in asset.variants.values()), "missing-variant")
        allowed, restrictions = set(asset.allowedPurposes), set(asset.restrictions)
        for target in graph[uri]:
            allowed.intersection_update(assets[target].allowedPurposes)
            restrictions.update(assets[target].restrictions)
        if asset.domain != "public" or not all(map(known, (asset.license, asset.owner, asset.source, asset.author))):
            allowed.discard(DISTRIBUTE)
        if "no-distribution" in restrictions:
            allowed.discard(DISTRIBUTE)
        allowed.difference_update(item[5:] for item in restrictions if item.startswith("deny:"))
        assets[uri] = replace(asset, allowedPurposes=tuple(sorted(allowed)), restrictions=tuple(sorted(restrictions)))
        authorization.update((generation_id, policy_version, asset.domain, uri, purpose) for purpose in allowed)
    identities = set()
    trees = {domain: snapshot(root, manifests[domain], identities) for domain, root in roots.items()}
    content = {uri: trees[asset.domain][paths[uri]] for uri, asset in assets.items()}
    return Catalog(generation_id, policy_version, MappingProxyType(assets),
                   MappingProxyType(content), frozenset(authorization))


def resolve(uri, context, purpose):
    domain = domain_of(uri)
    require(uri in context.assets, "missing-asset")
    require(named(purpose) and (context.generation_id, context.policy_version, domain, uri, purpose)
            in context.authorization, "purpose-denied")
    return context.assets[uri]


def resolve_closure(uris, context, purpose):
    pending = [uris] if isinstance(uris, str) else list(uris)
    result = {}
    while pending:
        uri = pending.pop()
        if uri in result:
            continue
        asset = resolve(uri, context, purpose)
        result[uri] = asset.bundle_path
        pending.extend(asset.dependencies + asset.derivedFrom)
    return MappingProxyType(dict(sorted(result.items())))
