import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { bundle } from '../../web/build/bundle.mjs'
import { prepareOnDemandOptions, withBrowser } from '../../web/host/cdp.mjs'
import { evidenceProject } from '../../web/stage3d-core/evaluate/frame.mjs'
import { png } from '../stage3d/paper_fixture.mjs'
import { decodePNG } from './png.mjs'
import { spatialFixture } from './space_fixture.mjs'

const CLIP_URI = 'asset://work/hd-screen'
const W = 1920, H = 1080
const REDACTION = [72, 22, 236, 42]

// Crisp 1920x1080 RGB8 dashboard / code-profiler screen recording generator.
function buildHdScreenFrame(variantIndex) {
  const rgb = Buffer.alloc(W * H * 3)
  const fill = (x0, y0, rw, rh, [r, g, b]) => {
    const x1 = Math.min(W, Math.max(0, Math.round(x0 + rw)))
    const y1 = Math.min(H, Math.max(0, Math.round(y0 + rh)))
    const sx = Math.max(0, Math.round(x0))
    const sy = Math.max(0, Math.round(y0))
    for (let y = sy; y < y1; y++) {
      let off = (y * W + sx) * 3
      for (let x = sx; x < x1; x++) {
        rgb[off++] = r
        rgb[off++] = g
        rgb[off++] = b
      }
    }
  }
  const stroke = (x0, y0, rw, rh, t, color) => {
    fill(x0, y0, rw, t, color)
    fill(x0, y0 + rh - t, rw, t, color)
    fill(x0, y0, t, rh, color)
    fill(x0 + rw - t, y0, t, rh, color)
  }

  // Dark IDE / observability canvas
  fill(0, 0, W, H, [15, 23, 35])
  // Top toolbar & sidebar chrome
  fill(0, 0, W, 84, [21, 32, 48])
  fill(0, 84, W, 2, [45, 68, 96])
  fill(0, 86, 300, H - 86, [18, 28, 42])
  fill(300, 86, 2, H - 86, [38, 58, 84])

  // Sidebar items
  for (let i = 0; i < 9; i++) {
    const active = i === 2
    fill(26, 124 + i * 68, 248, 48, active ? [32, 62, 86] : [24, 38, 56])
    fill(42, 142 + i * 68, active ? 172 : 120 + (i % 3) * 30, 12, active ? [116, 214, 192] : [92, 118, 148])
  }

  // Main upper-left code / trace card (ROI 1 target area: x 360..1120, y 140..560)
  fill(360, 140, 760, 420, [20, 31, 47])
  stroke(360, 140, 760, 420, 2, [56, 84, 116])
  fill(360, 140, 760, 50, [28, 44, 66])
  // Code syntax bars inside card
  const lineColors = [
    [130, 170, 255], [195, 232, 141], [255, 203, 107],
    [247, 140, 108], [137, 221, 255], [199, 146, 234],
  ]
  for (let row = 0; row < 10; row++) {
    const ly = 214 + row * 32
    fill(386, ly + 4, 28, 12, [78, 102, 130]) // line number
    const highlightRow = row === 3
    if (highlightRow) fill(426, ly - 4, 664, 28, [44, 58, 48])
    let cx = 436
    for (let tok = 0; tok < 4; tok++) {
      const tw = 70 + ((row * 37 + tok * 53) % 110)
      fill(cx, ly + 2, tw, 14, lineColors[(row + tok) % lineColors.length])
      cx += tw + 16
      if (cx > 1030) break
    }
  }

  // Fine 2px micro-grid inside ROI 1 at (976, 318) so ROI 1 loupe magnifies razor-sharp in-viewport detail!
  fill(946, 294, 60, 48, [16, 26, 42])
  stroke(946, 294, 60, 48, 2, [255, 202, 84])
  for (let dy = -16; dy <= 16; dy += 6) fill(952, 318 + dy, 48, 2, dy === 0 ? [255, 202, 84] : [88, 199, 169])
  for (let dx = -20; dx <= 20; dx += 8) fill(976 + dx, 300, 2, 36, dx === 0 ? [239, 91, 71] : [90, 180, 248])

  // High-frequency 2px HD sharpness calibration stripes at top-center (x 600..760, y 154..176)
  // A 640px blurry downscale would destroy alternating 2px high-contrast stripes!
  for (let x = 600; x < 760; x += 4) {
    fill(x, 154, 2, 22, [242, 248, 255])
    fill(x + 2, 154, 2, 22, [18, 28, 44])
  }

  // Right-side telemetry / latency panel (ROI 2 + Loupe target area: x 1160..1820, y 140..560)
  fill(1160, 140, 660, 420, [20, 31, 47])
  stroke(1160, 140, 660, 420, 2, [56, 84, 116])
  fill(1160, 140, 660, 50, [28, 44, 66])

  // Bar chart with frame-dependent animated playhead & values
  for (let b = 0; b < 14; b++) {
    const bx = 1196 + b * 42
    const phase = (b + variantIndex) % 14
    const bh = 60 + ((b * 47 + variantIndex * 19) % 210)
    const isPeak = b === 7
    const barColor = isPeak ? [239, 98, 74] : phase === 0 ? [255, 202, 84] : [68, 174, 154]
    fill(bx, 520 - bh, 26, bh, barColor)
  }
  // Fine 2px optical detail pattern around loupe target (1490, 330) so loupe magnifies crisp detail!
  fill(1454, 294, 72, 72, [14, 24, 38])
  stroke(1454, 294, 72, 72, 2, [120, 220, 200])
  for (let dy = -26; dy <= 26; dy += 6) {
    fill(1462, 330 + dy, 56, 2, dy === 0 ? [255, 210, 90] : [90, 180, 245])
  }
  for (let dx = -24; dx <= 24; dx += 8) {
    fill(1490 + dx, 304, 2, 52, dx === 0 ? [255, 95, 85] : [68, 198, 165])
  }

  // Lower timeline scrubber strip (y 600..780) with moving frame cursor
  fill(360, 600, 1460, 172, [20, 31, 47])
  stroke(360, 600, 1460, 172, 2, [56, 84, 116])
  for (let tick = 0; tick < 24; tick++) {
    fill(390 + tick * 58, 636, 2, 108, [40, 62, 88])
  }
  const cursorX = 400 + variantIndex * 110
  fill(390, 686, 1380, 14, [34, 52, 74])
  fill(390, 686, Math.max(24, cursorX - 390), 14, [88, 199, 169])
  fill(cursorX, 624, 6, 132, [255, 202, 84])

  // Exact high-contrast fiducial crosshair at box/step anchor (436, 306) and arrow target (740, 320)
  fill(434, 304, 5, 5, [0, 255, 255])
  fill(738, 318, 5, 5, [255, 0, 255])

  // Burn in redaction rectangle (#192031)
  fill(REDACTION[0], REDACTION[1], REDACTION[2], REDACTION[3], [0x19, 0x20, 0x31])

  return png(W, H, rgb, 2)
}

