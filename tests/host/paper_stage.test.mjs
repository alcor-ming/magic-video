import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withBrowser } from '../../web/host/cdp.mjs'
import { paperBuild,png } from '../stage3d/paper_fixture.mjs'
import { riskCases } from '../stage3d/export_paper_review.mjs'
import { decodeFrame } from '../performance/delivery.mjs'

test('paper J1 J3 prepared and local mounts, cold cuts, strict inspection, alpha holes',async ()=>{
  const build=await paperBuild()
  const packet=await build.prepare()
  const {code,plan,pack:bundle}=build
  const refs=new Map()
  await withBrowser(async open=>{
    await build.open(open,{},async s=>{
      assert.equal(s.initial.identity.contexts,1)
      assert.equal(s.initial.paperEvidence.fbo.samples,4)
      assert.equal(s.initial.paperEvidence.compileCounts,3)
      await assert.rejects(s.capture(0,{inspect:'albedo'}),/inspection not allowed/)
      let submissions=0
      for (const n of [0,60,89,90,132,165,209,210,269,270,359,0]) {
        const {state,png}=await s.capture(n)
        const page=n>=210 && n<270
        assert.equal(state.worldSubmissions,submissions+=Number(!page))
        assert.equal(state.projection==null,page)
        assert.equal(state.localFrame,page?n-210:null)
        if (page) assert.ok(state.captionContext.hideSpeakerPlate)
        if (n===0) assert.ok(state.projection.actors[0].faceHeightPct>=14)
        if (refs.has(n)) assert.ok(refs.get(n).equals(decodeFrame(png)))
        refs.set(n,decodeFrame(png))
      }
    })
    await build.open(open,{preparedPaper:packet,inspection:true},async s=>{
      await assert.rejects(s.capture(210,{inspect:'depth'}),/inspection not allowed/)
      await assert.rejects(s.capture(0,{inspect:'invalid'}),/unknown AOV/)
      for (const n of [270,0,209,210,269,359]) {
        assert.ok(refs.get(n).equals(decodeFrame((await s.capture(n)).png)),String(n))
      }
      const {state}=await s.capture(90,{inspect:'albedo'})
      assert.equal(state.projection.stats.patchBuilds>0,true)
      assert.ok(refs.get(90).equals(decodeFrame((await s.capture(90)).png)))
    })
    await assert.rejects(build.open(open,{preparedPaper:{...packet,key:'bad'}},()=>{}),/bad paper key/)
    const plain=structuredClone(plan)
    delete plain.stage.type
    await assert.rejects(open(code,plain,{bundle},()=>{}),/paper-plan-required/)
    const blocked=structuredClone(bundle)
    const rail=blocked.assets['asset://work/rail']
    rail.base64=png(32,32,Buffer.alloc(4096,255)).toString('base64')
    await assert.rejects(open(code,plan,{bundle:blocked},s=>s.capture(90)),/a \/ rail eye/)
  })
})

test('paper 601-frame risk fixture rejects hook, moving prop, obscured gesture and brand',()=>riskCases())
