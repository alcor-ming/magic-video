export function modelLibrary(T,Loader) {
  const scenes = new Map(), owned = new Set(), images = new Set()
  const manager = new T.LoadingManager()
  manager.setURLModifier(()=>{throw Error('external GLB resource')})
  async function load(uri,asset,decoder) {
    if (scenes.has(uri)) return
    if (!['glb','model/gltf-binary'].includes(asset?.kind)) throw Error('missing GLB '+uri)
    if (asset.base64.length>4*Math.ceil((8<<20)/3)) throw Error('GLB size budget')
    const data = Uint8Array.fromBase64(asset.base64)
    if (data.length<28 || new DataView(data.buffer).getUint32(0)!==0x676c5446) {
      throw Error('invalid GLB')
    }
    const loader = new Loader(manager).setMeshoptDecoder(decoder)
    loader.register(parser=>{
      const {buffers,images:sources=[],textures,bufferViews,accessors} = parser.json
      const allowed=['EXT_meshopt_compression','KHR_materials_emissive_strength','KHR_materials_clearcoat','KHR_mesh_quantization']
      if (parser.json.extensionsUsed?.some(name=>!allowed.includes(name))) throw Error('unsupported GLB extension')
      if ([...buffers,...sources].some(row=>'uri' in row) || buffers.length>2 ||
          accessors.some(a=>a.count>150000 || a.sparse) || bufferViews.reduce((n,v)=>n+v.byteLength,0)>32*1024**2 ||
          bufferViews.some(v=>{
            const ext=v.extensions?.EXT_meshopt_compression
            return ext && (ext.count*ext.byteStride!==v.byteLength || ext.buffer!==0)
          })) {
        throw Error('invalid GLB closure')
      }
      return {name:'EmbeddedImages',async loadTexture(i) {
        const {bufferView,mimeType} = sources[textures[i].source]
        if (!['image/png','image/jpeg'].includes(mimeType)) throw Error('invalid GLB image')
        const bytes = await parser.getDependency('bufferView',bufferView)
        const bitmap = await createImageBitmap(new Blob([bytes],{type:mimeType}),{colorSpaceConversion:'none'})
        images.add(bitmap)
        const map = new T.Texture(bitmap)
        owned.add(map)
        map.flipY = false
        map.wrapS = map.wrapT = T.RepeatWrapping
        map.needsUpdate = true
        return map
      }}
    })
    const {scene} = await loader.parseAsync(data.buffer,'')
    let faces = 0
    scene.traverse(m=>{
      if (!m.isMesh) return
      if (!(m.geometry instanceof T.BufferGeometry)) throw Error('foreign GLB geometry')
      owned.add(m.geometry)
      owned.add(m.material)
      for (const item of Object.values(m.material)) if (item?.isTexture) owned.add(item)
      if (!m.geometry.attributes.normal) m.geometry.computeVertexNormals()
      faces += (m.geometry.index ?? m.geometry.attributes.position).count/3
    })
    if (!Number.isInteger(faces) || faces<=0 || faces>50000) throw Error('GLB face budget')
    scenes.set(uri,scene)
  }
  return {load,clone:uri=>scenes.get(uri).clone(),dispose(){
    for (const item of owned) item.dispose()
    for (const image of images) image.close()
    scenes.clear(); owned.clear(); images.clear()
  }}
}

