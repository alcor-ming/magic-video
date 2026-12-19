import { createPaper } from './paper.mjs'
import { facePatch } from '../materials/face.mjs'
import { deformPoint } from '../evaluate/frame.mjs'

export function figure(THREE,node,spec,plan,prepared,paints,maps,binding,stats,options={}) {
  const { id } = node, actor = plan.stage.paper.actors[id]
  const propGlow = !actor ? { value: 0 } : null
  const propGlowColor = !actor ? { value: new THREE.Color('#ffd470') } : null
  const cache = new Map()
  const poses = [spec,...(spec.states ?? [])]
  function create(key,pose) {
    const art = prepared.sheets[key], { front, back } = maps.get(key)
    const patch = pose.faceRig && facePatch(THREE,pose.faceRig,prepared.images,art,cache,stats)
    const uniforms = {...binding.uniforms}
    if (propGlow) {
      uniforms.propGlow = propGlow
      uniforms.propGlowColor = propGlowColor
    }
    if (actor) {
      const [l,t,r,b] = pose.headBox, {foreheadY,chinY} = pose.faceMetrics
      const mid = (foreheadY+chinY)/2
      uniforms.head = {value:new THREE.Vector4((l+r)/2,mid,(r-l)/2,Math.min(b-mid,mid-t))}
    }
    if (patch) {
      uniforms.patchMap = {value:patch.texture}
      uniforms.patchRect = {value:patch.rect}
    }
    const glowTag = propGlow ? ' PROP_GLOW' : ''
    const frontType = 'ART'+(actor ? ' FRONT' : '')+(patch ? ' PATCH' : '')+glowTag
    const paint = (type,map,color=0xffffff) => paints.ink(color,type,map,{...binding,uniforms})
    const depth = map => new THREE.MeshDepthMaterial({map,alphaTest:.5,side:THREE.FrontSide})
    const duplex = { face:paint(frontType,front),back:paint('ART'+glowTag,back),wall:paint(glowTag.trim(),null,0xffcd8e),
      fringe:paint(frontType+' FRINGE',front),rear:paint('ART FRINGE'+glowTag,back),depth:depth(front),backDepth:depth(back),
      dispose() { this.depth.dispose(); this.backDepth.dispose(); patch?.dispose() } }
    const sheet = createPaper(THREE,art,{duplex})
    sheet.group.name = id
    sheet.group.visible = false
    sheet.group.scale.x = spec.flipX ? -1 : 1
    const boundary = []
    const {width,height,data} = art.mips[0]
    const rowStep = Math.max(1, Math.floor(height/160))
    for (let y=0; y<height; y++) {
      if (y%rowStep && y!==pose.visibleBounds[1] && y!==pose.visibleBounds[3]-1) continue
      let l=0,r=width-1
      while (l<width && data[4*(y*width+l)+3]<128) l++
      while (r>=l && data[4*(y*width+r)+3]<128) r--
      if (r>=l) boundary.push([l,y],[r+1,y+1])
    }
    const rest = sheet.group.children.map(m => m.geometry.attributes.position.array.slice())
    return { art,sheet,patch,rest,boundary }
  }
  const variants = prepared.bindings[id].map((keys,i)=>keys.map(k=>create(k,poses[i])))
  const all = variants.flat()
  const f = { id,spec,actor,groups:all.map(v=>v.sheet.group),visible:true,visibility:1, dispose() {
    cache.clear()
    for (const v of all) v.sheet.dispose()
  } }
  f.update = state => {
    const motion = state.paper.actors[id] ?? state.paper.props[id]
    const propPoses = !actor && plan.stage.paper.props?.[id]?.poses
    const poseSpan = i => actor ? actor.poses[i]?.span : propPoses?.[i]?.span ?? poses[i]?.span
    const index = actor ? motion.face.base+1 :
      poses.findIndex((_,i)=>{ const s = poseSpan(i); return s && s[0] <= state.stageFrame && state.stageFrame < s[1] })
    const activeIndex = Math.max(0,index)
    const pose = poses[activeIndex], sprite = pose.sprite
    const clock = actor ? state.n : state.stageFrame
    const frame = sprite ? Math.min(sprite.frames-1,Math.floor((clock-(poseSpan(activeIndex)?.[0] ?? 0))*sprite.fps*plan.fps.q/plan.fps.p)) : 0
    const { sheet,art,patch,rest,boundary } = variants[activeIndex][frame]
    if (f.sheet) f.sheet.group.visible = false
    Object.assign(f,{pose,sheet,art,motion,frame})
    const hasShow = !actor && Object.hasOwn(state.actions, id+'.show')
    const visibility = hasShow ? state.actions[id+'.show'] : 1
    const visible = visibility > 0
    f.visible = visible
    f.visibility = visibility
    if (propGlow) {
      const glow = options.isLampGlow ? 0 : (state.actions[id+'.glow'] ?? 0)
      const highlight = state.actions[id+'.highlight'] ?? 0
      propGlow.value = Math.min(1, Math.max(glow, highlight))
    }
    const meta = actor?.poses[index]
    const hand = meta?.joint && state.actions[id+'.'+meta.joint.channel]
    const sign = spec.flipX ? -1 : 1
    const local = (x,y,z) => {
      const p = deformPoint([sign*x,y,z],motion,meta,hand)
      p[0] *= sign
      return p
    }
    if (actor) for (const [i,mesh] of sheet.group.children.entries()) {
      const geo = mesh.geometry, pos = geo.attributes.position, src = rest[i]
      for (let j = 0; j < src.length; j += 3) pos.setXYZ(j/3,...local(src[j],src[j+1],src[j+2]))
      pos.needsUpdate = true
      geo.computeVertexNormals()
      geo.computeBoundingSphere()
    }
    const group = sheet.group
    group.visible = visible
    group.matrix.fromArray(state.matrices[id]).decompose(group.position,group.quaternion,group.scale)
    if (!actor && visibility < 1 && visible) group.scale.multiplyScalar(.05 + .95 * visibility)
    group.scale.x *= sign
    group.updateMatrixWorld(true)
    if (patch) patch.sync(motion.face,actor.beats.find(b => b.span[0]<=state.n && state.n<b.span[1])?.mixFrames ?? 1)
    f.point = (x,y,z=art.thickness/2) => new THREE.Vector3(...local((x-art.width/2)*art.metresPerPixel,
      (art.feet[0][1]-y)*art.metresPerPixel,z)).applyMatrix4(group.matrixWorld)
    f.uv = (u,v) => f.point(u*art.width,v*art.height)
    f.corners = ([l,t,r,b]) => [f.point(l,t),f.point(r,t),f.point(l,b),f.point(r,b)]
    f.body = visible ? boundary.map(([x,y])=>f.point(x,y)) : []
    if (actor) {
      const [l,t,r,b] = pose.faceMetrics.eyeBox
      f.eyes = f.uv((l+r)/2,(t+b)/2)
      f.head = f.corners(pose.headBox.map((v,k)=>v*(k%2 ? art.height : art.width)))
    }
  }
  return f
}
