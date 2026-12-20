/**
 * Suite 2: 3D Page-Turning Notebook & Origami Pop-Up interactive case stage.
 * Features a real curved-surface 3D turning leaf with front/back textures & curved shadows,
 * 3D folded origami pop-up sculptures rising from the spine crease, animated highlighter
 * brush strokes, and a physical 3D wooden rubber stamp leaving permanent ink impressions.
 */
import { sample } from '../evaluate/frame.mjs'
import { cream, ink, red, yellow } from './art.mjs'
import {
  createDeskSurface,
  createLockedTimeline,
  createPaperTexture,
  createStage3dHarness,
  createWoodenStamp,
  drawTitleBanner,
  paintPaperGrain,
  registerStage3dText,
  seekLockedTimeline,
  wrapCanvasLines,
} from './case3d-engine.mjs'

const PAGE_W = 1.04
const PAGE_D = 1.36
const BLOCK_H = 0.064
const TOP_Y = BLOCK_H + 0.022
const STAMP_W = 0.30
const STAMP_D = 0.15

function lineYFrac(lineIndex) {
  return 0.42 + lineIndex * 0.080
}

function buildLeafTexture(T, renderer, leaf = {}, { side, paperColor, family, pageNo, seed, hasPopup = false }) {
  return createPaperTexture(T, renderer, {
    width: 768,
    height: 1004,
    draw(ctx, w, h) {
      // Warm book paper stock with subtle spine crease shading
      ctx.fillStyle = paperColor
      ctx.fillRect(0, 0, w, h)
      const crease = side === 'left'
        ? ctx.createLinearGradient(w - 110, 0, w, 0)
        : ctx.createLinearGradient(0, 0, 110, 0)
      crease.addColorStop(0, side === 'left' ? 'rgba(60, 38, 22, 0)' : 'rgba(60, 38, 22, 0.22)')
      crease.addColorStop(1, side === 'left' ? 'rgba(60, 38, 22, 0.22)' : 'rgba(60, 38, 22, 0)')
      ctx.fillStyle = crease
      ctx.fillRect(side === 'left' ? w - 110 : 0, 0, 110, h)

      // Ruled journal lines & margin rule
      ctx.strokeStyle = 'rgba(42, 88, 92, 0.14)'
      ctx.lineWidth = 2
      for (let i = 0; i < 9; i++) {
        const ly = Math.round(h * (0.28 + i * 0.072))
        ctx.beginPath(); ctx.moveTo(64, ly); ctx.lineTo(w - 64, ly); ctx.stroke()
      }
      ctx.strokeStyle = 'rgba(186, 72, 58, 0.28)'
      ctx.lineWidth = 2.5
      const marginX = side === 'left' ? 92 : 76
      ctx.beginPath(); ctx.moveTo(marginX, 56); ctx.lineTo(marginX, h - 64); ctx.stroke()

      paintPaperGrain(ctx, w, h, { seed, density: 0.75, lightAlpha: 0.06, darkAlpha: 0.06 })

      const accent = leaf.accent ?? '#1b6f6a'
      const textX = side === 'right' && hasPopup ? 238 : 108
      const maxTextW = side === 'left' && hasPopup ? w - 330 : side === 'right' && hasPopup ? w - 300 : w - 172

      // Tag chip + page number
      if (leaf.tag) {
        ctx.font = `800 22px ${family}`
        const tw = Math.min(240, ctx.measureText(leaf.tag).width + 36)
        const tagX = side === 'right' && hasPopup ? w - 76 - tw : 84
        ctx.fillStyle = accent
        ctx.beginPath(); ctx.roundRect(tagX, 58, tw, 38, 9); ctx.fill()
        ctx.fillStyle = cream
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(leaf.tag, tagX + tw / 2, 78)
      }
      ctx.font = `700 22px ${family}`
      ctx.fillStyle = '#755f52'
      ctx.textAlign = side === 'left' ? 'left' : 'right'
      ctx.fillText(String(pageNo).padStart(2, '0'), side === 'left' ? 84 : w - 84, h - 42)

      // Heading
      ctx.textAlign = 'left'
      ctx.textBaseline = 'alphabetic'
      let cursorY = 176
      if (leaf.heading) {
        ctx.fillStyle = ink
        ctx.font = `800 44px ${family}`
        const lines = wrapCanvasLines(ctx, leaf.heading, maxTextW, 2)
        for (const line of lines) {
          ctx.fillText(line, textX, cursorY)
          cursorY += 52
        }
        ctx.fillStyle = accent
        ctx.fillRect(textX, cursorY - 34, 140, 6)
        cursorY += 18
      }

      // Body copy
      if (leaf.body) {
        ctx.fillStyle = '#382a33'
        ctx.font = `600 28px ${family}`
        const lines = wrapCanvasLines(ctx, leaf.body, maxTextW, 3)
        for (const line of lines) {
          ctx.fillText(line, textX, cursorY)
          cursorY += 40
        }
        cursorY += 12
      }

      // Bullet points aligned with highlightable line slots (clear of upper-center pop-up!)
      const bullets = leaf.bullets ?? []
      bullets.forEach((item, idx) => {
        const y = Math.round(h * lineYFrac(idx))
        const bx = side === 'right' && hasPopup ? 216 : 118
        ctx.fillStyle = accent
        ctx.beginPath(); ctx.arc(bx, y - 9, 8, 0, Math.PI * 2); ctx.fill()
        ctx.fillStyle = ink
        ctx.font = `700 29px ${family}`
        const line = wrapCanvasLines(ctx, item, w - bx - 84, 1)[0] ?? item
        ctx.fillText(line, bx + 22, y)
      })

      // Optional crisp journal sketch diagram in lower zone
      if (leaf.diagram && leaf.diagram !== 'none') {
        const dx = 112, dy = h - 224, dw = w - 224, dh = 148
        ctx.fillStyle = 'rgba(255, 252, 240, 0.72)'
        ctx.strokeStyle = 'rgba(40, 38, 56, 0.25)'
        ctx.lineWidth = 3
        ctx.beginPath(); ctx.roundRect(dx, dy, dw, dh, 14); ctx.fill(); ctx.stroke()
        if (leaf.diagram === 'bars') {
          const vals = [0.42, 0.76, 0.92, 0.61]
          const cols = ['#d89e48', accent, red, '#3a668a']
          vals.forEach((v, i) => {
            const bx = dx + 46 + i * 118
            const bh = v * 96
            ctx.fillStyle = cols[i]
            ctx.beginPath(); ctx.roundRect(bx, dy + dh - 22 - bh, 68, bh, 8); ctx.fill()
          })
        } else if (leaf.diagram === 'flow') {
          const nodes = [dx + 86, dx + dw / 2, dx + dw - 86]
          ctx.strokeStyle = ink
          ctx.lineWidth = 5
          ctx.beginPath(); ctx.moveTo(nodes[0] + 44, dy + dh / 2); ctx.lineTo(nodes[2] - 44, dy + dh / 2); ctx.stroke()
          nodes.forEach((nx, i) => {
            ctx.fillStyle = [accent, yellow, red][i]
            ctx.beginPath(); ctx.roundRect(nx - 48, dy + dh / 2 - 28, 96, 56, 12); ctx.fill()
          })
        } else if (leaf.diagram === 'grid') {
          const cols = 4, rows = 3
          const gx = dx + 26, gy = dy + 18, gw = dw - 52, gh = dh - 36
          const cw = gw / cols, ch = gh / rows
          const highlights = [[0, 1, accent], [1, 0, yellow], [2, 2, red], [3, 1, accent]]
          for (const [cx, cy, c] of highlights) {
            ctx.fillStyle = c
            ctx.globalAlpha = 0.28
            ctx.fillRect(gx + cx * cw + 3, gy + cy * ch + 3, cw - 6, ch - 6)
          }
          ctx.globalAlpha = 1
          ctx.strokeStyle = 'rgba(40, 38, 56, 0.42)'
          ctx.lineWidth = 2.5
          for (let c = 0; c <= cols; c++) {
            const x = gx + c * cw
            ctx.beginPath(); ctx.moveTo(x, gy); ctx.lineTo(x, gy + gh); ctx.stroke()
          }
          for (let r = 0; r <= rows; r++) {
            const y = gy + r * ch
            ctx.beginPath(); ctx.moveTo(gx, y); ctx.lineTo(gx + gw, y); ctx.stroke()
          }
          ctx.fillStyle = ink
          for (const [cx, cy] of highlights) {
            ctx.beginPath()
            ctx.arc(gx + (cx + 0.5) * cw, gy + (cy + 0.5) * ch, 6.5, 0, Math.PI * 2)
            ctx.fill()
          }
        } else {
          ctx.strokeStyle = accent
          ctx.lineWidth = 4
          ctx.beginPath()
          ctx.moveTo(dx + 32, dy + dh - 28)
          ctx.quadraticCurveTo(dx + dw * 0.35, dy + 22, dx + dw * 0.65, dy + dh * 0.52)
          ctx.quadraticCurveTo(dx + dw * 0.85, dy + dh * 0.72, dx + dw - 34, dy + 26)
          ctx.stroke()
        }
      }
    },
  })
}

