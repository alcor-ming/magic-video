/**
 * Shared deterministic Three.js + GSAP physical papercraft engine for Side B 3D case stages.
 * Reuses the host's single Three.js instance, single WebGL2 renderer/context, Side A rig lighting,
 * and inkFactory papercraft materials with zero extra DOM canvases and bit-exact random-seek parity.
 */
import { setView } from '../camera/optics.mjs'
import { intersects, safeZoneFor, shellRects } from '../evaluate/frame.mjs'
import { rig } from '../lighting/rig.mjs'
import { inkFactory } from '../materials/ink.mjs'
import { cream, ink, percent, red, yellow } from './art.mjs'

export function freezeGsap(gsap) {
  gsap.ticker.lagSmoothing(0)
  gsap.ticker.sleep()
}

export function createLockedTimeline(gsap, build) {
  freezeGsap(gsap)
  const tl = gsap.timeline({
    paused: true,
    smoothChildTiming: false,
    autoRemoveChildren: false,
  })
  build(tl)
  // Pre-cache all tween start/end snapshots so forward, random, and cold seeks match bit-for-bit.
  tl.progress(1, true)
  tl.progress(0, true)
  freezeGsap(gsap)
  return tl
}

export function seekLockedTimeline(gsap, tl, time) {
  const t = Math.max(0, Number.isFinite(time) ? time : 0)
  if (!tl.paused()) tl.pause()
  // Never call tl.render(t, false, true) when totalTime() === t: GSAP walks overlapping
  // tweens forward on forced same-time renders, clobbering earlier tweens' initial values.
  if (tl.totalTime() !== t) tl.totalTime(t, false)
  freezeGsap(gsap)
  return tl.totalTime()
}

export function pageSafeZoneFor(inputs, brandRect = null) {
  const fakeShell = inputs.shell
    ? [
      { side: 'left', rect: shellRects.left },
      { side: 'right', rect: shellRects.right },
    ]
    : []
  return safeZoneFor({ shell: fakeShell, overlaySlot: null }, brandRect)
}

function deterministicNoise(seed = 417) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

export function paintPaperGrain(ctx, width, height, { seed = 417, density = 1, lightAlpha = 0.06, darkAlpha = 0.05 } = {}) {
  const next = deterministicNoise(seed)
  // Soft painterly craft washes + sparse organic fibers (high visual tactility, PNG-friendly entropy)
  const washes = Math.round(48 * Math.min(2, density))
  for (let i = 0; i < washes; i++) {
    const x = next() * width
    const y = next() * height
    const rx = 28 + next() * 96
    const ry = 14 + next() * 44
    ctx.fillStyle = next() < 0.5
      ? `rgba(52, 30, 20, ${darkAlpha * 0.45})`
      : `rgba(255, 248, 224, ${lightAlpha * 0.48})`
    ctx.beginPath()
    ctx.ellipse(x, y, rx, ry, (next() - 0.5) * 0.6, 0, Math.PI * 2)
    ctx.fill()
  }
  const fibers = Math.round(240 * density)
  for (let i = 0; i < fibers; i++) {
    const x = next() * width
    const y = next() * height
    const w = 6 + next() * 18
    const h = 1.5 + next() * 2.5
    ctx.fillStyle = next() < 0.5
      ? `rgba(60, 34, 24, ${darkAlpha})`
      : `rgba(255, 248, 224, ${lightAlpha})`
    ctx.fillRect(x, y, w, h)
  }
}

export function createPaperTexture(T, renderer, { width, height, draw }) {
  const canvas = new OffscreenCanvas(width, height)
  // willReadFrequently:true locks Chromium to deterministic CPU Skia rasterization (matching page.mjs)
  const ctx = canvas.getContext('2d', { alpha: true, willReadFrequently: true })
  ctx.lineJoin = ctx.lineCap = 'round'
  draw(ctx, width, height)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.anisotropy = Math.min(8, renderer?.capabilities?.getMaxAnisotropy?.() || 4)
  map.needsUpdate = true
  return map
}

export function wrapCanvasLines(ctx, text, maxWidth, maxLines = 4) {
  if (!text) return []
  const raw = String(text).split(/\r?\n/)
  const lines = []
  for (const para of raw) {
    if (!para) continue
    // Tokenize into whitespace-delimited words for Latin text and individual chars for CJK
    const tokens = para.match(/[A-Za-z0-9_.-]+|\s+|./gu) ?? []
    let current = ''
    for (const token of tokens) {
      const candidate = current + token
      if (current && ctx.measureText(candidate.trimEnd()).width > maxWidth) {
        lines.push(current.trimEnd())
        current = token.trimStart()
        if (lines.length >= maxLines) break
      } else {
        current = candidate
      }
    }
    if (current.trim() && lines.length < maxLines) lines.push(current.trimEnd())
    if (lines.length >= maxLines) break
  }
  return lines
}

