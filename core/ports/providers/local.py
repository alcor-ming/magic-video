"""Explicitly selected synthetic services for offline protocol exercises."""
import io
import struct
import wave
import zlib

from contracts.generation.canonical import require
from contracts.provider.protocol import CAPABILITIES, describe
from contracts.work.model import digest, encode
from core.ports.creation.alignment import AlignmentService
from .verify import inputs


def swatch(rgb):
    def chunk(name, data):
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 32, 32, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress((b"\0" + rgb * 32) * 32)) + chunk(b"IEND", b""))


class SyntheticAlignment:
    def __init__(self, master):
        self.master = master

    def align(self, audio_id, pcm, script):
        require(self.master["audioId"] == audio_id and pcm, "audio-mismatch")
        return dict(audioId=audio_id, cues=[dict(id="cue1", speaker="speaker", text="line1",
                                                start=0, end=self.master["samples"])],
                    lines={"line1": script or "Synthetic transcript"})


class OfflineTest:
    def describe(self):
        return describe(CAPABILITIES)

    def execute(self, request):
        cap, data = request.capability, request.inputs
        if cap == "speech.synthesize":
            buf = io.BytesIO()
            with wave.open(buf, "wb") as wav:
                wav.setparams((1, 2, 48000, 0, "NONE", ""))
                amplitude = 1000 + int(digest(data["script"])[:3], 16)
                wav.writeframes(struct.pack("<hh", amplitude, -amplitude) * 24000)
            return {"master.wav": buf.getvalue()}
        if cap in ("speech.align", "speech.transcribe"):
            audio = data["audio"]
            master = inputs.audio(audio)
            service: AlignmentService = SyntheticAlignment(master)
            table = service.align(master["audioId"], audio[44:], data.get("script", b"").decode())
            return {"alignment.json": encode(table)}
        if cap == "sound.master":
            return {"master.wav": data["audio"]}
        image = swatch(bytes.fromhex(request.snapshot[:6]))
        if cap == "cover.compose":
            return {"cover.png": image}
        return {"sheet.png": image, "sheet.atlas.json": encode(dict(image="sheet.png",
                                                                    frames={"idle": [0, 0, 32, 32]}))}
