import { customStage3d } from './custom-stage3d.mjs'
import { diorama } from './diorama.mjs'
import { createDomPage } from './dom-runtime.mjs'
import { prepareClip } from './evidence.mjs'
import { intersects, resolveStage3dTiming } from '../evaluate/frame.mjs'
import { drawing, fibers, raster } from './art.mjs'
import { board, saveCard } from './board.mjs'
import { cardPage, cutaway } from './card.mjs'
import { machine } from './machine.mjs'
import { papercraftBoard } from './papercraft-board.mjs'
import { papercraftNotebook } from './papercraft-notebook.mjs'
import { DOM_TEMPLATES, isDomPageSpec } from './templates/index.mjs'
import { simulation } from './ui.mjs'

const templates = new Map([['blueprint-board',board],['desk-machine',machine],['sim-ui',simulation],
  ['save-card',saveCard],['card-page',cardPage]])
const stage3dPages = new Map([
  ['diorama-3d', diorama],
  ['papercraft-board', papercraftBoard],
  ['papercraft-notebook', papercraftNotebook],
  ['custom-stage3d', customStage3d],
])

function scheduleStage3d(spec, inputs) {
  const { beats = [], offset = 0, frames, instanceId, stage3dSchedule = null } = inputs
  const linked = new Map()
  const collect = items => { for (const b of items) linked.set(b.beatId, b) }
  const resolveList = (rows, compiledFrames, strict, defaultAction = null) => {
    const { resolved, linked: hits } = resolveStage3dTiming(rows, {
      beats, offset, frames, instanceId, compiledFrames, strict, defaultAction,
    })
    collect(hits)
    return resolved
  }
  const resolveEnter = (items, compiledMap) => items?.map(item => {
    if (compiledMap && Number.isSafeInteger(compiledMap[item.id])) {
      return { ...item, enterFrame: compiledMap[item.id] }
    }
    if (item.enterBeatId) {
      const beat = beats.find(b => b.beatId === item.enterBeatId)
      if (!beat || (beat.screenIds?.length && !beat.screenIds.includes(instanceId))) {
        throw Error('invalid page beat ' + item.enterBeatId)
      }
      linked.set(beat.beatId, beat)
      const frame = beat.anchor + offset
      if (!Number.isSafeInteger(frame) || frame < 0 || frame >= frames) throw Error('invalid page key')
      return { ...item, enterFrame: frame }
    }
    return item
  })
  const events = spec.events ? resolveList(spec.events, stage3dSchedule?.events, false) : []
  const camera = spec.camera ? resolveList(spec.camera, stage3dSchedule?.camera, true, 'morph') : undefined
  const nodes = spec.nodes?.map(node => node.keys
    ? { ...node, keys: resolveList(node.keys, stage3dSchedule?.nodeKeys?.[node.id], true, 'morph') }
    : node)
  const strips = resolveEnter(spec.strips, stage3dSchedule?.strips)
  const callouts = resolveEnter(spec.callouts, stage3dSchedule?.callouts)
  return { ...spec, events, camera, nodes, strips, callouts, linked: [...linked.values()] }
}

const EVIDENCE_BEAT_ACTIONS = new Set(['morph', 'zoom', 'focus', 'highlight', 'reveal', 'advance', 'point', 'impact', 'pop', 'flip', 'stamp'])

