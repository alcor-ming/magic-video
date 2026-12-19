import { projection } from '../lighting/rig.mjs'
import { soleProfile } from '../world/contact.mjs'

const vertexShader = `
varying vec3 worldPoint, outward;
varying vec2 paperUV;
void main() {
  vec4 point = modelMatrix * vec4(position, 1.);
  worldPoint = point.xyz;
  outward = normalize(mat3(modelMatrix) * normal);
  paperUV = uv;
  gl_Position = projectionMatrix * viewMatrix * point;
}`

const fragmentShader = `
${projection}
uniform mat4 rimProjection;
uniform highp sampler2DShadow rimMap;
uniform vec3 fillSky, fillGround, rimFlux, rimPoint, footPoint, footFlux, wickPoint, soleLeft, soleRight;
uniform vec3 ink;
#ifdef PAPER_STAGE
  uniform float dayWeight;
  uniform vec3 ceilingPoint, ceilingFlux;
  #ifdef EXTERIOR
    uniform vec4 exteriorBox;
  #endif
  // A finite luminous area gives a broad pool without a singularity near the desk.
  float softLamp(vec3 delta, vec3 normalW, float radius) {
    float d2 = dot(delta,delta);
    float facing = dot(normalW,delta) * inversesqrt(max(.0001,d2));
    return max(0.,.45+.55*facing) / (d2+radius*radius);
  }
#endif
uniform sampler2D artwork;
#ifdef FRONT
  uniform vec4 head;
#endif
#ifdef PATCH
  uniform sampler2D patchMap;
  uniform vec4 patchRect;
#endif
#ifdef LAYER
  uniform float opacity;
  #ifdef MASKED
    uniform sampler2D layerMask;
  #endif
#endif
#ifdef CONTACTS
  uniform vec4 footData[CONTACTS];
  uniform vec2 footAxes[CONTACTS];
#endif
#ifdef CAST
  uniform vec4 beams[CAST];
  uniform float weight, activeWeight, keyGain, dim;
#endif
#ifdef PROP_GLOW
  uniform float propGlow;
  uniform vec3 propGlowColor;
#endif
uniform vec2 dye;
uniform float fire, mood, lightScale;
uniform int diagnostic;
varying vec3 worldPoint, outward;
varying vec2 paperUV;
float protectedLight(float refY, float energy) {
  if (refY <= mood) return energy;
  float shoulder = .15 * mood;
  return energy * (mood + shoulder * tanh((refY - mood) / shoulder)) / refY;
}
${soleProfile}
float contact(vec3 foot) {
  vec2 local = (worldPoint.xz - foot.xz) / vec2(.165,.073);
  return soleProfile(local) * (1. - smoothstep(0., .18, foot.y));
}
vec3 lamp(vec3 flux, vec3 delta, vec3 axis, float radius, float cutoff) {
  float distance2 = dot(delta, delta);
  return flux * max(dot(axis, normalize(delta)), 0.) * (1. - smoothstep(.24, 1., distance2 / (cutoff * cutoff)))
    / max(distance2, radius * radius);
}
void main() {
  vec3 normalW = normalize(outward) * (gl_FrontFacing ? 1. : -1.);
  vec4 base = vec4(ink, 1.);
  float protect = 0.;
  #ifdef ART
    base = textureGrad(artwork, paperUV, dFdx(paperUV), dFdy(paperUV));
    #ifdef MODEL
      base.rgb *= ink;
    #endif
    #ifndef FRINGE
      base.a = 1.;
    #endif
    #ifdef LAYER
      base.a *= opacity;
      #ifdef MASKED
        base.a *= texture(layerMask,paperUV).r;
      #endif
      if (base.a <= 0.) discard;
    #endif
    #ifdef FRONT
      protect = 1. - smoothstep(.8,1.,length((paperUV-head.xy)/head.zw));
    #endif
    #ifdef PATCH
      vec2 pos = (paperUV-patchRect.xy)/patchRect.zw;
      vec2 gx = dFdx(pos), gy = dFdy(pos);
      if (all(greaterThanEqual(pos,vec2(0.))) && all(lessThanEqual(pos,vec2(1.)))) {
        base.rgb = textureGrad(patchMap,pos,gx,gy).rgb;
      }
    #endif
    #ifdef HOST
      protect = 1. - smoothstep(.80,1.,length((paperUV - vec2(.485,.278)) / vec2(.211,.137)));
    #endif
  #endif
  #ifdef CHART
    protect = 1.;
  #endif
  float ambientVisibility = 1.;
  #ifdef FLOOR
    ambientVisibility -= max(contact(soleLeft), contact(soleRight));
  #endif
  #ifdef CONTACTS
    float blocked = 0.;
    for (int i=0; i<CONTACTS; ++i) {
      vec4 f = footData[i];
      vec2 axis = footAxes[i], d = worldPoint.xz-f.xy;
      vec2 local = vec2(dot(d,axis),dot(d,vec2(-axis.y,axis.x)));
      blocked = max(blocked,f.z*soleProfile(local/(f.w*vec2(1.,.44))));
    }
    ambientVisibility -= blocked;
  #endif
  vec3 indirect = mix(fillGround, fillSky, .5 + .5 * normalW.y);
  vec3 delta = keyPoint - worldPoint;
  vec3 lightDir = normalize(delta);
  float incidence = max(0., dot(lightDir, normalW));
  vec3 key = keyFlux * cone(-lightDir) * incidence / max(.25, dot(delta, delta));
  vec3 coord = projectKey(worldPoint + normalW * (.002 + .009 * (1. - incidence)));
  coord.z -= .00005;
  vec3 stepUV = vec3(vec2(.68 * texel), 0.);
  float pcf = .25 * (visibleKey(coord + stepUV) + visibleKey(coord - stepUV)
    + visibleKey(coord + vec3(stepUV.x,-stepUV.y,0.)) + visibleKey(coord + vec3(-stepUV.x,stepUV.y,0.)));
  float shade = pcf * windowLight(projectKey(worldPoint).xy);
  vec3 back = rimPoint - worldPoint;
  vec4 rimUV = rimProjection * vec4(worldPoint + normalize(back) * .008, 1.);
  vec3 rimCoord = rimUV.xyz / rimUV.w;
  float aperture = 1. - smoothstep(.59,1.,2. * length(rimCoord.xy - .5));
  float rimVisible = texture(rimMap, rimCoord - vec3(0.,0.,.0002));
  vec3 rim = rimFlux * aperture / max(.1,dot(back, back));
  float rimFacing = dot(normalW, normalize(back));
  vec3 frontRim = rim * max(0.,rimFacing);
  #ifdef PAPER_STAGE
    vec3 foot = ceilingFlux * softLamp(ceilingPoint-worldPoint,normalW,1.85)
              + footFlux * softLamp(footPoint-worldPoint,normalW,1.65);
    // Roll off hot spots on near-white cutouts before multiplying by the painted colors.
    float peakLamp = foot.r / max(lightScale,.00001);
    if (peakLamp > .92) foot *= (.92 + .18*tanh((peakLamp-.92)/.18)) / peakLamp;
    #ifdef EXTERIOR
      vec2 edge = min(paperUV-exteriorBox.xy,exteriorBox.zw-paperUV);
      foot *= 1. - smoothstep(-.012,.012,min(edge.x,edge.y));
    #endif
  #else
    vec3 foot = lamp(footFlux, footPoint - worldPoint, normalW, .45, 3.65);
  #endif
  vec3 glow = lamp(vec3(.185,.064,.016) * fire, wickPoint - worldPoint, normalW, .225, 1.12);
  #ifdef LANTERN
    glow = vec3(0.);
  #endif
  vec3 reference = indirect + key + frontRim + foot + glow;
  vec3 direct = key * shade + frontRim * rimVisible + foot + glow;
  #ifdef CAST
    vec3 untracked = ambientVisibility*indirect+direct;
    float spot = 0.;
    for (int i=0; i<CAST; ++i) {
      spot += beams[i].w*smoothstep(.956304756,.987688341,dot(-lightDir,beams[i].xyz));
    }
    float attenuation = 1.-(1.-dim)*(activeWeight-weight);
    vec3 tracked = key*shade + foot + dayWeight*indirect*ambientVisibility;
    direct = attenuation*(direct-glow) + (keyGain-1.)*spot*tracked + glow;
    indirect *= attenuation;
  #endif
  vec3 actual = ambientVisibility * indirect + direct;
  float refY = luminance(reference), energy = luminance(actual);
  #ifdef CAST
    float neutral = luminance(untracked);
    energy = clamp(energy,neutral*.96,neutral*1.04);
    actual = mix(actual,untracked,protect);
  #endif
  vec3 tint = energy > 0. ? actual / energy - 1. : vec3(0.);
  float peak = max(max(abs(tint.x),abs(tint.y)),abs(tint.z));
  vec3 chroma = 1. + min(dye.x, dye.y / max(peak,.00001)) * tint;
  #ifdef CAST
    float ratio = refY > 0. ? energy/refY : 0.;
    vec3 face = base.rgb * chroma * protectedLight(mood,ratio * mood * lightScale);
    actual = ambientVisibility*indirect + direct;
  #else
    vec3 face = base.rgb * chroma * protectedLight(refY, energy);
  #endif
  vec3 diffuse = mix(base.rgb * actual, face, protect);
  float backlight = max(-rimFacing,0.) * rimVisible;
  float transmission = 0.;
  vec3 through = base.rgb * rim * backlight * vec3(1.,.82,.61);
  #ifdef ART
    transmission = .022 * backlight * smoothstep(.025,.72,luminance(base.rgb));
  #endif
  #ifdef PAPER_STAGE
    transmission *= 1.-dayWeight;
  #endif
  #ifdef LANTERN
    float radial = length((worldPoint.xy - wickPoint.xy) / vec2(.187,.174));
    float warmth = exp(-2.35 * radial * radial);
    transmission = .08 * backlight + .73 * fire;
    float fluting = .84 + .16 * cos(46. * asin(clamp((worldPoint.x - wickPoint.x) / .20,-1.,1.)));
    through = through * .18 + (vec3(1.09,.41,.047) * warmth + vec3(.97,.048,.005)) * fluting * fire;
    diffuse *= fluting;
  #endif
  vec3 halfway = normalize(lightDir + normalize(cameraPosition - worldPoint));
  vec3 spec = min(vec3(.012), key * shade * .009 * pow(max(dot(normalW, halfway),0.),18.));
  vec3 result = mix(diffuse, through, transmission) + spec;
  #ifdef FLAME
    result += vec3(5.,2.3,.58) * fire;
  #endif
  #ifdef SKY
    result = mix(vec3(1.16,.74,.43), base.rgb, smoothstep(-1.,5.,worldPoint.y))
      * (fillSky * 3.5 + .05 * lightScale) * mood;
  #endif
  #ifdef MOON
    result += vec3(1.4,.91,.44) * (.26 + mood * .62) * lightScale;
  #endif
  #ifdef SCENERY
    result += base.rgb * fillSky * 1.6;
  #endif
  #ifdef PROP_GLOW
    if (propGlow > 0.) {
      float rim = pow(1. - abs(dot(normalW, normalize(cameraPosition - worldPoint))), 1.6);
      vec3 aura = mix(base.rgb * .45, propGlowColor, .52 + .48 * rim);
      result += aura * propGlow * .62 * lightScale;
    }
  #endif
  if (diagnostic == 1) result = base.rgb;
  if (diagnostic == 2) result = direct;
  if (diagnostic == 3) result = indirect * ambientVisibility;
  if (diagnostic == 4) result = vec3(shade * cone(-lightDir));
  if (diagnostic == 5) result = vec3(1. - ambientVisibility);
  gl_FragColor = vec4(result, base.a);
  #ifdef PAGE
    gl_FragColor = sRGBTransferOETF(gl_FragColor);
  #endif
}`

