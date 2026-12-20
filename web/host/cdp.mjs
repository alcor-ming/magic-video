import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir, release } from 'node:os'
import { join } from 'node:path'
import { browserRecipe, checkBrowser } from '../../distribution/runtime/recipe.mjs'
import { hardwareEvidence } from './gpu.mjs'

const MOUNT_CHUNK = 8 * 1024 * 1024

export function prepareOnDemandOptions(options = {}) {
  const assets = options?.bundle?.assets
  if (!assets || typeof assets !== 'object') return { mountOptions: options, deferredStore: null }
  const deferredUris = new Set()
  for (const [uri, asset] of Object.entries(assets)) {
    if (!asset || typeof asset !== 'object') continue
    if (typeof asset.file === 'string') deferredUris.add(uri)
    if (asset.kind === 'json' && typeof asset.base64 === 'string') {
      try {
        const parsed = JSON.parse(Buffer.from(asset.base64, 'base64').toString('utf8'))
        if (parsed?.schema === 'EvidenceClip/v2' && Array.isArray(parsed.palette)) {
          for (const entry of parsed.palette) {
            if (typeof entry?.uri === 'string') deferredUris.add(entry.uri)
          }
        }
      } catch {}
    }
  }
  if (!deferredUris.size) return { mountOptions: options, deferredStore: null }
  const deferredStore = new Map()
  const slimAssets = {}
  for (const [uri, asset] of Object.entries(assets)) {
    if (deferredUris.has(uri) && asset && typeof asset === 'object') {
      deferredStore.set(uri, asset)
      slimAssets[uri] = {
        kind: asset.kind,
        ...(asset.sha256 ? { sha256: asset.sha256 } : {}),
        ...(asset.size !== undefined ? { size: asset.size } : {}),
        deferred: true,
      }
    } else {
      slimAssets[uri] = asset
    }
  }
  return {
    mountOptions: { ...options, bundle: { ...options.bundle, assets: slimAssets } },
    deferredStore,
  }
}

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
  const listeners = new Map()
  let counter = 0
  socket.addEventListener('message', event => {
    const msg = JSON.parse(event.data)
    if (msg.id === undefined) {
      const set = listeners.get(msg.method)
      if (set) for (const fn of [...set]) fn(msg.params ?? {}, msg.sessionId)
      return
    }
    const { id, error, result } = msg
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
    listeners.clear()
  })
  const send = (method, params = {}, sessionId, timeoutMs = 15000) => new Promise((resolve, reject) => {
    if (socket.readyState !== WebSocket.OPEN) throw Error(`Chrome disconnected during ${method}`)
    const id = ++counter
    socket.send(JSON.stringify({ id, method, params, sessionId }))
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(Error(`${method} timeout`))
    }, timeoutMs)
    pending.set(id, { method, resolve, reject, timer })
  })
  send.on = (method, fn) => {
    let set = listeners.get(method)
    if (!set) { set = new Set(); listeners.set(method, set) }
    set.add(fn)
    return () => set.delete(fn)
  }
  send.off = (method, fn) => listeners.get(method)?.delete(fn)
  return send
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

const FONT_SELECTOR = 'main div, main span, main p, main h1, main h2, main h3, main h4, main li, main th, main td, main strong, main small, main label, main text, main tspan'

async function verifyFonts(page) {
  const { root } = await page('DOM.getDocument')
  const { nodeIds } = await page('DOM.querySelectorAll', { nodeId: root.nodeId, selector: FONT_SELECTOR })
  for (const nodeId of nodeIds) {
    const { fonts } = await page('CSS.getPlatformFontsForNode', { nodeId })
    const fallback = fonts.find(face => face.glyphCount && !face.isCustomFont)
    if (fallback) throw Error(`offline font missing glyphs: system fallback ${fallback.familyName}`)
  }
}

const DOM_ACTIVE_EXPR = `Boolean(document.querySelector('#page:not([hidden]) > .mv-dom-page:not([hidden])'))`
const REPAINT_DOM_EXPR = `(() => {
  const el = document.querySelector('#page:not([hidden]) > .mv-dom-page:not([hidden])')
  if (!el) return false
  el.style.display = 'none'
  void el.offsetWidth
  el.style.display = ''
  return true
})()`

