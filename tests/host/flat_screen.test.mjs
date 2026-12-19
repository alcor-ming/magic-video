import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { browserRecipe } from '../../distribution/runtime/recipe.mjs'
import { bundle } from '../../web/build/bundle.mjs'
import { withBrowser } from '../../web/host/cdp.mjs'
import { decodePNG } from './png.mjs'
import { spatialFixture } from './space_fixture.mjs'

test('flat-screen uses the portal mask and seeks both directions without pixel drift',async()=>{
  const {code} = await bundle()
  const {plan,pack} = spatialFixture({flat:true})
  const recipe = browserRecipe()
  if (process.env.CHROME_PATH) recipe.path = process.env.CHROME_PATH
  if (process.env.HYPERFRAMES_BROWSER_NO_SANDBOX==='1') recipe.flags.push('--no-sandbox')
  const review = process.env.B127_REVIEW
  const shots = new Map([[119,'a-static.png'],[150,'portal-in-mid.png'],[324,'portal-out-mid.png']])
  const reference = new Map()
  await withBrowser(open=>open(code,plan,{bundle:pack,mode:'final',opening:false},async session=>{
    const {initial,capture} = session
    assert.equal(initial.identity.contexts,1)
    assert.equal(initial.identity.renderers,1)
    assert.equal(initial.paperEvidence.compileCounts,2)
    let counts = [0,0,0]
    for (const n of [119,120,150,179,180,299,300,324,347,348,324,119,179,150,300]) {
      const {png,state} = await capture(n)
      const bytes = decodePNG(png).rgba
      const known = reference.get(n)
      if (known) assert.ok(bytes.equals(known),'RGBA differs on seek at '+n)
      else {
        reference.set(n,bytes)
        if (review && shots.has(n)) {
          mkdirSync(review,{recursive:true})
          writeFileSync(join(review,shots.get(n)),png)
        }
      }
      const {base,yaw,surfaces:{screen:{C,N}}} = state.boards.pc
      assert.equal(base[13],1)
      assert.equal(yaw,0)
      assert.deepEqual(N,[0,0,1])
      const screen = state.projection?.screen
      if (screen) {
        assert.equal(screen.carrier,'pc.screen')
        assert.deepEqual(state.camera.aim,C)
        assert.deepEqual(state.camera.eye.slice(0,2),C.slice(0,2))
        assert.equal(screen.occlusion,0)
        if (n===179 || n===300) assert.ok(screen.locked && screen.error<=.25)
      } else if (n===119 || n===348) {
        assert.ok(state.projectionReport.props.some(p=>p.id==='pc' && p.bodyRect[3]>0))
      }
      const stage = Number(state.primarySurface.kind==='Stage')
      const page = Number(Boolean(screen || state.page))
      counts = [counts[0]+stage,counts[1]+page,counts[2]+page]
      assert.deepEqual([state.worldSubmissions,state.pagePasses,state.compositePasses],counts)
      assert.equal(state.losses,0)
    }
    for (const [a,b] of [[179,180],[299,300]]) {
      assert.ok(reference.get(a).equals(reference.get(b)),'RGBA differs at handoff '+a)
    }
  }),recipe)
  console.log('flat-screen: 5 out-of-order seeks and 2 handoffs, 0 differing RGBA pixels')
})
