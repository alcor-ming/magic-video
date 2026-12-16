// Texture pages, the finished stage and the screen mask all belong to one renderer.
export function pagePass(T,renderer,width,height,atlas,legacy=false) {
  const targets=new Map()
  function target(name,world=false) {
    if (!targets.has(name)) targets.set(name,new T.WebGLRenderTarget(width,height,{
      depthBuffer:world,samples:world && legacy ? 4 : 0,
      colorSpace:world && legacy ? T.SRGBColorSpace : T.NoColorSpace}))
    return targets.get(name)
  }
  const uniforms={size:{value:new T.Vector2(width,height)},inverseH:{value:new T.Matrix3()},
    ...Object.fromEntries(['page','portraits','mask','world','mode','shell','turn','encoded'].map(k=>[k,{value:null}]))}
  const material=new T.ShaderMaterial({uniforms,depthWrite:false,depthTest:false,toneMapped:false,
    vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:`
    uniform sampler2D page,portraits,mask,world;
    uniform int mode;
    uniform bool shell,encoded;
    uniform float turn;
    uniform mat3 inverseH;
    uniform vec2 size;
    vec3 fetchColor(ivec2 p){
      vec4 c=texelFetch(page,p,0);
      return encoded ? sRGBTransferOETF(c).rgb : c.rgb;
    }
    vec3 disc(vec2 xy){
      // The second face has its own upright UV basis. Radius grows to cover all four corners.
      float a=turn*3.14159265, k=abs(cos(a)), edge=.014*sin(a);
      vec2 q=(xy-.5*size)/size.y;
      float radius=mix(length(.5*size/size.y),.47,sin(a)*sin(a));
      vec3 bg=mix(vec3(.045,.095,.15),vec3(.15,.29,.31),xy.y/size.y);
      if(abs(q.y)>radius) return bg;
      float extent=sqrt(max(0.,radius*radius-q.y*q.y))*k;
      if(abs(q.x)>extent+edge) return bg;
      float side=turn<.5 ? 1. : -1.;
      if(abs(q.x-side*edge)>extent || k<.00001)
        return mix(vec3(.51,.24,.15),vec3(.99,.76,.46),smoothstep(-edge,edge,q.x+side*extent));
      vec2 uv=vec2((q.x-side*edge)/k,-q.y)/(size/size.y)*mix(1.,1.44,sin(a))+.5;
      if(any(lessThan(uv,vec2(0.))) || any(greaterThanEqual(uv,vec2(1.)))) return vec3(.95,.76,.49);
      return fetchColor(ivec2(uv*size))*(.84+.16*k);
    }
    void main(){
      ivec2 p=ivec2(gl_FragCoord.xy);
      vec2 xy=vec2(gl_FragCoord.x,size.y-gl_FragCoord.y);
      vec3 color;
      if(mode==1) color=fetchColor(ivec2(xy));
      else if(mode==2){
        vec3 h=inverseH*vec3(xy,1.);
        vec2 uv=h.xy/h.z;
        color=texelFetch(world,p,0).rgb;
        if(texelFetch(mask,p+ivec2(int(size.x),0),0).r>.5)
          color=fetchColor(ivec2(clamp(vec2(uv.x,1.-uv.y)*size,vec2(0.),size-1.)));
      } else if(mode==3) color=disc(xy);
      else color=fetchColor(p);
      if(shell){
        vec2 pos=xy/size*vec2(1920.,1080.);
        bool rightSide=pos.x>960.;
        vec2 uv=(pos-vec2(rightSide?1576.:104.,600.))/vec2(240.,244.);
        if(all(greaterThanEqual(uv,vec2(0.))) && all(lessThan(uv,vec2(1.)))){
          uv.x=(uv.x+(rightSide?1.:0.))*.5;
          vec4 a=texture2D(portraits,uv);
          color=mix(color,a.rgb,a.a);
        }
      }
      gl_FragColor=vec4(color,1.);
    }`})
  const geometry=new T.PlaneGeometry(2,2), mesh=new T.Mesh(geometry,material)
  mesh.frustumCulled=false
  const camera=new T.Camera()
  function scoped(output,draw,world=false) {
    const previous=renderer.getRenderTarget()
    const viewport=renderer.getViewport(new T.Vector4())
    const scissor=renderer.getScissor(new T.Vector4())
    const test=renderer.getScissorTest()
    const color=renderer.getClearColor(new T.Color()), alpha=renderer.getClearAlpha()
    const {autoClear,shadowMap,outputColorSpace,toneMapping}=renderer
    const shadows=shadowMap.autoUpdate
    try {
      renderer.setRenderTarget(output)
      renderer.setViewport(0,0,output?.width ?? width,output?.height ?? height)
      renderer.setScissor(0,0,output?.width ?? width,output?.height ?? height)
      renderer.setScissorTest(false)
      renderer.setClearColor(0,1)
      renderer.autoClear=shadowMap.autoUpdate=world
      renderer.clear(true,true,true)
      return draw()
    } finally {
      shadowMap.autoUpdate=shadows
      renderer.autoClear=autoClear
      if (renderer.outputColorSpace!==outputColorSpace) renderer.outputColorSpace=outputColorSpace
      renderer.toneMapping=toneMapping
      renderer.setViewport(viewport)
      renderer.setScissor(scissor)
      renderer.setScissorTest(test)
      renderer.setClearColor(color,alpha)
      renderer.setRenderTarget(previous)
    }
  }
  function pass(output,map,mode,overlay,screen,mask,turn) {
    scoped(output,()=>{
      uniforms.page.value=map
      uniforms.encoded.value=map.colorSpace===T.SRGBColorSpace
      uniforms.mode.value=mode
      uniforms.shell.value=Boolean(overlay)
      uniforms.portraits.value=overlay ?? null
      uniforms.turn.value=turn ?? 0
      uniforms.mask.value=mask ?? null
      uniforms.world.value=mode===2 ? target('world',true).texture : null
      if (mode===2) uniforms.inverseH.value.set(...screen.H).invert()
      try { renderer.render(mesh,camera) }
      finally { for (const k of ['page','portraits','world','mask']) uniforms[k].value=null }
    })
  }
  function draw(lease,diagnostics,slot=0) {
    const output=target(slot)
    pass(output,lease.texture,lease.target ? 0 : 1)
    if (!diagnostics) return
    const source=lease.target ? new Uint8Array(width*height*4) :
      lease.texture.image.getContext('2d').getImageData(0,0,width,height).data
    if (lease.target) renderer.readRenderTargetPixels(lease.target,0,0,width,height,source)
    const result=new Uint8Array(source.length)
    renderer.readRenderTargetPixels(output,0,0,width,height,result)
    for (let i=0;i<source.length;i++) {
      const j=lease.target ? i : (height-1-Math.floor(i/(4*width)))*4*width+i%(4*width)
      if (result[j]!==source[i]) throw Error('page byte mismatch '+i)
    }
    return source.length
  }
  return {draw,world:fn=>scoped(target('world',true),fn,true),warmup:(out,fn)=>scoped(out,fn,true),
    present(state,screen,mask) {
      const t=state.transition
      const disc=t?.kind==='disc', face=disc ? Number(t.u>=.5) : 0
      const stage=disc ? t.faces[face].source.kind==='Stage' :
        state.primarySurface.kind==='Stage' && !screen?.H
      const mode=disc ? 3 : screen?.H && !screen.locked ? 2 : 0
      const map=stage ? target('world',true).texture : target(face).texture
      pass(null,map,mode,state.shell && atlas.paint(state),screen,mask,t?.u)
    },
    dispose(){ for (const out of targets.values()) out.dispose()
      geometry.dispose(); material.dispose(); atlas?.dispose() } }
}
