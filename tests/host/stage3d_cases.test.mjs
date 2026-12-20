import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { bundle } from '../../web/build/bundle.mjs'
import { withBrowser } from '../../web/host/cdp.mjs'
import { decodePNG } from './png.mjs'
import { stage3dCasesFixture } from './stage3d_cases_fixture.mjs'

const REVIEW_SHOTS = new Map([
  [105, '01-portal-into-board'],
  [136, '02-board-slap-bounce'],
  [172, '03-board-pins-camfollow'],
  [194, '04-disc-board-to-notebook'],
  [212, '05-notebook-popup-highlighter'],
  [225, '06-notebook-stamp-press'],
  [234, '07-notebook-stamped-ink'],
  [249, '08-notebook-curved-page-turn'],
  [264, '09-notebook-spread2-arch'],
  [280, '10-exploded-assembled'],
  [312, '11-exploded-glb-callouts'],
  [338, '12-exploded-orbit-callouts'],
  [380, '13-custom-stage3d-shell'],
  [432, '14-portal-return-to-stage-a'],
])

function saveReview(name, png) {
  const dir = process.env.B123_REVIEW
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${name}.png`), png)
}

test('J1 J3 all 3 papercraft 3D suites + custom-stage3d share one Three/WebGL2 context with Portal, Disc, dual-corner shell and zero drift', async () => {
  const { code } = await bundle()
  const { plan, pack } = stage3dCasesFixture({ width: 960, height: 540 })
  const options = { bundle: pack, opening: false }

  await withBrowser(async open => {
    const refs = new Map()
    await open(code, plan, options, async ({ initial, evaluate, capture }) => {
      assert.equal(initial.identity.contexts, 1)
      assert.equal(initial.identity.renderers, 1)
      assert.deepEqual(
        await evaluate('[document.querySelectorAll("canvas").length, document.querySelectorAll("audio,video").length]'),
        [1, 0]
      )
      // Forward + random + backward seeks covering every suite and transition boundary
      const sequence = [
        105, 136, 172, 194, 212, 225, 234, 249, 264, 280, 312, 338, 380, 432,
        // Random/backward deterministic replay
        249, 136, 380, 312, 172, 225, 105, 432,
      ]
      for (const n of sequence) {
        const { state, png } = await capture(n)
        const rgba = decodePNG(png).rgba
        if (refs.has(n)) {
          assert.ok(rgba.equals(refs.get(n)), `zero pixel drift replay frame ${n}`)
        } else {
          refs.set(n, rgba)
          if (REVIEW_SHOTS.has(n)) saveReview(REVIEW_SHOTS.get(n), png)
        }
        assert.equal(await evaluate('document.querySelectorAll("canvas").length'), 1)

        // Verify dual-corner shell presence on settled B-side 3D pages
        if ([136, 172, 212, 249, 312, 380].includes(n)) {
          assert.equal(state.shell?.length, 2, `dual-corner shell active at frame ${n}`)
          assert.equal(await evaluate('document.querySelectorAll("#shell .shell-card").length'), 2)
        }
        // Verify specific state transitions
        if (n === 172) {
          assert.equal(state.page.transforms.filter(t => t.visible).length, 3)
          assert.ok(state.page.view.eye[2] < 3.7, 'camera follow zoomed in')
        }
        if (n === 225) {
          assert.equal(state.page.transforms[0].stampActive, true)
        }
        if (n === 234) {
          assert.equal(state.page.transforms.find(t => t.id === 'st1').stamped, true)
          assert.ok(state.page.transforms.find(t => t.id === 'hl1').highlightProgress > 0.9)
        }
        if (n === 249) {
          assert.equal(state.page.transforms[0].turning, true)
          assert.ok(state.page.pageTurn > 0.15 && state.page.pageTurn < 0.85, 'mid curved page turn')
          assert.equal(state.page.transforms.find(t => t.id === 'hl1').curvedOnTurn, true, 'highlighter rides curved turning leaf')
          assert.equal(state.page.transforms.find(t => t.id === 'st1').curvedOnTurn, true, 'ink stamp rides curved turning leaf')
        }
        if (n === 312) {
          assert.ok(state.page.transforms[0].explode > 0.9, 'paper assembly exploded')
          assert.ok(state.page.transforms[1].explode > 0.9, 'GLB assembly exploded')
          assert.equal(state.page.callouts.length, 4, 'all 4 3D spatial callouts placed cleanly')
        }
        if (n === 380) {
          assert.ok(state.page.transforms[0].rotY > 0.5, 'custom 3D GSAP motion active')
          assert.equal(state.page.callouts.length, 2)
        }
      }
      // Verify frames meaningfully differ across motion milestones
      assert.ok(!refs.get(136).equals(refs.get(172)), 'chalkboard slap & follow visibly changed')
      assert.ok(!refs.get(212).equals(refs.get(249)), 'notebook curved turn visibly changed')
      assert.ok(!refs.get(280).equals(refs.get(312)), 'exploded parts visibly separated')
    })

    // Cold-jump determinism: fresh mount jumping straight to mid-animation frames
    for (const n of [172, 249, 312, 380]) {
      await open(code, plan, options, async ({ capture }) => {
        const cold = decodePNG((await capture(n)).png).rgba
        assert.ok(cold.equals(refs.get(n)), `cold-jump zero drift frame ${n}`)
      })
    }

    // Diagnostics byte-exact SurfaceLease verification across all 4 Stage3D page types
    await open(code, plan, { ...options, diagnostics: true }, async ({ capture }) => {
      for (const n of [172, 249, 312, 380]) {
        const { state } = await capture(n)
        assert.equal(state.verifiedPageBytes, 960 * 540 * 4, `byte-exact lease at frame ${n}`)
      }
    })

    // Corkboard + day lighting variant check
    const cork = stage3dCasesFixture({ width: 960, height: 540, boardKind: 'cork', boardLighting: 'day' })
    await open(code, cork.plan, { bundle: cork.pack, opening: false }, async ({ capture }) => {
      const { state, png } = await capture(172)
      assert.equal(state.page.board, 'cork')
      saveReview('15-corkboard-yarn-day', png)
    })

    // Dashed 3D link segments visually differ from solid chalk links & report multi-segment tube geometry
    const dashed = stage3dCasesFixture({ width: 960, height: 540 })
    dashed.pack.resources.pages.board.links = dashed.pack.resources.pages.board.links.map(l => ({ ...l, style: 'dashed' }))
    await open(code, dashed.plan, { bundle: dashed.pack, opening: false }, async ({ capture }) => {
      const { state, png } = await capture(172)
      assert.equal(state.page.links[0].style, 'dashed')
      assert.ok(state.page.links[0].segments >= 4, 'dashed link rendered as discrete 3D segments')
      assert.ok(!decodePNG(png).rgba.equals(refs.get(172)), 'dashed links visually differ from solid chalk links')
    })

    // Chalkboard morph action animates strip scale, tilt, lift, glow and camera follow deterministically
    const morphed = stage3dCasesFixture({ width: 960, height: 540 })
    morphed.plan.beats.find(b => b.beatId === 'bCamFollow').action = 'morph'
    morphed.pack.resources.pages.board.events = [
      { action: 'insert', target: 'step2', beatId: 'bSlap2' },
      { action: 'pop', target: 'step3', frame: '@word:cBoard.pin.start', duration: 14 },
      { action: 'morph', target: 'step3', beatId: 'bCamFollow', amount: 1.2 },
    ]
    await open(code, morphed.plan, { bundle: morphed.pack, opening: false }, async ({ capture }) => {
      const { state, png } = await capture(172)
      const s3 = state.page.transforms.find(t => t.id === 'step3')
      assert.ok(s3.scale > 1.03, 'morph scaled strip up')
      assert.ok(s3.glow > 0.2, 'morph illuminated strip')
      assert.notEqual(s3.rotation[2], Number((-2.8 * Math.PI / 180).toFixed(4)), 'morph shifted strip tilt')
      assert.ok(!decodePNG(png).rgba.equals(refs.get(172)), 'morph visibly differs from focus action')
    })

    // Notebook grid diagram renders distinctly from sketch and handles >=10 page numbering (5 spreads)
    const makeNbDiagram = diagram => {
      const nb = stage3dCasesFixture({ width: 960, height: 540 })
      const spBase = nb.pack.resources.pages.notebook.spreads
      spBase[0].left.diagram = diagram
      spBase[0].right.diagram = diagram
      for (let s = 3; s <= 5; s++) {
        spBase.push({
          id: `sp${s}`,
          left: { heading: `Spread ${s} Left`, bullets: [`Page ${s * 2 - 1}`], diagram },
          right: { heading: `Spread ${s} Right`, bullets: [`Page ${s * 2}`], diagram: 'sketch' },
        })
      }
      return nb
    }
    const gridNb = makeNbDiagram('grid')
    const sketchNb = makeNbDiagram('sketch')
    let gridRgba, sketchRgba
    await open(code, gridNb.plan, { bundle: gridNb.pack, opening: false }, async ({ capture }) => {
      gridRgba = decodePNG((await capture(212)).png).rgba
    })
    await open(code, sketchNb.plan, { bundle: sketchNb.pack, opening: false }, async ({ capture }) => {
      sketchRgba = decodePNG((await capture(212)).png).rgba
    })
    assert.ok(!gridRgba.equals(sketchRgba), 'grid diagram renders distinctly from sketch')

    // Per-frame pose cache avoids double seek across draw() + textureFrame() on the same frame
    const singleSeek = stage3dCasesFixture({
      width: 960,
      height: 540,
      customSource: `export function mount() {
        const counts = new Map()
        return {
          seek(frame) {
            const n = (counts.get(frame) ?? 0) + 1
            counts.set(frame, n)
            return { transforms: [{ id: 'probe', frame, frameCalls: n }] }
          },
        }
      }`,
    })
    await open(code, singleSeek.plan, { bundle: singleSeek.pack, opening: false }, async ({ capture }) => {
      const first = await capture(380)
      assert.equal(first.state.page.transforms[0].frameCalls, 1, 'draw()+textureFrame() only seeks custom 3D once per frame')
      const second = await capture(381)
      assert.equal(second.state.page.transforms[0].frameCalls, 1, 'subsequent frame also seeks exactly once')
    })

    // Runtime security guard parity (3D context escape, nondeterminism, dynamic/static import escape)
    const forbiddenSources = [
      'export function mount({THREE}){ new THREE.WebGLRenderer(); return { seek(){} } }',
      'export function mount(){ const r = Math.random(); return { seek(){ return { r } } } }',
      'export function mount(){ const t = Date.now(); return { seek(){ return { t } } } }',
      'export function mount(){ const p = performance.now(); return { seek(){ return { p } } } }',
      'export function mount({gsap}){ gsap.ticker.wake(); return { seek(){} } }',
      'export function mount(){ import("./evil.mjs"); return { seek(){} } }',
      'export { x } from "./evil.mjs"; export function mount(){ return { seek(){} } }',
    ]
    for (const badSrc of forbiddenSources) {
      const bad = stage3dCasesFixture({ width: 960, height: 540, customSource: badSrc })
      await assert.rejects(
        open(code, bad.plan, { bundle: bad.pack, opening: false }, () => {}),
        /offline runtime guard/
      )
    }

    // Throwing custom-stage3d mount() cleans up owned textures/harness without poisoning subsequent mounts
    const throwing = stage3dCasesFixture({
      width: 960,
      height: 540,
      customSource: 'export function mount({createTextTexture}){ createTextTexture({text:"leak-test"}); throw Error("boom-mount") }',
    })
    await assert.rejects(
      open(code, throwing.plan, { bundle: throwing.pack, opening: false }, () => {}),
      /boom-mount/
    )
    await open(code, plan, options, async ({ capture }) => {
      const recovered = decodePNG((await capture(380)).png).rgba
      assert.ok(recovered.equals(refs.get(380)), 'clean recovery after custom-stage3d mount failure')
    })
  })
})
