import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { withBrowser } from '../../../web/host/cdp.mjs'
import { browserRecipe } from '../../../distribution/runtime/recipe.mjs'

// This delivery profile permits deterministic page primitives only.
const forbidden = /^(?:.*:)?(?:video|audio|iframe|frame|object|embed)$/i

function installGuard(forbidden) {
  // Capture intrinsics before loading page code. Even RegExp.test dispatches to a mutable exec.
  const { apply } = Reflect
  const { defineProperty, getOwnPropertyDescriptor: descriptor, getOwnPropertyNames: names } = Object
  const { Error, String, HTMLMediaElement: Media } = window
  const tag = Object.prototype.toString
  const exec = RegExp.prototype.exec
  const blocked = name => apply(exec, forbidden, [name])
  const mediaTag = /^\[object (?:HTML(?:Video|Audio|Media)Element|VideoFrame|MediaStream)\]$/
  const lock = (target, name, value) =>
    defineProperty(target, name, { value, configurable: false, writable: false })
  const accessor = (target, name, get, set) =>
    defineProperty(target, name, { get, set, configurable: false })
  const getter = (target, name) => {
    const read = descriptor(target, name).get
    return node => apply(read, node, [])
  }
  const nodeType = getter(Node.prototype, 'nodeType')
  const parent = getter(Node.prototype, 'parentNode')
  const first = getter(Node.prototype, 'firstChild')
  const next = getter(Node.prototype, 'nextSibling')
  const localName = getter(Element.prototype, 'localName')
  const namespace = getter(Element.prototype, 'namespaceURI')
  const shadow = getter(Element.prototype, 'shadowRoot')
  const content = getter(HTMLTemplateElement.prototype, 'content')
  const mediaReady = descriptor(Media.prototype, 'readyState')?.get
  const frameSrcdoc = descriptor(HTMLIFrameElement.prototype, 'srcdoc')?.get
  const vfCodedWidth = typeof VideoFrame === 'function' ? descriptor(VideoFrame.prototype, 'codedWidth')?.get : null
  const msActive = typeof MediaStream === 'function' ? descriptor(MediaStream.prototype, 'active')?.get : null
  const nodeName = getter(Node.prototype, 'nodeName')
  const closed = new WeakMap()
  const rootFor = closed.get.bind(closed)
  const remember = closed.set.bind(closed)

  let violation = false
  function reject() {
    violation = true
    throw Error('page media prohibited')
  }
  lock(window, '__deliveryMediaClean', () => !violation)
  for (const name of ['AudioContext', 'webkitAudioContext', 'OfflineAudioContext', 'webkitOfflineAudioContext',
    'Audio', 'VideoFrame', 'MediaStream', 'open']) lock(window, name, reject)
  for (const name of ['Worker', 'SharedWorker', 'VideoDecoder', 'AudioDecoder', 'MediaSource', 'ManagedMediaSource',
    'MediaRecorder', 'MediaElementAudioSourceNode', 'MediaStreamAudioSourceNode', 'BroadcastChannel'])
    if (name in window) lock(window, name, reject)
  accessor(window, 'frames', reject, reject)
  accessor(window, 'customElements', reject, reject)
  for (const name of ['define', 'upgrade']) lock(CustomElementRegistry.prototype, name, reject)
  lock(HTMLElement.prototype, 'attachInternals', reject)
  lock(HTMLCanvasElement.prototype, 'captureStream', reject)

  function inspect(node) {
    if (!node || typeof node !== 'object') return
    if (nodeType(node) === 1) {
      const name = localName(node)
      if (blocked(name)) reject()
      if (name === 'template' && namespace(node) === 'http://www.w3.org/1999/xhtml') inspect(content(node))
      inspect(rootFor(node) || shadow(node))
    }
    for (let child = first(node); child; child = next(child)) inspect(child)
  }
  const added = getter(MutationRecord.prototype, 'addedNodes')
  const size = getter(NodeList.prototype, 'length')
  const item = NodeList.prototype.item
  const observer = new MutationObserver(records => {
    for (let i = 0; i < records.length; i++) {
      const nodes = added(records[i])
      for (let j = 0; j < size(nodes); j++) inspect(apply(item, nodes, [j]))
    }
  })
  const observe = observer.observe.bind(observer)
  const options = { subtree: true, childList: true }
  observe(document, options)
  const attach = Element.prototype.attachShadow
  lock(Element.prototype, 'attachShadow', function (...args) {
    const root = apply(attach, this, args)
    remember(this, root)
    observe(root, options)
    return root
  })

  function wrap(target, name, handler) {
    const original = target[name]
    if (typeof original === 'function') lock(target, name, function (...args) {
      return handler(original, this, args)
    })
  }
  for (const [name, index] of [['createElement', 0], ['createElementNS', 1]]) {
    wrap(Document.prototype, name, (create, self, args) => {
      args[index] = String(args[index])
      if (blocked(args[index])) reject()
      return apply(create, self, args)
    })
  }

  // Check start tags before the native parser can expose a live frame, then check the actual DOM.
  const startTag = /<([^\s/<>]+)(?=[\s/>])/g
  const templateTag = /<template(?=[\s/>])/i
  const shadowAttribute = /[\s/]shadowroot(?:mode)?(?=[\s=/>])/i
  function markup(value) {
    const html = String(value)
    if (apply(exec, templateTag, [html]) && apply(exec, shadowAttribute, [html])) reject()
    startTag.lastIndex = 0
    let match
    while ((match = apply(exec, startTag, [html]))) if (blocked(match[1])) reject()
    return html
  }
  for (const target of [Element.prototype, ShadowRoot.prototype]) {
    for (const name of target === Element.prototype ? ['innerHTML', 'outerHTML'] : ['innerHTML']) {
      const { get, set } = descriptor(target, name)
      accessor(target, name, get, function (value) {
        const container = name === 'outerHTML' ? parent(this) : this
        apply(set, this, [value === null ? '' : markup(value)])
        inspect(container)
      })
    }
    for (const name of ['insertAdjacentHTML', 'setHTMLUnsafe', 'setHTML']) {
      wrap(target, name, (write, self, args) => {
        const adjacent = name === 'insertAdjacentHTML'
        const index = adjacent ? 1 : 0
        args[index] = markup(args[index])
        const result = apply(write, self, args)
        inspect((adjacent && parent(self)) || self)
        return result
      })
    }
  }
  for (const name of ['write', 'writeln']) {
    wrap(Document.prototype, name, (write, self, args) => {
      let html = ''
      for (let i = 0; i < args.length; i++) html += String(args[i])
      apply(write, self, [markup(html)])
      inspect(self)
    })
  }
  function checkedResult(original, self, args) {
    const result = apply(original, self, args)
    inspect(result)
    return result
  }
  for (const target of [Document, Document.prototype]) {
    for (const name of ['parseHTMLUnsafe', 'parseHTML']) wrap(target, name, (parse, self, args) => {
      // Declarative closed shadow roots are not visible through Element.shadowRoot.
      args[0] = markup(args[0])
      return checkedResult(parse, self, args)
    })
  }
  wrap(DOMParser.prototype, 'parseFromString', checkedResult)
  wrap(DOMImplementation.prototype, 'createDocument', checkedResult)
  wrap(DOMImplementation.prototype, 'createHTMLDocument', checkedResult)
  wrap(Range.prototype, 'createContextualFragment', checkedResult)
  wrap(Node.prototype, 'cloneNode', checkedResult)
  function insert(original, self, args) {
    for (let i = 0; i < args.length; i++) inspect(args[i])
    return apply(original, self, args)
  }
  for (const name of ['importNode', 'adoptNode']) wrap(Document.prototype, name, (move, self, args) => {
    inspect(args[0])
    return checkedResult(move, self, args)
  })
  for (const name of ['insertNode', 'surroundContents']) wrap(Range.prototype, name, insert)
  wrap(Element.prototype, 'insertAdjacentElement', (original, self, args) => {
    inspect(args[1])
    return apply(original, self, args)
  })
  for (const name of ['appendChild', 'insertBefore', 'replaceChild']) wrap(Node.prototype, name, insert)
  for (const target of [Document.prototype, DocumentFragment.prototype, Element.prototype])
    for (const name of ['append', 'prepend', 'replaceChildren']) wrap(target, name, insert)
  for (const target of [Element.prototype, CharacterData.prototype, DocumentType.prototype])
    for (const name of ['after', 'before', 'replaceWith']) wrap(target, name, insert)

  // Native WebIDL getters check the receiver across realms, ignoring own properties.
  function hasBrand(read, value) {
    if (!read) return false
    try { apply(read, value, []); return true } catch { return false }
  }
  function isMedia(value) {
    if (value === null || typeof value !== 'object') return false
    if (hasBrand(mediaReady, value) || hasBrand(vfCodedWidth, value) ||
        hasBrand(msActive, value) || hasBrand(frameSrcdoc, value)) return true
    try { if (blocked(localName(value))) return true } catch {}
    try { if (blocked(nodeName(value))) return true } catch {}
    return value instanceof Media || apply(exec, mediaTag, [apply(tag, value, [])])
  }
  for (const target of [Media.prototype, HTMLVideoElement.prototype, HTMLAudioElement.prototype,
    HTMLIFrameElement.prototype, HTMLFrameElement.prototype, HTMLObjectElement.prototype, HTMLEmbedElement.prototype]) {
    for (const name of names(target)) {
      if (name === 'constructor') continue
      const d = descriptor(target, name)
      if (typeof d.value === 'function') lock(target, name, reject)
      else if (d.get || d.set) accessor(target, name, reject, reject)
    }
  }
  function guardReceiver(original, self, args) {
    if (isMedia(self)) reject()
    return apply(original, self, args)
  }
  wrap(EventTarget.prototype, 'addEventListener', guardReceiver)
  for (const name of ['setAttribute', 'setAttributeNS', 'setAttributeNode', 'setAttributeNodeNS'])
    wrap(Element.prototype, name, guardReceiver)
  for (const name of names(HTMLElement.prototype)) {
    const { get, set } = descriptor(HTMLElement.prototype, name)
    if (name.startsWith('on') && get && set) accessor(HTMLElement.prototype, name,
      function () { return guardReceiver(get, this, []) },
      function (value) { guardReceiver(set, this, [value]) })
  }

  function guardSource(original, self, args) {
    for (let i = 0; i < args.length; i++) if (isMedia(args[i])) reject()
    return apply(original, self, args)
  }
  for (const context of [WebGLRenderingContext, WebGL2RenderingContext])
    for (const name of ['texImage2D', 'texSubImage2D']) wrap(context.prototype, name, guardSource)
  for (const name of ['texImage3D', 'texSubImage3D']) wrap(WebGL2RenderingContext.prototype, name, guardSource)
  for (const context of [CanvasRenderingContext2D, OffscreenCanvasRenderingContext2D])
    for (const name of ['drawImage', 'createPattern']) wrap(context.prototype, name, guardSource)
  wrap(window, 'createImageBitmap', guardSource)
}

