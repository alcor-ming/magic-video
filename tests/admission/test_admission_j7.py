import base64
import hashlib
import html
import io
import json
import os
import stat
import struct
import subprocess
import sys
import tempfile
import unittest
import wave
import zipfile
import zlib
from dataclasses import asdict, replace
from pathlib import Path
from unittest.mock import patch

from contracts.assets.model import DISTRIBUTE, ResolvedAsset, domain_of
from contracts.generation.canonical import ContractError
from core.store.catalog.files import register_path
from core.store.catalog.resolver import install, resolve, resolve_closure
from distribution.admission.archive import Limits
from distribution.admission.gates import (
    ApprovalRecord, admit, allowlist_gate, approval_gate, binary_gate, preview, static_gate,
)
from distribution.admission.media import PNG, inspect_media, svg
from distribution.admission.markup import style_ranges
from distribution.admission.static import (
    normalize, scan_attributes, scan_file, scan_normalized, valid_whatwg_authority, valid_whatwg_hostport,
)
from distribution.admission.yaml_scan import yaml_scalars


RENDER = "final-render"
SVG = Path("tests/fixtures/domains/stage.svg").read_bytes()
POINTER = b"version https://git-lfs.github.com/spec/v1\noid sha256:" + b"1" * 64 + b"\nsize 10\n"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def record(path, data, domain="public", key="stage", **changes):
    kind = path.rpartition(".")[2]
    metadata = dict(dimensions=[1, 1], color="sRGB") if kind in ("png", "jpg", "jpeg") else {}
    return dict(path=path, domain=domain, uri=f"asset://{domain}/{key}", pack_id=domain,
                version="1", sha256=digest(data), size=len(data), kind=kind,
                source="synthetic", author="fixture", owner="fixture", license="CC0",
                allowedPurposes=[RENDER, DISTRIBUTE], **metadata) | changes


def approve(path, data):
    return ApprovalRecord(path, digest(data), digest(preview(path, data)), "reviewer",
                          "2026-01-01T12:00:00Z", "APPROVED", "fixture", True)


def chunk(tag, body=b""):
    return struct.pack(">I", len(body)) + tag + body + struct.pack(">I", zlib.crc32(tag + body))


def image(pixel=0, width=1, height=1):
    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return PNG + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(bytes([0, pixel, 0, 0, 255]))) + chunk(b"IEND")


def jpeg():
    def marker(tag, data):
        return struct.pack(">HH", 0xff00 + tag, len(data) + 2) + data

    table = b"\x01" + bytes(16)
    return (b"\xff\xd8" + marker(0xdb, b"\0" + bytes([1] * 64)) +
            marker(0xc0, bytes([8, 0, 1, 0, 1, 1, 1, 17, 0])) +
            marker(0xc4, b"\0" + table + b"\x10" + table) +
            marker(0xda, bytes([1, 1, 0, 0, 63, 0])) + b"\x3f\xff\xd9")


def sound():
    stream = io.BytesIO()
    with wave.open(stream, "wb") as output:
        output.setparams((1, 2, 16000, 0, "NONE", ""))
        output.writeframes(bytes(32))
    return stream.getvalue()


def archive(files, compression=zipfile.ZIP_STORED):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w", compression=compression) as output:
        for path, data in files.items():
            output.writestr(path, data)
    return stream.getvalue()


