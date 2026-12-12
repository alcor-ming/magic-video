const reference = [
  { sky: [.23,.244,.27], ground: [.22,.18,.15], key: [40.5,40.5,40], rim: [20,13,8],
    foot: [.48,.43,.40], air: [.75,.78,.81], density: .00145, scatter: .65, dye: [.1,.06] },
  { sky: [.14,.16,.27], ground: [.16,.069,.09], key: [39,17,7], rim: [39,15,5],
    foot: [.51,.23,.10], air: [.73,.32,.25], density: .017, scatter: 1.2, dye: [.37,.23] },
  { sky: [.038,.061,.14], ground: [.052,.025,.046], key: [4.1,7.5,17], rim: [13,6,3],
    foot: [.24,.10,.054], air: [.034,.081,.17], density: .026, scatter: 1.4, dye: [.52,.31] }
]

export function rig(THREE, scene, size) {
  const key = new THREE.SpotLight(0xffffff, 1, 24, 27 * Math.PI / 180, .35)
  key.position.set(-3.2, 5, 3.6)
  key.target.position.set(-.36, 1.04, 0)
  const rim = new THREE.SpotLight(0xffffff, 1, 9, .48, .38)
  rim.position.set(2.5, 3.6, -3)
  rim.target.position.set(-.36, 1.18, 0)
  for (const light of [key, rim]) {
    light.castShadow = true
    light.shadow.camera.near = .5
    const pixels = light === key ? size : size / 2
    light.shadow.mapSize.set(pixels, pixels)
    scene.add(light, light.target)
  }
  const values = { keyPoint: key.position, keyAxis: key.target.position.clone().sub(key.position).normalize(),
    keyProjection: key.shadow.matrix, keyMap: null, texel: 1 / size, drift: 0,
    rimPoint: rim.position, rimProjection: rim.shadow.matrix, rimMap: null, fillSky: new THREE.Color(),
    fillGround: new THREE.Color(), keyFlux: key.color, rimFlux: rim.color, footFlux: new THREE.Color(),
    footPoint: new THREE.Vector3(-.36, .19, 1.85), wickPoint: new THREE.Vector3(),
    fire: 0, mood: 1, lightScale: 1, dye: new THREE.Vector2(),
    air: new THREE.Color(), density: 0, scatter: 0, diagnostic: 0,
    soleLeft: new THREE.Vector3(), soleRight: new THREE.Vector3() }
  const uniforms = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { value }]))
  function bindMaps() {
    uniforms.keyMap.value = key.shadow.map.depthTexture
    uniforms.rimMap.value = rim.shadow.map.depthTexture
  }
  function set(state, calibration, lightScale = 1) {
    const time = state.n / 30
    const weights = state.lighting
    const mix = (name, index) => weights.reduce((sum, weight, preset) =>
      sum + weight * (index === undefined ? reference[preset][name] : reference[preset][name][index]), 0)
    for (const [color, name] of [[key.color,'key'], [rim.color,'rim'], [values.footFlux,'foot'],
      [values.fillSky,'sky'], [values.fillGround,'ground'], [values.air,'air']]) {
      color.setRGB(mix(name, 0), mix(name, 1), mix(name, 2)).multiplyScalar(lightScale)
    }
    values.dye.set(mix('dye', 0), mix('dye', 1))
    uniforms.density.value = mix('density')
    uniforms.scatter.value = mix('scatter')
    uniforms.mood.value = weights[0] + .558 * weights[1] + .199 * weights[2]
    uniforms.lightScale.value = lightScale
    uniforms.drift.value = calibration ? 2 : .017 * Math.sin(time * .91 - 1.16)
    values.wickPoint.fromArray(state.anchors['lamp.wick'])
    values.wickPoint.z += .052
    uniforms.fire.value = lightScale * state.actions['lamp.glow'] * (1 + .018 * Math.sin(2 * Math.PI * 1.3 * time + .71)
      + .009 * Math.sin(2 * Math.PI * 2.1 * time + 1.31))
  }
  return { uniforms, bindMaps, set, dispose() {
    for (const lamp of [key, rim]) lamp.shadow.dispose()
  } }
}

export const projection = `
uniform mat4 keyProjection;
uniform highp sampler2DShadow keyMap;
uniform vec3 keyPoint, keyAxis, keyFlux;
uniform float drift, texel;
vec3 projectKey(vec3 point) {
  vec4 projected = keyProjection * vec4(point, 1.);
  return projected.xyz / projected.w;
}
float cone(vec3 direction) {
  return smoothstep(cos(.471239), cos(.306305), dot(direction, keyAxis));
}
float windowLight(vec2 coord) {
  if (drift > 1.) return 1.;
  vec2 glass = coord - .5;
  glass.x += .18 * glass.y + drift;
  glass.y += .057 + .3 * drift;
  vec2 bars = abs(fract(glass / vec2(.127,.153) + .5) - .5);
  vec2 aperture = smoothstep(vec2(.021), vec2(.065), bars);
  float fillet = smoothstep(.06,.11,bars.x + bars.y);
  return .13 + .87 * aperture.x * aperture.y * fillet;
}
float visibleKey(vec3 coord) {
  if (any(lessThan(coord, vec3(0.))) || any(greaterThan(coord, vec3(1.)))) return 1.;
  return texture(keyMap, coord);
}`
