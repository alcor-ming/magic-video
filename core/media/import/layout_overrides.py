"""Schema validation and canonicalization for LayoutOverrides/v1."""

import math
import re

from contracts.generation.canonical import named, require, strict_json

ID = re.compile(r"[A-Za-z][A-Za-z0-9_-]{0,63}")
NODE_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}")
RESERVED = frozenset({
    "__proto__", "constructor", "prototype", "toString", "toLocaleString", "valueOf",
    "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "__defineGetter__",
    "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
})
FIELDS = {
    "x": (-960.0, 960.0),
    "y": (-540.0, 540.0),
    "fontSize": (12.0, 240.0),
    "spacing": (0.0, 160.0),
}
MAX_PAGES = 128
MAX_NODES_PER_PAGE = 256


def _finite(value):
    return type(value) in (int, float) and math.isfinite(value)


def _clean_number(value):
    rounded = round(float(value), 4)
    return int(rounded) if rounded.is_integer() else rounded


def validate_layout_overrides(value, path="$"):
    """Validate and return a clean canonical LayoutOverrides/v1 dict."""
    require(isinstance(value, dict) and set(value) == {"schema", "pages"}
            and value["schema"] == "LayoutOverrides/v1", "invalid-layout-overrides", path + ".schema")
    pages = value["pages"]
    require(isinstance(pages, dict) and len(pages) <= MAX_PAGES, "invalid-layout-overrides", path + ".pages")
    canonical_pages = {}
    for page_id, nodes in sorted(pages.items()):
        page_path = f"{path}.pages.{page_id}"
        require(named(page_id) and ID.fullmatch(page_id) and page_id not in RESERVED,
                "invalid-layout-overrides", page_path)
        require(isinstance(nodes, dict) and len(nodes) <= MAX_NODES_PER_PAGE,
                "invalid-layout-overrides", page_path)
        canonical_nodes = {}
        for node_id, entry in sorted(nodes.items()):
            node_path = f"{page_path}.{node_id}"
            require(named(node_id) and NODE_ID.fullmatch(node_id) and node_id not in RESERVED,
                    "invalid-layout-overrides", node_path)
            require(isinstance(entry, dict) and entry and set(entry) <= set(FIELDS),
                    "invalid-layout-overrides", node_path)
            clean_entry = {}
            for key, raw in sorted(entry.items()):
                lo, hi = FIELDS[key]
                require(_finite(raw) and lo <= raw <= hi, "invalid-layout-overrides", f"{node_path}.{key}")
                clean_entry[key] = _clean_number(raw)
            canonical_nodes[node_id] = clean_entry
        if canonical_nodes:
            canonical_pages[page_id] = canonical_nodes
    return dict(schema="LayoutOverrides/v1", pages=canonical_pages)


def parse_layout_overrides(data, path="$"):
    return validate_layout_overrides(strict_json(data), path)
