from argparse import SUPPRESS

from .dispatch import execute


def provider(parser, *, required=True):
    parser.add_argument("--provider", required=required)
    parser.add_argument("--idempotency-key")
    parser.add_argument("--cancel", action="store_true")


def voice(parser):
    provider(parser)
    parser.set_defaults(capability="speech.synthesize")


def prepare(parser):
    provider(parser)
    parser.add_argument("--capability", required=True, choices=("sound.master", "sprite.build"))


def cover(parser):
    provider(parser, required=False)
    parser.set_defaults(capability="cover.compose")


def accept(parser):
    parser.add_argument("--target", required=True, choices=("audio", "alignment", "sprite", "cover", "final"))
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--candidate")
    source.add_argument("--review")


def render(parser):
    parser.add_argument("--expected-rev", type=int, required=True)


def archive(parser):
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--out")
    mode.add_argument("--verify")


def register(parser, verb, setup):
    parser.set_defaults(run=execute)
    parser.add_argument("--json", action="store_true", default=SUPPRESS)
    for key in ("root", "generation", "work", "variant"):
        parser.add_argument("--" + key, required=verb != "archive")
    if verb not in ("render", "archive"):
        parser.add_argument("--expected-rev", type=int, required=True)
    setup(parser)
