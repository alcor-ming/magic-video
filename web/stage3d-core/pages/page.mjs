import { intersects } from '../evaluate/frame.mjs'
import { drawing, fibers, raster } from './art.mjs'
import { board, saveCard } from './board.mjs'
import { cardPage, cutaway } from './card.mjs'
import { machine } from './machine.mjs'
import { simulation } from './ui.mjs'

const templates = new Map([['blueprint-board',board],['desk-machine',machine],['sim-ui',simulation],
  ['save-card',saveCard],['card-page',cardPage]])

function schedule(spec,inputs) {
  const {beats,offset,frames,instanceId} = inputs
  const linked = new Map()
  function resolve(rows,action) {
    let last = -1
    return rows.map(row=>{
      const beat = row.beatId && beats.find(b=>b.beatId===row.beatId)
      if (row.beatId) {
        if (!beat || beat.action !== (action ?? row.action) ||
            (beat.screenIds?.length && !beat.screenIds.includes(instanceId)) ||
            (spec.type==='sim-ui' && beat.evidenceRefs?.length)) throw Error('invalid page beat '+row.beatId)
        linked.set(beat.beatId,beat)
      }
      const frame = beat ? beat.anchor+offset : row.frame
      if (!Number.isSafeInteger(frame) || frame<=last || frame>=frames) throw Error('invalid page key')
      last = frame
      return {...row,frame,duration:row.duration ?? (beat ? beat.span[1]-beat.anchor : 10)}
    })
  }
  const events = resolve(spec.events ?? [])
  const nodes = spec.nodes?.map(node=>node.keys ? {...node,keys:resolve(node.keys,'morph')} : node)
  return {...spec,events,nodes,linked:[...linked.values()]}
}

// Reuse one staging canvas across instances. Outstanding borrowers keep their own immutable pixels.
export function surfacePool(THREE,width,height) {
  let tile, free, disposed = false
  const active = new Set()
  function allocate() {
    const canvas = new OffscreenCanvas(width,height)
    const ctx = canvas.getContext('2d',{alpha:false,willReadFrequently:true})
    const texture = new THREE.CanvasTexture(canvas)
    texture.generateMipmaps = texture.flipY = false
    texture.minFilter = texture.magFilter = THREE.NearestFilter
    return {ctx,texture}
  }
  function borrow(state) {
    if (disposed) throw Error('surface pool disposed')
    const slot = free ?? allocate()
    free = null
    active.add(slot)
    const {texture,ctx} = slot
    let released = false
    function release() {
      if (released) return
      released = true
      if (!active.delete(slot)) return
      if (free || disposed) texture.dispose()
      else free = slot
    }
    try {
      raster(ctx,state,width,height,tile ??= fibers())
      texture.needsUpdate = true
      return {texture,width,height,origin:'top-left',colorSpace:'srgb',alpha:false,release}
    } catch (error) {
      release()
      throw error
    }
  }
  return {borrow,dispose() {
    disposed = true
    free?.texture.dispose()
    for (const slot of active) slot.texture.dispose()
    active.clear()
    tile = free = null
  }}
}

export function createPage(source,inputs,pool) {
  const draw = typeof source.evaluate === 'function' ? cutaway : templates.get(source.type)
  if (!draw) throw Error('unsupported page '+source.type)
  const spec = schedule(source,inputs)
  let measure, range, disposed = false, current
  async function prepare(handles,span,signal) {
    signal?.throwIfAborted()
    if (disposed || span[0]<0 || span[1]>inputs.frames || span[0]>=span[1]) throw Error('invalid page range')
    current = null
    range = [...span]
    measure = handles.measure
  }
  function evaluate(frame,immutableInputs=inputs) {
    if (!measure || !Number.isSafeInteger(frame) || frame<range[0] || frame>=range[1]) throw Error('page not prepared')
    if (current?.frame===frame && current.inputs===immutableInputs) return current.state
    const a = drawing(measure,immutableInputs.family,range,spec)
    draw(a,spec,frame,immutableInputs)
    const {state} = a
    state.assetUses = immutableInputs.fonts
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
    return pool.borrow(evaluate(frame))
  }
  return {inputs,prepare,evaluate,textureFrame,dispose(){ disposed = true; measure = current = null }}
}
