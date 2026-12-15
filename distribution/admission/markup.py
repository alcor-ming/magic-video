"""Syntactic boundaries for markup, quoted URLs and inline content."""

import re

from contracts.generation.canonical import require


HTML = ("html", "htm")
LIST_ATTRIBUTES = {"a": "ping", "area": "ping", "img": "srcset", "source": "srcset", "link": "imagesrcset"}
UNQUOTED_CONTINUATION = re.compile(r"""(?:[\t\r\n]+(?![\w:.-]+\s*=)[^\s"'<>`]+)+""")
TAG_START = re.compile(r"<([a-zA-Z][^\t\r\n\f />]*)")
SEPARATORS = re.compile(r"[\t\r\n\f /]*")
ATTRIBUTE = re.compile(
    r"""([^\t\r\n\f />][^\t\r\n\f />=]*)(?:[\t\r\n\f ]*=[\t\r\n\f ]*"""
    r"""(?:"(?P<double>[^"]*)(?:"|\Z)|'(?P<single>[^']*)(?:'|\Z)|(?P<bare>[^\t\r\n\f >]*)))?"""
)


def tag_attributes(text, cursor, visited=None):
    # The first '=' can start a name. Only one subsequent '=' introduces a value.
    attrs = []
    while True:
        cursor = SEPARATORS.match(text, cursor).end()
        if cursor == len(text):
            return None, attrs
        if text[cursor] == ">":
            return cursor + 1, attrs
        if visited is not None:
            # Overlapping recovery paths share the same suffix at an attribute boundary.
            if cursor in visited:
                return None, attrs
            visited.add(cursor)
        attr = ATTRIBUTE.match(text, cursor)
        if visited is None and "<" in attr[1]:
            return None, attrs
        if attr.lastgroup:
            attrs.append((attr[1].lower(), *attr.span(attr.lastgroup), attr.lastgroup != "bare"))
        cursor = attr.end()


def html_attributes(source, allow_svg=True):
    # Include hidden start tags even inside comments, raw text and quoted values.
    visited = set()
    for match in TAG_START.finditer(source):
        require(allow_svg or match[1].rsplit(":", 1)[-1].lower() != "svg", "magic-mismatch")
        _, attrs = tag_attributes(source, match.end(), visited)
        yield from attrs


def scan_attributes(source, urls, depth, allow_svg, *, language=""):
    # Attribute values can in turn contain markup or nested data documents.
    from .static import CSS_MODES, MODES, scan_normalized, scan_text

    lists = list_quote_offsets(source, language)
    for name, left, right, quoted in html_attributes(source, allow_svg):
        if left == right:
            continue
        values = [(name, source[left:right])]
        if not quoted and (tail := UNQUOTED_CONTINUATION.match(source, right)):
            values.append(("", source[left:tail.end()]))
        for key, value in values:
            modes = CSS_MODES if key == "style" else MODES
            views = scan_normalized(value, urls, depth, allow_svg, attribute=True,
                                    list_attribute=quoted and left - 1 in lists, modes=modes)
            if depth < 3:
                for view in views:
                    if "<" in view:
                        scan_text(view, urls, depth + 1, allow_svg=allow_svg)


MARKUP = re.compile(r"<!--|<!|<\?|</?([a-zA-Z][^\t\r\n\f />]*)|</")
COMMENT_END = re.compile(r"--!?>")
RAW_END = {tag: re.compile(fr"</{tag}(?=[\t\r\n\f />])", re.I | re.ASCII) for tag in
           ("style", "title", "textarea", "xmp", "iframe", "noembed", "noframes", "noscript")}
SCRIPT_TOKEN = re.compile(r"<!--|-->|</?script(?=[\t\r\n\f />])", re.I | re.ASCII)
AMBIGUOUS = re.compile(r"<!--|<!\[cdata\[|<(?:math|plaintext|script|" + "|".join(RAW_END) +
                       r")(?=[\t\r\n\f />])", re.I | re.ASCII)


def script_end(text, cursor):
    state = "data"
    while token := SCRIPT_TOKEN.search(text, cursor):
        cursor = token.end()
        if token[0] == "<!--":
            if state == "data":
                state = "escaped"
            cursor -= 2  # The dashes can also begin '-->' in '<!-->' or '<!--->'.
        elif token[0] == "-->":
            state = "data"
        elif token[0].startswith("</"):
            if state != "double":
                return token
            state = "escaped"
        elif state == "escaped":
            state = "double"


