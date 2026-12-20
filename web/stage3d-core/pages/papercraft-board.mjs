/**
 * Suite 1: 3D Papercraft Chalkboard / Corkboard interactive case stage.
 * Features thick extruded 3D paper strips, GSAP slap-stick spring animation,
 * 3D pushpins casting PCF shadows, 3D chalk/yarn connectors, and 3D camera follow.
 */
import { sample } from '../evaluate/frame.mjs'
import { cream, ink, palette, red, yellow } from './art.mjs'
import {
  createExtrudedPaperStrip,
  createLockedTimeline,
  createPaperTexture,
  createPushpin,
  createStage3dHarness,
  drawTitleBanner,
  paintPaperGrain,
  registerStage3dText,
  seekLockedTimeline,
  wrapCanvasLines,
} from './case3d-engine.mjs'

function buildBoardTexture(T, renderer, boardKind) {
  const cork = boardKind === 'cork'
  return createPaperTexture(T, renderer, {
    width: 1536,
    height: 896,
    draw(ctx, w, h) {
      if (cork) {
        const g = ctx.createLinearGradient(0, 0, w, h)
        g.addColorStop(0, '#c88c52')
        g.addColorStop(0.5, '#ba7e46')
        g.addColorStop(1, '#a96f3a')
        ctx.fillStyle = g
        ctx.fillRect(0, 0, w, h)
        paintPaperGrain(ctx, w, h, { seed: 709, density: 0.65, lightAlpha: 0.10, darkAlpha: 0.12 })
        ctx.strokeStyle = 'rgba(72, 42, 22, 0.16)'
        ctx.lineWidth = 2
        for (let x = 96; x < w; x += 96) {
          ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke()
        }
        for (let y = 96; y < h; y += 96) {
          ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke()
        }
      } else {
        ctx.fillStyle = '#174944'
        ctx.fillRect(0, 0, w, h)
        // Subtle chalk grid & architectural frame ticks
        ctx.strokeStyle = 'rgba(255, 246, 212, 0.11)'
        ctx.lineWidth = 2
        for (let x = 96; x < w; x += 96) {
          ctx.beginPath(); ctx.moveTo(x, 32); ctx.lineTo(x, h - 32); ctx.stroke()
        }
        for (let y = 96; y < h; y += 96) {
          ctx.beginPath(); ctx.moveTo(32, y); ctx.lineTo(w - 32, y); ctx.stroke()
        }
        ctx.strokeStyle = 'rgba(255, 246, 212, 0.24)'
        ctx.lineWidth = 3
        ctx.strokeRect(32, 32, w - 64, h - 64)
        paintPaperGrain(ctx, w, h, { seed: 433, density: 0.35, lightAlpha: 0.04, darkAlpha: 0.03 })
      }
    },
  })
}

