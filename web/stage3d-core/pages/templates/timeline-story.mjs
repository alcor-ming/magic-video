/**
 * Template 5: timeline-story
 * Beat-driven chronological milestone narrative with animated SVG progress track and chapter cards.
 */

import { animateHeader, createDeterministicTimeline, el, eventSchedule, mountScaffold, svgEl } from './theme.mjs'

const CSS = `
.ts-wrap{
  flex:1 1 auto;min-height:0;display:flex;flex-direction:column;justify-content:center;
  gap:calc(20px * var(--mv-scale, 1));position:relative;
}
.ts-rail{position:relative;height:calc(52px * var(--mv-scale, 1));width:100%}
.ts-rail-svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.ts-cards{
  display:grid;gap:calc(16px * var(--mv-scale, 1));width:100%;align-items:stretch;
}
.ts-card{
  position:relative;display:flex;flex-direction:column;gap:calc(8px * var(--mv-scale, 1));
  background:var(--t-surface);border:calc(2px * var(--mv-scale, 1)) solid var(--t-border);
  border-radius:calc(18px * var(--mv-scale, 1));box-shadow:var(--t-shadow);
  padding:calc(18px * var(--mv-scale, 1));min-width:0;
}
.ts-card.stepped-even{margin-top:calc(24px * var(--mv-scale, 1))}
.ts-top{display:flex;align-items:center;justify-content:space-between;gap:calc(8px * var(--mv-scale, 1))}
.ts-time{
  display:inline-flex;align-items:center;padding:calc(4px * var(--mv-scale, 1)) calc(12px * var(--mv-scale, 1));
  border-radius:999px;font-size:calc(17px * var(--mv-scale, 1));font-weight:900;color:#fff;
}
.ts-tag{font-size:calc(14px * var(--mv-scale, 1));font-weight:800;color:var(--t-ink-muted)}
.ts-lbl{font-size:calc(24px * var(--mv-scale, 1));font-weight:900;color:var(--t-ink);line-height:1.22}
.ts-detail{font-size:calc(18px * var(--mv-scale, 1));font-weight:500;color:var(--t-ink-soft);line-height:1.36}
.ts-metric{
  margin-top:auto;padding-top:calc(8px * var(--mv-scale, 1));
  border-top:calc(1.5px * var(--mv-scale, 1)) dashed var(--t-border);
  font-size:calc(20px * var(--mv-scale, 1));font-weight:900;
}
`

export function mountTimelineStory({ container, spec, gsap, fps }) {
  const { body, theme, headerParts, css } = mountScaffold(container, spec, CSS)
  const { tl, sec, seek, dispose } = createDeterministicTimeline(gsap, fps)
  animateHeader(tl, headerParts, sec)

  const count = spec.milestones.length
  const stepped = spec.orientation === 'stepped'
  const wrap = el('div', { className: 'ts-wrap' })
  const rail = el('div', { className: 'ts-rail' })
  const railSvg = svgEl('svg', { class: 'ts-rail-svg', viewBox: '0 0 1000 52', preserveAspectRatio: 'none', 'aria-hidden': 'true' })
  const firstX = count === 1 ? 500 : 1000 / (2 * count)
  const lastX = count === 1 ? 500 : 1000 - firstX
  railSvg.append(svgEl('line', {
    x1: firstX, y1: 26, x2: lastX, y2: 26, stroke: theme.border, 'stroke-width': 6, 'stroke-linecap': 'round',
  }))
  const spanLen = Math.max(1, lastX - firstX)
  const progressLine = svgEl('line', {
    x1: firstX, y1: 26, x2: lastX, y2: 26,
    stroke: theme.accent, 'stroke-width': 6, 'stroke-linecap': 'round',
    'stroke-dasharray': spanLen, 'stroke-dashoffset': spanLen,
  })
  railSvg.append(progressLine)
  rail.append(railSvg)

  const cards = el('div', {
    className: 'ts-cards',
    style: { gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` },
  })
  wrap.append(rail, cards)
  body.append(wrap)

  const nodes = []
  spec.milestones.forEach((item, idx) => {
    const color = item.color ?? theme.palette[idx % theme.palette.length]
    const cx = count === 1 ? 500 : (idx + 0.5) * (1000 / count)
    const ring = svgEl('circle', { cx, cy: 26, r: 15, fill: theme.surface, stroke: color, 'stroke-width': 5 })
    const core = svgEl('circle', { cx, cy: 26, r: 6, fill: color })
    railSvg.append(ring, core)

    const card = el('article', {
      className: 'ts-card' + (stepped && idx % 2 === 1 ? ' stepped-even' : ''),
      dataset: { nodeId: item.id, tweakable: 'true', protected: 'true' },
    })
    const top = el('div', { className: 'ts-top' })
    top.append(el('span', {
      className: 'ts-time',
      style: { background: color },
      dataset: { readIntent: 'required', role: 'time', nodeId: `${item.id}-time` },
    }, item.time))
    if (item.tag) {
      top.append(el('span', { className: 'ts-tag', dataset: { readIntent: 'required', role: 'tag' } }, item.tag))
    }
    card.append(top)
    card.append(el('div', { className: 'ts-lbl', dataset: { readIntent: 'required', role: 'label', nodeId: `${item.id}-label` } }, item.label))
    if (item.detail) {
      card.append(el('div', { className: 'ts-detail', dataset: { readIntent: 'required', role: 'detail', nodeId: `${item.id}-detail` } }, item.detail))
    }
    if (item.metric) {
      card.append(el('div', { className: 'ts-metric', style: { color }, dataset: { readIntent: 'required', role: 'metric' } }, item.metric))
    }
    cards.append(card)
    nodes.push({ item, color, card, ring, core, idx })
  })

  const totalSweepEnd = Math.max(20, 8 + (count - 1) * 8)
  tl.fromTo(progressLine, { attr: { 'stroke-dashoffset': spanLen } }, { attr: { 'stroke-dashoffset': 0 }, duration: sec(totalSweepEnd), ease: 'power2.inOut' }, sec(3))

  for (const { item, color, card, ring, core, idx } of nodes) {
    const sched = eventSchedule(spec, item.id, 4 + idx * 8)
    tl.fromTo([ring, core], { opacity: 0 }, { opacity: 1, duration: sec(6), ease: 'power2.out' }, sec(sched.enter))
    tl.fromTo(card, { opacity: 0, y: 26, scale: 0.95 }, { opacity: 1, y: 0, scale: 1, duration: sec(10), ease: 'power3.out' }, sec(sched.enter))
    for (const ev of sched.focus) {
      if (['advance', 'focus', 'highlight', 'pop'].includes(ev.action)) {
        tl.fromTo(card, { y: 0, scale: 1, borderColor: theme.border }, { y: -10, scale: 1.04, borderColor: color, duration: sec(Math.max(6, ev.duration ?? 8)), ease: 'power2.out' }, sec(ev.frame))
      }
    }
  }

  return { seek, dispose, css }
}
