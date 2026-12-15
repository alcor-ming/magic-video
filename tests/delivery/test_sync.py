import unittest
from copy import deepcopy

from contracts.generation.canonical import ContractError
from core.media.delivery.sync import pulse, timeline, verify_sync
from core.ports.providers.verify import inputs


class Sync(unittest.TestCase):
    def setUp(self):
        self.plan = dict(fps=dict(p=30000, q=1001), frames=10,
                         edit=[dict(span=[n, n+3]) for n in (0, 3, 6)])
        self.display = dict(pageAudioMuted=True, frames=[dict(n=i, pts=i*1001, sha256=str(i)) for i in range(10)])
        self.signal = pulse(self.plan, 48000, 2)
        self.master = inputs.audio(self.signal)
        self.transport = timeline(self.plan, self.display, self.master)

    def check(self, transport, signal):
        return verify_sync(self.plan, self.display, self.master, transport, signal)

    def test_sample_clock_and_pulses(self):
        points = self.check(self.transport, self.signal)["points"]
        self.assertEqual([r["sample"] for r in points], [0, 4805, 9610, 14415])
        for offset in (44, 48, 44 + 9610*4, 44 + 14415*4):
            corrupted = bytearray(self.signal)
            corrupted[offset] ^= 1
            with self.assertRaises(ContractError):
                self.check(self.transport, bytes(corrupted))
        with self.assertRaises(ContractError):
            self.check(self.transport, self.signal[:-4])

    def test_double_play_drift_and_delay(self):
        for key in ("start", "preroll", "delay", "rate", "channels", "samples", "tailSilence"):
            data = deepcopy(self.transport)
            data["tracks"][0][key] += 1
            with self.assertRaisesRegex(ContractError, "track-mismatch"):
                self.check(data, self.signal)
        for change in (dict(pageAudioMuted=False), dict(tracks=self.transport["tracks"] * 2),
                       dict(videoPTS=[0] * 10), dict(mix="second")):
            with self.assertRaises(ContractError):
                self.check(dict(self.transport, **change), self.signal)
        self.display["frames"][3]["pts"] += 1
        with self.assertRaisesRegex(ContractError, "video-drift"):
            self.check(timeline(self.plan, self.display, self.master), self.signal)