export function applyStudioLighting(lights, preset = 'dusk', seconds = 0) {
  const vec = ['day', 'dusk', 'night'].map(k => Number(k === preset))
  lights.set({ lighting: vec }, false, 1, { seconds })
  const u = lights.uniforms
  if (preset === 'day') {
    u.dayWeight.value = 0
    u.mood.value = 1
    u.fillSky.value.setRGB(0.43, 0.45, 0.47)
    u.fillGround.value.setRGB(0.34, 0.30, 0.26)
    u.keyFlux.value.setRGB(44, 41, 36)
    u.rimFlux.value.setRGB(20, 17, 14)
    u.dye.value.set(0.07, 0.04)
  } else if (preset === 'dusk') {
    u.fillSky.value.setRGB(0.35, 0.28, 0.31)
    u.fillGround.value.setRGB(0.29, 0.20, 0.15)
    u.keyFlux.value.setRGB(66, 38, 19)
    u.rimFlux.value.setRGB(36, 20, 10)
    u.dye.value.set(0.18, 0.12)
  } else {
    u.fillSky.value.setRGB(0.12, 0.16, 0.26)
    u.fillGround.value.setRGB(0.12, 0.10, 0.14)
    u.keyFlux.value.setRGB(36, 27, 16)
    u.rimFlux.value.setRGB(20, 14, 9)
    u.mood.value = 0.96
    u.dye.value.set(0.16, 0.10)
  }
}

export function createExtrudedPaperStrip(T, paints, {
  width,
  height,
  thickness = 0.012,
  faceMap,
  edgeColor = '#e6d3ad',
  backColor = '#d9c49e',
  glowUniform = null,
  glowColor = null,
}) {
  const geo = new T.BoxGeometry(width, height, thickness)
  const binding = glowUniform
    ? { defines: { PROP_GLOW: 1 }, uniforms: { propGlow: glowUniform, propGlowColor: glowColor } }
    : undefined
  const edgeMat = paints.ink(edgeColor, 'PAGE', null, binding)
  const backMat = paints.ink(backColor, 'PAGE', null, binding)
  const frontMat = paints.ink('#ffffff', 'PAGE ART MODEL', faceMap, binding)
  const mesh = new T.Mesh(geo, [edgeMat, edgeMat, edgeMat, edgeMat, frontMat, backMat])
  mesh.castShadow = true
  mesh.receiveShadow = true
  return { mesh, geometry: geo, frontMat }
}

function createPropAssembly(T, paints) {
  const group = new T.Group()
  const owned = []
  const add = (geo, col, y) => {
    owned.push(geo)
    const m = new T.Mesh(geo, paints.ink(col, 'PAGE'))
    m.position.y = y
    m.castShadow = true
    m.receiveShadow = true
    group.add(m)
    return m
  }
  return {
    group,
    add,
    dispose() {
      for (const g of owned) g.dispose()
    },
  }
}

export function createPushpin(T, paints, color = red) {
  const { group, add, dispose } = createPropAssembly(T, paints)
  // Pin points along -Z into the board once rotated x = +PI/2
  add(new T.CylinderGeometry(0.0038, 0.0018, 0.036, 10), '#c8ccd0', -0.012)
  add(new T.CylinderGeometry(0.018, 0.011, 0.010, 16), '#d9a44b', 0.008)
  add(new T.CylinderGeometry(0.012, 0.017, 0.024, 16), color, 0.025)
  add(new T.CylinderGeometry(0.024, 0.021, 0.013, 18), color, 0.041)
  add(new T.SphereGeometry(0.019, 14, 10), color, 0.046).scale.set(1, 0.38, 1)
  group.rotation.x = Math.PI / 2
  return { group, dispose }
}

