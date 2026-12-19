import { gsap } from 'gsap'

function freezeClock() {
  gsap.ticker.lagSmoothing(0)
  gsap.ticker.sleep()
}

gsap.config({ force3D: false })
gsap.defaults({ force3D: false })
freezeClock()

export { gsap }

export function seekTimeline(tl, time) {
  if (!tl || typeof tl.totalTime !== 'function') throw Error('invalid GSAP timeline')
  if (!Number.isFinite(time) || time < 0) throw RangeError(`invalid GSAP time ${time}`)
  if (!tl.paused()) tl.pause()
  // Force-render when the playhead stays at the same time (e.g. cold seek to t=0).
  const same = tl.totalTime() === time
  tl.totalTime(time, false)
  if (same) tl.render(time, false, true)
  freezeClock()
  return tl.totalTime()
}

export function createMotionRuntime(plan) {
  const { p, q } = plan.fps
  const entries = new Map()
  let lastFrame = null
  let disposed = false
  freezeClock()

  function checkActive() {
    if (disposed) throw Error('motion runtime disposed')
  }

  function register(id, tl, options = {}) {
    checkActive()
    if (typeof id !== 'string' || !id) throw Error('invalid timeline id')
    if (!tl || typeof tl.totalTime !== 'function') throw Error('invalid GSAP timeline')
    if (!tl.paused()) throw Error(`GSAP timeline ${id} must be paused`)
    const { startFrame = 0, frameOf = null } = options
    if (!Number.isSafeInteger(startFrame) || startFrame < 0) throw RangeError('invalid startFrame')
    if (frameOf !== null && typeof frameOf !== 'function') throw Error('invalid frameOf')
    const previous = entries.get(id)
    if (previous && previous.tl !== tl) previous.tl.kill()
    entries.set(id, { tl, startFrame, frameOf })
    freezeClock()
    return tl
  }

  function timeline(id, vars = {}, options = {}) {
    checkActive()
    if (vars && vars.paused === false) throw Error(`GSAP timeline ${id} must be paused`)
    const tl = gsap.timeline({
      ...vars,
      paused: true,
      smoothChildTiming: false,
      autoRemoveChildren: false
    })
    return register(id, tl, options)
  }

  function remove(id) {
    const entry = entries.get(id)
    if (!entry) return false
    entries.delete(id)
    entry.tl.kill()
    return true
  }

  function seek(frame, time = frame * q / p) {
    checkActive()
    if (!Number.isSafeInteger(frame) || frame < 0 || frame >= plan.frames) {
      throw RangeError(`invalid frame ${frame}`)
    }
    if (time !== frame * q / p) throw Error('hf-seek frame mismatch')
    if (entries.size) {
      freezeClock()
      for (const { tl, startFrame, frameOf } of entries.values()) {
        const localFrame = frameOf ? frameOf(frame) : frame - startFrame
        if (localFrame === null || localFrame === undefined) continue
        const localTime = Math.max(0, localFrame * q / p)
        seekTimeline(tl, localTime)
      }
    }
    lastFrame = frame
    return { frame, time, count: entries.size, paused: true }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    for (const { tl } of entries.values()) tl.kill()
    entries.clear()
    freezeClock()
  }

  return Object.freeze({
    gsap,
    version: gsap.version,
    paused: true,
    timeline,
    register,
    remove,
    seek,
    dispose,
    has: id => entries.has(id),
    ids: () => [...entries.keys()],
    lastFrame: () => lastFrame
  })
}
