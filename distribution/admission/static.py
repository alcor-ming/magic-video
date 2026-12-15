import base64
import html
import ipaddress
import re
import unicodedata
from urllib.parse import unquote

from contracts.generation.canonical import ContractError, require, strict_json
from .markup import (
    HTML, LITERAL, SCHEME, delimited_urls, list_quote_offsets, non_style_text, raw_inline_values, scan_attributes,
)
from .yaml_scan import yaml_scalars


TEXT = frozenset("js mjs cjs ts tsx jsx py sh css html htm json map yaml yml md txt toml xml svg log csv atlas".split())
PRIVATE = re.compile(
    r"asset:/*(?:overlay|work)(?:/|\b)|(?:^|/)users/|/volumes/|\b[a-z]:/|"
    r"(?:^|/)home/|magic-video/+works(?:/|\b)|(?:^|/|\b)works/+[0-9]+|"
    r"\.agents/+skills|\.claude/+skills|\.codex/+skills|skills-lock\.json|third-party-skill|"
    r"(?:private|overlay|work)[_-]sentinel|sentinel[_-]private|"
    r"\b(?:readdir(?:sync)?|scandir|listdir|iterdir|glob(?:sync)?|rglob|os\.walk|import\.meta\.glob)\s*\("
)
BASIC_ESCAPE = re.compile(r"\\(?:u\{(?P<braced>[0-9a-fA-F]+)\}|u(?P<unicode>[0-9a-fA-F]{4})|x(?P<hex>[0-9a-fA-F]{2}))")
LONG_ESCAPE = r"\\U(?P<unicode8>[0-9a-fA-F]{8})"
ESCAPE = re.compile("|".join((BASIC_ESCAPE.pattern, LONG_ESCAPE, r"\\N\{(?P<named>[A-Za-z0-9 -]+)\}")))
OCTAL = r"\\(?P<octal>[0-3][0-7]{0,2}|[4-7][0-7]?)"
CSS_ESCAPE = r"\\(?P<css>[0-9a-fA-F]{1,6})(?:\r\n|[ \t\r\n\f])?"
CONTINUATION = r"\\(?:\r\n?|[\n\u2028\u2029])"
IDENTITY = r"\\(?P<identity>[^\r\n\u2028\u2029])"
COMMON_TOKENS = "|".join((BASIC_ESCAPE.pattern, OCTAL, r"\\[trn]", IDENTITY))
TOKENS = {
    "js": re.compile(CONTINUATION + "|" + COMMON_TOKENS),
    "py": re.compile("|".join((CONTINUATION, ESCAPE.pattern, OCTAL, r"\\[trn]", IDENTITY))),
    "sh": re.compile("|".join((CONTINUATION, LONG_ESCAPE, COMMON_TOKENS))),
    "config": re.compile("|".join((r"\\[ \t]*(?:\r\n?|\n)[ \t\r\n]*", LONG_ESCAPE, COMMON_TOKENS))),
    "css": re.compile("|".join((r"\\(?:\r\n?|\n)", CSS_ESCAPE, r"\\(?P<identity>[^\r\n])"))),
}
UNC = re.compile(r"(?<![\w.-])\\\\")
MODES = ("css", "js", "path", "whatwg")
CSS_MODES = ("css", "path", "whatwg")
SCRIPT = frozenset("js mjs cjs ts tsx jsx javascript json map atlas".split())
CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
ENTITY = re.compile(r"&#(?:[xX]([0-9a-fA-F]+)|([0-9]+));?")
ZONE_DELIMITER = re.compile(r"(\[[0-9a-f:.]+)%(?=[\w.-]+\])", re.I)
SVG_TAG = re.compile(r"<(?:[\w.-]+:)?svg(?:\s|/|>|$)", re.I)
URL_CONTROLS = str.maketrans("", "", "\t\r\n")
HOSTPORT = re.compile(r"([^\x00-\x20#/:<>?@\[\\\]^|\x7f]+|\[[^\]]+\])(?::[0-9]*)?")
AUTHORITY_END = re.compile(r"[/?#]")
# These patterns locate syntax boundaries only. All host decisions use the same parser.
USERINFO = re.compile(r"""[^/?#\r\n"'\x60]*@""")
VALUE_USERINFO = re.compile(r"[^/?#\r\n]*@")
URL_TAIL = {user: re.compile(r"[/\t\r\n]*(?:" + user.pattern + r""")?[^\s"'\x60<>]*""")
            for user in (USERINFO, VALUE_USERINFO)}
