import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { resources } from '../lantern-contract/resources.mjs'
import { register } from '../../cards/lantern/stage.mjs'
import { layers, stampWorld } from '../../../../web/host/layers.mjs'
import { inspectContext } from '../../../../web/host/gpu.mjs'
import { installSync } from '../../../../web/host/sync.mjs'
import { createContext } from '../../../../web/stage3d-core/contract/context.mjs'
import { evaluateFrame, checkOpening } from '../../../../web/stage3d-core/evaluate/frame.mjs'

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze)
    Object.freeze(value)
  }
  return value
}

async function fence(gl) {
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0)
  gl.flush()
  const until = performance.now() + 4000
  try {
    while (performance.now() < until) {
      const status = gl.clientWaitSync(sync,0,0)
      if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) return
      if (status === gl.WAIT_FAILED) break
      await new Promise(resolve => setTimeout(resolve, 1))
    }
    throw Error('stage fence failed')
  } finally {
    gl.deleteSync(sync)
  }
}

window.mount = async function mount(plan, { paper, mode = 'final', quality, stamps = false, review = false }) {
  const root = document.querySelector('main')
  if (root.dataset.compositionId || plan.schema !== 'ShowPlan/v1') throw Error('invalid composition')
  freeze(plan)
  const profile = freeze(quality[mode])
  const bindings = freeze({ ...resources, 'window-theatre': register, opening: '一张纸，\n能点亮夜吗？',
    stageLabel: '窗下纸灯  ·  壹', lineFour: '瞧，灯笼把她的衣袖也照亮了。' })
  root.dataset.compositionId = plan.id
  const { canvas, compose } = layers(root,plan,bindings,stamps)
  const style = document.head.appendChild(document.createElement('style'))
  style.textContent = `.hook{left:61%;font-family:"Songti SC","SimSun",serif;font-size:4vw;
    padding:1.15vw 1.45vw;background:#8e2225;border:.135vw solid #ffca75;outline:.28vw solid #8e2225;
    line-height:1.32;box-shadow:.42vw .55vw #481e23}
    .label{font-family:"Songti SC","SimSun",serif;font-size:1.66vw;letter-spacing:.13vw}
    #portrait,#page,#labels,#caption{isolation:isolate;will-change:transform}
    main[data-isolate] #caption,main[data-isolate] #labels{display:none}`
  canvas.width = plan.width * profile.scale
  canvas.height = plan.height * profile.scale
  const gl = canvas.getContext('webgl2',{ alpha:false, antialias:false, preserveDrawingBuffer:true })
  let losses = 0
  canvas.addEventListener('webglcontextlost', () => losses++)
  const gpu = inspectContext(gl)
  const { context, verify } = createContext(THREE,RoundedBoxGeometry,gl)
  const stage = bindings[plan.stage.stageId](context,paper,profile)
  const identity = verify(stage)
  function check() {
    if (losses || gl.isContextLost() || gl.getError() || document.querySelectorAll('canvas').length !== 1) {
      throw Error('stage context, canvas or WebGL error')
    }
    verify(stage)
  }
  const sample = frame => evaluateFrame(plan,frame,bindings)
  const start = performance.now()
  compose(sample(0))
  await document.fonts.ready
  const fontsMs = performance.now() - start
  for (const frame of [0,135,345]) stage.render(sample(frame))
  await fence(gl)
  check()
  let worldSubmissions = 0
  async function commit(frame,guard,options) {
    guard()
    const state = sample(frame)
    if (review && options.mood) {
      state.lighting = ['day','dusk','night'].map(mood => Number(options.mood === mood))
      state.actions['lamp.glow'] = Number(options.mood === 'night')
    }
    let projection = null
    if (state.primarySurface.kind === 'Stage') {
      projection = stage.render(state,review ? options : {})
      if (stamps) stampWorld(gl,frame)
      worldSubmissions++
    }
    root.toggleAttribute('data-isolate',Boolean(review && options.inspect && options.inspect !== 'final'))
    const layout = compose(state)
    if (!(review && options.inspect && options.inspect !== 'final')) checkOpening(plan,frame,{ ...layout, ...projection })
    if (projection) await fence(gl)
    guard()
    return { ...state, projection, layout, worldSubmissions, losses }
  }
  window.bridge = installSync(root,plan,commit,check,stage.dispose)
  return { gpu, identity, world: [canvas.width,canvas.height], page: [innerWidth,innerHeight], dpr: devicePixelRatio,
    fbo: stage.fbo, profile, fontsMs, warmupMs: performance.now() - start - fontsMs }
}
