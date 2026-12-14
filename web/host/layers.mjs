import { intersects, slots, subtitleRect } from '../stage3d-core/evaluate/frame.mjs'

const style = `
*{box-sizing:border-box}
body{margin:0;font-family:"PingFang SC","Microsoft YaHei",sans-serif;overflow:hidden}
main,canvas,#page,#labels,svg{position:absolute;inset:0;width:100%;height:100%}
#page{background:#fcf0d5;color:#502738}
#labels{color:#552d27;font-weight:800}
#labels div{position:absolute}
.hook{left:62%;top:13%;max-width:32%;padding:1.4vw 2vw;white-space:pre;
font-size:4.5vw;line-height:1.16;color:#fff1c7;background:#802733;border:.2vw solid #ecb36f;
box-shadow:.46vw .46vw #492333;transform:rotate(-3deg)}
.label{left:6%;top:9%;font-size:2vw;background:#492334;color:#ffe3a6;padding:.5vw 1.4vw;border-left:.4vw solid #fb935e}
.cutaway{left:36%;top:5%;width:28%;text-align:center;font-size:3.5vw;letter-spacing:.3vw}
.paper,.wick{font-size:2.8vw}
.paper{left:12%;top:29%}.wick{right:13%}
#portrait{position:absolute;border-radius:2vw;overflow:hidden;background:#9e4031;box-shadow:0 .4vw #512834}
#portrait span{position:absolute;bottom:6%;left:0;width:100%;text-align:center;
font-size:1.6vw;color:white;font-weight:700;text-shadow:0 .12vw .15vw #421c2a}
#caption{position:absolute;left:6%;width:88%;top:81%;height:14%;display:flex;align-items:center;
justify-content:center;font-size:2.36vw;font-weight:700;color:white;gap:.7vw}
#caption>span{background:#251c30ed;padding:.55vw 1.2vw;border-radius:.5vw}
#caption .plate{background:#ffcb78;color:#40232d}
#caption.right{flex-direction:row-reverse}
`

const theatre = `
.hook{left:56.5%;top:15%;max-width:37.5%;padding:1.4vw 1.6vw 1.7vw;line-height:1.16;
font-size:10.2vh;letter-spacing:-.25vw;color:#fff1cd;background:linear-gradient(155deg,#983f38,#812b34);
border:.2vw solid #ffe0a3;border-radius:.65vw 1.3vw .85vw 1.2vw;transform:rotate(-2deg);
box-shadow:inset 0 0 0 .24vw #872f35,inset 0 0 0 .3vw #eeb573,0 .25vw #e7b47d,.15vw .6vw #562231}
.brand{position:absolute;left:2.1%;top:3.3%;display:flex;align-items:center;gap:.45vw;
padding:.55vw 1.15vw .6vw .85vw;background:#fff4dc;color:#503128;border:.11vw solid #ebd0a4;
border-radius:.45vw .8vw .48vw .65vw;box-shadow:.16vw .28vw #ba855d;font-size:1.65vw;
line-height:1.2;font-weight:800;white-space:nowrap}
.brand i{width:.85vw;height:.85vw;border-radius:50%}
.brand i+i{margin-right:.32vw}
.label{top:7%;left:auto;right:6%;color:#fff2cd;background:#382435ef;border-left:.46vw solid #f6a058;
font-size:1.8vw;letter-spacing:.12vw;border-radius:.2vw .65vw .65vw .2vw;padding:.68vw 1.35vw}
#portrait img{width:100%;height:100%;object-fit:contain}
#portrait span{bottom:0;padding:.34vw;background:#352331db}
#labels .card-text{white-space:pre-line;overflow-wrap:anywhere;line-height:1.23;text-align:center}
`

