import assert from 'node:assert/strict'
import { test } from 'node:test'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { withModules } from '../../distribution/runtime/recipe.mjs'
import { coverageMips } from '../../web/stage3d-core/compile/coverage.mjs'
import { compilePaper } from '../../web/stage3d-core/compile/paper.mjs'
import { createPaper } from '../../web/stage3d-core/world/paper.mjs'
import { floorContacts } from '../../web/stage3d-core/world/contact.mjs'
import { admit, review } from './export_checkpoint1.mjs'

test('J4 only the declared synthetic RGBA8, no metadata, thumbnails, LFS or trailing data', () => {
  const { art, image } = admit()
  assert.equal(art.origin, 'synthetic')
  assert.equal(image.pixel(286, 788)[3], 0)
  assert.equal(image.pixel(914, 600)[3], 0)
  for (const [column, row] of art.feet) {
    assert.equal(image.pixel(column, row - 1)[3], 255)
    assert.equal(image.pixel(column, row)[3], 0)
  }
})

test('J4 straight edges bleed valid RGB and downsample alpha-weighted linear light', () => {
  const [base, mip] = coverageMips({ width: 2, height: 2, rgba: Uint8Array.of(
    255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 0, 0, 255, 255, 255, 0) })
  assert.deepEqual([...base.data.slice(8)], [255, 0, 0, 0, 0, 255, 0, 0])
  assert.deepEqual([...mip.data], [188, 188, 0, 128])
})

function area({ vertices, indices }) {
  let total = 0
  for (let offset = 0; offset < indices.length; offset += 3) {
    const first = 2 * indices[offset], second = 2 * indices[offset + 1], third = 2 * indices[offset + 2]
    total += Math.abs((vertices[second] - vertices[first]) * (vertices[third + 1] - vertices[first + 1]) -
      (vertices[second + 1] - vertices[first + 1]) * (vertices[third] - vertices[first])) / 2
  }
  return total
}

function shellEdges(parts) {
  const edges = new Map()
  for (const part of parts) {
    const positions = part.geometry.attributes.position
    const indices = part.geometry.index.array
    const keys = Array.from({ length: positions.count }, (_, index) =>
      [positions.getX(index), positions.getY(index), positions.getZ(index)].join())
    for (let offset = 0; offset < indices.length; offset++) {
      const from = keys[indices[offset]], to = keys[indices[offset % 3 === 2 ? offset - 2 : offset + 1]]
      const key = from < to ? `${from}/${to}` : `${to}/${from}`
      const sign = from < to ? 1 : -1
      const edge = edges.get(key) ?? { uses: 0, balance: 0 }
      edge.uses++
      edge.balance += sign
      edges.set(key, edge)
    }
  }
  return [...edges.values()].filter(edge => edge.uses !== 2 || edge.balance !== 0).length
}

test('J4 closed 4 mm shell, recessed holes, narrow non-overlapping support and complete coverage mips', async () => {
  const { art, image } = admit()
  await withModules(async modules => {
    const THREE = await import(pathToFileURL(join(modules, 'three/build/three.module.js')))
    for (const thickness of [.0019, .0051]) {
      assert.throws(() => compilePaper(THREE, image, { ...art, thickness }), /dimensions/)
    }
    const compiled = compilePaper(THREE, image, art)
    const { mips, core, fringe } = compiled
    assert.ok(core.holes >= 2)
    assert.ok(area(fringe) < .15 * area(core))
    const coverage = mips.map(({ data, width, height }, level) => {
      assert.equal(width, Math.max(1, art.width >> level))
      assert.equal(height, Math.max(1, art.height >> level))
      let covered = 0
      for (let offset = 3; offset < data.length; offset += 4) if (data[offset] >= 128) covered++
      return covered / (width * height)
    })
    assert.equal(mips.at(-1).data.length, 4)
    for (const [level, mip] of mips.entries()) {
      assert.ok(Math.abs(coverage[level] - coverage[0]) <= .0002 + 1 / (mip.width * mip.height))
    }
    for (let index = 0; index < core.vertices.length; index += 2) {
      const column = Math.floor(core.vertices[index]), row = Math.floor(core.vertices[index + 1])
      assert.ok(image.pixel(column, row)[3] >= 128)
    }
    const paper = createPaper(THREE, compiled)
    assert.equal(shellEdges([paper.face, paper.wall]), 0)
    paper.wall.geometry.computeBoundingBox()
    const { max, min } = paper.wall.geometry.boundingBox
    assert.ok(Math.abs(max.z - min.z - .004) < 1e-8)
    assert.equal(paper.edge.customDepthMaterial.map, paper.face.material.map)
    assert.equal(paper.edge.material.map, paper.face.material.map)
    const floor = new THREE.MeshStandardMaterial()
    const compile = floor.onBeforeCompile
    const contacts = floorContacts(THREE, paper, floor)
    for (const [lift, strength] of [[0, 1], [.09, .5], [.18, 0]]) {
      paper.group.position.set(.3, lift, -.4)
      paper.group.rotation.y = .63
      contacts.update()
      for (const [index, point] of contacts.feet.entries()) {
        const anchor = paper.group.localToWorld(paper.anchors[index].clone())
        assert.ok(point.distanceTo(anchor.setY(0)) < 1e-8)
        assert.equal(contacts.strength.getComponent(index), strength)
      }
    }
    contacts.dispose()
    assert.equal(floor.onBeforeCompile, compile)
    floor.dispose()
    paper.dispose()
  })
})

