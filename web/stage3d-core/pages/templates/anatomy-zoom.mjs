/**
 * Template 4: anatomy-zoom
 * Layered component breakdown with central focal diagram/image, zoom reticle,
 * animated SVG leader lines, and beat-driven callout focus cycling.
 */

import { animateHeader, createDeterministicTimeline, el, eventSchedule, mountScaffold, svgEl } from './theme.mjs'

const CSS = `
.az-grid{
  flex:1 1 auto;min-height:0;display:grid;grid-template-columns:1fr minmax(36%, 1.35fr) 1fr;
  gap:calc(18px * var(--mv-scale, 1));align-items:center;position:relative;
}
.az-col{display:flex;flex-direction:column;gap:calc(14px * var(--mv-scale, 1));min-width:0;z-index:4}
.az-subject{
  position:relative;width:100%;height:100%;min-height:calc(300px * var(--mv-scale, 1));
  background:var(--t-surface);border:calc(2.5px * var(--mv-scale, 1)) solid var(--t-border-strong);
  border-radius:calc(22px * var(--mv-scale, 1));box-shadow:var(--t-shadow);
  padding:calc(16px * var(--mv-scale, 1));display:flex;flex-direction:column;gap:calc(10px * var(--mv-scale, 1));
  overflow:hidden;z-index:2;
}
.az-subj-head{display:flex;align-items:baseline;justify-content:space-between;gap:calc(8px * var(--mv-scale, 1))}
.az-subj-title{font-size:calc(22px * var(--mv-scale, 1));font-weight:900;color:var(--t-ink)}
.az-subj-sub{font-size:calc(16px * var(--mv-scale, 1));font-weight:600;color:var(--t-ink-muted)}
.az-viewport{
  position:relative;flex:1 1 auto;min-height:0;border-radius:calc(14px * var(--mv-scale, 1));
  background:var(--t-surface-alt);border:calc(1.5px * var(--mv-scale, 1)) solid var(--t-border);
  overflow:hidden;
}
.az-inner{position:absolute;inset:0;transform-origin:center center}
.az-img{width:100%;height:100%;object-fit:contain;display:block}
.az-part{
  position:absolute;border-radius:calc(10px * var(--mv-scale, 1));
  border:calc(2px * var(--mv-scale, 1)) solid;display:flex;align-items:flex-start;justify-content:center;
  padding:calc(8px * var(--mv-scale, 1)) calc(6px * var(--mv-scale, 1));text-align:center;
  font-size:calc(16px * var(--mv-scale, 1));font-weight:800;
}
.az-pin{
  position:absolute;width:calc(16px * var(--mv-scale, 1));height:calc(16px * var(--mv-scale, 1));
  border-radius:50%;transform:translate(-50%,-50%);
  border:calc(3px * var(--mv-scale, 1)) solid var(--t-surface);
  box-shadow:0 0 0 calc(2px * var(--mv-scale, 1)) currentColor;
}
.az-reticle{
  position:absolute;width:calc(68px * var(--mv-scale, 1));height:calc(68px * var(--mv-scale, 1));
  border-radius:50%;transform:translate(-50%,-50%);
  border:calc(3px * var(--mv-scale, 1)) dashed var(--t-accent2);
  background:rgba(255,255,255,0.08);pointer-events:none;
}
.az-card{
  position:relative;background:var(--t-surface);border:calc(2px * var(--mv-scale, 1)) solid var(--t-border);
  border-radius:calc(16px * var(--mv-scale, 1));padding:calc(14px * var(--mv-scale, 1)) calc(16px * var(--mv-scale, 1));
  box-shadow:var(--t-shadow);display:flex;flex-direction:column;gap:calc(5px * var(--mv-scale, 1));
}
.az-card-bar{position:absolute;top:0;bottom:0;width:calc(6px * var(--mv-scale, 1))}
.az-card.left .az-card-bar{right:0;border-radius:0 calc(14px * var(--mv-scale, 1)) calc(14px * var(--mv-scale, 1)) 0}
.az-card.right .az-card-bar{left:0;border-radius:calc(14px * var(--mv-scale, 1)) 0 0 calc(14px * var(--mv-scale, 1))}
.az-card-lbl{font-size:calc(22px * var(--mv-scale, 1));font-weight:900;color:var(--t-ink);line-height:1.2}
.az-card-detail{font-size:calc(17px * var(--mv-scale, 1));font-weight:500;color:var(--t-ink-soft);line-height:1.34}
.az-leaders{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:3}
`

