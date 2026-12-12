import { slots } from '../stage3d-core/evaluate/frame.mjs'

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
#caption span{background:#251c30ed;padding:.55vw 1.2vw;border-radius:.5vw}
#caption .plate{background:#ffcb78;color:#40232d}
#caption.right{flex-direction:row-reverse}
`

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

function portraitIcon(parent, portrait, resources) {
  const [left, top, width, height] = slots[portrait.safeSlot]
  Object.assign(parent.style, { left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%`,
    background: resources[portrait.assetHandle].background })
  svg(parent, [
    { type: 'circle', cx: 56, cy: 45, r: 43, fill: '#352938' },
    { type: 'circle', cx: 56, cy: 50, r: 32, fill: '#ffdda9' },
    { type: 'path', d: 'M20 43 Q56 -23 92 43 L47 27 Z', fill: '#352938' },
    ...[43, 69].map(cx => ({ type: 'circle', cx, cy: 49, r: 5, fill: '#352938' })),
    { type: 'path', d: 'M48 61 Q56 69 64 61', stroke: '#9c372c', 'stroke-width': 3, fill: 'none' }
  ], '0 0 112 112')
  if (portrait.identifiesSpeaker) element(parent, 'span').textContent = resources[portrait.speakerId].name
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

export function layers(root, plan, resources, diagnostics) {
  element(document.head, 'style').textContent = style
  const canvas = element(root, 'canvas')
  canvas.width = plan.width
  canvas.height = plan.height
  const page = element(root, 'section', 'page')
  const portrait = element(root, 'aside', 'portrait')
  const labels = element(root, 'section', 'labels')
  const caption = plan.captions.length ? element(root, 'div', 'caption') : null
  caption?.setAttribute('role', 'status')
  function compose(state) {
    const { n, overlaySlot, captionContext, primarySurface } = state
    const isPage = primarySurface.kind === 'Page'
    canvas.hidden = isPage
    page.hidden = !isPage
    page.replaceChildren()
    if (isPage) {
      svg(page, state.page.pagePrimitives, '0 0 1920 1080')
      if (diagnostics) stamp(page, n, 1)
    }
    portrait.hidden = !overlaySlot
    portrait.replaceChildren()
    if (overlaySlot) portraitIcon(portrait, overlaySlot, resources)
    labels.replaceChildren()
    for (const label of state.labels) {
      const node = element(labels, 'div')
      node.className = label.role
      if (label.top !== undefined) node.style.top = `${label.top}%`
      node.textContent = isPage ? label.text : resources[label.text]
    }
    if (diagnostics) stamp(labels, n, 2)
    if (caption) {
      caption.replaceChildren()
      caption.className = captionContext.speakerSide ?? ''
      if (state.caption) {
        if (!captionContext.hideSpeakerPlate) {
          const plate = element(caption, 'span')
          plate.className = 'plate'
          plate.textContent = resources[captionContext.activeSpeakerId].name
        }
        element(caption, 'span', 'line').textContent = resources[state.caption.text]
      }
      if (diagnostics) stamp(caption, n, 3)
    }
    const hook = labels.querySelector('.hook')
    const bounds = node => {
      const rect = node.getBoundingClientRect()
      return [rect.left / innerWidth * 100, rect.top / innerHeight * 100,
        rect.width / innerWidth * 100, rect.height / innerHeight * 100]
    }
    root.getBoundingClientRect()
    return { hook: hook && hook.checkVisibility() && bounds(hook),
      overflow: hook && (hook.scrollWidth > hook.clientWidth || hook.scrollHeight > hook.clientHeight),
      obstacles: [...labels.querySelectorAll('div:not(.hook)'), ...(overlaySlot ? [portrait] : [])].map(bounds) }
  }
  return { canvas, compose }
}
