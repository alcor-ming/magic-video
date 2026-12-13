from collections.abc import Mapping
from dataclasses import dataclass

from contracts.generation.canonical import Canonical, require


@dataclass(frozen=True)
class EffectiveRules(Canonical):
    boundaries: Mapping
    defaults: Mapping
    slots: Mapping
    sections: Mapping
    origins: Mapping
    contradictions: tuple

    def explain(self, key):
        require(key in self.origins, "unknown-rule", key)
        return self.origins[key]
