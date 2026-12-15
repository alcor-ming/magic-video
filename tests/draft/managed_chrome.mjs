import assert from 'node:assert/strict'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createAudioReview } from '../../web/dev/audio-sync.mjs'
import { withDraft } from '../../web/dev/session.mjs'
import { decodePNG } from '../host/png.mjs'

const [directory, works, generation, python, replacement] = process.argv.slice(2)
const folder = join(directory, 'sample/wide')
const show = join(folder, 'show.yaml'), resources = join(folder, 'resources.json')
const source = readFileSync(show, 'utf8'), spec = JSON.parse(readFileSync(resources, 'utf8'))
const pixels = image => decodePNG(Buffer.from(image.png, 'base64')).rgba

await withDraft({ directory, works, generation, python, work: 'sample', variant: 'wide' }, async session => {
  const first = await session.seek(24)
  assert.equal(first.n, 24)
  assert.equal(first.mediaElements, 0)
  assert.match(first.renderer, /ANGLE Metal Renderer:|Direct3D11/)
  assert.equal(first.snapshot.schema, 'DraftSnapshot/v1')
  for (const item of [first, first.snapshot]) {
    assert.equal(item.draft, true)
    assert.equal(item.deliveryEligible, false)
    assert.equal(item.watermark, 'DRAFT')
  }
  assert.deepEqual(first.snapshot.plan.stage.actions['host.handR'].span, [0, 90])
  assert.equal(first.snapshot.plan.captions[0].runs[1].highlightFrame, 45)

  const drive = createAudioReview({ session: { ...session, seek: async n => {
    const image = await session.seek(n)
    assert.equal(image.mediaElements, 0)
    return image
  } }, totalFrames: first.snapshot.plan.frames, fps: first.snapshot.plan.fps, sampleRate: first.clock.sampleRate,
    totalSamples: first.clock.samples, audioBackend: { start() {}, stop() {} }, now: () => 0 })
  assert.equal((await drive.seekSample(38400)).frame, 24)
  assert.equal((await drive.seekFrame(15)).sample, 24000)
  assert.equal((await drive.seekFrame(24)).revision, 1)
  drive.dispose()

  async function edit(path, text, prior) {
    writeFileSync(path, text)
    assert.equal(session.changed(), true)
    const next = await session.seek()
    assert.equal(next.pid, first.pid)
    assert.equal(next.n, 24)
    assert.equal(next.mediaElements, 0)
    assert.equal(next.stale, false)
    assert.ok(next.snapshot.buildSeq > prior.snapshot.buildSeq)
    assert.ok(!pixels(next).equals(pixels(prior)))
    return next
  }

  const night = await edit(show, source.replaceAll('fovY: 32', 'fovY: 42'), first)
  const newSpec = JSON.stringify({ ...spec, texts: { ...spec.texts, opening: 'BBBBBB' } })
  const text = await edit(resources, newSpec, night)
  const image = await edit(join(folder, 'assets/actor.png'), readFileSync(replacement), text)
  const belowWatermark = 1920 * 4 * 120

  writeFileSync(resources, JSON.stringify({ ...spec, illegal: true }))
  const stale = await session.seek()
  assert.equal(stale.stale, true)
  assert.equal(stale.watermark, 'DRAFT · 已过期')
  assert.equal(stale.snapshot.watermark, stale.watermark)
  assert.match(stale.error, /invalid-resources/)
  assert.equal(stale.snapshot.buildSeq, image.snapshot.buildSeq)
  assert.ok(pixels(stale).subarray(belowWatermark).equals(pixels(image).subarray(belowWatermark)))
  assert.ok(!pixels(stale).subarray(0, belowWatermark).equals(pixels(image).subarray(0, belowWatermark)))

  writeFileSync(resources, newSpec)
  const restored = await session.seek()
  assert.equal(restored.stale, false)
  assert.ok(pixels(restored).equals(pixels(image)))
  const alignment = join(folder, 'alignment.yaml')
  const oldAlignment = readFileSync(alignment, 'utf8')
  const aligned = await edit(alignment, oldAlignment.replaceAll('72000', '24000'), restored)
  assert.equal(aligned.snapshot.plan.captions[0].runs[1].highlightFrame, 15)

  renameSync(show, show.replace('show.yaml', 'SHOW.YAML'))
  const badName = await session.seek()
  assert.equal(badName.stale, true)
  renameSync(show.replace('show.yaml', 'SHOW.YAML'), show)
  assert.equal((await session.seek()).stale, false)
  console.log(JSON.stringify(first.snapshot))
})
