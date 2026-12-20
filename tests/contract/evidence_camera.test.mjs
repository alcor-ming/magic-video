import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  evidenceCamera,
  evidenceFrame,
  evidencePlayback,
  evidenceProject,
} from '../../web/stage3d-core/evaluate/frame.mjs'

test('evidencePlayback coordinates freeze-frame, speed changes, reverse, and clipFps', () => {
  const keys = [
    { frame: 0, sourceFrame: 0 },
    { frame: 20, sourceFrame: 40 }, // 2x speed
    { frame: 40, sourceFrame: 40 }, // freeze
    { frame: 60, sourceFrame: 20 }, // -1x reverse
    { frame: 70, sourceFrame: 20, hold: true }, // explicit hold
    { frame: 80, sourceFrame: 60 },
  ]
  const fps = { p: 30, q: 1 }
  assert.deepEqual(evidencePlayback(keys, 10, 120, fps, 30), { sourceFrame: 20, mode: 'speed', speed: 2 })
  assert.deepEqual(evidencePlayback(keys, 30, 120, fps, 30), { sourceFrame: 40, mode: 'freeze', speed: 0 })
  assert.deepEqual(evidencePlayback(keys, 50, 120, fps, 30), { sourceFrame: 30, mode: 'reverse', speed: -1 })
  assert.deepEqual(evidencePlayback(keys, 75, 120, fps, 30), { sourceFrame: 20, mode: 'freeze', speed: 0 })
  assert.equal(evidenceFrame([], 15, 300, { p: 30, q: 1 }, 60), 30)
  assert.equal(evidenceFrame([], 30, 300, { p: 30000, q: 1001 }, 60), 60)
})

test('evidenceCamera logarithmic pan/zoom and evidenceProject maintain exact zero drift', () => {
  const keys = [
    { frame: 0, zoom: 1, ease: 'linear' },
    { frame: 20, roi: [480, 270, 960, 540], ease: 'linear', dim: 0.5 }, // 2x zoom centered on (960, 540)
    { frame: 40, focus: [1440, 360], zoom: 4, ease: 'smoothstep' },
  ]
  const c0 = evidenceCamera(keys, 0, 1920, 1080, [0, 0, 1920, 1080], 'cover')
  assert.equal(c0.zoom, 1)
  assert.deepEqual(evidenceProject(c0, 960, 540), [960, 540])

  // At midpoint of linear zoom 1 -> 2, log zoom = sqrt(2)
  const c10 = evidenceCamera(keys, 10, 1920, 1080, [0, 0, 1920, 1080], 'cover')
  assert.ok(Math.abs(c10.zoom - Math.SQRT2) < 1e-9)
  assert.ok(Math.abs(c10.dim - 0.25) < 1e-9)

  // At settled ROI frame 20, ROI [480, 270, 960, 540] maps EXACTLY to [0, 0, 1920, 1080]
  const c20 = evidenceCamera(keys, 20, 1920, 1080, [0, 0, 1920, 1080], 'cover')
  assert.equal(c20.zoom, 2)
  assert.deepEqual(evidenceProject(c20, 480, 270), [0, 0])
  assert.deepEqual(evidenceProject(c20, 1440, 810), [1920, 1080])
  assert.deepEqual(evidenceProject(c20, 960, 540), [960, 540])

  // At settled 4x focus [1440, 360], that exact pixel sits at screen center [960, 540]
  const c40 = evidenceCamera(keys, 40, 1920, 1080, [0, 0, 1920, 1080], 'cover')
  assert.equal(c40.zoom, 4)
  assert.deepEqual(evidenceProject(c40, 1440, 360), [960, 540])
  // And a point +50,+25 video px away lands at exact +200,+100 screen px (0.000 px drift)
  assert.deepEqual(evidenceProject(c40, 1490, 385), [1160, 640])

  // Clamping near corner prevents black void while keeping affine mapping exact
  const cEdge = evidenceCamera([{ frame: 0, focus: [100, 100], zoom: 2 }], 0, 1920, 1080, [0, 0, 1920, 1080], 'cover')
  assert.equal(cEdge.tx, 0)
  assert.equal(cEdge.ty, 0)
  assert.deepEqual(evidenceProject(cEdge, 100, 100), [200, 200])
})
