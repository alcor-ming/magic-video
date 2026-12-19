import { screenProjection } from './screen.mjs'
import { intersects } from '../evaluate/frame.mjs'

const viewport = [0,0,100,100]
const inside = ([x,y,w,h]) => x >= 0 && y >= 0 && x+w <= 100 && y+h <= 100
function screen(camera,p) {
  const v = p.clone().project(camera)
  return [(1+v.x)*50,(1-v.y)*50]
}
function bounds(camera,points) {
  let x=Infinity, y=Infinity, r=-Infinity, b=-Infinity
  for (const point of points) {
    const [u,v] = screen(camera,point)
    x=Math.min(x,u); y=Math.min(y,v); r=Math.max(r,u); b=Math.max(b,v)
  }
  return [x,y,r-x,b-y]
}

// Two adjacent tiles per ROI. The first draws only the subject, the second draws the full depth-tested scene.
export function inspector(THREE,renderer,plan,objects) {
  const { width,height } = plan
  const scene = new THREE.Scene(), proxies = [], names = ['viewport']
  for (const [id,groups] of objects) {
    const index = names.push(id)-1
    for (const root of groups) root.traverse(mesh => {
      if (!mesh.isMesh) return
      const { uniforms:u={},defines={} } = mesh.material
      const layered = u.cell && u.art
      if (u.shadow?.value) return
      const material = new THREE.ShaderMaterial({
        side:mesh.material.side,blending:THREE.NoBlending,toneMapped:false,
        uniforms:{ art:u.artwork ?? u.art ?? {value:null},mask:u.layerMask ?? u.mask ?? {value:null},
          cell:u.cell ?? {value:null},masked:u.masked ?? {value:false},opacity:u.opacity ?? {value:1},
          tag:{value:new THREE.Vector3((index&255)/255,(index>>8)/255,0)} },
        vertexShader:'varying vec2 p;void main(){p=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader:`varying vec2 p; uniform sampler2D art,mask; uniform float opacity; uniform vec3 tag; uniform vec4 cell; uniform bool masked;
          void main(){float a=opacity;
          ${layered ? 'vec2 uv=cell.xy+vec2(p.x,1.-p.y)*cell.zw;a*=texture(art,uv).a;if(masked)a*=texture(mask,uv).r;' : ''}
          ${defines.ART && !defines.MODEL ? 'a*=texture(art,p).a;' : ''}
          ${defines.MASKED ? 'a*=texture(mask,p).r;' : ''}
          if(a<.5) discard; gl_FragColor=vec4(tag,1.);}`
      })
      const proxy = new THREE.Mesh(mesh.geometry,material)
      proxy.matrixAutoUpdate = false
      scene.add(proxy)
      proxies.push({id,proxy,root,mesh})
    })
  }
  const target = new THREE.WebGLRenderTarget(width*2,height,{minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter})
  target.scissorTest = true
  let pixels = new Uint8Array(0)
  function measure(camera,regions,n) {
    let rows = 0, cols = 0
    for (const region of regions) {
      const [x,y,w,h] = region.rect
      const l = Math.max(0,Math.floor(x*width/100)), b = Math.max(0,Math.floor((100-y-h)*height/100))
      const dx = Math.min(width,Math.ceil((x+w)*width/100))-l
      const dy = Math.min(height,Math.ceil((100-y)*height/100))-b
      if (dx <= 0 || dy <= 0) throw Error(`frame ${n} ${region.subject.id} / viewport ${region.kind} empty`)
      Object.assign(region,{l,b,dx,dy,row:rows})
      rows += dy
      cols = Math.max(cols,dx*2)
    }
    if (!rows) return
    if (rows > target.height) target.setSize(target.width,rows)
    const previous = renderer.getRenderTarget()
    try {
      for (const {proxy,mesh} of proxies) proxy.matrix.copy(mesh.matrixWorld)
      for (const {l,b,dx,dy,row,subject} of regions) for (const x of [0,dx]) {
        for (const {id,proxy,root} of proxies) proxy.visible = root.visible && (x > 0 || id === subject.id)
        target.scissor.set(x,row,dx,dy)
        target.viewport.set(x-l,row-b,width,height)
        renderer.setRenderTarget(target)
        renderer.render(scene,camera)
      }
      if (pixels.length < cols*rows*4) pixels = new Uint8Array(cols*rows*4)
      renderer.readRenderTargetPixels(target,0,0,cols,rows,pixels)
    } finally { renderer.setRenderTarget(previous) }
    for (const {l,b,dx,dy,row,subject,kind,rect} of regions) {
      const hits = new Map()
      let total=0, covered=0, eyes=0
      const eye = subject.eyeRect
      for (let j=0; j<dy; j++) for (let i=0; i<dx; i++) {
        const off = ((row+j)*cols+i)*4
        if (!pixels[off] && !pixels[off+1]) continue
        total++
        const x = (l+i+.5)*100/width, y = 100-(b+j+.5)*100/height
        const inEye = eye && x>=eye[0] && x<eye[0]+eye[2] && y>=eye[1] && y<eye[1]+eye[3]
        if (inEye) eyes++
        const idx = off+dx*4
        const id = names[pixels[idx]+256*pixels[idx+1]]
        if (id === subject.id) continue
        covered++
        const region = inEye ? 'eye' : kind
        const key = id+':'+region
        if (!hits.has(key)) hits.set(key,{id,region,coveredPixels:0,l:x,r:x,t:y,b:y})
        const hit = hits.get(key)
        hit.coveredPixels++
        hit.l=Math.min(hit.l,x); hit.r=Math.max(hit.r,x); hit.t=Math.min(hit.t,y); hit.b=Math.max(hit.b,y)
      }
      if (!total || (eye && !eyes)) throw Error(`frame ${n} ${subject.id} / viewport ${kind} A0=0 ${rect}`)
      subject.visibilityRatio = (total-covered)/total
      subject.areaPixels = total
      subject.occlusions = [...hits.values()].map(({id,region,coveredPixels,l,t,r,b})=>({
        id,region,coveredPixels,ratio:coveredPixels/(region==='eye'?eyes:total),
        area:[l,t,r-l+100/width,b-t+100/height]
      })).sort((a,b)=>Number(b.region==='eye')-Number(a.region==='eye'))
    }
  }
  // Two byte counts per 8x8 tile retain exact coverage without reading both full HD masks back.
  let counter
  function screenCounts() {
    const w=Math.ceil(width/8), h=Math.ceil(height/8)
    if (!counter) {
      const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
        uniforms:{masks:{value:target.texture},size:{value:new THREE.Vector2(width,height)}},
        depthTest:false,depthWrite:false,blending:THREE.NoBlending,
        vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader:`
          uniform sampler2D masks;
          uniform vec2 size;
          void main(){
            ivec2 origin=ivec2(gl_FragCoord.xy)*8;
            vec2 counts=vec2(0.);
            for(int y=0;y<8;y++) for(int x=0;x<8;x++){
              ivec2 p=origin+ivec2(x,y);
              if(any(greaterThanEqual(p,ivec2(size)))) continue;
              counts+=vec2(texelFetch(masks,p,0).r,texelFetch(masks,p+ivec2(int(size.x),0),0).r);
            }
            gl_FragColor=vec4(counts/255.,0.,1.);
          }`
      }))
      quad.frustumCulled=false
      counter={quad,camera:new THREE.Camera(),out:new THREE.WebGLRenderTarget(w,h,{depthBuffer:false})}
    }
    renderer.setRenderTarget(counter.out)
    renderer.render(counter.quad,counter.camera)
    if (pixels.length<4*w*h) pixels=new Uint8Array(4*w*h)
    renderer.readRenderTargetPixels(counter.out,0,0,w,h,pixels)
    let total=0, visible=0
    for (let i=0;i<4*w*h;i+=4) { total+=pixels[i]; visible+=pixels[i+1] }
    return {total,visible}
  }
  function screen(camera,state) {
    const report=screenProjection(THREE,camera,state,plan)
    if (!report.H) return report
    const previous=renderer.getRenderTarget()
    const clear=renderer.getClearColor(new THREE.Color()), alpha=renderer.getClearAlpha()
    try {
      renderer.setClearColor(0,0)
      for (const {proxy,mesh} of proxies) {
        proxy.matrix.copy(mesh.matrixWorld)
        proxy.material.uniforms.tag.value.set(Number(mesh.userData.carrier===report.carrier),0,0)
      }
      for (const x of [0,width]) {
        for (const {proxy,mesh,root} of proxies) {
          proxy.visible=root.visible && (x>0 || mesh.userData.carrier===report.carrier)
        }
        target.scissor.set(x,0,width,height)
        target.viewport.copy(target.scissor)
        renderer.setRenderTarget(target)
        renderer.render(scene,camera)
      }
      const {total,visible}=screenCounts()
      report.occlusion=total ? 1-visible/total : 1
      report.locked=report.error<=.25 && visible===width*height && total===visible
      if (state.transition.progress===1 && !report.locked) throw Error('screen occluded at handoff')
      return report
    } finally {
      for (const {proxy,id} of proxies) {
        const index=names.indexOf(id)
        proxy.material.uniforms.tag.value.set((index&255)/255,(index>>8)/255,0)
      }
      renderer.setRenderTarget(previous)
      renderer.setClearColor(clear,alpha)
    }
  }
  return { measure,screen,mask:target.texture,dispose() {
    for (const {proxy} of proxies) proxy.material.dispose()
    counter?.quad.geometry.dispose()
    counter?.quad.material.dispose()
    counter?.out.dispose()
    target.dispose()
  } }
}

export function projectPaper({state,plan,camera,figures,detector,view}) {
  const { n,paper } = state, { shot } = paper
  const actors = [], props = [], gestures = [], offscreen = [], regions = []
  const cast = [...figures.values()].filter(f=>f.actor)
  const speaker = cast.find(f=>paper.speakerId && f.actor.speakerId === paper.speakerId)
  const lead = shot?.lead ?? speaker?.id ?? cast[0].id
  const opening = n*plan.fps.q < 2*plan.fps.p
  const coc = p => Math.min(view.radius,Math.abs(8*(1-view.focus/(-p.clone().applyMatrix4(camera.matrixWorldInverse).z))))
  for (const f of figures.values()) {
    const { id,pose,art,sheet } = f
    const required = f.actor ? shot?.preset === 'full' || id === shot?.partner || id === speaker?.id ||
      (id === lead && (opening || !!shot)) : id === shot?.prop
    if (!f.actor && f.visible === false) {
      if (required) throw Error(`frame ${n} ${id} / viewport required prop hidden`)
      offscreen.push(id)
      continue
    }
    const bodyRect = bounds(camera,f.body)
    const order = -sheet.group.position.clone().applyMatrix4(camera.matrixWorldInverse).length()
    const depth = f.body.map(p=>-p.clone().applyMatrix4(camera.matrixWorldInverse).z)
    if (Math.min(...depth) <= camera.near || Math.max(...depth) >= camera.far || !intersects(bodyRect,viewport)) {
      if (required) throw Error(`frame ${n} ${id} / viewport required ${bodyRect}`)
      offscreen.push(id)
      continue
    }
    const item = { id,bodyRect,order,required,occlusions:[],visibilityRatio:1 }
    if (pose.sprite) {
      const data = sheet.face.geometry.attributes.position
      const uv = sheet.face.geometry.attributes.uv
      const p = sheet.group.position.clone()
      const projected = i => {
        p.fromBufferAttribute(data,i).applyMatrix4(sheet.group.matrixWorld).project(camera)
        return [p.x*plan.width/2,p.y*plan.height/2]
      }
      let peak=0
      const indices = sheet.face.geometry.index.array
      for (let j=0;j<indices.length;j++) {
        const a=indices[j], b=indices[j%3===2 ? j-2 : j+1]
        const length=Math.hypot((uv.getX(a)-uv.getX(b))*art.width,(uv.getY(a)-uv.getY(b))*art.height)
        if (length < .5) continue
        const [x,y]=projected(a), [u,v]=projected(b)
        peak=Math.max(peak,Math.hypot(x-u,y-v)/length)
      }
      if (peak>1.3) throw Error(`frame ${n} ${id} sprite overscale ${peak}`)
    }
    if (!f.actor) {
      props.push(item)
      if (required) {
        if (!inside(bodyRect)) throw Error(`frame ${n} ${id} / viewport prop clipped`)
        regions.push({subject:item,rect:bodyRect,kind:'prop'})
      }
      item.coc = Math.max(...f.body.map(coc))
      continue
    }
    const {foreheadY:t,chinY:b,eyeBox} = pose.faceMetrics
    const [l,,r] = pose.faceBox
    const box = rect => bounds(camera,f.corners(rect.map((v,i)=>v*(i%2 ? art.height : art.width))))
    const faceRect = box([l,t,r,b]), eyeRect = box(eyeBox)
    const [x,y] = screen(camera,f.uv((l+r)/2,t)), [u,v] = screen(camera,f.uv((l+r)/2,b))
    const facing = sheet.group.localToWorld(sheet.group.position.clone().set(0,0,1)).sub(sheet.group.position)
      .dot(camera.position.clone().sub(f.eyes).normalize())
    const exemption = plan.stage.paper.nonFrontal.find(e=>e.node===id && e.span[0]<=n && n<e.span[1])
    Object.assign(item,{ speakerId:f.actor.speakerId,isLead:id===lead,calibrated:true,headRect:box(pose.headBox),
      faceRect,eyeRect,faceHeightPct:Math.hypot((x-u)*camera.aspect,y-v),facing,
      visible:inside(faceRect) && facing>0 && !exemption,coc:coc(f.eyes) })
    actors.push(item)
    if (exemption && !required) { item.exemption=exemption; item.visibilityRatio=0; continue }
    if (!item.visible) throw Error(`frame ${n} ${id} / viewport face clipped or back-facing ${faceRect}`)
    regions.push({subject:item,rect:faceRect,kind:'face'})
    if (pose.joint && state.actions[id+'.'+pose.joint.channel]?.some(Boolean)) {
      const gesture = {id,required:true,region:pose.joint.channel,bodyRect:bounds(camera,f.corners(pose.joint.bounds))}
      gestures.push(gesture)
      regions.push({subject:gesture,rect:gesture.bodyRect,kind:gesture.region})
    }
  }
  for (const item of [...actors,...props]) {
    if (item.required && item.coc > .7) throw Error(`frame ${n} ${item.id} / focus CoC=${item.coc}`)
  }
  detector.measure(camera,regions,n)
  let anchors2d
  if (plan.stage.overlays?.some(o => o.targetAnchor)) {
    anchors2d = Object.create(null)
    const pt = new camera.position.constructor()
    for (const [key, coords] of Object.entries(state.anchors ?? {})) {
      pt.fromArray(coords).project(camera)
      if (Math.abs(pt.z) <= 1) anchors2d[key] = [(1 + pt.x) * 50, (1 - pt.y) * 50]
    }
  }
  const primary = actors.find(a=>a.isLead)
  return {face:primary?.faceRect,visible:primary?.visible ?? false,actors,props,gestures,offscreen,
    camera:view,focus:view.focus,...(anchors2d && {anchors2d})}
}
