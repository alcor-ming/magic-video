import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { bundle } from '../../web/build/bundle.mjs'
import { captureStableScreenshot, withBrowser } from '../../web/host/cdp.mjs'
import { intersects, shellRects, subtitleRect } from '../../web/stage3d-core/evaluate/frame.mjs'
import { pageFixture } from './pages_fixture.mjs'
import { decodePNG } from './png.mjs'
import { spatialFixture } from './space_fixture.mjs'

const REVIEW_DIR = process.env.B122_REVIEW

function saveShot(name, png) {
  if (!REVIEW_DIR) return
  mkdirSync(REVIEW_DIR, { recursive: true })
  writeFileSync(join(REVIEW_DIR, `${name}.png`), png)
}

function rgbaStats(a, b) {
  assert.equal(a.length, b.length)
  let diff = 0, maxDiff = 0, sum = 0
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i])
    if (d) { diff++; sum += d; if (d > maxDiff) maxDiff = d }
  }
  return { diff, maxDiff, meanDiff: sum / a.length }
}

export const CUSTOM_GSAP_SOURCE = `
export function mount({ container, gsap, beats, safeZone, assets, fps }) {
  const style = document.createElement('style')
  style.textContent = [
    '.cg-root{position:relative;width:100%;height:100%;background:radial-gradient(circle at 20% 20%,#1b2c42 0%,#101a28 65%,#0a121d 100%);color:#f6efe2;overflow:hidden}',
    '.cg-stage{position:absolute;top:calc(var(--mv-safe-top,5%) + 18px);right:calc(var(--mv-safe-right,5%) + 20px);bottom:calc(var(--mv-safe-bottom,19%) + 24px);left:calc(var(--mv-safe-left,5%) + 20px);display:flex;flex-direction:column;gap:18px}',
    '.cg-badge{display:inline-flex;align-items:center;padding:5px 14px;border-radius:999px;background:rgba(59,193,168,0.18);border:1.5px solid #3bc1a8;color:#7ee0c6;font-size:18px;font-weight:800;width:max-content}',
    '.cg-title{margin:0;width:fit-content;max-width:100%;font-size:48px;font-weight:900;line-height:1.12;color:#fff7e8}',
    '.cg-grid{flex:1;display:grid;grid-template-columns:1.15fr 1fr;gap:22px;align-items:center;min-height:0}',
    '.cg-card{background:#19283a;border:2px solid #334e6b;border-radius:20px;padding:24px;display:flex;flex-direction:column;gap:14px;box-shadow:0 14px 32px rgba(0,0,0,0.35)}',
    '.cg-metric{font-size:56px;font-weight:900;color:#f29f3d;line-height:1.05}',
    '.cg-desc{font-size:22px;font-weight:600;color:#c9d6e4;line-height:1.35}',
    '.cg-visual{background:#152232;border:2px solid #334e6b;border-radius:20px;padding:20px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;height:100%}',
    '.cg-thumb{width:140px;height:140px;border-radius:16px;border:2px solid #3bc1a8;object-fit:contain;background:#0e1824}'
  ].join('')
  container.append(style)

  const root = document.createElement('div')
  root.className = 'cg-root'
  const stage = document.createElement('div')
  stage.className = 'cg-stage'

  const badge = document.createElement('div')
  badge.className = 'cg-badge'
  badge.dataset.nodeId = 'custom-badge'
  badge.dataset.readIntent = 'required'
  badge.textContent = 'CUSTOM OFFLINE MODULE'

  const title = document.createElement('h1')
  title.className = 'cg-title'
  title.dataset.nodeId = 'custom-title'
  title.dataset.readIntent = 'required'
  title.textContent = 'Per-Work Offline GSAP Scene'

  const grid = document.createElement('div')
  grid.className = 'cg-grid'

  const card = document.createElement('div')
  card.className = 'cg-card'
  card.dataset.nodeId = 'custom-card'
  card.dataset.protected = 'true'
  const metric = document.createElement('div')
  metric.className = 'cg-metric'
  metric.dataset.nodeId = 'custom-metric'
  metric.dataset.readIntent = 'required'
  metric.textContent = fps.p + '/' + fps.q + ' FPS'
  const desc = document.createElement('div')
  desc.className = 'cg-desc'
  desc.dataset.nodeId = 'custom-desc'
  desc.dataset.readIntent = 'required'
  desc.textContent = 'Safe zone ' + Math.round(safeZone.width) + '% x ' + Math.round(safeZone.height) + '% · Beats ' + beats.length
  card.append(metric, desc)

  const visual = document.createElement('div')
  visual.className = 'cg-visual'
  visual.dataset.nodeId = 'custom-visual'
  visual.dataset.protected = 'true'
  const svgNS = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(svgNS, 'svg')
  svg.setAttribute('viewBox', '0 0 320 120')
  svg.setAttribute('width', '320')
  svg.setAttribute('height', '120')
  const track = document.createElementNS(svgNS, 'path')
  track.setAttribute('d', 'M24 90 Q100 18 160 64 T296 34')
  track.setAttribute('fill', 'none')
  track.setAttribute('stroke', '#334e6b')
  track.setAttribute('stroke-width', '8')
  track.setAttribute('stroke-linecap', 'round')
  const wave = document.createElementNS(svgNS, 'path')
  wave.setAttribute('d', 'M24 90 Q100 18 160 64 T296 34')
  wave.setAttribute('fill', 'none')
  wave.setAttribute('stroke', '#3bc1a8')
  wave.setAttribute('stroke-width', '8')
  wave.setAttribute('stroke-linecap', 'round')
  wave.setAttribute('stroke-dasharray', '380')
  wave.setAttribute('stroke-dashoffset', '380')
  const orb = document.createElementNS(svgNS, 'circle')
  orb.setAttribute('cx', '24')
  orb.setAttribute('cy', '90')
  orb.setAttribute('r', '11')
  orb.setAttribute('fill', '#f29f3d')
  svg.append(track, wave, orb)
  visual.append(svg)
  if (assets.badgeArt?.url) {
    const img = document.createElement('img')
    img.className = 'cg-thumb'
    img.src = assets.badgeArt.url
    img.alt = ''
    visual.append(img)
  }

  grid.append(card, visual)
  stage.append(badge, title, grid)
  root.append(stage)
  container.append(root)

  const tl = gsap.timeline({ paused: true, smoothChildTiming: false, autoRemoveChildren: false })
  const sec = f => f * fps.q / fps.p
  tl.fromTo(badge, { opacity: 0, y: -12 }, { opacity: 1, y: 0, duration: sec(8), ease: 'power2.out' }, 0)
  tl.fromTo(title, { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: sec(10), ease: 'power3.out' }, sec(2))
  tl.fromTo(card, { opacity: 0, x: -16 }, { opacity: 1, x: 0, duration: sec(12), ease: 'power3.out' }, sec(4))
  tl.fromTo(visual, { opacity: 0, x: 16 }, { opacity: 1, x: 0, duration: sec(12), ease: 'power3.out' }, sec(5))
  tl.to(wave, { attr: { 'stroke-dashoffset': 0 }, duration: sec(18), ease: 'power2.inOut' }, sec(6))
  tl.to(orb, { attr: { cx: 296, cy: 34 }, duration: sec(18), ease: 'power2.inOut' }, sec(6))
  if (beats.length) {
    tl.to(card, { scale: 1.03, borderColor: '#f29f3d', duration: sec(8), ease: 'power2.out' }, sec(beats[0].localFrame))
  }

  window.__customDisposed = (window.__customDisposed ?? 0)
  return {
    seek(frame) {
      const t = Math.max(0, sec(frame))
      if (!tl.paused()) tl.pause()
      const same = tl.totalTime() === t
      tl.totalTime(t, false)
      if (same) tl.render(t, false, true)
    },
    dispose() {
      window.__customDisposed++
      tl.kill()
      container.replaceChildren()
    }
  }
}
`

