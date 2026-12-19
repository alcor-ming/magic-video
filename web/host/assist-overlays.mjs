import { evidenceFrame } from '../stage3d-core/evaluate/frame.mjs'

const vw = px => `${px / 19.2}vw`
const SVG_NS = 'http://www.w3.org/2000/svg'
const POINTER_STROKE_W = 7
const POINTER_HALO_R = 16
const POINTER_HALF_WIDTH = Object.freeze([POINTER_STROKE_W / 2 / 19.2, POINTER_STROKE_W / 2 / 10.8])

export const assistOverlayStyle = `
#assist-overlays{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:hidden;z-index:2}
#assist-overlays[hidden]{display:none!important}
.mv-ov-slot{position:absolute;pointer-events:none}
.mv-ov-slot[hidden]{display:none!important}
.mv-ov-slot.slot-top-left{top:calc(max(var(--mv-brand-bottom,0%),4%) + 2%);left:max(5%,var(--mv-safe-left,5%))}
.mv-ov-slot.slot-top-center{top:4.2%;left:0;right:0;display:flex;justify-content:center}
.mv-ov-slot.slot-top-right{top:4.6%;right:max(5%,var(--mv-safe-right,5%))}
.mv-ov-slot.slot-mid-left{top:34%;left:max(5%,var(--mv-safe-left,5%))}
.mv-ov-slot.slot-mid-right{top:34%;right:max(5%,var(--mv-safe-right,5%))}
.mv-ov-slot.slot-bottom-left{bottom:calc(var(--mv-subtitle-inset,19%) + 2.4%);left:max(5%,var(--mv-safe-left,5%))}
.mv-ov-slot.slot-bottom-center{bottom:calc(var(--mv-subtitle-inset,19%) + 2.4%);left:0;right:0;display:flex;justify-content:center}
.mv-ov-slot.slot-bottom-right{bottom:calc(var(--mv-subtitle-inset,19%) + 2.4%);right:max(5%,var(--mv-safe-right,5%))}
.mv-ov-slot.slot-upper-split{top:calc(max(var(--mv-brand-bottom,0%),4%) + 2%);left:max(5%,var(--mv-safe-left,5%));right:max(5%,var(--mv-safe-right,5%));display:flex;justify-content:space-between;align-items:flex-start;gap:${vw(28)}}
.mv-ov-card{position:relative;box-sizing:border-box;color:#231a26;background:#fdf5e3;border:${vw(3)} solid #2b2230;border-radius:${vw(14)};box-shadow:inset 0 0 0 ${vw(2)} #e6caa0,${vw(5)} ${vw(7)} 0 #2b223045;overflow:hidden}
#assist-overlays .mv-ov-card svg{position:static;inset:auto}
#assist-overlays .mv-ov-ob .mv-ob-tail{position:absolute;inset:auto;bottom:${vw(-15)};width:${vw(26)};height:${vw(16)};display:block}
#assist-overlays .mv-ov-ob.side-left .mv-ob-tail{left:${vw(28)}}
#assist-overlays .mv-ov-ob.side-right .mv-ob-tail{right:${vw(28)};transform:scaleX(-1)}
.mv-ov-kw{padding:${vw(16)} ${vw(26)} ${vw(18)} ${vw(30)};min-width:${vw(260)};max-width:${vw(520)}}
.mv-ov-kw .mv-stripe{position:absolute;left:0;top:0;bottom:0;width:${vw(10)}}
.mv-ov-kw .mv-kicker{font-size:${vw(18)};font-weight:800;letter-spacing:${vw(1.2)};text-transform:uppercase;opacity:.82;margin-bottom:${vw(4)}}
.mv-ov-kw .mv-main{font-size:${vw(40)};font-weight:900;line-height:1.12;letter-spacing:${vw(.6)}}
.mv-ov-kw .mv-rule{height:${vw(4)};margin-top:${vw(8)};border-radius:${vw(2)};transform-origin:left center}
.mv-ov-kw .mv-detail{font-size:${vw(21)};font-weight:700;line-height:1.25;margin-top:${vw(8)};opacity:.88}
.mv-ov-dc{padding:${vw(14)} ${vw(22)} ${vw(16)};min-width:${vw(430)};max-width:${vw(640)}}
.mv-ov-dc .mv-dc-head{display:flex;align-items:center;justify-content:space-between;gap:${vw(12)};margin-bottom:${vw(10)}}
.mv-ov-dc .mv-dc-title{font-size:${vw(20)};font-weight:800;letter-spacing:${vw(.8)}}
.mv-ov-dc .mv-dc-delta{padding:${vw(3)} ${vw(12)};border-radius:999px;font-size:${vw(20)};font-weight:900;color:#fff8ea}
.mv-ov-dc .mv-dc-cols{display:flex;align-items:stretch;gap:${vw(14)}}
.mv-ov-dc .mv-dc-col{flex:1;padding:${vw(10)} ${vw(14)};border-radius:${vw(10)};border:${vw(2)} solid #2b223026;background:#ffffffa8}
.mv-ov-dc .mv-dc-col.right{border-width:${vw(2.5)}}
.mv-ov-dc .mv-dc-label{font-size:${vw(17)};font-weight:800;opacity:.75;margin-bottom:${vw(4)}}
.mv-ov-dc .mv-dc-val-row{display:flex;align-items:baseline;gap:${vw(5)}}
.mv-ov-dc .mv-dc-val{font-size:${vw(36)};font-weight:900;line-height:1.05}
.mv-ov-dc .mv-dc-unit{font-size:${vw(18)};font-weight:800;opacity:.8}
.mv-ov-dc .mv-dc-mid{display:flex;align-items:center;justify-content:center;width:${vw(30)};flex:none}
.mv-ov-ce{width:${vw(376)};padding:${vw(10)};background:#15242c;color:#fff5dc;border-color:#e8c78d}
.mv-ov-ce .mv-ce-frame{position:relative;width:100%;aspect-ratio:16/9;border-radius:${vw(8)};overflow:hidden;background:#0a1218;border:${vw(1.5)} solid #ffffff30}
.mv-ov-ce .mv-ce-frame img{width:100%;height:100%;object-fit:cover;display:block}
.mv-ov-ce .mv-ce-badge{position:absolute;left:${vw(10)};top:${vw(10)};display:inline-flex;align-items:center;gap:${vw(6)};padding:${vw(3)} ${vw(10)};border-radius:999px;background:#0b141dd9;color:#fff4dc;font-size:${vw(15)};font-weight:800}
.mv-ov-ce .mv-ce-dot{width:${vw(9)};height:${vw(9)};border-radius:50%;background:#e44c3c;display:inline-block}
.mv-ov-ce .mv-ce-foot{padding:${vw(9)} ${vw(4)} ${vw(2)}}
.mv-ov-ce .mv-ce-title{font-size:${vw(21)};font-weight:900;line-height:1.18}
.mv-ov-ce .mv-ce-meta{display:flex;justify-content:space-between;gap:${vw(8)};margin-top:${vw(4)};font-size:${vw(15)};font-weight:700;color:#bce8d9}
.mv-ov-sp{padding:${vw(11)} ${vw(22)};display:inline-flex;align-items:center;gap:${vw(14)};border-radius:999px}
.mv-ov-sp .mv-sp-title{font-size:${vw(18)};font-weight:900;letter-spacing:${vw(.8)};padding-right:${vw(6)};border-right:${vw(2)} solid #2b223033}
.mv-ov-sp .mv-sp-track{position:relative;display:flex;align-items:center;gap:${vw(20)}}
.mv-ov-sp .mv-sp-rail{position:absolute;left:${vw(14)};right:${vw(14)};top:50%;height:${vw(4)};margin-top:${vw(-2)};background:#2b223026;border-radius:${vw(2)}}
.mv-ov-sp .mv-sp-fill{height:100%;width:100%;border-radius:${vw(2)};transform-origin:left center}
.mv-ov-sp .mv-sp-node{position:relative;z-index:1;display:inline-flex;align-items:center;gap:${vw(7)};padding:${vw(5)} ${vw(13)};border-radius:999px;background:#f5e8cc;border:${vw(2)} solid #2b223040;font-size:${vw(18)};font-weight:800;color:#4a3c35}
.mv-ov-sp .mv-sp-num{display:inline-flex;align-items:center;justify-content:center;width:${vw(24)};height:${vw(24)};border-radius:50%;background:#2b223024;font-size:${vw(15)};font-weight:900}
.mv-ov-sp .mv-sp-node.done{background:#e3f2ec;border-color:#26786b;color:#144941}
.mv-ov-sp .mv-sp-node.done .mv-sp-num{background:#26786b;color:#fff8ea}
.mv-ov-sp .mv-sp-node.active{color:#fff9ec;border-color:#231a26}
.mv-ov-sp .mv-sp-node.active .mv-sp-num{background:#fff9ec;color:#231a26}
.mv-ov-ob-wrap{display:flex;gap:${vw(24)};width:100%;justify-content:space-between;align-items:flex-start}
.mv-ov-ob-wrap.single-left{justify-content:flex-start}
.mv-ov-ob-wrap.single-right{justify-content:flex-end}
.mv-ov-ob{padding:${vw(14)} ${vw(20)} ${vw(16)};max-width:${vw(430)};min-width:${vw(250)};overflow:visible}
.mv-ov-ob .mv-ob-head{display:flex;align-items:center;justify-content:space-between;gap:${vw(10)};margin-bottom:${vw(7)}}
.mv-ov-ob .mv-ob-speaker{display:inline-flex;align-items:center;gap:${vw(7)};padding:${vw(3)} ${vw(12)};border-radius:999px;color:#fff8ea;font-size:${vw(18)};font-weight:900}
.mv-ov-ob .mv-ob-stance{padding:${vw(2)} ${vw(10)};border-radius:${vw(6)};font-size:${vw(15)};font-weight:900;border:${vw(1.8)} solid currentColor}
.mv-ov-ob .mv-ob-text{font-size:${vw(24)};font-weight:800;line-height:1.25}
.mv-ov-pc-svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none}
.mv-ov-pc{padding:${vw(12)} ${vw(20)};max-width:${vw(390)};min-width:${vw(200)}}
.mv-ov-pc .mv-pc-row{display:flex;align-items:center;gap:${vw(10)}}
.mv-ov-pc .mv-pc-dot{width:${vw(13)};height:${vw(13)};border-radius:50%;flex:none}
.mv-ov-pc .mv-pc-text{font-size:${vw(24)};font-weight:900;line-height:1.18}
.mv-ov-pc .mv-pc-detail{font-size:${vw(18)};font-weight:700;opacity:.82;margin-top:${vw(4)};padding-left:${vw(23)}}
`

