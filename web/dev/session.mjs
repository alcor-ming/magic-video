import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, parse, relative } from 'node:path'
import { web } from '../../distribution/runtime/recipe.mjs'
import { bundle, physical, validateRoot } from './bundle.mjs'
import { withBrowser } from '../host/cdp.mjs'

const root = dirname(web)
const device = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const marks = Object.freeze({ mode: 'dev-draft', draft: true, watermark: 'DRAFT', deliveryEligible: false })

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze)
    Object.freeze(value)
  }
  return value
}

function stamp(path) {
  const info = lstatSync(path, { bigint: true })
  if (!info.isFile() || info.nlink !== 1n || realpathSync.native(path) !== path) throw Error('unsafe draft input')
  return [info.ino, info.mtimeNs, info.size].join('/')
}

function moduleStamp(file) {
  physical(root, file)
  return stamp(file)
}

function syntheticStamp(file) {
  physical(parse(file).root, file)
  return stamp(file)
}

function input(file) {
  syntheticStamp(file)
  return readFileSync(file, 'utf8')
}

function synthetic({ devRoot, directory, work, variant }) {
  validateRoot(devRoot)
  const base = realpathSync.native(tmpdir())
  if (directory.split(/[\\/]/).includes('..') || dirname(directory) !== base ||
      !/^magic-synthetic-[a-zA-Z0-9_-]+$/.test(relative(base, directory)) ||
      ![work, variant].every(id => typeof id === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(id) && !device.test(id))) {
    throw Error('dev isolation')
  }
  physical(parse(directory).root, directory)
  const path = join(directory, work, variant)
  const descriptor = JSON.parse(input(join(path, 'synthetic.json')))
  if (descriptor.schema !== 'SyntheticWork/v1' || !descriptor.audioId) throw Error('expected synthetic work')
  return { files: ['show.yaml', 'alignment.yaml'].map(name => join(path, name)), audioId: descriptor.audioId }
}

function compile(python, files, audioId) {
  const [show, alignment] = files.map(input)
  try {
    return JSON.parse(execFileSync(python, ['-B', '-m', 'core.ports.creation.draft'], {
      cwd: root, input: JSON.stringify({ show, alignment, audioId }), encoding: 'utf8',
      stdio: 'pipe', timeout: 10000, maxBuffer: 8 << 20
    }))
  } catch (error) {
    throw Error(error.stderr?.trim() || error.message)
  }
}

export function revisions() {
  let requested = 0
  let current
  let error
  return Object.freeze({
    async build(make) {
      const buildSeq = ++requested
      try {
        const next = await make()
        if (requested !== buildSeq) return false
        current = freeze({ schema: 'DraftSnapshot/v1', buildSeq, ...marks, plan: next.plan, code: next.code })
        error = undefined
      } catch (failure) {
        if (requested !== buildSeq) return false
        if (!current) throw failure
        error = failure.message
      }
      return true
    },
    snapshot() {
      const { code, ...snapshot } = current
      return { code, snapshot: freeze({ ...snapshot, stale: Boolean(error), error }) }
    }
  })
}

async function present(open, { code, snapshot }, n) {
  return open(code, snapshot.plan, { opening: false }, async ({ evaluate, capture, evidence }) => {
    await evaluate("(() => { const badge = document.createElement('strong'); badge.id='draft';" +
      "badge.style.cssText='position:fixed;top:0;left:0;padding:.5vw 1vw;background:#ae0053;" +
      "color:white;font:bold 3vw monospace;z-index:2147483647';badge.textContent=" +
      JSON.stringify(snapshot.stale ? 'DRAFT · 已过期' : 'DRAFT') + "; document.body.append(badge) })()")
    const { png, state } = await capture(n)
    return freeze({ ...marks, n: state.n, snapshot, stale: snapshot.stale, error: snapshot.error,
      png: png.toString('base64'), renderer: evidence.gl.renderer, pid: evidence.host.pid })
  })
}

export async function withDraft(options, run) {
  const { files, audioId } = synthetic(options)
  const builds = revisions()
  let modules = []
  let code, plan, sources, graph, last, frame = 0
  function signature(paths, inspect) {
    return paths.map(path => {
      try { return inspect(path) } catch { return 'unavailable' }
    }).join(',')
  }
  const version = () => signature(files, syntheticStamp) + ',' + signature(modules, moduleStamp)
  async function rebuild() {
    const inputKey = signature(files, syntheticStamp)
    const moduleKey = signature(modules, moduleStamp)
    let next, bundleCode = code, paths = modules, nextGraph = graph
    const accepted = await builds.build(async () => {
      next = inputKey === sources ? plan : compile(options.python, files, audioId)
      if (!code || moduleKey !== graph) {
        const result = await bundle()
        paths = result.paths
        nextGraph = paths.map(moduleStamp).join(',')
        if (signature(modules, moduleStamp) !== moduleKey) throw Error('source changed during build')
        bundleCode = result.code
      }
      return { code: bundleCode, plan: next }
    })
    if (!accepted) return
    if (!builds.snapshot().snapshot.stale) {
      modules = paths
      code = bundleCode
      graph = nextGraph
      sources = inputKey
      plan = next
      last = inputKey + ',' + graph
    } else {
      last = inputKey + ',' + moduleKey
    }
  }
  await rebuild()
  return withBrowser(async open => {
    let displayed, request = 0
    async function seek(n = frame) {
      const id = ++request
      for (;;) {
        if (version() !== last) await rebuild()
        if (id !== request) throw Error('superseded draft seek')
        let pending = builds.snapshot()
        let result
        try {
          result = await present(open, pending, n)
        } catch (error) {
          if (!displayed || n !== frame || pending.snapshot.buildSeq === displayed.snapshot.buildSeq) throw error
          pending = { code: displayed.code, snapshot: freeze({ ...displayed.snapshot, stale: true, error: error.message }) }
          result = await present(open, pending, n)
        }
        if (id !== request) throw Error('superseded draft seek')
        if (version() !== last) continue
        if (!pending.snapshot.stale) displayed = pending
        frame = n
        return result
      }
    }
    return run(Object.freeze({ seek, changed: () => version() !== last }))
  })
}
