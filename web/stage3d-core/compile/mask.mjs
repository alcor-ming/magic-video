export function maskPlane({ width, height, rgba, type, depth, transparent }, override) {
  const channel = override ?? (type === 0 && depth === 8 && !transparent ? 'luma' : 'alpha')
  if (!['luma','alpha'].includes(channel)) throw Error('invalid maskChannel')
  const data = new Uint8Array(width*height)
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    data[i] = channel === 'alpha' ? rgba[j+3] :
      Math.round(.2126*rgba[j] + .7152*rgba[j+1] + .0722*rgba[j+2])
  }
  return { width, height, data, channel }
}

export function maskTexture(THREE, { data, width, height }) {
  const tex = new THREE.DataTexture(data, width, height, THREE.RedFormat, THREE.UnsignedByteType)
  tex.minFilter = tex.magFilter = THREE.LinearFilter
  tex.unpackAlignment = 1
  tex.needsUpdate = true
  return tex
}

export function coverage({ data, width, height }, u, v) {
  const x = Math.max(0, Math.min(width-1, u*width-.5)), y = Math.max(0, Math.min(height-1, v*height-.5))
  const l = Math.floor(x), t = Math.floor(y), r = Math.min(width-1,l+1)
  const row = j => data[j*width+l]*(1-x+l) + data[j*width+r]*(x-l)
  return (row(t)*(1-y+t) + row(Math.min(t+1,height-1))*(y-t))/255
}
