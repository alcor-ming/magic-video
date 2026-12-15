import {backdrop,cream,ease,ink,interpolate,palette,red,yellow} from './art.mjs'

const phase = (event,n) => ease((n-event.frame+1)/event.duration)

function strip(a,item,x,y,w,h,visible=true,required=true) {
  const {id,color,text} = item
  a.state.transforms.push({id,bounds:[x,y,w,h],color,visible})
  if (!visible) return
  a.paper(x,y,w,h,color,6)
  for (let i=0;i<3;i++) a.dot(x+28,y+h/2+(i-1)*21,6,'#48334a90')
  a.rect(x+54,y+7,3,h-14,'#40223745')
  a.text(id,text,x+w/2+21,y+h/2,50,ink,'strip',w-110,required)
}

function windowPress(a,spec,events,n,items) {
  const {paper,rect,pin,path,text} = a
  const cap = spec.capacity ?? 3
  const h = 440/cap
  paper(603,269,714,548,'#efb96c',27)
  rect(634,302,652,478,ink,15)
  for (const x of [620,1299]) for (const y of [286,794]) pin(x,y,'#878985')
  for (let j=0;j<cap;j++) rect(668,319+j*h,584,h-9,'#413743',10)
  paper(396,401,170,235,red,15)
  path('M603 494h-49v-24l-46 40 46 40v-23h49z',yellow)
  const count = events.reduce((sum,e)=>sum+phase(e,n),0)
  const missing = Math.max(0,Math.floor(count)-cap)
  a.state.missing = missing
  events.forEach((event,i)=>{
    const item = items.get(event.target)
    const slot = i-Math.max(0,count-cap)
    const expelled = ease(-slot)
    const arriving = phase(event,n)
    const x = 659 + (1-arriving)*160-expelled*272
    const y = 325+Math.max(0,slot)*h + 120*expelled
    strip(a,item,x,y,602,h-25,slot > -1,slot>=0 && arriving===1)
  })
  paper(1350,345,184,228,cream)
  rect(1369,363,146,127,ink,7)
  text('missing',String(missing),1442,425,80,yellow,'counter',138)
  path('M1398 529h84m-14 -15l15 15 -15 15',red,9)
  for (let i=0;i<Math.min(5,missing);i++) paper(390+i*5,541-i*8,131,50,items.get(events[i].target).color,4)
}

function drawer(a,events,n,items) {
  const {paper,rect,path,pin} = a
  let open = 0
  const stamps = new Map(), swept = new Set()
  const positions = new Map()
  for (const e of events) {
    const t = phase(e,n)
    if (e.action === 'open' || e.action === 'close') open += (Number(e.action==='open')-open)*t
    else if (e.action === 'stamp') stamps.set(e.target,t)
    else {
      const destinations = {store:[960,576],retrieve:[618,361],draw:[621,368],place:[960,395],sweep:[1633,355]}
      const from = positions.get(e.target) ?? [591,274]
      positions.set(e.target,interpolate(from,destinations[e.action],t))
      if (e.action === 'sweep' && t===1) swept.add(e.target)
    }
  }
  a.state.drawerOpen = open
  const y = 451+open*194
  paper(580,292,760,348,'#d48846',17)
  rect(613,325,694,265,'#572f34',8)
  path(`M615 383h690l48 ${y-383}H567Z`,'#824b39')
  path(`M615 383h690l25 ${y-383}H590Z`,'#472934')
  for (const [id,[cx,cy]] of positions) {
    const visible = !swept.has(id) && cy-64<y
    strip(a,items.get(id),cx-242,cy-64,484,128,visible,cy+30<y)
    const stamp = stamps.get(id)
    if (stamp && visible) {
      const r = 43*stamp
      a.dot(cx+186,cy,r,red)
      path(`M${cx+186-r*.5} ${cy}l${r*.35} ${r*.35} ${r*.67} ${-r*.77}`,cream,8)
    }
  }
  paper(563,y,794,145,'#efac5b',17)
  rect(867,y+36,186,69,ink,12)
  rect(882,y+40,156,34,yellow,9)
  for (const x of [603,1317]) pin(x,y+68,'#ac6540')

}

function cutter(a,events,n,items) {
  const {paper,path,rect,pin} = a
  paper(493,292,934,491,'#e0aa68',30)
  rect(523,323,874,429,'#6c4037',14)
  for (let i=0;i<35;i++) rect(548+i*24,687,3,i%5?20:45,cream)
  const last = events.at(-1)
  const t = last?.action==='cut' ? phase(last,n) : 0
  const offset = 112*ease((t-.5)*2)
  a.state.cut = t>=.5
  if (last) {
    const feed = events.findLast(e=>e.action==='insert' && e.target===last.target)
    const x = 614-180*(1-(feed?phase(feed,n):1))
    const item = items.get(last.target)
    strip(a,item,x,459,479,159)
    paper(x+479+offset,459+offset*.37,168,159,item.color,6)
    for (let j=0;j<7;j++) rect(x+478,463+j*22,4,14,ink)
  }
  const down = Math.sin(t*Math.PI)
  const y = 310+down*204
  const blade = 1350-down*256
  path(`M1080 294L${blade-15} ${y+173}l36 17L1127 300Z`,'#ded9c6')
  path(`M1103 299L${blade} ${y+191}`,ink,29)
  path(`M${blade-45*(1-down)} ${y+146}L${blade+41*(1-down)} ${y+230}`,red,44)
  pin(1104,299,yellow)
}

export function machine(a,spec,n) {
  backdrop(a,'desk')
  a.text('heading',spec.title,960,197,68,cream,'title',1030)
  const events = spec.events.filter(e=>e.frame<=n)
  const items = new Map(spec.strips.map((s,i)=>[s.id,{...s,color:s.color ?? palette[i%palette.length]}]))
  if (spec.mode==='window-extrude') windowPress(a,spec,events,n,items)
  else if (spec.mode==='drawer') drawer(a,events,n,items)
  else cutter(a,events,n,items)
  a.push('grain',{strength:1})
}
