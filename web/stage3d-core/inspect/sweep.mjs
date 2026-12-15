import { coverage } from '../compile/mask.mjs'
import { evaluateFrame } from '../evaluate/frame.mjs'
import { screenProjection } from './screen.mjs'

export function checkEdges(T,camera,layers,{width,height}) {
  const bg=layers.filter(l=>l.layer.role==='bg')
  if (!bg.length) throw Error('uncovered background')
  const rays=bg.map(({mesh,layer,alpha,mask,cell})=>{
    const inverse=mesh.matrixWorld.clone().invert()
    const eye=camera.position.clone().applyMatrix4(inverse)
    const matrix=inverse.multiply(camera.matrixWorld).multiply(camera.projectionMatrixInverse)
    const p=new T.Vector3()
    return (x,y)=>{
      p.set(x,y,0).applyMatrix4(matrix).sub(eye)
      const t=-eye.z/p.z
      const u=.5+eye.x+p.x*t, v=.5-eye.y-p.y*t
      if (!(t>0 && u>=0 && u<=1 && v>=0 && v<=1)) return 0
      const sx=cell ? cell.x+u*cell.z : u, sy=cell ? cell.y+v*cell.w : v
      return (layer.opacity ?? 1)*coverage(alpha,sx,sy)*(mask ? coverage(mask,sx,sy) : 1)
    }
  })
  function check(x,y) {
    let uncovered=1
    for (const sample of rays) uncovered*=1-sample(x,y)
    if (uncovered>1/255) throw Error('uncovered background at '+[x,y])
  }
  for (const sign of [-1,1]) {
    for (let i=0;i<=width;i++) check(2*i/width-1,sign)
    for (let i=0;i<=height;i++) check(sign,2*i/height-1)
  }
}

export function sweep(T,plan,scene,camera,layers,place) {
  for (const {via} of plan.edit) {
    if (!['portal','flat-to-depth'].includes(via?.kind)) continue
    let previous
    for (let n=via.span[0];n<via.span[1];n++) {
      const state=evaluateFrame(plan,n)
      if (state.primarySurface.kind!=='Stage') continue
      place(state)
      checkEdges(T,camera,layers,plan)
      if (via.kind==='portal') screenProjection(T,camera,state,plan)
      const points=[camera.position.clone()]
      for (const x of [-1,1]) for (const y of [-1,1]) points.push(new T.Vector3(x,y,-1).unproject(camera))
      const current=new Map()
      scene.traverseVisible(mesh=>{
        if (!mesh.isMesh || mesh.userData.diagnostic || mesh.material.uniforms?.shadow?.value) return
        const inverse=mesh.matrixWorld.clone().invert()
        const box=new T.Box3().setFromPoints(points.map(p=>p.clone().applyMatrix4(inverse)))
        current.set(mesh,box.clone())
        if (previous?.has(mesh)) box.union(previous.get(mesh))
        if (box.intersectsBox(mesh.geometry.boundingBox)) throw Error('camera sweep collision at '+n+' '+mesh.name)
      })
      previous=current
    }
  }
}
