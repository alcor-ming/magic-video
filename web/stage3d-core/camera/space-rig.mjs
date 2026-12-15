import { projectLens } from './optics.mjs'

const rad = Math.PI/180
const mix = (a,b,t)=>a+(b-a)*t
const lerp = (a,b,t)=>a.map((x,i)=>mix(x,b[i],t))

// Fritsch-Carlson limiter on the logarithmic ordinate, with nonuniform knot spacing.
export function lensCurve(keys, field) {
  const y = keys.map(k=>Math.log(k[field]))
  const dx = keys.slice(1).map((k,i)=>k.frame-keys[i].frame)
  if (!keys.length || dx.some(x=>!(x>0)) || !y.every(Number.isFinite)) throw Error('invalid lens curve')
  const d = dx.map((h,i)=>(y[i+1]-y[i])/h)
  const m = y.map((_,i)=>i===0 ? d[0] : i===d.length ? d[i-1] :
    d[i-1]*d[i]<=0 ? 0 : (d[i-1]+d[i])/2)
  for (const [i,s] of d.entries()) {
    if (!s) m[i]=m[i+1]=0
    else {
      const length=Math.hypot(m[i]/s,m[i+1]/s)
      if (length>3) { m[i]*=3/length; m[i+1]*=3/length }
    }
  }
  return frame=>{
    const i=keys.findLastIndex(k=>k.frame<=frame)
    if (i<0) return keys[0][field]
    if (i===d.length || frame===keys[i].frame || !d[i]) return keys[i][field]
    const t=(frame-keys[i].frame)/dx[i]
    return Math.exp(mix(y[i],y[i+1],t*t*(3-2*t))+t*(1-t)*dx[i]*((1-t)*m[i]-t*m[i+1]))
  }
}

export function rigPose({W,fov,aim,yaw=0,shift=0,width=1920,height=1080,aspect=width/height}) {
  const tanH=Math.tan(fov*rad/2), tanV=tanH/aspect, D=W/(2*tanH)
  const s=Math.sin(yaw*rad), c=Math.cos(yaw*rad)
  const eye=[aim[0]+D*s,aim[1]+shift*D*tanV,aim[2]+D*c]
  return {eye,width,height,aim:[aim[0],eye[1],aim[2]],D,tanH,tanV,fovY:2*Math.atan(tanV)/rad,shift,s,c}
}

// Pixel coordinates from the top left, depth measured along the optical axis.
export function sight({eye,D,s,c,tanH,tanV,shift,width,height},sx,sy,depth) {
  const x=(2*sx/width-1)*depth*tanH, y=(1-2*sy/height-shift)*depth*tanV
  return {position:[eye[0]+x*c-depth*s,eye[1]+y,eye[2]-x*s-depth*c],scale:depth/D}
}

export function spatialView(view,state,{width,height}) {
  const aspect=width/height
  const t=state.transition
  if (!t || t.kind==='disc') return view
  const {progress:p,path}=t
  const {eye,aim,fovY}=view
  if (t.kind==='flat-to-depth') {
    const dx=eye[0]-aim[0], dz=eye[2]-aim[2], D=Math.hypot(dx,dz)
    const tanH=aspect*Math.tan(fovY*rad/2), W=2*D*tanH, fov=2*Math.atan(tanH)/rad
    const keys=[{frame:0,W:path.W ?? W,fov:path.fov ?? 3},{frame:1,W,fov}]
    const pose=rigPose({W:lensCurve(keys,'W')(p),fov:lensCurve(keys,'fov')(p),aim,width,height,
      yaw:Math.atan2(dx,dz)/rad,shift:mix(path.shift ?? 0,(eye[1]-aim[1])*2*aspect/W,p)})
    return {...view,...pose,up:[0,1,0]}
  }
  const [id,name]=t.carrier.split('.')
  const {C,U,N,size}=state.boards[id].surfaces[name]
  const distance=size[1]/(2*Math.tan(fovY*rad/2))
  const end=C.map((x,i)=>x+distance*N[i])
  if (p===1) return {...view,eye:end,aim:C,up:U}
  // Finish the pivot before closing the remaining distance along the screen normal.
  const u=Math.max(0,3*p-2), lock=u*u*(3-2*u)
  const angle=(path.yawDeg ?? 0)*rad*p, radius=Math.hypot(eye[0]-aim[0],eye[2]-aim[2])
  const arc=[eye[0]+Math.sin(angle)*radius,eye[1],eye[2]+(Math.cos(angle)-1)*radius]
  const move=1-(1-p)**2
  return {...view,eye:lerp(arc,end,move*lock+.55*p*(1-lock)),aim:lerp(aim,C,move),
    up:lerp(view.up ?? [0,1,0],U,lock)}
}

export function clipBounds(T,camera,scene) {
  scene.updateMatrixWorld(true)
  const box=new T.Box3(), extent=new T.Box3()
  scene.traverseVisible(mesh=>{
    if (!mesh.isMesh || mesh.userData.diagnostic) return
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
    extent.union(box.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse))
  })
  if (extent.isEmpty()) throw Error('empty stage')
  camera.near=Math.max(.025,-extent.max.z*.25)
  camera.far=Math.max(2*camera.near,-extent.min.z*1.02+.01)
  projectLens(camera)
}
