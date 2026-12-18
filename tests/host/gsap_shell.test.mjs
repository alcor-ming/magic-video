import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { bundle } from '../../web/build/bundle.mjs'
import { withBrowser } from '../../web/host/cdp.mjs'
import { intersects, shellRects, subtitleRect } from '../../web/stage3d-core/evaluate/frame.mjs'
import { paperFixture } from '../stage3d/paper_fixture.mjs'
import { pageFixture } from './pages_fixture.mjs'
import { decodePNG } from './png.mjs'

test('J1 J3 offline gsap deterministic timeline, zero-diff random seek and stale seek isolation', async () => {
  const pagePassSource = readFileSync(new URL('../../web/stage3d-core/render/page-pass.mjs', import.meta.url), 'utf8')
  assert.ok(!pagePassSource.includes('portraits') && !pagePassSource.includes('uniform bool shell'),
    'page-pass.mjs must not composite WebGL shell')
  const { code } = await bundle()
  const { plan, pack } = pageFixture()
  const domEdit = plan.edit.find(e => e.primarySurface.kind === 'Page')
  assert.ok(domEdit)
  const mountOverlay = `(() => {
    const marker = document.createElement('div')
    marker.id = 'gsap-probe'
    marker.style.cssText = 'position:absolute;left:420px;top:240px;width:160px;height:90px;background:#c84b31;border:4px solid #fff3d6;border-radius:12px;pointer-events:none'
    document.querySelector('main').append(marker)
    const tl = bridge.motion.timeline('probe-motion', {}, { startFrame: 96 })
    tl.fromTo(marker, { x: 0, y: 0, opacity: 0.25, scale: 0.8 }, { x: 240, y: -60, opacity: 1, scale: 1.15, duration: 1, ease: 'power2.inOut' }, 0)
    return {
      version: bridge.motion.version,
      paused: bridge.motion.paused && tl.paused(),
      timelines: Object.keys(__timelines),
      rootPaused: __timelines[Object.keys(__timelines)[0]].paused
    }
  })()`

  const refs = new Map()
  await withBrowser(async open => {
    await open(code, plan, { bundle: pack, diagnostics: true }, async ({ capture, evaluate }) => {
      const info = await evaluate(mountOverlay)
      assert.equal(info.version, '3.15.1')
      assert.equal(info.paused, true)
      assert.equal(info.rootPaused, true)
      assert.equal(info.timelines.length, 1)
      await assert.rejects(evaluate("bridge.motion.timeline('bad', { paused: false })"), /must be paused/)

      for (const n of [96, 104, 111, 126, 111, 96, 126, 104, 111]) {
        const { png } = await capture(n)
        const rgba = decodePNG(png).rgba
        if (refs.has(n)) assert.ok(rgba.equals(refs.get(n)), 'GSAP random replay mismatch at ' + n)
        refs.set(n, rgba)
      }
      assert.ok(!refs.get(96).equals(refs.get(111)), 'GSAP timeline must visibly advance between frames')
      assert.ok(!refs.get(111).equals(refs.get(126)), 'GSAP timeline must visibly advance to end frame')

      // Ticker stays asleep: waiting 80ms after seek causes zero drift.
      await evaluate('new Promise(done => setTimeout(done, 80))')
      const settled = await capture(111)
      assert.ok(decodePNG(settled.png).rgba.equals(refs.get(111)), 'GSAP ticker drifted while idle')

      // Stale and timed-out seeks never mutate GSAP timeline state.
      const race = await evaluate(`(async () => {
        const stale = bridge.seek(126, { delay: 80 }).catch(e => e.message)
        const fresh = await bridge.seek(104)
        const old = await stale
        const expired = await bridge.seek(126, { delay: 80, timeout: 5 }).catch(e => e.message)
        await new Promise(done => setTimeout(done, 100))
        return [old, expired, bridge.motion.lastFrame(), fresh.sync.n]
      })()`)
      assert.deepEqual(race, ['stale seek', 'seek timeout', 104, 104])
      assert.ok(decodePNG((await capture(104)).png).rgba.equals(refs.get(104)))
    })

    for (const n of [111, 96, 126]) {
      await open(code, plan, { bundle: pack, diagnostics: true }, async ({ capture, evaluate }) => {
        await evaluate(mountOverlay)
        const rgba = decodePNG((await capture(n)).png).rgba
        assert.ok(rgba.equals(refs.get(n)), 'GSAP cold seek mismatch at ' + n)
      })
    }
  })
})

