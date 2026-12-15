const linear = Float32Array.from({length:256},(_,i) => i <= 10 ? i/3294.6 : ((i/255+.055)/1.055)**2.4)
const encode = x => Math.round(255*(x <= .0031308 ? 12.92*x : 1.055*x**(1/2.4)-.055))

export function facePatch(THREE,rig,images,sheet,cache,stats) {
  const [x,y,r,b] = rig.rect, width = r-x, height = b-y
  const source = images[rig.baseUri], [ox,oy] = sheet.sourceTransform
  const data = new Uint8Array(width*height*4)
  const texture = new THREE.DataTexture(data,width,height)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  let uploaded
  function build({expression,blink,mouth,mixStep},k) {
    function compose(parts) {
      const buffer = new Float32Array(data.length)
      for (let j=0; j<height; j++) for (let i=0; i<width; i++) {
        const offset = 4*((y+j+oy)*source.width+x+i+ox)
        for (let c=0; c<3; c++) buffer[4*(j*width+i)+c] = linear[source.rgba[offset+c]]
      }
      for (const uri of [parts.uri,blink && (blink === 1 ? parts.blink.halfUri : parts.blink.closedUri),
        mouth && (mouth === 1 ? parts.mouth.halfUri : parts.mouth.openUri)]) {
        if (!uri) continue
        const pixels = images[uri].rgba
        for (let i=0; i<data.length; i+=4) {
          const alpha = pixels[i+3]/255
          for (let c=0; c<3; c++) buffer[i+c] += alpha*(linear[pixels[i+c]]-buffer[i+c])
        }
      }
      return buffer
    }
    const base = compose(rig), alt = expression && compose(rig.expressions[expression])
    const result = new Uint8Array(data.length)
    for (let i=0; i<data.length; i++) result[i] = i%4 === 3 ? 255 :
      encode(alt ? base[i]+(alt[i]-base[i])*mixStep/k : base[i])
    stats.patchBuilds++
    return result
  }
  const keys = new Map()
  return { texture, rect:new THREE.Vector4(x/sheet.width,y/sheet.height,width/sheet.width,height/sheet.height),
    sync(face,k) {
      const id = JSON.stringify([face.expression,face.blink,face.mouth,face.mixStep,k])
      if (id === uploaded) return
      if (!keys.has(id)) keys.set(id,Symbol())
      const key = keys.get(id)
      const pixels = cache.get(key) ?? build(face,k)
      if (cache.delete(key)) stats.patchBytes -= pixels.length
      cache.set(key,pixels)
      stats.patchBytes += pixels.length
      while (cache.size > 16 ||
          [...cache.values()].reduce((n,a)=>n+a.length,0) > 8*1024**2) {
        const oldest = cache.keys().next().value
        stats.patchBytes -= cache.get(oldest).length
        cache.delete(oldest)
      }
      data.set(pixels)
      stats.uploadBytes += data.length
      texture.needsUpdate = true
      uploaded = id
    }, dispose:()=>texture.dispose() }
}