function buildStampTexture(T, renderer, stamp, family) {
  const col = stamp.color ?? '#b8322a'
  return createPaperTexture(T, renderer, {
    width: 512,
    height: 256,
    draw(ctx, w, h) {
      ctx.clearRect(0, 0, w, h)
      ctx.strokeStyle = col
      ctx.lineWidth = 14
      ctx.beginPath(); ctx.roundRect(18, 18, w - 36, h - 36, 22); ctx.stroke()
      ctx.lineWidth = 4.5
      ctx.beginPath(); ctx.roundRect(34, 34, w - 68, h - 68, 14); ctx.stroke()
      ctx.fillStyle = col
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = `900 ${stamp.subtext ? 62 : 76}px ${family}`
      ctx.fillText(stamp.text, w / 2, stamp.subtext ? 104 : 128, w - 96)
      if (stamp.subtext) {
        ctx.font = `800 32px ${family}`
        ctx.fillText(stamp.subtext, w / 2, 174, w - 104)
      }
      // Subtle vintage dry-ink stipple cutout for realistic physical stamp texture
      ctx.globalCompositeOperation = 'destination-out'
      paintPaperGrain(ctx, w, h, { seed: 613, density: 0.45, lightAlpha: 0.22, darkAlpha: 0.22 })
      ctx.globalCompositeOperation = 'source-over'
    },
  })
}

