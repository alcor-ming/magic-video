from graphlib import CycleError, TopologicalSorter
from pathlib import Path

from contracts.assets.model import domain_of
from contracts.generation.canonical import ContractError, named, require, strict_json
from contracts.policy.model import EffectiveRules


PRODUCT = Path(__file__).resolve().parents[3] / "policy" / "product.json"
LAYERS = ("product", "card", "personal", "work")
KINDS = ("boundaries", "defaults", "slots", "sections")


def load_layer(path):
    return strict_json(Path(path).read_text(encoding="utf-8"))


def names(values):
    return isinstance(values, list) and all(map(named, values)) and len(set(values)) == len(values)


def check_boundary(previous, patch, key, layer):
    require(patch and patch.keys() <= (previous.keys() if previous else {"allow", "deny", "required"}),
            "invalid-boundary", key, layer)
    for field, value in patch.items():
        if field == "required":
            require(type(value) is bool, "boundary-type", key, layer)
            require(value or not previous.get(field), "boundary-relaxed", key, layer)
        else:
            require(names(value), "boundary-type", key, layer)
            if field == "allow":
                require(set(value) <= set(previous.get(field, value)), "boundary-relaxed", key, layer)


def boundary(previous, patch, key, layer):
    check_boundary(previous, patch, key, layer)
    result = {**previous, **patch}
    if "deny" in patch:
        result["deny"] = sorted(set(previous.get("deny", ())) | set(patch["deny"]))
    if "allow" in result:
        result["allow"] = sorted(set(result["allow"]) - set(result.get("deny", ())))
    return result


def check_default(schema, value, key, layer):
    types = {"int": int, "bool": bool, "str": str, "float": float}
    require(named(schema.get("type")) and schema["type"] in types and type(schema.get("overridable")) is bool,
            "invalid-schema", key, layer)
    expected = types[schema["type"]]
    require(type(value) is expected, "default-type", key, layer)
    for bound in ("min", "max"):
        if bound in schema:
            limit = schema[bound]
            require(expected in (int, float) and type(limit) is expected, "invalid-schema", key, layer)
            require(value >= limit if bound == "min" else value <= limit, "default-range", key, layer)
    if "enum" in schema:
        choices = schema["enum"]
        require(isinstance(choices, list) and all(type(item) is expected for item in choices)
                and value in choices, "default-enum", key, layer)
    if "exclusive" in schema:
        require(expected is bool and named(schema["exclusive"]), "invalid-schema", key, layer)


def slot(previous, patch, registrations, key, layer):
    if previous:
        require(previous["open"] and patch.keys() == {"binding"}, "closed-slot", key, layer)
    else:
        require(patch.keys() <= {"open", "interface", "majors", "requires", "binding"}
                and type(patch.get("open")) is bool and named(patch.get("interface"))
                and names(patch.get("requires")), "invalid-slot", key, layer)
        majors = patch.get("majors")
        require(isinstance(majors, list) and len(majors) == 2 and all(type(num) is int for num in majors)
                and 1 <= majors[0] <= majors[1], "invalid-major-range", key, layer)
        if "binding" not in patch:
            return patch
    result = {**previous, **patch}
    binding = result["binding"]
    require(isinstance(binding, dict) and named(binding.get("id"))
            and binding.keys() <= {"id", "interface", "major", "provides", "depends", "asset"}
            and names(binding.get("depends", [])) and names(binding.get("provides")), "invalid-binding", key, layer)
    require(binding["id"] not in registrations, "duplicate-registration", key, layer)
    require(binding.get("interface") == result["interface"], "slot-interface", key, layer)
    minimum, maximum = result["majors"]
    require(type(binding.get("major")) is int and minimum <= binding["major"] <= maximum, "slot-major", key, layer)
    require(set(result["requires"]) <= set(binding["provides"]), "missing-capability", key, layer)
    if "asset" in binding:
        domain = domain_of(binding["asset"])
        require(domain == "public" or layer == "work" or (domain == "overlay" and layer == "personal"),
                "slot-domain", key, layer)
    registrations.add(binding["id"])
    return result


