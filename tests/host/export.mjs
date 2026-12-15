import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { bundle } from '../../web/build/bundle.mjs'
import { withBrowser } from '../../web/host/cdp.mjs'

export const frames = [0, 209, 210, 269, 270, 359]
export const example = resolve(import.meta.dirname, '../../packs/public/examples/lantern-contract')

export function fixture() {
  const output = execFileSync('python3', ['-B', '-m', 'core.domain.timeline', join(example, 'show.yaml'),
    join(example, 'alignment.yaml'), 'synth-v1'], { cwd: resolve(import.meta.dirname, '../..') })
  return JSON.parse(output)
}

if (import.meta.main) {
  const directory = process.argv[2]
  if (!directory) throw Error('usage: node tests/host/export.mjs OUTPUT_DIRECTORY [--diagnostics]')
  mkdirSync(directory, { recursive: true })
  const { code } = await bundle()
  const plan = fixture()
  await withBrowser(async open => {
    for (const frame of frames) {
      await open(code, plan, { diagnostics: process.argv.includes('--diagnostics') }, async ({ capture, evidence }) => {
        const { png } = await capture(frame)
        const path = join(directory, `${frame}.png`)
        writeFileSync(path, png, { flag: 'wx' })
        if (frame === 0) writeFileSync(join(directory, 'gpu.json'), JSON.stringify(evidence, null, 2), { flag: 'wx' })
        console.log(path)
      })
    }
  })
}
