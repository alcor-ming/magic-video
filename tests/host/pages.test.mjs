import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {test} from 'node:test'
import {bundle} from '../../web/build/bundle.mjs'
import {withBrowser} from '../../web/host/cdp.mjs'
import {decodePNG} from './png.mjs'
import {pageFixture} from './pages_fixture.mjs'

const shots = new Map([[101,'sim-click'],[106,'sim-error'],[119,'B1'],[120,'B2'],[142,'extrude'],[149,'window'],
  [150,'board-before'],[167,'board-middle'],[187,'board-after'],[202,'drawer'],[221,'retrieve'],
  [250,'cutter'],[263,'trimmed'],[300,'save-card']])

function save(name,png) {
  const folder = process.env.B099_REVIEW
  if (!folder) return
  mkdirSync(folder,{recursive:true})
  writeFileSync(join(folder,name+'.png'),png)
}

test('J1 J3 one canvas, pure B pages, shell continuity, byte-exact full-size lease and cold replay',async()=>{
  const {code} = await bundle()
  const {plan,pack} = pageFixture()
  const refs = new Map(), states = new Map()
  const options = {bundle:pack}
  await withBrowser(async open=>{
    await open(code,plan,options,async({capture,evaluate,initial})=>{
      assert.equal(initial.identity.contexts,1)
      let count = 0, worlds = 0
      for (const n of [0,...shots.keys(),359,119,149,0,120,111,113,208,190]) {
        const {state,png} = await capture(n)
        states.set(n,state)
        const pixels = decodePNG(png).rgba
        if (refs.has(n)) assert.ok(pixels.equals(refs.get(n)),'seek '+n)
        refs.set(n,pixels)
        if (shots.has(n)) save(shots.get(n),png)
        if (!n) { worlds++; continue }
        assert.equal(state.pagePasses,++count)
        assert.equal(state.compositePasses,count)
        assert.equal(state.worldSubmissions,worlds)
        assert.deepEqual(await evaluate("[document.querySelectorAll('canvas').length,document.querySelector('canvas').hidden]"),[1,false])
        assert.ok(state.page.texts.every(t=>t.source && t.textId && t.bounds && t.readIntent && t.role && t.span))
        assert.equal(state.shell[1].face.mouth,state.paper.actors.b.face.mouth)
        assert.equal(state.shell[0].face.blink,state.paper.actors.a.face.blink)
        if (n>=96 && n<=180) {
          assert.equal(state.captionContext.hideSpeakerPlate,true)
          assert.equal(await evaluate("document.querySelector('.plate')"),null)
        }
      }
      for (const n of [119,120]) assert.deepEqual(states.get(n).shell.map(s=>s.progress),[1,1])
      const page = n=>states.get(n).page
      for (const n of [101,106,111,113,119]) assert.ok(page(n).texts.some(t=>t.source==='SIM'))
      assert.equal(page(101).cursor.pressed,true)
      assert.ok(page(106).transforms.at(-1).error)
      assert.ok(page(111).transforms.at(-1).hidden)
      assert.ok(page(113).transforms.at(-1).error)
      assert.equal(page(119).cursor.offset,-27)
      assert.equal(page(149).missing,2)
      assert.equal(page(149).transforms[0].visible,false)
      assert.equal(page(149).transforms[0].id,page(120).transforms[0].id)
      assert.equal(page(208).drawerOpen,0)
      assert.equal(page(202).transforms[0].id,page(221).transforms[0].id)
      assert.ok(page(263).cut)
      assert.ok(page(300).texts[0].bounds[3]>=7)
      for (const n of [167,187]) {
        assert.equal(page(n).transforms[0].color,page(150).transforms[0].color)
        assert.notDeepEqual(page(n).transforms[3].start,page(150).transforms[3].start)
      }
    })
    for (const n of [149,359,119]) await open(code,plan,options,async({capture})=>{
      assert.ok(decodePNG((await capture(n)).png).rgba.equals(refs.get(n)),'cold '+n)
    })
    await open(code,plan,{...options,diagnostics:true},async({capture})=>{
      for (const n of [119,150,149,202,250,300]) {
        assert.equal((await capture(n)).state.verifiedPageBytes,8294400)
      }
    })
    await open(code,{...plan,width:480,height:270},options,async({capture})=>{
      save('save-480',(await capture(300)).png)
    })
  })
})

test('J3 shell speaker handoff, cork, protected regions, offline glyph rejection and card lease',async()=>{
  const {code} = await bundle()
  const {plan,pack} = pageFixture()
  const {pages,speakers} = pack.resources
  pages.model.board = 'cork'
  speakers.guest = {displayName:'GUEST'}
  plan.speakers.guest = 'right'
  plan.captions.find(c=>c.span[0]<=167 && c.span[1]>167).speakerId = 'guest'
  plan.speakerPlates = []
  await withBrowser(async open=>{
    await open(code,plan,{bundle:pack},async({capture,evaluate})=>{
      const {state,png} = await capture(167)
      assert.equal(state.captionContext.hideSpeakerPlate,false)
      assert.equal(await evaluate("document.querySelector('.plate').textContent"),'GUEST')
      save('board-cork',png)
    })
    pages.model = {type:'card-page',title:'NOTES',cards:[{title:'STAR'}]}
    await open(code,plan,{bundle:pack,diagnostics:true},async({capture})=>{
      assert.equal((await capture(167)).state.verifiedPageBytes,8294400)
    })
    const fails = (n,pattern)=>assert.rejects(open(code,plan,{bundle:pack},({capture})=>capture(n)),pattern)
    for (const rect of [[6,60,4,4],[84,60,4,4],[6,6,1,1],[48,85,2,2]]) {
      pages.chat.protectedRects = [rect]
      await fails(115,/reserved collision/)
    }
    delete pages.chat.protectedRects
    pages.chat.nodes[0].text = '缺字'
    await fails(105,/system fallback/)
  })
})