NETWORK = re.compile(
    r"""(?:["'\x60=(\[,{]|^[ \t]*-[ \t])[ \t]*/{2,}|:[ \t\r\n]+/{2,}"""
    r"|(?<!\bhttps)(?<!\bhttp)(?<!\basset):/{2,}|(?P<line>^[ \t]*)/{2,}", re.I | re.M
)
YAML_NETWORK = re.compile(NETWORK.pattern + r"|(?<=[ \t])/{2,}", NETWORK.flags)
LINE_HOST = re.compile(r"\w*[^\s\w]")
NETWORK_HOST = re.compile(r"""[^\s/?#"'\x60<>]*""")
YAML_HOST = re.compile(r"""[^/?#\r\n"'\x60<>]*""")
SPACE_BEFORE_PATH = re.compile(r" +(?=/)")
LIST_SEPARATOR = re.compile(r"\s")
BLOCK_COMMENT = re.compile(r"/\*[^@/]*\*/")
ATTRIBUTE_ITEM = re.compile(r"(?:https?|wss?|ftp):" + BLOCK_COMMENT.pattern + r"|(?:&amp;|[^\s,;])+", re.I)
REFRESH = re.compile(r"^\s*(?:[0-9.][^;,\s]*(?:\s*[;,]\s*|\s+)(?:url\s*=\s*)?|url\s*=\s*)(.+)$", re.I | re.S)
PATH_CONTINUATION = re.compile(r"""[\t\r\n]+/(?!/)[^\s"'<>`]+""")
DATA = re.compile(r"\bd[\t\r\n]*a[\t\r\n]*t[\t\r\n]*a[\t\r\n]*:", re.I)
# Also review byte-spelled data prefixes even where CSS would consume the
# following 'a' as another hex digit. Keep the normal CSS tokenizer greedy.
CSS_DATA_PREFIX = re.compile(r"^(?:\\[46]4ata|da\\[57]4a):", re.I)
MIME = re.compile(r"[-\w.+/ \t\r\n]*")
PARAM = re.compile(r'''(?:[^,;"'`<>]|"[^"]*"|'[^']*')+''')
FIELD = re.compile(r'''[-\w.!#$%&*+^~]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'()]+)''')
PAYLOAD_END = re.compile(r"""["'`<>)]+""")
LFS = b"version https://git-lfs.github.com/spec/v1"


def suffix(path):
    return path.rpartition(".")[2].lower() if "." in path.rsplit("/", 1)[-1] else ""


def decode(data, *, yaml=False):
    require(len(data) <= 2 << 20, "text-budget")
    try:
        text = data.decode("utf-8" if yaml else "utf-8-sig")
    except UnicodeError:
        raise ContractError("invalid-text") from None
    if not yaml:
        require(not CONTROL.search(text), "binary-text")
    return text


def unquote_without_parens(text):
    # Reveal encoded schemes without turning path bytes into wrapper syntax.
    return unquote(re.sub(r"%(2[89])", r"%25\1", text))


def protect_parens(value):
    return value.replace("(", "%28").replace(")", "%29")


def decode_markup(text):
    return unicodedata.normalize("NFKC", html.unescape(text))


