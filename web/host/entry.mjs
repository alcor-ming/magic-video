import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { modelLibrary } from '../stage3d-core/world/miniature.mjs'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { resources } from '../../packs/public/examples/lantern-contract/resources.mjs'
import { createContext } from '../stage3d-core/contract/context.mjs'
import { evaluateFrame, globalFrame, checkComposition, shellRects, subtitleRect } from '../stage3d-core/evaluate/frame.mjs'
import { createLayeredStage } from '../stage3d-core/world/layered-stage.mjs'
import { createPaperStage } from '../stage3d-core/world/paper-stage.mjs'
import { prepareAssistMedia } from '../stage3d-core/world/board-screen.mjs'
import { preparePaper } from '../stage3d-core/compile/prepare.mjs'
import { decodePaperPNG, pngInfo } from '../stage3d-core/compile/png.mjs'
import { maskPlane } from '../stage3d-core/compile/mask.mjs'
import { diagnosticIndex } from '../stage3d-core/inspect/channels.mjs'
import { inspectContext } from './gpu.mjs'
import { createPage, surfacePool } from '../stage3d-core/pages/page.mjs'
import { calibrationPage } from '../stage3d-core/render/grid.mjs'
import { pagePass } from '../stage3d-core/render/page-pass.mjs'
import { createShellRenderer, portraitSources } from '../stage3d-core/render/shell.mjs'
import { layers, stampWorld } from './layers.mjs'
import { createAssistOverlays } from './assist-overlays.mjs'
import { createMotionRuntime } from './motion.mjs'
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

const sections = { shell:'shells', font: 'fonts', text: 'texts', portrait: 'speakers', actor: 'actors', prop: 'props', stage: 'stages', page: 'pages' }

function handle(id, section) {
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(id) || id === 'prototype' || Object.hasOwn(Object.prototype, id)) {
    throw Error(`invalid handle $.${section}.${id}`)
  }
}

function validDots(dots, skin) {
  return dots === undefined ? Boolean(skin) :
    Array.isArray(dots) && dots.length === 2 && dots.every(c => CSS.supports('color', c))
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
    if (section === 'hookSkin') {
      bindings.hookSkin = entries
      continue
    }
    if (['schema', 'brand', 'allowedOcclusions', 'layoutOverrides'].includes(section)) continue
    if (!Object.hasOwn(bindings, section) || !entries || typeof entries !== 'object' || Array.isArray(entries)) {
      throw Error(`invalid $.${section}`)
    }
    for (const [id, item] of Object.entries(entries)) {
      handle(id, section)
      if (section === 'texts' ? typeof item !== 'string' : !item || typeof item !== 'object' || Array.isArray(item)) {
        throw Error(`invalid $.${section}.${id}`)
      }
      if (section === 'speakers') {
        const { displayName, name, background, accent, actorRef, portraitCrop, captionSkin } = item
        bindings.speakers[id] = { displayName: displayName ?? name ?? bindings.speakers[id]?.name,
          background, accent, actorRef, portraitCrop, captionSkin }
      } else bindings[section][id] = item
    }
  }
  if (spec.brand) {
    const { text, textRef, dots, anchor, skin } = spec.brand
    const title = textRef ? bindings.texts[textRef] : text
    if (Boolean(text) === Boolean(textRef) || typeof title !== 'string' || !title.trim() ||
        !validDots(dots, skin)) {
      throw Error('invalid $.brand')
    }
    bindings.brand = { text: title, dots: dots ?? [], anchor, skin }
  }
  return bindings
}

