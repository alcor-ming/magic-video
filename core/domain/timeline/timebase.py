from fractions import Fraction
from math import ceil, floor
import re
import unicodedata


LIMIT = 2**53 - 1
ID = r"[A-Za-z][A-Za-z0-9_-]{0,63}"
REFERENCE = re.compile(
    rf"(?:@cue:({ID})|@word:({ID})\.({ID}))\.(start|end)(?: *([+-]) *(?:([0-9]+)f|([0-9]+(?:\.[0-9]+)?)s))?")


def playback_frame(seconds, fps):
    if isinstance(seconds, float) or isinstance(fps, float):
        raise ValueError("use exact time and fps")
    return floor(Fraction(seconds) * Fraction(fps))


def fields(source, path, data, required, optional=""):
    if not isinstance(data, dict):
        source.fail(path, "expected mapping")
    for key in data:
        if key not in required.split() + optional.split():
            source.fail(f"{path}.{key}", "unknown field")
    for key in required.split():
        if key not in data:
            source.fail(f"{path}.{key}", "missing field")


def integer(source, path, value, minimum=0):
    if type(value) is not int or not minimum <= value <= LIMIT:
        source.fail(path, f"expected safe integer >= {minimum}")
    return value


def identifier(source, path, value):
    if not isinstance(value, str) or not re.fullmatch(ID, value):
        source.fail(path, "invalid handle")
    return value


def rows(source, path, items, required, optional=""):
    if not isinstance(items, list):
        source.fail(path, "expected list")
    for index, item in enumerate(items):
        here = f"{path}[{index}]"
        fields(source, here, item, required, optional)
        yield here, item


def alignment_detail(source, path, cue, lines):
    if "chars" not in cue:
        if "words" in cue:
            source.fail(path + ".words", "word alignment requires chars")
        return {}
    cursor = cue["start"]
    chars = cue["chars"]
    text = []
    for at, item in rows(source, path + ".chars", chars, "aligned", "c char start end"):
        if ("c" in item) == ("char" in item):
            source.fail(at + ".c", "expected exactly one of c or char")
        key = "c" if "c" in item else "char"
        c = item[key]
        if not isinstance(c, str) or len(c) != 1 or unicodedata.category(c) == "Cs":
            source.fail(at + "." + key, "expected one Unicode character")
        text.append(c)
        if type(item["aligned"]) is not bool:
            source.fail(at + ".aligned", "expected boolean")
        if not item["aligned"]:
            if not (c.isspace() or unicodedata.category(c).startswith("P")):
                source.fail(at + ".aligned", "only punctuation or whitespace may be unaligned")
            if "start" in item or "end" in item:
                source.fail(at, "unaligned character must have no times")
            continue
        start = integer(source, at + ".start", item.get("start"))
        if not cursor <= start < cue["end"]:
            source.fail(at + ".start", "non-monotonic or outside cue")
        cursor = integer(source, at + ".end", item.get("end"), start + 1)
        if cursor > cue["end"]:
            source.fail(at + ".end", "outside cue")
    if cursor == cue["start"]:
        source.fail(path + ".chars", "no aligned characters")
    if cue.get("text") in lines and "".join(text) != lines[cue["text"]]:
        source.fail(path + ".chars", "alignment text mismatch")
    words = {}
    previous = 0
    for at, word in rows(source, path + ".words", cue.get("words", []), "id range"):
        key = identifier(source, at + ".id", word["id"])
        if key in words:
            source.fail(at + ".id", "duplicate word ID")
        pair = word["range"]
        if not (isinstance(pair, list) and len(pair) == 2 and all(type(x) is int for x in pair)
                and previous <= pair[0] < pair[1] <= len(chars)):
            source.fail(at + ".range", "invalid or overlapping word range")
        previous = pair[1]
        timed = [x for x in chars[pair[0]:pair[1]] if x["aligned"]]
        words[key] = dict(start=timed[0]["start"], end=timed[-1]["end"]) if timed else None
    return words


def parse_timeref(ref, cues, words, rate, fps, cache=None):
    if not isinstance(ref, str) or len(ref) > 224:
        raise ValueError("expected integer frame or quoted TimeRef")
    match = REFERENCE.fullmatch(ref)
    if not match:
        raise ValueError("word alignment requires @word:cue.word.start or end" if ref.startswith("@word:")
                         else "invalid TimeRef")
    cue, group, word, side, op, frames, seconds = match.groups()
    name = cue or group
    if name not in cues:
        raise ValueError(f"unknown cue {name}")
    timing = cues[name][0]
    if word:
        if not words.get(name):
            raise ValueError(f"word alignment required for {name}")
        if word not in words[name]:
            raise ValueError(f"unknown word {name}.{word}")
        timing = words[name][word]
        if not timing:
            raise ValueError(f"word {name}.{word} has no aligned time")
        name += "." + word
    sign = -1 if op == "-" else 1
    sample = timing[side]
    if not rate:
        raise ValueError("alignment sampleRate required for TimeRef")
    value = (Fraction(sample, rate) + sign * Fraction(seconds or 0)) * fps + sign * int(frames or 0)
    if cache is None:
        number = ceil(value)
    else:
        if value not in cache:
            cache[value] = ceil(value)
        number = cache[value]
    return value, number, f"{name}.{side}"


