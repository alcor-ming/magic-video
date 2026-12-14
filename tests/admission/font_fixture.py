"""A synthetic two-glyph TrueType face. All covered letters share one square outline."""
from struct import pack


def square_font(letters="AB"):
    def checksum(data):
        return sum(int.from_bytes(data[i:i+4], "big") for i in range(0, len(data), 4)) % 2**32

    names = ["Square", "Bold", "Square Bold", "Square-Bold"]
    records, strings = b"", b""
    for key, name in zip((1, 2, 4, 6), names):
        data = name.encode("utf-16-be")
        records += pack(">6H", 3, 1, 0x409, key, len(data), len(strings))
        strings += data
    codes = sorted(set(map(ord, letters)))
    groups = b"".join(pack(">III", c, c, 1) for c in codes)
    glyph = pack(">5hHH4B8h", 1, 0, 0, 500, 700, 3, 0, 1, 1, 1, 1, 0, 0, 500, 0, 0, 700, 0, -700)
    tables = {
        b"head": pack(">IIIIHH16x4hHHhhh", 65536, 65536, 0, 0x5f0f3cf5, 3, 1000, 0, 0, 500, 700, 1, 8, 2, 0, 0),
        b"maxp": pack(">I14H", 65536, 2, 4, 1, 0, 0, 1, *([0] * 8)),
        b"hhea": pack(">IhhhHhhh hhh 8xhH", 65536, 800, -200, 0, 600, 0, 100, 500, 1, 0, 0, 0, 2),
        b"hmtx": pack(">HhHh", 600, 0, 600, 0),
        b"loca": pack(">HHH", 0, 0, len(glyph) // 2),
        b"glyf": glyph,
        b"name": pack(">3H", 0, 4, 6 + len(records)) + records + strings,
        b"OS/2": pack(">HhHHH48x4sHHHhhhHH", 0, 600, 700, 5, 0, b"TEST", 32, min(codes), max(codes),
                      800, -200, 0, 800, 200),
        b"post": pack(">I28x", 0x30000),
        b"cmap": pack(">HHHHIHHIII", 0, 1, 3, 10, 12, 12, 0, 16 + len(groups), 0, len(codes)) + groups,
    }
    directory = pack(">I4H", 65536, 10, 128, 3, 32)
    body = b""
    for tag, data in sorted(tables.items()):
        offset = 172 + len(body)
        if tag == b"head":
            adjust = offset + 8
        directory += pack(">4sIII", tag, checksum(data), offset, len(data))
        body += data + bytes(-len(data) % 4)
    font = directory + body
    return font[:adjust] + pack(">I", (0xB1B0AFBA - checksum(font)) % 2**32) + font[adjust+4:]
