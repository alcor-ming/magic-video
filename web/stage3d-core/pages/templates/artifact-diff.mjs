/**
 * Template 6: artifact-diff
 * Before/After structured diff viewer with animated line reveals, color-coded deltas, and summary pill.
 */

import { animateHeader, createDeterministicTimeline, el, eventSchedule, iconSvg, mountScaffold } from './theme.mjs'

const CSS = `
.ad-wrap{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;gap:calc(16px * var(--mv-scale, 1))}
.ad-cols{flex:1 1 auto;min-height:0;display:grid;grid-template-columns:1fr 1fr;gap:calc(20px * var(--mv-scale, 1))}
.ad-panel{
  display:flex;flex-direction:column;min-height:0;min-width:0;
  background:var(--t-surface);border:calc(2px * var(--mv-scale, 1)) solid var(--t-border);
  border-radius:calc(18px * var(--mv-scale, 1));box-shadow:var(--t-shadow);overflow:hidden;
}
.ad-phead{
  display:flex;align-items:center;justify-content:space-between;gap:calc(10px * var(--mv-scale, 1));
  padding:calc(14px * var(--mv-scale, 1)) calc(18px * var(--mv-scale, 1));
  background:var(--t-surface-alt);border-bottom:calc(1.5px * var(--mv-scale, 1)) solid var(--t-border);
}
.ad-plbl{font-size:calc(22px * var(--mv-scale, 1));font-weight:900;color:var(--t-ink)}
.ad-ptag{
  padding:calc(3px * var(--mv-scale, 1)) calc(12px * var(--mv-scale, 1));border-radius:999px;
  font-size:calc(15px * var(--mv-scale, 1));font-weight:800;
}
.ad-lines{
  flex:1 1 auto;display:flex;flex-direction:column;gap:calc(8px * var(--mv-scale, 1));
  padding:calc(14px * var(--mv-scale, 1)) calc(16px * var(--mv-scale, 1));min-height:0;overflow:hidden;
}
.ad-line{
  display:flex;align-items:center;gap:calc(12px * var(--mv-scale, 1));
  padding:calc(10px * var(--mv-scale, 1)) calc(14px * var(--mv-scale, 1));
  border-radius:calc(12px * var(--mv-scale, 1));border-left:calc(5px * var(--mv-scale, 1)) solid transparent;
  font-size:calc(20px * var(--mv-scale, 1));font-weight:700;line-height:1.28;color:var(--t-ink);
}
.ad-line.context{background:var(--t-surface-alt);border-left-color:var(--t-border)}
.ad-line.removed{background:var(--t-bad-soft);border-left-color:var(--t-bad)}
.ad-line.added{background:var(--t-good-soft);border-left-color:var(--t-good)}
.ad-line.changed{background:var(--t-warn-soft);border-left-color:var(--t-warn)}
.ad-glyph{display:inline-flex;align-items:center;justify-content:center;width:calc(22px * var(--mv-scale, 1));flex:none}
.ad-summary{
  flex:0 0 auto;display:flex;align-items:center;justify-content:center;gap:calc(10px * var(--mv-scale, 1));
  padding:calc(12px * var(--mv-scale, 1)) calc(22px * var(--mv-scale, 1));
  background:var(--t-accent-soft);border:calc(2px * var(--mv-scale, 1)) solid var(--t-accent);
  border-radius:calc(14px * var(--mv-scale, 1));font-size:calc(21px * var(--mv-scale, 1));
  font-weight:800;color:var(--t-ink);
}
`

export function mountArtifactDiff({ container, spec, gsap, fps }) {
  const { body, theme, headerParts, css } = mountScaffold(container, spec, CSS)
  const { tl, sec, seek, dispose } = createDeterministicTimeline(gsap, fps)
  animateHeader(tl, headerParts, sec)

  const wrap = el('div', { className: 'ad-wrap' })
  const cols = el('div', { className: 'ad-cols' })
  wrap.append(cols)
  body.append(wrap)

  const kindVisual = {
    context: { icon: null, color: theme.inkMuted },
    removed: { icon: 'minus', color: theme.bad },
    added: { icon: 'plus', color: theme.good },
    changed: { icon: 'delta', color: theme.warn },
  }

  const allLines = []
  for (const [sideIdx, side] of ['before', 'after'].entries()) {
    const panelSpec = spec[side]
    const sideColor = side === 'before' ? theme.bad : theme.good
    const panel = el('section', {
      className: 'ad-panel',
      dataset: { nodeId: side, tweakable: 'true', protected: 'true' },
    })
    const head = el('div', { className: 'ad-phead' })
    head.append(el('span', { className: 'ad-plbl', dataset: { readIntent: 'required', role: 'panel-label' } }, panelSpec.label))
    if (panelSpec.tag) {
      head.append(el('span', {
        className: 'ad-ptag',
        style: { background: sideColor + '22', color: sideColor },
        dataset: { readIntent: 'required', role: 'tag' },
      }, panelSpec.tag))
    }
    const linesWrap = el('div', { className: 'ad-lines' })
    panel.append(head, linesWrap)
    cols.append(panel)

    const panelSched = eventSchedule(spec, side, 3 + sideIdx * 6)
    tl.fromTo(panel, { opacity: 0, x: side === 'before' ? -24 : 24 }, { opacity: 1, x: 0, duration: sec(10), ease: 'power3.out' }, sec(panelSched.enter))

    panelSpec.lines.forEach((line, idx) => {
      const kind = line.kind ?? (side === 'before' ? 'context' : 'added')
      const nodeId = line.id ?? `${side}-${idx}`
      const vis = kindVisual[kind] ?? kindVisual.context
      const row = el('div', {
        className: `ad-line ${kind}`,
        dataset: { nodeId, tweakable: 'true' },
      })
      const glyph = el('span', { className: 'ad-glyph' })
      if (vis.icon) glyph.innerHTML = iconSvg(vis.icon, vis.color, 18)
      row.append(glyph, el('span', { dataset: { readIntent: 'required', role: 'diff-line' } }, line.text))
      linesWrap.append(row)
      allLines.push({ row, nodeId, sideIdx, idx, kind })
    })
  }

  for (const { row, nodeId, sideIdx, idx } of allLines) {
    const sched = eventSchedule(spec, nodeId, 6 + sideIdx * 5 + idx * 3)
    tl.fromTo(row, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: sec(7), ease: 'power2.out' }, sec(sched.enter))
    for (const ev of sched.focus) {
      if (['diff', 'focus', 'highlight', 'pop'].includes(ev.action)) {
        tl.fromTo(row, { scale: 1, x: 0 }, { scale: 1.012, x: 3, duration: sec(Math.max(6, ev.duration ?? 8)), ease: 'power2.out' }, sec(ev.frame))
      }
    }
  }

  if (spec.summary) {
    const summary = el('div', {
      className: 'ad-summary',
      dataset: { nodeId: 'summary', tweakable: 'true', protected: 'true' },
    })
    const icon = el('span', { style: { display: 'inline-flex', flex: 'none' } })
    icon.innerHTML = iconSvg('spark', theme.accent, 22)
    summary.append(icon, el('span', { dataset: { readIntent: 'required', role: 'summary' } }, spec.summary))
    wrap.append(summary)
    const sched = eventSchedule(spec, 'summary', 16)
    tl.fromTo(summary, { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: sec(9), ease: 'power3.out' }, sec(sched.enter))
  }

  return { seek, dispose, css }
}
