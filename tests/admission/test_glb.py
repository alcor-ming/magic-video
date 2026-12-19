import json
import struct
import tempfile
import unittest
from importlib import import_module
from pathlib import Path

from contracts.generation.canonical import ContractError
from distribution.admission.gates import admit, allowlist_gate, static_gate
from distribution.admission.glb import inspect_glb
from .test_admission_j7 import approve, chunk, image, jpeg, record


def pack(doc, blob):
    text = json.dumps(doc).encode()
    text += b" " * (-len(text) % 4)
    blob += bytes(-len(blob) % 4)
    return (struct.pack("<4sIII4s", b"glTF", 2, 28+len(text)+len(blob), len(text), b"JSON")
            + text + struct.pack("<I4s", len(blob), b"BIN\0") + blob)


def fixture(compressed=False, texture=None):
    payload = texture or image(254)
    blob = struct.pack("<15f", -.5, 0, 0, .5, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1)
    # Meshopt v1: one triangle with three new indices, followed by the 16-byte code table.
    blob += (bytes([225, 240])+bytes(16) if compressed else struct.pack("<3H", 0, 1, 2))+bytes(2)
    doc = dict(asset={"version": "2.0"}, scene=0, scenes=[dict(nodes=[0])], nodes=[dict(mesh=0)],
               meshes=[dict(primitives=[dict(attributes=dict(POSITION=0, TEXCOORD_0=1), indices=2, material=0)])],
               materials=[dict(pbrMetallicRoughness=dict(baseColorTexture=dict(index=0)))],
               textures=[dict(source=0)], images=[dict(bufferView=3, mimeType="image/png" if payload[0] == 137 else "image/jpeg")],
               accessors=[dict(bufferView=0, componentType=5126, count=3, type="VEC3", min=[-.5, 0, 0], max=[.5, 1, 0]),
                          dict(bufferView=1, componentType=5126, count=3, type="VEC2"),
                          dict(bufferView=2, componentType=5123, count=3, type="SCALAR")],
               buffers=[dict(byteLength=len(blob)+len(payload))],
               bufferViews=[dict(buffer=0, byteLength=36), dict(buffer=0, byteOffset=36, byteLength=24),
                            dict(buffer=0, byteOffset=60, byteLength=6),
                            dict(buffer=0, byteOffset=len(blob), byteLength=len(payload))])
    if compressed:
        name = "EXT_meshopt_compression"
        doc["extensionsUsed"] = doc["extensionsRequired"] = [name]
        doc["buffers"].append(dict(byteLength=6, extensions={name: dict(fallback=True)}))
        ext = dict(buffer=0, byteOffset=60, byteLength=18, count=3, byteStride=2, mode="TRIANGLES")
        doc["bufferViews"][2] = dict(buffer=1, byteLength=6, extensions={name: ext})
    return doc, blob+payload


class Models(unittest.TestCase):
    def test_gates(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/"desk.glb"
            for compressed in (False, True):
                data = pack(*fixture(compressed))
                path.write_bytes(data)
                manifest = [record(path.name, data)]
                self.assertTrue(admit(tmp, manifest, [approve(path.name, data)]))
                with self.assertRaisesRegex(ContractError, "missing-approval"):
                    admit(tmp, manifest, [])
            doc, blob = fixture()
            doc["asset"]["generator"] = "/Users/example/private"
            data = pack(doc, blob)
            path.write_bytes(data)
            with self.assertRaises(ContractError):
                static_gate(allowlist_gate(tmp, [record(path.name, data)]))

    def test_closed(self):
        for key, change in [("images", dict(uri="data:image/png;base64,AA==")),
                            ("buffers", dict(uri="https://invalid.example")),
                            ("bufferViews", dict(byteLength=999999)), ("accessors", dict(count=200000)),
                            ("nodes", dict(children=[0])), ("meshes", dict(extensions={"UNREVIEWED": {}}))]:
            doc, blob = fixture()
            doc[key][0].update(change)
            with self.subTest(change=change), self.assertRaises(ContractError):
                inspect_glb(pack(doc, blob), 100)
        data = pack(*fixture(True))
        for bad in (data[:-1], data+b"more", data.replace(b"glTF", b"glT2"), data.replace(b"JSON", b"BIN0"),
                    data.replace(b'"scene": 0', b'"scene": 1,"scene": 0')):
            with self.assertRaises(ContractError):
                inspect_glb(bad, 100)
        with self.assertRaises(ContractError):
            inspect_glb(data, 0)
        self.assertEqual(inspect_glb(pack(*fixture(texture=jpeg())), 1)["images"], 1)

    def test_exporter_metadata_is_removed_only_on_import(self):
        raw = image()
        dirty = pack(*fixture(texture=raw[:33]+chunk(b"eXIf", b"discard")+raw[33:]))
        with self.assertRaisesRegex(ContractError, "png-chunk"):
            inspect_glb(dirty, 1)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp).resolve()/"model.glb"
            path.write_bytes(dirty)
            clean, info = import_module("core.media.import.inputs").load("media", path)
            self.assertEqual(info["kind"], "glb")
            self.assertNotIn(b"discard", clean)
            self.assertEqual(inspect_glb(clean, 1)["triangles"], 1)


class FrozenEvidence(unittest.TestCase):
    def test_public_tiles_require_manifest_dependencies(self):
        from contracts.work.model import encode
        clip, images = import_module("core.media.import.evidence").freeze(
            "asset://public/run", "Lab", "2024-10-12", 16, 8, 2, [[0, 0, 4, 2]], bytes(768))
        uri, (data, size) = next(iter(images.items()))
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            (root/"tile.png").write_bytes(data)
            (root/"run.json").write_bytes(encode(clip))
            records = [record("tile.png", data, uri=uri, dimensions=size),
                       record("run.json", encode(clip), key="run", dependencies=[uri])]
            sign = [approve("run.json", encode(clip)), approve("tile.png", data)]
            self.assertTrue(admit(root, records, sign))
            records[1]["dependencies"] = []
            with self.assertRaisesRegex(ContractError, "evidence-closure"):
                admit(root, records, sign)
