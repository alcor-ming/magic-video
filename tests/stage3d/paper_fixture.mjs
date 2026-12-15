import { execFileSync } from 'node:child_process'
import { crc32,deflateSync } from 'node:zlib'
import { bundle } from '../../web/build/bundle.mjs'
import { preparePaperBundle } from '../../web/stage3d-core/compile/node.mjs'
import { settings } from '../../web/stage3d-core/camera/optics.mjs'

export function png(width,height,pixels,type=6) {
  function chunk(name,data) {
    const buf = Buffer.alloc(data.length+12)
    buf.writeUInt32BE(data.length)
    buf.write(name,4)
    buf.set(data,8)
    buf.writeUInt32BE(crc32(buf.subarray(4,-4)),buf.length-4)
    return buf
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height,4)
  header[8]=8; header[9]=type
  const stride = width*({0:1,2:3,4:2,6:4}[type])
  const raw = Buffer.alloc(height*(stride+1))
  for (let y=0; y<height; y++) raw.set(pixels.subarray(y*stride,(y+1)*stride),y*(stride+1)+1)
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),
    chunk('IEND',Buffer.alloc(0))])
}

const uri = name=>'asset://work/'+name
const ink=0x352039, cream=0xffe3af, peach=0xeab18c, gold=0xe8a343, red=0xb3413f, teal=0x1d686b
function assets() {
  const result = {}
  function draw(name,w,h,paint,type=6) {
    const pixels = new Uint8Array(w*h*(type===0 ? 1 : 4))
    for (let y=0,i=0; y<h; y++) for (let x=0; x<w; x++) {
      const value=paint(x,y)
      if (type===0) pixels[i++]=value
      else {
        pixels[i++]=value>>16; pixels[i++]=value>>8; pixels[i++]=value; pixels[i++]=value==null ? 0 : 255
      }
    }
    result[uri(name)] = {kind:'png',base64:png(w,h,pixels,type).toString('base64')}
  }
  draw('room',960,540,(x,y)=>{
    const u = x%240, v = y%135
    if (u<5 || v<5) return 0x723749
    if (u<8 || v<7) return gold
    if (x>=480) {
      if (y>270) return (x%35<3 ? 0x945442 : 0xc68252)
      if (x>514 && x<822 && y>151 && y<254) {
        if (x<522 || x>814 || y<159 || y>246) return 0xa7623d
        if (x%56<38 && y>179 && y<221) return x%112<56 ? cream : 0xd9dc95
        return 0xd99654
      }
      return 0xffdfb5
    }
    if (Math.hypot(x-383,y-198)<49) return 0xffd181
    if (y>272+44*Math.cos(x*.025)) return 0x205562
    if (y>246+33*Math.sin(.037*x)) return 0x39838a
    if ((x+2*y)%310<75 && y%47<3) return cream
    return 0x77a6aa
  })
  draw('rail',960,540,(x,y)=>x<32 || x>927 ? (x%13<3 ? gold : red) : null)
  draw('window',512,512,(x,y)=>x%81<6 || y%100<6 ? 150 : 255,0)
  draw('stand',330,220,(x,y)=>{
    if (x<10 || x>=320 || y<10 || y>=210) return null
    const d=Math.abs(x-165)
    if (y<20 || y===49 || y===50) return gold
    if (y<54) return d%32<5 ? 0xeaa44f : red
    if (d>142 || d<111) return null
    return d>134 || y>195 ? ink : 0x9b4232
  })
  draw('host',400,800,(x,y)=>{
    const u=x-200, a=Math.abs(u)
    const oval=(rx,ry,cx,cy)=>((u-cx)/rx)**2+((y-cy)/ry)**2<=1
    if (oval(76,70,0,90)) return y<55 ? teal : red
    if (oval(175,161,0,209)) {
      if (oval(147,131,0,222) && y>143+21*Math.cos(u*.036)) {
        if (oval(18,25,u<0?-56:56,223)) return Math.abs(a-52)<6 && y<219 ? cream : ink
        if (oval(22,10,u<0?-92:92,260)) return 0xda7962
        if (a<25 && Math.abs(y-291+u*u*.018)<4) return 0x993d43
        if (a<74 && a>37 && Math.abs(y-182+.13*a)<4) return ink
        return peach
      }
      if (oval(23,24,119,135)) return gold
      if (y<113 && y>97) return red
      if (a<117 && y<129 && Math.abs(y-88-u*u*.003)<3) return 0x62394c
      return ink
    }
    if (y>172 && y<360 && a<183 && a>148 && (a<170 || a%7<4)) return ink
    if (oval(69,108,0,456) && y<404) return cream
    if (y>340 && y<668 && a<100+(y-340)*.239) {
      if (y<421 && Math.abs(u-(y-387)*1.5)<17) return cream
      if (y>433 && y<484 && a<14) return Math.hypot(a,y-458)<10 ? gold : teal
      if (y>487 && y<540) return a<26 ? gold : red
      if (y>622 && y<646) return gold
      if (Math.abs(a-86)+Math.abs(y-582)<24) return Math.abs(a-86)+Math.abs(y-582)<14 ? red : cream
      return teal
    }
    if (y>385 && y<550 && a>=115 && a<190 && !(a>139 && a<168 && y>437 && y<479)) return y<413 ? red : teal
    if (y>=668 && y<780 && a>36 && a<(y>744?127:98)) return y>737 ? ink : red
    return null
  })
  for (const [name,open] of [['half',8],['open',18]]) {
    draw(name,200,160,(x,y)=>{
      const d=Math.abs(x-100)
      if (d>34 || y<97 || y>140) return null
      return ((x-100)/28)**2+((y-113)/open)**2<1 ? y>119 ? red : ink : peach
    })
  }
  for (const [name,open] of [['blink',11],['closed',2]]) draw(name,200,160,(x,y)=>{
    const d=Math.abs(x-100)-56
    if (Math.abs(d)>20 || Math.abs(y-51)>26) return null
    return Math.abs(y-51)<open ? ink : peach
  })
  draw('blush',200,160,(x,y)=>Math.hypot(Math.abs(x-100)-78,y-89)<15 ? 0xd76959 : null)
  for (const side of ['sign','back']) draw(side,288,200,(x,y)=>{
    if (x<10 || x>=278 || y<10 || y>=190 || Math.hypot(x-43,y-47)<12) return null
    if (x<21 || x>=267 || y<21 || y>=179) return gold
    if (side==='back') return x>196 || (x>100 && (y<50 || Math.abs(y-100)<14)) ? cream : teal
    const d=Math.hypot(x-144,y-100)
    if (d<51) return d<39 ? gold : cream
    return red
  })
  return result
}