function el(parent, tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  parent.append(node)
  return node
}

function svgEl(parent, tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
  parent.append(node)
  return node
}

function applyCardPalette(card, spec, defaultAccent) {
  const accent = spec.accent ?? defaultAccent
  if (spec.background) card.style.background = spec.background
  if (spec.textColor) card.style.color = spec.textColor
  return accent
}

function defaultSlotFor(kind) {
  if (kind === 'step-progress' || kind === 'data-contrast') return 'top-center'
  if (kind === 'opinion-bubble') return 'upper-split'
  if (kind === 'corner-evidence') return 'bottom-right'
  return 'top-right'
}

function toneColor(tone, fallback) {
  if (tone === 'positive') return '#227c68'
  if (tone === 'warning') return '#c24634'
  if (tone === 'muted') return '#6b625c'
  return fallback
}

async function clipFrameDataUrl(clip, srcFrame, bitmaps, cache) {
  const key = `${clip.source}:${clip.recordedDate}:${srcFrame}`
  if (cache.has(key)) return cache.get(key)
  const tile = clip.tiles.findLast(t => t.first <= srcFrame)
  const i = srcFrame - tile.first
  const bitmap = bitmaps.get(tile.uri)
  const canvas = new OffscreenCanvas(clip.width, clip.height)
  const ctx = canvas.getContext('2d', { alpha: false })
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(bitmap, (i % tile.cols) * clip.width, Math.floor(i / tile.cols) * clip.height,
    clip.width, clip.height, 0, 0, clip.width, clip.height)
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  const bytes = new Uint8Array(await blob.arrayBuffer())
  canvas.width = canvas.height = 0
  const url = `data:image/png;base64,${bytes.toBase64()}`
  if (cache.size >= 48) cache.delete(cache.keys().next().value)
  cache.set(key, url)
  return url
}

