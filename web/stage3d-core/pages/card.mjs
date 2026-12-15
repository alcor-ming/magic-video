export function cardPage(a, spec, frame, {brand,shell}) {
  const { cards } = spec
  const labels = a.state.labels
  function rect(x, y, width, height, fill, rx = 0, opacity = 1) {
    a.push('alpha',{value:opacity})
    a.rect(x,y,width,height,fill,rx)
  }
  function label(text, x, y, width, size, color, opacity = 1, weight = 800) {
    if (!text) return
    a.push('alpha',{value:opacity})
    for (const line of text.split('\n')) {
      a.text('card-'+labels.length,line,x+width/2,y+size*.61,size,color,'card-text',width,true,weight)
      y += size*1.23
    }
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
  const margin = shell ? 366 : 110
  const width = (1948-2*margin) / columns - 28
  const height = (shell ? 445 : 500) / rows - 26
  cards.forEach((card, index) => {
    const t = Math.max(0, Math.min(1, (frame - (card.enterFrame ?? index * 6) + 1) / 12))
    if (!t) return
    const opacity = 1 - (1 - t) ** 3
    const x = margin + index % columns * (width + 28)
    const y = 316 + Math.floor(index / columns) * (height + 26) + (1 - opacity) * 38
    const accent = card.accent ?? '#944137'
    rect(x, y + 10, width, height, '#e3cba8', 32, opacity)
    rect(x, y, width, height, '#fffaf0', 32, opacity)
    rect(x + width / 2 - 54, y, 108, 11, accent, 6, opacity)
    if (rows === 1) {
      rect(x + width / 2 - 48, y + 46, 96, 96, accent, 48, opacity)
      label(String(index + 1).padStart(2, '0'), x, y + 66, width, 45, '#fffaf0', opacity)
    }
    label(card.title, x + 24, y + (rows === 1 ? 180 : 26), width - 48, 54, '#392332', opacity)
    label(card.body, x + 34, y + (rows === 1 ? 282 : 104), width - 68, 41, '#60483e', opacity, 600)
  })
  a.state.protectedRects.push([23,3,54,24],shell ? [19,29,62,44] : [5,29,90,49])
}

// Keep the public lantern vector fixture usable with an opt-in shell.
export function cutaway(a,spec,frame) {
  const source = spec.evaluate(frame,{reserved:[]})
  a.rect(0,0,1920,1080,'#fcf0d5')
  for (const item of source.pagePrimitives) {
    const {type,cx,cy,rx,ry,fill} = item
    a.push('alpha',{value:item.opacity ?? 1})
    if (type==='ellipse') a.path(`M${cx-rx} ${cy}a${rx} ${ry} 0 1 1 ${2*rx} 0a${rx} ${ry} 0 1 1 ${-2*rx} 0`,fill)
    if (type==='circle') a.dot(cx,cy,item.r,fill)
    if (type==='rect') a.rect(item.x,item.y,item.width,item.height,fill,rx)
    if (type==='path') a.path(item.d,item.stroke,item['stroke-width'])
  }
  for (const label of source.labels) {
    const [x,y,size] = {cutaway:[960,90,67],paper:[340,345,54],wick:[1550,label.top*10.8+30,54]}[label.role]
    a.text(label.role,label.text,x,y,size,'#552d27',label.role)
  }
  a.state.protectedRects.push(...source.protectedRects)
}
