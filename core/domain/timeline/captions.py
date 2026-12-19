"""Break only between timed characters. All display windows stay exact until export."""
from dataclasses import dataclass
from fractions import Fraction
from itertools import groupby
from math import ceil

MINIMUM = Fraction(4, 5)
TAIL = Fraction(9, 20)
BREAKS = "，。、！？；：,.!?;:"


def width(text):
    return sum(30 if c == " " else 58 if ord(c) < 0x2000 else 100 for c in text)


@dataclass
class Unit:
    anchor: str
    start: Fraction
    end: Fraction
    text: str
    tail: str = ""


def units(cue, rate):
    result, pending = [], []
    for item in cue["chars"]:
        char = item.get("c", item.get("char"))
        pending.append(char)
        if item["aligned"]:
            result.append(Unit(cue["id"], Fraction(item["start"], rate), Fraction(item["end"], rate),
                               "".join(pending)))
            pending.clear()
    result[-1].tail = "".join(pending)
    return result


def screens(clock, group, limit):
    items = [unit for cue in group for unit in units(cue, clock.rate)]
    total = len(items)
    costs = [0]
    for item in items:
        costs.append(costs[-1] + width(item.text + item.tail))
    minimum_frames = ceil(MINIMUM * clock.fps)

    def window(i, j):
        last = items[j - 1]
        on = items[i].start
        bound = items[j].start if j < total else limit
        off = bound if j < total and items[j].anchor == last.anchor else min(bound, last.end + TAIL)
        off = min(bound, max(off, on + MINIMUM))
        first = ceil(on * clock.fps)
        past = min(ceil(bound * clock.fps), max(ceil(off * clock.fps), first + minimum_frames))
        if past > ceil(off * clock.fps):
            off = min(bound, past / clock.fps)
        return on, off, [first, past], off - on >= MINIMUM and past - first >= minimum_frames

    def rank(j):
        last = items[j - 1]
        following = items[j] if j < total else None
        gap = following.start - last.end if following else 0
        # Untimed punctuation travels with the next sound, including at a break.
        punct = (last.text[-1] in BREAKS or any(c in BREAKS for c in last.tail)
                 or following and any(c in BREAKS for c in following.text[:-1]))
        return j == total, bool(punct), gap, j

    def ends(i, greedy=False):
        for j in range(i + 1, total + 1):
            if costs[j] - costs[i] > 1600:
                break
            yield j
            if greedy and j < total and items[j].anchor != items[i].anchor:
                break

    def conflict(i, j):
        on, off, span, _ = window(i, j)
        text = "".join(x.text + x.tail for x in items[i:j])
        anchors = "/".join(dict.fromkeys(x.anchor for x in items[i:j]))
        clock.voice.fail(clock.cues[items[i].anchor][1] + ".chars",
                         f"CAPTION_TIMING_CONFLICT anchor={anchors} text={text!r} start={float(on):.6f}s "
                         f"end={float(off):.6f}s duration={float(off-on):.6f}s frames={span}, "
                         "need >=0.8s within 16 units before speaker or timeline boundary")

    # Prefer complete cues, then punctuation, pause length and the rightmost break.
    ranges = []
    i = 0
    while i < total:
        options = list(ends(i, greedy=True))
        if not options:
            conflict(i, i + 1)
        j = options[-1]
        if j < total and items[j].anchor == items[i].anchor:
            j = max(options, key=rank)
        ranges.append((i, j))
        i = j

    merged = []
    pending = ranges[::-1]
    while pending:
        i, j = pending.pop()
        if not window(i, j)[3]:
            if pending and costs[pending[-1][1]] - costs[i] <= 1600:
                pending[-1] = (i, pending[-1][1])
                continue
            if merged and costs[j] - costs[merged[-1][0]] <= 1600:
                pending.append((merged.pop()[0], j))
                continue
        merged.append((i, j))

    short = next(((i, j) for i, j in merged if not window(i, j)[3]), None)
    if short:
        # A locally attractive break may leave an impossible suffix.
        choices = {total: None}
        for i in reversed(range(total)):
            valid = (j for j in ends(i) if j in choices and window(i, j)[3])
            if (end := max(valid, key=rank, default=None)) is not None:
                choices[i] = end
        if 0 not in choices:
            conflict(*short)
        merged = []
        i = 0
        while i < total:
            merged.append((i, choices[i]))
            i = choices[i]

    for i, j in merged:
        on, off, span, _ = window(i, j)
        runs = []
        for unit in items[i:j]:
            frame = min(span[1] - 1, ceil(unit.start * clock.fps))
            runs.extend(dict(text=c, highlightFrame=frame) for c in unit.text)
            tail = ceil(unit.end * clock.fps)
            runs.extend(dict(text=c, highlightFrame=tail if tail < span[1] else frame) for c in unit.tail)
        anchors = list(dict.fromkeys(x.anchor for x in items[i:j]))
        cue = clock.cues[anchors[0]][0]
        yield on, off, dict(id=cue["id"], anchorIds=anchors, text=cue["text"], speakerId=cue["speaker"],
                            span=span, runs=runs)


def compile_captions(clock, selected, holds, speakers, overrides):
    captions, plates = [], []
    ordered = sorted((cue for cue, _ in clock.cues.values()), key=lambda cue: cue["start"])

    def identity(cue):
        if cue["id"] in selected:
            speaker = cue["speaker"]
            return speaker, overrides.get(cue["id"], speakers[speaker])

    turns = [list(group) for _, group in groupby(ordered, identity)]
    for index, turn in enumerate(turns):
        key = identity(turn[0])
        if key is None:
            continue
        speaker, side = key
        limit = (Fraction(turns[index + 1][0]["start"], clock.rate) if index + 1 < len(turns)
                 else clock.end / clock.fps)
        lines = []
        next_index = 0
        for detailed, part in groupby(turn, lambda cue: "chars" in cue):
            group = list(part)
            next_index += len(group)
            if detailed:
                bound = Fraction(turn[next_index]["start"], clock.rate) if next_index < len(turn) else limit
                lines.extend(screens(clock, group, bound))
            else:
                for cue in group:
                    lines.append((Fraction(cue["start"], clock.rate), Fraction(cue["end"], clock.rate),
                                  selected[cue["id"]]))
        for _, _, line in lines:
            if overrides:
                line["side"] = side
            captions.append(line)
        on = lines[0][0]
        off = lines[-1][1]
        if speaker in holds:
            off = next((end for _, end, _ in lines if end >= on + holds[speaker]), limit)
        gaps = [[left["span"][1], right["span"][0]]
                for (_, end, left), (start, _, right) in zip(lines, lines[1:])
                if start - end >= 1 and start < off]
        plates.append(dict(speakerId=speaker, side=side, on=ceil(on * clock.fps), off=ceil(off * clock.fps), gaps=gaps))
    return captions, plates
