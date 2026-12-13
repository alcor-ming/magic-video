"""Consume the Gate 2 YAML subset and expose every key and scalar for review."""
import json
import re

from contracts.generation.canonical import ContractError, require


FORBIDDEN = re.compile(r"[\x00-\x09\x0b-\x1f\x7f\u0085\u2028\u2029\ufeff]|^%", re.M)
SPACE = re.compile(" *")
TAIL = re.compile(r"(?: +(?:#.*)?)?")
ITEM = re.compile(r"-(?= |$)")
KEY = re.compile(r"[A-Za-z0-9_./-]+:")
HEADER = re.compile(r"[|>][+-]?(?: +#.*)?")
SINGLE = re.compile(r"'((?:[^'\n]|'')*)'")
DOUBLE = json.JSONDecoder(strict=True)
SURROGATE = re.compile(r"(?<!\\)(?:\\\\)*\\u[dD][89a-fA-F][0-9a-fA-F]{2}")
INDICATORS = """?!&*%@`|>'"{}[],#"""
FLOW_END = re.compile(r"[,\]}]")
FLOW_INVALID = re.compile(r"[\[{]| #|:(?: |$)")
COMMENT = re.compile(r" #")


def _check(condition):
    require(condition, "unsupported-yaml")


def _quoted(line, pos):
    if line[pos] == "'":
        match = SINGLE.match(line, pos)
        _check(match)
        return match[1].replace("''", "'"), match.end()
    try:
        value, end = DOUBLE.raw_decode(line, pos)
        _check(not SURROGATE.search(line, pos, end))
        value.encode("utf-8")
    except (json.JSONDecodeError, UnicodeEncodeError):
        raise ContractError("unsupported-yaml") from None
    return value, end


def _key(line, pos, *, flow=False):
    """Recognize a key without consuming a possible quoted root or sequence value."""
    if line.startswith(("'", '"'), pos):
        value, end = _quoted(line, pos)
        colon = SPACE.match(line, end).end()
        if not line.startswith(":", colon):
            return None
        end = colon + 1
        _check(flow or end == len(line) or line[end] == " ")
    elif match := KEY.match(line, pos):
        value, end = match[0][:-1], match.end()
        if end < len(line) and line[end] != " ":
            _check(line[end] != "#")
            return None  # e.g. a plain https://... scalar
        _check(not flow or end < len(line))
    else:
        return None
    return value, SPACE.match(line, end).end()


def _plain(value, *, flow=False):
    _check(value and value[0] not in INDICATORS)
    _check(value not in ("-", ":") and not value.startswith(("- ", ": ")))
    _check(not (FLOW_INVALID.search(value) if flow else re.search(r":(?: |$)", value)))
    return value


def fold_yaml(text):
    """Fold only breaks between ordinary lines, keeping empty and indented lines."""
    result = []
    previous = ""
    breaks = 0
    for line in text.split("\n"):
        if line:
            if previous and not previous.startswith(" ") and not line.startswith(" "):
                result.append("\n" * (breaks - 1) or " ")
            else:
                result.append("\n" * breaks)
            result.append(line)
            previous, breaks = line, 0
        breaks += 1
    return "".join(result)


class _Parser:
    def __init__(self, text):
        self.lines = text.split("\n")
        self.row = 0
        self.values = []

    def flow(self, line, pos, depth):
        _check(pos < len(line))
        if line[pos] in "'\"":
            value, end = _quoted(line, pos)
            self.values.append(value)
            return end
        if line[pos] not in "[{":
            limit = FLOW_END.search(line, pos)
            _check(limit)
            self.values.append(_plain(line[pos:limit.start()].rstrip(" "), flow=True))
            return limit.start()

        _check(depth < 32)
        close = "]" if line[pos] == "[" else "}"
        pos = SPACE.match(line, pos + 1).end()
        seen = set()
        while not line.startswith(close, pos):
            if close == "}":
                entry = _key(line, pos, flow=True)
                _check(entry and entry[0] not in seen)
                key, pos = entry
                seen.add(key)
                self.values.append(key)
            pos = self.flow(line, pos, depth + 1)
            pos = SPACE.match(line, pos).end()
            if line.startswith(close, pos):
                break
            _check(line.startswith(",", pos))
            pos = SPACE.match(line, pos + 1).end()
        return pos + 1

    def inline(self, line, pos):
        if line[pos] in """[{"'""":
            end = self.flow(line, pos, 0)
            _check(TAIL.fullmatch(line, end))
        else:
            comment = COMMENT.search(line, pos)
            end = comment.start() if comment else len(line)
            self.values.append(_plain(line[pos:end].rstrip(" ")))

    def body(self, parent, style):
        start = self.row
        width = None
        while self.row < len(self.lines):
            line = self.lines[self.row]
            indent = SPACE.match(line).end()
            if indent < len(line):
                if indent <= parent:
                    break
                if width is None:
                    width = indent
                    _check(all(len(blank) <= width for blank in self.lines[start:self.row]))
                _check(indent >= width)
            self.row += 1
        text = "" if width is None else "\n".join(
            line[width:] for line in self.lines[start:self.row]
        ).rstrip("\n")
        self.values.append(text)
        if style == ">" and (folded := fold_yaml(text)) != text:
            self.values.append(folded)

    def peek(self):
        """Leave document markers for the root, and block body lines for body()."""
        while self.row < len(self.lines):
            line = self.lines[self.row]
            if line.startswith(("---", "...")):
                _check(TAIL.fullmatch(line, 3))
                break
            indent = SPACE.match(line).end()
            if indent < len(line) and line[indent] != "#":
                return line, indent
            self.row += 1
        return "", -1

    def block(self, level, sequence, *, allow_mapping_sibling=False):
        # A compact child starts on the same physical line at a later column.
        line = self.lines[self.row]
        seen = set()
        while True:
            if sequence:
                _check(ITEM.match(line, level))
                pos = SPACE.match(line, level + 1).end()
            else:
                entry = _key(line, level)
                _check(entry and entry[0] not in seen)
                key, pos = entry
                seen.add(key)
                self.values.append(key)

            if pos == len(line) or line[pos] == "#":
                self.row += 1
                child, indent = self.peek()
                if indent > level:
                    self.block(indent, bool(ITEM.match(child, indent)))
                elif not sequence and indent == level and ITEM.match(child, indent):
                    self.block(level, True, allow_mapping_sibling=True)
            elif sequence and ITEM.match(line, pos):
                self.block(pos, True)
            elif sequence and _key(line, pos):
                self.block(pos, False)
            else:
                self.row += 1
                if line[pos] in "|>":
                    _check(HEADER.fullmatch(line, pos))
                    self.body(level, line[pos])
                else:
                    self.inline(line, pos)

            line, indent = self.peek()
            _check(indent <= level)
            if indent < level:
                return
            is_item = bool(ITEM.match(line, level))
            if allow_mapping_sibling and not is_item:
                return
            _check(sequence == is_item)

    def documents(self):
        while self.row < len(self.lines):
            line, indent = self.peek()
            if indent < 0:
                self.row += 1
                continue
            _check(indent == 0)
            if ITEM.match(line):
                self.block(0, True)
            elif _key(line, 0):
                self.block(0, False)
            else:
                self.inline(line, 0)
                self.row += 1
            _check(self.peek()[1] < 0)
        return self.values


def yaml_scalars(text):
    text = text.replace("\r\n", "\n")
    _check(not FORBIDDEN.search(text))
    try:
        return iter(_Parser(text).documents())
    except RecursionError:
        raise ContractError("unsupported-yaml") from None
