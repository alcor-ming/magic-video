/**
 * Template 3: data-chart
 * Beat-driven SVG + HTML data visualization (bar, horizontal-bar, line, donut) with animated growth and callouts.
 */

import { animateHeader, createDeterministicTimeline, el, eventSchedule, mountScaffold, svgEl } from './theme.mjs'

const CSS = `
.dc-layout{
  flex:1 1 auto;min-height:0;display:flex;gap:calc(20px * var(--mv-scale, 1));align-items:stretch;
}
.dc-panel{
  flex:1 1 auto;min-width:0;min-height:0;position:relative;display:flex;flex-direction:column;
  background:var(--t-surface);border:calc(2px * var(--mv-scale, 1)) solid var(--t-border);
  border-radius:calc(20px * var(--mv-scale, 1));box-shadow:var(--t-shadow);
  padding:calc(20px * var(--mv-scale, 1)) calc(24px * var(--mv-scale, 1));
}
.dc-bars{
  flex:1 1 auto;min-height:0;display:flex;flex-direction:column;
  padding:calc(14px * var(--mv-scale, 1)) calc(12px * var(--mv-scale, 1)) calc(6px * var(--mv-scale, 1));
}
.dc-plot{
  flex:1 1 auto;min-height:0;position:relative;display:grid;
  gap:calc(16px * var(--mv-scale, 1));padding:0 calc(8px * var(--mv-scale, 1));
}
.dc-gridline{
  position:absolute;left:0;right:0;border-top:calc(1.5px * var(--mv-scale, 1)) dashed var(--t-border);
  pointer-events:none;
}
.dc-baseline{
  position:absolute;left:0;right:0;border-top:calc(2.5px * var(--mv-scale, 1)) dashed var(--t-accent2);
  display:flex;justify-content:flex-end;pointer-events:none;z-index:3;
}
.dc-baseline-tag{
  transform:translateY(-115%);background:var(--t-accent2);color:#fff;
  padding:calc(2px * var(--mv-scale, 1)) calc(10px * var(--mv-scale, 1));border-radius:999px;
  font-size:calc(14px * var(--mv-scale, 1));font-weight:800;
}
.dc-col{
  min-width:0;height:100%;display:flex;flex-direction:column;align-items:center;
  justify-content:flex-end;gap:calc(8px * var(--mv-scale, 1));z-index:2;
}
.dc-val{font-size:calc(22px * var(--mv-scale, 1));font-weight:900;line-height:1.1}
.dc-bar{
  width:100%;max-width:calc(108px * var(--mv-scale, 1));
  border-radius:calc(12px * var(--mv-scale, 1)) calc(12px * var(--mv-scale, 1)) calc(4px * var(--mv-scale, 1)) calc(4px * var(--mv-scale, 1));
  transform-origin:bottom center;
}
.dc-axis{
  flex:0 0 auto;display:grid;gap:calc(16px * var(--mv-scale, 1));
  padding:calc(10px * var(--mv-scale, 1)) calc(8px * var(--mv-scale, 1)) 0;
  border-top:calc(1.5px * var(--mv-scale, 1)) solid var(--t-border);
}
.dc-axis-cell{display:flex;flex-direction:column;align-items:center;gap:calc(3px * var(--mv-scale, 1));min-width:0}
.dc-lbl{
  font-size:calc(19px * var(--mv-scale, 1));font-weight:800;color:var(--t-ink);
  text-align:center;line-height:1.2;
}
.dc-note{font-size:calc(15px * var(--mv-scale, 1));color:var(--t-ink-muted);text-align:center}
.dc-hlist{flex:1 1 auto;display:flex;flex-direction:column;justify-content:center;gap:calc(14px * var(--mv-scale, 1))}
.dc-hrow{display:grid;grid-template-columns:minmax(18%, 24%) 1fr auto;align-items:center;gap:calc(14px * var(--mv-scale, 1))}
.dc-htrack{
  height:calc(30px * var(--mv-scale, 1));background:var(--t-surface-alt);
  border-radius:999px;overflow:hidden;border:calc(1.5px * var(--mv-scale, 1)) solid var(--t-border);
}
.dc-hfill{height:100%;border-radius:999px;transform-origin:left center}
.dc-svg-wrap{flex:1 1 auto;min-height:0;display:flex;align-items:center;justify-content:center}
.dc-svg{width:100%;height:100%;max-height:100%;overflow:visible}
.dc-aside{
  flex:0 0 26%;display:flex;flex-direction:column;justify-content:center;gap:calc(14px * var(--mv-scale, 1));
  background:var(--t-accent-soft);border:calc(2px * var(--mv-scale, 1)) solid var(--t-accent);
  border-radius:calc(20px * var(--mv-scale, 1));padding:calc(22px * var(--mv-scale, 1));
  box-shadow:var(--t-shadow);
}
.dc-aside-val{font-size:calc(44px * var(--mv-scale, 1));font-weight:900;color:var(--t-accent);line-height:1.08}
.dc-aside-lbl{font-size:calc(22px * var(--mv-scale, 1));font-weight:800;color:var(--t-ink);line-height:1.3}
.dc-legend{display:flex;flex-direction:column;gap:calc(10px * var(--mv-scale, 1));margin-top:calc(8px * var(--mv-scale, 1))}
.dc-leg-item{display:flex;align-items:center;gap:calc(10px * var(--mv-scale, 1));font-size:calc(18px * var(--mv-scale, 1));font-weight:700}
.dc-leg-dot{width:calc(14px * var(--mv-scale, 1));height:calc(14px * var(--mv-scale, 1));border-radius:50%;flex:none}
`

