import argparse
from fractions import Fraction

from apps.creator.delivery import options
from apps.creator.delivery.dispatch import execute
from contracts.generation.canonical import ContractError


CORE = ("new", "variant", "show", "catalog", "import", "align", "plan", "preview", "check", "adopt", "doctor")
DELIVERY = ("voice", "prepare", "cover", "accept", "render", "archive")
BUILTINS = dict(voice=options.voice, prepare=options.prepare, cover=options.cover,
                accept=options.accept, render=options.render, archive=options.archive)


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise ContractError("arguments", message)


def commands():
    parser = Parser(prog="magic", allow_abbrev=False)
    parser.add_argument("--json", action="store_true")
    group = parser.add_subparsers(dest="command", required=True)
    for verb in CORE:
        p = group.add_parser(verb, allow_abbrev=False)
        p.set_defaults(run=execute)
        p.add_argument("--json", action="store_true", default=argparse.SUPPRESS)
        p.add_argument("--root", required=True)
        p.add_argument("--generation", required=verb != "preview")
        if verb == "doctor":
            continue
        p.add_argument("--work", required=True)
        p.add_argument("--variant", required=True)
        if verb in ("variant", "import", "align", "adopt"):
            p.add_argument("--expected-rev", type=int, required=True)
        if verb in ("new", "variant"):
            p.add_argument("--width", type=int, default=1920 if verb == "new" else None)
            p.add_argument("--height", type=int, default=1080 if verb == "new" else None)
        if verb == "new":
            p.add_argument("--fps", type=Fraction, default=Fraction(30))
            p.add_argument("--theme", default="default")
            p.add_argument("--slot", action="append")
        elif verb == "variant":
            p.add_argument("--source", required=True)
            p.add_argument("--from-rev", type=int, required=True)
        elif verb == "show":
            p.add_argument("--rules", action="store_true")
            p.add_argument("--explain")
            p.add_argument("--check", action="store_true")
            p.set_defaults(frames=[])
        elif verb == "catalog":
            p.add_argument("--slot")
        elif verb == "import":
            p.add_argument("--kind", required=True, choices=("source", "script", "audio", "voice", "envelope",
                                                            "alignment",
                                                            "media", "evidence", "public", "overlay", "resources",
                                                            "show", "metadata"))
            p.add_argument("--file")
            p.add_argument("--clip-spec")
            p.add_argument("--uri")
            p.add_argument("--reference", action="store_true")
        elif verb == "align":
            p.add_argument("--file")
            options.provider(p, required=False)
            p.add_argument("--capability", choices=("speech.align", "speech.transcribe"))
        elif verb == "preview":
            p.add_argument("--dev", action="store_true")
            p.add_argument("--dev-root")
            p.add_argument("--draft-root")
            p.add_argument("--watch", action="store_true")
            p.add_argument("--tweak", action="store_true")
            p.add_argument("--frames", type=int, nargs="+", default=[0])
        elif verb == "check":
            p.add_argument("--final", action="store_true")
            p.set_defaults(frames=[])
        if verb in ("preview", "check"):
            p.add_argument("--feed-sheet", type=str)
        if verb == "adopt":
            mode = p.add_mutually_exclusive_group()
            mode.add_argument("--dry-run", action="store_true")
            mode.add_argument("--apply", action="store_true")
            p.add_argument("--to", required=True)
    for verb in DELIVERY:
        options.register(group.add_parser(verb, allow_abbrev=False), verb, BUILTINS[verb])
    return parser