def unescape(text, mode="path", *, percent=unquote):
    compact = mode != "path"
    protected = percent is unquote_without_parens
    tokens = TOKENS.get(mode)

    def entity(match):
        digits = (match[1] or match[2]).lstrip("0") or "0"
        require(len(digits) <= 7, "invalid-escape")
        number = int(digits, 16 if match[1] else 10)
        require(number <= 0x10ffff and not CONTROL.match(chr(number)), "invalid-escape")
        if compact and number in (9, 10, 13):
            return ""
        return f"&#{number};"

    def scalar(match):
        digits = match[match.lastgroup].lstrip("0") or "0"
        require(len(digits) <= 6, "invalid-escape")
        number = int(digits, 8 if match.lastgroup == "octal" else 16)
        require(number <= 0x10ffff and not CONTROL.match(chr(number)), "invalid-escape")
        if compact and number in (9, 10, 13):
            return ""
        return protect_parens(chr(number)) if protected else chr(number)

    def token(match):
        if match.lastgroup is None:
            return ""
        if match.lastgroup == "named":
            try:
                value = unicodedata.lookup(match["named"])
            except KeyError:
                raise ContractError("invalid-escape") from None
            require(not CONTROL.search(value), "invalid-escape")
            value = value.translate(URL_CONTROLS)
            return protect_parens(value) if protected else value
        if match.lastgroup == "identity":
            require(mode == "css" or match["identity"] not in "bfv", "invalid-escape")
            return protect_parens(match["identity"]) if protected else match["identity"]
        return scalar(match)

    for step in range(6):
        updated = text
        if percent:
            updated = ZONE_DELIMITER.sub(r"\1%25", updated)
            if compact:
                updated = re.sub(r"%0[9adAD]", "", updated)
            updated = percent(updated)
        updated = ENTITY.sub(entity, updated)
        if compact:
            updated = updated.replace("&Tab;", "").replace("&NewLine;", "")
        if protected:
            # Only parentheses present in the source can delimit a wrapper,
            # even if the scheme itself appears after several decoding passes.
            updated = re.sub(r"[^()]+", lambda m: protect_parens(decode_markup(m[0])), updated)
        else:
            updated = decode_markup(updated)
        if tokens:
            require(not UNC.search(updated), "network-path")
            # Resolve outer encodings first. A backslash produced by a token is
            # literal data, never a new escape in the same language.
            if updated == text:
                updated = tokens.sub(token, updated)
                tokens = None
        elif mode == "path":
            updated = BASIC_ESCAPE.sub(scalar, updated).replace("\\/", "/")
        require(not UNC.search(updated), "network-path")
        if mode == "path":
            updated = updated.replace("\\\\", "\\")
        require(not CONTROL.search(updated), "invalid-escape")
        if updated == text:
            return updated
        text = updated
    raise ContractError("escape-depth")


def normalize(text, mode="path", *, percent=unquote):
    return unescape(text, mode, percent=percent).replace("\\", "/")


def inline(text, marker, attribute=False):
    media = MIME.match(text, marker.end())
    mime = media.group().translate(URL_CONTROLS).strip().lower()
    offset = media.end()
    encoded = False
    while text.startswith(";", offset):
        param = PARAM.match(text, offset + 1)
        require(param, "invalid-inline")
        field = param.group().translate(URL_CONTROLS).strip().lower()
        require(not DATA.search(field) and (field == "base64" or FIELD.fullmatch(field)), "invalid-inline")
        encoded = encoded or field == "base64"
        offset = param.end()
    require(text.startswith(",", offset), "invalid-inline")
    require(mime in ("", "text/plain", "text/json", "application/json", "text/javascript",
                     "application/javascript", "text/css", "text/html"), "unreviewed-inline")
    start = offset + 1
    prefix = marker.start()
    while prefix and text[prefix - 1] in " \t":
        prefix -= 1
    if attribute and not prefix:
        end = len(text)
    elif prefix and text[prefix - 1] in "\"'`":
        quote = text[prefix - 1]
        end = text.rfind(quote, start) if attribute else text.find(quote, start)
        if attribute and end < 0:
            end = len(text)
    else:
        boundary = PAYLOAD_END.search(text, start)
        end = boundary.start() if boundary else len(text)
    require(end > start, "invalid-inline")
    payload = text[start:end]
    if encoded:
        payload = re.sub(r"\s+", "", payload, flags=re.ASCII)
        require(payload, "invalid-inline")
        try:
            payload = decode(base64.b64decode(payload, validate=True))
        except ValueError:
            raise ContractError("invalid-inline") from None
    if mime.endswith("json"):
        strict_json(payload)
    return payload, end, mime


