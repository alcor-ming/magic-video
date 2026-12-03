"""Frozen narration cues for explainer projects."""

from difflib import SequenceMatcher
import hashlib
from html.parser import HTMLParser
import json
import math
from pathlib import Path
import re

from component_harness import _atomic_json, verify_installation, _lock_components
from storage import scoped_path


class ExplainerError(ValueError):
    pass


def read_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as exc:
        raise ExplainerError(f"Cannot read {path.name}: {exc}") from exc


def number(value, label, *, minimum=0, maximum=None):
    if (type(value) not in (int, float) or not math.isfinite(value) or value < minimum
            or maximum is not None and value > maximum):
        raise ExplainerError(f"Invalid {label}")
    return value


def build_cues(text, alignment_bytes):
    if not isinstance(text, str) or not text.strip():
        raise ExplainerError("Narration must not be empty")
    try:
        source = json.loads(alignment_bytes)
    except (ValueError, UnicodeError) as exc:
        raise ExplainerError("Alignment must be JSON characters[]") from exc
    records = source.get("characters") if isinstance(source, dict) else None
    if not isinstance(records, list) or not records:
        raise ExplainerError("Alignment needs characters[]")
    previous, normalized = 0, []
    for record in records:
        char = record.get("text", record.get("char")) if isinstance(record, dict) else None
        if not isinstance(char, str) or len(char) != 1:
            raise ExplainerError("Alignment entries require one text/char character")
        aligned = record.get("aligned", record.get("start") is not None and record.get("end") is not None)
        if type(aligned) is not bool:
            raise ExplainerError("Alignment aligned must be boolean")
        start = end = None
        if aligned:
            start = number(record.get("start"), "character start", minimum=previous)
            end = number(record.get("end"), "character end", minimum=start)
            previous = start
        normalized.append({"char": char, "start": start, "end": end, "aligned": aligned})
    records = normalized
    transcript = "".join(item["char"] for item in records)
    characters = [{"char": char, "start": None, "end": None, "aligned": False} for char in text]
    mismatches = []
    # ponytail: quadratic matching; split by approved anchors if long-form narration becomes slow.
    for kind, a, b, c, d in SequenceMatcher(None, text, transcript, autojunk=False).get_opcodes():
        if kind == "equal":
            for index, record in zip(range(a, b), records[c:d]):
                characters[index].update(start=record["start"], end=record["end"], aligned=record["aligned"])
        else:
            mismatches.append({"kind": kind, "script_range": [a, b], "alignment_range": [c, d],
                               "script": text[a:b], "alignment": transcript[c:d]})
    intervals = []
    for char in characters:
        if not char["aligned"] or char["char"].isspace() or char["end"] == char["start"]:
            continue
        if intervals and char["start"] - intervals[-1][1] < 0.35:
            intervals[-1][1] = max(intervals[-1][1], char["end"])
        else:
            intervals.append([char["start"], char["end"]])
    return {"schema_version": 1, "text": text, "characters": characters,
            "sources": {"script_sha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
                        "alignment_sha256": hashlib.sha256(alignment_bytes).hexdigest()},
            "mismatches": mismatches, "speech_intervals": intervals}


CUE_QUERY_KEYS = {"token", "nth", "within", "edge", "anchor"}


def _section_list(sections):
    """Accept section_map.json ({sections, characters}) or its bare sections list."""
    if isinstance(sections, dict):
        sections = sections.get("sections")
    if not isinstance(sections, list) or any(not isinstance(item, dict) for item in sections):
        raise ExplainerError("invalid_section_map")
    return sections


def _anchor_slice(chars, anchor, sections):
    """Character range [start, end) of one Script Anchor in the cue characters."""
    if sections is None:
        raise ExplainerError("anchor_requires_section_map")
    found = [item for item in _section_list(sections) if item.get("anchor") == anchor]
    if not found:
        raise ExplainerError("anchor_not_found")
    if len(found) > 1:
        raise ExplainerError("anchor_ambiguous")
    section = found[0]
    if "char_start" in section or "char_end" in section:
        start, end = section.get("char_start"), section.get("char_end")
        if (type(start) is not int or type(end) is not int or not 0 <= start < end <= len(chars)):
            raise ExplainerError("invalid_section_map")
        return start, end
    # Older section maps only carry measured times: slice by the aligned characters inside them.
    low, high = section.get("start"), section.get("end")
    if type(low) not in (int, float) or type(high) not in (int, float):
        raise ExplainerError("anchor_unaligned")
    inside = [index for index, char in enumerate(chars)
              if char["aligned"] and char["start"] >= low and char["end"] <= high]
    if not inside:
        raise ExplainerError("anchor_unaligned")
    return inside[0], inside[-1] + 1