export function createAssistOverlays(container, plan, bindings, motion, assistMedia) {
  const specs = plan.stage.overlays ?? []
  if (!specs.length) return null
  const { p, q } = plan.fps
  const frameToSec = n => n * q / p
  const tl = motion.timeline('assist-overlays', { defaults: { force3D: false } }, { startFrame: 0 })
  const entries = new Map()
  const clipUrlCache = new Map()
  let disposed = false

  container.replaceChildren()
  container.hidden = true

  for (const spec of specs) {
    const slot = el(container, 'div', 'mv-ov-slot')
    slot.dataset.overlayId = spec.id
    slot.dataset.overlayKind = spec.kind
    slot.hidden = true
    if (spec.bounds) {
      const [x, y, w, h] = spec.bounds
      Object.assign(slot.style, {
        left: `${x / 19.2}%`, top: `${y / 10.8}%`, width: `${w / 19.2}%`, minHeight: `${h / 10.8}%`
      })
    } else {
      slot.classList.add('slot-' + (spec.slot ?? defaultSlotFor(spec.kind)))
    }

    const [start, end] = spec.span
    const durationFrames = end - start
    const enterFrames = spec.enterFrames ?? (spec.kind === 'data-contrast' ? 10 : 8)
    const exitFrames = spec.exitFrames ?? 6
    const tStart = frameToSec(start)
    const tDur = frameToSec(durationFrames)
    const tIn = Math.min(tDur * 0.45, frameToSec(Math.max(1, enterFrames - 1)))
    const tOut = Math.min(tDur * 0.35, frameToSec(Math.max(1, exitFrames)))
    const tExitStart = Math.max(tStart + tIn, frameToSec(end) - tOut)
    const entry = { spec, slot, cards: [], pointer: null, evidenceImg: null, stepNodes: null }

    if (spec.kind === 'keyword-pop') {
      const card = el(slot, 'div', 'mv-ov-card mv-ov-kw')
      const accent = applyCardPalette(card, spec, '#c24634')
      el(card, 'div', 'mv-stripe').style.background = accent
      if (spec.kicker) {
        const kicker = el(card, 'div', 'mv-kicker', spec.kicker)
        kicker.style.color = accent
      }
      el(card, 'div', 'mv-main', spec.keyword)
      const rule = el(card, 'div', 'mv-rule')
      rule.style.background = accent
      if (spec.detail) el(card, 'div', 'mv-detail', spec.detail)
      entry.cards.push(card)

      const emphasis = spec.emphasis ?? 'pop'
      const fromVars = emphasis === 'stamp'
        ? { opacity: 0.15, x: 0, y: 0, scale: 1.26, rotation: -3 }
        : emphasis === 'slide'
          ? { opacity: 0.12, x: 34, y: 0, scale: 0.96, rotation: 0 }
          : { opacity: 0.12, x: 0, y: 20, scale: 0.84, rotation: 0 }
      const settled = { opacity: 1, x: 0, y: 0, scale: 1, rotation: 0 }
      tl.fromTo(card, fromVars, { ...settled, duration: tIn, ease: 'back.out(1.5)', immediateRender: false }, tStart)
      tl.fromTo(rule, { scaleX: 0 }, { scaleX: 1, duration: tIn * 0.9, ease: 'power2.out', immediateRender: false }, tStart + tIn * 0.25)
      if (exitFrames > 0) {
        tl.fromTo(card, settled, { opacity: 0.12, x: 0, y: -12, scale: 0.94, rotation: 0, duration: tOut, ease: 'power2.in', immediateRender: false }, tExitStart)
      }
    } else if (spec.kind === 'data-contrast') {
      const card = el(slot, 'div', 'mv-ov-card mv-ov-dc')
      const accent = applyCardPalette(card, spec, '#1d6c6e')
      if (spec.title || spec.delta) {
        const head = el(card, 'div', 'mv-dc-head')
        el(head, 'div', 'mv-dc-title', spec.title ?? '')
        if (spec.delta) {
          const badge = el(head, 'span', 'mv-dc-delta', spec.delta)
          badge.style.background = accent
          entry.deltaBadge = badge
        }
      }
      const cols = el(card, 'div', 'mv-dc-cols')
      const leftCol = el(cols, 'div', 'mv-dc-col left')
      const leftColor = toneColor(spec.left.tone ?? 'muted', '#5b5350')
      el(leftCol, 'div', 'mv-dc-label', spec.left.label)
      const lRow = el(leftCol, 'div', 'mv-dc-val-row')
      const lVal = el(lRow, 'span', 'mv-dc-val', String(spec.left.value))
      lVal.style.color = leftColor
      if (spec.left.unit) el(lRow, 'span', 'mv-dc-unit', spec.left.unit)

      const mid = el(cols, 'div', 'mv-dc-mid')
      const arrowSvg = svgEl(mid, 'svg', { viewBox: '0 0 28 28', width: '100%', height: '100%', 'aria-hidden': 'true' })
      svgEl(arrowSvg, 'path', { d: 'M4 14 H22 M16 7 L23 14 L16 21', fill: 'none', stroke: accent, 'stroke-width': 3.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })

      const rightCol = el(cols, 'div', 'mv-dc-col right')
      const rightColor = toneColor(spec.right.tone ?? 'accent', accent)
      rightCol.style.borderColor = rightColor
      el(rightCol, 'div', 'mv-dc-label', spec.right.label)
      const rRow = el(rightCol, 'div', 'mv-dc-val-row')
      const rVal = el(rRow, 'span', 'mv-dc-val', String(spec.right.value))
      rVal.style.color = rightColor
      if (spec.right.unit) el(rRow, 'span', 'mv-dc-unit', spec.right.unit)
      entry.cards.push(card)

      const dcSettled = { opacity: 1, y: 0, scale: 1 }
      tl.fromTo(card, { opacity: 0.12, y: 18, scale: 0.92 }, { ...dcSettled, duration: tIn * 0.7, ease: 'power2.out', immediateRender: false }, tStart)
      tl.fromTo(leftCol, { opacity: 0.15, x: -14 }, { opacity: 1, x: 0, duration: tIn * 0.65, ease: 'power2.out', immediateRender: false }, tStart + tIn * 0.15)
      tl.fromTo(mid, { opacity: 0, scale: 0.4 }, { opacity: 1, scale: 1, duration: tIn * 0.55, ease: 'back.out(1.8)', immediateRender: false }, tStart + tIn * 0.35)
      tl.fromTo(rightCol, { opacity: 0.15, x: 14, scale: 0.94 }, { opacity: 1, x: 0, scale: 1, duration: tIn * 0.7, ease: 'back.out(1.4)', immediateRender: false }, tStart + tIn * 0.4)
      if (entry.deltaBadge) tl.fromTo(entry.deltaBadge, { scale: 0.6, opacity: 0 }, { scale: 1, opacity: 1, duration: tIn * 0.55, ease: 'back.out(2)', immediateRender: false }, tStart + tIn * 0.45)
      if (exitFrames > 0) tl.fromTo(card, dcSettled, { opacity: 0.12, y: -10, scale: 1, duration: tOut, ease: 'power2.in', immediateRender: false }, tExitStart)
    } else if (spec.kind === 'corner-evidence') {
      const card = el(slot, 'div', 'mv-ov-card mv-ov-ce')
      const accent = applyCardPalette(card, spec, '#39b694')
      const frameBox = el(card, 'div', 'mv-ce-frame')
      const img = el(frameBox, 'img')
      img.alt = ''
      const clip = assistMedia?.clips?.get(spec.uri)
      if (!clip && assistMedia?.sources?.has(spec.uri)) img.src = assistMedia.sources.get(spec.uri)
      entry.evidenceImg = img
      entry.clip = clip ?? null
      const badge = el(frameBox, 'span', 'mv-ce-badge')
      const dot = el(badge, 'i', 'mv-ce-dot')
      el(badge, 'span', '', spec.badge ?? (clip ? 'REC' : 'EVIDENCE'))
      const foot = el(card, 'div', 'mv-ce-foot')
      el(foot, 'div', 'mv-ce-title', spec.title)
      const src = spec.source ?? clip?.source
      const date = spec.date ?? clip?.recordedDate
      if (src || date) {
        const meta = el(foot, 'div', 'mv-ce-meta')
        el(meta, 'span', '', src ?? '')
        const dSpan = el(meta, 'span', '', date ?? '')
        dSpan.style.color = accent
      }
      entry.cards.push(card)

      const fromX = (spec.slot ?? 'bottom-right').includes('left') ? -28 : 28
      const ceSettled = { opacity: 1, x: 0, rotation: 0, scale: 1 }
      tl.fromTo(card, { opacity: 0.12, x: fromX, rotation: fromX > 0 ? 2.2 : -2.2, scale: 0.92 },
        { ...ceSettled, duration: tIn, ease: 'power3.out', immediateRender: false }, tStart)
      tl.fromTo(dot, { opacity: 1 }, { opacity: 0.35, duration: 0.45, repeat: Math.max(0, Math.floor(tDur / 0.9)), yoyo: true, ease: 'sine.inOut', immediateRender: false }, tStart + tIn)
      if (exitFrames > 0) tl.fromTo(card, ceSettled, { opacity: 0.12, x: fromX * 0.6, rotation: 0, scale: 1, duration: tOut, ease: 'power2.in', immediateRender: false }, tExitStart)
    } else if (spec.kind === 'step-progress') {
      const card = el(slot, 'div', 'mv-ov-card mv-ov-sp')
      const accent = applyCardPalette(card, spec, '#1d6c6e')
      if (spec.title) {
        const titleEl = el(card, 'span', 'mv-sp-title', spec.title)
        titleEl.style.color = accent
      }
      const track = el(card, 'div', 'mv-sp-track')
      const rail = el(track, 'div', 'mv-sp-rail')
      const fill = el(rail, 'div', 'mv-sp-fill')
      fill.style.background = accent
      const nodes = spec.steps.map((step, idx) => {
        const node = el(track, 'div', 'mv-sp-node')
        el(node, 'span', 'mv-sp-num', String(idx + 1))
        el(node, 'span', 'mv-sp-label', step.label)
        return node
      })
      entry.stepNodes = nodes
      entry.stepAccent = accent
      entry.cards.push(card)

      const spSettled = { opacity: 1, y: 0, scale: 1 }
      tl.fromTo(card, { opacity: 0.12, y: -14, scale: 0.95 }, { ...spSettled, duration: tIn, ease: 'power2.out', immediateRender: false }, tStart)
      const denom = Math.max(1, spec.steps.length - 1)
      if (spec.steps.some(s => s.frame !== undefined)) {
        tl.set(fill, { scaleX: 0 }, tStart)
        spec.steps.forEach((step, idx) => {
          const at = frameToSec(step.frame)
          const prevRatio = Math.max(0, idx - 1) / denom
          const ratio = idx / denom
          if (idx > 0) {
            tl.fromTo(fill, { scaleX: prevRatio }, { scaleX: ratio, duration: Math.min(0.28, tIn), ease: 'power2.inOut', immediateRender: false }, at)
          }
          tl.fromTo(nodes[idx], { scale: 1 }, { scale: 1.07, duration: 0.09, ease: 'power2.out', immediateRender: false }, at)
          tl.fromTo(nodes[idx], { scale: 1.07 }, { scale: 1, duration: 0.14, ease: 'power2.inOut', immediateRender: false }, at + 0.09)
        })
      } else {
        const ratio = (spec.activeIndex ?? 0) / denom
        tl.fromTo(fill, { scaleX: 0 }, { scaleX: ratio, duration: tIn, ease: 'power2.out', immediateRender: false }, tStart)
      }
      if (exitFrames > 0) tl.fromTo(card, spSettled, { opacity: 0.12, y: -10, scale: 1, duration: tOut, ease: 'power2.in', immediateRender: false }, tExitStart)
    } else if (spec.kind === 'opinion-bubble') {
      const wrap = el(slot, 'div', 'mv-ov-ob-wrap')
      if (spec.items.length === 1) wrap.classList.add('single-' + spec.items[0].side)
      const stagger = frameToSec(spec.staggerFrames ?? 8)
      spec.items.forEach((item, idx) => {
        const spk = bindings.speakers?.[item.speakerId] ?? {}
        const accent = spk.accent ?? (item.side === 'left' ? '#b84336' : '#1c6b6d')
        const card = el(wrap, 'div', `mv-ov-card mv-ov-ob side-${item.side}`)
        applyCardPalette(card, spec, accent)
        card.style.borderColor = accent
        const head = el(card, 'div', 'mv-ob-head')
        const chip = el(head, 'span', 'mv-ob-speaker', spk.displayName ?? spk.name ?? item.speakerId)
        chip.style.background = accent
        if (item.stance) {
          const stance = el(head, 'span', 'mv-ob-stance', item.stance)
          stance.style.color = accent
        }
        el(card, 'div', 'mv-ob-text', item.text)
        const tail = svgEl(card, 'svg', { class: 'mv-ob-tail', viewBox: '0 0 26 16', 'aria-hidden': 'true' })
        svgEl(tail, 'path', { d: 'M3 0 L13 14 L23 0 Z', fill: spec.background ?? '#fdf5e3', stroke: accent, 'stroke-width': 2.6, 'stroke-linejoin': 'round' })
        entry.cards.push(card)

        const offsetX = item.side === 'left' ? -24 : 24
        const at = tStart + idx * stagger
        const obSettled = { opacity: 1, x: 0, y: 0, scale: 1 }
        tl.fromTo(card, { opacity: 0.12, x: offsetX, y: 0, scale: 0.86 },
          { ...obSettled, duration: tIn, ease: 'back.out(1.4)', immediateRender: false }, at)
        if (exitFrames > 0) tl.fromTo(card, obSettled, { opacity: 0.12, x: 0, y: -10, scale: 0.94, duration: tOut, ease: 'power2.in', immediateRender: false }, tExitStart)
      })
    } else if (spec.kind === 'pointer-callout') {
      const svg = svgEl(container, 'svg', { class: 'mv-ov-pc-svg', viewBox: '0 0 1920 1080', preserveAspectRatio: 'none', 'aria-hidden': 'true' })
      svg.style.display = 'none'
      const accent = spec.accent ?? '#d15a34'
      const leaderBg = svgEl(svg, 'path', { fill: 'none', stroke: '#231a26', 'stroke-width': POINTER_STROKE_W, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', pathLength: 100 })
      const leader = svgEl(svg, 'path', { fill: 'none', stroke: accent, 'stroke-width': 3.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', pathLength: 100 })
      leaderBg.style.strokeDasharray = '100'
      leader.style.strokeDasharray = '100'
      const halo = svgEl(svg, 'circle', { r: POINTER_HALO_R, fill: accent })
      const ring = svgEl(svg, 'circle', { r: 8.5, fill: '#fff8ea', stroke: accent, 'stroke-width': 4 })

      const card = el(slot, 'div', 'mv-ov-card mv-ov-pc')
      applyCardPalette(card, spec, accent)
      card.style.borderColor = accent
      const row = el(card, 'div', 'mv-pc-row')
      el(row, 'span', 'mv-pc-dot').style.background = accent
      el(row, 'span', 'mv-pc-text', spec.text)
      if (spec.detail) el(card, 'div', 'mv-pc-detail', spec.detail)
      entry.cards.push(card)
      entry.pointer = { svg, leaderBg, leader, halo, ring, targetPoint: null, targetRect: null, leaderSegments: null }

      tl.fromTo(halo, { opacity: 0 }, { opacity: 0.28, duration: tIn * 0.45, ease: 'power2.out', immediateRender: false }, tStart)
      tl.fromTo(ring, { opacity: 0 }, { opacity: 1, duration: tIn * 0.45, ease: 'power2.out', immediateRender: false }, tStart)
      tl.fromTo([leaderBg, leader], { strokeDashoffset: 100 }, { strokeDashoffset: 0, duration: tIn * 0.75, ease: 'power2.out', immediateRender: false }, tStart + tIn * 0.15)
      const pcSettled = { opacity: 1, scale: 1, y: 0 }
      tl.fromTo(card, { opacity: 0.12, scale: 0.86, y: 10 }, { ...pcSettled, duration: tIn * 0.75, ease: 'back.out(1.4)', immediateRender: false }, tStart + tIn * 0.3)
      if (exitFrames > 0) {
        tl.fromTo(card, pcSettled, { opacity: 0.12, scale: 1, y: 0, duration: tOut, ease: 'power2.in', immediateRender: false }, tExitStart)
        tl.fromTo(svg, { opacity: 1 }, { opacity: 0.12, duration: tOut, ease: 'power2.in', immediateRender: false }, tExitStart)
      }
    }

    entries.set(spec.id, entry)
  }

  // Pre-initialize all tween CSS transform slots so cold, forward, and backward seeks match byte-for-byte.
  tl.totalTime(tl.totalDuration(), false)
  tl.totalTime(0, false)

  async function prepareAssets(state) {
    if (disposed) return new Map()
    const ready = new Map()
    for (const item of state.overlays ?? []) {
      const entry = entries.get(item.id)
      if (!entry?.evidenceImg) continue
      let url
      if (entry.clip) {
        const srcFrame = entry.spec.sourceFrame ?? evidenceFrame(entry.spec.keys, item.localFrame, entry.clip.frames, plan.fps)
        url = await clipFrameDataUrl(entry.clip, srcFrame, assistMedia.bitmaps, clipUrlCache)
      } else {
        url = assistMedia?.sources?.get(entry.spec.uri) ?? null
      }
      if (disposed || !url) continue
      const img = new Image()
      img.alt = ''
      img.src = url
      await img.decode()
      if (!disposed) ready.set(item.id, url)
    }
    return ready
  }

  function apply(state, anchors2d, readyUrls) {
    if (disposed) return
    const activeMap = new Map((state.overlays ?? []).map(item => [item.id, item]))
    container.hidden = activeMap.size === 0
    for (const [id, entry] of entries) {
      const activeState = activeMap.get(id)
      const visible = Boolean(activeState)
      entry.slot.hidden = !visible
      if (entry.pointer) {
        entry.pointer.svg.style.display = visible ? 'block' : 'none'
        if (!visible) entry.pointer.targetPoint = entry.pointer.targetRect = entry.pointer.leaderSegments = null
      }
      if (!visible) {
        if (entry.stepNodes) {
          for (const node of entry.stepNodes) {
            node.classList.remove('done', 'active')
            node.style.background = ''
          }
        }
        continue
      }

      if (entry.evidenceImg && readyUrls?.has(id)) {
        const url = readyUrls.get(id)
        if (entry.evidenceImg.src !== url) entry.evidenceImg.src = url
      }
      if (entry.stepNodes) {
        const idx = activeState.stepIndex ?? 0
        entry.stepNodes.forEach((node, i) => {
          node.classList.toggle('done', i < idx)
          node.classList.toggle('active', i === idx)
          node.style.background = i === idx ? entry.stepAccent : ''
        })
      }
      if (entry.pointer) {
        const target = entry.spec.targetAnchor ? anchors2d?.[entry.spec.targetAnchor] : entry.spec.targetPoint
        entry.pointer.targetPoint = target ?? null
        if (target) {
          const tx = target[0] * 19.2, ty = target[1] * 10.8
          const box = entry.slot.getBoundingClientRect()
          const bx = (box.left + box.width / 2) * 1920 / innerWidth
          const by = (box.top + box.height / 2) * 1080 / innerHeight
          const sx = (tx < bx ? box.left : box.right) * 1920 / innerWidth
          const sy = by
          const elbowX = sx + (tx < sx ? -44 : 44)
          const d = `M ${tx.toFixed(1)} ${ty.toFixed(1)} L ${elbowX.toFixed(1)} ${sy.toFixed(1)} L ${sx.toFixed(1)} ${sy.toFixed(1)}`
          entry.pointer.leaderBg.setAttribute('d', d)
          entry.pointer.leader.setAttribute('d', d)
          for (const circle of [entry.pointer.halo, entry.pointer.ring]) {
            circle.setAttribute('cx', tx.toFixed(1))
            circle.setAttribute('cy', ty.toFixed(1))
          }
          const rx = POINTER_HALO_R / 19.2, ry = POINTER_HALO_R / 10.8
          entry.pointer.targetRect = [target[0] - rx, target[1] - ry, rx * 2, ry * 2]
          entry.pointer.leaderSegments = [
            [tx / 19.2, ty / 10.8, elbowX / 19.2, sy / 10.8],
            [elbowX / 19.2, sy / 10.8, sx / 19.2, sy / 10.8]
          ]
        } else {
          entry.pointer.svg.style.display = 'none'
          entry.pointer.targetRect = null
          entry.pointer.leaderSegments = null
        }
      }
    }
  }

  function measure(state) {
    const activeItems = state.overlays ?? []
    if (!activeItems.length) return []
    // Detach and rebuild the overlay subtree's layout/paint layers after motion.seek so Blink
    // never reuses a cached compositor raster scale or layer promotion from a previous frame.
    container.style.display = 'none'
    void container.offsetWidth
    container.style.display = ''
    const measured = []
    for (const item of activeItems) {
      const entry = entries.get(item.id)
      if (!entry) continue
      const rects = []
      let overflow = false
      for (const card of entry.cards) {
        const r = card.getBoundingClientRect()
        rects.push([r.left / innerWidth * 100, r.top / innerHeight * 100, r.width / innerWidth * 100, r.height / innerHeight * 100])
        const target = card.classList.contains('mv-ov-ob') ? card.querySelector('.mv-ob-text') : card
        if (target && (target.scrollWidth > target.clientWidth + 2 || target.scrollHeight > target.clientHeight + 2)) overflow = true
      }
      measured.push({
        id: item.id, kind: item.kind,
        rect: rects[0],
        ...(rects.length > 1 && { rects }),
        overflow,
        ...(entry.pointer?.targetPoint && {
          targetPoint: entry.pointer.targetPoint,
          targetRect: entry.pointer.targetRect,
          leaderSegments: entry.pointer.leaderSegments,
          leaderHalfWidth: POINTER_HALF_WIDTH
        })
      })
    }
    return measured
  }

  function dispose() {
    disposed = true
    motion.remove('assist-overlays')
    clipUrlCache.clear()
    container.replaceChildren()
    container.hidden = true
  }

  return { prepareAssets, apply, measure, dispose }
}