export function createWoodenStamp(T, paints, {
  width = 0.30,
  depth = 0.15,
  woodColor = '#b97843',
  handleColor = '#8f5228',
  inkColor = '#b6342c',
} = {}) {
  const { group, add, dispose } = createPropAssembly(T, paints)
  // Rubber die pad at y=0..0.014 matches ink impression footprint cleanly
  add(new T.BoxGeometry(width, 0.014, depth), inkColor, 0.007)
  // Cushion foam layer
  add(new T.BoxGeometry(width + 0.012, 0.012, depth + 0.012), '#3d2a2d', 0.020)
  // Beveled wood base mount
  add(new T.BoxGeometry(width + 0.028, 0.036, depth + 0.028), woodColor, 0.044)
  // Brass ferrule collar
  add(new T.CylinderGeometry(0.025, 0.034, 0.022, 16), '#d8a64c', 0.072)
  // Turned wood neck & knob
  add(new T.CylinderGeometry(0.023, 0.019, 0.095, 16), handleColor, 0.125)
  add(new T.SphereGeometry(0.044, 16, 12), handleColor, 0.188).scale.set(1, 1.15, 1)
  return { group, dispose }
}

export function registerStage3dText(a, frames, {
  textId,
  source,
  role = 'label',
  bounds = [20, 20, 10, 4],
  readIntent = 'illustrative',
  size = 40,
  weight = 700,
}) {
  a.state.texts.push({
    textId,
    source,
    role,
    span: [0, frames],
    bounds,
    readIntent,
    size,
    weight,
  })
}

export function createDeskSurface(T, renderer, paints, {
  style = 'cutting-mat',
  contacts = null,
  width = 16,
  depth = 12,
  color = null,
} = {}) {
  const owned = []
  const tex = createPaperTexture(T, renderer, {
    width: 1024,
    height: 1024,
    draw(ctx, w, h) {
      if (style === 'wood') {
        ctx.fillStyle = color ?? '#7d4f32'
        ctx.fillRect(0, 0, w, h)
        for (let y = 0; y < h; y += 128) {
          ctx.fillStyle = (y / 128) % 2 ? '#875738' : '#774a2f'
          ctx.fillRect(0, y, w, 124)
          ctx.fillStyle = '#4e2d1a'
          ctx.fillRect(0, y + 124, w, 4)
        }
        paintPaperGrain(ctx, w, h, { seed: 911, density: 0.7, lightAlpha: 0.05, darkAlpha: 0.09 })
      } else if (style === 'blueprint') {
        ctx.fillStyle = color ?? '#1c425c'
        ctx.fillRect(0, 0, w, h)
        ctx.strokeStyle = 'rgba(218, 240, 255, 0.16)'
        ctx.lineWidth = 2
        for (let x = 0; x <= w; x += 64) {
          ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke()
        }
        for (let y = 0; y <= h; y += 64) {
          ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke()
        }
        ctx.strokeStyle = 'rgba(255, 244, 215, 0.34)'
        ctx.lineWidth = 4
        ctx.strokeRect(24, 24, w - 48, h - 48)
        paintPaperGrain(ctx, w, h, { seed: 331, density: 0.5, lightAlpha: 0.05, darkAlpha: 0.05 })
      } else if (style === 'cutting-mat') {
        ctx.fillStyle = color ?? '#215452'
        ctx.fillRect(0, 0, w, h)
        ctx.strokeStyle = 'rgba(246, 236, 200, 0.14)'
        ctx.lineWidth = 1.5
        for (let x = 32; x < w; x += 32) {
          ctx.beginPath(); ctx.moveTo(x, 32); ctx.lineTo(x, h - 32); ctx.stroke()
        }
        for (let y = 32; y < h; y += 32) {
          ctx.beginPath(); ctx.moveTo(32, y); ctx.lineTo(w - 32, y); ctx.stroke()
        }
        ctx.strokeStyle = 'rgba(252, 238, 198, 0.32)'
        ctx.lineWidth = 2.5
        for (let x = 32; x < w; x += 128) {
          ctx.beginPath(); ctx.moveTo(x, 32); ctx.lineTo(x, h - 32); ctx.stroke()
        }
        for (let y = 32; y < h; y += 128) {
          ctx.beginPath(); ctx.moveTo(32, y); ctx.lineTo(w - 32, y); ctx.stroke()
        }
        ctx.strokeRect(32, 32, w - 64, h - 64)
        // Ruler ticks near front edge
        ctx.fillStyle = 'rgba(255, 244, 215, 0.55)'
        for (let i = 0; i <= 48; i++) {
          const rx = 48 + i * ((w - 96) / 48)
          const th = i % 4 === 0 ? 18 : 9
          ctx.fillRect(rx - 1, h - 54 - th, 2, th)
        }
        paintPaperGrain(ctx, w, h, { seed: 503, density: 0.65, lightAlpha: 0.06, darkAlpha: 0.06 })
      } else {
        ctx.fillStyle = color ?? '#438383'
        ctx.fillRect(0, 0, w, h)
        paintPaperGrain(ctx, w, h, { seed: 223, density: 0.4, lightAlpha: 0.04, darkAlpha: 0.04 })
      }
    },
  })
  owned.push(tex)
  const geo = new T.BoxGeometry(width, 0.08, depth)
  owned.push(geo)
  const binding = contacts?.count
    ? { defines: { CONTACTS: contacts.count }, uniforms: contacts.uniforms }
    : undefined
  const mat = style === 'studio' && !color
    ? paints.ink('#438383', 'PAGE', null, binding)
    : paints.ink('#ffffff', 'PAGE ART MODEL', tex, binding)
  const mesh = new T.Mesh(geo, mat)
  mesh.position.y = -0.04
  mesh.receiveShadow = true
  return {
    mesh,
    dispose() {
      for (const item of owned) item.dispose()
    },
  }
}

