import struct
import subprocess
import tempfile
import zlib
from fractions import Fraction
from math import ceil
from pathlib import Path

from contracts.assets.evidence import (
    MAX_CLIP_FPS,
    MAX_CLIP_FRAMES,
    MAX_FRAME_EDGE,
    MAX_FRAME_PIXELS,
    bounds,
    bounds_v2,
    check_rects,
    provenance,
)
from contracts.generation.canonical import ContractError, require, strict_json
from contracts.work.model import digest
from core.ports.creation.runtime import ffmpeg, ffprobe
from core.store.catalog.files import regular
from core.store.works.files import directory, unchanged
from distribution.admission.media import PNG

MAX_DURATION_V1 = 5
MAX_DURATION_V2 = 600


def chunk(tag, data):
    return struct.pack(">I", len(data))+tag+data+struct.pack(">I", zlib.crc32(tag+data))


def _clean_rgb_png(data, expected_size):
    require(data.startswith(PNG), "evidence-decode")
    offset = len(PNG)
    ihdr = None
    idat = bytearray()
    ended = False
    while offset < len(data):
        require(offset + 12 <= len(data), "evidence-decode")
        size, tag = struct.unpack_from(">I4s", data, offset)
        end = offset + 8 + size
        require(end + 4 <= len(data), "evidence-decode")
        require(zlib.crc32(data[offset + 4:end]) == int.from_bytes(data[end:end + 4], "big"), "evidence-decode")
        body = data[offset + 8:end]
        offset = end + 4
        if ihdr is None:
            require(tag == b"IHDR" and size == 13, "evidence-decode")
            w, h, depth, color, compression, filtering, interlace = struct.unpack(">IIBBBBB", body)
            require((w, h) == expected_size and depth == 8 and color == 2
                    and compression == filtering == interlace == 0, "evidence-decode")
            ihdr = body
        elif tag == b"IDAT":
            require(size > 0, "evidence-decode")
            idat.extend(body)
        elif tag == b"IEND":
            require(size == 0 and offset == len(data) and idat, "evidence-decode")
            ended = True
            break
    require(ended and ihdr is not None, "evidence-decode")
    return PNG + chunk(b"IHDR", ihdr) + chunk(b"IDAT", bytes(idat)) + chunk(b"IEND", b"")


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


def freeze_frames(uri, source, recorded, width, height, count, redactions, rgb, *, fps=30):
    day = provenance(source, recorded)
    bounds_v2(width, height, count, fps, redactions)
    stride = width * 3
    frame_bytes = stride * height
    require(len(rgb) == count * frame_bytes, "evidence-truncated")
    line = stride + 1
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    palette, images, frame_refs, by_key = [], {}, [], {}
    for frame in range(count):
        pixels = bytearray(line * height)
        base = frame * frame_bytes
        for y in range(height):
            start = base + y * stride
            dest = y * line + 1
            pixels[dest:dest + stride] = rgb[start:start + stride]
        for x, y, w, h in redactions:
            for row in range(y, y + h):
                dest = row * line + 1 + x * 3
                pixels[dest:dest + w * 3] = b"\x19\x20\x31" * w
        data = PNG + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(pixels, 6)) + chunk(b"IEND", b"")
        key = digest(data)
        idx = by_key.get(key)
        if idx is None:
            idx = len(palette)
            name = uri + "/frame-" + key
            by_key[key] = idx
            palette.append(dict(uri=name, sha256=key))
            images[name] = (data, (width, height))
        frame_refs.append(idx)
    return dict(schema="EvidenceClip/v2", source=source, recordedDate=day, muted=True, fps=fps,
                width=width, height=height, frames=count, redactions=redactions,
                storage="frame-pack", palette=palette, frameRefs=frame_refs), images