// Original 5x7 capitals in the existing synthetic TrueType fixture, no system font dependency.
const font = String.raw`
from tests.admission.font_fixture import square_font
from struct import pack,unpack_from
from base64 import b64encode
patterns = {
'A':'0e11111f111111','B':'1e11111e11111e','C':'0f10101010100f','D':'1e11111111111e','E':'1f10101e10101f',
'F':'1f10101e101010','G':'0f10101711110f','H':'1111111f111111','I':'0e04040404040e','J':'0702020212120c',
'K':'11121418141211','L':'1010101010101f','M':'111b1515111111','N':'11191513111111','O':'0e11111111110e',
'P':'1e11111e101010','Q':'0e11111115120d','R':'1e11111e141211','S':'0f10100e01011e','T':'1f040404040404',
'U':'1111111111110e','V':'11111111110a04','W':'1111111515150a','X':'11110a040a1111','Y':'11110a04040404',
'0':'0e11131519110e','1':'040c040404040e','2':'0e11010204081f','3':'1e01010e01011e','Z':'1f01020408101f',' ':'00000000000000'}
def checksum(b):
    return sum(int.from_bytes(b[i:i+4],'big') for i in range(0,len(b),4)) % 2**32
def glyph(bits):
    pts=[]
    for row,val in enumerate(bytes.fromhex(bits)):
        for col in range(5):
            if val & (16>>col):
                x,y=col*100,600-row*100
                pts.extend([(x,y),(x,y+100),(x+100,y+100),(x+100,y)])
    if not pts: return b''
    n=len(pts)
    out=pack('>5h',n//4,0,0,500,700)+b''.join(pack('>H',i) for i in range(3,n,4))+bytes(2)+bytes([1])*n
    for k in (0,1):
        out+=b''.join(pack('>h',p[k]-(pts[i-1][k] if i else 0)) for i,p in enumerate(pts))
    return out
original=square_font()
tables={}
for i in range(10):
    tag,_,off,size=unpack_from('>4sIII',original,12+16*i)
    tables[tag]=original[off:off+size]
codes=sorted(patterns)
groups=b''.join(pack('>III',ord(c),ord(c),i+1) for i,c in enumerate(codes))
tables[b'cmap']=pack('>HHHHIHHIII',0,1,3,10,12,12,0,16+len(groups),0,len(codes))+groups
body=b''
offsets=[0,0]
for c in codes:
    body+=glyph(patterns[c])
    offsets.append(len(body)//2)
tables[b'glyf']=body
tables[b'loca']=b''.join(pack('>H',x) for x in offsets)
tables[b'maxp']=pack('>I14H',65536,len(codes)+1,140,35,0,0,1,*([0]*8))
tables[b'hhea']=tables[b'hhea'][:-2]+pack('>H',len(codes)+1)
tables[b'hmtx']=pack('>Hh',600,0)*(len(codes)+1)
tables[b'head']=tables[b'head'][:8]+bytes(4)+tables[b'head'][12:]
directory=original[:12]
body=b''
for tag,data in sorted(tables.items()):
    off=172+len(body)
    if tag==b'head': fix=off+8
    directory+=pack('>4sIII',tag,checksum(data),off,len(data))
    body+=data+bytes(-len(data)%4)
ttf=directory+body
face=b64encode(ttf[:fix]+pack('>I',(0xb1b0afba-checksum(ttf))%2**32)+ttf[fix+4:]).decode()
`

