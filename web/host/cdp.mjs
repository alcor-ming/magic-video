import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir, release } from 'node:os'
import { join } from 'node:path'
import { browserRecipe, checkBrowser } from '../../distribution/runtime/recipe.mjs'
import { hardwareEvidence } from './gpu.mjs'

const MOUNT_CHUNK = 8 * 1024 * 1024

function endpoint(child) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Chrome startup timeout')), 12000)
    let output = ''
    function read(chunk) {
      output += chunk
      const match = output.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[\w-]+)\s/)
      if (match) {
        clearTimeout(timer)
        child.stderr.off('data', read)
        resolve(match[1])
      }
    }
    child.stderr.on('data', read)
    child.once('exit', code => {
      clearTimeout(timer)
      reject(Error(`Chrome exited ${code}: ${output.slice(-800)}`))
    })
    child.once('error', reject)
  })
}

function connection(socket) {
  const pending = new Map()
  let counter = 0
  socket.addEventListener('message', event => {
    const { id, error, result } = JSON.parse(event.data)
    const request = pending.get(id)
    if (!request) return
    pending.delete(id)
    clearTimeout(request.timer)
    if (error) request.reject(Error(`${request.method}: ${error.message}`))
    else request.resolve(result)
  })
  socket.addEventListener('close', () => {
    for (const request of pending.values()) {
      clearTimeout(request.timer)
      request.reject(Error(`Chrome disconnected during ${request.method}`))
    }
    pending.clear()
  })
  return (method, params = {}, sessionId, timeoutMs = 15000) => new Promise((resolve, reject) => {
    if (socket.readyState !== WebSocket.OPEN) throw Error(`Chrome disconnected during ${method}`)
    const id = ++counter
    socket.send(JSON.stringify({ id, method, params, sessionId }))
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(Error(`${method} timeout`))
    }, timeoutMs)
    pending.set(id, { method, resolve, reject, timer })
  })
}

async function mountPage(evaluate, plan, options) {
  const params = JSON.stringify(options)
  const planJSON = JSON.stringify(plan)
  if (params.length <= MOUNT_CHUNK) {
    return evaluate(`mount(${planJSON},JSON.parse(${JSON.stringify(params)}))`, 60000)
  }

  const chunks = 'globalThis.__magicMountChunks'
  try {
    await evaluate(`void (${chunks} = [])`)
    for (let offset = 0; offset < params.length; offset += MOUNT_CHUNK) {
      const chunk = params.slice(offset, offset + MOUNT_CHUNK)
      await evaluate(`${chunks}.push(${JSON.stringify(chunk)})`, 30000)
    }
    return await evaluate(`(() => {
      try { return mount(${planJSON}, JSON.parse(${chunks}.join(''))) }
      finally { delete ${chunks} }
    })()`, 120000)
  } catch (error) {
    await evaluate(`delete ${chunks}`).catch(() => {})
    throw error
  }
}

async function system(send) {
  const { gpu } = await send('SystemInfo.getInfo')
  const { processInfo } = await send('SystemInfo.getProcessInfo')
  const pid = processInfo.find(item => item.type.toLowerCase() === 'gpu')?.id
  return { devices: gpu.devices, featureStatus: gpu.featureStatus, auxAttributes: gpu.auxAttributes, pid }
}

