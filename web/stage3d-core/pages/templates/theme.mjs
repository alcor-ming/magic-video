/**
 * Shared visual tokens, safe-zone layout chrome, inline SVG icons (zero unicode glyph fallback),
 * and deterministic paused GSAP timeline helpers for the 7 built-in B-side semantic templates.
 */

export const THEMES = {
  editorial: {
    bg: 'radial-gradient(circle at 18% 12%, #fffaf0 0%, #f7ebd3 55%, #eddab9 100%)',
    grid: 'rgba(65, 45, 34, 0.055)',
    surface: '#fffcf6',
    surfaceAlt: '#f8eedb',
    border: '#d9c19c',
    borderStrong: '#b59465',
    ink: '#221917',
    inkSoft: '#5c493e',
    inkMuted: '#866f62',
    accent: '#155e63',
    accent2: '#c04933',
    accent3: '#d18e24',
    accent4: '#3c5178',
    accentSoft: 'rgba(21, 94, 99, 0.11)',
    accent2Soft: 'rgba(192, 73, 51, 0.11)',
    good: '#1c7c54',
    goodSoft: 'rgba(28, 124, 84, 0.13)',
    warn: '#b87414',
    warnSoft: 'rgba(184, 116, 20, 0.14)',
    bad: '#bc3a32',
    badSoft: 'rgba(188, 58, 50, 0.13)',
    shadow: '0 calc(10px * var(--mv-scale, 1)) calc(24px * var(--mv-scale, 1)) rgba(48, 29, 20, 0.11)',
    palette: ['#155e63', '#c04933', '#d18e24', '#3c5178', '#2a7b62', '#8a4d6e'],
  },
  'studio-dark': {
    bg: 'radial-gradient(circle at 20% 15%, #1d2c3f 0%, #131e2c 58%, #0d1520 100%)',
    grid: 'rgba(220, 236, 255, 0.05)',
    surface: '#1b293b',
    surfaceAlt: '#223347',
    border: '#324963',
    borderStrong: '#4f7196',
    ink: '#f5efe4',
    inkSoft: '#c8d4e0',
    inkMuted: '#8ca0b5',
    accent: '#3bc1a8',
    accent2: '#f29f3d',
    accent3: '#ee6c55',
    accent4: '#7aa6f2',
    accentSoft: 'rgba(59, 193, 168, 0.16)',
    accent2Soft: 'rgba(242, 159, 61, 0.16)',
    good: '#3ec48f',
    goodSoft: 'rgba(62, 196, 143, 0.16)',
    warn: '#f2b144',
    warnSoft: 'rgba(242, 177, 68, 0.16)',
    bad: '#f0685b',
    badSoft: 'rgba(240, 104, 91, 0.16)',
    shadow: '0 calc(12px * var(--mv-scale, 1)) calc(28px * var(--mv-scale, 1)) rgba(0, 0, 0, 0.36)',
    palette: ['#3bc1a8', '#f29f3d', '#ee6c55', '#7aa6f2', '#a896f0', '#6fd08c'],
  },
  blueprint: {
    bg: 'radial-gradient(circle at 22% 14%, #1b5656 0%, #134244 58%, #0e3336 100%)',
    grid: 'rgba(255, 245, 204, 0.075)',
    surface: '#1a4f50',
    surfaceAlt: '#154244',
    border: '#3f807c',
    borderStrong: '#69aba4',
    ink: '#fff7e4',
    inkSoft: '#d1e8e3',
    inkMuted: '#99c2ba',
    accent: '#f4c04e',
    accent2: '#7ee0c6',
    accent3: '#f28769',
    accent4: '#b8b6f7',
    accentSoft: 'rgba(244, 192, 78, 0.16)',
    accent2Soft: 'rgba(126, 224, 198, 0.15)',
    good: '#72e0b4',
    goodSoft: 'rgba(114, 224, 180, 0.16)',
    warn: '#f4c04e',
    warnSoft: 'rgba(244, 192, 78, 0.16)',
    bad: '#f47b6c',
    badSoft: 'rgba(244, 123, 108, 0.16)',
    shadow: '0 calc(10px * var(--mv-scale, 1)) calc(24px * var(--mv-scale, 1)) rgba(4, 20, 21, 0.36)',
    palette: ['#f4c04e', '#7ee0c6', '#f28769', '#b8b6f7', '#89c4f4', '#e8a2c4'],
  },
}

export function themeFor(name) {
  return THEMES[name] ?? THEMES.editorial
}

