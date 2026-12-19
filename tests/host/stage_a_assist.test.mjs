import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { bundle } from '../../web/build/bundle.mjs'
import { withBrowser } from '../../web/host/cdp.mjs'
import { paperFixture, png } from '../stage3d/paper_fixture.mjs'
import { decodePNG } from './png.mjs'

const reviewDir = process.env.B120_REVIEW

function makeEvidenceClip(uri, frames = 24, w = 160, h = 90) {
  const cols = 6, rows = Math.ceil(frames / cols)
  const tileW = cols * w, tileH = rows * h
  const rgb = Buffer.alloc(tileW * tileH * 3)
  for (let f = 0; f < frames; f++) {
    const cx = (f % cols) * w, cy = Math.floor(f / cols) * h
    const barX = Math.floor((f / Math.max(1, frames - 1)) * (w - 28))
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 22, g = 46, b = 58
        if (y < 14) { r = 28; g = 92; b = 96 }
        else if (x >= 10 + barX && x < 28 + barX && y >= 26 && y < 68) { r = 242; g = 164; b = 68 }
        else if (y > 70 && x >= 10 && x < 10 + Math.floor(((f + 1) / frames) * (w - 20))) { r = 74; g = 204; b = 166 }
        else if (x % 24 === 0 || y % 18 === 0) { r = 34; g = 66; b = 80 }
        // Redaction box baked in top-right
        if (x >= 122 && x < 152 && y >= 18 && y < 32) { r = 25; g = 32; b = 49 }
        const off = ((cy + y) * tileW + (cx + x)) * 3
        rgb[off] = r; rgb[off + 1] = g; rgb[off + 2] = b
      }
    }
  }
  const tileBytes = png(tileW, tileH, rgb, 2)
  const sha256 = createHash('sha256').update(tileBytes).digest('hex')
  const tileUri = uri + '-tile-0'
  const manifest = {
    schema: 'EvidenceClip/v1',
    source: 'LAB BENCH 04',
    recordedDate: '2025-09-14',
    muted: true,
    fps: 30,
    frames,
    width: w,
    height: h,
    redactions: [[122, 18, 30, 14]],
    tiles: [{ uri: tileUri, sha256, first: 0, count: frames, cols, rows }]
  }
  return {
    assets: {
      [uri]: { kind: 'json', base64: Buffer.from(JSON.stringify(manifest)).toString('base64') },
      [tileUri]: { kind: 'png', base64: tileBytes.toString('base64') }
    }
  }
}

function makeSlidePng(w = 320, h = 180) {
  const rgba = Buffer.alloc(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 26, g = 62, b = 74
      if (y < 28) { r = 194; g = 74; b = 56 }
      else if (x > 26 && x < 94 && y > 102 && y < 152) { r = 236; g = 168; b = 68 }
      else if (x > 116 && x < 184 && y > 68 && y < 152) { r = 64; g = 186; b = 152 }
      else if (x > 206 && x < 274 && y > 44 && y < 152) { r = 248; g = 224; b = 152 }
      else if (y > 152 && y < 156 && x > 18 && x < 302) { r = 250; g = 242; b = 220 }
      const off = (y * w + x) * 4
      rgba[off] = r; rgba[off + 1] = g; rgba[off + 2] = b; rgba[off + 3] = 255
    }
  }
  return png(w, h, rgba, 6).toString('base64')
}

