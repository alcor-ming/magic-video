export const soleProfile = `
float soleProfile(vec2 local) {
  return .48 * exp(-4.5 * dot(local, local))
    + .47 * (1. - smoothstep(.36,.68,abs(local.x))) * exp(-54. * local.y * local.y);
}`

const contactShader = `
varying vec2 floorXZ;
uniform vec3 soles[2];
uniform vec2 soleAxis, soleStrength;
${soleProfile}
float occlusion(vec3 foot, float strength) {
  vec2 delta = floorXZ - foot.xz;
  vec2 local = vec2(dot(delta, soleAxis), dot(delta, vec2(-soleAxis.y, soleAxis.x)));
  vec2 spread = vec2(.137,.056) * (1. + vec2(.3,1.) * (1. - strength));
  return strength * soleProfile(local / spread);
}`

export function floorContacts(THREE, paper, floorMaterial) {
  const feet = paper.anchors.map(() => new THREE.Vector3())
  const strength = new THREE.Vector2(), axis = new THREE.Vector2()
  const compile = floorMaterial.onBeforeCompile
  floorMaterial.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer)
    shader.uniforms.soles = { value: feet }
    shader.uniforms.soleAxis = { value: axis }
    shader.uniforms.soleStrength = { value: strength }
    shader.vertexShader = 'varying vec2 floorXZ;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      #include <project_vertex>
      floorXZ = (modelMatrix * vec4(transformed, 1.)).xz;`)
    shader.fragmentShader = contactShader + '\n' + shader.fragmentShader.replace('#include <lights_fragment_end>', `
      #include <lights_fragment_end>
      float ambientVisibility = 1. - max(occlusion(soles[0], soleStrength.x), occlusion(soles[1], soleStrength.y));
      reflectedLight.indirectDiffuse *= ambientVisibility;`)
  }
  floorMaterial.needsUpdate = true
  function update(enabled = true) {
    paper.group.updateWorldMatrix(true, false)
    const basis = paper.group.matrixWorld.elements
    axis.set(basis[0], basis[2]).normalize()
    for (const [index, point] of feet.entries()) {
      point.copy(paper.anchors[index]).applyMatrix4(paper.group.matrixWorld)
      const lift = THREE.MathUtils.smoothstep(point.y, 0, .18)
      strength.setComponent(index, enabled ? 1 - lift : 0)
      point.y = 0
    }
  }
  return { feet, strength, update, dispose() {
    floorMaterial.onBeforeCompile = compile
    floorMaterial.needsUpdate = true
  } }
}
