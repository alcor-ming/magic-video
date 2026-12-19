import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, parse, relative } from 'node:path'
import { web } from '../../distribution/runtime/recipe.mjs'
import { bundle, physical, validateRoot } from './bundle.mjs'
import { withBrowser } from '../host/cdp.mjs'

const root = dirname(web)
const device = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const marks = Object.freeze({ mode: 'dev-draft', draft: true, watermark: 'DRAFT', deliveryEligible: false })
const staleMark = 'DRAFT · 已过期'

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
  return {
    files: ['show.yaml', 'alignment.yaml', 'layoutOverrides.json'].map(name => join(path, name)),
    overridesFile: join(path, 'layoutOverrides.json'),
    audioId: descriptor.audioId,
  }
}

function compile(python, request) {
  try {
    return JSON.parse(execFileSync(python, ['-B', '-m', 'core.ports.creation.draft'], {
      cwd: root, input: JSON.stringify(request), encoding: 'utf8',
      stdio: 'pipe', timeout: 30000, maxBuffer: 96 << 20
    }))
  } catch (error) {
    throw Error(error.stderr?.trim() || error.message)
  }
}

function managed(options) {
  const { devRoot, directory, work, variant } = options
  if (devRoot) validateRoot(devRoot)
  const base = realpathSync.native(tmpdir())
  const within = relative(base, directory)
  if (directory.split(/[\\/]/).includes('..') || !within || within.startsWith('..') || parse(within).root ||
      !/^magic-draft-[a-zA-Z0-9_-]+$/.test(parse(directory).base) ||
      ![work, variant].every(id => typeof id === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(id) && !device.test(id))) {
    throw Error('dev isolation')
  }
  const folder = join(directory, work, variant)
  physical(parse(directory).root, folder)
  const descriptor = join(folder, 'draft.json')
  return {
    files() {
      const paths = [descriptor, ...['show.yaml', 'alignment.yaml', 'resources.json', 'layoutOverrides.json'].map(name => join(folder, name))]
      try {
        const { assets, audioFile, envelopeFile } = JSON.parse(input(descriptor))
        for (const path of [...Object.values(assets ?? {}), audioFile, envelopeFile]) {
          if (typeof path === 'string' && path.split('/').every(part => part && !/^[.]|[\\:]/.test(part))) {
            paths.push(join(folder, path))
          }
        }
      } catch { /* The descriptor's own signature triggers compilation errors and recovery. */ }
      return paths
    },
    compile: pin => compile(options.python, { ...options, draft_folder: folder, pin }),
  }
}

function staleSnapshot(snapshot, error, managed) {
  return freeze({ ...snapshot, stale: Boolean(error), error, ...(managed && error ? { watermark: staleMark } : {}) })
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
        const { code, bundle, clock } = next
        const snapshot = freeze({ schema: 'DraftSnapshot/v1', buildSeq, ...marks, plan: next.plan })
        current = { snapshot, code, bundle, clock }
        error = undefined
      } catch (failure) {
        if (requested !== buildSeq) return false
        if (!current) throw failure
        error = failure.message
      }
      return true
    },
    snapshot() {
      const { snapshot, code, bundle, clock } = current
      return { code, bundle, clock, snapshot: staleSnapshot(snapshot, error, bundle !== undefined) }
    }
  })
}

async function present(open, { code, snapshot, bundle, clock }, n, inspectAudio, tweakOptions = null) {
  return open(code, snapshot.plan, { opening: false, bundle }, async ({ evaluate, capture, evidence }) => {
    await evaluate("(() => { const badge = document.createElement('strong'); badge.id='draft';" +
      "badge.style.cssText='position:fixed;top:0;left:0;padding:.5vw 1vw;background:#ae0053;" +
      "color:white;font:bold 3vw monospace;z-index:2147483647';badge.textContent=" +
      JSON.stringify(snapshot.stale ? staleMark : 'DRAFT') + "; document.body.append(badge) })()")
    let { png, state } = await capture(n)
    let tweakNodes
    if (tweakOptions?.enabled && state.primarySurface?.kind === 'Page') {
      const { buildTweakOverlayScript } = await import('./tweak-overlay.mjs')
      await evaluate(buildTweakOverlayScript({
        initialOverrides: snapshot.plan.layoutOverrides ?? { schema: 'LayoutOverrides/v1', pages: {} },
        pageId: state.primarySurface.instanceId,
        initialSelect: tweakOptions.select ?? null,
      }))
      tweakNodes = await evaluate(`(() => {
        const root = document.querySelector('#page > .mv-dom-page:not([hidden])')
        if (!root) return []
        return [...new Set([...root.querySelectorAll('[data-node-id]')].filter(el => el.dataset.tweakable !== 'false').map(el => el.dataset.nodeId))]
      })()`)
      const recaptured = await capture(n)
      png = recaptured.png
      state = recaptured.state
    }
    const mediaElements = inspectAudio ? await evaluate("document.querySelectorAll('audio,video').length") : undefined
    if (mediaElements) throw Error('draft host must be silent')
    return freeze({ ...marks, watermark: snapshot.watermark, n: state.n, snapshot,
      stale: snapshot.stale, error: snapshot.error, ...(inspectAudio ? { mediaElements, clock } : {}),
      ...(tweakOptions?.enabled ? { tweakNodes: tweakNodes ?? [] } : {}),
      png: png.toString('base64'), renderer: evidence.gl.renderer, pid: evidence.host.pid })
  })
}

