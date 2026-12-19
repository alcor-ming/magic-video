"""Static triangle assets with embedded images and bounded meshopt expansion."""
import struct
from hashlib import sha256

from contracts.assets.model import GLB_LIMIT
from contracts.generation.canonical import ContractError, require, strict_json
from .static import scan_text

MESHOPT = "EXT_meshopt_compression"
EXTENSIONS = {MESHOPT, "KHR_materials_emissive_strength", "KHR_materials_clearcoat", "KHR_mesh_quantization"}


def chunks(data):
    require(28 <= len(data) <= GLB_LIMIT and len(data) % 4 == 0, "glb-length")
    magic, version, size, length, tag = struct.unpack_from("<4sIII4s", data)
    require((magic, version, size, tag) == (b"glTF", 2, len(data), b"JSON")
            and 0 < length <= min(len(data)-28, 1 << 20) and length % 4 == 0, "glb-header")
    count, tag = struct.unpack_from("<I4s", data, 20+length)
    require(count == len(data)-28-length and count and tag == b"BIN\0", "glb-bin")
    try:
        text = data[20:20+length].decode("utf-8")
    except UnicodeError:
        raise ContractError("glb-json") from None
    return text, data[28+length:]


def document(data, urls=()):
    text, binary = chunks(data)
    doc = strict_json(text)
    require(isinstance(doc, dict) and isinstance(doc.get("asset"), dict)
            and doc["asset"].get("version") == "2.0", "glb-version")
    scan_text(text, urls, language="json")
    used = doc.get("extensionsUsed", [])
    required = doc.get("extensionsRequired", [])
    require(isinstance(used, list) and isinstance(required, list)
            and all(isinstance(x, str) and x in EXTENSIONS for x in used)
            and all(x in used for x in required), "glb-extension")
    stack = [doc]
    while stack:
        value = stack.pop()
        if isinstance(value, dict):
            require("uri" not in value, "glb-uri")
            ext = value.get("extensions", {})
            require(isinstance(ext, dict) and all(x in used for x in ext), "glb-extension")
            stack.extend(value.values())
        elif isinstance(value, list):
            stack.extend(value)
    return doc, binary


def integer(n, minimum=0):
    require(type(n) is int and n >= minimum, "glb-integer")
    return n


def index(rows, i):
    require(integer(i) < len(rows), "glb-index")
    return rows[i]


def region(row, limit):
    start = integer(row.get("byteOffset", 0))
    end = start + integer(row.get("byteLength"), 1)
    require(end <= limit, "glb-range")
    return slice(start, end)


