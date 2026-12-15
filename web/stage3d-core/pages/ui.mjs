import {backdrop,cream,ease,ink,interpolate,mint,palette,red,yellow} from './art.mjs'

export function simulation(a,spec,n) {
  const {rect,paper,path,text,push,state} = a
  backdrop(a,'desk')
  paper(400,146,1120,654,cream,25)
  rect(400,146,1120,100,ink,21)
  rect(400,216,1120,32,ink)
  for (const i of [0,1,2]) a.dot(459+i*35,196,11,[red,yellow,mint][i])
  text('heading',spec.title,917,196,49,cream,'title',665)
  rect(1267,164,219,64,red,11)
  text('simulation','SIM',1377,196,46,cream,'simulation',190)
  const nodes = new Map(spec.nodes.map(row=>[row.id,{...row,hidden:row.kind==='toast'}]))
  let offset = 0, cursor = [1410,726], pressed = false
  const history = []
  for (const e of spec.events) {
    if (e.frame>n) break
    const row = nodes.get(e.target)
    const [x,y,w,h] = row.bounds
    const t = ease((n-e.frame+1)/e.duration)
    if (e.action==='scroll') offset += e.dy*t
    if (e.action==='undo') {
      const previous = history.pop()
      if (previous) nodes.set(previous.id,previous)
    } else if (!['point','scroll'].includes(e.action)) {
      history.push({...row})
      if (e.action==='input') row.text = e.text
      if (e.action==='click') row.selected = !row.selected
      if (e.action==='error') {
        row.error = true
        row.hidden = false
        if (e.text) row.text = e.text
      }
      if (e.action==='retry') {
        row.error = false
        row.hidden = row.kind==='toast'
      }
    }
    cursor = interpolate(cursor,[x+w-41,y+h/2+offset],t)
    pressed = e.action==='click' && n-e.frame<e.duration
  }
  state.simulated = true
  state.cursor = {point:cursor,pressed,offset}
  push('clip',{x:407,y:249,w:1106,h:544})
  for (const row of nodes.values()) {
    const {id,text:copy,kind,color,hidden,selected,error} = row
    const [x,top,w,h] = row.bounds, y = top+offset
    state.transforms.push({id,bounds:[x,y,w,h],hidden,selected,error})
    if (hidden || y+h<249 || y>793) continue
    if (x<407 || x+w>1513) throw Error('sim-ui node overflow')
    const fill = error ? red : selected ? yellow : color ?? palette[['card','chat','setting','input','toast'].indexOf(kind)]
    if (kind==='chat') path(`M${x+14} ${y+12}l-39 21 43 22z`,fill)
    paper(x,y,w,h,fill,16)
    if (kind==='setting') {
      rect(x+w-104,y+h/2-24,81,48,ink,24)
      a.dot(x+w-(selected?48:79),y+h/2,17,cream)
    }
    if (kind==='input') rect(x+24,y+18,5,h-36,ink)
    text(id,copy,x+w/2-(kind==='setting'?45:0),y+h/2,46,error?cream:ink,kind,w-132,y>=249 && y+h<=793)
  }
  const [x,y] = cursor
  if (pressed) a.dot(x,y,37,'#e74d3688')
  const arrow = `M${x} ${y}l12 69 16 -20 18 32 17 -10 -18 -31 27 -2z`
  path(arrow,ink,11)
  path(arrow,cream)
  push('restore')
  push('grain',{strength:1})
}
