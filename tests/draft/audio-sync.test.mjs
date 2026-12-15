import assert from 'node:assert/strict'
import test from 'node:test'
import { createAudioReview, frameToSample, sampleToFrame } from '../../web/dev/audio-sync.mjs'

const integer = { p: 30, q: 1 }
const fractional = { p: 30000, q: 1001 }
const rate = 48000
const result = (n, buildSeq = 1, stale = false) => ({ n, snapshot: { buildSeq }, stale })

test('exact integer and NTSC frame boundaries, clamping and distant cursors', () => {
  for (const [fps, cases] of [[integer, [[1599, 0], [1600, 1], [2880000, 1800]]],
    [fractional, [[1601, 0], [1602, 1], [8008, 5], [2882879, 1799], [2882880, 1800]]]]) {
    for (const [sample, frame] of cases) {
      assert.equal(sampleToFrame(sample, rate, fps, 2000), frame)
      const edge = frameToSample(frame, rate, fps)
      assert.equal(sampleToFrame(edge, rate, fps, 2000), frame)
      if (edge) assert.equal(sampleToFrame(edge - 1, rate, fps, 2000), frame - 1)
    }
  }
  assert.equal(sampleToFrame(-2000, rate, integer, 10), 0)
  assert.equal(sampleToFrame(90071992547409933n, rate, fractional, 10), 9)
  const n = 4_500_000_000
  assert.equal(sampleToFrame(BigInt(n) * 8008n, rate, fractional, 5 * n + 1), 5 * n)
  assert.equal(frameToSample(9007199254740993n, rate, integer), 14411518807585588800n)
  assert.throws(() => sampleToFrame(0.5, rate, integer, 10), RangeError)
})

test('pause and seek cancel old successes and failures without restarting obsolete audio', async () => {
  const requests = [], events = []
  const session = { seek: n => new Promise((resolve, reject) => requests.push({ n, resolve, reject })) }
  const audioBackend = { start: n => events.push(['start', n]), stop: () => events.push(['stop']) }
  const review = createAudioReview({ session, fps: fractional, totalFrames: 60, sampleRate: rate,
    totalSamples: 96000, audioBackend, now: () => 0 })
  const play = review.play()
  const seek = review.seekFrame(5)
  const pause = review.pause()
  assert.deepEqual(requests.map(r => r.n), [0, 5, 5])
  requests[2].resolve(result(5, 4, true))
  assert.deepEqual(await pause, { draft: true, stale: true, playing: false, sample: 8008,
    frame: 5, underruns: 0, revision: 4 })
  requests[0].resolve(result(0, 91))
  requests[1].reject(Error('superseded'))
  await Promise.all([play, seek])
  assert.equal(review.status().revision, 4)
  assert.deepEqual(events, [['stop'], ['stop'], ['stop']])
  const resume = review.play()
  requests[3].resolve(result(5, 5))
  assert.equal((await resume).playing, true)
  const restart = review.seekSample(8010)
  assert.equal(requests[4].n, 5)
  requests[4].resolve(result(5, 6))
  assert.equal((await restart).sample, 8010)
  assert.deepEqual(events.slice(-4), [['stop'], ['start', 8008], ['stop'], ['start', 8010]])
  review.dispose()
  assert.equal(review.status().playing, false)
  assert.deepEqual(events.at(-1), ['stop'])
})

test('playback coalesces pending ticks and counts skipped frames against the actual sample cursor', async () => {
  let now = 0, finish, changed = false, hold = false, revision = 1
  const session = {
    changed: () => changed,
    seek(n) {
      if (hold) return new Promise(resolve => { finish = () => resolve(result(n, revision)) })
      return Promise.resolve(result(n, revision))
    }
  }
  const review = createAudioReview({ session, fps: integer, totalFrames: 60, sampleRate: rate,
    totalSamples: 96000, audioBackend: { start() {}, stop() {} }, now: () => now })
  await review.play()
  now = 500
  hold = true
  const first = review.tick()
  now = 1000
  assert.equal(review.tick(), first)
  finish()
  assert.equal((await first).frame, 15)
  hold = false
  const caughtUp = await review.tick()
  assert.deepEqual(caughtUp, { draft: true, stale: false, playing: true, sample: 48000,
    frame: 30, underruns: 28, revision: 1 })
  changed = true
  revision = 2
  assert.equal((await review.tick()).revision, 2)
  now = 2000
  const end = await review.tick()
  assert.equal(end.frame, 59)
  assert.equal(end.playing, false)
  assert.equal(end.sample, 95999)
})
