/**
 * Deterministic LayoutOverrides/v1 applicator for DOM B-side pages.
 * Uses CSS individual `translate` so x/y offsets compose cleanly on top of GSAP `transform`.
 */

const baselines = new WeakMap()

function captureBaseline(el) {
  if (baselines.has(el)) return baselines.get(el)
  const record = el.__mvOverrideBaseline ?? {
    translate: el.style.translate,
    fontSize: el.style.fontSize,
    gap: el.style.gap,
    padding: el.style.padding,
    letterSpacing: el.style.letterSpacing,
    spacingVar: el.style.getPropertyValue('--mv-node-spacing'),
  }
  baselines.set(el, record)
  el.__mvOverrideBaseline = record
  return record
}

function restoreBaseline(el) {
  const base = baselines.get(el)
  if (!base) return
  el.style.translate = base.translate
  el.style.fontSize = base.fontSize
  el.style.gap = base.gap
  el.style.padding = base.padding
  el.style.letterSpacing = base.letterSpacing
  if (base.spacingVar) el.style.setProperty('--mv-node-spacing', base.spacingVar)
  else el.style.removeProperty('--mv-node-spacing')
  delete el.dataset.mvOverridden
}

export function applyLayoutOverrides(container, pageOverrides, scale = 1) {
  if (!container) return []
  const applied = []
  const nodes = container.querySelectorAll('[data-node-id]')
  for (const el of nodes) {
    const id = el.dataset.nodeId
    const entry = id && pageOverrides && Object.hasOwn(pageOverrides, id) ? pageOverrides[id] : null
    if (!entry) {
      if (el.dataset.mvOverridden) restoreBaseline(el)
      continue
    }
    const base = captureBaseline(el)
    const dx = Number.isFinite(entry.x) ? entry.x * scale : 0
    const dy = Number.isFinite(entry.y) ? entry.y * scale : 0
    if (entry.x !== undefined || entry.y !== undefined) {
      el.style.translate = `${dx}px ${dy}px`
    } else {
      el.style.translate = base.translate
    }
    if (Number.isFinite(entry.fontSize)) {
      el.style.fontSize = `${entry.fontSize * scale}px`
    } else {
      el.style.fontSize = base.fontSize
    }
    if (Number.isFinite(entry.spacing)) {
      const px = `${entry.spacing * scale}px`
      el.style.setProperty('--mv-node-spacing', px)
      const isSvg = el.namespaceURI === 'http://www.w3.org/2000/svg'
      if (isSvg) {
        el.style.letterSpacing = px
      } else {
        const display = getComputedStyle(el).display
        if (display.includes('flex') || display.includes('grid')) {
          el.style.gap = px
          el.style.padding = base.padding
        } else {
          el.style.padding = px
          el.style.gap = base.gap
        }
      }
    } else {
      if (base.spacingVar) el.style.setProperty('--mv-node-spacing', base.spacingVar)
      else el.style.removeProperty('--mv-node-spacing')
      el.style.gap = base.gap
      el.style.padding = base.padding
      el.style.letterSpacing = base.letterSpacing
    }
    el.dataset.mvOverridden = '1'
    applied.push({ id, ...entry })
  }
  return applied
}

export function overridesKey(pageOverrides) {
  if (!pageOverrides) return ''
  const entries = Object.keys(pageOverrides).sort().map(id => {
    const row = pageOverrides[id]
    return `${id}:${row.x ?? ''},${row.y ?? ''},${row.fontSize ?? ''},${row.spacing ?? ''}`
  })
  return entries.join('|')
}
