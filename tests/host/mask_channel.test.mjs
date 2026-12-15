import { test } from 'node:test'
import assert from 'node:assert/strict'
import { maskPlane,coverage } from '../../web/stage3d-core/compile/mask.mjs'
import { withBrowser } from '../../web/host/cdp.mjs'
import { bundle } from '../../web/build/bundle.mjs'
import { fixture } from './export.mjs'
import { png } from '../stage3d/paper_fixture.mjs'
import { decodePNG } from './png.mjs'

test('gray8 IHDR only, explicit channel, encoded luma, alpha and bilinear CPU sampling',()=>{
  const image = {width:3,height:1,depth:8,type:0,rgba:Uint8Array.of(0,0,0,255,128,128,128,255,255,255,255,255)}
  const plane = maskPlane(image)
  assert.deepEqual([...plane.data],[0,128,255])
  assert.equal(coverage(plane,1/3,.5),64/255)
  for (const type of [0,3,4,6]) assert.deepEqual([...maskPlane({...image,type,transparent:true}).data],[255,255,255])
  image.type=6
  image.rgba[0]=255
  assert.equal(maskPlane(image).data[0],255)
  assert.equal(maskPlane(image,'luma').data[0],54)
})

test('gray8 maskUri changes actual rendered pixels in source row order',async ()=>{
  const {code}=await bundle(),plan=fixture()
  plan.titles=[]
  plan.captions=[]
  const uri='asset://work/art',maskUri='asset://work/mask'
  const data=Buffer.alloc(4*4*4,255)
  const art={kind:'png',base64:png(4,4,data).toString('base64')}
  const mask={kind:'png',base64:png(3,3,Uint8Array.of(0,0,0,128,128,128,255,255,255),0).toString('base64')}
  const layer={role:'fg',uri,maskUri,z:1}
  const pack={resources:{schema:'ShowResources/v1',stages:{'window-theatre':{type:'layered-stage',layers:[layer],background:'#000'}},
    actors:{'paper-host':{uri,faceBox:[.3,.2,.7,.4]}},props:{'red-lantern':{uri}}},assets:{[uri]:art,[maskUri]:mask}}
  plan.camera=[{frame:0,eye:[100,1.42,6],aim:'host.eyes',fovY:32}]
  plan.stage.nodes[0].at[0]=0
  plan.stage.nodes[0].pivots.eyes[0]=100
  plan.stage.nodes[0].pivots.handR[0]=0
  await withBrowser(open=>open(code,plan,{bundle:pack,opening:false},async s=>{
    const image=decodePNG((await s.capture(80)).png)
    const values=[0,540,1079].map(y=>image.pixel(960,y)[0])
    assert.ok(values[0]<values[1] && values[1]<values[2] && Math.abs(values[1]-128)<2,values.toString())
  }))
})
