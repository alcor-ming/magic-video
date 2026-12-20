import { execFileSync } from 'node:child_process'
import { paperFixture } from '../stage3d/paper_fixture.mjs'

export const CUSTOM_STAGE3D_CASE_SOURCE = `
export function mount({
  THREE, group, paints, assets, config,
  createDeskSurface, createPaperStrip, createPushpin, createTextTexture, createTimeline
}) {
  const desk = createDeskSurface({ style: 'blueprint', width: 12, depth: 10 })
  group.add(desk.mesh)

  const owned = []
  // Build an interactive 3D papercraft arch + rotating GLB assembly + floating pinned badge
  const stageBaseGeo = new THREE.CylinderGeometry(0.72, 0.80, 0.08, 24)
  owned.push(stageBaseGeo)
  const stageBase = new THREE.Mesh(stageBaseGeo, paints.ink('#24384a', 'PAGE'))
  stageBase.position.set(0, 0.04, 0)
  stageBase.castShadow = true
  stageBase.receiveShadow = true
  group.add(stageBase)

  const ringGeo = new THREE.TorusGeometry(0.56, 0.028, 12, 36)
  owned.push(ringGeo)
  const ring = new THREE.Mesh(ringGeo, paints.ink(config?.accent ?? '#ffca54', 'PAGE'))
  ring.position.set(0, 0.56, 0)
  ring.castShadow = true
  group.add(ring)

  let modelObj = null
  if (assets.assembly?.cloneModel) {
    modelObj = assets.assembly.cloneModel()
    const colors = ['#1f6f6b', '#e56f49', '#ffca54']
    let idx = 0
    modelObj.traverse(m => {
      if (m.isMesh) {
        m.material = paints.ink(colors[idx % colors.length], 'PAGE')
        m.castShadow = true
        m.receiveShadow = true
        idx++
      }
    })
    modelObj.scale.setScalar(0.72)
    modelObj.position.set(0, 0.12, 0)
    group.add(modelObj)
  }

  const cardTex = createTextTexture({
    width: 640, height: 240,
    background: '#fff4d7', color: '#282638',
    text: 'CUSTOM 3D + GSAP', subtext: 'Single WebGL2 Context', fontSize: 44,
  })
  const badgeStrip = createPaperStrip({
    width: 0.94, height: 0.36, thickness: 0.016,
    faceMap: cardTex, edgeColor: '#e6d3ad', backColor: '#d9c49e',
  })
  badgeStrip.mesh.position.set(-0.78, 0.86, -0.42)
  badgeStrip.mesh.rotation.y = 0.18
  group.add(badgeStrip.mesh)

  const pin = createPushpin('#c94032')
  pin.group.position.set(-0.78, 1.00, -0.39)
  pin.group.rotation.y = 0.18
  group.add(pin.group)

  const anim = { rotY: 0, ringTilt: 0.2, lift: 0.10, badgeY: 0.86 }
  const motion = createTimeline(tl => {
    tl.to(anim, { rotY: Math.PI * 0.9, ringTilt: 0.95, lift: 0.22, badgeY: 0.96, duration: 1.1, ease: 'back.out(1.45)' }, 0.15)
    tl.to(anim, { rotY: Math.PI * 1.6, ringTilt: 0.35, lift: 0.14, badgeY: 0.88, duration: 0.9, ease: 'power2.inOut' }, 1.25)
  })

  return {
    seek(frame) {
      motion.seekFrame(frame)
      if (modelObj) {
        modelObj.rotation.y = anim.rotY
        modelObj.position.y = anim.lift
      }
      ring.rotation.x = anim.ringTilt
      ring.rotation.y = -anim.rotY * 0.5
      badgeStrip.mesh.position.y = anim.badgeY
      pin.group.position.y = anim.badgeY + 0.14
      return {
        view: { eye: [0.45, 1.46, 3.55], aim: [-0.08, 0.56, -0.08], fovY: 34 },
        transforms: [{ id: 'custom-assembly', rotY: Number(anim.rotY.toFixed(4)), lift: Number(anim.lift.toFixed(4)) }],
        callouts: [
          { id: 'c-glb', label: 'Offline GLB', detail: 'Zero network', world: [0.22, anim.lift + 0.48, 0], side: 'right', color: '#ffca54' },
          { id: 'c-strip', label: 'Paper Card', detail: 'Shared ink shader', world: [-1.22, anim.badgeY, -0.35], side: 'left', color: '#80d9c3' },
        ],
      }
    },
    dispose() {
      for (const g of owned) g.dispose()
    },
  }
}
`

