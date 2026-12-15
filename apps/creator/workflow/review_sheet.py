"""Contact sheets from offline screenshots, using standard-library codecs."""

import base64
import hashlib
import os
import shutil
import struct
import subprocess
import zlib
from fractions import Fraction
from functools import lru_cache

WIDTH, HEIGHT, HEADER = 480, 270, 28
SIGNATURE = b"\x89PNG\r\n\x1a\n"
GLYPHS = {
    "0": "0e11131519110e", "1": "040c040404040e", "2": "0e11010204081f",
    "3": "1e01010e01011e", "4": "02060a121f0202", "5": "1f10101e01011e",
    "6": "0618101e11110e", "7": "1f010204080808", "8": "0e11110e11110e",
    "9": "0e11110f01020c", ".": "00000000000c0c", "s": "00000f100e011e",
    "f": "0608081e080808", "d": "01010f1111110f", "=": "00001f001f0000",
    "%": "19190204081313", "-": "0000001f000000", "m": "00001a15151515",
    "e": "00000e111f100f", "a": "00000e010f110f", "n": "00001e11111111",
}
GLYPHS = {key: bytes.fromhex(rows) for key, rows in GLYPHS.items()}


def sample_frames(fps, total_frames):
    rate = Fraction(fps["p"], fps["q"])
    return [(i / 2, min(total_frames - 1, round(Fraction(i, 2) * rate))) for i in range(5)]


def paeth(a, b, c):
    p = a + b - c
    da, db, dc = abs(p - a), abs(p - b), abs(p - c)
    return a if da <= db and da <= dc else b if db <= dc else c


def decode_png(data):
    if not data.startswith(SIGNATURE):
        raise ValueError("expected PNG")
    pos, header, payload = len(SIGNATURE), None, []
    while len(data) - pos >= 12:
        size, kind = struct.unpack_from(">I4s", data, pos)
        end = pos + size + 12
        if end > len(data) or zlib.crc32(data[pos + 4:end - 4]) != struct.unpack_from(">I", data, end - 4)[0]:
            raise ValueError("invalid PNG chunk")
        chunk = data[pos + 8:end - 4]
        if header is None:
            if kind != b"IHDR" or size != 13:
                raise ValueError("missing PNG header")
            header = struct.unpack(">IIBBBBB", chunk)
        elif kind == b"IDAT":
            payload.append(chunk)
        elif kind == b"IEND" and not chunk and end == len(data):
            break
        elif kind != b"PLTE" and not kind[0] & 32:
            raise ValueError("unsupported PNG chunk")
        pos = end
    else:
        raise ValueError("missing PNG end")
    w, h, depth, color, compression, filter_method, interlace = header
    if not (0 < w * h <= 32_000_000 and depth == 8 and color in (2, 6)
            and not (compression or filter_method or interlace)):
        raise ValueError("expected noninterlaced 8-bit RGB/RGBA PNG")
    channels = 3 if color == 2 else 4
    stride = w * channels
    expected = h * (stride + 1)
    stream = zlib.decompressobj()
    try:
        raw = stream.decompress(b"".join(payload), expected + 1)
    except zlib.error as error:
        raise ValueError("invalid PNG data") from error
    if len(raw) != expected or not stream.eof or stream.unused_data:
        raise ValueError("invalid PNG data size")
    rows, prev = [], bytes(stride)
    for start in range(0, expected, stride + 1):
        filt, row = raw[start], bytearray(raw[start + 1:start + stride + 1])
        if filt == 1:
            for i in range(channels, stride):
                row[i] = (row[i] + row[i - channels]) & 255
        elif filt == 2:
            row = bytearray((a + b) & 255 for a, b in zip(row, prev))
        elif filt in (3, 4):
            for i in range(stride):
                left = row[i - channels] if i >= channels else 0
                up = prev[i]
                upper_left = prev[i - channels] if i >= channels else 0
                predictor = (left + up) // 2 if filt == 3 else paeth(left, up, upper_left)
                row[i] = (row[i] + predictor) & 255
        elif filt:
            raise ValueError("invalid PNG filter")
        rows.append(row)
        prev = row
    return w, h, channels, rows


