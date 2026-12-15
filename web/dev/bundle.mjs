import { lstatSync, readdirSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, parse, resolve, sep } from 'node:path'
import { web, withModules } from '../../distribution/runtime/recipe.mjs'
import { verifyGraph } from '../build/bundle.mjs'

const root = dirname(web)
const entry = join(web, 'host/entry.mjs')

export function physical(base, path) {
  let current = base
  for (const name of path.slice(base.length).split(sep).filter(Boolean)) {
    if (!readdirSync(current).includes(name)) throw Error('draft path collision')
    current = join(current, name)
    if (lstatSync(current).isSymbolicLink()) throw Error('draft symlink')
  }
  if (realpathSync.native(path) !== path) throw Error('unsafe draft path')
}

export function validateRoot(devRoot) {
  if (!devRoot || devRoot.split(/[\\/]/).includes('..') || resolve(devRoot) !== root) throw Error('dev isolation')
  physical(parse(root).root, root)
}

export function bundle() {
  return withModules(async modules => {
    const esbuild = createRequire(import.meta.url)(join(modules, 'esbuild'))
    const three = join(modules, 'three')
    const main = join(three, 'build/three.module.js')
    const core = join(three, 'build/three.core.js')
    const addon = join(three, 'examples/jsm/geometries/RoundedBoxGeometry.js')
    const locked = new Set([main, core, addon])

    function checked(path, runtime = false) {
      if (runtime) {
        if (!locked.has(path)) throw Error('unexpected Three module')
        physical(modules, path)
      } else {
        if (!path.startsWith(root + sep) || path.startsWith(three + sep)) throw Error('outside devRoot')
        physical(root, path)
      }
      const info = lstatSync(path)
      if (!info.isFile() || info.nlink !== 1) throw Error('unsafe draft module')
      return { path }
    }

    const plugin = { name: 'draft-isolation', setup(build) {
      build.onResolve({ filter: /.*/ }, ({ path, importer, kind }) => {
        if (kind === 'entry-point') return checked(entry)
        if (path === 'three' && [entry, addon].includes(importer)) return checked(main, true)
        if (path === 'three/addons/geometries/RoundedBoxGeometry.js' && importer === entry) return checked(addon, true)
        if (importer === main && path === './three.core.js') return checked(core, true)
        if (locked.has(importer) || !/^\.\.?\//.test(path) || /[?#\\]|(^|\/)(three|node_modules)(\/|$)/i.test(path)) {
          throw Error(`undeclared import ${path}`)
        }
        return checked(resolve(dirname(importer), path))
      })
    } }
    try {
      const result = await esbuild.build({ absWorkingDir: web, entryPoints: [entry], format: 'esm',
        platform: 'browser', bundle: true, write: false, minify: true, metafile: true,
        logLevel: 'silent', plugins: [plugin] })
      verifyGraph(result.metafile, three)
      const paths = []
      for (const name of Object.keys(result.metafile.inputs)) {
        const path = resolve(web, name)
        checked(path, locked.has(path))
        if (!locked.has(path)) paths.push(path)
      }
      return { code: result.outputFiles[0].text, paths }
    } finally {
      await esbuild.stop()
    }
  })
}
