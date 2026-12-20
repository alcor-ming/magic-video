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
  const parts = []
  const partMap = new Map()
  group.add(body)
  function registerPart(partId, obj, defaultDir) {
    const entry = {
      id: partId,
      name: obj.name || partId,
      object: obj,
      basePos: obj.position.clone(),
      baseRot: obj.rotation.clone(),
      defaultDir: new T.Vector3(...defaultDir),
    }
    parts.push(entry)
    partMap.set(partId, entry)
    if (obj.name && !partMap.has(obj.name)) partMap.set(obj.name, entry)
    return entry
  }
  function part(geo,tint,x,y,z,parent=body) {
    owned.push(geo)
    const m = new T.Mesh(geo,paint(tint,undefined,extra))
    m.position.set(x,y,z)
    parent.add(m)
    return m
  }
  let cover
  if (spec.type==='glb') {
    const scene = models.clone(spec.uri)
    const meshes = []
    scene.traverse(m=>{
      if (m.isMesh) {
        m.material = paint(spec.color ?? m.material.color,m.material.map,extra)
        meshes.push(m)
      }
    })
    body.add(scene)
    scene.updateMatrixWorld(true)
    const wholeBox = new T.Box3().setFromObject(scene, true)
    const wholeCenter = wholeBox.getCenter(new T.Vector3())
    const wholeSize = wholeBox.getSize(new T.Vector3())
    const span = Math.max(wholeSize.x, wholeSize.y, wholeSize.z, 1e-4)
    meshes.forEach((m, idx) => {
      const mb = new T.Box3().setFromObject(m, true)
      const mc = mb.getCenter(new T.Vector3())
      const dir = mc.clone().sub(wholeCenter)
      if (dir.lengthSq() < 1e-6) {
        const angle = (idx / Math.max(1, meshes.length)) * Math.PI * 2
        dir.set(Math.cos(angle) * 0.55, 0.35 + idx * 0.22, Math.sin(angle) * 0.55)
      } else {
        dir.divideScalar(span * 0.55)
        dir.y += 0.18 + (idx % 3) * 0.12
      }
      registerPart(m.name || `part-${idx}`, m, [dir.x, dir.y, dir.z])
    })
  } else if (spec.shape==='section-box') {
    const box = (w,h,d,c,x,y,z,parent=body)=>part(new T.BoxGeometry(w,h,d),c,x,y,z,parent)
    const basePart = box(1,.09,.82,color,0,.045,0)
    registerPart('base', basePart, [0, -0.18, 0])
    const topPart = box(1,.09,.82,color,0,.95,0)
    registerPart('top', topPart, [0, 0.52, 0])
    const backPart = box(1,.82,.08,'#24516a',0,.5,-.37)
    registerPart('back', backPart, [0, 0.12, -0.58])
    const leftWall = box(.1,.82,.74,'#ffcb6a',-.45,.5,.035)
    const rightWall = box(.1,.82,.74,'#ffcb6a',.45,.5,.035)
    registerPart('left-wall', leftWall, [-0.55, 0.12, 0.05])
    registerPart('right-wall', rightWall, [0.55, 0.12, 0.05])
    const coreGroup = new T.Group()
    body.add(coreGroup)
    for (let i=0;i<3;i++) {
      const y = .23+i*.264
      const shelf = new T.Group()
      shelf.position.set(0, y, 0)
      box(.75,.05,.62,'#f7e3ad',0,-.09,0,shelf)
      part(new T.CylinderGeometry(.092,.092,.69,16),['#eb6638','#54cdb3','#f9c75c'][i],0,0,.11,shelf).rotation.z=Math.PI/2
      coreGroup.add(shelf)
      registerPart(`layer-${i}`, shelf, [0, (i - 1) * 0.22 + 0.14, 0.12 + i * 0.12])
    }
    cover = box(.82,.82,.05,color,0,.5,.435)
    registerPart('cover', cover, [0, 0.16, 0.68])
  } else if (spec.shape==='crystal') {
    const gem = part(new T.OctahedronGeometry(.5),color,0,.56,0)
    const ped = part(new T.CylinderGeometry(.31,.38,.13,8),'#ffce68',0,.065,0)
    registerPart('gem', gem, [0, 0.48, 0])
    registerPart('base', ped, [0, -0.1, 0])
  } else if (spec.shape==='fold') {
    const left = part(new T.ConeGeometry(.42,1.18,3),'#ffbd65',-.34,.56,0)
    left.rotation.z = .65; left.scale.z = .31
    const right = part(new T.ConeGeometry(.42,1.18,3),color,.34,.56,0)
    right.rotation.z = -.65; right.scale.z = .31
    const core = part(new T.ConeGeometry(.29,.82,4),'#327e84',0,.38,0)
    registerPart('left-wing', left, [-0.52, 0.18, 0.08])
    registerPart('right-wing', right, [0.52, 0.18, 0.08])
    registerPart('core', core, [0, 0.42, 0])
  } else if (spec.shape==='exploded-lantern') {
    const box = (w,h,d,c,x,y,z,parent=body)=>part(new T.BoxGeometry(w,h,d),c,x,y,z,parent)
    const pedestal = new T.Group()
    body.add(pedestal)
    part(new T.CylinderGeometry(.44,.52,.10,8),'#4b3228',0,.05,0,pedestal)
    part(new T.CylinderGeometry(.36,.40,.06,8),'#c98c44',0,.13,0,pedestal)
    registerPart('pedestal', pedestal, [0, -0.22, 0])

    const frame = new T.Group()
    body.add(frame)
    for (let i=0;i<4;i++) {
      const a = i*Math.PI/2 + Math.PI/4
      box(.065,.78,.065,'#35252e',Math.cos(a)*.33,.54,Math.sin(a)*.33,frame)
    }
    registerPart('frame', frame, [-0.48, 0.12, -0.22])

    const core = new T.Group()
    body.add(core)
    part(new T.CylinderGeometry(.13,.15,.46,16),'#ffcf66',0,.48,0,core)
    part(new T.OctahedronGeometry(.14),'#ff7f3e',0,.76,0,core)
    registerPart('core', core, [0, 0.24, 0])

    const ribs = new T.Group()
    body.add(ribs)
    for (let i=0;i<6;i++) {
      const a = i*Math.PI/3
      const fin = part(new T.BoxGeometry(.035,.64,.24),'#fdf0d5',Math.cos(a)*.29,.53,Math.sin(a)*.29,ribs)
      fin.rotation.y = -a + Math.PI/2
    }
    registerPart('ribs', ribs, [0.54, 0.2, 0.24])

    const diffuser = part(new T.CylinderGeometry(.34,.34,.08,16),'#e46743',0,.92,0)
    registerPart('diffuser', diffuser, [0, 0.52, 0.26])

    const cap = new T.Group()
    body.add(cap)
    part(new T.ConeGeometry(.46,.22,8),'#1e5b5c',0,1.08,0,cap)
    part(new T.SphereGeometry(.07,12,10),'#f4c45c',0,1.21,0,cap)
    registerPart('cap', cap, [0, 0.78, 0])
  } else throw Error('unknown miniature')
  body.traverse(m=>{if (m.isMesh) m.castShadow=m.receiveShadow=true})
  const box = new T.Box3().setFromObject(body,true)
  const size = box.getSize(new T.Vector3()), center = box.getCenter(new T.Vector3())
  const scale = spec.height/size.y
  if (!(scale>0 && Math.max(size.x,size.y,size.z)*scale<=5)) throw Error('miniature extent')
  body.scale.setScalar(scale)
  body.position.set(-center.x,-box.min.y,-center.z).multiplyScalar(scale)
  const anchors = [new T.Vector3()]
  if (spec.type==='glb' || cover || spec.shape==='exploded-lantern') {
    for (const edge of [-1,1]) anchors.push(new T.Vector3(0,0,edge*size.z*scale*.49))
  }
  const f = {id,spec:{...spec,feet:anchors},pose:spec,sheet:{group,anchors},groups:[group],visible:true,visibility:1,
    parts:parts.map(p=>p.id),
    setSection(value) {
      if (cover) {
        cover.position.set(-.41+.41*Math.cos(value*2.2),.5,.435+.41*Math.sin(value*2.2))
        cover.rotation.y = -value*2.2
      }
    },
    setExplode(amount = 0, explodeSpec = null) {
      const k = Math.max(0, Math.min(2, amount))
      const dist = explodeSpec?.distance ?? 0.65
      const baseVec = explodeSpec?.vector
      const overrides = new Map()
      for (const row of explodeSpec?.parts ?? []) {
        overrides.set(row.id, row)
        if (row.meshName) overrides.set(row.meshName, row)
      }
      for (let i = 0; i < parts.length; i++) {
        const entry = parts[i]
        const custom = overrides.get(entry.id) ?? overrides.get(entry.name) ?? explodeSpec?.parts?.[i]
        const dir = custom?.offset
          ? new T.Vector3(...custom.offset)
          : baseVec
            ? new T.Vector3(baseVec[0] * (i + 1) / parts.length, baseVec[1] * (i + 1) / parts.length, baseVec[2] * (i + 1) / parts.length)
            : entry.defaultDir.clone().multiplyScalar(dist)
        entry.object.position.copy(entry.basePos).addScaledVector(dir, k)
        entry.object.rotation.copy(entry.baseRot)
        if (k > 0 && entry.object !== cover) {
          entry.object.rotation.y += (i % 2 ? 1 : -1) * 0.06 * k
        }
      }
    },
    setHighlight(amount = 0, hex = '#ffd470') {
      glowUniform.value = Math.max(0, Math.min(1, amount))
      if (hex) glowColor.value.set(hex)
    },
    getPartWorldAnchor(partId, localOffset = [0, 0, 0]) {
      group.updateMatrixWorld(true)
      const entry = partId ? partMap.get(partId) : null
      if (entry) {
        const pb = new T.Box3().setFromObject(entry.object)
        const c = pb.getCenter(new T.Vector3())
        return c.add(new T.Vector3(...localOffset))
      }
      const wb = new T.Box3().setFromObject(group)
      const c = wb.getCenter(new T.Vector3())
      return c.add(new T.Vector3(...localOffset))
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
