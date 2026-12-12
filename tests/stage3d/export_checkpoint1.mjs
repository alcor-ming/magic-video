import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { crc32 } from 'node:zlib'
import { withBrowser } from '../../web/host/cdp.mjs'
import { bundleStage } from '../../web/stage3d-core/render/bundle.mjs'
import { decodePNG } from '../host/png.mjs'

const publicRoot = resolve(import.meta.dirname, '../../packs/public')
const forbidden = /https?:|file:|\/Users\/|\/Volumes\/|[A-Z]:[\\/]|\.studio|vault\/|private\/|magic-video\/works\/|\/works\/\d+|EXIF|xmpmeta|thumbnail|git-lfs/i
const width = 1920, height = 1080
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length
const p95 = values => values.toSorted((first, second) => first - second)[Math.ceil(.95 * values.length) - 1]

function scanPublic(directory, artwork) {
  if (!lstatSync(directory).isDirectory()) throw Error('expected real public directory')
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      scanPublic(path, artwork)
      continue
    }
    if (!entry.isFile()) throw Error(`symlink or special file in public tree: ${path}`)
    if (path === artwork) continue
    const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path))
    if (text.includes('\0') || forbidden.test(text.replaceAll('\\', '/'))) {
      throw Error(`public file references external data or contains binary data: ${path}`)
    }
  }
}

function checkPNG(png) {
  if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw Error('invalid PNG signature')
  let offset = 8
  for (const chunk of ['IHDR', 'IDAT', 'IEND']) {
    if (offset + 12 > png.length || png.toString('latin1', offset + 4, offset + 8) !== chunk) {
      throw Error(`expected only ${chunk}`)
    }
    const length = png.readUInt32BE(offset)
    const end = offset + 8 + length
    if (end + 4 > png.length || (chunk === 'IHDR' ? length !== 13 : chunk === 'IDAT' ? !length : length !== 0)) {
      throw Error(`invalid ${chunk} length`)
    }
    if (crc32(png.subarray(offset + 4, end)) !== png.readUInt32BE(end)) throw Error(`invalid ${chunk} CRC`)
    offset = end + 4
  }
  if (offset !== png.length || png[25] !== 6) throw Error('non-RGBA or trailing payload')
}

export function admit(root = publicRoot) {
  const assets = join(root, 'assets/lantern')
  scanPublic(root, join(assets, 'paper-host.png'))
  const files = readdirSync(assets, { withFileTypes: true })
  if (files.some(item => !item.isFile()) ||
      files.map(item => item.name).sort().join() !== 'draw-host.mjs,manifest.json,paper-host.png,sleeve.mjs,theatre.mjs') {
    throw Error('public asset list')
  }
  const manifest = JSON.parse(readFileSync(join(assets, 'manifest.json')))
  const recipes = { 'window-theatre': 'theatre.mjs', 'red-lantern': 'theatre.mjs',
    'reference-chart': 'theatre.mjs', 'host-sleeve': 'sleeve.mjs' }
  if (manifest.procedural.map(item => item.id).join() !== Object.keys(recipes).join() ||
      manifest.procedural.some(item => item.origin !== 'synthetic' || item.recipe !== recipes[item.id]) ||
      manifest.procedural[1].thickness !== .004 || manifest.procedural[3].source !== 'paper-host.png') {
    throw Error('unapproved recipe')
  }
  const [art] = manifest.assets
  if (manifest.schema !== 'LanternPublicArt/v1' || manifest.assets.length !== 1 || art.origin !== 'synthetic' ||
      art.file !== 'paper-host.png' || art.recipe !== 'draw-host.mjs' || art.format !== 'sRGB straight RGBA8') {
    throw Error('unapproved paper')
  }
  const png = readFileSync(join(assets, art.file))
  checkPNG(png)
  if (typeof art.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(art.sha256) ||
      createHash('sha256').update(png).digest('hex') !== art.sha256) {
    throw Error('paper-host.png SHA-256 mismatch')
  }
  const image = decodePNG(png)
  if (image.width !== art.width || image.height !== art.height) throw Error('asset size mismatch')
  return { art, image, bytes: png.length }
}

