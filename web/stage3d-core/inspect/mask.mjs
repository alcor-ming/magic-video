export function paperMask(THREE, paper, id) {
  const { face, wall, edge, materials } = paper
  const opaque = { color: new THREE.Color().setHex(id, THREE.LinearSRGBColorSpace), blending: THREE.NoBlending }
  const solid = new THREE.MeshBasicMaterial(opaque)
  const cutout = new THREE.MeshBasicMaterial({ ...opaque, map: materials.map, side: materials.fringe.side,
    alphaToCoverage: materials.fringe.alphaToCoverage, alphaTest: materials.fringe.alphaTest })
  cutout.onBeforeCompile = shader => {
    materials.fringe.onBeforeCompile(shader)
    shader.fragmentShader = shader.fragmentShader.replace('#include <alphatest_fragment>',
      '#include <alphatest_fragment>\n diffuseColor.rgb = diffuse;')
  }
  return { draw(render, categorical = false) {
    face.material = wall.material = solid
    edge.material = cutout
    cutout.alphaToCoverage = !categorical && materials.fringe.alphaToCoverage
    cutout.alphaTest = categorical ? materials.depth.alphaTest : materials.fringe.alphaTest
    try {
      render()
    } finally {
      face.material = materials.face
      wall.material = materials.wall
      edge.material = materials.fringe
    }
  }, dispose() {
    solid.dispose()
    cutout.dispose()
  } }
}
