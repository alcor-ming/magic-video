import re
from collections.abc import Mapping
from dataclasses import dataclass, field

from contracts.generation.canonical import Canonical, is_digest, named, require


SEGMENT = r"[a-z0-9]+(?:-[a-z0-9]+)*"
URI = re.compile(rf"asset://(public|overlay|work)(?:/{SEGMENT})+")
GLB_LIMIT = 8 << 20
FONT_LIMIT = 32 * 1024 * 1024
FONT_HEADERS = {"otf": b"OTTO", "ttf": b"\x00\x01\x00\x00", "woff2": b"wOF2"}
DISTRIBUTE = "public-pack-distribute"


def domain_of(uri):
    match = isinstance(uri, str) and URI.fullmatch(uri)
    require(match, "invalid-uri")
    return match.group(1)


def known(value):
    return named(value) and value.strip().casefold() not in {
        "unknown", "none", "unspecified", "unlicensed", "noassertion", "n/a", "?", "未知", "不明"
    }


@dataclass(frozen=True)
class ResolvedAsset(Canonical):
    uri: str
    domain: str
    pack_id: str
    version: str
    sha256: str
    size: int
    kind: str
    source: str
    author: str
    license: str
    owner: str
    allowedPurposes: tuple = ()
    restrictions: tuple = ()
    dependencies: tuple = ()
    derivedFrom: tuple = ()
    variants: Mapping = field(default_factory=dict)
    dimensions: tuple = ()
    color: str = ""

    def __post_init__(self):
        super().__post_init__()
        require(domain_of(self.uri) == self.domain, "domain-mismatch")
        require(known(self.kind) and all(named(item) for item in (self.pack_id, self.version, self.author,
                                                                 self.owner, self.source)), "missing-metadata")
        require(is_digest(self.sha256) and type(self.size) is int and self.size >= 0, "invalid-content")
        for items in (self.allowedPurposes, self.restrictions, self.dependencies, self.derivedFrom):
            require(isinstance(items, tuple) and all(map(named, items)), "invalid-list")
        require(isinstance(self.variants, Mapping), "invalid-variants")
        for target in (*self.dependencies, *self.derivedFrom, *self.variants.values()):
            domain = domain_of(target)
            require(domain in ("public", self.domain) or self.domain == "work", "cross-domain")
        require(isinstance(self.dimensions, tuple) and isinstance(self.color, str), "invalid-media")
        if self.kind in ("glb", "model/gltf-binary"):
            require(0 < self.size <= GLB_LIMIT and not self.dimensions and not self.color, "invalid-glb")
        if self.kind == "font":
            require(0 < self.size <= FONT_LIMIT and not self.dimensions and not self.color, "invalid-font")
        if self.dimensions or self.kind.strip().casefold() in (
                "png", "jpg", "jpeg", "image", "image/png", "image/jpg", "image/jpeg"):
            require(len(self.dimensions) == 2 and all(type(axis) is int and axis > 0 for axis in self.dimensions)
                    and named(self.color), "invalid-media")

    @property
    def bundle_path(self):
        return "/assets/" + self.sha256