const karaoke = `
#caption{font-size:3.95833333vw;line-height:1.2;white-space:nowrap;text-align:center;color:#2a1a10}
#caption .strip{position:relative;width:max-content;flex:none}
#caption .paper-line{padding:.8vw 1.65vw;background:#fbf3e2;border:.14vw solid #e6d3ae;
border-radius:.82vw;box-shadow:.14vw .33vw #bb9064,.22vw .5vw #472d2566}
#caption .plate{position:absolute;bottom:calc(100% + .42vw);left:.48vw;display:flex;align-items:center;
gap:.55vw;font-size:2vw;line-height:1.1;color:#fff5de;background:#8e3740;transform-origin:left bottom;
padding:.24vw 1vw .24vw .3vw;border-radius:2.6vw;border:.16vw solid #ffe0a4;box-shadow:.12vw .23vw #bc895f}
#caption.right .plate{left:auto;right:.48vw;transform-origin:right bottom}
.plate img,.plate i{width:3.35vw;height:3.35vw;border-radius:50%;object-fit:cover;
background:#ffe3b5;border:.12vw solid #fff4de}
.plate i{position:relative;overflow:hidden}
`

export function cardPage(spec, frame, brand) {
  const { cards, protectedRects = [] } = spec
  const labels = []
  const pagePrimitives = []
  function rect(x, y, width, height, fill, rx = 0, opacity = 1) {
    pagePrimitives.push({ type: 'rect', x, y, width, height, fill, rx, opacity })
  }
  function label(text, x, y, width, size, color, opacity = 1, weight = 800) {
    if (text) labels.push({ role: 'card-text', text, top: y / 10.8, left: x / 19.2, width: width / 19.2,
      size: size / 19.2, color, opacity, weight })
  }
  rect(0, 0, 1920, 1080, spec.background ?? '#f8ecd6')
  rect(96, 65, 1728, 3, '#c39a61')
  if (!brand && spec.badge) {
    rect(796, 35, 328, 60, '#853e33', 30)
    label(spec.badge, 800, 43, 320, 34, '#fff5dc')
  }
  label(spec.title, 450, 114, 1020, 79, '#392332')
  label(spec.subtitle, 450, 226, 1020, 42, '#6c4940', 1, 600)
  const columns = Math.min(cards.length, 3)
  const rows = Math.ceil(cards.length / columns)
  const width = 1728 / columns - 28
  const height = 500 / rows - 26
  cards.forEach((card, index) => {
    const t = Math.max(0, Math.min(1, (frame - (card.enterFrame ?? index * 6) + 1) / 12))
    if (!t) return
    const a = 1 - (1 - t) ** 3
    const x = 110 + index % columns * (width + 28)
    const y = 316 + Math.floor(index / columns) * (height + 26) + (1 - a) * 38
    const accent = card.accent ?? '#944137'
    rect(x, y + 10, width, height, '#e3cba8', 32, a)
    rect(x, y, width, height, '#fffaf0', 32, a)
    rect(x + width / 2 - 54, y, 108, 11, accent, 6, a)
    if (rows === 1) {
      rect(x + width / 2 - 48, y + 46, 96, 96, accent, 48, a)
      label(String(index + 1).padStart(2, '0'), x, y + 66, width, 45, '#fffaf0', a)
    }
    label(card.title, x + 24, y + (rows === 1 ? 180 : 26), width - 48, 54, '#392332', a)
    label(card.body, x + 34, y + (rows === 1 ? 282 : 104), width - 68, 41, '#60483e', a, 600)
  })
  return { pagePrimitives, labels, protectedRects: [...protectedRects, [23, 3, 54, 24], [5, 29, 90, 49]] }
}

function element(parent, tag, id) {
  const node = document.createElement(tag)
  if (id) node.id = id
  parent.append(node)
  return node
}

function svg(parent, primitives, viewBox) {
  const graphic = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  graphic.setAttribute('viewBox', viewBox)
  graphic.setAttribute('aria-hidden', 'true')
  for (const { type, ...attributes } of primitives) {
    const shape = document.createElementNS(graphic.namespaceURI, type)
    for (const [key, value] of Object.entries(attributes)) shape.setAttribute(key, value)
    graphic.append(shape)
  }
  parent.append(graphic)
}

