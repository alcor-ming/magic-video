import re
import struct
import xml.etree.ElementTree as XML
import zlib

from contracts.assets.model import FONT_HEADERS, FONT_LIMIT
from contracts.generation.canonical import ContractError, require, strict_json
from core.store.catalog.files import register_path
from .static import SVG_TAG, TEXT, URL_CONTROLS, decode, normalize, suffix


PNG = b"\x89PNG\r\n\x1a\n"
JPEG = b"\xff\xd8"
ZIP = b"PK\x03\x04"
SVG_LINK = re.compile(
    r"@import|url\s*\((?!#[\w.-]+\))|(?:(?:-webkit-)?image-set|cross-fade|src|expression)\s*\("
    r"|(?:javascript|data):", re.I
)


def png(data, pixels):
    offset, chunks, compressed = 8, [], bytearray()
    palette_entries = 0
    while offset < len(data):
        require(offset + 12 <= len(data) and len(chunks) < 4096, "png-length")
        size, tag = struct.unpack_from(">I4s", data, offset)
        end = offset + 8 + size
        require(end + 4 <= len(data), "png-length")
        require(zlib.crc32(data[offset + 4:end]) == int.from_bytes(data[end:end + 4], "big"), "png-crc")
        body = data[offset + 8:end]
        offset = end + 4
        if not chunks:
            require(tag == b"IHDR" and size == 13, "png-header")
            width, height, depth, color, compression, filtering, interlace = struct.unpack(">IIBBBBB", body)
            channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}.get(color)
            require(0 < width * height <= pixels and depth == 8 and channels and
                    compression == filtering == interlace == 0, "png-format")
        elif tag == b"IDAT":
            require(size and (color != 3 or palette_entries), "png-data")
            compressed.extend(body)
        elif tag == b"IEND":
            require(size == 0 and offset == len(data) and compressed, "png-end")
            stride = width * channels + 1
            expected = height * stride
            decoder = zlib.decompressobj()
            try:
                rows = decoder.decompress(compressed, expected + 1)
            except zlib.error:
                raise ContractError("png-deflate") from None
            require(len(rows) == expected and decoder.eof and not decoder.unused_data, "png-deflate")
            require(max(rows[::stride]) <= 4, "png-filter")
            return width, height
        else:
            require(not compressed and tag not in chunks, "png-chunk")
            if tag == b"PLTE":
                require(color == 3 and 0 < size <= 768 and size % 3 == 0, "png-palette")
                palette_entries = size // 3
            elif tag == b"tRNS":
                require(color == 3 and palette_entries and 0 < size <= palette_entries, "png-transparency")
            elif tag == b"sRGB":
                require(size == 1 and body[0] <= 3, "png-color")
            else:
                raise ContractError("png-chunk")
        chunks.append(tag)
    raise ContractError("png-end")


def jpeg(data, pixels):
    offset, frame, tables, markers = 2, None, set(), 0
    require(JPEG not in data[2:], "jpeg-embedded")
    while offset + 4 <= len(data):
        markers += 1
        require(markers <= 512 and data[offset] == 255, "jpeg-marker")
        tag, size = struct.unpack_from(">BH", data, offset + 1)
        end = offset + 2 + size
        require(2 <= size and end <= len(data), "jpeg-length")
        body = data[offset + 4:end]
        offset = end
        if tag == 0xe0:
            require(markers == 1 and len(body) == 14 and body.startswith(b"JFIF\0")
                    and body[-2:] == b"\0\0", "jpeg-app")
        elif tag in (0xdb, 0xc4):
            require(body, "jpeg-table")
            pos = 0
            while pos < len(body):
                table = body[pos]
                if tag == 0xdb:
                    require(table < 4, "jpeg-quantization")
                    pos += 65
                else:
                    count = sum(body[pos + 1:pos + 17])
                    require(table & 0xef < 4 and 0 < count <= 256, "jpeg-huffman")
                    pos += 17 + count
                tables.add((tag, table))
            require(pos == len(body), "jpeg-table")
        elif tag == 0xc0:
            require(frame is None and len(body) >= 6 and body[0] == 8, "jpeg-frame")
            height, width, channels = struct.unpack_from(">HHB", body, 1)
            require(0 < width * height <= pixels and channels in (1, 3) and len(body) == 6 + 3 * channels,
                    "jpeg-frame")
            frame = {body[index]: body[index + 2] for index in range(6, len(body), 3)}
            require(len(frame) == channels, "jpeg-components")
        elif tag == 0xdd:
            require(len(body) == 2, "jpeg-interval")
        elif tag == 0xda:
            require(frame and len(body) == 4 + 2 * len(frame) and body[0] == len(frame)
                    and set(body[1:-3:2]) == frame.keys() and body[-3:] == b"\0\x3f\0", "jpeg-scan")
            for component, selector in zip(body[1:-3:2], body[2:-3:2]):
                require((0xdb, frame[component]) in tables and (0xc4, selector >> 4) in tables
                        and (0xc4, 16 + (selector & 15)) in tables, "jpeg-table")
            require(offset < len(data) - 2 and data.endswith(b"\xff\xd9")
                    and not re.search(b"\xff[^\x00\xd0-\xd7]", data[offset:-2]), "jpeg-end")
            return width, height
        else:
            raise ContractError("jpeg-metadata")
    raise ContractError("jpeg-end")


