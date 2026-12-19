/**
 * Template 7: upgraded save-card (real-DOM GSAP channel)
 * High-impact closing takeaway card preserving conclusion height >= 7% viewport height,
 * <= 3 concise points, 3s end-of-video contract, beat-driven reveal, and data-node-id tweakability.
 */

import { BASE_TEMPLATE_CSS, createDeterministicTimeline, el, eventSchedule, iconSvg, svgEl, themeFor, themeVarsCss } from './theme.mjs'

const CSS = `
.sc-root{
  position:relative;width:100%;height:100%;overflow:hidden;color:var(--t-ink);
  background:radial-gradient(circle at 50% 42%, #225457 0%, #14373a 62%, #0e272a 100%);
  font-synthesis:none;
}
.sc-rays{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;opacity:.45}
.sc-stage{
  position:absolute;
  top:calc(var(--mv-safe-top, 5%) + calc(14px * var(--mv-scale, 1)));
  right:calc(var(--mv-safe-right, 5%) + calc(24px * var(--mv-scale, 1)));
  bottom:calc(var(--mv-safe-bottom, 19%) + calc(22px * var(--mv-scale, 1)));
  left:calc(var(--mv-safe-left, 5%) + calc(24px * var(--mv-scale, 1)));
  display:flex;align-items:center;justify-content:center;
}
.sc-card{
  position:relative;width:100%;max-width:calc(1180px * var(--mv-scale, 1));
  background:var(--t-surface);border:calc(3px * var(--mv-scale, 1)) solid var(--t-border-strong);
  border-radius:calc(24px * var(--mv-scale, 1));
  box-shadow:calc(10px * var(--mv-scale, 1)) calc(14px * var(--mv-scale, 1)) 0 var(--sc-accent, #c04933),
             0 calc(18px * var(--mv-scale, 1)) calc(42px * var(--mv-scale, 1)) rgba(8, 22, 24, 0.45);
  padding:calc(30px * var(--mv-scale, 1)) calc(44px * var(--mv-scale, 1));
  display:flex;flex-direction:column;align-items:center;gap:calc(18px * var(--mv-scale, 1));
}
.sc-inner-frame{
  position:absolute;inset:calc(12px * var(--mv-scale, 1));
  border:calc(2px * var(--mv-scale, 1)) solid var(--t-border);
  border-radius:calc(16px * var(--mv-scale, 1));pointer-events:none;
}
.sc-badge{
  position:relative;z-index:2;display:inline-flex;align-items:center;gap:calc(8px * var(--mv-scale, 1));
  padding:calc(5px * var(--mv-scale, 1)) calc(16px * var(--mv-scale, 1));border-radius:999px;
  background:var(--sc-accent, #c04933);color:#fff8ea;
  font-size:calc(18px * var(--mv-scale, 1));font-weight:900;letter-spacing:.06em;
}
.sc-title-wrap{position:relative;z-index:2;text-align:center;max-width:100%}
.sc-highlight{
  position:absolute;left:calc(-16px * var(--mv-scale, 1));right:calc(-16px * var(--mv-scale, 1));
  bottom:calc(6px * var(--mv-scale, 1));height:calc(30px * var(--mv-scale, 1));
  background:#ffca54cc;border-radius:calc(6px * var(--mv-scale, 1));
  transform-origin:left center;z-index:0;
}
.sc-title{
  position:relative;z-index:1;margin:0;
  font-size:calc(86px * var(--mv-scale, 1));font-weight:900;line-height:1.12;
  color:var(--t-ink);letter-spacing:-.01em;
}
.sc-sub{
  position:relative;z-index:2;margin:0;
  font-size:calc(24px * var(--mv-scale, 1));font-weight:700;color:var(--t-ink-soft);text-align:center;
}
.sc-points{
  position:relative;z-index:2;width:100%;max-width:92%;
  display:flex;flex-direction:column;gap:calc(14px * var(--mv-scale, 1));margin-top:calc(6px * var(--mv-scale, 1));
}
.sc-point{
  display:flex;align-items:center;gap:calc(16px * var(--mv-scale, 1));
  padding:calc(12px * var(--mv-scale, 1)) calc(20px * var(--mv-scale, 1));
  background:var(--t-surface-alt);border:calc(1.5px * var(--mv-scale, 1)) solid var(--t-border);
  border-radius:calc(14px * var(--mv-scale, 1));
}
.sc-check{
  width:calc(40px * var(--mv-scale, 1));height:calc(40px * var(--mv-scale, 1));
  border-radius:50%;display:flex;align-items:center;justify-content:center;flex:none;
}
.sc-ptext{font-size:calc(32px * var(--mv-scale, 1));font-weight:800;color:var(--t-ink);line-height:1.22}
.sc-footer{
  position:relative;z-index:2;margin-top:calc(4px * var(--mv-scale, 1));
  font-size:calc(18px * var(--mv-scale, 1));font-weight:700;color:var(--t-ink-muted);
}
`

