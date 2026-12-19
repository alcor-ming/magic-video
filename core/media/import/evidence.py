import struct
import subprocess
import zlib
from fractions import Fraction
from math import ceil
from pathlib import Path

from contracts.assets.evidence import bounds, check_rects, provenance
from contracts.generation.canonical import ContractError, require, strict_json
from contracts.work.model import digest
from core.ports.creation.runtime import ffmpeg, ffprobe
from core.store.catalog.files import regular
from core.store.works.files import directory, unchanged
from distribution.admission.media import PNG


def chunk(tag, data):
    return struct.pack(">I", len(data))+tag+data+struct.pack(">I", zlib.crc32(tag+data))


def freeze(uri, source, recorded, width, height, count, redactions, rgb):
    day = provenance(source, recorded)
    bounds(width, height, count, redactions)
    stride = width*3
    require(len(rgb) == count*stride*height, "evidence-truncated")
    tiles, images = [], {}
    first = 0
    while first < count:
        cols = min(count-first, 4096//width)
        capacity = min(4096//height, 8_000_000//(width*height*cols))*cols
        length = min(count-first, capacity)
        rows = (length+cols-1)//cols
        line = cols*stride+1
        pixels = bytearray(line*height*rows)
        for frame in range(length):
            origin = frame//cols*height*line+frame%cols*stride+1
            for y in range(height):
                start = ((first+frame)*height+y)*stride
                dest = origin+y*line
                pixels[dest:dest+stride] = rgb[start:start+stride]
            for x, y, w, h in redactions:
                for row in range(y, y+h):
                    dest = origin+row*line+x*3
                    pixels[dest:dest+w*3] = b"\x19\x20\x31"*w
        size = width*cols, height*rows
        data = (PNG+chunk(b"IHDR", struct.pack(">IIBBBBB", *size, 8, 2, 0, 0, 0))
                + chunk(b"IDAT", zlib.compress(pixels, 6))+chunk(b"IEND", b""))
        key = digest(data)
        name = uri+"/tile-"+key
        images[name] = (data, size)
        tiles.append(dict(uri=name, sha256=key, first=first, count=length, cols=cols, rows=rows))
        first += length
    return dict(schema="EvidenceClip/v1", source=source, recordedDate=day, muted=True, fps=30,
                width=width, height=height, frames=count, redactions=redactions, tiles=tiles), images


def extract(path, uri, spec):
    require(isinstance(spec, dict) and set(spec) in (
        {"source", key, "start", "duration", "redactions"} for key in ("recordedDate", "capturedAt")),
        "evidence-spec")
    day = provenance(spec["source"], spec.get("recordedDate", spec.get("capturedAt")))
    start, duration = spec["start"], spec["duration"]
    require(type(start) in (int, float) and type(duration) in (int, float)
            and 0 <= start <= 86400 and 0 < duration <= 5, "evidence-duration")
    frames = Fraction(str(duration))*30
    require(frames.denominator == 1, "evidence-frame-grid")
    path = Path(path).absolute()
    directory(path.parent)
    before = path.lstat()
    regular(before, False)
    media = ["-v", "error", "-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm,avi"]
    try:
        probe = subprocess.run([ffprobe(), *media, "-select_streams", "v:0", "-show_entries",
                                "stream=width,height", "-of", "json", str(path)],
                               capture_output=True, check=True, timeout=15)
        tracks = strict_json(probe.stdout)["streams"]
        require(tracks, "evidence-video")
        width, height = tracks[0]["width"], tracks[0]["height"]
        require(0 < width <= 7680 and 0 < height <= 4320, "evidence-size")
        check_rects(width, height, spec["redactions"])
        scale = min(1, 640/width, 640/height, (240000/(width*height))**.5)
        w, h = max(1, round(width*scale)), max(1, round(height*scale))
        filters = ["fps=30", "format=rgb24"]
        rects = []
        for x, y, dx, dy in spec["redactions"]:
            filters.append(f"drawbox={x}:{y}:{dx}:{dy}:0x192031:fill")
            left, top = x*w//width, y*h//height
            rects.append([left, top, ceil((x+dx)*w/width)-left, ceil((y+dy)*h/height)-top])
        filters.append(f"scale={w}:{h}")
        decoded = subprocess.run([ffmpeg(), "-nostdin", *media, "-ss", str(start), "-noautorotate", "-i", str(path),
                                  "-map", "0:v:0", "-an", "-sn", "-dn", "-vf", ",".join(filters),
                                  "-frames:v", str(int(frames)), "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"],
                                 capture_output=True, check=True, timeout=60)
    except (subprocess.SubprocessError, KeyError):
        raise ContractError("evidence-decode") from None
    unchanged(before, path.lstat())
    return freeze(uri, spec["source"], day, w, h, int(frames), rects, decoded.stdout)