const DESTROY_ONLY_SCENE = `
export function mount({ container, gsap, fps }) {
  const el = document.createElement('div')
  el.style.cssText = 'position:absolute;inset:0;background:#173b3c;display:flex;align-items:center;justify-content:center;color:#fff6e0;font-size:52px;font-weight:900'
  const txt = document.createElement('span')
  txt.dataset.nodeId = 'destroy-label'
  txt.dataset.readIntent = 'required'
  txt.textContent = 'DESTROY HANDLE OK'
  el.append(txt)
  container.append(el)
  const tl = gsap.timeline({ paused: true })
  tl.fromTo(txt, { y: 30, opacity: 0.2 }, { y: 0, opacity: 1, duration: 15 * fps.q / fps.p }, 0)
  window.__customDestroyed = 0
  return {
    seek(frame) {
      const t = Math.max(0, frame * fps.q / fps.p)
      tl.totalTime(t, false)
      tl.render(t, false, true)
    },
    destroy() {
      window.__customDestroyed++
      tl.kill()
      container.replaceChildren()
    }
  }
}
`

export function buildSevenTemplatePack(basePlan, basePack) {
  const plan = structuredClone(basePlan)
  const pack = structuredClone(basePack)
  delete pack.resources.fonts

  pack.resources.texts.series = 'MAGIC LAB · vNext'
  pack.resources.shells = {
    club: { brandTextRef: 'series', dots: ['#c04933', '#155e63'] },
  }
  pack.resources.speakers.mei.displayName = 'Mei'
  pack.resources.speakers.lin.displayName = 'Lin'

  const pages = {
    flow: {
      type: 'mechanism-flow',
      badge: '01 · MECHANISM FLOW',
      title: 'Deterministic Offline Render Pipeline',
      subtitle: 'Single paused GSAP clock synced directly to hf-seek',
      theme: 'editorial',
      steps: [
        { id: 's1', label: 'Compile Show', detail: 'Quantize @cue and @word once', tag: 'Timeline', icon: 'input', metric: 'Fraction' },
        { id: 's2', label: 'Seek GSAP', detail: 'Frozen ticker, paused totalTime', tag: 'DOM', icon: 'process', metric: '0px diff' },
        { id: 's3', label: 'Check Gates', detail: 'Safe zone, shell, subtitle & fonts', tag: 'Guard', icon: 'filter', metric: '100% pass' },
        { id: 's4', label: 'Export Frame', detail: 'Seamless Portal/Disc handoff', tag: 'Output', icon: 'output', metric: '1 Canvas' },
      ],
      links: [
        { from: 's1', to: 's2', label: 'Plan' },
        { from: 's2', to: 's3', label: 'DOM' },
        { from: 's3', to: 's4', label: 'Verified' },
      ],
      events: [{ action: 'focus', target: 's2', frame: 18, duration: 10 }],
    },
    matrix: {
      type: 'compare-matrix',
      badge: '02 · COMPARE MATRIX',
      title: 'B-Side Engine Comparison',
      subtitle: 'Legacy canvas raster vs Real-DOM GSAP engine',
      theme: 'studio-dark',
      winner: 'dom',
      columns: [
        { id: 'canvas', label: 'Legacy Canvas', tag: '2D Raster' },
        { id: 'dom', label: 'Real-DOM GSAP', tag: 'Recommended', accent: '#3bc1a8', highlight: true },
        { id: 'external', label: 'External Web', tag: 'Blocked' },
      ],
      rows: [
        { id: 'r1', label: 'Typography', note: 'Subpixel clarity', cells: ['Bitmap scale', { text: 'Native FontFace', status: 'good' }, { text: 'Remote CDN', status: 'bad' }] },
        { id: 'r2', label: 'Live Tweak', note: 'Dev workflow', cells: [{ text: 'Edit coords', status: 'warn' }, { text: 'Click-to-Tweak', status: 'good' }, { text: 'Unsafe', status: 'bad' }] },
        { id: 'r3', label: 'Determinism', note: 'Random seek', cells: [{ text: '0px diff', status: 'good' }, { text: '0px diff', status: 'good' }, { text: 'Wall clock', status: 'bad' }] },
      ],
      events: [{ action: 'compare', target: 'r2', frame: 14, duration: 8 }],
    },
    chart: {
      type: 'data-chart',
      badge: '03 · DATA CHART',
      title: 'Interactive Preview Latency',
      subtitle: 'Median frame capture across render modes (lower is faster)',
      theme: 'editorial',
      chartKind: 'bar',
      unit: 'ms',
      baseline: { label: 'Budget', value: 32 },
      callout: { target: 'dom', label: 'Real-DOM GSAP stays 3x under 32ms preview budget', value: '9ms' },
      series: [
        { id: 'webgl', label: 'Stage 3D', value: 26, note: '4x MSAA' },
        { id: 'diorama', label: 'Diorama', value: 22, note: 'Offscreen' },
        { id: 'canvas', label: 'Canvas 2D', value: 16, note: 'Raster' },
        { id: 'dom', label: 'DOM GSAP', value: 9, note: 'Live DOM', highlight: true, color: '#155e63' },
      ],
      events: [{ action: 'highlight', target: 'dom', frame: 16, duration: 8 }],
    },
    anatomy: {
      type: 'anatomy-zoom',
      badge: '04 · ANATOMY ZOOM',
      title: 'Unified Layer Composition Stack',
      subtitle: 'Shared safe-zone CSS variables keep every layer clear',
      theme: 'blueprint',
      subject: {
        title: 'Host Viewport',
        subtitle: '1920 x 1080',
        parts: [
          { id: 'brandBox', label: 'Brand Plate', box: [0.04, 0.05, 0.34, 0.14], color: '#f4c04e' },
          { id: 'pageBox', label: 'DOM #page Safe Area', box: [0.22, 0.24, 0.56, 0.48], color: '#7ee0c6' },
          { id: 'subBox', label: 'Subtitle Strip', box: [0.08, 0.78, 0.84, 0.16], color: '#f28769' },
        ],
      },
      callouts: [
        { id: 'c1', label: 'Dual-Actor Shell', detail: 'Top-level #shell stays above #page', anchor: [0.16, 0.62], side: 'left', color: '#f4c04e' },
        { id: 'c2', label: 'GSAP DOM Page', detail: 'data-node-id + layoutOverrides', anchor: [0.5, 0.48], side: 'right', partId: 'pageBox', color: '#7ee0c6' },
        { id: 'c3', label: 'Subtitle Gate', detail: 'Zero overlap enforced every frame', anchor: [0.68, 0.85], side: 'right', partId: 'subBox', color: '#f28769' },
      ],
      events: [{ action: 'zoom', target: 'c2', frame: 16, duration: 10 }],
    },
    timeline: {
      type: 'timeline-story',
      badge: '05 · TIMELINE STORY',
      title: 'vNext Architecture Evolution',
      subtitle: 'From Stage3D foundation to live DOM motion graphics',
      theme: 'editorial',
      orientation: 'stepped',
      milestones: [
        { id: 'm1', time: 'Wave 0', label: 'Paper Stage', detail: 'Single WebGL2 context & 4x MSAA', tag: 'Core', metric: 'J1-J6' },
        { id: 'm2', time: 'Wave 1', label: 'Offline GSAP', detail: 'Paused timeline & unified #shell', tag: 'Motion', metric: '3.15.1' },
        { id: 'm3', time: 'Wave 2', label: 'DOM B-Side', detail: '7 templates, custom scenes, dev tweak', tag: 'Now', metric: 'b-122' },
        { id: 'm4', time: 'Wave 3', label: 'Delivery Pack', detail: 'Full offline archive & receipt chain', tag: 'Ready', metric: 'J14' },
      ],
      events: [{ action: 'advance', target: 'm3', frame: 18, duration: 10 }],
    },
    diff: {
      type: 'artifact-diff',
      badge: '06 · ARTIFACT DIFF',
      title: 'Dev Tweak to layoutOverrides.json',
      subtitle: 'Orthogonal CSS translate composes cleanly over GSAP transform',
      theme: 'studio-dark',
      before: {
        label: 'Before Tweak',
        tag: 'Default',
        lines: [
          { id: 'b0', text: 'title: { x: 0, y: 0, fontSize: 46 }', kind: 'removed' },
          { id: 'b1', text: 'step-2: { spacing: 10 }', kind: 'removed' },
          { id: 'b2', text: 'GSAP transform: translate3d(0, 0, 0)', kind: 'context' },
        ],
      },
      after: {
        label: 'After Click-to-Tweak',
        tag: 'Persisted',
        lines: [
          { id: 'a0', text: 'title: { x: 24, y: -8, fontSize: 52 }', kind: 'added' },
          { id: 'a1', text: 'step-2: { spacing: 18 }', kind: 'added' },
          { id: 'a2', text: 'GSAP transform preserved · 0px replay diff', kind: 'changed' },
        ],
      },
      summary: 'Persisted cleanly to LayoutOverrides/v1 with Work CAS safety',
      events: [{ action: 'diff', target: 'a0', frame: 14, duration: 8 }],
    },
    save: {
      type: 'save-card',
      channel: 'dom',
      badge: '07 · TAKEAWAY CARD',
      title: 'OFFLINE FIRST MOTION',
      subtitle: 'Deterministic HTML/SVG + GSAP on every single frame',
      points: [
        'Zero external URLs or wall-clock drift',
        'Seamless Portal and Disc handoff',
        'Click DOM nodes to persist overrides',
      ],
      footer: 'Magic Video vNext · B-Side Engine',
      theme: 'editorial',
      accent: '#c04933',
      events: [{ action: 'highlight', target: 'point-1', frame: 18, duration: 8 }],
    },
  }

  pack.resources.pages = pages
  const names = Object.keys(pages)
  const seg = [
    [0, 60],
    [60, 100], [100, 140], [140, 180], [180, 220], [220, 260], [260, 300], [300, 360],
  ]
  for (const [k, v] of Object.entries(plan.assets)) {
    if (v.kind === 'page') delete plan.assets[k]
  }
  for (const name of names) {
    plan.assets[name] = { id: name, kind: 'page', frames: 120 }
  }
  const shell = { shellRef: 'club', left: 'mei', right: 'lin' }
  plan.edit = [
    { span: seg[0], primarySurface: plan.edit[0].primarySurface },
    ...names.map((name, i) => ({
      span: seg[i + 1],
      shell,
      primarySurface: { kind: 'Page', instanceId: name, cardId: name, inFrame: seg[i + 1][0], sourceIn: 0 },
    })),
  ]
  plan.shellRuns = [
    { side: 'left', speakerId: 'mei', span: [60, 360], enter: [60, 66], exit: [354, 360] },
    { side: 'right', speakerId: 'lin', span: [60, 360], enter: [60, 66], exit: [354, 360] },
  ]
  plan.captions = [
    { id: 'c_intro', span: [60, 180], speakerId: 'mei', text: 'lineOne' },
    { id: 'c_mid', span: [180, 300], speakerId: 'lin', text: 'lineTwo' },
    { id: 'c_end', span: [300, 360], speakerId: 'mei', text: 'lineThree' },
  ]
  plan.speakerPlates = []
  pack.resources.texts.lineOne = 'Real-DOM GSAP · Zero Pixel Diff'
  pack.resources.texts.lineTwo = 'Safe-Zone Shell & Subtitles Clear'
  pack.resources.texts.lineThree = 'Offline First · Click-to-Tweak DOM'
  return { plan, pack, segments: Object.fromEntries(names.map((n, i) => [n, seg[i + 1]])) }
}