function createOrigamiPopup(T, paints, spec, owned) {
  const root = new T.Group()
  const kind = spec.kind ?? 'origami-prism'
  const primary = spec.color ?? '#e56f49'
  const accent = spec.accent ?? '#2a7d79'
  const h = spec.height ?? 0.38
  const panels = []

  const addPanel = (w, ph, depth, col, x, y, z, rx = 0, ry = 0, rz = 0, parent = root) => {
    const geo = new T.BoxGeometry(w, ph, depth)
    owned.push(geo)
    const mesh = new T.Mesh(geo, paints.ink(col, 'PAGE'))
    mesh.position.set(x, y, z)
    mesh.rotation.set(rx, ry, rz)
    mesh.castShadow = true
    mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }

  if (kind === 'arch-bridge') {
    for (const sx of [-1, 1]) {
      addPanel(0.12, h * 0.84, 0.012, accent, sx * 0.19, h * 0.42, 0, 0, 0, sx * 0.08)
    }
    addPanel(0.46, 0.016, 0.20, '#e8be76', 0, h * 0.84, 0)
    addPanel(0.32, 0.14, 0.014, primary, 0, h * 0.62, 0.10)
  } else if (kind === 'layered-cards') {
    const specs = [
      { z: -0.26, w: 0.72, ph: h * 1.15, col: accent },
      { z: 0.0, w: 0.56, ph: h * 0.88, col: primary },
      { z: 0.24, w: 0.42, ph: h * 0.62, col: yellow },
    ]
    for (const s of specs) {
      const g = new T.Group()
      g.position.set(0, 0, s.z)
      addPanel(s.w, s.ph, 0.012, s.col, 0, s.ph / 2, 0, 0, 0, 0, g)
      addPanel(0.08, s.ph * 0.52, 0.01, cream, -s.w * 0.34, s.ph * 0.26, 0.08, -0.35, 0, 0, g)
      addPanel(0.08, s.ph * 0.52, 0.01, cream, s.w * 0.34, s.ph * 0.26, 0.08, -0.35, 0, 0, g)
      root.add(g)
      panels.push({ obj: g, mode: 'hinge' })
    }
  } else if (kind === 'lantern-fold') {
    const oct = new T.OctahedronGeometry(h * 0.46)
    owned.push(oct)
    const m = new T.Mesh(oct, paints.ink(primary, 'PAGE'))
    m.position.y = h * 0.78
    m.castShadow = true; m.receiveShadow = true
    root.add(m)
    addPanel(0.48, 0.014, 0.06, accent, -0.14, h * 0.42, 0, 0, 0, 0.92)
    addPanel(0.48, 0.014, 0.06, accent, 0.14, h * 0.42, 0, 0, 0, -0.92)
  } else if (kind === 'step-pyramid') {
    const tiers = [
      { w: 0.66, d: 0.52, y: 0.05, ph: h * 0.28, col: accent },
      { w: 0.46, d: 0.36, y: h * 0.28, ph: h * 0.28, col: primary },
      { w: 0.26, d: 0.22, y: h * 0.56, ph: h * 0.30, col: yellow },
    ]
    for (const tier of tiers) {
      addPanel(tier.w, tier.ph, tier.d, tier.col, 0, tier.y + tier.ph / 2, 0)
    }
  } else {
    // origami-prism: crisp compact V-folded double wing papercraft sculpture
    for (const sx of [-1, 1]) {
      const wing = new T.Group()
      wing.position.set(0, 0, 0)
      addPanel(0.24, h * 0.92, 0.012, sx < 0 ? primary : accent, sx * 0.12, h * 0.46, -0.04, 0, -sx * 0.44, 0, wing)
      addPanel(0.17, h * 0.60, 0.012, '#ebd19c', sx * 0.17, h * 0.30, 0.11, 0, -sx * 0.30, 0, wing)
      addPanel(0.13, h * 0.38, 0.010, yellow, sx * 0.08, h * 0.66, 0.05, 0.14, -sx * 0.56, sx * 0.22, wing)
      root.add(wing)
      panels.push({ obj: wing, mode: 'vfold', side: sx })
    }
  }

  return {
    group: root,
    setUnfold(amount) {
      const k = Math.max(0, Math.min(1.18, amount))
      root.visible = k > 0.01
      if (!root.visible) return
      const sy = Math.max(0.02, k)
      root.scale.set(1, sy, 1)
      for (const p of panels) {
        if (p.mode === 'hinge') {
          p.obj.rotation.x = -(1 - Math.min(1, k)) * (Math.PI * 0.47)
        } else if (p.mode === 'vfold') {
          p.obj.rotation.z = p.side * (1 - Math.min(1, k)) * 1.15
        }
      }
    },
  }
}

function turningLeafBase(u, v, p) {
  const baseAngle = p * Math.PI
  const liftAmp = Math.sin(p * Math.PI)
  const edgeLag = Math.abs(v) * 0.24 * liftAmp
  const bend = Math.sin(u * Math.PI * 0.85) * 0.52 * liftAmp
  const theta = Math.max(0, Math.min(Math.PI, baseAngle - bend - edgeLag * u))
  const r = u * PAGE_W
  const arch = Math.sin(u * Math.PI) * 0.22 * liftAmp
  return [
    Math.cos(theta) * r,
    Math.sin(theta) * r + arch,
    v * PAGE_D - Math.sin(u * Math.PI) * 0.028 * liftAmp * Math.sign(v || 1),
  ]
}