def svg(text):
    require(not re.search(r"<!\s*(?:DOCTYPE|ENTITY)|<\?(?!xml\s)", text, re.I), "svg-declaration")
    try:
        root = XML.fromstring(text)
    except XML.ParseError:
        raise ContractError("svg-xml") from None
    require(root.tag in ("svg", "{http://www.w3.org/2000/svg}svg"), "svg-root")
    for index, element in enumerate(root.iter()):
        tag = element.tag.rsplit("}", 1)[-1].lower()
        require(index < 20000 and tag not in ("script", "foreignobject", "image", "feimage", "iframe",
                                             "animate", "animatemotion", "animatetransform", "set", "style",
                                             "audio", "video", "object", "embed"), "svg-element")
        for name, value in element.attrib.items():
            local = name.rsplit("}", 1)[-1].lower()
            require(not local.startswith("on") and local not in ("base", "src"), "svg-event")
            if local == "href":
                require(re.fullmatch(r"#[\w.-]+", value), "svg-href")
            normalized = normalize(value, "css")
            compact = normalized.translate(URL_CONTROLS)
            require("\\" not in value and all("/*" not in candidate and not SVG_LINK.search(candidate)
                                              for candidate in (normalized, compact)), "svg-link")


def wave(data):
    require(len(data) > 44 and data[8:16] == b"WAVEfmt " and data[36:40] == b"data", "wav-format")
    size, codec, channels, rate, speed, block, bits = struct.unpack_from("<IHHIIHH", data, 16)
    require(size == 16 and codec == 1 and channels in (1, 2) and 0 < rate <= 192000
            and bits in (8, 16, 24, 32) and block == channels * bits // 8 and speed == rate * block, "wav-pcm")
    require(int.from_bytes(data[4:8], "little") == len(data) - 8 and
            int.from_bytes(data[40:44], "little") == len(data) - 44 and (len(data) - 44) % block == 0, "wav-size")


def atlas(value):
    require(isinstance(value, dict) and value.keys() == {"image", "frames"}
            and isinstance(value["frames"], dict) and value["frames"], "atlas-format")
    register_path(value["image"], {})
    require(suffix(value["image"]) in ("png", "jpg", "jpeg"), "atlas-image")
    for name, bounds in value["frames"].items():
        require(name and isinstance(bounds, list) and len(bounds) == 4
                and all(type(axis) is int and axis >= 0 for axis in bounds) and min(bounds[2:]) > 0, "atlas-frame")


def font(data, extension=None, weight=None):
    require(12 <= len(data) <= FONT_LIMIT, "font-size")
    signature = data[:4]
    require(signature in FONT_HEADERS.values(), "font-header")
    require(extension is None or signature == FONT_HEADERS.get(extension), "magic-mismatch")
    if signature == b"wOF2":
        require(len(data) > 48, "font-header")
        flavor, length, count, reserved, expanded, compressed = struct.unpack_from(">4sIHHII", data, 4)
        require(flavor in (FONT_HEADERS["otf"], FONT_HEADERS["ttf"]) and length == len(data)
                and 0 < count <= 4095 and not reserved and 12 + 16 * count < expanded <= FONT_LIMIT
                and 0 < compressed <= length - 48, "font-header")
        return
    count = int.from_bytes(data[4:6], "big")
    directory = 12 + count * 16
    require(0 < count <= 4095 and directory < len(data), "font-header")
    tables = {}
    for tag, offset, length in struct.iter_unpack(">4s4xII", data[12:directory]):
        require(tag not in tables and directory <= offset <= offset + length <= len(data), "font-table")
        tables[tag] = memoryview(data)[offset:offset+length]
    require({b"head", b"cmap", b"name", b"maxp", b"OS/2"} <= tables.keys()
            and len(tables[b"OS/2"]) >= 6 and tables[b"head"][12:16] == b"\x5f\x0f\x3c\xf5", "font-header")
    if weight is not None and b"fvar" not in tables:
        require(int.from_bytes(tables[b"OS/2"][4:6], "big") == int(weight), "font-weight")


def inspect_media(path, data, pixels, *, urls=(), fingerprints=()):
    extension = suffix(path)
    if extension == "glb" or data.startswith(b"glTF"):
        from .glb import inspect_glb
        require(extension == "glb", "magic-mismatch")
        inspect_glb(data, pixels, urls, fingerprints)
        return
    if extension in FONT_HEADERS or data[:4] in FONT_HEADERS.values():
        return font(data, extension)
    for signature, extensions, check in (
        (PNG, ("png",), png), (JPEG, ("jpg", "jpeg"), jpeg), (b"RIFF", ("wav",), wave), (ZIP, ("zip",), None)
    ):
        if data.startswith(signature):
            require(extension in extensions, "magic-mismatch")
            if check in (png, jpeg):
                return check(data, pixels)
            if check:
                check(data)
            return
    require(extension in TEXT and not data.startswith((b"GIF87a", b"GIF89a", b"%PDF-", b"OggS", b"ID3",
                                                      b"wOFF", b"wOF2", b"OTTO")), "unknown-format")
    text = decode(data)
    if extension == "svg":
        svg(text)
    elif extension in ("json", "map", "atlas"):
        value = strict_json(text)
        if extension == "atlas" or path.lower().endswith(".atlas.json") or (
                isinstance(value, dict) and "frames" in value and "image" in value):
            atlas(value)
        elif extension == "map":
            require(isinstance(value, dict) and value.get("version") == 3, "source-map")
    else:
        require(not SVG_TAG.search(text), "magic-mismatch")
