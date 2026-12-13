import hashlib
import json
import math
import re
from collections.abc import Mapping
from dataclasses import fields
from types import MappingProxyType


class ContractError(ValueError):
    def __init__(self, code, rule_id="", layer=""):
        self.code, self.rule_id, self.layer = code, rule_id, layer
        super().__init__(" ".join(filter(None, (code, layer, rule_id))))


def require(condition, code, rule_id="", layer=""):
    if not condition:
        raise ContractError(code, rule_id, layer)


def named(value):
    return isinstance(value, str) and bool(value.strip())


def is_digest(value):
    return isinstance(value, str) and bool(re.fullmatch("[0-9a-f]{64}", value))


def strict_json(text):
    def invalid_number(value):
        raise ContractError("invalid-number")

    def number(value):
        result = float(value)
        require(math.isfinite(result), "invalid-number")
        return result

    def unique(pairs):
        result = dict(pairs)
        require(len(result) == len(pairs), "duplicate-key")
        return result

    try:
        return json.loads(text, object_pairs_hook=unique, parse_constant=invalid_number, parse_float=number)
    except ContractError:
        raise
    except (ValueError, RecursionError):
        raise ContractError("invalid-json") from None


def freeze(value):
    if isinstance(value, Mapping):
        require(all(named(key) for key in value), "invalid-key")
        return MappingProxyType({key: freeze(value[key]) for key in sorted(value)})
    if isinstance(value, (list, tuple)):
        return tuple(map(freeze, value))
    require(value is None or type(value) in (bool, int, str) or isinstance(value, Canonical)
            or (type(value) is float and math.isfinite(value)), "invalid-value")
    return value


def plain(value):
    if isinstance(value, Canonical):
        return {field.name: plain(getattr(value, field.name)) for field in fields(value)}
    if isinstance(value, Mapping):
        return {key: plain(item) for key, item in value.items()}
    if isinstance(value, tuple):
        return list(map(plain, value))
    return value


class Canonical:
    def __post_init__(self):
        for field in fields(self):
            object.__setattr__(self, field.name, freeze(getattr(self, field.name)))

    def canonical_json(self):
        return json.dumps(plain(self), sort_keys=True, separators=(",", ":"), allow_nan=False)

    @property
    def digest(self):
        return hashlib.sha256(self.canonical_json().encode()).hexdigest()
