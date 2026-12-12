import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { withBrowser } from '../../web/host/cdp.mjs'
import { channels } from '../../web/stage3d-core/inspect/channels.mjs'
import { policies } from '../../web/stage3d-core/camera/optics.mjs'
import { decodePNG } from '../host/png.mjs'
import { repeated, captureRecipe, decodeFrame } from '../performance/delivery.mjs'
import { colorSample, sweepSample, layerMotion } from './photometry.mjs'
import { contactSheet } from './sheet.mjs'

export const story = [0,60,135,165,209,210,269,270,345,359]
export const moods = ['day','dusk','night']

async function storyFrames(session, save, report) {
  const references = new Map()
  let previous = 0
  for (const frame of story) {
    const { state, png } = await session.capture(frame)
    const page = frame >= 210 && frame < 270
    assert.equal(state.worldSubmissions,previous + Number(!page))
    previous = state.worldSubmissions
    const dom = await session.evaluate(`(() => {
      const caption = document.querySelector('#caption')
      window.captionRoot ??= caption
      const line = caption.querySelector('#line')
      const bounds = line?.getBoundingClientRect()
      return { line:line?.textContent, same:caption === window.captionRoot, count:document.querySelectorAll('#caption').length,
        plate:!!caption.querySelector('.plate'),portrait:!document.querySelector('#portrait').hidden,
        page:!document.querySelector('#page').hidden, world:!document.querySelector('canvas').hidden,
        safe:!line || (bounds.left >= 96 && bounds.right <= 1824 && bounds.top >= 874 && bounds.bottom <= 1026) }
    })()`)
    assert.ok(dom.same && dom.count === 1 && dom.safe)
    assert.equal(dom.world,!page)
    assert.equal(dom.page,page)
    assert.equal(dom.portrait,page)
    assert.equal(dom.plate,!page)
    assert.equal(state.captionContext.hideSpeakerPlate,page)
    if (frame >= 195 && frame < 285) assert.equal(dom.line,'烛芯一点亮，薄薄的纸就透出了暖光。')
    assert.equal(state.localFrame,page ? frame - 210 : null)
    if (frame === 0) assert.ok(state.layout.hook && !state.layout.overflow)
    if (frame === 270) assert.ok(state.projection.fire > .97 && state.lighting[2] === 1)
    report.story[frame] = { dom, surface:state.primarySurface.kind, projection:state.projection,
      localFrame:state.localFrame, anchors:state.anchors, caption:state.caption?.id, worldSubmissions:state.worldSubmissions }
    save(`slice-${frame}.png`,png)
    references.set(frame,png)
  }
  assert.ok(!references.get(210).equals(references.get(269)))
  for (const frame of repeated) {
    const actual = decodeFrame((await session.capture(frame)).png)
    assert.ok(actual.equals(decodeFrame(references.get(frame))),`repeat frame ${frame}`)
  }
  report.repeat = { frames:repeated,differentPixels:0 }
  return references.get(270)
}

async function samples(session, save, report) {
  const calibration = await session.capture(60,{ calibration:true })
  save('color-chart-day.png',calibration.png)
  const output = decodePNG(calibration.png)
  const albedo = decodePNG((await session.capture(60,{ calibration:true,inspect:'albedo' })).png)
  report.deltaE00 = colorSample(calibration.state.projection,output,albedo)
  for (const roi of [report.deltaE00.chart,report.deltaE00.face]) {
    assert.ok(roi.median <= 3 && roi.p95 <= 6 && roi.coverage === 1,JSON.stringify(roi))
  }
  let early
  for (const frame of [0,39,60,89]) {
    const sweep = await session.capture(frame)
    if (frame === 39) save('gobo-face-sweep.png',sweep.png)
    const image = decodePNG(sweep.png)
    const profile = sweepSample(sweep.state.projection,image,output)
    if (frame === 60) early = image
    if (frame === 89) report.layers = layerMotion(early,image)
    assert.ok(profile.p10 < .60 && profile.p90 > .9 && profile.eyes.every(eye => eye.contrast > 4))
    report.sweep[frame] = profile
  }
  assert.ok(report.sweep[0].darkestColumn - report.sweep[89].darkestColumn > 65)
  assert.ok(Object.values(report.layers).every(layer => layer.changed > layer.pixels * .02))
}

async function replayAOV(session,save,report,directory) {
  const backend = session.evidence.host.backend
  for (const mood of moods) {
    const regular = await session.capture(60,{ mood })
    const normal = decodeFrame(regular.png)
    assert.ok(normal.equals(decodePNG(regular.png).rgba))
    save(`mood-${mood}-final.png`,regular.png)
    const cells = []
    for (const [inspect, subtitle] of Object.entries(channels)) {
      const { png, state } = await session.capture(60,{ mood,inspect })
      const buffer = decodeFrame(png)
      assert.deepEqual(state.projection,regular.state.projection)
      if (inspect === 'final') assert.ok(normal.equals(buffer),`${mood} final differs`)
      else {
        assert.ok(!normal.equals(buffer) && buffer.some((value,index) => index % 4 !== 3 && value > 5),inspect)
        for (const cell of cells) assert.ok(!cell.buffer.equals(buffer),`${inspect} duplicates ${cell.label}`)
      }
      cells.push({ png, buffer, label:inspect, subtitle })
    }
    report.aov[mood] = { frame:60, channels:Object.keys(channels), differentPixels:0 }
    if (directory) await contactSheet(session,join(directory,`aov-${mood}-sheet.png`),
      `${mood.toUpperCase()}   /   060     •     ShowPlan/v1     •     final 1920 × 1080     •     ${backend}     •     only final includes DOM`,cells,3)
  }
}

async function tradeoffs(session,directory,report) {
  const cells = []
  for (const [beam,radius] of [...policies.map(name => [name,5]),['12-step',0],['12-step',3]]) {
    const comparison = { beam,radius }
    const { png } = await session.capture(165,{ comparison })
    cells.push({ png, label:beam, subtitle:`CoC ±${radius}px` })
  }
  report.comparison = { frame:165, options:cells.map(({ label,subtitle }) => [label,subtitle]) }
  await contactSheet(session,join(directory,'tradeoff-compare.png'),
    'DUSK   /   165     •     final     •     beam & focus     •     selected 12-step, ±5 px',cells,2)
}

export async function reviewSlice(build,directory) {
  if (directory) mkdirSync(directory,{ recursive:true })
  const save = (name,bytes) => { if (directory) writeFileSync(join(directory,name),bytes) }
  const report = { plan:build.plan.id, quality:build.quality, story:{}, aov:{}, sweep:{}, channelMapping:channels }
  let reference
  await withBrowser(open => build.open(open,{ review:true },async session => {
    report.hardware = session.evidence
    report.initial = session.initial
    reference = await storyFrames(session,save,report)
    await samples(session,save,report)
    await replayAOV(session,save,report,directory)
    if (directory) await tradeoffs(session,directory,report)
  }),captureRecipe())
  await withBrowser(open => build.open(open,{},async session => {
    const cold = await session.capture(270)
    assert.ok(decodeFrame(cold.png).equals(decodeFrame(reference)))
    assert.equal(cold.state.worldSubmissions,1)
    report.cold = { frame:270,differentPixels:0 }
  }),captureRecipe())
  return report
}
