// Row-major unit square -> pixel plane, ordered TL TR BR BL.
export function homography(Q) {
  const [[a,b],[c,d],[e,f],[g,h]]=Q
  const x=c-e, y=d-f, u=g-e, v=h-f, dx=a-c+e-g, dy=b-d+f-h
  const det=x*v-y*u
  for (const [i,p] of Q.entries()) {
    const q=Q[(i+1)%4], r=Q[(i+2)%4]
    const area=(q[0]-p[0])*(r[1]-q[1])-(q[1]-p[1])*(r[0]-q[0])
    if (!(area>Math.max(1,.25*Math.hypot(q[0]-p[0],q[1]-p[1])))) return null
  }
  const s=(dx*v-dy*u)/det, t=(dy*x-dx*y)/det
  if (Math.min(1+s,1+t,1+s+t)<1e-6) return null
  return [c-a+s*c,g-a+t*g,a,d-b+s*d,h-b+t*h,b,s,t,1]
}

export function screenProjection(T,camera,state,{width,height}) {
  const {carrier,source,localFrame,progress}=state.transition
  const [id,name]=carrier.split('.')
  const {C,N,corners}=state.boards[id].surfaces[name]
  const points=corners.map(p=>new T.Vector3(...p).applyMatrix4(camera.matrixWorldInverse))
  const front=new T.Vector3(...N).dot(camera.position.clone().sub(new T.Vector3(...C)))>0
  const report={carrier,source:source.instanceId,localFrame,N,front,Q:null,H:null,locked:false,occlusion:null}
  if (points.some(p=>-p.z<=camera.near || -p.z>=camera.far)) throw Error('screen crosses clipping plane')
  const Q=report.Q=points.map(p=>{
    p.applyMatrix4(camera.projectionMatrix)
    return [(1+p.x)*width/2,(1-p.y)*height/2]
  })
  const viewport=[[0,0],[width,0],[width,height],[0,height]]
  report.error=Math.max(...Q.map(([x,y],i)=>Math.hypot(x-viewport[i][0],y-viewport[i][1])))
  if (front) report.H=homography(Q)
  if (progress===1 && (!report.H || report.error>.25)) throw Error('portal not aligned')
  return report
}