function buildHdV2ClipPack(totalFrames = 180, uniqueCount = 12) {
  const palette = []
  const assets = {}
  for (let i = 0; i < uniqueCount; i++) {
    const bytes = buildHdScreenFrame(i)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const uri = `${CLIP_URI}/frame-${sha256}`
    palette.push({ uri, sha256 })
    assets[uri] = { kind: 'png', sha256, size: bytes.length, base64: bytes.toString('base64') }
  }
  const frameRefs = Array.from({ length: totalFrames }, (_, idx) => Math.floor(idx * uniqueCount / totalFrames))
  const clip = {
    schema: 'EvidenceClip/v2',
    source: 'Profiler HD 04',
    recordedDate: '2025-11-24',
    muted: true,
    fps: 30,
    width: W,
    height: H,
    frames: totalFrames,
    redactions: [REDACTION],
    storage: 'frame-pack',
    palette,
    frameRefs,
  }
  const manifestBytes = Buffer.from(JSON.stringify(clip))
  assets[CLIP_URI] = { kind: 'json', base64: manifestBytes.toString('base64') }
  return { clip, assets }
}

function composeContactSheet(tiles, cols = 2) {
  const rows = Math.ceil(tiles.length / cols)
  const tileW = 960, tileH = 540
  const sheetW = tileW * cols, sheetH = tileH * rows
  const out = Buffer.alloc(sheetW * sheetH * 3)
  tiles.forEach((pngBuf, idx) => {
    const decoded = decodePNG(pngBuf)
    const gx = (idx % cols) * tileW
    const gy = Math.floor(idx / cols) * tileH
    for (let y = 0; y < tileH; y++) {
      const sy = Math.min(decoded.height - 1, Math.floor(y * decoded.height / tileH))
      for (let x = 0; x < tileW; x++) {
        const sx = Math.min(decoded.width - 1, Math.floor(x * decoded.width / tileW))
        const srcOff = (sy * decoded.width + sx) * 4
        const dstOff = ((gy + y) * sheetW + (gx + x)) * 3
        out[dstOff] = decoded.rgba[srcOff]
        out[dstOff + 1] = decoded.rgba[srcOff + 1]
        out[dstOff + 2] = decoded.rgba[srcOff + 2]
      }
    }
  })
  return png(sheetW, sheetH, out, 2)
}