function imageDataUrl(uri, assets) {
  const item = assets?.[uri]
  if (!item?.base64) return null
  const k = String(item.kind ?? '').toLowerCase()
  const mime = k === 'svg' || k === 'image/svg+xml' ? 'image/svg+xml'
    : k === 'jpg' || k === 'jpeg' || k === 'image/jpeg' ? 'image/jpeg' : 'image/png'
  return `data:${mime};base64,${item.base64}`
}

export function mountAnatomyZoom({ container, spec, gsap, assets, fps }) {
  const { body, theme, headerParts, css } = mountScaffold(container, spec, CSS)
  const { tl, sec, seek, dispose } = createDeterministicTimeline(gsap, fps)
  animateHeader(tl, headerParts, sec)

  const grid = el('div', { className: 'az-grid' })
  const leftCol = el('div', { className: 'az-col' })
  const rightCol = el('div', { className: 'az-col' })
  const leaders = svgEl('svg', { class: 'az-leaders', viewBox: '0 0 1000 500', preserveAspectRatio: 'none', 'aria-hidden': 'true' })

  const subject = el('div', {
    className: 'az-subject',
    dataset: { nodeId: 'subject', tweakable: 'true', protected: 'true' },
  })
  const subjHead = el('div', { className: 'az-subj-head' })
  subjHead.append(el('span', { className: 'az-subj-title', dataset: { readIntent: 'required', role: 'subject' } }, spec.subject.title))
  if (spec.subject.subtitle) {
    subjHead.append(el('span', { className: 'az-subj-sub', dataset: { readIntent: 'required', role: 'subject-subtitle' } }, spec.subject.subtitle))
  }
  const viewport = el('div', { className: 'az-viewport' })
  const inner = el('div', { className: 'az-inner' })
  viewport.append(inner)
  subject.append(subjHead, viewport)

  if (spec.subject.uri) {
    const src = imageDataUrl(spec.subject.uri, assets)
    if (src) inner.append(el('img', { className: 'az-img', src, alt: '' }))
  }
  const partMap = new Map()
  ;(spec.subject.parts ?? []).forEach((part, idx) => {
    const color = part.color ?? theme.palette[idx % theme.palette.length]
    const [x, y, w, h] = part.box
    const box = el('div', {
      className: 'az-part',
      style: {
        left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%`,
        borderColor: color, background: color + '22', color: theme.ink,
      },
      dataset: { nodeId: part.id, tweakable: 'true', readIntent: 'required', role: 'part' },
    }, part.label)
    inner.append(box)
    partMap.set(part.id, box)
  })

  const firstAnchor = spec.callouts[0].anchor
  const reticle = el('div', {
    className: 'az-reticle',
    style: { left: `${firstAnchor[0] * 100}%`, top: `${firstAnchor[1] * 100}%` },
  })
  inner.append(reticle)

  const leftList = []
  const rightList = []
  spec.callouts.forEach((callout, idx) => {
    const side = callout.side ?? (callout.anchor[0] < 0.5 ? 'left' : 'right')
    const color = callout.color ?? theme.palette[idx % theme.palette.length]
    const pin = el('div', {
      className: 'az-pin',
      style: { left: `${callout.anchor[0] * 100}%`, top: `${callout.anchor[1] * 100}%`, background: color, color },
    })
    inner.append(pin)

    const card = el('article', {
      className: `az-card ${side}`,
      dataset: { nodeId: callout.id, tweakable: 'true', protected: 'true' },
    })
    card.append(el('div', { className: 'az-card-bar', style: { background: color } }))
    card.append(el('div', { className: 'az-card-lbl', dataset: { readIntent: 'required', role: 'callout-label', nodeId: `${callout.id}-label` } }, callout.label))
    if (callout.detail) {
      card.append(el('div', { className: 'az-card-detail', dataset: { readIntent: 'required', role: 'callout-detail', nodeId: `${callout.id}-detail` } }, callout.detail))
    }
    const entry = { callout, side, color, card, pin, idx }
    if (side === 'left') { leftCol.append(card); leftList.push(entry) }
    else { rightCol.append(card); rightList.push(entry) }
  })

  // Draw deterministic SVG leader paths from callout card edge directly into each subject anchor pin.
  const drawLeader = (entry, list) => {
    const pos = list.indexOf(entry)
    const spread = Math.min(87, 260 / Math.max(1, list.length))
    const cy = 250 + (pos - (list.length - 1) / 2) * spread
    const sx = entry.side === 'left' ? 289.5 : 710.5
    const ax = 319.5 + entry.callout.anchor[0] * 361
    const ay = 50.4 + entry.callout.anchor[1] * 434
    const mx = (sx + ax) / 2
    const path = svgEl('path', {
      d: `M${sx} ${cy.toFixed(1)} C${mx.toFixed(1)} ${cy.toFixed(1)} ${mx.toFixed(1)} ${ay.toFixed(1)} ${ax.toFixed(1)} ${ay.toFixed(1)}`,
      fill: 'none',
      stroke: entry.color,
      'stroke-width': 2.6,
      'stroke-linecap': 'round',
      'stroke-dasharray': 700,
      'stroke-dashoffset': 700,
      opacity: 0.9,
    })
    leaders.append(path)
    entry.leader = path
  }
  leftList.forEach(e => drawLeader(e, leftList))
  rightList.forEach(e => drawLeader(e, rightList))

  grid.append(leaders, leftCol, subject, rightCol)
  body.append(grid)

  tl.fromTo(subject, { opacity: 0, scale: 0.94 }, { opacity: 1, scale: 1, duration: sec(10), ease: 'power3.out' }, sec(2))
  tl.fromTo(reticle, { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: sec(10), ease: 'power2.out' }, sec(5))

  let prevAx = firstAnchor[0], prevAy = firstAnchor[1], prevReticleColor = theme.accent2
  for (const entry of [...leftList, ...rightList]) {
    const { callout, card, pin, leader, color, side, idx } = entry
    const sched = eventSchedule(spec, callout.id, 6 + idx * 7)
    tl.fromTo(card, { opacity: 0, x: side === 'left' ? -24 : 24 }, { opacity: 1, x: 0, duration: sec(10), ease: 'power3.out' }, sec(sched.enter))
    tl.fromTo(pin, { opacity: 0, scale: 0 }, { opacity: 1, scale: 1, duration: sec(7), ease: 'back.out(1.6)' }, sec(sched.enter))
    tl.fromTo(leader, { attr: { 'stroke-dashoffset': 700 } }, { attr: { 'stroke-dashoffset': 0 }, duration: sec(10), ease: 'power2.out' }, sec(sched.enter + 2))
    for (const ev of sched.focus) {
      if (['zoom', 'focus', 'highlight', 'point'].includes(ev.action)) {
        const dur = sec(Math.max(8, ev.duration ?? 10))
        const [ax, ay] = callout.anchor
        tl.fromTo(reticle,
          { left: `${prevAx * 100}%`, top: `${prevAy * 100}%`, scale: 1, borderColor: prevReticleColor },
          { left: `${ax * 100}%`, top: `${ay * 100}%`, scale: 1.18, borderColor: color, duration: dur, ease: 'power2.inOut' },
          sec(ev.frame))
        tl.fromTo(inner,
          { scale: 1, xPercent: 0, yPercent: 0 },
          { scale: 1.12, xPercent: (0.5 - ax) * 14, yPercent: (0.5 - ay) * 14, duration: dur, ease: 'power2.inOut' },
          sec(ev.frame))
        tl.fromTo(card,
          { scale: 1, borderColor: theme.border },
          { scale: 1.04, borderColor: color, duration: dur * 0.6, ease: 'power2.out' },
          sec(ev.frame))
        prevAx = ax; prevAy = ay; prevReticleColor = color
      }
    }
  }

  const entries = [...leftList, ...rightList]
  function syncLeaders() {
    const g = grid.getBoundingClientRect()
    if (g.width <= 0 || g.height <= 0) return
    const toX = px => (px - g.left) / g.width * 1000
    const toY = py => (py - g.top) / g.height * 500
    for (const entry of entries) {
      const c = entry.card.getBoundingClientRect()
      const p = entry.pin.getBoundingClientRect()
      if (c.width <= 0 || p.width <= 0) continue
      const sx = toX(entry.side === 'left' ? c.right : c.left)
      const cy = toY(c.top + c.height / 2)
      const ax = toX(p.left + p.width / 2)
      const ay = toY(p.top + p.height / 2)
      const mx = (sx + ax) / 2
      entry.leader.setAttribute('d', `M${sx.toFixed(1)} ${cy.toFixed(1)} C${mx.toFixed(1)} ${cy.toFixed(1)} ${mx.toFixed(1)} ${ay.toFixed(1)} ${ax.toFixed(1)} ${ay.toFixed(1)}`)
    }
  }

  return {
    seek(localFrame, ctx) {
      seek(localFrame, ctx)
      syncLeaders()
    },
    dispose,
    css,
  }
}
