import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {test} from 'node:test'
import {bundle} from '../../web/build/bundle.mjs'
import {withBrowser} from '../../web/host/cdp.mjs'
import {checkOpening} from '../../web/stage3d-core/evaluate/frame.mjs'
import {png} from '../stage3d/paper_fixture.mjs'
import {decodePNG} from './png.mjs'
import {spatialFixture} from './space_fixture.mjs'

const uri = 'asset://work/clip', imageUri = 'asset://work/clip-tile'
const first = [36,74,116], second = [54,98,126], marker = [255,205,82]

function clip(height) {
  const width = 64
  const rgb = Buffer.alloc(2*width*height*3)
  for (let y=0; y<height; y++) for (let x=0; x<2*width; x++) {
    const u = x%width
    const band = y<8 || y>=height-8
    const box = Math.abs(u-32)<8 && Math.abs(y-height/2)<8
    rgb.set(box ? marker : band ? [184,30,60] : x<width ? first : second,3*(y*2*width+x))
  }
  const bytes = png(2*width,height,rgb,2)
  const spec = {schema:'EvidenceClip/v1',source:'Camera 04',recordedDate:'2025-09-14',muted:true,
    fps:30,frames:2,width,height,redactions:[],tiles:[
      {uri:imageUri,first:0,count:2,cols:2,rows:1,sha256:createHash('sha256').update(bytes).digest('hex')}]}
  return {[uri]:{kind:'json',base64:Buffer.from(JSON.stringify(spec)).toString('base64')},
    [imageUri]:{kind:'png',base64:bytes.toString('base64')}}
}

test('Chromium checks all opening frames and exits a full video through the first pivot portal',async()=>{
  const {code} = await bundle()
  const {plan,pack} = spatialFixture({videoOpening:true,change(r,assets){
    r.pages.one = {type:'evidence-inset',layout:'full',uri,keys:[
      {frame:0,sourceFrame:0},{frame:38,sourceFrame:1}]}
    Object.assign(assets,clip(64))
  }})
  assert.equal(plan.stage.type,'paper-stage')
  const options = {bundle:pack}
  const monitor = `window.fullCanvases = 0
    globalThis.OffscreenCanvas = new Proxy(OffscreenCanvas,{construct(target,args){
      if (args[0]===960 && args[1]===540) window.fullCanvases++
      return new target(...args)
    }})`
  const refs = new Map()
  const samples = new Set([0,9,18,59,60,72,74,75,78,90,110,122,123])
  const cold = [0,9,59,75,90,110,122,123]
  await withBrowser(async open=>{
    await open(monitor+'\n'+code,plan,options,async({capture,evaluate,initial})=>{
      assert.equal(initial.identity.contexts,1)
      let canvases
      for (let n=0; n<=123; n++) {
        const {state,png} = samples.has(n) ? await capture(n) : await evaluate(`bridge.seek(${n})`)
        if (n<60) {
          const shell = state.shell[0]
          assert.equal(state.primarySurface.kind,'Page')
          assert.equal(shell.progress,1)
          assert.deepEqual(state.page.protectedRects,[])
          assert.equal(state.layout.overflow,false)
          assert.ok(state.projectionReport.dom.some(item=>item.id==='brand'))
          assert.ok(state.projectionReport.dom.some(item=>item.part==='paper-line'))
          checkOpening(plan,n,{...state.layout,shellLead:{id:shell.side,isLead:true,calibrated:true,
            faceRect:shell.rect,faceHeightPct:shell.rect[3],visible:shell.progress>0}})
        }
        if (n===9 || n===18) {
          const [hook,transform] = await evaluate(`[document.querySelector('.hook').textContent,
            document.querySelector('.hook').style.transform]`)
          assert.equal(hook,'REPLAY')
          if (n===9) assert.match(transform,/rotate\(.*translateY/)
          else assert.equal(transform,'')
        }
        if (n===0) canvases = await evaluate('fullCanvases')
        if (n===74) assert.equal(await evaluate('fullCanvases'),canvases,'full video leases are reused')
        if (n===60) assert.equal(state.layout.hook,null)
        if (n===72) assert.ok(state.shell[0].progress>0 && state.shell[0].progress<1)
        if (n>=75 && n<123) {
          assert.equal(state.primarySurface.kind,'Stage')
          assert.equal(state.transition.path.mode,'pivot')
          assert.equal(state.transition.entering,false)
          assert.equal(state.transition.localFrame,74+Math.min(n-75,3))
          assert.equal(state.projection.screen.source,'B1')
          if (n===75) assert.ok(state.projection.screen.locked && state.projection.screen.error<=.25)
          if (n===90) assert.ok(state.projection.screen.H && !state.projection.screen.locked)
        }
        if (n===123) assert.equal(state.transition,undefined)
        if (!png) continue
        const image = decodePNG(png)
        refs.set(n,image.rgba)
        if (n===0 || n===59) {
          const color = n===0 ? first : second
          assert.deepEqual(image.pixel(20,0),[...color,255],'center crop fills the upper edge')
          assert.deepEqual(image.pixel(20,539),[...color,255],'center crop fills the lower edge')
          assert.deepEqual(image.pixel(n===0 ? 959 : 0,240),[...color,255],'tile edge stays within its video frame')
          assert.deepEqual(image.pixel(480,270),[...marker,255])
          assert.deepEqual(image.pixel(480,350),[...marker,255],'source square keeps its aspect ratio')
          assert.deepEqual(image.pixel(480,430),[...color,255])
          assert.notDeepEqual(image.pixel(730,30),[...color,255],'badge overlays video')
          assert.deepEqual(state.page.texts.map(t=>[t.role,t.readIntent]),
            [['source','illustrative'],['date','illustrative']])
        }
      }
      assert.ok(refs.get(74).equals(refs.get(75)),'portal cut at f75 is pixel-identical')
      for (const n of [90,0,59,75]) assert.ok(
        refs.get(n).equals(decodePNG((await capture(n)).png).rgba),'out-of-order f'+n)
    })
    for (const n of cold) await open(code,plan,options,async({capture})=>{
      assert.ok(refs.get(n).equals(decodePNG((await capture(n)).png).rgba),'cold f'+n)
    })
    const native = structuredClone(pack)
    Object.assign(native.assets,clip(36))
    Object.assign(native.resources.pages.one,{bounds:[0,0,1920,1080],title:'Archive'})
    await open(code,{...plan,width:1920,height:1080},{bundle:native,diagnostics:true},async({capture})=>{
      const {state,png} = await capture(0)
      assert.equal(state.verifiedPageBytes,1920*1080*4)
      assert.deepEqual(decodePNG(png).pixel(20,0),[184,30,60,255])
      assert.deepEqual(state.page.texts.at(-1).source,'Archive')
    })
    native.resources.pages.one.bounds = [0,0,1920,1079]
    await assert.rejects(open(code,plan,{bundle:native},()=>{}),/evidence inset collision or bounds/)
  })
})
