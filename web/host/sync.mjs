export function installSync(root, plan, commit, check, dispose, diagnostics, motion) {
  const job = crypto.getRandomValues(new Uint32Array(4)).join('-')
  const { p, q } = plan.fps
  let sequence = 0
  let current, presented, pending
  const timeline = Object.freeze({ paused: true, seek,
    ...(motion && { gsap: motion.gsap, timeline: motion.timeline, register: motion.register, remove: motion.remove }) })
  window.__timelines = { [root.dataset.compositionId]: timeline }

  function assertCurrent(sync) {
    if (current !== sync) throw Error('stale seek')
    check()
  }

  function listener(event) {
    const { time, sync, waitUntil, options } = event.detail
    if (!sync || sync !== current) return
    waitUntil((async () => {
      if (time !== sync.n * q / p) throw Error('hf-seek frame mismatch')
      const guard = () => assertCurrent(sync)
      if (diagnostics && options.delay) await new Promise(done=>setTimeout(done,options.delay))
      while (pending) await pending
      guard()
      const work=Promise.resolve(commit(sync.n,guard,options))
      const done=()=>{ pending=null }
      pending=work.then(done,done)
      const output=await work
      guard()
      return {sync,output}
    })())
  }
  window.addEventListener('hf-seek', listener)

  async function seek(frame, options = {}) {
    if (!Number.isSafeInteger(frame) || frame < 0 || frame >= plan.frames) throw RangeError('invalid frame')
    const sync = Object.freeze({ schema: 'FrameSync/v1', job, sequence: ++sequence, n: frame })
    current = sync
    let timer
    try {
      const tasks = []
      const detail = { time: frame * q / p, sync, options, waitUntil: promise => tasks.push(promise) }
      window.dispatchEvent(new CustomEvent('hf-seek', { detail }))
      if (!tasks.length) throw Error('missing synchronous waitUntil')
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('seek timeout')), options.timeout ?? 5000)
      })
      const results = await Promise.race([Promise.all(tasks), timeout])
      assertCurrent(sync)
      const {output}=results.find(result => result?.sync === sync)
      const state=typeof output==='function' ? output() : output
      assertCurrent(sync)
      presented=sync
      return { sync,state }
    } catch (error) {
      if (current === sync) current = null
      throw error
    } finally {
      clearTimeout(timer)
    }
  }
  function confirm(sync) {
    check()
    if (!presented || current !== presented || sync.job !== job || sync.sequence !== presented.sequence ||
        sync.n !== presented.n) throw Error('capture mismatch')
    return true
  }
  return { seek, confirm, ...(motion && { motion }), dispose() {
    current = null
    window.removeEventListener('hf-seek', listener)
    delete window.__timelines[root.dataset.compositionId]
    dispose()
  } }
}
