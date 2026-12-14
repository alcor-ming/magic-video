import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { resources } from '../../packs/public/examples/lantern-contract/resources.mjs'
import { createContext } from '../stage3d-core/contract/context.mjs'
import { evaluateFrame, checkComposition } from '../stage3d-core/evaluate/frame.mjs'
import { createLayeredStage } from '../stage3d-core/world/layered-stage.mjs'
import { inspectContext } from './gpu.mjs'
import { cardPage, layers, stampWorld } from './layers.mjs'
import { installSync } from './sync.mjs'

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze)
    Object.freeze(value)
  }
  return value
}

function fence(gl) {
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
  gl.flush()
  const until = performance.now() + 4000
  return new Promise((resolve, reject) => {
    function poll() {
      const status = gl.clientWaitSync(sync, 0, 0)
      if (status === gl.TIMEOUT_EXPIRED && performance.now() < until) return setTimeout(poll, 1)
      gl.deleteSync(sync)
      if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) resolve()
      else reject(Error('GPU fence failed or timed out'))
    }
    poll()
  })
}

const sections = { font: 'fonts', text: 'texts', portrait: 'speakers', actor: 'actors', prop: 'props', stage: 'stages', page: 'pages' }

function handle(id, section) {
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(id) || id === 'prototype' || Object.hasOwn(Object.prototype, id)) {
    throw Error(`invalid handle $.${section}.${id}`)
  }
}

// Adapt the trusted flat example once. User keys never enter a shared namespace.
function bindingsFor(spec = {}) {
  const bindings = Object.fromEntries(Object.values(sections).map(key => [key, Object.create(null)]))
  for (const [id, item] of Object.entries(resources)) {
    const section = typeof item === 'function' ? 'stages' : item.evaluate ? 'pages' :
      item === 'actor' ? 'actors' : item === 'prop' ? 'props' : typeof item === 'string' ? 'texts' : 'speakers'
    bindings[section][id] = item
  }
  for (const [section, entries] of Object.entries(spec)) {
    if (['schema', 'brand', 'allowedOcclusions'].includes(section)) continue
    if (!Object.hasOwn(bindings, section) || !entries || typeof entries !== 'object' || Array.isArray(entries)) {
      throw Error(`invalid $.${section}`)
    }
    for (const [id, item] of Object.entries(entries)) {
      handle(id, section)
      if (section === 'texts' ? typeof item !== 'string' : !item || typeof item !== 'object' || Array.isArray(item)) {
        throw Error(`invalid $.${section}.${id}`)
      }
      if (section === 'speakers') {
        const { displayName, name, background, accent } = item
        bindings.speakers[id] = { displayName: displayName ?? name ?? bindings.speakers[id]?.name, background, accent }
      } else bindings[section][id] = item
    }
  }
  if (spec.brand) {
    const { text, textRef, dots } = spec.brand
    const title = textRef ? bindings.texts[textRef] : text
    if (Boolean(text) === Boolean(textRef) || typeof title !== 'string' || !title.trim() ||
        !Array.isArray(dots) || dots.length !== 2 || !dots.every(c => CSS.supports('color', c))) {
      throw Error('invalid $.brand')
    }
    bindings.brand = { text: title, dots }
  }
  return bindings
}

async function bindBundle(bundle, bindings, plan, bitmaps, icons) {
  const { resources: spec, assets } = bundle
  if (spec.schema !== 'ShowResources/v1') throw Error('expected ShowResources/v1')
  const { actors, props } = bindings
  for (const [id, stage] of Object.entries(spec.stages ?? {})) {
    if (stage.type !== 'layered-stage') throw Error(`unsupported stage ${id}`)
    bindings.stages[id] = context => createLayeredStage(context, stage, actors, props, bitmaps, plan)
  }
  for (const [id, page] of Object.entries(spec.pages ?? {})) {
    if (page.type !== 'card-page') throw Error(`unsupported page ${id}`)
    const colors = [page.background, ...page.cards.map(card => card.accent)]
    if (colors.some(color => color != null && !CSS.supports('color', color))) throw Error('invalid card color')
    bindings.pages[id] = { evaluate: frame => cardPage(page, frame, bindings.brand) }
  }
  const sources = new Map()
  for (const [uri, { kind, base64 }] of Object.entries(assets)) {
    if (!/^(?:image|(?:image\/)?(?:png|jpe?g))$/i.test(kind)) continue
    const bytes = Uint8Array.fromBase64(base64)
    const type = bytes[0] === 137 ? 'image/png' : 'image/jpeg'
    const bitmap = await createImageBitmap(new Blob([bytes], { type }), { premultiplyAlpha: 'premultiply' })
    bitmaps.set(uri, bitmap)
    sources.set(uri, `data:${type};base64,${base64}`)
  }
  for (const [id, speaker] of Object.entries(spec.speakers ?? {})) {
    for (const role of ['portrait', 'iconUri']) {
      const uri = speaker[role] ?? speaker[role === 'portrait' ? 'iconUri' : 'portrait']
      if (!uri) continue
      if (!bitmaps.has(uri)) throw Error(`missing portrait ${uri}`)
      const image = new Image()
      image.src = sources.get(uri)
      await image.decode()
      image.alt = ''
      icons.set(id + '.' + role, image)
    }
  }
}

