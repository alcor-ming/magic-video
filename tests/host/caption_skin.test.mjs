import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { bundle } from '../../web/build/bundle.mjs'
import { withBrowser } from '../../web/host/cdp.mjs'
import { paperFixture, png } from '../stage3d/paper_fixture.mjs'
import { pageFixture } from './pages_fixture.mjs'
import { decodePNG } from './png.mjs'

const uri = 'asset://work/crest'
const skin = {
  stripBg:'#fff5dc', stripBorder:'#226264', stripShadow:'#14283088', stripInner:'#dfb265',
  textUnread:'#8c6a51', textRead:'#06464b', plateText:'#134f50', plateBorder:'#226264',
  plateBgTop:'#fffdf0', plateBgMid:'#fff3d0', plateBgBottom:'#f9d99c', plateAccent:'#c8903e',
  ornament:{uri,width:136,height:112,top:-24,edgeOffset:-72,overhang:72,padNear:69,padFar:40}
}

// An asymmetric rosette and folded ribbon, drawn directly into an RGBA buffer.
function crest() {
  const rgba = Buffer.alloc(272*224*4)
  for (let y=0; y<224; y++) for (let x=0; x<272; x++) {
    const u=x-159, v=y-109, r=Math.hypot(u,v), angle=Math.atan2(v,u)
    const edge = r-86-10*Math.cos(8*angle)
    const ribbon = Math.abs(v+u*.32)<31 && u < 0 && x>31-Math.abs(v+u*.32)
    const star = Math.sqrt(Math.abs(u))+Math.sqrt(Math.abs(v))
    const color = star<6.8 ? 0xffefbc : r<48 ? 0xaf4935 : r<54 ? 0xffd783 :
      r<61 ? 0x134f50 : edge < -12 ? 0x247576 : edge < -5 ? 0xe4ac55 :
      edge < 0 ? 0xfff5dc : ribbon ? 0xca573c : null
    if (color !== null) rgba.writeUInt32BE(color*256+255,4*(272*y+x))
  }
  return {kind:'png',base64:png(272,224,rgba).toString('base64')}
}

function save(name, image) {
  const dir = process.env.B117_REVIEW
  if (!dir) return
  mkdirSync(dir,{recursive:true})
  writeFileSync(join(dir,name+'.png'),image)
}

function fixture() {
  const {input,pack} = paperFixture()
  pack.assets[uri] = crest()
  Object.assign(input.resources.speakers.mei,{displayName:'Orion',iconUri:'asset://work/host',captionSkin:structuredClone(skin)})
  delete input.resources.fonts
  input.show = input.show.replace('hold: 4','hold: 6').replace('[intro, lift, explain, reveal]',
    '[intro, echo, {cue: lift, side: right}, {cue: wide, side: right}, explain, reveal]')
  input.table.cues = [
    ['intro',0,30,'Follow the light'], ['echo',56,84,'Look up'], ['lift',96,127,'Above the clouds'],
    ['wide',150,181,'W'.repeat(21)], ['explain',195,285,'Here comes the sun'], ['reveal',285,318,'Daybreak']
  ].map(([id,a,b,value])=>{
    const time = i => Math.round(1600*(a+(b-a)*i/value.length))
    const chars = [...value].map((c,i)=>c===' ' ? {c,aligned:false} : {c,aligned:true,start:time(i),end:time(i+1)})
    return {id, speaker:'mei', text:'intro', start:time(0), end:time(value.length), chars}
  })
  const plan = JSON.parse(execFileSync('python3',['-B','-c',`
import json,sys
from importlib import import_module
from core.domain.timeline.compiler import compile_show
from core.domain.work.plan import bind_paper
a=json.load(sys.stdin)
import_module('core.media.import.inputs').resources(a['resources'])
plan,_=compile_show(a['show'],a['table'],'synthetic')
print(json.dumps(bind_paper(a['resources'],dict(plan,voiceEnvelope=a['env']),a['table']),default=dict))
`],{input:JSON.stringify(input)}))
  return {plan,pack}
}