function schedule(spec,inputs) {
  const {beats,offset,frames,instanceId,compiledEvidence} = inputs
  const linked = new Map()
  const isEvidence = spec.type === 'evidence-inset'
  function findBeat(beatId, action) {
    const beat = beats.find(b=>b.beatId===beatId)
    if (!beat || (beat.screenIds?.length && !beat.screenIds.includes(instanceId)) ||
        (spec.type==='sim-ui' && beat.evidenceRefs?.length)) throw Error('invalid page beat '+beatId)
    if (isEvidence) {
      if (!EVIDENCE_BEAT_ACTIONS.has(beat.action)) throw Error('invalid page beat '+beatId)
    } else if (action && beat.action !== action) {
      throw Error('invalid page beat '+beatId)
    }
    linked.set(beat.beatId,beat)
    return beat
  }
  function resolve(rows,action) {
    let last = -1
    return rows.map(row=>{
      const beat = row.beatId && findBeat(row.beatId, action ?? row.action)
      const frame = beat ? beat.anchor+offset : row.frame
      if (!Number.isSafeInteger(frame) || frame<=last || frame>=frames) throw Error('invalid page key')
      last = frame
      return {...row,frame,duration:row.duration ?? (beat ? beat.span[1]-beat.anchor : 10)}
    })
  }
  function resolveEvidenceSpans(rows) {
    return rows.map(row=>{
      const beat = row.beatId ? findBeat(row.beatId) : null
      let span
      if (row.span) {
        span = row.span
      } else if (beat) {
        if (row.duration !== undefined) {
          const s0 = beat.anchor + offset
          span = [s0, s0 + row.duration]
        } else if (beat.readWindow) {
          span = [beat.readWindow[0] + offset, beat.readWindow[1] + offset]
        } else {
          span = [beat.span[0] + offset, beat.span[1] + offset]
        }
      }
      if (!Array.isArray(span) || span.length !== 2 || !span.every(Number.isSafeInteger) ||
          span[0] < 0 || span[0] >= span[1] || span[1] > frames) {
        throw Error('invalid page key')
      }
      return {...row,span}
    })
  }
  if (isEvidence && compiledEvidence) {
    for (const track of [compiledEvidence.keys, compiledEvidence.camera, compiledEvidence.spotlights, compiledEvidence.annotations]) {
      for (const row of track ?? []) {
        if (row.beatId) findBeat(row.beatId)
      }
    }
    return {
      ...spec,
      events: [],
      keys: compiledEvidence.keys ?? (spec.keys && resolve(spec.keys, 'morph')),
      camera: compiledEvidence.camera ?? (spec.camera && resolve(spec.camera)),
      spotlights: compiledEvidence.spotlights ?? (spec.spotlights && resolveEvidenceSpans(spec.spotlights)),
      annotations: compiledEvidence.annotations ?? (spec.annotations && resolveEvidenceSpans(spec.annotations)),
      linked: [...linked.values()]
    }
  }
  const events = resolve(spec.events ?? [])
  const nodes = spec.nodes?.map(node=>node.keys ? {...node,keys:resolve(node.keys,'morph')} : node)
  const keys = spec.keys && resolve(spec.keys,'morph')
  const camera = spec.camera && resolve(spec.camera,'morph')
  const spotlights = isEvidence && spec.spotlights ? resolveEvidenceSpans(spec.spotlights) : undefined
  const annotations = isEvidence && spec.annotations ? resolveEvidenceSpans(spec.annotations) : undefined
  return {...spec,events,nodes,keys,camera,...(spotlights && {spotlights}),...(annotations && {annotations}),linked:[...linked.values()]}
}

// Cache one surface per alpha mode. Outstanding borrowers retain their own pixels.
export function surfacePool(THREE,width,height) {
  let tile, disposed = false
  const free = new Map()
  const active = new Set()
  function allocate(alpha) {
    const canvas = new OffscreenCanvas(width,height)
    const ctx = canvas.getContext('2d',{alpha,willReadFrequently:true})
    const texture = new THREE.CanvasTexture(canvas)
    texture.generateMipmaps = texture.flipY = false
    texture.minFilter = texture.magFilter = THREE.NearestFilter
    return {ctx,texture}
  }
  function borrow(state,alpha=false) {
    if (disposed) throw Error('surface pool disposed')
    const slot = free.get(alpha) ?? allocate(alpha)
    free.delete(alpha)
    active.add(slot)
    const {texture,ctx} = slot
    let released = false
    function release() {
      if (released) return
      released = true
      if (!active.delete(slot)) return
      if (free.has(alpha) || disposed) texture.dispose()
      else free.set(alpha,slot)
    }
    try {
      raster(ctx,state,width,height,tile ??= fibers())
      texture.needsUpdate = true
      return {texture,width,height,origin:'top-left',colorSpace:'srgb',alpha,release}
    } catch (error) {
      release()
      throw error
    }
  }
  function borrowImage(image, alpha = false) {
    if (disposed) throw Error('surface pool disposed')
    const slot = free.get(alpha) ?? allocate(alpha)
    free.delete(alpha)
    active.add(slot)
    const { texture, ctx } = slot
    let released = false
    function release() {
      if (released) return
      released = true
      if (!active.delete(slot)) return
      if (free.has(alpha) || disposed) texture.dispose()
      else free.set(alpha, slot)
    }
    try {
      ctx.reset()
      ctx.drawImage(image, 0, 0, width, height)
      texture.needsUpdate = true
      return { texture, width, height, origin: 'top-left', colorSpace: 'srgb', alpha, release }
    } catch (error) {
      release()
      throw error
    }
  }
  return {borrow,borrowImage,dispose() {
    disposed = true
    for (const slot of free.values()) slot.texture.dispose()
    free.clear()
    for (const slot of active) slot.texture.dispose()
    active.clear()
    tile = null
  }}
}

