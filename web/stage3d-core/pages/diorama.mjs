/**
 * Suite 3: Upgraded Desktop Physical Props & GLB Exploded Parts Diagram
 * with GSAP spring explosion, contact shadows, craft cutting-mat desk,
 * and 3D spatial leader-line callouts (100% backward compatible with legacy diorama-3d).
 */
import { setView } from '../camera/optics.mjs'
import { sample } from '../evaluate/frame.mjs'
import { createContacts } from '../world/contact.mjs'
import { miniature } from '../world/miniature.mjs'
import { cream, ink, yellow } from './art.mjs'
import {
  createDeskSurface,
  createLockedTimeline,
  createStage3dHarness,
  drawTitleBanner,
  layoutAndDrawCallouts,
  projectToDesign,
  seekLockedTimeline,
} from './case3d-engine.mjs'

export function diorama(spec, handles, inputs = {}) {
  const { context, renderer, compositor, props, width, height, gsap, mode = 'final' } = handles
  const { THREE: T, models } = context
  const fps = inputs.fps ?? { p: 30, q: 1 }
  const toSec = f => f * fps.q / fps.p
  const lighting = spec.lighting ?? 'dusk'
  const hasEnhanced = Boolean(spec.desk || spec.callouts?.length || spec.events?.length ||
    spec.nodes.some(n => n.explode || n.keys.some(k => k.explode !== undefined || k.lift !== undefined || k.highlight !== undefined)))

  const harness = createStage3dHarness({
    context, renderer, compositor, width, height, mode,
    center: [0, 0.5, 0],
    fov: 36,
    bgColor: spec.desk === 'blueprint' ? [0.06, 0.14, 0.22] : [0.07, 0.19, 0.24],
  })
  const { scene, camera, paints } = harness
  const owned = []
  const own = item => { owned.push(item); return item }

  const figures = spec.nodes.map(({ id, prop, at }) => {
    const art = props[prop]
    const f = miniature(T, id, { ...art, receiver: 'desk' }, models,
      (c, map, extra) => {
        const binding = extra ? { defines: { PROP_GLOW: 1 }, uniforms: extra } : undefined
        return paints.ink(c, map ? 'PAGE ART MODEL' : 'PAGE', map, binding)
      })
    f.sheet.group.position.fromArray(at)
    scene.add(f.sheet.group)
    return f
  })

  const contacts = createContacts(T, { id: 'desk', center: [0, 0, 0] }, figures)
  const desk = own(createDeskSurface(T, renderer, paints, {
    style: spec.desk ?? 'studio',
    contacts,
    width: 20,
    depth: 20,
  }))
  scene.add(desk.mesh)

  // 3D physical metallic anchor pins attached to callout targets in 3D space
  const pinGeo = own(new T.SphereGeometry(0.026, 14, 10))
  const ringGeo = own(new T.TorusGeometry(0.042, 0.008, 10, 20))
  const calloutEntries = (spec.callouts ?? []).map(callout => {
    const nodeIdx = spec.nodes.findIndex(n => n.id === callout.nodeId)
    const pinGroup = new T.Group()
    const col = callout.color ?? yellow
    const sphere = new T.Mesh(pinGeo, paints.ink(col, 'PAGE'))
    const ring = new T.Mesh(ringGeo, paints.ink(cream, 'PAGE'))
    sphere.castShadow = true
    pinGroup.add(sphere, ring)
    scene.add(pinGroup)
    const entryEv = (spec.events ?? []).find(
      e => e.target === callout.id && ['reveal', 'point', 'focus', 'highlight', 'pop'].includes(e.action)
    )
    const enterFrame = callout.enterFrame ?? entryEv?.frame ?? 0
    return {
      spec: callout,
      nodeIdx,
      pinGroup,
      ring,
      enterFrame,
      anim: { highlight: 0 },
    }
  })

  // GSAP event-driven physical animation tracks (explode, highlight, lift, focus)
  const nodeAnims = spec.nodes.map(node => ({
    id: node.id,
    explodeBoost: 0,
    highlightBoost: 0,
    liftBoost: 0,
  }))
  const nodeAnimById = new Map(nodeAnims.map(a => [a.id, a]))
  const calloutById = new Map(calloutEntries.map(c => [c.spec.id, c]))

  const tl = gsap && spec.events?.length
    ? createLockedTimeline(gsap, timeline => {
      for (const ev of spec.events) {
        const t0 = toSec(ev.frame)
        const dur = Math.max(0.24, toSec(Math.max(8, ev.duration ?? 14)))
        const amount = ev.amount ?? 1
        const targets = ev.target === 'all' || ev.target === 'scene'
          ? nodeAnims
          : nodeAnimById.has(ev.target)
            ? [nodeAnimById.get(ev.target)]
            : []
        if (['open', 'extrude', 'pop', 'advance'].includes(ev.action)) {
          for (const target of targets) {
            timeline.to(target, {
              explodeBoost: amount,
              liftBoost: 0.08 * amount,
              duration: dur,
              ease: 'back.out(1.65)',
            }, t0)
          }
        } else if (ev.action === 'close') {
          for (const target of targets) {
            timeline.to(target, {
              explodeBoost: 0,
              liftBoost: 0,
              duration: dur,
              ease: 'power2.inOut',
            }, t0)
          }
        } else if (['highlight', 'focus', 'zoom', 'point'].includes(ev.action)) {
          for (const target of targets) {
            timeline.to(target, { highlightBoost: 0.9, duration: dur * 0.45, ease: 'power2.out' }, t0)
            timeline.to(target, { highlightBoost: 0.35, duration: dur * 0.55, ease: 'power2.inOut' }, t0 + dur * 0.45)
          }
          const callout = calloutById.get(ev.target)
          if (callout) {
            timeline.to(callout.anim, { highlight: 1, duration: dur * 0.45, ease: 'back.out(1.6)' }, t0)
          }
        } else if (ev.action === 'reveal') {
          const callout = calloutById.get(ev.target)
          if (callout) {
            timeline.to(callout.anim, { highlight: 0.85, duration: dur * 0.5, ease: 'power2.out' }, t0)
          } else {
            for (const target of targets) {
              timeline.to(target, { explodeBoost: amount, duration: dur, ease: 'back.out(1.5)' }, t0)
            }
          }
        }
      }
    })
    : null

  let lastFrame = null
  let lastPose = null

  function poseAt(frame) {
    if (lastFrame === frame && lastPose) return lastPose
    if (tl) seekLockedTimeline(gsap, tl, toSec(frame))
    const viewArr = sample(spec.camera, frame, k => [...k.eye, ...k.aim, k.fovY])
    const view = { eye: viewArr.slice(0, 3), aim: viewArr.slice(3, 6), fovY: viewArr[6] }
    setView(camera, view)

    const transforms = []
    for (const [i, node] of spec.nodes.entries()) {
      const [yaw, section, keyExplode, keyLift, keyScale, keyHighlight] = sample(
        node.keys,
        frame,
        k => [k.yaw, k.section ?? 0, k.explode ?? 0, k.lift ?? 0, k.scale ?? 1, k.highlight ?? 0]
      )
      const anim = nodeAnims[i]
      const explode = Math.max(0, Math.min(2, keyExplode + anim.explodeBoost))
      const lift = keyLift + anim.liftBoost
      const highlight = Math.max(0, Math.min(1, Math.max(keyHighlight, anim.highlightBoost)))

      const f = figures[i]
      if (node.explode || explode > 0) f.setExplode(explode, node.explode ?? null)
      else f.setExplode(0, null)
      if (section > 0 || !explode) f.setSection(section)
      f.setHighlight(highlight)
      f.sheet.group.position.set(node.at[0], node.at[1] + lift, node.at[2])
      f.sheet.group.rotation.y = (yaw + (f.spec.yaw ?? 0)) * Math.PI / 180
      f.sheet.group.scale.setScalar(keyScale)
      f.sheet.group.updateMatrixWorld(true)

      transforms.push({
        id: node.id,
        yaw,
        section,
        ...(hasEnhanced && {
          explode: Number(explode.toFixed(4)),
          lift: Number(lift.toFixed(4)),
          highlight: Number(highlight.toFixed(3)),
        }),
      })
    }

    const projectedCallouts = []
    for (const c of calloutEntries) {
      const visible = frame >= c.enterFrame
      c.pinGroup.visible = visible
      if (!visible || c.nodeIdx < 0) continue
      const f = figures[c.nodeIdx]
      const anchor3D = f.getPartWorldAnchor(c.spec.partId, c.spec.localAnchor ?? [0, 0, 0])
      c.pinGroup.position.copy(anchor3D)
      c.ring.lookAt(camera.position)
      const proj = projectToDesign(anchor3D, camera)
      if (proj.visible) {
        projectedCallouts.push({
          id: c.spec.id,
          label: c.spec.label,
          detail: c.spec.detail,
          badge: c.spec.badge,
          side: c.spec.side,
          color: c.spec.color,
          highlight: c.anim.highlight,
          ax: proj.x,
          ay: proj.y,
        })
      }
    }

    contacts.update(true)
    const pose = { view, transforms, projectedCallouts }
    lastFrame = frame
    lastPose = pose
    return pose
  }

  return {
    draw(a, pageSpec, frame, immutableInputs = inputs) {
      const { view, transforms, projectedCallouts } = poseAt(frame)
      a.state.view = view
      a.state.stage3dFrame = frame

      const extraReserved = [...(immutableInputs.reserved ?? [])]
      if (hasEnhanced && pageSpec.title) {
        const titleRect = drawTitleBanner(a, pageSpec.title, pageSpec.subtitle, extraReserved, yellow)
        if (titleRect) extraReserved.push(titleRect)
      } else if (pageSpec.title) {
        a.text('title', pageSpec.title, 960, 125, 54, cream, 'title', 1100)
      }

      for (const [i, node] of pageSpec.nodes.entries()) {
        a.state.transforms.push(transforms[i])
        const art = figures[i].spec
        if (art.uri) a.state.assetUses.push(art.uri)
        if (!node.label || pageSpec.callouts?.length) continue
        const x = 960 + (i - (figures.length - 1) / 2) * Math.min(360, 900 / Math.max(1, figures.length - 1))
        a.rect(x - 156, 762, 312, 62, ink, 14)
        a.dot(x - 129, 793, 8, yellow)
        a.text(node.id, node.label, x + 8, 793, 32, cream, 'label', 222)
      }

      if (projectedCallouts.length) {
        a.state.callouts = layoutAndDrawCallouts(a, projectedCallouts, extraReserved)
      }
    },
    textureFrame(state, pool) {
      const frame = state.stage3dFrame ?? 0
      const { view } = poseAt(frame)
      return harness.renderLease(state, pool, {
        view,
        lighting,
        seconds: toSec(frame),
      })
    },
    dispose() {
      lastFrame = lastPose = null
      tl?.kill()
      for (const f of figures) f.dispose()
      for (const item of owned) item.dispose()
      harness.dispose()
    },
  }
}
