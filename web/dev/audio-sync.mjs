function integer(value) {
  if (typeof value === 'bigint' || Number.isSafeInteger(value)) return BigInt(value)
  throw new RangeError('expected integer audio cursor')
}

function positive(value) {
  const n = integer(value)
  if (n <= 0n) throw new RangeError('expected positive audio timebase')
  return n
}

function clamp(n, limit) {
  return n < 0n ? 0n : n >= limit ? limit - 1n : n
}

function exactNumber(n) {
  return n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : n
}

export function sampleToFrame(sample, sampleRate, fps, totalFrames) {
  const denominator = positive(sampleRate) * positive(fps.q)
  const numerator = integer(sample) * positive(fps.p)
  return exactNumber(clamp(numerator / denominator, positive(totalFrames)))
}

// Use the first sample whose presentation time reaches this frame.
export function frameToSample(frame, sampleRate, fps) {
  const rate = positive(fps.p)
  const numerator = integer(frame) * positive(sampleRate) * positive(fps.q)
  return numerator <= 0n ? 0 : exactNumber((numerator + rate - 1n) / rate)
}

export function createAudioReview({ session, fps, totalFrames, sampleRate, totalSamples, audioBackend,
  now = () => performance.now() }) {
  const length = positive(totalSamples)
  const frameLimit = positive(totalFrames)
  const sampleAt = value => Number(clamp(integer(value), length))
  const frameAt = value => sampleToFrame(value, sampleRate, fps, totalFrames)
  let sample = 0, frame = 0, target = 0, underruns = 0, revision = null, stale = false
  let playing = false, disposed = false, token = 0, anchor, pending

  function cursor() {
    if (!anchor) return sample
    return audioBackend.position?.() ?? anchor.sample + Math.floor(Math.max(0, now() - anchor.time) * sampleRate / 1000)
  }

  function status() {
    return { draft: true, stale, playing, sample: sampleAt(cursor()), frame, underruns, revision }
  }

  function stop() {
    anchor = undefined
    audioBackend.stop()
  }

  async function capture(id, n, tracking = false) {
    try {
      const result = await session.seek(n)
      if (id !== token) return false
      if (tracking) underruns += Math.max(0, result.n - frame - 1)
      frame = result.n
      revision = result.snapshot.buildSeq
      stale = result.stale ?? result.snapshot.stale ?? false
      return true
    } catch (error) {
      if (id !== token) return false
      throw error
    }
  }

  async function reposition(value, n, resume) {
    if (disposed) return status()
    const id = ++token
    pending = undefined
    stop()
    sample = value
    target = n
    playing = resume
    try {
      if (await capture(id, n) && id === token && playing) {
        audioBackend.start(sample)
        anchor = { sample, time: now() }
      }
    } catch (error) {
      if (id === token) playing = false
      throw error
    }
    return status()
  }

  function tick() {
    if (pending) return pending
    if (!playing || !anchor) return Promise.resolve(status())
    const id = token
    const current = integer(cursor())
    sample = sampleAt(current)
    const n = frameAt(sample)
    target = n
    if (current >= length) {
      stop()
      playing = false
    }
    const job = (async () => {
      if (n !== frame || session.changed?.()) await capture(id, n, true)
      return status()
    })().finally(() => {
      if (pending === job) pending = undefined
    })
    pending = job
    return pending
  }

  return Object.freeze({
    play: () => playing ? Promise.resolve(status()) : reposition(sample, target, true),
    pause() {
      const value = sampleAt(cursor())
      return reposition(value, anchor ? frameAt(value) : target, false)
    },
    seekSample(value) {
      value = sampleAt(value)
      return reposition(value, frameAt(value), playing)
    },
    seekFrame(n) {
      n = Number(clamp(integer(n), frameLimit))
      return reposition(sampleAt(frameToSample(n, sampleRate, fps)), n, playing)
    },
    tick,
    status,
    dispose() {
      if (disposed) return
      sample = sampleAt(cursor())
      ++token
      disposed = true
      playing = false
      pending = undefined
      stop()
    }
  })
}