function buildStripTexture(T, renderer, strip, color, family, seed) {
  return createPaperTexture(T, renderer, {
    width: 768,
    height: 360,
    draw(ctx, w, h) {
      // Base tinted paper stock
      ctx.fillStyle = color
      ctx.fillRect(0, 0, w, h)
      // Top bevel highlight & bottom paper edge shade
      ctx.fillStyle = 'rgba(255, 255, 255, 0.32)'
      ctx.fillRect(0, 0, w, 10)
      ctx.fillStyle = 'rgba(40, 26, 20, 0.12)'
      ctx.fillRect(0, h - 10, w, 10)
      // Left craft binder strip
      ctx.fillStyle = 'rgba(40, 38, 56, 0.10)'
      ctx.fillRect(0, 0, 26, h)
      // Subtle ruled notebook lines on paper strip
      ctx.strokeStyle = 'rgba(40, 38, 56, 0.09)'
      ctx.lineWidth = 2
      for (let y = 96; y < h - 28; y += 54) {
        ctx.beginPath(); ctx.moveTo(42, y); ctx.lineTo(w - 36, y); ctx.stroke()
      }
      // Subtle corner dog-ear graphic
      ctx.fillStyle = 'rgba(40, 26, 32, 0.20)'
      ctx.beginPath(); ctx.moveTo(w - 42, h); ctx.lineTo(w, h - 42); ctx.lineTo(w, h); ctx.closePath(); ctx.fill()
      ctx.fillStyle = '#fff8e7'
      ctx.beginPath(); ctx.moveTo(w - 42, h); ctx.lineTo(w - 42, h - 42); ctx.lineTo(w, h - 42); ctx.closePath(); ctx.fill()

      paintPaperGrain(ctx, w, h, { seed, density: 0.7, lightAlpha: 0.07, darkAlpha: 0.06 })

      // Optional badge pill (shifted left of center pin)
      if (strip.badge) {
        ctx.font = `800 24px ${family}`
        const bw = Math.min(220, ctx.measureText(strip.badge).width + 36)
        ctx.fillStyle = ink
        ctx.beginPath()
        ctx.roundRect(44, 28, bw, 40, 10)
        ctx.fill()
        ctx.fillStyle = cream
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(strip.badge, 44 + bw / 2, 49)
      }

      // Main headline
      ctx.fillStyle = ink
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const titleSize = strip.subtext ? 54 : 62
      ctx.font = `800 ${titleSize}px ${family}`
      const lines = wrapCanvasLines(ctx, strip.text, w - 92, 2)
      const baseTitleY = strip.subtext ? (lines.length > 1 ? 142 : 154) : (lines.length > 1 ? 168 : 196)
      lines.forEach((line, idx) => {
        ctx.fillText(line, w / 2 + 8, baseTitleY + idx * (titleSize * 1.15))
      })

      if (strip.subtext) {
        ctx.font = `600 32px ${family}`
        ctx.fillStyle = '#3d2c36'
        const subLines = wrapCanvasLines(ctx, strip.subtext, w - 104, 2)
        const subY = lines.length > 1 ? 268 : 244
        subLines.forEach((line, idx) => {
          ctx.fillText(line, w / 2 + 8, subY + idx * 38)
        })
      }
    },
  })
}