export function themeVarsCss(theme) {
  return [
    `--t-bg:${theme.bg}`,
    `--t-grid:${theme.grid}`,
    `--t-surface:${theme.surface}`,
    `--t-surface-alt:${theme.surfaceAlt}`,
    `--t-border:${theme.border}`,
    `--t-border-strong:${theme.borderStrong}`,
    `--t-ink:${theme.ink}`,
    `--t-ink-soft:${theme.inkSoft}`,
    `--t-ink-muted:${theme.inkMuted}`,
    `--t-accent:${theme.accent}`,
    `--t-accent2:${theme.accent2}`,
    `--t-accent3:${theme.accent3}`,
    `--t-accent4:${theme.accent4}`,
    `--t-accent-soft:${theme.accentSoft}`,
    `--t-accent2-soft:${theme.accent2Soft}`,
    `--t-good:${theme.good}`,
    `--t-good-soft:${theme.goodSoft}`,
    `--t-warn:${theme.warn}`,
    `--t-warn-soft:${theme.warnSoft}`,
    `--t-bad:${theme.bad}`,
    `--t-bad-soft:${theme.badSoft}`,
    `--t-shadow:${theme.shadow}`,
  ].join(';')
}

export const BASE_TEMPLATE_CSS = `
.mv-dom-page{position:absolute;inset:0;width:100%;height:100%;overflow:hidden}
.mv-tpl-root{position:relative;width:100%;height:100%;overflow:hidden;color:var(--t-ink);background:var(--t-bg);font-synthesis:none}
.mv-tpl-grid{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;opacity:.9}
.mv-tpl-stage{
  position:absolute;
  top:calc(var(--mv-safe-top, 5%) + calc(14px * var(--mv-scale, 1)));
  right:calc(var(--mv-safe-right, 5%) + calc(16px * var(--mv-scale, 1)));
  bottom:calc(var(--mv-safe-bottom, 19%) + calc(22px * var(--mv-scale, 1)));
  left:calc(var(--mv-safe-left, 5%) + calc(16px * var(--mv-scale, 1)));
  display:flex;flex-direction:column;gap:calc(18px * var(--mv-scale, 1));
  min-width:0;min-height:0;
}
.mv-tpl-header{display:flex;flex-direction:column;gap:calc(6px * var(--mv-scale, 1));flex:0 0 auto}
.mv-tpl-toprow{display:flex;align-items:center;gap:calc(12px * var(--mv-scale, 1))}
.mv-tpl-badge{
  display:inline-flex;align-items:center;gap:calc(8px * var(--mv-scale, 1));
  padding:calc(5px * var(--mv-scale, 1)) calc(14px * var(--mv-scale, 1));
  border-radius:999px;background:var(--t-accent-soft);color:var(--t-accent);
  border:calc(1.5px * var(--mv-scale, 1)) solid var(--t-accent);
  font-size:calc(18px * var(--mv-scale, 1));font-weight:800;letter-spacing:.04em;line-height:1.15;
  width:max-content;max-width:100%;
}
.mv-tpl-title{
  margin:0;width:fit-content;max-width:100%;font-size:calc(46px * var(--mv-scale, 1));font-weight:900;line-height:1.12;
  letter-spacing:-.01em;color:var(--t-ink);
}
.mv-tpl-subtitle{
  margin:0;width:fit-content;max-width:100%;font-size:calc(23px * var(--mv-scale, 1));font-weight:600;line-height:1.28;
  color:var(--t-ink-soft);
}
.mv-tpl-body{flex:1 1 auto;min-height:0;min-width:0;position:relative;display:flex;flex-direction:column}
`

const ICON_PATHS = {
  input: '<path d="M4 12h11m0 0-4-4m4 4-4 4M19 5v14"/>',
  process: '<circle cx="12" cy="12" r="3.5"/><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1m0-12.8-2.1 2.1m-8.6 8.6-2.1 2.1"/>',
  filter: '<path d="M4 6h16l-6 7v5l-4 2v-7L4 6z"/>',
  model: '<path d="M12 3 20 7.5v9L12 21 4 16.5v-9L12 3z"/><path d="M12 12 20 7.5M12 12 4 7.5M12 12v9"/>',
  output: '<path d="M5 19 19 5m0 0h-8m8 0v8"/>',
  check: '<path d="M5 12.5 9.5 17 19 7"/>',
  cross: '<path d="M6 6 18 18M18 6 6 18"/>',
  warn: '<path d="M12 4 21 19H3L12 4z"/><path d="M12 10v4m0 3h.01"/>',
  spark: '<path d="M12 3 14.4 9.6 21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4L12 3z"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3.5 2"/>',
  layers: '<path d="M12 4 21 8.5 12 13 3 8.5 12 4z"/><path d="M3 13 12 17.5 21 13"/><path d="M3 17.5 12 22 21 17.5"/>',
  star: '<path d="M12 3.5 14.6 8.8 20.5 9.6 16.2 13.8 17.2 19.6 12 16.8 6.8 19.6 7.8 13.8 3.5 9.6 9.4 8.8 12 3.5z"/>',
  arrowRight: '<path d="M4 12h15m0 0-5-5m5 5-5 5"/>',
  arrowDown: '<path d="M12 4v15m0 0-5-5m5 5 5-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  delta: '<path d="M12 4 20 19H4L12 4z"/>',
}