def weights(source, target):
    block, remainder = divmod(source, target)
    if not remainder:
        return block, [[(i, 1) for i in range(at, at + block)] for at in range(0, source, block)]
    spans = []
    for i in range(target):
        start, end = i * source, (i + 1) * source
        spans.append([(j, min(end, (j + 1) * target) - max(start, j * target))
                      for j in range(start // target, (end - 1) // target + 1)])
    return source, spans


def rgb(row, channels):
    if channels == 3:
        return row
    alpha = row[3::4]
    opaque = alpha.count(255) == len(alpha)
    data = bytearray(len(alpha) * 3)
    for c in range(3):
        values = row[c::4]
        data[c::3] = values if opaque else bytes(
            (value * opacity + 127) // 255 for value, opacity in zip(values, alpha))
    return data


def thumbnail(data):
    w, h, channels, rows = decode_png(data)
    xdiv, xs = weights(w, WIDTH)
    ydiv, ys = weights(h, HEIGHT)
    divisor = xdiv * ydiv
    half = divisor // 2

    @lru_cache(maxsize=2)
    def horizontal(y):
        line = rgb(rows[y], channels)
        if w == WIDTH:
            return line
        if not w % WIDTH:
            step = xdiv * 3
            return [sum(line[at + c:at + step:3]) for at in range(0, len(line), step) for c in range(3)]
        return [sum(line[x * 3 + c] * weight for x, weight in span) for span in xs for c in range(3)]

    tile = bytearray()
    for span in ys:
        totals = [0] * (WIDTH * 3)
        for y, weight in span:
            line = horizontal(y)
            totals = [total + value * weight for total, value in zip(totals, line)]
        tile.extend((total + half) // divisor for total in totals)
    return tile


# One process per batch. Each input has a big-endian byte length, and each
# output is a fixed-size RGB tile. Keep the codec in sync with thumbnail().
_NODE_THUMBNAILS = r"""
const { readFileSync } = require('node:fs')
const { crc32, inflateSync } = require('node:zlib')
const [width, height] = process.argv.slice(1).map(Number)
const signature = Buffer.from('89504e470d0a1a0a', 'hex')

function decode(data) {
  if (!data.subarray(0, 8).equals(signature)) throw Error('expected PNG')
  let header, endFound = false
  const chunks = []
  for (let pos = 8; pos + 12 <= data.length;) {
    const size = data.readUInt32BE(pos)
    const end = pos + size + 12
    if (end > data.length || crc32(data.subarray(pos + 4, end - 4)) !== data.readUInt32BE(end - 4)) {
      throw Error('invalid PNG chunk')
    }
    const kind = data.toString('latin1', pos + 4, pos + 8)
    const chunk = data.subarray(pos + 8, end - 4)
    if (!header) {
      if (kind !== 'IHDR' || size !== 13) throw Error('missing PNG header')
      header = chunk
    } else if (kind === 'IDAT') {
      chunks.push(chunk)
    } else if (kind === 'IEND' && !size && end === data.length) {
      endFound = true
      break
    } else if (kind !== 'PLTE' && !(data[pos + 4] & 32)) {
      throw Error('unsupported PNG chunk')
    }
    pos = end
  }
  if (!endFound) throw Error('missing PNG end')
  const w = header.readUInt32BE(0), h = header.readUInt32BE(4)
  const [depth, color, compression, filterMethod, interlace] = header.subarray(8)
  if (!(w * h > 0 && w * h <= 32000000 && depth === 8 && (color === 2 || color === 6)) ||
      compression || filterMethod || interlace) {
    throw Error('expected noninterlaced 8-bit RGB/RGBA PNG')
  }
  const channels = color === 2 ? 3 : 4
  const stride = w * channels + 1
  const expected = h * stride
  const payload = Buffer.concat(chunks)
  const { buffer: raw, engine } = inflateSync(payload, { maxOutputLength: expected + 1, info: true })
  if (raw.length !== expected || engine.bytesWritten !== payload.length) throw Error('invalid PNG data size')

  // Reconstruct rows in place, with an implicit zero row above the image.
  for (let row = 0; row < expected; row += stride) {
    const filter = raw[row]
    if (!filter) continue
    if (filter > 4) throw Error('invalid PNG filter')
    for (let i = row + 1; i < row + stride; i++) {
      const hasLeft = i > row + channels
      const left = hasLeft ? raw[i - channels] : 0
      const up = row ? raw[i - stride] : 0
      let predictor = left
      if (filter === 2) predictor = up
      if (filter === 3) predictor = (left + up) >> 1
      if (filter === 4) {
        const corner = row && hasLeft ? raw[i - stride - channels] : 0
        const estimate = left + up - corner
        const a = Math.abs(estimate - left), b = Math.abs(estimate - up), c = Math.abs(estimate - corner)
        predictor = a <= b && a <= c ? left : b <= c ? up : corner
      }
      raw[i] += predictor
    }
  }
  return { w, h, channels, stride, raw }
}

function weights(source, target) {
  const unit = source % target ? target : 1
  const divisor = source * unit / target
  const spans = Array.from({ length: target }, (_, i) => {
    const start = i * divisor, end = start + divisor
    const span = []
    for (let j = Math.floor(start / unit); j * unit < end; j++) {
      span.push([j, Math.min(end, (j + 1) * unit) - Math.max(start, j * unit)])
    }
    return span
  })
  return [divisor, spans]
}

function thumbnail(data) {
  const { w, h, channels, stride, raw } = decode(data)
  const [xdiv, xs] = weights(w, width), [ydiv, ys] = weights(h, height)
  const divisor = xdiv * ydiv, half = Math.floor(divisor / 2)
  const lineSize = width * 3
  const line = new Float64Array(lineSize), totals = new Float64Array(lineSize)
  const tile = Buffer.allocUnsafe(lineSize * height)
  let last = -1, out = 0
  for (const span of ys) {
    totals.fill(0)
    for (const [y, yweight] of span) {
      // Neighboring spans share at most their boundary row.
      if (y !== last) {
        let dest = 0
        for (const columns of xs) {
          let red = 0, green = 0, blue = 0
          for (const [x, xweight] of columns) {
            const at = y * stride + 1 + x * channels
            const alpha = channels === 4 ? raw[at + 3] : 255
            red += xweight * Math.floor((raw[at] * alpha + 127) / 255)
            green += xweight * Math.floor((raw[at + 1] * alpha + 127) / 255)
            blue += xweight * Math.floor((raw[at + 2] * alpha + 127) / 255)
          }
          line[dest++] = red
          line[dest++] = green
          line[dest++] = blue
        }
        last = y
      }
      for (let i = 0; i < lineSize; i++) totals[i] += line[i] * yweight
    }
    for (const total of totals) tile[out++] = Math.floor((total + half) / divisor)
  }
  return tile
}

try {
  const input = readFileSync(0)
  for (let pos = 0; pos < input.length;) {
    const end = pos + 4 + input.readUInt32BE(pos)
    if (end > input.length) throw Error('invalid PNG batch')
    process.stdout.write(thumbnail(input.subarray(pos + 4, end)))
    pos = end
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
"""


def _node_thumbnails(node, images):
    batch = b"".join(part for data in images for part in (struct.pack(">I", len(data)), data))
    result = subprocess.run([node, "--input-type=commonjs", "-e", _NODE_THUMBNAILS, str(WIDTH), str(HEIGHT)],
                            input=batch, capture_output=True)
    size = WIDTH * HEIGHT * 3
    if result.returncode or len(result.stdout) != len(images) * size:
        raise ValueError(result.stderr.decode(errors="replace").strip() or "invalid PNG batch output")
    return [result.stdout[at:at + size] for at in range(0, len(result.stdout), size)]


def _large_png(data):
    if len(data) >= 24 and data[:8] == SIGNATURE and data[12:16] == b"IHDR":
        w, h = struct.unpack_from(">II", data, 16)
        return w * h > 250_000
    return False


def _thumbnails(images):
    large = [i for i, data in enumerate(images) if _large_png(data)]
    node = shutil.which("node") if large else None
    if not node:
        return [thumbnail(data) for data in images]
    accelerated = dict(zip(large, _node_thumbnails(node, [images[i] for i in large])))
    return [accelerated[i] if i in accelerated else thumbnail(data) for i, data in enumerate(images)]


def encode_png(w, h, rows):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    header = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    return SIGNATURE + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(
        b"".join(b"\0" + row for row in rows))) + chunk(b"IEND", b"")


def label(row, text, y, start):
    for i, char in enumerate(text):
        glyph = GLYPHS.get(char)
        if glyph:
            for x in range(5):
                if glyph[y // 2] & (16 >> x):
                    at = (start + 12 * i + 2 * x) * 3
                    row[at:at + 6] = b"\xf0\xf2\xf8" * 2


def build_feed_sheet(path, fps, total_frames, images):
    times = sample_frames(fps, total_frames)
    captures = {image["n"]: image for image in images}
    numbers = dict.fromkeys(n for _, n in times)
    images = [base64.b64decode(captures[n]["png"], validate=True) for n in numbers]
    thumbnails = dict(zip(numbers, _thumbnails(images)))
    hashes = {n: captures[n].get("sha256") or hashlib.sha256(data).hexdigest()
              for n, data in zip(numbers, images)}
    tiles, samples, previous = [], [], None
    for t, n in times:
        tile, sha = thumbnails[n], hashes[n]
        diff = None if previous is None else sum(abs(a - b) for a, b in zip(previous, tile)) / (len(tile) * 255)
        samples.append(dict(t=t, n=n, sha256=sha, diffFromPrev=diff))
        tiles.append(tile)
        previous = tile
    mean = sum(item["diffFromPrev"] for item in samples[1:]) / 4
    width = WIDTH * len(tiles)
    rows = []
    for y in range(HEADER):
        row = bytearray(b"\x18\x1c\x26" * width)
        if 7 <= y < 21:
            for i, item in enumerate(samples):
                text = f"{item['t']:.1f}s f{item['n']}"
                text += f"  d={item['diffFromPrev']:.1%}" if i else f"  mean={mean:.1%}"
                label(row, text, y - 7, i * WIDTH + 12)
        rows.append(row)
    stride = WIDTH * 3
    for at in range(0, stride * HEIGHT, stride):
        rows.append(b"".join(tile[at:at + stride] for tile in tiles))
    return encode_png(width, HEIGHT + HEADER, rows), dict(path=os.fspath(path),
        tileSize=[WIDTH, HEIGHT], width=width, height=HEIGHT + HEADER, samples=samples,
        meanFrameDiff0to2s=mean, source="preview", deliveryEligible=False)