export function inkFactory(THREE, rig) {
  const materials = new Map()
  function ink(color, type = '', map, binding) {
    const key = `${color?.isColor ? color.getHex() : color}/${type}/${map?.id}`
    if (!binding && materials.has(key)) return materials.get(key)
    const defines = Object.fromEntries(type.split(' ').filter(Boolean).map(name => [name, 1]))
    if (rig.uniforms.dayWeight) defines.PAPER_STAGE = 1
    Object.assign(defines,binding?.defines)
    const material = new THREE.ShaderMaterial({
      defines, vertexShader, fragmentShader, uniforms: { ...rig.uniforms, ...binding?.uniforms, ink: { value: new THREE.Color(color) },
        artwork: { value: map ?? null } },
      side: defines.FRINGE && !binding ? THREE.DoubleSide : THREE.FrontSide,
      shadowSide: defines.FRINGE && !binding ? THREE.DoubleSide : THREE.FrontSide,
      alphaToCoverage: Boolean(defines.FRINGE), blending: THREE.NoBlending, toneMapped: false
    })
    if (map) material.map = map
    material.onBeforeRender = rig.bindMaps
    materials.set(binding ? material.id : key, material)
    return material
  }
  return { ink, dispose() { for (const material of materials.values()) material.dispose() } }
}