async function bindBundle(bundle, bindings, plan, bitmaps, icons, sources, mode, inspection, packet) {
  const { resources: spec, assets } = bundle
  if (spec.schema !== 'ShowResources/v1') throw Error('expected ShowResources/v1')
  const { actors, props } = bindings
  const selected = spec.stages?.[plan.stage.stageId]
  const paper = selected?.type === 'paper-stage'
  const masks = new Map()
  if (paper !== (plan.stage.type === 'paper-stage')) throw Error('paper-plan-required')
  for (const [id, stage] of Object.entries(spec.stages ?? {})) {
    if (stage.type === 'paper-stage') {
      if (id === plan.stage.stageId) {
        const prepared = await preparePaper(THREE,plan,bundle,{packet})
        bindings.stages[id] = (context, assist) => createPaperStage(context,stage,spec,plan,prepared,mode,inspection,assist)
      }
      continue
    }
    if (stage.type !== 'layered-stage') throw Error(`unsupported stage ${id}`)
    bindings.stages[id] = (context, assist) => createLayeredStage(context, stage, actors, props, bitmaps, plan, masks, assist)
  }
  for (const {shell} of plan.edit) {
    if (!shell) continue
    const theme = bindings.shells[shell.shellRef]
    const skin = theme?.skin ?? bindings.brand?.skin
    if (!theme || !bindings.texts[theme.brandTextRef] || !validDots(theme.dots, skin) ||
        bindings.brand && bindings.brand.text !== bindings.texts[theme.brandTextRef] ||
        theme.skin && bindings.brand?.skin && JSON.stringify(theme.skin) !== JSON.stringify(bindings.brand.skin)) {
      throw Error('invalid shell brand')
    }
    const anchor = theme.anchor ?? bindings.brand?.anchor ?? (skin ? [72, 46] : [100, 56])
    const dots = theme.dots ?? bindings.brand?.dots ?? []
    bindings.brand = { text: bindings.texts[theme.brandTextRef], dots, anchor, skin }
  }
  const portraits = new Set(Object.values(spec.speakers ?? {}).flatMap(s =>
    [s.portrait, s.iconUri, s.captionSkin?.ornament?.uri]))
  for (const uri of portraitSources(plan,spec)) portraits.add(uri)
  for (const brand of [spec.brand, ...Object.values(spec.shells ?? {})]) {
    const uri = brand?.skin?.emblem?.uri
    if (uri) portraits.add(uri)
  }
  const maskSpecs = paper || !selected ? [] : [...selected.layers,...plan.stage.nodes.flatMap(node=>{
    const art = (plan.assets[node.asset].kind==='prop' ? props : actors)[node.asset]
    return [art,...(art?.states ?? [])]
  })]
  const evidenceV2Frames = new Set()
  for (const asset of Object.values(assets)) {
    if (asset?.kind !== 'json' || typeof asset.base64 !== 'string') continue
    try {
      const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.fromBase64(asset.base64)))
      if (parsed?.schema === 'EvidenceClip/v2' && Array.isArray(parsed.palette)) {
        for (const entry of parsed.palette) {
          if (typeof entry?.uri === 'string') evidenceV2Frames.add(entry.uri)
        }
      }
    } catch {}
  }
  for (const [uri, asset] of Object.entries(assets)) {
    const { kind, base64, deferred } = asset
    if (!/^(?:image|(?:image\/)?(?:png|jpe?g))$/i.test(kind)) continue
    if (deferred || !base64 || evidenceV2Frames.has(uri)) continue
    if (paper && !portraits.has(uri)) continue
    const bytes = Uint8Array.fromBase64(base64)
    const type = bytes[0] === 137 ? 'image/png' : 'image/jpeg'
    const bitmap = await createImageBitmap(new Blob([bytes], { type }), { premultiplyAlpha: 'premultiply' })
    bitmaps.set(uri, bitmap)
    let decoded
    for (const row of maskSpecs) {
      if (row?.maskUri !== uri) continue
      const key = uri + ':' + (row.maskChannel ?? 'auto')
      if (masks.has(key)) continue
      if (!decoded) {
        const info = type === 'image/png' && pngInfo(bytes)
        if (info.depth === 8 && !bytes[28]) decoded = await decodePaperPNG(bytes)
        else {
          const { width,height } = bitmap
          const probe = new OffscreenCanvas(width,height).getContext('2d')
          probe.drawImage(bitmap,0,0)
          decoded = {width,height,rgba:probe.getImageData(0,0,width,height).data}
        }
      }
      masks.set(key,maskPlane(decoded,row.maskChannel))
    }
    sources.set(uri, `data:${type};base64,${base64}`)
  }
  async function loadIcon(key, uri, role = key) {
    if (!uri) return
    if (!bitmaps.has(uri)) throw Error(`missing ${role} ${uri}`)
    const image = new Image()
    image.src = sources.get(uri)
    await image.decode()
    image.alt = ''
    icons.set(key, image)
  }
  await loadIcon('brand.emblem', bindings.brand?.skin?.emblem?.uri)
  for (const [id, speaker] of Object.entries(spec.speakers ?? {})) {
    const images = { portrait: speaker.portrait ?? speaker.iconUri, iconUri: speaker.iconUri ?? speaker.portrait,
      ornament: speaker.captionSkin?.ornament?.uri }
    for (const [role, uri] of Object.entries(images)) {
      await loadIcon(id + '.' + role, uri, role)
    }
  }
}