function source() {
  const blink={halfUri:uri('blink'),closedUri:uri('closed')},mouth={halfUri:uri('half'),openUri:uri('open')}
  const actor = {uri:uri('host'),height:2.5,feet:[[130,780],[270,780]],visibleBounds:[11,20,390,780],
    headBox:[.052,.025,.948,.47],faceBox:[.29,.19,.71,.403],receiver:'stageFloor',
    faceMetrics:{foreheadY:.205,chinY:.397,eyeBox:[.30,.245,.70,.3125]},
    faceRig:{baseUri:uri('host'),rect:[100,172,300,332],blink,mouth,expressions:{joy:{uri:uri('blush'),blink,mouth}}}}
  const shots = [0,89,90,165,270,345].map((frame,i)=>({frame,lead:'a',...(i<2 ? {preset:'closeup-punch'} :
    i===2 || i===5 ? {preset:'full'} : {preset:'two-shot-prop',partner:'b',prop:'sign'})}))
  const config = {type:'paper-stage',windowLight:'projected',window:{maskUri:uri('window')},
    layers:[{id:'room',role:'bg',uri:uri('room'),scale:1.15,exteriorBox:[0,0,.5,.75]},{id:'rail',role:'fg',uri:uri('rail'),z:1.25}],
    receivers:[{id:'stageFloor',kind:'floor',center:[0,0,0],size:[16,8],color:'#ac7552'},
      {id:'desk',kind:'table',center:[0,1,-.35],size:[1.55,.7],color:'#d69252'}],
    lamp:{wick:'sign.center',glow:'sign.glow'},shots,beats:[{node:'a',span:[32,70],expression:'joy'}]}
  return {schema:'ShowResources/v1',fonts:{bold:{uri:uri('type'),family:'Paper Pixel',weight:700}},
    actors:{first:{...actor,speakerId:'mei'},second:{...actor,headBox:[.04,.02,.96,.48],speakerId:'lin',flipX:true}},
    props:{stand:{uri:uri('stand'),height:1,feet:[[40,210],[290,210]],visibleBounds:[10,10,320,210],receiver:'stageFloor'},
      card:{uri:uri('sign'),backUri:uri('back'),height:.49,feet:[[144,190]],visibleBounds:[10,10,278,190],receiver:'desk'}},
    stages:{club:config},speakers:{mei:{displayName:'MEI'},lin:{displayName:'LIN'}},
    pages:{page:{type:'card-page',title:'LIGHT LAB',cards:[{title:'SUN'},{title:'SKY'},{title:'RIM'}]}},
    texts:{opening:'LIGHT',intro:'SUN UP',lift:'TURN IT',explain:'LIGHT AND PAPER',reveal:'NIGHT'}}
}

