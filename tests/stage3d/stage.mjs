import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { inspectContext } from '../../web/host/gpu.mjs'
import { installSync } from '../../web/host/sync.mjs'
import { createContext } from '../../web/stage3d-core/contract/context.mjs'
import { createTarget } from '../../web/stage3d-core/render/msaa.mjs'
import { createPaper } from '../../web/stage3d-core/world/paper.mjs'
import { floorContacts } from '../../web/stage3d-core/world/contact.mjs'
import { stablePCF } from '../../web/stage3d-core/materials/paper.mjs'
import { paperMask } from '../../web/stage3d-core/inspect/mask.mjs'
import { edgeAnalysis } from './motion.mjs'

const backgrounds = { 'bg-black': 0x000000, 'bg-white': 0xffffff, 'bg-saturated': 0x00e898,
  'closeup-hair-holes': 0xffedcc, zoom: 0xfff4db }

function view(shot, frame, aspect) {
  if (shot === 'zoom') {
    const mix = THREE.MathUtils.smoothstep(frame, 90, 165)
    const camera = new THREE.PerspectiveCamera(32, aspect, .1, 12)
    camera.position.set(0, .74 + .28 * mix, 3.45 - 1.84 * mix)
    return camera
  }
  const [height, aim, direction] = ({
    'closeup-hair-holes': [.87, [0, 1.043, 0], [0, 0, 1]],
    'oblique-backlit': [1.79, [-.50, .68, .69], [Math.sin(55 * Math.PI / 180), .44, Math.cos(55 * Math.PI / 180)]],
    'feet-grounded': [.54, [0, .13, 0], [0, .48, 1]],
    'feet-lifted': [.54, [0, .13, 0], [0, .48, 1]],
    shadow: [1.82, [-.5, 0, .8], [0, 1, 0]]
  })[shot] ?? [1.59, [0, .72, 0], [0, 0, 1]]
  const camera = new THREE.OrthographicCamera(-height * aspect / 2, height * aspect / 2, height / 2, -height / 2, .1, 15)
  if (shot === 'shadow') camera.up.set(0, 0, -1)
  camera.position.fromArray(direction).multiplyScalar(4).add(new THREE.Vector3(...aim))
  camera.lookAt(...aim)
  return camera
}

