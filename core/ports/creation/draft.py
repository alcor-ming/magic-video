import json
import os
import sys
from dataclasses import replace
from importlib import import_module
from pathlib import Path
from types import SimpleNamespace

from contracts.assets.model import ResolvedAsset, domain_of
from contracts.generation.canonical import ContractError, plain, require, strict_json
from contracts.work.model import digest, envelope, handle
from core.domain.timeline.compiler import compile_show
from core.domain.timeline.source import Source
from core.domain.work.overrides import resolve_layout_overrides
from core.domain.work.plan import bind_paper, load_resources, stage_bundle
from core.ports.creation.runtime import managed_directory
from core.store.catalog.files import register_path, regular
from core.store.generations.store import Store
from core.store.works.files import child, directory, exact_name, read


def generation_location(value):
    path = Path(value).absolute()
    require(".." not in path.parts, "unsafe-path")
    if path.name == "current.json" and path.parent.name == "managed":
        read(path, 1 << 20)
        return path.parent.parent, None
    if path.parts[-3:-1] == ("managed", "generations"):
        directory(path)
        return path.parents[2], path.name
    return directory(path), None


def pinned_generation(path, works, draft_root, pin):
    from apps.creator.delivery.generation import catalog, runtime
    from apps.creator.workflow.generation import Generation, open_generation
    from distribution import launcher
    from distribution.assembly.combine import records

    root, generation_id = generation_location(path)
    directory(root, separate_from=draft_root)
    directory(root, separate_from=works)
    if not any(os.path.lexists(root / key) for key in ("managed", "state")):
        manifest = read(root / "generation.json")
        identity = digest(manifest)
        require(pin in (None, identity), "generation-changed")
        gen = open_generation(root)
        require(read(root / "generation.json") == manifest, "generation-changed")
        return gen, identity
    store = Store(root)
    if generation_id is None and pin is None:
        row = store.selected()
        require(row, "generation-missing")
        generation_id = row["currentGen"]
    generation_id = generation_id or pin
    require(pin in (None, generation_id), "generation-changed")
    view, recipe, components = launcher.load(store, generation_id)
    content = {row["uri"]: components[name].files[row["path"]] for name, row in records(recipe)}
    code, lock = runtime(SimpleNamespace(store=store, view=view), content)
    return Generation(view, catalog(view, content), code, lock), generation_id


def local_path(folder, value, *, assets=False):
    register_path(value, {})
    require(not assets or value.startswith("assets/"), "draft-error", "expected assets/ path")
    return folder / value


def draft_overrides(folder):
    path = child(folder, "layoutOverrides.json")
    if not os.path.lexists(path):
        return None
    exact_name(path)
    regular(path.lstat(), False)
    return import_module("core.media.import.layout_overrides").parse_layout_overrides(read(path, 1 << 20), "$.layoutOverrides")


