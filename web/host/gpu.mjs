function requireCapabilities({ float, maxSamples }) {
  if (float !== true) throw Error('HDR requires EXT_color_buffer_float')
  if (!Number.isInteger(maxSamples) || maxSamples < 4) throw Error('4x MSAA requires integer MAX_SAMPLES >= 4')
}

export function hardwareEvidence(host, gl, system) {
  const { devices, featureStatus, auxAttributes, pid } = system
  const device = devices?.[0]?.deviceString
  const software = /swiftshader|warp|basic render driver|software adapter|llvmpipe|softpipe|lavapipe|software rasterizer/i
  if (software.test(JSON.stringify([gl, devices, auxAttributes?.glRenderer]))) throw Error('software GPU')
  if (!pid || auxAttributes?.inProcessGpu !== false || featureStatus?.webgl !== 'enabled' ||
      featureStatus.gpu_compositing !== 'enabled') throw Error('unknown or software compositing')
  const metal = host.backend === 'metal'
  const pattern = metal ? /ANGLE Metal Renderer:\s*(Apple [AM]\d+\w*(?: (?:Pro|Max|Ultra))?)/i :
    /ANGLE \([^,]+,\s*((?:NVIDIA|AMD|Intel|Radeon)[^,]*?)\s+Direct3D11/i
  const identity = renderer => renderer?.match(pattern)?.[1]?.toLowerCase()
  const actual = identity(gl.renderer)
  if (!/^Google Inc\. \(.+\)/i.test(gl.vendor) || !actual || !/ANGLE/i.test(gl.renderer) ||
      !/^WebGL 2/.test(gl.version) || !gl.attributes || !gl.trial?.pass) throw Error('masked or unknown GPU')
  if (actual !== identity(device) || (auxAttributes.glRenderer && actual !== identity(auxAttributes.glRenderer)) ||
      (metal && !/apple/i.test(devices[0].vendorString)) ||
      (metal && !/apple/i.test(gl.vendor)) || (!metal && host.backend !== 'd3d11')) throw Error('GPU conflict')
  requireCapabilities(gl)
  return { schema: 'GpuEvidence/v1', host, gl, system, hardware: true }
}

function probe(gl) {
  const resources = []
  const keep = (type, object) => {
    resources.push(() => gl[`delete${type}`](object))
    return object
  }
  function framebuffer(multisample) {
    const target = keep('Framebuffer', gl.createFramebuffer())
    gl.bindFramebuffer(gl.FRAMEBUFFER, target)
    let depth
    for (const [format, attachment] of [[gl.RGBA16F, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]]) {
      if (multisample) {
        const samples = gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES)
        if (!samples.includes(4)) throw Error(`4x MSAA unavailable for ${format}`)
        const buffer = keep('Renderbuffer', gl.createRenderbuffer())
        gl.bindRenderbuffer(gl.RENDERBUFFER, buffer)
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, format, 4, 4)
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, buffer)
      } else {
        const texture = keep('Texture', gl.createTexture())
        gl.bindTexture(gl.TEXTURE_2D, texture)
        gl.texStorage2D(gl.TEXTURE_2D, 1, format, 4, 4)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, attachment, gl.TEXTURE_2D, texture, 0)
        if (attachment === gl.DEPTH_ATTACHMENT) depth = texture
      }
    }
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('incomplete RGBA16F FBO')
    return { target, depth }
  }
  try {
    const resolved = framebuffer(false)
    const multi = framebuffer(true)
    const program = keep('Program', gl.createProgram())
    for (const [type, code] of [
      [gl.VERTEX_SHADER, `void main() { gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.); }`],
      [gl.FRAGMENT_SHADER, `precision highp float; uniform bool sampleDepth; uniform highp sampler2D depthMap;
        out vec4 outColor; void main(){outColor=sampleDepth?vec4(texture(depthMap,vec2(.5)).r):vec4(2.,1.,.5,.5);}`]
    ]) {
      const shader = keep('Shader', gl.createShader(type))
      gl.shaderSource(shader, `#version 300 es\n${code}`)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader))
      gl.attachShader(program, shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
    gl.useProgram(program)
    gl.viewport(0, 0, 4, 4)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.DEPTH_TEST)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.disable(gl.BLEND)
    gl.disable(gl.DEPTH_TEST)
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, multi.target)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, resolved.target)
    gl.blitFramebuffer(0, 0, 4, 4, 0, 0, 4, 4, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, resolved.target)
    const color = new Float32Array(4)
    gl.readPixels(1, 1, 1, 1, gl.RGBA, gl.FLOAT, color)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.uniform1i(gl.getUniformLocation(program, 'sampleDepth'), 1)
    gl.bindTexture(gl.TEXTURE_2D, resolved.depth)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    const pixel = new Uint8Array(4)
    gl.readPixels(1, 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    const error = gl.getError()
    if (error || !color.every((value, index) => Math.abs(value - [1, .5, .25, .25][index]) < .002) ||
        Math.abs(pixel[0] - 128) > 1) throw Error(`MSAA resolve failed: ${color}, depth ${pixel}, error ${error}`)
    return { pass: true, format: 'RGBA16F', samples: 4, color: [...color], depth: pixel[0] }
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.useProgram(null)
    gl.blendFunc(gl.ONE, gl.ZERO)
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
    for (const dispose of resources.reverse()) dispose()
  }
}

export function inspectContext(gl) {
  const debug = gl.getExtension('WEBGL_debug_renderer_info')
  if (!debug) throw Error('masked GPU')
  const float = !!gl.getExtension('EXT_color_buffer_float')
  const halfFloat = !!gl.getExtension('EXT_color_buffer_half_float')
  const maxSamples = gl.getParameter(gl.MAX_SAMPLES)
  requireCapabilities({ float, maxSamples })
  return { vendor: gl.getParameter(debug.UNMASKED_VENDOR_WEBGL),
    renderer: gl.getParameter(debug.UNMASKED_RENDERER_WEBGL), version: gl.getParameter(gl.VERSION),
    attributes: gl.getContextAttributes(), maxSamples,
    float, halfFloat, trial: probe(gl) }
}
