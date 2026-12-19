import { compilePaper, subdivide } from './paper.mjs'
import { coverageMips } from './coverage.mjs'
import { decodePaperPNG } from './png.mjs'
import { maskPlane } from './mask.mjs'
import { digest, fingerprint, revision, unpackPaper } from './wire.mjs'

function cell(image, sprite, index) {
  const { cols = 1, rows = 1 } = sprite ?? {}
  const width = image.width/cols, height = image.height/rows
  if (!Number.isInteger(width) || !Number.isInteger(height)) throw Error('indivisible sprite')
  const x = (index%cols)*width, y = Math.floor(index/cols)*height
  const rgba = new Uint8Array(width*height*4)
  for (let row = 0; row < height; row++) {
    const at = ((row+y)*image.width+x)*4
    rgba.set(image.rgba.subarray(at,at+width*4),row*width*4)
  }
  return { width, height, rgba, sourceTransform: [x,y] }
}

function validate(image, pose, node, flip) {
  const { width, height, rgba } = image
  let l = width, t = height, r = 0, b = 0
  for (let y = 0, i = 3; y < height; y++) for (let x = 0; x < width; x++, i += 4) {
    if (rgba[i] < 128) continue
    l = Math.min(l,x); t = Math.min(t,y); r = Math.max(r,x+1); b = y+1
  }
  if ([l,t,r,b].some((v,i) => v !== pose.visibleBounds[i])) throw Error('visibleBounds')
  const mpp = pose.height/(b-t), baseline = pose.feet[0][1]
  const bands = []
  function constrain(channel,x,y) {
    const pivot = node.pivots[channel]
    if (!pivot || Math.abs(pivot[0]/mpp - (flip ? -1 : 1)*(x-width/2)) > 1 ||
        Math.abs(pivot[1]/mpp - (baseline-y)) > 1 || Math.abs(pivot[2]) > mpp) throw Error('pivot ' + channel)
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      if (!(rgba[4*((Math.floor(y)+j)*width+Math.floor(x)+i)+3] >= 224)) throw Error('anchor outside core ' + channel)
    }
    bands.push([0,x],[1,y])
  }
  if (pose.faceMetrics) {
    for (let i = 0; i <= 6; i++) bands.push([1,baseline-(.04+.1*i)*(b-t)])
    const [x,y,u,v] = pose.faceMetrics.eyeBox
    if (node.pivots.eyes) constrain('eyes',(x+u)*width/2,(y+v)*height/2)
    if (pose.joint) {
      const { bounds: [a,c,d,e], pivot, channel } = pose.joint
      if (a > pivot[0] || d < pivot[0] || c > pivot[1] || e < pivot[1] || d > width || e > height) throw Error('joint.bounds')
      constrain(channel,...pivot)
      for (let i = 0; i <= 4; i++) bands.push([0,a+(d-a)*i/4],[1,c+(e-c)*i/4])
    }
  }
  return { width, height, feet: pose.feet, metresPerPixel: mpp, thickness: pose.thickness ?? .0035,
    sourceTransform: image.sourceTransform, bands }
}

function validatePatch(image, patch, rect, path) {
  const [l,t,r,b] = rect
  if (r > image.width || b > image.height || patch.width !== r-l || patch.height !== b-t) throw Error(path + ' rect')
  for (let y = 0; y < patch.height; y++) for (let x = 0; x < patch.width; x++) {
    if (!patch.rgba[(y*patch.width+x)*4+3]) continue
    if (x < 2 || x >= patch.width-2 || y < 2 || y >= patch.height-2 ||
        image.rgba[((y+t)*image.width+x+l)*4+3] !== 255) throw Error(path + ' unsafe patch')
  }
}

