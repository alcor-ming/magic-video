EDGES = {
    "script": ("alignment", "cover"),
    "audio": ("alignment",),
    "alignment": ("plan",),
    "show": ("plan",),
    "resources": ("plan",),
    "runtime": ("plan", "cover"),
    "rules": ("plan", "cover"),
    "metadata": ("cover",),
    "plan": ("preview", "check", "final"),
    "cover": ("final",),
}
RESULTS = {"script", "audio", "alignment", "plan", "preview", "check", "cover", "final"}


def invalidate(variant, changes):
    pending, seen = list(changes), set()
    while pending:
        name = pending.pop()
        if name not in seen:
            seen.add(name)
            pending.extend(EDGES.get(name, ()))
    affected = seen & RESULTS
    removed = sorted(affected.intersection(variant["accepted"]))
    for name in affected:
        variant["accepted"].pop(name, None)
        variant["derived"].pop(name, None)
    variant["invalid"] = sorted(affected.union(variant["invalid"]))
    return dict(invalidated=sorted(affected), invalidatedAcceptances=removed)
