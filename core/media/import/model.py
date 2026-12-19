"""Remove exporter metadata before admitting embedded GLB textures."""
import json
import struct
import zlib

from contracts.generation.canonical import require
from distribution.admission.glb import document, index, region
from distribution.admission.media import JPEG, PNG


def clean_image(body):
    if body.startswith(PNG):
        result = bytearray(PNG)
        start = len(PNG)
        while start < len(body):
            require(start+12 <= len(body), "png-length")
            size, kind = struct.unpack_from(">I4s", body, start)
            end = start+size+12
            require(end <= len(body) and zlib.crc32(body[start+4:end-4]) == int.from_bytes(body[end-4:end], "big"),
                    "png-crc")
            if kind not in (b"gAMA", b"cHRM", b"eXIf", b"oFFs", b"pHYs"):
                result.extend(body[start:end])
            start = end
        return result
    if body.startswith(JPEG):
        start = 2
        while body[start:start+2] == b"\xff\xe0":
            start += 2+int.from_bytes(body[start+2:start+4], "big")
        end = start
        while body[end:end+2] in (b"\xff\xe1", b"\xff\xe2"):
            end += 2+int.from_bytes(body[end+2:end+4], "big")
        return body[:start]+body[end:]
    return body


def clean_model(data):
    doc, binary = document(data)
    images, views = doc.get("images", []), doc.get("bufferViews")
    require(isinstance(images, list) and len(images) <= 32 and isinstance(views, list), "glb-image")
    blob = bytearray(binary)
    for image in images:
        require(isinstance(image, dict), "glb-image")
        view = index(views, image.get("bufferView"))
        require(isinstance(view, dict) and view.get("buffer") == 0, "glb-image")
        area = region(view, len(blob))
        clean = clean_image(blob[area])
        blob[area] = clean.ljust(view["byteLength"], b"\0")
        view["byteLength"] = len(clean)
    if blob == binary:
        return data
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    return (struct.pack("<4sIII4s", b"glTF", 2, 28+len(text)+len(blob), len(text), b"JSON")
            + text + struct.pack("<I4s", len(blob), b"BIN\0") + blob)
