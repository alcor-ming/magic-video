function sampleCoverage(shader) {
  shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
    vec2 footprintX = dFdx(vMapUv);
    vec2 footprintY = dFdy(vMapUv);
    diffuseColor *= textureGrad(map, vMapUv, footprintX, footprintY);
  `)
}

export function paperTexture(THREE, mips) {
  const [{ data, width, height }] = mips
  const map = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType)
  map.mipmaps = mips
  map.colorSpace = THREE.SRGBColorSpace
  map.generateMipmaps = false
  map.magFilter = THREE.LinearFilter
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.needsUpdate = true
  return map
}

export function paperMaterials(THREE, mips, { hardCut = false } = {}) {
  const map = paperTexture(THREE,mips)
  const opaque = { blending: THREE.NoBlending, depthWrite: true, depthTest: true, shadowSide: THREE.FrontSide }
  const surface = { ...opaque, metalness: 0, roughness: .87 }
  const edge = { map, side: THREE.DoubleSide, shadowSide: THREE.DoubleSide }
  const cut = { alphaToCoverage: !hardCut, alphaTest: hardCut ? .5 : 0 }
  const face = new THREE.MeshStandardMaterial({ ...surface, map })
  const wall = new THREE.MeshStandardMaterial({ ...surface, color: 0xffcd8e, roughness: .95 })
  const fringe = new THREE.MeshStandardMaterial({ ...surface, ...edge, ...cut })
  fringe.onBeforeCompile = sampleCoverage
  const depth = new THREE.MeshDepthMaterial({ ...opaque, ...edge, alphaTest: .5 })
  depth.onBeforeCompile = sampleCoverage
  return { face, wall, fringe, depth, map, dispose() {
    for (const item of [face, wall, fringe, depth, map]) item.dispose()
  } }
}

export function stablePCF(THREE, receiver) {
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment
  receiver.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <shadowmap_pars_fragment>',
      chunk.replace('interleavedGradientNoise( gl_FragCoord.xy ) * PI2', '0.0'))
  }
}