def scan_inline(text, marker, attribute, urls, depth):
    payload, end, mime = inline(text, marker, attribute)
    scan_text(payload, urls, depth + 1, language=mime.partition("/")[2])
    return end


def valid_whatwg_hostport(hostport):
    match = HOSTPORT.fullmatch(hostport)
    if not match:
        return False
    if match[1].startswith("["):
        try:
            ipaddress.IPv6Address(match[1][1:-1])
        except ValueError:
            return False
    return True


def valid_whatwg_authority(rest):
    authority = AUTHORITY_END.split(rest, maxsplit=1)[0]
    return valid_whatwg_hostport(authority.rpartition("@")[2])


def check_special(value):
    """Reject private and network references, return HTTP candidates for exact matching."""
    compact = value.translate(URL_CONTROLS).strip(" ")
    if compact.startswith("//"):
        require(not valid_whatwg_authority(compact.lstrip("/")), "network-path")
    elif match := SCHEME.match(compact):
        scheme, rest = compact[:match.end() - 1].lower(), compact[match.end():]
        if scheme != "file" and BLOCK_COMMENT.fullmatch(rest):
            return
        if scheme == "file":
            require(rest.startswith(" ") and "/" not in rest, "private-reference")
        elif valid_whatwg_authority(rest.lstrip("/")):
            require(scheme in ("http", "https"), "network-path")
            return compact


def check_network(view, language):
    yaml = language in ("yaml", "yml")
    for match in (YAML_NETWORK if yaml else NETWORK).finditer(view):
        start = match.end()
        # A bare word at line start is often a JS comment (e.g. //TODO).
        if match["line"] is not None and not yaml and not LINE_HOST.match(view, start):
            continue
        user = (VALUE_USERINFO if yaml else USERINFO).match(view, start)
        if user and not yaml and re.search(r"\s", user[0]):
            user = None
        host = YAML_HOST if user and yaml else NETWORK_HOST
        end = host.match(view, user.end() if user else start).end()
        authority = view[start:end].rstrip()
        if not valid_whatwg_authority(authority):
            # Flow maps and url(...) can close immediately after a numeric port.
            hostport = authority.rpartition("@")[2]
            extra = hostport.count("]") - hostport.count("[")
            end = len(hostport)
            while end:
                if hostport[end - 1] == "]" and extra > 0:
                    extra -= 1
                elif hostport[end - 1] not in ")};,":
                    break
                end -= 1
            if end == len(hostport) or not valid_whatwg_hostport(hostport[:end]):
                continue
        raise ContractError("network-path")


def url_candidates(view, list_quotes, list_attribute, userinfo):
    ranges = iter(list_quotes.items())
    span = next(ranges, None)
    offset = 0
    while match := SCHEME.search(view, offset):
        start, offset = match.span()
        if start and (view[start - 1].isalnum() or view[start - 1] == "_"):
            continue
        scheme = match[0].translate(URL_CONTROLS).lower()
        if scheme != "file:" and BLOCK_COMMENT.match(view, offset):
            continue
        if scheme == "file:" and (space := SPACE_BEFORE_PATH.match(view, offset)):
            offset = space.end()
        limit = URL_TAIL[userinfo].match(view, offset).end()
        if limit == offset:
            continue
        # A compact flow mapping such as {http:foo} has no URL delimiter.
        if start and view[start - 1] == "{" and re.fullmatch(r"\w+\}", view[offset:limit]):
            continue
        while span and span[1] <= start:
            span = next(ranges, None)
        in_list = list_attribute or (span and span[0] < start)
        if in_list and (sep := LIST_SEPARATOR.search(view, offset, limit)):
            # Do not merge an already complete item with userinfo in the next one.
            if valid_whatwg_authority(view[offset:sep.start()].lstrip("/")):
                limit = sep.start()
        end = limit
        if start and view[start - 1] == "(":
            balance = 0
            for index in range(start, limit):
                if view[index] == "(":
                    balance += 1
                elif view[index] == ")":
                    if balance:
                        balance -= 1
                    elif index + 1 == limit or view[index + 1] in ";,}]":
                        end = index
                        break
        yield view[start:end]
        if not in_list and end == limit and (continuation := PATH_CONTINUATION.match(view, end)):
            yield view[start:continuation.end()]
        offset = end