async function preloadFonts(root, fonts, assets) {
  const loaded = []
  for (const [id, { uri, family, weight = 400, style = 'normal' }] of Object.entries(fonts)) {
    const asset = assets[uri]
    if (asset?.kind !== 'font' || typeof family !== 'string' || !/^[\p{L}\p{N}_ -]{1,128}$/u.test(family)) {
      throw Error(`invalid font $.fonts.${id}`)
    }
    const bytes = Uint8Array.fromBase64(asset.base64)
    const face = new FontFace(family, bytes, { weight: String(weight), style })
    await face.load()
    document.fonts.add(face)
    loaded.push(face)
  }
  if (loaded.length) {
    root.style.fontFamily = [...new Set(loaded.map(face => JSON.stringify(face.family)))].join(', ')
    root.style.fontSynthesis = 'none'
    await document.fonts.ready
  }
  return loaded
}

window.mount = async function mount(plan, { diagnostics = false, reserved = [], opening = true, bundle } = {}) {
  const root = document.querySelector('main')
  if (root.dataset.compositionId) throw Error('composition already mounted')
  if (plan.schema !== 'ShowPlan/v1') throw Error('expected ShowPlan/v1')
  freeze(plan)
  const bindings = bindingsFor(bundle?.resources)
  const bitmaps = new Map()
  const icons = new Map()
  if (bundle?.resources) await bindBundle(freeze(bundle), bindings, plan, bitmaps, icons)
  for (const [name, asset] of Object.entries(plan.assets)) {
    const section = sections[asset.kind]
    handle(name, section)
    if (!Object.hasOwn(bindings[section], name)) throw Error(`missing ${asset.kind} resource ${name}`)
    if (asset.kind === 'page') bindings.pages[name] = { ...bindings.pages[name], inputs: { reserved } }
  }
  for (const id of Object.keys(plan.speakers)) {
    handle(id, 'speakers')
    const speaker = bindings.speakers[id]
    if (!(speaker?.displayName ?? speaker?.name)) throw Error(`missing $.speakers.${id}.displayName`)
  }
  const fonts = await preloadFonts(root, bindings.fonts, bundle?.assets)
  freeze(bindings)
  root.dataset.compositionId = plan.id
  const { canvas, compose, brandRect } = layers(root, plan, bindings, diagnostics, bundle?.resources && icons)
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: true })
  if (!gl) throw Error('WebGL2 unavailable for stage')
  let lost = false
  canvas.addEventListener('webglcontextlost', () => { lost = true })
  const gpu = inspectContext(gl)
  const { context, verify } = createContext(THREE, RoundedBoxGeometry, gl)
  const stage = bindings.stages[plan.stage.stageId](context)
  const identity = verify(stage)
  const check = () => {
    if (lost || gl.isContextLost()) throw Error('stage context lost')
    verify(stage)
    if (document.querySelectorAll('canvas').length !== 1) throw Error('second canvas forbidden')
  }
  const sample = frame => evaluateFrame(plan, frame, bindings.pages, brandRect)
  await document.fonts.ready
  const warmup = new THREE.WebGLRenderTarget(32, 18)
  try {
    stage.renderer.setRenderTarget(warmup)
    for (const key of plan.lighting) stage.render(sample(key.frame))
    await fence(gl)
  } finally {
    stage.renderer.setRenderTarget(null)
    warmup.dispose()
  }
  check()
  let worldSubmissions = 0
  async function commit(frame, guard, options) {
    const state = sample(frame)
    if (diagnostics && options.delay) await new Promise(done => setTimeout(done, options.delay))
    guard()
    let projection
    if (state.primarySurface.kind === 'Stage') {
      projection = stage.render(state)
      worldSubmissions++
      if (diagnostics) stampWorld(gl, frame)
      await fence(gl)
      guard()
    }
    const layout = compose(state)
    const projectionReport = checkComposition(plan, frame, { ...layout, ...projection },
      bundle?.resources?.allowedOcclusions, opening)
    return { ...state, projection, projectionReport, layout, worldSubmissions }
  }
  window.bridge = installSync(root, plan, commit, check, () => {
    stage.dispose()
    for (const bitmap of bitmaps.values()) bitmap.close()
    bitmaps.clear()
    icons.clear()
    for (const face of fonts) document.fonts.delete(face)
  })
  return { gpu, identity, width: innerWidth, height: innerHeight, dpr: devicePixelRatio }
}
