import base64
import hashlib
import html
import json
import unicodedata
from dataclasses import dataclass
from datetime import datetime
from types import MappingProxyType

from contracts.assets.evidence import validate_clip
from contracts.assets.model import DISTRIBUTE, FONT_HEADERS, ResolvedAsset, known
from contracts.generation.canonical import ContractError, named, plain, require, strict_json
from core.store.catalog.resolver import install, resolve
from .archive import Budget, Limits
from .glb import document, inspect_glb
from .media import ZIP, inspect_media
from .scene_module import inspect_scene_module
from .static import TEXT, decode, scan_file, scan_text, suffix


def matches_kind(kind, extension):
    kind, extension = kind.strip().casefold(), extension.strip().casefold()
    if extension in FONT_HEADERS:
        return kind == "font"
    if extension == "glb":
        return kind in ("glb", "model/gltf-binary")
    if kind == "scene-module":
        return extension in ("mjs", "js")
    if kind == extension:
        return True
    if extension in TEXT and extension != "svg":
        return kind in ("source", "text", "config", "document", "example", "sample") or (
            extension == "json" and kind in ("atlas", "application/json"))
    return kind in {
        "png": ("image/png", "image"), "jpg": ("jpeg", "image/jpg", "image/jpeg", "image"),
        "jpeg": ("jpg", "image/jpg", "image/jpeg", "image"), "svg": ("image/svg+xml", "vector", "image"),
        "wav": ("audio/wav", "audio"), "zip": ("application/zip", "archive")
    }.get(extension, ())


@dataclass(frozen=True)
class ApprovalRecord:
    path: str
    sha256: str
    preview_sha256: str
    reviewer: str
    timestamp: str
    status: str
    owner: str
    no_private: bool


@dataclass(frozen=True)
class Entry:
    asset: ResolvedAsset
    data: bytes


def private_hit(digest, local_fingerprints):
    return digest in local_fingerprints


def allowlist_gate(root, manifest, *, local_fingerprints=()):
    require(isinstance(manifest, (list, tuple)) and manifest, "invalid-manifest")
    catalog = install({"public": root}, manifest, "admission", "v1", public_build=True)
    entries = {}
    for record in manifest:
        asset = resolve(record["uri"], catalog, DISTRIBUTE)
        require(matches_kind(asset.kind, suffix(record["path"])), "kind-mismatch")
        require(not private_hit(asset.sha256, local_fingerprints), "local-match")
        entries[record["path"]] = Entry(asset, catalog.content[asset.uri])
    return MappingProxyType(entries)


def static_gate(entries, *, urls=()):
    for path, entry in entries.items():
        if entry.asset.kind.strip().casefold() == "scene-module":
            inspect_scene_module(path, entry.data)
        else:
            scan_file(path, entry.data, urls)
        if suffix(path) == "glb":
            document(entry.data, urls)
        scan_text(json.dumps(plain(entry.asset), ensure_ascii=False), urls)


def binary_gate(entries, *, limits=Limits(), urls=(), local_fingerprints=()):
    budget = Budget(limits)
    expanded = {}
    assets = {e.asset.uri: e.asset for e in entries.values()}

    def visit(path, entry, depth):
        budget.check()
        data = entry.data
        if depth:
            require(not private_hit(hashlib.sha256(data).hexdigest(), local_fingerprints), "local-match")
        if depth == 0 and entry.asset.kind.strip().casefold() == "scene-module":
            inspect_scene_module(path, data)
            dimensions = None
        else:
            scan_file(path, data, urls)
            dimensions = inspect_media(path, data, limits.pixels, urls=urls, fingerprints=local_fingerprints)
        if suffix(path) == "json":
            value = strict_json(decode(data))
            if isinstance(value, dict) and value.get("schema") in ("EvidenceClip/v1", "EvidenceClip/v2"):
                require(not depth, "evidence-closure")
                validate_clip(value, assets, entry.asset.dependencies)
        if depth == 0 and dimensions:
            require(dimensions == entry.asset.dimensions, "dimension-mismatch")
        if data.startswith(ZIP):
            for name, body in budget.members(data, depth + 1):
                visit(path + "!/" + name, Entry(entry.asset, body), depth + 1)
        else:
            require(path not in expanded, "ambiguous-member")
            expanded[path] = entry
        budget.check()

    for path, entry in entries.items():
        visit(path, entry, 0)
    return MappingProxyType(expanded)


def preview(path, data):
    extension = suffix(path)
    if extension in FONT_HEADERS:
        payload = base64.b64encode(data).decode("ascii")
        body = (f"<style>@font-face{{font-family:sample;src:url(data:font/{extension};base64,{payload})}}"
                "p{font:48px sample}</style><p>ABC abc 0123 字幕，。！？</p>")
    elif extension == "glb":
        summary = inspect_glb(data, 8_000_000)
        body = "<pre>GLB v2 " + html.escape(json.dumps(summary, sort_keys=True)) + "</pre>"
    elif extension in ("png", "jpg", "jpeg", "svg", "wav"):
        mime = {"jpg": "jpeg", "svg": "svg+xml"}.get(extension, extension)
        payload = base64.b64encode(data).decode("ascii")
        if extension == "wav":
            body = f'<audio controls src="data:audio/wav;base64,{payload}"></audio>'
        else:
            body = f'<img style="max-width:480px" src="data:image/{mime};base64,{payload}">'
    else:
        body = "<pre>" + html.escape(decode(data)) + "</pre>"
    return ('<!doctype html><meta charset="utf-8"><title>' + html.escape(path) + "</title>" + body).encode()


def approval_gate(expanded, approvals):
    records = {}
    require(isinstance(approvals, (list, tuple)), "invalid-approvals")
    for row in approvals:
        try:
            record = row if isinstance(row, ApprovalRecord) else ApprovalRecord(**row)
            timestamp = datetime.fromisoformat(record.timestamp.replace("Z", "+00:00"))
        except (AttributeError, TypeError, ValueError):
            raise ContractError("invalid-approval") from None
        require(named(record.path) and record.path not in records and timestamp.tzinfo is not None
                and known(record.reviewer) and record.status == "APPROVED" and record.no_private is True,
                "invalid-approval")
        records[record.path] = record
    for path, entry in expanded.items():
        extension = unicodedata.normalize("NFKC", suffix(path)).casefold()
        kind = unicodedata.normalize("NFKC", entry.asset.kind).strip().casefold()
        required = (extension in FONT_HEADERS or extension in ("glb", "png", "jpg", "jpeg", "svg", "wav", "atlas", "json")
                    or kind in ("example", "sample", "atlas")
                    or "examples" in (unicodedata.normalize("NFKC", part).casefold() for part in path.split("/")))
        if required or path in records:
            require(path in records, "missing-approval")
            record = records.pop(path)
            require(record.owner == entry.asset.owner and known(record.owner), "approval-owner")
            require(record.sha256 == hashlib.sha256(entry.data).hexdigest(), "approval-content")
            require(record.preview_sha256 == hashlib.sha256(preview(path, entry.data)).hexdigest(), "approval-preview")
    require(not records, "unmatched-approval")


def admit(root, manifest, approvals, *, urls=(), limits=Limits(), local_fingerprints=()):
    entries = allowlist_gate(root, manifest, local_fingerprints=local_fingerprints)
    static_gate(entries, urls=urls)
    expanded = binary_gate(entries, limits=limits, urls=urls, local_fingerprints=local_fingerprints)
    approval_gate(expanded, approvals)
    return entries