/**
 * Evaluates a point on the curved turning paper leaf (anchored at x=0 spine)
 * with an offset along the exact curve normal so front/back faces, highlighter
 * strokes, and ink stamps ride together with zero z-fighting at every angle.
 */
function evalTurningLeafPoint(u, v, p, normalOffset = 0) {
  const [x, y, z] = turningLeafBase(u, v, p)
  if (!normalOffset) return [x, y, z]
  const eps = 0.002
  const [x0, y0] = turningLeafBase(Math.max(0, u - eps), v, p)
  const [x1, y1] = turningLeafBase(Math.min(1, u + eps), v, p)
  const dx = x1 - x0
  const dy = y1 - y0
  const len = Math.hypot(dx, dy) || 1
  return [x + (-dy / len) * normalOffset, y + (dx / len) * normalOffset, z]
}

/**
 * Dynamically bends a 2D subdivided plane into a realistic curved turning paper leaf
 * anchored at the center spine (x=0). progress=0 rests on right page; progress=1 rests on left page.
 */
function deformTurningLeaf(geometry, progress, normalSign = 1) {
  const pos = geometry.attributes.position
  const segX = geometry.parameters.widthSegments
  const segY = geometry.parameters.heightSegments
  const p = Math.max(0, Math.min(1, progress))
  const offset = normalSign < 0 ? -0.0018 : 0.0018

  for (let iy = 0; iy <= segY; iy++) {
    const v = iy / segY - 0.5
    for (let ix = 0; ix <= segX; ix++) {
      const u = ix / segX
      const idx = iy * (segX + 1) + ix
      const [x, y, z] = evalTurningLeafPoint(u, v, p, offset)
      pos.setXYZ(idx, x, y, z)
    }
  }
  pos.needsUpdate = true
  geometry.computeVertexNormals()
}

function buildSurfaceMarkMapping(geo, centerX, centerZ, rotY) {
  const pos = geo.attributes.position
  const count = pos.count
  const flat = new Float32Array(count * 3)
  const uvPage = new Float32Array(count * 2)
  const c = Math.cos(rotY)
  const s = Math.sin(rotY)
  for (let i = 0; i < count; i++) {
    const lx = pos.getX(i)
    const lz = pos.getZ(i)
    const wx = centerX + lx * c + lz * s
    const wz = centerZ - lx * s + lz * c
    flat[i * 3] = wx
    flat[i * 3 + 1] = 0
    flat[i * 3 + 2] = wz
    uvPage[i * 2] = Math.max(0.002, Math.min(0.998, (wx - 0.005) / PAGE_W))
    uvPage[i * 2 + 1] = Math.max(-0.498, Math.min(0.498, wz / PAGE_D))
    pos.setXYZ(i, wx, 0, wz)
  }
  pos.needsUpdate = true
  return { flat, uvPage }
}

function setSurfaceMarkShape(mark, progress, normalOffset) {
  const pos = mark.geo.attributes.position
  const count = pos.count
  if (progress === null) {
    if (!mark.curved) return
    const { flat } = mark.mapping
    for (let i = 0; i < count; i++) {
      pos.setXYZ(i, flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2])
    }
    pos.needsUpdate = true
    mark.mesh.position.y = mark.flatY
    mark.curved = false
    return
  }
  const { uvPage } = mark.mapping
  for (let i = 0; i < count; i++) {
    const [x, y, z] = evalTurningLeafPoint(uvPage[i * 2], uvPage[i * 2 + 1], progress, normalOffset)
    pos.setXYZ(i, x, y, z)
  }
  pos.needsUpdate = true
  mark.mesh.position.y = TOP_Y + 0.003
  mark.curved = true
}