async function preloadFonts(root, fonts, assets, loaded) {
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
}

function subtitleBlockers(root,layout) {
  for (const element of root.querySelectorAll('#caption .plate,#caption .paper-line,#caption .ornament')) {
    if (element.closest('[aria-hidden="true"]') ||
        !element.checkVisibility({opacityProperty:true,visibilityProperty:true})) continue
    const {x,y,width,height} = element.getBoundingClientRect()
    const pad = 8 + innerWidth*.005
    layout.blockers.push({id:'subtitle',part:element.className,rect:[
      (x-pad)*100/innerWidth,(y-pad)*100/innerHeight,(width+2*pad)*100/innerWidth,(height+2*pad)*100/innerHeight]})
  }
}

function inspectOptions(options,enabled) {
  const keys = Object.keys(options).filter(k=>k !== 'timeout' && k !== 'delay')
  if (!keys.length) return
  if (!enabled || keys.some(k=>!['inspect','calibration','lightScale','comparison'].includes(k))) {
    throw Error('inspection not allowed')
  }
  if (('inspect' in options && !options.inspect) || ('comparison' in options && (!options.comparison ||
      typeof options.comparison !== 'object' || Array.isArray(options.comparison)))) throw Error('invalid inspection')
  diagnosticIndex(options)
  if (('calibration' in options && typeof options.calibration !== 'boolean') ||
      ('lightScale' in options && !(Number.isFinite(options.lightScale) && options.lightScale>=0 && options.lightScale<=1))) {
    throw Error('invalid calibration')
  }
  for (const [key,value] of Object.entries(options.comparison ?? {})) {
    if (key === 'radius' ? !(Number.isFinite(value) && value>=0 && value<=5) :
      !['speakerLight','contacts','ambient','keyOnly','linear'].includes(key) || typeof value !== 'boolean') throw Error('invalid comparison')
  }
}

