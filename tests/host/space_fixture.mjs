import {execFileSync} from 'node:child_process'
import {paperFixture,png} from '../stage3d/paper_fixture.mjs'

export function spatialFixture({pre=12,layered=false,videoOpening=false,flat=false,change}={}) {
  const {pack}=paperFixture()
  const {resources:r}=pack
  delete r.fonts
  r.actors.first.height=r.actors.second.height=2.12
  const hand=Buffer.alloc(512*128*4)
  let l=512,t=128,b=0
  for (let y=0;y<128;y++) for (let x=0;x<504;x++) {
    const v=y-.048*x
    const finger=Math.hypot(Math.max(0,26-x,x-126),v-31)
    const palm=Math.hypot(Math.max(0,104-x,x-160),v-54)
    let color
    if (x>=159 && v>=9 && v<91) color=x<184 ? 0xffd36c : v<19 ? 0x429084 : 0x1c6667
    else if (finger<19 || palm<43) color=finger<15 || palm<39 ? 0xffc087 : 0x552f3f
    else continue
    hand.writeUInt32BE(color*256+255,(y*512+x)*4)
    l=Math.min(l,x); t=Math.min(t,y); b=Math.max(b,y+1)
  }
  pack.assets['asset://work/pointer']={kind:'png',base64:png(512,128,hand).toString('base64')}
  r.props.pointer={uri:'asset://work/pointer',height:.255,feet:[[503,b]],visibleBounds:[l,t,504,b]}
  r.texts.series='OPTICS'
  r.shells={lab:{brandTextRef:'series',dots:['#e45544','#13ab99']}}
  r.speakers.mei.actorRef='first'
  r.speakers.lin.actorRef='second'
  r.props.device={type:'hinged-board',baseSize:[.936,.62,.035],lidSize:[.936,.56,.022],
    hinge:[0,.022,-.288],restYawDeg:130,openDeg:97,receiver:'desk',
    surfaces:{screen:{center:[0,.28,.0115],right:[1,0,0],up:[0,1,0],size:[.864,.486],uvOrigin:'top-left'}}}
  if (flat) {
    const uri = 'asset://work/flat-frame'
    const width=480, height=280
    const bezel=Buffer.alloc(width*height*4)
    for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
      const edge=Math.min(x,y,width-1-x,height-1-y)
      if (edge>=18) continue
      const color=edge<3 ? 0x283230 : edge<7 ? 0x488378 : edge<10 ? 0xd4ac67 : 0x263c39
      bezel.writeUInt32BE(color*256+255,(y*width+x)*4)
    }
    pack.assets[uri]={kind:'png',base64:png(width,height,bezel).toString('base64')}
    r.props.device={type:'flat-screen',size:[.936,.56],receiver:'desk',uri,
      surfaces:{screen:{...r.props.device.surfaces.screen,center:[0,.28,0]}}}
  }
  const config=r.stages.club
  delete config.shots
  delete config.lamp
  delete config.beats
  config.layers=[{...config.layers[0],scale:1.65,parallax:.88}]
  if (layered) {
    r.stages.club={type:'layered-stage',layers:config.layers}
    delete r.props.device.receiver
  }
  r.pages={one:{type:'calibration-grid'},two:{type:'calibration-grid',background:'#612d50'}}
  if (videoOpening) Object.assign(r.texts,{hook:'REPLAY',line:'Look at this recording'})
  change?.(r,pack.assets)
  const entryPath = flat ? 'mode: approach' : 'mode: pivot, yawDeg: 10, baseDeltaDeg: -120, openDeg: 102'
  const edits = videoOpening ? `
  - {span: [0, 75], surface: B, id: B1, page: one, sourceIn: 0}
  - {span: [75, 360], surface: A, via: {kind: portal, span: [75, 123], carrier: pc.screen, path: {mode: pivot, yawDeg: 10, baseDeltaDeg: -120, openDeg: 102, ease: quintic, postrollFrames: 3}}}
titles:
  - {span: [0, 61], role: hook, text: hook}
beats:
  - {beatId: pop, anchor: 0, action: hook-burst, intent: pop, duration: 18, screenIds: [B1]}
captions: [line]` : `
  - {span: [0, 75], surface: A}
  - {span: [75, 180], surface: A, via: {kind: flat-to-depth, span: [75, 111], path: {holdFrames: 8, fov: 4, shift: -0.06}}}
  - {span: [180, 240], surface: B, id: B1, page: one, sourceIn: 12, via: {kind: portal, span: [120, 180], carrier: pc.screen, path: {${entryPath}, ease: quintic${pre?', prerollFrames: '+pre:''}}}}
  - {span: [240, 300], surface: B, id: B2, page: two, sourceIn: 0, via: {kind: disc, span: [232, 249]}}
  - {span: [300, 360], surface: A, via: {kind: portal, span: [300, 348], carrier: pc.screen, path: {mode: reverse}}}
titles: []
captions: []`
  const show=`schema: Show/v1
id: optics
canvas: {width: 960, height: 540, fps: 30, frames: 360}
assets:
  - {id: club, kind: stage}
  - {id: first, kind: actor}
  - {id: second, kind: actor}
  - {id: device, kind: prop}
  - {id: stand, kind: prop}
  - {id: pointer, kind: prop}
  - {id: one, kind: page, frames: 100}
  - {id: two, kind: page, frames: 80}${videoOpening ? '\n  - {id: hook, kind: text}\n  - {id: line, kind: text}' : ''}
speakers:
  - {id: mei, side: left}
  - {id: lin, side: right}
stage:
  set: club
  clock: holdOnPage
  nodes:
    - {id: a, asset: first, at: [-1.34, 0, -1.5], pivots: {}}
    - {id: b, asset: second, at: [1.34, 0, -1.5], pivots: {}}
${flat ? '' : '    - {id: hand, asset: pointer, at: [0.88, 1.025, 0.5], pivots: {}}\n'}    - {id: table, asset: stand, at: [0, 0, 0], pivots: {}}
    - {id: pc, asset: device, at: [0, 1.0175, -0.35], pivots: {focus: [0, 0.28, 0]}}
  actions: []
lighting:
  - {frame: 0, preset: day}
camera:
  - {frame: 0, eye: [0, ${flat ? 1.28 : 1.2975}, 3.4], aim: pc.focus, fovY: 32}
shell: {shellRef: lab, left: mei, right: lin}
edit:${edits}
`
  const cues = videoOpening ? [{id:'line',text:'line',speaker:'mei',start:0,end:60*1600}] : []
  const plan=JSON.parse(execFileSync('python3',['-B','-c',`
import sys,json
from importlib import import_module
from core.domain.timeline.compiler import compile_show
from core.domain.work.plan import bind_paper,check_bindings
show,r,cues=json.load(sys.stdin)
voice=dict(audioId="silent",sampleRate=48000,samples=576000,cues=cues)
plan,_=compile_show(show,voice,"silent")
import_module("core.media.import.inputs").resources(r)
check_bindings(r,plan)
if cues:
    plan=dict(plan,voiceEnvelope=dict(sampleRate=48000,stepSamples=1600,rms=[3000]*60+[0]*300))
print(json.dumps(bind_paper(r,plan,voice),default=dict))
`],{input:JSON.stringify([show,r,cues])}))
  return {plan,pack}
}
