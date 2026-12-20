import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bundle } from '../../web/build/bundle.mjs'
import { withBrowser } from '../../web/host/cdp.mjs'
import { decodePNG } from '../host/png.mjs'
import { stage3dCasesFixture } from '../host/stage3d_cases_fixture.mjs'

function changedPixels(a, b, threshold = 24) {
  let count = 0
  for (let i = 0; i < a.length; i += 4) {
    if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) >= threshold) {
      count++
    }
  }
  return count
}

function meanAbsDiff(a, b) {
  let sum = 0
  const n = a.length / 4
  for (let i = 0; i < a.length; i += 4) {
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])
  }
  return sum / (n * 3)
}

test('J4 physical papercraft 3D suites verify strip bounce, curved leaf, highlighter/stamp persistence, and 3D leader-line tracking', async () => {
  const { code } = await bundle()
  const { plan, pack } = stage3dCasesFixture({ width: 960, height: 540 })

  await withBrowser(async open => {
    await open(code, plan, { bundle: pack, opening: false }, async ({ capture }) => {
      // 1. Chalkboard: strip2 starts hidden before beat, bounces in at 136, settles with shadow & camera follow at 172
      const bBefore = await capture(124)
      const bSlap = await capture(136)
      const bSettled = await capture(172)
      assert.equal(bBefore.state.page.transforms[1].visible, false)
      assert.equal(bSlap.state.page.transforms[1].visible, true)
      assert.ok(bSlap.state.page.transforms[1].thickness >= 0.018)
      assert.ok(bBefore.state.page.view.eye[2] > bSettled.state.page.view.eye[2], 'camera followed active beat closer')
      assert.ok(meanAbsDiff(decodePNG(bBefore.png).rgba, decodePNG(bSettled.png).rgba) > 4)

      // 2. Notebook: highlighter stroke sweeps across paper, stamp leaves persistent ink after prop leaves, curved page turns smoothly
      const nInit = await capture(200)
      const nHi = await capture(214)
      const nStamped = await capture(235)
      const nMidTurn = await capture(249)
      const nSpread2 = await capture(264)

      assert.equal(nInit.state.page.transforms.find(t => t.id === 'hl1').highlightProgress, 0)
      assert.ok(nHi.state.page.transforms.find(t => t.id === 'hl1').highlightProgress > 0.8)
      assert.equal(nStamped.state.page.transforms.find(t => t.id === 'st1').stamped, true)
      assert.equal(nStamped.state.page.transforms[0].stampActive, false, 'wooden stamp retracted while ink remains')
      assert.ok(changedPixels(decodePNG(nHi.png).rgba, decodePNG(nStamped.png).rgba, 24) > 800, 'stamp impression visible on paper')

      assert.equal(nMidTurn.state.page.transforms[0].turning, true)
      assert.ok(nMidTurn.state.page.pageTurn > 0.2 && nMidTurn.state.page.pageTurn < 0.8)
      assert.equal(nMidTurn.state.page.transforms.find(t => t.id === 'hl1').curvedOnTurn, true, 'highlighter stays attached on turning leaf')
      assert.equal(nMidTurn.state.page.transforms.find(t => t.id === 'st1').curvedOnTurn, true, 'stamp ink stays attached on turning leaf')
      assert.equal(nSpread2.state.page.spreadIndex, 1)
      assert.ok(nSpread2.state.page.popupUnfold > 0.9, 'spread 2 origami pop-up unfolded')
      assert.ok(meanAbsDiff(decodePNG(nStamped.png).rgba, decodePNG(nMidTurn.png).rgba) > 3)

      // 3. Exploded diagram: parts separate along 3D vectors and 3D spatial leader-line anchors track moving parts + orbit
      const eAssembled = await capture(280)
      const eExploded = await capture(312)
      const eOrbited = await capture(338)

      assert.ok(eAssembled.state.page.transforms[0].explode < 0.35)
      assert.ok(eExploded.state.page.transforms[0].explode > 0.95)
      assert.ok(eExploded.state.page.transforms[1].explode > 0.95)
      const a0 = eAssembled.state.page.callouts.find(c => c.id === 'cCap').anchor
      const a1 = eExploded.state.page.callouts.find(c => c.id === 'cCap').anchor
      const a2 = eOrbited.state.page.callouts.find(c => c.id === 'cCap').anchor
      const g1 = eExploded.state.page.callouts.find(c => c.id === 'cGlbTop').anchor
      const g2 = eOrbited.state.page.callouts.find(c => c.id === 'cGlbTop').anchor
      assert.ok(Math.hypot(a1[0] - a0[0], a1[1] - a0[1]) > 60, 'leader anchor tracked exploded cap motion')
      assert.ok(Math.hypot(a2[0] - a1[0], a2[1] - a1[1]) > 25, 'cap leader anchor tracked 3D camera orbit')
      assert.ok(Math.hypot(g2[0] - g1[0], g2[1] - g1[1]) > 25, 'GLB leader anchor tracked 3D camera orbit')
      assert.ok(meanAbsDiff(decodePNG(eAssembled.png).rgba, decodePNG(eExploded.png).rgba) > 3)
    })
  })
})
