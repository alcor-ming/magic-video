import {execFileSync} from 'node:child_process'
import {spatialFixture} from './space_fixture.mjs'
import {paperFixture} from '../stage3d/paper_fixture.mjs'

export function teaching({model}={}) {
  const synthetic=JSON.parse(execFileSync('python3',['-B','-c',`
import base64,json
from importlib import import_module
from tests.admission.test_glb import fixture,pack
from contracts.work.model import encode
def asset(kind, data):
    return dict(kind=kind,base64=base64.b64encode(data).decode())
data={"asset://work/plain":asset("glb",pack(*fixture())), "asset://work/model":asset("glb",pack(*fixture(True)))}
w,h=320,180
frames=bytearray()
for n in range(60):
    row=b"\\x24\\x4a\\x74"*w
    frame=bytearray(row*h)
    for y in range(30,130):
        x=3*n+10
        off=3*(y*w+x)
        frame[off:off+180]=b"\\xff\\xcd\\x52"*60
    frames.extend(frame)
clip,images=import_module("core.media.import.evidence").freeze("asset://work/clip","Camera 04","2025-09-14",
    w,h,60,[[25,48,110,40]],frames)
data["asset://work/clip"]=asset("json",encode(clip))
for uri,(body,_) in images.items(): data[uri]=asset("png",body)
print(json.dumps(data))
`],{maxBuffer:8<<20}))
  const {plan,pack}=spatialFixture({change(r,assets){
    Object.assign(assets,synthetic)
    if (model) assets['asset://work/model']={kind:'glb',base64:model.toString('base64')}
    r.props.unit={type:'paper-model',shape:'section-box',height:1.05}
    r.props.lantern={type:'glb',height:1.05,uri:'asset://work/model'}
    r.props.plain={type:'glb',height:.3,uri:'asset://work/plain'}
    const lesson={type:'diorama-3d',title:'Inside the model',lighting:'dusk',
      camera:[{frame:0,eye:[1.6,1.45,3.8],aim:[0,.46,0],fovY:32},
        {frame:55,eye:[-.5,1.25,3.4],aim:[0,.46,0],fovY:34}],
      nodes:[{id:'layers',prop:'unit',at:[-.38,0,0],label:'Layers',keys:[
        {frame:0,yaw:0},{frame:46,yaw:28,section:1}]},
      {id:'light',prop:'lantern',at:[.68,0,0],label:'Light',keys:[{frame:0,yaw:0},{frame:55,yaw:42}]}]}
    const evidence={type:'evidence-inset',uri:'asset://work/clip',bounds:[1010,100,832,480],title:'Motion test',
      keys:[{frame:0,sourceFrame:0},{frame:20,sourceFrame:40},{frame:38,sourceFrame:4},{frame:55,sourceFrame:4}]}
    r.pages={one:lesson,two:evidence}
  }})
  return {plan,pack}
}

export function desk(model) {
  const {input,pack}=paperFixture((r,data)=>{
    r.props.card={type:'paper-model',shape:'fold',height:.53,receiver:'desk'}
    r.props.light={type:'glb',height:.65,uri:'asset://work/model',receiver:'desk',yaw:24}
    data['asset://work/model']={kind:'glb',base64:model.toString('base64')}
  })
  input.show=input.show.replace('  - {id: card,','  - {id: light, kind: prop}\n  - {id: card,')
    .replace('parent: a.desk, at: [0, 0, 0]','parent: a.desk, at: [-0.35, 0, 0]')
    .replace('  actions:', '    - {id: light, asset: light, at: [0.36, 1, -0.35], pivots: {}}\n  actions:')
  const plan=JSON.parse(execFileSync('python3',['-B','-c',`
import sys,json
from core.domain.timeline.compiler import compile_show
from core.domain.work.plan import check_bindings,bind_paper
args=json.load(sys.stdin)
r=args["resources"]
plan,_=compile_show(args["show"],args["table"],"synthetic")
check_bindings(r,plan)
print(json.dumps(bind_paper(r,dict(plan,voiceEnvelope=args["env"]),args["table"]),default=dict))
`],{input:JSON.stringify(input)}))
  return {plan,pack}
}
