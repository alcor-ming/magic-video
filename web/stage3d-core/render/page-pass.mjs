// Opaque sRGB byte transport. Neither pass uses tone mapping, filtering or another transfer curve.
export function pagePass(THREE,renderer,width,height,atlas) {
  const target = new THREE.WebGLRenderTarget(width,height,{depthBuffer:false})
  const uniforms = {page:{value:null},portraits:{value:null},base:{value:true},shell:{value:false},
    size:{value:new THREE.Vector2(width,height)}}
  const material = new THREE.ShaderMaterial({uniforms,depthWrite:false,depthTest:false,toneMapped:false,
    vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:`
    uniform sampler2D page,portraits;
    uniform bool base,shell;
    uniform vec2 size;
    void main(){
      ivec2 p=ivec2(gl_FragCoord.xy);
      if(base) p.y=int(size.y)-1-p.y;
      vec3 color=texelFetch(page,p,0).rgb;
      if(shell){
        vec2 xy=vec2(gl_FragCoord.x,size.y-gl_FragCoord.y)/size*vec2(1920.,1080.);
        bool rightSide=xy.x>960.;
        vec2 uv=(xy-vec2(rightSide?1576.:104.,600.))/vec2(240.,244.);
        if(all(greaterThanEqual(uv,vec2(0.))) && all(lessThan(uv,vec2(1.)))){
          uv.x=(uv.x+(rightSide?1.:0.))*.5;
          vec4 a=texture2D(portraits,uv);
          color=mix(color,a.rgb,a.a);
        }
      }
      gl_FragColor=vec4(color,1.);
    }`})
  const geometry = new THREE.PlaneGeometry(2,2)
  const mesh = new THREE.Mesh(geometry,material)
  mesh.frustumCulled = false
  const camera = new THREE.Camera()
  function pass(output,map,overlay) {
    const previous = renderer.getRenderTarget()
    const viewport = renderer.getViewport(new THREE.Vector4())
    const scissor = renderer.getScissor(new THREE.Vector4())
    const test = renderer.getScissorTest()
    const color = renderer.getClearColor(new THREE.Color())
    const alpha = renderer.getClearAlpha()
    const {autoClear,shadowMap} = renderer
    const shadows = shadowMap.autoUpdate
    try {
      renderer.setRenderTarget(output)
      renderer.setViewport(0,0,width,height)
      renderer.setScissor(0,0,width,height)
      renderer.setScissorTest(false)
      renderer.setClearColor(0,1)
      renderer.autoClear = shadowMap.autoUpdate = false
      renderer.clear(true,true,true)
      uniforms.page.value = map
      uniforms.base.value = Boolean(output)
      uniforms.shell.value = Boolean(overlay)
      uniforms.portraits.value = overlay ?? null
      renderer.render(mesh,camera)
    } finally {
      uniforms.page.value = uniforms.portraits.value = null
      shadowMap.autoUpdate = shadows
      renderer.autoClear = autoClear
      renderer.setRenderTarget(previous)
      renderer.setViewport(viewport)
      renderer.setScissor(scissor)
      renderer.setScissorTest(test)
      renderer.setClearColor(color,alpha)
    }
  }
  function draw(lease,diagnostics) {
    pass(target,lease.texture)
    if (!diagnostics) return
    const source = lease.texture.image.getContext('2d').getImageData(0,0,width,height).data
    const result = new Uint8Array(source.length)
    renderer.readRenderTargetPixels(target,0,0,width,height,result)
    for (let i=0;i<source.length;i++) {
      const j = (height-1-Math.floor(i/(4*width)))*4*width+i%(4*width)
      if (result[j]!==source[i]) throw Error('page byte mismatch '+i)
    }
    return source.length
  }
  return { draw, present(state) { pass(null,target.texture,state.shell && atlas.paint(state)) },
    dispose(){ target.dispose(); geometry.dispose(); material.dispose(); atlas?.dispose() } }
}