test('J1 J3 all 7 semantic DOM GSAP templates: determinism, idle zero-drift, safe-zone vars, font closure and collision gates', async () => {
  const { code } = await bundle()
  const { plan: basePlan, pack: basePack } = pageFixture()
  const { plan, pack, segments } = buildSevenTemplatePack(basePlan, basePack)

  const sampleFrames = {
    flow: segments.flow[0] + 35,
    matrix: segments.matrix[0] + 35,
    chart: segments.chart[0] + 35,
    anatomy: segments.anatomy[0] + 35,
    timeline: segments.timeline[0] + 36,
    diff: segments.diff[0] + 34,
    save: segments.save[0] + 40,
  }

  const refs = new Map()
  await withBrowser(async open => {
    await open(code, plan, { bundle: pack, opening: false }, async ({ capture, evaluate }) => {
      // Render all 7 templates, verify DOM channel, single canvas, data-node-id, safeZone vars, and shell clearance.
      for (const [name, n] of Object.entries(sampleFrames)) {
        const { png, state } = await capture(n)
        refs.set(n, decodePNG(png).rgba)
        saveShot(`template-${name}`, png)
        assert.equal(state.page.channel, 'dom', `${name} must use DOM channel`)
        assert.equal(state.pagePasses, 0, `${name} settled DOM page should not run WebGL page pass`)
        assert.ok(state.page.nodes.length >= 2, `${name} must expose data-node-id nodes`)
        assert.ok(state.page.texts.length >= 1, `${name} must report measured required texts`)
        const domCheck = await evaluate(`(() => {
          const c = document.querySelectorAll('canvas')
          const p = document.querySelector('#page')
          const active = p.querySelector(':scope > .mv-dom-page:not([hidden])')
          const cs = getComputedStyle(p)
          return {
            canvases: c.length,
            canvasHidden: c[0].hidden,
            pageHidden: p.hidden,
            activeType: active?.dataset.pageType,
            nodeIds: [...(active?.querySelectorAll('[data-node-id]') ?? [])].map(el => el.dataset.nodeId),
            safeLeft: cs.getPropertyValue('--mv-safe-left').trim(),
            safeRight: cs.getPropertyValue('--mv-safe-right').trim(),
            subtitleTop: cs.getPropertyValue('--mv-subtitle-top').trim(),
          }
        })()`)
        assert.equal(domCheck.canvases, 1)
        assert.equal(domCheck.canvasHidden, true)
        assert.equal(domCheck.pageHidden, false)
        assert.ok(domCheck.nodeIds.length >= 2, `${name} missing data-node-id attributes`)
        assert.equal(parseFloat(domCheck.safeLeft), shellRects.left[0] + shellRects.left[2])
        assert.equal(parseFloat(domCheck.safeRight), 100 - shellRects.right[0])
        assert.equal(domCheck.subtitleTop, '81%')
        for (const t of state.page.texts) {
          assert.equal(intersects(t.bounds, subtitleRect), false, `${name} text overlapped subtitle`)
          assert.equal(intersects(t.bounds, shellRects.left), false, `${name} text overlapped left shell`)
          assert.equal(intersects(t.bounds, shellRects.right), false, `${name} text overlapped right shell`)
        }
      }

      // Motion progression check: early frame vs mid frame must visibly differ.
      const earlyFlow = decodePNG((await capture(segments.flow[0] + 1)).png).rgba
      assert.ok(!earlyFlow.equals(refs.get(sampleFrames.flow)), 'GSAP timeline must animate mechanism-flow')

      // Random/out-of-order replay: exact RGBA zero pixel diff.
      for (const n of [sampleFrames.save, sampleFrames.flow, sampleFrames.diff, sampleFrames.chart, sampleFrames.matrix, sampleFrames.anatomy, sampleFrames.timeline]) {
        const replay = decodePNG((await capture(n)).png).rgba
        assert.equal(rgbaStats(replay, refs.get(n)).diff, 0, `random seek mismatch at ${n}`)
      }

      // Idle 80ms check: ticker stays asleep with zero wall-clock drift.
      await evaluate('new Promise(done => setTimeout(done, 80))')
      const settled = decodePNG((await capture(sampleFrames.timeline)).png).rgba
      assert.equal(rgbaStats(settled, refs.get(sampleFrames.timeline)).diff, 0, 'DOM GSAP drifted while idle')
    })

    // Cold seeks across ALL 7 templates on fresh browser pages match bit-for-bit (0-pixel diff).
    for (const [name, n] of Object.entries(sampleFrames)) {
      await open(code, plan, { bundle: pack, opening: false }, async ({ capture }) => {
        const cold = decodePNG((await capture(n)).png).rgba
        assert.equal(rgbaStats(cold, refs.get(n)).diff, 0, `cold seek mismatch on ${name} at ${n}`)
      })
    }

    // Safe-zone collision gate: pushing a required node down into subtitle bar via layoutOverrides MUST fail.
    const collidePlan = structuredClone(plan)
    collidePlan.layoutOverrides = {
      schema: 'LayoutOverrides/v1',
      pages: { flow: { title: { y: 820 } } },
    }
    await assert.rejects(
      open(code, collidePlan, { bundle: pack, opening: false }, ({ capture }) => capture(sampleFrames.flow)),
      /page text overlaps|page text overflow/
    )

    // Offline font closure: declare square_font covering 'AB012' -> passes on matching text, rejects missing glyph!
    const fontB64 = execFileSync('python3', ['-B', '-c',
      'import base64; from tests.admission.font_fixture import square_font; print(base64.b64encode(square_font("AB012 .")).decode())'],
    { encoding: 'utf8' }).trim()
    const fontPlan = structuredClone(basePlan)
    const fontPack = structuredClone(basePack)
    fontPack.assets['asset://work/test-font'] = { kind: 'font', base64: fontB64 }
    fontPack.resources.fonts = { main: { uri: 'asset://work/test-font', family: 'SquareTest', weight: 700 } }
    for (const key of Object.keys(fontPack.resources.texts)) fontPack.resources.texts[key] = 'AB'
    Object.assign(fontPack.resources.texts, { opening: 'AAA', stageLabel: 'AB', lineOne: 'AB', lineTwo: 'BA', lineThree: 'AB', series: 'AB' })
    fontPack.resources.speakers.mei.displayName = 'A'
    fontPack.resources.speakers.lin.displayName = 'B'
    fontPack.resources.pages = {
      flow: {
        type: 'mechanism-flow',
        title: 'AB',
        steps: [{ id: 's1', label: 'A01' }, { id: 's2', label: 'B02' }],
      },
    }
    for (const [k, v] of Object.entries(fontPlan.assets)) {
      if (v.kind === 'page') delete fontPlan.assets[k]
    }
    fontPlan.assets.flow = { id: 'flow', kind: 'page', frames: 90 }
    fontPlan.edit = [
      { span: [0, 30], primarySurface: fontPlan.edit[0].primarySurface },
      { span: [30, 90], primarySurface: { kind: 'Page', instanceId: 'flow', cardId: 'flow', inFrame: 30, sourceIn: 0 } },
      { span: [90, 360], primarySurface: fontPlan.edit[0].primarySurface },
    ]
    fontPlan.shellRuns = []
    fontPlan.captions = []
    fontPlan.speakerPlates = []
    await open(code, fontPlan, { bundle: fontPack, opening: false }, async ({ capture }) => {
      const { state } = await capture(48)
      assert.equal(state.page.channel, 'dom')
    })
    fontPack.resources.pages.flow.steps[0].label = '缺字'
    await assert.rejects(
      open(code, fontPlan, { bundle: fontPack, opening: false }, ({ capture }) => capture(48)),
      /system fallback/
    )
  })
})