export function miniature(T,id,spec,models,paint,options={}) {
  const group = new T.Group(), body = new T.Group(), owned = []
  const color = spec.color ?? '#e46743'
  const glowUniform = { value: 0 }
  const glowColor = { value: new T.Color('#ffd470') }
  const extra = { propGlow: glowUniform, propGlowColor: glowColor }
  group.add(body)
  function part(geo,tint,x,y,z) {
    owned.push(geo)
    const m = new T.Mesh(geo,paint(tint,undefined,extra))
    m.position.set(x,y,z)
    body.add(m)
    return m
  }
  let cover
  if (spec.type==='glb') {
    const scene = models.clone(spec.uri)
    scene.traverse(m=>{
      if (m.isMesh) m.material = paint(spec.color ?? m.material.color,m.material.map,extra)
    })
    body.add(scene)
  } else if (spec.shape==='section-box') {
    const box = (w,h,d,c,x,y,z)=>part(new T.BoxGeometry(w,h,d),c,x,y,z)
    box(1,.09,.82,color,0,.045,0)
    box(1,.09,.82,color,0,.95,0)
    box(1,.82,.08,'#24516a',0,.5,-.37)
    for (const x of [-.45,.45]) box(.1,.82,.74,'#ffcb6a',x,.5,.035)
    for (let i=0;i<3;i++) {
      const y = .23+i*.264
      box(.75,.05,.62,'#f7e3ad',0,y-.09,0)
      part(new T.CylinderGeometry(.092,.092,.69,16),['#eb6638','#54cdb3','#f9c75c'][i],0,y,.11).rotation.z=Math.PI/2
    }
    cover = box(.82,.82,.05,color,0,.5,.435)
  } else if (spec.shape==='crystal') {
    part(new T.OctahedronGeometry(.5),color,0,.56,0)
    part(new T.CylinderGeometry(.31,.38,.13,8),'#ffce68',0,.065,0)
  } else if (spec.shape==='fold') {
    for (const sign of [-1,1]) {
      const wing = part(new T.ConeGeometry(.42,1.18,3),sign>0?color:'#ffbd65',sign*.34,.56,0)
      wing.rotation.z = -sign*.65
      wing.scale.z = .31
    }
    part(new T.ConeGeometry(.29,.82,4),'#327e84',0,.38,0)
  } else throw Error('unknown miniature')
  body.traverse(m=>{if (m.isMesh) m.castShadow=m.receiveShadow=true})
  const box = new T.Box3().setFromObject(body,true)
  const size = box.getSize(new T.Vector3()), center = box.getCenter(new T.Vector3())
  const scale = spec.height/size.y
  if (!(scale>0 && Math.max(size.x,size.y,size.z)*scale<=5)) throw Error('miniature extent')
  body.scale.setScalar(scale)
  body.position.set(-center.x,-box.min.y,-center.z).multiplyScalar(scale)
  const anchors = [new T.Vector3()]
  if (spec.type==='glb' || cover) {
    for (const edge of [-1,1]) anchors.push(new T.Vector3(0,0,edge*size.z*scale*.49))
  }
  const f = {id,spec:{...spec,feet:anchors},pose:spec,sheet:{group,anchors},groups:[group],visible:true,visibility:1,
    setSection(value) {
      if (cover) {
        cover.position.set(-.41+.41*Math.cos(value*2.2),.5,.435+.41*Math.sin(value*2.2))
        cover.rotation.y = -value*2.2
      }
    },
    update(state) {
      const hasShow = Object.hasOwn(state.actions, id+'.show')
      const visibility = hasShow ? state.actions[id+'.show'] : 1
      const visible = visibility > 0
      f.visible = visible
      f.visibility = visibility
      group.visible = visible
      const glow = options.isLampGlow ? 0 : (state.actions[id+'.glow'] ?? 0)
      const highlight = state.actions[id+'.highlight'] ?? 0
      glowUniform.value = Math.min(1, Math.max(glow, highlight))
      f.body = []
      if (!visible) return
      group.matrix.fromArray(state.matrices[id]).decompose(group.position,group.quaternion,group.scale)
      if (visibility < 1) group.scale.multiplyScalar(.05 + .95 * visibility)
      group.updateMatrixWorld(true)
      const bounds = new T.Box3().setFromObject(group)
      for (const x of [bounds.min.x,bounds.max.x]) for (const y of [bounds.min.y,bounds.max.y])
        for (const z of [bounds.min.z,bounds.max.z]) f.body.push(new T.Vector3(x,y,z))
    },
    dispose(){for (const geo of owned) geo.dispose()}}
  return f
}
