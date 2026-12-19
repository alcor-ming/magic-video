/**
 * Real-DOM + GSAP B-side page runtime.
 * Supports all 7 built-in beat-driven semantic templates and per-work custom-gsap scene modules,
 * with deterministic hf-seek, safeZone CSS vars, layoutOverrides, post-seek collision gates,
 * and Portal/Disc SurfaceLease snapshot capture.
 */

import { intersects, safeZoneFor, shellRects } from '../evaluate/frame.mjs'
import { applyLayoutOverrides, overridesKey } from './dom-overrides.mjs'
import { buildInlineFontCss, rasterizeDomToBitmap, safeZoneCssText } from './dom-snapshot.mjs'
import { assertCleanDom, mountCustomScene } from './custom-scene.mjs'

function localBeatsFor(spec, inputs) {
  const { beats = [], offset = 0, instanceId, frames } = inputs
  const list = []
  for (const beat of beats) {
    if (beat.screenIds?.length && !beat.screenIds.includes(instanceId)) continue
    const localFrame = beat.anchor + offset
    const localEnd = beat.span[1] + offset
    if (localEnd <= 0 || localFrame >= frames) continue
    list.push({
      beatId: beat.beatId,
      action: beat.action,
      frame: localFrame,
      localFrame,
      duration: beat.span[1] - beat.anchor,
      span: [localFrame, localEnd],
      localSpan: [localFrame, localEnd],
      intent: beat.intent,
      who: beat.who,
      cardId: beat.cardId,
      readWindow: beat.readWindow ? beat.readWindow.map(n => n + offset) : undefined,
      evidenceRefs: beat.evidenceRefs ?? [],
    })
  }
  return list.sort((a, b) => a.localFrame - b.localFrame)
}

function pageSafeZone(inputs, brandRect) {
  const fakeShell = inputs.shell
    ? [
      { side: 'left', rect: shellRects.left },
      { side: 'right', rect: shellRects.right },
    ]
    : []
  return safeZoneFor({ shell: fakeShell, overlaySlot: null }, brandRect)
}

function safeKeyOf(zone) {
  return `${zone.top}|${zone.right}|${zone.bottom}|${zone.left}|${zone.shellLeft}|${zone.shellRight}`
}

function collectStyleText(container) {
  const parts = []
  for (const node of container.querySelectorAll('style')) {
    if (node.textContent) parts.push(node.textContent)
  }
  return parts.join('\n')
}