export function mountSaveCard({ container, spec, gsap, fps }) {
  const theme = themeFor(spec.theme ?? 'editorial')
  const accent = spec.accent ?? theme.accent2
  const fullCss = BASE_TEMPLATE_CSS + '\n' + CSS
  container.replaceChildren()
  container.append(el('style', {}, fullCss))

  const root = el('div', {
    className: 'sc-root',
    style: `${themeVarsCss(theme)};--sc-accent:${accent}`,
  })
  const rays = svgEl('svg', { class: 'sc-rays', viewBox: '0 0 1920 1080', preserveAspectRatio: 'none', 'aria-hidden': 'true' })
  for (let i = 0; i < 24; i++) {
    const a1 = i * 0.2618, a2 = (i + 0.42) * 0.2618
    const p1 = `${(960 + 1400 * Math.cos(a1)).toFixed(1)} ${(530 + 1400 * Math.sin(a1)).toFixed(1)}`
    const p2 = `${(960 + 1400 * Math.cos(a2)).toFixed(1)} ${(530 + 1400 * Math.sin(a2)).toFixed(1)}`
    rays.append(svgEl('path', { d: `M960 530 L${p1} L${p2} Z`, fill: '#356c6655' }))
  }
  root.append(rays)

  const stage = el('div', { className: 'sc-stage' })
  const card = el('section', { className: 'sc-card', dataset: { protected: 'true' } })
  card.append(el('div', { className: 'sc-inner-frame' }))
  stage.append(card)
  root.append(stage)
  container.append(root)

  const { tl, sec, seek, dispose } = createDeterministicTimeline(gsap, fps)
  tl.fromTo(card, { opacity: 0, y: 24, scale: 0.96 }, { opacity: 1, y: 0, scale: 1, duration: sec(10), ease: 'power3.out' }, 0)

  if (spec.badge) {
    const badge = el('div', {
      className: 'sc-badge',
      dataset: { nodeId: 'badge', tweakable: 'true', readIntent: 'required', role: 'badge' },
    })
    const star = el('span', { style: { display: 'inline-flex', flex: 'none' } })
    star.innerHTML = iconSvg('star', '#fff8ea', 16)
    badge.append(star, el('span', {}, spec.badge))
    card.append(badge)
    const sched = eventSchedule(spec, 'badge', 2)
    tl.fromTo(badge, { opacity: 0, y: -12 }, { opacity: 1, y: 0, duration: sec(8), ease: 'power2.out' }, sec(sched.enter))
  }

  const titleWrap = el('div', { className: 'sc-title-wrap' })
  const highlight = el('div', { className: 'sc-highlight' })
  const title = el('h1', {
    className: 'sc-title',
    dataset: { nodeId: 'title', tweakable: 'true', readIntent: 'required', role: 'conclusion' },
  }, spec.title)
  titleWrap.append(highlight, title)
  card.append(titleWrap)

  const titleSched = eventSchedule(spec, 'title', 2)
  tl.fromTo(title, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: sec(9), ease: 'power3.out' }, sec(titleSched.enter))
  tl.fromTo(highlight, { scaleX: 0 }, { scaleX: 1, duration: sec(12), ease: 'power3.out' }, sec(titleSched.enter + 3))

  if (spec.subtitle) {
    const sub = el('p', {
      className: 'sc-sub',
      dataset: { nodeId: 'subtitle', tweakable: 'true', readIntent: 'required', role: 'subtitle' },
    }, spec.subtitle)
    card.append(sub)
    const sched = eventSchedule(spec, 'subtitle', 5)
    tl.fromTo(sub, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: sec(8), ease: 'power2.out' }, sec(sched.enter))
  }

  const points = spec.points ?? []
  if (points.length) {
    const list = el('div', { className: 'sc-points' })
    const checkColors = [accent, theme.accent, theme.ink]
    points.forEach((line, idx) => {
      const id = `point-${idx}`
      const row = el('div', { className: 'sc-point', dataset: { nodeId: id, tweakable: 'true' } })
      const badge = el('span', { className: 'sc-check', style: { background: checkColors[idx % checkColors.length] } })
      badge.innerHTML = iconSvg('check', '#fff8ea', 22)
      const text = el('span', { className: 'sc-ptext', dataset: { readIntent: 'required', role: 'point' } }, line)
      row.append(badge, text)
      list.append(row)
      const sched = eventSchedule(spec, id, 8 + idx * 7)
      tl.fromTo(row, { opacity: 0, x: -20 }, { opacity: 1, x: 0, duration: sec(9), ease: 'power3.out' }, sec(sched.enter))
      for (const ev of sched.focus) {
        if (['focus', 'highlight', 'stamp', 'pop'].includes(ev.action)) {
          tl.fromTo(row, { scale: 1, borderColor: theme.border }, { scale: 1.03, borderColor: accent, duration: sec(Math.max(6, ev.duration ?? 8)), ease: 'power2.out' }, sec(ev.frame))
        }
      }
    })
    card.append(list)
  }

  if (spec.footer) {
    const footer = el('div', {
      className: 'sc-footer',
      dataset: { nodeId: 'footer', tweakable: 'true', readIntent: 'required', role: 'footer' },
    }, spec.footer)
    card.append(footer)
    const sched = eventSchedule(spec, 'footer', 18)
    tl.fromTo(footer, { opacity: 0 }, { opacity: 1, duration: sec(8), ease: 'power2.out' }, sec(sched.enter))
  }

  return { seek, dispose, css: fullCss }
}
