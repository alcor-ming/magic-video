from contracts.work.model import encode
from .fixture import Journey, wav


class Voice(Journey):
    def test_mix_replacement_keeps_dry_alignment(self):
        self.ready()
        voice = self.base / "dry.wav"
        wav(voice, 3)
        track = self.add("voice", voice)["voice"]
        self.cli("plan", error="realign-required")
        self.add("alignment", self.alignfile, error="audio-mismatch")
        self.table["audioId"] = track["audioId"]
        cue = self.table["cues"][2]
        cue.update(chars=[dict(char="A", aligned=True, start=312000, end=360000),
                          dict(c="B", aligned=True, start=360000, end=456000)],
                   words=[dict(id="ab", range=[0, 2])])
        self.alignfile.write_bytes(encode(self.table))
        self.add("alignment", self.alignfile)
        self.assertTrue(self.cli("align")["wordHighlight"])
        self.show.write_text(self.show.read_text().replace("@cue:explain.start", "@word:explain.ab.start"))
        self.add("show", self.show)
        envelope = self.base / "envelope.json"
        levels = dict(voiceId=track["audioId"], stepSamples=480, rms=[500]*1150)
        envelope.write_bytes(encode(dict(levels, rms=[0])))
        self.add("envelope", envelope, error="invalid-envelope")
        envelope.write_bytes(encode(levels))
        self.add("envelope", envelope)
        self.accept_fixture()
        alignment = self.cli("show")["derived"]["alignment"]
        before = self.cli("plan")["formal"]["plan"]
        self.assertEqual(before["voiceEnvelope"]["rms"], levels["rms"])
        self.assertEqual(before["captions"][2]["runs"][1]["highlightFrame"], 225)
        wav(self.wav, 8)
        changed = self.add("audio", self.wav)
        self.assertEqual(changed["invalidatedAcceptances"], ["audio", "check", "final", "preview"])
        self.assertEqual(self.cli("show")["derived"]["alignment"], alignment)
        self.assertEqual(before, self.cli("plan")["formal"]["plan"])
        wav(self.wav, 8, 550000)
        self.add("audio", self.wav)
        self.cli("plan", error="voice-master-mismatch")
        wav(voice, 5)
        self.assertIn("alignment", self.add("voice", voice)["invalidated"])
        self.assertNotIn("envelope", self.cli("show")["inputs"])
        self.cli("plan", error="realign-required")
        self.cli("align", error="realign-required")

    def test_import_char_validation(self):
        self.ready()
        row = self.table["cues"][0]
        row["chars"] = [dict(char="x", aligned=False)]
        self.alignfile.write_bytes(encode(self.table))
        result = self.add("alignment", self.alignfile, error="compile-error")
        self.assertEqual(result["field"], "$.cues[0].chars[0].aligned")
