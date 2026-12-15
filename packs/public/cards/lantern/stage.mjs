import { theatre, chartPoint, swatches } from '../../assets/lantern/theatre.mjs'
import { rig } from '../../../../web/stage3d-core/lighting/rig.mjs'
import { inkFactory } from '../../../../web/stage3d-core/materials/ink.mjs'
import { puppet } from '../../../../web/stage3d-core/world/puppet.mjs'
import { createTarget } from '../../../../web/stage3d-core/render/msaa.mjs'
import { finish } from '../../../../web/stage3d-core/render/finish.mjs'
import { frameCamera } from '../../../../web/stage3d-core/camera/optics.mjs'
import { diagnosticIndex } from '../../../../web/stage3d-core/inspect/channels.mjs'

export function register(context, art, quality) {
  const { THREE } = context
  const renderer = context.renderer()
  renderer.toneMapping = THREE.NoToneMapping
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
    throw Error([gl.getShaderInfoLog(vertex),gl.getShaderInfoLog(fragment),gl.getProgramInfoLog(program)].join('\n'))
  }
  const { width, height } = renderer.domElement
  const camera = new THREE.PerspectiveCamera(32,width / height,.1,36)
  const scene = new THREE.Scene()
  const lights = rig(THREE,scene,quality.shadow)
  const paints = inkFactory(THREE,lights)
  const set = theatre(THREE,paints.ink)
  const actor = puppet(THREE,art,paints.ink,lights)
  scene.add(set.root,actor.group)
  const target = createTarget(THREE,renderer,width,height)
  const lens = finish(THREE,renderer,camera,target.resolved,lights,quality)
  function project(point) {
    const ndc = new THREE.Vector3(...point).project(camera)
    return [(ndc.x + 1) * 960, (1 - ndc.y) * 540]
  }
  function render(state, options = {}) {
    actor.pose(state)
    set.lamp.position.fromArray(state.positions.lamp)
    set.chart.visible = Boolean(options.calibration)
    lights.set(state, set.chart.visible, options.lightScale)
    lights.uniforms.diagnostic.value = diagnosticIndex(options)
    const focus = frameCamera(camera,state)
    target.resolve(scene,camera)
    lens.run(focus,options.comparison)
    const [left,top] = project([state.positions.host[0] - .233,1.432,.003])
    const [right,bottom] = project([state.positions.host[0] + .186,1.041,.003])
    const feature = (column,row) => project([state.positions.host[0] + (column - 512) * .00118,
      (1480 - row) * .00118,.00236])
    return { focus, visible: actor.group.visible, face: [left / 19.2,top / 10.8,(right-left)/19.2,(bottom-top)/10.8],
      eyes: [feature(425,441),feature(590,426)], chin: feature(517,540),
      roi: [feature(371,381),feature(620,521)], hand: project(state.anchors['host.handR']),
      wick: project(state.anchors['lamp.wick']), fire: lights.uniforms.fire.value,
      feet: ['soleLeft','soleRight'].map(name => project(lights.uniforms[name].value.toArray())),
      chart: set.chart.visible && swatches.map((_, index) => project(chartPoint(index))) }
  }
  function dispose() {
    actor.dispose()
    const geometry = new Set()
    set.root.traverse(node => { if (node.geometry) geometry.add(node.geometry) })
    for (const item of geometry) item.dispose()
    lights.dispose()
    paints.dispose()
    lens.dispose()
    target.dispose()
    renderer.dispose()
  }
  return { THREE, constructors: [THREE.Mesh,THREE.BufferGeometry,THREE.WebGLRenderer],
    renderer, render, dispose, fbo: target.evidence }
}
