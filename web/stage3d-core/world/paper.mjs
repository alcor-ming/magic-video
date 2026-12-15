import { paperMaterials } from '../materials/paper.mjs'

export function createPaper(THREE, art, options) {
  const { width, height, feet, metresPerPixel, thickness, core, fringe, mips } = art
  const group = new THREE.Group()
  const duplex = options?.duplex
  const materials = duplex ?? paperMaterials(THREE, mips, options)
  const baseline = feet[0][1]
  const local = (column, row, side) => new THREE.Vector3((column - width / 2) * metresPerPixel,
    (baseline - row) * metresPerPixel, side * thickness / 2)
  const anchors = feet.map(([column, row]) => local(column, row, 0))
  function mesh(positions, uv, indices, material) {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    if (uv) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    const part = new THREE.Mesh(geometry, material)
    part.castShadow = true
    part.receiveShadow = Boolean(duplex)
    group.add(part)
    return part
  }
  function surfaces({ vertices, indices }, material, solid, front = 1) {
    const positions = [], uv = [], faces = []
    for (const side of solid ? [1, -1] : [front]) {
      const base = positions.length / 3
      for (let offset = 0; offset < vertices.length; offset += 2) {
        const column = vertices[offset], row = vertices[offset + 1]
        positions.push(...local(column, row, side).toArray())
        uv.push(column / width, row / height)
      }
      for (let index = 0; index < indices.length; index++) {
        faces.push(base + indices[side === 1 ? index : indices.length - 1 - index])
      }
    }
    return mesh(positions, uv, faces, material)
  }
  const face = surfaces(core, materials.face, !duplex)
  const positions = [], triangles = []
  for (let offset = 0; offset < core.walls.length; offset += 2) {
    const base = positions.length / 3
    for (const index of [core.walls[offset], core.walls[offset + 1]]) {
      const column = core.vertices[index * 2], row = core.vertices[index * 2 + 1]
      for (const side of [1, -1]) positions.push(...local(column, row, side).toArray())
    }
    triangles.push(base, base + 1, base + 2, base + 2, base + 1, base + 3)
  }
  const wall = mesh(positions, null, triangles, materials.wall)
  const edge = surfaces(fringe, materials.fringe, false)
  edge.customDepthMaterial = materials.depth
  if (duplex) {
    const back = surfaces(core,materials.back,false,-1)
    const rear = surfaces(fringe,materials.rear,false,-1)
    face.customDepthMaterial = materials.depth
    back.customDepthMaterial = rear.customDepthMaterial = materials.backDepth
  }
  return { group, anchors, face, wall, edge, materials, dispose() {
    group.removeFromParent()
    for (const part of group.children) part.geometry.dispose()
    materials.dispose()
  } }
}
