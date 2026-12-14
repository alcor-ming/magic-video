import { evaluateFrame } from '../evaluate/frame.mjs'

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
  if (masked) color *= texture2D(mask, uv).a;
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

export function createLayeredStage(context, stageSpec, actorSpecs, propSpecs, bitmaps, plan) {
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
    u.mask.value = spec.maskUri ? texture(spec.maskUri) : null
    return width * rows / (height * cols)
  }

  function view({ eye, aim, fovY }) {
    camera.position.set(...eye)
    camera.lookAt(...aim)
    camera.fov = fovY
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
  }
  view(origin)
  const layers = stageSpec.layers.map(spec => {
    const { role, z = { bg: -3, mid: .4, fg: 1, gobo: .6 }[role] ?? 0, scale = 1, offset = [0, 0] } = spec
    const mesh = plane(spec.blend ?? (role === 'gobo' ? 'screen' : 'normal'))
    const ratio = paint(mesh, spec, 0)
    const corners = new THREE.Box3()
    for (const x of [-1, 1]) for (const y of [-1, 1]) {
      const ray = new THREE.Vector3(x, y, 0).unproject(camera).sub(camera.position)
      corners.expandByPoint(ray.multiplyScalar((z - camera.position.z) / ray.z).add(camera.position))
    }
    const size = corners.getSize(new THREE.Vector3())
    const height = Math.max(size.y, size.x / ratio)
    mesh.scale.set(height * ratio * (scale[0] ?? scale), height * (scale[1] ?? scale), 1)
    const center = corners.getCenter(new THREE.Vector3())
    center.x += offset[0]
    center.y += offset[1]
    center.z = z
    return { mesh, spec, center }
  })

  const figures = plan.stage.nodes.map(node => {
    const actor = plan.assets[node.asset].kind === 'actor'
    const spec = (actor ? actorSpecs : propSpecs)[node.asset]
    if (!spec) throw Error(`missing figure ${node.asset}`)
    const mesh = plane()
    const shadow = plane('normal', true)
    const u = mesh.material.uniforms
    const height = spec.height ?? (actor ? 2 : .6)
    u.thickness.value = (spec.paperThickness ?? .012) / height
    u.border.value = (spec.paperBorder ?? .009) / height
    const poses = (spec.states ?? []).map(key => ({ ...spec, ...key,
      sprite: key.uri ? undefined : key.sprite ?? spec.sprite }))
    function pose(state, time) {
      const { n, actions } = state
      const key = poses.find(({ span }) => span[0] <= n && n < span[1]) ?? spec
      const ratio = paint(mesh, key, n)
      const speaking = actor && spec.speakerId && state.captionContext.activeSpeakerId === spec.speakerId
      const pulse = speaking ? Math.abs(Math.sin(time * 13)) : 0
      const breath = actor ? .004 * Math.sin(time * 2.8) : 0
      const h = height * (key.scale ?? 1)
      const w = h * ratio
      const [x, y, z] = state.positions[node.id]
      const [dx, dy, dz] = actions[node.id + '.move'] ?? [0, 0, 0]
      const wave = actions[node.id + '.wave'] ?? actions[node.id + '.handR']
      const tilt = (key.tilt ?? 0) + (wave ? .09 * wave[1] * Math.sin(12 * time) : 0)
      const lift = h * ((key.bounce ?? 0) * Math.abs(Math.sin(time * 6)) + .009 * pulse)
      const sy = h * (1 + breath + .008 * pulse)
      const center = (.5 - (spec.anchorY ?? 0)) * sy
      mesh.position.set(x + dx - Math.sin(tilt) * center, y + dy + lift + Math.cos(tilt) * center, z + dz)
      mesh.scale.set(spec.flipX ? -w : w, sy, 1)
      mesh.rotation.z = tilt
      shadow.position.set(x + dx, y + dy - h * (spec.anchorY ?? 0), z + dz - .002)
      shadow.scale.set(w * .94, .075 * h, 1)
      const glow = actions[node.id + '.glow'] ?? 0
      const [, dusk, night] = state.lighting
      u.tint.value.set(1 - night * .09, 1 - dusk * .05 - night * .07, 1 - dusk * .11)
        .multiplyScalar(1 + (speaking ? .055 : 0) + glow * .4)
    }
    return { mesh, node, spec, actor, pose }
  })

  const actors = figures.filter(f => f.actor)
  // Sample the sight line through transparent holes in foreground scenery.
  const probe = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })
  const sight = new THREE.Raycaster()
  function alpha(map, x, y) {
    const image = map.image
    probe.clearRect(0, 0, 1, 1)
    probe.drawImage(image, Math.floor(x * image.width), Math.floor(y * image.height), 1, 1, 0, 0, 1, 1)
    return probe.getImageData(0, 0, 1, 1).data[3] / 255
  }
  function projection({ mesh, spec }) {
    const [x0, y0, x1, y1] = spec.faceBox
    const world = (x, y) => mesh.localToWorld(new THREE.Vector3(x - .5, .5 - y, 0))
    const bounds = new THREE.Box3()
    for (const x of [x0, x1]) for (const y of [y0, y1]) bounds.expandByPoint(world(x, y).project(camera))
    const { min, max } = bounds
    const face = [(1 + min.x) * 50, (1 - max.y) * 50, (max.x - min.x) * 50, (max.y - min.y) * 50]
    const center = world((x0 + x1) / 2, (y0 + y1) / 2)
    sight.set(camera.position, center.sub(camera.position).normalize())
    let light = 1
    const visited = new Set()
    for (const { object, uv } of sight.intersectObjects(scene.children, false)) {
      const u = object.material.uniforms
      if (visited.has(object) || u.shadow.value || object.material.blendDst !== THREE.OneMinusSrcAlphaFactor) continue
      visited.add(object)
      const cell = u.cell.value
      const x = cell.x + uv.x * cell.z
      const y = cell.y + (1 - uv.y) * cell.w
      const coverage = u.opacity.value * alpha(u.art.value, x, y) * (u.masked.value ? alpha(u.mask.value, x, y) : 1)
      if (object === mesh) return { face, visible: light * coverage > .5 && min.z > -1 && max.z < 1 &&
        min.x > -1 && max.x < 1 && min.y > -1 && max.y < 1 }
      light *= 1 - coverage
    }
    return { face, visible: false }
  }

  function render(state) {
    view(state.camera)
    const time = state.n * plan.fps.q / plan.fps.p
    const [day, dusk, night] = state.lighting
    for (const { mesh, spec, center } of layers) {
      mesh.position.copy(center)
      mesh.position.x += (state.camera.eye[0] - origin.eye[0]) * (1 - (spec.parallax ?? 1))
      mesh.position.y += (state.camera.eye[1] - origin.eye[1]) * (1 - (spec.parallax ?? 1))
      const u = mesh.material.uniforms
      u.tint.value.set(1 - .38 * night, 1 - .15 * dusk - .26 * night, 1 - .28 * dusk - .04 * night)
      u.opacity.value = spec.opacity ?? 1
      if (spec.role === 'gobo') u.opacity.value *= (day + .72 * dusk + .18 * night) * (.96 + .04 * Math.cos(time * 1.6))
    }
    for (const figure of figures) figure.pose(state, time)
    for (const mesh of scene.children) mesh.renderOrder = mesh.position.z
    renderer.render(scene, camera)
    const lead = actors.find(f => f.spec.speakerId === state.captionContext.activeSpeakerId) ?? actors[0]
    return lead?.spec.faceBox ? projection(lead) : { visible: false }
  }

  function dispose() {
    for (const mesh of scene.children) mesh.material.dispose()
    for (const map of textures.values()) map.dispose()
    geometry.dispose()
    renderer.dispose()
  }
  return { THREE, constructors: [THREE.Mesh, THREE.BufferGeometry, THREE.WebGLRenderer], renderer, render, dispose }
}
