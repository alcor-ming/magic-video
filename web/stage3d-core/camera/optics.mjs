export const policies = ['12-step', '8-step', 'analytical-cone', 'fixed-slices']

export const settings = {
  preview: { scale: .5, shadow: 1024, beam: 'analytical-cone', radius: 0 },
  final: { scale: 1, shadow: 2048, beam: '12-step', radius: 5 }
}

export function frameCamera(camera, state) {
  camera.position.fromArray(state.camera.eye)
  camera.lookAt(...state.camera.aim)
  camera.fov = state.camera.fovY
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  const axial = point => -camera.position.clone().fromArray(point).applyMatrix4(camera.matrixWorldInverse).z
  const smooth = (start, end) => {
    const amount = Math.min(1, Math.max(0, (state.n - start) / (end - start)))
    return amount * amount * (3 - 2 * amount)
  }
  const weight = smooth(90,165) - smooth(270,345)
  return axial(state.anchors['host.eyes']) * (1 - weight) + axial(state.anchors['lamp.wick']) * weight
}

export const cameraGLSL = `
varying vec2 screenUV;
uniform highp sampler2D depthMap;
uniform mat4 inverseProjection, toWorld;
uniform float density, focus, radius;
uniform int diagnostic;
uniform vec3 air;
vec3 viewPoint(vec2 uv) {
  vec4 point = inverseProjection * vec4(vec3(uv,texture(depthMap,uv).r) * 2. - 1., 1.);
  return point.xyz / point.w;
}
vec2 normalXY(vec3 point) {
  vec3 plane = cross(dFdx(point), dFdy(point));
  return plane.xy / max(.00000001,length(plane));
}
float opticalDepth(float start, float end, float distanceToEye) {
  float low = min(start,end) - .18, high = max(start,end) - .18;
  float delta = high - low;
  if (delta < .001) return distanceToEye * density * exp(-.56 * max(low,0.));
  float base = min(delta, max(0., -low));
  float integrated = (exp(-.56 * max(low,0.)) - exp(-.56 * max(high,0.))) / .56;
  return density * distanceToEye * (base + integrated) / delta;
}`
