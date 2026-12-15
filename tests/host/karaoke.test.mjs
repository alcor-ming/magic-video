import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { bundle } from '../../web/build/bundle.mjs'
import { withBrowser } from '../../web/host/cdp.mjs'
import { decodePNG } from './png.mjs'

const font = execFileSync('python3', ['-B', '-c',
  'from tests.admission.font_fixture import square_font; import sys; sys.stdout.buffer.write(square_font())'])
const uri = 'asset://work/square'
const pack = { schema: 'StageBundle/v1', resources: { schema: 'ShowResources/v1',
  fonts: { bold: { uri, family: 'Paper Square', weight: 700 } },
  speakers: { mei: { displayName: 'A', accent: '#117755' } } },
assets: { [uri]: { kind: 'font', base64: font.toString('base64') } } }

function karaoke() {
  // 0.99 s and 1.00 s both round to 30 frames. Only the second pause resets the plate.
  return JSON.parse(execFileSync('python3', ['-B', '-c', `
import json
from tests.contract.test_karaoke import INTEGER, compile_lines, cue
rows = [cue("a", 0, "A", 1500), cue("b", 2990, "B", 560), cue("c", 5000, "A", 4050),
        cue("d", 10500, "A", 1000, "lin")]
rows[0]["chars"].append(dict(c="B", aligned=True, start=1500, end=1550))
rows[0]["end"] = 1550
show = INTEGER.replace("side: left", "side: left, hold: 10.5")
plan, _ = compile_lines(*rows, show=show, visible=["a", "b", "c"])
print(json.dumps(dict(plan, titles=[]), default=dict))
`]))
}

test('offline custom font, karaoke, independent plate and exact seek replay', async () => {
  const { code } = await bundle()
  const plan = karaoke()
  const options = { bundle: pack, opening: false }
  await withBrowser(async open => {
    await open(code, plan, options, async ({ capture, evaluate }) => {
      const first = await capture(0)
      const colors = '[...document.querySelectorAll("#line span")].map(x => getComputedStyle(x).color)'
      assert.deepEqual(await evaluate(colors), ['rgb(42, 26, 16)', 'rgb(107, 90, 72)'])
      assert.equal(first.state.speakerPlate.progress, 0)
      assert.deepEqual(await evaluate(`(() => {
        const line = document.querySelector('#line'), style = getComputedStyle(line)
        const run = getComputedStyle(line.firstChild)
        return [style.fontSize, style.whiteSpace, style.fontSynthesis, style.backgroundColor,
          run.padding, run.backgroundColor, [...document.fonts][0].status, getComputedStyle(document.querySelector('.plate')).transform]
      })()`), ['76px', 'nowrap', 'none', 'rgb(251, 243, 226)', '0px', 'rgba(0, 0, 0, 0)', 'loaded',
        'matrix(0.9, 0, 0, 0.9, 0, 14)'])
      const read = await capture(45)
      assert.equal(read.state.caption.runs[1].highlighted, true)
      assert.deepEqual(await evaluate(colors), ['rgb(42, 26, 16)', 'rgb(42, 26, 16)'])
      assert.ok(await evaluate(`document.querySelector('.plate').getBoundingClientRect().bottom <
        document.querySelector('#line').getBoundingClientRect().top`))
      const again = await capture(0)
      assert.ok(decodePNG(first.png).rgba.equals(decodePNG(again.png).rgba))
      for (const [frame, opacity] of [[75, 1], [90, 1], [120, null], [150, 0], [153, .5], [156, 1],
        [270, 1], [310, 1], [315, null]]) {
        const { state } = await capture(frame)
        assert.equal(state.speakerPlate?.opacity ?? null, opacity)
        assert.equal(await evaluate("document.querySelector('.plate')?.style.opacity ?? null"),
          opacity === null ? null : String(opacity))
      }
    })
    const small = { ...plan, width: 480, height: 270 }
    await open(code, small, options, async ({ capture, evaluate }) => {
      await capture(0)
      assert.equal(await evaluate("getComputedStyle(document.querySelector('#line')).fontSize"), '19px')
    })
    plan.captions[0].runs[0].text = 'C'
    await assert.rejects(open(code, plan, options, ({ capture }) => capture(0)), /system fallback/)
    await open(code, plan, { ...options, bundle: { ...pack, resources: { ...pack.resources, fonts: {} } } },
      async ({ capture, evaluate }) => {
        const { state } = await capture(210)
        assert.equal(state.captionContext.hideSpeakerPlate, true)
        assert.equal(state.speakerPlate, null)
        assert.equal(await evaluate("document.querySelector('.plate')"), null)
      })
  })
})
