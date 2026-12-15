import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { withBrowser } from '../../web/host/cdp.mjs'
import { slice } from '../stage3d/slice.mjs'
import { trackProcesses, exists } from '../stage3d/export_checkpoint1.mjs'
import { budget, captureRecipe, decodeFrame, frames, present, preview, receiver, repeated, summarize } from './delivery.mjs'

function shuffle() {
  const result = [...frames]
  let seed = 71
  for (let index = result.length - 1; index > 0; index--) {
    seed = (Math.imul(1664525,seed) + 1013904223) >>> 0
    const other = seed % (index + 1)
    const old = result[index]
    result[index] = result[other]
    result[other] = old
  }
  return result
}

function compare(expected, current, frame, type) {
  if (expected.equals(current)) return 0
  let count = 0, peak = 0, left = 1920, top = 1080, right = 0, bottom = 0
  for (let offset = 0; offset < current.length; offset += 4) {
    let delta = 0
    for (let component = 0; component < 4; component++) {
      delta = Math.max(delta,Math.abs(expected[offset + component] - current[offset + component]))
    }
    if (!delta) continue
    count++
    peak = Math.max(peak,delta)
    const column = offset / 4 % 1920, row = Math.floor(offset / 7680)
    left = Math.min(left,column)
    right = Math.max(right,column)
    top = Math.min(top,row)
    bottom = Math.max(bottom,row)
  }
  throw Error(JSON.stringify({ frame,type,count,peak,left,top,right,bottom }))
}

async function memory(session, ids) {
  const heap = await session.page('Runtime.getHeapUsage')
  const dom = await session.page('Memory.getDOMCounters')
  let rss = null
  if (process.platform === 'darwin') {
    const lines = execFileSync('ps',['-o','rss=','-p',ids.join(',')],{ encoding:'utf8' })
    rss = lines.trim().split(/\s+/).reduce((sum,value) => sum + Number(value) * 1024,0)
  }
  return { browserRSS:rss, nodeRSS:process.memoryUsage().rss, heap:heap.usedSize,
    backingStorage:heap.backingStorageSize, nodes:dom.nodes, listeners:dom.jsEventListeners }
}

async function stress(session) {
  const rounds = [], sink = receiver()
  const ids = trackProcesses(session.evidence)
  await session.page('HeapProfiler.collectGarbage')
  const before = await memory(session,ids)
  const start = performance.now()
  let losses = 0
  for (let round = 1; round <= 15; round++) {
    const rows = []
    const begin = performance.now()
    for (const frame of frames) {
      const { row,state } = await present(session,frame,sink,frame === 231 ? 175 : 0)
      losses += state.losses
      rows.push(row)
    }
    const seconds = (performance.now() - begin) / 1000
    const stats = summarize(rows).all
    rounds.push({ round,seconds,stats,memory:await memory(session,ids), ms:rows.map(row => +row.ms.toFixed(3)) })
    console.log(`J6 stress ${round}/15 ${seconds.toFixed(2)}s p95 ${stats.p95.toFixed(2)} ms`)
  }
  const queue = await sink.drain()
  const seconds = (performance.now() - start) / 1000
  await session.page('HeapProfiler.collectGarbage')
  const after = await memory(session,ids)
  const growth = Object.fromEntries(Object.keys(before).map(key => [key,before[key] === null ? null : after[key]-before[key]]))
  const slowest = rounds.reduce((worst,row) => worst.seconds >= row.seconds ? worst : row)
  assert.equal(queue.count,5400)
  assert.equal(queue.completed,queue.count)
  assert.ok(queue.waits > 0 && queue.highWater === queue.capacity && !queue.pending)
  assert.equal(losses,0)
  assert.ok(growth.listeners <= 1 && growth.nodes < 100 && growth.heap < 16 * 1024 ** 2, JSON.stringify(growth))
  return { frames:queue.count, seconds, contextLosses:losses, queue, before, after, growth, rounds,
    slowest:{ round:slowest.round,seconds:slowest.seconds, ...slowest.stats } }
}

function verifyState(frame,state,previous) {
  const page = frame >= 210 && frame < 270
  assert.equal(state.primarySurface.kind,page ? 'Page' : 'Stage')
  assert.equal(state.localFrame,page ? frame - 210 : null)
  assert.equal(state.captionContext.hideSpeakerPlate,page)
  assert.equal(state.caption?.id === 'explain',frame >= 195 && frame < 285)
  assert.equal(state.worldSubmissions,previous + Number(!page))
  assert.equal(state.projection === null,page)
  if (!page) {
    const { eyes,wick,hand,feet } = state.projection
    for (const [horizontal,vertical] of [...eyes,wick,hand]) {
      assert.ok(horizontal > 96 && horizontal < 1824 && vertical > 54 && vertical < 874)
    }
    if (frame < 90 || frame >= 345) assert.ok(feet.every(point => point[1] < 874))
  }
}

function stable(state) {
  const { worldSubmissions, ...deterministic } = state
  return deterministic
}

async function replay(session, order, references, initialCount) {
  const sink = receiver()
  const rows = []
  let submissions = initialCount, differentPixels = 0
  for (const frame of order) {
    const { state, row, rgba, png } = await present(session,frame,sink)
    verifyState(frame,state,submissions)
    submissions = state.worldSubmissions
    const reference = references.get(frame)
    if (reference) {
      assert.deepEqual(stable(state),reference.state)
      differentPixels += compare(decodeFrame(reference.png),rgba,frame,'composition')
    } else {
      references.set(frame,{ state:stable(state), png })
    }
    rows.push(row)
  }
  return { frames:order.length, rows, submissions, differentPixels, queue:await sink.drain() }
}

