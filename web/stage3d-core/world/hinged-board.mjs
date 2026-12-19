import { createSurfaceScreen } from './board-screen.mjs'

// Base dimensions are width, depth, thickness. Lid dimensions are width, height, thickness.
export function hingedBoard(T,id,spec,image,paint,screenContext) {
  const owned = new Set()
  const own = item=>{ owned.add(item); return item }
  const base=new T.Group(), lid=new T.Group()
  const [w,d,h]=spec.baseSize, [width,height,thickness]=spec.lidSize
  const glowUniform = paint ? { value: 0 } : null
  const glowColor = paint ? { value: new T.Color('#ffd470') } : null
  function material(color,role) {
    const uri=spec.textures?.[role]
    let map
    if (uri) {
      const source=image(uri)
      map=own(source.rgba ? new T.DataTexture(source.rgba,source.width,source.height) : new T.Texture(source))
      map.flipY=false
      map.minFilter=T.LinearFilter
      map.colorSpace=T.SRGBColorSpace
      map.needsUpdate=true
    }
    return paint ? paint(color,map,glowUniform && { propGlow: glowUniform, propGlowColor: glowColor }) :
      own(new T.MeshStandardMaterial({color:map ? 0xffffff : color,map,roughness:.8}))
  }
  function part(parent,geo,mat,at) {
    const mesh=new T.Mesh(own(geo),mat)
    mesh.position.fromArray(at)
    mesh.castShadow=mesh.receiveShadow=true
    parent.add(mesh)
    return mesh
  }
  function panel(parent,size,at,mat) {
    const geo=new T.PlaneGeometry(...size)
    const uv=geo.attributes.uv
    for (let i=0;i<uv.count;i++) {
      uv.setY(i,1-uv.getY(i))
      if (spec.flipX) uv.setX(i,1-uv.getX(i))
    }
    return part(parent,geo,mat,at)
  }
  const edge=material(0xb2b6bc), dark=material(0x333944)
  part(base,new T.BoxGeometry(w,h,d),edge,[0,0,0])
  const barrel=part(base,new T.CylinderGeometry(h*.53,h*.53,w*.87,16),dark,spec.hinge)
  barrel.rotation.z=Math.PI/2
  panel(base,[w*.96,d*.95],[0,h/2+.0002,0],material(0xc6c9ce,'keyboardBase')).rotation.x=-Math.PI/2
  if (!spec.textures?.keyboardBase) {
    const key=new T.BoxGeometry(w*.058,h*.13,d*.075)
    for (let i=0;i<70;i++) part(base,key,dark,[(i%14-6.5)*w*.064,h*.56,(Math.floor(i/14)-2.9)*d*.09])
    part(base,new T.BoxGeometry(w*.32,.001,d*.25),edge,[0,h*.52,d*.29])
  }
  part(lid,new T.BoxGeometry(width,height,thickness),edge,[0,height/2,0])
  panel(lid,[width,height],[0,height/2,-thickness/2-.0001],material(0x939ba5,'lidBack')).rotation.y=Math.PI
  panel(lid,[width,height],[0,height/2,thickness/2+.0001],material(0x424a58,'screenBezel'))
  const screens = []
  const compiledSurfaces = screenContext?.boardSpec?.surfaces ?? spec.surfaces
  for (const [name,surface] of Object.entries(spec.surfaces)) {
    const screen=panel(lid,surface.size,surface.center,dark)
    const r=new T.Vector3(...surface.right), u=new T.Vector3(...surface.up)
    screen.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(r,u,r.clone().cross(u)))
    screen.userData.carrier=id+'.'+name
    const live = createSurfaceScreen(T, id, name, compiledSurfaces[name] ?? surface, screenContext)
    if (live) {
      own(live)
      screens.push({ mesh: screen, live })
    }
  }
  const sheet={group:base,anchors:[new T.Vector3(0,-h/2,0)]}
  const f={id,spec:{...spec,feet:[[0,0]]},pose:{height},sheet,groups:[base,lid],visible:true,visibility:1,update(state) {
    const board=state.boards[id]
    const hasShow = Object.hasOwn(state.actions, id+'.show')
    const visibility = hasShow ? state.actions[id+'.show'] : 1
    const visible = visibility > 0
    f.visible = visible
    f.visibility = visibility
    base.visible = lid.visible = visible
    if (glowUniform) {
      const glow = screenContext?.isLampGlow ? 0 : (state.actions[id+'.glow'] ?? 0)
      const highlight = state.actions[id+'.highlight'] ?? 0
      glowUniform.value = Math.min(1, Math.max(glow, highlight))
    }
    f.body=[]
    if (!visible) return
    const popScale = visibility < 1 ? .05 + .95 * visibility : 1
    for (const [group,transform] of [[base,board.base],[lid,board.lid]]) {
      group.matrix.fromArray(transform).decompose(group.position,group.quaternion,group.scale)
      if (popScale < 1) group.scale.multiplyScalar(popScale)
      group.updateMatrixWorld(true)
      const box=new T.Box3().setFromObject(group)
      for (const x of [box.min.x,box.max.x]) for (const y of [box.min.y,box.max.y])
        for (const z of [box.min.z,box.max.z]) f.body.push(new T.Vector3(x,y,z))
    }
    for (const { mesh, live } of screens) {
      mesh.material = live.update(state) ? live.material : dark
    }
  },dispose(){ for (const item of owned) item.dispose() }}
  return f
}
