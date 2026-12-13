import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync,
  writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { example } from '../host/export.mjs'
import { decodePNG } from '../host/png.mjs'
import * as dev from '../../web/dev/session.mjs'

test('J12 obsolete success and failure cannot replace a newer draft', async () => {
  const builds = dev.revisions()
  let finish, reject
  const first = builds.build(() => new Promise(resolve => { finish = resolve }))
  const second = builds.build(() => new Promise((_, fail) => { reject = fail }))
  await builds.build(() => ({ plan: { frames: 360 }, code: 'new' }))
  finish({ plan: {}, code: 'obsolete' })
  reject(Error('obsolete'))
  assert.deepEqual(await Promise.all([first, second]), [false, false])
  const { snapshot, code } = builds.snapshot()
  assert.equal(snapshot.buildSeq, 3)
  assert.equal(snapshot.stale, false)
  assert.equal(code, 'new')
  assert.throws(() => { snapshot.plan.frames = 1 })
})

test('J12 rejects module escapes before loading', async t => {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'draft-modules-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const root = join(base, 'repo')
  for (const path of ['distribution/runtime/recipe.mjs', 'web/build/bundle.mjs', 'web/dev',
    'web/package.json', 'web/package-lock.json']) {
    cpSync(path, join(root, path), { recursive: true })
  }
  const host = join(root, 'web/host')
  mkdirSync(host)
  const outside = join(base, 'outside.mjs')
  writeFileSync(outside, 'invalid syntax so a late check cannot pass')
  symlinkSync(outside, join(host, 'sym.mjs'))
  symlinkSync(base, join(host, 'linked'), 'dir')
  writeFileSync(join(host, 'local.mjs'), 'export const n = 1')
  const { bundle } = await import(pathToFileURL(join(root, 'web/dev/bundle.mjs')))
  for (const [path, reason] of [['../../../outside.mjs', /outside devRoot/], ['./sym.mjs', /draft symlink/],
    ['./linked/outside.mjs', /draft symlink/], ['./LOCAL.mjs', /draft path collision/]]) {
    writeFileSync(join(host, 'entry.mjs'), `import '${path}'`)
    await assert.rejects(bundle(), reason)
  }
})

function synthetic(t) {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), 'magic-synthetic-lower-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const work = 'sample', variant = 'wide'
  const path = join(directory, work, variant)
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, 'synthetic.json'), JSON.stringify({ schema: 'SyntheticWork/v1', audioId: 'synth-v1' }))
  copyFileSync(join(example, 'alignment.yaml'), join(path, 'alignment.yaml'))
  copyFileSync(join(example, 'show.yaml'), join(path, 'show.yaml'))
  return { directory, devRoot: resolve('.'), work, variant, python: 'python3' }
}

test('J12 rejects synthetic path aliases', async t => {
  const options = synthetic(t)
  const { directory, work, variant } = options
  const folder = join(directory, work, variant)
  const alias = directory.replace('magic-synthetic-lower-', 'magic-synthetic-LOWER-')
  await assert.rejects(dev.withDraft({ ...options, directory: alias }, () => {}), /draft path collision/)
  for (const [parent, name] of [[directory, work], [join(directory, work), variant],
    [folder, 'synthetic.json'], [folder, 'show.yaml'], [folder, 'alignment.yaml']]) {
    const file = join(parent, name), upper = join(parent, name.toUpperCase())
    renameSync(file, upper)
    try {
      await assert.rejects(dev.withDraft(options, () => {}), /draft path collision/, name)
    } finally {
      renameSync(upper, file)
    }
  }
})

test('J12 rejects case and NFD aliases in TMPDIR', async t => {
  const base = mkdtempSync(join(realpathSync.native(tmpdir()), 'draft-temp-'))
  const key = process.platform === 'win32' ? 'TEMP' : 'TMPDIR'
  const previous = process.env[key]
  t.after(() => {
    if (previous === undefined) delete process.env[key]
    else process.env[key] = previous
    rmSync(base, { recursive: true, force: true })
  })
  for (const [name, alias] of [['tmproot', 'TMPROOT'], ['caf\u00e9', 'cafe\u0301']]) {
    process.env[key] = join(base, name)
    mkdirSync(tmpdir())
    const options = synthetic(t)
    await dev.withDraft(options, session => assert.equal(session.changed(), false))
    process.env[key] = join(base, alias)
    const directory = join(tmpdir(), basename(options.directory))
    const session = await import(`../../web/dev/session.mjs?temp=${name}`)
    await assert.rejects(session.withDraft({ ...options, directory }, () => {}),
      error => /dev isolation|draft path collision/.test(error.message) ||
        (error.code === 'ENOENT' && error.path === tmpdir()), alias)
  }
})

