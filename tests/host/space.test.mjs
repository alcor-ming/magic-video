import assert from 'node:assert/strict'
import {test} from 'node:test'
import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {bundle} from '../../web/build/bundle.mjs'
import {withBrowser} from '../../web/host/cdp.mjs'
import {evaluateFrame} from '../../web/stage3d-core/evaluate/frame.mjs'
import {contactSheet} from '../stage3d/sheet.mjs'
import {decodePNG} from './png.mjs'
import {spatialFixture} from './space_fixture.mjs'

const folder=process.env.B100_REVIEW
const shots=new Map([[120,'Back'],[142,'Pivot'],[150,'Reveal'],[155,'Finger mask'],[168,'Align'],
  [179,'s-1'],[180,'s'],[299,'r-1'],[300,'r'],[315,'Hold B2'],
  [75,'Flat'],[82,'Hold'],[96,'Dolly zoom'],[110,'Depth'],[347,'Restored'],
  [232,'Disc 0°'],[236,'Disc 45°'],[240,'Disc 90°'],[244,'Disc 135°'],[248,'Disc 180°']])

function compare(a,b,label) {
  assert.equal(a.length,b.length)
  let count=0
  for (let i=0;i<a.length;i++) if (a[i]!==b[i]) count++
  assert.equal(count,0,label+' differing bytes')
  return count
}

function fullFrame(plan,n) {
  const alt=structuredClone(plan)
  const {source,localFrame}=evaluateFrame(plan,n).transition
  alt.edit=[{span:[n,n+1],shell:plan.edit[2].shell,primarySurface:{...source,inFrame:n,sourceIn:localFrame}},
    {span:[0,n],primarySurface:plan.edit[0].primarySurface}]
  alt.shellRuns=[]
  return alt
}

function upright(image,x,y,dx) {
  const bright=(u,v)=>image.pixel(u,v)[0]>200
  assert.ok(bright(x,y) && bright(x+dx,y),'F top')
  assert.ok(bright(x,y+Math.round(dx*.6)) && !bright(x+dx,y+Math.round(dx*.6)),'F stem on left')
}

test('one canvas, two directions, real occlusion, aligned RGBA, upright disc and cold seeks',async()=>{
  const {code}=await bundle()
  await withBrowser(async open=>{
    for (const layered of [false,true]) {
      const {plan,pack}=spatialFixture({pre:layered?0:12,layered})
      const options={bundle:pack,opening:false}
      const refs=new Map(),states=new Map(),items=[],records=[],boundaryDiff=[],sameFrameDiff=[]
      const replay=layered ? [315,179] : [315,155,96,244,300,179,180,299]
      const samples=layered ? [155,179,180,299,300,315] : [...shots.keys()]
      await open(code,plan,options,async session=>{
        const {initial,evaluate,capture}=session
        assert.equal(initial.identity.contexts,1)
        assert.equal(initial.identity.renderers,1)
        let worlds=0,pages=0,composites=0
        for (const n of [...samples,...replay]) {
          const {png,state:s}=await capture(n)
          const image=decodePNG(png)
          const screen=s.projection?.screen
          if (refs.has(n)) compare(image.rgba,refs.get(n),'replay '+n)
          else {
            if (folder && !layered) {
              mkdirSync(folder,{recursive:true})
              writeFileSync(join(folder,n+'.png'),png)
              const page=screen?.source ?? s.primarySurface.instanceId
              const label=shots.get(n)+'   /   '+n
              const subtitle=page ? page+' · '+(screen?.localFrame ?? s.localFrame) : 'A · '+s.stageFrame
              items.push({png,label,subtitle})
            }
            records.push({n,primary:s.primarySurface.kind,a:s.stageFrame,b:screen?.localFrame ?? s.localFrame,
              page:s.primarySurface.instanceId,screen,camera:s.camera,boardYaw:s.boards.pc.yaw})
          }
          refs.set(n,image.rgba)
          states.set(n,s)
          if (s.primarySurface.kind==='Stage') worlds++
          if (screen || s.page) { composites++; pages+=s.transition?.faces ? 2 : 1 }
          assert.deepEqual([s.worldSubmissions,s.pagePasses,s.compositePasses],[worlds,pages,composites])
          if (n===179 || n===300) {
            assert.ok(screen.locked && screen.error<=.25 && screen.occlusion===0)
            upright(image,253,200,63)
            assert.deepEqual(image.pixel(441,367),[0,0,0,255])
            assert.deepEqual(image.pixel(442,367),[255,255,255,255])
            assert.deepEqual([[2,2],[957,2],[957,537],[2,537]].map(([x,y])=>image.pixel(x,y)[0]),[239,255,53,149])
          }
          if (n===155 && !layered) {
            assert.ok(screen.occlusion>.03 && screen.occlusion<.08)
            assert.ok(image.pixel(607,328)[0]>190,'foreground finger')
            upright(image,414,249,15)
          }
          if (n===236 || n===244) upright(image,n===236?363:350,215,26)
          if (s.transition?.faces) {
            assert.deepEqual(s.transition.faces.map(f=>f.localFrame),[71,0])
            assert.deepEqual(s.shell.map(m=>m.progress),[1,1])
            assert.ok(image.pixel(107,399)[0]>140 && image.pixel(847,399)[0]>140)
          }
        }
        assert.equal(states.get(155).transition.localFrame,layered?12:0)
        assert.equal(states.get(315).projection.screen.source,'B2')
        assert.equal(states.get(315).projection.screen.localFrame,59)
        boundaryDiff.push(compare(refs.get(179),refs.get(180),'s'),compare(refs.get(299),refs.get(300),'r'))
        if (!layered) {
          assert.equal(states.get(120).projection.screen.H,null)
          assert.deepEqual(states.get(347).boards.pc,states.get(120).boards.pc)
          assert.equal(states.get(75).camera.D,states.get(82).camera.D)
          assert.ok(states.get(96).camera.D>states.get(110).camera.D)
          if (folder) await contactSheet(session,join(folder,'contact.png'),'OPTICS   /   Portal, lens & disc',items,5)
        }
        assert.equal(await evaluate('document.querySelectorAll("canvas").length'),1)
      })
      const cold=layered ? [155] : [96,155,179,180,236,240,244,299,300,315]
      for (const n of cold) await open(code,plan,options,async({capture})=>{
        compare(decodePNG((await capture(n)).png).rgba,refs.get(n),'cold '+n)
      })
      for (const n of [179,300]) await open(code,fullFrame(plan,n),options,async({capture})=>{
        sameFrameDiff.push(compare(decodePNG((await capture(n)).png).rgba,refs.get(n),'forced full '+n))
      })
      const report={layered,bytes:refs.get(179).length,errors:[179,300].map(n=>states.get(n).projection.screen.error),
        boundaryDiff,sameFrameDiff,cold,replay}
      console.log(report)
      if (folder) writeFileSync(join(folder,layered?'layered.json':'paper.json'),JSON.stringify({report,records},null,2))
    }
  })
})

