from dataclasses import dataclass

from contracts.generation.canonical import require, strict_json
from contracts.generation.view import GenerationView
from contracts.work.model import digest
from core.domain.policy.compiler import compile_rules
from core.store.catalog.resolver import Catalog, install
from core.store.works.files import child, directory, read


@dataclass(frozen=True)
class Generation:
    view: GenerationView
    catalog: Catalog
    code: bytes
    runtime: dict


def open_generation(path, works=None):
    root = directory(path, separate_from=works)
    manifest = strict_json(read(child(root, "generation.json")))
    require(manifest["schema"] == "FixtureGeneration/v1", "invalid-generation")
    layers = manifest["layers"]
    require(layers.keys() <= {"product", "personal", "card", "work"} and "product" in layers, "invalid-layer")
    rules = compile_rules(**layers)
    profile = manifest["profile"]
    domains = ("public", "overlay") if profile == "personal" else ("public",)
    roots = {domain: child(root, domain) for domain in domains}
    catalog = install(roots, manifest["records"], manifest["generation_id"], manifest["policy_version"])
    code = read(child(root, "host.mjs"))
    require(digest(code) == manifest["runtime_id"], "runtime-mismatch")
    view = GenerationView(catalog.generation_id, catalog.policy_version, manifest["runtime_id"],
                          manifest["pack_pins"], catalog.assets, rules, profile,
                          manifest.get("private_pack", ""), manifest.get("verified_private_digest", ""))
    return Generation(view, catalog, code, manifest.get("runtime", {}))