test('J1 J3 custom-gsap module contract: mount/seek/dispose & destroy, offline assets, layoutOverrides and determinism', async () => {
  const { code } = await bundle()
  const { plan: basePlan, pack: basePack } = pageFixture()
  const plan = structuredClone(basePlan)
  const pack = structuredClone(basePack)
  delete pack.resources.fonts

  const sceneUri = 'asset://work/custom-scene'
  const destroyUri = 'asset://work/destroy-scene'
  pack.assets[sceneUri] = { kind: 'scene-module', base64: Buffer.from(CUSTOM_GSAP_SOURCE, 'utf8').toString('base64') }
  pack.assets[destroyUri] = { kind: 'scene-module', base64: Buffer.from(DESTROY_ONLY_SCENE, 'utf8').toString('base64') }
  pack.resources.texts.series = 'MAGIC LAB · CUSTOM'
  pack.resources.texts.lineOne = 'Custom GSAP Scene · Offline Assets'
  pack.resources.speakers.mei.displayName = 'Mei'
  pack.resources.speakers.lin.displayName = 'Lin'
  pack.resources.pages = {
    custom1: {
      type: 'custom-gsap',
      uri: sceneUri,
      assets: { badgeArt: 'asset://work/host' },
    },
    custom2: {
      type: 'custom-gsap',
      uri: destroyUri,
    },
  }
  for (const [k, v] of Object.entries(plan.assets)) {
    if (v.kind === 'page') delete plan.assets[k]
  }
  plan.assets.custom1 = { id: 'custom1', kind: 'page', frames: 120 }
  plan.assets.custom2 = { id: 'custom2', kind: 'page', frames: 120 }
  const shell = { shellRef: 'club', left: 'mei', right: 'lin' }
  plan.edit = [
    { span: [0, 60], primarySurface: plan.edit[0].primarySurface },
    { span: [60, 150], shell, primarySurface: { kind: 'Page', instanceId: 'c1', cardId: 'custom1', inFrame: 60, sourceIn: 0 } },
    { span: [150, 210], primarySurface: { kind: 'Page', instanceId: 'c2', cardId: 'custom2', inFrame: 150, sourceIn: 0 } },
    { span: [210, 360], primarySurface: plan.edit[0].primarySurface },
  ]
  plan.shellRuns = [
    { side: 'left', speakerId: 'mei', span: [60, 150], enter: [60, 66], exit: [144, 150] },
    { side: 'right', speakerId: 'lin', span: [60, 150], enter: [60, 66], exit: [144, 150] },
  ]
  plan.beats = [{ beatId: 'pulse', action: 'custom', anchor: 84, span: [84, 94], screenIds: ['c1'] }]
  plan.captions = [{ id: 'cap1', span: [60, 150], speakerId: 'mei', text: 'lineOne' }]
  plan.speakerPlates = []
  plan.layoutOverrides = {
    schema: 'LayoutOverrides/v1',
    pages: {
      c1: { 'custom-title': { x: 16, y: -6, fontSize: 52 } },
    },
  }

  let ref88, ref165
  await withBrowser(async open => {
    await open(code, plan, { bundle: pack, opening: false }, async ({ capture, evaluate }) => {
      const early = await capture(62)
      const mid = await capture(88)
      const second = await capture(165)
      ref88 = decodePNG(mid.png).rgba
      ref165 = decodePNG(second.png).rgba
      saveShot('custom-gsap-scene', mid.png)
      assert.ok(!decodePNG(early.png).rgba.equals(ref88), 'custom scene must animate across seeks')

      // Check layoutOverrides applied on custom module node
      await capture(88)
      const overrideInfo = await evaluate(`(() => {
        const el = document.querySelector('#page [data-node-id="custom-title"]')
        return { translate: el.style.translate, fontSize: el.style.fontSize }
      })()`)
      assert.equal(overrideInfo.translate, '16px -6px')
      assert.equal(overrideInfo.fontSize, '52px')

      // Random replay zero diff
      assert.equal(rgbaStats(decodePNG((await capture(88)).png).rgba, ref88).diff, 0)
      assert.equal(rgbaStats(decodePNG((await capture(165)).png).rgba, ref165).diff, 0)

      // Teardown invokes BOTH dispose() and destroy()
      await evaluate('bridge.dispose()')
      const cleaned = await evaluate('[window.__customDisposed, window.__customDestroyed]')
      assert.deepEqual(cleaned, [1, 1])
      // Re-mount clean state for withBrowser's trailing bridge.dispose()
      await evaluate('bridge.dispose = () => {}')
    })

    // Cold seek matches bit-for-bit
    await open(code, plan, { bundle: pack, opening: false }, async ({ capture }) => {
      assert.equal(rgbaStats(decodePNG((await capture(88)).png).rgba, ref88).diff, 0)
      assert.equal(rgbaStats(decodePNG((await capture(165)).png).rgba, ref165).diff, 0)
    })
  })
})

