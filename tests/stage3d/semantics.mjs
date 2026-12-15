import assert from 'node:assert/strict'
import { evaluateFrame, intersects, subtitleRect } from '../../web/stage3d-core/evaluate/frame.mjs'
import { evaluate } from '../../packs/public/examples/lantern-contract/lantern-cutaway.mjs'
import { withBrowser } from '../../web/host/cdp.mjs'
import { decodeFrame, captureRecipe } from '../performance/delivery.mjs'

export function semantics(plan) {
  assert.equal(plan.schema,'ShowPlan/v1')
  assert.deepEqual([plan.width,plan.height,plan.frames,plan.fps],[1920,1080,360,{ p:30,q:1 }])
  assert.deepEqual(plan.edit.map(entry => entry.span),[[0,210],[210,270],[270,360]])
  assert.deepEqual(plan.captions.find(cue => cue.id === 'explain').span,[195,285])
  const cards = { 'lantern-cutaway':{ evaluate, inputs:{ reserved:[] } } }
  for (let frame = 0; frame < plan.frames; frame++) {
    const state = evaluateFrame(plan,frame,cards)
    const page = frame >= 210 && frame < 270
    assert.equal(state.primarySurface.kind,page ? 'Page' : 'Stage')
    assert.equal(state.localFrame,page ? frame - 210 : null)
    assert.equal(state.caption?.id === 'explain',frame >= 195 && frame < 285)
    assert.equal(state.captionContext.hideSpeakerPlate,page)
    assert.equal(state.labels.some(label => label.role === 'hook'),frame < 60)
    if (page) assert.ok(state.page.protectedRects.every(rect => !intersects(rect,subtitleRect)))
    const hand = state.anchors['host.handR']
    const offset = state.positions.lamp.map((value,index) => +(value - hand[index]).toFixed(6))
    assert.deepEqual(offset,[.142,-.258,.012])
    if (frame < 210 || frame >= 270) assert.equal(state.actions['lamp.glow'],Number(frame >= 270))
  }
}

export async function stamps(build) {
  await withBrowser(open => build.open(open,{ stamps:true },async session => {
    const { identity, fbo, dpr } = session.initial
    assert.equal(dpr,1)
    assert.deepEqual(identity,{ namespace:true, constructors:true, contexts:1, renderers:1, revision:'187' })
    assert.equal(fbo.samples,4)
    for (const frame of [0,209,210,269,270,359]) {
      const { png } = await session.capture(frame)
      const rgba = decodeFrame(png)
      const page = frame === 210 || frame === 269
      const caption = await session.evaluate(`(() => {
        const bounds = document.querySelector('#caption [data-code="3"]').getBoundingClientRect()
        return [Math.round(bounds.x),Math.round(bounds.y)]
      })()`)
      for (let layer = 0; layer < 4; layer++) {
        const [left,top] = layer === 3 ? caption : [layer * 340,0]
        const bits = Array.from({ length:55 },(_,index) => {
          const offset = 4 * ((top + 5) * 1920 + left + index * 6 + 3)
          const pixel = rgba.readUInt32LE(offset)
          return pixel === 0xffffffff ? '1' : pixel === 0xff000000 ? '0' : '?'
        }).join('')
        if (layer === (page ? 0 : 1)) assert.ok(!bits.startsWith('10'))
        else assert.equal(bits,'10' + frame.toString(2).padStart(53,'0'),`frame ${frame} layer ${layer}`)
      }
    }
  }),captureRecipe())
}
