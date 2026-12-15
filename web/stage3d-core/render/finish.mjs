import { beam } from '../lighting/beam.mjs'
import { cameraGLSL, policies } from '../camera/optics.mjs'

const atmosphere = `
${cameraGLSL}
uniform sampler2D radiance, scattering;
uniform vec3 keyFlux;
uniform vec2 size, scatterSize;
void main() {
  vec3 view = viewPoint(screenUV);
  vec3 point = (toWorld * vec4(view,1.)).xyz;
  float depth = -view.z;
  vec2 normal = normalXY(view);
  float extinction = opticalDepth(toWorld[3].y,point.y,length(view));
  vec3 color = texture(radiance, screenUV).rgb;
  vec2 cell = screenUV * scatterSize - .5;
  vec2 weights = fract(cell);
  float energy = 0., total = 0.;
  for (int index = 0; index < 4; index++) {
    vec2 side = vec2(index % 2,index / 2);
    vec4 sampleData = texture(scattering,(floor(cell) + side + .5) / (scatterSize));
    vec2 blend = mix(1. - weights, weights, side);
    float weight = blend.x * blend.y * (1. - smoothstep(.025,.13,abs(depth - sampleData.y) / depth))
      / (1. + 3. * length(normal - sampleData.zw));
    energy += sampleData.x * weight;
    total += weight;
  }
  vec3 light = keyFlux * (energy / max(.00001,total));
  float coc = clamp(8. * (1. - focus / depth),-radius,radius);
  vec3 result = mix(air,color,exp(-extinction)) + light;
  if (diagnostic > 0) {
    result = color;
    if (diagnostic == 6) result = vec3(depth / 20.);
    if (diagnostic == 7) result = light * 6.;
    if (diagnostic == 8) result = vec3(max(-coc,0.),0.,max(coc,0.)) / 5.;
    coc = 0.;
  }
  gl_FragColor = vec4(result, coc);
}`

const output = `
varying vec2 screenUV;
uniform sampler2D source;
uniform vec2 size;
uniform int diagnostic;
#ifdef PAPER_STAGE
  uniform float dayWeight;
#endif
vec3 shoulder(vec3 color) {
  float exposure = dot(color,vec3(.2126,.7152,.0722));
  float mapped = exposure <= .8 ? exposure : .8 + .2 * (1. - exp(-5. * (exposure - .8)));
  vec3 delta = color * (mapped / max(exposure,.000001)) - mapped;
  float hi = max(delta.r,max(delta.g,delta.b));
  float lo = -min(delta.r,min(delta.g,delta.b));
  float limit = min((1. - mapped) / max(hi,.000001),mapped / max(lo,.000001));
  return mapped + delta * min(limit,1.);
}
void main() {
  vec4 center = texture(source,screenUV);
  vec3 color = center.rgb;
  float radius = abs(center.a);
  if (radius > .72) {
    float total = 1.;
    vec2 spiral = vec2(1.,0.);
    for (int index = 0; index < 8; index++) {
      vec2 offset = spiral * sqrt((float(index)+.5) / 8.) * radius / size;
      vec4 other = texture(source,screenUV + offset);
      float weight = step(0.,center.a * other.a) * (1. - smoothstep(.35,1.15,abs(center.a - other.a)));
      color += other.rgb * weight;
      total += weight;
      spiral = mat2(-.73737,.67549,-.67549,-.73737) * spiral;
    }
    color = mix(center.rgb,color / total,smoothstep(.72,1.6,radius));
  }
  if (diagnostic == 0) {
    vec3 graded = shoulder(color * (1. - .13 * smoothstep(.35,.72,length(screenUV-.5))));
    #ifdef PAPER_STAGE
      color = mix(graded,color,dayWeight);
    #else
      color = graded;
    #endif
  }
  gl_FragColor = vec4(color,1.);
  #ifdef PAPER_STAGE
    gl_FragColor = sRGBTransferOETF(gl_FragColor);
  #else
    #include <colorspace_fragment>
  #endif
}`

export function finish(THREE, renderer, camera, resolved, rig, quality) {
  const { width, height } = resolved
  const hdr = { type: THREE.HalfFloatType, depthBuffer: false, colorSpace: THREE.LinearSRGBColorSpace }
  const scattering = new THREE.WebGLRenderTarget(Math.ceil(width/2),Math.ceil(height/2),
    { ...hdr, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
  const composite = new THREE.WebGLRenderTarget(width,height,hdr)
  const uniforms = { ...rig.uniforms, inverseProjection: { value: camera.projectionMatrixInverse },
    toWorld: { value: camera.matrixWorld }, focus: { value: 0 }, radius: { value: quality.radius },
    strategy: { value: policies.indexOf(quality.beam) }, size: { value: new THREE.Vector2(width,height) },
    radiance: { value: resolved.texture }, depthMap: { value: resolved.depthTexture },
    scatterSize: { value:new THREE.Vector2(scattering.width,scattering.height) },
    scattering: { value: scattering.texture }, source: { value: composite.texture } }
  const geometry = new THREE.PlaneGeometry(2,2)
  const passes = [beam, atmosphere, output].map(fragmentShader => {
    const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      defines: rig.uniforms.dayWeight && fragmentShader === output ? {PAPER_STAGE:1} : {},
      uniforms, vertexShader: `varying vec2 screenUV;
        void main(){ screenUV = uv; gl_Position = vec4(position.xy,0.,1.); }`, fragmentShader,
      toneMapped: false, depthTest: false, depthWrite: false, blending: THREE.NoBlending
    }))
    mesh.frustumCulled = false
    return mesh
  })
  const targets = [scattering, composite, null]
  return { run(focus, comparison, outputTarget = null) {
    uniforms.focus.value = focus
    uniforms.radius.value = comparison?.radius ?? quality.radius
    uniforms.strategy.value = policies.indexOf(comparison?.beam ?? quality.beam)
    if (uniforms.strategy.value < 0) throw Error('unknown beam strategy')
    const previous = renderer.getRenderTarget()
    try {
      targets[2] = outputTarget
      for (const [index, mesh] of passes.entries()) {
        renderer.setRenderTarget(targets[index])
        renderer.render(mesh,camera)
      }
    } finally {
      renderer.setRenderTarget(previous)
    }
  }, dispose() {
    geometry.dispose()
    for (const mesh of passes) mesh.material.dispose()
    scattering.dispose()
    composite.dispose()
  } }
}
