import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withBrowser } from '../../web/host/cdp.mjs'
import { paperBuild } from '../stage3d/paper_fixture.mjs'
import { captureRecipe,preview,present,receiver,short,summarize } from './delivery.mjs'

test('paper J6 real cuts, push and bounded full HD delivery',async ()=>{
  const build=await paperBuild()
  await withBrowser(async open=>{
    for (const mode of ['preview','final']) await build.open(open,{mode},async s=>{
      const sink=receiver()
      await s.capture(112)
      const rows=mode==='preview' ? await preview(s,short) : []
      if (mode==='final') for (const n of short) {
        const {row,state}=await present(s,n,sink)
        assert.equal(state.losses,0)
        assert.equal(state.projection==null,n>=210 && n<270)
        rows.push(row)
      }
      assert.equal((await sink.drain()).completed,mode==='final'?short.length:0)
      assert.equal(s.initial.paperEvidence.beam,mode==='preview'?'analytical-cone':'12-step')
      console.log('Paper J6 short',mode,summarize(rows))
    })
  },captureRecipe())
})