def inspect_glb(data, pixels, urls=(), fingerprints=()):
    from .media import PNG, JPEG, png, jpeg

    doc, binary = document(data, urls)

    def rows(key, limit, minimum=0):
        group = doc.get(key, [])
        require(isinstance(group, list) and minimum <= len(group) <= limit
                and all(isinstance(row, dict) for row in group), "glb-"+key)
        return group

    require(not {"animations", "skins", "cameras"} & doc.keys(), "glb-static")
    buffers = rows("buffers", 2, 1)
    size = integer(buffers[0].get("byteLength"), 1)
    require(0 <= len(binary)-size <= 3 and not any(binary[size:]), "glb-padding")
    if len(buffers) == 2:
        require(buffers[1].get("extensions") == {MESHOPT: {"fallback": True}}
                and MESHOPT in doc.get("extensionsRequired", [])
                and integer(buffers[1].get("byteLength"), 1) <= 16 << 20, "glb-fallback")
    views = rows("bufferViews", 512, 1)
    require(sum(integer(view.get("byteLength"), 1) for view in views) <= 32 << 20, "glb-budget")
    expanded = 0
    for view in views:
        buffer = index(buffers, view.get("buffer"))
        region(view, buffer["byteLength"])
        ext = view.get("extensions", {}).get(MESHOPT)
        require(buffer is buffers[0] or ext, "glb-fallback")
        if ext is not None:
            require(isinstance(ext, dict) and integer(ext.get("buffer")) == 0, "glb-compressed")
            region(ext, size)
            stride, count = integer(ext.get("byteStride"), 1), integer(ext.get("count"), 1)
            mode = ext.get("mode")
            expanded += stride*count
            require(stride*count == view["byteLength"] and expanded <= 16 << 20
                    and view.get("byteStride", stride) == stride
                    and ((mode == "ATTRIBUTES" and stride <= 256 and stride % 4 == 0)
                         or (mode in ("TRIANGLES", "INDICES") and stride in (2, 4)))
                    and ext.get("filter", "NONE") in ("NONE", "OCTAHEDRAL", "QUATERNION", "EXPONENTIAL"),
                    "glb-compressed")
    accessors = rows("accessors", 512, 1)
    for a in accessors:
        view = index(views, a.get("bufferView"))
        count = integer(a.get("count"), 1)
        dtype = integer(a.get("componentType"))
        kind = a.get("type")
        require(dtype in (5120, 5121, 5122, 5123, 5125, 5126) and "sparse" not in a
                and kind in ("SCALAR", "VEC2", "VEC3", "VEC4"), "glb-accessor")
        width = (1 if dtype < 5122 else 2 if dtype < 5125 else 4) * (1 if kind == "SCALAR" else int(kind[-1]))
        stride = integer(view.get("byteStride", width), width)
        require(integer(a.get("byteOffset", 0))+(count-1)*stride+width <= view["byteLength"], "glb-accessor")
    materials = rows("materials", 64)
    faces = []
    for mesh in rows("meshes", 64, 1):
        parts = mesh.get("primitives")
        require(isinstance(parts, list) and 1 <= len(parts) <= 32, "glb-mesh")
        total = 0
        for part in parts:
            require(isinstance(part, dict) and part.get("mode", 4) == 4 and "targets" not in part
                    and isinstance(part.get("attributes"), dict), "glb-triangles")
            if "material" in part:
                index(materials, part["material"])
            attrs = part["attributes"]
            pos = index(accessors, attrs.get("POSITION"))
            require(pos["type"] == "VEC3" and pos["count"] <= 150000 and all(
                index(accessors, a)["count"] == pos["count"] for a in attrs.values()), "glb-position")
            count = pos["count"]
            if "indices" in part:
                indices = index(accessors, part["indices"])
                require(indices["type"] == "SCALAR" and indices["componentType"] in (5121, 5123, 5125),
                        "glb-indices")
                count = indices["count"]
            require(count % 3 == 0, "glb-triangles")
            total += count//3
        faces.append(total)
    nodes = rows("nodes", 128, 1)
    scene = rows("scenes", 1, 1)[0]
    pending = scene.get("nodes")
    require(isinstance(pending, list) and doc.get("scene", 0) == 0, "glb-scene")
    pending = pending.copy()
    seen = set()
    triangles = 0
    while pending:
        i = pending.pop()
        node = index(nodes, i)
        require(i not in seen and isinstance(node.get("children", []), list), "glb-node")
        seen.add(i)
        pending.extend(node.get("children", []))
        if "mesh" in node:
            triangles += index(faces, node["mesh"])
    require(len(seen) == len(nodes) and 0 < triangles <= 50000 and sum(faces) <= 50000, "glb-budget")
    images = rows("images", 32)
    for texture in rows("textures", 64):
        index(images, texture.get("source"))
    for image in images:
        view = index(views, image.get("bufferView"))
        require(view["buffer"] == 0 and not view.get("extensions"), "glb-image")
        body = binary[region(view, size)]
        if fingerprints:
            require(sha256(body).hexdigest() not in fingerprints, "local-match")
        mime = image.get("mimeType")
        require((mime == "image/png" and body.startswith(PNG)) or
                (mime == "image/jpeg" and body.startswith(JPEG)), "glb-image")
        w, h = (png if mime == "image/png" else jpeg)(body, pixels)
        pixels -= w*h
    return dict(triangles=triangles, nodes=len(nodes), images=len(images), extensions=doc.get("extensionsUsed", []))