export function papercraftBoard(spec, handles, inputs) {
  const { context, renderer, compositor, gsap, width, height, mode = 'final' } = handles
  const { THREE: T } = context
  const cork = spec.board === 'cork'
  const fps = inputs.fps
  const toSec = f => f * fps.q / fps.p
  const lighting = spec.lighting ?? 'dusk'

  const harness = createStage3dHarness({
    context, renderer, compositor, width, height, mode,
    center: [0, 0.08, 0.02],
    fov: 34,
    bgColor: cork ? [0.16, 0.11, 0.09] : [0.06, 0.14, 0.16],
  })
  const { scene, paints } = harness
  const owned = []
  const own = item => { owned.push(item); return item }

  // Framed 3D physical board visible with wood frame, chalk tray, chalk sticks & eraser
  const boardW = 3.68, boardH = 1.98, boardDepth = 0.06
  const boardTex = own(buildBoardTexture(T, renderer, spec.board ?? 'chalkboard'))
  const boardGeo = own(new T.BoxGeometry(boardW, boardH, boardDepth))
  const frameColor = cork ? '#6e4228' : '#9c6638'
  const frameDark = cork ? '#4b2b18' : '#734725'
  const boardBack = paints.ink(frameDark, 'PAGE')
  const boardFront = paints.ink('#ffffff', 'PAGE ART MODEL', boardTex)
  const boardMesh = new T.Mesh(boardGeo, [boardBack, boardBack, boardBack, boardBack, boardFront, boardBack])
  boardMesh.position.set(0, 0.02, -boardDepth / 2)
  boardMesh.receiveShadow = true
  boardMesh.castShadow = true
  scene.add(boardMesh)

  // 3D chamfered wood frame rails
  const railW = 0.105, railD = 0.095
  const addRail = (w, h, d, x, y, z, col = frameColor) => {
    const geo = own(new T.BoxGeometry(w, h, d))
    const m = new T.Mesh(geo, paints.ink(col, 'PAGE'))
    m.position.set(x, y, z)
    m.castShadow = true
    m.receiveShadow = true
    scene.add(m)
    return m
  }
  addRail(boardW + railW * 2, railW, railD, 0, 0.02 + boardH / 2 + railW / 2, 0.01)
  addRail(boardW + railW * 2, railW, railD, 0, 0.02 - boardH / 2 - railW / 2, 0.01)
  addRail(railW, boardH, railD, -boardW / 2 - railW / 2, 0.02, 0.01)
  addRail(railW, boardH, railD, boardW / 2 + railW / 2, 0.02, 0.01)

  if (!cork) {
    // Bottom chalk tray + 3D chalk sticks + felt eraser
    const ledgeY = 0.02 - boardH / 2 - railW * 0.45
    addRail(2.5, 0.036, 0.16, 0.1, ledgeY, 0.085, '#b67d47')
    const chalkSpecs = [
      { x: 0.72, z: 0.11, ry: 0.18, col: '#faf6e8', len: 0.18 },
      { x: 0.96, z: 0.125, ry: -0.24, col: yellow, len: 0.14 },
      { x: 1.14, z: 0.105, ry: 0.08, col: '#f29f85', len: 0.12 },
    ]
    for (const c of chalkSpecs) {
      const geo = own(new T.CylinderGeometry(0.014, 0.014, c.len, 12))
      const m = new T.Mesh(geo, paints.ink(c.col, 'PAGE'))
      m.position.set(c.x, ledgeY + 0.032, c.z)
      m.rotation.set(0, c.ry, Math.PI / 2)
      m.castShadow = true
      m.receiveShadow = true
      scene.add(m)
    }
    addRail(0.24, 0.055, 0.085, -0.78, ledgeY + 0.048, 0.10, '#6e452b')
    addRail(0.24, 0.022, 0.085, -0.78, ledgeY + 0.018, 0.10, '#2a2a34')
  } else {
    // Brass corner brackets for corkboard
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        addRail(0.14, 0.14, 0.106, sx * (boardW / 2 + railW * 0.45), 0.02 + sy * (boardH / 2 + railW * 0.45), 0.012, '#d5a44d')
      }
    }
  }

  // Build thick 3D paper strips + pushpins
  const stripsById = new Map()
  const stripEntries = spec.strips.map((strip, idx) => {
    const color = strip.color ?? palette[idx % palette.length]
    const pinColor = strip.pinColor ?? [red, '#1a736e', '#d98a2b', '#6d4c9c'][idx % 4]
    const [sw, sh] = strip.size ?? [0.88, 0.38]
    const thickness = strip.thickness ?? 0.016
    const baseX = strip.at[0]
    const baseY = strip.at[1]
    const baseZ = (strip.at[2] ?? 0) + 0.008 + thickness / 2
    const tiltRad = ((strip.tiltDeg ?? ((idx % 2 ? 1 : -1) * 2.4)) * Math.PI) / 180

    const faceMap = own(buildStripTexture(T, renderer, strip, color, inputs.family, 901 + idx * 73))
    const glowUniform = { value: 0 }
    const glowColor = { value: new T.Color('#ffe07a') }
    const card = createExtrudedPaperStrip(T, paints, {
      width: sw,
      height: sh,
      thickness,
      faceMap,
      edgeColor: '#d9c092',
      backColor: '#c9af82',
      glowUniform,
      glowColor,
    })
    own(card.geometry)

    const rootGroup = new T.Group()
    const paperGroup = new T.Group()
    paperGroup.add(card.mesh)
    rootGroup.add(paperGroup)

    const pin = createPushpin(T, paints, pinColor)
    own(pin)
    const pinAnchorY = sh * 0.37
    const pinBaseZ = thickness / 2 + 0.012
    pin.group.position.set(0, pinAnchorY, pinBaseZ)
    pin.group.rotation.x = Math.PI / 2 + 0.14
    rootGroup.add(pin.group)
    scene.add(rootGroup)

    // Determine initial visibility: hidden if explicitly entered later or triggered by insert/pop/reveal/impact
    const entryEv = (spec.events ?? []).find(
      e => e.target === strip.id && ['insert', 'pop', 'reveal', 'impact'].includes(e.action)
    )
    const startFrame = strip.enterFrame ?? entryEv?.frame ?? 0
    const startsHidden = startFrame > 0

    const anim = {
      visible: startsHidden ? 0 : 1,
      x: baseX,
      y: baseY,
      z: startsHidden ? baseZ + 0.62 : baseZ,
      rx: startsHidden ? -0.52 : 0,
      ry: startsHidden ? (baseX < 0 ? 0.24 : -0.24) : 0,
      rz: startsHidden ? tiltRad + (baseX < 0 ? -0.28 : 0.28) : tiltRad,
      scale: startsHidden ? 0.55 : 1,
      pinLift: startsHidden ? 0.30 : 0,
      pinScale: startsHidden ? 0.01 : 1,
      glow: 0,
    }

    const entry = {
      spec: strip,
      color,
      pinColor,
      sw,
      sh,
      thickness,
      baseX,
      baseY,
      baseZ,
      tiltRad,
      pinAnchorY,
      pinBaseZ,
      rootGroup,
      paperGroup,
      pin,
      glowUniform,
      startFrame,
      startsHidden,
      anim,
    }
    stripsById.set(strip.id, entry)
    return entry
  })

  // Build 3D chalk, dashed, or hanging yarn connectors between strips
  const linkMeshes = (spec.links ?? []).map((link, idx) => {
    const a = stripsById.get(link.from)
    const b = stripsById.get(link.to)
    const style = link.style ?? (cork ? 'yarn' : 'chalk')
    const col = link.color ?? (style === 'yarn' ? '#d9483b' : yellow)
    const p0 = new T.Vector3(a.baseX, a.baseY + a.pinAnchorY, a.baseZ + a.thickness / 2 + 0.025)
    const p1 = new T.Vector3(b.baseX, b.baseY + b.pinAnchorY, b.baseZ + b.thickness / 2 + 0.025)
    const mid = p0.clone().lerp(p1, 0.5)
    if (style === 'yarn') {
      if (Math.abs(p1.y - p0.y) > 0.18) {
        // Route diagonal yarn cleanly above the higher strip's text before dropping to the lower pin
        mid.x += Math.sign(p1.x - p0.x || 1) * 0.22
        mid.y = Math.max(p0.y, p1.y) + 0.01
      } else {
        mid.y -= 0.04 + 0.015 * (idx % 2)
      }
      mid.z += 0.032
    } else {
      mid.z = 0.006
      p0.z = 0.006
      p1.z = 0.006
    }
    const curve = new T.QuadraticBezierCurve3(p0, mid, p1)
    const radius = style === 'yarn' ? 0.0095 : 0.011
    let node
    let segments = 1
    if (style === 'dashed') {
      const group = new T.Group()
      const mat = paints.ink(col, 'PAGE')
      const dashes = Math.max(4, Math.min(18, Math.round(curve.getLength() / 0.13)))
      const dashFrac = 0.56
      for (let d = 0; d < dashes; d++) {
        const u0 = d / dashes
        const u1 = Math.min(1, (d + dashFrac) / dashes)
        const s0 = curve.getPoint(u0)
        const sm = curve.getPoint((u0 + u1) * 0.5)
        const s1 = curve.getPoint(u1)
        const segGeo = own(new T.TubeGeometry(new T.QuadraticBezierCurve3(s0, sm, s1), 4, radius, 6, false))
        const segMesh = new T.Mesh(segGeo, mat)
        segMesh.receiveShadow = true
        group.add(segMesh)
      }
      scene.add(group)
      node = group
      segments = dashes
    } else {
      const geo = own(new T.TubeGeometry(curve, 24, radius, 8, false))
      const mesh = new T.Mesh(geo, paints.ink(col, 'PAGE'))
      mesh.castShadow = style === 'yarn'
      mesh.receiveShadow = true
      scene.add(mesh)
      node = mesh
    }
    return {
      mesh: node,
      style,
      segments,
      from: a,
      to: b,
      appearFrame: Math.max(a.startFrame, b.startFrame),
    }
  })

  // Default wide establishing 3D camera + smooth beat camera follow
  const defaultEye = [0.14, 0.10, 4.18]
  const defaultAim = [0.0, 0.02, 0.02]
  const defaultFov = 34
  const initialCam = spec.camera?.[0] ?? { eye: defaultEye, aim: defaultAim, fovY: defaultFov }
  const camAnim = {
    ex: initialCam.eye[0],
    ey: initialCam.eye[1],
    ez: initialCam.eye[2],
    ax: initialCam.aim[0],
    ay: initialCam.aim[1],
    az: initialCam.aim[2],
    fov: initialCam.fovY,
  }

  // Build deterministic paused GSAP timeline for slap-stick bounces, pin drops & camera follow
  const tl = createLockedTimeline(gsap, timeline => {
    const scheduleSlap = (entry, frame, durationFrames) => {
      const t0 = toSec(frame)
      const dur = Math.max(0.28, toSec(Math.max(10, durationFrames)))
      const impactDur = dur * 0.55
      timeline.set(entry.anim, { visible: 1 }, t0)
      // Approach board with power3.out so Z never clips behind board plane (z >= baseZ)
      timeline.to(entry.anim, {
        z: entry.baseZ,
        duration: impactDur,
        ease: 'power3.out',
      }, t0)
      // Playful slap-stick spring rebound on scale & rotational flex
      timeline.to(entry.anim, {
        scale: 1,
        rx: 0,
        ry: 0,
        rz: entry.tiltRad,
        duration: dur * 0.92,
        ease: 'elastic.out(1.05, 0.48)',
      }, t0)
      timeline.to(entry.anim, {
        pinScale: 1,
        pinLift: 0,
        duration: dur * 0.45,
        ease: 'back.out(2.0)',
      }, t0 + impactDur * 0.45)
    }

    // Track strips scheduled by events vs standalone enterFrame
    const slappedByEvent = new Set()
    for (const ev of spec.events ?? []) {
      const target = stripsById.get(ev.target)
      const t0 = toSec(ev.frame)
      const dur = Math.max(0.22, toSec(Math.max(8, ev.duration ?? 12)))
      if (target && ['insert', 'pop', 'reveal', 'impact'].includes(ev.action)) {
        slappedByEvent.add(target.spec.id)
        scheduleSlap(target, ev.frame, ev.duration ?? 14)
      }
      if (target && ['highlight', 'focus', 'zoom', 'point'].includes(ev.action)) {
        timeline.to(target.anim, {
          glow: 0.85,
          z: target.baseZ + 0.032,
          scale: 1.045,
          duration: dur * 0.48,
          ease: 'back.out(1.6)',
        }, t0)
        timeline.to(target.anim, {
          glow: 0.22,
          z: target.baseZ + 0.012,
          scale: 1.015,
          duration: dur * 0.52,
          ease: 'power2.out',
        }, t0 + dur * 0.58)
      }
      if (target && ev.action === 'morph') {
        const amt = ev.amount ?? 1
        const lift = 0.038 * amt
        const tiltShift = (target.tiltRad >= 0 ? -1 : 1) * 0.055 * amt
        timeline.to(target.anim, {
          glow: Math.min(1, 0.72 * amt),
          z: target.baseZ + lift,
          scale: 1 + 0.075 * amt,
          rx: 0.06 * amt,
          rz: target.tiltRad + tiltShift,
          duration: dur * 0.55,
          ease: 'back.out(1.7)',
        }, t0)
        timeline.to(target.anim, {
          glow: Math.min(0.4, 0.25 * amt),
          z: target.baseZ + lift * 0.45,
          scale: 1 + 0.03 * amt,
          rx: 0,
          rz: target.tiltRad + tiltShift * 0.5,
          duration: dur * 0.45,
          ease: 'power2.out',
        }, t0 + dur * 0.55)
      }
      if (spec.cameraFollow !== false && !spec.camera?.length) {
        if (target && ['insert', 'pop', 'reveal', 'impact', 'focus', 'zoom', 'highlight', 'point', 'morph'].includes(ev.action)) {
          const zoom = Math.min(1.18, ev.zoom ?? (ev.action === 'zoom' ? 1.18 : ev.action === 'focus' ? 1.15 : 1.08))
          const targetZ = Math.max(3.38, defaultEye[2] / zoom)
          const sideBias = target.baseX >= 0 ? -0.24 : 0.24
          timeline.to(camAnim, {
            ex: target.baseX * 0.24 + sideBias,
            ey: target.baseY * 0.20 + 0.10,
            ez: targetZ,
            ax: target.baseX * 0.22,
            ay: target.baseY * 0.18 + 0.02,
            az: target.baseZ,
            fov: defaultFov - (zoom - 1) * 3.0,
            duration: Math.max(0.32, dur),
            ease: 'power2.inOut',
          }, t0)
        } else if (ev.target === 'board' || ev.target === 'all') {
          timeline.to(camAnim, {
            ex: defaultEye[0],
            ey: defaultEye[1],
            ez: defaultEye[2],
            ax: defaultAim[0],
            ay: defaultAim[1],
            az: defaultAim[2],
            fov: defaultFov,
            duration: Math.max(0.32, dur),
            ease: 'power2.inOut',
          }, t0)
        }
      }
    }

    for (const entry of stripEntries) {
      if (entry.startsHidden && !slappedByEvent.has(entry.spec.id)) {
        scheduleSlap(entry, entry.startFrame, 14)
      }
    }
  })

  let lastFrame = null
  let lastView = null

  function evaluateAt(frame) {
    if (lastFrame === frame && lastView) return lastView
    seekLockedTimeline(gsap, tl, toSec(frame))
    for (const entry of stripEntries) {
      const { anim, rootGroup, pin, glowUniform, pinAnchorY, pinBaseZ } = entry
      const visible = anim.visible > 0.5
      rootGroup.visible = visible
      if (!visible) continue
      rootGroup.position.set(anim.x, anim.y, Math.max(entry.baseZ, anim.z))
      rootGroup.rotation.set(anim.rx, anim.ry, anim.rz)
      rootGroup.scale.setScalar(Math.max(0.05, anim.scale))
      pin.group.position.set(0, pinAnchorY, pinBaseZ + Math.max(0, anim.pinLift))
      pin.group.scale.setScalar(Math.max(0.01, anim.pinScale))
      glowUniform.value = anim.glow
    }
    for (const link of linkMeshes) {
      link.mesh.visible = link.from.anim.visible > 0.5 && link.to.anim.visible > 0.5 && frame >= link.appearFrame
    }
    let view
    if (spec.camera?.length) {
      const v = sample(spec.camera, frame, k => [...k.eye, ...k.aim, k.fovY])
      view = { eye: v.slice(0, 3), aim: v.slice(3, 6), fovY: v[6] }
    } else {
      view = {
        eye: [camAnim.ex, camAnim.ey, camAnim.ez],
        aim: [camAnim.ax, camAnim.ay, camAnim.az],
        fovY: camAnim.fov,
      }
    }
    lastFrame = frame
    lastView = view
    return view
  }

  return {
    draw(a, pageSpec, frame, immutableInputs) {
      const view = evaluateAt(frame)
      a.state.view = view
      a.state.board = pageSpec.board ?? 'chalkboard'
      a.state.links = linkMeshes.map(l => ({ style: l.style, segments: l.segments, visible: l.mesh.visible }))
      drawTitleBanner(a, pageSpec.title, pageSpec.subtitle, immutableInputs.reserved, cork ? '#df9f4e' : yellow)
      for (const entry of stripEntries) {
        const { anim } = entry
        const visible = anim.visible > 0.5
        a.state.transforms.push({
          id: entry.spec.id,
          visible,
          position: [Number(anim.x.toFixed(4)), Number(anim.y.toFixed(4)), Number(anim.z.toFixed(4))],
          rotation: [Number(anim.rx.toFixed(4)), Number(anim.ry.toFixed(4)), Number(anim.rz.toFixed(4))],
          scale: Number(anim.scale.toFixed(4)),
          pinLift: Number(anim.pinLift.toFixed(4)),
          thickness: entry.thickness,
          glow: Number(anim.glow.toFixed(3)),
        })
        if (visible) {
          registerStage3dText(a, immutableInputs.frames, {
            textId: entry.spec.id,
            source: entry.spec.text,
            role: 'strip',
            bounds: [20, 20, 10, 5],
            size: 48,
            weight: 800,
          })
          if (entry.spec.subtext) {
            registerStage3dText(a, immutableInputs.frames, {
              textId: `${entry.spec.id}-sub`,
              source: entry.spec.subtext,
              role: 'subtext',
              bounds: [20, 25, 10, 4],
              size: 28,
              weight: 600,
            })
          }
        }
      }
      a.state.stage3dFrame = frame
    },
    textureFrame(state, pool) {
      const frame = state.stage3dFrame ?? 0
      const view = evaluateAt(frame)
      return harness.renderLease(state, pool, {
        view,
        lighting,
        seconds: toSec(frame),
      })
    },
    dispose() {
      lastFrame = lastView = null
      tl.kill()
      for (const item of owned) item.dispose()
      harness.dispose()
    },
  }
}
