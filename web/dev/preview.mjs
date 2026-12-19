import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { createAudioReview } from './audio-sync.mjs'
import { withDraft } from './session.mjs'

const [devRoot, directory, work, variant, python, ...args] = process.argv.slice(2)
const options = { devRoot, directory, work, variant, python }
const frames = []
let watch = false, feedPath
while (args.length) {
  const arg = args.shift()
  if (arg === '--watch') watch = true
  else if (arg === '--audio-sync') options.audioSync = true
  else if (arg === '--tweak') options.tweak = true
  else if (arg === '--tweak-node') { options.tweak = true; options.tweakNode = args.shift() }
  else if (arg === '--feed-sheet') feedPath = args.shift()
  else if (arg === '--managed') [options.generation, options.works] = args.splice(0, 2)
  else frames.push(Number(arg))
}

function sheetCommand(request) {
  return new Promise((resolve, reject) => {
    const child = spawn(python, ['-B', '-m', 'apps.creator.workflow.creator'], {
      stdio: ['pipe', 'pipe', 'pipe']
    })
    let stdout = '', stderr = '', settled = false
    const finish = (err, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (err) reject(err)
      else resolve(value)
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      finish(Error('feed sheet command timed out'))
    }, 60000)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.stdin.on('error', () => {})
    child.on('error', err => finish(err))
    child.on('close', (code, signal) => {
      if (code === 0) {
        try { finish(null, JSON.parse(stdout)) }
        catch (err) { finish(err) }
      } else {
        const err = Error(stderr.trim() || `feed sheet command exited ${code ?? signal}`)
        err.stderr = stderr
        finish(err)
      }
    })
    child.stdin.end(JSON.stringify(request))
  })
}

try {
  if (options.tweak && watch) {
    const { startTweakServer } = await import('./tweak.mjs')
    const server = await startTweakServer(options, { frame: frames[0] ?? 0 })
    console.log(JSON.stringify({
      draft: true,
      deliveryEligible: false,
      watermark: 'DRAFT',
      mode: 'dev-draft',
      tweak: true,
      url: server.url,
      browserUrl: server.url,
      frame: server.frame,
      layoutOverrides: server.layoutOverrides,
    }))
    await new Promise(resolve => {
      process.once('SIGINT', resolve)
      process.once('SIGTERM', resolve)
    })
    await server.close()
  } else {
  await withDraft(options, async session => {
    const images = [], audioSync = []
    let controller, lastImage
    async function capture(n) {
      lastImage = await session.seek(n)
      return lastImage
    }
    async function seek(n) {
      if (!options.audioSync) return capture(n)
      if (!controller) {
        const first = await capture(n)
        const { fps, frames: totalFrames } = first.snapshot.plan
        const { sampleRate, samples: totalSamples } = first.clock
        controller = createAudioReview({ session: { seek: capture, changed: session.changed },
          fps, totalFrames, sampleRate, totalSamples,
          audioBackend: { start() {}, stop() {} } })
      }
      return controller.seekFrame(n ?? controller.status().frame)
    }
    async function feed(current) {
      const { fps, frames } = current.snapshot.plan
      const plan = { fps, frames }
      const indices = await sheetCommand({ plan })
      const images = []
      const sameBuild = frame => frame.snapshot.buildSeq === current.snapshot.buildSeq && frame.stale === current.stale
      for (const n of indices) {
        const frame = n === current.n ? current : await session.seek(n)
        if (!sameBuild(frame)) break
        images.push({ n, png: frame.png })
      }
      const restored = await capture(current.n)
      if (images.length !== indices.length || !sameBuild(restored)) {
        if (watch) return
        throw Error('draft changed during feed capture')
      }
      return sheetCommand({ plan, images, path: feedPath, protected: [directory, ...(options.generation
        ? [options.works, { generation: options.generation }] : [])] })
    }
    try {
      for (const n of frames) {
        const result = await seek(n)
        if (watch) console.log(JSON.stringify(result))
        else (options.audioSync ? audioSync : images).push(result)
      }
      const feedSheet = feedPath ? await feed(lastImage) : undefined
      if (!watch) {
        const { draft, deliveryEligible, watermark, mode } = images[0] ?? { draft: true,
          deliveryEligible: false, watermark: 'DRAFT', mode: 'dev-draft' }
        const tweakInfo = options.tweak ? {
          tweak: true,
          layoutOverrides: (await import('./tweak.mjs')).readDraftOverrides(options),
          tweakNodes: images.find(img => img.tweakNodes?.length)?.tweakNodes ?? [],
        } : {}
        console.log(JSON.stringify({ draft, deliveryEligible, watermark, mode, ...tweakInfo,
          ...(options.audioSync ? { audioSync } : { images }), feedSheet }))
      } else if (feedSheet) {
        console.log(JSON.stringify({ feedSheet }))
      }
      let running = watch
      if (watch) process.once('SIGINT', () => { running = false })
      while (running) {
        await delay(50)
        if (session.changed()) {
          const result = await seek()
          console.log(JSON.stringify(result))
          if (feedPath) {
            const feedSheet = await feed(lastImage)
            if (feedSheet) console.log(JSON.stringify({ feedSheet }))
          }
        }
      }
    } finally {
      controller?.dispose()
    }
  })
  }
} catch (error) {
  console.error(error.stderr?.trim() || error.message)
  process.exitCode = 1
}