test('J3 Portal enter/exit and Disc flip seamlessly bridge 3D snapshot textures to live DOM B-side pages', async () => {
  const { code } = await bundle()
  const { plan, pack } = spatialFixture({ pre: 0, layered: false })
  delete pack.resources.fonts
  pack.resources.texts.series = 'MAGIC LAB · PORTAL'
  pack.resources.speakers.mei.displayName = 'Mei'
  pack.resources.speakers.lin.displayName = 'Lin'

  // Replace B1 (one) and B2 (two) with real-DOM GSAP semantic templates!
  pack.resources.pages.one = {
    type: 'mechanism-flow',
    badge: 'PORTAL TARGET',
    title: '3D Screen to Real DOM',
    subtitle: 'Seamless Portal pass-through handoff',
    theme: 'editorial',
    steps: [
      { id: 'p1', label: 'Laptop Screen', detail: 'Snapshot texture', icon: 'input' },
      { id: 'p2', label: 'Full Viewport', detail: 'Switch to live DOM', icon: 'spark' },
      { id: 'p3', label: 'GSAP Motion', detail: 'Deterministic seek', icon: 'output' },
    ],
  }
  pack.resources.pages.two = {
    type: 'data-chart',
    badge: 'DISC TARGET',
    title: 'After 3D Disc Flip',
    subtitle: 'Live DOM chart resumes deterministically',
    theme: 'studio-dark',
    chartKind: 'bar',
    unit: '%',
    series: [
      { id: 'a', label: 'Before', value: 42 },
      { id: 'b', label: 'Portal', value: 78 },
      { id: 'c', label: 'Settled', value: 98, highlight: true, color: '#3bc1a8' },
    ],
  }
  // Remove shell overlap on 960x540 spatialFixture so we can assert pure portal/disc boundary parity cleanly
  plan.shellRuns = []
  for (const seg of plan.edit) delete seg.shell

  const refs = new Map()
  await withBrowser(async open => {
    await open(code, plan, { bundle: pack, opening: false }, async ({ capture, evaluate }) => {
      // Frame 155: mid-Portal fly-in on 3D laptop screen (Stage A + DOM snapshot bound onto pc.screen)
      const portalMid = await capture(155)
      assert.equal(portalMid.state.primarySurface.kind, 'Stage')
      assert.ok(portalMid.state.projection.screen.H !== null, 'screen must be projected in 3D')
      assert.equal(await evaluate("document.querySelectorAll('canvas').length"), 1)
      assert.equal(await evaluate("document.querySelector('#page').hidden"), true)
      saveShot('portal-enter-3d', portalMid.png)

      // Frame 179 (s-1, locked WebGL portal snapshot) vs Frame 180 (s, settled live DOM in #page!)
      const sMinus1 = await capture(179)
      const sSettled = await capture(180)
      assert.equal(sMinus1.state.projection.screen.locked, true)
      assert.equal(sSettled.state.primarySurface.kind, 'Page')
      assert.equal(sSettled.state.page.channel, 'dom')
      assert.equal(await evaluate("document.querySelector('canvas').hidden"), true)
      assert.equal(await evaluate("document.querySelector('#page').hidden"), false)
      assert.ok(await evaluate("document.querySelectorAll('#page [data-node-id]').length >= 3"))
      saveShot('portal-settled-dom', sSettled.png)

      const enterStats = rgbaStats(decodePNG(sMinus1.png).rgba, decodePNG(sSettled.png).rgba)
      assert.ok(enterStats.maxDiff <= 12 && enterStats.meanDiff < 0.5,
        `Portal s-1 snapshot vs s live DOM seam exceeded tolerance: ${JSON.stringify(enterStats)}`)

      // Frame 236: mid-Disc flip between B1 (mechanism-flow) and B2 (data-chart)
      const discFlip = await capture(236)
      assert.equal(discFlip.state.transition.kind, 'disc')
      assert.equal(await evaluate("document.querySelector('canvas').hidden"), false)
      assert.equal(await evaluate("document.querySelector('#page').hidden"), true)
      saveShot('disc-flip-mid', discFlip.png)

      // Frame 260: settled on B2 live DOM
      const b2Dom = await capture(260)
      assert.equal(b2Dom.state.page.channel, 'dom')
      assert.equal(await evaluate("document.querySelector('canvas').hidden"), true)
      assert.equal(await evaluate("document.querySelector('#page').hidden"), false)

      // Frame 299 (r-1, live DOM end frame of B2) vs Frame 300 (r, Portal reverse start snapshot on WebGL)
      const rMinus1 = await capture(299)
      const rExit = await capture(300)
      assert.equal(rMinus1.state.page.channel, 'dom')
      assert.equal(rExit.state.primarySurface.kind, 'Stage')
      assert.equal(rExit.state.projection.screen.locked, true)
      const exitStats = rgbaStats(decodePNG(rMinus1.png).rgba, decodePNG(rExit.png).rgba)
      assert.ok(exitStats.maxDiff <= 12 && exitStats.meanDiff < 0.5,
        `Portal r-1 live DOM vs r exit snapshot seam exceeded tolerance: ${JSON.stringify(exitStats)}`)

      // Frame 315: mid-Portal reverse pull-back onto 3D laptop screen
      const portalExitMid = await capture(315)
      assert.equal(portalExitMid.state.primarySurface.kind, 'Stage')
      assert.equal(portalExitMid.state.projection.screen.source, 'B2')
      saveShot('portal-exit-3d', portalExitMid.png)

      for (const [n, res] of [[155, portalMid], [179, sMinus1], [180, sSettled], [236, discFlip], [299, rMinus1], [300, rExit], [315, portalExitMid]]) {
        refs.set(n, decodePNG(res.png).rgba)
      }

      // Random out-of-order replay across Stage, Portal, Disc, and live DOM: zero diff!
      for (const n of [315, 180, 236, 155, 299, 179, 300]) {
        assert.equal(rgbaStats(decodePNG((await capture(n)).png).rgba, refs.get(n)).diff, 0, `portal/disc replay mismatch at ${n}`)
      }
      assert.equal(await evaluate("document.querySelectorAll('canvas').length"), 1)
    })

    // Cold seek to Portal snapshot & settled DOM matches bit-for-bit!
    for (const n of refs.keys()) {
      await open(code, plan, { bundle: pack, opening: false }, async ({ capture }) => {
        assert.equal(rgbaStats(decodePNG((await capture(n)).png).rgba, refs.get(n)).diff, 0, `cold portal/disc mismatch at ${n}`)
      })
    }
  })
})

