// The pivot and sole both sit at the center of the bottom edge.
export function flatScreen(T,id,spec,image,paint) {
  const owned = []
  const own = item => { owned.push(item); return item }
  const group = new T.Group()
  function panel(size,center,material) {
    const geometry = own(new T.PlaneGeometry(...size))
    geometry.computeBoundingBox()
    const mesh = new T.Mesh(geometry,material)
    mesh.position.fromArray(center)
    mesh.castShadow = mesh.receiveShadow = true
    group.add(mesh)
    return mesh
  }
  const carrier = paint(0x333944)
  let front = 0, back = 0
  for (const [name,surface] of Object.entries(spec.surfaces)) {
    const {size,center,right,up} = surface
    const screen = panel(size,center,carrier)
    const r = new T.Vector3(...right), u = new T.Vector3(...up)
    screen.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(r,u,r.clone().cross(u)))
    screen.name = screen.userData.carrier = id+'.'+name
    const depth = (size[0]*Math.abs(right[2])+size[1]*Math.abs(up[2]))/2
    front = Math.max(front,center[2]+depth)
    back = Math.min(back,center[2]-depth)
  }
  const [width,height] = spec.size
  const z = image ? front+.001 : back-.001
  let map
  if (image) {
    map = own(new T.DataTexture(image.rgba,image.width,image.height))
    map.colorSpace = T.SRGBColorSpace
    map.minFilter = map.magFilter = T.LinearFilter
    map.needsUpdate = true
  }
  const frame = panel(spec.size,[0,height/2,z],paint(map ? 0xffffff : 0x424a58,map))
  frame.name = id
  if (map) {
    const uv = frame.geometry.attributes.uv
    for (let i=0;i<uv.count;i++) uv.setY(i,1-uv.getY(i))
    frame.customDepthMaterial = own(new T.MeshDepthMaterial({map,alphaTest:.5}))
  }
  const bezel = [-width/2,width/2].flatMap(x=>[0,height].map(y=>new T.Vector3(x,y,z)))
  const sheet = {group,anchors:[new T.Vector3()]}
  const transform = new T.Matrix4()
  const body = Array.from({length:bezel.length+4*Object.keys(spec.surfaces).length},()=>new T.Vector3())
  return { id,spec:{...spec,feet:[[0,0]]},pose:{height},sheet,groups:[group],body,
    update(state) {
      const board = state.boards[id]
      transform.fromArray(board.base).decompose(group.position,group.quaternion,group.scale)
      group.updateMatrixWorld(true)
      let i = 0
      for (const point of bezel) body[i++].copy(point).applyMatrix4(group.matrixWorld)
      for (const {corners} of Object.values(board.surfaces)) {
        for (const corner of corners) body[i++].fromArray(corner)
      }
    },
    dispose() { for (const item of owned) item.dispose() }
  }
}

export function flatScreenView(view,state,specs) {
  const t = state.transition
  if (t?.kind!=='portal' || t.path.mode!=='approach') return null
  const [id,name] = t.carrier.split('.')
  if (specs?.[id]?.type!=='flat-screen') return null
  const {C,U,N,size} = state.boards[id].surfaces[name]
  const end = size[1]/(2*Math.tan(view.fovY*Math.PI/360))
  const start = Math.max(end,N.reduce((z,v,i)=>z+(view.eye[i]-C[i])*v,0))
  const D = start+(end-start)*t.progress
  return {...view,eye:C.map((x,i)=>x+D*N[i]),aim:C,up:U,shift:0,D}
}
