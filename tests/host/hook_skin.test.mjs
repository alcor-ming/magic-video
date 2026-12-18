import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { bundle } from '../../web/build/bundle.mjs'
import { withBrowser } from '../../web/host/cdp.mjs'
import { paperFixture } from '../stage3d/paper_fixture.mjs'
import { decodePNG } from './png.mjs'

const base = {paperTop:'#FBF9F1',paperMid:'#F5EFE1',paperBot:'#EAE0CA',outerBorder:'#00838A',
  innerBorder:'#BB8B41',spineTop:'#00838A',spineBot:'#005F66',textMain:'#1D2A44',textAccent:'#D94B57'}
const skin = {...base,backBg:'#EAE0CA',backBorder:'#005F66',cord:'#005F66',eyeletRing:'#BB8B41',
  ornament:'#FBF9F1',ornamentDot:'#FF8E91',brush:'#FF8E91',shadow:'#1D2A44',accentTerms:['纸','点亮']}
const details = `(() => {
  const hook = document.querySelector('.hook')
  return {rect:hook.getBoundingClientRect().toJSON(),transform:hook.style.transform,
    lines:[...hook.querySelectorAll('.line')].map(line=>line.textContent),
    accents:[...hook.querySelectorAll('.accent')].map(span=>[span.textContent,getComputedStyle(span).color,
      getComputedStyle(span,'::before').opacity]),font:getComputedStyle(hook).fontFamily}
})()`

test('bookmark protects the opening through the burst and replays identical pixels', async()=>{
  const {code} = await bundle()
  const {plan,pack} = paperFixture(spec=>{
    delete spec.fonts
    spec.texts.opening = '一张纸，\n能点亮夜吗？'
    spec.hookSkin = skin
  })
  plan.beats = [{action:'hook-burst',span:[0,19]}]
  const refs = new Map()
  await withBrowser(open=>open(code,plan,{bundle:pack},async({capture,evaluate})=>{
    for (let n=0; n<60; n++) {
      const {state,png} = [0,5,9,14,59].includes(n) ? await capture(n) : await evaluate(`bridge.seek(${n})`)
      const {hook,overflow} = state.layout
      assert.equal(overflow,false)
      assert.deepEqual(hook,state.projectionReport.dom.find(b=>b.id==='hook').rect)
      assert.ok(hook[0]>=5 && hook[1]>=5 && hook[0]+hook[2]<=95 && hook[1]+hook[3]<=95)
      if (!png) continue
      const {rect,lines,accents,transform} = await evaluate(details)
      assert.deepEqual(lines,['一张纸，','能点亮夜吗？'])
      assert.deepEqual(accents,[['纸','rgb(217, 75, 87)','1'],['点亮','rgb(217, 75, 87)','0.45']])
      assert.deepEqual(hook,[rect.left/1920*100,rect.top/1080*100,rect.width/1920*100,rect.height/1080*100])
      if (n===9) assert.match(transform,/scale\(1\.025\)/)
      refs.set(n,decodePNG(png).rgba)
      if (process.env.B126_REVIEW && (n===0 || n===9)) {
        mkdirSync(process.env.B126_REVIEW,{recursive:true})
        writeFileSync(join(process.env.B126_REVIEW,'hook-'+n+'.png'),png)
      }
    }
    assert.equal((await capture(60)).state.layout.hook,null)
    for (const n of [14,0,59,9,5]) {
      assert.ok(refs.get(n).equals(decodePNG((await capture(n)).png).rgba),'seek '+n)
    }
  }))
})

test('bookmark inherits offline type, scales with the viewport and rejects unsafe placements', async()=>{
  const {code} = await bundle()
  const {plan,pack} = paperFixture(spec=>{
    spec.texts.opening = 'LIGHT\nPAPER'
    spec.hookSkin = {...base,rotateDeg:0}
  })
  const {hookSkin,texts} = pack.resources
  await withBrowser(async open=>{
    const mount = (visit,show=plan)=>open(code,show,{bundle:pack},visit)
    const first = ({capture})=>capture(0)
    let lead
    await mount(async session=>{
      const {state} = await first(session)
      const {rect,font,accents} = await session.evaluate(details)
      assert.match(font,/Paper Pixel/)
      assert.deepEqual(accents,[['PAPER','rgb(217, 75, 87)','0.45']])
      assert.deepEqual([rect.x,rect.y,rect.width,rect.height],[1068,124,726,360])
      lead = state.projectionReport.actors.find(a=>a.isLead)
    })
    Object.assign(hookSkin,{anchor:[1100,160],width:580,accentTerms:['PE','PA','APE'],brushOpacity:0})
    await mount(async session=>{
      await first(session)
      const {rect,accents} = await session.evaluate(details)
      assert.deepEqual([rect.x,rect.y,rect.width],[275,40,145])
      assert.deepEqual(accents,[['PAPE','rgb(217, 75, 87)','0']])
    },{...plan,width:480,height:270})
    hookSkin.anchor = [1350,124]
    await assert.rejects(mount(first),/hook title missing, unsafe or overflow/)
    hookSkin.anchor = [1100,670]
    await assert.rejects(mount(first),/hook \/ subtitle title occluded/)
    hookSkin.anchor = [lead.eyeRect[0]*19.2,lead.eyeRect[1]*10.8]
    await assert.rejects(mount(first),/a \/ hook eye DOM occlusion/)
    hookSkin.anchor = [1100,124]
    texts.opening = 'PAPER'.repeat(4)
    await assert.rejects(mount(first),/hook title missing, unsafe or overflow/)
  })
})
