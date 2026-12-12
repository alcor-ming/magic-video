import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { crc32, deflateSync, inflateSync } from 'node:zlib'
import { admit } from './export_checkpoint1.mjs'

const artwork = 'assets/lantern/paper-host.png'
const manifest = 'assets/lantern/manifest.json'

function publicCopy(context) {
  const root = mkdtempSync(join(tmpdir(), 'lantern-public-'))
  context.after(() => rmSync(root, { recursive: true, force: true }))
  cpSync(resolve(import.meta.dirname, '../../packs/public'), root, { recursive: true, verbatimSymlinks: true })
  return root
}

test('J4 public tree rejects nested private references and symlinks', context => {
  const root = publicCopy(context)
  const local = '/Users/' + 'fixture/Desktop/vault/magic-video/works/159'
  for (const [path, reference] of [
    ['cards/lantern/stage.mjs', local], ['examples/lantern-slice/show.yaml', local],
    ['examples/lantern-contract/show.yaml', '/Volumes/fixture'], [manifest, 'magic-video/works/159/render.mp4']
  ]) {
    const file = join(root, path)
    const original = readFileSync(file, 'utf8')
    writeFileSync(file, path === manifest ? JSON.stringify({ ...JSON.parse(original), reference }) :
      `${original}\n${path.endsWith('.mjs') ? '//' : '#'} ${reference}\n`)
    assert.throws(() => admit(root), /public file references/, path)
    writeFileSync(file, original)
  }
  symlinkSync('lantern', join(root, 'cards/alias'), 'dir')
  assert.throws(() => admit(root), /symlink/)
})

function chunk(type, data) {
  const bytes = Buffer.alloc(data.length + 12)
  bytes.writeUInt32BE(data.length)
  bytes.write(type, 4)
  data.copy(bytes, 8)
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4)
  return bytes
}

test('J4 PNG rejects a CRC-valid payload in IEND, malformed chunks and trailing bytes before hashing', context => {
  const root = publicCopy(context)
  const file = join(root, artwork), png = readFileSync(file)
  const reject = (bytes, reason) => {
    writeFileSync(file, bytes)
    assert.throws(() => admit(root), reason)
  }
  const payload = Buffer.from('<x:xmpmeta>smuggled-inside-IEND</x:xmpmeta>')
  reject(Buffer.concat([png.subarray(0, -12), chunk('IEND', payload)]), /IEND length/)
  reject(Buffer.concat([png.subarray(0, 8), chunk('IHDR', png.subarray(16, 30)), png.subarray(33)]), /IHDR length/)
  reject(Buffer.concat([png.subarray(0, 33), chunk('IDAT', Buffer.alloc(0)), png.subarray(-12)]), /IDAT length/)
  reject(Buffer.concat([png, payload]), /trailing payload/)
  for (const [index, reason] of [[7, /signature/], [32, /IHDR CRC/], [png.length - 13, /IDAT CRC/],
    [png.length - 1, /IEND CRC/]]) {
    const corrupt = Buffer.from(png)
    corrupt[index] ^= 1
    reject(corrupt, reason)
  }
})

test('J4 SHA-256 is mandatory and binds a valid PNG with 100×80 opaque chest pixels repainted', context => {
  const root = publicCopy(context)
  const path = join(root, manifest), original = readFileSync(path)
  const data = JSON.parse(original)
  for (const digest of [undefined, data.assets[0].sha256.toUpperCase()]) {
    data.assets[0].sha256 = digest
    writeFileSync(path, JSON.stringify(data))
    assert.throws(() => admit(root), /SHA-256 mismatch/)
  }
  writeFileSync(path, original)
  const file = join(root, artwork), png = readFileSync(file)
  const rows = inflateSync(png.subarray(41, -16))
  const stride = png.readUInt32BE(16) * 4 + 1
  for (let row = 690; row < 770; row++) {
    assert.equal(rows[row * stride], 0)
    const start = row * stride + 1 + 462 * 4
    for (let pixel = start; pixel < start + 400; pixel += 4) {
      assert.equal(rows[pixel + 3], 255)
      rows.set([0, 255, 0], pixel)
    }
  }
  writeFileSync(file, Buffer.concat([png.subarray(0, 33), chunk('IDAT', deflateSync(rows)), png.subarray(-12)]))
  assert.throws(() => admit(root), /SHA-256 mismatch/)
})