function buildMultiMeshGlbBase64() {
  return execFileSync('python3', ['-B', '-c', `
import base64, json, struct
from tests.admission.test_glb import pack

def box_mesh(sx, sy, sz, oy=0.0):
    hx, hy, hz = sx / 2, sy / 2, sz / 2
    faces = [
        # +Z front
        ((-hx, oy - hy,  hz), ( hx, oy - hy,  hz), ( hx, oy + hy,  hz), (-hx, oy + hy,  hz), (0, 0, 1)),
        # -Z back
        (( hx, oy - hy, -hz), (-hx, oy - hy, -hz), (-hx, oy + hy, -hz), ( hx, oy + hy, -hz), (0, 0, -1)),
        # -X left
        ((-hx, oy - hy, -hz), (-hx, oy - hy,  hz), (-hx, oy + hy,  hz), (-hx, oy + hy, -hz), (-1, 0, 0)),
        # +X right
        (( hx, oy - hy,  hz), ( hx, oy - hy, -hz), ( hx, oy + hy, -hz), ( hx, oy + hy,  hz), (1, 0, 0)),
        # +Y top
        ((-hx, oy + hy,  hz), ( hx, oy + hy,  hz), ( hx, oy + hy, -hz), (-hx, oy + hy, -hz), (0, 1, 0)),
        # -Y bottom
        ((-hx, oy - hy, -hz), ( hx, oy - hy, -hz), ( hx, oy - hy,  hz), (-hx, oy - hy,  hz), (0, -1, 0)),
    ]
    verts, norms, tris = [], [], []
    for a, b, c, d, n in faces:
        base = len(verts)
        verts.extend([a, b, c, d])
        norms.extend([n, n, n, n])
        tris.extend([base, base + 1, base + 2, base, base + 2, base + 3])
    return verts, norms, tris

parts = [
    ("base_plate", (0.72, 0.14, 0.72), 0.07, [0.16, 0.44, 0.43, 1.0]),
    ("core_prism", (0.44, 0.48, 0.44), 0.40, [0.89, 0.43, 0.28, 1.0]),
    ("top_ring",   (0.62, 0.16, 0.62), 0.74, [0.98, 0.79, 0.34, 1.0]),
]

blob = bytearray()
views, accessors, meshes, nodes, materials = [], [], [], [], []
for idx, (name, dims, oy, rgba) in enumerate(parts):
    verts, norms, tris = box_mesh(*dims, oy)
    p_off = len(blob)
    for v in verts:
        blob.extend(struct.pack("<3f", *v))
    p_len = len(blob) - p_off
    n_off = len(blob)
    for n in norms:
        blob.extend(struct.pack("<3f", *n))
    n_len = len(blob) - n_off
    i_off = len(blob)
    for t in tris:
        blob.extend(struct.pack("<H", t))
    i_len = len(blob) - i_off
    while len(blob) % 4:
        blob.append(0)
    pv = len(views); views.append(dict(buffer=0, byteOffset=p_off, byteLength=p_len))
    nv = len(views); views.append(dict(buffer=0, byteOffset=n_off, byteLength=n_len))
    iv = len(views); views.append(dict(buffer=0, byteOffset=i_off, byteLength=i_len))
    mn = [min(v[k] for v in verts) for k in range(3)]
    mx = [max(v[k] for v in verts) for k in range(3)]
    pa = len(accessors); accessors.append(dict(bufferView=pv, componentType=5126, count=len(verts), type="VEC3", min=mn, max=mx))
    na = len(accessors); accessors.append(dict(bufferView=nv, componentType=5126, count=len(norms), type="VEC3"))
    ia = len(accessors); accessors.append(dict(bufferView=iv, componentType=5123, count=len(tris), type="SCALAR"))
    materials.append(dict(pbrMetallicRoughness=dict(baseColorFactor=rgba, metallicFactor=0.0, roughnessFactor=0.85)))
    meshes.append(dict(name=name, primitives=[dict(attributes=dict(POSITION=pa, NORMAL=na), indices=ia, material=idx)]))
    nodes.append(dict(name=name, mesh=idx))

doc = dict(
    asset={"version": "2.0"},
    scene=0,
    scenes=[dict(nodes=list(range(len(nodes))))],
    nodes=nodes,
    meshes=meshes,
    materials=materials,
    accessors=accessors,
    bufferViews=views,
    buffers=[dict(byteLength=len(blob))],
)
print(base64.b64encode(pack(doc, bytes(blob))).decode("ascii"))
`], { encoding: 'utf8' }).trim()
}