function shadowEvidence(projected, source) {
  function sample(column, row) {
    const groundX = (column - 512) * .001 - (1480 - row) * .00072
    const groundZ = (1480 - row) * .0011
    const left = Math.floor(width / 2 + (groundX + .5) * height / 1.82)
    const top = Math.floor(height / 2 + (groundZ - .8) * height / 1.82)
    return projected.rgba[4 * (top * width + left)]
  }
  const clear = sample(58, 465), solid = sample(465, 458)
  let intersection = 0, union = 0, hair = 0, visibleHair = 0
  const alpha = (column, row) => source.rgba[(row * source.width + column) * 4 + 3]
  for (let row = 10; row < 1460; row += 2) {
    for (let column = 10; column < source.width - 10; column += 2) {
      const value = sample(column + .5, row + .5)
      const expected = alpha(column, row) >= 128
      const actual = value < (clear + solid) / 2
      if (expected && actual) intersection++
      if (expected || actual) union++
      if (expected && row < 670 && alpha(column - 4, row) === 0 && alpha(column + 4, row) === 0) {
        hair++
        if (value < clear - 2) visibleHair++
      }
    }
  }
  return { clear, solid, sleeve: sample(212, 733), lantern: sample(912, 742), sleeveHole: sample(286, 788),
    handleHole: sample(914, 600), silhouetteIoU: intersection / union, hair, visibleHair }
}

function contactEvidence(shot, disabled) {
  const { feet, contactY } = shot.state
  const actual = decodePNG(shot.png), bare = decodePNG(disabled.png)
  const darkness = feet.map(([horizontal, vertical]) => {
    let sum = 0, count = 0
    for (let row = Math.round(vertical) + 4; row <= Math.round(vertical) + 17; row++) {
      for (let column = Math.round(horizontal) - 90; column <= Math.round(horizontal) + 90; column++) {
        const index = 4 * (row * width + column) + 1
        sum += bare.rgba[index] - actual.rgba[index]
        count++
      }
    }
    return sum / count
  })
  return { feet, contactY, darkness }
}

function backgroundEvidence(black, white, saturated) {
  const linear = Float32Array.from({ length: 256 }, (_, value) => {
    const srgb = value / 255
    return srgb <= .04045 ? srgb / 12.92 : ((srgb + .055) / 1.055) ** 2.4
  })
  const levels = [0, 0, 0, 0, 0]
  const errors = []
  for (let offset = 0; offset < black.length; offset += 4) {
    const level = Math.round(4 * (linear[white[offset]] - linear[black[offset]]))
    levels[level]++
    if (level === 0 || level === 4) continue
    for (let channel = 0; channel < 3; channel++) {
      const index = offset + channel
      const expected = linear[black[index]] + level / 4 * linear[saturated[channel]]
      errors.push(Math.abs(linear[saturated[index]] - expected))
    }
  }
  return { uncoveredSamples: levels, linearErrorP95: p95(errors) }
}

function summary(rows, residualP95) {
  const motion = rows.filter(row => row.frame < 165)
  const still = rows.filter(row => row.frame >= 165)
  const errors = motion.map(row => row.areaError)
  const worst = motion.reduce((peak, row) => row.threeFrameP95 > peak.threeFrameP95 ? row : peak)
  const times = motion.map(row => row.renderMs)
  return { motion: { frames: motion.length, residualP95, coverageMAE: mean(motion.map(row => row.coverageMAE)),
    areaRMSE: Math.sqrt(mean(errors.map(error => error ** 2))), areaSpan: Math.max(...errors) - Math.min(...errors),
    worstThree: { start: worst.frame - 2, end: worst.frame, p95: worst.threeFrameP95 },
    newlyVisible: motion.reduce((sum, row) => sum + row.newPixels, 0),
    renderMs: { mean: mean(times), p95: p95(times), max: Math.max(...times) } },
  still: { frames: still.length, changedPixels: still.reduce((sum, row) => sum + row.changedPixels, 0) }, rows }
}

export function trackProcesses(evidence) {
  const ids = new Set([evidence.host.pid, evidence.system.pid])
  if (process.platform === 'darwin') {
    const processes = execFileSync('ps', ['-axo', 'pid=,ppid=,comm='], { encoding: 'utf8' })
      .trim().split('\n').map(line => line.trim().split(/\s+/, 2).map(Number))
    for (let before = 0; ids.size !== before;) {
      before = ids.size
      for (const [id, parent] of processes) if (ids.has(parent)) ids.add(id)
    }
  }
  return [...ids]
}