export function projectToDesign(point3, camera) {
  const v = point3.clone().project(camera)
  return {
    x: (v.x * 0.5 + 0.5) * 1920,
    y: (0.5 - v.y * 0.5) * 1080,
    z: v.z,
    visible: v.z >= -1 && v.z <= 1,
  }
}

export function drawTitleBanner(a, title, subtitle, reserved = [], accent = yellow) {
  if (!title) return null
  const topY = 86
  const hasBrandLeft = reserved.some(r => r[1] < 16 && r[0] < 45)
  const cx = hasBrandLeft ? 1080 : 960
  const maxW = hasBrandLeft ? 820 : 1080
  a.paper(cx - maxW / 2 - 24, topY - 40, maxW + 48, subtitle ? 96 : 74, '#242235', 14)
  a.rect(cx - maxW / 2 - 16, topY - 32, 10, subtitle ? 80 : 58, accent, 5)
  a.text('title', title, cx + 6, subtitle ? topY - 6 : topY - 2, 42, cream, 'title', maxW - 36, true, 800)
  if (subtitle) {
    a.text('subtitle', subtitle, cx + 6, topY + 34, 22, '#e7d8b5', 'subtitle', maxW - 44, false, 600)
  }
  return percent([cx - maxW / 2 - 24, topY - 40, maxW + 48, subtitle ? 96 : 74])
}

export function layoutAndDrawCallouts(a, items, reserved = []) {
  const placed = [...reserved]
  const cardW = 356
  const marginX = 76
  const minY = 186
  const maxY = 815
  const out = []

  const sorted = [...items].sort((l, r) => l.ay - r.ay)
  for (const item of sorted) {
    const cardH = item.detail ? 98 : 66
    const side = item.side === 'left' || item.side === 'right'
      ? item.side
      : (item.ax < 960 ? 'left' : 'right')
    const baseX = side === 'left' ? marginX : 1920 - marginX - cardW
    const candidateYs = [
      Math.max(minY, Math.min(maxY - cardH, Math.round(item.ay - cardH / 2))),
      200, 312, 424, 536, 256, 368, 480, 186, 650,
    ]
    const candidateXs = side === 'left'
      ? [baseX, baseX + 290, 1920 - marginX - cardW]
      : [baseX, baseX - 290, marginX]
    let chosen = null
    outer: for (const cx of candidateXs) {
      for (const cy of candidateYs) {
        if (cy < minY || cy + cardH > maxY) continue
        const rectPct = percent([cx - 8, cy - 8, cardW + 16, cardH + 16])
        if (!placed.some(other => intersects(rectPct, other))) {
          chosen = { x: cx, y: cy, w: cardW, h: cardH, rectPct, side: cx < 960 ? 'left' : 'right' }
          break outer
        }
      }
    }
    if (!chosen) continue
    placed.push(chosen.rectPct)

    const edgeX = chosen.side === 'left' ? chosen.x + chosen.w : chosen.x
    const edgeY = chosen.y + chosen.h * 0.5
    const elbowX = chosen.side === 'left'
      ? Math.min(item.ax - 26, edgeX + 54)
      : Math.max(item.ax + 26, edgeX - 54)
    const accent = item.color ?? yellow

    // 3D-projected precision elbow leader line (outer dark halo + bright accent core)
    const d = `M${item.ax.toFixed(1)} ${item.ay.toFixed(1)}L${elbowX.toFixed(1)} ${edgeY.toFixed(1)}L${edgeX.toFixed(1)} ${edgeY.toFixed(1)}`
    a.path(d, '#141926d8', 9)
    a.path(d, accent, 4)
    // Target crosshair ring on exact 3D part projection
    a.dot(item.ax, item.ay, 12, '#141926e8')
    a.dot(item.ax, item.ay, 8, accent)
    a.dot(item.ax, item.ay, 3.5, cream)

    // Papercraft callout card
    const isFocused = (item.highlight ?? 0) > 0.2
    a.paper(chosen.x, chosen.y, chosen.w, chosen.h, isFocused ? '#fff8e2' : '#fcf1d4', 12)
    a.rect(chosen.x, chosen.y, 11, chosen.h, accent, 6)
    const textCenterX = chosen.x + 22 + (chosen.w - 30) / 2
    if (item.badge) {
      a.rect(chosen.x + 22, chosen.y + 10, 62, 22, accent, 6)
      a.text(`${item.id}-badge`, item.badge, chosen.x + 53, chosen.y + 21, 15, ink, 'badge', 58, false, 800)
    }
    const labelY = item.detail ? chosen.y + 34 : chosen.y + chosen.h / 2
    a.text(item.id, item.label, textCenterX, labelY, 28, ink, 'label', chosen.w - 44, true, 800)
    if (item.detail) {
      a.text(`${item.id}-detail`, item.detail, textCenterX, chosen.y + 70, 20, '#4f3a36', 'detail', chosen.w - 44, false, 600)
    }
    out.push({
      id: item.id,
      anchor: [Number(item.ax.toFixed(1)), Number(item.ay.toFixed(1))],
      card: [chosen.x, chosen.y, chosen.w, chosen.h],
      side: chosen.side,
    })
  }
  return out
}

