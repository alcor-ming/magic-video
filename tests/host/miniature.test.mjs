import assert from 'node:assert/strict'
import {test} from 'node:test'
import {bundle} from '../../web/build/bundle.mjs'
import {withBrowser} from '../../web/host/cdp.mjs'
import {preparePaperBundle} from '../../web/stage3d-core/compile/node.mjs'
import {fixed} from '../stage3d/export_paper_review.mjs'
import {decodePNG} from './png.mjs'
import {teaching,desk} from './miniature_fixture.mjs'

test('embedded GLB, meshopt, GPU page, muted evidence, portal and disc share one context',async()=>{
  const {code}=await bundle(), {plan,pack}=teaching()
  const options={bundle:pack,opening:false}
  await withBrowser(async open=>{
    const refs=new Map()
    await open(code,plan,options,async({initial,evaluate,capture})=>{
      assert.equal(initial.identity.contexts,1)
      assert.equal(initial.identity.renderers,1)
      assert.deepEqual(await evaluate('[document.querySelectorAll("canvas").length,document.querySelectorAll("audio,video").length]'),[1,0])
      for (const n of [155,179,180,210,236,244,260,278,295,299,300,315,210,260,155,315]) {
        const {state,png}=await capture(n)
        const image=decodePNG(png)
        if (refs.has(n)) assert.ok(image.rgba.equals(refs.get(n)),'replay '+n)
        refs.set(n,image.rgba)
        if (n===210) assert.ok(state.page.transforms[0].section>.9)
        if ([260,278,295].includes(n)) {
          assert.equal(state.page.evidence.sourceFrame,n===260?40:4)
          assert.equal(state.page.evidence.muted,true)
          assert.deepEqual(image.pixel(650,150),[25,32,49,255])
        }
      }
      assert.ok(refs.get(179).equals(refs.get(180)) && refs.get(299).equals(refs.get(300)))
      assert.ok(!refs.get(210).equals(refs.get(180)) && !refs.get(260).equals(refs.get(278)))
    })
    for (const n of [155,210,260,315]) await open(code,plan,options,async({capture})=>{
      assert.ok(decodePNG((await capture(n)).png).rgba.equals(refs.get(n)),'cold '+n)
    })
    await open(code,plan,{...options,diagnostics:true},async({capture})=>{
      for (const n of [155,210,260]) assert.equal((await capture(n)).state.verifiedPageBytes,960*540*4)
    })
    await assert.rejects(open(code,plan,{...options,reserved:[[70,20,2,2]]},()=>{}),/collision/)
    const build=desk(Buffer.from(pack.assets['asset://work/model'].base64,'base64'))
    const scene=fixed(build,'dusk')
    const preparedPaper=await preparePaperBundle(scene,build.pack)
    await open(code,scene,{bundle:build.pack,preparedPaper,inspection:true},async({capture})=>{
      const {state}=await capture(90)
      assert.deepEqual(state.positions.sign,[-.35,1,-.35])
      assert.ok(state.projection.props.some(item=>item.id==='light'))
    })
  })
})
