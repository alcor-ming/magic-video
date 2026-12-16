import { createRequire } from 'node:module'
import { join, relative, resolve, sep } from 'node:path'
import { web, withModules } from '../../distribution/runtime/recipe.mjs'

const entry = join(web, 'host/entry.mjs')
const addon = 'examples/jsm/geometries/RoundedBoxGeometry.js'
const main = 'build/three.module.js'
const core = 'build/three.core.js'
const loader = 'examples/jsm/loaders/GLTFLoader.js'
const decoder = 'examples/jsm/libs/meshopt_decoder.module.js'
const helpers = ['BufferGeometryUtils','SkeletonUtils'].map(name=>'examples/jsm/utils/'+name+'.js')
export const threeFiles = Object.freeze([main,core,addon,loader,decoder,...helpers])

export function threeEdge(root, importer, path) {
  const from = normalized(relative(root,importer))
  if (path === 'three' && (importer === entry || [addon,loader,...helpers].includes(from))) return join(root,main)
  if (from === main && path === './three.core.js') return join(root,core)
  if (from === loader) {
    for (const file of helpers) if (path === file.replace('examples/jsm/','../')) return join(root,file)
  }
  if (importer === entry) {
    for (const file of [addon,loader,decoder]) {
      if (path === file.replace('examples/jsm/','three/addons/')) return join(root,file)
    }
  }
}

const normalized = path => path.split(sep).join('/')

export function verifyGraph(meta, root, stageOnly = false) {
  const files = stageOnly ? [main,core,addon] : threeFiles
  const found = new Set()
  for (const [input, info] of Object.entries(meta.inputs)) {
    const path = normalized(relative(root, resolve(web, input)))
    if (/^(node:|esbuild)|(?:^|\/)(?:compile\/node|render\/bundle|build\/bundle)\.mjs$/.test(normalized(input))) {
      throw Error('Node entry in browser bundle: ' + input)
    }
    if (/[?#]/.test(input)) throw Error(`module alias: ${input}`)
    if (!path.startsWith('../') && !/^[A-Z]:/i.test(path)) {
      if (!files.includes(path) || found.has(path)) throw Error(`unexpected Three module: ${input}`)
      found.add(path)
    } else if (/(^|\/)(three|three[.\-][^/]*|node_modules)(\/|$)/i.test(normalized(input))) {
      throw Error(`duplicate Three or undeclared package: ${input}`)
    }
    for (const edge of info.imports) {
      if (edge.external || !Object.hasOwn(meta.inputs, edge.path)) throw Error(`external dependency: ${edge.path}`)
    }
  }
  if (found.size !== files.length) throw Error('incomplete Three module graph')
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
          const allowed = threeEdge(root,importer,path)
          if (allowed) return {path:allowed}
          if (threeFiles.some(file=>importer===join(root,file))) throw Error('undeclared Three import '+path)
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
