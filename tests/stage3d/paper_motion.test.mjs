import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deformPoint } from '../../web/stage3d-core/evaluate/frame.mjs'
import { evaluateFrame } from '../../web/stage3d-core/evaluate/frame.mjs'
import { paperFixture } from './paper_fixture.mjs'

test('foot invariant and local gesture, no accumulation',()=>{
  const pose = {height:2,joint:{scale:.01,pivot:[.5,1],bounds:[.2,1.3,.8,.7]}}
  const motion = {roll:.007,sx:.999,sy:1.002,talkYRatio:.002}
  const rest = [.5,1,.001]
  for (let i=0;i<300;i++) {
    assert.deepEqual(deformPoint([-.3,0,0],motion,pose,[.1,.1,0]),[-.3,0,0])
    const a = deformPoint(rest,motion,pose), b = deformPoint(rest,motion,pose,[.1,.1,0])
    assert.ok(Math.abs(b[1]-a[1]-.1)<1e-10)
    assert.deepEqual(rest,[.5,1,.001])
  }
})

test('ten seconds of idle and continuous speech, fixed hinges, facial recovery and deterministic cold seeks',()=>{
  const {plan} = paperFixture()
  const paper=plan.stage.paper
  const idle=structuredClone(plan)
  idle.stage.paper.voiced=[]
  idle.stage.paper.actors.a.beats=[]
  const continuous=structuredClone(plan)
  continuous.stage.paper.voiced=[{node:'a',span:[0,300],mouth:2}]
  const feet = [[-.21,0,0],[.21,0,0]]
  let maxRoll=0, maxTalk=0, maxBreathe=0, blinks=0
  for (let n=299; n>=0; n--) {
    const state=evaluateFrame(plan,n), still=evaluateFrame(idle,n)
    const actor=state.paper.actors.a, base=still.paper.actors.a, talking=evaluateFrame(continuous,n).paper.actors.a
    assert.equal(base.face.mouth,0)
    assert.equal(talking.face.mouth,2)
    for (const foot of feet) assert.deepEqual(deformPoint(foot,talking,paper.actors.a.poses[0]),foot)
    assert.deepEqual(state.positions.sign,[0,1,-.35])
    if (n>=70) {
      assert.equal(actor.face.expression,null)
      assert.equal(actor.face.mixStep,0)
    }
    if (base.face.blink===2) blinks++
    assert.equal(base.roll,talking.roll)
    assert.equal(base.sy,talking.sy)
    maxRoll=Math.max(maxRoll,Math.abs(actor.roll)*180/Math.PI)
    maxTalk=Math.max(maxTalk,Math.abs(talking.talkYRatio))
    maxBreathe=Math.max(maxBreathe,Math.abs(base.sy-1))
  }
  assert.ok(maxRoll>0 && maxRoll<=.43 && maxTalk>0 && maxTalk<=.0025 && maxBreathe<=.005 && blinks>0)
  assert.deepEqual(evaluateFrame(plan,99).paper.weights,{a:.5,b:.5})
  assert.equal(evaluateFrame(plan,90).caption,null)
  assert.equal(evaluateFrame(plan,90).paper.speakerId,'mei')
  assert.equal(evaluateFrame(plan,345).paper.speakerId,null)
  console.log('paper motion', {maxRoll,maxTalk,maxBreathe,blinks})
})