test('J4 hardware replay and shutdown', async context => {
  const report = await review()
  await context.test('single Three and WebGL2, real 4x floating point FBO, linear resolve and discrete IDs', () => {
    const { hardware, backgrounds, id, a2c } = report
    assert.ok(hardware.verified)
    assert.equal(hardware.canvasMSAA, false)
    assert.deepEqual(hardware.identity, { namespace: true, constructors: true, contexts: 1, renderers: 1, revision: '187' })
    assert.equal(hardware.fbo.samples, 4)
    assert.ok(hardware.fbo.color.includes(4) && hardware.fbo.depth.includes(4))
    assert.deepEqual(hardware.fbo.formats, ['RGBA16F', 'DEPTH_COMPONENT24'])
    assert.deepEqual(a2c.material, { a2c: true, noBlending: true, depthTest: true, depthWrite: true,
      alphaTest: 0, mips: 11, wall: .95 })
    assert.ok(backgrounds.uncoveredSamples.every(count => count > 0))
    assert.ok(backgrounds.linearErrorP95 < .015)
    assert.ok(id.hits > 300000 && id.hits < 370000)
    assert.equal(id.fractional, 0)
  })
  await context.test('ground pixels reproduce silhouette, hair and open sleeve and lantern holes', () => {
    const shadow = report.shadow
    assert.ok(shadow.silhouetteIoU > .94)
    assert.ok(shadow.hair > 100 && shadow.visibleHair > shadow.hair / 2)
    assert.ok(Math.max(shadow.solid, shadow.lantern, shadow.sleeve) < shadow.clear - 15)
    assert.ok(Math.min(shadow.sleeveHole, shadow.handleHole) >= shadow.clear - 2)
  })
  await context.test('contact-only pixel difference disappears at 0.18 m and stays on the floor', () => {
    const grounded = report['feet-grounded'], lifted = report['feet-lifted']
    assert.deepEqual(grounded.feet, lifted.feet)
    assert.deepEqual(lifted.contactY, [0, 0])
    assert.ok(grounded.darkness.every(value => value > 10))
    assert.ok(lifted.darkness.every(value => value === 0))
  })
  await context.test('75 moving frames improve over hard cut, 45 still frames have no pixel drift', () => {
    assert.equal(report.hardCut.material.alphaTest, .5)
    const smooth = report.a2c.motion, hard = report.hardCut.motion
    for (const mode of [report.a2c, report.hardCut]) {
      assert.equal(mode.motion.frames, 75)
      assert.ok(mode.rows[74].scale > 2 * mode.rows[0].scale)
      assert.deepEqual(mode.still, { frames: 45, changedPixels: 0 })
    }
    for (const key of ['areaRMSE', 'areaSpan', 'coverageMAE', 'residualP95']) {
      assert.ok(smooth[key] > 0 && smooth[key] < hard[key], key)
    }
    assert.ok(smooth.worstThree.p95 < hard.worstThree.p95)
    if (report.hardware.renderer.includes('Apple M5,')) {
      assert.ok(report.shadow.silhouetteIoU >= .9819)
      assert.ok(smooth.areaRMSE <= .00217 && smooth.residualP95 <= .1437 && smooth.worstThree.p95 <= .26941)
    }
  })
  await context.test('no tracked headless shell, GPU or helper survives', () => {
    assert.ok(report.cleanup.tracked >= 2)
    assert.deepEqual(report.cleanup.remaining, [])
  })
})