def find_cue(cues, query, sections=None):
    query = {"token": query} if isinstance(query, str) else query
    if isinstance(query, dict) and ({'bar', 'beat'} & query.keys()):
        if set(query) != {'bar', 'beat'}:
            raise ExplainerError('invalid_beat_query')
        if 'beat_grid' not in cues:
            raise ExplainerError('missing_beat_grid')
        from beat_grid import find_beat
        try:
            return find_beat(cues['beat_grid'], query['bar'], query['beat'])
        except ValueError as exc:
            raise ExplainerError(str(exc)) from exc
    if not isinstance(query, dict) or set(query) - CUE_QUERY_KEYS:
        raise ExplainerError("Invalid cue query")
    anchor, token = query.get("anchor"), query.get("token")
    if anchor is not None and (not isinstance(anchor, str) or not anchor):
        raise ExplainerError("Invalid cue anchor")
    if (token is not None or anchor is None) and (not isinstance(token, str) or not token):
        raise ExplainerError("Invalid cue query")
    edge = query.get("edge", "start")
    if edge not in ("start", "end"):
        raise ExplainerError("Invalid cue edge")
    nth = query.get("nth")
    if nth is not None and (token is None or type(nth) is not int or nth < 1):
        raise ExplainerError("Invalid cue nth")
    window = query.get("within")
    if window is not None:
        if not isinstance(window, list) or len(window) != 2:
            raise ExplainerError("Invalid cue window")
        number(window[0], "cue window start")
        number(window[1], "cue window end", minimum=window[0])
    text, chars = cues["text"], cues["characters"]
    low, high = _anchor_slice(chars, anchor, sections) if anchor is not None else (0, len(chars))
    if token is None:
        timed = [char for char in chars[low:high] if char["aligned"]]
        if not timed:
            raise ExplainerError("anchor_unaligned")
        at = timed[0]["start"] if edge == "start" else timed[-1]["end"]
        if window is not None and not window[0] <= at <= window[1]:
            raise ExplainerError("cue_not_found")
        return at
    matches = []
    offset = text.find(token, low)
    while 0 <= offset and offset + len(token) <= high:
        span = chars[offset:offset + len(token)]
        aligned = all(char["aligned"] for char in span)
        known = [char for char in span if char["aligned"]]
        # A window only admits matches it can place: at least one timed character, all inside it.
        if window is None or known and all(window[0] <= char["start"] and char["end"] <= window[1] for char in known):
            matches.append((span, aligned))
        offset = text.find(token, offset + 1)
    if not matches or nth is not None and nth > len(matches):
        raise ExplainerError("cue_not_found")
    if nth is None and len(matches) > 1:
        raise ExplainerError("cue_ambiguous")
    span, aligned = matches[(nth or 1) - 1]
    if not aligned:
        raise ExplainerError("cue_unaligned")
    return span[0]["start"] if edge == "start" else span[-1]["end"]


def load_section_map(project):
    """The frozen Script Anchor sections of a project, or None when it has none."""
    path = Path(project) / "runtime/section_map.json"
    if not path.is_file():
        return None
    return _section_list(read_json(path))


def validate_cues(data):
    if (not isinstance(data, dict) or data.get("schema_version") != 1
            or not isinstance(data.get("text"), str) or not isinstance(data.get("characters"), list)):
        raise ExplainerError("invalid_cues")
    if 'beat_grid' in data:
        from beat_grid import validate_beat_grid
        try:
            validate_beat_grid(data['beat_grid'])
        except ValueError as exc:
            raise ExplainerError(str(exc)) from exc
    previous = 0
    for char in data["characters"]:
        if (not isinstance(char, dict) or not isinstance(char.get("char"), str) or len(char["char"]) != 1
                or type(char.get("aligned")) is not bool):
            raise ExplainerError("invalid_cues")
        if char["aligned"]:
            previous = number(char.get("start"), "cue start", minimum=previous)
            number(char.get("end"), "cue end", minimum=previous)
        elif char.get("start") is not None or char.get("end") is not None:
            raise ExplainerError("Unaligned cues must not have interpolated times")
    if "".join(char["char"] for char in data["characters"]) != data["text"]:
        raise ExplainerError("Cue text differs from characters")
    if not isinstance(data.get("speech_intervals"), list):
        raise ExplainerError("Invalid speech intervals")
    previous = 0
    for interval in data["speech_intervals"]:
        if not isinstance(interval, list) or len(interval) != 2:
            raise ExplainerError("Invalid speech interval")
        start = number(interval[0], "speech start", minimum=previous)
        previous = number(interval[1], "speech end", minimum=start)
    return data


def declare_files(project, names):
    path = scoped_path(project, "project-config.json")
    config = read_json(path) if path.exists() else {}
    entries = config.get("snapshot_dependencies", []) if isinstance(config, dict) else None
    if not isinstance(entries, list) or not all(isinstance(item, str) for item in entries):
        raise ExplainerError("Invalid snapshot_dependencies")
    for name in names:
        if not scoped_path(project, name).is_file():
            raise ExplainerError(f"Missing frozen dependency: {name}")
    config["snapshot_dependencies"] = sorted(set(entries) | set(names))
    _atomic_json(path, config)


def installed_assets(project, *, check_mounts=True):
    """Trust only verified local packages, never resolve mutable AssetStore state."""
    path = scoped_path(project, "COMPONENT_LOCK.json")
    if not path.is_file():
        return {}
    verify_installation(project, check_mounts=check_mounts)
    result = {}
    for record in _lock_components(read_json(path)):
        vendor = record["vendor_path"]
        metadata_path = scoped_path(project, f"{vendor}/asset.json")
        if metadata_path.is_file():
            result[record["component_ref"]] = {"vendor_path": vendor, "metadata": read_json(metadata_path)}
    return result


class BodyEnd(HTMLParser):
    def __init__(self, text):
        super().__init__()
        self.offsets = [0]
        for line in text.splitlines(keepends=True):
            self.offsets.append(self.offsets[-1] + len(line))
        self.end = None
        self.feed(text)

    def handle_endtag(self, tag):
        if tag == "body":
            line, col = self.getpos()
            self.end = self.offsets[line - 1] + col
