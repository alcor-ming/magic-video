import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { withBrowser } from '../../web/host/cdp.mjs'
import { paperBuild } from '../stage3d/paper_fixture.mjs'
import { trackProcesses,exists } from '../stage3d/export_checkpoint1.mjs'
import { budget,captureRecipe,decodeFrame,frames,present,preview,receiver,repeated,summarize } from './delivery.mjs'

function shuffle() {
  let seed = 71
  const indices = frames.slice()
  for (let i=indices.length-1; i>0; i--) {
    seed = (Math.imul(seed,1664525)+1013904223)>>>0
    const j = seed%(i+1)
    ;[indices[i],indices[j]] = [indices[j],indices[i]]
  }
  return indices
}

function compare(a,b,n,surface) {
  if (a.equals(b)) return
  const diff = {n,surface,count:0,peak:0,bbox:[1920,1080,0,0]}
  for (let i=0; i<a.length; i+=4) {
    let delta = 0
    for (let k=0; k<4; k++) {
      if (a[i+k] !== b[i+k]) diff.first ??= [i+k,a[i+k],b[i+k]]
      delta = Math.max(delta,Math.abs(a[i+k]-b[i+k]))
    }
    if (!delta) continue
    diff.count++
    diff.peak = Math.max(delta,diff.peak)
    const x=i/4%1920, y=Math.floor(i/7680), box=diff.bbox
    box[0]=Math.min(box[0],x); box[1]=Math.min(box[1],y)
    box[2]=Math.max(box[2],x); box[3]=Math.max(box[3],y)
  }
  throw Error(JSON.stringify(diff))
}

async function world(n) {
  const {sync,state} = await bridge.seek(n)
  const canvas = document.querySelector('canvas')
  if (canvas.hidden || !state.projection || state.losses !== 0) throw Error('missing world')
  const gl = canvas.getContext('webgl2'), bytes = new Uint8Array(canvas.width*canvas.height*4)
  gl.readPixels(0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
  bridge.confirm(sync)
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))
  return new Uint8Array(await new Response(stream).arrayBuffer()).toBase64()
}

async function memory(session,ids) {
  const heap = await session.page('Runtime.getHeapUsage')
  const {nodes,jsEventListeners:listeners} = await session.page('Memory.getDOMCounters')
  const rss = process.platform === 'darwin' ? execFileSync('ps',['-o','rss=','-p',ids.join(',')],{encoding:'utf8'})
    .trim().split(/\s+/).reduce((n,value)=>n+Number(value)*1024,0) : null
  return { heap:heap.usedSize,backing:heap.backingStorageSize,nodes,listeners,nodeRSS:process.memoryUsage().rss,browserRSS:rss }
}

async function stress(session,checkpoint) {
  const ids = trackProcesses(session.evidence), sink = receiver(), rounds = []
  await session.capture(112)
  await session.page('HeapProfiler.collectGarbage')
  const before = await memory(session,ids)
  const start = performance.now()
  let losses=0
  for (let round=1; round<=15; round++) {
    const rows = [], peak = {}
    for (const n of frames) {
      const {state,row} = await present(session,n,sink,n===231 ? 175 : 0)
      losses += state.losses
      for (const [key,value] of Object.entries(state.projection?.stats ?? {})) peak[key] = Math.max(peak[key] ?? 0,value)
      rows.push(row)
    }
    const segments = summarize(rows)
    rounds.push({round,segments,peak,memory:await memory(session,ids),ms:rows.map(row=>+row.ms.toFixed(3))})
    console.log('stress',round,segments.all,peak)
    checkpoint(rounds)
  }
  const queue = await sink.drain()
  await session.page('HeapProfiler.collectGarbage')
  const after = await memory(session,ids)
  const growth = Object.fromEntries(Object.keys(before).map(k=>[k,after[k]-before[k]]))
  const stable = rounds.every(({peak})=>peak.patchBytes<=16*1024**2 &&
    ['textures','geometries'].every(k=>peak[k]===rounds[0].peak[k]))
  return {seconds:(performance.now()-start)/1000,rounds,queue,contextLosses:losses,before,after,growth,stable,
    pass:queue.count===5400 && queue.completed===5400 && queue.highWater===2 && queue.waits>0 && queue.pending===0 &&
      losses===0 && growth.listeners<=1 && growth.nodes<100 && growth.heap<16*1024**2 && stable}
}

