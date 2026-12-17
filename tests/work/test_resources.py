import base64
from importlib import import_module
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


def caption_skin(uri=WORK):
    return dict(stripBg="#ffd", stripBorder="#345f", textUnread="#6789ab", textRead="#112233ff",
                plateBorder="#345", plateText="#123", ornament=dict(uri=uri, width=100, height=80,
                top=-12, edgeOffset=-45, overhang=45, padNear=60, padFar=40))


def png(red=220):
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    header = struct.pack(">IIBBBBB", 4, 4, 8, 6, 0, 0, 0)
    rows = (b"\0" + bytes((red, 132, 74, 255)) * 4) * 4
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


class Resources(Journey):
    def test_caption_skin_fields(self):
        validate = import_module("core.media.import.inputs").resources
        path = "$.speakers.host.captionSkin"

        def inspect(skin):
            return validate(dict(schema="ShowResources/v1", speakers=dict(host=dict(captionSkin=skin))))

        skin = caption_skin()
        art = skin.pop("ornament")
        self.assertEqual(inspect(skin), {})
        self.assertEqual(inspect(dict(skin, frameStyle="filigree", ornament=dict(art, mirrorRight=False))),
                         {WORK: path + ".ornament.uri"})
        bad = [(None, ""), (dict(skin, frameStyle="plain"), ".frameStyle"), (dict(skin, extra=0), ".extra")]
        for key in skin:
            bad.append(({k: v for k, v in skin.items() if k != key}, "." + key))
        for key in [*skin, "stripInner", "stripShadow", "plateBgTop", "plateBgMid", "plateBgBottom", "plateAccent"]:
            for value in ("#12345", "blue", '#fff"/><path>', "#zzzz", 42):
                bad.append(({**skin, key: value}, "." + key))
        for key in art:
            bad.append((dict(skin, ornament={k: v for k, v in art.items() if k != key}), ".ornament." + key))
        for key, values in dict(width=[0, 401, True], height=[-1, 400.1], top=[-201, 201],
                                edgeOffset=[-201, 201], overhang=[-1, 301], padNear=[-1, 301],
                                padFar=[-1, 301], mirrorRight=[1], extra=["x"], uri=["file:a"]).items():
            for value in values:
                bad.append((dict(skin, ornament={**art, key: value}), ".ornament." + key))
        for item, suffix in bad:
            with self.subTest(item=item), self.assertRaises(ContractError) as caught:
                inspect(item)
            self.assertEqual(caught.exception.rule_id, path + suffix)

    def test_ornament_catalog(self):
        self.ready()
        manifest = self.base / "resources.json"
        for uri, error in [(URI, "kind-mismatch"), (WORK, "missing-asset")]:
            manifest.write_bytes(encode(dict(schema="ShowResources/v1", speakers=dict(mei=dict(captionSkin=caption_skin(uri))))))
            self.add("resources", manifest)
            self.assertIn("$.speakers.mei.captionSkin.ornament.uri", str(self.cli("plan", error=error)))
        art = self.base / "crest.png"
        art.write_bytes(png())
        self.add("media", art, "--uri", WORK)
        self.assertIn(WORK, self.cli("plan")["formal"]["closure"])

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
        spec = dict(schema="ShowResources/v1", actors={"a": {"uri": OTHER, "states": [
            {"span": [0, 5], "sprite": {"uri": WORK, "cols": 1, "rows": 1, "frames": 1, "fps": 2}}]}},
                    stages={"b": {"type": "layered-stage", "layers": [{"uri": OTHER}]}})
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

    def test_validation_paths_and_bindings(self):
        self.ready()
        manifest = self.base / "resources.json"

        def submit(error=None, **sections):
            manifest.write_bytes(encode(dict(schema="ShowResources/v1", **sections)))
            return self.add("resources", manifest, error=error)

        sprite = dict(uri=WORK, cols=2, rows=1, fps=2, frames=2)
        bad = [
            (dict(states=[dict(span=[3, 4]), dict(span=[1, 4])]), "states[0].span"),
            (dict(states=[dict(span=[1, True])]), "states[0].span[1]"),
            (dict(states=[dict(span=[2, 2])]), "states[0].span"),
            (dict(states=[dict(span=[0, 3.5])]), "states[0].span"),
            (dict(states=[{}]), "states[0].span"),
            (dict(faceBox=[.1, .3, 1.1, .6]), "faceBox"),
            (dict(faceMetrics=dict(foreheadY=.7, chinY=.4)), "faceMetrics.chinY"),
            (dict(faceMetrics=dict(foreheadY=.1, chinY=.4, eyeBox=[.6, .2, .5, .3])), "faceMetrics.eyeBox"),
        ]
        for k, v in (("frames", 3), ("rows", 0), ("cols", 1.5), ("fps", False)):
            bad.append((dict(sprite={**sprite, k: v}), "sprite." + k))
        for fields, path in bad:
            with self.subTest(path=path):
                reply = submit("invalid-resources", actors={"hero": dict(uri=WORK, **fields)})
                self.assertIn("$.actors.hero." + path, str(reply))
        for key in ("__proto__", "constructor", "prototype", "toString", "bad.id"):
            self.assertIn("$.texts." + key, str(submit("invalid-resources", texts={key: "text"})))
        self.assertIn("$.brand.dots[1]", str(submit("invalid-resources", brand=dict(text="test", dots=["#fff", "bad"]))))
        self.assertIn("$.brand.textRef", str(submit("invalid-resources", brand=dict(textRef="guest", dots=["#fff"]*2))))
        submit(texts={"mei": "Title"}, speakers={"mei": {"displayName": "Public", "voiceProfile": "internal"}},
               actors={"mei": dict(uri=URI, states=[dict(span=[2, 4]), dict(span=[0, 2], maskUri=OTHER)])},
               brand=dict(textRef="mei", dots=["#fed", "#234"]))
        self.assertEqual(set(self.cli("plan")["formal"]["closure"]), {URI, OTHER})
        gen = open_generation(self.gen)
        variant = self.store.load()[2]["wide"]
        self.assertNotIn("voiceProfile", stage_bundle(self.store, variant, gen)["resources"]["speakers"]["mei"])
        self.show.write_text(self.show.read_text().replace("lineOne", "customLine"))
        self.add("show", self.show)
        self.table["cues"][0]["text"] = "customLine"
        self.alignfile.write_bytes(encode(self.table))
        self.cli("align", "--file", self.alignfile)
        submit(speakers={"customLine": dict(name="Wrong kind")})
        self.assertIn("$.texts.customLine", str(self.cli("plan", error="invalid-resources")))
