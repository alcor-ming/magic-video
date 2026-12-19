import { miniature } from './miniature.mjs'
import { hingedBoard } from './hinged-board.mjs'
import { flatScreen, flatScreenView } from './flat-screen.mjs'
import { spatialView, clipBounds } from '../camera/space-rig.mjs'
import { sweep } from '../inspect/sweep.mjs'
import { maskPlane } from '../compile/mask.mjs'
import { figure } from './actor.mjs'
import { createContacts } from './contact.mjs'
import { coverAt, frustumAt, parallaxAt } from './layout.mjs'
import { actionEvents, evaluateFrame, globalFrame } from '../evaluate/frame.mjs'
import { maskTexture } from '../compile/mask.mjs'
import { rig } from '../lighting/rig.mjs'
import { inkFactory } from '../materials/ink.mjs'
import { paperTexture } from '../materials/paper.mjs'
import { paperCamera, settings, frameCamera } from '../camera/optics.mjs'
import { createTarget } from '../render/msaa.mjs'
import { finish } from '../render/finish.mjs'
import { diagnosticIndex } from '../inspect/channels.mjs'
import { inspector, projectPaper } from '../inspect/projection.mjs'

const swatches = [0xb36451,0x549581,0x6274a6,0xe4b365,0xbc817a,0x919191]

