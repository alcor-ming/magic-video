/**
 * Node-side controller for dev preview DOM click-to-tweak persistence into layoutOverrides.json
 * and interactive CDP / loopback tweak sessions.
 * Respects DRAFT isolation: only ever writes inside the isolated magic-draft-* or magic-synthetic-*
 * variant directory, never mutating WorkStore or generation directories.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, parse, relative } from 'node:path'
import { web } from '../../distribution/runtime/recipe.mjs'
import { withBrowser } from '../host/cdp.mjs'
import { bundle as bundleHost, physical, validateRoot } from './bundle.mjs'
import { buildTweakOverlayScript } from './tweak-overlay.mjs'

const REPO_ROOT = dirname(web)

const DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const PAGE_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/
const NODE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/
const RESERVED = new Set([
  '__proto__', 'constructor', 'prototype', 'toString', 'toLocaleString', 'valueOf',
  'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable',
])
const FIELD_LIMITS = {
  x: [-960, 960],
  y: [-540, 540],
  fontSize: [12, 240],
  spacing: [0, 160],
}

export function validateLayoutOverrides(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.schema !== 'LayoutOverrides/v1') {
    throw Error('invalid-layout-overrides: expected LayoutOverrides/v1')
  }
  const keys = Object.keys(raw)
  if (keys.length !== 2 || !raw.pages || typeof raw.pages !== 'object' || Array.isArray(raw.pages)) {
    throw Error('invalid-layout-overrides: invalid pages map')
  }
  const pages = {}
  for (const pageId of Object.keys(raw.pages).sort()) {
    if (!PAGE_ID.test(pageId) || RESERVED.has(pageId)) throw Error(`invalid-layout-overrides: page ${pageId}`)
    const nodes = raw.pages[pageId]
    if (!nodes || typeof nodes !== 'object' || Array.isArray(nodes)) {
      throw Error(`invalid-layout-overrides: page ${pageId}`)
    }
    const cleanNodes = {}
    for (const nodeId of Object.keys(nodes).sort()) {
      if (!NODE_ID.test(nodeId) || RESERVED.has(nodeId)) throw Error(`invalid-layout-overrides: node ${nodeId}`)
      const entry = nodes[nodeId]
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw Error(`invalid-layout-overrides: node ${nodeId}`)
      }
      const entryKeys = Object.keys(entry)
      if (!entryKeys.length) continue
      const cleanEntry = {}
      for (const field of entryKeys.sort()) {
        const bounds = FIELD_LIMITS[field]
        const val = entry[field]
        if (!bounds || typeof val !== 'number' || !Number.isFinite(val) || val < bounds[0] || val > bounds[1]) {
          throw Error(`invalid-layout-overrides: ${pageId}.${nodeId}.${field}`)
        }
        const rounded = Math.round(val * 10000) / 10000
        cleanEntry[field] = rounded
      }
      cleanNodes[nodeId] = cleanEntry
    }
    if (Object.keys(cleanNodes).length) pages[pageId] = cleanNodes
  }
  return { schema: 'LayoutOverrides/v1', pages }
}

export function draftOverridesPath({ devRoot, directory, work, variant, generation }) {
  if (devRoot) validateRoot(devRoot)
  const base = realpathSync.native(tmpdir())
  const within = relative(base, directory)
  const pattern = generation ? /^magic-draft-[a-zA-Z0-9_-]+$/ : /^magic-synthetic-[a-zA-Z0-9_-]+$/
  if (directory.split(/[\\/]/).includes('..') || !within || within.startsWith('..') || parse(within).root ||
      !pattern.test(parse(directory).base) ||
      ![work, variant].every(id => typeof id === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(id) && !DEVICE.test(id))) {
    throw Error('dev isolation')
  }
  const folder = join(directory, work, variant)
  physical(parse(directory).root, folder)
  return join(folder, 'layoutOverrides.json')
}

export function readDraftOverrides(options) {
  const file = draftOverridesPath(options)
  if (!existsSync(file)) return { schema: 'LayoutOverrides/v1', pages: {} }
  physical(dirname(file), file)
  const info = lstatSync(file)
  if (!info.isFile() || info.nlink !== 1) throw Error('unsafe draft input')
  return validateLayoutOverrides(JSON.parse(readFileSync(file, 'utf8')))
}

export function writeDraftOverrides(options, payload) {
  const file = draftOverridesPath(options)
  const clean = validateLayoutOverrides(payload)
  if (existsSync(file)) {
    physical(dirname(file), file)
    const info = lstatSync(file)
    if (!info.isFile() || info.nlink !== 1) throw Error('unsafe draft input')
  }
  const temp = join(dirname(file), `.layoutOverrides.${process.pid}.${Date.now()}.tmp`)
  writeFileSync(temp, JSON.stringify(clean, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' })
  renameSync(temp, file)
  return { path: file, overrides: clean }
}

export async function withInteractiveTweak({ code, plan, bundle, options, frame = 0, initialSelect = null }, run) {
  const initialOverrides = readDraftOverrides(options)
  return withBrowser(async open => open(code, plan, { opening: false, bundle }, async ctx => {
    const { page, evaluate, capture, on } = ctx
    let persistCount = 0
    let persistError = null
    const persistWaiters = []
    on('Runtime.bindingCalled', ({ name, payload }) => {
      if (name !== '__mvPersistLayoutOverrides') return
      try {
        const written = writeDraftOverrides(options, JSON.parse(payload))
        persistCount++
        while (persistWaiters.length) persistWaiters.shift().resolve(written)
      } catch (error) {
        persistError = error
        while (persistWaiters.length) persistWaiters.shift().reject(error)
      }
    })
    await page('Runtime.enable')
    await page('Runtime.addBinding', { name: '__mvPersistLayoutOverrides' })
    const initial = await capture(frame)
    await evaluate("(() => { const badge = document.createElement('strong'); badge.id='draft';" +
      "badge.style.cssText='position:fixed;top:0;left:0;padding:.5vw 1vw;background:#ae0053;" +
      "color:white;font:bold 3vw monospace;z-index:2147483647';badge.textContent='DRAFT'; document.body.append(badge) })()")
    const pageId = initial.state.primarySurface?.instanceId ?? null
    await evaluate(buildTweakOverlayScript({ initialOverrides, pageId, initialSelect, saveMode: 'binding' }))

    function waitForPersist(afterCount = persistCount, timeoutMs = 5000) {
      if (persistError) return Promise.reject(persistError)
      if (persistCount > afterCount) return Promise.resolve({ path: draftOverridesPath(options), overrides: readDraftOverrides(options) })
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('binding persist timeout')), timeoutMs)
        persistWaiters.push({
          resolve: value => { clearTimeout(timer); resolve(value) },
          reject: error => { clearTimeout(timer); reject(error) },
        })
      })
    }

    async function clickNode(nodeId) {
      const center = await evaluate(`(() => {
        const root = document.querySelector('#page > .mv-dom-page:not([hidden])');
        const el = root?.querySelector('[data-node-id="' + CSS.escape(${JSON.stringify(nodeId)}) + '"]');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`)
      if (!center) throw Error(`clickable node not found: ${nodeId}`)
      await page('Input.dispatchMouseEvent', { type: 'mouseMoved', x: center.x, y: center.y })
      await page('Input.dispatchMouseEvent', { type: 'mousePressed', x: center.x, y: center.y, button: 'left', clickCount: 1 })
      await page('Input.dispatchMouseEvent', { type: 'mouseReleased', x: center.x, y: center.y, button: 'left', clickCount: 1 })
      return evaluate('window.__mvDevTweak.state()')
    }

    async function tweakAndPersist(patch) {
      const before = persistCount
      await evaluate(`window.__mvDevTweak.set(${JSON.stringify(patch)}, true)`)
      return waitForPersist(before)
    }

    async function flushSaved() {
      const before = persistCount
      await evaluate('window.__mvDevTweak.save()')
      return waitForPersist(before)
    }

    async function screenshot() {
      const { data } = await page('Page.captureScreenshot', {
        format: 'png', fromSurface: true, optimizeForSpeed: true, captureBeyondViewport: false,
      })
      return Buffer.from(data, 'base64')
    }

    return run({
      initial,
      page,
      evaluate,
      capture,
      clickNode,
      tweakAndPersist,
      flushSaved,
      waitForPersist,
      persistCount: () => persistCount,
      screenshot,
      readOverrides: () => readDraftOverrides(options),
      writeOverrides: payload => writeDraftOverrides(options, payload),
    })
  }))
}

export function startDevTweakServer({ options, code, plan, bundle, frame = 0, port = 0 }) {
  function renderHtml() {
    const initialOverrides = readDraftOverrides(options)
    const { layoutOverrides: _stale, ...basePlan } = plan
    const livePlan = Object.keys(initialOverrides.pages).length
      ? { ...basePlan, layoutOverrides: initialOverrides }
      : basePlan
    const overlayScript = buildTweakOverlayScript({ initialOverrides, saveMode: 'http' })
    const wasm = Object.values(bundle?.assets ?? {}).some(a => ['glb', 'model/gltf-binary'].includes(a.kind))
      ? " 'wasm-unsafe-eval'" : ''
    const safeJson = value => JSON.stringify(value).replace(/<\/script/gi, '<\\/script')
    return `<!doctype html><html lang="zh"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline' blob:${wasm}; img-src data:; font-src data:">
<body><main></main><script type="module">${code.replace(/<\/script/gi, '<\\/script')}</script>
<script type="module">
const plan = ${safeJson(livePlan)};
const bundle = ${safeJson(bundle ?? null)};
await window.mount(plan, { opening: false, bundle });
await window.bridge.seek(${Number.isSafeInteger(frame) && frame >= 0 ? frame : 0});
const badge = document.createElement('strong');
badge.id = 'draft';
badge.style.cssText = 'position:fixed;top:0;left:0;padding:.5vw 1vw;background:#ae0053;color:white;font:bold 3vw monospace;z-index:2147483647';
badge.textContent = 'DRAFT';
document.body.append(badge);
${overlayScript}
</script></body></html>`
  }

  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    if (pathname === '/api/overrides' && req.method === 'GET') {
      const data = readDraftOverrides(options)
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(data))
      return
    }
    if (pathname === '/api/overrides' && req.method === 'POST') {
      const chunks = []
      req.on('data', chunk => chunks.push(chunk))
      req.on('end', () => {
        try {
          const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          const written = writeDraftOverrides(options, payload)
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, overrides: written.overrides }))
        } catch (err) {
          res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: false, error: err.message }))
        }
      })
      return
    }
    if (pathname === '/' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(renderHtml())
      return
    }
    res.writeHead(404)
    res.end('Not Found')
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address()
      resolve({
        url: `http://127.0.0.1:${addr.port}/`,
        port: addr.port,
        close: () => new Promise(done => server.close(() => done())),
      })
    })
  })
}

function readCheckedText(file) {
  physical(parse(file).root, file)
  const info = lstatSync(file)
  if (!info.isFile() || info.nlink !== 1 || realpathSync.native(file) !== file) throw Error('unsafe draft input')
  return readFileSync(file, 'utf8')
}

export async function startTweakServer(options, { frame = 0, port = 0 } = {}) {
  const overridesFile = draftOverridesPath(options)
  const folder = dirname(overridesFile)
  const fixed = Boolean(options.generation)
  let request
  if (fixed) {
    request = { ...options, draft_folder: folder }
  } else {
    const descriptor = JSON.parse(readCheckedText(join(folder, 'synthetic.json')))
    if (descriptor.schema !== 'SyntheticWork/v1' || !descriptor.audioId) throw Error('expected synthetic work')
    request = {
      show: readCheckedText(join(folder, 'show.yaml')),
      alignment: readCheckedText(join(folder, 'alignment.yaml')),
      audioId: descriptor.audioId,
      layoutOverrides: existsSync(overridesFile) ? readCheckedText(overridesFile) : null,
    }
  }
  let compiled
  try {
    compiled = JSON.parse(execFileSync(options.python, ['-B', '-m', 'core.ports.creation.draft'], {
      cwd: REPO_ROOT,
      input: JSON.stringify(request),
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 30000,
      maxBuffer: 96 << 20,
    }))
  } catch (error) {
    throw Error(error.stderr?.trim() || error.message)
  }
  const plan = fixed ? compiled.plan : compiled
  const draftBundle = fixed ? (compiled.bundle ?? null) : null
  const code = fixed && !options.devRoot ? compiled.code : (await bundleHost()).code
  const server = await startDevTweakServer({ options, code, plan, bundle: draftBundle, frame, port })
  return { ...server, frame, layoutOverrides: readDraftOverrides(options) }
}
