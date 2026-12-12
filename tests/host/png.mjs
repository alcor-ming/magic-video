import { inflateSync, crc32 } from 'node:zlib'

function paeth(left, up, diagonal) {
  const estimate = left + up - diagonal
  const first = Math.abs(estimate - left)
  const second = Math.abs(estimate - up)
  const third = Math.abs(estimate - diagonal)
  return first <= second && first <= third ? left : second <= third ? up : diagonal
}

export function decodePNG(png) {
  if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw Error('invalid PNG')
  const parts = []
  let width, height, channels, ended = false
  for (let offset = 8; offset < png.length;) {
    const size = png.readUInt32BE(offset)
    const type = png.toString('ascii', offset + 4, offset + 8)
    const data = png.subarray(offset + 8, offset + 8 + size)
    if (crc32(png.subarray(offset + 4, offset + 8 + size)) !== png.readUInt32BE(offset + 8 + size)) {
      throw Error(`bad PNG checksum ${type}`)
    }
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      channels = ({ 2: 3, 6: 4 })[data[9]]
      if (!channels || data[8] !== 8 || data[10] || data[11] || data[12] || width * height > 33554432) {
        throw Error('expected non-interlaced RGB/RGBA8 PNG')
      }
    }
    if (type === 'IDAT') parts.push(data)
    if (type === 'IEND') {
      ended = true
      break
    }
    offset += 12 + size
  }
  const stride = width * channels
  const size = (stride + 1) * height
  const bytes = inflateSync(Buffer.concat(parts), { maxOutputLength: size })
  if (!ended || bytes.length !== size) throw Error('truncated PNG')
  const rgba = Buffer.alloc(width * height * 4)
  for (let row = 0; row < height; row++) {
    const start = row * (stride + 1) + 1
    const filter = bytes[start - 1]
    if (filter > 4) throw Error('invalid PNG row filter')
    for (let index = 0; index < stride; index++) {
      const pos = start + index
      const left = index >= channels ? bytes[pos - channels] : 0
      const up = row ? bytes[pos - stride - 1] : 0
      const diagonal = row && index >= channels ? bytes[pos - stride - 1 - channels] : 0
      const predictor = filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? up :
        filter === 3 ? (left + up) >> 1 : paeth(left, up, diagonal)
      bytes[pos] += predictor
    }
    for (let column = 0; column < width; column++) {
      const src = start + column * channels
      const dest = (row * width + column) * 4
      rgba[dest] = bytes[src]
      rgba[dest + 1] = bytes[src + 1]
      rgba[dest + 2] = bytes[src + 2]
      rgba[dest + 3] = channels === 4 ? bytes[src + 3] : 255
    }
  }
  return { width, height, rgba, pixel(column, row) {
    const offset = (row * width + column) * 4
    return [...rgba.subarray(offset, offset + 4)]
  } }
}