test('J12 module case rename marks draft stale and recovers', async t => {
  const options = synthetic(t)
  const devRoot = mkdtempSync(join(realpathSync.native(tmpdir()), 'draft-repo-'))
  t.after(() => rmSync(devRoot, { recursive: true, force: true }))
  for (const path of ['distribution/runtime', 'web', 'core', 'contracts', 'packs/public/examples/lantern-contract']) {
    cpSync(path, join(devRoot, path), { recursive: true })
  }
  const { withDraft } = await import(pathToFileURL(join(devRoot, 'web/dev/session.mjs')))
  const entry = join(devRoot, 'web/host/entry.mjs'), upper = join(devRoot, 'web/host/ENTRY.MJS')
  const show = join(options.directory, options.work, options.variant, 'show.yaml')
  await withDraft({ ...options, devRoot }, async session => {
    const first = await session.seek(0)
    assert.equal(session.changed(), false)
    renameSync(entry, upper)
    assert.equal(session.changed(), true)
    writeFileSync(show, readFileSync(show, 'utf8').replaceAll('preset: day', 'preset: night'))
    const stale = await session.seek()
    assert.equal(stale.stale, true)
    assert.match(stale.error, /draft path collision/)
    assert.equal(stale.snapshot.buildSeq, first.snapshot.buildSeq)
    renameSync(upper, entry)
    assert.equal(session.changed(), true)
    const restored = await session.seek()
    assert.equal(restored.stale, false)
    assert.equal(restored.error, undefined)
    assert.ok(restored.snapshot.buildSeq > first.snapshot.buildSeq)
  })
})

test('J12 rejects reserved work and variant devices', async t => {
  const options = synthetic(t)
  for (const ids of [{ work: 'con', variant: 'nul' }, { work: 'prn' }, { variant: 'aux' },
    { work: 'com1' }, { variant: 'lpt9' }]) {
    await assert.rejects(dev.withDraft({ ...options, ...ids }, () => {}), /dev isolation/)
  }
})

test('J12 dirty show to same-frame Metal composition, visible watermark, undo and recovery', async t => {
  const options = synthetic(t)
  const { directory, work, variant } = options
  const show = join(directory, work, variant, 'show.yaml')
  const source = readFileSync(show, 'utf8')
  assert.deepEqual(Object.keys(dev).sort(), ['revisions', 'withDraft'])
  const alias = join(directory, 'alias')
  symlinkSync(options.devRoot, alias, 'dir')
  for (const devRoot of [alias, options.devRoot + '/docs/..']) {
    await assert.rejects(dev.withDraft({ ...options, devRoot }, () => {}), /dev isolation/)
  }
  await assert.rejects(dev.withDraft({ ...options, directory: resolve('.') }, () => {}), /isolation/)
  await dev.withDraft(options, async session => {
    assert.deepEqual(Object.keys(session), ['seek', 'changed'])
    const first = await session.seek(24)
    const pixels = result => decodePNG(Buffer.from(result.png, 'base64'))
    const original = pixels(first)
    assert.match(first.renderer, /ANGLE Metal Renderer:|Direct3D11/)
    assert.equal(first.snapshot.schema, 'DraftSnapshot/v1')
    for (const item of [first, first.snapshot]) {
      assert.equal(item.draft, true)
      assert.equal(item.mode, 'dev-draft')
      assert.equal(item.watermark, 'DRAFT')
      assert.equal(item.deliveryEligible, false)
    }
    assert.deepEqual(original.pixel(2, 2), [174, 0, 83, 255])
    let white = 0
    for (let y = 10; y < 65; y++) for (let x = 20; x < 185; x++) {
      if (original.pixel(x, y).slice(0, 3).every(channel => channel === 255)) white++
    }
    assert.ok(white > 300)
    const times = []
    async function save(text) {
      const start = performance.now()
      writeFileSync(show, text)
      assert.ok(session.changed())
      const result = await session.seek()
      times.push(performance.now() - start)
      assert.equal(result.pid, first.pid)
      assert.equal(result.n, 24)
      return result
    }
    for (let i = 0; i < 5; i++) {
      const night = await save(source.replaceAll('preset: day', 'preset: night'))
      assert.equal(night.snapshot.buildSeq, 2 + i * 2)
      assert.equal(night.stale, false)
      assert.notEqual(pixels(night).rgba.compare(original.rgba), 0)
      const restored = await save(source)
      assert.equal(pixels(restored).rgba.compare(original.rgba), 0)
    }
    const stale = await save(source.replace('preset: day', 'preset: bad'))
    assert.ok(stale.stale && stale.snapshot.stale)
    assert.match(stale.error, /unknown mood/)
    assert.equal(stale.snapshot.buildSeq, 11)
    assert.equal(pixels(stale).rgba.subarray(1920 * 4 * 120).compare(original.rgba.subarray(1920 * 4 * 120)), 0)
    const fixed = await save(source)
    assert.equal(fixed.stale, false)
    assert.equal(pixels(fixed).rgba.compare(original.rgba), 0)
    const p95 = times.sort((a, b) => a - b)[Math.ceil(times.length * .95) - 1]
    console.log(JSON.stringify({ renderer: first.renderer, rounds: times.length, p95, times }))
    assert.ok(p95 <= 2000)
  })
})
