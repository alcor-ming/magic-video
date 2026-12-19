/**
 * Template 1: mechanism-flow
 * Beat-driven causal/architectural pipeline with animated SVG connector arrows and active step spotlight.
 */

import { animateHeader, createDeterministicTimeline, el, eventSchedule, iconSvg, mountScaffold, svgEl } from './theme.mjs'

const CSS = `
.mf-wrap{display:flex;flex:1 1 auto;align-items:center;justify-content:center;min-height:0;width:100%}
.mf-track{
  display:flex;width:100%;align-items:stretch;justify-content:center;
  gap:calc(12px * var(--mv-scale, 1));
}
.mf-track.vertical{flex-direction:column;max-width:92%;margin:0 auto}
.mf-card{
  position:relative;flex:1 1 0;min-width:0;display:flex;flex-direction:column;
  gap:calc(10px * var(--mv-scale, 1));
  padding:calc(20px * var(--mv-scale, 1)) calc(20px * var(--mv-scale, 1));
  background:var(--t-surface);border:calc(2px * var(--mv-scale, 1)) solid var(--t-border);
  border-radius:calc(18px * var(--mv-scale, 1));box-shadow:var(--t-shadow);
  overflow:hidden;
}
.mf-bar{position:absolute;top:0;left:0;right:0;height:calc(6px * var(--mv-scale, 1))}
.mf-head{display:flex;align-items:center;justify-content:space-between;gap:calc(10px * var(--mv-scale, 1))}
.mf-icon{
  width:calc(40px * var(--mv-scale, 1));height:calc(40px * var(--mv-scale, 1));
  border-radius:calc(12px * var(--mv-scale, 1));display:flex;align-items:center;justify-content:center;flex:none;
}
.mf-num{font-size:calc(18px * var(--mv-scale, 1));font-weight:900;color:var(--t-ink-muted);letter-spacing:.06em}
.mf-tag{
  display:inline-block;padding:calc(3px * var(--mv-scale, 1)) calc(10px * var(--mv-scale, 1));
  border-radius:999px;font-size:calc(15px * var(--mv-scale, 1));font-weight:800;width:max-content;
}
.mf-label{font-size:calc(26px * var(--mv-scale, 1));font-weight:900;line-height:1.2;color:var(--t-ink)}
.mf-detail{font-size:calc(19px * var(--mv-scale, 1));font-weight:500;line-height:1.38;color:var(--t-ink-soft)}
.mf-metric{
  margin-top:auto;padding-top:calc(10px * var(--mv-scale, 1));
  border-top:calc(1.5px * var(--mv-scale, 1)) dashed var(--t-border);
  font-size:calc(22px * var(--mv-scale, 1));font-weight:900;
}
.mf-conn{
  flex:0 0 auto;display:flex;flex-direction:column;align-items:center;justify-content:center;
  gap:calc(4px * var(--mv-scale, 1));min-width:calc(44px * var(--mv-scale, 1));
}
.mf-conn-label{
  font-size:calc(14px * var(--mv-scale, 1));font-weight:800;color:var(--t-ink-muted);white-space:nowrap;
}
`

