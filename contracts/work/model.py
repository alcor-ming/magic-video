import hashlib
import json
import re
from dataclasses import dataclass
from typing import Mapping

from contracts.generation.canonical import Canonical, plain, require


def handle(name):
    require(isinstance(name, str) and re.fullmatch("[a-z][a-z0-9_-]{0,63}", name), "invalid-id")
    require(not re.fullmatch('con|prn|aux|nul|com[1-9]|lpt[1-9]', name), 'unsafe-path')
    return name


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