def unquote_pair(value):
    if len(value) >= 2 and value[0] in "\"'`" and value[-1] == value[0]:
        return value[1:-1]
    return value


def attribute_items(view, list_attribute):
    if not list_attribute and (refresh := REFRESH.match(view)):
        target = refresh[1].strip()
        if target.startswith(("'", '"')):
            target = target[1:].partition(target[0])[0]
        yield target
    for match in ATTRIBUTE_ITEM.finditer(view):
        token = match[0]
        # A prose label ("See file: readme") has no URL tail.
        if token.lower() == "file:" and view[match.end():match.end() + 1].isspace():
            continue
        yield unquote_pair(token)
        if "=" in token:
            yield unquote_pair(token.partition("=")[2])


def scoped_urls(view, attribute, list_attribute, language):
    lists = list_quote_offsets(view, language)
    userinfo = VALUE_USERINFO if attribute or language in ("yaml", "yml") else USERINFO
    for value in url_candidates(view, lists, list_attribute, userinfo):
        if candidate := check_special(value):
            yield candidate
    if attribute:
        if not list_attribute and (candidate := check_special(view)):
            yield candidate
        for token in attribute_items(view, list_attribute):
            if candidate := check_special(token):
                yield candidate
    for value in delimited_urls(view, lists):
        if candidate := check_special(value):
            yield candidate


def check_raw_urls(text, urls, attribute, list_attribute, language):
    # Locate the entire candidate before decoding even a single character.
    views = (text, text.translate(URL_CONTROLS)) if attribute and not list_attribute else (text,)
    for view in dict.fromkeys(views):
        for candidate in scoped_urls(view, attribute, list_attribute, language):
            if candidate in urls:
                continue
            require("&amp;" in candidate and "%29" not in candidate and
                    unicodedata.normalize("NFKC", candidate) == candidate, "external-url")
            decoded = html.unescape(candidate)
            require(decoded == candidate.replace("&amp;", "&") and decoded in urls, "external-url")


def scan_views(views, urls, depth, attribute=False, allow_svg=False, *, language, list_attribute, encoded, protected):
    for view in views:
        if not allow_svg:
            require(not SVG_TAG.search(view), "magic-mismatch")
    for view in views:
        folded = view.casefold()
        for candidate in (folded, folded.translate(URL_CONTROLS)):
            require(not PRIVATE.search(candidate) and LFS.decode() not in candidate, "private-reference")
    for view in dict.fromkeys((*encoded, *views)):
        for candidate in scoped_urls(view, attribute, list_attribute, language):
            require(candidate in urls, "external-url")
    for view in protected:
        # Decode parentheses only after locating the full URL boundary.
        for candidate in scoped_urls(view, attribute, list_attribute, language):
            require(unquote(candidate) in urls, "external-url")
    for view in views:
        check_network(view, language)
        if any(c in view for c in "\t\r\n"):
            check_network(re.sub(r"/[\t\r\n]+/", "//", view), language)
        offset = 0
        while marker := DATA.search(view, offset):
            offset = scan_inline(view, marker, attribute, urls, depth)