window.mount = function mount(plan, { hardCut = false }) {
  const { width, height, paper: art } = plan
  for (const mip of art.mips) mip.data = Uint8Array.fromBase64(mip.data)
  const root = document.querySelector('main')
  root.dataset.compositionId = 'cutout-j4'
  document.body.style.cssText = 'margin:0; overflow:hidden'
  const canvas = root.appendChild(document.createElement('canvas'))
  canvas.width = width
  canvas.height = height
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true })
  const gpu = inspectContext(gl)
  const { context, verify } = createContext(THREE, RoundedBoxGeometry, gl)
  const renderer = context.renderer()
  const stage = { THREE, constructors: [THREE.Mesh, THREE.BufferGeometry, THREE.WebGLRenderer], renderer }
  const identity = verify(stage)
  renderer.debug.onShaderError = (context, program, vertex, fragment) => {
    throw Error([context.getShaderInfoLog(vertex), context.getShaderInfoLog(fragment), context.getProgramInfoLog(program)].join('\n'))
  }
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  const target = createTarget(THREE, renderer, width, height)
  const scene = new THREE.Scene()
  const paper = createPaper(THREE, art, { hardCut })
  const mask = paperMask(THREE, paper, 0xffffff)
  const light = new THREE.DirectionalLight(0xffe1ad, 3.4)
  const ambient = new THREE.AmbientLight(0xffffff)
  light.target.position.y = .72
  light.position.set(.72, 1, -1.1).multiplyScalar(3).add(light.target.position)
  light.castShadow = true
  light.shadow.mapSize.set(2048, 2048)
  Object.assign(light.shadow.camera, { left: -.93, right: .93, top: .93, bottom: -.93, near: 2, far: 9 })
  light.shadow.camera.updateProjectionMatrix()
  light.shadow.bias = -.00004
  light.shadow.radius = 1.25
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(32, 32),
    new THREE.MeshStandardMaterial({ color: 0x587a88, roughness: 1 }))
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  stablePCF(THREE, floor.material)
  const contacts = floorContacts(THREE, paper, floor.material)
  scene.add(paper.group, light, light.target, ambient, floor)
  const color = new Uint8Array(width * height * 4)
  const coverage = new Uint8Array(color.length)
  const analysis = edgeAnalysis(plan, color, coverage)
  const read = buffer => gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, buffer)
  function check() {
    verify(stage)
    const error = gl.getError()
    if (error || document.querySelectorAll('canvas').length !== 1) throw Error(`invalid stage or GL error ${error}`)
  }
  function commit(frame, guard, { shot = 'zoom', contact = true, measure = false, ambientIntensity = 2.2 } = {}) {
    guard()
    const start = performance.now()
    const camera = view(shot, frame, width / height)
    const stageFloor = !Object.hasOwn(backgrounds, shot)
    floor.visible = light.visible = stageFloor
    ambient.intensity = stageFloor ? ambientIntensity : Math.PI / .96
    renderer.setClearColor(backgrounds[shot] ?? 0xfcd7a8)
    paper.group.position.y = shot === 'feet-lifted' ? .18 : 0
    contacts.update(stageFloor && contact)
    target.draw(scene, camera)
    read(color)
    const renderMs = performance.now() - start
    function project(position) {
      const point = position.clone().project(camera)
      return [(point.x + 1) * width / 2, (1 - point.y) * height / 2]
    }
    const feet = contacts.feet.map(project)
    const point = new THREE.Vector3(0, 0, art.thickness / 2)
    const [originX, originY] = project(point)
    const scale = project(point.setX(art.metresPerPixel))[0] - originX
    if (measure) {
      renderer.setClearColor(0)
      mask.draw(() => target.draw(scene, camera))
      read(coverage)
    }
    return { shot, feet, renderMs, scale, originX, originY, contactY: contacts.feet.map(point => point.y) }
  }
  function dispose() {
    mask.dispose()
    paper.dispose()
    contacts.dispose()
    floor.geometry.dispose()
    floor.material.dispose()
    light.shadow.dispose()
    target.dispose()
    renderer.dispose()
  }
  window.bridge = installSync(root, plan, commit, check, dispose)
  window.bridge.measure = async (start, end) => {
    const rows = []
    for (let frame = start; frame < end; frame++) {
      const { state, sync } = await window.bridge.seek(frame, { measure: frame < 165 })
      window.bridge.confirm(sync)
      rows.push(analysis.measure(frame, state))
    }
    return rows
  }
  window.bridge.residualP95 = analysis.pooledP95
  window.bridge.inspectID = () => {
    const target = new THREE.WebGLRenderTarget(width, height)
    const camera = view('bg-black', 0, width / height)
    floor.visible = light.visible = false
    paper.group.position.set(0, 0, 0)
    renderer.setClearColor(0)
    renderer.setRenderTarget(target)
    mask.draw(() => renderer.render(scene, camera), true)
    renderer.readRenderTargetPixels(target, 0, 0, width, height, coverage)
    renderer.setRenderTarget(null)
    target.dispose()
    check()
    let fractional = 0, hits = 0
    for (let index = 0; index < coverage.length; index += 4) {
      if (coverage[index] === 255) hits++
      else if (coverage[index]) fractional++
    }
    return { fractional, hits }
  }
  const { fringe } = paper.materials
  return { gpu, identity, fbo: target.evidence, hardCut, material: { a2c: fringe.alphaToCoverage,
    noBlending: fringe.blending === THREE.NoBlending, depthTest: fringe.depthTest, depthWrite: fringe.depthWrite,
    alphaTest: fringe.alphaTest, mips: fringe.map.mipmaps.length, wall: paper.materials.wall.roughness } }
}
