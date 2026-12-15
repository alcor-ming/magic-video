const crcTable = Uint32Array.from({ length: 256 }, (_, x) => {
  for (let i = 0; i < 8; i++) x = (x >>> 1) ^ ((x & 1) ? 0xedb88320 : 0)
  return x
})

export function pngInfo(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  if (bytes.length < 45 || view.getBigUint64(0) !== 0x89504e470d0a1a0an) throw Error('invalid PNG')
  const chunks = [], parts = []
  let end = false, transparency, palette
  for (let pos = 8; pos < bytes.length;) {
    const size = view.getUint32(pos), next = pos + size + 12
    const name = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8))
    if (end || next > bytes.length || (pos === 8 ? name !== 'IHDR' || size !== 13 : name === 'IHDR')) {
      throw Error('invalid PNG chunk')
    }
    let crc = -1
    for (let i = pos + 4; i < next - 4; i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8)
    if ((~crc >>> 0) !== view.getUint32(next - 4)) throw Error('bad PNG checksum ' + name)
    const data = bytes.subarray(pos + 8, next - 4)
    if (name === 'IDAT') {
      if (parts.length && chunks.at(-1) !== name) throw Error('discontinuous PNG')
      parts.push(data)
    } else if (name === 'IEND') end = size === 0
    else if (name === 'tRNS') transparency = data
    else if (name === 'PLTE') palette = data
    else if (name !== 'IHDR' && !(bytes[pos + 4] & 32)) throw Error('unsupported PNG ' + name)
    chunks.push(name)
    pos = next
  }
  const width = view.getUint32(16), height = view.getUint32(20)
  if (!width || !height || width * height > 8000000 || !parts.length || !end) throw Error('invalid PNG dimensions or end')
  return { width, height, depth: bytes[24], type: bytes[25], transparency, palette, parts }
}

export async function decompress(bytes, limit) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
  const output = new Uint8Array(limit)
  let offset = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return output.subarray(0, offset)
    if (offset + value.length > limit) {
      await reader.cancel()
      throw Error('PNG inflate limit')
    }
    output.set(value, offset)
    offset += value.length
  }
}

function paeth(a, b, c) {
  const x = Math.abs(b-c), y = Math.abs(a-c), z = Math.abs(a+b-2*c)
  return x <= y && x <= z ? a : y <= z ? b : c
}

export async function decodePaperPNG(bytes, inflate = decompress) {
  const { width, height, depth, type, parts, transparency: tr, palette } = pngInfo(bytes)
  const channels = [1,0,3,1,2,0,4][type]
  if (depth !== 8 || !channels || bytes[26] || bytes[27] || bytes[28] || (type === 3 && !palette) ||
      (tr && ![0,2,3].includes(type))) throw Error('unsupported PNG, expected non-interlaced 8 bit')
  const compressed = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
  let offset = 0
  for (const part of parts) {
    compressed.set(part, offset)
    offset += part.length
  }
  const stride = width * channels + 1, limit = height * stride
  const data = await inflate(compressed, limit)
  if (data.length !== limit) throw Error('invalid PNG scanline length')
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0, dst = 0; y < height; y++) {
    const start = y * stride, filter = data[start]
    if (filter > 4) throw Error('invalid PNG filter')
    for (let j = 1; j < stride; j++) {
      const at = start + j
      const a = j > channels ? data[at-channels] : 0, b = y ? data[at-stride] : 0
      const c = j > channels && y ? data[at-channels-stride] : 0
      data[at] += filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a+b) >> 1 : paeth(a,b,c)
    }
    for (let i = start + 1; i < start + stride; i += channels) {
      const gray = type === 0 || type === 4, v = data[i], rgb = type === 3 ? palette : data
      const k = type === 3 ? v*3 : i
      if (type === 3 && k+2 >= palette.length) throw Error('invalid PNG palette')
      rgba[dst++] = rgb[k]
      rgba[dst++] = gray ? v : rgb[k+1]
      rgba[dst++] = gray ? v : rgb[k+2]
      rgba[dst++] = type === 6 || type === 4 ? data[i+channels-1] : type === 3 ? tr?.[v] ?? 255 :
        tr && v === tr[1] && (gray || data[i+1] === tr[3] && data[i+2] === tr[5]) ? 0 : 255
    }
  }
  return { width, height, type, depth, transparent: Boolean(tr), rgba }
}