export function paperFixture(change=()=>{}) {
  const resources = source(), data = assets()
  change(resources,data)
  const shots = resources.stages.club.shots
  const show = `schema: Show/v1
id: folded-light
canvas: {width: 1920, height: 1080, fps: 30, frames: 360}
assets:
  - {id: club, kind: stage}
  - {id: first, kind: actor}
  - {id: second, kind: actor}
  - {id: card, kind: prop}
  - {id: stand, kind: prop}
  - {id: page, kind: page, frames: 60}
  - {id: mei, kind: portrait}
  - {id: lin, kind: portrait}
  - {id: opening, kind: text}
  - {id: intro, kind: text}
  - {id: lift, kind: text}
  - {id: explain, kind: text}
  - {id: reveal, kind: text}
speakers:
  - {id: mei, side: left, hold: 4}
  - {id: lin, side: right, hold: 4}
stage:
  set: club
  nodes:
    - {id: a, asset: first, at: [-1.95, 0, -0.5], pivots: {eyes: [0, 1.83224, 0], desk: [1.95, 1, 0.15], base: [1.95, 0, 0.49]}}
    - {id: b, asset: second, at: [1.95, 0, -0.5], pivots: {eyes: [0, 1.83224, 0]}}
    - {id: legs, asset: stand, parent: a.base, at: [0, 0, 0], pivots: {}}
    - {id: sign, asset: card, parent: a.desk, at: [0, 0, 0], pivots: {center: [0, 0.245, 0], flipY: [0, 0, 0], popUp: [0, 0, 0]}}
  actions:
    - {target: sign.popUp, span: [72, 88], delta: [85, 0, 0], after: hold}
    - {target: sign.flipY, span: [120, 144], delta: [0, 180, 0], after: hold}
    - {target: sign.glow, keys: [{frame: 165, value: 0}, {frame: 270, value: 1}]}
lighting:
  - {frame: 0, preset: day}
  - {frame: 90, preset: day}
  - {frame: 165, preset: dusk}
  - {frame: 270, preset: night}
camera:
${shots.map(({frame},i)=>`  - {frame: ${frame}, eye: [${i<2?'-1.95':i===2 || i===5?'0.3':'0'}, ${i<2?'1.83224':'2.1'}, 6], aim: ${i<2?'a.eyes':'sign.center'}, fovY: ${i<2?28:i===2 || i===5?36:30}}`).join('\n')}
edit:
  - {span: [0, 210], surface: A}
  - {span: [210, 270], surface: B, id: cut, page: page, sourceIn: 0, portrait: {speakerId: mei, assetHandle: mei, identifiesSpeaker: true}}
  - {span: [270, 360], surface: A}
titles:
  - {span: [0, 60], role: hook, text: opening}
captions: [intro, lift, explain, reveal]
`
  const cues = [['intro',0,88,'mei'],['hidden',88,96,'mei'],['lift',96,189,'lin'],['explain',195,285,'mei'],
    ['reveal',285,345,'mei']].map(([id,start,end,speaker])=>{
    const text = resources.texts[id] ?? 'GO'
    const time = i=>Math.round(1600*(start+(end-start)*text.slice(0,i).trimEnd().length/text.length))
    const chars = [...text].map((c,i)=>c===' ' ? {c,aligned:false} : {c,aligned:true,start:time(i),end:time(i+1)})
    return {id,text:id==='hidden'?'intro':id,start:time(0),end:time(text.length),speaker,chars}
  })
  const table = {audioId:'synthetic',sampleRate:48000,samples:552000,cues}
  const rms = Array.from({length:345},(_,n)=>n>=189 && n<195 ? 0 : [2000,2300,4500,6800,6000,4800,1500,900][n%8])
  const input = {show,resources,table,env:{sampleRate:48000,stepSamples:1600,rms}}
  const result = JSON.parse(execFileSync('python3',['-B','-c',font+`
import json,sys
from importlib import import_module
from core.domain.work.plan import bind_paper, check_bindings
from core.domain.timeline.compiler import compile_show
args=json.load(sys.stdin)
spec=args['resources']
import_module('core.media.import.inputs').resources(spec)
plan,_=compile_show(args['show'],args['table'],'synthetic')
check_bindings(spec,plan)
plan=bind_paper(spec,dict(plan,voiceEnvelope=args['env']),args['table'])
print(json.dumps(dict(plan=plan,font=face),default=dict))
`],{input:JSON.stringify(input)}))
  data[uri('type')] = {kind:'font',base64:result.font}
  return {plan:result.plan,pack:{schema:'StageBundle/v1',resources,assets:data},input}
}

export async function paperBuild() {
  const {plan,pack} = paperFixture()
  const {code,meta} = await bundle()
  return {code,meta,plan,pack,quality:settings,prepare:()=>preparePaperBundle(plan,pack),
    open(browser,options,visit) { return browser(code,plan,{bundle:pack,...options},visit) }}
}
