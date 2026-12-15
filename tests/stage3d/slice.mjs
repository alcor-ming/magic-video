import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { bundleStage } from '../../web/stage3d-core/render/bundle.mjs'
import { settings } from '../../web/stage3d-core/camera/optics.mjs'
import { articulate } from '../../packs/public/assets/lantern/sleeve.mjs'
import { admit } from './export_checkpoint1.mjs'

export const root = resolve(import.meta.dirname,'../..')
const example = join(root,'packs/public/examples/lantern-slice')

export function compile() {
  return JSON.parse(execFileSync('python3',['-B','-m','core.domain.timeline',
    join(example,'show.yaml'),join(example,'alignment.yaml'),'lantern-48k'],{ cwd:root }))
}

export async function slice(plan = compile()) {
  const { image, art } = admit()
  const { body, sleeve } = articulate(image,art)
  const { code, paper } = await bundleStage(join(example,'entry.mjs'),body,art,sleeve)
  return { plan, code, paper, quality: settings, open(browser, options, visit) {
    return browser(code,plan,{ paper, quality: settings, ...options },visit)
  } }
}