test('HD EvidenceClip/v2 on-demand CDP direct output, ROI pan/zoom, spotlight, and 6 pixel-locked annotations', async () => {
  const { code } = await bundle()
  const { clip, assets: clipAssets } = buildHdV2ClipPack(180, 12)
  const rawFramePackBytes = Object.entries(clipAssets)
    .filter(([u]) => u !== CLIP_URI)
    .reduce((sum, [, a]) => sum + a.base64.length, 0)

  const pageSpec = {
    type: 'evidence-inset',
    layout: 'full',
    uri: CLIP_URI,
    title: 'HD Frame-Pack · 1920×1080',
    keys: [
      { frame: 0, sourceFrame: 0 },
      { frame: 48, sourceFrame: 72 }, // 1.5x play-in
      { frame: 72, sourceFrame: 72 }, // freeze-frame during detailed 6-annotation inspection (f64!)
      { frame: 86, sourceFrame: 30 }, // reverse playback (-3x) while panning to ROI 2 (f80!)
      { frame: 96, sourceFrame: 90 }, // fast-forward return (f92!)
    ],
    camera: [
      { frame: 0, zoom: 1, ease: 'linear' },
      { frame: 18, zoom: 1, ease: 'quintic' },
      { frame: 42, roi: [340, 120, 960, 540], ease: 'smoothstep', dim: 0.42 }, // 2.0x exact ROI 1
      { frame: 72, roi: [340, 120, 960, 540], ease: 'smoothstep', dim: 0.42 },
      { frame: 80, focus: [1490, 340], zoom: 2.5, ease: 'smoothstep', dim: 0.35 }, // 2.5x pan to ROI 2
      { frame: 92, zoom: 1, ease: 'smoothstep' },
    ],
    spotlights: [
      {
        id: 'codeSpot',
        span: [22, 74],
        shape: 'rect',
        rect: [360, 140, 760, 420],
        dim: 0.56,
        borderColor: '#ffca54',
        borderWidth: 3,
      },
      {
        id: 'peakSpot',
        span: [74, 90],
        shape: 'circle',
        center: [1490, 330],
        radius: 150,
        dim: 0.54,
        borderColor: '#58c7a9',
        borderWidth: 3,
      },
    ],
    annotations: [
      {
        id: 'hotLine',
        kind: 'box',
        span: [22, 74],
        rect: [426, 306, 664, 28],
        style: 'corners',
        color: '#ffca54',
        lineWidth: 4,
        label: 'Hot Path L4',
      },
      {
        id: 'tokenRing',
        kind: 'circle',
        span: [52, 74],
        center: [976, 318],
        radius: 36,
        style: 'pulse',
        color: '#58c7a9',
        lineWidth: 4,
      },
      {
        id: 'peakRing',
        kind: 'circle',
        span: [74, 90],
        center: [1490, 330],
        radius: 44,
        style: 'pulse',
        color: '#58c7a9',
        lineWidth: 4,
        label: 'Peak 1490,330',
      },
      {
        id: 'traceArrow',
        kind: 'arrow',
        span: [24, 74],
        from: [600, 456],
        to: [740, 334],
        curve: 0.22,
        headSize: 20,
        color: '#ff7b54',
        lineWidth: 5,
      },
      {
        id: 'freezeNote',
        kind: 'callout',
        span: [54, 74],
        anchor: [740, 320],
        offset: [48, 86],
        text: 'Freeze + 2.0x ROI Zoom',
        detail: 'Zero drift · Video pixel locked',
        color: '#58c7a9',
      },
      {
        id: 'roiLoupe',
        kind: 'loupe',
        span: [56, 74],
        target: [976, 318],
        sourceRadius: 34,
        magnification: 2.8,
        displayRadius: 112,
        position: [1580, 310],
        crosshair: true,
        color: '#5ab4f8',
        label: 'HD 2.8x Loupe',
      },
      {
        id: 'peakLoupe',
        kind: 'loupe',
        span: [74, 90],
        target: [1490, 330],
        sourceRadius: 38,
        magnification: 2.8,
        displayRadius: 118,
        offset: [-310, -24],
        crosshair: true,
        color: '#5ab4f8',
        label: 'HD 2.8x Loupe',
      },
      {
        id: 'stepOne',
        kind: 'step-badge',
        span: [22, 74],
        anchor: [426, 306],
        placement: 'top-left',
        step: 1,
        color: '#ef5b47',
        label: 'Inspect Line',
      },
      {
        id: 'stepTwo',
        kind: 'step-badge',
        span: [74, 90],
        anchor: [1454, 286],
        placement: 'top-right',
        step: 2,
        color: '#ef5b47',
        label: 'Reverse Check',
      },
    ],
  }

  const { plan, pack } = spatialFixture({
    videoOpening: true,
    change(r, assets) {
      r.pages.one = pageSpec
      Object.assign(assets, clipAssets)
    },
  })

  // Render at full native 1920x1080 HD!
  const hdPlan = {
    ...plan,
    width: 1920,
    height: 1080,
    edit: [
      { ...plan.edit[0], span: [0, 96] },
      { ...plan.edit[1], span: [96, 360], via: undefined },
    ],
  }

  // Verify CDP mountPage payload stripping: huge HD frame pack must NOT bloat mountOptions!
  const { mountOptions, deferredStore } = prepareOnDemandOptions({ bundle: pack })
  assert.ok(deferredStore && deferredStore.size === 12, 'all 12 unique HD frames offloaded on-demand')
  const slimPayloadBytes = JSON.stringify(mountOptions.bundle.assets).length
  assert.ok(rawFramePackBytes > 250_000, `expected raw HD frame pack > 250 KB, got ${rawFramePackBytes}`)
  assert.ok(slimPayloadBytes < rawFramePackBytes * 0.25, `expected slim CDP payload << raw (${slimPayloadBytes} vs ${rawFramePackBytes})`)

  const keyFrames = [0, 30, 64, 80, 92]
  const captures = new Map()

  await withBrowser(async open => {
    await open(code, hdPlan, { bundle: pack, opening: true }, async ({ capture, evaluate, initial, evidence }) => {
      // J1: single Three.js WebGL2 context, hardware GPU, zero <video>/<audio>/<iframe>
      assert.equal(initial.identity.contexts, 1)
      assert.equal(evidence.hardware, true)
      const mediaCount = await evaluate(`document.querySelectorAll('video,audio,iframe').length`)
      assert.equal(mediaCount, 0, 'zero <video>/<audio>/<iframe> elements')
      const canvasCount = await evaluate(`document.querySelectorAll('canvas').length`)
      assert.equal(canvasCount, 1, 'single WebGL2 canvas')

      for (const n of keyFrames) {
        const { png: pngBuf, state } = await capture(n)
        captures.set(n, { png: pngBuf, state, decoded: decodePNG(pngBuf) })
      }

      // Frame 0: HD 1920x1080 sharpness (alternating 2px stripes survive without 640px blur) + redaction burn-in
      const f0 = captures.get(0)
      assert.equal(f0.state.page.evidence.schema, 'EvidenceClip/v2')
      assert.equal(f0.state.page.evidence.camera.zoom, 1)
      assert.deepEqual(f0.decoded.pixel(600, 162).slice(0, 3), [242, 248, 255], 'HD 2px light stripe crisp at 1:1')
      assert.deepEqual(f0.decoded.pixel(602, 162).slice(0, 3), [18, 28, 44], 'HD 2px dark stripe crisp at 1:1')
      assert.deepEqual(f0.decoded.pixel(120, 40).slice(0, 3), [0x19, 0x20, 0x31], 'redaction pixel burned in')

      // Frame 30: mid-zoom transition — verify zero drift between camera projection and annotation anchors
      const f30 = captures.get(30)
      const cam30 = f30.state.page.evidence.camera
      assert.ok(cam30.zoom > 1.1 && cam30.zoom < 1.95, `expected mid-zoom at f30, got ${cam30.zoom}`)
      const step1Mid = f30.state.page.evidence.activeAnnotations.find(a => a.id === 'stepOne')
      const expectedMid = evidenceProject(cam30, 426, 306)
      assert.ok(Math.hypot(step1Mid.anchorScreen[0] - expectedMid[0], step1Mid.anchorScreen[1] - expectedMid[1]) < 1e-6)

      // Frame 64: settled 2.0x ROI zoom + freeze-frame + spotlight dimming + all 6 annotation kinds
      const f64 = captures.get(64)
      const ev64 = f64.state.page.evidence
      assert.equal(ev64.playbackMode, 'freeze')
      assert.equal(ev64.sourceFrame, 72)
      assert.ok(Math.abs(ev64.camera.zoom - 2) < 1e-6, `expected 2x zoom at f64, got ${ev64.camera.zoom}`)
      assert.equal(ev64.activeSpotlights.length, 1)
      assert.deepEqual(
        ev64.activeAnnotations.map(a => a.kind).sort(),
        ['arrow', 'box', 'callout', 'circle', 'loupe', 'step-badge']
      )
      // Verify step-badge #1 (placement top-left -> offset -16,-16) lands at exact projected pixel
      const [s1x, s1y] = evidenceProject(ev64.camera, 426, 306)
      const badgePx = f64.decoded.pixel(Math.round(s1x - 16), Math.round(s1y - 26))
      assert.ok(badgePx[0] > 200 && badgePx[1] < 130 && badgePx[2] < 110,
        `expected coral step-badge pixel near projected (${s1x - 16},${s1y - 26}), got ${badgePx}`)
      // Verify spotlight dimming darkens pixels outside [360,140,760,420] compared to inside
      const outside = f64.decoded.pixel(18, 220) // x < 360 in video space -> dimmed!
      assert.ok(outside[0] < 15 && outside[1] < 20, `expected dimmed outside pixel, got ${outside}`)

      // Frame 80: panned to 2.5x focus on right panel during reverse playback!
      const f80 = captures.get(80)
      const ev80 = f80.state.page.evidence
      assert.equal(ev80.playbackMode, 'reverse')
      assert.ok(ev80.speed < 0)
      assert.ok(Math.abs(ev80.camera.zoom - 2.5) < 1e-6)
      const [p2x, p2y] = evidenceProject(ev80.camera, 1490, 330)
      // Camera focus is (1490, 340) at 2.5x -> (1490, 330) projects to exact (960, 540 - 10*2.5) = (960, 515)
      assert.ok(Math.hypot(p2x - 960, p2y - 515) < 1e-6, `expected exact projection (960,515), got (${p2x},${p2y})`)
      const [s2x, s2y] = evidenceProject(ev80.camera, 1454, 286)
      const step2Px = f80.decoded.pixel(Math.round(s2x + 16), Math.round(s2y - 26))
      assert.ok(step2Px[0] > 200 && step2Px[1] < 130, `expected step-badge #2 zero-drift at (${s2x + 16},${s2y - 26}), got ${step2Px}`)

      // Frame 92: zoomed back out during fast-forward (speed > 1)
      const f92 = captures.get(92)
      assert.equal(f92.state.page.evidence.playbackMode, 'speed')
      assert.ok(f92.state.page.evidence.speed > 1)
      assert.equal(f92.state.page.evidence.camera.zoom, 1)

      // J3: out-of-order random seek produces byte-identical RGBA
      for (const n of [80, 0, 64, 92, 30, 64]) {
        const { png: again } = await capture(n)
        assert.ok(captures.get(n).decoded.rgba.equals(decodePNG(again).rgba), `out-of-order pixel mismatch at f${n}`)
      }
    })

    // Cold-start seek into middle freeze+zoom+annotations frame must match byte-for-byte
    await open(code, hdPlan, { bundle: pack, opening: true }, async ({ capture }) => {
      for (const n of [64, 80]) {
        const { png: coldPng } = await capture(n)
        assert.ok(captures.get(n).decoded.rgba.equals(decodePNG(coldPng).rgba), `cold seek mismatch at f${n}`)
      }
    })
  })

  if (process.env.B121_REVIEW) {
    const out = process.env.B121_REVIEW
    mkdirSync(out, { recursive: true })
    writeFileSync(join(out, 'f000-hd-overview.png'), captures.get(0).png)
    writeFileSync(join(out, 'f030-mid-zoom-zero-drift.png'), captures.get(30).png)
    writeFileSync(join(out, 'f064-freeze-spotlight-annotations.png'), captures.get(64).png)
    writeFileSync(join(out, 'f080-pan-zoom-2.5x-reverse.png'), captures.get(80).png)
    writeFileSync(join(out, 'f092-fast-forward-return.png'), captures.get(92).png)
    const sheet = composeContactSheet([
      captures.get(0).png,
      captures.get(30).png,
      captures.get(64).png,
      captures.get(80).png,
    ], 2)
    writeFileSync(join(out, 'contact-sheet-2x2.png'), sheet)
  }
})

