import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { browserRecipe, checkBrowser, web, withModules } from '../../../distribution/runtime/recipe.mjs'
import { withBrowser } from '../../../web/host/cdp.mjs'

async function doctor(receipt) {
  const recipe = browserRecipe()
  checkBrowser(recipe)
  const lock = JSON.parse(readFileSync(join(web, 'package-lock.json'))).packages
  const versions = {}
  for (const name of ['three', 'esbuild', '@esbuild/' + recipe.target]) {
    const version = lock['node_modules/' + name]?.version
    if (!version || receipt[name] !== version) throw Error('requires ' + name + '@' + version)
    versions[name] = version
  }
  const modules = process.env.MAGIC_VIDEO_R_NODE_MODULES || join(web, 'node_modules')
  if (existsSync(modules) || process.env.MAGIC_VIDEO_R_NODE_MODULES) await withModules(async () => {})
  return { browser: recipe.version, backend: recipe.backend, versions, prebuilt: true }
}

async function review({ code, plan, frames, check, bundle }) {
  return withBrowser(open => open(code, plan, { opening: check, bundle }, async ({ capture, evaluate, evidence }) => {
    let opening = 0
    if (check) {
      opening = await evaluate('(async () => { let n = 0; for (; n < ' + plan.frames +
        ' && BigInt(n)*' + plan.fps.q + 'n < 2n*' + plan.fps.p + 'n; n++) await bridge.seek(n); return n })()')
    }
    const images = []
    for (const n of frames) {
      const { png, state } = await capture(n)
      const sha256 = createHash('sha256').update(png).digest('hex')
      images.push({ n, sha256, layout: state.layout, surface: state.primarySurface,
        png: check ? undefined : png.toString('base64') })
    }
    return { images, opening, gpu: evidence.gl.renderer }
  }))
}

try {
  const request = JSON.parse(readFileSync(0, 'utf8'))
  console.log(JSON.stringify(request.doctor ? await doctor(request.doctor) : await review(request)))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