function createHighlighterQuad(T, colorHex, width, height) {
  const geo = new T.PlaneGeometry(width, height, 12, 2)
  geo.rotateX(-Math.PI / 2)
  const uniforms = {
    uColor: { value: new T.Color(colorHex) },
    uProgress: { value: 0 },
  }
  const mat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.FrontSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    uniforms,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uProgress;
      varying vec2 vUv;
      void main() {
        // Angled chisel felt-tip leading edge
        float edge = vUv.x + (vUv.y - 0.5) * 0.05;
        if (uProgress <= 0.001 || edge > uProgress) discard;
        float tipFade = smoothstep(uProgress, max(0.0, uProgress - 0.035), edge);
        float verticalSoft = smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.86, vUv.y);
        float startSoft = smoothstep(0.0, 0.025, vUv.x);
        float alpha = 0.44 * tipFade * verticalSoft * startSoft;
        gl_FragColor = vec4(uColor, alpha);
      }`,
  })
  const mesh = new T.Mesh(geo, mat)
  mesh.renderOrder = 10
  mesh.frustumCulled = false
  return { mesh, geo, mat, uniforms }
}

export function papercraftNotebook(spec, handles, inputs) {
  const { context, renderer, compositor, gsap, width, height, mode = 'final' } = handles
  const { THREE: T } = context
  const fps = inputs.fps
  const toSec = f => f * fps.q / fps.p
  const lighting = spec.lighting ?? 'dusk'
  const coverColor = spec.coverColor ?? '#1b4f52'
  const paperColor = spec.paperColor ?? '#fbf1da'

  const harness = createStage3dHarness({
    context, renderer, compositor, width, height, mode,
    center: [0, 0.14, 0.05],
    fov: 34,
    bgColor: [0.07, 0.16, 0.19],
  })
  const { scene, paints } = harness
  const owned = []
  const own = item => { owned.push(item); return item }

  // Craft desk surface
  const desk = own(createDeskSurface(T, renderer, paints, {
    style: spec.desk ?? 'cutting-mat',
    color: spec.deskColor ?? null,
    width: 14,
    depth: 10,
  }))
  scene.add(desk.mesh)

  // Hardcover open book base & page block edges
  const bookGroup = new T.Group()
  scene.add(bookGroup)
  const addBox = (w, h, d, col, x, y, z) => {
    const g = own(new T.BoxGeometry(w, h, d))
    const m = new T.Mesh(g, paints.ink(col, 'PAGE'))
    m.position.set(x, y, z)
    m.castShadow = true
    m.receiveShadow = true
    bookGroup.add(m)
    return m
  }
  // Left & right hardcover boards + spine
  addBox(PAGE_W + 0.08, 0.022, PAGE_D + 0.08, coverColor, -(PAGE_W / 2 + 0.02), 0.011, 0)
  addBox(PAGE_W + 0.08, 0.022, PAGE_D + 0.08, coverColor, PAGE_W / 2 + 0.02, 0.011, 0)
  addBox(0.11, 0.028, PAGE_D + 0.09, '#12373a', 0, 0.014, 0)
  // Stacked paper blocks
  const stackTex = own(createPaperTexture(T, renderer, {
    width: 256,
    height: 128,
    draw(ctx, w, h) {
      ctx.fillStyle = '#ead8b6'
      ctx.fillRect(0, 0, w, h)
      for (let y = 4; y < h; y += 8) {
        ctx.fillStyle = y % 16 === 0 ? 'rgba(92, 62, 38, 0.24)' : 'rgba(255, 250, 236, 0.35)'
        ctx.fillRect(0, y, w, 2)
      }
    },
  }))
  const blockMat = paints.ink('#ffffff', 'PAGE ART MODEL', stackTex)
  for (const sx of [-1, 1]) {
    const geo = own(new T.BoxGeometry(PAGE_W, BLOCK_H, PAGE_D))
    const m = new T.Mesh(geo, blockMat)
    m.position.set(sx * (PAGE_W / 2 + 0.005), 0.022 + BLOCK_H / 2, 0)
    m.castShadow = true
    m.receiveShadow = true
    bookGroup.add(m)
  }
  // Bookmark ribbon extending out the bottom spine
  addBox(0.055, 0.005, 0.38, red, 0.02, 0.018, PAGE_D / 2 + 0.14)

  // Bake high-DPI textures & pop-ups for every spread
  const spreads = spec.spreads.map((sp, idx) => {
    const hasPopup = Boolean(sp.popup)
    const leftTex = own(buildLeafTexture(T, renderer, sp.left ?? {}, {
      side: 'left', paperColor, family: inputs.family, pageNo: idx * 2 + 1, seed: 307 + idx * 41, hasPopup,
    }))
    const rightTex = own(buildLeafTexture(T, renderer, sp.right ?? {}, {
      side: 'right', paperColor, family: inputs.family, pageNo: idx * 2 + 2, seed: 419 + idx * 53, hasPopup,
    }))
    const popup = sp.popup ? createOrigamiPopup(T, paints, sp.popup, owned) : null
    if (popup) {
      popup.group.position.set(0, TOP_Y + 0.002, -0.34)
      bookGroup.add(popup.group)
    }

    const highlights = (sp.highlights ?? []).map(hl => {
      const xStart = hl.side === 'right' && hasPopup ? 0.28 : 0.15
      const rect = hl.rect ?? [xStart, lineYFrac(hl.lineIndex ?? 0) - 0.030, 0.62, 0.048]
      const hw = rect[2] * PAGE_W
      const hd = rect[3] * PAGE_D
      const xCenter = hl.side === 'left'
        ? -PAGE_W + (rect[0] + rect[2] / 2) * PAGE_W - 0.005
        : (rect[0] + rect[2] / 2) * PAGE_W + 0.005
      const zCenter = (rect[1] + rect[3] / 2 - 0.5) * PAGE_D
      const quad = createHighlighterQuad(T, hl.color ?? '#ffe44d', hw, hd)
      own(quad.geo); own(quad.mat)
      const mapping = buildSurfaceMarkMapping(quad.geo, xCenter, zCenter, 0)
      const flatY = TOP_Y + 0.003
      quad.mesh.position.set(0, flatY, 0)
      bookGroup.add(quad.mesh)
      return {
        spec: hl,
        spreadIdx: idx,
        quad,
        mesh: quad.mesh,
        geo: quad.geo,
        mapping,
        flatY,
        curved: false,
        x: xCenter,
        z: zCenter,
        anim: { progress: 0 },
      }
    })

    const stamps = (sp.stamps ?? []).map(st => {
      const tex = own(buildStampTexture(T, renderer, st, inputs.family))
      const geo = own(new T.PlaneGeometry(STAMP_W, STAMP_D, 10, 4))
      geo.rotateX(-Math.PI / 2)
      const mat = own(new T.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: T.FrontSide,
        polygonOffset: true,
        polygonOffsetFactor: -3,
      }))
      const mesh = new T.Mesh(geo, mat)
      const [u, v] = st.at ?? [0.58, 0.70]
      const x = st.side === 'left' ? -PAGE_W + u * PAGE_W - 0.005 : u * PAGE_W + 0.005
      const z = (v - 0.5) * PAGE_D
      const rot = -((st.rotateDeg ?? -6) * Math.PI) / 180
      const mapping = buildSurfaceMarkMapping(geo, x, z, rot)
      const flatY = TOP_Y + 0.004
      mesh.position.set(0, flatY, 0)
      mesh.renderOrder = 15
      mesh.frustumCulled = false
      bookGroup.add(mesh)
      return {
        spec: st,
        spreadIdx: idx,
        mesh,
        geo,
        mat,
        mapping,
        flatY,
        curved: false,
        x,
        z,
        rot,
        anim: { inked: 0 },
      }
    })

    return { spec: sp, idx, leftTex, rightTex, popup, highlights, stamps }
  })

  // Static left & right top surface leaves for the active spread (unique unshared materials so swaps never alias)
  const flatGeo = own(new T.PlaneGeometry(PAGE_W, PAGE_D))
  flatGeo.rotateX(-Math.PI / 2)
  const leftLeafMesh = new T.Mesh(flatGeo, paints.ink('#ffffff', 'PAGE ART MODEL', spreads[0].leftTex, {}))
  leftLeafMesh.position.set(-PAGE_W / 2 - 0.005, TOP_Y, 0)
  leftLeafMesh.receiveShadow = true
  const rightLeafMesh = new T.Mesh(flatGeo, paints.ink('#ffffff', 'PAGE ART MODEL', spreads[0].rightTex, {}))
  rightLeafMesh.position.set(PAGE_W / 2 + 0.005, TOP_Y, 0)
  rightLeafMesh.receiveShadow = true
  bookGroup.add(leftLeafMesh, rightLeafMesh)

  // Real curved-surface 3D turning leaf (front + back meshes with live curved normals & castShadow)
  const turnFrontGeo = own(new T.PlaneGeometry(PAGE_W, PAGE_D, 28, 10))
  const turnBackGeo = own(new T.PlaneGeometry(PAGE_W, PAGE_D, 28, 10))
  // Flip back-face UVs horizontally so the incoming left page reads left-to-right once turned 180deg
  const backUv = turnBackGeo.attributes.uv
  for (let i = 0; i < backUv.count; i++) backUv.setX(i, 1 - backUv.getX(i))
  const turnFrontMat = paints.ink('#ffffff', 'PAGE ART MODEL', spreads[0].rightTex, {})
  turnFrontMat.side = T.FrontSide
  const turnBackMat = paints.ink('#ffffff', 'PAGE ART MODEL', spreads[0].leftTex, {})
  turnBackMat.side = T.BackSide
  const turnFrontMesh = new T.Mesh(turnFrontGeo, turnFrontMat)
  const turnBackMesh = new T.Mesh(turnBackGeo, turnBackMat)
  turnFrontMesh.position.y = TOP_Y + 0.003
  turnBackMesh.position.y = TOP_Y + 0.003
  turnFrontMesh.castShadow = turnFrontMesh.receiveShadow = true
  turnBackMesh.castShadow = turnBackMesh.receiveShadow = true
  turnFrontMesh.frustumCulled = turnBackMesh.frustumCulled = false
  turnFrontMesh.visible = turnBackMesh.visible = false
  bookGroup.add(turnFrontMesh, turnBackMesh)

  // Physical 3D wooden rubber stamp prop (matched proportionally to STAMP_W x STAMP_D ink impression)
  const stampProp = own(createWoodenStamp(T, paints, { width: STAMP_W, depth: STAMP_D }))
  stampProp.group.visible = false
  bookGroup.add(stampProp.group)

  // Indexes for beat target resolution
  const spreadById = new Map(spreads.map(s => [s.spec.id, s]))
  const hlById = new Map(spreads.flatMap(s => s.highlights.map(h => [h.spec.id, h])))
  const stById = new Map(spreads.flatMap(s => s.stamps.map(st => [st.spec.id, st])))

  // Animation state driven by locked GSAP timeline
  const defaultEye = [0.05, 2.42, 2.52]
  const defaultAim = [0.0, 0.14, 0.06]
  const defaultFov = 34
  const initCam = spec.camera?.[0] ?? { eye: defaultEye, aim: defaultAim, fovY: defaultFov }
  const camAnim = {
    ex: initCam.eye[0], ey: initCam.eye[1], ez: initCam.eye[2],
    ax: initCam.aim[0], ay: initCam.aim[1], az: initCam.aim[2],
    fov: initCam.fovY,
  }
  const bookAnim = {
    spreadProgress: 0, // continuous spread index: 0..spreads.length-1 (fractional part = curved page turn!)
    popupBoost: 1,
    stampActive: 0,
    stampX: 0.5,
    stampZ: 0.25,
    stampY: TOP_Y + 0.65,
    stampRx: 0.22,
    stampRz: -0.14,
    stampRy: 0,
  }

  // Build deterministic paused GSAP timeline
  const tl = createLockedTimeline(gsap, timeline => {
    let currentSpread = 0
    for (const ev of spec.events ?? []) {
      const t0 = toSec(ev.frame)
      const dur = Math.max(0.28, toSec(Math.max(10, ev.duration ?? 16)))

      if (ev.action === 'flip' || ev.action === 'advance') {
        const dest = spreadById.get(ev.target)?.idx ?? Math.min(spreads.length - 1, currentSpread + 1)
        if (dest !== currentSpread) {
          timeline.to(bookAnim, {
            spreadProgress: dest,
            duration: dur,
            ease: 'power2.inOut',
          }, t0)
          currentSpread = dest
        }
      } else if (ev.action === 'pop' || ev.action === 'open' || ev.action === 'reveal') {
        timeline.fromTo(bookAnim,
          { popupBoost: 0.05 },
          { popupBoost: 1.0, duration: dur, ease: 'elastic.out(1, 0.52)', immediateRender: false },
          t0
        )
      } else if (ev.action === 'highlight') {
        const hl = hlById.get(ev.target)
        if (hl) {
          timeline.to(hl.anim, {
            progress: 1,
            duration: dur,
            ease: 'power2.inOut',
          }, t0)
        }
      } else if (ev.action === 'stamp' || ev.action === 'impact') {
        const st = stById.get(ev.target)
        if (st) {
          const approach = dur * 0.34
          const press = dur * 0.18
          const lift = dur * 0.48
          timeline.set(bookAnim, {
            stampActive: 1,
            stampX: st.x,
            stampZ: st.z,
            stampY: TOP_Y + 0.62,
            stampRx: 0.24,
            stampRz: -0.18,
            stampRy: st.rot,
          }, t0)
          timeline.to(bookAnim, {
            stampY: TOP_Y + 0.002,
            stampRx: 0,
            stampRz: 0,
            duration: approach,
            ease: 'power3.in',
          }, t0)
          timeline.set(st.anim, { inked: 1 }, t0 + approach)
          timeline.to(bookAnim, {
            stampY: TOP_Y - 0.002,
            duration: press * 0.5,
            ease: 'power1.out',
          }, t0 + approach)
          timeline.to(bookAnim, {
            stampY: TOP_Y + 0.68,
            stampRx: -0.18,
            stampRz: 0.16,
            duration: lift,
            ease: 'back.out(1.4)',
          }, t0 + approach + press)
          timeline.set(bookAnim, { stampActive: 0 }, t0 + approach + press + lift)
        }
      } else if ((ev.action === 'focus' || ev.action === 'zoom') && !spec.camera?.length) {
        const hl = hlById.get(ev.target)
        const st = stById.get(ev.target)
        let tx = 0, ty = 0.16, tz = 0.05, zoom = ev.zoom ?? 1.24
        if (ev.target === 'left') { tx = -0.46; tz = 0.04 }
        else if (ev.target === 'right') { tx = 0.46; tz = 0.04 }
        else if (ev.target === 'popup') { tx = 0; ty = 0.26; tz = -0.02; zoom = ev.zoom ?? 1.32 }
        else if (hl) { tx = hl.x * 0.72; tz = hl.z * 0.55; zoom = ev.zoom ?? 1.28 }
        else if (st) { tx = st.x * 0.72; tz = st.z * 0.55; zoom = ev.zoom ?? 1.32 }
        else if (ev.target === 'all') { zoom = 1 }
        timeline.to(camAnim, {
          ex: tx * 0.65 + defaultEye[0],
          ey: defaultEye[1] / zoom,
          ez: defaultEye[2] / zoom,
          ax: tx,
          ay: ty,
          az: tz,
          fov: defaultFov - (zoom - 1) * 4,
          duration: dur,
          ease: 'power2.inOut',
        }, t0)
      }
    }
  })

  let lastFrame = null
  let lastInfo = null

  function syncScene(frame) {
    if (lastFrame === frame && lastInfo) return lastInfo
    seekLockedTimeline(gsap, tl, toSec(frame))
    const raw = Math.max(0, Math.min(spreads.length - 1, bookAnim.spreadProgress))
    const baseIdx = Math.min(spreads.length - 1, Math.floor(raw))
    const nextIdx = Math.min(spreads.length - 1, baseIdx + 1)
    const turn = raw - baseIdx
    const turning = turn > 0.002 && turn < 0.998 && nextIdx > baseIdx

    const cur = spreads[baseIdx]
    const nxt = spreads[nextIdx]
    const settled = turn >= 0.998 ? nxt : cur

    // Swap base static spread textures
    leftLeafMesh.material.uniforms.artwork.value = turning ? cur.leftTex : settled.leftTex
    rightLeafMesh.material.uniforms.artwork.value = turning ? nxt.rightTex : settled.rightTex

    // Deform curved turning leaf when in motion
    turnFrontMesh.visible = turning
    turnBackMesh.visible = turning
    if (turning) {
      turnFrontMat.uniforms.artwork.value = cur.rightTex
      turnBackMat.uniforms.artwork.value = nxt.leftTex
      deformTurningLeaf(turnFrontGeo, turn, 1)
      deformTurningLeaf(turnBackGeo, turn, -1)
    }

    // Fold/unfold origami pop-ups smoothly across turns
    const popFactor = turning
      ? (turn < 0.5 ? Math.max(0, 1 - turn * 2.2) : Math.max(0, (turn - 0.5) * 2.0))
      : bookAnim.popupBoost
    const activeSpreadIdx = turning ? (turn < 0.5 ? baseIdx : nextIdx) : settled.idx

    for (const sp of spreads) {
      if (sp.popup) {
        const unfold = sp.idx === activeSpreadIdx ? popFactor : 0
        sp.popup.setUnfold(unfold)
      }
      for (const hl of sp.highlights) {
        const side = hl.spec.side
        const onTurningRight = turning && sp.idx === baseIdx && side === 'right'
        const onFlatVisible = turning
          ? (sp.idx === baseIdx && side === 'left') || (sp.idx === nextIdx && side === 'right')
          : sp.idx === settled.idx
        const active = hl.anim.progress > 0.002 && (onTurningRight || onFlatVisible)
        hl.mesh.visible = active
        hl.quad.uniforms.uProgress.value = hl.anim.progress
        if (active && onTurningRight) setSurfaceMarkShape(hl, turn, 0.0045)
        else setSurfaceMarkShape(hl, null, 0)
      }
      for (const st of sp.stamps) {
        const side = st.spec.side
        const onTurningRight = turning && sp.idx === baseIdx && side === 'right'
        const onFlatVisible = turning
          ? (sp.idx === baseIdx && side === 'left') || (sp.idx === nextIdx && side === 'right')
          : sp.idx === settled.idx
        const active = st.anim.inked > 0.5 && (onTurningRight || onFlatVisible)
        st.mesh.visible = active
        st.mat.opacity = active ? 0.92 : 0
        if (active && onTurningRight) setSurfaceMarkShape(st, turn, 0.0065)
        else setSurfaceMarkShape(st, null, 0)
      }
    }

    // Physical wooden stamp prop
    stampProp.group.visible = bookAnim.stampActive > 0.5
    if (stampProp.group.visible) {
      stampProp.group.position.set(bookAnim.stampX, bookAnim.stampY, bookAnim.stampZ)
      stampProp.group.rotation.set(bookAnim.stampRx, bookAnim.stampRy, bookAnim.stampRz)
    }

    const view = spec.camera?.length
      ? (() => {
        const v = sample(spec.camera, frame, k => [...k.eye, ...k.aim, k.fovY])
        return { eye: v.slice(0, 3), aim: v.slice(3, 6), fovY: v[6] }
      })()
      : { eye: [camAnim.ex, camAnim.ey, camAnim.ez], aim: [camAnim.ax, camAnim.ay, camAnim.az], fovY: camAnim.fov }

    const info = { view, activeSpreadIdx, turn, turning, popFactor }
    lastFrame = frame
    lastInfo = info
    return info
  }

  return {
    draw(a, pageSpec, frame, immutableInputs) {
      const info = syncScene(frame)
      a.state.view = info.view
      a.state.spreadIndex = info.activeSpreadIdx
      a.state.pageTurn = Number(info.turn.toFixed(4))
      a.state.popupUnfold = Number(info.popFactor.toFixed(4))
      drawTitleBanner(a, pageSpec.title, pageSpec.subtitle, immutableInputs.reserved, yellow)

      const sp = spreads[info.activeSpreadIdx]
      a.state.transforms.push({
        id: sp.spec.id,
        turning: info.turning,
        pageTurn: a.state.pageTurn,
        popupUnfold: a.state.popupUnfold,
        stampActive: bookAnim.stampActive > 0.5,
      })
      for (const hl of sp.highlights) {
        a.state.transforms.push({
          id: hl.spec.id,
          highlightProgress: Number(hl.anim.progress.toFixed(4)),
          curvedOnTurn: hl.curved && hl.mesh.visible,
        })
      }
      for (const st of sp.stamps) {
        a.state.transforms.push({
          id: st.spec.id,
          stamped: st.anim.inked > 0.5,
          curvedOnTurn: st.curved && st.mesh.visible,
        })
      }

      // Register printed text for offline font glyph proof
      for (const side of ['left', 'right']) {
        const leaf = sp.spec[side]
        if (!leaf) continue
        if (leaf.heading) {
          registerStage3dText(a, immutableInputs.frames, {
            textId: `${sp.spec.id}-${side}-heading`,
            source: leaf.heading,
            role: 'heading',
            bounds: [22, 22, 10, 4],
            size: 42,
            weight: 800,
          })
        }
        if (leaf.body) {
          registerStage3dText(a, immutableInputs.frames, {
            textId: `${sp.spec.id}-${side}-body`,
            source: leaf.body,
            role: 'body',
            bounds: [22, 28, 10, 4],
            size: 28,
            weight: 600,
          })
        }
        for (const [bi, bullet] of (leaf.bullets ?? []).entries()) {
          registerStage3dText(a, immutableInputs.frames, {
            textId: `${sp.spec.id}-${side}-b${bi}`,
            source: bullet,
            role: 'bullet',
            bounds: [22, 34, 10, 3],
            size: 28,
            weight: 700,
          })
        }
      }
      for (const st of sp.stamps) {
        if (st.anim.inked > 0.5) {
          registerStage3dText(a, immutableInputs.frames, {
            textId: st.spec.id,
            source: st.spec.text,
            role: 'stamp',
            bounds: [55, 55, 10, 4],
            size: 54,
            weight: 900,
          })
        }
      }
      a.state.stage3dFrame = frame
    },
    textureFrame(state, pool) {
      const frame = state.stage3dFrame ?? 0
      const info = syncScene(frame)
      return harness.renderLease(state, pool, {
        view: info.view,
        lighting,
        seconds: toSec(frame),
      })
    },
    dispose() {
      lastFrame = lastInfo = null
      tl.kill()
      for (const item of owned) item.dispose()
      harness.dispose()
    },
  }
}