test('J3 top-level shell works on DOM B-side with safe-zone CSS vars and identical protection gates', async () => {
  const { code } = await bundle()
  const { plan, pack } = pageFixture()
  // Switch the first B segment (96..120) to built-in DOM page lantern-cutaway while keeping shell active:
  // at sourceIn=48, frame 108 has localFrame=60 (wick label top=44%, bottom=55% < right shell top 55.56% -> clear),
  // whereas sourceIn=0 at frame 108 collides with right shell -> rejected by the unified protection gate!
  plan.assets['lantern-cutaway'] = { id: 'lantern-cutaway', kind: 'page', frames: 120 }
  plan.edit[1].primarySurface = { kind: 'Page', instanceId: 'dom-page', cardId: 'lantern-cutaway', inFrame: 96, sourceIn: 48 }
  delete plan.edit[2].shell
  plan.edit[2].primarySurface = { kind: 'Page', instanceId: 'dom-plain', cardId: 'lantern-cutaway', inFrame: 120, sourceIn: 48 }
  plan.shellRuns = plan.shellRuns.flatMap(run => [
    { ...run, span: [96, 120], enter: [96, 102], exit: [114, 120] },
    { ...run, span: [150, 360], enter: [150, 156], exit: [354, 360] }
  ])
  delete pack.resources.pages['lantern-cutaway']
  const domPack = structuredClone(pack)
  delete domPack.resources.fonts

  const readCss = `(() => {
    const main = getComputedStyle(document.querySelector('main'))
    const page = getComputedStyle(document.querySelector('#page'))
    const keys = ['--mv-safe-top','--mv-safe-right','--mv-safe-bottom','--mv-safe-left','--mv-safe-width','--mv-safe-height',
      '--mv-subtitle-top','--mv-subtitle-height','--mv-subtitle-inset','--mv-brand-bottom','--mv-brand-right',
      '--mv-shell-left','--mv-shell-right','--mv-shell-top','--mv-shell-bottom']
    return {
      canvases: document.querySelectorAll('canvas').length,
      canvasHidden: document.querySelector('canvas').hidden,
      pageHidden: document.querySelector('#page').hidden,
      shellHidden: document.querySelector('#shell').hidden,
      shellCards: document.querySelectorAll('#shell .shell-card').length,
      plate: document.querySelector('#caption .plate')?.textContent ?? null,
      mainVars: Object.fromEntries(keys.map(k => [k, main.getPropertyValue(k).trim()])),
      pageVars: Object.fromEntries(keys.map(k => [k, page.getPropertyValue(k).trim()]))
    }
  })()`

  const refs = new Map()
  await withBrowser(async open => {
    await open(code, plan, { bundle: domPack }, async ({ capture, evaluate }) => {
      // Stage A (frame 0): no shell, safe-left = 5%
      await capture(0)
      const stageDom = await evaluate(readCss)
      assert.equal(stageDom.canvases, 1)
      assert.equal(stageDom.canvasHidden, false)
      assert.equal(stageDom.pageHidden, true)
      assert.equal(stageDom.shellHidden, true)
      assert.equal(stageDom.mainVars['--mv-shell-left'], '0%')
      assert.equal(stageDom.mainVars['--mv-safe-left'], '5%')

      // DOM B-side with active top-level shell (frame 108): canvas hidden, #page + #shell both visible!
      const domWithShell = await capture(108)
      const domInfo = await evaluate(readCss)
      assert.equal(domInfo.canvases, 1)
      assert.equal(domInfo.canvasHidden, true)
      assert.equal(domInfo.pageHidden, false)
      assert.equal(domInfo.shellHidden, false)
      assert.equal(domInfo.shellCards, 2)
      assert.equal(domInfo.plate, null)
      assert.equal(domWithShell.state.captionContext.hideSpeakerPlate, true)
      assert.equal(domWithShell.state.pagePasses, 0)
      assert.deepEqual(domInfo.mainVars, domInfo.pageVars)
      assert.equal(domInfo.pageVars['--mv-subtitle-top'], '81%')
      assert.equal(domInfo.pageVars['--mv-subtitle-inset'], '19%')
      const safeRect = domWithShell.state.layout.safeZone.rect
      const brand = domWithShell.state.layout.blockers.find(b => b.id === 'brand').rect
      for (const reserved of [subtitleRect, brand, shellRects.left, shellRects.right]) {
        assert.equal(intersects(safeRect, reserved), false)
      }
      assert.equal(parseFloat(domInfo.pageVars['--mv-safe-left']), shellRects.left[0] + shellRects.left[2])
      assert.equal(parseFloat(domInfo.pageVars['--mv-shell-right']), 100 - shellRects.right[0])
      assert.ok(domWithShell.state.projectionReport.dom.some(b => b.id === 'left'))
      assert.ok(domWithShell.state.projectionReport.dom.some(b => b.id === 'right'))
      refs.set(108, decodePNG(domWithShell.png).rgba)

      // DOM B-side with shell disabled (frame 130): shell hides and safe-left relaxes to 5%.
      await capture(130)
      const plainDom = await evaluate(readCss)
      assert.equal(plainDom.canvasHidden, true)
      assert.equal(plainDom.pageHidden, false)
      assert.equal(plainDom.shellHidden, true)
      assert.equal(plainDom.pageVars['--mv-shell-left'], '0%')
      assert.equal(plainDom.pageVars['--mv-safe-left'], '5%')

      // WebGL textured B-side with active top-level shell (frame 167): canvas visible, #page hidden, #shell visible!
      const glWithShell = await capture(167)
      const glInfo = await evaluate(readCss)
      assert.equal(glInfo.canvasHidden, false)
      assert.equal(glInfo.pageHidden, true)
      assert.equal(glInfo.shellHidden, false)
      assert.equal(glInfo.shellCards, 2)
      assert.equal(glInfo.mainVars['--mv-safe-left'], domInfo.pageVars['--mv-safe-left'])
      refs.set(167, decodePNG(glWithShell.png).rgba)

      // Random replay back to DOM B-side with shell is byte-identical.
      assert.ok(decodePNG((await capture(108)).png).rgba.equals(refs.get(108)))
      assert.ok(decodePNG((await capture(167)).png).rgba.equals(refs.get(167)))
    })

    // Cold seek to DOM B-side with shell is byte-identical.
    await open(code, plan, { bundle: domPack }, async ({ capture }) => {
      assert.ok(decodePNG((await capture(108)).png).rgba.equals(refs.get(108)))
    })

    // Protection gate: when a 3rd guest speaker takes over on DOM B-side with shell, the floating .plate restores
    // and is checked against lantern-cutaway's protectedRects ([25, 5, 50, 72] extends to y=77% -> plate collision!).
    const guestPlan = structuredClone(plan)
    const guestPack = structuredClone(domPack)
    guestPack.resources.speakers.guest = { displayName: 'GUEST' }
    guestPlan.speakers.guest = 'right'
    const cap108 = guestPlan.captions.find(c => c.span[0] <= 108 && c.span[1] > 108)
    cap108.speakerId = 'guest'
    guestPlan.speakerPlates = []
    await assert.rejects(
      open(code, guestPlan, { bundle: guestPack }, ({ capture }) => capture(108)),
      /page plate collision/
    )
    // With a wider caption strip whose right-aligned .plate sits outside x=[25,75], guest .plate renders cleanly.
    const wideGuestPlan = structuredClone(guestPlan)
    const wideCap = wideGuestPlan.captions.find(c => c.span[0] <= 108 && c.span[1] > 108)
    wideCap.runs = [{ text: 'W'.repeat(21), highlightFrame: 96 }]
    await open(code, wideGuestPlan, { bundle: guestPack }, async ({ capture, evaluate }) => {
      const { state } = await capture(108)
      assert.equal(state.captionContext.hideSpeakerPlate, false)
      assert.equal(await evaluate("document.querySelector('#caption .plate').textContent"), 'GUEST')
    })

    // DOM B-side protectedRects colliding directly with right shell (sourceIn=0 -> wick bottom 59.78% > 55.56%).
    const shellCollidePlan = structuredClone(plan)
    shellCollidePlan.edit[1].primarySurface.sourceIn = 0
    await assert.rejects(
      open(code, shellCollidePlan, { bundle: domPack }, ({ capture }) => capture(108)),
      /reserved collision/
    )

    // DOM B-side reserved collision when a custom reserved rect overlaps lantern-cutaway protectedRects.
    await assert.rejects(
      open(code, plan, { bundle: domPack, reserved: [[36, 5, 10, 6]] }, ({ capture }) => capture(108)),
      /reserved collision/
    )

    // Missing glyph on shell displayName is still rejected by CDP font verification on WebGL B-side too.
    const badFontPack = structuredClone(pack)
    badFontPack.resources.speakers.mei.displayName = '缺字'
    await assert.rejects(
      open(code, plan, { bundle: badFontPack }, ({ capture }) => capture(167)),
      /system fallback/
    )
  })
})