function assistFixture({ layered = false, withFont = false, mutate } = {}) {
  const { pack } = paperFixture()
  const r = pack.resources
  if (!withFont) delete r.fonts
  r.actors.first.height = r.actors.second.height = 2.36
  r.texts = {
    opening: 'STAGE A',
    series: 'STAGE LAB · 04',
    c1: 'SHOW BOARD',
    c2: 'FLIP AND MOVE',
    c3: 'LIVE EVIDENCE',
    c4: 'DUAL VIEW'
  }
  r.brand = { textRef: 'series', dots: ['#d95340', '#238c7c'], anchor: [56, 36] }
  r.shells = { lab: { brandTextRef: 'series', dots: ['#d95340', '#238c7c'], anchor: [56, 36] } }
  r.speakers.mei = { displayName: 'MEI', actorRef: 'first', accent: '#b84336', background: '#f5d2b3' }
  r.speakers.lin = { displayName: 'LIN', actorRef: 'second', accent: '#1d6c6e', background: '#bfe3dc' }
  const clip = makeEvidenceClip('asset://work/replay', 24)
  Object.assign(pack.assets, clip.assets)
  pack.assets['asset://work/slide'] = { kind: 'png', base64: makeSlidePng() }

  r.props.device = {
    type: 'hinged-board',
    baseSize: [0.936, 0.62, 0.035],
    lidSize: [0.936, 0.56, 0.022],
    hinge: [0, 0.022, -0.288],
    restYawDeg: 0,
    openDeg: 97,
    ...(layered ? {} : { receiver: 'desk' }),
    surfaces: {
      screen: {
        center: [0, 0.28, 0.0115],
        right: [1, 0, 0],
        up: [0, 1, 0],
        size: [0.864, 0.486],
        uvOrigin: 'top-left',
        defaultContent: {
          kind: 'card',
          kicker: 'STANDBY',
          title: 'STUDIO READY',
          accent: '#e59a3c',
          background: '#172b34'
        },
        feeds: [
          {
            id: 'imgFeed', kind: 'image', uri: 'asset://work/slide',
            span: ['@cue:c1.start', '@cue:c2.start'], fit: 'cover', badge: 'LIVE CHART', caption: 'FRAME BUDGET', transitionFrames: 4
          },
          {
            id: 'cardFeed', kind: 'card', kicker: 'KEY METRIC', title: 'ZERO DRIFT',
            lines: ['Paused GSAP seek', 'Exact frame parity'], metric: '3.2X', metricLabel: 'FASTER',
            span: ['@cue:c2.start', '@cue:c3.start'], accent: '#e89d45', transitionFrames: 4
          },
          {
            id: 'recFeed', kind: 'thumbnail', uri: 'asset://work/replay',
            span: ['@cue:c3.start', '@cue:c3.end'],
            keys: [{ frame: 0, sourceFrame: 0 }, { frame: 36, sourceFrame: 22 }],
            label: 'LAB BENCH 04', timestamp: '00:01.2', transitionFrames: 4
          },
          {
            id: 'postPortal', kind: 'card', kicker: 'RESUMED', title: 'BACK ON STAGE',
            body: 'Seamless return after portal pass-through', metric: '0 PX', metricLabel: 'DIFF',
            span: ['@cue:c4.start', 355], accent: '#39b694', transitionFrames: 4
          }
        ]
      }
    }
  }
  r.props.gem = { type: 'paper-model', shape: 'crystal', height: 0.34, color: '#e47244', ...(layered ? {} : { receiver: 'desk' }) }
  r.pages = { one: { type: 'calibration-grid' } }
  const club = r.stages.club
  delete club.shots
  delete club.lamp
  delete club.beats
  club.layers = [{ ...club.layers[0], scale: 1.6, parallax: 0.5 }]
  club.overlays = [
    {
      id: 'steps', kind: 'step-progress', title: 'AGENDA',
      steps: [
        { id: 's1', label: 'BOARD', frame: '@cue:c1.start' },
        { id: 's2', label: 'PROPS', frame: '@cue:c2.start' },
        { id: 's3', label: 'PROOF', frame: '@cue:c3.start' }
      ],
      span: ['@cue:c1.start', '@cue:c3.end'], bounds: [740, 26, 580, 62]
    },
    {
      id: 'kw', kind: 'keyword-pop', kicker: 'CONCEPT', keyword: 'DETERMINISTIC', detail: 'Zero pixel diff',
      span: ['@cue:c1.start', '@cue:c2.start'], bounds: [780, 122, 480, 152], emphasis: 'pop'
    },
    {
      id: 'contrast', kind: 'data-contrast', title: 'SEEK COST', delta: '-72%',
      left: { label: 'BEFORE', value: '420', unit: 'ms', tone: 'muted' },
      right: { label: 'AFTER', value: '118', unit: 'ms', tone: 'positive' },
      span: ['@cue:c2.start', '@cue:c3.start'], bounds: [760, 122, 540, 182]
    },
    {
      id: 'ev', kind: 'corner-evidence', uri: 'asset://work/replay', title: 'BENCH CAPTURE',
      badge: 'REC', keys: [{ frame: 0, sourceFrame: 0 }, { frame: 36, sourceFrame: 22 }],
      span: ['@cue:c3.start', '@cue:c3.end'], bounds: [1490, 580, 376, 255]
    },
    {
      id: 'ptr', kind: 'pointer-callout', text: 'DESK CARD', detail: 'Beat highlight',
      targetAnchor: 'sign.center', span: ['@cue:c3.start', '@cue:c3.end'], bounds: [780, 126, 390, 96]
    },
    {
      id: 'opinions', kind: 'opinion-bubble',
      items: [
        { speakerId: 'mei', text: 'Board stays live on A-side', stance: 'HOST' },
        { speakerId: 'lin', text: 'Safe zones block collisions', stance: 'CHECK' }
      ],
      span: ['@cue:c4.start', 350], bounds: [740, 34, 600, 155], staggerFrames: 6
    }
  ]
  if (layered) {
    r.stages.club = { type: 'layered-stage', layers: club.layers, overlays: club.overlays }
    delete r.props.card.receiver
    delete r.props.stand.receiver
  }
  mutate?.(r, pack.assets)

  const show = `schema: Show/v1
id: stage-a-assist
canvas: {width: 1280, height: 720, fps: 30, frames: 360}
assets:
  - {id: club, kind: stage}
  - {id: first, kind: actor}
  - {id: second, kind: actor}
  - {id: device, kind: prop}
  - {id: card, kind: prop}
  - {id: stand, kind: prop}${layered ? '' : '\n  - {id: gem, kind: prop}'}
  - {id: one, kind: page, frames: 90}
  - {id: opening, kind: text}
  - {id: c1, kind: text}
  - {id: c2, kind: text}
  - {id: c3, kind: text}
  - {id: c4, kind: text}
speakers:
  - {id: mei, side: left}
  - {id: lin, side: right}
stage:
  set: club
  nodes:
    - {id: a, asset: first, at: [-1.52, 0, -0.72], pivots: {}}
    - {id: b, asset: second, at: [1.52, 0, -0.72], pivots: {}}
    - {id: table, asset: stand, at: [0, 0, 0], pivots: {}}
    - {id: pc, asset: device, at: [-0.22, 1.0175, -0.35], pivots: {focus: [0, 0.28, 0]}}
    - {id: sign, asset: card, at: [0.46, 1.0, -0.22], pivots: {center: [0, 0.24, 0], move: [0, 0, 0], popUp: [0, 0, 0], flipY: [0, 0, 0]}}${layered ? '' : '\n    - {id: crystal, asset: gem, at: [-0.84, 1.0, -0.22], pivots: {move: [0, 0, 0]}}'}
  actions:
    - {target: sign.show, span: ["@word:c1.board.start", "@cue:c3.end"], after: reset, enterFrames: 5, exitFrames: 5}
    - {target: sign.show, span: ["@cue:c4.start", 355], after: hold, enterFrames: 5}
    - {target: sign.popUp, span: ["@word:c1.board.start", "@word:c1.board.end"], delta: [85, 0, 0], after: hold}
    - {target: sign.move, span: ["@word:c2.flip.start", "@word:c2.flip.end"], delta: [0.15, 0.03, 0.16], after: hold, ease: quintic}
    - {target: sign.move, span: ["@cue:c3.start", "@cue:c3.start + 15f"], delta: [-0.10, 0.02, 0.04], after: hold}
    - {target: sign.flipY, span: ["@word:c2.flip.start", "@word:c2.flip.end"], delta: [0, 180, 0], after: hold}
    - {target: sign.flipY, span: ["@cue:c4.start", "@cue:c4.start + 12f"], delta: [0, -180, 0], after: hold}
    - {target: sign.highlight, span: ["@cue:c3.start", "@cue:c3.end"], after: reset, enterFrames: 3, exitFrames: 3, intensity: 0.95}
    - {target: sign.glow, keys: [{frame: 0, value: 0}, {frame: "@cue:c3.start", value: 0.85}, {frame: "@cue:c3.end", value: 0}]}${layered ? '' : '\n    - {target: crystal.show, span: ["@cue:c2.start", "@cue:c3.end"], after: reset, enterFrames: 4, exitFrames: 4}\n    - {target: crystal.highlight, span: ["@cue:c3.start", "@cue:c3.end"], after: reset, intensity: 0.9}'}
lighting:
  - {frame: 0, preset: day}
camera:
  - {frame: 0, eye: [0, 1.38, 4.35], aim: pc.focus, fovY: 34}
shell: {shellRef: lab, left: mei, right: lin}
edit:
  - {span: [0, 224], surface: A}
  - {span: [224, 250], surface: B, id: B1, page: one, sourceIn: 0, via: {kind: portal, span: [198, 224], carrier: pc.screen, path: {mode: approach, openDeg: 100, ease: quintic}}}
  - {span: [250, 360], surface: A, via: {kind: portal, span: [250, 274], carrier: pc.screen, path: {mode: reverse}}}
titles:
  - {span: [0, 60], role: hook, text: opening}
captions: [c1, c2, c3, c4]
`
  const makeCue = (id, startF, endF, speaker, words) => {
    const text = r.texts[id]
    const totalS = (endF - startF) * 1600
    const step = Math.floor(totalS / text.length)
    const chars = [...text].map((c, i) => c === ' '
      ? { c, aligned: false }
      : { c, aligned: true, start: startF * 1600 + i * step, end: startF * 1600 + (i + 1) * step })
    return { id, text: id, speaker, start: startF * 1600, end: startF * 1600 + text.length * step, chars, words }
  }
  const cues = [
    makeCue('c1', 64, 110, 'mei', [{ id: 'show', range: [0, 4] }, { id: 'board', range: [5, 10] }]),
    makeCue('c2', 112, 152, 'lin', [{ id: 'flip', range: [0, 4] }, { id: 'move', range: [9, 13] }]),
    makeCue('c3', 154, 194, 'mei', [{ id: 'live', range: [0, 4] }, { id: 'ev', range: [5, 13] }]),
    makeCue('c4', 278, 344, 'lin', [{ id: 'dual', range: [0, 4] }, { id: 'view', range: [5, 9] }])
  ]
  const table = { audioId: 'assist', sampleRate: 48000, samples: 576000, cues }
  const rms = Array.from({ length: 360 }, (_, n) => [2200, 4600, 6200, 3100][n % 4])
  const plan = JSON.parse(execFileSync('python3', ['-B', '-c', `
import json, sys
from importlib import import_module
from core.domain.timeline.compiler import compile_show
from core.domain.work.plan import bind_paper, check_bindings
show, resources, table, env = json.load(sys.stdin)
import_module('core.media.import.inputs').resources(resources)
plan, _ = compile_show(show, table, 'assist')
check_bindings(resources, plan)
print(json.dumps(bind_paper(resources, dict(plan, voiceEnvelope=env), table), default=dict))
`], { input: JSON.stringify([show, r, table, { sampleRate: 48000, stepSamples: 1600, rms }]) }))
  return { plan, pack }
}

