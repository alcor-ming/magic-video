export const ink = '#282638', cream = '#fff4d7', yellow = '#ffca54', red = '#dd5544', mint = '#80d9c3'
export const palette = [yellow,mint,'#ff8970','#b6b0ef','#9fc9f3']
export const ease = t => (t = Math.max(0,Math.min(1,t)), t*t*(3-2*t))
export const percent = ([x,y,w,h]) => [x/19.2,y/10.8,w/19.2,h/10.8]
export const interpolate = (a,b,t) => a.map((v,i)=>v+(b[i]-v)*t)

export function drawing(measure,family,span,spec) {
  const pagePrimitives = [], texts = [], transforms = [], labels = []
  const state = {pagePrimitives,texts,transforms,labels,protectedRects:[...(spec.protectedRects ?? [])],
    evidenceRefs:[],assetUses:[]}
  const push = (type,props) => pagePrimitives.push({type,...props})
  const rect = (x,y,w,h,color,r=0) => push('rect',{x,y,w,h,r,color})
  const dot = (x,y,r,color) => push('dot',{x,y,r,color})
  const path = (d,color,line=0) => push('path',{d,color,line})
  function paper(x,y,w,h,color,r=9) {
    rect(x+6,y+13,w,h,'#1c142345',r)
    rect(x,y+6,w,h,'#533437',r)
    rect(x,y,w,h,color,r)
    rect(x+r,y+2,w-2*r,3,'#ffffff68')
  }
  function pin(x,y,color=red) {
    dot(x+3,y+7,13,'#3d1c205c')
    dot(x,y+3,12,ink)
    dot(x,y,12,color)
    dot(x-3,y-4,4,'#ffffffb0')
  }
  function text(textId,source,x,y,size,color=ink,role='label',max=1700,required=true,weight=700) {
    if (!source) return
    const font = weight+' '+size+'px '+family
    measure.font = font
    const metrics = measure.measureText(source)
    const w = Math.max(metrics.width,metrics.actualBoundingBoxLeft+metrics.actualBoundingBoxRight)
    const ascent = metrics.actualBoundingBoxAscent, descent = metrics.actualBoundingBoxDescent
    const h = ascent+descent
    const bounds = percent([x-w/2,y-h/2,w,h])
    if (w > max || x-w/2 < 0 || x+w/2 > 1920 || y-h/2 < 0 || y+h/2 > 1080) {
      throw Error(`page text overflow: ${textId} (${w} > ${max})`)
    }
    texts.push({textId,source,role,span,bounds,readIntent:required?'required':'illustrative',size,weight})
    labels.push({text:source,role})
    push('text',{source,x,y:y+(ascent-descent)/2,color,font})
  }
  return {state,push,rect,dot,path,paper,pin,text}
}

export function backdrop(a,kind) {
  const {rect,path,push} = a
  const chalk = kind === 'chalkboard', cork = kind === 'cork'
  rect(0,0,1920,1080,chalk?'#154945':cork?'#c1824c':'#9e4c37')
  if (chalk || cork) {
    for (let x=60;x<1920;x+=90) path(`M${x} 0l2 1080`,'#fff5cc1e',2)
    for (let y=30;y<1080;y+=90) path(`M0 ${y}q900 4 1920 0`,'#fff5cc1e',2)
    rect(0,0,1920,23,'#683e30')
    rect(0,0,1920,13,'#d49a55')
    rect(0,1040,1920,40,'#683e30')
    rect(0,1040,1920,10,'#e3ab69')
    rect(1550,1024,113,16,cream,4)
    rect(1680,1024,61,16,yellow,4)
  } else {
    for (let y=0;y<1080;y+=135) {
      rect(0,y,1920,131,y%2?'#b86542':'#c17249')
      rect(0,y,1920,5,'#ea945e')
      for (let j=0;j<8;j++) path(`M0 ${y+j*16}q570 ${j*4} 930 0t990 2`,'#69382326',3)
    }
    a.paper(285,103,1350,820,'#234d4b',32)
    for (let x=330;x<1600;x+=46) rect(x,136,2,745,'#ffffff12')
    for (let y=140;y<893;y+=46) rect(318,y,1280,2,'#ffffff12')
    for (let x=346;x<1590;x+=23) rect(x,859,2,x%5?11:23,'#f5f1bb91')
  }
  push('grain',{strength:cork?2:1})
}

export function raster(ctx,state,width,height,tile) {
  ctx.reset()
  ctx.scale(width/1920,height/1080)
  ctx.lineJoin = ctx.lineCap = 'round'
  ctx.textAlign = 'center'
  for (const item of state.pagePrimitives) {
    const {type,x,y,w,h,r,color} = item
    ctx.fillStyle = color ?? ink
    if (type === 'rect') {
      ctx.beginPath()
      ctx.roundRect(x,y,w,h,r)
      ctx.fill()
    } else if (type === 'dot') {
      ctx.beginPath()
      ctx.arc(x,y,r,0,2*Math.PI)
      ctx.fill()
    } else if (type === 'path') {
      const p = new Path2D(item.d)
      if (item.line) {
        ctx.lineWidth = item.line
        ctx.strokeStyle = color
        ctx.stroke(p)
      } else ctx.fill(p)
    } else if (type === 'text') {
      ctx.font = item.font
      ctx.fillText(item.source,x,y)
    } else if (type === 'grain') {
      ctx.save()
      ctx.scale(item.strength,item.strength)
      ctx.fillStyle = ctx.createPattern(tile,'repeat')
      ctx.fillRect(0,0,1920,1080)
      ctx.restore()
    } else if (type === 'translate') {
      ctx.save()
      ctx.translate(x,y)
    } else if (type === 'clip') {
      ctx.save()
      ctx.beginPath()
      ctx.rect(x,y,w,h)
      ctx.clip()
    } else if (type === 'alpha') ctx.globalAlpha = item.value
    else if (type === 'restore') ctx.restore()
    else throw Error('unknown primitive')
  }
}

export function fibers() {
  const tile = new OffscreenCanvas(257,257)
  const ctx = tile.getContext('2d',{willReadFrequently:true})
  let seed = 417
  const next = () => (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  for (let i=0;i<13000;i++) {
    ctx.fillStyle = next()<.5 ? '#36181927' : '#fff6c324'
    ctx.fillRect(next()*257,next()*257,next()*3,next()*2)
  }
  return tile
}