export function iconSvg(name, color = 'currentColor', size = 20) {
  const path = ICON_PATHS[name] ?? ICON_PATHS.spark
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`
}

export function el(tag, attrs = {}, text = null) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null) continue
    if (key === 'className') node.className = value
    else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value)
    else if (key === 'dataset') Object.assign(node.dataset, value)
    else node.setAttribute(key, String(value))
  }
  if (text !== null && text !== undefined) node.textContent = String(text)
  return node
}

export function svgEl(tag, attrs = {}, text = null) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null) continue
    node.setAttribute(key, String(value))
  }
  if (text !== null && text !== undefined) node.textContent = String(text)
  return node
}

export function createGridBg(theme) {
  const bg = svgEl('svg', { class: 'mv-tpl-grid', viewBox: '0 0 1920 1080', preserveAspectRatio: 'none', 'aria-hidden': 'true' })
  for (let x = 96; x < 1920; x += 96) {
    bg.append(svgEl('line', { x1: x, y1: 0, x2: x, y2: 1080, stroke: theme.grid, 'stroke-width': 1 }))
  }
  for (let y = 90; y < 1080; y += 90) {
    bg.append(svgEl('line', { x1: 0, y1: y, x2: 1920, y2: y, stroke: theme.grid, 'stroke-width': 1 }))
  }
  return bg
}

export function mountScaffold(container, spec, extraCss = '') {
  const theme = themeFor(spec.theme)
  container.replaceChildren()
  const styleNode = el('style', {}, BASE_TEMPLATE_CSS + '\n' + extraCss)
  container.append(styleNode)

  const root = el('div', { className: 'mv-tpl-root', style: themeVarsCss(theme) })
  root.append(createGridBg(theme))
  const stage = el('div', { className: 'mv-tpl-stage' })
  root.append(stage)

  const headerParts = {}
  if (spec.badge || spec.title || spec.subtitle) {
    const header = el('header', { className: 'mv-tpl-header' })
    if (spec.badge) {
      const badge = el('div', {
        className: 'mv-tpl-badge',
        dataset: { nodeId: 'badge', readIntent: 'required', role: 'badge', tweakable: 'true' },
      })
      const dot = svgEl('svg', { width: 10, height: 10, viewBox: '0 0 10 10', 'aria-hidden': 'true' })
      dot.append(svgEl('circle', { cx: 5, cy: 5, r: 4, fill: theme.accent }))
      badge.append(dot, el('span', {}, spec.badge))
      header.append(badge)
      headerParts.badge = badge
    }
    if (spec.title) {
      const title = el('h1', {
        className: 'mv-tpl-title',
        dataset: { nodeId: 'title', readIntent: 'required', role: 'title', tweakable: 'true' },
      }, spec.title)
      header.append(title)
      headerParts.title = title
    }
    if (spec.subtitle) {
      const subtitle = el('p', {
        className: 'mv-tpl-subtitle',
        dataset: { nodeId: 'subtitle', readIntent: 'required', role: 'subtitle', tweakable: 'true' },
      }, spec.subtitle)
      header.append(subtitle)
      headerParts.subtitle = subtitle
    }
    stage.append(header)
    headerParts.header = header
  }

  const body = el('div', { className: 'mv-tpl-body' })
  stage.append(body)
  container.append(root)
  return { root, stage, body, theme, headerParts, css: BASE_TEMPLATE_CSS + '\n' + extraCss }
}

export function createDeterministicTimeline(gsap, fps) {
  const tl = gsap.timeline({
    paused: true,
    smoothChildTiming: false,
    autoRemoveChildren: false,
    defaults: { force3D: false },
  })
  const sec = frame => Math.max(0, frame * fps.q / fps.p)
  function seek(localFrame) {
    const t = sec(localFrame)
    if (!tl.paused()) tl.pause()
    const same = tl.totalTime() === t
    tl.totalTime(t, false)
    if (same) tl.render(t, false, true)
    gsap.ticker.sleep()
  }
  function dispose() {
    tl.kill()
    gsap.ticker.sleep()
  }
  return { tl, sec, seek, dispose }
}

export function eventSchedule(spec, targetId, fallbackFrame) {
  const hits = (spec.events ?? []).filter(ev => ev.target === targetId || ev.target === 'all')
  if (!hits.length) return { enter: fallbackFrame, focus: [] }
  const first = hits[0]
  return {
    enter: first.action === 'reveal' || first.action === 'pop' ? first.frame : Math.min(fallbackFrame, first.frame),
    focus: hits,
  }
}

export function animateHeader(tl, headerParts, sec) {
  if (headerParts.badge) {
    tl.fromTo(headerParts.badge, { opacity: 0, y: -12 }, { opacity: 1, y: 0, duration: sec(8), ease: 'power2.out' }, 0)
  }
  if (headerParts.title) {
    tl.fromTo(headerParts.title, { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: sec(10), ease: 'power3.out' }, sec(1))
  }
  if (headerParts.subtitle) {
    tl.fromTo(headerParts.subtitle, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: sec(10), ease: 'power2.out' }, sec(3))
  }
}
