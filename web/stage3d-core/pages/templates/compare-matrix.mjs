/**
 * Template 2: compare-matrix
 * Beat-driven structured decision/comparison grid with status indicators and winner emphasis.
 */

import { animateHeader, createDeterministicTimeline, el, eventSchedule, iconSvg, mountScaffold } from './theme.mjs'

const CSS = `
.cm-shell{
  flex:1 1 auto;min-height:0;display:flex;flex-direction:column;
  background:var(--t-surface);border:calc(2px * var(--mv-scale, 1)) solid var(--t-border);
  border-radius:calc(20px * var(--mv-scale, 1));box-shadow:var(--t-shadow);overflow:hidden;
}
.cm-grid{display:grid;width:100%;height:100%;align-content:stretch}
.cm-row{display:contents}
.cm-th,.cm-td,.cm-dim{
  padding:calc(14px * var(--mv-scale, 1)) calc(18px * var(--mv-scale, 1));
  border-bottom:calc(1.5px * var(--mv-scale, 1)) solid var(--t-border);
  border-right:calc(1.5px * var(--mv-scale, 1)) solid var(--t-border);
  display:flex;flex-direction:column;justify-content:center;gap:calc(4px * var(--mv-scale, 1));
  min-width:0;
}
.cm-th{
  background:var(--t-surface-alt);font-size:calc(24px * var(--mv-scale, 1));font-weight:900;
  align-items:center;text-align:center;position:relative;
}
.cm-th.winner{background:var(--t-accent-soft)}
.cm-th-bar{position:absolute;top:0;left:0;right:0;height:calc(6px * var(--mv-scale, 1))}
.cm-col-tag{
  display:inline-flex;align-items:center;gap:calc(5px * var(--mv-scale, 1));
  padding:calc(2px * var(--mv-scale, 1)) calc(10px * var(--mv-scale, 1));
  border-radius:999px;font-size:calc(14px * var(--mv-scale, 1));font-weight:800;
}
.cm-dim{
  background:var(--t-surface-alt);font-size:calc(21px * var(--mv-scale, 1));font-weight:800;
  color:var(--t-ink);
}
.cm-dim-note{font-size:calc(15px * var(--mv-scale, 1));font-weight:500;color:var(--t-ink-muted)}
.cm-td{
  font-size:calc(20px * var(--mv-scale, 1));font-weight:700;align-items:center;text-align:center;
  color:var(--t-ink);
}
.cm-td.winner{background:var(--t-accent-soft)}
.cm-pill{
  display:inline-flex;align-items:center;justify-content:center;gap:calc(7px * var(--mv-scale, 1));
  padding:calc(6px * var(--mv-scale, 1)) calc(14px * var(--mv-scale, 1));
  border-radius:calc(12px * var(--mv-scale, 1));max-width:100%;
}
`

