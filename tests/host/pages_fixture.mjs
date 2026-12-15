import {execFileSync} from 'node:child_process'
import {paperFixture,png} from '../stage3d/paper_fixture.mjs'
import {decodePNG} from './png.mjs'

const strips = ['NAME','TOPIC','DATE','TASK','NOTE'].map((text,i)=>({id:'s'+i,text}))
const model = (id,text,...boxes)=>({id,text,keys:boxes.map((bounds,i)=>({bounds,frame:18*i}))})
const pages = {
  chat:{type:'sim-ui',title:'PAPER CHAT',nodes:[
    {id:'user',kind:'chat',text:'SAVE THE DATE',bounds:[512,284,572,94]},
    {id:'reply',kind:'card',text:'SAVED',bounds:[1094,386,324,90]},
    {id:'memory',kind:'setting',text:'MEMORY',bounds:[510,493,490,98]},
    {id:'field',kind:'input',text:'ASK',bounds:[503,631,913,109]},
    {id:'alert',kind:'toast',text:'ERROR',bounds:[1040,492,375,96]}],
    events:[{frame:0,action:'point',target:'field'},{frame:4,action:'input',target:'field',text:'WHAT DAY'},
      {frame:8,action:'click',target:'memory',duration:5},{frame:14,action:'error',target:'alert'},
      {frame:19,action:'retry',target:'alert'},{frame:22,action:'undo',target:'alert'},
      {frame:25,action:'scroll',target:'user',dy:-27,duration:4}]},
  window:{type:'desk-machine',mode:'window-extrude',title:'SLIDING WINDOW',strips,events:strips.map(({id},i)=>({
    action:'insert',target:id,duration:5,...(i===4?{beatId:'push'}:{frame:i*5})}))},
  model:{type:'blueprint-board',board:'chalkboard',title:'MEMORY LOOP',nodes:[
    model('prompt','INPUT',[391,420,314,166],[527,335,275,134],[620,303,281,158]),
    model('context','WINDOW',[805,400,340,204],[883,453,398,185],[909,560,416,175]),
    model('reply','REPLY',[1250,420,299,166],[1286,283,257,130],[1040,274,338,161])],
    links:[{from:'prompt',to:'context'},{from:'context',to:'reply'}]},
  drawer:{type:'desk-machine',mode:'drawer',title:'MEMORY DRAWER',strips,events:[
    {action:'open',target:'s0',frame:0,duration:7},{action:'store',target:'s0',frame:7,duration:6},
    {action:'close',target:'s0',frame:14,duration:5},{action:'open',target:'s0',frame:20,duration:5},
    {action:'retrieve',target:'s0',frame:26,duration:10}]},
  cutter:{type:'desk-machine',mode:'cutter',title:'TRIM THE TAIL',strips,events:[
    {action:'insert',target:'s3',frame:0},{action:'cut',target:'s3',frame:12,duration:20}]},
  save:{type:'save-card',title:'KEEP THE KEY',points:['PICK A FACT','SAVE IT','ASK AGAIN']},
}

export function pageFixture() {
  const {input,pack} = paperFixture()
  const {resources,table} = input
  resources.texts.series = 'LAB 01'
  resources.shells = {club:{brandTextRef:'series',dots:['#b74e34','#168a71']}}
  Object.assign(resources.speakers.mei,{actorRef:'first',accent:'#b6413d',background:'#f8bc6a'})
  Object.assign(resources.speakers.lin,{actorRef:'second',accent:'#17675e',background:'#90dac4',
    portraitCrop:[.05,.05,.95,.46]})
  const uri = 'asset://work/guest'
  const {width,height,rgba} = decodePNG(Buffer.from(pack.assets['asset://work/host'].base64,'base64'))
  for (let i=0;i<rgba.length;i+=4) {
    if (rgba[i]===53) rgba.set([96,53,40],i)
    else if (rgba[i]===179) rgba.set([27,105,91],i)
  }
  pack.assets[uri] = {kind:'png',base64:png(width,height,rgba).toString('base64')}
  resources.actors.second.uri = uri
  resources.actors.second.faceRig = {...resources.actors.second.faceRig,baseUri:uri}
  resources.pages = structuredClone(pages)
  const ids = Object.keys(pages)
  const cuts = [90,120,150,190,230,270,360]
  input.show = input.show.replace('  - {id: page, kind: page, frames: 60}',ids.map(id=>
    `  - {id: ${id}, kind: page, frames: 90}`).join('\n')).replace(/edit:[\s\S]*?titles:/,`shell: {shellRef: club, left: mei, right: lin}
beats:
  - {beatId: push, action: insert, anchor: "@word:lift.first.start + 44f", duration: 5, screenIds: [window], sfxEvent: pop}
edit:
  - {span: [0, 90], surface: A}
${ids.map((id,i)=>`  - {span: [${cuts[i]}, ${cuts[i+1]}], surface: B, id: ${id}, page: ${id}, sourceIn: 0}`).join('\n')}
titles:`)
  table.cues[2].words = [{id:'first',range:[0,1]}]
  const plan = JSON.parse(execFileSync('python3',['-B','-c',`
from core.domain.work.plan import bind_paper, check_bindings
from core.domain.timeline.compiler import compile_show
from importlib import import_module
import json,sys
a=json.load(sys.stdin)
spec=a["resources"]
import_module("core.media.import.inputs").resources(spec)
plan,_=compile_show(a["show"],a["table"],"synthetic")
check_bindings(spec,plan)
print(json.dumps(bind_paper(spec,dict(plan,voiceEnvelope=a["env"]),a["table"]),default=dict))
`],{input:JSON.stringify(input)}))
  return {plan,pack}
}