export async function benchmark(output) {
  const build = await paperBuild(), recipe = captureRecipe(), tracked = new Set()
  const report = {schema:'PaperBenchmark/v1',plan:build.plan.id,quality:build.quality,order:shuffle(),repeated,
    method:{fps:30,seed:71,concurrency:1,clock:'performance.now',rank:'nearest',world:'GL RGBA8 bottom-up',
      final:'seek, projection, DOM, fence, fonts, capture PNG, confirm, decode, bounded accept'}}
  const save = ()=>writeFileSync(output,JSON.stringify(report,null,2)+'\n')
  const remember = s=>trackProcesses(s.evidence).forEach(id=>tracked.add(id))
  const start = performance.now(), reference = new Map(), worlds = new Map()
  const page = n=>n>=210 && n<270
  async function replay(session,sequence,count) {
    const sink = receiver(), rows=[]
    for (const n of sequence) {
      const {state,row,png,rgba}=await present(session,n,sink)
      const {worldSubmissions,...stable} = state
      assert.equal(stable.losses,0)
      assert.equal(stable.localFrame,page(n)?n-210:null)
      assert.equal(stable.projection==null,page(n))
      assert.equal(worldSubmissions,count+=Number(!page(n)))
      if (stable.projection) delete stable.projection.stats
      const prior=reference.get(n)
      if (prior) {
        try {
          compare(decodeFrame(prior.png),rgba,n,'page')
          assert.deepEqual(stable,prior.stable)
        } catch (error) {
          writeFileSync(output+'.expected.png',prior.png)
          writeFileSync(output+'.actual.png',png)
          throw error
        }
      } else reference.set(n,{stable,png})
      rows.push(row)
    }
    return {rows,submissions:count,differentPixels:0,queue:await sink.drain()}
  }
  async function compareWorld(session,sequence) {
    let count=0
    for (const n of sequence.filter(n=>!page(n))) {
      const packed = Buffer.from(await session.evaluate(`(${world})(${n})`),'base64')
      if (worlds.has(n)) compare(inflateSync(worlds.get(n)),inflateSync(packed),n,'world')
      else worlds.set(n,packed)
      count++
    }
    return {frames:count,differentPixels:0}
  }
  try {
    await withBrowser(async open=>{
      await build.open(open,{mode:'preview'},async s=>{
        remember(s)
        await preview(s,[112])
        const rows=await preview(s,frames), segments=summarize(rows)
        report.preview={initial:s.initial,evidence:s.evidence,rows,segments,pass:budget(segments,'preview')}
        console.log('preview',segments)
        save()
      })
      await build.open(open,{mode:'final'},async s=>{
        remember(s)
        await s.capture(112)
        const ordered=await replay(s,frames,1), segments=summarize(ordered.rows)
        report.final={initial:s.initial,evidence:s.evidence,ordered,segments,pass:budget(segments,'final')}
        console.log('final',segments)
        save()
        report.random=await replay(s,report.order,ordered.submissions)
        report.repeat=await replay(s,repeated,report.random.submissions)
        save()
        report.world={ordered:await compareWorld(s,frames),random:await compareWorld(s,report.order),
          repeat:await compareWorld(s,repeated)}
        save()
      })
      report.cold=[]
      for (const n of [0,209,210,269,270,359]) await build.open(open,{},async s=>{
        remember(s)
        report.cold.push({n,...await replay(s,[n],0),world:await compareWorld(s,[n])})
      })
    },recipe)
    const preparedPaper = await build.prepare()
    await withBrowser(open=>build.open(open,{inspection:true,preparedPaper},async s=>{
      remember(s)
      report.nodeCold = await replay(s,[270],0)
      await s.capture(60,{inspect:'albedo'})
      report.interleaved = await replay(s,[60,270],2)
      report.nodeWorld = await compareWorld(s,[60,270])
    }),recipe)
    reference.clear()
    worlds.clear()
    await withBrowser(open=>build.open(open,{mode:'final',inspection:true},async s=>{
      remember(s)
      report.stress = await stress(s,rounds=>{ report.stress={rounds}; save() })
    }),recipe)
    report.cleanup={tracked:tracked.size,remaining:[...tracked].filter(exists)}
    report.elapsedSeconds = (performance.now()-start)/1000
    report.pass=report.preview.pass && report.final.pass && report.stress.pass && !report.cleanup.remaining.length
    console.log('stress',report.stress.growth,report.stress.queue,report.cleanup,'pass',report.pass)
    assert.ok(report.pass,'J6 budget, stability or cleanup failed')
  } catch (error) {
    report.error=error.message
    throw error
  } finally { save() }
}

if (import.meta.main) {
  if (process.argv.length!==3) throw Error('expected output path')
  await benchmark(process.argv[2])
}
