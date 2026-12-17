import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkComposition, checkOpening } from '../../web/stage3d-core/evaluate/frame.mjs'

const plan = { fps: { p: 30000, q: 1001 } }
const lead = { id: 'one', isLead: true, calibrated: true, visible: true, faceHeightPct: 14,
  faceRect: [23, 26, 12, 16], eyeRect: [24, 31, 9, 3], bodyRect: [15, 15, 26, 72], order: 1 }
const guest = { ...lead, id: 'two', isLead: false, order: 2,
  faceRect: [50, 26, 12, 16], eyeRect: [51, 31, 9, 3], bodyRect: [43, 15, 26, 72] }
const hook = [70, 15, 22, 27]

test('opening uses measured F, requires lead and respects the rational two-second cut', () => {
  const frame = { actors: [lead, guest], hook }
  checkOpening(plan, 0, frame)
  const small = { ...lead, faceHeightPct: 13.99 }
  assert.throws(() => checkOpening(plan, 59, { actors: [small], hook }), /59: one .*F < 14%/)
  checkComposition(plan, 60, { actors: [small] })
  assert.throws(() => checkOpening(plan, 0, { actors: [guest], hook }), /lead/)
  checkOpening(plan, 0, { actors: [{ ...small, calibrated: false, faceHeightPct: 10 }], hook })
})

test('opening shell skips its own face blocker and still enforces safe, clear faces and hooks', () => {
  const shellLead = {id:'left',isLead:true,calibrated:true,visible:true,faceRect:[6,55,13,22],faceHeightPct:22}
  const frame = {shellLead,hook,blockers:[{id:'left',rect:shellLead.faceRect}]}
  checkOpening(plan,0,frame)
  checkOpening(plan,59,frame)
  for (const change of [{visible:false},{faceHeightPct:13.99},{faceRect:[4,55,13,22]},
    {faceRect:[6,77,13,17]}]) {
    assert.throws(()=>checkOpening(plan,0,{...frame,shellLead:{...shellLead,...change}}),/opening unreadable/)
  }
  for (const patch of [{hook:[6,55,22,15]}, {hook:[6,60,22,15]}, {hook:[74,15,22,27]},
    {hook:null}, {overflow:true}]) {
    assert.throws(()=>checkOpening(plan,0,{...frame,...patch}),/opening unreadable/)
  }
  for (const rect of [[6,55,10,10],[70,15,10,10]]) {
    assert.throws(()=>checkOpening(plan,0,{...frame,blockers:[...frame.blockers,{id:'brand',rect}]}),/brand/)
  }
})

test('four historical horizontal overlaps fail even with clear face centers', () => {
  for (const [n, pixels] of [[0, 58.7], [240, 75], [420, 68.3], [600, 61.1]]) {
    const second = { ...guest, bodyRect: [41 - pixels / 19.2, 15, 26, 72] }
    assert.throws(() => checkComposition(plan, n, { actors: [lead, second], hook }),
      new RegExp(`at ${n}: one / two body significant horizontal overlap.*overlap=`))
  }
})

test('exemptions are directional, time limited and never cover opening lead or eyes', () => {
  const rule = { target: 'two', occluder: 'label', span: [1, 4], reason: 'intentional crop' }
  const check = (frame, rect, target = 'two') => checkComposition(plan, frame, {
    actors: [lead, guest], hook, blockers: [{ id: 'label', rect }]
  }, [{ ...rule, target }])
  const cheek = [51, 38, 2, 2]
  assert.equal(check(1, cheek).exemptions[0].reason, rule.reason)
  assert.throws(() => check(4, cheek), /two .*label face/)
  assert.throws(() => check(1, cheek, 'one'), /two .*label face/)
  assert.throws(() => check(1, [52, 32, 2, 2]), /two .*label eye/)
  assert.throws(() => check(1, [24, 38, 2, 2], 'one'), /one .*label face/)
  assert.throws(() => checkComposition(plan, 600, { actors: [{ ...guest, faceRect: [48, 77, 10, 10] }] }),
    /600: two .*subtitle face/)
})