export function stage3dCasesFixture({ width = 1920, height = 1080, boardKind = 'chalkboard', boardLighting = 'dusk', customSource = CUSTOM_STAGE3D_CASE_SOURCE } = {}) {
  const { pack } = paperFixture()
  const { resources: r } = pack
  delete r.fonts
  r.actors.first.height = r.actors.second.height = 2.12
  r.texts.series = 'PAPER LAB · 3D'
  r.texts.cap1 = 'Three.js and GSAP craft stage'
  r.texts.cap2 = 'Curved page turn with origami pop-up'
  r.texts.cap3 = 'Exploded GLB parts and leader callouts'
  r.texts.cap4 = 'Offline custom 3D case module'
  r.shells = { lab: { brandTextRef: 'series', dots: ['#e45544', '#13ab99'] } }
  r.speakers.mei.actorRef = 'first'
  r.speakers.lin.actorRef = 'second'
  r.props.device = {
    type: 'hinged-board',
    baseSize: [0.936, 0.62, 0.035],
    lidSize: [0.936, 0.56, 0.022],
    hinge: [0, 0.022, -0.288],
    restYawDeg: 130,
    openDeg: 97,
    receiver: 'desk',
    surfaces: {
      screen: { center: [0, 0.28, 0.0115], right: [1, 0, 0], up: [0, 1, 0], size: [0.864, 0.486], uvOrigin: 'top-left' },
    },
  }
  r.props.lanternAssembly = { type: 'paper-model', shape: 'exploded-lantern', height: 1.06 }
  r.props.glbAssembly = { type: 'glb', height: 0.92, uri: 'asset://work/multi-glb' }
  pack.assets['asset://work/multi-glb'] = { kind: 'glb', base64: buildMultiMeshGlbBase64() }
  pack.assets['asset://work/custom-3d'] = {
    kind: 'scene-module',
    base64: Buffer.from(customSource, 'utf8').toString('base64'),
  }

  const config = r.stages.club
  delete config.shots
  delete config.lamp
  delete config.beats
  config.layers = [{ ...config.layers[0], scale: 1.65, parallax: 0.88 }]

  r.pages = {
    board: {
      type: 'papercraft-board',
      board: boardKind,
      lighting: boardLighting,
      title: boardKind === 'cork' ? 'Corkboard Evidence Map' : '3D Papercraft Chalkboard',
      subtitle: 'Thick strips · Pushpin shadows · Camera follow',
      cameraFollow: true,
      strips: [
        {
          id: 'step1', text: '1. Single WebGL2', subtext: 'Shared Three.js + rig', badge: 'CORE',
          at: [-0.98, 0.28], size: [0.96, 0.40], thickness: 0.022, tiltDeg: -2.6, pinColor: '#c94032',
        },
        {
          id: 'step2', text: '2. Slap-Stick', subtext: 'GSAP spring bounce', badge: 'BEAT',
          at: [0.02, 0.16], size: [0.98, 0.40], thickness: 0.022, tiltDeg: 2.0, pinColor: '#1b6f6a',
          enterBeatId: 'bSlap2',
        },
        {
          id: 'step3', text: '3. Cast Shadows', subtext: '3D pushpins + strips', badge: 'PCF',
          at: [0.98, -0.26], size: [0.98, 0.40], thickness: 0.022, tiltDeg: -2.8, pinColor: '#df9a2c',
          enterFrame: '@word:cBoard.pin.start',
        },
      ],
      links: [
        { from: 'step1', to: 'step2', style: boardKind === 'cork' ? 'yarn' : 'chalk', color: boardKind === 'cork' ? '#cf3f35' : '#ffca54' },
        { from: 'step2', to: 'step3', style: boardKind === 'cork' ? 'yarn' : 'chalk', color: boardKind === 'cork' ? '#e5a638' : '#80d9c3' },
      ],
      events: [
        { action: 'insert', target: 'step2', beatId: 'bSlap2' },
        { action: 'pop', target: 'step3', frame: '@word:cBoard.pin.start', duration: 14 },
        { action: 'focus', target: 'step3', beatId: 'bCamFollow', zoom: 1.36 },
      ],
    },
    notebook: {
      type: 'papercraft-notebook',
      lighting: 'day',
      desk: 'cutting-mat',
      title: '3D Curved Notebook & Origami Pop-Up',
      subtitle: 'Curved page turn · Highlighter · Rubber stamp',
      spreads: [
        {
          id: 'sp1',
          left: {
            heading: 'Craft Journal', tag: 'SPREAD 01', accent: '#1b6f6a',
            body: 'Physical paper pages bend smoothly across the stitched spine.',
            bullets: ['Curved 3D page turn', 'Dynamic curved shadows'],
          },
          right: {
            heading: 'Origami Notes', tag: 'POP-UP', accent: '#c94b34',
            bullets: ['V-fold origami prism', 'Chisel highlighter stroke', '3D wooden rubber stamp'],
            diagram: 'bars',
          },
          popup: { kind: 'origami-prism', color: '#e56f49', accent: '#1d6f6b', height: 0.44 },
          highlights: [
            { id: 'hl1', side: 'right', lineIndex: 1, color: '#ffe44d' },
          ],
          stamps: [
            { id: 'st1', side: 'right', text: 'APPROVED', subtext: 'OFFLINE 3D', at: [0.60, 0.695], color: '#b8322a', rotateDeg: -5 },
          ],
        },
        {
          id: 'sp2',
          left: {
            heading: 'Turned Spread', tag: 'SPREAD 02', accent: '#285a84',
            body: 'Front and back textures wrap seamlessly through 180 degrees.',
            bullets: ['Zero pixel drift', 'Paused GSAP seek'],
          },
          right: {
            heading: 'Arch Bridge', tag: 'ORIGAMI', accent: '#d67e36',
            bullets: ['Automatic crease fold', 'Spring pop-up lift'],
            diagram: 'flow',
          },
          popup: { kind: 'arch-bridge', color: '#e56f49', accent: '#1d6f6b', height: 0.40 },
        },
      ],
      events: [
        { action: 'highlight', target: 'hl1', beatId: 'bHighlight' },
        { action: 'impact', target: 'st1', beatId: 'bStamp' },
        { action: 'flip', target: 'sp2', beatId: 'bTurn' },
      ],
    },
    exploded: {
      type: 'diorama-3d',
      lighting: 'dusk',
      desk: 'cutting-mat',
      title: 'GLB & Paper Exploded Parts Diagram',
      subtitle: '3D spatial leader-line callouts',
      camera: [
        { frame: 0, eye: [1.65, 1.65, 4.15], aim: [0.02, 0.56, 0], fovY: 35 },
        { frame: 40, eye: [-0.95, 1.78, 4.35], aim: [0.02, 0.68, 0], fovY: 35 },
        { frame: 70, eye: [1.05, 1.66, 4.10], aim: [0.02, 0.66, 0], fovY: 34 },
      ],
      nodes: [
        {
          id: 'lantern',
          prop: 'lanternAssembly',
          at: [-0.62, 0, 0],
          explode: {
            distance: 0.62,
            parts: [
              { id: 'pedestal', offset: [0, -0.02, 0] },
              { id: 'frame', offset: [-0.36, 0.12, -0.16] },
              { id: 'core', offset: [0, 0.18, 0] },
              { id: 'ribs', offset: [0.40, 0.14, 0.18] },
              { id: 'diffuser', offset: [0, 0.34, 0.12] },
              { id: 'cap', offset: [0, 0.50, 0] },
            ],
          },
          keys: [
            { frame: 0, yaw: -15, explode: 0 },
            { frame: 26, yaw: 18, explode: 1, highlight: 0.35 },
            { frame: 68, yaw: 36, explode: 1, highlight: 0.2 },
          ],
        },
        {
          id: 'glbPart',
          prop: 'glbAssembly',
          at: [0.68, 0, 0],
          explode: {
            distance: 0.55,
            parts: [
              { id: 'base_plate', meshName: 'base_plate', offset: [0, -0.02, 0] },
              { id: 'core_prism', meshName: 'core_prism', offset: [0, 0.18, 0.08] },
              { id: 'top_ring', meshName: 'top_ring', offset: [0, 0.42, 0] },
            ],
          },
          keys: [
            { frame: 0, yaw: 10, explode: 0 },
            { frame: 26, yaw: -22, explode: 1 },
            { frame: 68, yaw: -40, explode: 1 },
          ],
        },
      ],
      callouts: [
        { id: 'cCap', nodeId: 'lantern', partId: 'cap', label: 'Pagoda Cap', detail: 'Folded top roof', side: 'left', color: '#ffca54', badge: '01' },
        { id: 'cRibs', nodeId: 'lantern', partId: 'ribs', label: 'Paper Ribs', detail: '6x cardboard fins', side: 'left', color: '#80d9c3', badge: '02', enterFrame: 12 },
        { id: 'cGlbTop', nodeId: 'glbPart', partId: 'top_ring', label: 'GLB Collar', detail: 'Static GLB mesh', side: 'right', color: '#ff8970', badge: '03', enterBeatId: 'bExplode' },
        { id: 'cGlbCore', nodeId: 'glbPart', partId: 'core_prism', label: 'GLB Core', detail: 'Shared shader', side: 'right', color: '#b6b0ef', badge: '04', enterBeatId: 'bExplode' },
      ],
      events: [
        { action: 'open', target: 'glbPart', beatId: 'bExplode', amount: 0.15 },
        { action: 'focus', target: 'cGlbTop', frame: 36, duration: 12 },
      ],
    },
    custom3d: {
      type: 'custom-stage3d',
      uri: 'asset://work/custom-3d',
      lighting: 'dusk',
      title: 'Per-Episode Custom 3D Case',
      subtitle: 'Controlled offline Three.js + GSAP',
      props: ['glbAssembly'],
      assets: { assembly: 'asset://work/multi-glb' },
      config: { accent: '#ffca54' },
      events: [
        { action: 'custom', target: 'custom-assembly', beatId: 'bCustom' },
      ],
    },
  }

  const show = `schema: Show/v1
id: stage3d-cases
canvas: {width: ${width}, height: ${height}, fps: 30, frames: 465}
assets:
  - {id: club, kind: stage}
  - {id: first, kind: actor}
  - {id: second, kind: actor}
  - {id: device, kind: prop}
  - {id: stand, kind: prop}
  - {id: board, kind: page, frames: 100}
  - {id: notebook, kind: page, frames: 100}
  - {id: exploded, kind: page, frames: 100}
  - {id: custom3d, kind: page, frames: 100}
  - {id: cap1, kind: text}
  - {id: cap2, kind: text}
  - {id: cap3, kind: text}
  - {id: cap4, kind: text}
speakers:
  - {id: mei, side: left}
  - {id: lin, side: right}
stage:
  set: club
  clock: holdOnPage
  nodes:
    - {id: a, asset: first, at: [-1.34, 0, -1.5], pivots: {}}
    - {id: b, asset: second, at: [1.34, 0, -1.5], pivots: {}}
    - {id: table, asset: stand, at: [0, 0, 0], pivots: {}}
    - {id: pc, asset: device, at: [0, 1.0175, -0.35], pivots: {focus: [0, 0.28, 0]}}
  actions: []
lighting:
  - {frame: 0, preset: day}
camera:
  - {frame: 0, eye: [0, 1.2975, 3.4], aim: pc.focus, fovY: 32}
shell: {shellRef: lab, left: mei, right: lin}
beats:
  - {beatId: bSlap2, action: insert, anchor: 132, duration: 14, screenIds: [B1]}
  - {beatId: bCamFollow, action: focus, anchor: 162, duration: 14, screenIds: [B1]}
  - {beatId: bHighlight, action: highlight, anchor: 202, duration: 14, screenIds: [B2]}
  - {beatId: bStamp, action: impact, anchor: 218, duration: 16, screenIds: [B2]}
  - {beatId: bTurn, action: flip, anchor: 238, duration: 24, screenIds: [B2]}
  - {beatId: bExplode, action: open, anchor: 290, duration: 16, screenIds: [B3]}
  - {beatId: bCustom, action: custom, anchor: 360, duration: 18, screenIds: [B4]}
edit:
  - {span: [0, 120], surface: A}
  - {span: [120, 195], surface: B, id: B1, page: board, sourceIn: 6, via: {kind: portal, span: [75, 120], carrier: pc.screen, path: {mode: pivot, yawDeg: 10, baseDeltaDeg: -120, openDeg: 102, ease: quintic, prerollFrames: 6}}}
  - {span: [195, 275], surface: B, id: B2, page: notebook, sourceIn: 0, via: {kind: disc, span: [188, 202]}}
  - {span: [275, 350], surface: B, id: B3, page: exploded, sourceIn: 0, via: {kind: disc, span: [268, 282]}}
  - {span: [350, 420], surface: B, id: B4, page: custom3d, sourceIn: 0, via: {kind: disc, span: [343, 357]}}
  - {span: [420, 465], surface: A, via: {kind: portal, span: [420, 462], carrier: pc.screen, path: {mode: reverse}}}
titles: []
captions: [cBoard, cBook, cExplode, cCustom]
`

  // 465 frames at 30fps = 15.5s => 744000 samples at 48kHz (1600 samples/frame)
  const cues = [
    {
      id: 'cBoard', speaker: 'mei', text: 'cap1', start: 120 * 1600, end: 185 * 1600,
      chars: [
        { c: 'P', aligned: true, start: 146 * 1600, end: 152 * 1600 },
        { c: 'i', aligned: true, start: 152 * 1600, end: 158 * 1600 },
        { c: 'n', aligned: true, start: 158 * 1600, end: 164 * 1600 },
      ],
      words: [{ id: 'pin', range: [0, 3] }],
    },
    { id: 'cBook', speaker: 'lin', text: 'cap2', start: 205 * 1600, end: 266 * 1600 },
    { id: 'cExplode', speaker: 'mei', text: 'cap3', start: 285 * 1600, end: 340 * 1600 },
    { id: 'cCustom', speaker: 'lin', text: 'cap4', start: 360 * 1600, end: 414 * 1600 },
  ]

  const plan = JSON.parse(execFileSync('python3', ['-B', '-c', `
import sys, json
from importlib import import_module
from core.domain.timeline.compiler import compile_show
from core.domain.work.plan import bind_paper, check_bindings
show, r, cues = json.load(sys.stdin)
voice = dict(audioId="silent", sampleRate=48000, samples=744000, cues=cues)
plan, _ = compile_show(show, voice, "silent")
import_module("core.media.import.inputs").resources(r)
check_bindings(r, plan)
plan = dict(plan, voiceEnvelope=dict(sampleRate=48000, stepSamples=1600, rms=[2400]*465))
print(json.dumps(bind_paper(r, plan, voice), default=dict))
`], { input: JSON.stringify([show, r, cues]), maxBuffer: 16 << 20 }))

  return { plan, pack }
}
