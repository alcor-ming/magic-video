import assert from 'node:assert/strict'
import {test} from 'node:test'
import { withBrowser } from '../../web/host/cdp.mjs'
import {paperBuild,png} from './paper_fixture.mjs'
import { capture,measure,fixed } from './export_paper_review.mjs'

const lit = shot=>shot.rgba.some((v,i)=>i%4!==3 && v!==0)
const pixel = (shot,x,y)=>[...shot.rgba.subarray((y*1920+x)*4,(y*1920+x)*4+3)]

test('paper J5 natural day, protected faces, six swatches, depth and contact isolation',async ()=>{
  const build=await paperBuild()
  await withBrowser(open=>open(build.code,fixed(build),{bundle:build.pack,inspection:true},async session=>{
    for (const speakerLight of [true,false]) {
      const options={calibration:true,comparison:{speakerLight}}
      const shot=await capture(session,60,options)
      const unlit=await capture(session,60,{...options,inspect:'albedo'})
      const {metrics}=measure(shot,unlit)
      console.log('paper J5',speakerLight,metrics)
      for (const sample of Object.values(metrics)) assert.ok(sample.median<=3 && sample.p95<=6,JSON.stringify(sample))
    }
    const day=await capture(session,90)
    const flat=await capture(session,90,{comparison:{radius:0}})
    const albedo=await capture(session,90,{inspect:'albedo'})
    assert.ok(day.rgba.equals((await capture(session,90,{comparison:{speakerLight:false}})).rgba))
    assert.ok(!day.rgba.equals(flat.rgba),'day still resolves CoC')
    for (const [x,y] of [[35,35],[1880,35],[1454,502],[479,496]]) {
      assert.deepEqual(pixel(day,x,y),pixel(albedo,x,y))
    }
    assert.ok(!lit(await capture(session,90,{inspect:'direct'})))
    assert.ok(!lit(await capture(session,90,{inspect:'volumetric'})))
    const tracked=await capture(session,90,{inspect:'indirect',comparison:{linear:true,speakerLight:true}})
    assert.ok(Math.abs(tracked.state.projection.linear.b.rgb[0]-.62)<.002)
    for (const ambient of [false,true]) {
      const off=await capture(session,90,{comparison:{contacts:false,ambient}})
      const on=ambient ? day : await capture(session,90,{comparison:{ambient}})
      assert.equal(off.rgba.equals(on.rgba),!ambient)
    }
    const contacts=await capture(session,90,{inspect:'contact'})
    assert.ok(contacts.rgba.some((v,i)=>i%4!==3 && v>100))
  }))
})

test('paper lighting fades to black, only projected dusk scatters, night separates sky and lamp',async()=>{
  const build=await paperBuild()
  await withBrowser(async open=>{
    for (const [preset,mode] of [['day','projected'],['dusk','projected'],['dusk','baked'],['night','projected']]) {
      const bundle=structuredClone(build.pack)
      const config=bundle.resources.stages.club
      config.windowLight=mode
      if (mode==='baked') delete config.window
      await open(build.code,fixed(build,preset),{bundle,inspection:true},async session=>{
        const volume=await capture(session,60,{inspect:'volumetric'})
        assert.equal(lit(volume),preset==='dusk' && mode==='projected')
        const levels=[]
        for (const lightScale of [1,.5,.15,0]) {
          // Frame 90 has no DOM overlays, so the whole final framebuffer must be black at zero.
          const shot=await capture(session,90,{lightScale})
          if (!lightScale) assert.ok(!lit(shot))
          const [l,t,w,h]=shot.state.projection.actors[0].faceRect
          levels.push(pixel(shot,Math.floor((l+w/2)*19.2),Math.floor((t+h/2)*10.8))[0])
          if (preset==='night' && lightScale===1) {
            const [r,,b]=pixel(shot,120,100)
            assert.ok(b>2*r && b<90,'deep blue sky')
            const [red,green,blue]=pixel(shot,805,548)
            assert.ok(red>green && green>blue && red>150 && red<250,'warm table with headroom')
          }
        }
        assert.ok(levels[0]>levels[1] && levels[1]>levels[2] && levels[2]>levels[3] && levels[3]===0,levels.join(','))
        if (preset==='day') return
        const probe=async speakerLight=>(await capture(session,60,{inspect:'direct',calibration:true,
          comparison:{linear:true,keyOnly:preset==='dusk',speakerLight}})).state.projection.linear
        const off=await probe(false),on=await probe(true),auto=await probe()
        assert.deepEqual(auto,on)
        for (const [id,gain] of [['a',1.08],['b',.62]]) {
          const [red,,blue]=off[id].rgb
          assert.ok(red>blue && red>.45)
          assert.ok(Math.abs(on[id].rgb[0]/red-gain)<.002)
        }
        const direct=await capture(session,90,{comparison:{ambient:false}})
        assert.ok(lit(direct))
        assert.ok(direct.rgba.equals((await capture(session,90,{comparison:{ambient:false,contacts:false}})).rgba))
      })
    }
  })
})

test('mid cutouts only cast a projected shadow by explicit opt-in',async()=>{
  const build=await paperBuild(),plan=fixed(build,'dusk')
  const pixels=Buffer.alloc(64*64*4)
  pixels.fill(255,0,64*12*4)
  const uri='asset://work/overhang'
  build.pack.assets[uri]={kind:'png',base64:png(64,64,pixels).toString('base64')}
  const shadows=[]
  await withBrowser(async open=>{
    for (const flags of [{},{castShadow:false},{castShadow:true}]) {
      const bundle=structuredClone(build.pack)
      bundle.resources.stages.club.layers.push({id:'overhang',role:'mid',z:.6,uri,scale:[1,.5625],...flags})
      await open(build.code,plan,{bundle,inspection:true},async session=>{
        shadows.push((await capture(session,90,{inspect:'shadow'})).rgba)
      })
    }
  })
  assert.ok(shadows[0].equals(shadows[1]))
  assert.ok(!shadows[0].equals(shadows[2]))
})