export async function withDraft(options, run) {
  const fixed = Boolean(options.generation)
  const source = fixed ? managed(options) : synthetic(options)
  const inputFiles = fixed ? source.files : () => source.files
  const compileInputs = fixed ? source.compile : () => {
    const [show, alignment] = source.files.slice(0, 2).map(input)
    const layoutOverrides = existsSync(source.overridesFile) ? input(source.overridesFile) : null
    const result = compile(options.python, { show, alignment, audioId: source.audioId, withClock: Boolean(options.audioSync), layoutOverrides })
    return options.audioSync ? result : { plan: result }
  }
  const builds = revisions()
  let modules = []
  let code, compiled, pin, sources, graph, last, frame = 0
  function signature(paths, inspect) {
    return paths.map(path => {
      try { return inspect(path) } catch { return 'unavailable' }
    }).join(',')
  }
  const inputSignature = () => JSON.stringify(inputFiles().map(file => [file, signature([file], syntheticStamp)]))
  const version = () => inputSignature() + ',' + signature(modules, moduleStamp)
  async function rebuild() {
    const inputKey = inputSignature()
    const moduleKey = signature(modules, moduleStamp)
    let next, bundleCode = code, paths = modules, nextGraph = graph
    const accepted = await builds.build(async () => {
      next = inputKey === sources ? compiled : compileInputs(pin)
      if (fixed && !options.devRoot) {
        bundleCode = next.code
        nextGraph = moduleKey
      } else if (!code || moduleKey !== graph) {
        const result = await bundle()
        paths = result.paths
        nextGraph = paths.map(moduleStamp).join(',')
        if (signature(modules, moduleStamp) !== moduleKey) throw Error('source changed during build')
        bundleCode = result.code
      }
      if (inputSignature() !== inputKey) throw Error('draft inputs changed during build')
      return { ...next, code: bundleCode }
    })
    if (!accepted) return
    if (!builds.snapshot().snapshot.stale) {
      modules = paths
      code = bundleCode
      graph = nextGraph
      sources = inputKey
      pin = next.pin
      compiled = next
      last = inputKey + ',' + graph
    } else {
      last = inputKey + ',' + moduleKey
    }
  }
  await rebuild()
  return withBrowser(async open => {
    let displayed, rejected, request = 0
    async function seek(n = frame) {
      const id = ++request
      for (;;) {
        if (version() !== last) await rebuild()
        if (id !== request) throw Error('superseded draft seek')
        let pending = builds.snapshot()
        let result
        const fallback = error => ({ ...displayed, snapshot: staleSnapshot(displayed.snapshot, error, fixed) })
        try {
          if (rejected?.seq === pending.snapshot.buildSeq) pending = fallback(pending.snapshot.error ?? rejected.error)
          const tweakOpts = options.tweak ? { enabled: true, select: options.tweakNode ?? null } : null
          result = await present(open, pending, n, fixed || options.audioSync, tweakOpts)
        } catch (error) {
          if (id !== request || !displayed || (!fixed && n !== frame) ||
              pending.snapshot.buildSeq === displayed.snapshot.buildSeq) throw error
          if (fixed) rejected = { seq: pending.snapshot.buildSeq, error: error.message }
          pending = fallback(error.message)
          const tweakOpts = options.tweak ? { enabled: true, select: options.tweakNode ?? null } : null
          result = await present(open, pending, n, fixed || options.audioSync, tweakOpts)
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
