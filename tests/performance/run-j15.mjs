import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const directory = import.meta.dirname
const text = path => readFileSync(join(directory,path),'utf8')
const data = path => JSON.parse(text(path))

export function portable() {
  const plan = data('plan.json'), quality = data('profile.json').quality
  const code = text('slice.mjs'), paper = data('paper.json')
  return { plan,quality,open(browser,options,visit) {
    return browser(code,plan,{ quality,paper,...options },visit)
  } }
}

async function run() {
  const profile = data('profile.json')
  if (`${process.platform}-${process.arch}` !== 'win32-x64') {
    console.error('DEFERRED_WINDOWS requires native win32-x64')
    process.exitCode = 2
    return
  }
  const { browserRecipe, checkBrowser } = await import('./distribution/runtime/recipe.mjs')
  const { reviewSlice } = await import('./tests/stage3d/review.mjs')
  const { stamps, semantics } = await import('./tests/stage3d/semantics.mjs')
  const { review } = await import('./tests/stage3d/export_checkpoint1.mjs')
  const { benchmark } = await import('./tests/performance/full_j6_benchmark.mjs')
  const recipe = browserRecipe()
  assert.equal(recipe.backend,'d3d11')
  assert.equal(recipe.version,profile.version)
  assert.deepEqual(recipe.flags,profile.flags)
  checkBrowser(recipe)
  const results = join(directory,'results')
  mkdirSync(results,{ recursive:true })
  const build = portable()
  semantics(build.plan)
  await stamps(build)
  const baseline = await review(join(results,'cutout'),{ code:text('j4.mjs'),paper:data('j4-paper.json') })
  assert.ok(baseline.hardware.verified && !baseline.cleanup.remaining.length && baseline.shadow.silhouetteIoU > .94)
  assert.ok(baseline.a2c.motion.areaRMSE < baseline.hardCut.motion.areaRMSE)
  assert.ok(baseline.a2c.motion.residualP95 < baseline.hardCut.motion.residualP95)
  assert.equal(baseline.a2c.still.changedPixels,0)
  assert.ok(baseline['feet-lifted'].darkness.every(value => value === 0))
  const report = await reviewSlice(build,results)
  assert.equal(report.hardware.host.backend,'d3d11')
  assert.match(report.hardware.gl.renderer,/Direct3D11/i)
  for (const [frame,expected] of Object.entries(profile.macReference ?? {})) {
    const actual = report.story[frame]
    assert.deepEqual(actual.anchors,expected.anchors)
    assert.equal(actual.surface,expected.surface)
    assert.equal(actual.caption,expected.caption)
    if (!actual.projection) continue
    for (const key of ['eyes','wick','hand','feet']) {
      const coordinates = actual.projection[key].flat()
      expected.projection[key].flat().forEach((value,index) => assert.ok(Math.abs(value - coordinates[index]) <= .5))
    }
  }
  writeFileSync(join(results,'review-report.json'),JSON.stringify(report,null,2))
  await benchmark(build,join(results,'j6-full.json'))
}

if (import.meta.main) await run()