export const guard = `(${installGuard})(${forbidden});\n`

async function verifyTree(page, root) {
  const pending = [root]
  while (pending.length) {
    let node = pending.pop()
    if (forbidden.test(node.localName || node.nodeName)) throw Error('page media node prohibited')
    // Even with pierce, Chrome can return only a child count for template fragments.
    if (node.childNodeCount && node.children?.length !== node.childNodeCount) {
      const { backendNodeId } = node
      node = (await page('DOM.describeNode', { backendNodeId, depth: -1, pierce: true })).node
      if (node.childNodeCount !== node.children?.length) throw Error('incomplete page tree')
    }
    for (const child of node.children ?? []) pending.push(child)
    for (const shadow of node.shadowRoots ?? []) pending.push(shadow)
    if (node.contentDocument) pending.push(node.contentDocument)
    if (node.templateContent) pending.push(node.templateContent)
  }
}

const FONT_SELECTOR = 'main div, main span, main p, main h1, main h2, main h3, main h4, main li, main th, main td, main strong, main small, main label, main text, main tspan'

async function fonts(page, root) {
  const { nodeIds } = await page('DOM.querySelectorAll', { nodeId: root.nodeId, selector: FONT_SELECTOR })
  const used = new Set()
  for (const nodeId of nodeIds) {
    const result = await page('CSS.getPlatformFontsForNode', { nodeId })
    for (const face of result.fonts) used.add(`${face.postScriptName || face.familyName}:${face.glyphCount}`)
  }
  return [...used].sort()
}

