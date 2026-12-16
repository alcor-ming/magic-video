import { sample } from '../evaluate/frame.mjs'
import { setView } from '../camera/optics.mjs'
import { rig } from '../lighting/rig.mjs'
import { inkFactory } from '../materials/ink.mjs'
import { miniature } from '../world/miniature.mjs'
import { createContacts } from '../world/contact.mjs'
import { ink, cream, yellow } from './art.mjs'

export function diorama(spec,{context,renderer,compositor,props,width,height}) {
  const {THREE:T,models}=context
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(36,width/height,.05,50)
  const lights=rig(T,scene,1024,{center:new T.Vector3(0,.5,0),drift:0})
  const paints=inkFactory(T,lights)
  const lighting=['day','dusk','night'].map(key=>Number(key===(spec.lighting ?? 'dusk')))
  const figures=spec.nodes.map(({id,prop,at})=>{
    const art=props[prop]
    const f=miniature(T,id,{...art,receiver:'desk'},models,
      (c,map)=>paints.ink(c,map?'PAGE ART MODEL':'PAGE',map))
    f.sheet.group.position.fromArray(at)
    scene.add(f.sheet.group)
    return f
  })
  const contacts=createContacts(T,{id:'desk',center:[0,0,0]},figures)
  const floor=new T.Mesh(new T.BoxGeometry(20,.08,20),paints.ink('#438383','PAGE',null,
    {defines:{CONTACTS:contacts.count},uniforms:contacts.uniforms}))
  floor.position.y=-.04
  floor.receiveShadow=true
  scene.background=new T.Color().setRGB(.07,.19,.24)
  const overlay=new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({
    transparent:true,depthTest:false,depthWrite:false,uniforms:{labels:{value:null}},
    vertexShader:'varying vec2 p;void main(){p=vec2(uv.x,1.-uv.y);gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:'uniform sampler2D labels;varying vec2 p;void main(){gl_FragColor=texture2D(labels,p);}'
  }))
  overlay.frustumCulled=false
  scene.add(floor,overlay)
  const target=new T.WebGLRenderTarget(width,height,{samples:4})
  let leased
  return {draw(a,spec,frame) {
    const view=sample(spec.camera,frame,k=>[...k.eye,...k.aim,k.fovY])
    a.state.view={eye:view.slice(0,3),aim:view.slice(3,6),fovY:view[6]}
    a.text('title',spec.title,960,125,54,cream,'title',1100)
    for (const [i,node] of spec.nodes.entries()) {
      const [yaw,section]=sample(node.keys,frame,k=>[k.yaw,k.section ?? 0])
      a.state.transforms.push({id:node.id,yaw,section})
      const art=figures[i].spec
      if (art.uri) a.state.assetUses.push(art.uri)
      if (!node.label) continue
      const x=960+(i-(figures.length-1)/2)*Math.min(360,900/Math.max(1,figures.length-1))
      a.rect(x-156,762,312,62,ink,14)
      a.dot(x-129,793,8,yellow)
      a.text(node.id,node.label,x+8,793,32,cream,'label',222)
    }
  },textureFrame(state,pool) {
    if (leased) throw Error('diorama target in use')
    const labels=pool.borrow(state,true)
    const shadow=renderer.shadowMap
    const {enabled,type}=shadow
    try {
      overlay.material.uniforms.labels.value=labels.texture
      setView(camera,state.view)
      for (const [i,f] of figures.entries()) {
        const {yaw,section}=state.transforms[i]
        f.setSection(section)
        f.sheet.group.rotation.y=(yaw+(f.spec.yaw ?? 0))*Math.PI/180
        f.sheet.group.updateMatrixWorld(true)
      }
      contacts.update(true)
      lights.set({lighting},false,1,{seconds:0})
      shadow.enabled=true
      shadow.type=T.PCFShadowMap
      compositor.warmup(target,()=>renderer.render(scene,camera))
      const lease={texture:target.texture,target,width,height,origin:'bottom-left',colorSpace:'srgb',alpha:false,
        release(){if (leased===lease) leased=null}}
      leased=lease
      return lease
    } finally {
      shadow.enabled=enabled
      shadow.type=type
      overlay.material.uniforms.labels.value=null
      labels.release()
    }
  },dispose(){
    for (const f of figures) f.dispose()
    floor.geometry.dispose()
    overlay.geometry.dispose()
    overlay.material.dispose()
    paints.dispose()
    lights.dispose()
    target.dispose()
  }}
}
