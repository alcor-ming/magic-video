// about:blank can lack SubtleCrypto. SHA-256 constants are fractional roots of the first primes.
const roots = [], initial = []
for (let p = 2; roots.length < 64; p++) {
  let prime = true
  for (let i = 2; i*i <= p; i++) if (p%i === 0) prime = false
  if (prime) {
    roots.push(Math.cbrt(p) * 2**32 | 0)
    if (initial.length < 8) initial.push(Math.sqrt(p) * 2**32 | 0)
  }
}
const rotate = (x, n) => (x >>> n) | (x << (32-n))
export function digest(bytes) {
  const data = new Uint8Array(Math.ceil((bytes.length+9)/64)*64)
  data.set(bytes)
  data[bytes.length] = 128
  const view = new DataView(data.buffer), hash = initial.slice(), w = new Int32Array(64)
  view.setBigUint64(data.length-8, BigInt(bytes.length)*8n)
  for (let pos = 0; pos < data.length; pos += 64) {
    let [a,b,c,d,e,f,g,h] = hash
    for (let i = 0; i < 64; i++) {
      if (i < 16) w[i] = view.getInt32(pos+4*i)
      else {
        const x = w[i-15], y = w[i-2]
        w[i] = w[i-16] + (rotate(x,7)^rotate(x,18)^(x>>>3)) + w[i-7] + (rotate(y,17)^rotate(y,19)^(y>>>10))
      }
      const t = h + (rotate(e,6)^rotate(e,11)^rotate(e,25)) + ((e&f)^(~e&g)) + roots[i] + w[i]
      const u = (rotate(a,2)^rotate(a,13)^rotate(a,22)) + ((a&b)^(b&c)^(a&c))
      h=g; g=f; f=e; e=(d+t)|0; d=c; c=b; b=a; a=(t+u)|0
    }
    const block = [a,b,c,d,e,f,g,h]
    for (let i = 0; i < 8; i++) hash[i] = (hash[i]+block[i])|0
  }
  return hash.map(x => (x>>>0).toString(16).padStart(8,'0')).join('')
}

export const revision = { schema: 'PaperPrepared/v1', compilerRevision: 1, threeRevision: '187' }
export const fingerprint = value => digest(new TextEncoder().encode(JSON.stringify(value, (_, item) =>
  item && Object.getPrototypeOf(item) === Object.prototype ?
    Object.fromEntries(Object.keys(item).sort().map(k => [k,item[k]])) : item)))

const types = { u8: Uint8Array, f64: Float64Array, u32: Uint32Array }
const aligned = n => Math.ceil(n / 8) * 8
export function packPaper(prepared, encode = bytes => bytes.toBase64()) {
  const chunks = []
  let total = 0
  const table = JSON.parse(JSON.stringify(prepared, (_, item) => {
    if (!ArrayBuffer.isView(item)) return item
    const type = Object.keys(types).find(k => item instanceof types[k])
    if (!type) throw Error('unsupported paper buffer')
    const offset = aligned(total)
    chunks.push([offset, new Uint8Array(item.buffer, item.byteOffset, item.byteLength)])
    total = offset + item.byteLength
    return { offset, count: item.length, type }
  }))
  const data = new Uint8Array(total)
  for (const [offset, bytes] of chunks) data.set(bytes, offset)
  return { ...revision, key: prepared.key, table, data: encode(data), checksum: fingerprint([table, digest(data)]) }
}

export function unpackPaper(packet, key, decode = data => Uint8Array.fromBase64(data)) {
  if (!packet || packet.key !== key || packet.table?.key !== key ||
      Object.entries(revision).some(([k,v]) => packet[k] !== v || packet.table[k] !== v)) throw Error('bad paper key/version')
  const bytes = decode(packet.data)
  if (fingerprint([packet.table, digest(bytes)]) !== packet.checksum) throw Error('bad paper checksum')
  let cursor = 0
  const result = JSON.parse(JSON.stringify(packet.table), (_, ref) => {
    if (!ref || typeof ref !== 'object' || !Object.hasOwn(ref, 'offset') || !Object.hasOwn(ref, 'count')) return ref
    const { offset, count, type } = ref
    if (!Object.hasOwn(types, type) || offset !== aligned(cursor) || !Number.isSafeInteger(count) || count < 1) {
      throw Error('bad paper buffer')
    }
    const view = new types[type](bytes.buffer, bytes.byteOffset + offset, count)
    cursor = offset + view.byteLength
    if (cursor > bytes.length) throw Error('bad paper length')
    return view
  })
  if (cursor !== bytes.length) throw Error('trailing paper data')
  for (const sheet of Object.values(result.sheets)) {
    for (const mesh of [sheet.core, sheet.fringe]) {
      if (!(mesh.vertices instanceof Float64Array) || mesh.vertices.length%2 || !mesh.vertices.every(Number.isFinite) ||
          !(mesh.indices instanceof Uint32Array) || mesh.indices.length%3 ||
          mesh.indices.some(i => i*2 >= mesh.vertices.length)) throw Error('bad paper mesh')
    }
    if (!(sheet.core.walls instanceof Uint32Array) || sheet.core.walls.length%2 ||
        sheet.core.walls.some(i => i*2 >= sheet.core.vertices.length)) throw Error('bad paper wall')
    for (const levels of [sheet.mips, sheet.back]) {
      let { width, height } = sheet
      for (const mip of levels) {
        if (mip.width !== width || mip.height !== height || !(mip.data instanceof Uint8Array) ||
            mip.data.length !== width*height*4) throw Error('bad mip')
        if (width === 1 && height === 1) width = 0
        else { width = Math.max(1,width>>1); height = Math.max(1,height>>1) }
      }
      if (width) throw Error('missing mip')
    }
  }
  return result
}
