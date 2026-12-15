import {sample} from '../evaluate/frame.mjs'
import {backdrop,cream,ink,mint,palette,percent,red,yellow} from './art.mjs'

function edge([x,y,w,h],[u,v,r,s]) {
  const dx = u+r/2-x-w/2, dy = v+s/2-y-h/2
  const t = .5/Math.max(Math.abs(dx)/w,Math.abs(dy)/h)
  return [x+w/2+dx*t,y+h/2+dy*t]
}

export function board(a,spec,n) {
  const {path,paper,text,pin,state} = a
  const cork = spec.board === 'cork'
  backdrop(a,spec.board ?? 'chalkboard')
  paper(496,84,928,127,cream,4)
  path('M466 91l163 -28 6 43 -158 24z','#e6b65ec4')
  path('M1291 68l157 24 -5 41 -159 -26z','#edb864d1')
  text('heading',spec.title,960,148,72,ink,'title',880)
  path('M176 376q50 -80 94 -79l-28 -12m28 12l-15 31M1605 268l14 44m18 -35l-47 23',cream,6)
  path('M1553 408l37 -17 -12 46 51 -23',yellow,8)
  const items = spec.nodes.map(({id,keys,color},i)=>({id,color:color ?? palette[i%palette.length],bounds:sample(keys,n,k=>k.bounds)}))
  const lookup = new Map(items.map(item=>[item.id,item.bounds]))
  state.transforms.push(...items)
  for (const link of spec.links ?? []) {
    const left = lookup.get(link.from), right = lookup.get(link.to)
    const [x,y] = edge(left,right), [u,v] = edge(right,left)
    if (!Number.isFinite(x+y+u+v)) continue
    const angle = Math.atan2(v-y,u-x)
    const tip = t => [u-28*Math.cos(angle+t),v-28*Math.sin(angle+t)]
    const line = `M${x} ${y}L${u} ${v} M${tip(-.48)}L${u} ${v} ${tip(.48)}`
    path(line,'#271a2199',14)
    path(line,cork?'#fffae5':yellow,8)
    state.transforms.push({...link,start:[x,y],end:[u,v]})
  }
  for (const [i,{id,bounds,color}] of items.entries()) {
    const [x,y,w,h] = bounds
    state.protectedRects.push(percent(bounds))
    paper(x,y,w,h,color)
    path(`M${x+w-32} ${y+h}l32 -32v32z`,'#492c366e')
    path(`M${x+w-32} ${y+h}v-32h32z`,cream)
    pin(x+w/2,y+5)
    text(id,spec.nodes[i].text,x+w/2,y+h/2,54,ink,'model',w-30)
  }
  path('M444 815Q936 840 1474 810',cork?ink:mint,4)
  items.forEach(({color},i)=>a.dot(960+(i-(items.length-1)/2)*44,795,10,color))
}

export function saveCard(a,spec) {
  const {rect,paper,path,push,text,pin} = a
  if (spec.points?.length>3) throw Error('save-card points')
  rect(0,0,1920,1080,'#193e41')
  for (let i=0;i<24;i++) {
    const p = j => [960+1400*Math.cos(j*.262),537+1400*Math.sin(j*.262)]
    path(`M960 537L${p(i)} ${p(i+.44)}Z`,'#32605a66')
  }
  push('translate',{x:0,y:0})
  paper(387,134,1146,691,'#b84636',20)
  paper(373,112,1174,699,cream,18)
  rect(403,143,1114,638,'#f4dfb8',12)
  rect(409,149,1102,626,cream,10)
  path('M328 150l240 -104 17 60 -225 103zM1328 66l243 60 -14 59 -245 -59Z','#e7b14bbd')
  for (const x of [493,1427]) pin(x,126)
  const points = spec.points ?? []
  const top = points.length ? 279 : 452
  path(`M455 ${top+36}l985 -12 21 62 -995 10Z`,yellow)
  text('conclusion',spec.title,960,top,116,ink,'conclusion',1040)
  if (a.state.texts[0].bounds[3] < 7) throw Error('save-card conclusion below 7%')
  points.forEach((line,i)=>{
    const y = 565 + (i-(points.length-1)/2)*116
    a.dot(539,y,35,[red,'#126c68',ink][i])
    path(`M524 ${y}l10 10 22 -25`,cream,8)
    text('point-'+i,line,1013,y,72,ink,'point',812)
  })
  path('M1379 812l166 -155v155z','#e6b074')
  path('M1379 812l13 -142 153 -13z','#efce8c')
  push('restore')
  push('grain',{strength:1})
}
