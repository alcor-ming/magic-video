from typing import Mapping, Protocol


class AlignmentService(Protocol):
    def align(self, audio_id: str, pcm: bytes, script: str) -> Mapping:
        """Return a candidate table in dry voice (or sole master) samples, with optional chars and words."""
        ...