async function verifyFonts(page) {
  const { root } = await page('DOM.getDocument')
  const { nodeIds } = await page('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'main div, main span' })
  for (const nodeId of nodeIds) {
    const { fonts } = await page('CSS.getPlatformFontsForNode', { nodeId })
    const fallback = fonts.find(face => face.glyphCount && !face.isCustomFont)
    if (fallback) throw Error(`offline font missing glyphs: system fallback ${fallback.familyName}`)
  }
}

export async function withBrowser(run, recipe = browserRecipe()) {
  checkBrowser(recipe)
  const profile = mkdtempSync(join(tmpdir(), 'magic-chrome-'))
  const child = spawn(recipe.path, [...recipe.flags, `--user-data-dir=${profile}`, '--remote-debugging-port=0',
    '--disable-background-networking', '--disable-component-update', '--no-first-run', 'about:blank'],
  { stdio: ['ignore', 'ignore', 'pipe'] })
  const exited = once(child, 'exit').catch(() => {})
  let socket, send
  try {
    socket = new WebSocket(await endpoint(child))
    await once(socket, 'open', { signal: AbortSignal.timeout(8000) })
    send = connection(socket)
    const host = { ...recipe, os: release(), pid: child.pid, node: process.version }
    return await run(async (code, plan, options, visit) => {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
      let completed = false
      try {
        const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
        const command = (method, params, timeoutMs) => send(method, params, sessionId, timeoutMs)
        let page = command
        if (Object.keys(options.bundle?.resources?.fonts ?? {}).length) {
          await command('DOM.enable')
          await command('CSS.enable')
          // Preview and delivery share this capture boundary.
          page = (method, params, timeoutMs) => method === 'Page.captureScreenshot'
            ? verifyFonts(command).then(() => command(method, params, timeoutMs)) : command(method, params, timeoutMs)
        }
        const evaluate = async (expression, timeoutMs) => {
          const reply = await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeoutMs)
          if (reply.exceptionDetails) throw Error(reply.result.description || reply.exceptionDetails.text)
          return reply.result.value
        }
        const { width, height } = plan
        await page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
        const { frameTree } = await page('Page.getFrameTree')
        const wasm = Object.values(options.bundle?.assets ?? {}).some(a=>['glb','model/gltf-binary'].includes(a.kind))
          ? " 'wasm-unsafe-eval'" : ''
        const images = options.bundle ? '; img-src data:' : ''
        const html = `<!doctype html><html lang="zh"><meta charset="utf-8">
          <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'${wasm}${images}">
          <body><main></main><script type="module">${code.replace(/<\/script/gi, '<\\/script')}</script></body></html>`
        await page('Page.setDocumentContent', { frameId: frameTree.frame.id, html })
        await evaluate(`document.readyState === 'complete' || new Promise(done => addEventListener('load', () => done(true), {once:true}))`)
        const initial = await mountPage(evaluate, plan, options)
        const evidence = hardwareEvidence(host, initial.gpu, await system(send))
        let busy = false
        const capture = async (frame, config = {}) => {
          if (!Number.isSafeInteger(frame)) throw RangeError('invalid frame')
          if (busy) throw Error('capture already pending')
          busy = true
          try {
            const response = await evaluate(`bridge.seek(${frame},${JSON.stringify(config)})`)
            const { data } = await page('Page.captureScreenshot', {
              format: 'png', fromSurface: true, optimizeForSpeed: true, captureBeyondViewport: false
            })
            await evaluate(`bridge.confirm(${JSON.stringify(response.sync)})`)
            return { ...response, png: Buffer.from(data, 'base64') }
          } finally {
            busy = false
          }
        }
        const result = await visit({ page, evaluate, capture, evidence, initial })
        const final = hardwareEvidence(host, initial.gpu, await system(send))
        if (final.system.pid !== evidence.system.pid || final.system.devices[0].deviceString !== evidence.system.devices[0].deviceString) {
          throw Error('GPU process or adapter changed')
        }
        await evaluate('bridge.dispose()')
        completed = true
        return result
      } finally {
        if (socket.readyState === WebSocket.OPEN) {
          await send('Target.closeTarget', { targetId }).catch(error => {
            if (completed) throw error
          })
        }
      }
    })
  } finally {
    const kill = setTimeout(() => child.kill('SIGKILL'), 2500)
    try {
      if (send && socket.readyState === WebSocket.OPEN) await send('Browser.close').catch(() => {})
      else child.kill()
      socket?.close()
      await exited
    } finally {
      clearTimeout(kill)
      rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
    }
  }
}