def managed(request):
    works = request["works"]
    root = managed_directory(request["directory"], works)
    work, variant = handle(request["work"]), handle(request["variant"])
    folder = directory(root / work / variant)
    require(folder == Path(request["draft_folder"]), "dev-isolation")
    descriptor = strict_json(read(folder / "draft.json", 1 << 20))
    require(isinstance(descriptor, dict) and {"schema", "audioId"} <= descriptor.keys()
            <= {"schema", "audioId", "resources", "assets", "audioFile", "envelopeFile", "layoutOverrides"}
            and descriptor["schema"] == "ManagedDraft/v1", "draft-error", "expected ManagedDraft/v1")
    require(descriptor.get("resources", "resources.json") == "resources.json", "draft-error", "resources path")
    require(descriptor.get("layoutOverrides", "layoutOverrides.json") == "layoutOverrides.json",
            "draft-error", "layoutOverrides path")
    sources = descriptor.get("assets", {})
    require(isinstance(sources, dict), "draft-error", "assets map")

    gen, pin = pinned_generation(request["generation"], works, root, request.get("pin"))
    media = import_module("core.media.import.inputs")
    show = media.text(read(folder / "show.yaml", 8 << 20))
    alignment = media.text(read(folder / "alignment.yaml", 8 << 20))
    plan, _ = compile_show(show, alignment, descriptor["audioId"])
    table = Source(alignment, "alignment.yaml").data
    clock = {key: table[key] for key in ("sampleRate", "samples")}
    if "envelopeFile" in descriptor:
        path = local_path(folder, descriptor["envelopeFile"])
        values = envelope(read(path, 8 << 20), table)
        plan = dict(plan, voiceEnvelope=dict(sampleRate=clock["sampleRate"], stepSamples=values["stepSamples"],
                                             rms=values["rms"]))
    if "audioFile" in descriptor:
        audio = local_path(folder, descriptor["audioFile"])
        require(audio.suffix.lower() == ".wav", "draft-error", "audioFile must be WAV")
        master = media.audio(read(audio, 64 << 20))
        require(all(master[key] == value for key, value in clock.items()), "audio-mismatch")

    assets, content = dict(gen.view.assets), dict(gen.catalog.content)
    authorization = set(gen.catalog.authorization)
    file_paths = {}
    for uri, relative in sources.items():
        require(domain_of(uri) == "work" and uri not in assets, "invalid-work-asset", uri)
        path = local_path(folder, relative, assets=True)
        if path.suffix.lower() == ".json":
            raw = media.imported(path)
            parsed = strict_json(raw)
            if isinstance(parsed, dict) and parsed.get("schema") in ("EvidenceClip/v1", "EvidenceClip/v2"):
                deps = tuple(
                    entry["uri"] for entry in (parsed.get("tiles", ()) if parsed["schema"] == "EvidenceClip/v1"
                                               else parsed.get("palette", ()))
                    if isinstance(entry, dict) and isinstance(entry.get("uri"), str)
                )
                data, metadata = raw, dict(kind="json", dependencies=deps)
            else:
                data, metadata = media.load("media", path)
        else:
            data, metadata = media.load("media", path)
        require(metadata["kind"] in ("png", "jpg", "jpeg", "font", "svg", "scene-module", "json"),
                "invalid-work-asset", uri)
        assets[uri] = ResolvedAsset(uri, "work", work, "draft", digest(data), len(data),
                                    source="draft", author="local", owner="local", license="unknown",
                                    allowedPurposes=("preview",), **metadata)
        content[uri] = data
        file_paths[uri] = path
        authorization.add((gen.view.generation_id, gen.view.policy_version, "work", uri, "preview"))
    gen = replace(gen, catalog=replace(gen.catalog, assets=assets, content=content, authorization=frozenset(authorization)))

    bundle = None
    spec = None
    resources = child(folder, "resources.json")
    if "resources" in descriptor or os.path.lexists(resources):
        data = read(resources, 8 << 20)
        store = SimpleNamespace(get=lambda _: data)
        variant = dict(inputs=dict(resources="resources"), media={})
        spec, _ = load_resources(store, variant, gen.catalog, plan)
        plan = bind_paper(spec, plan, table, gen.catalog)
        bundle = stage_bundle(store, variant, gen, file_paths=file_paths)
    overrides = draft_overrides(folder)
    if overrides is None and spec is not None:
        overrides = resolve_layout_overrides(spec, gen.catalog)
    if overrides is not None:
        plan = dict(plan, layoutOverrides=overrides)
    return dict(plan=plan, bundle=bundle, code=None if request.get("devRoot") else gen.code.decode(),
                pin=pin, clock=clock)


if __name__ == "__main__":
    request = strict_json(sys.stdin.read())
    try:
        if "generation" in request:
            result = managed(request)
        else:
            result, _ = compile_show(request["show"], request["alignment"], request["audioId"])
            if "layoutOverrides" in request and request["layoutOverrides"] is not None:
                lo = import_module("core.media.import.layout_overrides").parse_layout_overrides(request["layoutOverrides"])
                result = dict(result, layoutOverrides=lo)
            if request.get("withClock"):
                table = Source(request["alignment"], "alignment.yaml").data
                result = dict(plan=result, clock={key: table[key] for key in ("sampleRate", "samples")})
    except (ContractError, OSError, ValueError) as error:
        sys.exit(str(error))
    print(json.dumps(plain(result)))
