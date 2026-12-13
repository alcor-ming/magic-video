from collections.abc import Mapping
from dataclasses import dataclass

from contracts.assets.model import ResolvedAsset, domain_of
from contracts.policy.model import EffectiveRules
from .canonical import Canonical, freeze, is_digest, named, require


def check_pins(pins):
    require(isinstance(pins, Mapping) and all(map(is_digest, pins.values())), "invalid-pins")


def check_profile(profile, private_pack, verified_private_digest, pack_pins):
    require(profile in ("public", "personal"), "invalid-profile")
    if profile == "personal":
        require(named(private_pack) and private_pack in pack_pins, "private-pack-missing")
        require(pack_pins[private_pack] == verified_private_digest, "private-pack-invalid")
    else:
        require(private_pack == verified_private_digest == "", "unexpected-private-pack")


@dataclass(frozen=True)
class GenerationView(Canonical):
    generation_id: str
    policy_version: str
    runtime_id: str
    pack_pins: Mapping
    assets: Mapping
    rules: EffectiveRules
    profile: str = "public"
    private_pack: str = ""
    verified_private_digest: str = ""

    def __post_init__(self):
        super().__post_init__()
        require(all(map(named, (self.generation_id, self.policy_version, self.runtime_id)))
                and isinstance(self.rules, EffectiveRules) and isinstance(self.assets, Mapping), "invalid-view")
        check_pins(self.pack_pins)
        check_profile(self.profile, self.private_pack, self.verified_private_digest, self.pack_pins)
        if self.profile == "public":
            require(not any(step["layer"] == "personal" for history in self.rules.origins.values()
                            for step in history), "private-pack-missing")
        for uri, asset in self.assets.items():
            require(isinstance(asset, ResolvedAsset) and asset.uri == uri and asset.pack_id in self.pack_pins,
                    "invalid-asset-pin")
            require(asset.domain == "public" or (asset.domain == "overlay" and asset.pack_id == self.private_pack),
                    "invalid-view-domain")

    @property
    def asset_pins(self):
        return freeze({uri: asset.sha256 for uri, asset in self.assets.items()})


@dataclass(frozen=True)
class WorkPin(Canonical):
    work_id: str
    variant_id: str
    generation_id: str
    policy_version: str
    runtime_id: str
    pack_pins: Mapping
    asset_pins: Mapping
    rules_digest: str
    profile: str
    private_pack: str
    verified_private_digest: str
    view_digest: str

    def __post_init__(self):
        super().__post_init__()
        require(all(map(named, (self.work_id, self.variant_id, self.generation_id,
                                self.policy_version, self.runtime_id)))
                and is_digest(self.rules_digest) and is_digest(self.view_digest), "invalid-pin")
        check_pins(self.pack_pins)
        check_profile(self.profile, self.private_pack, self.verified_private_digest, self.pack_pins)
        check_pins(self.asset_pins)
        for uri in self.asset_pins:
            domain_of(uri)

    @classmethod
    def bind(cls, work_id, variant_id, view):
        return cls(work_id, variant_id, view.generation_id, view.policy_version, view.runtime_id,
                   view.pack_pins, view.asset_pins, view.rules.digest, view.profile, view.private_pack,
                   view.verified_private_digest, view.digest)

    def validate(self, view, work_id, variant_id):
        require(isinstance(view, GenerationView), "generation-missing")
        expected = WorkPin.bind(work_id, variant_id, view)
        for key in self.__dataclass_fields__:
            require(getattr(self, key) == getattr(expected, key), "pin-mismatch", key)