test('legacy EvidenceClip/v1 inset honors explicit fit="cover" without camera or annotations', async () => {
  const { code } = await bundle()
  const v1W = 320, v1H = 240
  const coral = [240, 88, 64]
  const rgb = Buffer.alloc(v1W * v1H * 3)
  for (let i = 0; i < rgb.length; i += 3) {
    rgb[i] = coral[0]; rgb[i + 1] = coral[1]; rgb[i + 2] = coral[2]
  }
  const tileBytes = png(v1W, v1H, rgb, 2)
  const tileSha = createHash('sha256').update(tileBytes).digest('hex')
  const v1Uri = 'asset://work/legacy-v1-fit'
  const tileUri = `${v1Uri}/tile-000.png`
  const clipBytes = Buffer.from(JSON.stringify({
    schema: 'EvidenceClip/v1',
    source: 'Lab Capture',
    recordedDate: '2026-04-12',
    muted: true,
    fps: 30,
    width: v1W,
    height: v1H,
    frames: 1,
    redactions: [],
    tiles: [{ uri: tileUri, sha256: tileSha, first: 0, count: 1, cols: 1, rows: 1 }],
  }))
  const makeFixture = fit => {
    const { plan, pack } = spatialFixture({
      videoOpening: true,
      change(r, assets) {
        r.pages.one = {
          type: 'evidence-inset',
          layout: 'inset',
          bounds: [1120, 100, 700, 420],
          uri: v1Uri,
          title: 'Legacy Inset Fit',
          ...(fit ? { fit } : {}),
        }
        assets[v1Uri] = { kind: 'json', base64: clipBytes.toString('base64') }
        assets[tileUri] = { kind: 'png', base64: tileBytes.toString('base64') }
      },
    })
    return {
      pack,
      plan: {
        ...plan,
        width: 1920,
        height: 1080,
      },
    }
  }

  await withBrowser(async open => {
    // Capture at frame 64 (after 2s opening hook ends). Viewport is [1130, 110, 680, 360]. For 320x240:
    // - default contain: scale=1.5, drawn x=1230..1710 -> (1160,290) is dark inset background
    // - explicit cover:  scale=2.125, drawn x=1130..1810 (680px wide) -> (1160,290) & (1780,290) are coral
    const contain = makeFixture(undefined)
    await open(code, contain.plan, { bundle: contain.pack, opening: true }, async ({ capture }) => {
      const { png: pngBuf, state } = await capture(64)
      const img = decodePNG(pngBuf)
      assert.equal(state.page.evidence.schema, 'EvidenceClip/v1')
      assert.ok(Math.abs(state.page.evidence.camera.scale - 1.5) < 1e-6)
      assert.deepEqual(img.pixel(1470, 290).slice(0, 3), coral, 'contain center draws v1 frame')
      const margin = img.pixel(1160, 290).slice(0, 3)
      assert.ok(margin[0] < 60 && margin[1] < 60, `contain left letterbox stays dark, got ${margin}`)
    })

    const cover = makeFixture('cover')
    await open(code, cover.plan, { bundle: cover.pack, opening: true }, async ({ capture }) => {
      const { png: pngBuf, state } = await capture(64)
      const img = decodePNG(pngBuf)
      assert.equal(state.page.evidence.schema, 'EvidenceClip/v1')
      assert.ok(Math.abs(state.page.evidence.camera.scale - 2.125) < 1e-6)
      assert.equal(Math.round(v1W * state.page.evidence.camera.scale), 680)
      assert.deepEqual(img.pixel(1160, 290).slice(0, 3), coral, 'cover fills left edge of 680px viewport')
      assert.deepEqual(img.pixel(1780, 290).slice(0, 3), coral, 'cover fills right edge of 680px viewport')
      const belowViewport = img.pixel(1470, 485).slice(0, 3)
      assert.ok(belowViewport[0] < 60, `cover clips cleanly above provenance bar, got ${belowViewport}`)
    })
  })
})
