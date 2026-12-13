"""Lossless PNG sequence + one PCM WAV. PTS are integer ticks, never wall-clock times."""
import io
import struct
import wave
from fractions import Fraction
from importlib import import_module
from math import ceil

from contracts.generation.canonical import require
from contracts.work.model import digest

inputs = import_module("core.media.import.inputs")


def timeline(plan, display, master):
    fps, rate = plan["fps"], master["sampleRate"]
    end = ceil(Fraction(plan["frames"] * fps["q"] * rate, fps["p"]))
    require(end >= master["samples"], "master-truncated")
    return dict(timeBase=[1, fps["p"]], videoPTS=[row["pts"] for row in display["frames"]],
                pageAudioMuted=display["pageAudioMuted"], tracks=[dict(name="master.wav", start=0,
                preroll=0, delay=0, channels=master["channels"], rate=rate, bits=master["bits"],
                samples=master["samples"], tailSilence=end - master["samples"])])


def markers(plan):
    return sorted({0, plan["frames"] - 1, *(row["span"][0] for row in plan["edit"])})


def pulse(plan, rate, channels):
    p, q = plan["fps"]["p"], plan["fps"]["q"]
    count = (plan["frames"] * rate * q + p - 1) // p
    require(rate * q >= p and count * channels * 2 <= 256 << 20, "pulse-budget")
    data = bytearray(count * channels * 2)
    for index, n in enumerate(markers(plan)):
        offset = (n * rate * q + p - 1) // p
        struct.pack_into("<" + "h" * channels, data, offset * channels * 2,
                         *([8192 + index % 4096] * channels))
    output = io.BytesIO()
    with wave.open(output, "wb") as wav:
        wav.setparams((channels, 2, rate, 0, "NONE", ""))
        wav.writeframes(data)
    return output.getvalue()


def verify_sync(plan, display, master, transport, signal):
    require(display["pageAudioMuted"] is True and transport == timeline(plan, display, master), "track-mismatch")
    p, q = plan["fps"]["p"], plan["fps"]["q"]
    require(transport["videoPTS"] == list(range(0, plan["frames"] * q, q)), "video-drift")
    info = inputs.audio(signal)
    rate, channels = master["sampleRate"], master["channels"]
    require(info["channels"] == channels and info["sampleRate"] == rate and info["bits"] == 16
            and info["samples"] == ceil(Fraction(plan["frames"] * q * rate, p)), "pulse-format")
    pcm = memoryview(signal)[44:]
    points, cursor = [], 0
    for index, n in enumerate(markers(plan)):
        frame = display["frames"][n]
        pts = transport["videoPTS"][n]
        sample = ceil(Fraction(pts * rate, p))
        start = sample * channels * 2
        require(frame["n"] == n and not any(pcm[cursor:start]), "pulse-drift")
        cursor = start + channels * 2
        require(pcm[start:cursor] == struct.pack("<h", 8192 + index % 4096) * channels, "pulse-mismatch")
        points.append(dict(n=n, image=frame["sha256"], pts=pts, sample=sample))
    require(not any(pcm[cursor:]), "pulse-tail")
    return dict(schema="PulseReport/v1", signal=digest(signal), points=points, transport=transport)