export function createPage(source,inputs,pool) {
  if (isDomPageSpec(source)) {
    const spec = schedule(source, inputs)
    return createDomPage(spec, inputs, pool, DOM_TEMPLATES.get(source.type))
  }
  let custom
  let draw = typeof source.evaluate === 'function' ? cutaway : templates.get(source.type)
  const isStage3d = stage3dPages.has(source.type)
  const setup = isStage3d ? stage3dPages.get(source.type) : source.type==='evidence-inset' ? prepareClip : null
  if (!draw && !setup) throw Error('unsupported page '+source.type)
  const spec = isStage3d ? scheduleStage3d(source,inputs) : schedule(source,inputs)
  let measure, range, disposed = false, current
  async function prepare(handles,span,signal) {
    signal?.throwIfAborted()
    if (disposed || span[0]<0 || span[1]>inputs.frames || span[0]>=span[1]) throw Error('invalid page range')
    current = measure = null
    range = [...span]
    if (setup) {
      custom?.dispose?.()
      const prepared = await setup(spec,handles,inputs)
      if (disposed || signal?.aborted) {
        prepared.dispose?.()
        signal?.throwIfAborted()
        throw Error('page disposed')
      }
      custom = prepared
      draw = custom.draw
    }
    measure = handles.measure
  }
  function evaluate(frame,immutableInputs=inputs) {
    if (!measure || !Number.isSafeInteger(frame) || frame<range[0] || frame>=range[1]) throw Error('page not prepared')
    if (current?.frame===frame && current.inputs===immutableInputs) return current.state
    const a = drawing(measure,immutableInputs.family,range,spec)
    draw(a,spec,frame,immutableInputs)
    const {state} = a
    state.assetUses.push(...immutableInputs.fonts)
    for (const beat of spec.linked) {
      if (beat.anchor+inputs.offset>frame) continue
      state.evidenceRefs.push(...(beat.evidenceRefs ?? []))
      if (beat.readWindow) {
        const targets = spec.nodes?.filter(node=>node.keys?.some(k=>k.beatId===beat.beatId)).map(node=>node.id) ?? []
        targets.push(beat.cardId ?? spec.events.find(e=>e.beatId===beat.beatId)?.target)
        for (const text of state.texts.filter(t=>targets.includes(t.textId))) {
          text.span = beat.readWindow.map(n=>n+inputs.offset)
          text.readIntent = frame>=text.span[0] && frame<text.span[1] ? 'required':'illustrative'
        }
      }
    }
    if (spec.type==='save-card') {
      const areas = state.texts.map(t=>t.bounds)
      const dy = [0,36,-36,70,-70].find(offset=>areas.every(([x,y,w,h])=>
        immutableInputs.reserved.every(other=>!intersects([x,y+offset/10.8,w,h],other))))
      if (dy===undefined) throw Error('save-card reserved collision')
      if (dy) {
        for (const bounds of areas) bounds[1] += dy/10.8
        state.pagePrimitives.find(row=>row.type==='translate').y = dy
      }
    }
    current = {frame,inputs:immutableInputs,state}
    return state
  }
  function textureFrame(frame,view='full') {
    if (view!=='full') throw Error('unknown page view')
    const state=evaluate(frame)
    return custom ? custom.textureFrame(state,pool) : pool.borrow(state)
  }
  return {inputs,prepare,evaluate,textureFrame,dispose(){ disposed = true; custom?.dispose?.(); custom = measure = current = null }}
}
