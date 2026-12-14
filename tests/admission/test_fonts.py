import unittest

from contracts.assets.model import FONT_LIMIT, ResolvedAsset
from contracts.generation.canonical import ContractError
from distribution.admission.gates import approval_gate, binary_gate, Entry, matches_kind
from distribution.admission.media import font, inspect_media
from .font_fixture import square_font
from .test_admission_j7 import approve, record


class FontAdmission(unittest.TestCase):
    def test_sfnt_limits_and_approval(self):
        data = square_font()
        font(data, "ttf", 700)
        with self.assertRaisesRegex(ContractError, "font-weight"):
            font(data, "ttf", 400)
        for extension in ("ttf", "otf", "woff2"):
            self.assertTrue(matches_kind("font", extension))
            with self.assertRaises(ContractError):
                inspect_media("font." + extension, b"invalid header", 0)
        for name, body in [("a.otf", data), ("a.png", data), ("a.ttf", data[:16]),
                           ("a.ttf", b""), ("a.woff2", b"wOF2"+bytes(50)),
                           ("a.otf", b"OTTO"+bytes(30)), ("a.ttf", data+bytes(FONT_LIMIT))]:
            with self.subTest(name=name), self.assertRaises(ContractError):
                inspect_media(name, body, 0)
        asset = record("sample.ttf", data, kind="font")
        path = asset.pop("path")
        expanded = binary_gate({path: Entry(ResolvedAsset(**asset), data)})
        with self.assertRaisesRegex(ContractError, "missing-approval"):
            approval_gate(expanded, [])
        approval_gate(expanded, [approve(path, data)])