export function createPaperStage(context,config,resources,plan,prepared,mode,inspection,assist) {
  const { THREE } = context
  const disposables = []
  const own = item => { disposables.push(item); return item }
  const dispose = () => { while (disposables.length) disposables.pop().dispose() }
  try {
    const renderer = own(context.renderer()), gl = renderer.getContext()
    renderer.toneMapping = THREE.NoToneMapping
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap
    renderer.debug.onShaderError = (gl,program,vertex,fragment) => {
      throw Error([gl.getProgramInfoLog(program),gl.getShaderInfoLog(vertex),gl.getShaderInfoLog(fragment)].join('\n'))
    }
    const quality = settings[mode], {width,height} = plan
    const camera = new THREE.PerspectiveCamera(32,width/height,.1,36)
    const scene = new THREE.Scene(), objects = new Map(), figures = new Map()
    const mask = prepared.windowMask && own(maskTexture(THREE,prepared.windowMask))
    const actorIds = Object.keys(plan.stage.paper.actors)
    const stageBounds = new THREE.Box3()
    for (const node of plan.stage.nodes) if (plan.assets[node.asset].kind==='actor') {
      const foot = new THREE.Vector3(...node.at)
      stageBounds.expandByPoint(foot)
      foot.y += resources.actors[node.asset].height
      stageBounds.expandByPoint(foot)
    }
    const lights = own(rig(THREE,scene,quality.shadow,{mask,drift:config.window?.drift ?? .017,
      center:stageBounds.getCenter(new THREE.Vector3())}))
    const paints = own(inkFactory(THREE,lights)), maps = new Map()
    for (const [id,art] of Object.entries(prepared.sheets)) {
      maps.set(id,{front:own(paperTexture(THREE,art.mips)),back:own(paperTexture(THREE,art.back))})
    }
    const stats = {uploadBytes:0,patchBytes:0,patchBuilds:0}
    const light = {key:1.08,listener:.62,background:.85,...config.speakerLight}
    const bindings = []
    function binding(actor,contacts) {
      const ids = actor ? [actor] : actorIds
      if (ids.length + 2*(contacts?.count ?? 0) + 64 > gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS)) {
        throw Error('paper contact/spot uniform capacity exceeded')
      }
      const defines = {CAST:ids.length}
      if (contacts?.count) defines.CONTACTS = contacts.count
      const uniforms = { beams:{value:ids.map(()=>new THREE.Vector4())},weight:{value:0},activeWeight:{value:0},
        keyGain:{value:light.key},dim:{value:actor ? light.listener : light.background},...contacts?.uniforms }
      bindings.push({actor,ids,uniforms,contacts})
      return {uniforms,defines}
    }
    for (const node of plan.stage.nodes) {
      const actor=plan.assets[node.asset].kind==='actor'
      const spec=(actor ? resources.actors : resources.props)[node.asset]
      const model=['paper-model','glb'].includes(spec.type)
      const isLampGlow = config.lamp?.glow === node.id + '.glow'
      const paint=(color,map,extra)=>{
        const b = binding()
        if (map && spec.type==='flat-screen') {
          b.uniforms.opacity = {value:1}
          return paints.ink(color,'ART FRINGE LAYER',map,b)
        }
        if (extra) {
          b.defines.PROP_GLOW = 1
          Object.assign(b.uniforms, extra)
        }
        return paints.ink(color,map ? (model ? 'ART MODEL' : 'ART') : '',map,b)
      }
      const f=own(model ? miniature(THREE,node.id,spec,context.models,paint,{isLampGlow}) :
        spec.type==='hinged-board' ? hingedBoard(THREE,node.id,spec,uri=>prepared.images[uri],paint,
          {media:assist?.media,fps:plan.fps,family:assist?.family,paper:true,lights,
            boardSpec:plan.stage.boards?.[node.id],isLampGlow}) :
        spec.type==='flat-screen' ? flatScreen(THREE,node.id,spec,prepared.images[spec.uri],paint) :
        figure(THREE,node,spec,plan,prepared,paints,maps,binding(actor ? node.id : null),stats,{isLampGlow}))
      figures.set(node.id,f)
      scene.add(...f.groups)
      objects.set(node.id,f.groups)
    }
    const plane = own(new THREE.PlaneGeometry())
    const uv = plane.attributes.uv
    for (let i=0; i<uv.count; i++) uv.setY(i,1-uv.getY(i))
    function add(id,material) {
      const mesh = new THREE.Mesh(plane,material)
      mesh.name = id
      mesh.receiveShadow = true
      scene.add(mesh)
      objects.set(id,[mesh])
      return mesh
    }
    for (const receiver of config.receivers) {
      const contacts = createContacts(THREE,receiver,[...figures.values()])
      const mesh = add(receiver.id,paints.ink(receiver.color,'',null,binding(null,contacts)))
      mesh.rotation.x = -Math.PI/2
      mesh.scale.set(...receiver.size,1)
      mesh.position.fromArray(receiver.center)
      mesh.castShadow = receiver.kind === 'table'
    }
    const pose = state => { for (const f of figures.values()) f.update(state) }
    const origin = evaluateFrame(plan,0).camera
    const spatial=plan.edit.some(({via})=>via && ['flat-to-depth','portal'].includes(via.kind))
    const extremes = new Set(plan.camera.map(key=>key.frame))
    for (const action of Object.values(plan.stage.actions)) {
      for (const event of actionEvents(action)) {
        const [start,end] = event.span
        for (const s of [start, Math.floor((start+end)/2), end-1, end]) extremes.add(s)
      }
    }
    const views = [...extremes].map(s=>{
      const state = evaluateFrame(plan,globalFrame(plan.stage,s,plan.frames))
      pose(state)
      return paperCamera(THREE,camera,plan,state,figures)
    })
    const layers = config.layers.map(layer=>{
      const {id,role,z={bg:-3,mid:.4,fg:1,glass:1.1}[role],offset=[0,0],scale=1} = layer
      const image = prepared.images[layer.uri]
      const map = own(new THREE.DataTexture(image.rgba,image.width,image.height))
      map.minFilter = map.magFilter = THREE.LinearFilter
      map.colorSpace = THREE.SRGBColorSpace
      map.needsUpdate = true
      const mask = layer.maskUri && own(maskTexture(THREE,prepared.masks[id]))
      const bind = binding()
      bind.uniforms.opacity = {value:layer.opacity ?? 1}
      if (layer.exteriorBox) {
        bind.defines.EXTERIOR = 1
        bind.uniforms.exteriorBox = {value:new THREE.Vector4(...layer.exteriorBox)}
      }
      if (mask) bind.uniforms.layerMask = {value:mask}
      const material = paints.ink(0xffffff,'ART FRINGE LAYER'+(mask?' MASKED':''),map,bind)
      const mesh = add(id,material)
      if (role === 'glass') {
        material.blending = THREE.NormalBlending
        material.transparent = true
        material.depthWrite = material.alphaToCoverage = false
      } else if (role === 'fg' ? layer.castShadow !== false : role === 'mid' && layer.castShadow === true) {
        mesh.castShadow = true
        const depth = own(new THREE.MeshDepthMaterial({ map,alphaTest:.5 }))
        if (mask) depth.onBeforeCompile = shader=>{
          shader.uniforms.layerMask = {value:mask}
          shader.fragmentShader = 'uniform sampler2D layerMask;\n'+shader.fragmentShader.replace('#include <map_fragment>',
            '#include <map_fragment>\ndiffuseColor.a *= texture(layerMask,vMapUv).r;')
        }
        mesh.customDepthMaterial = depth
      }
      const extent = new THREE.Box3()
      for (const view of [origin,...views]) {
        frameCamera(camera,{camera:view},view.aim)
        const shift = parallaxAt(new THREE.Vector3(),view.eye,origin.eye,layer.parallax)
        extent.union(frustumAt(THREE,camera,z).translate(shift.negate()))
      }
      extent.expandByScalar(.05)
      const {center,size} = coverAt(THREE,camera,z,image.width/image.height,scale,offset,extent)
      mesh.scale.set(...size)
      return {mesh,center,layer,z,mask:prepared.masks[id],
        alpha:layer.role==='bg' && spatial ? maskPlane(image,'alpha') : null}
    })
    const chart = inspection ? swatches.map(color=>{
      const mesh = new THREE.Mesh(plane,paints.ink(color,'CHART'))
      mesh.userData.diagnostic=true
      scene.add(mesh)
      return mesh
    }) : []
    const target = own(createTarget(THREE,renderer,Math.ceil(width*quality.scale),Math.ceil(height*quality.scale)))
    const lens = own(finish(THREE,renderer,camera,target.resolved,lights,quality))
    const detector = own(inspector(THREE,renderer,plan,objects))
    const evidence = {mode,fbo:target.evidence,shadowSizes:[quality.shadow,quality.shadow/2],beam:quality.beam,
      radius:quality.radius,compileCounts:prepared.geometryCompiles,cacheBytes:prepared.cacheBytes,peakBytes:prepared.peakBytes}
    function probes() {
      renderer.setRenderTarget(target.resolved)
      const {width,height} = target.resolved
      const sample = (u,v) => {
        const x=Math.floor(u*width), y=Math.floor(v*height)
        const values=new Float32Array(4)
        gl.readPixels(x,y,1,1,gl.RGBA,gl.FLOAT,values)
        if (gl.getError() !== gl.NO_ERROR) throw Error('linear probe unavailable')
        return {x,y:height-y-1,rgb:[...values.slice(0,3)]}
      }
      const result = {background:sample(.5,.92)}
      for (const id of actorIds) {
        const p=figures.get(id).uv(.50,.54).project(camera)
        if (Math.max(Math.abs(p.x),Math.abs(p.y)) < 1) result[id]=sample((1+p.x)/2,(1+p.y)/2)
      }
      return result
    }
    function place(state) {
      pose(state)
      camera.near=state.transition ? .005 : .1
      camera.far=state.transition ? 1e6 : 36
      const base=paperCamera(THREE,camera,plan,state,figures)
      const view=flatScreenView(base,state,plan.stage.boards) ?? spatialView(base,state,plan)
      if (view!==base) {
        view.focus=frameCamera(camera,{camera:view},view.aim)
        state.camera=view
      }
      for (const {mesh,center,layer,z} of layers) {
        mesh.position.copy(parallaxAt(center,view.eye,origin.eye,layer.parallax))
        if (layer.role === 'bg' && !layer.maskUri) {
          const box = frustumAt(THREE,camera,z)
          for (const axis of ['x','y']) if (mesh.position[axis]-mesh.scale[axis]/2 > box.min[axis]+1e-5 ||
              mesh.position[axis]+mesh.scale[axis]/2 < box.max[axis]-1e-5) {
            throw Error(`frame ${state.n} layer ${layer.id} uncovered background`)
          }
        }
      }
      if (state.transition) clipBounds(THREE,camera,scene)
      return view
    }
    sweep(THREE,plan,scene,camera,layers,place)
    function render(state,options={}) {
      const previous=renderer.getRenderTarget()
      const comparison=options.comparison ?? {}
      const view=place(state)
      view.radius = mode === 'preview' ? 0 : comparison.radius ?? view.radius
      const chartROI = []
      for (const [i,mesh] of chart.entries()) {
        mesh.visible = Boolean(options.calibration)
        if (!mesh.visible) continue
        const x = width/2+(i-2.5)*74, y = height*.63
        const z = view.focus*.89, pixel = 2*z*Math.tan(view.fovY*Math.PI/360)/height
        mesh.position.set((x-width/2)*pixel,(height/2-y)*pixel,-z).applyMatrix4(camera.matrixWorld)
        mesh.quaternion.copy(camera.quaternion)
        mesh.scale.set(68*pixel,68*pixel,1)
        chartROI.push({x,y,color:swatches[i]})
      }
      // Explicit tracking also works in daylight. By default ease it in with the stage lights.
      const tracking = comparison.speakerLight ?? light.enabled ?? (1-state.lighting[0])
      const strength = Number(tracking)
      const {lamp} = config
      lights.set(state,options.calibration,options.lightScale,{
        seconds:state.stageFrame*plan.fps.q/plan.fps.p,noAmbient:comparison.ambient === false,
        lamp:lamp && {wick:state.anchors[lamp.wick],glow:state.actions[lamp.glow]} })
      if (comparison.keyOnly) {
        lights.uniforms.rimFlux.value.setRGB(0,0,0)
        lights.uniforms.footFlux.value.setRGB(0,0,0)
        lights.uniforms.ceilingFlux.value.setRGB(0,0,0)
        lights.uniforms.fire.value = 0
      }
      const weights = state.paper.weights
      for (const {actor,ids,uniforms,contacts} of bindings) {
        contacts?.update(comparison.contacts !== false)
        uniforms.weight.value = strength*(weights[actor] ?? 0)
        uniforms.activeWeight.value = strength*state.paper.active
        for (const [i,id] of ids.entries()) {
          const f = figures.get(id)
          const axis = f.sheet.group.position.clone().lerp(f.eyes,.8775).sub(lights.uniforms.keyPoint.value).normalize()
          uniforms.beams.value[i].set(axis.x,axis.y,axis.z,strength*(weights[id] ?? 0))
        }
      }
      lights.uniforms.diagnostic.value = diagnosticIndex(options)
      try {
        target.resolve(scene,camera)
        lens.run(view.focus,{radius:view.radius},previous)
        if (options.warmup) return
        if (state.transition?.kind==='portal') return {camera:view,screen:detector.screen(camera,state)}
        const result = projectPaper({state,plan,camera,figures,detector,view})
        if (comparison.linear) result.linear = probes()
        if (chartROI.length) result.chart = chartROI
        if (inspection) result.stats = {...stats,...renderer.info.memory}
        return result
      } finally { renderer.setRenderTarget(previous) }
    }
    return { THREE,constructors:[THREE.Mesh,THREE.BufferGeometry,THREE.WebGLRenderer],
      renderer,render,dispose,mask:detector.mask,fbo:target.evidence,evidence }
  } catch (error) { dispose(); throw error }
}