test('J3 combined custom-gsap + semantic template + layoutOverrides + Portal/Disc: cold and out-of-order 0-pixel diff', async () => {
  const { code } = await bundle()
  const { plan, pack } = spatialFixture({ pre: 0, layered: false })
  plan.shellRuns = []
  for (const row of plan.edit) delete row.shell
  const uri = 'asset://work/combined-scene'
  const src = `
export function mount({ container, gsap, fps }) {
  const bg = document.createElement('section')
  bg.style.cssText = 'position:absolute;inset:0;background:#233d44;color:#f6ecd7;padding:100px 180px'
  const title = document.createElement('h1')
  title.style.cssText = 'font-size:36px;line-height:1.15'
  title.dataset.nodeId = 'title'
  title.dataset.readIntent = 'required'
  title.textContent = 'Custom offline fixture'
  bg.append(title)
  container.append(bg)
  const tl = gsap.timeline({ paused: true }).fromTo(title, { x: 0 }, { x: 10, duration: 1 })
  return {
    seek(frame) { const t = frame * fps.q / fps.p; tl.totalTime(t, false); tl.render(t, false, true) },
    dispose() { tl.kill(); bg.remove() },
  }
}`
  pack.assets[uri] = { kind: 'scene-module', base64: Buffer.from(src, 'utf8').toString('base64') }
  pack.resources.pages.one = { type: 'custom-gsap', uri }
  pack.resources.pages.two = {
    type: 'mechanism-flow',
    title: 'Template after custom',
    steps: [{ id: 's1', label: 'Portal snapshot' }, { id: 's2', label: 'Live DOM' }],
  }
  plan.layoutOverrides = {
    schema: 'LayoutOverrides/v1',
    pages: {
      B1: { title: { x: 16, y: -8, fontSize: 60, spacing: 8 } },
      B2: { title: { x: -10, y: 8 } },
    },
  }
  const refs = new Map()
  const seq = [155, 179, 180, 232, 236, 248, 249, 260, 299, 300, 315]
  await withBrowser(async open => {
    await open(code, plan, { bundle: pack, opening: false }, async ({ capture, evaluate }) => {
      for (const n of seq) {
        const res = await capture(n)
        refs.set(n, decodePNG(res.png).rgba)
        assert.equal(await evaluate("document.querySelectorAll('canvas').length"), 1)
      }
      for (const n of [300, 179, 236, 248, 155, 180, 232, 299, 260, 315, 249]) {
        const stats = rgbaStats(decodePNG((await capture(n)).png).rgba, refs.get(n))
        assert.equal(stats.diff, 0, `combined out-of-order mismatch at ${n}: ${JSON.stringify(stats)}`)
      }
    })
    for (const n of [179, 180, 236, 249, 299, 300]) {
      await open(code, plan, { bundle: pack, opening: false }, async ({ capture }) => {
        const stats = rgbaStats(decodePNG((await capture(n)).png).rgba, refs.get(n))
        assert.equal(stats.diff, 0, `combined cold mismatch at ${n}: ${JSON.stringify(stats)}`)
      })
    }
  })
})