async function verifyPage(page, evaluate) {
  if (!await evaluate('this.__deliveryMediaClean()')) throw Error('page media prohibited')
  const { frameTree } = await page('Page.getFrameTree')
  if (frameTree.childFrames?.length) throw Error('page child frame prohibited')
  const { root } = await page('DOM.getDocument', { depth: -1, pierce: true })
  await verifyTree(page, root)
  return root
}

function screenshot(data, plan) {
  const png = Buffer.from(data, 'base64')
  if (png.length < 33 || png.length > 32_000_000 || png.readBigUInt64BE(0) !== 0x89504e470d0a1a0an ||
      png.readUInt32BE(8) !== 13 || png.readUInt32BE(12) !== 0x49484452 ||
      png.readUInt32BE(16) !== plan.width || png.readUInt32BE(20) !== plan.height) throw Error('invalid frame PNG')
  return png
}

function* allFrames(count) {
  for (let n = 0; n < count; n++) yield n
}

async function render({ page, evaluate, initial, evidence }, plan, lock, indices, write) {
  const { host, gl, system } = evidence
  if (initial.dpr !== 1 || initial.identity.revision !== lock.three.split('.')[1] ||
      (initial.profile && initial.profile.scale !== 1)) throw Error('final path mismatch')
  await page('DOM.enable')
  await page('CSS.enable')
  const frames = []
  for (const n of indices) {
    // The shared capture helper confirms immediately. Check the presented tree before either step.
    const { state, sync } = await evaluate(`bridge.seek(${n})`)
    await verifyPage(page, evaluate)
    const { data } = await page('Page.captureScreenshot', {
      format: 'png', fromSurface: true, optimizeForSpeed: true, captureBeyondViewport: false
    })
    await evaluate(`bridge.confirm(${JSON.stringify(sync)})`)
    const verified = await evaluate(`(() => {
      const gl = document.querySelector("canvas").getContext("webgl2")
      return devicePixelRatio === 1 &&
        innerWidth === ${plan.width} && innerHeight === ${plan.height} &&
        gl.drawingBufferWidth === innerWidth && gl.drawingBufferHeight === innerHeight
    })()`)
    if (sync.n !== n || state.n !== n || !verified) throw Error('unverified page or frame')
    const root = await verifyPage(page, evaluate)
    const png = screenshot(data, plan)
    const sha256 = createHash('sha256').update(png).digest('hex')
    frames.push({ n: sync.n, pts: sync.n * plan.fps.q, sha256, fonts: await fonts(page, root) })
    await write?.(png, n)
  }
  return { frames, gpu: { schema: evidence.schema, hardware: evidence.hardware, renderer: gl.renderer,
    vendor: gl.vendor, version: gl.version, trial: gl.trial, device: system.devices[0].deviceString,
    backend: host.backend, os: host.os, node: host.node, browser: host.version, three: initial.identity },
    pageAudioMuted: host.flags.includes('--mute-audio'), color: 'sRGB', dpr: initial.dpr }
}