export function createStage3dHarness({ context, renderer, compositor, width, height, mode = 'final', center = [0, 0.5, 0], fov = 34, bgColor = [0.07, 0.17, 0.22] }) {
  const { THREE: T } = context
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(fov, width / height, 0.05, 60)
  const shadowSize = mode === 'preview' ? 512 : 1024
  const lights = rig(T, scene, shadowSize, { center: new T.Vector3(...center), drift: 0 })
  const paints = inkFactory(T, lights)
  scene.background = new T.Color().setRGB(...bgColor)

  const overlay = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: { labels: { value: null } },
      vertexShader: 'varying vec2 p;void main(){p=vec2(uv.x,1.-uv.y);gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader: 'uniform sampler2D labels;varying vec2 p;void main(){gl_FragColor=texture2D(labels,p);}',
    })
  )
  overlay.frustumCulled = false
  overlay.renderOrder = 1000
  scene.add(overlay)

  const target = new T.WebGLRenderTarget(width, height, { samples: 4 })
  let leased = null
  let cachedLabels = null
  let cachedLabelsKey = null

  function acquireLabels(state, pool) {
    if (!state.pagePrimitives?.length) return null
    const key = JSON.stringify(state.pagePrimitives)
    if (cachedLabels && cachedLabelsKey === key) return cachedLabels
    cachedLabels?.release()
    cachedLabels = pool.borrow(state, true)
    cachedLabelsKey = key
    return cachedLabels
  }

  function renderLease(state, pool, { view, lighting = 'dusk', seconds = 0, beforeRender }) {
    if (leased) throw Error('stage3d target in use')
    const labels = acquireLabels(state, pool)
    const shadow = renderer.shadowMap
    const { enabled, type } = shadow
    try {
      overlay.visible = Boolean(labels)
      overlay.material.uniforms.labels.value = labels?.texture ?? null
      setView(camera, view)
      beforeRender?.(camera)
      scene.updateMatrixWorld(true)
      applyStudioLighting(lights, lighting, seconds)
      shadow.enabled = true
      shadow.type = T.PCFShadowMap
      compositor.warmup(target, () => renderer.render(scene, camera))
      const lease = {
        texture: target.texture,
        target,
        width,
        height,
        origin: 'bottom-left',
        colorSpace: 'srgb',
        alpha: false,
        release() {
          if (leased === lease) leased = null
        },
      }
      leased = lease
      return lease
    } finally {
      shadow.enabled = enabled
      shadow.type = type
      overlay.material.uniforms.labels.value = null
    }
  }

  function dispose() {
    cachedLabels?.release()
    cachedLabels = null
    cachedLabelsKey = null
    overlay.geometry.dispose()
    overlay.material.dispose()
    paints.dispose()
    lights.dispose()
    target.dispose()
  }

  return { T, scene, camera, lights, paints, target, renderLease, dispose }
}
