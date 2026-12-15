import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluateFrame } from '../../web/stage3d-core/evaluate/frame.mjs'
import { fixture } from '../host/export.mjs'

test('paper clock separates held actions, light, page and hidden speech',()=>{
  const plan = fixture()
  plan.captions = []
  const stage = plan.stage
  stage.type = 'paper-stage'
  stage.paper = { shots:[],actors:{host:{speakerId:'mei',poses:[{height:2}],phase:[0,1,2,3],fb:.27,ft:.51,beats:[],blinks:[]}},
    lightKeys:[{frame:0,duration:6,from:{},to:{host:1}}],voiced:[{node:'host',span:[0,12],mouth:2}] }
  Object.assign(stage.nodes[1].pivots,{flipY:[0,0,0],popUp:[0,0,0]})
  stage.actions['lamp.flipY'] = {span:[1,5],after:'hold',delta:[0,180,0]}
  stage.actions['lamp.popUp'] = {span:[2,4],after:'reset',delta:[90,0,0]}
  const sample = n=>evaluateFrame(plan,n)
  const mid = sample(3)
  assert.equal(mid.paper.active,.5)
  assert.equal(mid.paper.actors.host.face.mouth,2)
  assert.equal(mid.paper.props.lamp.flipY,Math.PI/2)
  assert.equal(mid.paper.props.lamp.popUp,-Math.PI/4)
  assert.equal(sample(5).paper.props.lamp.popUp,-Math.PI/2)
  assert.equal(sample(210).paper.speakerId,null)
  assert.deepEqual(mid,sample(3))
})