export async function preparePaper(THREE, plan, bundle, io = {}) {
  if (THREE.REVISION !== revision.threeRevision) throw Error('paper requires Three r187')
  const { stage } = plan
  if (stage.type !== 'paper-stage' || stage.paper?.version !== 1) throw Error('paper-plan-required')
  const { resources, assets } = bundle
  const config = resources.stages[stage.stageId]
  const decode = io.decode ?? (str => Uint8Array.fromBase64(str))
  const source = new Map(), sheets = {}, images = {}, bindings = {}, masks = {}
  let cacheBytes = 0, peakBytes = 0
  function reserve(count, path) {
    cacheBytes += count
    peakBytes = Math.max(peakBytes, cacheBytes)
    if (cacheBytes > 384*1024**2) throw Error('paper budget ' + path)
  }
  function register(item, path, skip = null) {
    for (const [k,v] of Object.entries(item)) {
      if (skip?.has(k)) continue
      if (v && typeof v === 'object') register(v,path+'.'+k)
      else if ((k === 'uri' || k.endsWith('Uri')) && !source.has(v)) {
        const asset = assets[v]
        if (!asset || !['png','image/png','image'].includes(asset.kind)) throw Error('missing image '+path+'.'+k)
        const bytes = decode(asset.base64)
        reserve(bytes.length,v)
        source.set(v,{ bytes, path:path+'.'+k, hash:digest(bytes) })
      }
    }
  }
  register(config,'$.stages.' + stage.stageId, new Set(['overlays']))
  const cast = stage.nodes.map(node => {
    const section = plan.assets[node.asset].kind+'s', path = '$.'+section+'.'+node.asset
    const spec = resources[section]?.[node.asset]
    if (section === 'props' && ['paper-model','glb'].includes(spec?.type)) return {node,spec,path}
    if (section === 'props' && spec?.type === 'hinged-board') {
      for (const [key,uri] of Object.entries(spec.textures ?? {})) register({uri},path+'.textures.'+key)
      return {node,spec,path}
    }
    if (section === 'props' && spec?.type === 'flat-screen') {
      if (spec.uri) register({uri:spec.uri},path)
      return {node,spec,path}
    }
    if (!spec?.feet) throw Error('missing paper '+path)
    register(spec,path)
    return { node, spec, path }
  })
  const key = fingerprint([revision, cast.map(({node,spec}) => [node.id,node.pivots,spec]),
    config.layers,config.window,Object.fromEntries([...source].map(([k,v])=>[k,v.hash]))])
  if (io.packet !== undefined) return unpackPaper(io.packet,key,decode)
  for (const [uri, {bytes,path}] of source) {
    try {
      const image = await decodePaperPNG(bytes, io.inflate)
      reserve(image.rgba.length, uri)
      images[uri] = image
    } catch (error) { throw Error(path + ': ' + error.message) }
  }
  let opaque = false
  for (const layer of config.layers) {
    const img = images[layer.uri]
    if (layer.role === 'bg' && !layer.maskUri && img.rgba.every((v,i) => i%4 !== 3 || v === 255)) opaque = true
    if (layer.maskUri) masks[layer.id] = maskPlane(images[layer.maskUri],layer.maskChannel)
  }
  if (!opaque) throw Error('paper layers need opaque background')
  let windowMask = null
  if (config.windowLight === 'projected') {
    const mask = images[config.window?.maskUri]
    if (mask?.type !== 0 || mask.transparent) throw Error('window.maskUri expected gray8')
    windowMask = maskPlane(mask)
  } else if (config.window) throw Error('baked window conflict')
  for (const { node, spec, path } of cast) {
    if (!spec.feet) continue
    const list = bindings[node.id] = []
    for (const [j,pose] of [spec,...(spec.states ?? [])].entries()) {
      const at = j ? path+'.states['+(j-1)+']' : path
      const sprite = pose.sprite, uri = sprite?.uri ?? pose.uri
      const frames = []
      list.push(frames)
      try {
        if (images[uri].type !== 6) throw Error('expected RGBA8')
        for (let i = 0; i < (sprite?.frames ?? 1); i++) {
          const image = cell(images[uri],sprite,i)
          const art = validate(image,pose,node,spec.flipX)
          const rig = pose.faceRig
          if (rig) {
            if (rig.baseUri !== uri) throw Error('faceRig.baseUri')
            const check = obj => {
              for (const [k,v] of Object.entries(obj)) {
                if (k === 'uri' || (k.endsWith('Uri') && k !== 'baseUri')) {
                  if (images[v].type !== 6) throw Error('expected RGBA8 patch')
                  validatePatch(image,images[v],rig.rect,k)
                } else if (typeof v === 'object' && !Array.isArray(v)) check(v)
              }
            }
            check(rig)
          }
          const id = fingerprint([revision,source.get(uri).hash,source.get(pose.backUri)?.hash,i,art])
          frames.push(id)
          if (sheets[id]) continue
          reserve(Math.ceil(image.rgba.length*2.7),uri)
          peakBytes = Math.max(peakBytes, cacheBytes+image.rgba.length*7)
          const sheet = compilePaper(THREE,image,art)
          for (const mesh of [sheet.core,sheet.fringe]) {
            subdivide(mesh,art.bands)
            reserve(mesh.vertices.byteLength+mesh.indices.byteLength+(mesh.walls?.byteLength ?? 0),uri)
          }
          const back = pose.backUri ? cell(images[pose.backUri],sprite,i) : image
          if (pose.backUri && (images[pose.backUri].type !== 6 || back.width !== image.width || back.height !== image.height)) {
            throw Error('backUri dimensions')
          }
          for (let k = 0; k < image.rgba.length; k += 4) {
            if (image.rgba[k+3] !== back.rgba[k+3]) throw Error('backUri alpha mismatch')
            if (!pose.backUri) { back.rgba[k]=210; back.rgba[k+1]=168; back.rgba[k+2]=113 }
          }
          sheets[id] = { ...sheet, back:coverageMips(back), sourceTransform:art.sourceTransform }
        }
      } catch (error) { throw Error(at + (sprite ? '.sprite.uri: ' : '.uri: ') + error.message) }
    }
  }
  return { ...revision, key, sheets, images, bindings, masks, windowMask, cacheBytes, peakBytes,
    geometryCompiles:Object.keys(sheets).length }
}