export function exists(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if (error.code === 'ESRCH') return false
    throw error
  }
}

export async function review(output, portable) {
  const { art, image, bytes } = admit()
  const { code, paper } = portable ?? await bundleStage(join(import.meta.dirname, 'stage.mjs'), image, art)
  const plan = { width, height, paper, frames: 210, fps: { p: 30, q: 1 } }
  const report = { width, height, art: { ...art, bytes, holes: paper.core.holes,
    coreTriangles: paper.core.indices.length / 3, fringeTriangles: paper.fringe.indices.length / 3,
    sideTriangles: paper.core.walls.length, mipBytes: paper.mips.reduce((sum, mip) => sum + mip.width * mip.height * 4, 0) },
  method: { reference: '8x8 box integration of straight source texels in linear light, fixed front projection',
    coverage: 'bilinear pullback of resolved coverage to alpha edge texel centres, area relative to reference',
    residual: 'absolute consecutive delta of reprojected linear Y error, pooled nearest-rank p95 at 0.0001 resolution',
    worstThree: 'max nearest-rank p95 of the sum of two consecutive absolute deltas over common samples',
    timing: 'performance.now, scene update through synchronous 1080p RGBA8 readback, excludes analysis and CDP, 3 warmups',
    static: 'all 1920x1080 RGBA pixels compared with frame 165' }, shots: {} }
  if (output) mkdirSync(output, { recursive: true })
  const processes = new Set()
  await withBrowser(async open => {
    for (const hardCut of [false, true]) {
      await open(code, plan, { hardCut }, async ({ evaluate, capture, evidence, initial }) => {
        const { gpu, identity, fbo, material } = initial
        const mode = hardCut ? 'hardCut' : 'a2c'
        async function save(shot, frame = 0) {
          const name = shot === 'zoom' ? `zoom-${hardCut ? 'hardcut-' : ''}${frame}` : shot
          const result = await capture(frame, { shot })
          if (output) writeFileSync(join(output, `${name}.png`), result.png)
          report.shots[name] = { frame, renderMs: result.state.renderMs, bytes: result.png.length }
          return result
        }
        if (!hardCut) {
          report.hardware = { renderer: gpu.renderer, adapter: evidence.system.devices[0].deviceString,
            backend: evidence.host.backend, chrome: evidence.host.version, verified: evidence.hardware,
            canvasMSAA: gpu.attributes.antialias, identity, fbo }
          report.id = await evaluate('bridge.inspectID()')
          const plates = []
          for (const shot of ['bg-black', 'bg-white', 'bg-saturated']) plates.push(decodePNG((await save(shot)).png).rgba)
          report.backgrounds = backgroundEvidence(...plates)
          await save('closeup-hair-holes')
          await save('oblique-backlit')
          report.shadow = shadowEvidence(decodePNG((await capture(0, { shot: 'shadow' })).png), image)
          for (const shot of ['feet-grounded', 'feet-lifted']) {
            report[shot] = contactEvidence(await save(shot), await capture(0, { shot, contact: false }))
          }
        }
        for (const frame of hardCut ? [140] : [90, 115, 140, 164]) await save('zoom', frame)
        await evaluate('(async () => { for(let frame=87;frame<90;frame++) await bridge.seek(frame,{measure:true}) })()')
        const rows = []
        for (let start = 90; start < 210; start += 15) {
          rows.push(...await evaluate(`bridge.measure(${start},${start + 15})`))
        }
        report[mode] = { material, ...summary(rows, await evaluate('bridge.residualP95()')) }
        for (const pid of trackProcesses(evidence)) processes.add(pid)
      })
    }
  })
  report.cleanup = { tracked: processes.size, remaining: [...processes].filter(exists) }
  if (output) writeFileSync(join(output, 'metrics.json'), JSON.stringify(report, null, 2) + '\n')
  return report
}

if (import.meta.main) {
  if (process.argv.length !== 3) throw Error('expected an output directory')
  const report = await review(resolve(process.argv[2]))
  console.log(JSON.stringify(report, (name, value) => name === 'rows' ? undefined : value, 2))
  if (report.cleanup.remaining.length) throw Error('headless shell still running')
}
