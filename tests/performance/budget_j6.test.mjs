import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { withBrowser } from '../../web/host/cdp.mjs'
import { hardwareEvidence } from '../../web/host/gpu.mjs'
import { slice } from '../stage3d/slice.mjs'
import { decodePNG } from '../host/png.mjs'
import { pack } from './windows_j15_pack.mjs'
import { budget, captureRecipe, present, preview, receiver, short, summarize } from './delivery.mjs'

test('J6 reject software devices, replay portable inputs through both real tiers and a bounded sink', async context => {
  const directory = mkdtempSync(join(tmpdir(),'J15 offline fixture '))
  context.after(() => rmSync(directory,{ recursive:true, force:true }))
  const source = await slice()
  const info = await pack(directory,source)
  assert.equal(info.status,'DEFERRED_WINDOWS')
  assert.equal(info.backend,'d3d11')
  const entry = join(directory,'run-j15.mjs')
  if (process.platform !== 'win32') {
    const refusal = spawnSync(process.execPath,[entry],{ encoding:'utf8' })
    assert.equal(refusal.status,2)
    assert.match(refusal.stderr,/DEFERRED_WINDOWS/)
  }
  const { portable } = await import(pathToFileURL(entry))
  const build = portable()
  assert.deepEqual(build.plan,source.plan)
  await withBrowser(async open => {
    for (const mode of ['preview','final']) {
      await build.open(open,{ mode },async session => {
        const { initial,evidence } = session
        assert.deepEqual(initial.world,mode === 'preview' ? [960,540] : [1920,1080])
        assert.deepEqual(initial.page,[1920,1080])
        assert.equal(initial.dpr,1)
        assert.ok(evidence.hardware)
        const { host, gl, system } = evidence
        for (const renderer of ['SwiftShader','wARP','Software Adapter','llvmpipe','softpipe','Microsoft Basic Render Driver']) {
          assert.throws(() => hardwareEvidence(host,{ ...gl,renderer },system),/software GPU/)
          assert.throws(() => hardwareEvidence(host,gl,{ ...system,devices:[{ deviceString:renderer }] }),/software GPU/)
        }
        const warm = await session.capture(112)
        const image = decodePNG(warm.png)
        assert.deepEqual([image.width,image.height],[1920,1080])
        const rows = mode === 'preview' ? await preview(session,short) : []
        if (mode === 'final') {
          const sink = receiver()
          for (const frame of short) {
            const { row,png,rgba } = await present(session,frame,sink)
            if (frame === 210 || frame === 270) assert.ok(rgba.equals(decodePNG(png).rgba))
            rows.push(row)
          }
          const receipt = await sink.drain()
          assert.equal(receipt.completed,short.length)
          assert.equal(receipt.pending,0)
        }
        const segments = summarize(rows)
        console.log('J6 sample',mode,JSON.stringify(segments))
        assert.ok(budget(segments,mode),`J6 ${mode} probe`)
      })
    }
  },captureRecipe())
})

test('J6 nearest rank and boundary failures cannot hide in the whole-film mean', async () => {
  const segments = summarize(short.map(frame => ({ frame, ms:frame === 210 ? 122 : 10 })))
  assert.equal(segments.all.p95,10)
  assert.equal(segments.cuts.p95,122)
  assert.ok(!budget(segments,'final') && !budget(segments,'preview'))
  const queue = receiver()
  const rgba = Buffer.alloc(8294400,255)
  await queue.accept(rgba,15)
  await queue.accept(rgba)
  await queue.accept(rgba)
  const receipt = await queue.drain()
  assert.equal(receipt.waits,1)
  assert.equal(receipt.highWater,2)
  assert.equal(receipt.completed,3)
})
