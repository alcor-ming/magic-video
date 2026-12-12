import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { resources } from '../../packs/public/examples/lantern-contract/resources.mjs'
import { createContext } from '../stage3d-core/contract/context.mjs'
import { evaluateFrame, checkOpening } from '../stage3d-core/evaluate/frame.mjs'
import { inspectContext } from './gpu.mjs'
import { layers, stampWorld } from './layers.mjs'
import { installSync } from './sync.mjs'

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze)
    Object.freeze(value)
  }
  return value
}

function fence(gl) {
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
  gl.flush()
  const until = performance.now() + 4000
  return new Promise((resolve, reject) => {
    function poll() {
      const status = gl.clientWaitSync(sync, 0, 0)
      if (status === gl.TIMEOUT_EXPIRED && performance.now() < until) return setTimeout(poll, 1)
      gl.deleteSync(sync)
      if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) resolve()
      else reject(Error('GPU fence failed or timed out'))
    }
    poll()
  })
}

window.mount = async function mount(plan, { diagnostics = false, reserved = [], opening = true } = {}) {
  const root = document.querySelector('main')
  if (root.dataset.compositionId) throw Error('composition already mounted')
  if (plan.schema !== 'ShowPlan/v1') throw Error('expected ShowPlan/v1')
  freeze(plan)
  const bindings = { ...resources }
  for (const [name, asset] of Object.entries(plan.assets)) {
    if (!Object.hasOwn(bindings, name)) throw Error(`missing ${asset.kind} resource ${name}`)
    if (asset.kind === 'page') bindings[name] = { ...bindings[name], inputs: { reserved } }
  }
  freeze(bindings)
  root.dataset.compositionId = plan.id
  const { canvas, compose } = layers(root, plan, bindings, diagnostics)
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: true })
  if (!gl) throw Error('WebGL2 unavailable for stage')
  let lost = false
  canvas.addEventListener('webglcontextlost', () => { lost = true })
  const gpu = inspectContext(gl)
  const { context, verify } = createContext(THREE, RoundedBoxGeometry, gl)
  const stage = bindings[plan.stage.stageId](context)
  const identity = verify(stage)
  const check = () => {
    if (lost || gl.isContextLost()) throw Error('stage context lost')
    verify(stage)
    if (document.querySelectorAll('canvas').length !== 1) throw Error('second canvas forbidden')
  }
  const sample = frame => evaluateFrame(plan, frame, bindings)
  await document.fonts.ready
  const warmup = new THREE.WebGLRenderTarget(32, 18)
  try {
    stage.renderer.setRenderTarget(warmup)
    for (const key of plan.lighting) stage.render(sample(key.frame))
    await fence(gl)
  } finally {
    stage.renderer.setRenderTarget(null)
    warmup.dispose()
  }
  check()
  let worldSubmissions = 0
  async function commit(frame, guard, options) {
    const state = sample(frame)
    if (diagnostics && options.delay) await new Promise(done => setTimeout(done, options.delay))
    guard()
    let projection
    if (state.primarySurface.kind === 'Stage') {
      projection = stage.render(state)
      worldSubmissions++
      if (diagnostics) stampWorld(gl, frame)
      await fence(gl)
      guard()
    }
    const layout = compose(state)
    if (opening) checkOpening(plan, frame, { ...layout, ...projection })
    return { ...state, projection, layout, worldSubmissions }
  }
  window.bridge = installSync(root, plan, commit, check, stage.dispose)
  return { gpu, identity, width: innerWidth, height: innerHeight, dpr: devicePixelRatio }
}
