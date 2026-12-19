import { hingedBoard } from './hinged-board.mjs'
import { setView } from '../camera/optics.mjs'
import { spatialView,clipBounds } from '../camera/space-rig.mjs'
import { inspector } from '../inspect/projection.mjs'
import { sweep } from '../inspect/sweep.mjs'
import { coverAt, parallaxAt } from './layout.mjs'
import { maskPlane, maskTexture, coverage } from '../compile/mask.mjs'
import { evaluateFrame, intersects, overlap } from '../evaluate/frame.mjs'

const vertexShader = `
varying vec2 coord;
void main() {
  coord = vec2(uv.x, 1.0 - uv.y);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
}`

// Sample premultiplied sRGB directly in display space, clamped inside the active sprite cell.
const fragmentShader = `
varying vec2 coord;
uniform sampler2D art, mask;
uniform vec4 cell;
uniform vec2 pixel;
uniform vec3 tint;
uniform float opacity, border, thickness;
uniform bool masked, shadow;
vec4 sampleArt(vec2 p) {
  vec2 uv = cell.xy + clamp(p * cell.zw, pixel * .5, cell.zw - pixel * .5);
  vec4 color = texture2D(art, uv);
  if (masked) color *= texture2D(mask, uv).r;
  return color;
}
void main() {
  if (shadow) {
    vec2 d = (coord - .5) * 2.;
    float a = .32 * pow(max(0., 1. - dot(d,d)), 2.);
    gl_FragColor = vec4(vec3(.18,.07,.09) * a, a);
    return;
  }
  vec4 c = sampleArt(coord);
  c.rgb *= tint;
  if (border > 0. || thickness > 0.) {
    vec2 unit = vec2(pixel.x * cell.w / (pixel.y * cell.z), 1.);
    float edge = 0.;
    if (border > 0.) {
      for (int i = 0; i < 8; i++) {
        float angle = float(i) * .78539816;
        edge = max(edge, sampleArt(coord + unit * border * vec2(cos(angle), sin(angle))).a);
      }
    }
    float back = sampleArt(coord - thickness * unit * vec2(.65,1.)).a;
    vec3 paper = mix(vec3(.76,.54,.37), vec3(1.,.965,.86), edge);
    float a = max(edge, back) * (1. - c.a);
    c += vec4(paper * a, a);
  }
  gl_FragColor = c * opacity;
}`

