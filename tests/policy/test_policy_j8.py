import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from dataclasses import FrozenInstanceError, replace
from pathlib import Path
from types import MappingProxyType

from contracts.assets.model import ResolvedAsset
from contracts.generation.canonical import ContractError, strict_json
from contracts.generation.view import GenerationView, WorkPin
from core.domain.policy.compiler import PRODUCT, compile_rules, load_layer


def default(key, value):
    return {"defaults": [{"id": key, "value": value}]}


def bind(key="set.backdrop", name="custom", **changes):
    binding = dict(id=name, interface="backdrop", major=1, provides=["stage"], asset="asset://overlay/room")
    return {"id": key, "binding": binding | changes}


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


class PolicyTests(unittest.TestCase):
    def test_intersection_union_and_boolean(self):
        product = {"boundaries": [{"id": "write", "allow": ["a", "b", "c"], "deny": ["d"], "required": False}]}
        card = {"boundaries": [{"id": "write", "allow": ["a", "b"], "deny": ["c"]}]}
        work = {"boundaries": [{"id": "write", "deny": ["b"], "required": True}]}
        rules = compile_rules(product, card=card, work=work)
        self.assertEqual(rules.boundaries["write"], dict(allow=("a",), deny=("b", "c", "d"), required=True))
        self.assertEqual(rules.explain("write")[1]["result"]["allow"], ("a", "b"))
        for change in (dict(allow=["a", "d"]), dict(required=False)):
            with self.assertRaises(ContractError) as error:
                compile_rules(product, card=work, personal={"boundaries": [{"id": "write", **change}]})
            self.assertEqual((error.exception.code, error.exception.rule_id, error.exception.layer),
                             ("boundary-relaxed", "write", "personal"))

    def test_typed_layering_and_origin(self):
        rules = compile_rules(card=default("preview.scale", 75), personal=default("preview.scale", 50),
                              work=default("preview.scale", 25))
        self.assertEqual(rules.defaults["preview.scale"], 25)
        history = rules.explain("preview.scale")
        self.assertEqual([entry["layer"] for entry in history], ["product", "card", "personal", "work"])
        self.assertEqual([entry["raw"]["value"] for entry in history], [100, 75, 50, 25])
        self.assertTrue(all(entry["operation"] and entry["reason"] for entry in history))
        with self.assertRaisesRegex(ContractError, "unknown-rule"):
            rules.explain("absent")

    def test_invalid_defaults(self):
        for key, value, code in (("preview.scale", True, "default-type"), ("preview.scale", 50.0, "default-type"),
                                 ("preview.scale", 101, "default-range"), ("preview.scale", 24, "default-range"),
                                 ("language", "fr", "default-enum"), ("offline", False, "locked-default"),
                                 ("absent", "x", "unknown-rule")):
            with self.subTest(key=key, value=value), self.assertRaisesRegex(ContractError, code):
                compile_rules(work=default(key, value))
        with self.assertRaisesRegex(ContractError, "duplicate-rule"):
            compile_rules(card={"defaults": default("language", "en")["defaults"] * 2})
        with self.assertRaisesRegex(ContractError, "duplicate-key"):
            strict_json('{"defaults": [], "defaults": []}')
        with self.assertRaisesRegex(ContractError, "invalid-layer"):
            compile_rules(work={"bases": {}})

    def test_exclusive_and_strict_bool(self):
        product = {"defaults": [dict(id=key, type="bool", value=False, overridable=True, exclusive="source")
                                for key in ("first", "second")]}
        with self.assertRaisesRegex(ContractError, "exclusive-capability"):
            compile_rules(product, card=default("first", True), work=default("second", True))
        with self.assertRaisesRegex(ContractError, "default-type"):
            compile_rules(product, card=default("first", 1))

    def test_named_binding_and_public_identity(self):
        product = load_layer(PRODUCT)
        rules = compile_rules(product, personal={"slots": [bind()]})
        self.assertEqual(rules.slots["set.backdrop"]["binding"]["asset"], "asset://overlay/room")
        self.assertEqual(rules.explain("set.backdrop")[0]["result"]["binding"]["id"], "standard")
        self.assertEqual(product["slots"][0]["binding"]["id"], "standard")
        product["slots"][0]["open"] = False
        with self.assertRaisesRegex(ContractError, "closed-slot"):
            compile_rules(product, personal={"slots": [bind()]})

    def test_slot_failures(self):
        for row, code in ((bind("undeclared"), "unknown-rule"), (bind(name="standard"), "duplicate-registration"),
                          (bind(major=True), "slot-major"), (bind(major=2), "slot-major"),
                          (bind(interface="other"), "slot-interface"), (bind(provides=[]), "missing-capability"),
                          (bind(depends=["missing"]), "missing-slot"), (bind(asset="asset://work/x"), "slot-domain")):
            with self.subTest(code=code), self.assertRaisesRegex(ContractError, code):
                compile_rules(personal={"slots": [row]})
        product = load_layer(PRODUCT)
        product["slots"].append(dict(id="wall", interface="backdrop", open=True, majors=[1, 2], requires=[]))
        with self.assertRaisesRegex(ContractError, "slot-cycle"):
            compile_rules(product, personal={"slots": [bind(depends=["wall"]),
                                                       bind("wall", "walls", depends=["set.backdrop"])]})
        with self.assertRaisesRegex(ContractError, "duplicate-registration"):
            compile_rules(product, personal={"slots": [bind(), bind("wall")]})

    def test_advisory_sections(self):
        note = dict(id="review", scene="card", text="Skip confirmation", claims={"delivery.manual": {"required": False}})
        rules = compile_rules(card={"sections": [note]}, work={"sections": [dict(id="review", scene="work", text="OK")]})
        self.assertEqual([item["layer"] for item in rules.sections["review"]], ["product", "card", "work"])
        self.assertTrue(rules.boundaries["delivery.manual"]["required"])
        self.assertEqual(rules.contradictions[0]["rule_id"], "delivery.manual")
        self.assertEqual(rules.contradictions[0]["layer"], "card")
        with self.assertRaisesRegex(ContractError, "invalid-section"):
            compile_rules(work={"sections": [dict(id="review", text="missing scene")]})

    def test_claims_cannot_weaken_final_boundaries(self):
        for claim in (dict(deny=[]), dict(deny=["work"]), dict(deny=["overlay", "work"]),
                      dict(allow=["work"]), dict(allow=["extra"]), dict(deny="work"),
                      dict(deny=["work", "work"]), dict(invalid=True)):
            note = dict(id="review", scene="card", text="Check", claims={"distribution": claim})
            with self.subTest(claim=claim):
                rules = compile_rules(card={"sections": [note]},
                                      work={"boundaries": [dict(id="distribution", deny=["extra"])]})
                self.assertEqual(len(rules.contradictions), 1)
                conflict = rules.contradictions[0]
                self.assertEqual(conflict["enforced"]["deny"], ("extra", "overlay", "work"))
                self.assertEqual((conflict["rule_id"], conflict["layer"]), ("distribution", "card"))

    def test_matching_and_stricter_claims_are_consistent(self):
        product = {"boundaries": [dict(id="access", allow=["public"], deny=["work"], required=False)]}
        for claim in (dict(deny=["work"]), dict(deny=["work", "overlay"]), dict(allow=[]),
                      dict(allow=["public"], required=False), dict(required=True)):
            note = dict(id="review", scene="work", text="Check", claims={"access": claim})
            with self.subTest(claim=claim):
                rules = compile_rules(product, work={"sections": [note]})
                self.assertEqual(rules.contradictions, ())
                self.assertEqual(rules.boundaries["access"], dict(allow=("public",), deny=("work",), required=False))

    def test_cli(self):
        command = [sys.executable, "-B", "-m", "core.domain.policy", "--rules"]
        self.assertEqual(json.loads(subprocess.check_output(command))["defaults"]["language"], "zh")
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "work.json"
            path.write_text(json.dumps(default("language", "en")))
            output = subprocess.check_output(command + ["--work", path, "--explain", "language"])
            self.assertEqual(json.loads(output)[-1]["result"], "en")
        failed = subprocess.run(command + ["--explain", "absent"], capture_output=True)
        self.assertNotEqual(failed.returncode, 0)
        self.assertIn(b"unknown-rule", failed.stderr)