function formatVal(value, unit = '') {
  const num = Number.isInteger(value) ? String(value) : String(Number(value.toFixed(1)))
  return unit ? `${num}${unit}` : num
}

export function mountDataChart({ container, spec, gsap, fps }) {
  const { body, theme, headerParts, css } = mountScaffold(container, spec, CSS)
  const { tl, sec, seek, dispose } = createDeterministicTimeline(gsap, fps)
  animateHeader(tl, headerParts, sec)

  const layout = el('div', { className: 'dc-layout' })
  const panel = el('div', { className: 'dc-panel', dataset: { protected: 'true' } })
  layout.append(panel)
  body.append(layout)

  const series = spec.series
  const unit = spec.unit ?? ''
  const maxVal = Math.max(1, ...series.map(s => Math.abs(s.value)), Math.abs(spec.baseline?.value ?? 0)) * 1.12
  const kind = spec.chartKind ?? 'bar'

  if (kind === 'horizontal-bar') {
    const list = el('div', { className: 'dc-hlist' })
    panel.append(list)
    series.forEach((item, idx) => {
      const color = item.color ?? (item.highlight ? theme.accent2 : theme.palette[idx % theme.palette.length])
      const pct = Math.max(4, Math.min(100, Math.abs(item.value) / maxVal * 100))
      const row = el('div', { className: 'dc-hrow', dataset: { nodeId: item.id, tweakable: 'true' } })
      row.append(el('span', { className: 'dc-lbl', style: { textAlign: 'right' }, dataset: { readIntent: 'required', role: 'series-label' } }, item.label))
      const track = el('div', { className: 'dc-htrack' })
      const fill = el('div', { className: 'dc-hfill', style: { width: `${pct}%`, background: color } })
      track.append(fill)
      const val = el('span', { className: 'dc-val', style: { color }, dataset: { readIntent: 'required', role: 'value' } }, formatVal(item.value, unit))
      row.append(track, val)
      list.append(row)
      const sched = eventSchedule(spec, item.id, 4 + idx * 5)
      tl.fromTo(fill, { scaleX: 0 }, { scaleX: 1, duration: sec(12), ease: 'power3.out' }, sec(sched.enter))
      tl.fromTo(val, { opacity: 0, x: -10 }, { opacity: 1, x: 0, duration: sec(8), ease: 'power2.out' }, sec(sched.enter + 4))
    })
  } else if (kind === 'line') {
    const wrap = el('div', { className: 'dc-svg-wrap' })
    const svg = svgEl('svg', { class: 'dc-svg', viewBox: '0 0 920 420' })
    for (let i = 0; i <= 4; i++) {
      const y = 40 + i * 76
      svg.append(svgEl('line', { x1: 48, y1: y, x2: 884, y2: y, stroke: theme.border, 'stroke-dasharray': '6 6', 'stroke-width': 1.5 }))
    }
    const pts = series.map((item, idx) => {
      const x = series.length === 1 ? 466 : 80 + idx * (760 / (series.length - 1))
      const y = 344 - (Math.max(0, item.value) / maxVal) * 290
      return { item, idx, x, y, color: item.color ?? theme.palette[idx % theme.palette.length] }
    })
    const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
    const areaD = `${d} L${pts.at(-1).x.toFixed(1)} 344 L${pts[0].x.toFixed(1)} 344 Z`
    const area = svgEl('path', { d: areaD, fill: theme.accentSoft })
    const line = svgEl('path', {
      d,
      fill: 'none',
      stroke: theme.accent,
      'stroke-width': 5,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'stroke-dasharray': 2200,
      'stroke-dashoffset': 2200,
    })
    svg.append(area, line)
    tl.fromTo(area, { opacity: 0 }, { opacity: 1, duration: sec(14), ease: 'power2.out' }, sec(5))
    tl.to(line, { attr: { 'stroke-dashoffset': 0 }, duration: sec(20), ease: 'power2.out' }, sec(3))
    for (const p of pts) {
      const g = svgEl('g', { 'data-node-id': p.item.id, 'data-tweakable': 'true' })
      const dot = svgEl('circle', { cx: p.x, cy: p.y, r: p.item.highlight ? 11 : 8, fill: p.color, stroke: theme.surface, 'stroke-width': 3 })
      const val = svgEl('text', {
        x: p.x, y: p.y - 18, 'text-anchor': 'middle', fill: p.color,
        'font-size': 22, 'font-weight': 900, 'data-read-intent': 'required', 'data-role': 'value',
      }, formatVal(p.item.value, unit))
      const lbl = svgEl('text', {
        x: p.x, y: 386, 'text-anchor': 'middle', fill: theme.ink,
        'font-size': 20, 'font-weight': 800, 'data-read-intent': 'required', 'data-role': 'series-label',
      }, p.item.label)
      g.append(dot, val, lbl)
      svg.append(g)
      const sched = eventSchedule(spec, p.item.id, 6 + p.idx * 5)
      tl.fromTo(g, { opacity: 0 }, { opacity: 1, duration: sec(8), ease: 'power2.out' }, sec(sched.enter))
    }
    wrap.append(svg)
    panel.append(wrap)
  } else if (kind === 'donut') {
    const wrap = el('div', { className: 'dc-svg-wrap', style: { gap: 'calc(28px * var(--mv-scale, 1))' } })
    const svg = svgEl('svg', { viewBox: '0 0 360 360', width: 320, height: 320 })
    const total = Math.max(1e-6, series.reduce((a, s) => a + Math.max(0, s.value), 0))
    const r = 120, c = 2 * Math.PI * r
    let acc = 0
    const legend = el('div', { className: 'dc-legend' })
    series.forEach((item, idx) => {
      const frac = Math.max(0, item.value) / total
      const color = item.color ?? theme.palette[idx % theme.palette.length]
      const seg = svgEl('circle', {
        cx: 180, cy: 180, r, fill: 'none', stroke: color, 'stroke-width': 44,
        'stroke-dasharray': `${(frac * c).toFixed(2)} ${c.toFixed(2)}`,
        'stroke-dashoffset': (-acc * c).toFixed(2),
        transform: 'rotate(-90 180 180)',
        'data-node-id': item.id, 'data-tweakable': 'true',
      })
      svg.append(seg)
      acc += frac
      const leg = el('div', { className: 'dc-leg-item', dataset: { nodeId: `${item.id}-legend`, tweakable: 'true' } })
      leg.append(
        el('span', { className: 'dc-leg-dot', style: { background: color } }),
        el('span', { dataset: { readIntent: 'required', role: 'series-label' } }, `${item.label} ${formatVal(item.value, unit)}`)
      )
      legend.append(leg)
      const sched = eventSchedule(spec, item.id, 4 + idx * 5)
      tl.fromTo(seg, { opacity: 0 }, { opacity: 1, duration: sec(9), ease: 'power2.out' }, sec(sched.enter))
      tl.fromTo(leg, { opacity: 0, x: 14 }, { opacity: 1, x: 0, duration: sec(8), ease: 'power2.out' }, sec(sched.enter))
    })
    wrap.append(svg, legend)
    panel.append(wrap)
  } else {
    // Default vertical bar chart — bars and baseline share the exact same plot coordinate scale.
    const colsTemplate = `repeat(${series.length}, minmax(0, 1fr))`
    const valueToPct = v => Math.max(4, Math.min(84, (Math.abs(v) / maxVal) * 82))
    const bars = el('div', { className: 'dc-bars' })
    const plot = el('div', { className: 'dc-plot', style: { gridTemplateColumns: colsTemplate } })
    const axis = el('div', { className: 'dc-axis', style: { gridTemplateColumns: colsTemplate } })
    for (const frac of [0.25, 0.5, 0.75]) {
      plot.append(el('div', { className: 'dc-gridline', style: { bottom: `${frac * 82}%` } }))
    }
    if (spec.baseline) {
      const basePct = valueToPct(spec.baseline.value)
      const bl = el('div', { className: 'dc-baseline', style: { bottom: `${basePct}%` } })
      bl.append(el('span', { className: 'dc-baseline-tag', dataset: { readIntent: 'required', role: 'baseline' } },
        `${spec.baseline.label} ${formatVal(spec.baseline.value, unit)}`))
      plot.append(bl)
    }
    bars.append(plot, axis)
    panel.append(bars)
    series.forEach((item, idx) => {
      const color = item.color ?? (item.highlight ? theme.accent2 : theme.palette[idx % theme.palette.length])
      const col = el('div', { className: 'dc-col', dataset: { nodeId: item.id, tweakable: 'true' } })
      const val = el('span', { className: 'dc-val', style: { color }, dataset: { readIntent: 'required', role: 'value', nodeId: `${item.id}-value` } },
        formatVal(item.value, unit))
      const bar = el('div', {
        className: 'dc-bar',
        style: {
          height: `${valueToPct(item.value)}%`,
          background: `linear-gradient(180deg, ${color} 0%, ${color}cc 100%)`,
          boxShadow: item.highlight ? `0 0 0 3px ${theme.surface}, 0 0 0 6px ${color}` : 'none',
        },
      })
      col.append(val, bar)
      plot.append(col)

      const cell = el('div', { className: 'dc-axis-cell' })
      cell.append(el('span', { className: 'dc-lbl', dataset: { readIntent: 'required', role: 'series-label', nodeId: `${item.id}-label` } }, item.label))
      if (item.note) cell.append(el('span', { className: 'dc-note', dataset: { readIntent: 'required', role: 'note' } }, item.note))
      axis.append(cell)

      const sched = eventSchedule(spec, item.id, 4 + idx * 5)
      tl.fromTo(bar, { scaleY: 0 }, { scaleY: 1, duration: sec(12), ease: 'power3.out' }, sec(sched.enter))
      tl.fromTo(val, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: sec(8), ease: 'power2.out' }, sec(sched.enter + 4))
      for (const ev of sched.focus) {
        if (['focus', 'highlight', 'pop'].includes(ev.action)) {
          tl.fromTo(col, { y: 0, scale: 1 }, { y: -8, scale: 1.04, duration: sec(Math.max(6, ev.duration ?? 8)), ease: 'power2.out' }, sec(ev.frame))
        }
      }
    })
  }

  if (spec.callout) {
    const aside = el('aside', {
      className: 'dc-aside',
      dataset: { nodeId: 'callout', tweakable: 'true', protected: 'true' },
    })
    if (spec.callout.value) {
      aside.append(el('div', { className: 'dc-aside-val', dataset: { readIntent: 'required', role: 'callout-value' } }, spec.callout.value))
    }
    aside.append(el('div', { className: 'dc-aside-lbl', dataset: { readIntent: 'required', role: 'callout-label' } }, spec.callout.label))
    layout.append(aside)
    const sched = eventSchedule(spec, 'callout', 12)
    tl.fromTo(aside, { opacity: 0, x: 24 }, { opacity: 1, x: 0, duration: sec(10), ease: 'power3.out' }, sec(sched.enter))
  }

  return { seek, dispose, css }
}