test('J2 J3 paper-stage multi-segment stage.actions and @cue/@word states/beats render deterministically', async () => {
  const { code } = await bundle()
  const { input, pack } = paperFixture()
  // Add word alignment on cue `lift` and drive actor state, expression beat, and multi-segment flipY via @cue/@word.
  const lift = input.table.cues.find(c => c.id === 'lift')
  const mid = Math.floor((lift.start + lift.end) / 2)
  lift.chars = [
    { c: 'A', aligned: true, start: lift.start, end: mid },
    { c: 'B', aligned: true, start: mid, end: lift.end }
  ]
  lift.words = [{ id: 'rise', range: [0, 2] }]
  input.table.lines = { ...(input.table.lines ?? {}), [lift.text]: 'AB' }

  const signFlip = input.show.match(/.*sign\.flipY.*/)[0]
  input.show = input.show.replace(signFlip, [
    '    - {target: sign.flipY, span: ["@word:lift.rise.start", "@word:lift.rise.start + 12f"], delta: [0, 180, 0], after: hold}',
    '    - {target: sign.flipY, span: ["@word:lift.rise.end - 12f", "@word:lift.rise.end"], delta: [0, -180, 0], after: hold}'
  ].join('\n'))
  const baseA = input.resources.actors.first
  const altPose = structuredClone(baseA)
  delete altPose.receiver
  delete altPose.speakerId
  delete altPose.states
  delete altPose.flipX
  altPose.span = ['@word:lift.rise.start', '@word:lift.rise.end']
  baseA.states = [altPose]
  pack.resources.actors.first.states = [structuredClone(altPose)]
  input.resources.stages.club.beats = [
    { node: 'a', expression: 'joy', mixFrames: 3, span: ['@word:lift.rise.start', '@word:lift.rise.end'] }
  ]
  input.resources.stages.club.nonFrontal = []

  const plan = JSON.parse(execFileSync('python3', ['-B', '-c', `
import json, sys
from importlib import import_module
from core.domain.timeline.compiler import compile_show
from core.domain.work.plan import bind_paper
a = json.load(sys.stdin)
import_module('core.media.import.inputs').resources(a['resources'])
plan, _ = compile_show(a['show'], a['table'], 'synthetic')
print(json.dumps(bind_paper(a['resources'], dict(plan, voiceEnvelope=a['env']), a['table']), default=dict))
`], { input: JSON.stringify(input) }))

  assert.equal(plan.stage.actions['sign.flipY'].events.length, 2)
  const [beatStart, beatEnd] = plan.stage.paper.actors.a.beats[0].span
  assert.deepEqual(plan.stage.paper.actors.a.poses[1].span, [beatStart, beatEnd])
  assert.ok(Number.isInteger(beatStart) && Number.isInteger(beatEnd) && beatEnd > beatStart)
  const midBeat = Math.floor((beatStart + beatEnd) / 2)

  await withBrowser(open => open(code, plan, { bundle: pack, mode: 'preview', opening: false }, async ({ capture }) => {
    const first = await capture(beatStart)
    const middle = await capture(midBeat)
    const after = await capture(beatEnd)
    assert.equal(first.state.paper.actors.a.face.base, 0)
    assert.equal(first.state.paper.actors.a.face.expression, 'joy')
    assert.ok(Math.abs(middle.state.paper.props.sign.flipY - Math.PI) < 1e-9)
    assert.ok(Math.abs(after.state.paper.props.sign.flipY) < 1e-9)
    assert.equal(after.state.paper.actors.a.face.base, -1)
    assert.equal(after.state.paper.actors.a.face.expression, null)
    const replayMid = await capture(midBeat)
    assert.ok(decodePNG(replayMid.png).rgba.equals(decodePNG(middle.png).rgba), 'multi-segment paper replay mismatch')
  }))
})
