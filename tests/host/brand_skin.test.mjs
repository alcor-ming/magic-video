import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { bundle } from '../../web/build/bundle.mjs'
import { withBrowser } from '../../web/host/cdp.mjs'
import { paperFixture, png } from '../stage3d/paper_fixture.mjs'
import { pageFixture } from './pages_fixture.mjs'

const uri = 'asset://work/compass'
const base = {bgTop:'#fff9e9',bgBottom:'#fbe5bc',innerBorder:'#d29b48',outerBorder:'#134f50',primaryColor:'#134f50'}
const skin = {...base,style:'bookmark',outerGlow:'#ffedae',shadow:'#1d1b3380',secondaryColor:'#834334',
  separatorColor:'#b97034',pillBorder:'#923e2a',pillBg:'#b44a32',pillColor:'#fff5dc',
  emblem:{uri,size:108,left:-52,top:-20}}

// Transparent compass rose, sampled at triple display resolution.
function compass() {
  const size = 324, pixels = Buffer.alloc(size*size*4)
  for (let y=0; y<size; y++) for (let x=0; x<size; x++) {
    const u=x-size/2, v=y-size/2, r=Math.hypot(u,v), angle=Math.atan2(v,u)
    const ray = Math.abs(angle%(Math.PI/2)-Math.sign(angle)*Math.PI/4)
    const star = Math.max(Math.abs(u),Math.abs(v))+3*Math.min(Math.abs(u),Math.abs(v))
    const ink = r<12 ? 0xffedaa : r<22 ? 0xb44a32 : star<139 ? (u*v<0 ? 0xfff6d8 : 0xe8b253) :
      r<83 && ray<.19 ? 0xffe4a3 : r<96 ? 0x136667 : r<103 ? 0xffdb88 :
      r<120 ? 0x134f50 : r<129 ? 0xe2a951 : r<137 ? 0xfff3d4 : r<144 ? 0x134f50 : null
    if (ink !== null) pixels.writeUInt32BE(ink*256+255,4*(y*size+x))
  }
  return {kind:'png',base64:png(size,size,pixels).toString('base64')}
}

function save(name, image) {
  const dir = process.env.B124_REVIEW
  if (!dir) return
  mkdirSync(dir,{recursive:true})
  writeFileSync(join(dir,name+'.png'),image)
}

const geometry = `(() => {
  const plate = document.querySelector('.brand')
  const art = plate.querySelector('img')
  const style = getComputedStyle(plate)
  return {plate:plate.getBoundingClientRect().toJSON(),art:art?.getBoundingClientRect().toJSON(),
    decoded:art?.naturalWidth,parts:[...plate.children].map(c=>[c.className,c.textContent]),
    border:parseFloat(getComputedStyle(plate.querySelector('.brand-pill') ?? plate).borderLeftWidth),
    shadow:style.boxShadow,padding:style.paddingLeft,primary:getComputedStyle(plate.querySelector('span')).fontSize}
})()`
const close = (actual,expected) => assert.ok(Math.abs(actual-expected)<.5,actual+' vs '+expected)

test('paper brand decodes the emblem, scales its union and guards the viewport and actor eyes',async()=>{
  const {code} = await bundle()
  const {plan,pack} = paperFixture((spec,assets)=>{
    delete spec.fonts
    spec.brand = {text:'纸艺 · 光影实验室 · 03',skin:structuredClone(skin)}
    assets[uri] = compass()
  })
  const brand = pack.resources.brand
  await withBrowser(async open=>{
    const mount = (visit,show=plan)=>open(code,show,{bundle:pack},visit)
    let full, actor
    await mount(async({capture,evaluate})=>{
      const {state,png} = await capture(100)
      save('brand-3part',png)
      actor = state.projectionReport.actors.find(a=>a.id==='a')
      full = await evaluate(geometry)
      assert.equal(full.decoded,324)
      assert.deepEqual(full.parts,[['brand-emblem',''],['brand-primary','纸艺'],['brand-sep',''],
        ['brand-secondary','光影实验室'],['brand-pill','03']])
      assert.equal(full.padding,'66px')
      assert.match(full.shadow,/inset.*3.5px.*5.5px.*5px 7px 0px 4px/)
      const rect = state.layout.blockers.find(b=>b.id==='brand').rect
      assert.deepEqual(rect,state.projectionReport.dom.find(b=>b.id==='brand').rect)
      close(rect[0]*19.2,20)
      close(rect[1]*10.8,26)
      close(rect[2]*19.2,full.plate.width+52)
      close(rect[3]*10.8,108)
    })
    await mount(async({capture,evaluate})=>{
      await capture(100)
      const small = await evaluate(geometry)
      assert.equal(small.primary,'7.5px')
      for (const key of ['plate','art']) for (const dim of ['left','top','width','height']) {
        // Chromium snaps each half-pixel pill border up to a device pixel.
        const correction = key==='plate' && dim==='width' ? 2*(small.border-full.border/4) : 0
        close(small[key][dim],full[key][dim]/4+correction)
      }
    },{...plan,width:480,height:270})

    brand.anchor = [40,46]
    await assert.rejects(mount(()=>{}),/brand overflow/)
    brand.anchor = [72,795]
    await assert.rejects(mount(()=>{}),/brand overflow/)
    brand.text = 'A'
    brand.anchor = [actor.headRect[0]*19.2-100,actor.eyeRect[1]*10.8]
    brand.skin = {...base,padLeft:8,padRight:8}
    await mount(({capture})=>capture(100))
    brand.skin.emblem = {uri,size:200,left:120,top:0}
    await assert.rejects(mount(({capture})=>capture(100)),/a \/ brand eye DOM occlusion/)
    delete pack.assets[uri]
    await assert.rejects(mount(()=>{}),/missing brand.emblem asset:\/\/work\/compass/)
  })
})

