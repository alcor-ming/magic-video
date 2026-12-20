import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bundle } from '../../web/build/bundle.mjs'
import { withBrowser } from '../../web/host/cdp.mjs'
import { preparePaperBundle } from '../../web/stage3d-core/compile/node.mjs'
import { stage3dCasesFixture } from '../host/stage3d_cases_fixture.mjs'
import { rank } from '../stage3d/photometry.mjs'
import { captureRecipe, present, preview, receiver } from './delivery.mjs'

const SAMPLE_FRAMES = [
  105, 119, 120, 136, 154, 172,
  194, 212, 225, 234, 249, 264,
  275, 294, 312, 338,
  360, 380, 405, 432,
]

function stats(rows) {
  const times = rows.map(r => r.ms)
  return {
    count: times.length,
    mean: Number((times.reduce((a, b) => a + b, 0) / times.length).toFixed(2)),
    p95: Number(rank(times, 0.95).toFixed(2)),
    max: Number(Math.max(...times).toFixed(2)),
  }
}

test('J6 Side B 3D papercraft suites + custom-stage3d meet full HD preview/final frame budgets with zero drift and zero context loss', async () => {
  const { code } = await bundle()
  const { plan, pack } = stage3dCasesFixture({ width: 1920, height: 1080 })
  const preparedPaper = await preparePaperBundle(plan, pack)

  await withBrowser(async open => {
    for (const mode of ['preview', 'final']) {
      await open(code, plan, { bundle: pack, preparedPaper, opening: false, mode }, async session => {
        const sink = receiver()
        await session.capture(172) // warmup frame
        let rows
        if (mode === 'preview') {
          rows = await preview(session, SAMPLE_FRAMES)
        } else {
          rows = []
          const seen = new Map()
          for (const frame of [...SAMPLE_FRAMES, 172, 249, 312, 380]) {
            const { row, state, rgba } = await present(session, frame, sink)
            assert.equal(state.losses, 0)
            if (seen.has(frame)) {
              assert.ok(rgba.equals(seen.get(frame)), `J6 full-HD replay zero drift frame ${frame}`)
            } else {
              seen.set(frame, rgba)
              rows.push(row)
            }
          }
          const receipt = await sink.drain()
          assert.equal(receipt.completed, SAMPLE_FRAMES.length + 4)
        }
        const summary = stats(rows)
        console.log('Stage3D Cases J6', mode, JSON.stringify(summary))
        if (mode === 'preview') {
          assert.ok(summary.p95 <= 32, `preview p95 ${summary.p95}ms exceeded 32ms`)
        } else {
          assert.ok(summary.p95 <= 120, `final p95 ${summary.p95}ms exceeded 120ms`)
          assert.ok(summary.mean <= 100, `final mean ${summary.mean}ms exceeded 100ms`)
        }
      })
    }
  }, captureRecipe())
})
