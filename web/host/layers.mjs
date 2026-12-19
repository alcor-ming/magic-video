import { intersects, safeZoneFor, slots, subtitleRect } from '../stage3d-core/evaluate/frame.mjs'
import { assistOverlayStyle } from './assist-overlays.mjs'

const style = `
*{box-sizing:border-box}
body{margin:0;font-family:"PingFang SC","Microsoft YaHei",sans-serif;overflow:hidden}
main,canvas,#page,#labels,#page-svg,.mv-dom-page{position:absolute;inset:0;width:100%;height:100%}
.mv-dom-page{overflow:hidden;isolation:isolate}
.mv-dom-page[hidden]{display:none}
#page-svg>svg,#portrait>svg,.plate i>svg,#labels svg{position:absolute;inset:0;width:100%;height:100%}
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
#shell{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:hidden}
#shell .shell-card{position:absolute;display:block}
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
.type-proof{position:fixed;left:-200vw;top:0;white-space:pre;opacity:0;pointer-events:none}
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

const vw = px => `${px / 19.2}vw`

const bookmark = `
.brand.skinned{position:absolute;display:inline-flex;align-items:center;gap:${vw(14)};white-space:nowrap;
border:0;line-height:1;z-index:6;padding:0}
.brand.skinned .brand-emblem{position:absolute;object-fit:contain;z-index:2;pointer-events:none;
filter:drop-shadow(${vw(3)} ${vw(5)} ${vw(8)} #0a0e1c7a)}
.brand.skinned .brand-primary{font-size:${vw(30)};font-weight:900;letter-spacing:${vw(1)}}
.brand.skinned .brand-sep{width:${vw(8)};height:${vw(8)};transform:rotate(45deg);flex:none;display:inline-block}
.brand.skinned .brand-secondary{font-size:${vw(29)};font-weight:800;letter-spacing:${vw(.6)}}
.brand.skinned .brand-pill{padding:${vw(3)} ${vw(12)};border-radius:999px;font-size:${vw(26)};font-weight:900;line-height:1.1}
`

const hookStyle = `
.hook.skinned{max-width:none;padding:0;border:0;background:none;box-shadow:none;
height:3.6em;transform-origin:8% 23%;letter-spacing:-.05em;font-weight:900;line-height:1.16}
.hook.skinned .copy{position:absolute;left:1.21em;top:.65em;width:5.55em;height:2.32em;
display:flex;flex-direction:column;align-items:center;justify-content:center}
.hook.skinned .line{font-size:.96em}
.hook.skinned .accent{position:relative;color:var(--textAccent);isolation:isolate}
.hook.skinned .line:nth-child(2) .accent::before{content:"";position:absolute;z-index:-1;
left:-.04em;right:0;bottom:.06em;height:.24em;background:var(--brush,var(--textAccent));
opacity:var(--brushOpacity,.45);transform:rotate(-1deg);
clip-path:polygon(1% 14%,23% 6%,77% 8%,100% 0,99% 32%,100% 44%,98% 97%,57% 91%,12% 100%,0 88%)}
`

const hookArt = `<svg viewBox="0 0 726 360" aria-hidden="true">
  <defs>
    <linearGradient id="hook-paper" x2="0" y2="1">
      <stop stop-color="var(--paperTop)"/><stop offset=".56" stop-color="var(--paperMid)"/>
      <stop offset="1" stop-color="var(--paperBot)"/>
    </linearGradient>
    <linearGradient id="hook-spine" x2="0" y2="1">
      <stop stop-color="var(--spineTop)"/><stop offset="1" stop-color="var(--spineBot)"/>
    </linearGradient>
    <path id="hook-card" d="M47 36H663 Q669 36 669 42 A16 16 0 0 0 685 58
      Q689 71 698 71 Q704 71 704 77 V285 Q704 291 698 291 Q689 291 685 304
      A16 16 0 0 0 669 320 Q669 326 663 326 H47 Q41 326 41 320 A16 16 0 0 0 25 304
      Q21 291 12 291 Q6 291 6 285 V77 Q6 71 12 71 Q21 71 25 58 A16 16 0 0 0 41 42 Q41 36 47 36Z"/>
    <clipPath id="hook-cut"><use href="#hook-card"/></clipPath>
    <path id="hook-star" d="M0 -15 Q2 -3 12 0 Q2 3 0 15 Q-2 3 -12 0 Q-2 -3 0 -15Z"/>
    <g id="hook-scroll">
      <path d="M105 48 H650 Q657 48 659 55 Q663 66 674 68 Q677 78 687 81 Q692 82 692 88 V181
        M616 48 Q630 48 637 56 C649 69 662 58 654 54 Q650 52 650 57
        M692 125 Q692 113 684 104 C674 93 682 84 686 90 Q688 94 684 94"
        fill="none" stroke="var(--innerBorder)" stroke-width="2"/>
      <use href="#hook-star" transform="translate(665 82) scale(.8)" fill="var(--innerBorder)"/>
    </g>
  </defs>
  <g style="filter:drop-shadow(0 6px 5px color-mix(in srgb,var(--shadow,var(--textMain)) 24%,transparent))">
    <rect x="22" y="46" width="694" height="292" rx="24" transform="rotate(3 369 192)"
      fill="var(--backBg,var(--paperBot))" stroke="var(--backBorder,var(--innerBorder))" stroke-width="4"/>
    <use href="#hook-card" fill="url(#hook-paper)"/>
    <g clip-path="url(#hook-cut)">
      <path fill="url(#hook-spine)" d="M26 36H98V326H26Z"/>
      <path stroke="var(--paperMid)" stroke-opacity=".65" stroke-width="1.5" d="M33 36V326 M91 36V326"/>
    </g>
    <use href="#hook-card" fill="none" stroke="var(--outerBorder)" stroke-width="7"/>
    <use href="#hook-scroll"/><use href="#hook-scroll" transform="translate(0 362) scale(1 -1)"/>
    <path d="M105 48V314 M19 90V272" stroke="var(--innerBorder)" stroke-width="2"/>
    <g fill="var(--ornament,var(--paperTop))">
      <path d="M62 127L84 165 62 203 40 165Z M62 133L44 165 62 197 80 165Z" fill-rule="evenodd"/>
      <use href="#hook-star" transform="translate(62 165) scale(1.15 1.4)"/>
      <path d="M61 213H63V241H61Z M61 101H63V117H61Z"/>
    </g>
    <g fill="var(--ornamentDot,var(--paperMid))">
      <circle cx="62" cy="255" r="3"/><circle cx="62" cy="269" r="5"/><circle cx="62" cy="283" r="3"/>
    </g>
    <circle cx="62" cy="79" r="16" fill="var(--eyeletRing,var(--innerBorder))" stroke="var(--spineBot)" stroke-width="3"/>
    <circle cx="62" cy="79" r="10" fill="var(--textMain)" stroke="var(--paperTop)" stroke-width="2"/>
    <path d="M61 82 C52 52 29 49 33 23 C38 -11 93 5 76 44 Q65 65 64 81"
      fill="none" stroke="var(--cord,var(--innerBorder))" stroke-width="5" stroke-linecap="round"/>
    <path d="M60 81 C51 52 28 49 32 23 C37 -11 92 5 75 44 Q64 65 63 80"
      fill="none" stroke="var(--paperTop)" stroke-opacity=".45" stroke-width="1.4"/>
  </g>
</svg>`

function hookLine(parent, text, terms, second) {
  const line = element(parent, 'span')
  line.className = 'line'
  const matches = new Uint8Array(text.length)
  for (const term of terms ?? (second ? [text] : [])) {
    if (!term) continue
    for (let i = text.indexOf(term); i >= 0; i = text.indexOf(term, i + 1)) {
      matches.fill(1, i, i + term.length)
    }
  }
  for (let i = 0; i < text.length;) {
    const start = i, accent = matches[i]
    while (matches[i] === accent) i++
    const part = text.slice(start, i)
    if (accent) {
      const span = element(line, 'span')
      span.className = 'accent'
      span.textContent = part
    } else line.append(part)
  }
}

function dressHook(hook, skin, burst, frame) {
  const { anchor: [x, y] = [1068, 124], width = 726, rotateDeg = -1.1, accentTerms } = skin
  const [start, end] = burst?.span ?? [0, 1]
  const phase = burst ? (frame - start + .5) / (end - start) : 0
  const pulse = Math.sin(Math.PI * phase)
  const swing = Math.sin(2 * Math.PI * phase)
  const scale = 1 + .020 * pulse - .005 * Math.sin(3 * Math.PI * phase)
  const lines = hook.textContent.split(/\r\n?|\n/)
  hook.classList.add('skinned')
  Object.assign(hook.style, { left: vw(x), top: vw(y), width: vw(width), fontSize: vw(width / 7.26),
    color: skin.textMain,
    transform: `rotate(${rotateDeg + 2 * (swing + pulse)}deg) translateY(${.09 * pulse - .13 * swing}em) scale(${scale})` })
  for (const [key, value] of Object.entries(skin)) {
    if (key === 'brushOpacity' || typeof value === 'string' && value.startsWith('#')) {
      hook.style.setProperty('--' + key, value)
    }
  }
  hook.innerHTML = hookArt
  const copy = element(hook, 'span')
  copy.className = 'copy'
  lines.forEach((text, i) => hookLine(copy, text, accentTerms, i === 1))
  return lines.length > 2 || copy.scrollWidth > copy.clientWidth
}

const filigree = `
#caption .paper-line.skinned{border:0;padding:0 ${vw(55)};line-height:${vw(123)};border-radius:${vw(8)}}
#caption .plate.skinned{bottom:calc(100% - ${vw(14)});min-width:${vw(180)};height:${vw(66)};
justify-content:center;background:none;border:0;border-radius:0;box-shadow:none;padding:0 ${vw(40)};
border-image-slice:16 36 fill;border-image-width:${vw(16)} ${vw(36)};
font-size:${vw(40)};font-weight:900;letter-spacing:${vw(1)};line-height:1;
filter:drop-shadow(0 ${vw(5)} ${vw(8)} #2a1a1038) drop-shadow(${vw(3)} ${vw(4)} 0 #2a1a1029)}
.plate.skinned .name{position:relative;top:${vw(-1)};text-shadow:0 ${vw(1)} #fffcf5e6}
.plate.skinned .ornament{position:absolute;z-index:1;object-fit:contain;border:0;border-radius:0;background:none}
`

function frameImage({ plateBorder, plateAccent = '#c9a55c', plateBgTop = '#fffcf5',
  plateBgMid = '#f9eed8', plateBgBottom = '#f1e0be' }) {
  const image = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="64" viewBox="0 0 160 64">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${plateBgTop}"/><stop offset=".55" stop-color="${plateBgMid}"/>
      <stop offset="1" stop-color="${plateBgBottom}"/></linearGradient></defs>
    <path d="M24 4 H136 C138 11 143 17 151 20 Q157 25 157 32 Q157 39 151 44 C143 47 138 53 136 60 H24
      C22 53 17 47 9 44 Q3 39 3 32 Q3 25 9 20 C17 17 22 11 24 4 Z"
      fill="url(#g)" stroke="${plateBorder}" stroke-width="3.6" stroke-linejoin="round"/>
    <path d="M27 9.5 H133 C135.5 15.5 140 20.5 147 23.5 Q151 27.2 151 32 Q151 36.8 147 40.5
      C140 43.5 135.5 48.5 133 54.5 H27 C24.5 48.5 20 43.5 13 40.5 Q9 36.8 9 32 Q9 27.2 13 23.5
      C20 20.5 24.5 15.5 27 9.5 Z" fill="none" stroke="${plateAccent}" stroke-width="1.7" stroke-linejoin="round"/>
    <g fill="${plateAccent}"><circle cx="28" cy="15" r="1.7"/><circle cx="28" cy="49" r="1.7"/>
      <circle cx="132" cy="15" r="1.7"/><circle cx="132" cy="49" r="1.7"/>
      <path d="M13.5 32 L17.5 29.3 L21.5 32 L17.5 34.7 Z M138.5 32 L142.5 29.3 L146.5 32 L142.5 34.7 Z"/>
    </g></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(image)}")`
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

function dressBrand(plate, { text, skin }, icons) {
  const { emblem, radiusLeft = 10, radiusRight = 22, padLeft = emblem ? 66 : 28, padRight = 28 } = skin
  const shadows = [`inset 0 0 0 ${vw(2)} ${skin.innerBorder}`, `0 0 0 ${vw(3.5)} ${skin.outerBorder}`]
  if (skin.outerGlow) shadows.push(`0 0 0 ${vw(5.5)} ${skin.outerGlow}`)
  if (skin.shadow) shadows.push(`${vw(5)} ${vw(7)} 0 ${vw(4)} ${skin.shadow}`)
  plate.classList.add('skinned')
  Object.assign(plate.style, {
    height: vw(skin.height ?? 68),
    borderRadius: [radiusLeft, radiusRight, radiusRight, radiusLeft].map(vw).join(' '),
    padding: `0 ${vw(padRight)} 0 ${vw(padLeft)}`,
    background: `linear-gradient(180deg, ${skin.bgTop} 0%, ${skin.bgBottom} 100%)`,
    boxShadow: shadows.join(', ')
  })
  const image = emblem && icons?.get('brand.emblem')
  if (image) {
    image.className = 'brand-emblem'
    Object.assign(image.style, { width: vw(emblem.size), height: vw(emblem.size),
      left: vw(emblem.left), top: vw(emblem.top) })
    plate.append(image)
  }
  function part(role, content, color = skin.primaryColor) {
    const node = element(plate, 'span')
    node.className = 'brand-' + role
    node.textContent = content
    node.style.color = color
    return node
  }
  const [primary, ...rest] = text.split(/\s*·\s*/).filter(Boolean)
  const pill = rest.length > 1 || (rest.length === 1 && /^[A-Za-z0-9#.-]{1,6}$/.test(rest[0])) ? rest.pop() : null
  part('primary', primary)
  if (rest.length) {
    part('sep', '').style.backgroundColor = skin.separatorColor ?? skin.innerBorder
    part('secondary', rest.join(' · '), skin.secondaryColor ?? skin.primaryColor)
  }
  if (pill) {
    Object.assign(part('pill', pill, skin.pillColor ?? skin.primaryColor).style, {
      border: `${vw(2)} solid ${skin.pillBorder ?? skin.innerBorder}`, background: skin.pillBg ?? 'transparent'
    })
  }
  return image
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

function pauseLine(plan, n, id, side) {
  const turn = plan.speakerPlates.find(event => event.on <= n && n < event.off)
  let ref
  for (const line of plan.captions) {
    if (line.span[0] >= turn.off) break
    if (line.span[0] < turn.on || line.speakerId !== id || (line.side ?? plan.speakers[id]) !== side) continue
    if (line.span[0] > n) return ref ?? line
    ref = line
  }
  return ref
}

function dressPlate(plate, side, speaker, frame, image) {
  const { plateText, ornament } = speaker.captionSkin
  plate.classList.add('skinned')
  plate.style.borderImageSource = frame
  plate.style.color = plateText
  if (ornament) {
    const right = side === 'right'
    plate.style.paddingLeft = vw(right ? ornament.padFar : ornament.padNear)
    plate.style.paddingRight = vw(right ? ornament.padNear : ornament.padFar)
    image.className = 'ornament'
    Object.assign(image.style, { width: vw(ornament.width), height: vw(ornament.height), top: vw(ornament.top),
      [right ? 'left' : 'right']: '', [side]: vw(ornament.edgeOffset),
      transform: right && ornament.mirrorRight !== false ? 'scaleX(-1)' : '' })
    plate.append(image)
  }
  const name = element(plate, 'span')
  name.className = 'name'
  name.textContent = speaker.displayName ?? speaker.name
}

function drawCaption(root, plan, state, speakers, texts, icons, paper, frames) {
  const { caption, captionContext, speakerPlate } = state
  const id = plan.speakerPlates ? speakerPlate?.speakerId :
    !captionContext.hideSpeakerPlate && caption?.speakerId
  root.replaceChildren()
  const side = captionContext.speakerSide
  root.className = side ?? ''
  if (!caption && !id) return
  const skin = speakers[caption?.speakerId ?? id].captionSkin
  const strip = paper ? element(root, 'div') : root
  if (paper) strip.className = 'strip'
  let plate
  if (id) {
    plate = element(strip, 'span')
    plate.className = 'plate'
    const speaker = speakers[id]
    if (paper) {
      const remaining = 1 - (speakerPlate?.progress ?? 1)
      plate.style.opacity = speakerPlate?.opacity ?? 1
      const shift = skin ? vw(14 * remaining) : `${14 * remaining * plan.width / 1920}px`
      plate.style.transform = `translateY(${shift}) scale(${1 - .1 * remaining})`
      if (skin) dressPlate(plate, side, speaker, frames.get(id), icons.get(id + '.ornament'))
      else {
        plate.style.backgroundColor = speaker.background ?? ''
        plate.style.borderColor = speaker.accent ?? ''
        const icon = icons?.get(id + '.iconUri')
        if (icon) plate.append(icon)
        else avatar(element(plate, 'i'))
      }
    }
    if (!skin) plate.append(speaker.displayName ?? speaker.name)
  }
  const ref = caption ?? pauseLine(plan, state.n, id, side)
  const line = element(strip, 'span', caption ? 'line' : undefined)
  if (paper) {
    line.className = 'paper-line'
    line.style.display = 'block'
  }
  if (skin) {
    line.classList.add('skinned')
    line.style.background = skin.stripBg
    line.style.color = skin.textRead
    const inner = skin.stripInner ? `inset 0 0 0 ${vw(2)} ${skin.stripInner},` : ''
    line.style.boxShadow = `${inner}0 0 0 ${vw(5.5)} ${skin.stripBorder},
      ${vw(9)} ${vw(10)} 0 ${vw(5.5)} ${skin.stripShadow ?? '#00000059'}`
  }
  if (!caption) {
    line.style.visibility = 'hidden'
    line.setAttribute('aria-hidden', 'true')
  }
  if (ref.runs) {
    for (const run of ref.runs) {
      const glyph = element(line, 'span')
      glyph.textContent = run.text
      glyph.style.color = run.highlighted ? skin?.textRead ?? '#2a1a10' : skin?.textUnread ?? '#6b5a48'
    }
  } else line.textContent = texts[ref.text]
  if (ref.runs && line.offsetWidth > root.clientWidth) throw Error(`caption overflow at ${state.n}`)
  if (plate && skin) {
    const art = skin.ornament
    let inset = 16
    if (art) {
      const margin = (innerWidth - strip.getBoundingClientRect().width) * 960 / innerWidth
      inset = Math.max(inset, Math.ceil(Math.max(art.overhang, -art.edgeOffset) - margin))
    }
    plate.style[side] = vw(inset)
  }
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
  const enabled=gl.isEnabled(gl.SCISSOR_TEST)
  const scissor=gl.getParameter(gl.SCISSOR_BOX)
  const color=gl.getParameter(gl.COLOR_CLEAR_VALUE)
  gl.enable(gl.SCISSOR_TEST)
  let offset = 0
  for (const bit of `10${frame.toString(2).padStart(53, '0')}`) {
    gl.scissor(offset, gl.drawingBufferHeight - 10, 6, 10)
    gl.clearColor(+bit, +bit, +bit, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    offset += 6
  }
  if (!enabled) gl.disable(gl.SCISSOR_TEST)
  gl.scissor(...scissor)
  gl.clearColor(...color)
}

function applySafeZone(targets, zone) {
  const vars = {
    '--mv-safe-top': `${zone.top}%`,
    '--mv-safe-right': `${zone.right}%`,
    '--mv-safe-bottom': `${zone.bottom}%`,
    '--mv-safe-left': `${zone.left}%`,
    '--mv-safe-width': `${zone.width}%`,
    '--mv-safe-height': `${zone.height}%`,
    '--mv-subtitle-top': `${zone.subtitleTop}%`,
    '--mv-subtitle-height': `${zone.subtitleHeight}%`,
    '--mv-subtitle-inset': `${zone.subtitleInset}%`,
    '--mv-brand-bottom': `${zone.brandBottom}%`,
    '--mv-brand-right': `${zone.brandRight}%`,
    '--mv-shell-left': `${zone.shellLeft}%`,
    '--mv-shell-right': `${zone.shellRight}%`,
    '--mv-shell-top': `${zone.shellTop}%`,
    '--mv-shell-bottom': `${zone.shellBottom}%`
  }
  for (const target of targets) {
    for (const [name, value] of Object.entries(vars)) target.style.setProperty(name, value)
  }
}

export function layers(root, plan, resources, diagnostics, icons) {
  const paper = Boolean(icons || plan.speakerPlates)
  const hasOverlays = Boolean(plan.stage.overlays?.length)
  element(document.head, 'style').textContent = style + (icons ? theatre : '') + (paper ? karaoke + filigree : '') +
    (resources.brand?.skin ? bookmark : '') + (resources.hookSkin ? hookStyle : '') +
    (hasOverlays ? assistOverlayStyle : '')
  const canvas = element(root, 'canvas')
  canvas.width = plan.width
  canvas.height = plan.height
  const page = element(root, 'section', 'page')
  const pageSvg = element(page, 'div', 'page-svg')
  pageSvg.hidden = true
  const pageDiag = element(page, 'div', 'page-diag')
  pageDiag.hidden = true
  const assistOverlays = element(root, 'section', 'assist-overlays')
  assistOverlays.hidden = true
  const portrait = element(root, 'aside', 'portrait')
  const shellLayer = element(root, 'section', 'shell')
  shellLayer.hidden = true
  let lastSafeZoneKey = ''
  const { speakers = resources, texts = resources, brand } = resources
  const frames = new Map()
  for (const [id, speaker] of Object.entries(speakers)) {
    if (speaker.captionSkin) frames.set(id, frameImage(speaker.captionSkin))
  }
  function bounds(node, art) {
    let { left, top, width, height } = node.getBoundingClientRect()
    if (art) {
      const rect = art.getBoundingClientRect()
      const right = Math.max(left + width, rect.right)
      const bottom = Math.max(top + height, rect.bottom)
      left = Math.min(left, rect.left)
      top = Math.min(top, rect.top)
      width = right - left
      height = bottom - top
    }
    return [left / innerWidth * 100, top / innerHeight * 100, width / innerWidth * 100, height / innerHeight * 100]
  }
  let brandRect
  if (brand) {
    const plate = element(root, 'div')
    plate.className = 'brand'
    const anchor = brand.anchor ?? (brand.skin ? [72, 46] : null)
    if (anchor) {
      plate.style.left = anchor[0]/19.2+'%'
      plate.style.top = anchor[1]/10.8+'%'
    }
    let emblem
    if (brand.skin) emblem = dressBrand(plate, brand, icons)
    else {
      for (const color of brand.dots) element(plate, 'i').style.backgroundColor = color
      plate.append(brand.text)
    }
    brandRect = bounds(plate, emblem)
    if (brandRect[0]<0 || brandRect[1]<0 || brandRect[1]+brandRect[3]>81 || brandRect[0] + brandRect[2] > 98) throw Error('brand overflow')
  }
  const labels = element(root, 'section', 'labels')
  // Keep rotated hook antialiasing on the same layer before and after a texture cut.
  if (resources.pages && Object.values(resources.pages).some(p=>p.type)) labels.style.willChange = 'transform'
  const caption = plan.captions.length ? element(root, 'div', 'caption') : null
  caption?.setAttribute('role', 'status')
  function compose(state, { textured = Boolean(state.page?.texts && state.page?.channel !== 'dom'), domPage = false, domInstance = null, shellCards = [], beforeMeasure = null } = {}) {
    const { n, overlaySlot, primarySurface } = state
    const isPage = primarySurface.kind === 'Page'
    const safeZone = safeZoneFor(state, brandRect)
    const safeKey = `${safeZone.top}|${safeZone.right}|${safeZone.bottom}|${safeZone.left}|${safeZone.shellLeft}|${safeZone.shellRight}`
    if (safeKey !== lastSafeZoneKey) {
      applySafeZone([root, page, assistOverlays], safeZone)
      lastSafeZoneKey = safeKey
    }
    if (isPage) assistOverlays.hidden = true
    const showDom = isPage && domPage && !state.transition?.faces
    const showLegacySvg = isPage && !textured && !domPage && !state.transition?.faces
    canvas.hidden = isPage && !textured && !state.transition?.faces
    page.hidden = !showDom && !showLegacySvg
    pageSvg.hidden = !showLegacySvg
    pageSvg.replaceChildren()
    pageDiag.hidden = !(diagnostics && (showDom || showLegacySvg))
    pageDiag.replaceChildren()
    if (!showDom) {
      for (const node of page.querySelectorAll(':scope > .mv-dom-page')) node.hidden = true
    }
    if (showLegacySvg) {
      svg(pageSvg, state.page.pagePrimitives, '0 0 1920 1080')
      if (icons) pageSvg.querySelector('svg').setAttribute('preserveAspectRatio', 'none')
    }
    if (diagnostics && (showDom || showLegacySvg)) stamp(pageDiag, n, 1)
    portrait.hidden = !overlaySlot
    portrait.replaceChildren()
    if (overlaySlot) portraitIcon(portrait, overlaySlot, speakers, icons)
    if (shellCards.length) {
      shellLayer.replaceChildren()
      shellLayer.hidden = false
      for (const card of shellCards) {
        const node = card.img
        node.className = 'shell-card'
        node.dataset.side = card.side
        node.dataset.speaker = card.speakerId
        Object.assign(node.style, {
          left: `${card.x}px`, top: `${card.y}px`, width: `${card.width}px`, height: `${card.height}px`
        })
        shellLayer.append(node)
      }
    } else if (!shellLayer.hidden || shellLayer.childElementCount) {
      shellLayer.replaceChildren()
      shellLayer.hidden = true
    }
    labels.replaceChildren()
    if (textured && diagnostics) stamp(labels,n,1)
    for (const label of textured ? state.labels.filter(l => l.role === 'hook') : state.labels) {
      const node = element(labels, 'div')
      node.className = label.role
      if (label.top !== undefined) node.style.top = `${label.top}%`
      node.textContent = isPage ? label.text : texts[label.text]
    }
    if (diagnostics) stamp(labels, n, 2)
    if (caption) {
      drawCaption(caption, plan, state, speakers, texts, icons, paper, frames)
      if (diagnostics) stamp(caption, n, 3)
    }
    const hook = labels.querySelector('.hook')
    const burst = state.beats?.find(b=>b.action==='hook-burst' || b.intent==='hook-burst')
    let overflow = false
    if (hook && resources.hookSkin) overflow = dressHook(hook, resources.hookSkin, burst, n)
    else if (hook && burst) {
      const [start,end] = burst.span
      const kick = Math.sin(Math.PI*(n-start+.5)/(end-start))
      hook.style.transform = `rotate(${-2+3*kick}deg) translateY(${-9*kick}px)`
    }
    beforeMeasure?.(safeZone)
    const blockers = [...labels.querySelectorAll('div:not(.hook)')].map(node => ({ id: node.className, rect: bounds(node) }))
    if (brandRect) blockers.push({ id: 'brand', rect: brandRect })
    const proofEntries = textured ? [...state.page.texts] : []
    for (const member of state.shell ?? []) {
      blockers.push({ id: member.side, rect: member.rect })
      proofEntries.push({ source: speakers[member.speakerId].displayName, size: 35, weight: 700 })
    }
    const areas = []
    if (isPage && caption) {
      for (const node of caption.querySelectorAll('.plate,.ornament')) {
        const area = bounds(node)
        if ((state.shell || node.matches('.skinned,.ornament')) &&
            state.page.protectedRects.some(rect => intersects(rect, area))) throw Error('page plate collision at '+n)
        areas.push(area)
      }
    }
    if (showDom && domInstance) {
      const reservedAreas = [...(domInstance.inputs?.reserved ?? []), subtitleRect, ...blockers.map(b => b.rect)]
      if (overlaySlot) reservedAreas.push(bounds(portrait))
      domInstance.measureDom(state, { reserved: reservedAreas, captionAreas: areas, frame: n })
      for (const { bounds: rect, readIntent, role } of state.page?.texts ?? []) {
        if (readIntent === 'required') blockers.push({ id: role, rect })
      }
    }
    if (proofEntries.length && Object.keys(resources.fonts).length) {
      // CDP verifies glyph coverage for rasterized page text and top-level shell nameplates.
      for (const { source, size, weight } of proofEntries) {
        const probe = element(labels, 'span')
        probe.className = 'type-proof'
        probe.setAttribute('aria-hidden', 'true')
        probe.style.fontSize = size + 'px'
        probe.style.fontWeight = weight
        probe.textContent = source
      }
    }
    if (isPage && !showDom && state.page?.texts?.length) {
      areas.push(subtitleRect, ...blockers.map(b => b.rect))
      if (overlaySlot) areas.push(bounds(portrait))
      for (const { bounds: rect, readIntent, role } of state.page.texts) {
        if (readIntent !== 'required') continue
        if (areas.some(other => intersects(rect, other))) throw Error('page text overlaps at ' + n)
        areas.push(rect)
        blockers.push({ id: role, rect })
      }
    }
    if (overlaySlot) blockers.push({id:'portrait',rect:bounds(portrait)})
    root.getBoundingClientRect()
    return { hook: hook && hook.checkVisibility() && bounds(hook),
      overflow: hook && (overflow || hook.scrollWidth > hook.clientWidth || hook.scrollHeight > hook.clientHeight),
      blockers, obstacles: blockers.map(b => b.rect), safeZone }
  }
  return { canvas, page, assistOverlays, compose, brandRect }
}
