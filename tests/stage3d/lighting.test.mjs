import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { withBrowser } from '../../web/host/cdp.mjs'
import { decodePNG } from '../host/png.mjs'
import { pack } from '../performance/windows_j15_pack.mjs'
import { faceBounds, luminance } from './photometry.mjs'
import { moods } from './review.mjs'
import { slice } from './slice.mjs'

function region(image, [left, top, right, bottom]) {
  const sums = [0, 0, 0]
  let light = 0
  for (let row = top; row < bottom; row++) {
    for (let column = left; column < right; column++) {
      const pixel = image.pixel(column, row)
      light += luminance(pixel)
      for (let index = 0; index < 3; index++) sums[index] += pixel[index]
    }
  }
  const count = (right - left) * (bottom - top)
  return { rgb: sums.map(sum => +(sum / count).toFixed(1)), linearY: light / count }
}

async function dimLights({ capture }) {
  for (const mood of moods) {
    const samples = []
    for (const lightScale of [1, .3, .1, .06, 0]) {
      const { state, png } = await capture(60, { calibration: true, mood, lightScale })
      const image = decodePNG(png)
      const { projection } = state
      const [center, height] = projection.chart[1].map(Math.round)
      samples.push({ lightScale, face: region(image, faceBounds(projection)),
        white: region(image, [center - 24, height - 24, center + 24, height + 24]),
        dress: region(image, [780, 550, 860, 610]) })
    }
    console.log('J5 light response', mood, JSON.stringify(samples))
    for (const roi of ['face', 'white', 'dress']) {
      const levels = samples.map(sample => sample[roi].linearY)
      assert.ok(levels.slice(1).every((level, index) => level < levels[index]), `${mood} ${roi} monotonic`)
      assert.equal(levels.at(-1), 0, `${mood} ${roi} lights off`)
      assert.ok(Math.abs(levels[3] / levels[2] - .6) < .04, `${mood} ${roi} linear at low illumination`)
      assert.ok(levels[3] < .1 * levels[0], `${mood} ${roi} no floor`)
    }
  }
}

async function isolateContact({ capture }) {
  for (const ambientIntensity of [0, 2.2]) {
    const options = { shot: 'shadow', ambientIntensity }
    const { state, png } = await capture(0, { ...options, contact: false })
    const bare = decodePNG(png), shaded = decodePNG((await capture(0, { ...options, contact: true })).png)
    if (!ambientIntensity) assert.ok(shaded.rgba.equals(bare.rgba), 'contact changed direct-only RGBA')
    for (const foot of state.feet) {
      const [column, row] = foot.map(Math.round)
      const lit = [column - 20, row - 8, column + 20, row - 3]
      const shadow = [column - 20, row + 3, column + 20, row + 8]
      if (!ambientIntensity) {
        assert.ok(region(bare, lit).linearY > .05)
        assert.equal(region(bare, shadow).linearY, 0)
      } else {
        for (const bounds of [lit, shadow]) {
          assert.ok(region(shaded, bounds).linearY < region(bare, bounds).linearY, 'contact must affect ambient')
        }
      }
    }
  }
}

test('J4 J5 replay isolated offline package with controlled lighting', async context => {
  const directory = mkdtempSync(join(tmpdir(), 'lantern-light-'))
  context.after(() => rmSync(directory, { recursive: true, force: true }))
  await pack(directory, await slice())
  const { portable } = await import(pathToFileURL(join(directory, 'run-j15.mjs')))
  const read = name => readFileSync(join(directory, name), 'utf8')
  const plan = { width: 1920, height: 1080, paper: JSON.parse(read('j4-paper.json')), frames: 210, fps: { p: 30, q: 1 } }
  await withBrowser(async open => {
    await context.test('J5 face and chart follow all lights down to zero', () =>
      portable().open(open, { review: true }, dimLights))
    await context.test('J4 contacts preserve lit and black ground without ambient', () =>
      open(read('j4.mjs'), plan, {}, isolateContact))
  })
})