def top_level_tags(text, *, strict=False):
    cursor = 0
    while match := MARKUP.search(text, cursor):
        cursor = match.end()
        if match[0] == "<!--":
            if text.startswith(">", cursor):
                cursor += 1
            elif text.startswith("->", cursor):
                cursor += 2
            else:
                close = COMMENT_END.search(text, cursor)
                if not close or (strict and AMBIGUOUS.search(text, cursor, close.end())):
                    return
                cursor = close.end()
            continue
        if not match[1]:
            if match[0] == "</" or text[cursor:cursor + 7].lower() == "[cdata[":
                return
            end = text.find(">", cursor)
            if end < 0 or (strict and AMBIGUOUS.search(text, cursor, end)):
                return
            cursor = end + 1
            continue
        tag = match[1].lower()
        end, attrs = tag_attributes(text, cursor)
        if end is None or "<" in tag or tag in ("math", "plaintext"):
            return
        if strict and AMBIGUOUS.search(text, cursor, end):
            return
        cursor = end
        if match[0].startswith("</"):
            continue
        if tag == "script" or tag in RAW_END:
            close = script_end(text, cursor) if tag == "script" else RAW_END[tag].search(text, cursor)
            if not close:
                return
            end, _ = tag_attributes(text, close.end())
            if end is None or (strict and AMBIGUOUS.search(text, cursor, end)):
                return
            yield tag, attrs, (cursor, close.start())
            cursor = end
        else:
            yield tag, attrs, None


def list_quote_offsets(text, language):
    if language not in HTML or "<" not in text or not re.search(r"(?:ping|srcset)\s*=", text, re.I):
        return {}
    return {left - 1: right for tag, attrs, _ in top_level_tags(text)
            for name, left, right, quoted in attrs if quoted and name == LIST_ATTRIBUTES.get(tag)}


def style_ranges(text, *, strict=False):
    for tag, attrs, content in top_level_tags(text, strict=strict):
        if tag == "style":
            yield content
        elif content is None:
            for name, left, right, quoted in attrs:
                if name == "style" and quoted:
                    yield left, right


def non_style_text(text):
    # Ambiguity inside a skipped region revokes all later JS exemptions.
    pieces = []
    keep = 0
    for start, end in style_ranges(text, strict=True):
        pieces.append(text[keep:start])
        keep = end
    return "".join(pieces) + text[keep:]


RAW_DELIMITER = re.compile(r"""\\.|[()"'`]""", re.I | re.S)
DATA_START = re.compile(r"[ \t\r\n]*(?=[d\\&%\uff44])", re.I)


def raw_inline_values(text):
    # Pair delimiters before lexical escapes can introduce quotes or parentheses.
    # Each quote can open a value even after a stray quote of the same kind.
    quotes = {}
    wrappers = {}
    balance = 0
    for token in RAW_DELIMITER.finditer(text):
        delimiter = token[0]
        if delimiter.startswith("\\"):
            continue
        if delimiter == "(":
            balance += 1
            if start := DATA_START.match(text, token.end()):
                wrappers[balance] = start.end()
        elif delimiter == ")":
            if balance in wrappers:
                yield text[wrappers.pop(balance):token.start()]
            balance = max(0, balance - 1)
        else:
            if delimiter in quotes:
                yield text[quotes.pop(delimiter):token.start()]
            if start := DATA_START.match(text, token.end()):
                quotes[delimiter] = start.end()


SCHEME = re.compile("|".join(r"[\t\r\n]*".join(name + ":") for name in
                             ("http", "https", "ws", "wss", "ftp", "file")), re.I)
LITERAL = re.compile(r""""[^"\r\n]*"|'[^'\r\n]*'|(?<!`)`(?!`)[^`]*`(?!`)|url\([^()]*\)""", re.I)
URL_START = r"(?=/[\t\r\n]*/|" + SCHEME.pattern + ")"
QUOTE = r"(\"{3}|'{3}|[\"'])"
DELIMITED_URL = re.compile(
    "(?:" + QUOTE + r"[ \t]*|((?<!`)`(?!`)|url\()[ \t\r\n]*)" + URL_START, re.I
)
MULTILINE_URL = re.compile(QUOTE + r"[ \t]*[\r\n][ \t\r\n]*" + URL_START, re.I)


def delimited_urls(view, list_quotes):
    for match in DELIMITED_URL.finditer(view):
        if match.start() in list_quotes:
            continue
        start = match.end()
        delimiter = match[1] or match[2]
        if delimiter.endswith("("):
            end = start
            balance = 1
            while end < len(view):
                if view[end] == "(":
                    balance += 1
                elif view[end] == ")":
                    balance -= 1
                    if not balance:
                        break
                end += 1
        else:
            end = view.find(delimiter, start)
            if end == -1:
                end = len(view)
        yield view[start:end]
    for match in MULTILINE_URL.finditer(view):
        end = view.find(match[1], match.end())
        if end == -1 or match.start() in list_quotes:
            continue
        yield view[match.end():end]
