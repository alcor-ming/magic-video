import { createRequire } from 'node:module'
import { join, relative, resolve, sep } from 'node:path'
import { web, withModules } from '../../distribution/runtime/recipe.mjs'

const entry = join(web, 'host/entry.mjs')
const addon = 'examples/jsm/geometries/RoundedBoxGeometry.js'
const main = 'build/three.module.js'
const core = 'build/three.core.js'
const normalized = path => path.split(sep).join('/')

export function verifyGraph(meta, root) {
  const found = new Set()
  for (const [input, info] of Object.entries(meta.inputs)) {
    const path = normalized(relative(root, resolve(web, input)))
    if (/^(node:|esbuild)|(?:^|\/)(?:compile\/node|render\/bundle|build\/bundle)\.mjs$/.test(normalized(input))) {
      throw Error('Node entry in browser bundle: ' + input)
    }
    if (/[?#]/.test(input)) throw Error(`module alias: ${input}`)
    if (!path.startsWith('../') && !/^[A-Z]:/i.test(path)) {
      if (![main, core, addon].includes(path) || found.has(path)) throw Error(`unexpected Three module: ${input}`)
      found.add(path)
    } else if (/(^|\/)(three|three[.\-][^/]*|node_modules)(\/|$)/i.test(normalized(input))) {
      throw Error(`duplicate Three or undeclared package: ${input}`)
    }
    for (const edge of info.imports) {
      if (edge.external || !Object.hasOwn(meta.inputs, edge.path)) throw Error(`external dependency: ${edge.path}`)
    }
  }
  if (found.size !== 3) throw Error('incomplete Three module graph')
  const outputs = Object.values(meta.outputs)
  if (outputs.length !== 1 || outputs[0].imports.length) throw Error('expected one self-contained ESM output')
}

export async function bundle() {
  return withModules(async modules => {
    const esbuild = createRequire(import.meta.url)(join(modules, 'esbuild'))
    const root = join(modules, 'three')
    const plugin = {
      name: 'locked-runtime',
      setup(build) {
        build.onResolve({ filter: /.*/ }, ({ path, importer, kind }) => {
          if (kind === 'entry-point') return { path: entry }
          if (path === 'three' && [entry, join(root, addon)].includes(importer)) return { path: join(root, main) }
          if (path === 'three/addons/geometries/RoundedBoxGeometry.js' && importer === entry) {
            return { path: join(root, addon) }
          }
          if (importer === join(root, main) && path === './three.core.js') return { path: join(root, core) }
          if (!/^\.\.?\//.test(path) || /[?#]|(^|\/)(three|node_modules)(\/|$)/i.test(path)) {
            throw Error(`undeclared import ${path} from ${importer}`)
          }
        })
      }
    }
    try {
      const result = await esbuild.build({ absWorkingDir: web, entryPoints: [entry], format: 'esm',
        platform: 'browser', bundle: true, write: false, minify: true, metafile: true,
        logLevel: 'silent', plugins: [plugin] })
      verifyGraph(result.metafile, root)
      return { code: result.outputFiles[0].text, meta: result.metafile, root }
    } finally {
      await esbuild.stop()
    }
  })
}