export function mountCompareMatrix({ container, spec, gsap, fps }) {
  const { body, theme, headerParts, css } = mountScaffold(container, spec, CSS)
  const { tl, sec, seek, dispose } = createDeterministicTimeline(gsap, fps)
  animateHeader(tl, headerParts, sec)

  const shell = el('div', { className: 'cm-shell', dataset: { protected: 'true' } })
  const cols = spec.columns
  const grid = el('div', {
    className: 'cm-grid',
    style: {
      gridTemplateColumns: `minmax(20%, 1.15fr) repeat(${cols.length}, minmax(0, 1fr))`,
      gridTemplateRows: `auto repeat(${spec.rows.length}, minmax(0, 1fr))`,
    },
  })
  shell.append(grid)
  body.append(shell)

  // Corner header
  const corner = el('div', { className: 'cm-th', style: { alignItems: 'flex-start', textAlign: 'left' } })
  corner.append(el('span', { style: { fontSize: 'calc(17px * var(--mv-scale, 1))', color: theme.inkMuted } }, ''))
  grid.append(corner)

  const colHeaderNodes = new Map()
  cols.forEach((col, cIdx) => {
    const isWinner = spec.winner === col.id || col.highlight
    const accent = col.accent ?? (isWinner ? theme.accent : theme.palette[(cIdx + 1) % theme.palette.length])
    const th = el('div', {
      className: 'cm-th' + (isWinner ? ' winner' : ''),
      dataset: { nodeId: col.id, tweakable: 'true' },
    })
    th.append(el('div', { className: 'cm-th-bar', style: { background: accent } }))
    th.append(el('span', { dataset: { readIntent: 'required', role: 'column', nodeId: `${col.id}-label` } }, col.label))
    if (col.tag) {
      const tag = el('span', {
        className: 'cm-col-tag',
        style: { background: accent + '22', color: accent },
        dataset: { readIntent: 'required', role: 'tag' },
      })
      if (isWinner) tag.innerHTML = iconSvg('star', accent, 13)
      tag.append(el('span', {}, col.tag))
      th.append(tag)
    }
    grid.append(th)
    colHeaderNodes.set(col.id, { th, accent, cIdx })
  })

  const rowGroups = []
  spec.rows.forEach((row, rIdx) => {
    const dim = el('div', {
      className: 'cm-dim',
      dataset: { nodeId: row.id, tweakable: 'true' },
    })
    dim.append(el('span', { dataset: { readIntent: 'required', role: 'row-label', nodeId: `${row.id}-label` } }, row.label))
    if (row.note) {
      dim.append(el('span', { className: 'cm-dim-note', dataset: { readIntent: 'required', role: 'note' } }, row.note))
    }
    grid.append(dim)

    const cellNodes = []
    row.cells.forEach((raw, cIdx) => {
      const col = cols[cIdx]
      const isWinner = spec.winner === col.id || col.highlight
      const cell = typeof raw === 'string' ? { text: raw, status: 'neutral' } : { status: 'neutral', ...raw }
      const td = el('div', {
        className: 'cm-td' + (isWinner ? ' winner' : ''),
        dataset: { nodeId: `${row.id}-${col.id}`, tweakable: 'true' },
      })
      const styleMap = {
        good: { bg: theme.goodSoft, color: theme.good, icon: 'check' },
        warn: { bg: theme.warnSoft, color: theme.warn, icon: 'warn' },
        bad: { bg: theme.badSoft, color: theme.bad, icon: 'cross' },
        neutral: { bg: 'transparent', color: theme.ink, icon: null },
      }[cell.status] ?? { bg: 'transparent', color: theme.ink, icon: null }
      const pill = el('span', { className: 'cm-pill', style: { background: styleMap.bg, color: styleMap.color } })
      if (styleMap.icon) {
        const iconWrap = el('span', { style: { display: 'inline-flex', flex: 'none' } })
        iconWrap.innerHTML = iconSvg(styleMap.icon, styleMap.color, 18)
        pill.append(iconWrap)
      }
      pill.append(el('span', { dataset: { readIntent: 'required', role: 'cell' } }, cell.text))
      td.append(pill)
      grid.append(td)
      cellNodes.push(td)
    })
    rowGroups.push({ row, dim, cellNodes, rIdx })
  })

  tl.fromTo(shell, { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: sec(8), ease: 'power2.out' }, sec(2))

  for (const [colId, { th, cIdx }] of colHeaderNodes) {
    const sched = eventSchedule(spec, colId, 4 + cIdx * 4)
    tl.fromTo(th, { opacity: 0, y: -12 }, { opacity: 1, y: 0, duration: sec(8), ease: 'power2.out' }, sec(sched.enter))
    for (const ev of sched.focus) {
      if (['focus', 'highlight', 'compare'].includes(ev.action)) {
        tl.fromTo(th, { scale: 1 }, { scale: 1.03, duration: sec(Math.max(6, ev.duration ?? 8)), ease: 'power2.out' }, sec(ev.frame))
      }
    }
  }

  for (const { row, dim, cellNodes, rIdx } of rowGroups) {
    const sched = eventSchedule(spec, row.id, 8 + rIdx * 6)
    const rowNodes = [dim, ...cellNodes]
    tl.fromTo(
      rowNodes,
      { opacity: 0, x: -16 },
      { opacity: 1, x: 0, duration: sec(9), stagger: sec(2), ease: 'power2.out' },
      sec(sched.enter)
    )
    for (const ev of sched.focus) {
      if (['focus', 'highlight', 'compare'].includes(ev.action)) {
        tl.fromTo(rowNodes, { backgroundColor: 'rgba(0,0,0,0)' }, { backgroundColor: theme.accent2Soft, duration: sec(Math.max(6, ev.duration ?? 8)), ease: 'power2.out' }, sec(ev.frame))
      }
    }
  }

  return { seek, dispose, css }
}