class Fixture(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.temp = Path(temp.name)
        self.root = self.temp / "public"
        self.root.mkdir()

    def put(self, path, data, **options):
        target = self.root / path
        target.parent.mkdir(exist_ok=True, parents=True)
        target.write_bytes(data)
        return record(path, data, **options)

    def check_file(self, path, data, **options):
        item = self.put(path, data)
        try:
            return binary_gate(allowlist_gate(self.root, [item]), **options)
        finally:
            (self.root / path).unlink()


class CatalogTests(Fixture):
    def test_jpg_requires_bitmap_metadata(self):
        fields = record("stage.jpg", jpeg())
        del fields["path"]
        for kind in ("jpg", "image/jpg", "JPG", "PNG", " IMAGE/JPG ", "Image/Jpeg", " ImAgE ", "IMAGE/PNG", "JPEG"):
            asset = ResolvedAsset(**(fields | {"kind": kind}))
            for change in (dict(dimensions=(), color=""), dict(dimensions=()), dict(color="")):
                with self.subTest(kind=kind, change=change), self.assertRaisesRegex(ContractError, "invalid-media"):
                    replace(asset, **change)
                with self.subTest(kind=kind, change=change), self.assertRaisesRegex(ContractError, "invalid-media"):
                    item = fields | dict(path="stage.jpg", kind=kind) | change
                    install({"public": self.root}, [item], "g", "p")

    def test_grammar(self):
        self.assertEqual(domain_of("asset://public/s1/blue-3"), "public")
        for path in ("", "x/", "x//y", "./y", "..", "%2f", "a?", "a#b", "a\\b", "C:", "//host", "http://x",
                     "a@b", "ａ", "中", "A", "-a", "a-", "a--b", "a_b", "x\n"):
            with self.subTest(path=path), self.assertRaisesRegex(ContractError, "invalid-uri"):
                domain_of("asset://public/" + path)
        for uri in ("asset://PUBLIC/a", "asset://private/a", "ASSET://public/a", None):
            with self.assertRaises(ContractError):
                domain_of(uri)

    def test_domains_variants_and_identical_bytes(self):
        roots, records = {}, []
        for domain in ("public", "overlay", "work"):
            root = roots[domain] = self.temp / domain
            root.mkdir(exist_ok=True)
            (root / "art.svg").write_bytes(SVG)
            records.append(record("art.svg", SVG, domain))
        variant = self.put("alt.svg", SVG, key="alt", license="unknown")
        records[0]["variants"] = {"1:en:wide": variant["uri"]}
        context = install(roots, records + [variant], "g1", "p1")
        for item in records:
            self.assertEqual(resolve(item["uri"], context, RENDER).domain, item["domain"])
        public = resolve(records[0]["uri"], context, DISTRIBUTE)
        self.assertIn(("g1", "p1", "public", public.uri, DISTRIBUTE), context.authorization)
        self.assertEqual(public.variants["1:en:wide"], variant["uri"])
        for item in [*records[1:], variant]:
            with self.assertRaisesRegex(ContractError, "purpose-denied"):
                resolve(item["uri"], context, DISTRIBUTE)
        with self.assertRaisesRegex(ContractError, "missing-asset"):
            resolve("asset://work/alt", context, RENDER)
        with self.assertRaisesRegex(ContractError, "private-root"):
            install({"work": object()}, [], "g", "p", public_build=True)
        with self.assertRaisesRegex(ContractError, "root-alias"):
            install({"overlay": roots["overlay"], "work": roots["overlay"]}, records[1:], "g", "p")
        with self.assertRaises(TypeError):
            context.content[public.uri] = b""
        (self.root / "art.svg").write_bytes(b"changed")
        self.assertEqual(context.content[public.uri], SVG)

    def test_rights_and_closure(self):
        source = self.put("a.svg", SVG, key="a", restrictions=["credit"], allowedPurposes=[RENDER])
        middle = self.put("b.svg", SVG, key="b", restrictions=["local"], dependencies=[source["uri"]])
        result = self.put("c.svg", SVG, key="c", derivedFrom=[middle["uri"]])
        context = install({"public": self.root}, [result, middle, source], "g", "p")
        asset = resolve(result["uri"], context, RENDER)
        self.assertEqual(asset.restrictions, ("credit", "local"))
        self.assertEqual(asset.allowedPurposes, (RENDER,))
        with self.assertRaises(ContractError):
            resolve(result["uri"], context, DISTRIBUTE)
        closure = resolve_closure(result["uri"], context, RENDER)
        self.assertEqual(set(closure), set(context.assets))
        self.assertEqual(set(closure.values()), {"/assets/" + digest(SVG)})
        with self.assertRaises(TypeError):
            closure[result["uri"]] = "elsewhere"

    def test_dependency_failures(self):
        item = self.put("a.svg", SVG)
        for change, code in ((dict(derivedFrom=[item["uri"]]), "dependency-cycle"),
                             (dict(dependencies=["asset://work/x"]), "cross-domain"),
                             (dict(dependencies=["asset://overlay/x"]), "cross-domain"),
                             (dict(variants={"fr": "asset://public/x"}), "missing-variant"),
                             (dict(dependencies=["asset://public/x"]), "missing-dependency")):
            with self.assertRaisesRegex(ContractError, code):
                install({"public": self.root}, [item | change], "g", "p")
        with self.assertRaisesRegex(ContractError, "duplicate-uri"):
            install({"public": self.root}, [item, record("other.svg", SVG + b"x")], "g", "p")

    def test_aliases(self):
        item = self.put("a.svg", SVG)
        alias = self.temp / "alias"
        os.link(self.root / "a.svg", alias)
        with self.assertRaisesRegex(ContractError, "unsafe-file"):
            allowlist_gate(self.root, [item])
        alias.unlink()
        (self.root / "a.svg").rename(alias)
        (self.root / "a.svg").symlink_to(alias)
        with self.assertRaisesRegex(ContractError, "unsafe-file"):
            allowlist_gate(self.root, [item])
        (self.root / "a.svg").unlink()
        os.mkfifo(self.root / "a.svg")
        with self.assertRaisesRegex(ContractError, "unsafe-file"):
            allowlist_gate(self.root, [item])

    def test_swap_before_open(self):
        item = self.put("a.svg", SVG)
        target = self.temp / "target"
        target.write_bytes(SVG)
        original = os.open

        def swap(path, flags, **kwargs):
            if path == "a.svg":
                self.assertTrue(flags & os.O_NOFOLLOW)
                (self.root / path).unlink()
                (self.root / path).symlink_to(target)
            return original(path, flags, **kwargs)

        with patch("os.open", swap), self.assertRaisesRegex(ContractError, "unreadable-tree"):
            allowlist_gate(self.root, [item])

    def test_path_rules(self):
        for path in ("../a", "/abs", "a//b", "C:ads", "a:stream", "foo\\bar", "CON", "aux.svg", "COM1",
                     "lpt9.svg", "nul", "PRN", "a.", ".DS_Store", "a/..", "a/．"):
            with self.subTest(path=path), self.assertRaises(ContractError):
                register_path(path, {})
        for pair in (("A/art", "a/alt"), ("É.svg", "E\u0301.svg")):
            names = {}
            register_path(pair[0], names)
            with self.assertRaisesRegex(ContractError, "collision"):
                register_path(pair[1], names)


class AdmissionTests(Fixture):
    def test_examples_directory_case(self):
        for directory in ("Examples", "EXAMPLES", "ｅｘａｍｐｌｅｓ", "docs/eXaMpLeS", "docs/ＥxＡmＰlＥs"):
            path = directory + "/demo.txt"
            expanded = self.check_file(path, b"ok")
            with self.subTest(path=path), self.assertRaisesRegex(ContractError, "missing-approval"):
                approval_gate(expanded, [])
            approval_gate(expanded, [approve(path, b"ok")])
            (self.root / directory).rmdir()

    def test_approval_compatibility_forms(self):
        entry = self.check_file("demo.txt", b"ok")["demo.txt"]
        for path, kind in (("a.ＪＳＯＮ", "text"), ("a.ａｔｌａｓ", "text"),
                           ("a.txt", " ＥｘＡｍｐＬｅ "), ("a.txt", "ＳＡＭＰＬＥ"), ("a.txt", "ａｔｌａｓ")):
            item = replace(entry, asset=replace(entry.asset, kind=kind))
            with self.subTest(path=path, kind=kind), self.assertRaisesRegex(ContractError, "missing-approval"):
                approval_gate({path: item}, [])

    def test_kind_aliases_and_approval(self):
        for path, data, kinds in (("a.jpg", jpeg(), ("image/jpg", " IMAGE/JPG ", "Jpg")),
                                  ("a.jpeg", jpeg(), ("image/jpg", "JPG", " image/JPEG ")),
                                  ("a.png", image(), (" PNG ", "IMAGE/PNG"))):
            item = self.put(path, data)
            for kind in kinds:
                with self.subTest(path=path, kind=kind):
                    entries = admit(self.root, [item | dict(kind=kind)], [approve(path, data)])
                    self.assertEqual(entries[path].asset.kind, kind)
            (self.root / path).unlink()
        item = self.put("a.txt", b"ok")
        for kind in (" Example ", "SAMPLE"):
            with self.subTest(kind=kind), self.assertRaisesRegex(ContractError, "missing-approval"):
                admit(self.root, [item | dict(kind=kind)], [])

    def test_four_gates_and_cli(self):
        item = self.put("set/stage.svg", SVG)
        review = approve(item["path"], SVG)
        entries = admit(self.root, [item], [review])
        self.assertEqual(entries[item["path"]].data, SVG)
        manifest = self.temp / "list.json"
        approvals = self.temp / "approvals.json"
        manifest.write_text(json.dumps([item]))
        approvals.write_text(json.dumps([asdict(review)]))
        command = [sys.executable, "-B", "-m", "distribution.admission", self.root, manifest]
        result = subprocess.run(command + ["--approvals", approvals], capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(b"PASS", result.stdout)
        result = subprocess.run(command, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b"missing-approval", result.stderr)
        self.assertNotIn(item["sha256"].encode(), result.stderr)

    def test_positive_list(self):
        item = self.put("art.svg", SVG)
        for changes in (dict(size=True), dict(size=1), dict(kind="wav"), dict(sha256="a" * 64), dict(sha256=item["sha256"].upper()),
                        dict(source=""), dict(license="unknown"), dict(owner="unknown"), dict(allowedPurposes=[]),
                        dict(allowedPurposes=[RENDER]), dict(restrictions=["no-distribution"]),
                        dict(domain="overlay", uri="asset://overlay/art"), dict(domain="work", uri="asset://work/art")):
            with self.subTest(changes=changes), self.assertRaises(ContractError):
                allowlist_gate(self.root, [item | changes])
        with self.assertRaisesRegex(ContractError, "^local-match$"):
            allowlist_gate(self.root, [item], local_fingerprints={item["sha256"]})
        for name in ("extra.txt", ".DS_Store", ".hidden"):
            self.put(name, b"")
            with self.assertRaises(ContractError):
                allowlist_gate(self.root, [item])
            (self.root / name).unlink()

    def test_only_manifest_ancestors_are_allowed(self):
        item = self.put("set/stage/info.txt", b"ok")
        admit(self.root, [item], [])
        for path, unlisted in (("set/extra", "set/extra"), ("works/159", "works")):
            extra = self.root / path
            extra.mkdir(parents=True)
            with self.subTest(path=path), self.assertRaisesRegex(ContractError, "unlisted-directory") as error:
                admit(self.root, [item], [])
            self.assertEqual(error.exception.rule_id, unlisted)
            extra.rmdir()

    def test_static_normalization_and_inline_maps(self):
        for source in (r"magic-video\\works\\159", r"magic-video\works\159", r"magic-video\/works\/159",
                       r"magic-video\u002fworks\u002f159", "ｍａｇｉｃ－ｖｉｄｅｏ／ｗｏｒｋｓ／１５９",
                       "／Ｕｓｅｒｓ／fixture", "/Volumes/fixture", "C:" + r"\Users\fixture", r"\\fixture\share",
                       "file:///tmp", "https://example.invalid/a", "asset://overlay/a", "asset://work/x",
                       "PRIVATE_SENTINEL", ".agents/skills", "skills-lock.json", "fs.readdirSync('.')",
                       "os.walk(root)", "asset:%2f%2fwork%2fclip", "data:text/plain,%2FUsers%2Ffixture"):
            with self.subTest(source=source), self.assertRaises(ContractError):
                scan_file("demo.mjs", source.encode())
        encoded = json.dumps({"version": 3, "sources": [r"magic-video\works\159"]}).encode()
        for path, content in (("script.map", encoded), ("script.js", b"//# sourceMappingURL=data:application/json;base64,"
                                                         + base64.b64encode(encoded))):
            with self.assertRaises(ContractError):
                scan_file(path, content)
        scan_file("clean.md", b"https://example.invalid/a", ("https://example.invalid/a",))
        scan_file("clean.mjs", b"//# sourceMappingURL=data:application/json;base64," +
                  base64.b64encode(b'{"version":3,"sources":["stage.js"]}'))
        static_gate(allowlist_gate(self.root, [self.put("clean.js", b"const item = 'asset://public/stage';")]))

    def test_inline_parameters_and_segmented_payloads(self):
        source = b"//# sourceMappingURL=data:application/json;"
        leak = base64.b64encode(b'{"sources":["asset://work/secret"]}')
        body = base64.b64encode(b"<html>asset://overlay/secret</html>")
        for data, code in (
            (source + b" charset=utf-8;base64," + leak, "private-reference"),
            (source + b'charset="utf-8";base64,' + leak, "private-reference"),
            (b'<img src="data:image/png; charset=utf-8;base64,iVBORw0KGgo=">', "unreviewed-inline"),
            (b'<iframe src="data:text/html;base64,' + body[:8] + b" \t\r\n" + body[8:] + b'"></iframe>',
             "private-reference"),
            (b"""<a href='data:application/json,{"a": 1} trailing'>""", "invalid-json"),
            (b"data:text/plain;base64,b2s= !!!", "invalid-inline"),
            (b'data:text/plain,ok" data:broken', "invalid-inline"),
            (b'data:text/plain;charset="utf-8,abc', "invalid-inline"),
        ):
            with self.subTest(data=data):
                with self.assertRaisesRegex(ContractError, code):
                    scan_file("demo.js", data)
                with self.assertRaisesRegex(ContractError, code):
                    self.check_file("outer.zip", archive({"inner.zip": archive({"demo.js": data})}))
        scan_file("clean.js", source + b'\tcharset="utf-8"; BASE64 ,eyJh IjoxfQ==')
        scan_file("clean.html", b"""<a href='data: APPLICATION/JSON ,{"a": 1}'>""")

    def test_url_control_characters(self):
        for separator in ("\t", "\r", "\n", "&#x09;", "&#x0a;", "&#13;", "%09", "%0D", r"\u000a", r"\x09",
                          r"\t", "%5Ct"):
            for value, code in (("ht{}tps://evil.example/leak.png", "external-url"),
                                ("da{}ta:image/png;base64,iVBORw0KGgo=", "unreviewed-inline"),
                                ("asset:{}//work/159/secret", "private-reference"),
                                ("asset:{}//overlay/secret", "private-reference"),
                                ("version https://git-lfs.github.com/spec/v{}1", "private-reference")):
                data = f'<a href="{value.format(separator)}">x</a>'.encode()
                with self.subTest(data=data), self.assertRaisesRegex(ContractError, code):
                    scan_file("demo.html", data)
        allowed = "https://public.example/art"
        scan_file("readme.md", f"See {allowed}\nNext line\n// regular comment".encode(), (allowed,))
        for value in (f'<img src="{allowed}&#10;/private">', f"url({allowed}\t/private)"):
            with self.subTest(value=value), self.assertRaisesRegex(ContractError, "external-url"):
                scan_file("demo.html", value.encode(), (allowed,))

    def test_whatwg_mixed_separators(self):
        for pair in (r"\/", "/\\", "&#92;/", "/%5C", "%5c%2f", "\\&#10;/"):
            self.assertEqual(normalize(pair, "whatwg"), "//")
            for template, code in (('<img src="{}corp-nas/vault/secret.png">', "network-path"),
                                   ('<img src="https:{}evil.example/leak.png">', "external-url"),
                                   ('<script src="http:{}evil.example/pwn.js"></script>', "external-url")):
                with self.subTest(pair=pair, template=template), self.assertRaisesRegex(ContractError, code):
                    scan_file("demo.html", template.format(pair).encode())
        scan_file("a.json", br'{"path":"a\/b"}')
        with self.assertRaisesRegex(ContractError, "private-reference"):
            scan_file("a.json", br'{"path":"magic-video\/works\/159"}')

    def test_allowlist_url_parentheses(self):
        allowed = "https://public.example/art"
        for template in ('<img src="{}">', '<img src={}>', 'fetch("{}");', "fetch('{}');", "fetch(`{}`);",
                         'body{{background:url("{}");}}', 'url({})', '[link]({})'):
            tails = (")/exfil.png", ")?leak=secret", ")#fragment")
            if template not in ("url({})", "[link]({})"):
                tails += (");extra", "),extra")
            for tail in tails:
                with self.subTest(template=template, tail=tail), self.assertRaisesRegex(ContractError, "external-url"):
                    scan_file("a.txt", template.format(allowed + tail).encode(), (allowed,))
        for url in (allowed, allowed + "(a(b)c)"):
            for source in (f"[link]({url})", f"body{{background:url({url});}}", f'fn("{url}")',
                           f"url({url}),url({url})", f"[url({url})]"):
                with self.subTest(source=source):
                    scan_file("a.txt", source.encode(), (url,))
        with self.assertRaisesRegex(ContractError, "external-url"):
            scan_file("a.css", f"url({allowed}),url(https://evil.example)".encode(), (allowed,))

    def test_percent_encoded_url_boundaries(self):
        allowed = "https://public.example/art"
        for path, template in (("a.css", "url({})"), ("a.md", "[link]({})"),
                               ("a.html", '<div style="background:url({})">')):
            for tail in ("", "%29;/exfil.png", "%29,/exfil", "%29]/exfil", "%29}/exfil", "%29%3b?leak=1"):
                with self.subTest(path=path, tail=tail):
                    item = self.put(path, template.format(allowed + tail).encode())
                    if tail:
                        with self.assertRaisesRegex(ContractError, "external-url"):
                            admit(self.root, [item], [], urls=(allowed,))
                    else:
                        admit(self.root, [item], [], urls=(allowed,))
            (self.root / path).unlink()
        encoded = allowed + "%28a%29%3Fok"
        decoded = allowed + "(a)?ok"
        for url in (encoded, decoded):
            with self.subTest(url=url), self.assertRaisesRegex(ContractError, "external-url"):
                scan_file("a.css", f"url({encoded})".encode(), (url,))
        scan_file("a.css", f"url({encoded})".encode(), (encoded, decoded))
        for prefix in ("%68ttps://", "https%3a%2f%2f", "%2568ttps://"):
            with self.subTest(prefix=prefix), self.assertRaisesRegex(ContractError, "external-url"):
                scan_file("a.css", f"url({prefix}public.example/art%29;/exfil)".encode(), (allowed,))

    def test_raw_url_wrapper_boundaries(self):
        allowed = "https://public.example/art"
        for path, template in (("a.css", "body{{background:url({})}}"), ("a.md", "[link]({})"),
                               ("a.html", "<style>body{{background:url({})}}</style>")):
            for close in ("）", "﹚", "⁾", "₎", "&#41;", "&#x29;", "&rpar;", "%29"):
                for separator in (";", "；"):
                    source = template.format(allowed + close + separator + "/exfil.png")
                    item = self.put(path, source.encode())
                    with self.subTest(source=source), self.assertRaisesRegex(ContractError, "external-url"):
                        admit(self.root, [item], [], urls=(allowed,))
            admit(self.root, [self.put(path, template.format(allowed).encode())], [], urls=(allowed,))
            (self.root / path).unlink()
        scan_file("a.html", f'<a href="{allowed}?x=1&amp;y=2">'.encode(), (allowed + "?x=1&y=2",))
        for scheme in ("%68ttps://", "https%3a%2f%2f", "ｈｔｔｐｓ://", "ht\ttps://"):
            for close in ("）", "&#x29;", "&amp;rpar;", "%29", r"\u0029"):
                source = f"url({scheme}public.example/art{close};/exfil.png)"
                with self.subTest(source=source), self.assertRaisesRegex(ContractError, "external-url"):
                    scan_file("a.css", source.encode(), (allowed,))
        for separator in ("\t", "\r", "\n"):
            with self.assertRaisesRegex(ContractError, "external-url"):
                scan_file("a.txt", (allowed + separator + "/private").encode(), (allowed,))

    def test_network_path_line_endings(self):
        host = "//corp-nas/vault/secret.png"
        for newline in ("\r", "\r\n", "\n"):
            for prefix in ("title: ok", "endpoint:", "https:"):
                data = (prefix + newline + host + newline).encode()
                with self.subTest(data=data), self.assertRaisesRegex(ContractError, "^network-path$"):
                    admit(self.root, [self.put("a.yaml", data)], [], urls=("https:" + host,))
            with self.assertRaisesRegex(ContractError, "network-path"):
                scan_file("a.txt", ("https:" + newline + "//localhost").encode(), ("https://localhost",))

    def test_mapping_keys_named_like_schemes(self):
        for key in ("http", "https", "asset"):
            for template in ("{}: //corp-nas/vault/secret.png", "{{{}: //corp-nas/vault/secret.png}}",
                             "{}:\t//corp-nas/vault/secret.png"):
                with self.subTest(key=key, template=template), self.assertRaisesRegex(ContractError, "network-path"):
                    scan_file("a.yaml", template.format(key).encode(), (key + "://corp-nas/vault/secret.png",))
            url = key + "://public.example/art"
            scan_file("a.yaml", url.encode(), (url,))

    def test_network_path_contexts(self):
        for data in (b"title: ok\n//corp-nas/vault/secret.png\n", b"const u = `//corp-nas/vault/secret.png`;",
                     b"endpoint: //corp-nas/vault/secret.png", b"background://corp-nas/share", b"`//corp-nas`",
                     b"//corp-nas ", b"//corp-nas"):
            with self.subTest(data=data), self.assertRaisesRegex(ContractError, "network-path"):
                scan_file("demo.js", data)
        for url in ("http://example.invalid/a", "https://example.invalid/a"):
            scan_file("demo.js", f"// regular comment\nconst url = `{url}`;".encode(), (url,))

    def test_network_authorities_and_boundaries(self):
        for source in ("//corp-nas:8443/vault/secret.js", "//127.0.0.1:8080/exfil.png",
                       "//user@corp-nas/vault/secret.png", "//[::1]/vault/secret.png",
                       "url(//corp-nas.local)", "paths:\n  - //corp-nas/vault/secret.png",
                       "[//corp-nas/vault/secret.png]", "url(//host)", "[//host]", "//host?q", "//host#frag",
                       "- \t//user:pass@[2001:db8::1]:8443#frag", "key: //user@host", "//host:443",
                       "(//[::ffff:127.0.0.1]:80?q)", r"\\host\share", 'src="//host.local"'):
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, "network-path"):
                scan_file("demo.yaml", source.encode())

    def test_network_lists_hosts_and_zones(self):
        for source in ('<img srcset="local.png 1x, //corp-nas:8443/vault/secret.png 2x">',
                       "image-set(url(a.png) 1x, //corp-nas/vault/secret.png 2x)", '"//localhost"',
                       "'//intranet'", "`//host`", "url(//localhost)", "src=//host", "key: //host",
                       "[local, //localhost, end]", "x: //corp-nas:8443;", "//corp-nas,",
                       "//[fe80::1%25eth0]/vault/secret.png", "//[fe80::1%eth0]:8443/secret",
                       "//[fe80::1%25ab0]/share", "//[fe80::1%de0]/share"):
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, "network-path"):
                scan_file("demo.txt", source.encode())

    def test_network_paths_in_flow_maps_and_attribute_lists(self):
        allowed = "https://public.example/art"
        for source in ("{url: //corp-nas}", "{url: //corp-nas:8443}", "{url: //[fe80::1%25eth0]}", "{//corp-nas}",
                       f'<a ping="{allowed} //corp-nas/vault/secret.png">x</a>',
                       '<img srcset="local.png 1x //host 2x">', '<link imagesrcset="local.png, //host">',
                       '<a ping="local\t//host">', '<a ping="local&#10;//host">', '<a ping="local \'//host\'">'):
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, "network-path"):
                scan_file("demo.html", source.encode(), (allowed,))
        scan_file("demo.html", f'<a ping="{allowed} local">'.encode(), (allowed,))

    def test_html_attributes_after_unquoted_quotes(self):
        allowed = "https://public.example/art"
        for prefix in ("alt=don't", 'data-x=a"b'):
            for value, code in (("/\n/corp-nas/vault/secret.png", "network-path"),
                                ("/\t/localhost", "network-path"), (allowed + "\n/private", "external-url"),
                                (allowed + "\r/private", "external-url"), ("PRIVATE_\nSENTINEL", "private-reference"),
                                ("d\nata:image/png;base64,iVBORw0KGgo=", "unreviewed-inline")):
                for quote in ('"', ''):
                    source = f'<!-- " -->\n<img {prefix} src={quote}{value}{quote}>'
                    with self.subTest(source=source), self.assertRaisesRegex(ContractError, code):
                        scan_file("demo.html", source.encode(), (allowed,))
        body = base64.b64encode(b"""<img alt=don't src="/\n/intranet">""")
        with self.assertRaisesRegex(ContractError, "network-path"):
            scan_file("demo.js", b'"data:text/html;base64,' + body + b'"')

    def test_encoded_url_controls_without_quote_pairing(self):
        allowed = "https://public.example/art"
        for separator in ("&#x09;", "&#10;", "&#13;", "&Tab;", "&NewLine;", "%09", "%0a", "%0D", "%250d",
                          r"\t", r"\r", r"\n", r"\x0a", r"\u0009", r"\u{D}", r"\00000a ", "\t", "\r", "\n"):
            for source, code in (
                (f'<!-- " -->\n<img src="/{separator}/corp-nas/vault/secret.png">', "network-path"),
                (f"<p>don't stop</p>\n<img src='{allowed}{separator}/private'>", "external-url"),
                (f"<img src={allowed}{separator}/private>", "external-url"),
                (f"<img src=/{separator}/corp-nas/vault/secret.png>", "network-path"),
            ):
                with self.subTest(source=source), self.assertRaisesRegex(ContractError, code):
                    scan_file("demo.html", source.encode(), (allowed,))

    def test_invalid_escaped_controls(self):
        for control in ("&#x0c;", "&#0;", "&#x1f;", "&#127;", "%0c", "%00", "%7F", r"\u000c", r"\u{b}",
                        r"\x00", r"\f", r"\v", r"\babc", r"\0", r"\00007f ", r"\110000 ", "%26%2308%3b",
                        "&#38;#0;", "&#38;#31;", "&#38;#127;"):
            for template in ('<img src="{}//corp-nas/vault/secret.png">', 'const u = "{}hello";'):
                with self.subTest(control=control, template=template), self.assertRaisesRegex(
                        ContractError, "invalid-escape"):
                    scan_file("demo.html", template.format(control).encode())

    def test_css_escapes_and_line_continuations(self):
        for source, code in ((r'url("https:\2f\2f evil.example/leak.png")', "external-url"),
                             (r'url("\64 ata:image/png;base64,iVBORw0KGgo=")', "unreviewed-inline"),
                             (r'@import "https:\2f\2f evil.example/leak.css";', "external-url"),
                             (r'url(\00002F\00002f host/a)', "network-path"),
                             (r'url("asset://\77 ork/secret")', "private-reference")):
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, code):
                scan_file("demo.css", source.encode())
        for newline in ("\n", "\r", "\r\n"):
            for source, code in (("da{}ta:image/png;base64,iVBORw0KGgo=", "unreviewed-inline"),
                                 ("asset://wo{}rk/secret", "private-reference"),
                                 ("htt{}ps://evil.example/leak", "external-url"), ("/{}/host/a", "network-path")):
                value = source.format("\\" + newline)
                with self.subTest(value=value), self.assertRaisesRegex(ContractError, code):
                    scan_file("demo.js", f'const u = "{value}";'.encode())

    def test_js_octal_escapes(self):
        for source, code in ((r"\144ata:image/png;base64,iVBORw0KGgo=", "unreviewed-inline"),
                             (r"https\072\057\057evil.example/leak.png", "external-url"),
                             (r"asset://\167ork/159", "private-reference"),
                             (r"\057\057corp-nas/vault/secret.png", "network-path"),
                             (r"PRIVATE_\123ENTINEL", "private-reference"),
                             (r"ht\011t\012p\015s://evil.example", "external-url")):
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, code):
                scan_file("a.js", f'const s="{source}";'.encode())
        for number in (*range(9), 11, 12, *range(14, 32), 127):
            with self.subTest(number=number), self.assertRaisesRegex(ContractError, "invalid-escape"):
                scan_file("a.js", f'const s="\\{number:03o}";'.encode())
        self.assertEqual(normalize(r"\011\012\015\41\400\777", "js"), "! 0?7")

    def test_literal_backslash_after_lexical_decoding(self):
        for extension, escape in (("js", r"\u005c"), ("js", r"\x5c"), ("js", r"\134"),
                                  ("js", "&amp;bsol;u005c"), ("css", r"\5c ")):
            self.assertEqual(normalize(escape + "/", extension), "//")
            for prefix, code in (("", "network-path"), ("https:", "external-url"), ("http:", "external-url")):
                value = prefix + escape + "/corp-nas/vault/secret.png"
                source = f'url("{value}")' if extension == "css" else f'const s = "{value}";'
                with self.subTest(source=source), self.assertRaisesRegex(ContractError, code):
                    scan_file("a." + extension, source.encode())
        scan_file("a.js", br"const re = /a\/b/;")
        for path in ("a.js", "a.json"):
            scan_file(path, br'{"url":"https:\/\/public.example\/art"}', ("https://public.example/art",))

    def test_braced_unicode_leading_zeros(self):
        for source, code in ((r"\u{0000064}ata:image/png;base64,iVBORw0KGgo=", "unreviewed-inline"),
                             (r"https\u{000003a}//evil.example", "external-url"),
                             (r"asset://\u{0000077}ork/159", "private-reference"),
                             (r"\u{000002f}/corp-nas/share", "network-path"),
                             (r"PRIVATE_\u{0000053}ENTINEL", "private-reference")):
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, code):
                scan_file("a.js", f'const s="{source}";'.encode())
        zeros = "0" * 5000
        self.assertEqual(normalize("\\u{" + zeros + "10ffff}", "js"), "\U0010ffff")
        for digits in ("0", "1f", "110000", "1000000"):
            with self.subTest(digits=digits), self.assertRaisesRegex(ContractError, "invalid-escape"):
                normalize("\\u{" + zeros + digits + "}", "js")

    def test_css_hex_and_script_octal_contexts(self):
        for escape in (r"\00a9", r"\0020", r"\0000a9"):
            rule = f'a::before {{ content: "{escape}"; }}'
            scan_file("a.css", rule.encode())
            scan_file("a.html", f"<style>{rule}</style>".encode())
            scan_file("a.htm", f"""<div style='content: "{escape}"'>""".encode())
        style = r'<style>a::before{content:"\00a9"}</style>'
        for escape in (r"\0", r"\000", r"\014", r"\00a9", r"\0020", r"\0000a9"):
            script = f'const s="{escape}";'
            for extension in ("js", "mjs", "cjs", "ts", "tsx", "jsx", "html", "htm"):
                source = f"{style}<script>{script}</script>" if extension in ("html", "htm") else script
                with self.subTest(extension=extension, escape=escape), self.assertRaisesRegex(
                        ContractError, "invalid-escape"):
                    scan_file("a." + extension, source.encode())
        for script, code in ((r'<script>const s="\00a9";', "invalid-escape"),
                             (r'<script>const s="\144ata:image/png;base64,eA==";</script>', "unreviewed-inline"),
                             ('<script>const s="&bsol;144ata:image/png;base64,eA==";</script>', "unreviewed-inline"),
                             ('<script>const s="%5C144ata:image/png;base64,eA==";</script>', "unreviewed-inline"),
                             (r'<div onclick="x=\014">', "invalid-escape")):
            with self.subTest(script=script), self.assertRaisesRegex(ContractError, code):
                scan_file("a.html", (style + script).encode())
        for value, code in ((r"\00002f/host/a", "network-path"), (r"asset://\000077 ork/159", "private-reference")):
            with self.subTest(value=value), self.assertRaisesRegex(ContractError, code):
                scan_file("a.html", f'{style}<style>a{{background:url({value})}}</style>'.encode())

    def test_html_raw_text_cannot_hide_scripts_or_attributes(self):
        allowed = "https://public.example/art"
        for source, code in (
            (r'<style></style><script>var a="<!--<script></script><style>";'
             r'var b="https\072\057\057evil.example/leak.png";var c="</style>-->";</script>', "external-url"),
            (r'<title><style></title><script>var b="\144ata:image/png;base64,iVBORw0KGgo=";</script>',
             "unreviewed-inline"),
            ('<title><script></title><a ping="local //corp-nas/vault/secret.png">x</a>', "network-path"),
            (f'<title><script></title><img src="{allowed}\n/private">', "external-url"),
            ('<textarea><style></textarea><a ping="local //host">', "network-path"),
            ('<xmp><script></xmp><a ping="local //host">', "network-path"),
            ('<title><plaintext></title><a ping="local //host">', "network-path"),
            ('<title><style></title><svg></svg>', "magic-mismatch"),
            (r'<style>a{content:"\0000a9"}</style><!--<script>--><script>"PRIVATE_\123ENTINEL"</script>',
             "private-reference"),
        ):
            body = source.encode()
            for path, data in (("a.html", body), ("a.htm", body),
                               ("a.js", b'"data:text/html;base64,' + base64.b64encode(body) + b'"')):
                item = self.put(path, data)
                with self.subTest(path=path, source=source), self.assertRaisesRegex(ContractError, code):
                    admit(self.root, [item], [], urls=(allowed,))
                (self.root / path).unlink()

    def test_html5_script_data_transitions(self):
        tail = "<style>real</style>"
        for body in ("<!--<ScRiPt></script><style>fake</style>-->",
                     "<!--<script/><style>fake</style>--!></script><style>fake</style>",
                     "<!--<script\t>-->", "<!--><script>", "<!---><script>", "<!----><script>",
                     "<!--<scripted>", "<!--<script></script/><script></script >", "<!--<script>-->"):
            for close in ('</script x=">">', "</script/>", "</SCRIPT>"):
                source = "<script>" + body + close + tail
                with self.subTest(source=source):
                    self.assertEqual([source[a:b] for a, b in style_ranges(source)], ["real"])
        source = "<noscript><style>fake</style></noscript>" + tail
        self.assertEqual([source[a:b] for a, b in style_ranges(source)], ["real"])
        for prefix in ("<!-->", "<!--->", "<!-- ok -->", "<!-- ok --!>", "<!bogus>", "<?bogus>",
                       "<script>const x=1;</script>", '<script>1</script x=">">', "<script>1</script/>"):
            with self.subTest(prefix=prefix):
                scan_file("a.html", (prefix + r'<style>a{content:"\00a9"}</style>').encode())

    def test_html5_ambiguous_script_keeps_js_lexing(self):
        prefix = '<script>var a="<!--<script></script>-->";'
        for value, code in ((r"\150\164\164\160\163\72\57\57example.invalid\57a", "external-url"),
                            (r"\141sset:\57\57overlay/a", "private-reference"),
                            (r"\57\57host.invalid/a", "network-path"), (r"\00a9", "invalid-escape")):
            for template in ('var b="<style>";const u="{}";var c="</style>";', """var b='<x style="{}">';"""):
                source = prefix + template.format(value) + "</script>"
                with self.subTest(source=source), self.assertRaisesRegex(ContractError, code):
                    scan_file("a.html", source.encode())
        for prefix in ("<math></math>", "<![CDATA[ok]]>", "<noscript>", "<!--", "<!-- <!-- -->",
                       "<script><!--</script>", "<script><script></script></script>", '<div title="unfinished',
                       "<div <bad>", "<noscript><script></noscript>", "<script><!--<script></script>--></script>"):
            with self.subTest(prefix=prefix), self.assertRaisesRegex(ContractError, "invalid-escape"):
                scan_file("a.html", (prefix + r"<style>\00a9</style>").encode())

    def test_html5_single_equals_and_eof_attributes(self):
        for prefix in ("x== ", "=x== ", "alt=don't ", 'data-x=a"b ', 'x="ok"/'):
            for tag in ('<a {}ping="local //host.invalid/a">x</a>',
                        '<img {}srcset="local.png 1x //host.invalid/a 2x">',
                        '<a {}ping="local //host.invalid/a', "<a {}ping='local //host.invalid/a"):
                source = tag.format(prefix)
                with self.subTest(source=source), self.assertRaisesRegex(ContractError, "network-path"):
                    scan_file("a.html", source.encode())
        with patch("distribution.admission.static.scan_normalized", wraps=scan_normalized) as check:
            scan_attributes("""<a x== alt=don't data-x=a"b =key='last""", (), 0, False)
        self.assertEqual([call.args[0] for call in check.call_args_list], ["=", "don't", 'a"b', "last"])

    def test_special_url_controls_and_authorities(self):
        for source in ('fetch("//\thost.invalid/a.png")', 'fetch(`//\nhost.invalid/a.png`)',
                       'new WebSocket("wss://\texample.invalid/a")', 'new WebSocket(`ws://\nexample.invalid/a`)',
                       'fetch("ftp://\texample.invalid/a")', '@import "//\thost.invalid/a.css";',
                       'fetch(`\n//127.0.0.1`)', 'fetch(`\n//0x7f000001`)', 'fetch(`\n/\n/0x7f000001`)',
                       'fetch(`\n//0x7f000001\n`)', 'fetch(`//host-\tinvalid/a`)', 'url(/\r/\thost-\ninvalid/a)',
                       'new WebSocket("w\tss://\texample.invalid/a")',
                       '<!-- " --> <script>fetch("//\thost-\tinvalid/a")</script>',
                       '<!-- " --> <script>fetch("w\tss:host-\tinvalid/a")</script>',
                       'fetch("///host.invalid/a")', 'fetch("////host.invalid/a")', 'fetch("///0x7f000001")',
                       'new WebSocket("wss:///example.invalid/a")', 'fetch("//@example.invalid/a")',
                       'fetch("///@example.invalid/a")', '//host"', "//host'", '//host`'):
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, "^network-path$"):
                scan_file("a.txt", source.encode())

    def test_network_empty_ports_userinfo_and_host_characters(self):
        for authority in ("host.invalid:", "127.0.0.1:", "[::1]:", "a@b@host.invalid", "^@host.invalid",
                          " @host.invalid", "a b@c@[::1]:", "a~b", "a!b", "a$b", "a+b", "a=b"):
            for template in ('fetch("//{}/a.png")', 'body{{background:url(//{}/a.png);}}',
                             '<img src="//{}/a.png">'):
                source = template.format(authority)
                with self.subTest(source=source), self.assertRaisesRegex(ContractError, "^network-path$"):
                    scan_file("demo.html", source.encode())
        for source in ("endpoint: //host.invalid:/a.png", 'fetch("//host.invalid:?k=1")', "//a~b/a",
                       "endpoint: //a@b@host.invalid:/a", "endpoint: //^@host.invalid/a"):
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, "^network-path$"):
                scan_file("demo.yaml", source.encode())
        for comment in ("// regular comment", "// email me@example.com", "//TODO", '"// @todo fix"',
                        '"// regular comment"', '<div title="// regular comment">', '<a href="// @todo fix">'):
            with self.subTest(comment=comment):
                scan_file("demo.js", comment.encode())

    def test_space_after_allowed_url_prefix(self):
        origin = "https://public.example"
        allowed = origin + "/art"
        for url in (allowed + " /../other.png", allowed + " ?k=1", allowed + " #frag",
                    origin + " @example.invalid/a.png"):
            for template in ('<img src="{}">', "<a href='{}'>", '<form action="{}">', '<object data="{}">',
                             'fetch("{}");', 'fetch(`{}`);', 'body{{background:url("{}");}}',
                             "body{{background:url({})}}", 'const ping = "{}"'):
                source = template.format(url)
                with self.subTest(source=source), self.assertRaisesRegex(ContractError, "^external-url$"):
                    scan_file("demo.html", source.encode(), (origin, allowed))
        for source in (f'<a ping="{allowed} local">', f'<a ping="{allowed}\tlocal">', f'<a ping="{allowed}\nlocal">',
                       f"<img SRCSET = '{allowed} 1x, local 2x'>",
                       f'<link imagesrcset="{allowed} 1x">', f"See {allowed}\nNext line",
                       f'fetch("{allowed} ")', f"url({allowed}),url({allowed})"):
            with self.subTest(source=source):
                scan_file("demo.html", source.encode(), (allowed,))

    def test_js_unicode_line_continuations(self):
        for separator in ("\u2028", "\u2029"):
            self.assertEqual(normalize("a\\" + separator + "b", "css"), "a" + separator + "b")
            for value, code in (("ht{}tps:example.invalid/a", "external-url"),
                                ("da{}ta:image/png;base64,iVBORw0KGgo=", "unreviewed-inline"),
                                ("asset://wo{}rk/159", "private-reference"), ("/{}/host.invalid/a", "network-path"),
                                ("PRIVATE_{}SENTINEL", "private-reference")):
                for quote in ('"', "'", "`"):
                    script = "const u = " + quote + value.format("\\" + separator) + quote + ";"
                    for path, source in (("a.js", script), ("a.html", f"<script>{script}</script>")):
                        with self.subTest(path=path, source=source), self.assertRaisesRegex(ContractError, "^" + code + "$"):
                            scan_file(path, source.encode())

    def test_inline_boundaries_before_lexical_decoding(self):
        for tail, code in ((r"h\\74tps:example.invalid/a.png", "external-url"),
                           (r"da\\74a:image/png;base64,iVBORw0KGgo=", "unreviewed-inline"),
                           (r"da\\74 a:image/png;base64,iVBORw0KGgo=", "unreviewed-inline"),
                           (r"da\\000074a:image/png;base64,iVBORw0KGgo=", "unreviewed-inline"),
                           (r"asset://w\\6frk/159", "private-reference")):
            value = r'data:text/css,a{content:\"\"}body{background:url(\"' + tail + r'\")}'
            for template in ('@import "{}";', "url({})", "url('{}')"):
                for quote in (r'\"', r"\22 "):
                    source = template.format(value.replace(r'\"', quote))
                    with self.subTest(source=source), self.assertRaisesRegex(ContractError, "^" + code + "$"):
                        scan_file("a.css", source.encode())
        for value, code in (
            (r"""data:text/html,x\"<script>\"use strict\";fetch('h\\x74tps:example.invalid/a')</script>""",
             "external-url"),
            (r'data:text/javascript,0;\"use strict\";fetch(\"asset://w\\u006frk/159\")', "private-reference"),
        ):
            for quote in (r'\"', r"\x22", r"\u0022"):
                body = value.replace(r'\"', quote)
                for template, scheme in (('const u = "{}";', "data:"), ('const u = `{}`;', "data:"),
                                         ('<!-- " --> <script>const u = "{}";</script>', r"da\x74a:")):
                    source = template.format(body.replace("data:", scheme))
                    path = "a.html" if source.startswith("<") else "a.js"
                    with self.subTest(source=source), self.assertRaisesRegex(ContractError, "^" + code + "$"):
                        scan_file(path, source.encode())
        scan_file("a.css", br"""@import 'data:text/css,a{content:"\00a9"}';""")
        scan_file("a.js", br'const u = "data:text/plain,ok\"still here";')
        for source, code in ((br'"data:text/plain;base64,b2s=\"bad"', "invalid-inline"),
                             (br'"data:application/json,1\"bad"', "invalid-json"),
                             (b'"data:,data:,data:,data:,ok"', "inline-depth")):
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, "^" + code + "$"):
                scan_file("a.js", source)

    def test_special_single_slash_controls_and_indented_quotes(self):
        for source, code in (
            ("url: https:/\texample.invalid/a", "external-url"), ("url: ht\ntp\t:\r/\n~host/a", "external-url"),
            ("url: w\ts\ns\r:\t/\texample.invalid/a", "network-path"),
            ("url: f\rt\tp\t:\n/\rexample.invalid/a", "network-path"), ("url: ws:/\thost/a", "network-path"),
            ('url: "\n  //0x7f000001\n"', "network-path"), ("url: ' \r\n  // @host/path\n'", "network-path"),
            ('url: "\nhttp:example.invalid/a"', "external-url"), ('url: "\n  ws:example.invalid/a\n"', "network-path"),
            ('url: "\n  file:etc/sample\n"', "private-reference"),
            ('url: "\n  https://public.example/art #frag\n"', "external-url"),
        ):
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, "^" + code + "$"):
                scan_file("a.yaml", source.encode(), ("https://public.example/art",))
        for line in ("// regular comment", "//TODO", "http: 80"):
            scan_file("a.js", f'const a = "ok"\n{line}\nconst b = "hi"'.encode())
        with self.assertRaisesRegex(ContractError, "^unsupported-yaml$"):
            scan_file("a.yaml", b'url: "\n  http:public.example/art\n"', ("http:public.example/art",))

    def test_whatwg_hostport_and_userinfo(self):
        for host in ("[::1]:", "[::ffff:127.0.0.1]:443", "a(b){}~!$*+=", "a:", "host:123"):
            with self.subTest(host=host):
                self.assertTrue(valid_whatwg_hostport(host))
                self.assertTrue(valid_whatwg_authority("a <>^*@b@" + host + "/x y@z"))
        for host in ("", ":", ":80", "a:b", "[::1]:bad", "[:::]", "[127.0.0.1]", "a@b"):
            self.assertFalse(valid_whatwg_hostport(host), host)
        for char in "\x00\t\n \x1f#/:<>?@[\\]^|\x7f":
            self.assertFalse(valid_whatwg_hostport("a" + char + "b"), char)
        for rest in (" @todo fix", "a b/path@host", " @?q=@host", " @#@host"):
            self.assertFalse(valid_whatwg_authority(rest), rest)

    def test_whatwg_special_authorities(self):
        for scheme, code in (("http", "external-url"), ("https", "external-url"), ("ws", "network-path"),
                             ("wss", "network-path"), ("ftp", "network-path")):
            for slashes in ("", "/", "//", "///"):
                for authority in (" @example.invalid", "*@example.invalid", "<@example.invalid", "^@example.invalid",
                                  "a b>c@d@[::1]:", "~host", "a(b", "a{b", "!$*+="):
                    url = scheme + ":" + slashes + authority + "/a"
                    for ext, source in (("js", f'fetch("{url}")'), ("yaml", "url: " + url),
                                        ("html", f'<a href="{url}">'), ("html", f'<a ping="local {url}">')):
                        with self.subTest(ext=ext, source=source), self.assertRaisesRegex(ContractError, f"^{code}$"):
                            scan_file("a." + ext, source.encode())
        for url in ("file: /../etc/sample", "file:^/../etc/sample", "file:etc/sample"):
            for source in (url, f'fetch("{url}")', f'<a href="{url}">', f'<a ping="local {url}">'):
                with self.subTest(source=source), self.assertRaisesRegex(ContractError, "^private-reference$"):
                    scan_file("a.html", source.encode())

    def test_whatwg_network_authority_boundaries(self):
        for source in ("// @host.invalid/a", "endpoint: //)host/a", "endpoint: //a<b@host.invalid/a", "endpoint: //a>b@host.invalid/a",
                       "endpoint: // @host.invalid/a", "endpoint: //a b@host.invalid/a",
                       'url: "\n  // @host.invalid/a b\n"', 'url: "\n  // @host.invalid?q=a b\n"',
                       'url: "\n  // @host.invalid#x y\n"', 'fetch("//a(b/a")', 'fetch("//a{b/a")'):
            for ext in ("yaml", "yml"):
                with self.subTest(source=source, ext=ext), self.assertRaisesRegex(ContractError, "^network-path$"):
                    scan_file("a." + ext, source.encode())
        for ext in ("js", "ts"):
            for text in ("// regular comment", "// email me@example.com", "// @todo", '"// @todo fix"',
                         '"// regular comment"', "{http: true}", "http: 80", "http:/* comment */",
                         "ws:/* comment */", '<div title="http: ok">', '<div title="See file: readme">'):
                with self.subTest(text=text, ext=ext):
                    scan_file("a." + ext, text.encode())

    def test_list_exemptions_require_real_html_elements(self):
        origin = "https://public.example"
        art = origin + "/art"
        ping = f'<a ping="{origin} @example.invalid/a">'
        script = f'for(let i=0;i<n;i++){{const srcset="{art} /../other.png";}}'
        for ext in ("js", "mjs", "ts", "css", "yaml", "html"):
            for sep in (" ", "\t"):
                source = f'if (a<b) {{ const ping = "{origin}{sep}@example.invalid/a"; }}'
                with self.subTest(ext=ext, source=source), self.assertRaisesRegex(ContractError, "^external-url$"):
                    scan_file("a." + ext, source.encode(), (origin,))
            if ext != "html":
                with self.subTest(ext=ext), self.assertRaisesRegex(ContractError, "^external-url$"):
                    scan_file("a." + ext, ping.encode(), (origin,))
        for source in (f"<script>{script}</script>", f"<!--{ping}-->", f"<style>{ping}</style>",
                       f"<textarea>{ping}</textarea>", f"<script>const x='{ping}'</script>",
                       f'<div ping="{origin} @example.invalid/a">', f'<a srcset="{art} /../other.png">'):
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, "^external-url$"):
                scan_file("a.html", source.encode(), (origin, art))
        for separator in (" ", "\t", "\n"):
            source = f'<a ping="{origin}{separator}@example.invalid/a">'
            scan_file("a.html", source.encode(), (origin,))
        for tag, name in (("a", "ping"), ("area", "ping"), ("img", "srcset"),
                          ("source", "srcset"), ("link", "imagesrcset")):
            tail = " local" if name == "ping" else " 1x, local.png 2x"
            scan_file("a.htm", f'<script>if (a<b) {{}}</script><{tag} {name}="{art}{tail}">'.encode(), (art,))

    def test_parenthesized_inline_before_css_identifier_decoding(self):
        value = r'data:text/css,a{content:\"\"}body{background:url\(\"h\\000074tp:example.invalid/a\"\)}'
        for name in (r"\000075rl", r"\u\r\l", r"u\000072l", "fn"):
            css = f"@import {name}({value});"
            for ext, source in (("css", css), ("html", f"<style>{css}</style>")):
                with self.subTest(source=source), self.assertRaisesRegex(ContractError, "^external-url$"):
                    scan_file("a." + ext, source.encode())
        scan_file("a.css", b"fn(data);url(https://public.example/art)", ("https://public.example/art",))

    def test_language_unicode_escapes_and_indented_continuations(self):
        for ext in ("py", "toml", "yaml", "yml"):
            for value, code in ((r"ht\U00000074ps:\U0000002f\U0000002fexample.invalid/a", "external-url"),
                                (r"da\U00000074a:image/png;base64,AA==", "unreviewed-inline"),
                                (r"asset://wo\U00000072k/159", "private-reference"),
                                (r"\U00000000", "invalid-escape"), (r"\U00110000", "invalid-escape")):
                expected = "unsupported-yaml" if ext in ("yaml", "yml") and code == "invalid-escape" else code
                with self.subTest(ext=ext, value=value), self.assertRaisesRegex(ContractError, f"^{expected}$"):
                    scan_file("a." + ext, f'"{value}"'.encode())
        for value, code in ((r"ht\N{LATIN SMALL LETTER T}ps://example.invalid/a", "external-url"),
                            (r"da\N{LATIN SMALL LETTER T}a:image/png;base64,AA==", "unreviewed-inline"),
                            (r"\N{NO SUCH NAME}", "invalid-escape"), (r"\N{NULL}", "invalid-escape")):
            with self.subTest(value=value), self.assertRaisesRegex(ContractError, f"^{code}$"):
                scan_file("a.py", f'"{value}"'.encode())
        for ext in ("toml", "yaml", "yml"):
            for newline in ("\r", "\n", "\r\n"):
                for value, code in (("da{}ta:image/png;base64,AA==", "unreviewed-inline"),
                                    ("asset://wo{}rk/159", "private-reference"), ("ht{}tps://host/a", "external-url")):
                    source = value.format("\\" + newline + "  \t")
                    with self.subTest(ext=ext, source=source), self.assertRaisesRegex(ContractError, f"^{code}$"):
                        scan_file("a." + ext, f'"{source}"'.encode())

    def test_special_url_slash_counts(self):
        for scheme, code in (("http", "external-url"), ("https", "external-url"), ("ws", "network-path"),
                             ("wss", "network-path"), ("ftp", "network-path"), ("file", "private-reference")):
            for slashes in ("", "/", "//", "///"):
                url = scheme + ":" + slashes + "example.invalid/a"
                for template in ('fetch("{}")', "new WebSocket('{}')", "fetch(`{}`)", "url({})",
                                 '<a href="{}">', "<img src={}>", *(("{}",) if slashes == "/" else ())):
                    source = template.format(url)
                    with self.subTest(source=source), self.assertRaisesRegex(ContractError, "^" + code + "$"):
                        scan_file("a.html", source.encode())

    def test_special_urls_in_attribute_items(self):
        for template in ('<a ping="local {}">x</a>', '<img srcset="local.png 1x {} 2x">',
                         '<img srcset="local.png 1x,{} 2x">', '<meta http-equiv="refresh" content="0;url={}">',
                         """<meta http-equiv="refresh" content="0;url='{}'">"""):
            for url, code in (("http:example.invalid/a", "external-url"), ("ws:example.invalid/a", "network-path"),
                              ("wss:example.invalid/a", "network-path"), ("file:etc/sample", "private-reference")):
                with self.subTest(template=template, url=url), self.assertRaisesRegex(ContractError, "^" + code + "$"):
                    scan_file("a.html", template.format(url).encode())
        with self.assertRaisesRegex(ContractError, "^private-reference$"):
            scan_file("a.html", b'<a href="file:">')
        scan_file("a.html", b'<div title="See file: readme"><div title="http: ok">')

    def test_multiline_quoted_network_hosts(self):
        for source in ('url: "\n//0x7f000001\n"', "url: '\r\n/\t/localhost\r\n'", 'url: "\n///host\n"'):
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, "^network-path$"):
                scan_file("a.yaml", source.encode())
        for comment in ("// regular comment", "//TODO"):
            scan_file("a.js", f'const a = "ok"\n{comment}\nconst b = "hi"'.encode())

    def test_special_http_allowlist_checks_raw_and_decoded_values(self):
        for slashes in ("", "/", "///"):
            url = "https:" + slashes + "public.example/art"
            encoded = url.replace("art", "%61rt")
            for template in ('fetch("{}")', "<img src={}>"):
                with self.subTest(url=url, template=template):
                    scan_file("a.html", template.format(url).encode(), (url,))
                    with self.assertRaisesRegex(ContractError, "^external-url$"):
                        scan_file("a.html", template.format(encoded).encode(), (url,))
                    scan_file("a.html", template.format(encoded).encode(), (encoded, url))

    def test_special_url_comment_and_mapping_boundaries(self):
        for text in ("// regular comment", "//TODO", "//note here", "/// doc comment", "//\nfoo.bar();",
                     "function f() {\n  // comment\n}", 'const a = "ok"\n// comment', 'const x = "foo" // bar',
                     'const a = "ok"\n//TODO', "{http: true}", "{http:foo}", "http: 80", "http:\n  port: 80",
                     "http:/* comment */", "ws:/* comment */", "```\n//TODO\n```"):
            with self.subTest(text=text):
                scan_file("a.md", text.encode())

    def test_gate2_comment_shaped_urls(self):
        for value, code in (("http:/*@example.invalid/x#*/", "external-url"),
                            ("https:/*@example.invalid/x#*/", "external-url"),
                            ("ws:/*@example.invalid/x#*/", "network-path"),
                            ("http:/*path/x*/", "external-url"),
                            ("file:/*/../etc/sample#*/", "private-reference"),
                            ("file:/* comment */", "private-reference")):
            for ext, template in (("js", 'fetch("{}")'), ("html", '<a href="{}">'),
                                  ("css", "url({})"), ("yaml", "endpoint: {}")):
                with self.subTest(ext=ext, value=value), self.assertRaisesRegex(ContractError, f"^{code}$"):
                    scan_file("a." + ext, template.format(value).encode())
        scan_file("a.html", b'<div title="http:/* comment */">')

    def test_gate2_quoted_userinfo(self):
        origin = "https://public.example"
        for ext, source, code in (
            ("html", """<a ping="local http://^'b@example.invalid/x">go</a>""", "external-url"),
            ("html", """<img srcset="a.png 1x, http://^'b@example.invalid/2.png 2x">""", "external-url"),
            ("html", """<meta http-equiv="refresh" content="0;url=http://^'b@example.invalid/x">""", "external-url"),
            ("yaml", "endpoint: http://^'b@example.invalid/x\n", "external-url"),
            ("yml", "alt: //^'b@example.invalid/x\n", "network-path"),
            ("yaml", f'endpoint: {origin}"b@example.invalid/x', "external-url"),
            ("js", """fetch("http://^'b@example.invalid/x")""", "external-url"),
        ):
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, f"^{code}$"):
                scan_file("a." + ext, source.encode(), (origin,))
        for ext in ("py", "toml"):
            for quote in ('"', "'"):
                for pad in ("", "\n"):
                    value = f'{origin}{quote}b@example.invalid/x'
                    source = f"u = {quote * 3}{pad}{value}{pad}{quote * 3}\n"
                    with self.subTest(ext=ext, source=source), self.assertRaisesRegex(ContractError, "^external-url$"):
                        scan_file("a." + ext, source.encode(), (origin,))
        scan_file("a.html", f'<a href="{origin}/art">'.encode(), (origin + "/art",))
        scan_file("a.js", f'fn("{origin}/art")'.encode(), (origin + "/art",))

    def test_gate2_list_ports_and_nested_flows(self):
        for source in ('<img srcset="https://example.invalid:443, a.png 2x">',
                       '<source srcset="http://example.invalid:8080, a.png 2x">',
                       '<link imagesrcset="https://[::1]:443, b.png 2x">'):
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, "^external-url$"):
                scan_file("a.html", source.encode())
        for source in ("urls: [[//host.invalid]]", "items: [{a: [//host.invalid]}]",
                       "items: [{a: [//[::1]:443]}]", "urls: [[//[::1]]]"):
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, "^network-path$"):
                scan_file("a.yaml", source.encode())
        scan_file("a.yaml", b"urls: [[local.png]]\nitems: [{a: [local.png]}]")
        scan_file("a.html", b'<img srcset="https://public.example:443, local.png 2x">', ("https://public.example:443",))

    def test_gate2_toml_continuation_spaces(self):
        for continuation in ("\\ \n", "\\ \t\r\n  "):
            for value, code in (("ht{}tps:/{}/example.invalid/x", "external-url"),
                                ("/Us{}ers/fixture/sample", "private-reference"),
                                ("da{}ta:text/plain;base64,L1VzZXJzL2ZpeHR1cmU=", "private-reference")):
                source = 'u = """' + value.replace("{}", continuation) + '"""\n'
                with self.subTest(source=source), self.assertRaisesRegex(ContractError, f"^{code}$"):
                    scan_file("a.toml", source.encode())
        scan_file("a.toml", b'u = """Hello\\ \n  world"""')

    def test_gate2_yaml_block_scalars(self):
        origin = "https://public.example"
        for ext, header in (("yaml", "|"), ("yml", ">-"), ("yaml", "|+ # value")):
            for first, second, code in (("https://", "example.invalid/x", "external-url"),
                                        ("//", "host.invalid/x", "network-path"),
                                        ("da", "ta:text/plain;base64,L1VzZXJzL2ZpeHR1cmU=", "private-reference"),
                                        (origin, "@example.invalid/x", "external-url")):
                source = f"root:\n  u: {header}\n    {first}\n    {second}\n  next: ok\n"
                with self.subTest(source=source), self.assertRaisesRegex(ContractError, f"^{code}$"):
                    scan_file("a." + ext, source.encode(), (origin,))
        scan_file("a.yaml", f"note: |\n  Hello world\n  Line two\nu: |\n  {origin}\nnext: ok\n".encode(), (origin,))

    def test_gate2_yaml_block_headers(self):
        for header, width in (("urls:\n  - |", 4), ("- >-", 2), ("- - |", 4), ("u: >+ # url", 2)):
            pad = " " * width
            source = f"{header}\n{pad}https://\n{pad}example.invalid/x\n"
            with self.subTest(header=header), self.assertRaisesRegex(ContractError, "^external-url$"):
                scan_file("a.yaml", source.encode())
        scan_file("a.yaml", b"note: |\n  Hello world\n  Line two")

    def test_gate2_yaml_compact_mapping_blocks(self):
        for source, code in (
            ("- a: |\n    https://\n    example.invalid/x\n  b: ok", "external-url"),
            ("items:\n  - a: |-\n      //\n      host.invalid/x\n    b: ok", "network-path"),
            ("- a: |\n    ok\n  b: |\n    asset://wo\n    rk/159", "private-reference"),
            ("- - a: |\n      da\n      ta:image/png;base64,iVBORw0KGgo=\n    b: ok", "unreviewed-inline"),
        ):
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, f"^{code}$"):
                scan_file("a.yaml", source.encode())
        allowed = "https://public.example/art"
        scan_file("a.yaml", f"- a: |\n    {allowed}\n  b: ok".encode(), (allowed,))

    def test_gate2_yaml_repository_sources(self):
        for path in ("contracts/show/minimal.yaml",
                     "packs/public/examples/lantern-contract/alignment.yaml",
                     "packs/public/examples/lantern-contract/show.yaml",
                     "packs/public/examples/lantern-contract/show-integer.yaml",
                     "packs/public/examples/lantern-slice/alignment.yaml",
                     "packs/public/examples/lantern-slice/show.yaml"):
            with self.subTest(path=path):
                scan_file(path, Path(path).read_bytes())

    def test_gate2_yaml_documents_and_collections(self):
        for source, values in (
            ("", []), ("  # ignored\n \n--- # empty\n...\n", []),
            ("---\r\na: first # : |\r\n... # end\r\n---\na: second", ["a", "first", "a", "second"]),
            ("items: # comment\n- a\n- b\nnext: ok", ["items", "a", "b", "next", "ok"]),
            ("items:\n  -\n    a:\n    - b\n    c: d\n  - - x\n    - y", ["items", "a", "b", "c", "d", "x", "y"]),
            ("-   a: |\n      text\n    b: ok\n- a: []", ["a", "text", "b", "ok", "a"]),
            ("a:\n  # gap\n  child: ok\nempty:\nother: # null", ["a", "child", "ok", "empty", "other"]),
            ("[{}, [], {x: [one, 'two',], \"y\" :3,},] # end", ["x", "one", "two", "y", "3"]),
            ("[it's, foo#bar, a\"b, -1, :ok, a:b]", ["it's", "foo#bar", 'a"b', "-1", ":ok", "a:b"]),
            ("'it''s # ok'  : 'don''t stop' # end", ["it's # ok", "don't stop"]),
            (r'"a\"b # c": "x\u0020y\/z"', ['a"b # c', "x y/z"]),
            ("'foo: |' # ignored", ["foo: |"]), ("plain # ignored: >", ["plain"]),
            ("\"hello 'world\"", ["hello 'world"]), ("[" * 32 + "ok" + "]" * 32, ["ok"]),
        ):
            with self.subTest(source=source):
                self.assertEqual(list(yaml_scalars(source)), values)
                scan_file("a.yaml", source.encode())
        self.assertEqual(list(yaml_scalars(r'"\\uD800"')), [r"\uD800"])

    def test_gate2_yaml_block_indentation_and_folding(self):
        for source, values in (
            ("x: |-\n  \n \nother: ok", ["x", "", "other", "ok"]),
            ("x: |+\n  # literal\n  ---\n  ...\n...\ny: ok", ["x", "# literal\n---\n...", "y", "ok"]),
            ("x: >-\n  first\n  second", ["x", "first\nsecond", "first second"]),
            ("- >\n\n  a  \n  b\n\n  c\n    d\n\n  e\n  f\n\n",
             ["\na  \nb\n\nc\n  d\n\ne\nf", "\na   b\nc\n  d\n\ne f"]),
            ("- - |\n      first\n  - local", ["first", "local"]),
            ("x: >+\n  first\n    nested\n  last\n", ["x", "first\n  nested\nlast"]),
        ):
            with self.subTest(source=source):
                self.assertEqual(list(yaml_scalars(source)), values)
                scan_file("a.yml", source.encode())

    def test_gate2_yaml_single_quoted_scalars(self):
        origin = "https://public.example"
        art = origin + "/art"
        for allowed, tail in ((art, "''/../other"), (art, "''?k=1"), (art, "''#frag"),
                              (origin, "''@example.invalid/x")):
            value = f"'{allowed}{tail}'"
            for template in ("url: {}", '{{"url":{}}}', "[it's, {}]", "[foo#bar, {}]", "{}: ok",
                             'note: "hello \'world"\nurl: {}', '# " \' ignored\nurl: {}'):
                source = template.format(value)
                with self.subTest(source=source):
                    self.assertIn(allowed + tail.replace("''", "'"), list(yaml_scalars(source)))
                    with self.assertRaisesRegex(ContractError, "^external-url$"):
                        scan_file("a.yml", source.encode(), (allowed,))
        for source in (f"note: 'don''t stop'\nurl: '{art}'", f'{{"url":\'{art}\'}}',
                       f"items:\n- {art}\nnext: ok", f"- url: {art}\n  name: art\n- url: {art}"):
            with self.subTest(source=source):
                scan_file("a.yaml", source.encode(), (art,))

    def test_gate2_yaml_decoded_attributes(self):
        art = "https://public.example/art"
        for start in ("<", "&lt;"):
            source = f"""note: '{start}meta http-equiv="refresh" content=''0;url={art} /../other''>'"""
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, "^external-url$"):
                scan_file("a.yml", source.encode(), (art,))
        scan_file("a.yaml", f"""note: '<meta http-equiv="refresh" content="0;url=''{art}''">'""".encode(), (art,))

    def test_gate2_yaml_quoted_key_block_boundaries(self):
        for key, decoded in (('"foo # bar"', "foo # bar"), ("'foo # bar'", "foo # bar"),
                             (r'"a\"b # c"', 'a"b # c'), ("'it''s # ok'", "it's # ok")):
            for prefix, pad in (("", "  "), ("- ", "    ")):
                source = f"{prefix}{key}: | # body\n{pad}ht\n{pad}tps:/example.invalid/path\n{prefix}next: ok"
                with self.subTest(source=source):
                    self.assertEqual(list(yaml_scalars(source)), [decoded, "ht\ntps:/example.invalid/path", "next", "ok"])
                    with self.assertRaisesRegex(ContractError, "^external-url$"):
                        scan_file("a.yaml", source.encode())
        art = "https://public.example/art"
        scan_file("a.yaml", f'"foo # bar": |\n  {art}'.encode(), (art,))

    def test_gate2_yaml_empty_lines_in_blocks(self):
        for first, last, code in (
            ("ht", "tps:/example.invalid/a", "external-url"),
            ("da", "ta:image/png;base64,iVBORw0KGgo=", "unreviewed-inline"),
            ("asset://", "overlay/sample", "private-reference"),
            ("fi", "le:/etc/sample", "private-reference"),
        ):
            for style in ("|", ">-"):
                source = f"x: {style}\n  {first}\n\n  {last}"
                with self.subTest(source=source), self.assertRaisesRegex(ContractError, "^" + code + "$"):
                    scan_file("a.yaml", source.encode())

    def test_gate2_yaml_raw_violation_priority(self):
        for value, code in (("https://example.invalid/a", "external-url"), ("//host.invalid/a", "network-path"),
                            ("asset://work/159", "private-reference"), ("data:image/png;base64,AA==", "unreviewed-inline")):
            for prefix in ("# ", "bad: !str ", "x: ok\n# "):
                with self.subTest(value=value, prefix=prefix), self.assertRaisesRegex(ContractError, f"^{code}$"):
                    scan_file("a.yaml", (prefix + value).encode())

    def test_gate2_yaml_rejects_unsupported_syntax(self):
        for source in (
            "%YAML 1.2\n---\na: ok", "%TAG !e! tag:example.org,2002:", "x: a\n%foo", " !tag a", "url: !str a",
            "a: &a ok", "a: *a", "? key\n: value", "? a: |\n    text\n  : ok", "a: !str |", "- &a !str >+2",
            "a: |2", "x: >2+ # text", "x: |+2", "a: |#x", "a: | junk", "a:\n  |\n    text", "-\n  >\n    text",
            "--- |", '--- "x"', "--- foo", "... foo", "|\n  root", "  a: ok", "ok\nsecond", "a: one\n  two",
            "a: one\n\n  - two", "a: one\n  ---\n  next", "- one\n  ...", "a:\n  plain", "a:\n  [one]",
            "-\n  'value'", "a: x\n- y", "- x\nb: y", "a: [one]\n  b: two", "a: 'one'\n  two",
            "a:\n    b: ok\n  c: ok", "- a: ok\n   b: ok", "x: |\n    a\n  b", "x: >\n     \n    text",
            "foo#bar: x", "it's: x", 'a"b: x', "a: !foo#bar x", "[&it's x]", "[*a#b, x]", "{a#b: x}",
            "{it's: x}", "{a: [a # note\n, b]}", "a:\n  !str\n  # comment\n\n  &ref >-\n  text",
            "foo bar: v", "k : v", '"k":v', "k:#c", "a: b: c", "a: b:", "a: - x", "x: [a: 1]",
            "a: 1\na: 2", "- a: 1\n  'a': 2", r'{a: ok, "\u0061": two}', "a: 'oops", 'a: "oops',
            "'a\n  b': x", '"a\n  b": x', 'x: "a\n  b"', "x: 'a\n  b'", 'x: "a\\\n  b"', "x: [one,\n  two]",
            "x: {a: one,\n  b: two}", "[,]", "[a,,b]", "{,}", "{a: b,,}", "{a:b}", "{a: }", "{ : v }",
            "{ ? a: b }", "{[key]: v}", "{a:[1]}", "[!tag x]", "[&a x]", "[*a]", "[a # b]", "[a[b]]",
            "[a{b}]", "[-]", "[:]", "[a:]", "[}", "{a: b]", "a: [1", 'a: "x" junk', "[]#tail", "{} extra",
            "'one'#note", "x: [one] [two]", "[" * 33 + "]" * 33, "x:\rvalue", "\ufeffx: ok", "x: a\ufeffb",
            *(f"# comment{char}" for char in "\t\x00\x08\x0b\x1f\x7f\u0085\u2028\u2029"),
            *(f'x: "{escape}"' for escape in (r"\x41", r"\0", r"\N", r"\_", r"\L", r"\P", r"\e", r"\a",
                                             r"\v", "\\ ", r"\q", r"\uD800", r"\udfff", r"\uD83D\uDE00")),
        ):
            with self.subTest(source=source):
                with self.assertRaisesRegex(ContractError, "^unsupported-yaml$"):
                    list(yaml_scalars(source))
                with self.assertRaisesRegex(ContractError, "^unsupported-yaml$"):
                    scan_file("a.yml", source.encode())

    def test_gate2_yaml_escaped_break_pairs(self):
        for count in range(1, 5):
            source = '["first' + "\\" * count + '\n  last"]'
            with self.subTest(count=count):
                with self.assertRaisesRegex(ContractError, "^unsupported-yaml$"):
                    list(yaml_scalars(source))
                code = "network-path" if count >= 3 else "unsupported-yaml"
                with self.assertRaisesRegex(ContractError, f"^{code}$"):
                    scan_file("a.yml", source.encode())

    def test_gate2_yaml_rejects_complex_url_forms(self):
        art = "https://public.example/art"
        for source in (
            '[!<tag:yaml.org,2002:str> "]", "ht\n\n  tps:/example.invalid/path"]',
            f"[!<tag:yaml.org,2002:str> '{art}''/../other']", f"url: !str '{art}''/../other'",
            '{ ? "k"\n  :"}", "v": "ht\n\n  tps:/example.invalid/path" }',
            f"""{{ ? "k" # note\n  :'{art}''/../other' }}""", f"{{ ? [a]\n  :'{art}''/../other' }}",
            "url: https://\n  - x\n  @example.invalid/a", f"url: {art}\n  ---\n  /../other",
            f"url: {art}\n  ...\n  /../other", "x: ht\n\n  tps:/example.invalid/a", f"url: {art}\n  /../other",
            f"- {art}\n  /other\n  ?k=1", f"- url: {art}\n    /other\n  b: ok", f"url: '{art} \r\n  /../other'",
            "[ht\n\n  tps:/example.invalid/a]", "{url: " + art + "\n  /../other}", 'x: "ht\n\n  tps:/example.invalid/a"',
            "x: 'ht\n\n  tps:/example.invalid/a'", "a:\n  |\n  https://\n  example.invalid/x",
        ):
            with self.subTest(source=source):
                with self.assertRaisesRegex(ContractError, "^unsupported-yaml$"):
                    list(yaml_scalars(source))
                with self.assertRaisesRegex(ContractError, "^(unsupported-yaml|external-url|network-path)$"):
                    scan_file("a.yaml", source.encode(), (art,))

    def test_gate2_refresh_full_rhs(self):
        allowed = "https://public.example/art"
        for quote in ("", "'"):
            template = f'<meta http-equiv="refresh" content="0;url={quote}{{}}{quote}">'
            for value, code in (("// @host.invalid/x", "network-path"), (allowed + " /../other.png", "external-url")):
                with self.subTest(value=value, quote=quote), self.assertRaisesRegex(ContractError, f"^{code}$"):
                    scan_file("a.html", template.format(value).encode(), (allowed,))
            scan_file("a.html", template.format(allowed).encode(), (allowed,))

    def test_gate2_refresh_separators_and_quotes(self):
        allowed = "https://public.example/art"
        for prefix in ("0;url=", "0,url=", "0 url=", "0;", "0,", "0 ", "0s;url=", " 0.5 , URL = ", "url=",
                       ".5;url=", ".;url=", ".5,url=", ".5 ", ".5;"):
            for value, code in (("// @host.invalid/x", "network-path"), (allowed + " /../other.png", "external-url")):
                for rhs in (value, f"'{value}' extra", f"&quot;{value}&quot; extra", f"'{value}"):
                    meta = f'<meta http-equiv="refresh" content="{prefix}{rhs}">'
                    for source in (meta, f'<iframe srcdoc="{html.escape(meta)}"></iframe>'):
                        with self.subTest(source=source), self.assertRaisesRegex(ContractError, f"^{code}$"):
                            scan_file("a.html", source.encode(), (allowed,))

    def test_gate2_refresh_public_values(self):
        allowed = "https://public.example/art"
        for source in (f"""<meta http-equiv="refresh" content="0;url='{allowed}' extra">""",
                       f'<meta http-equiv="refresh" content=".5;url={allowed}">',
                       '<div title=".hello world">', '<a href="./local.png">',
                       '<div title="10 items">', '<div title="0; see docs">',
                       f'<a ping="{allowed} local">', f'<a ping="0 {allowed} local">'):
            with self.subTest(source=source):
                scan_file("a.html", source.encode(), (allowed,))

    def test_gate2_shell_long_escapes(self):
        for value, code in ((r"\U00000068\U00000074\U00000074\U00000070\U0000003a\U0000002f\U0000002fexample.invalid",
                             "external-url"), (r"\U0000002f\U00000055sers/fixture/sample", "private-reference")):
            with self.subTest(value=value), self.assertRaisesRegex(ContractError, f"^{code}$"):
                scan_file("a.sh", f"u=$'{value}'".encode())
        scan_file("a.sh", br"u=$'\U00000068ello'")

    def test_recover_attributes_at_each_hidden_start_tag(self):
        host = "//corp-nas/vault/secret.png"
        tags = (f'<a ping="local {host}">x</a>', '<img src="/\n/corp-nas/vault/secret.png">',
                f'<img srcset="local.png 1x {host} 2x">',
                f'<iframe srcdoc="&lt;a ping=&quot;local {host}&quot;&gt;"></iframe>')
        for prefix in ("<title><!--</title>", "<style>/*<!--*/</style>", '<script>var a="<!--";</script>',
                       '<title><x y="</title>', '文\n<!--<i>\n<!--<b>\n'):
            for tag in tags:
                for tail in ("", "<!-- -->"):
                    body = (prefix + tag + tail).encode()
                    nested = b'"data:text/html;base64,' + base64.b64encode(body) + b'"'
                    for path, data in (("a.html", body), ("a.js", nested)):
                        with self.subTest(path=path, body=body), self.assertRaisesRegex(ContractError, "network-path"):
                            scan_file(path, data)
        with self.assertRaisesRegex(ContractError, "magic-mismatch"):
            scan_file("a.htm", b'<title><!--</title><svg></svg>')

    def test_recovery_does_not_rescan_visited_attributes(self):
        source = '文\n<a title="one"><!--<b title="two">\n<!--<i title="three">--><a title="four">'
        with patch("distribution.admission.static.scan_normalized", wraps=scan_normalized) as check:
            scan_attributes(source, (), 0, False)
        self.assertCountEqual([call.args[0] for call in check.call_args_list], ["one", "two", "three", "four"])
        with patch("distribution.admission.static.scan_normalized", wraps=scan_normalized) as check:
            scan_attributes("<x " * 1000 + 'title="once">', (), 0, False)
        self.assertEqual([call.args[0] for call in check.call_args_list], ["once"])

    def test_url_controls_within_delimiters(self):
        allowed = "https://public.example/art"
        for path, template in (("a.js", 'fetch(`{}`);'), ("a.html", '<script>fetch("{}");</script>'),
                               ("a.html", '<script>fetch(`{}`);</script>'),
                               ("a.css", "/* < */ a{{background:url('{}')}}"),
                               ("a.css", '/* < */ a{{background:url("{}")}}'),
                               ("a.css", "url( {} )"), ("a.html", '<img src="{}">')):
            for tail in ("\nx /../private.png", "\texfil=1", "\rexfil=1", "\n /../private.png", "\t/private"):
                for url in (allowed, allowed.replace("https", "h\tt\ntps"), allowed.replace("h", "%68")):
                    source = template.format(url + tail)
                    with self.subTest(source=source), self.assertRaisesRegex(ContractError, "external-url"):
                        scan_file(path, source.encode(), (allowed,))
        with self.assertRaisesRegex(ContractError, "external-url"):
            scan_file("a.txt", b"https://\tevil.example/art", (allowed,))
        for source in ('"/\t/host"', 'url(/\n/host)'):
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, "network-path"):
                scan_file("a.js", source.encode())
        for text in (f"See {allowed}\n// regular comment", f"See {allowed}\nNext line", f"See {allowed}\r\nNext",
                     f"See {allowed}\tcaption",
                     f'fetch("{allowed}\n")', f'url(\t{allowed}\r\n)'):
            with self.subTest(text=text):
                scan_file("a.txt", text.encode(), (allowed,))

    def test_only_top_level_css_can_exempt_js_octal(self):
        for template in ('<title><style></title><script>const s="{}";</script>',
                         '<style></style><script>var a="<style>";var b="{}";</script>',
                         '<style></style><script>const s="{}";</script>',
                         '<title><!--</title><style>{}</style>', '<textarea><script></textarea><style>{}</style>',
                         '<script>var a="<!--<script></script><style>{}</style>-->";</script>',
                         '<style>unclosed "{}"', '<!--<style>{}</style>-->',
                         '<title><style>{}</style></title>', '<textarea><style>{}</style></textarea>',
                         """<script>const s='<div style="{}">'</script>""",
                         """<script>const s='<style>{}</style>'</script>""",
                         """<div title=' style="{}"'>""", """<div data-style="{}">"""):
            for escape in (r"\00a9", "%5c00a9", "&bsol;00a9"):
                source = template.format(escape)
                with self.subTest(source=source), self.assertRaisesRegex(ContractError, "invalid-escape"):
                    scan_file("a.html", source.encode())
        for source in (r'<style>a::before{content:"\00a9"}</style>',
                       r"""<div title=">" style="content:'\00a9'">""",
                       r"""<!-- ok --><STYLE media="screen">a{content:'\00a9'}</STYLE>"""):
            scan_file("a.htm", source.encode())

    def test_mixed_html_document_scans_octal_inside_comment_syntax(self):
        for value, code in ((r"asset://\167ork/159", "private-reference"),
                            (r"\134/host/path", "network-path"), (r"PRIVATE_\123ENTINEL", "private-reference"),
                            (r"\014", "invalid-escape"), (r"\0", "invalid-escape"), (r"\00001f", "invalid-escape")):
            source = (r'<style>a::before{content:"\00a9"}</style><script>var a="<!--<script></script><style>";'
                      f'var b="{value}";var c="</style>-->";</script>')
            with self.subTest(value=value), self.assertRaisesRegex(ContractError, code):
                scan_file("a.html", source.encode())

    def test_identity_escapes_and_path_views(self):
        self.assertEqual(normalize(r"\t\r\n", "css"), "trn")
        self.assertEqual(normalize(r"\t\r\n", "js"), "")
        self.assertEqual(normalize(r"\u{61}\u0073\x73\e\t\/", "js"), "asse/")
        self.assertEqual(normalize(r"magic-video\works\1", "path"), "magic-video/works/1")
        for extension, source, code in (
            ("css", r'url("da\ta:image/png;base64,iVBORw0KGgo=")', "unreviewed-inline"),
            ("css", r'url("asset://wo\rk/159")', "private-reference"),
            ("css", r'url("//\host.local/vault/secret.png")', "network-path"),
            ("js", r'"d\ata:image/png;base64,iVBORw0KGgo="', "unreviewed-inline"),
            ("js", r'"asset://w\ork/159"', "private-reference"),
            ("js", r'"//\host.local/vault/secret.png"', "network-path"),
            ("js", r'"PRIVATE_\SENTINEL"', "private-reference"),
            ("txt", r"C:\Users\public", "private-reference"),
            ("txt", r"magic-video\works\1", "invalid-escape"),
            ("txt", r"\\host\share", "network-path"),
        ):
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, code):
                scan_file("demo." + extension, source.encode())

    def test_public_multiline_text(self):
        allowed = "https://public.example/art"
        for extension, source in (
            ("js", f'// normal comment\n//TODO\n//note here\nconst u = "{allowed}";\nconst a = "ok\\n";'),
            ("json", json.dumps({"url": allowed, "text": "one\ntwo"}, indent=2)),
            ("html", f'<!-- " -->\n<p>don\'t stop</p>\n<img\n src="{allowed}"\n alt="art">'),
            ("html", f"<img src={allowed}\talt=art>\n<img src={allowed}\nalt=art>"),
            ("html", f"""<img alt=don't\n src="{allowed}">\n<img data-x=a"b src="{allowed}">"""),
            ("html", f"""<img alt=don't src={allowed}\twidth=48>\n<img data-x=a"b src={allowed}\twidth=48>"""),
            ("yaml", f"urls:\n  - {allowed}\n  - asset://public/stage\n"),
            ("svg", '<svg xmlns="http://www.w3.org/2000/svg">\n\t<path fill="url(#id)"/>\n</svg>'),
        ):
            with self.subTest(extension=extension):
                scan_file("demo." + extension, source.encode(), (allowed,))

    def test_indexed_png_transparency(self):
        header = chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 3, 0, 0, 0))
        palette = chunk(b"PLTE", bytes(3))
        tail = chunk(b"IDAT", zlib.compress(b"\0\0")) + chunk(b"IEND")
        self.check_file("a.png", PNG + header + palette + chunk(b"tRNS", b"\xff") + tail)
        for size in (0, 2, 253):
            with self.subTest(size=size), self.assertRaisesRegex(ContractError, "png-transparency"):
                self.check_file("a.png", PNG + header + palette + chunk(b"tRNS", bytes(size)) + tail)

    def test_png(self):
        good = image()
        self.check_file("a.png", good)
        for data in (good[:7], good[:32] + b"\x00" + good[33:], good[:33] + good[8:], good[:-1],
                     good + b"x", good[:-12] + chunk(b"IEND", b"x"), good[:33] + chunk(b"IDAT") + good[-12:],
                     image(width=50000, height=50000), good[:33] + chunk(b"IDAT", b"oops") + good[-12:]):
            with self.assertRaises(ContractError):
                self.check_file("a.png", data)
        for tag in (b"eXIf", b"tEXt", b"zTXt", b"iTXt", b"prIV"):
            with self.assertRaisesRegex(ContractError, "png-chunk"):
                self.check_file("a.png", good[:33] + chunk(tag, b"x") + good[33:])

    def test_jpeg(self):
        good = jpeg()
        self.check_file("a.jpg", good)
        for tag in (0xe1, 0xe2, 0xed, 0xfe, 0xe0):
            with self.assertRaises(ContractError):
                self.check_file("a.jpg", good[:2] + bytes([255, tag, 0, 4, 0, 0]) + good[2:])
        for data in (good + b"x", good[:-2], good[:-2] + good, b"\xff\xd8\xff\xd9"):
            with self.assertRaises(ContractError):
                self.check_file("a.jpeg", data)

    def test_svg(self):
        self.check_file("a.svg", SVG)
        for fragment in ("<script/>", "<path onclick='x'/>", "<foreignObject/>", "<use href='other.svg'/>",
                         "<use xmlns:xlink='http://www.w3.org/1999/xlink' xlink:href='other'/>",
                         "<path fill='url(a)'/>", "<style>@import 'x'</style>", "<image/>", "<!--PRIVATE_SENTINEL-->",
                         "</svg>", "<path style='fill:u&#114;l(other)'/>"):
            with self.subTest(fragment=fragment), self.assertRaises(ContractError):
                self.check_file("a.svg", f"<svg>{fragment}</svg>".encode())
        for declaration in (b"<!DOCTYPE svg>", b"<!ENTITY x 'test'>"):
            with self.assertRaises(ContractError):
                self.check_file("a.svg", declaration + SVG)

    def test_svg_css_resource_functions(self):
        svg('<svg><path style="fill:url(#local)"/></svg>')
        for value in ("image-set('//corp-nas:8443/leak.png' 1x)", "image-set('other.png' 1x)",
                      "-webkit-IMAGE-SET ('other.png' 2x)", "cross-fade(a,b)", "src('a')", "expression(x)",
                      "javascript:x", "data:x", "@import 'other.css'", "url(other.png)", r"\69 mage-set('a')",
                      "image-\\&#10;set('a')", "image%2Dset('a')", r"%5C75 rl(other.png)"):
            text = f'<svg><path style="background-image: {value}"/></svg>'
            with self.subTest(value=value), self.assertRaisesRegex(ContractError, "svg-link"):
                svg(text)
        with self.assertRaisesRegex(ContractError, "svg-link"):
            self.check_file("a.svg", b"""<svg><path style="fill:image-set('other.png' 1x)"/></svg>""")

    def test_inline_svg_tags(self):
        for source in (b"<svg/onload=alert(1)>", b"""<svg/style="background-image:image-set('other.png' 1x)"></svg>""",
                       b"<svg/>", b"<prefix:SVG/>"):
            with self.subTest(source=source):
                with self.assertRaisesRegex(ContractError, "magic-mismatch"):
                    inspect_media("demo.html", source, 1)
                with self.assertRaisesRegex(ContractError, "magic-mismatch"):
                    scan_file("demo.html", source)

    def test_inline_svg_decoded_attributes_and_payloads(self):
        for source in (
            b'<iframe srcdoc="&lt;svg/onload=alert(1)&gt;"></iframe>',
            b'<iframe srcdoc="&lt;svg&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;/svg&gt;"></iframe>',
            b'<iframe srcdoc="&lt;svg&gt;&lt;path style=&#39;fill:image-set(other.png 1x)&#39;/&gt;&lt;/svg&gt;">',
            b"""<meta http-equiv="refresh" content="0;url='data:text/html,x&#39;&lt;svg/onload=alert(1)&gt;'">""",
            b'<iframe srcdoc="&amp;lt;x:SvG/&amp;gt;">',
            b'<a href="data:text/html;base64,' + base64.b64encode(b"&lt;svg/&gt;") + b'">',
            b'<div title="%3Csvg">',
        ):
            with self.subTest(source=source), self.assertRaisesRegex(ContractError, "magic-mismatch"):
                scan_file("demo.html", source)
        with self.assertRaisesRegex(ContractError, "network-path"):
            scan_file("demo.html", b'<iframe srcdoc="&lt;a ping=&quot;local //host&quot;&gt;">')
        with self.assertRaisesRegex(ContractError, "invalid-inline"):
            scan_file("demo.html", b"""<meta content="0;url='data:text/html;base64,b2s=&#39;bad'">""")
        scan_file("demo.html", b'<iframe srcdoc="&lt;span&gt;ok&lt;/span&gt;">')

    def test_svg_attribute_entities(self):
        for separator in ("&#10;", "&#13;", "&#x9;"):
            for value in ("java{}script:alert(1)", "d{}ata:image/png;base64,iVBORw0KGgo=",
                          "ur{}l(other.png)", "image-{}set('other.png' 1x)", "url({}other.png)"):
                with self.subTest(separator=separator, value=value), self.assertRaisesRegex(ContractError, "svg-link"):
                    svg(f'<svg><path style="x: {value.format(separator)}"/></svg>')
            with self.assertRaisesRegex(ContractError, "svg-href"):
                svg(f'<svg><use href="#lo{separator}cal"/></svg>')
        svg('<svg><use href="#local"/><path style="fill:&#10;url(#local)"/></svg>')

    def test_atlas_wave_and_unknown(self):
        self.check_file("a.atlas.json", b'{"image":"x.png","frames":{"a":[0,0,1,1]}}')
        audio = sound()
        self.check_file("a.wav", audio)
        for path, data in (("a.atlas.json", b"{}"), ("a.atlas", b'{"image":"../a.png","frames":{"a":[0,0,1,1]}}'),
                           ("a.wav", audio + b"x"), ("a.wav", audio.replace(b"data", b"LIST")),
                           ("a.wav", audio.replace(b"data", b"INFO")), ("a.wav", audio.replace(b"data", b"ID3 ")),
                           ("a.txt", image()), ("a.txt", b"GIF89a"), ("a.png", jpeg()), ("a.bin", b"unclassified"),
                           ("a.jpg", POINTER)):
            with self.subTest(path=path), self.assertRaises(ContractError):
                self.check_file(path, data)

    def test_archive_recursion(self):
        package = archive({"inner.zip": archive({"art.svg": SVG}, zipfile.ZIP_DEFLATED)})
        expanded = self.check_file("outer.zip", package)
        with self.assertRaisesRegex(ContractError, "missing-approval"):
            approval_gate(expanded, [])
        approval_gate(expanded, [approve("outer.zip!/inner.zip!/art.svg", SVG)])
        for path, body in (("x.txt", POINTER), ("a.svg", b"<svg><script/></svg>"), ("a.md", b"/Users/" + b"fixture"),
                           ("x.map", b'{"version":3,"sources":["asset://work/a"]}'), ("a.bin", b"?"),
                           ("x.png", image() + b"x")):
            with self.subTest(path=path), self.assertRaises(ContractError):
                self.check_file("outer.zip", archive({"inner.zip": archive({path: body})}))
        with self.assertRaisesRegex(ContractError, "local-match"):
            self.check_file("outer.zip", package, local_fingerprints={digest(SVG)})

    def test_archive_structure_and_budgets(self):
        package = archive({"a.txt": b"ok", "b.txt": b"ok"})
        for limits in (Limits(depth=0), Limits(entries=1), Limits(member=1), Limits(total=3), Limits(seconds=0)):
            with self.assertRaises(ContractError):
                self.check_file("a.zip", package, limits=limits)
        with self.assertRaisesRegex(ContractError, "zip-ratio"):
            self.check_file("a.zip", archive({"a.txt": bytes(50000)}, zipfile.ZIP_DEFLATED))
        with self.assertRaisesRegex(ContractError, "zip-depth"):
            self.check_file("a.zip", archive({"b.zip": package}), limits=Limits(depth=1))
        link = zipfile.ZipInfo("a.txt")
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        for files in ({link: b"x"}, {"../a.txt": b"x"}, {"a:ads.txt": b"x"}, {"CON.txt": b"x"},
                      {"a.txt": b"x", "A.txt": b"x"}, {"É.txt": b"x", "e\u0301.txt": b"x"}):
            with self.assertRaises(ContractError):
                self.check_file("a.zip", archive(files))
        encrypted = bytearray(package)
        encrypted[6] = encrypted[package.index(b"PK\x01\x02") + 8] = 1
        for data in (bytes(encrypted), package + b"x", package[:-10], package.replace(b"ok", b"no")):
            with self.assertRaises(ContractError):
                self.check_file("a.zip", data)

    def test_exact_approval(self):
        review = approve("a.png", image())
        expanded = self.check_file("a.png", image())
        approval_gate(expanded, [review])
        for changes in (dict(path="b.png"), dict(preview_sha256="0" * 64), dict(reviewer=""),
                        dict(timestamp="yesterday"), dict(owner="other"), dict(status="PENDING"), dict(no_private=1)):
            with self.assertRaises(ContractError):
                approval_gate(expanded, [replace(review, **changes)])
        with self.assertRaisesRegex(ContractError, "approval-content"):
            approval_gate(self.check_file("a.png", image(1)), [review])
        with self.assertRaisesRegex(ContractError, "missing-approval"):
            approval_gate(self.check_file("renamed.png", image()), [review])
