"""Combine verified component snapshots. Only the pinned local evaluator runs."""
import subprocess
from pathlib import Path

from contracts.activation import digest, encode, identifier, sha
from contracts.generation.canonical import ContractError, named, plain, require, strict_json
from contracts.generation.view import GenerationView
from core.domain.policy.compiler import compile_rules
from core.domain.timeline.compiler import compile_show
from core.domain.timeline.source import CompileError
from core.store.catalog.resolver import install, resolve_closure
from distribution.admission.gates import admit
from .source import validate

HERE = Path(__file__).resolve().parent
FRAME = HERE.parents[1] / "web/stage3d-core/evaluate/frame.mjs"
THREE = strict_json((HERE.parents[1] / "web/package-lock.json").read_bytes())["packages"]["node_modules/three"]
API = dict(protocol="magic/v1", show="Show/v1", stage="FrameState/v1", three=THREE["version"])
CAPABILITIES = {"stage", "page", "portrait"}


def compatibility(recipe):
    tracks = recipe["tracks"]
    profile = recipe["profile"]
    require(profile in ("public", "personal"), "invalid-profile")
    if profile == "personal":
        require("privateP" in tracks, "private-pack-missing")
        require(tracks["privateP"]["receipt"]["content"] == recipe["privateDigest"], "private-pack-invalid")
    else:
        require("privateP" not in tracks and not recipe["privateDigest"], "unexpected-private-pack")
    require({"R", "publicP"} <= tracks.keys(), "missing-track")
    provided = tracks["R"]["manifest"]["provides"]
    require(tracks["R"]["lock"].get("three") == API["three"], "three-lock")
    capabilities = set(provided["capabilities"])
    require({"stage", "page"} <= capabilities <= CAPABILITIES, "missing-capability")
    packs = set()
    for name, descriptor in tracks.items():
        validate(name, descriptor)
        manifest = descriptor["manifest"]
        require(manifest["pack"] not in packs, "pack-conflict")
        packs.add(manifest["pack"])
        api = manifest["provides" if name == "R" else "requires"]
        require(api.keys() == API.keys() | {"capabilities"} and all(api[k] == v for k, v in API.items())
                and isinstance(api["capabilities"], list), "incompatible-api")
        require(set(api["capabilities"]) <= capabilities, "missing-capability")


def rules_for(recipe):
    layers = {name: item["manifest"]["rules"] for name, item in recipe["tracks"].items()}
    rules = compile_rules(layers["R"], card=layers["publicP"], personal=layers.get("privateP"),
                          work=recipe["work"])
    require(rules.origins and all(rules.explain(key) for key in rules.origins), "empty-policy")
    return rules


def view_for(gen, recipe, assets, rules):
    tracks = recipe["tracks"]
    pins = {item["manifest"]["pack"]: item["receipt"]["content"] for item in tracks.values()}
    private = tracks["privateP"]["manifest"]["pack"] if "privateP" in tracks else ""
    for slot in rules.slots.values():
        asset = slot.get("binding", {}).get("asset")
        require(not asset or asset in assets, "missing-asset")
    return GenerationView(gen, rules.digest, digest(tracks["R"]), pins, assets, rules,
                          recipe["profile"], private, recipe["privateDigest"])


def object_key(row):
    return digest(row)  # Includes domain, provenance, licence and usage restrictions.


def records(recipe):
    for track, item in recipe["tracks"].items():
        for row in item["manifest"]["records"]:
            yield track, row


def extract(folder, component, public):
    for row in component.spec["records"]:
        file = folder / row["path"]
        file.parent.mkdir(parents=True, exist_ok=True)
        with file.open("xb") as stream:
            stream.write(component.files[row["path"]])
    if public:
        admit(folder, component.spec["records"], component.spec["approvals"])


def materialize(directory, components, recipe):
    roots, rows = {}, []
    for name, component in components.items():
        domain = "overlay" if name == "privateP" else "public"
        directory_root = roots.setdefault(domain, directory / domain)
        extract(directory_root / name, component, domain == "public")
        rows.extend(dict(row, path=name + "/" + row["path"]) for row in component.spec["records"])
    rules = rules_for(recipe)
    catalog = install(roots, rows, digest(recipe), rules.digest, public_build=recipe["profile"] == "public")
    closure = resolve_closure(catalog.assets, catalog, "preview")
    return rules, catalog, dict(closure)


def smoke(catalog, recipe, rules):
    sample = recipe["tracks"]["publicP"]["manifest"]["sample"]
    require(set(sample) == {"show", "alignment", "audioId"} and named(sample["audioId"]), "invalid-sample")
    for role in ("show", "alignment"):
        require(sample[role] in catalog.assets and catalog.assets[sample[role]].pack_id ==
                recipe["tracks"]["publicP"]["manifest"]["pack"], "missing-sample")
    evaluator = "asset://public/runtime/frame"
    require(evaluator in catalog.assets and catalog.assets[evaluator].pack_id ==
            recipe["tracks"]["R"]["manifest"]["pack"] and catalog.content[evaluator] == FRAME.read_bytes(),
            "runtime-probe")
    try:
        plan, _ = compile_show(catalog.content[sample["show"]].decode(),
                               catalog.content[sample["alignment"]].decode(), sample["audioId"])
        inputs = dict(rules=rules.digest, packs={k: v["receipt"]["content"] for k, v in recipe["tracks"].items()})
        result = subprocess.run(["node", HERE / "probe.mjs"], input=encode(dict(plan=plan, inputs=inputs)),
                                capture_output=True, timeout=15)
        require(result.returncode == 0, "smoke-failed")
        return identifier(result.stdout.decode())
    except (CompileError, UnicodeError, subprocess.TimeoutExpired) as exc:
        raise ContractError("smoke-failed") from exc


def documents(recipe, rules, assets, closure, probe):
    files = {
        "rules.json": encode(plain(rules)),
        "catalog.json": encode(plain(assets)),
        "offline.json": encode(dict(closure=closure, objects={row["uri"]: object_key(row)
                                                             for _, row in records(recipe)})),
        "receipt.json": encode(dict(smoke=probe, sources={k: v["receipt"] for k, v in recipe["tracks"].items()})),
    }
    files["manifest.json"] = encode(dict(schema="generation/v1", recipe=recipe,
                                         files={name: sha(body) for name, body in files.items()}))
    return files
