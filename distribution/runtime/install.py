"""Check the two public tracks and provision the locally built, pinned host."""
import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

from contracts.activation import encode, sha
from contracts.generation.canonical import is_digest, require, strict_json
from core.domain.policy.compiler import compile_rules
from core.store.generations import native
from core.store.generations.store import Store, checked, error_code, exists
from core.store.works.files import child, directory, read, staged
from distribution.admission.gates import admit
from distribution.admission.static import scan_text
from distribution.assembly.combine import API
from distribution.launcher import load

ROOT = Path(__file__).resolve().parents[2]
PACKAGES = ("three", "gsap", "esbuild", "@esbuild/darwin-arm64", "@esbuild/win32-x64")
SAMPLE = dict(audioId="lantern-48k", show="asset://public/sample/show",
              alignment="asset://public/sample/alignment")
BUILD = """
import { bundle } from './web/build/bundle.mjs'
import { browserRecipe, checkBrowser } from './distribution/runtime/recipe.mjs'
const check = process.argv[2] === 'check'
const recipe = check ? browserRecipe() : browserRecipe('darwin-arm64')
if (recipe.version !== process.argv[1]) process.exit(2)
if (check) {
  try { checkBrowser(recipe) } catch { process.exit(3) }
}
process.stdout.write((await bundle()).code)
"""


def build(source, lock, check_browser):
    packages = strict_json(read(source / "web/package-lock.json"))["packages"]
    versions = {name: packages["node_modules/" + name]["version"] for name in PACKAGES}
    require(isinstance(lock, dict) and is_digest(lock.get("hostSha256"))
            and isinstance(lock.get("browser"), str)
            and lock == dict(versions, hostSha256=lock["hostSha256"], browser=lock["browser"]),
            "runtime-mismatch")
    for module in ("web/build/bundle.mjs", "distribution/runtime/recipe.mjs"):
        path = source / module
        directory(path.parent)
        checked(path)
    run = subprocess.run(["node", "--input-type=module", "-e", BUILD, "--", lock["browser"],
                          "check" if check_browser else "skip"], cwd=source, capture_output=True, timeout=60)
    require(run.returncode != 3, "browser-mismatch")
    require(run.returncode == 0 and run.stdout and sha(run.stdout) == lock["hostSha256"], "runtime-mismatch")
    return run.stdout


def check_track(source, track, pack, api_key, expected):
    root = directory(source / "tracks" / track)
    require({p.name for p in root.iterdir()} == {"files", "manifest.json", "lock.json"}, "file-set")
    spec = strict_json(read(root / "manifest.json"))
    lock = strict_json(read(root / "lock.json"))
    fields = {"pack", "rules", "records", "approvals", api_key}
    if track == "publicP":
        fields.add("sample")
        require(spec["sample"] == SAMPLE, "invalid-sample")
        require(lock == {"three": API["three"]}, "three-lock")
    require(set(spec) == fields and spec["pack"] == pack and isinstance(spec["rules"], dict),
            "invalid-track")
    require(spec[api_key] == dict(API, capabilities=["stage", "page", "portrait"]), "incompatible-api")
    scan_text(encode(spec).decode(), ())
    entries = admit(root / "files", spec["records"], spec["approvals"])
    require(entries.keys() == expected.keys(), "file-set")
    for name, entry in entries.items():
        uri, original = expected[name]
        require(entry.asset.uri == uri and entry.asset.pack_id == pack, "invalid-track")
        require({"preview", "final-render"} <= set(entry.asset.allowedPurposes), "purpose-denied")
        if original:
            require(entry.data == read(source / original), "source-mismatch")
    return spec["rules"], lock


def check_tracks(source):
    rules, lock = check_track(source, "R", "public-r", "provides", {
        "frame.mjs": ("asset://public/runtime/frame", "web/stage3d-core/evaluate/frame.mjs"),
    })
    require(encode(rules) == encode(strict_json(read(source / "policy/product.json"))), "policy-mismatch")
    sample = "packs/public/examples/lantern-slice/"
    card, _ = check_track(source, "publicP", "public-lantern", "requires", {
        "terrace.json": ("asset://public/stage/terrace", None),
        "show.yaml": (SAMPLE["show"], sample + "show.yaml"),
        "alignment.yaml": (SAMPLE["alignment"], sample + "alignment.yaml"),
    })
    effective = compile_rules(rules, card=card)
    require(effective.slots["set.backdrop"]["binding"]["asset"] == "asset://public/stage/terrace",
            "missing-asset")
    require(lock["three"] == API["three"], "three-lock")
    build(source, lock, False)
    return dict(tracks=["R", "publicP"], hostSha256=lock["hostSha256"])


def installed_lock(root):
    store = Store(directory(root))
    row = store.selected()
    require(row, "generation-missing")
    _, recipe, _ = load(store, row["currentGen"], row["manifestRef"])
    return recipe["tracks"]["R"]["lock"]


def publish(host, code):
    if exists(host):
        require(read(host) == code, "runtime-mismatch")
        checked(host, sealed=True)
        return False
    with staged(host, code) as temp:
        native.seal(Path(temp))
        # Neither publication primitive can overwrite a concurrently created target.
        if os.name == "nt":
            try:
                native.replace(temp, host, initial=True)
            except OSError:
                native.writable(Path(temp))
                raise
        else:
            os.link(temp, host)
    native.flush_dir(host.parent)
    return True


def install(source, root, from_install, check_browser):
    lock = installed_lock(root) if from_install else strict_json(read(source / "tracks/R/lock.json"))
    code = build(source, lock, check_browser)
    root = root.absolute()
    if not exists(root):
        root = child(directory(root.parent), root.name, create=True)
    runtime = child(directory(root), "runtime", create=True)
    folder = child(runtime, lock["hostSha256"], create=True)
    host = child(folder, "host.mjs")
    return dict(hostSha256=lock["hostSha256"], installed=publish(host, code), browserChecked=check_browser)


def main(argv):
    parser = argparse.ArgumentParser(allow_abbrev=False)
    commands = parser.add_subparsers(required=True, dest="command")
    setup = commands.add_parser("install", allow_abbrev=False)
    setup.add_argument("--root", required=True, type=Path)
    setup.add_argument("--from-install", action="store_true")
    setup.add_argument("--skip-browser-check", action="store_true", help="only for offline fault tests")
    for sub in (setup, commands.add_parser("check-tracks", allow_abbrev=False)):
        sub.add_argument("--source", type=Path, default=ROOT)
        sub.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)
    try:
        source = directory(args.source)
        if args.command == "install":
            result = install(source, args.root, args.from_install, not args.skip_browser_check)
        else:
            result = check_tracks(source)
        result["ok"] = True
    except (ValueError, OSError, KeyError, TypeError, AttributeError, subprocess.TimeoutExpired) as exc:
        result = dict(ok=False, error=error_code(exc))
    print(json.dumps(result, indent=None if args.json else 2, sort_keys=True))
    return 0 if result["ok"] else 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
