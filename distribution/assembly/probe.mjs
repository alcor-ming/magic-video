import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { evaluateFrame } from '../../web/stage3d-core/evaluate/frame.mjs'

const { plan, inputs } = JSON.parse(readFileSync(0, 'utf8'))
assert.equal(plan.schema, 'ShowPlan/v1')
const cards = Object.fromEntries(Object.entries(plan.assets)
  .filter(([, asset]) => asset.kind === 'page')
  .map(([id]) => [id, { inputs, evaluate: (n, data) => ({ n, data }) }]))
const frames = plan.edit.flatMap(({ span: [first, end] }) => [first, end - 1])
const states = frames.map(n => evaluateFrame(plan, n, cards))
const surfaces = states.map(state => state.primarySurface.kind)
assert(surfaces.includes('Stage') && surfaces.includes('Page'))
for (const state of [...states].reverse()) {
  assert.equal(state.schema, 'FrameState/v1')
  if (state.primarySurface.kind === 'Page') assert.equal(state.page.n, state.localFrame)
  assert.deepEqual(state, evaluateFrame(plan, state.n, cards))
}
process.stdout.write(createHash('sha256').update(JSON.stringify(states)).digest('hex'))