test('brand segments, fallback colors and legacy dots',async()=>{
  const {code} = await bundle()
  const {plan,pack} = paperFixture()
  delete pack.resources.fonts
  await withBrowser(async open=>{
    const mount = visit=>open(code,plan,{bundle:pack},visit)
    for (const [text,parts] of [
      ['Lab',[['primary','Lab']]],
      ['Lab · #12-A.',[['primary','Lab'],['pill','#12-A.']]],
      ['Lab · Chapter',[['primary','Lab'],['sep',''],['secondary','Chapter']]],
      ['Lab· A ·· B · 下篇',[['primary','Lab'],['sep',''],['secondary','A · B'],['pill','下篇']]]
    ]) {
      pack.resources.brand = {text,skin:base}
      await mount(async({evaluate})=>{
        const result = await evaluate(geometry)
        assert.equal(result.padding,'28px')
        assert.deepEqual(result.parts,parts.map(([name,value])=>['brand-'+name,value]))
        assert.equal(await evaluate(`[...document.querySelectorAll('.brand span')].every(c=>
          getComputedStyle(c).color==='rgb(19, 79, 80)')`),true)
      })
    }
    pack.resources.brand = {text:'Lab · 03',dots:['#abc','#123'],anchor:[160,64]}
    await mount(async({evaluate})=>{
      assert.deepEqual(await evaluate(`[document.querySelector('.brand').className,
        document.querySelectorAll('.brand i').length,document.querySelector('.brand').lastChild.nodeValue,
        document.querySelector('.brand').offsetLeft]`),['brand',2,'Lab · 03',160])
    })
    delete pack.resources.brand.dots
    await assert.rejects(mount(()=>{}),/invalid \$\.brand/)
    Object.assign(pack.resources.brand,{skin:base,dots:['#abc','bad']})
    await assert.rejects(mount(()=>{}),/invalid \$\.brand/)
  })
})

test('shell preserves the global skin and reserves the overhanging emblem on Surface B',async()=>{
  const {code} = await bundle()
  const {plan,pack} = pageFixture()
  const spec = pack.resources
  delete spec.fonts
  spec.texts.series = '纸艺 · 03'
  spec.brand = {textRef:'series',skin,anchor:[120,48]}
  pack.assets[uri] = compass()
  await withBrowser(async open=>{
    const mount = visit=>open(code,plan,{bundle:pack},visit)
    await mount(async({capture,evaluate})=>{
      const {png} = await capture(167)
      save('brand-shell',png)
      const result = await evaluate(geometry)
      close(result.plate.left,120)
      close(result.plate.top,48)
      assert.deepEqual(result.parts,[['brand-emblem',''],['brand-primary','纸艺'],['brand-pill','03']])
    })
    const shell = spec.shells.club
    shell.skin = {...skin,height:76}
    await assert.rejects(mount(()=>{}),/invalid shell brand/)
    delete spec.brand
    delete shell.dots
    shell.anchor = [140,60]
    await mount(async({capture,evaluate})=>{
      await capture(167)
      const result = await evaluate(geometry)
      close(result.plate.left,140)
      close(result.plate.height,76)
      assert.equal(result.decoded,324)
    })
    spec.pages.model.protectedRects = [[5,6,1,1]]
    await assert.rejects(mount(({capture})=>capture(167)),/page reserved collision/)
    shell.dots = ['#123']
    await assert.rejects(mount(()=>{}),/invalid shell brand/)
  })
})