// Chrome 158 GraphiteDawnMetal (Apple Silicon) can intermittently corrupt a single
// 16x16 (8x4 sub-block) glyph-atlas tile on the first capture of a newly invalidated
// live DOM PictureLayer. Force a clean DOM layer repaint and require two consecutive
// byte-identical captures before returning the frame.
export async function captureStableScreenshot(command, evaluate, params, timeoutMs, { settleMs = 16 } = {}) {
  const domActive = await evaluate(DOM_ACTIVE_EXPR).catch(() => false)
  let prev = await command('Page.captureScreenshot', params, timeoutMs)
  if (!domActive) return prev
  for (let attempt = 0; attempt < 3; attempt++) {
    await evaluate(REPAINT_DOM_EXPR)
    if (attempt > 0 && settleMs > 0) await new Promise(done => setTimeout(done, settleMs))
    const next = await command('Page.captureScreenshot', params, timeoutMs)
    if (next.data === prev.data) return next
    prev = next
  }
  throw Error('DOM screenshot did not converge after transient GPU raster mismatch')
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
      const sessionListeners = []
      try {
        const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
        const on = (method, handler) => {
          const wrapped = (params, sid) => { if (sid === sessionId) handler(params) }
          const off = send.on(method, wrapped)
          sessionListeners.push(off)
          return off
        }
        const command = (method, params, timeoutMs) => send(method, params, sessionId, timeoutMs)
        const evaluate = async (expression, timeoutMs) => {
          const reply = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeoutMs)
          if (reply.exceptionDetails) throw Error(reply.result.description || reply.exceptionDetails.text)
          return reply.result.value
        }
        const hasFonts = Object.keys(options.bundle?.resources?.fonts ?? {}).length > 0
        if (hasFonts) {
          await command('DOM.enable')
          await command('CSS.enable')
        }
        let hasDomPages = false
        // Preview and delivery share this capture boundary.
        const page = (method, params, timeoutMs) => {
          if (method !== 'Page.captureScreenshot') return command(method, params, timeoutMs)
          const shoot = () => hasDomPages
            ? captureStableScreenshot(command, evaluate, params, timeoutMs)
            : command(method, params, timeoutMs)
          return hasFonts ? verifyFonts(command).then(shoot) : shoot()
        }
        const { width, height } = plan
        await page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
        const { frameTree } = await page('Page.getFrameTree')
        const wasm = Object.values(options.bundle?.assets ?? {}).some(a=>['glb','model/gltf-binary'].includes(a.kind))
          ? " 'wasm-unsafe-eval'" : ''
        const sceneBlob = Object.values(options.bundle?.assets ?? {}).some(a=>a.kind==='scene-module')
          ? ' blob:' : ''
        const images = options.bundle ? '; img-src data:' : ''
        const html = `<!doctype html><html lang="zh"><meta charset="utf-8">
          <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'${wasm}${sceneBlob}${images}">
          <body><main></main><script type="module">${code.replace(/<\/script/gi, '<\\/script')}</script></body></html>`
        await page('Page.setDocumentContent', { frameId: frameTree.frame.id, html })
        await evaluate(`document.readyState === 'complete' || new Promise(done => addEventListener('load', () => done(true), {once:true}))`)
        const { mountOptions, deferredStore } = prepareOnDemandOptions(options)
        if (deferredStore) {
          await command('Runtime.enable')
          await command('Runtime.addBinding', { name: '__magicAssetRequest' })
          on('Runtime.bindingCalled', ({ name, payload }) => {
            if (name !== '__magicAssetRequest') return
            Promise.resolve().then(async () => {
              let id, uri
              try {
                ({ id, uri } = JSON.parse(payload))
                const entry = deferredStore.get(uri)
                if (!entry) throw Error('unknown deferred asset ' + uri)
                let base64
                if (typeof entry.file === 'string') {
                  const bytes = readFileSync(entry.file)
                  if (entry.sha256 && createHash('sha256').update(bytes).digest('hex') !== entry.sha256) {
                    throw Error('deferred asset digest mismatch ' + uri)
                  }
                  base64 = bytes.toString('base64')
                } else if (typeof entry.base64 === 'string') {
                  base64 = entry.base64
                } else {
                  throw Error('deferred asset missing payload ' + uri)
                }
                await command('Runtime.evaluate', {
                  expression: `window.__magicResolveAsset(${JSON.stringify(id)},${JSON.stringify(base64)})`,
                  awaitPromise: false,
                }, 30000)
              } catch (err) {
                if (id !== undefined) {
                  await command('Runtime.evaluate', {
                    expression: `window.__magicRejectAsset(${JSON.stringify(id)},${JSON.stringify(err?.message ?? 'asset fetch failed')})`,
                    awaitPromise: false,
                  }, 10000).catch(() => {})
                }
              }
            })
          })
        }
        const initial = await mountPage(evaluate, plan, mountOptions)
        hasDomPages = await evaluate("Boolean(document.querySelector('#page > .mv-dom-page'))").catch(() => false)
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
        const result = await visit({ page, evaluate, capture, evidence, initial, on })
        const final = hardwareEvidence(host, initial.gpu, await system(send))
        if (final.system.pid !== evidence.system.pid || final.system.devices[0].deviceString !== evidence.system.devices[0].deviceString) {
          throw Error('GPU process or adapter changed')
        }
        await evaluate('bridge.dispose()')
        completed = true
        return result
      } finally {
        for (const off of sessionListeners) off()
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