def extract(path, uri, spec):
    require(isinstance(spec, dict), "evidence-spec")
    required = {"source", "start", "duration", "redactions"}
    optional = {"recordedDate", "capturedAt", "fps", "maxWidth", "maxHeight", "format"}
    require(required <= spec.keys() <= (required | optional)
            and ("recordedDate" in spec) != ("capturedAt" in spec), "evidence-spec")
    fmt = spec.get("format", "frame-pack")
    require(fmt in ("frame-pack", "legacy-tiles"), "evidence-spec")
    fps = spec.get("fps", 30)
    require(type(fps) is int and 1 <= fps <= MAX_CLIP_FPS, "evidence-spec")
    day = provenance(spec["source"], spec.get("recordedDate", spec.get("capturedAt")))
    start, duration = spec["start"], spec["duration"]
    if fmt == "legacy-tiles":
        require(fps == 30 and "maxWidth" not in spec and "maxHeight" not in spec, "evidence-spec")
        require(type(start) in (int, float) and type(duration) in (int, float)
                and 0 <= start <= 86400 and 0 < duration <= MAX_DURATION_V1, "evidence-duration")
    else:
        max_w = spec.get("maxWidth", 1920)
        max_h = spec.get("maxHeight", 1080)
        require(type(max_w) is int and type(max_h) is int
                and 1 <= max_w <= MAX_FRAME_EDGE and 1 <= max_h <= MAX_FRAME_EDGE
                and max_w * max_h <= MAX_FRAME_PIXELS, "evidence-size")
        require(type(start) in (int, float) and type(duration) in (int, float)
                and 0 <= start <= 86400 and 0 < duration <= MAX_DURATION_V2, "evidence-duration")
    frames = Fraction(str(duration)) * fps
    require(frames.denominator == 1, "evidence-frame-grid")
    count = int(frames)
    require(1 <= count <= (150 if fmt == "legacy-tiles" else MAX_CLIP_FRAMES), "evidence-duration")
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
        if fmt == "legacy-tiles":
            scale = min(1, 640 / width, 640 / height, (240000 / (width * height)) ** .5)
            w, h = max(1, round(width * scale)), max(1, round(height * scale))
            filters = ["fps=30", "format=rgb24"]
            rects = []
            for x, y, dx, dy in spec["redactions"]:
                filters.append(f"drawbox={x}:{y}:{dx}:{dy}:0x192031:t=fill")
                left, top = x * w // width, y * h // height
                rects.append([left, top, ceil((x + dx) * w / width) - left, ceil((y + dy) * h / height) - top])
            filters.append(f"scale={w}:{h}")
            decoded = subprocess.run([ffmpeg(), "-nostdin", *media, "-ss", str(start), "-noautorotate", "-i", str(path),
                                      "-map", "0:v:0", "-an", "-sn", "-dn", "-vf", ",".join(filters),
                                      "-frames:v", str(count), "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"],
                                     capture_output=True, check=True, timeout=60)
            unchanged(before, path.lstat())
            return freeze(uri, spec["source"], day, w, h, count, rects, decoded.stdout)

        scale = min(1.0, max_w / width, max_h / height, (MAX_FRAME_PIXELS / (width * height)) ** .5)
        if scale < 1.0:
            w, h = max(1, round(width * scale)), max(1, round(height * scale))
        else:
            w, h = width, height
        filters = [f"fps={fps}", "format=rgb24"]
        rects = []
        for x, y, dx, dy in spec["redactions"]:
            filters.append(f"drawbox={x}:{y}:{dx}:{dy}:0x192031:t=fill")
            if w == width and h == height:
                rects.append([x, y, dx, dy])
            else:
                left, top = x * w // width, y * h // height
                right = min(w, max(left + 1, ceil((x + dx) * w / width)))
                bottom = min(h, max(top + 1, ceil((y + dy) * h / height)))
                rects.append([left, top, right - left, bottom - top])
        if (w, h) != (width, height):
            filters.append(f"scale={w}:{h}:flags=lanczos")
        with tempfile.TemporaryDirectory(prefix="magic-evidence-") as tmp:
            pattern = str(Path(tmp) / "frame_%06d.png")
            timeout = max(60, 60 + count // 5)
            subprocess.run([ffmpeg(), "-nostdin", *media, "-ss", str(start), "-noautorotate", "-i", str(path),
                            "-map", "0:v:0", "-an", "-sn", "-dn", "-vf", ",".join(filters),
                            "-frames:v", str(count), "-pix_fmt", "rgb24", "-vcodec", "png",
                            "-compression_level", "3", pattern],
                           capture_output=True, check=True, timeout=timeout)
            palette, images, frame_refs, by_key = [], {}, [], {}
            for index in range(1, count + 1):
                frame_path = Path(tmp) / f"frame_{index:06d}.png"
                require(frame_path.is_file(), "evidence-truncated")
                clean = _clean_rgb_png(frame_path.read_bytes(), (w, h))
                key = digest(clean)
                slot = by_key.get(key)
                if slot is None:
                    slot = len(palette)
                    name = uri + "/frame-" + key
                    by_key[key] = slot
                    palette.append(dict(uri=name, sha256=key))
                    images[name] = (clean, (w, h))
                frame_refs.append(slot)
    except (subprocess.SubprocessError, KeyError):
        raise ContractError("evidence-decode") from None
    unchanged(before, path.lstat())
    clip = dict(schema="EvidenceClip/v2", source=spec["source"], recordedDate=day, muted=True, fps=fps,
                width=w, height=h, frames=count, redactions=rects,
                storage="frame-pack", palette=palette, frameRefs=frame_refs)
    return clip, images