def validate_slots(slots, origins):
    graph = {key: item["binding"].get("depends", []) for key, item in slots.items() if "binding" in item}
    for key, dependencies in graph.items():
        require(set(dependencies) <= graph.keys(), "missing-slot", key, origins[key][-1]["layer"])
    try:
        TopologicalSorter(graph).prepare()
    except CycleError as error:
        key = error.args[1][0]
        raise ContractError("slot-cycle", key, origins[key][-1]["layer"]) from None


def compile_rules(product=None, *, card=None, personal=None, work=None):
    layers = (load_layer(PRODUCT) if product is None else product, card, personal, work)
    boundaries, defaults, slots, sections = {}, {}, {}, {}
    schemas, origins, kinds, registrations = {}, {}, {}, set()
    contradictions = []
    for layer, data in zip(LAYERS, layers):
        if data is None:
            continue
        require(isinstance(data, dict) and data.keys() <= set(KINDS), "invalid-layer", layer=layer)
        base = layer == "product"
        seen = set()
        for kind in KINDS:
            rows = data.get(kind, [])
            require(isinstance(rows, list), "invalid-rows", kind, layer)
            for row in rows:
                require(isinstance(row, dict) and named(row.get("id")), "invalid-rule", kind, layer)
                patch = row.copy()
                key = patch.pop("id")
                require(key not in seen, "duplicate-rule", key, layer)
                seen.add(key)
                require(base or kind == "sections" or key in kinds, "unknown-rule", key, layer)
                require(kinds.setdefault(key, kind) == kind, "rule-conflict", key, layer)
                if kind == "boundaries":
                    value = boundaries[key] = boundary(boundaries.get(key, {}), patch, key, layer)
                    operation, reason = "intersect/union", "deny wins, required can only tighten"
                elif kind == "defaults":
                    if base:
                        require(patch.keys() <= {"type", "value", "overridable", "enum", "min", "max", "exclusive"},
                                "invalid-schema", key, layer)
                        schemas[key] = patch
                    else:
                        require(schemas[key]["overridable"] and patch.keys() == {"value"}, "locked-default", key, layer)
                    value = patch.get("value")
                    check_default(schemas[key], value, key, layer)
                    defaults[key] = value
                    operation, reason = ("declare" if base else "override"), "matches product schema"
                elif kind == "slots":
                    value = slots[key] = slot(slots.get(key, {}), patch, registrations, key, layer)
                    operation, reason = ("declare" if base else "bind"), "compatible named interface"
                else:
                    require(patch.keys() <= {"text", "scene", "claims"} and named(patch.get("scene"))
                            and named(patch.get("text")) and isinstance(patch.get("claims", {}), dict),
                            "invalid-section", key, layer)
                    value = {**patch, "layer": layer}
                    sections.setdefault(key, []).append(value)
                    operation, reason = "append", "advisory only"
                origins.setdefault(key, []).append(dict(layer=layer, raw=patch, operation=operation,
                                                        result=value, reason=reason))
        active = set()
        for key, schema in schemas.items():
            if defaults[key] and "exclusive" in schema:
                group = schema["exclusive"]
                require(group not in active, "exclusive-capability", key, layer)
                active.add(group)
        validate_slots(slots, origins)
    for key in sorted(sections):
        for section in sections[key]:
            for target, claim in sorted(section.get("claims", {}).items()):
                require(target in boundaries and isinstance(claim, dict), "invalid-claim", target, section["layer"])
                enforced = boundaries[target]
                try:
                    check_boundary(enforced, claim, target, section["layer"])
                    denied = set(enforced.get("deny", ()))
                    conflict = ("deny" in claim and not denied.issubset(claim["deny"])
                                or not denied.isdisjoint(claim.get("allow", ())))
                except ContractError:
                    conflict = True
                if conflict:
                    contradictions.append(dict(section=key, layer=section["layer"], rule_id=target,
                                               claim=claim, enforced=enforced))
    return EffectiveRules(boundaries, defaults, slots, sections, origins, contradictions)
