import { crc32, inflateSync } from 'node:zlib'
import { setTimeout as delay } from 'node:timers/promises'
import { browserRecipe } from '../../distribution/runtime/recipe.mjs'
import { decodePNG } from '../host/png.mjs'
import { rank } from '../stage3d/photometry.mjs'

export const frames = Array.from({ length:360 },(_,frame) => frame)
export const repeated = [270,0,209,210,269,270,270,359,0]
export const short = [0,34,60,90,117,134,151,164,165,209,210,211,238,257,269,270,271,313,345,359]

export function captureRecipe() {
  const recipe = browserRecipe()
  recipe.flags.push('--disable-frame-rate-limit','--disable-gpu-vsync')
  return recipe
}

export function decodeFrame(png) {
  if (png.readUInt32BE(16) !== 1920 || png.readUInt32BE(20) !== 1080) throw Error('expected full HD page')
  if (png.readBigUInt64BE() !== 0x89504e470d0a1a0an || png.readUInt32BE(24) !== 0x08020000 || png[28]) {
    return decodePNG(png).rgba
  }
  const parts = []
  for (let offset = 8; offset < png.length;) {
    const size = png.readUInt32BE(offset), end = offset + 8 + size
    if (crc32(png.subarray(offset + 4,end)) !== png.readUInt32BE(end)) throw Error('bad PNG checksum')
    if (png.readUInt32BE(offset + 4) === 0x49444154) parts.push(png.subarray(offset + 8,end))
    offset = end + 4
  }
  if (png.toString('ascii',-8 + png.length,png.length - 4) !== 'IEND') throw Error('incomplete PNG')
  const stride = 1920 * 3 + 1, length = 1080 * stride
  const bytes = inflateSync(Buffer.concat(parts), { chunkSize: length + 1, maxOutputLength: length })
  if (bytes.length !== length) throw Error('short PNG frame')
  const rgba = Buffer.allocUnsafe(1920 * 1080 * 4)
  const pixels = new Uint32Array(rgba.buffer,rgba.byteOffset,1920 * 1080)
  let dest = 0
  for (let row = 0; row < 1080; row++) {
    const start = row * stride
    if (bytes[start] !== 2 && (row || bytes[start])) return decodePNG(png).rgba
    for (let pos = start + 1; pos < start + stride; pos += 3) {
      const up = row ? pixels[dest - 1920] : 0
      const red = bytes[pos] + up & 255
      const green = (bytes[pos + 1] << 8) + up & 65280
      const blue = (bytes[pos + 2] << 16) + up & 16711680
      pixels[dest++] = 0xff000000 | blue | green | red
    }
  }
  return rgba
}

export function receiver(capacity = 2) {
  const pending = []
  let count = 0, highWater = 0, waits = 0, blockedMs = 0, completed = 0
  async function accept(rgba, pause = 0) {
    if (rgba.length !== 8294400) throw Error('incomplete output')
    if (pending.length >= capacity) {
      const start = performance.now()
      waits++
      await pending[0]
      blockedMs += performance.now() - start
    }
    const sequence = ++count
    const consumed = (pending.at(-1) ?? Promise.resolve()).then(async () => {
      if (pause) await delay(pause)
      if (rgba[3] !== 255 || rgba.at(-1) !== 255 || ++completed !== sequence) throw Error('bad delivery')
      pending.shift()
    })
    pending.push(consumed)
    highWater = Math.max(highWater,pending.length)
  }
  return { accept, async drain() {
    await Promise.all(pending)
    return { count, completed, capacity, highWater, waits, blockedMs, pending:pending.length }
  } }
}

export function summarize(rows) {
  const segments = {
    normal: frame => frame < 90 || frame >= 165 && frame < 209 || frame > 270,
    push: frame => frame >= 90 && frame < 165,
    page: frame => frame >= 210 && frame < 270,
    cuts: frame => [209,210,269,270].includes(frame),
    all: () => true
  }
  return Object.fromEntries(Object.entries(segments).map(([name,include]) => {
    const times = rows.filter(row => include(row.frame)).map(row => row.ms)
    if (!times.length) throw Error(`empty segment ${name}`)
    return [name,{ count:times.length, mean:times.reduce((sum,value) => sum + value,0) / times.length,
      p95:rank(times,.95), max:Math.max(...times) }]
  }))
}

export function budget(segments, mode) {
  return Object.values(segments).every(({ mean,p95 }) => mode === 'preview' ? p95 <= 32 : p95 <= 120 && mean <= 100)
}

export async function present(session, frame, sink, pause) {
  const start = performance.now()
  const { state,sync,png } = await session.capture(frame)
  const captured = performance.now()
  const rgba = decodeFrame(png)
  await sink.accept(rgba,pause)
  const end = performance.now()
  if (sync.n !== frame || state.n !== frame || state.losses) throw Error(`frame mismatch ${frame}`)
  return { state, rgba, png, row:{ frame, ms:end-start, captureMs:captured-start, bytes:png.length } }
}

export async function preview(session, sequence) {
  const rows = []
  for (const frame of sequence) {
    const start = performance.now()
    const response = await session.evaluate(`bridge.seek(${frame}).then(({sync,state}) => {
      bridge.confirm(sync)
      return [state.n,state.losses]
    })`)
    rows.push({ frame, ms:performance.now() - start })
    if (response[0] !== frame || response[1]) throw Error(`preview mismatch ${frame}`)
  }
  return rows
}