const geometry = `(() => {
  const rect = selector => document.querySelector(selector).getBoundingClientRect().toJSON()
  const style = selector => getComputedStyle(document.querySelector(selector))
  return {plate:rect('.plate'),strip:rect('.strip'),art:rect('.ornament'),name:rect('.name'),
    mirror:style('.ornament').transform,nameTransform:style('.name').transform,
    font:style('.paper-line').fontSize,frame:style('.plate').borderImageSource}
})()`
const colors = '[...document.querySelectorAll("#line span")].map(x => getComputedStyle(x).color)'
const background = "getComputedStyle(document.querySelector('.paper-line.skinned')).backgroundColor"
const close = (a,b) => assert.ok(Math.abs(a-b)<.5,`${a} vs ${b}`)

test('caption skin switches sides, anchors pauses and clamps the outer ornament', async () => {
  const {code} = await bundle()
  const {plan,pack} = fixture()
  const options = {bundle:pack}
  await withBrowser(async open => {
    let pause, left
    await open(code,plan,options,async ({capture,evaluate})=>{
      const first = await capture(12)
      save('left',first.png)
      left = await evaluate(geometry)
      assert.match(decodeURIComponent(left.frame),/viewBox="0 0 160 64"/)
      assert.equal(left.mirror,'none')
      close(left.plate.left-left.strip.left,16)
      close(left.plate.bottom-left.strip.top,14)
      assert.ok(left.name.bottom < left.strip.top+14)
      assert.deepEqual(await evaluate(`[...document.querySelector('.plate.skinned').children].map(x=>x.className)`),
        ['ornament','name'])
      assert.equal(await evaluate(background),'rgb(255, 245, 220)')
      assert.match(await evaluate("getComputedStyle(document.querySelector('#line')).boxShadow"),/34, 98, 100.*5.5px/)
      assert.deepEqual([...new Set(await evaluate(colors))],['rgb(6, 70, 75)','rgb(140, 106, 81)'])
      await capture(30)
      assert.deepEqual([...new Set(await evaluate(colors))],['rgb(6, 70, 75)'])
      pause = await capture(50)
      assert.equal(pause.state.caption,null)
      close((await evaluate(geometry)).plate.left,left.plate.left)
      for (const [n,progress] of [[96,0],[99,.5],[102,1]]) {
        const {state} = await capture(n)
        assert.equal(state.speakerPlate.side,'right')
        assert.equal(state.speakerPlate.progress,progress)
      }
      save('right',(await capture(111)).png)
      const right = await evaluate(geometry)
      close(right.strip.right-right.plate.right,16)
      close(right.art.right-right.plate.right,72)
      assert.equal(right.mirror,'matrix(-1, 0, 0, 1, 0, 0)')
      assert.equal(right.nameTransform,'none')
      const gap = await capture(145)
      assert.equal(gap.state.caption,null)
      close((await evaluate(geometry)).plate.right,right.plate.right)
      const portrait = await capture(220)
      assert.equal(portrait.state.speakerPlate,null)
      assert.equal(await evaluate(background),'rgb(255, 245, 220)')
      const tail = await capture(350)
      assert.equal(tail.state.caption,null)
      const held = await evaluate(geometry)
      await capture(310)
      close((await evaluate(geometry)).plate.left,held.plate.left)
      for (const ref of [gap,pause,tail,first]) {
        const replay = await capture(ref.state.n)
        assert.ok(decodePNG(replay.png).rgba.equals(decodePNG(ref.png).rgba),'replay '+ref.state.n)
      }
    })
    await open(code,plan,options,async ({capture})=>{
      assert.ok(decodePNG((await capture(50)).png).rgba.equals(decodePNG(pause.png).rgba))
    })
    await open(code,{...plan,width:480,height:270},options,async ({capture,evaluate})=>{
      await capture(12)
      const small = await evaluate(geometry)
      assert.equal(small.font,'19px')
      for (const key of ['plate','art','strip']) for (const dim of ['width','height','left','top']) {
        close(small[key][dim],left[key][dim]/4)
      }
    })
    const art = pack.resources.speakers.mei.captionSkin.ornament
    Object.assign(art,{width:300,edgeOffset:-190,overhang:190})
    await open(code,plan,options,async ({capture,evaluate})=>{
      save('wide',(await capture(163)).png)
      const wide = await evaluate(geometry)
      assert.ok(wide.art.right<=1920 && wide.art.right>1919)
      assert.ok(wide.strip.right-wide.plate.right>16)
      await capture(111)
      const normal = await evaluate(geometry)
      close(normal.strip.right-normal.plate.right,16)
    })
    delete pack.assets[uri]
    await assert.rejects(open(code,plan,options,()=>{}),/missing ornament/)
    delete pack.resources.speakers.mei.captionSkin.ornament
    await open(code,plan,options,async ({capture,evaluate})=>{
      await capture(111)
      assert.equal(await evaluate("document.querySelector('.plate.skinned .name:only-child').textContent"),'Orion')
    })
  })
})