function rectDiffBytes(a, b, width, [x0, y0, x1, y1]) {
  let diff = 0
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const off = (y * width + x) * 4
      if (a[off] !== b[off] || a[off + 1] !== b[off + 1] || a[off + 2] !== b[off + 2]) diff++
    }
  }
  return diff
}

test('J3 J5 A-side board screens, seamless portal handoff, prop beats, and all 6 GSAP overlays', async () => {
  const { code } = await bundle()
  const { plan, pack } = assistFixture()
  const keyFrames = [
    [62, '01-idle-prop-hidden'],
    [96, '02-board-image-kw-steps'],
    [136, '03-board-card-flip-contrast'],
    [176, '04-board-evidence-glow-callout'],
    [210, '05-portal-mid-passthrough'],
    [223, '06-portal-handoff-s-minus-1'],
    [224, '07-portal-page-b-side'],
    [249, '08-portal-exit-r-minus-1'],
    [250, '09-portal-exit-r'],
    [308, '10-post-portal-opinions-resumed']
  ]
  const refs = new Map()
  await withBrowser(async open => {
    await open(code, plan, { bundle: pack, opening: false }, async ({ capture, evaluate }) => {
      const motionInfo = await evaluate(`({
        paused: bridge.motion.paused,
        ids: bridge.motion.ids(),
        canvases: document.querySelectorAll('canvas').length
      })`)
      assert.equal(motionInfo.paused, true)
      assert.ok(motionInfo.ids.includes('assist-overlays'))
      assert.equal(motionInfo.canvases, 1)

      for (const [n, tag] of keyFrames) {
        const { png: bytes, state } = await capture(n)
        const img = decodePNG(bytes)
        refs.set(n, { rgba: img.rgba, state })
        if (reviewDir) {
          mkdirSync(reviewDir, { recursive: true })
          writeFileSync(join(reviewDir, `${tag}.png`), bytes)
        }
        assert.equal(await evaluate('document.querySelectorAll("canvas").length'), 1)
      }

      // AC1: Board screen shows standby -> image -> card -> evidence thumbnail -> portal -> resumed card
      assert.equal(refs.get(62).state.boards.pc.surfaces.screen.content.mode, 'default')
      assert.equal(refs.get(96).state.boards.pc.surfaces.screen.content.feedId, 'imgFeed')
      assert.equal(refs.get(136).state.boards.pc.surfaces.screen.content.feedId, 'cardFeed')
      assert.equal(refs.get(176).state.boards.pc.surfaces.screen.content.feedId, 'recFeed')
      assert.equal(refs.get(223).state.boards.pc.surfaces.screen.content.mode, 'portal')
      assert.equal(refs.get(308).state.boards.pc.surfaces.screen.content.feedId, 'postPortal')

      // Pixels inside the laptop screen region change clearly across live feeds!
      const screenBox = [520, 310, 740, 420]
      assert.ok(rectDiffBytes(refs.get(62).rgba, refs.get(96).rgba, plan.width, screenBox) > 1200)
      assert.ok(rectDiffBytes(refs.get(96).rgba, refs.get(136).rgba, plan.width, screenBox) > 1200)
      assert.ok(rectDiffBytes(refs.get(136).rgba, refs.get(176).rgba, plan.width, screenBox) > 1200)
      assert.ok(rectDiffBytes(refs.get(176).rgba, refs.get(308).rgba, plan.width, screenBox) > 1200)

      // Portal boundary handoffs are pixel-identical (zero flicker/glitch)!
      assert.ok(refs.get(223).rgba.equals(refs.get(224).rgba), 'portal entry s-1 vs s mismatch')
      assert.ok(refs.get(249).rgba.equals(refs.get(250).rgba), 'portal exit r-1 vs r mismatch')

      // AC2: Prop hidden at frame 62, shown & popped at 96, moved & flipped at 136, highlighted/glowing at 176
      assert.equal(refs.get(62).state.paper.props.sign.visible, false)
      assert.ok(refs.get(62).state.projection.offscreen.includes('sign'))
      assert.equal(refs.get(96).state.paper.props.sign.visible, true)
      assert.ok(Math.abs(refs.get(136).state.paper.props.sign.flipY - Math.PI) < 1e-6)
      assert.ok(refs.get(176).state.paper.props.sign.highlight > 0.9)
      const propBox = [710, 310, 960, 460]
      assert.ok(rectDiffBytes(refs.get(62).rgba, refs.get(96).rgba, plan.width, propBox) > 400)
      assert.ok(rectDiffBytes(refs.get(96).rgba, refs.get(136).rgba, plan.width, propBox) > 400)
      assert.ok(rectDiffBytes(refs.get(136).rgba, refs.get(176).rgba, plan.width, propBox) > 400)

      // AC3: All 6 foreground overlay primitives rendered & safe-zone compliant
      assert.deepEqual(refs.get(96).state.projectionReport.overlays.map(o => o.kind).sort(), ['keyword-pop', 'step-progress'])
      assert.deepEqual(refs.get(136).state.projectionReport.overlays.map(o => o.kind).sort(), ['data-contrast', 'step-progress'])
      assert.deepEqual(refs.get(176).state.projectionReport.overlays.map(o => o.kind).sort(), ['corner-evidence', 'pointer-callout', 'step-progress'])
      assert.deepEqual(refs.get(308).state.projectionReport.overlays.map(o => o.kind), ['opinion-bubble', 'opinion-bubble'])
      for (const n of [96, 136, 176, 308]) {
        assert.ok(refs.get(n).state.projectionReport.overlays.every(o => o.safeZoneCompliant))
      }
      // Overlays suppressed on portal & B-side frames
      assert.equal(refs.get(223).state.projectionReport.overlays, undefined)
      assert.equal(refs.get(224).state.projectionReport.overlays, undefined)

      // GSAP animation visibly advances across entrance frames (deterministic, zero idle drift)
      const enterStart = decodePNG((await capture(64)).png).rgba
      assert.ok(!enterStart.equals(refs.get(96).rgba), 'GSAP overlay entrance must visibly animate')
      await evaluate('new Promise(done => setTimeout(done, 80))')
      assert.ok(decodePNG((await capture(96)).png).rgba.equals(refs.get(96).rgba), 'idle ticker drift detected')

      // Random/out-of-order replay: ZERO pixel diff across settled, mid-entrance, and mid-exit frames
      // Explicitly covers 62->90->96->136->160->176 vs 308->176 vs 250->176 vs 192->176 (pointer-callout & all 6 overlays).
      for (const n of [62, 90, 96, 136, 160, 176, 308, 176, 250, 176, 192, 176, 66, 96, 108, 96, 116, 136, 150, 136, 282, 308, 342, 308, 223, 62]) {
        const replayed = decodePNG((await capture(n)).png).rgba
        if (refs.has(n)) assert.ok(replayed.equals(refs.get(n).rgba), 'random replay pixel diff at ' + n)
        else refs.set(n, { rgba: replayed })
      }
    })

    // Cold seeks to both settled and mid-entrance frames: ZERO pixel diff (including cold 176 vs 160->176)
    for (const n of [176, 160, 308, 96, 136, 116]) {
      await open(code, plan, { bundle: pack, opening: false }, async ({ capture }) => {
        const cold = decodePNG((await capture(n)).png).rgba
        assert.ok(cold.equals(refs.get(n).rgba), 'cold seek pixel diff at ' + n)
      })
    }

    // J5 photometry invariant: lightScale=0 produces 100% black world even with active screen feed & prop highlight/glow
    const noOverlays = assistFixture({ mutate: r => { r.stages.club.overlays = []; delete r.brand } })
    delete noOverlays.pack.resources.shells
    noOverlays.plan.captions = []
    delete noOverlays.plan.speakerPlates
    delete noOverlays.plan.shellRuns
    for (const seg of noOverlays.plan.edit) delete seg.shell
    await open(code, noOverlays.plan, { bundle: noOverlays.pack, opening: false, inspection: true }, async ({ capture }) => {
      const dark = decodePNG((await capture(176, { lightScale: 0 })).png).rgba
      const anyLit = dark.some((v, i) => i % 4 !== 3 && v !== 0)
      assert.equal(anyLit, false, 'board screen and prop glow must respect lightScale=0')
    })

    // Layered-stage compatibility check
    const layered = assistFixture({ layered: true })
    await open(code, layered.plan, { bundle: layered.pack, opening: false }, async ({ capture }) => {
      const f1 = decodePNG((await capture(96)).png).rgba
      const f2 = decodePNG((await capture(176)).png).rgba
      assert.ok(!f1.equals(f2))
      assert.ok(decodePNG((await capture(96)).png).rgba.equals(f1), 'layered-stage replay diff')
    })
  })
})