async function encodeVideo({ ffmpeg, videoOut, audioPath, plan, master }, capture) {
  const { p, q } = plan.fps
  const fps = `${p}/${q}`
  const endSamples = (BigInt(plan.frames) * BigInt(q) * BigInt(master.sampleRate) + BigInt(p) - 1n) / BigInt(p)
  // Input EOF caps the video at plan.frames. -frames:v can cut the AAC stream short.
  const proc = spawn(ffmpeg, ['-y', '-loglevel', 'error',
    '-f', 'image2pipe', '-vcodec', 'png', '-framerate', fps, '-i', 'pipe:0', '-i', audioPath,
    '-map', '0:v:0', '-map', '1:a:0', '-vf', 'setsar=1',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', fps,
    '-af', `apad,atrim=end_sample=${endSamples}`, '-c:a', 'aac', '-b:a', '192k',
    '-ar', String(master.sampleRate), '-ac', String(master.channels), '-movflags', '+faststart', videoOut
  ], { stdio: ['pipe', 'ignore', 'pipe'] })
  let stderr = '', failure
  const stop = new AbortController()
  function failed(error) {
    failure ??= error
    stop.abort(error)
  }
  proc.on('error', failed)
  proc.stdin.on('error', failed)
  proc.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-4000) })
  const closed = new Promise(resolve => proc.once('close', (code, signal) => {
    stop.abort(Error(`ffmpeg exited ${code ?? signal}`))
    resolve(code)
  }))
  try {
    const result = await capture(async png => {
      stop.signal.throwIfAborted()
      if (!proc.stdin.write(png)) await once(proc.stdin, 'drain', { signal: stop.signal })
    })
    stop.signal.throwIfAborted()
    proc.stdin.end()
    const code = await closed
    if (failure || code !== 0) throw failure ?? stop.signal.reason
    return result
  } catch (error) {
    proc.kill('SIGKILL')
    await closed
    if (stop.signal.aborted && (error === stop.signal.reason || error.cause === stop.signal.reason ||
        error === failure)) throw Error(`ffmpeg: ${error.cause ?? error} ${stderr.trim()}`)
    throw error
  }
}

if (import.meta.main) {
  const request = JSON.parse(readFileSync(0, 'utf8'))
  const { code, plan, out, lock, bundle, frames, videoOut } = request
  const recipe = browserRecipe()
  recipe.flags.push('--mute-audio', '--force-color-profile=srgb')
  if (lock.browser !== recipe.version) throw Error('browser lock mismatch')
  let indices = allFrames(plan.frames)
  if (!videoOut && frames !== undefined) {
    if (!Array.isArray(frames) || frames.some(n => !Number.isSafeInteger(n) || n < 0 || n >= plan.frames))
      throw Error('invalid frame indices')
    indices = [...new Set(frames)].sort((a, b) => a - b)
  }
  try {
    const result = await withBrowser(open => open(guard + code, plan, { mode: 'final', opening: true, bundle },
      ctx => {
        const capture = write => render(ctx, plan, lock, indices, write)
        if (videoOut) return encodeVideo(request, capture)
        if (frames !== undefined) return capture()
        return capture((png, n) => writeFileSync(join(out, n + '.png'), png, { flag: 'wx' }))
      }), recipe)
    console.log(JSON.stringify(result))
  } catch (error) {
    if (videoOut) rmSync(videoOut, { force: true })
    throw error
  }
}