test('paper composition rejects an ornament over the eyes outside the plate', async () => {
  const {code} = await bundle()
  const {plan,pack} = fixture()
  plan.stage.paper.shots = []
  plan.stage.nodes.find(node=>node.id==='a').pivots.above = [0,2.08,0]
  plan.camera = [{frame:0,eye:[-1.95,2.08,6],aim:'a.above',fovY:28}]
  const art = pack.resources.speakers.mei.captionSkin.ornament
  await withBrowser(async open => {
    await open(code,plan,{bundle:pack},async ({capture})=>{
      const {state} = await capture(70)
      assert.ok(state.projectionReport.dom.some(x=>x.part==='ornament'))
    })
    Object.assign(art,{top:-200,width:320,height:180,edgeOffset:0})
    await assert.rejects(open(code,plan,{bundle:pack},({capture})=>capture(70)),/a \/ subtitle eye DOM occlusion/)
  })
})

test('a recognizing shell keeps themed text, guest ornaments respect page protection', async () => {
  const {code} = await bundle()
  const {plan,pack} = pageFixture()
  pack.assets[uri] = crest()
  const {speakers,pages} = pack.resources
  speakers.lin.captionSkin = skin
  await withBrowser(async open => {
    await open(code,plan,{bundle:pack},async ({capture,evaluate})=>{
      const {state,png} = await capture(167)
      save('shell',png)
      assert.equal(state.caption.speakerId,'lin')
      assert.equal(state.captionContext.hideSpeakerPlate,true)
      assert.equal(state.speakerPlate,null)
      assert.equal(await evaluate("document.querySelector('.plate,.ornament')"),null)
      assert.equal(await evaluate(background),'rgb(255, 245, 220)')
      assert.deepEqual([...new Set(await evaluate(colors))],['rgb(6, 70, 75)','rgb(140, 106, 81)'])
    })
    speakers.guest = {displayName:'GUEST',captionSkin:{...skin,ornament:{...skin.ornament,mirrorRight:false}}}
    plan.speakers.guest = 'right'
    plan.captions.find(c=>c.id==='lift').speakerId = 'guest'
    plan.speakerPlates.find(p=>p.speakerId==='lin').speakerId = 'guest'
    await open(code,plan,{bundle:pack},async ({capture,evaluate})=>{
      await capture(167)
      const {art,plate,mirror} = await evaluate(geometry)
      assert.equal(mirror,'none')
      assert.ok(art.right-20>plate.right)
      pages.model.protectedRects = [[(art.right-20)/19.2,(art.top+20)/10.8,.5,.5]]
    })
    await assert.rejects(open(code,plan,{bundle:pack},({capture})=>capture(167)),/page plate collision/)
  })
})