async function rawWorld(frame) {
  const { state,sync } = await window.bridge.seek(frame)
  const canvas = document.querySelector('canvas')
  if (canvas.hidden || !state.projection) throw Error('no visible world')
  const gl = canvas.getContext('webgl2')
  const pixels = new Uint8Array(canvas.width * canvas.height * 4)
  gl.readPixels(0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
  window.bridge.confirm(sync)
  const stream = new Blob([pixels]).stream().pipeThrough(new CompressionStream('deflate'))
  return new Uint8Array(await new Response(stream).arrayBuffer()).toBase64()
}

async function world(session,order,references) {
  const { inflateSync } = await import('node:zlib')
  let count = 0, differentPixels = 0
  for (const frame of order) {
    if (frame >= 210 && frame < 270) continue
    const encoded = await session.evaluate(`(${rawWorld})(${frame})`)
    const compressed = Buffer.from(encoded,'base64')
    const reference = references.get(frame)
    if (reference) {
      const pixels = inflateSync(compressed)
      assert.equal(pixels.length,8294400)
      differentPixels += compare(inflateSync(reference),pixels,frame,'world-bottom-up')
    } else references.set(frame,compressed)
    count++
  }
  return { frames:count,differentPixels }
}

export async function benchmark(build, output) {
  const recipe = captureRecipe()
  const references = new Map(), worlds = new Map(), tracked = new Set()
  const order = shuffle()
  const report = { schema:'LanternBenchmark/v1', plan:build.plan.id, quality:build.quality,
    method:{ clock:'performance.now, nearest rank', preview:'seek through DOM layout and GPU fence, submission ready, no scanout claim',
      final:'seek through full DOM Page.captureScreenshot PNG fromSurface optimizeForSpeed, confirm, decode RGBA, bounded accept',
      warmup:'3 stage draws then one full frame 112, no cuts', stress:'15 continuous passes, 175ms hold at frame 231 each round',
      world:'separate full size gl.readPixels RGBA8, lossless transport', concurrency:1 }, order, repeated }
  const remember = session => {
    for (const pid of trackProcesses(session.evidence)) tracked.add(pid)
  }
  const start = performance.now()
  await withBrowser(async open => {
    report.launchMs = performance.now() - start
    await build.open(open,{ mode:'preview' },async session => {
      remember(session)
      await preview(session,[112])
      const rows = await preview(session,frames)
      const segments = summarize(rows)
      report.preview = { initial:session.initial, evidence:session.evidence, segments, rows, pass:budget(segments,'preview'),
        late:rows.filter(row => row.ms > 1000 / 30).length, dropped:null }
      console.log('preview',segments)
    })
    await build.open(open,{},async session => {
      remember(session)
      await session.capture(112)
      const ordered = await replay(session,frames,references,1)
      const segments = summarize(ordered.rows)
      report.final = { initial:session.initial, evidence:session.evidence, segments, ordered, pass:budget(segments,'final') }
      console.log('final',segments)
      report.random = await replay(session,order,references,ordered.submissions)
      report.repeat = await replay(session,repeated,references,report.random.submissions)
      console.log('composition different pixels',report.random.differentPixels,report.repeat.differentPixels)
      report.world = { ordered:await world(session,frames,worlds), random:await world(session,order,worlds),
        repeat:await world(session,repeated,worlds) }
      console.log('world',report.world)
    })
  },recipe)
  await withBrowser(open => build.open(open,{},async session => {
    remember(session)
    report.cold = await replay(session,[270],references,0)
    report.cold.world = await world(session,[270],worlds)
    report.cold.evidence = session.evidence
  }),recipe)
  references.clear()
  worlds.clear()
  await withBrowser(open => build.open(open,{},async session => {
    remember(session)
    await session.capture(112)
    report.stress = { evidence:session.evidence, ...await stress(session) }
  }),recipe)
  report.cleanup = { tracked:tracked.size, remaining:[...tracked].filter(exists) }
  report.pass = report.preview.pass && report.final.pass && !report.cleanup.remaining.length
  report.elapsedSeconds = (performance.now() - start) / 1000
  mkdirSync(dirname(output),{ recursive:true })
  writeFileSync(output,JSON.stringify(report,null,2) + '\n')
  const review = join(dirname(output),'review-report.json')
  if (existsSync(review)) {
    const previous = JSON.parse(readFileSync(review))
    if (previous.plan !== report.plan || JSON.stringify(previous.quality) !== JSON.stringify(report.quality)) {
      throw Error('review plan mismatch')
    }
    writeFileSync(review,JSON.stringify({ ...previous, benchmark:report },null,2) + '\n')
  }
  console.log({ output, pass:report.pass, cleanup:report.cleanup, growth:report.stress.growth, queue:report.stress.queue })
  assert.ok(report.pass,'budget or cleanup failed')
  return report
}

if (import.meta.main) {
  if (process.argv.length !== 3) throw Error('expected J6 output JSON path')
  await benchmark(await slice(),resolve(process.argv[2]))
}