function portraitIcon(parent, portrait, speakers, icons) {
  const [left, top, width, height] = slots[portrait.safeSlot]
  Object.assign(parent.style, { left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%`,
    backgroundColor: speakers[portrait.assetHandle].background ?? '#9e4031' })
  const image = icons?.get(portrait.assetHandle + '.portrait')
  if (image) parent.append(image)
  else avatar(parent)
  if (portrait.identifiesSpeaker) {
    const speaker = speakers[portrait.speakerId]
    element(parent, 'span').textContent = speaker.displayName ?? speaker.name
  }
}

function avatar(parent) {
  svg(parent, [
    { type: 'circle', cx: 56, cy: 45, r: 43, fill: '#352938' },
    { type: 'circle', cx: 56, cy: 50, r: 32, fill: '#ffdda9' },
    { type: 'path', d: 'M20 43 Q56 -23 92 43 L47 27 Z', fill: '#352938' },
    ...[43, 69].map(cx => ({ type: 'circle', cx, cy: 49, r: 5, fill: '#352938' })),
    { type: 'path', d: 'M48 61 Q56 69 64 61', stroke: '#9c372c', 'stroke-width': 3, fill: 'none' }
  ], '0 0 112 112')
}

function drawCaption(root, plan, state, speakers, texts, icons, paper) {
  const { caption, captionContext, speakerPlate } = state
  const id = plan.speakerPlates ? speakerPlate?.speakerId :
    !captionContext.hideSpeakerPlate && caption?.speakerId
  root.replaceChildren()
  root.className = captionContext.speakerSide ?? (id ? plan.speakers[id] : '')
  if (!caption && !id) return
  const strip = paper ? element(root, 'div') : root
  if (paper) strip.className = 'strip'
  if (id) {
    const plate = element(strip, 'span')
    plate.className = 'plate'
    const speaker = speakers[id]
    if (paper) {
      const progress = speakerPlate?.progress ?? 1
      const remaining = 1 - progress
      Object.assign(plate.style, { opacity: speakerPlate?.opacity ?? 1,
        transform: `translateY(${14 * remaining * plan.width / 1920}px) scale(${1 - .1 * remaining})`,
        backgroundColor: speaker.background ?? '', borderColor: speaker.accent ?? '' })
      const icon = icons?.get(id + '.iconUri')
      if (icon) plate.append(icon)
      else avatar(element(plate, 'i'))
    }
    plate.append(speaker.displayName ?? speaker.name)
  }
  // Use the preceding screen for the side anchor even on a cold seek into a pause.
  const ref = caption ?? plan.captions.findLast(line => line.span[1] <= state.n && line.speakerId === id)
  if (!ref) return
  const line = element(strip, 'span', caption ? 'line' : undefined)
  if (paper) {
    line.className = 'paper-line'
    line.style.display = 'block'
  }
  if (!caption) {
    line.style.visibility = 'hidden'
    line.setAttribute('aria-hidden', 'true')
  }
  if (ref.runs) {
    for (const run of ref.runs) {
      const glyph = element(line, 'span')
      glyph.textContent = run.text
      glyph.style.color = run.highlighted ? '#2a1a10' : '#6b5a48'
    }
  } else line.textContent = texts[ref.text]
  if (ref.runs && line.offsetWidth > root.clientWidth) throw Error(`caption overflow at ${state.n}`)
}

function stamp(layer, frame, index) {
  const strip = element(layer, 'i')
  strip.setAttribute('aria-hidden', 'true')
  strip.dataset.code = index
  strip.style.cssText = `position:fixed;top:0;left:${index * 340}px;display:flex`
  for (const bit of `10${frame.toString(2).padStart(53, '0')}`) {
    element(strip, 'i').style.cssText = `width:6px;height:10px;background:${bit === '1' ? 'white' : 'black'}`
  }
}

export function stampWorld(gl, frame) {
  gl.enable(gl.SCISSOR_TEST)
  let offset = 0
  for (const bit of `10${frame.toString(2).padStart(53, '0')}`) {
    gl.scissor(offset, gl.drawingBufferHeight - 10, 6, 10)
    gl.clearColor(+bit, +bit, +bit, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    offset += 6
  }
  gl.disable(gl.SCISSOR_TEST)
  gl.clearColor(0, 0, 0, 1)
}

export function layers(root, plan, resources, diagnostics, icons) {
  const paper = Boolean(icons || plan.speakerPlates)
  element(document.head, 'style').textContent = style + (icons ? theatre : '') + (paper ? karaoke : '')
  const canvas = element(root, 'canvas')
  canvas.width = plan.width
  canvas.height = plan.height
  const page = element(root, 'section', 'page')
  const portrait = element(root, 'aside', 'portrait')
  const { speakers = resources, texts = resources, brand } = resources
  function bounds(node) {
    const rect = node.getBoundingClientRect()
    return [rect.left / innerWidth * 100, rect.top / innerHeight * 100,
      rect.width / innerWidth * 100, rect.height / innerHeight * 100]
  }
  let brandRect
  if (brand) {
    const plate = element(root, 'div')
    plate.className = 'brand'
    for (const color of brand.dots) element(plate, 'i').style.backgroundColor = color
    plate.append(brand.text)
    brandRect = bounds(plate)
    if (brandRect[0] + brandRect[2] > 98) throw Error('brand overflow')
  }
  const labels = element(root, 'section', 'labels')
  const caption = plan.captions.length ? element(root, 'div', 'caption') : null
  caption?.setAttribute('role', 'status')
  function compose(state) {
    const { n, overlaySlot, primarySurface } = state
    const isPage = primarySurface.kind === 'Page'
    canvas.hidden = isPage
    page.hidden = !isPage
    page.replaceChildren()
    if (isPage) {
      svg(page, state.page.pagePrimitives, '0 0 1920 1080')
      if (icons) page.querySelector('svg').setAttribute('preserveAspectRatio', 'none')
      if (diagnostics) stamp(page, n, 1)
    }
    portrait.hidden = !overlaySlot
    portrait.replaceChildren()
    if (overlaySlot) portraitIcon(portrait, overlaySlot, speakers, icons)
    labels.replaceChildren()
    for (const label of state.labels) {
      const node = element(labels, 'div')
      node.className = label.role
      if (label.top !== undefined) node.style.top = `${label.top}%`
      if (label.role === 'card-text') Object.assign(node.style, { left: `${label.left}%`, width: `${label.width}%`,
        color: label.color, fontSize: `${label.size}vw`, opacity: label.opacity, fontWeight: label.weight })
      node.textContent = isPage ? label.text : texts[label.text]
    }
    if (diagnostics) stamp(labels, n, 2)
    if (caption) {
      drawCaption(caption, plan, state, speakers, texts, icons, paper)
      if (diagnostics) stamp(caption, n, 3)
    }
    const hook = labels.querySelector('.hook')
    const blockers = [...labels.querySelectorAll('div:not(.hook)')].map(node => ({ id: node.className, rect: bounds(node) }))
    if (brandRect) blockers.push({ id: 'brand', rect: brandRect })
    if (overlaySlot) blockers.push({ id: 'portrait', rect: bounds(portrait) })
    if (isPage && icons) {
      const areas = [subtitleRect, ...blockers.filter(b => b.id !== 'card-text').map(b => b.rect)]
      for (const node of labels.querySelectorAll('.card-text')) {
        const rect = bounds(node)
        if (rect[1] + rect[3] > 100 || areas.some(other => intersects(rect, other))) {
          throw Error(`card text overlaps at ${n}`)
        }
        areas.push(rect)
      }
    }
    root.getBoundingClientRect()
    return { hook: hook && hook.checkVisibility() && bounds(hook),
      overflow: hook && (hook.scrollWidth > hook.clientWidth || hook.scrollHeight > hook.clientHeight),
      blockers, obstacles: blockers.map(b => b.rect) }
  }
  return { canvas, compose, brandRect }
}
