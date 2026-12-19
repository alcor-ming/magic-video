import assert from 'node:assert/strict'
import {test} from 'node:test'
import {evidenceFrame} from '../../web/stage3d-core/evaluate/frame.mjs'
import {prepareClip} from '../../web/stage3d-core/pages/evidence.mjs'

test('clip sampling uses source time, signed segments and rational playback rate',()=>{
  const keys=[0,6,10,25].map((frame,i)=>({frame,sourceFrame:[0,12,2,2][i]}))
  assert.deepEqual([4,7,10,17,6,0,27,8].map(n=>evidenceFrame(keys,n,13)),[8,10,2,2,12,0,2,7])
  assert.equal(evidenceFrame([],30,120,{p:24,q:1}),37)
  assert.equal(evidenceFrame([],150,100,{p:30000,q:1001}),99)
})

test('reject unsafe rectangles and untrusted metadata before bitmap decode',async()=>{
  const uri='asset://work/demo', bounds=[1010,100,832,480]
  const clip={schema:'EvidenceClip/v1',muted:true,source:'Lab',recordedDate:'2025-01-02',width:4,height:2,
    frames:1,fps:30,redactions:[],tiles:[]}
  function prepare(page,changes) {
    const manifest=Buffer.from(JSON.stringify({...clip,...changes})).toString('base64')
    return prepareClip({uri,bounds,...page},{assets:{[uri]:{kind:'json',base64:manifest}},decode:str=>Buffer.from(str,'base64')},{reserved:[]})
  }
  for (const change of [{muted:false},{frames:151},{recordedDate:'2024-02-31'},{source:'unknown'},
    {redactions:[[3,0,2,2]]}]) await assert.rejects(prepare({},change),/invalid evidence/)
  await assert.rejects(prepare({protectedRects:[[60,20,10,10]]}),/collision/)
  await assert.rejects(prepare({bounds:[1010,600,832,480]}),/bounds/)
})