export function createDomPage(spec, inputs, pool, templateFactory) {
  let range = null
  let disposed = false
  let handles = null
  let container = null
  let mounted = null
  let fontCss = ''
  let defaultSafeZone = null
  const snapshotCache = new Map()

  function resolveOverrides(explicit) {
    const source = explicit !== undefined ? explicit : handles?.layoutOverrides
    if (!source) return null
    if (source.pages && typeof source.pages === 'object') {
      return source.pages[inputs.instanceId] ?? source.pages[inputs.cardId] ?? null
    }
    return source
  }

  function applyZoneVars(zone) {
    if (!container || !zone) return
    const scale = Math.min(handles.width / 1920, handles.height / 1080)
    container.style.setProperty('--mv-scale', String(scale))
    container.style.setProperty('--mv-width', `${handles.width}px`)
    container.style.setProperty('--mv-height', `${handles.height}px`)
    const entries = safeZoneCssText(zone).split(';')
    for (const pair of entries) {
      const [key, val] = pair.split(':')
      if (key && val) container.style.setProperty(key, val)
    }
  }

  function clearSnapshots() {
    for (const bmp of snapshotCache.values()) bmp.close()
    snapshotCache.clear()
  }

  async function prepare(nextHandles, span, signal) {
    signal?.throwIfAborted()
    if (disposed || span[0] < 0 || span[1] > inputs.frames || span[0] >= span[1]) {
      throw Error('invalid page range')
    }
    clearSnapshots()
    mounted?.dispose?.()
    mounted = null
    container?.remove()
    container = null
    range = [...span]
    handles = nextHandles
    defaultSafeZone = pageSafeZone(inputs, handles.brandRect ?? null)
    fontCss = buildInlineFontCss(handles.fontsSpec ?? {}, handles.assets ?? {})

    if (!handles.pageHost) {
      // Pure headless/Node prepare without DOM (e.g. contract tests).
      return
    }
    container = document.createElement('div')
    container.className = 'mv-dom-page'
    container.dataset.instanceId = inputs.instanceId
    container.dataset.pageType = spec.type
    container.dataset.pageId = inputs.cardId ?? inputs.instanceId
    container.hidden = true
    applyZoneVars(defaultSafeZone)
    handles.pageHost.append(container)

    const beats = localBeatsFor(spec, inputs)
    if (spec.type === 'custom-gsap') {
      mounted = await mountCustomScene({
        spec,
        container,
        gsap: handles.gsap,
        beats,
        safeZone: defaultSafeZone,
        bundleAssets: handles.assets ?? {},
        fps: inputs.fps,
      })
    } else {
      mounted = templateFactory({
        container,
        spec,
        gsap: handles.gsap,
        beats,
        safeZone: defaultSafeZone,
        assets: handles.assets ?? {},
        fps: inputs.fps,
        width: handles.width,
        height: handles.height,
        inputs,
      })
    }
    if (disposed || signal?.aborted) {
      mounted?.dispose?.()
      mounted = null
      container?.remove()
      container = null
      signal?.throwIfAborted()
      throw Error('page disposed')
    }
  }

  function evaluate(localFrame, immutableInputs = inputs) {
    if (!range || !Number.isSafeInteger(localFrame) || localFrame < range[0] || localFrame >= range[1]) {
      throw Error('page not prepared')
    }
    const evidenceRefs = []
    for (const beat of spec.linked ?? []) {
      if (beat.anchor + inputs.offset <= localFrame) {
        evidenceRefs.push(...(beat.evidenceRefs ?? []))
      }
    }
    const assetUses = [...(immutableInputs.fonts ?? [])]
    if (spec.uri) assetUses.push(spec.uri)
    if (spec.subject?.uri) assetUses.push(spec.subject.uri)
    for (const uri of Object.values(spec.assets ?? {})) assetUses.push(uri)
    return {
      channel: 'dom',
      type: spec.type,
      instanceId: inputs.instanceId,
      pagePrimitives: [],
      labels: [],
      protectedRects: [...(spec.protectedRects ?? [])],
      texts: [],
      transforms: [],
      nodes: [],
      evidenceRefs,
      assetUses,
      layoutOverrides: resolveOverrides(),
    }
  }

  function renderDom(localFrame, { safeZone, layoutOverrides, active = true } = {}) {
    if (!container || !mounted) return null
    const zone = safeZone ?? defaultSafeZone
    applyZoneVars(zone)
    const pageHost = handles.pageHost
    if (active && pageHost) {
      for (const sibling of pageHost.querySelectorAll(':scope > .mv-dom-page')) {
        sibling.hidden = sibling !== container
      }
    } else {
      container.hidden = !active
    }
    mounted.seek(localFrame, { safeZone: zone, fps: inputs.fps })
    const scale = Math.min(handles.width / 1920, handles.height / 1080)
    const applied = applyLayoutOverrides(container, resolveOverrides(layoutOverrides), scale)
    assertCleanDom(container)
    if (active) {
      // Drop any stale Blink PictureLayer raster cache from a prior frame so random/cold seeks match bit-for-bit.
      container.style.display = 'none'
      void container.offsetWidth
      container.style.display = ''
    }
    return { applied, safeZone: zone }
  }

  function measureDom(state, { reserved = [], captionAreas = [], frame = state.n } = {}) {
    if (!container) return state.page
    const vw = innerWidth || handles.width
    const vh = innerHeight || handles.height
    const toPct = rect => [rect.left / vw * 100, rect.top / vh * 100, rect.width / vw * 100, rect.height / vh * 100]
    const texts = []
    const protectedRects = [...(spec.protectedRects ?? [])]
    const nodes = []

    for (const el of container.querySelectorAll('[data-node-id]')) {
      const box = el.getBoundingClientRect()
      if (box.width <= 0 || box.height <= 0) continue
      const rect = toPct(box)
      nodes.push({
        id: el.dataset.nodeId,
        rect,
        tweakable: el.dataset.tweakable !== 'false',
      })
    }

    const blocked = [...reserved, ...captionAreas]
    for (const el of container.querySelectorAll('[data-protected="true"]')) {
      const style = getComputedStyle(el)
      if (style.visibility === 'hidden' || Number(style.opacity) < 0.05) continue
      const box = el.getBoundingClientRect()
      if (box.width <= 0 || box.height <= 0) continue
      const rect = toPct(box)
      protectedRects.push(rect)
      if (blocked.some(other => intersects(rect, other))) {
        throw Error(`page reserved collision at ${frame}: ${el.dataset.nodeId || el.className}`)
      }
    }

    for (const el of container.querySelectorAll('[data-read-intent="required"]')) {
      const style = getComputedStyle(el)
      if (style.visibility === 'hidden' || Number(style.opacity) < 0.05) continue
      const box = el.getBoundingClientRect()
      if (box.width <= 0 || box.height <= 0) continue
      const source = (el.textContent ?? '').trim()
      if (!source) continue
      const rect = toPct(box)
      if (rect[0] < -0.25 || rect[1] < -0.25 || rect[0] + rect[2] > 100.25 || rect[1] + rect[3] > 100.25) {
        throw Error(`page text overflow at ${frame}: ${el.dataset.nodeId || source}`)
      }
      if (el instanceof HTMLElement && el.scrollWidth > el.clientWidth + 2 && style.overflowX !== 'visible') {
        throw Error(`page text overflow at ${frame}: ${el.dataset.nodeId || source}`)
      }
      if (blocked.some(other => intersects(rect, other))) {
        throw Error(`page text overlaps at ${frame}: ${el.dataset.nodeId || source}`)
      }
      const size = parseFloat(style.fontSize) || 24
      const weight = parseInt(style.fontWeight, 10) || 700
      texts.push({
        textId: el.dataset.nodeId || `dom-text-${texts.length}`,
        source,
        role: el.dataset.role || 'label',
        span: range,
        bounds: rect,
        readIntent: 'required',
        size,
        weight,
      })
    }

    if (spec.type === 'save-card') {
      const titleEl = container.querySelector('[data-node-id="title"]')
      if (!titleEl) throw Error('save-card missing title node')
      const titleRect = toPct(titleEl.getBoundingClientRect())
      if (titleRect[3] < 7) throw Error(`save-card conclusion below 7% (${titleRect[3].toFixed(2)}%)`)
    }

    if (state.page) {
      state.page.texts = texts
      state.page.protectedRects = protectedRects
      state.page.nodes = nodes
    }
    return state.page
  }

  async function textureFrame(localFrame, view = 'full', context = {}) {
    if (view !== 'full') throw Error('unknown page view')
    evaluate(localFrame)
    if (!container || !mounted || !pool) throw Error('DOM page not mounted for snapshot')
    // Always use this page's own segment safeZone for Portal/Disc boundary parity with settled DOM!
    const zone = defaultSafeZone
    const overrides = resolveOverrides(context.layoutOverrides)
    const key = `${localFrame}|${safeKeyOf(zone)}|${overridesKey(overrides)}`
    let bitmap = snapshotCache.get(key)
    if (!bitmap) {
      const pageHost = handles.pageHost
      const hostWasHidden = pageHost.hidden
      const prevSiblings = [...pageHost.querySelectorAll(':scope > .mv-dom-page')].map(el => [el, el.hidden])
      pageHost.hidden = false
      for (const [el] of prevSiblings) el.hidden = el !== container
      try {
        renderDom(localFrame, { safeZone: zone, layoutOverrides: overrides, active: true })
        const stylesText = collectStyleText(container)
        const fontFamily = getComputedStyle(document.querySelector('main')).fontFamily
        bitmap = await rasterizeDomToBitmap({
          element: container,
          width: handles.width,
          height: handles.height,
          stylesText,
          fontCss,
          safeZone: zone,
          fontFamily,
        })
      } finally {
        for (const [el, wasHidden] of prevSiblings) el.hidden = wasHidden
        pageHost.hidden = hostWasHidden
      }
      if (snapshotCache.size >= 4) {
        const oldestKey = snapshotCache.keys().next().value
        snapshotCache.get(oldestKey)?.close()
        snapshotCache.delete(oldestKey)
      }
      snapshotCache.set(key, bitmap)
    }
    return pool.borrowImage(bitmap, false)
  }

  function dispose() {
    if (disposed) return
    disposed = true
    clearSnapshots()
    mounted?.dispose?.()
    mounted = null
    container?.remove()
    container = null
    handles = null
  }

  return {
    channel: 'dom',
    inputs,
    prepare,
    evaluate,
    renderDom,
    measureDom,
    textureFrame,
    dispose,
    get container() { return container },
    get defaultSafeZone() { return defaultSafeZone },
  }
}
