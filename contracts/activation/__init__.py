"""Canonical wire formats for the P0 installation."""
import hashlib
import json
import re

from contracts.generation.canonical import is_digest, require, strict_json


def encode(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False, default=dict).encode()


def sha(data):
    return hashlib.sha256(data).hexdigest()


def digest(value):
    return sha(encode(value))


def identifier(value):
    require(is_digest(value), "unsafe-id")
    return value


def token(value):
    require(isinstance(value, str) and re.fullmatch("[0-9a-f]{32}", value), "unsafe-id")
    return value


def pointer(data, installation):
    row = strict_json(data)
    require(isinstance(row, dict) and row.keys() == {
        "schema", "installId", "seq", "currentGen", "previousGen", "operationId", "manifestRef"
    } and row["schema"] == "current/v1" and row["installId"] == installation
        and type(row["seq"]) is int and row["seq"] > 0 and encode(row) == data, "invalid-pointer")
    token(row["operationId"])
    identifier(row["currentGen"])
    require(row["manifestRef"] == row["currentGen"], "manifest-mismatch")
    if row["previousGen"] is not None:
        identifier(row["previousGen"])
    return row