export function mountMechanismFlow({ container, spec, gsap, fps }) {
  const { body, theme, headerParts, css } = mountScaffold(container, spec, CSS)
  const { tl, sec, seek, dispose } = createDeterministicTimeline(gsap, fps)
  animateHeader(tl, headerParts, sec)

  const vertical = spec.direction === 'vertical'
  const wrap = el('div', { className: 'mf-wrap' })
  const track = el('div', { className: 'mf-track' + (vertical ? ' vertical' : '') })
  wrap.append(track)
  body.append(wrap)

  const linkLabelMap = new Map()
  for (const link of spec.links ?? []) {
    if (link.label) linkLabelMap.set(`${link.from}->${link.to}`, link.label)
  }

  const cards = []
  const connectors = []

  spec.steps.forEach((step, idx) => {
    const color = step.color ?? theme.palette[idx % theme.palette.length]
    const card = el('article', {
      className: 'mf-card',
      dataset: { nodeId: step.id, tweakable: 'true', protected: 'true' },
    })
    card.append(el('div', { className: 'mf-bar', style: { background: color } }))
    const head = el('div', { className: 'mf-head' })
    const iconBox = el('div', { className: 'mf-icon', style: { background: color + '20' } })
    iconBox.innerHTML = iconSvg(step.icon ?? ['input', 'process', 'filter', 'model', 'output'][idx % 5], color, 22)
    head.append(iconBox, el('span', { className: 'mf-num' }, String(idx + 1).padStart(2, '0')))
    card.append(head)
    if (step.tag) {
      card.append(el('span', {
        className: 'mf-tag',
        style: { background: color + '1c', color },
        dataset: { readIntent: 'required', role: 'tag', nodeId: `${step.id}-tag`, tweakable: 'true' },
      }, step.tag))
    }
    card.append(el('div', {
      className: 'mf-label',
      dataset: { readIntent: 'required', role: 'label', nodeId: `${step.id}-label`, tweakable: 'true' },
    }, step.label))
    if (step.detail) {
      card.append(el('div', {
        className: 'mf-detail',
        dataset: { readIntent: 'required', role: 'detail', nodeId: `${step.id}-detail`, tweakable: 'true' },
      }, step.detail))
    }
    if (step.metric) {
      card.append(el('div', {
        className: 'mf-metric',
        style: { color },
        dataset: { readIntent: 'required', role: 'metric', nodeId: `${step.id}-metric`, tweakable: 'true' },
      }, step.metric))
    }
    track.append(card)
    cards.push({ card, step, color, idx })

    if (idx < spec.steps.length - 1) {
      const nextStep = spec.steps[idx + 1]
      const conn = el('div', { className: 'mf-conn' })
      const arrow = svgEl('svg', {
        viewBox: vertical ? '0 0 32 42' : '0 0 48 32',
        width: vertical ? 32 : 48,
        height: vertical ? 42 : 32,
        'aria-hidden': 'true',
      })
      const line = svgEl('path', {
        d: vertical ? 'M16 4 L16 34' : 'M4 16 L38 16',
        stroke: color,
        'stroke-width': 3.5,
        'stroke-linecap': 'round',
        'stroke-dasharray': 44,
        'stroke-dashoffset': 44,
        fill: 'none',
      })
      const tip = svgEl('path', {
        d: vertical ? 'M9 27 L16 36 L23 27' : 'M31 9 L41 16 L31 23',
        stroke: color,
        'stroke-width': 3.5,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        fill: 'none',
      })
      arrow.append(line, tip)
      conn.append(arrow)
      const label = linkLabelMap.get(`${step.id}->${nextStep.id}`)
      if (label) {
        conn.append(el('span', { className: 'mf-conn-label', dataset: { readIntent: 'required', role: 'link' } }, label))
      }
      track.append(conn)
      connectors.push({ conn, line, tip, idx })
    }
  })

  for (const { card, step, color, idx } of cards) {
    const sched = eventSchedule(spec, step.id, 4 + idx * 7)
    tl.fromTo(
      card,
      { opacity: 0, y: vertical ? 24 : 30, scale: 0.94 },
      { opacity: 1, y: 0, scale: 1, duration: sec(11), ease: 'power3.out' },
      sec(sched.enter)
    )
    for (const ev of sched.focus) {
      if (['focus', 'highlight', 'advance', 'morph', 'pop'].includes(ev.action)) {
        const dur = sec(Math.max(8, ev.duration ?? 10))
        tl.fromTo(card, { y: 0, scale: 1, borderColor: theme.border }, { y: -8, scale: 1.03, borderColor: color, duration: dur * 0.55, ease: 'power2.out' }, sec(ev.frame))
      }
    }
  }

  for (const { line, tip, idx } of connectors) {
    const start = 8 + idx * 7
    tl.fromTo(line, { attr: { 'stroke-dashoffset': 44 } }, { attr: { 'stroke-dashoffset': 0 }, duration: sec(9), ease: 'power2.out' }, sec(start))
    tl.fromTo(tip, { opacity: 0 }, { opacity: 1, duration: sec(5), ease: 'power2.out' }, sec(start + 5))
  }

  return { seek, dispose, css }
}
