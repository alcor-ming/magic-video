/**
 * Offline controlled loader & deterministic adapter for per-episode custom Three.js + GSAP 3D case modules.
 * Standard contract:
 *   export function mount({
 *     THREE, scene, group, camera, lights, paints, gsap, beats, events, safeZone,
 *     props, assets, models, config, fps, width, height,
 *     setView, projectPoint, createTextTexture, createPaperStrip, createPushpin, createMiniature
 *   }) => { seek(localFrame, ctx), dispose?(), destroy?() }
 */
import { setView } from '../camera/optics.mjs'
import { miniature } from '../world/miniature.mjs'
import { cream, ink, yellow } from './art.mjs'
import {
  createDeskSurface,
  createExtrudedPaperStrip,
  createLockedTimeline,
  createPaperTexture,
  createPushpin,
  createStage3dHarness,
  drawTitleBanner,
  freezeGsap,
  layoutAndDrawCallouts,
  pageSafeZoneFor,
  projectToDesign,
  registerStage3dText,
  seekLockedTimeline,
} from './case3d-engine.mjs'

const FORBIDDEN_SOURCE = [
  /(?:^|[\s'"`/\\(\[{:,;=])\.\.(?:\/|\\)|%2e%2e/i,
  /(?:^|[;{}\r\n])\s*import\b(?!\s*\.\s*meta)|\bimport\s*\(|(?:^|[;{}\r\n])\s*export\b[^;\r\n]*\bfrom\s*['"`]|\brequire\s*\(/m,
  /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|Worker|SharedWorker|ServiceWorker|serviceWorker)\b/,
  /<\s*\/?\s*(?:[\w.-]+:)?(?:video|audio|iframe|frame|frameset|object|embed|script|link|meta|base|canvas|foreignobject|applet|portal|source|track)(?=[\s/>]|$)/i,
  /\b(?:HTML(?:Video|Audio|Media|IFrame|Frame|Object|Embed|Script|Canvas)Element|AudioContext|webkitAudioContext|OfflineAudioContext|webkitOfflineAudioContext|MediaSource|ManagedMediaSource|MediaRecorder|MediaStream|VideoFrame|VideoDecoder|AudioDecoder|BroadcastChannel|CustomElementRegistry|customElements)\b|\bnew\s+Audio\b/,
  /\b(?:requestAnimationFrame|cancelAnimationFrame|setInterval|setTimeout|queueMicrotask)\b|\bperformance\s*\.\s*now\b|\bDate\s*\.\s*now\b|\bnew\s+Date\b|\bMath\s*\.\s*random\b|\bcrypto\s*\.\s*getRandomValues\b|\bticker\s*\.\s*(?:wake|add|fps|lagSmoothing)\b/,
  /\beval\s*\(|\bnew\s+Function\b|\bFunction\s*\(/,
  /\b(?:WebGLRenderer|WebGL2RenderingContext|WebGLRenderingContext|OffscreenCanvas|getContext|createElement|createElementNS|document|window|globalThis|self|top|parent)\b/,
  /@import\b|@font-face\b|\bnew\s+FontFace\b|\bFontFace\s*\(|\burl\s*\(\s*['"]?(?!#)/i,
  /(?:https?|wss?|ftp|file):\/\//i,
]
const COMMENT_STRIP = /\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g

function decodeUtf8(base64) {
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.fromBase64(base64))
}

function assertSafeStage3dSource(source) {
  const cleaned = source.replace(COMMENT_STRIP, '')
  for (const rule of FORBIDDEN_SOURCE) {
    if (rule.test(cleaned)) throw Error('custom stage3d module rejected by offline runtime guard')
  }
}

function localBeatsFor(inputs) {
  const { beats = [], offset = 0, instanceId, frames } = inputs
  const list = []
  for (const beat of beats) {
    if (beat.screenIds?.length && !beat.screenIds.includes(instanceId)) continue
    const localFrame = beat.anchor + offset
    const localEnd = beat.span[1] + offset
    if (localEnd <= 0 || localFrame >= frames) continue
    list.push(Object.freeze({
      beatId: beat.beatId,
      action: beat.action,
      frame: localFrame,
      localFrame,
      duration: beat.span[1] - beat.anchor,
      span: Object.freeze([localFrame, localEnd]),
      intent: beat.intent,
      who: beat.who,
    }))
  }
  return Object.freeze(list.sort((a, b) => a.localFrame - b.localFrame))
}

export async function customStage3d(spec, handles, inputs) {
  const { context, renderer, compositor, gsap, width, height, mode = 'final', props: allProps = {}, assets: bundleAssets = {} } = handles
  const { THREE: T, models } = context
  const fps = inputs.fps
  const toSec = f => f * fps.q / fps.p
  const lighting = spec.lighting ?? 'dusk'

  const modAsset = bundleAssets[spec.uri]
  if (!modAsset?.base64 || modAsset.kind !== 'scene-module') {
    throw Error(`missing custom stage3d module ${spec.uri}`)
  }
  const source = decodeUtf8(modAsset.base64)
  assertSafeStage3dSource(source)

  const blobUrl = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
  let mod
  try {
    mod = await import(/* @vite-ignore */ blobUrl)
  } finally {
    URL.revokeObjectURL(blobUrl)
  }
  const mountFn = typeof mod?.mount === 'function'
    ? mod.mount
    : typeof mod?.default === 'function'
      ? mod.default
      : typeof mod?.default?.mount === 'function'
        ? mod.default.mount
        : null
  if (!mountFn) throw Error(`custom stage3d ${spec.uri} must export mount()`)

  const harness = createStage3dHarness({
    context, renderer, compositor, width, height, mode,
    center: [0, 0.5, 0],
    fov: 34,
    bgColor: [0.06, 0.16, 0.20],
  })
  const { scene, camera, lights, paints } = harness
  const group = new T.Group()
  scene.add(group)

  const owned = []
  const ownedBitmaps = []
  const own = item => { owned.push(item); return item }
  const cleanup = () => {
    freezeGsap(gsap)
    for (const item of owned) item.dispose()
    owned.length = 0
    for (const bmp of ownedBitmaps) bmp.close()
    ownedBitmaps.length = 0
    harness.dispose()
  }

  let handle
  let frozenSafe
  let frozenFps
  try {
    // Prepare offline decoded assets for the custom 3D module (PNG/JPG -> Texture, GLB -> clone fn, JSON/text)
    const resolvedAssets = Object.create(null)
    for (const [alias, uri] of Object.entries(spec.assets ?? {})) {
      const raw = bundleAssets[uri]
      if (!raw?.base64) throw Error(`missing stage3d asset ${alias}: ${uri}`)
      const kind = String(raw.kind ?? '').trim().toLowerCase()
      const entry = { uri, kind: raw.kind }
      if (['png', 'jpg', 'jpeg', 'image', 'image/png', 'image/jpeg', 'image/jpg'].includes(kind)) {
        const bytes = Uint8Array.fromBase64(raw.base64)
        const mime = bytes[0] === 137 ? 'image/png' : 'image/jpeg'
        const bitmap = await createImageBitmap(new Blob([bytes], { type: mime }))
        ownedBitmaps.push(bitmap)
        const tex = own(new T.Texture(bitmap))
        tex.colorSpace = T.SRGBColorSpace
        tex.needsUpdate = true
        entry.texture = tex
        entry.width = bitmap.width
        entry.height = bitmap.height
      } else if (kind === 'glb' || kind === 'model/gltf-binary') {
        entry.cloneModel = () => models.clone(uri)
      } else if (kind === 'json' || kind === 'application/json') {
        entry.json = Object.freeze(JSON.parse(decodeUtf8(raw.base64)))
      } else if (kind === 'svg' || kind === 'image/svg+xml' || kind === 'text') {
        entry.text = decodeUtf8(raw.base64)
      }
      resolvedAssets[alias] = Object.freeze(entry)
    }
    Object.freeze(resolvedAssets)

    const boundProps = Object.create(null)
    for (const pid of spec.props ?? []) {
      if (allProps[pid]) boundProps[pid] = Object.freeze(structuredClone(allProps[pid]))
    }
    Object.freeze(boundProps)

    const safeZone = pageSafeZoneFor(inputs, handles.brandRect ?? null)
    frozenSafe = Object.freeze({ ...safeZone, rect: Object.freeze([...safeZone.rect]) })
    frozenFps = Object.freeze({ p: fps.p, q: fps.q, value: fps.p / fps.q })
    const frozenBeats = localBeatsFor(inputs)
    const frozenEvents = Object.freeze((spec.events ?? []).map(e => Object.freeze({ ...e })))

    // Safe helpers exposed to custom 3D modules so they never touch Canvas/DOM directly
    const createTextTexture = ({ width: tw = 512, height: th = 256, background = cream, color = ink, text = '', subtext = '', fontSize = 52 } = {}) => {
      const tex = own(createPaperTexture(T, renderer, {
        width: Math.max(64, Math.min(2048, tw)),
        height: Math.max(64, Math.min(2048, th)),
        draw(ctx, w, h) {
          ctx.fillStyle = background
          ctx.fillRect(0, 0, w, h)
          ctx.fillStyle = color
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.font = `800 ${fontSize}px ${inputs.family}`
          ctx.fillText(String(text), w / 2, subtext ? h * 0.40 : h * 0.50, w - 48)
          if (subtext) {
            ctx.font = `600 ${Math.round(fontSize * 0.56)}px ${inputs.family}`
            ctx.fillText(String(subtext), w / 2, h * 0.72, w - 56)
          }
        },
      }))
      return tex
    }

    const createPaperStrip = opts => {
      const strip = createExtrudedPaperStrip(T, paints, opts)
      own(strip.geometry)
      return strip
    }
    const createPin = color => own(createPushpin(T, paints, color))
    const createDesk = opts => own(createDeskSurface(T, renderer, paints, opts))
    const createMiniature = (id, propSpec) => own(miniature(T, id, propSpec, models,
      (c, map, extra) => paints.ink(c, map ? 'PAGE ART MODEL' : 'PAGE', map,
        extra ? { defines: { PROP_GLOW: 1 }, uniforms: extra } : undefined)))
    const createTimeline = build => {
      const tl = createLockedTimeline(gsap, build)
      owned.push({ dispose: () => tl.kill() })
      return {
        tl,
        seekFrame(f) {
          return seekLockedTimeline(gsap, tl, toSec(f))
        },
        seekTime(t) {
          return seekLockedTimeline(gsap, tl, t)
        },
      }
    }

    freezeGsap(gsap)
    handle = await mountFn({
      THREE: T,
      scene,
      group,
      camera,
      lights,
      paints,
      gsap,
      beats: frozenBeats,
      events: frozenEvents,
      safeZone: frozenSafe,
      props: boundProps,
      assets: resolvedAssets,
      models,
      config: spec.config ? Object.freeze(structuredClone(spec.config)) : undefined,
      fps: frozenFps,
      width,
      height,
      setView: v => setView(camera, v),
      projectPoint: p => projectToDesign(p, camera),
      createTextTexture,
      createPaperStrip,
      createPushpin: createPin,
      createDeskSurface: createDesk,
      createMiniature,
      createTimeline,
    })
    freezeGsap(gsap)
    if (!handle || typeof handle.seek !== 'function') {
      throw Error(`custom stage3d ${spec.uri} mount() must return { seek(frame) }`)
    }
  } catch (err) {
    cleanup()
    throw err
  }

  const defaultView = { eye: [0, 1.35, 3.6], aim: [0, 0.45, 0], fovY: 34 }
  let lastFrame = null
  let lastResult = null

  function seekModule(frame) {
    if (lastFrame === frame && lastResult) return lastResult
    freezeGsap(gsap)
    const out = handle.seek(frame, { fps: frozenFps, safeZone: frozenSafe, time: toSec(frame) }) ?? {}
    freezeGsap(gsap)
    const view = out.view ?? defaultView
    setView(camera, view)
    group.updateMatrixWorld(true)
    const result = { out, view }
    lastFrame = frame
    lastResult = result
    return result
  }

  return {
    draw(a, pageSpec, frame, immutableInputs) {
      const { out, view } = seekModule(frame)
      a.state.view = view
      a.state.stage3dFrame = frame
      a.state.assetUses.push(pageSpec.uri)
      for (const uri of Object.values(pageSpec.assets ?? {})) a.state.assetUses.push(uri)

      const extraReserved = [...(immutableInputs.reserved ?? [])]
      if (pageSpec.title) {
        const titleRect = drawTitleBanner(a, pageSpec.title, pageSpec.subtitle, extraReserved, yellow)
        if (titleRect) extraReserved.push(titleRect)
      }
      if (Array.isArray(out.transforms)) {
        a.state.transforms.push(...out.transforms)
      }
      if (Array.isArray(out.callouts) && out.callouts.length) {
        const projected = out.callouts.map(c => {
          const p = c.world ? projectToDesign(new T.Vector3(...c.world), camera) : { x: c.ax, y: c.ay, visible: true }
          return p.visible ? { ...c, ax: p.x, ay: p.y } : null
        }).filter(Boolean)
        a.state.callouts = layoutAndDrawCallouts(a, projected, extraReserved)
      }
      if (Array.isArray(out.texts)) {
        for (const [idx, t] of out.texts.entries()) {
          if (typeof t === 'string' && t.trim()) {
            registerStage3dText(a, immutableInputs.frames, {
              textId: `custom3d-text-${idx}`,
              source: t,
            })
          } else if (t && typeof t.source === 'string') {
            registerStage3dText(a, immutableInputs.frames, {
              textId: t.textId ?? `custom3d-text-${idx}`,
              source: t.source,
              role: t.role ?? 'label',
              bounds: t.bounds ?? [20, 20, 10, 4],
              readIntent: t.readIntent ?? 'illustrative',
              size: t.size ?? 40,
              weight: t.weight ?? 700,
            })
          }
        }
      }
    },
    textureFrame(state, pool) {
      const frame = state.stage3dFrame ?? 0
      const { out, view } = seekModule(frame)
      return harness.renderLease(state, pool, {
        view,
        lighting: out.lighting ?? lighting,
        seconds: toSec(frame),
      })
    },
    dispose() {
      lastFrame = lastResult = null
      try {
        if (typeof handle.dispose === 'function') handle.dispose()
        else if (typeof handle.destroy === 'function') handle.destroy()
      } finally {
        cleanup()
      }
    },
  }
}