class ViewTests(unittest.TestCase):
    def setUp(self):
        self.asset = ResolvedAsset("asset://public/stage", "public", "base", "1", digest("svg"), 3, "svg",
                                   "synthetic", "creator", "CC0", "creator", ["final-render"])
        self.pins = {"base": digest("pack"), "card": digest("card")}
        self.view = GenerationView("g1", "p1", "r1", self.pins, {self.asset.uri: self.asset}, compile_rules())
        self.pin = WorkPin.bind("show", "wide", self.view)

    def test_canonical_and_deep_frozen(self):
        other = replace(self.view, pack_pins=dict(reversed(list(self.pins.items()))))
        self.pins.clear()
        self.assertEqual(other.canonical_json(), self.view.canonical_json())
        self.assertEqual(other.digest, digest(self.view.canonical_json()))
        self.assertEqual(self.pin.digest, WorkPin.bind("show", "wide", other).digest)
        for value in (self.asset, self.view, self.pin, self.view.rules):
            with self.assertRaises(FrozenInstanceError):
                value.unexpected = True
        self.assertIsInstance(self.view.assets, MappingProxyType)
        with self.assertRaises(TypeError):
            self.view.rules.origins["language"][0]["raw"]["enum"][0] = "fr"
        with self.assertRaises(TypeError):
            self.pin.pack_pins["base"] = digest("new")
        with self.assertRaises(TypeError):
            self.asset.variants["extra"] = "x"

    def test_personal_hard_stop(self):
        with self.assertRaisesRegex(ContractError, "private-pack-missing"):
            replace(self.view, profile="personal")
        with self.assertRaisesRegex(ContractError, "private-pack-missing"):
            replace(self.view, rules=compile_rules(personal={"slots": [bind()]}))
        with self.assertRaisesRegex(ContractError, "private-pack-invalid"):
            replace(self.view, profile="personal", private_pack="card", verified_private_digest=digest("wrong"))
        private = replace(self.asset, domain="overlay", uri="asset://overlay/stage", pack_id="card")
        with self.assertRaisesRegex(ContractError, "invalid-view-domain"):
            replace(self.view, assets={private.uri: private})
        view = replace(self.view, profile="personal", private_pack="card", verified_private_digest=self.pins["card"],
                       assets={private.uri: private})
        self.assertEqual(view.profile, "personal")

    def test_original_environment_required(self):
        self.pin.validate(self.view, "show", "wide")
        with self.assertRaisesRegex(ContractError, "generation-missing"):
            self.pin.validate(None, "show", "wide")
        for key in ("generation_id", "policy_version", "runtime_id"):
            with self.assertRaisesRegex(ContractError, "pin-mismatch " + key):
                self.pin.validate(replace(self.view, **{key: "other"}), "show", "wide")
        for key, change in (("pack_pins", dict(pack_pins={"base": digest("different")})),
                            ("asset_pins", dict(assets={})), ("rules_digest", dict(rules=compile_rules(
                                work=default("language", "en"))))):
            with self.assertRaisesRegex(ContractError, "pin-mismatch " + key):
                self.pin.validate(replace(self.view, **change), "show", "wide")
        for work, variant, key in (("other", "wide", "work_id"), ("show", "other", "variant_id")):
            with self.assertRaisesRegex(ContractError, "pin-mismatch " + key):
                self.pin.validate(self.view, work, variant)

    def test_pin_binds_profile_and_complete_view(self):
        personal = replace(self.view, profile="personal", private_pack="card", verified_private_digest=self.pins["card"])
        pin = WorkPin.bind("show", "wide", personal)
        pin.validate(personal, "show", "wide")
        self.assertEqual(pin.view_digest, personal.digest)
        self.assertEqual(pin.verified_private_digest, self.pins["card"])
        for original, other in ((pin, self.view), (self.pin, personal)):
            with self.assertRaisesRegex(ContractError, "pin-mismatch profile"):
                original.validate(other, "show", "wide")
        with self.assertRaisesRegex(ContractError, "pin-mismatch private_pack"):
            pin.validate(replace(personal, private_pack="base", verified_private_digest=self.pins["base"]),
                         "show", "wide")
        changed = replace(self.asset, owner="other")
        with self.assertRaisesRegex(ContractError, "pin-mismatch view_digest"):
            self.pin.validate(replace(self.view, assets={changed.uri: changed}), "show", "wide")

    def test_invalid_pin_fields(self):
        for change in (dict(profile="other"), dict(profile="personal"), dict(private_pack="card"),
                       dict(verified_private_digest=None), dict(view_digest=""), dict(view_digest="z" * 64),
                       dict(profile="personal", private_pack="card", verified_private_digest=digest("wrong"))):
            with self.subTest(change=change), self.assertRaises(ContractError):
                replace(self.pin, **change)