test('J3 live DOM capture boundary filters transient single-frame GPU glyph glitches and fails closed on non-convergence', async () => {
  const makeHarness = (domActive, sequence) => {
    let shots = 0
    let repaints = 0
    const command = async method => {
      assert.equal(method, 'Page.captureScreenshot')
      return { data: sequence[shots++] }
    }
    const evaluate = async expr => {
      if (expr.includes('offsetWidth')) { repaints++; return true }
      return domActive
    }
    return { command, evaluate, counts: () => ({ shots, repaints }) }
  }

  // Non-DOM frames take exactly one capture with zero repaints.
  const nonDom = makeHarness(false, ['stage-png'])
  assert.deepEqual(await captureStableScreenshot(nonDom.command, nonDom.evaluate, {}, 5000, { settleMs: 0 }), { data: 'stage-png' })
  assert.deepEqual(nonDom.counts(), { shots: 1, repaints: 0 })

  // Transient corruption on first capture is rejected; subsequent converged capture is returned.
  const firstGlitch = makeHarness(true, ['corrupt-16x10', 'clean-png', 'clean-png'])
  assert.deepEqual(await captureStableScreenshot(firstGlitch.command, firstGlitch.evaluate, {}, 5000, { settleMs: 0 }), { data: 'clean-png' })
  assert.deepEqual(firstGlitch.counts(), { shots: 3, repaints: 2 })

  // Transient corruption on confirmation capture is healed once two consecutive captures match.
  const secondGlitch = makeHarness(true, ['clean-png', 'corrupt-16x10', 'clean-png', 'clean-png'])
  assert.deepEqual(await captureStableScreenshot(secondGlitch.command, secondGlitch.evaluate, {}, 5000, { settleMs: 0 }), { data: 'clean-png' })
  assert.deepEqual(secondGlitch.counts(), { shots: 4, repaints: 3 })

  // Alternating A/B/A/B frames never produce two consecutive identical captures and must fail closed.
  const alternating = makeHarness(true, ['frame-a', 'frame-b', 'frame-a', 'frame-b'])
  await assert.rejects(
    captureStableScreenshot(alternating.command, alternating.evaluate, {}, 5000, { settleMs: 0 }),
    /did not converge/
  )
  assert.deepEqual(alternating.counts(), { shots: 4, repaints: 3 })

  // Non-deterministic DOM output that drifts every frame must fail closed.
  const drifting = makeHarness(true, ['a', 'b', 'c', 'd'])
  await assert.rejects(
    captureStableScreenshot(drifting.command, drifting.evaluate, {}, 5000, { settleMs: 0 }),
    /did not converge/
  )
})
