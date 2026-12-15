export function createTarget(THREE, renderer, width, height) {
  const gl = renderer.getContext()
  const supported = format => Array.from(gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES))
  const color = supported(gl.RGBA16F), depth = supported(gl.DEPTH_COMPONENT24)
  if (!color.includes(4) || !depth.includes(4)) throw Error('4x RGBA16F and DEPTH24 required')
  const options = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, colorSpace: THREE.LinearSRGBColorSpace }
  const target = new THREE.WebGLRenderTarget(width, height, options)
  const resolved = new THREE.WebGLRenderTarget(width, height,
    { ...options, depthTexture: new THREE.DepthTexture(width, height, THREE.UnsignedIntType) })
  const multisample = gl.createFramebuffer()
  renderer.setRenderTargetFramebuffer(target, multisample)
  renderer.setRenderTarget(target)
  function attach(format, attachment) {
    const buffer = gl.createRenderbuffer()
    gl.bindRenderbuffer(gl.RENDERBUFFER, buffer)
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, format, width, height)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, buffer)
    if (gl.getRenderbufferParameter(gl.RENDERBUFFER, gl.RENDERBUFFER_INTERNAL_FORMAT) !== format ||
        gl.getRenderbufferParameter(gl.RENDERBUFFER, gl.RENDERBUFFER_SAMPLES) !== 4) throw Error('wrong MSAA attachment')
    return buffer
  }
  const rgba16f = attach(gl.RGBA16F, gl.COLOR_ATTACHMENT0)
  const depth24 = attach(gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT)
  gl.bindRenderbuffer(gl.RENDERBUFFER, null)
  function complete() {
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('incomplete paper FBO')
  }
  complete()
  const samples = gl.getParameter(gl.SAMPLES)
  if (samples !== 4) throw Error('expected 4 samples')
  renderer.setRenderTarget(resolved)
  complete()
  const destination = gl.getParameter(gl.FRAMEBUFFER_BINDING)
  renderer.setRenderTarget(null)
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: { linearColor: { value: resolved.texture } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `uniform sampler2D linearColor;
      void main() {
        gl_FragColor = vec4(texelFetch(linearColor, ivec2(gl_FragCoord.xy), 0).rgb, 1.);
        #include <colorspace_fragment>
      }`,
    blending: THREE.NoBlending, depthTest: false, depthWrite: false, toneMapped: false
  }))
  quad.frustumCulled = false
  const output = new THREE.Camera()
  renderer.outputColorSpace = THREE.SRGBColorSpace
  function resolve(scene, camera) {
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, destination)
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, multisample)
    renderer.setRenderTarget(null)
  }
  function draw(scene, camera) {
    resolve(scene, camera)
    renderer.render(quad, output)
  }
  return { draw, resolve, resolved, evidence: { color, depth, samples, formats: ['RGBA16F', 'DEPTH_COMPONENT24'],
    multisampleBytes: width * height * 4 * 12, resolveBytes: width * height * 12 }, dispose() {
    gl.deleteRenderbuffer(rgba16f)
    gl.deleteRenderbuffer(depth24)
    gl.deleteFramebuffer(multisample)
    target.dispose()
    resolved.dispose()
    quad.geometry.dispose()
    quad.material.dispose()
  } }
}
