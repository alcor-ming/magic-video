import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluateFrame, intersects, safeZoneFor, shellRects, subtitleRect } from '../../web/stage3d-core/evaluate/frame.mjs'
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

test('multi-segment same-channel actions and safeZoneFor stay deterministic and disjoint',()=>{
  const plan = fixture()
  plan.captions = []
  const stage = plan.stage
  stage.type = 'paper-stage'
  stage.paper = { shots:[],actors:{host:{speakerId:'mei',poses:[{height:2}],phase:[0,1,2,3],fb:.27,ft:.51,beats:[],blinks:[]}},
    lightKeys:[],voiced:[] }
  Object.assign(stage.nodes[1].pivots,{flipY:[0,0,0],popUp:[0,0,0]})
  stage.actions['host.handR'] = { target:'host.handR', events:[
    { span:[10,20], delta:[0,1,0], after:'reset' },
    { span:[20,30], delta:[1,0,0], after:'hold' },
    { span:[40,50], delta:[-0.5,0.5,0], after:'hold' }
  ]}
  stage.actions['lamp.flipY'] = { target:'lamp.flipY', events:[
    { span:[10,20], delta:[0,180,0], after:'hold' },
    { span:[30,40], delta:[0,-180,0], after:'hold' }
  ]}
  stage.actions['lamp.popUp'] = { target:'lamp.popUp', events:[
    { span:[10,20], delta:[90,0,0], after:'hold' },
    { span:[30,40], delta:[-90,0,0], after:'hold' },
    { span:[50,60], delta:[90,0,0], after:'hold' }
  ]}
  const s = n => evaluateFrame(plan,n)
  assert.deepEqual(s(5).actions['host.handR'], [0,0,0])
  assert.deepEqual(s(15).actions['host.handR'], [0,0.5,0])
  assert.deepEqual(s(20).actions['host.handR'], [0,0,0])
  assert.deepEqual(s(35).actions['host.handR'], [1,0,0])
  assert.deepEqual(s(45).actions['host.handR'], [0.75,0.25,0])
  assert.deepEqual(s(55).actions['host.handR'], [0.5,0.5,0])
  assert.ok(Math.abs(s(25).paper.props.lamp.flipY - Math.PI) < 1e-12)
  assert.ok(Math.abs(s(35).paper.props.lamp.flipY - Math.PI/2) < 1e-12)
  assert.ok(Math.abs(s(45).paper.props.lamp.flipY) < 1e-12)
  assert.ok(Math.abs(s(5).paper.props.lamp.popUp + Math.PI/2) < 1e-12)
  assert.ok(Math.abs(s(25).paper.props.lamp.popUp) < 1e-12)
  assert.ok(Math.abs(s(35).paper.props.lamp.popUp + Math.PI/4) < 1e-12)
  assert.ok(Math.abs(s(45).paper.props.lamp.popUp + Math.PI/2) < 1e-12)
  assert.ok(Math.abs(s(65).paper.props.lamp.popUp) < 1e-12)
  assert.deepEqual(s(45), s(45))

  const brand = [2.1, 3.3, 12, 4.2]
  const withShell = { shell:[{side:'left',rect:shellRects.left,progress:1},{side:'right',rect:shellRects.right,progress:1}], overlaySlot:null }
  const zone = safeZoneFor(withShell, brand)
  for (const reserved of [subtitleRect, brand, shellRects.left, shellRects.right]) {
    assert.equal(intersects(zone.rect, reserved), false)
  }
  assert.equal(zone.shellLeft, shellRects.left[0] + shellRects.left[2])
  assert.equal(zone.shellRight, 100 - shellRects.right[0])
  assert.equal(zone.subtitleTop, subtitleRect[1])
  const noShell = safeZoneFor({ shell:[], overlaySlot:null }, null)
  assert.equal(noShell.shellLeft, 0)
  assert.equal(noShell.shellRight, 0)
  assert.deepEqual(noShell.rect, [5, 5, 90, 76])
})
