import base64
import json
import struct
import zlib

from apps.creator.workflow.generation import open_generation
from contracts.generation.canonical import ContractError
from contracts.work.model import digest, encode
from core.domain.work.plan import formal, stage_bundle
from .fixture import Journey, URI, fixture

OVERLAY = "asset://overlay/set/wall"
WORK = "asset://work/figure"
OTHER = "asset://public/stage/other"


def png(red=220):
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    header = struct.pack(">IIBBBBB", 4, 4, 8, 6, 0, 0, 0)
    rows = (b"\0" + bytes((red, 132, 74, 255)) * 4) * 4
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


class Resources(Journey):
    def test_overlay(self):
        path = self.gen / "generation.json"
        data = json.loads(path.read_bytes())
        (self.gen / "overlay/wall.png").write_bytes(png())
        data["records"].append(dict(data["records"][0], domain="overlay", uri=OVERLAY, pack_id="personal",
                                    kind="png", path="wall.png", dimensions=[4, 4], color="sRGB",
                                    sha256=digest(png()), size=len(png()), dependencies=[OTHER],
                                    allowedPurposes=["preview"]))
        path.write_bytes(encode(data))
        self.ready()
        self.add("overlay", self.show, "--uri", OVERLAY, error="invalid-overlay")
        self.cli("import", "--kind", "overlay", "--uri", URI, error="invalid-overlay")
        reply = self.cli("import", "--kind", "overlay", "--uri", OVERLAY, "--reference")
        self.assertEqual(self.store.get(reply["asset"]["sha256"]), png())
        manifest = self.base / "resources.json"
        manifest.write_bytes(encode(dict(schema="ShowResources/v1", speakers={"mei": dict(portrait=OVERLAY)})))
        self.add("resources", manifest)
        self.assertEqual(set(self.cli("plan")["formal"]["closure"]), {URI, OVERLAY, OTHER})
        gen = open_generation(self.gen)
        variant = self.store.load()[2]["wide"]
        bundle = stage_bundle(self.store, variant, gen)
        self.assertEqual(set(bundle["assets"]), {OVERLAY, OTHER})
        self.assertEqual(base64.b64decode(bundle["assets"][OVERLAY]["base64"]), png())
        for call in (lambda: formal(self.store, "wide", gen, "final-render"),
                     lambda: stage_bundle(self.store, variant, gen, "final-render")):
            with self.assertRaisesRegex(ContractError, "purpose-denied"):
                call()

    def test_public(self):
        path = self.gen / "generation.json"
        data = json.loads(path.read_bytes())
        data.update(profile="public", private_pack="", verified_private_digest="")
        del data["pack_pins"]["personal"], data["layers"]["personal"]
        path.write_bytes(encode(data))
        self.cli("new")
        self.cli("import", "--kind", "overlay", "--uri", OVERLAY, error="missing-asset")

    def test_inputs(self):
        self.ready()
        path = self.base / "resources.json"
        path.write_bytes(b'{"schema":"ShowResources/v1","actors":{},"actors":{}}')
        self.add("resources", path, error="duplicate-key")
        for invalid in [dict(schema="other"), dict(unknown={}), dict(props=[])]:
            path.write_bytes(encode({"schema": "ShowResources/v1", **invalid}))
            self.add("resources", path, error="invalid-resources")
        for key, value in [("uri", None), ("maskUri", ""), ("portrait", "file:art"), ("iconUri", "asset://bad/a")]:
            path.write_bytes(encode(dict(schema="ShowResources/v1", actors={"a": {"states": [{key: value}]}})))
            self.add("resources", path, error="invalid-uri")
        spec = dict(schema="ShowResources/v1", actors={"a": {"states": [{"sprite": {"uri": WORK}}]}},
                    stages={"b": {"layers": [{"uri": OTHER}]}})
        path.write_bytes(encode(spec))
        self.accept_fixture()
        affected = ["check", "final", "plan", "preview"]
        self.assertEqual(self.add("resources", path)["invalidatedAcceptances"], affected)
        self.assertFalse(self.add("resources", path)["invalidated"])
        self.assertEqual(self.cli("show")["inputs"]["resources"], digest(path.read_bytes()))
        self.cli("plan", error="missing-asset")
        art = self.base / "figure.png"
        art.write_bytes(png())
        self.add("media", art, "--uri", WORK)
        self.assertEqual(set(self.cli("plan")["formal"]["closure"]), {URI, OTHER, WORK})
        self.accept_fixture()
        art.write_bytes(png(180))
        self.assertEqual(self.add("media", art, "--uri", WORK)["invalidatedAcceptances"], affected)
        target = fixture(self.base, self.code, "next", unused=b"updated")
        self.assertEqual(self.cli("adopt", "--to", target)["assets"], [OTHER])
