import { projection } from './rig.mjs'
import { cameraGLSL } from '../camera/optics.mjs'

export const beam = `
${cameraGLSL}
${projection}
uniform int strategy;
uniform float scatter;
vec2 interval(vec3 start, vec3 ray, float end) {
  float axial = dot(start, keyAxis), slope = dot(ray,keyAxis);
  float scale = pow(cos(.471239),2.);
  float quadratic = slope * slope - scale;
  float linear = slope * axial - scale * dot(ray,start);
  float constant = axial * axial - scale * dot(start,start);
  float discriminant = linear * linear - quadratic * constant;
  if (discriminant < 0. || abs(quadratic) < .000001) return vec2(0.);
  vec2 roots = (-linear + vec2(-1.,1.) * sqrt(discriminant)) / quadratic;
  float begin = min(roots.x,roots.y), finish = max(roots.x,roots.y);
  if (quadratic > 0.) {
    if (slope > 0.) { begin = finish; finish = end; }
    else { finish = begin; begin = 0.; }
  }
  if (axial + slope * (.5 * (begin + finish)) < 0.) return vec2(0.);
  return clamp(vec2(begin,finish),0.,end);
}
void main() {
  vec3 view = viewPoint(screenUV);
  vec3 origin = toWorld[3].xyz, ray = mat3(toWorld) * normalize(view);
  vec3 offset = origin - keyPoint;
  vec2 bounds = interval(offset,ray,length(view));
  float energy = 0.;
  int count = strategy == 0 ? 12 : strategy == 1 ? 8 : strategy == 2 ? 1 : 6;
  float slope = dot(ray,keyAxis);
  bool fixedLayers = strategy == 3 && abs(slope) > .0001;
  float start = bounds.x;
  float previous = opticalDepth(origin.y,origin.y + start * ray.y,start);
  for (int index = 0; index < 12; ++index) {
    if (index >= count || bounds.y <= start) break;
    float stop = mix(bounds.x, bounds.y, float(index+1)/float(count));
    if (fixedLayers) {
      float layer = slope > 0. ? float(index+1) : float(5-index);
      stop = index == 5 ? bounds.y : clamp((layer * 2.2 - dot(offset,keyAxis))/slope, start,bounds.y);
    }
    float middle = .5 * (start + stop);
    vec3 point = origin + ray * middle;
    vec3 vector = point - keyPoint;
    vec3 direction = normalize(vector);
    vec3 shadow = projectKey(point);
    float aperture = cone(direction) * windowLight(shadow.xy) * visibleKey(shadow);
    float extinction = opticalDepth(origin.y,origin.y + stop * ray.y,stop);
    float phase = .68 + .53 * max(0.,dot(-ray,direction));
    energy += (exp(-previous) - exp(-extinction)) * aperture * phase / max(1.,dot(vector,vector));
    previous = extinction;
    start = stop;
  }
  gl_FragColor = vec4(energy * scatter, -view.z, normalXY(view));
}`