def scan_normalized(text, urls, depth, allow_svg, *, attribute=False, list_attribute=False,
                    modes=MODES, language="", js_text=None):
    views = {}
    encoded = {}
    protected = {}
    checked_inline = set()
    invalid = None

    def add(target, view):
        if "\r" in view:
            target[view.replace("\r\n", "\n").replace("\r", "\n")] = None
        if attribute:
            if not list_attribute:
                target[view.translate(URL_CONTROLS)] = None
        elif any(c in view for c in "\t\r\n"):
            lists = list_quote_offsets(view, language)
            target[LITERAL.sub(lambda m: m[0] if m.start() in lists else m[0].translate(URL_CONTROLS), view)] = None
        target[view] = None

    for mode in modes:
        # Leave escaped separators intact for lexical modes.
        source = re.sub(r"(?<!\\)\\/", "/", text) if language in SCRIPT and mode == "whatwg" else text
        if mode == "js":
            if js_text is not None:
                source = js_text
            if language in ("py", "sh"):
                mode = language
            elif language in ("yaml", "yml", "toml"):
                mode = "config"
        try:
            if mode != "path":
                for value in raw_inline_values(source):
                    if mode == "css":
                        value = CSS_DATA_PREFIX.sub("data:", value)
                    decoded = unescape(value, mode).lstrip(" \t\r\n")
                    if (marker := DATA.match(decoded)) and decoded not in checked_inline:
                        checked_inline.add(decoded)
                        scan_inline(decoded, marker, True, urls, depth)
            add(views, normalize(source, mode))
            # Percent-encoded punctuation belongs to the URL, not its wrapper.
            if not source.isascii() or any(mark in source for mark in ("%", "\\", "&")):
                raw = normalize(source, mode, percent=None)
                add(encoded, raw)
                if urls and ("%" in raw or ")" in raw):
                    add(protected, normalize(source, mode, percent=unquote_without_parens))
        except ContractError as error:
            # CSS hex and JS octal escapes overlap. Check the other reading
            # for a concrete violation before reporting an ambiguous control.
            if error.code != "invalid-escape" or invalid is not None:
                raise
            invalid = error
    scan_views(views, urls, depth, attribute=attribute, list_attribute=list_attribute, allow_svg=allow_svg,
               language=language, encoded=encoded, protected=protected)
    check_raw_urls(text, urls, attribute, list_attribute, language)
    if invalid is not None:
        raise invalid
    return views


def scan_text(text, urls=(), depth=0, *, allow_svg=False, language=""):
    require(depth <= 3, "inline-depth")
    if not allow_svg:
        require(not SVG_TAG.search(text), "magic-mismatch")

    def attributes(raw, normalized):
        for source in dict.fromkeys((raw, *normalized)):
            if "<" in source:
                scan_attributes(source, urls, depth, allow_svg, language=language)

    # Only the JS tokenizer skips verified style content.
    mixed = language in HTML and "<" in text and re.search(r"<style\b|\bstyle\s*=", text, re.I)
    modes = CSS_MODES if language == "css" else MODES
    yaml = language in ("yaml", "yml")
    try:
        views = scan_normalized(text, urls, depth, allow_svg, modes=modes, language=language,
                                js_text=non_style_text(text) if mixed else None)
    except ContractError as error:
        if yaml and error.code == "invalid-escape":
            # Prefer the syntax error for malformed YAML escapes and raw controls.
            yaml_scalars(text)
        raise
    attributes(text, views)
    if yaml:
        for scalar in yaml_scalars(text):
            normalized = scan_normalized(scalar, urls, depth, allow_svg, attribute=True, language=language)
            attributes(scalar, normalized)


def scan_file(path, data, urls=()):
    scan_text(path)
    require(not data.lstrip().startswith(LFS), "lfs-pointer")
    extension = suffix(path)
    if extension in TEXT:
        text = decode(data, yaml=extension in ("yaml", "yml"))
        if extension == "svg":
            text = re.sub(r"""xmlns(?::xlink)?\s*=\s*(['"])http://www\.w3\.org/(?:2000/svg|1999/xlink)\1""",
                          "", text)
        scan_text(text, urls, allow_svg=extension == "svg", language=extension)
