/**
 * Offline loader and deterministic adapter for per-work custom HTML/SVG + GSAP scene modules.
 * Standard contract:
 *   export function mount({ container, gsap, beats, safeZone, assets, fps })
 *     => { seek(frame), dispose?(), destroy?() }
 */

const FORBIDDEN_SOURCE = [
  /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|Worker|SharedWorker|ServiceWorker)\b/,
  /<\s*\/?\s*(?:video|audio|iframe|frame|frameset|object|embed|script|link|meta|base|canvas|foreignobject)\b/i,
  /\b(?:requestAnimationFrame|setInterval|setTimeout|eval|Function)\s*\(/,
  /@import\b|@font-face\b/i,
  /(?:https?|wss?|ftp|file):\/\//i,
]
const SVG_XMLNS = /http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink)/g
const FORBIDDEN_DOM = 'video,audio,iframe,frame,frameset,object,embed,script,link,meta,base,canvas,foreignobject'

function decodeUtf8(base64) {
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.fromBase64(base64))
}

function assetMime(kind) {
  const k = String(kind ?? '').trim().toLowerCase()
  if (k === 'png' || k === 'image/png') return 'image/png'
  if (k === 'jpg' || k === 'jpeg' || k === 'image/jpeg' || k === 'image/jpg') return 'image/jpeg'
  if (k === 'svg' || k === 'image/svg+xml') return 'image/svg+xml'
  if (k === 'json' || k === 'application/json') return 'application/json'
  if (k === 'font') return 'application/octet-stream'
  return 'text/plain'
}

export function buildSceneAssets(specAssets = {}, bundleAssets = {}) {
  const map = Object.create(null)
  for (const [alias, uri] of Object.entries(specAssets ?? {})) {
    const raw = bundleAssets?.[uri]
    if (!raw?.base64) throw Error(`missing scene asset ${alias}: ${uri}`)
    const mime = assetMime(raw.kind)
    const entry = {
      uri,
      kind: raw.kind,
      url: `data:${mime};base64,${raw.base64}`,
    }
    if (mime === 'image/svg+xml' || mime === 'text/plain') {
      entry.text = decodeUtf8(raw.base64)
    } else if (mime === 'application/json') {
      entry.json = Object.freeze(JSON.parse(decodeUtf8(raw.base64)))
    }
    map[alias] = Object.freeze(entry)
  }
  return Object.freeze(map)
}

function assertSafeSource(source) {
  const cleaned = source.replace(SVG_XMLNS, '')
  for (const rule of FORBIDDEN_SOURCE) {
    if (rule.test(cleaned)) throw Error('custom scene module rejected by offline runtime guard')
  }
}

export function assertCleanDom(container) {
  if (container.querySelector(FORBIDDEN_DOM)) {
    throw Error('custom scene created prohibited media or embedded element')
  }
}

export async function mountCustomScene({ spec, container, gsap, beats, safeZone, bundleAssets, fps }) {
  const asset = bundleAssets?.[spec.uri]
  if (!asset?.base64 || asset.kind !== 'scene-module') {
    throw Error(`missing custom scene module ${spec.uri}`)
  }
  const source = decodeUtf8(asset.base64)
  assertSafeSource(source)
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
  if (!mountFn) throw Error(`custom scene ${spec.uri} must export mount()`)

  const assets = buildSceneAssets(spec.assets, bundleAssets)
  const frozenFps = Object.freeze({ p: fps.p, q: fps.q, value: fps.p / fps.q })
  const frozenSafe = Object.freeze({ ...safeZone, rect: Object.freeze([...(safeZone.rect ?? [5, 5, 90, 76])]) })
  const frozenBeats = Object.freeze(beats.map(b => Object.freeze({ ...b })))
  gsap.ticker.sleep()
  const handle = await mountFn({
    container,
    gsap,
    beats: frozenBeats,
    safeZone: frozenSafe,
    assets,
    fps: frozenFps,
    config: spec.config ? Object.freeze(structuredClone(spec.config)) : undefined,
  })
  gsap.ticker.sleep()
  if (!handle || typeof handle.seek !== 'function') {
    throw Error(`custom scene ${spec.uri} mount() must return { seek(frame) }`)
  }
  assertCleanDom(container)

  let disposed = false
  return {
    seek(localFrame, ctx) {
      if (disposed) return
      gsap.ticker.sleep()
      handle.seek(localFrame, ctx)
      gsap.ticker.sleep()
      assertCleanDom(container)
    },
    dispose() {
      if (disposed) return
      disposed = true
      try {
        if (typeof handle.dispose === 'function') handle.dispose()
        else if (typeof handle.destroy === 'function') handle.destroy()
      } finally {
        gsap.ticker.sleep()
      }
    },
    destroy() {
      this.dispose()
    },
  }
}
