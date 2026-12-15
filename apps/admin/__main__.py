import argparse
import json
import sys
import tempfile
from pathlib import Path

from contracts.generation.canonical import ContractError, require
from core.store.generations.store import error_code
from distribution.assembly.combine import extract
from distribution.assembly.service import rollback, status, sync
from distribution.assembly.source import TRACKS, verify_source


class Parser(argparse.ArgumentParser):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, allow_abbrev=False, **kwargs)
        self.add_argument("--json", action="store_true")

    def error(self, message):
        raise ContractError("usage")


def execute(argv):
    parser = Parser(prog="magic-admin")
    verbs = parser.add_subparsers(dest="verb", required=True)
    build = verbs.add_parser("build")
    build.add_argument("--track", choices=TRACKS, required=True)
    build.add_argument("--source", required=True)
    build.add_argument("--ref", default="HEAD")
    build.add_argument("--out", type=Path, required=True)
    update = verbs.add_parser("sync")
    inspect = verbs.add_parser("status")
    undo = verbs.add_parser("rollback")
    for sub in (update, inspect, undo):
        sub.add_argument("--root", required=True)
    for name, flag in zip(TRACKS, ("r", "p", "private")):
        update.add_argument("--" + flag, dest=name)
        update.add_argument("--" + flag + "-ref", dest=name + "_ref")
    update.add_argument("--profile", choices=("personal", "public"))
    update.add_argument("--private-digest")
    update.add_argument("--apply", action="store_true")
    inspect.add_argument("--recover", action="store_true")
    undo.add_argument("--to", required=True)
    undo.add_argument("--repair", action="store_true")
    args = parser.parse_args(argv)
    if args.verb == "build":
        component = verify_source(args.track, args.source, args.ref)
        with tempfile.TemporaryDirectory() as temp:
            extract(Path(temp), component, args.track != "privateP")
        component.export(args.out)
        return dict(receipt=component.descriptor["receipt"], impact="package")
    if args.verb == "sync":
        sources = {}
        for name in TRACKS:
            source, ref = getattr(args, name), getattr(args, name + "_ref")
            require(source or not ref, "usage")
            if source:
                sources[name] = (source, ref or "HEAD")
        result = sync(args.root, sources, profile=args.profile, private_digest=args.private_digest, apply=args.apply)
        return dict(result, impact="activation" if "metrics" in result else "preview")
    if args.verb == "status":
        return dict(status(args.root, args.recover), impact="diagnostics")
    return dict(rollback(args.root, args.to, repair=args.repair), impact="activation")


def main(argv):
    try:
        result = execute(argv)
    except (ValueError, OSError, TypeError, KeyError, AttributeError) as exc:
        result = dict(error=error_code(exc), impact="requested-operation")
    ok = "error" not in result
    result["ok"] = ok
    if ok:
        result["next"] = "sync --apply" if result.get("pending") or "receipt" in result else "status"
    else:
        result["next"] = {
            "usage": "magic-admin --help",
            "activation-conflict": "preview sync again against the current generation",
            "pointer-busy": "close the blocking handle and retry",
            "dirty-source": "use a clean Git source",
            "switch-unknown": "inspect status before any further activation",
        }.get(result["error"], "check inputs and magic-admin status")
    print(json.dumps(result, indent=None if "--json" in argv else 2, sort_keys=True))
    return 0 if ok else 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
