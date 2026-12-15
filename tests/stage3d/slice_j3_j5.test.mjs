import assert from 'node:assert/strict'
import { test } from 'node:test'
import { slice } from './slice.mjs'
import { delta00 } from './photometry.mjs'
import { semantics, stamps } from './semantics.mjs'
import { reviewSlice, moods, story } from './review.mjs'
import { channels } from '../../web/stage3d-core/inspect/channels.mjs'

test('J5 D65 CIEDE2000 reference pairs including hue wrap and neutral', () => {
  for (const [first, second, expected] of [
    [[50,2.6772,-79.7751],[50,0,-82.7485],2.0425],
    [[50,3.1571,-77.2803],[50,0,-82.7485],2.8615],
    [[50,0,0],[50,-1,2],2.3669],
    [[50,2.49,-.001],[50,-2.49,.0011],7.2195]
  ]) assert.ok(Math.abs(delta00(first,second) - expected) < .00005)
})

test('J3 J5 slice at 48 kHz, cuts, opening, caption, registered chart, sweep, 27 AOVs, cold and repeated RGBA', async () => {
  const build = await slice()
  semantics(build.plan)
  await stamps(build)
  const report = await reviewSlice(build)
  assert.equal(Object.keys(report.story).length,story.length)
  assert.equal(Object.keys(channels).length,9)
  for (const mood of moods) {
    assert.deepEqual(report.aov[mood].channels,Object.keys(channels))
    assert.equal(report.aov[mood].differentPixels,0)
  }
  console.log('J5 chart, face',report.deltaE00.chart.median,report.deltaE00.chart.p95,
    report.deltaE00.face.median,report.deltaE00.face.p95,'sweep',report.sweep[39].p10,report.sweep[39].p90)
})
