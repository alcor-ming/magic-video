import { ease } from '../evaluate/frame.mjs'

export function projectLens(camera) {
  camera.updateProjectionMatrix()
  camera.projectionMatrix.elements[9]=-(camera.userData.shift ?? 0)
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
}

export const policies = ['12-step', '8-step', 'analytical-cone', 'fixed-slices']

export const settings = {
  preview: { scale: .5, shadow: 1024, beam: 'analytical-cone', radius: 0 },
  final: { scale: 1, shadow: 2048, beam: '12-step', radius: 5 }
}

function cameraBasis(camera, eye, aim, up = [0,1,0]) {
  for (const v of [eye,aim,up]) {
    if (v?.length !== 3 || !v.every(Number.isFinite)) throw Error('invalid camera eye, aim or up')
  }
  const direction = camera.position.clone().fromArray(eye).sub(camera.position.clone().fromArray(aim))
  const right = camera.up.clone().fromArray(up)
  if (!(direction.length() > 1e-9 && right.length() > 1e-9)) throw Error('invalid camera direction or zero up')
  right.normalize().cross(direction.normalize())
  if (!(right.length() > 1e-5)) throw Error('invalid camera up parallel to view')
  return {direction,right:right.normalize()}
}

export function setView(camera, {eye, aim, up = [0,1,0], fovY, shift}) {
  cameraBasis(camera,eye,aim,up)
  camera.position.fromArray(eye)
  camera.up.fromArray(up)
  camera.lookAt(...aim)
  camera.fov = fovY
  camera.userData.shift = shift ?? 0
  projectLens(camera)
  camera.updateMatrixWorld()
}

export function frameCamera(camera, state, focusSpec) {
  setView(camera,state.camera)
  const axial = point => -camera.position.clone().fromArray(point).applyMatrix4(camera.matrixWorldInverse).z
  if (focusSpec) {
    const z = axial(focusSpec)
    if (!(z > camera.near && z < camera.far)) throw Error('invalid axial focus')
    return z
  }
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

export function paperCamera(THREE,camera,plan,state,figures) {
  const { shots } = plan.stage.paper
  function endpoint(shot,i) {
    const key = plan.camera[i], lead = figures.get(shot.lead)
    const {direction,right} = cameraBasis(camera,key.eye,state.anchors[key.aim],key.up)
    const up = new THREE.Vector3().crossVectors(direction,right)
    const points = []
    let focus = lead.eyes.clone(), bottom = .80, top = .08
    if (shot.preset === 'full') {
      for (const f of figures.values()) points.push(...f.body)
    } else {
      for (const id of [shot.lead,shot.partner].filter(Boolean)) {
        const f = figures.get(id)
        points.push(...f.head,f.eyes.clone().lerp(f.sheet.group.position,.43))
      }
      if (shot.partner) focus.lerp(figures.get(shot.partner).eyes,.5)
      if (shot.prop) points.push(...figures.get(shot.prop).body)
    }
    const tan = Math.tan(key.fovY*Math.PI/360)
    const center = new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3())
    let distance = 0
    for (const point of points) {
      const delta = point.clone().sub(center)
      distance = Math.max(distance,delta.dot(direction)+Math.max(Math.abs(delta.dot(right))/(.84*camera.aspect*tan),
        Math.abs(delta.dot(up))/((bottom-top)*tan)))
    }
    if (shot.preset === 'full') distance *= 1.12
    if (shot.preset === 'closeup-punch') {
      const m = lead.pose.faceMetrics
      const face = (m.chinY-m.foreheadY)*lead.art.height*lead.art.metresPerPixel
      distance = Math.max(distance,face/(.48*tan))
      center.copy(lead.eyes).addScaledVector(up,-.24*tan*distance).addScaledVector(right,.28*camera.aspect*tan*distance)
    } else center.addScaledVector(up,-(1-bottom-top)*tan*distance)
    if (shot.focus) focus.fromArray(state.anchors[shot.focus])
    return { eye:center.clone().addScaledVector(direction,distance),aim:center,focus,fovY:key.fovY,radius:shot.radius ?? 5 }
  }
  let view = state.camera, radius = 5, focusPoint = view.aim
  if (shots.length) {
    const i = shots.indexOf(state.paper.shot), a = endpoint(shots[i],i)
    if (i+1 < shots.length) {
      const b = endpoint(shots[i+1],i+1)
      const t = ease((state.stageFrame-shots[i].frame)/(shots[i+1].frame-shots[i].frame),plan.camera[i].ease)
      for (const k of ['eye','aim','focus']) a[k].lerp(b[k],t)
      for (const k of ['fovY','radius']) a[k] += (b[k]-a[k])*t
    }
    view = { ...view,eye:a.eye.toArray(),aim:a.aim.toArray(),fovY:a.fovY }
    focusPoint = a.focus.toArray()
    radius = a.radius
  }
  const focus = frameCamera(camera,{camera:view},focusPoint)
  return { ...view,focus,radius,viewOffset:null }
}