test('J3 real-browser safe-zone and face/eye collision gates reject invalid A-side overlays', async () => {
  const { code } = await bundle()
  await withBrowser(async open => {
    // 1. Face / eye collision (overlay placed right over left actor face)
    const faceHit = assistFixture({
      mutate: r => {
        r.stages.club.overlays = [
          { id: 'hitFace', kind: 'keyword-pop', keyword: 'BLOCK', span: [64, 110], bounds: [320, 320, 360, 140] }
        ]
      }
    })
    await assert.rejects(
      open(code, faceHit.plan, { bundle: faceHit.pack, opening: false }, ({ capture }) => capture(80)),
      /composition unreadable.*overlay:hitFace/
    )

    // 2. Subtitle zone collision
    const subHit = assistFixture({
      mutate: r => {
        r.stages.club.overlays = [
          { id: 'hitSub', kind: 'keyword-pop', keyword: 'LOW', span: [64, 110], bounds: [680, 820, 420, 130] }
        ]
      }
    })
    await assert.rejects(
      open(code, subHit.plan, { bundle: subHit.pack, opening: false }, ({ capture }) => capture(80)),
      /overlay collision.*overlay:hitSub \/ subtitle/
    )

    // 3. Brand bar collision
    const brandHit = assistFixture({
      mutate: r => {
        r.stages.club.overlays = [
          { id: 'hitBrand', kind: 'keyword-pop', keyword: 'TOP', span: [64, 110], bounds: [40, 20, 380, 120] }
        ]
      }
    })
    await assert.rejects(
      open(code, brandHit.plan, { bundle: brandHit.pack, opening: false }, ({ capture }) => capture(80)),
      /overlay collision.*overlay:hitBrand \/ brand/
    )

    // 4. Pairwise overlay collision
    const pairHit = assistFixture({
      mutate: r => {
        r.stages.club.overlays = [
          { id: 'ovA', kind: 'keyword-pop', keyword: 'ONE', span: [64, 110], bounds: [1300, 60, 380, 120] },
          { id: 'ovB', kind: 'keyword-pop', keyword: 'TWO', span: [64, 110], bounds: [1420, 110, 380, 120] }
        ]
      }
    })
    await assert.rejects(
      open(code, pairHit.plan, { bundle: pairHit.pack, opening: false }, ({ capture }) => capture(80)),
      /overlay collision.*overlay:ovA \/ overlay:ovB/
    )

    // 5a. Pointer callout: card safe + target halo cleanly outside head/face/eye, but SVG leader crosses left actor's eye
    const ptrEyeHit = assistFixture({
      mutate: r => {
        const ptr = r.stages.club.overlays.find(o => o.kind === 'pointer-callout')
        delete ptr.targetAnchor
        ptr.targetPoint = [14, 57]
        r.stages.club.overlays = [ptr]
      }
    })
    await assert.rejects(
      open(code, ptrEyeHit.plan, { bundle: ptrEyeHit.pack, opening: false }, ({ capture }) => capture(176)),
      /composition unreadable.*overlay:ptr eye pointer leader occlusion/
    )

    // 5b. Pointer callout: target center outside headRect, but halo ring grazes headRect
    const ptrHaloHit = assistFixture({
      mutate: r => {
        const ptr = r.stages.club.overlays.find(o => o.kind === 'pointer-callout')
        delete ptr.targetAnchor
        ptr.targetPoint = [17.8, 52.2]
        r.stages.club.overlays = [ptr]
      }
    })
    await assert.rejects(
      open(code, ptrHaloHit.plan, { bundle: ptrHaloHit.pack, opening: false }, ({ capture }) => capture(176)),
      /composition unreadable.*overlay:ptr head pointer target occlusion/
    )

    // 6. Pointer callout: card safe + target [51, 88] enters subtitle safe zone
    const ptrSubHit = assistFixture({
      mutate: r => {
        const ptr = r.stages.club.overlays.find(o => o.kind === 'pointer-callout')
        delete ptr.targetAnchor
        ptr.targetPoint = [51, 88]
        r.stages.club.overlays = [ptr]
      }
    })
    await assert.rejects(
      open(code, ptrSubHit.plan, { bundle: ptrSubHit.pack, opening: false }, ({ capture }) => capture(176)),
      /overlay collision.*overlay:ptr \/ subtitle pointer (target|leader)/
    )

    // 7. Pointer callout: card safe + leader & target ring clear of all protected zones PASSES
    const ptrClear = assistFixture({
      mutate: r => {
        const ptr = r.stages.club.overlays.find(o => o.kind === 'pointer-callout')
        delete ptr.targetAnchor
        ptr.targetPoint = [65, 50]
        r.stages.club.overlays = [ptr]
      }
    })
    await open(code, ptrClear.plan, { bundle: ptrClear.pack, opening: false }, async ({ capture }) => {
      const { state } = await capture(176)
      const reported = state.projectionReport.overlays.find(o => o.id === 'ptr')
      assert.equal(reported.safeZoneCompliant, true)
      assert.equal(reported.targetRect.length, 4)
      assert.equal(reported.leaderSegments.length, 2)
    })
  })
})
