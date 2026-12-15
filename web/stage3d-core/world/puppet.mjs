import { createPaper } from './paper.mjs'

export function puppet(THREE, art, ink, rig) {
  function make(part, face) {
    for (const mip of part.mips) mip.data = Uint8Array.fromBase64(mip.data)
    const sheet = createPaper(THREE, part)
    const map = sheet.materials.map
    sheet.face.material = ink(0xffffff, face, map)
    sheet.edge.material = ink(0xffffff, `${face} FRINGE`, map)
    sheet.wall.material = ink(0xffcf93)
    return sheet
  }
  const body = make(art, 'ART HOST'), sleeve = make(art.attachment, 'ART')
  body.group.scale.setScalar(1.18)
  body.group.add(sleeve.group)
  sleeve.group.position.fromArray(art.attachment.origin)
  const pieces = sleeve.group.children.map(part => {
    const positions = part.geometry.attributes.position
    const original = positions.array.slice()
    const weights = Float32Array.from({ length: positions.count }, (_, index) =>
      THREE.MathUtils.smoothstep(positions.getX(index) + sleeve.group.position.x, .108, .26) / 1.18)
    part.frustumCulled = false
    return { positions, original, weights }
  })
  function pose(state) {
    body.group.position.fromArray(state.positions.host)
    body.group.updateMatrixWorld()
    for (const [index, name] of ['soleLeft','soleRight'].entries()) {
      rig.uniforms[name].value.copy(body.anchors[index]).applyMatrix4(body.group.matrixWorld)
    }
    const delta = state.actions['host.handR']
    for (const { positions, original, weights } of pieces) {
      for (let index = 0; index < original.length; index++) {
        positions.array[index] = original[index] + weights[Math.floor(index / 3)] * delta[index % 3]
      }
      positions.needsUpdate = true
    }
  }
  return { group: body.group, pose, dispose() { sleeve.dispose(); body.dispose() } }
}
