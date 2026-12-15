import assert from 'node:assert/strict'
import { test } from 'node:test'
import { crc32, deflateSync, inflateSync } from 'node:zlib'
import { decodePaperPNG } from '../../web/stage3d-core/compile/png.mjs'
import { digest, packPaper, unpackPaper, revision } from '../../web/stage3d-core/compile/wire.mjs'
import { bundle } from '../../web/build/bundle.mjs'

test('PNG filters, limits, CRC and canonical paper transport',async () => {
  assert.equal(digest(Buffer.from('abc')),'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  function chunk(tag,data) {
    const buf = Buffer.alloc(12+data.length)
    buf.writeUInt32BE(data.length)
    buf.write(tag,4)
    buf.set(data,8)
    buf.writeUInt32BE(crc32(buf.subarray(4,-4)),buf.length-4)
    return buf
  }
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.from([0,0,0,1,0,0,0,5,8,0,0,0,0])),
    chunk('IDAT',deflateSync(Buffer.from([0,32,1,44,2,6,3,55,4,175]))),chunk('IEND',Buffer.alloc(0))])
  const image = await decodePaperPNG(png)
  assert.deepEqual(image,await decodePaperPNG(png,(buf,maxOutputLength)=>inflateSync(buf,{maxOutputLength})))
  assert.deepEqual([...image.rgba.filter((_,i)=>i%4===0)],[32,44,50,80,255])
  png[19]++
  await assert.rejects(decodePaperPNG(png),/checksum/)
  const prepared = {...revision,key:'test',sheets:{},first:new Uint8Array([1]),second:new Float64Array([1,2])}
  const packet = packPaper(prepared,x=>x)
  assert.deepEqual(unpackPaper(packet,'test',x=>x),prepared)
  assert.throws(()=>unpackPaper(packet,'other',x=>x),/key/)
  packet.table.second.offset++
  assert.throws(()=>unpackPaper(packet,'test',x=>x),/checksum/)
})

test('locked host graph excludes node build entries',async () => {
  const {meta} = await bundle()
  assert.doesNotMatch(Object.keys(meta.inputs).join(' '),/node:|esbuild|compile\/node|render\/bundle|build\/bundle/)
})

test('paper compiler rejects inconsistent source, anchors, patch safety and mismatched backs',async()=>{
  const {paperFixture,png} = await import('./paper_fixture.mjs')
  const {preparePaper} = await import('../../web/stage3d-core/compile/prepare.mjs')
  const {withModules} = await import('../../distribution/runtime/recipe.mjs')
  const {pathToFileURL} = await import('node:url')
  const {join} = await import('node:path')
  const {plan,pack}=paperFixture()
  const io={decode:data=>Buffer.from(data,'base64')}
  await withModules(async modules=>{
    const THREE=await import(pathToFileURL(join(modules,'three/build/three.module.js')))
    for (const [change,pattern] of [
      [p=>p.resources.actors.first.feet[1][1]--,/floor boundary/],
      [p=>p.resources.actors.first.visibleBounds[1]++,/visibleBounds/],
      [p=>p.resources.actors.first.faceRig.rect[2]++,/rect/],
      [p=>p.resources.props.card.backUri='asset://work/host',/backUri/],
      [p=>p.assets['asset://work/open'].base64=png(200,160,Buffer.alloc(200*160*4,255)).toString('base64'),/unsafe patch/],
      [p=>p.resources.stages.club.window.maskUri='asset://work/host',/gray8/]
    ]) {
      const invalid=structuredClone(pack)
      change(invalid)
      await assert.rejects(preparePaper(THREE,plan,invalid,io),pattern)
    }
    const local=await preparePaper(THREE,plan,pack,io)
    const transfer=packPaper(local,x=>x)
    const restored=unpackPaper(transfer,local.key,x=>x)
    assert.deepEqual(restored,local)
    assert.equal(local.bindings.a[0][0],local.bindings.b[0][0])
    assert.ok(local.sheets[local.bindings.a[0][0]].core.holes>=2)
  })
})