def index_alignment(table):
    from .source import Source
    source = Source(table, "alignment.json")
    cues, words = {}, {}
    lines = table.get("lines", {})
    for i, cue in enumerate(table.get("cues", ())):
        name = cue.get("id")
        if not isinstance(name, str):
            continue
        path = f"$.cues[{i}]"
        words[name] = alignment_detail(source, path, cue, lines) if "chars" in cue else {}
        cues[name] = (cue, path)
    return cues, words


def resolve_span(pair, path, *, frames, cues, words, rate, fps, valid, cache=None, report=None):
    valid(isinstance(pair, list) and len(pair) == 2, path)
    end_limit = Fraction(frames)
    result = []
    for i, ref in enumerate(pair):
        right = bool(i)
        epath = f"{path}[{i}]"
        if type(ref) is int:
            valid(0 <= ref <= (frames if right else frames - 1), epath)
            number = ref
        else:
            try:
                value, number, dep = parse_timeref(ref, cues, words, rate, fps, cache)
            except ValueError:
                valid(False, epath)
            valid(0 <= value <= end_limit and (right or number < frames) and 0 <= number <= LIMIT, epath)
            if report is not None:
                report["positions"][epath] = number
                report["dependencies"].setdefault(dep, []).append(epath)
        result.append(number)
    valid(result[0] < result[1], path + "[1]")
    return result


class Clock:
    def __init__(self, show, voice, audio_id):
        self.show, self.voice = show, voice
        canvas, audio = show.data["canvas"], voice.data
        fields(show, "$.canvas", canvas, "width height fps", "frames end")
        fields(voice, "$", audio, "audioId sampleRate samples cues", "lines")
        if not isinstance(audio.get("lines", {}), dict):
            voice.fail("$.lines", "expected text mapping")
        self.words = {}
        if identifier(voice, "$.audioId", audio["audioId"]) != audio_id:
            voice.fail("$.audioId", "audio changed, re-align before compiling")
        self.rate = integer(voice, "$.sampleRate", audio["sampleRate"], 1)
        samples = integer(voice, "$.samples", audio["samples"], 1)
        self.cues, self.dependencies, self.cache, self.positions = {}, {}, {}, {}
        for path, cue in rows(voice, "$.cues", audio["cues"], "id start end speaker text", "chars words"):
            name = identifier(voice, path + ".id", cue["id"])
            if name in self.cues:
                voice.fail(path + ".id", "duplicate cue")
            for key in ("speaker", "text"):
                identifier(voice, path + "." + key, cue[key])
            start = integer(voice, path + ".start", cue["start"])
            if start >= samples:
                voice.fail(path + ".start", "outside master")
            if integer(voice, path + ".end", cue["end"], start + 1) > samples:
                voice.fail(path + ".end", "outside master")
            self.words[name] = alignment_detail(voice, path, cue, audio.get("lines", {}))
            self.cues[name] = (cue, path)
        if any("chars" in cue for cue, _ in self.cues.values()):
            previous = 0
            for cue, path in self.cues.values():
                if cue["start"] < previous:
                    voice.fail(path + ".start", "non-monotonic or simultaneous captions unsupported")
                previous = cue["end"]
        fps = canvas["fps"]
        if not (type(fps) is int or isinstance(fps, str) and re.fullmatch(r"[1-9][0-9]{0,15}/[1-9][0-9]{0,15}", fps)):
            show.fail("$.canvas.fps", "expected integer or p/q")
        self.fps = Fraction(fps)
        for number in (self.fps.numerator, self.fps.denominator):
            integer(show, "$.canvas.fps", number, 1)
        master = Fraction(samples, self.rate) * self.fps
        if "frames" in canvas:
            if "end" in canvas:
                show.fail("$.canvas.end", "frames and end are exclusive")
            self.end = Fraction(integer(show, "$.canvas.frames", canvas["frames"], 1))
        elif "end" in canvas:
            if not isinstance(canvas["end"], str):
                show.fail("$.canvas.end", "expected cue reference")
            self.end = self.resolve(canvas["end"], "$.canvas.end")[0]
        else:
            self.end = master
        if self.end < master:
            show.fail("$.canvas." + ("frames" if "frames" in canvas else "end"), "truncates master audio")
        self.frames = integer(show, "$.canvas", ceil(self.end), 1)

    def resolve(self, ref, path):
        if type(ref) is int:
            integer(self.show, path, ref)
            return Fraction(ref), ref
        try:
            value, number, dep = parse_timeref(ref, self.cues, self.words, self.rate, self.fps, self.cache)
        except ValueError as error:
            self.show.fail(path, str(error))
        self.dependencies.setdefault(dep, []).append(path)
        return value, number

    def frame(self, ref, path, *, right=False, local=False):
        value, number = self.resolve(ref, path)
        limit = self.frames if type(ref) is int else self.end
        if value < 0 or not local and (value > limit or not right and number >= self.frames):
            self.show.fail(path, "outside timeline")
        self.positions[path] = number
        return integer(self.show, path, number)

    def span(self, pair, path):
        if not isinstance(pair, list) or len(pair) != 2:
            self.show.fail(path, "expected [start, end)")
        start = self.frame(pair[0], path + "[0]")
        end = self.frame(pair[1], path + "[1]", right=True)
        if start >= end:
            self.show.fail(path + "[1]", "empty or reversed span, merge adjacent cues")
        return [start, end]