window.mount = async function mount(plan, { diagnostics = false, reserved = [], opening = true, bundle,
  preparedPaper, mode = 'final', inspection = false } = {}) {
  const root = document.querySelector('main')
  if (root.dataset.compositionId) throw Error('composition already mounted')
  if (plan.schema !== 'ShowPlan/v1') throw Error('expected ShowPlan/v1')
  freeze(plan)
  const bindings = bindingsFor(bundle?.resources)
  const bitmaps = new Map()
  const icons = new Map()
  const sources = new Map()
  const paper = plan.stage.type === 'paper-stage'
  if (preparedPaper !== undefined && !paper) throw Error('unexpected preparedPaper')
  if (!['final','preview'].includes(mode) || (paper && !bundle?.resources) ||
      (inspection && (diagnostics || !paper || inspection !== true))) throw Error('invalid mount options')
  const fonts = [], started = performance.now()
  const instances = Object.create(null)
  const models = modelLibrary(THREE,GLTFLoader)
  const motion = createMotionRuntime(plan)
  const pendingAssets = new Map()
  let assetReqSeq = 0
  window.__magicResolveAsset = (id, base64) => {
    const entry = pendingAssets.get(id)
    if (!entry) return
    pendingAssets.delete(id)
    entry.resolve(base64)
  }
  window.__magicRejectAsset = (id, message) => {
    const entry = pendingAssets.get(id)
    if (!entry) return
    pendingAssets.delete(id)
    entry.reject(Error(message || 'deferred asset failed'))
  }
  async function loadAsset(uri) {
    const asset = bundle?.assets?.[uri]
    if (!asset) throw Error('missing asset ' + uri)
    if (typeof asset.base64 === 'string') return Uint8Array.fromBase64(asset.base64)
    if (!asset.deferred || typeof window.__magicAssetRequest !== 'function') {
      throw Error('deferred asset loader unavailable ' + uri)
    }
    const id = ++assetReqSeq
    const base64 = await new Promise((resolve, reject) => {
      pendingAssets.set(id, { resolve, reject })
      window.__magicAssetRequest(JSON.stringify({ id, uri }))
    })
    return Uint8Array.fromBase64(base64)
  }
  let pool, compositor, shellRenderer, assistOverlays, stage, canvas, lost = false, disposed = false
  const onLoss = () => { lost = true }
  function dispose() {
    if (disposed) return
    disposed = true
    for (const { reject } of pendingAssets.values()) reject(Error('host disposed'))
    pendingAssets.clear()
    delete window.__magicResolveAsset
    delete window.__magicRejectAsset
    canvas?.removeEventListener('webglcontextlost',onLoss)
    assistOverlays?.dispose()
    motion.dispose()
    for (const page of Object.values(instances)) page.dispose()
    shellRenderer?.dispose()
    compositor?.dispose()
    pool?.dispose()
    models.dispose()
    stage?.dispose()
    stage?.renderer.forceContextLoss()
    for (const bitmap of bitmaps.values()) bitmap.close()
    bitmaps.clear()
    icons.clear()
    sources.clear()
    for (const face of fonts) document.fonts.delete(face)
  }
  try {
    if (bundle?.resources) await bindBundle(freeze(bundle), bindings, plan, bitmaps, icons, sources, mode, inspection, preparedPaper)
    const glbUris = new Set()
    for (const prop of Object.values(bindings.props)) {
      if (prop.type === 'glb') glbUris.add(prop.uri)
    }
    for (const page of Object.values(bindings.pages)) {
      if (page?.type !== 'custom-stage3d' || !page.assets) continue
      for (const uri of Object.values(page.assets)) {
        const asset = bundle?.assets?.[uri]
        if (asset && ['glb', 'model/gltf-binary'].includes(asset.kind)) glbUris.add(uri)
      }
    }
    if (glbUris.size) {
      const {MeshoptDecoder} = await import('three/addons/libs/meshopt_decoder.module.js')
      for (const uri of glbUris) await models.load(uri, bundle.assets[uri], MeshoptDecoder)
    }
    const preparedAt = performance.now()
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
    await preloadFonts(root, bindings.fonts, bundle?.assets, fonts)
    const assistMedia = await prepareAssistMedia(plan, bundle?.assets, bitmaps, sources)
    freeze(bindings)
    root.dataset.compositionId = plan.id
    const family = getComputedStyle(root).fontFamily
    shellRenderer = plan.shellRuns?.length ? createShellRenderer(plan, bindings, bitmaps, family) : null
    const { canvas:world, page:pageHost, assistOverlays:assistLayer, compose, brandRect } = layers(root, plan, bindings, diagnostics, bundle?.resources && icons)
    const assist = { media: assistMedia, family: getComputedStyle(root).fontFamily }
    assistOverlays = plan.stage.overlays?.length ? createAssistOverlays(assistLayer, plan, bindings, motion, assistMedia) : null
    canvas = world
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: true })
    if (!gl) throw Error('WebGL2 unavailable for stage')
    canvas.addEventListener('webglcontextlost',onLoss)
    const gpu = inspectContext(gl)
    const { context, verify } = createContext(THREE, RoundedBoxGeometry, gl, models)
    stage = bindings.stages[plan.stage.stageId](context, assist)
    const identity = verify(stage)
    const check = () => {
      if (window.__deliveryMediaClean?.() === false) throw Error('page media prohibited')
      if (lost || gl.isContextLost()) throw Error('stage context lost')
      verify(stage)
      if (document.querySelectorAll('canvas').length !== 1) throw Error('second canvas forbidden')
    }
    const cards = {...bindings.pages,instances}
    compositor = pagePass(THREE,stage.renderer,plan.width,plan.height,
      !bundle?.resources?.stages?.[plan.stage.stageId])
    for (const [i,{primarySurface:source,shell,span,via}] of plan.edit.entries()) {
      if (source.kind!=='Page') continue
      const spec = bindings.pages[source.cardId]
      const next=plan.edit[i+1]?.via
      const texture=[via,next].some(t=>['portal','disc'].includes(t?.kind))
      if (typeof spec.evaluate==='function' && !texture) continue
      if (spec.type==='card-page' && [spec.background,...spec.cards.map(c=>c.accent)]
        .some(c=>c!=null && !CSS.supports('color',c))) throw Error('invalid card color')
      pool ??= surfacePool(THREE,plan.width,plan.height)
      const inputs = freeze({family,shell,fps:plan.fps,fonts:Object.keys(bindings.fonts),brand:bindings.brand,
        reserved:[...reserved,subtitleRect,...(brandRect?[brandRect]:[]),...(shell?Object.values(shellRects):[])],
        instanceId:source.instanceId,cardId:source.cardId,frames:plan.assets[source.cardId].frames,beats:plan.beats ?? [],
        stage3dSchedule:plan.stage3dSchedules?.[source.instanceId] ?? null,
        offset:source.sourceIn-source.inFrame,
        ...(plan.evidenceSchedules?.[source.instanceId] ? {compiledEvidence:plan.evidenceSchedules[source.instanceId]} : {})})
      const factory=spec.type==='calibration-grid' ? calibrationPage : createPage
      const page = instances[source.instanceId] = factory(spec,inputs,pool)
      const start=source.sourceIn-(via?.path?.prerollFrames ?? 0)
      await page.prepare({measure:new OffscreenCanvas(1,1).getContext('2d'),context,compositor,
        renderer:stage.renderer,width:plan.width,height:plan.height,props:bindings.props,assets:bundle?.assets,
        bitmaps,gsap:motion.gsap,motion,mode,pageHost,brandRect,fontsSpec:bindings.fonts,layoutOverrides:plan.layoutOverrides,loadAsset},
        [start,source.sourceIn+span[1]-span[0]+(next?.path?.postrollFrames ?? 0)])
      if (['diorama-3d','papercraft-board','papercraft-notebook','custom-stage3d'].includes(spec.type)) {
        page.textureFrame(start).release()
      }
    }
    const sample = frame => evaluateFrame(plan, frame, cards, brandRect)
    await document.fonts.ready
    const warmup = new THREE.WebGLRenderTarget(32, 18)
    try {
      compositor.warmup(warmup,()=>{
        if (paper) {
          const state=sample(0)
          for (const lighting of [[1,0,0],[0,1,0],[0,0,1]]) stage.render({...state,lighting},{warmup:true})
        } else for (const key of plan.lighting) {
          stage.render(sample(globalFrame(plan.stage,key.frame,plan.frames)),{warmup:true})
        }
      })
      await fence(gl)
    } finally { warmup.dispose() }
    check()
    let worldSubmissions=0, pagePasses=0, compositePasses=0
    async function commit(frame,guard,options) {
      const state=sample(frame)
      guard()
      inspectOptions(options,inspection && state.primarySurface.kind==='Stage')
      let projection,verifiedPageBytes
      const t=state.transition, world=state.primarySurface.kind==='Stage'
      const faces=t?.faces ? [...t.faces] : []
      if (world && t?.carrier) faces.push(t)
      const activeInstance = !world ? instances[state.primarySurface.instanceId] : null
      const domPage = !world && activeInstance?.channel === 'dom' && !t?.faces
      const textured = !world && !domPage && Boolean(activeInstance?.textureFrame)
      if (textured && !t?.faces) {
        faces.push({source:state.primarySurface,localFrame:state.localFrame})
      }
      const leases=[]
      try {
        for (const [i,{source,localFrame,frame:n}] of faces.entries()) {
          if (source.kind==='Stage') {
            const still=sample(n)
            delete still.transition
            projection=compositor.world(()=>stage.render(still,options))
            worldSubmissions++
          } else {
            const lease=await instances[source.instanceId].textureFrame(localFrame,'full',{layoutOverrides:state.layoutOverrides})
            leases.push(lease)
            verifiedPageBytes=compositor.draw(lease,diagnostics,i)
            pagePasses++
          }
        }
        if (world && !t?.faces) {
          projection=compositor.world(()=>stage.render(state,options))
          worldSubmissions++
        }
        if (world || faces.length) await fence(gl)
      } finally {
        for (const lease of leases) lease.release()
      }
      const shellCards = shellRenderer ? await shellRenderer.prepare(state) : []
      const overlayUrls = assistOverlays ? await assistOverlays.prepareAssets(state) : null
      guard()
      return ()=>{
        guard()
        if (world || faces.length) {
          compositor.present(state,projection?.screen,stage.mask)
          if (faces.length) compositePasses++
          if (diagnostics && world) stampWorld(gl,frame)
          gl.finish()
        }
        const page = state.primarySurface.kind === 'Page'
        const labels = page ? state.labels.map(label=>plan.titles.includes(label) ?
          {...label,text:bindings.texts[label.text]} : label) : state.labels
        const layout = compose({...state,labels}, {
          textured,
          domPage,
          domInstance: activeInstance,
          shellCards,
          beforeMeasure(safeZone) {
            if (domPage && activeInstance) {
              activeInstance.renderDom(state.localFrame, {
                safeZone,
                layoutOverrides: state.layoutOverrides,
                active: true,
              })
            }
            assistOverlays?.apply(state, projection?.anchors2d, overlayUrls)
            motion.seek(frame, frame * plan.fps.q / plan.fps.p)
          },
        })
        const overlayRects = assistOverlays ? assistOverlays.measure(state) : []
        if (overlayRects.length) layout.overlays = overlayRects
        let shellLead
        if (page && state.shell?.length) {
          const m = state.shell.find(member=>member.side==='left') ?? state.shell[0]
          shellLead = {id:m.side,isLead:true,calibrated:true,faceRect:m.rect,faceHeightPct:m.rect[3],visible:m.progress>0}
        }
        if ((projection && (paper || root.querySelector('#caption .skinned'))) || (shellLead && layout.hook) || overlayRects.length) {
          subtitleBlockers(root,layout)
        }
        const projectionReport = checkComposition(plan, frame, { ...layout, ...projection, shellLead, overlays: overlayRects },
          bundle?.resources?.allowedOcclusions, opening)
        if (inspection && diagnosticIndex(options)) {
          const {width,height} = canvas
          const rgba = new Uint8Array(width*height*4)
          gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,rgba)
          const stride = width*4, row = new Uint8Array(stride)
          for (let y=0; y<Math.floor(height/2); y++) {
            const a = y*stride, b = (height-1-y)*stride
            row.set(rgba.subarray(a,a+stride))
            rgba.copyWithin(a,b,b+stride)
            rgba.set(row,b)
          }
          projection.rgba = rgba.toBase64()
        }
        return { ...state, projection, projectionReport, layout, worldSubmissions, pagePasses, compositePasses, verifiedPageBytes, ...(paper && {losses:Number(lost)}) }
      }
    }
    window.bridge = installSync(root, plan, commit, check, dispose, diagnostics, motion)
    return { gpu, identity, width: innerWidth, height: innerHeight, dpr: devicePixelRatio,
      ...(paper && {paperEvidence:{...stage.evidence,prepareMs:preparedAt-started,warmupMs:performance.now()-preparedAt}}) }
  } catch (error) {
    dispose()
    delete root.dataset.compositionId
    root.replaceChildren()
    throw error
  }
}