export function createLayeredStage(context, stageSpec, actorSpecs, propSpecs, bitmaps, plan, masks = new Map(), assist) {
  const { THREE } = context
  const renderer = context.renderer()
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.NoToneMapping
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(stageSpec.background ?? '#ffedce')
  const aspect = plan.width / plan.height
  const camera = new THREE.PerspectiveCamera(32, aspect, .01, 1000)
  const geometry = new THREE.PlaneGeometry()
  const textures = new Map()
  const origin = evaluateFrame(plan, 0).camera

  function texture(uri) {
    if (!textures.has(uri)) {
      const image = bitmaps.get(uri)
      if (!image) throw Error(`missing stage image ${uri}`)
      const map = new THREE.Texture(image)
      map.flipY = false
      map.generateMipmaps = false
      map.minFilter = THREE.LinearFilter
      map.needsUpdate = true
      textures.set(uri, map)
    }
    return textures.get(uri)
  }

  function plane(blend = 'normal', shadow = false) {
    const uniforms = {
      art: { value: null }, mask: { value: null }, masked: { value: false }, shadow: { value: shadow },
      cell: { value: new THREE.Vector4(0, 0, 1, 1) }, pixel: { value: new THREE.Vector2() },
      tint: { value: new THREE.Vector3(1, 1, 1) }, opacity: { value: 1 },
      thickness: { value: 0 }, border: { value: 0 }
    }
    const material = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader,
      side: THREE.DoubleSide, transparent: true, depthWrite: false, premultipliedAlpha: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor,
      blendDst: blend === 'screen' ? THREE.OneMinusSrcColorFactor :
        blend === 'add' ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor })
    material.forceSinglePass = true
    const mesh = new THREE.Mesh(geometry, material)
    scene.add(mesh)
    return mesh
  }

  function paint(mesh, spec, n) {
    const u = mesh.material.uniforms
    const { uri, cols = 1, rows = 1, frames = cols * rows, fps = 1 } = spec.sprite ?? spec
    const map = texture(uri)
    const { width, height } = map.image
    const index = Math.floor(n * fps * plan.fps.q / plan.fps.p) % frames
    u.art.value = map
    u.pixel.value.set(1 / width, 1 / height)
    u.cell.value.set(index % cols / cols, Math.floor(index / cols) / rows, 1 / cols, 1 / rows)
    u.masked.value = Boolean(spec.maskUri)
    if (spec.maskUri) {
      const key = spec.maskUri + ':' + (spec.maskChannel ?? 'auto')
      if (!masks.has(key)) throw Error('missing stage mask ' + key)
      if (!textures.has(key)) textures.set(key,maskTexture(THREE,masks.get(key)))
      u.mask.value = textures.get(key)
    } else u.mask.value = null
    return width * rows / (height * cols)
  }

  function view(pose) {
    camera.near=.01
    camera.far=1000
    setView(camera,pose)
  }
  view(origin)
  const layers = stageSpec.layers.map(spec => {
    const { role, z = { bg: -3, mid: .4, fg: 1, gobo: .6 }[role] ?? 0, scale = 1, offset = [0, 0] } = spec
    const mesh = plane(spec.blend ?? (role === 'gobo' ? 'screen' : 'normal'))
    const ratio = paint(mesh, spec, 0)
    const { center, size } = coverAt(THREE,camera,z,ratio,scale,offset)
    mesh.scale.set(...size)
    mesh.name = role ?? 'layer'
    return { mesh, layer:spec, center, mask:masks.get(spec.maskUri+':'+(spec.maskChannel ?? 'auto')) }
  })

  const boards=new Map()
  for (const node of plan.stage.nodes) {
    if (plan.assets[node.asset].kind!=='prop' || propSpecs[node.asset]?.type!=='hinged-board') continue
    const board=hingedBoard(THREE,node.id,propSpecs[node.asset],uri=>bitmaps.get(uri),null,
      {media:assist?.media,fps:plan.fps,family:assist?.family,paper:false,boardSpec:plan.stage.boards?.[node.id]})
    boards.set(node.id,board)
    scene.add(...board.groups)
  }
  if (boards.size) {
    const key=new THREE.DirectionalLight(0xffefdc,2.2)
    key.position.set(-4,7,3)
    scene.add(key,new THREE.HemisphereLight(0xe2efff,0xc5a48a,1.8))
  }
  const figures = plan.stage.nodes.filter(node=>!boards.has(node.id)).map(node => {
    const actor = plan.assets[node.asset].kind === 'actor'
    const spec = (actor ? actorSpecs : propSpecs)[node.asset]
    if (!spec) throw Error(`missing figure ${node.asset}`)
    if (actor && !spec.faceBox) throw Error(`missing $.actors.${node.asset}.faceBox`)
    const mesh = plane()
    mesh.name = node.id
    const shadow = plane('normal', true)
    const u = mesh.material.uniforms
    const height = spec.height ?? (actor ? 2 : .6)
    u.thickness.value = (spec.paperThickness ?? .012) / height
    u.border.value = (spec.paperBorder ?? .009) / height
    const poses = (spec.states ?? []).map(key => ({ ...spec, ...key,
      sprite: key.uri ? undefined : key.sprite ?? spec.sprite }))
    function pose(state, time) {
      const { actions } = state
      const n=actor ? state.n : state.stageFrame
      const key = poses.find(({ span }) => span[0] <= n && n < span[1]) ?? spec
      const hasShow = !actor && Object.hasOwn(actions, node.id + '.show')
      const visibility = hasShow ? actions[node.id + '.show'] : 1
      const visible = visibility > 0
      mesh.visible = shadow.visible = visible
      if (!visible) return key
      const ratio = paint(mesh, key, n)
      const speaking = actor && spec.speakerId && state.captionContext.activeSpeakerId === spec.speakerId
      const pulse = speaking ? Math.abs(Math.sin(time * 13)) : 0
      const breath = actor ? .004 * Math.sin(time * 2.8) : 0
      const popScale = !actor && visibility < 1 ? .05 + .95 * visibility : 1
      const h = height * (key.scale ?? 1) * popScale
      const w = h * ratio
      const [x, y, z] = state.positions[node.id]
      const wave = actions[node.id + '.wave'] ?? actions[node.id + '.handR']
      const tilt = (key.tilt ?? 0) + (wave ? .09 * wave[1] * Math.sin(12 * time) : 0)
      const lift = h * ((key.bounce ?? 0) * Math.abs(Math.sin(time * 6)) + .009 * pulse)
      const sy = h * (1 + breath + .008 * pulse)
      const center = (.5 - (spec.anchorY ?? 0)) * sy
      mesh.matrix.fromArray(state.matrices[node.id]).decompose(mesh.position,mesh.quaternion,mesh.scale)
      mesh.translateX(-Math.sin(tilt)*center)
      mesh.translateY(lift+Math.cos(tilt)*center)
      mesh.scale.set(spec.flipX ? -w : w, sy, 1)
      mesh.rotateZ(tilt)
      shadow.position.set(x, y - h * (spec.anchorY ?? 0), z - .002)
      shadow.scale.set(w * .94, .075 * h, 1)
      u.opacity.value = visibility
      shadow.material.uniforms.opacity.value = visibility
      const glow = Math.min(1, Math.max(actions[node.id + '.glow'] ?? 0, actions[node.id + '.highlight'] ?? 0))
      const [, dusk, night] = state.lighting
      u.tint.value.set(1 - night * .09, 1 - dusk * .05 - night * .07, 1 - dusk * .11)
        .multiplyScalar(1 + (speaking ? .055 : 0) + glow * .45)
      return key
    }
    return { mesh, node, spec, actor, pose }
  })

  const actors = figures.filter(f => f.actor)
  // Sample the sight line through transparent holes in foreground scenery.
  const sight = new THREE.Raycaster()
  const planes = new WeakMap()
  function alpha(map, x, y) {
    const image = map.image
    if (image.data) return coverage(image,x,y)
    if (!planes.has(image)) {
      const { width,height } = image
      const probe = new OffscreenCanvas(width,height).getContext('2d')
      probe.drawImage(image,0,0)
      planes.set(image, maskPlane({ width, height, rgba: probe.getImageData(0, 0, width, height).data }, 'alpha'))
    }
    return coverage(planes.get(image),x,y)
  }
  const viewport = [0, 0, 100, 100]
  const whole = [0, 0, 1, 1]
  const point = (mesh, x, y) => mesh.localToWorld(new THREE.Vector3(x - .5, .5 - y, 0)).project(camera)
  function project(mesh, [x0, y0, x1, y1]) {
    const bounds = new THREE.Box3()
    for (const x of [x0, x1]) for (const y of [y0, y1]) bounds.expandByPoint(point(mesh, x, y))
    const { min, max } = bounds
    return [(1 + min.x) * 50, (1 - max.y) * 50, (max.x - min.x) * 50, (max.y - min.y) * 50]
  }

  // Transparent planes draw back to front, including co-planar figures in creation order.
  function sample(mesh, p, hits) {
    if (Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) > 1) return false
    sight.setFromCamera(p, camera)
    let light = 1, own = 0
    const seen = new Set()
    for (const { object, uv } of sight.intersectObjects(scene.children, false)) {
      const u = object.material.uniforms
      if (object.renderOrder < mesh.renderOrder || seen.has(object) || u.shadow.value ||
          object.material.blendDst !== THREE.OneMinusSrcAlphaFactor) continue
      seen.add(object)
      const cell = u.cell.value
      const x = cell.x + THREE.MathUtils.clamp(uv.x*cell.z,u.pixel.value.x/2,cell.z-u.pixel.value.x/2)
      const y = cell.y + THREE.MathUtils.clamp((1-uv.y)*cell.w,u.pixel.value.y/2,cell.w-u.pixel.value.y/2)
      const coverage = u.opacity.value * alpha(u.art.value, x, y) * (u.masked.value ? alpha(u.mask.value, x, y) : 1)
      if (object === mesh) own = coverage
      else {
        if (coverage > .5) hits.add(object)
        light *= 1 - coverage
      }
    }
    return own * light > .5
  }

  function projection(figure, lead, bodyRect, order, boxes) {
    const { mesh, node, key } = figure
    const [x0, top, x1, bottom] = key.faceBox
    const { foreheadY: y0 = top, chinY: y1 = bottom, eyeBox } = key.faceMetrics ?? {}
    const face = [x0, y0, x1, y1]
    const eyes = eyeBox ?? [x0, y0 + (y1 - y0) * .2, x1, y0 + (y1 - y0) * .5]
    const faceRect = project(mesh, face)
    const eyeRect = project(mesh, eyes)
    const headRect = project(mesh, [x0, 0, x1, y1])
    const mid = (x0 + x1) / 2
    const a = point(mesh, mid, y0), b = point(mesh, mid, y1)
    const faceHeightPct = 50 * Math.hypot((a.x - b.x) * aspect, a.y - b.y)
    const occlusions = []
    let count = 0
    for (const [region, [l, t, r, d], rect] of [['eye', eyes, eyeRect], ['face', face, faceRect]]) {
      const hits = new Set()
      for (const u of [.15, .5, .85]) for (const v of [.15, .5, .85]) {
        count += Number(sample(mesh, point(mesh, l + (r - l) * u, t + (d - t) * v), hits))
      }
      // A small prop can fit between regular samples. Probe its intersection with this region too.
      for (const [object, box] of boxes) {
        if (object.renderOrder <= order || hits.has(object)) continue
        const area = overlap(box, rect)
        if (!area) continue
        const [x, y, w, h] = area
        sample(mesh, new THREE.Vector3((x + w / 2) / 50 - 1, 1 - (y + h / 2) / 50, 0), hits)
      }
      for (const object of hits) {
        const area = overlap(boxes.get(object) ?? project(object, whole), rect)
        occlusions.push({ id: object.name, region, area })
      }
    }
    const visibilityRatio = count / 18
    const [x, y, w, h] = faceRect
    const visible = visibilityRatio >= .5 && x >= 0 && y >= 0 && x + w <= 100 && y + h <= 100
    return { id: node.id, speakerId: key.speakerId ?? null, isLead: figure === lead, bodyRect, faceRect, headRect,
      eyeRect, faceHeightPct, calibrated: Boolean(key.faceMetrics), visible, visibilityRatio, occlusions, order }
  }

  const objects=new Map([...figures.map(f=>[f.node.id,[f.mesh]]),...layers.map(({mesh},i)=>['layer'+i,[mesh]]),
    ...[...boards].map(([id,b])=>[id,b.groups])])
  const detector=boards.size ? inspector(THREE,renderer,plan,objects) : null
  function place(state) {
    state.camera=spatialView(state.camera,state,plan)
    view(state.camera)
    const time = state.stageFrame * plan.fps.q / plan.fps.p
    const [day, dusk, night] = state.lighting
    for (const { mesh, layer:spec, center } of layers) {
      mesh.position.copy(parallaxAt(center,state.camera.eye,origin.eye,spec.parallax))
      const u = mesh.material.uniforms
      u.tint.value.set(1 - .38 * night, 1 - .15 * dusk - .26 * night, 1 - .28 * dusk - .04 * night)
      u.opacity.value = spec.opacity ?? 1
      if (spec.role === 'gobo') u.opacity.value *= (day + .72 * dusk + .18 * night) * (.96 + .04 * Math.cos(time * 1.6))
    }
    for (const figure of figures) figure.key = figure.pose(state, time)
    for (const board of boards.values()) board.update(state)
    if (state.transition) clipBounds(THREE,camera,scene)
    const ordered = [...scene.children].sort((a, b) => a.position.z - b.position.z)
    ordered.forEach((mesh, i) => { mesh.renderOrder = i })
  }
  if (plan.edit.some(e=>e.via)) for (const item of layers) {
    if (item.layer.role!=='bg') continue
    const map=item.mesh.material.uniforms.art.value
    alpha(map,0,0)
    item.alpha=planes.get(map.image)
    item.cell=item.mesh.material.uniforms.cell.value
  }
  try { sweep(THREE,plan,scene,camera,layers,place) }
  catch (error) { dispose(); throw error }
  function render(state,options={}) {
    place(state)
    renderer.render(scene, camera)
    if (options.warmup) return
    if (state.transition?.kind==='portal') return {camera:state.camera,screen:detector.screen(camera,state)}

    const lead = actors.find(f => f.spec.speakerId === state.captionContext.activeSpeakerId) ?? actors[0]
    const cast = [], props = []
    const boxes = new Map(figures.map(({ mesh }) => [mesh, project(mesh, whole)]))
    for (const figure of figures) {
      const { mesh, actor, node } = figure
      if (!mesh.visible) continue
      const bodyRect = boxes.get(mesh)
      if (!intersects(bodyRect, viewport) || Math.abs(point(mesh, .5, .5).z) > 1) continue
      const order = mesh.renderOrder
      if (actor) cast.push(projection(figure, lead, bodyRect, order, boxes))
      else props.push({ id: node.id, bodyRect, order })
    }
    let anchors2d
    if (plan.stage.overlays?.some(o => o.targetAnchor)) {
      anchors2d = Object.create(null)
      const pt = new THREE.Vector3()
      for (const [key, coords] of Object.entries(state.anchors ?? {})) {
        pt.fromArray(coords).project(camera)
        if (Math.abs(pt.z) <= 1) anchors2d[key] = [(1 + pt.x) * 50, (1 - pt.y) * 50]
      }
    }
    const primary = cast.find(a => a.isLead)
    return { face: primary?.faceRect, visible: primary?.visible ?? false, actors: cast, props, ...(anchors2d && { anchors2d }) }
  }

  function dispose() {
    for (const mesh of scene.children) mesh.material?.dispose()
    for (const board of boards.values()) board.dispose()
    detector?.dispose()
    for (const map of textures.values()) map.dispose()
    geometry.dispose()
    renderer.dispose()
  }
  return { THREE, constructors: [THREE.Mesh, THREE.BufferGeometry, THREE.WebGLRenderer], renderer, render, dispose, mask:detector?.mask }
}
