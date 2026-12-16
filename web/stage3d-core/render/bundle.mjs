import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { withModules, web } from '../../../distribution/runtime/recipe.mjs'
import { verifyGraph } from '../../build/bundle.mjs'
import { compilePaper } from '../compile/paper.mjs'

export function bundleStage(entry, image, art, attachment) {
  return withModules(async modules => {
    const root = join(modules, 'three')
    const main = join(root, 'build/three.module.js')
    const addon = join(root, 'examples/jsm/geometries/RoundedBoxGeometry.js')
    const esbuild = createRequire(import.meta.url)(join(modules, 'esbuild'))
    const THREE = await import(pathToFileURL(main))
    function encode(source, spec) {
      const paper = compilePaper(THREE, source, spec)
      const mips = paper.mips.map(({ width, height, data }) => ({ width, height, data: Buffer.from(data).toString('base64') }))
      return { ...paper, mips }
    }
    const paper = encode(image, art)
    if (attachment) paper.attachment = { ...encode(attachment.image, attachment.art), origin: attachment.origin }
    const locked = { name: 'stage-runtime', setup(build) {
      build.onResolve({ filter: /^three$/ }, () => ({ path: main }))
      build.onResolve({ filter: /^three\/addons\/geometries\/RoundedBoxGeometry\.js$/ }, () => ({ path: addon }))
    } }
    try {
      const result = await esbuild.build({ absWorkingDir: web, entryPoints: [entry], bundle: true, format: 'esm',
        platform: 'browser', write: false, metafile: true, minify: true, logLevel: 'silent', plugins: [locked] })
      verifyGraph(result.metafile, root, true)
      return { code: result.outputFiles[0].text, paper }
    } finally {
      await esbuild.stop()
    }
  })
}