test('late work after the GPU fence cannot publish a timed-out or superseded seek',async()=>{
  const {code}=await bundle(), {plan,pack}=spatialFixture()
  const counts=`window.live={}
    for(const key of ['Texture','Framebuffer','Renderbuffer']){
      const proto=WebGL2RenderingContext.prototype
      live[key]=0
      for(const name of ['create','delete']){
        const method=name+key, original=proto[method]
        proto[method]=function(...args){
          const result=original.apply(this,args)
          live[key]+=name==='create'?Number(!!result):-Number(!!args[0])
          return result
        }
      }
    }`
  await withBrowser(open=>open(counts+"\n"+code,plan,{bundle:pack,diagnostics:true},async({evaluate,capture,page})=>{
    const result=await evaluate(`(async()=>{
      let release
      const gate=new Promise(done=>{release=done})
      addEventListener('hf-seek',e=>{if(e.detail.sync.n===179)e.detail.waitUntil(gate)})
      const stale=bridge.seek(179).catch(e=>e.message)
      const fresh=await bridge.seek(315)
      release()
      const old=await stale
      const expired=await bridge.seek(300,{delay:80,timeout:2}).catch(e=>e.message)
      return [old,expired,fresh.state.verifiedPageBytes]
    })()`)
    assert.deepEqual(result,['stale seek','seek timeout',960*540*4])
    const final=await capture(155)
    await evaluate('new Promise(resolve=>setTimeout(resolve,120))')
    const {data}=await page('Page.captureScreenshot',{format:'png',fromSurface:true})
    compare(decodePNG(Buffer.from(data,'base64')).rgba,decodePNG(final.png).rgba,'late seek')
    assert.ok(await evaluate('bridge.confirm('+JSON.stringify(final.sync)+')'))
    const memory=await evaluate(`(async()=>{
      const snapshots=[]
      for(let i=0;i<3;i++) {
        for(const n of [155,240,300]) await bridge.seek(n)
        snapshots.push({...live})
      }
      const gl=document.querySelector('canvas').getContext('webgl2')
      bridge.dispose()
      return [snapshots,gl.isContextLost()]
    })()`)
    assert.deepEqual(memory[0][0],memory[0][2])
    assert.equal(memory[1],true)
  }))
})

test('post-page frusta, lighting warmup and invalid camera axes on both stages',async()=>{
  const {code}=await bundle()
  await withBrowser(async open=>{
    for (const layered of [false,true]) {
      const {plan,pack}=spatialFixture({pre:0,layered})
      const options={bundle:pack,opening:false,mode:'preview'}
      const stage=plan.edit[0].primarySurface, page=plan.edit[2].primarySurface
      plan.edit=[{span:[0,180],primarySurface:stage},{span:[180,260],primarySurface:page},
        {span:[260,360],primarySurface:stage}]
      delete plan.shellRuns
      plan.stage.hold=[[180,260]]
      plan.stage.prefix=[0,80]
      plan.stage.nodes=plan.stage.nodes.filter(n=>['a','b'].includes(n.id))
      delete plan.stage.boards
      plan.stage.nodes[0].pivots.focus=[1.34,1.3,0]
      const key={frame:0,eye:[0,1.3,3.4],aim:'a.focus',fovY:32}
      plan.camera=[key,{...key,frame:220,eye:[0,1.3,4.8],fovY:44}]
      plan.lighting.push({frame:220,preset:'night'})
      Object.assign(pack.resources.stages.club.layers[0],{scale:1,parallax:0})
      await open(code,plan,options,async({capture})=>{
        const {state}=await capture(300)
        assert.deepEqual([state.stageFrame,state.camera.fovY,state.lighting],[220,44,[0,0,1]])
      })
      if (layered) {
        // Only the post-hold lighting key interpolates to zero up during warmup.
        plan.camera=[{...key,frame:200,up:[0,1,0]},{...key,frame:240,up:[0,-1,0]}]
        await assert.rejects(open(code,plan,options,()=>{}),/zero up/)
      } else {
        plan.camera=[key]
        plan.stage.actions['a.focus']={span:[200,221],delta:[0,.5,0],after:'reset'}
        await open(code,plan,options,async({capture})=>{
          assert.ok((await capture(300)).state.camera.aim[1]>1.79)
        })
      }
      for (const up of [[0,0,1],[0,0,-1],[0,0,0]]) {
        plan.camera=[{...key,up}]
        await assert.rejects(open(code,plan,options,()=>{}),/invalid camera/)
      }
    }
  })
})
