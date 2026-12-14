import hashlib
import json
import re
from dataclasses import dataclass
from typing import Mapping

from contracts.generation.canonical import Canonical, plain, require, strict_json


def handle(name):
    require(isinstance(name, str) and re.fullmatch("[a-z][a-z0-9_-]{0,63}", name), "invalid-id")
    require(not re.fullmatch('con|prn|aux|nul|com[1-9]|lpt[1-9]', name), 'unsafe-path')
    return name


def alignment_track(variant):
    """The dry voice owns sample coordinates when supplied separately."""
    track = variant.get("voice", variant.get("master"))
    require(track, "missing-audio")
    return track


def envelope(data, track):
    values = strict_json(data)
    require(isinstance(values, dict) and set(values) == {"voiceId", "stepSamples", "rms"},
            "invalid-envelope")
    require(values["voiceId"] == track["audioId"], "audio-mismatch", "voiceId")
    step, rms = values["stepSamples"], values["rms"]
    require(type(step) is int and 0 < step < 2**53 and isinstance(rms, list)
            and len(rms) == (track["samples"] + step - 1) // step
            and all(type(x) is int and 0 <= x <= 32767 for x in rms), "invalid-envelope")
    return values


def encode(value):
    return json.dumps(value, default=plain, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def digest(data):
    return hashlib.sha256(data).hexdigest()


@dataclass(frozen=True)
class FormalSnapshot(Canonical):
    revision: int
    snapshot: str
    pin: Mapping
    plan: Mapping
    closure: Mapping
    schema: str = "FormalSnapshot/v1"
