import stat
import struct
import time
import zlib
from dataclasses import dataclass

from contracts.generation.canonical import ContractError, require
from core.store.catalog.files import register_path
from .media import ZIP


@dataclass(frozen=True)
class Limits:
    depth: int = 3
    entries: int = 512
    member: int = 16 << 20
    total: int = 64 << 20
    ratio: int = 100
    seconds: float = 10
    pixels: int = 8_000_000


class Budget:
    def __init__(self, limits):
        self.limits = limits
        self.entries = self.total = 0
        self.deadline = time.monotonic() + limits.seconds

    def check(self):
        require(time.monotonic() <= self.deadline, "time-budget")

    def members(self, data, depth):
        require(depth <= self.limits.depth, "zip-depth")
        require(len(data) >= 22 and data[-22:-18] == b"PK\x05\x06", "zip-end")
        disk, start, count, entries, size, offset, comment = struct.unpack_from("<4H2IH", data, len(data) - 18)
        require(disk == start == comment == 0 and 0 < count == entries and offset + size == len(data) - 22,
                "zip-directory")
        self.entries += entries
        require(self.entries <= self.limits.entries, "zip-entries")
        names, cursor, local = {}, offset, 0
        for _ in range(count):
            self.check()
            require(cursor + 46 <= len(data) - 22 and data[cursor:cursor + 4] == b"PK\x01\x02", "zip-central")
            flags, method = struct.unpack_from("<HH", data, cursor + 8)
            crc, compressed, length, width, extra, note, disk = struct.unpack_from("<III4H", data, cursor + 16)
            mode, header = struct.unpack_from("<II", data, cursor + 38)
            require(flags & ~0x806 == 0 and method in (0, 8) and not (extra or note or disk), "zip-unsupported")
            require(stat.S_IFMT(mode >> 16) in (0, stat.S_IFREG) and not mode & 0x410, "zip-special")
            require(header == local and header + 30 <= offset and data[header:header + 4] == ZIP
                    and data[header + 4:header + 30] == data[cursor + 6:cursor + 32], "zip-header")
            cursor += 46
            raw = data[cursor:cursor + width]
            cursor += width
            begin = header + 30 + width
            local = begin + compressed
            require(local <= offset and raw == data[header + 30:begin], "zip-name")
            try:
                path = raw.decode("utf-8" if flags & 0x800 else "ascii")
            except UnicodeError:
                raise ContractError("zip-encoding") from None
            register_path(path, names)
            self.total += length
            require(length <= self.limits.member and self.total <= self.limits.total, "zip-size")
            require(length <= self.limits.ratio * compressed, "zip-ratio")
            body = data[begin:local]
            if method == 8:
                decoder = zlib.decompressobj(-15)
                try:
                    body = decoder.decompress(body, length + 1)
                except zlib.error:
                    raise ContractError("zip-deflate") from None
                require(decoder.eof and not decoder.unused_data, "zip-deflate")
            require(len(body) == length and zlib.crc32(body) == crc, "zip-content")
            yield path, body
        require(cursor == len(data) - 22 and local == offset, "zip-trailing")
