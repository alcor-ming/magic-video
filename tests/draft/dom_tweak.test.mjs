import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { bundle } from '../../web/build/bundle.mjs'
import { withDraft } from '../../web/dev/session.mjs'
import { readDraftOverrides, startDevTweakServer, withInteractiveTweak, writeDraftOverrides } from '../../web/dev/tweak.mjs'
import { withBrowser } from '../../web/host/cdp.mjs'
import { example } from '../host/export.mjs'
import { decodePNG } from '../host/png.mjs'

const REVIEW_DIR = process.env.B122_REVIEW

function makeManagedDraft(t) {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'magic-draft-tweak-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const work = 'sample', variant = 'wide'
  const folder = join(base, work, variant)
  mkdirSync(folder, { recursive: true })
  copyFileSync(join(example, 'alignment.yaml'), join(folder, 'alignment.yaml'))
  copyFileSync(join(example, 'show.yaml'), join(folder, 'show.yaml'))

  const resources = {
    schema: 'ShowResources/v1',
    brand: { text: 'MAGIC LAB · DEV', dots: ['#c04933', '#155e63'], anchor: [248, 30] },
    texts: {
      opening: 'OPENING',
      stageLabel: 'STUDIO',
      lineOne: 'Click any node to tweak layout',
      lineTwo: 'Persists to layoutOverrides.json',
      lineThree: 'Deterministic replay · 0px diff',
      lineFour: 'DRAFT boundary kept isolated',
    },
    speakers: {
      mei: { displayName: 'Mei' },
      lin: { displayName: 'Lin' },
    },
    pages: {
      'lantern-cutaway': {
        type: 'mechanism-flow',
        badge: 'DEV CLICK-TO-TWEAK',
        title: 'Click Any Node To Adjust Layout',
        subtitle: 'Position (x/y), fontSize, and spacing persist to layoutOverrides.json',
        theme: 'editorial',
        steps: [
          { id: 'pick', label: 'Click Node', detail: 'Targets data-node-id inside #page', icon: 'input', tag: '1' },
          { id: 'tweak', label: 'Adjust Style', detail: 'Edit x, y, fontSize and spacing live', icon: 'process', tag: '2' },
          { id: 'save', label: 'Persist JSON', detail: 'Writes isolated layoutOverrides.json', icon: 'output', tag: '3' },
        ],
      },
    },
  }
  writeFileSync(join(folder, 'resources.json'), JSON.stringify(resources, null, 2))
  writeFileSync(join(folder, 'draft.json'), JSON.stringify({
    schema: 'ManagedDraft/v1',
    audioId: 'synth-v1',
    resources: 'resources.json',
  }))

  // Create isolated read-only fixture generation & empty works dir
  const genDir = mkdtempSync(join(realpathSync(tmpdir()), 'magic-gen-tweak-'))
  const worksDir = mkdtempSync(join(realpathSync(tmpdir()), 'magic-works-tweak-'))
  t.after(() => {
    rmSync(genDir, { recursive: true, force: true })
    rmSync(worksDir, { recursive: true, force: true })
  })
  return { base, folder, work, variant, genDir, worksDir, resources }
}

test('J12 dev preview DOM click-to-tweak persists layoutOverrides.json, hot-reloads deterministically and respects DRAFT isolation', async t => {
  const { code } = await bundle()
  const { base, folder, work, variant, genDir, worksDir, resources } = makeManagedDraft(t)

  // Build valid FixtureGeneration/v1 using the shared tests.work.fixture helper.
  const hostTmp = join(genDir, '_host.mjs')
  writeFileSync(hostTmp, code, 'utf8')
  const genPath = execFileSync('python3', ['-B', '-c', `
from pathlib import Path
import sys
from tests.work.fixture import fixture
out = fixture(Path(sys.argv[1]), Path(sys.argv[2]).read_bytes(), "tweak")
print(out)
`, genDir, hostTmp], { encoding: 'utf8' }).trim()
  rmSync(hostTmp, { force: true })

  const options = {
    devRoot: resolve('.'),
    directory: base,
    works: worksDir,
    generation: genPath,
    work,
    variant,
    python: 'python3',
  }

  let originalPng, plan, draftBundle
  await withDraft(options, async session => {
    // Frame 248 (localFrame 38) is inside the B-side page segment (210..270) after all step cards reveal
    const before = await session.seek(248)
    assert.equal(before.draft, true)
    assert.equal(before.watermark, 'DRAFT')
    assert.equal(before.deliveryEligible, false)
    assert.equal(before.snapshot.plan.layoutOverrides, undefined)
    originalPng = decodePNG(Buffer.from(before.png, 'base64')).rgba
    plan = before.snapshot.plan
    draftBundle = { schema: 'StageBundle/v1', resources, assets: {} }
  })

  // 1. Interactive click-to-tweak in browser: click real [data-node-id] via CDP mouse event,
  //    tweak x, y, fontSize, spacing, and persist to layoutOverrides.json!
  await withInteractiveTweak({ code, plan, bundle: draftBundle, options, frame: 248 }, async ui => {
    const clicked = await ui.clickNode('title')
    assert.equal(clicked.selectedId, 'title')
    assert.equal(clicked.pageId, 'section')

    // Click +10 button on X offset via real DOM click: must persist to disk directly via CDP Runtime.bindingCalled!
    const beforeClicks = ui.persistCount()
    await ui.evaluate(`document.querySelector('#mv-dev-tweak .tw-step[data-field="x"][data-delta="10"]').click()`)
    const fromBinding = await ui.waitForPersist(beforeClicks)
    assert.deepEqual(fromBinding.overrides.pages.section.title, { x: 10 })
    assert.deepEqual(readDraftOverrides(options).pages.section.title, { x: 10 })

    // Click Save JSON explicitly via real DOM click as well.
    const beforeSaveBtn = ui.persistCount()
    await ui.evaluate(`document.getElementById('mv-tweak-save').click()`)
    await ui.waitForPersist(beforeSaveBtn)

    const written = await ui.tweakAndPersist({ x: 32, y: -10, fontSize: 54, spacing: 14 })
    assert.deepEqual(written.overrides, {
      schema: 'LayoutOverrides/v1',
      pages: {
        section: {
          title: { x: 32, y: -10, fontSize: 54, spacing: 14 },
        },
      },
    })

    // Also click a second semantic node (`tweak`) and adjust spacing
    const clickedStep = await ui.clickNode('tweak')
    assert.equal(clickedStep.selectedId, 'tweak')
    await ui.tweakAndPersist({ y: -14, spacing: 18 })

    // Verify overlay is mounted strictly outside <main>
    const placement = await ui.evaluate(`(() => {
      const main = document.querySelector('main')
      const panel = document.getElementById('mv-dev-tweak')
      return { outsideMain: !main.contains(panel), visible: Boolean(panel && panel.offsetWidth > 0) }
    })()`)
    assert.deepEqual(placement, { outsideMain: true, visible: true })

    if (REVIEW_DIR) {
      mkdirSync(REVIEW_DIR, { recursive: true })
      writeFileSync(join(REVIEW_DIR, 'dev-dom-tweak-overlay.png'), await ui.screenshot())
    }
  })

  // 2. Verify persisted layoutOverrides.json on disk & hot-reload round-trip in withDraft!
  const persisted = readDraftOverrides(options)
  assert.deepEqual(persisted.pages.section.title, { x: 32, y: -10, fontSize: 54, spacing: 14 })
  assert.deepEqual(persisted.pages.section.tweak, { y: -14, spacing: 18 })

  // 2b. Re-open withInteractiveTweak with ALREADY-persisted plan.layoutOverrides applied before overlay mount:
  //     clicking Reset Node must restore the TRUE pre-override template baseline (not stale persisted styles)
  //     and persist the reset back to layoutOverrides.json via CDP binding!
  let reloadedPlan
  await withDraft(options, async session => {
    const after = await session.seek(248)
    reloadedPlan = after.snapshot.plan
  })
  await withInteractiveTweak({ code, plan: reloadedPlan, bundle: draftBundle, options, frame: 248, initialSelect: 'title' }, async ui => {
    const beforeReset = await ui.evaluate(`(() => {
      const el = document.querySelector('#page [data-node-id="title"]')
      const rect = el.getBoundingClientRect()
      return { translate: el.style.translate, fontSize: el.style.fontSize, overridden: el.dataset.mvOverridden, left: rect.left }
    })()`)
    assert.equal(beforeReset.translate, '32px -10px')
    assert.equal(beforeReset.fontSize, '54px')
    assert.equal(beforeReset.overridden, '1')

    const countBeforeReset = ui.persistCount()
    await ui.evaluate(`document.getElementById('mv-tweak-reset').click()`)
    await ui.waitForPersist(countBeforeReset)

    const afterReset = await ui.evaluate(`(() => {
      const el = document.querySelector('#page [data-node-id="title"]')
      const rect = el.getBoundingClientRect()
      return { translate: el.style.translate, fontSize: el.style.fontSize, padding: el.style.padding, overridden: el.dataset.mvOverridden ?? null, left: rect.left }
    })()`)
    assert.ok(afterReset.translate === '' || afterReset.translate === 'none', `expected baseline translate, got ${afterReset.translate}`)
    assert.equal(afterReset.fontSize, '')
    assert.equal(afterReset.padding, '')
    assert.equal(afterReset.overridden, null)
    assert.ok(beforeReset.left - afterReset.left >= 28, `expected title to shift back ~32px on reset, delta=${beforeReset.left - afterReset.left}`)
    const afterResetDisk = readDraftOverrides(options)
    assert.equal(afterResetDisk.pages.section?.title, undefined)
    assert.deepEqual(afterResetDisk.pages.section?.tweak, { y: -14, spacing: 18 })
  })
  // Restore full persisted overrides for step 2c hot-reload pixel checks.
  writeDraftOverrides(options, persisted)

  let tweakedRgba
  await withDraft(options, async session => {
    const after = await session.seek(248)
    assert.equal(after.draft, true)
    assert.equal(after.watermark, 'DRAFT')
    assert.equal(after.deliveryEligible, false)
    assert.deepEqual(after.snapshot.plan.layoutOverrides, persisted)
    tweakedRgba = decodePNG(Buffer.from(after.png, 'base64')).rgba
    assert.ok(!tweakedRgba.equals(originalPng), 'persisted layoutOverrides.json must visibly update rendered frame')

    // Cold/random seek replay with persisted overrides is byte-exact!
    await session.seek(0)
    const replay = decodePNG(Buffer.from((await session.seek(248)).png, 'base64')).rgba
    assert.ok(replay.equals(tweakedRgba), 'tweaked frame replay must be zero pixel diff')

    // Clearing overrides hot-reloads on the same frame and restores exact original pixels!
    writeDraftOverrides(options, { schema: 'LayoutOverrides/v1', pages: {} })
    assert.equal(session.changed(), true)
    const restored = await session.seek()
    assert.equal(restored.n, 248)
    assert.ok(decodePNG(Buffer.from(restored.png, 'base64')).rgba.equals(originalPng), 'resetting overrides must restore exact pixels')
  })

  // 3. Verify loopback offline HTTP dev tweak server round-trip AND real browser reload persistence!
  writeDraftOverrides(options, { schema: 'LayoutOverrides/v1', pages: {} })
  const server = await startDevTweakServer({ options, code, plan, bundle: draftBundle, frame: 248 })
  try {
    await withBrowser(async open => open(code, plan, { bundle: draftBundle, opening: false }, async ({ page, evaluate, on }) => {
      async function ready() {
        for (let i = 0; i < 80; i++) {
          if (await evaluate('Boolean(window.__mvDevTweak)').catch(() => false)) return
          await new Promise(done => setTimeout(done, 50))
        }
        throw Error('loopback tweak page did not initialize')
      }
      async function mouse(selector) {
        const pt = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
        assert.ok(pt, `missing selector ${selector}`)
        await page('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...pt })
        await page('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...pt })
      }
      const titleSel = '#page > .mv-dom-page:not([hidden]) [data-node-id="title"]'
      const titleTranslate = () => evaluate(`document.querySelector(${JSON.stringify(titleSel)}).style.translate`)
      await page('Page.enable')
      await page('Page.navigate', { url: server.url })
      await ready()
      await mouse(titleSel)
      assert.equal(await evaluate('window.__mvDevTweak.state().selectedId'), 'title')
      await mouse('#mv-dev-tweak .tw-step[data-field="x"][data-delta="10"]')
      for (let i = 0; i < 40 && readDraftOverrides(options).pages.section?.title?.x !== 10; i++) {
        await new Promise(done => setTimeout(done, 50))
      }
      assert.equal(readDraftOverrides(options).pages.section?.title?.x, 10)
      const applied = await titleTranslate()
      assert.match(applied, /^10px(?: |$)/)

      // Full browser reload MUST re-apply persisted layoutOverrides directly to the rendered DOM!
      const loaded = new Promise(resolveLoaded => on('Page.loadEventFired', resolveLoaded))
      await page('Page.reload', { ignoreCache: true })
      await loaded
      await ready()
      assert.equal(await evaluate('window.__mvDevTweak.state().overrides.pages.section?.title?.x'), 10)
      assert.equal(await titleTranslate(), applied, 'reloaded loopback page must render persisted DOM geometry')
    }))

    const resPost = await fetch(server.url + 'api/overrides', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(persisted),
    })
    assert.equal(resPost.status, 200)
    const resGet = await fetch(server.url + 'api/overrides').then(r => r.json())
    assert.deepEqual(resGet, persisted)
    const html = await fetch(server.url).then(r => r.text())
    assert.ok(html.includes('mv-dev-tweak'))
  } finally {
    await server.close()
  }

  // 4. Verify public CLI `magic preview --dev --tweak` (single-shot & --watch loopback server)
  //    AND formal `magic preview --tweak` rejection (`dev-isolation`)!
  const cliBase = ['-B', '-m', 'apps.creator.entry', 'preview', '--json',
    '--root', worksDir, '--generation', genPath, '--work', work, '--variant', variant, '--frames', '248']
  const formalDenied = spawnSync('python3', [...cliBase, '--tweak'], { encoding: 'utf8', timeout: 30000 })
  assert.equal(formalDenied.status, 2)
  assert.equal(JSON.parse(formalDenied.stdout).code, 'dev-isolation')

  const devArgs = [...cliBase, '--dev', '--dev-root', resolve('.'), '--draft-root', base, '--tweak']
  const single = spawnSync('python3', devArgs, { encoding: 'utf8', maxBuffer: 16 << 20, timeout: 60000 })
  assert.equal(single.status, 0, single.stderr || single.stdout.slice(0, 300))
  const singleJson = JSON.parse(single.stdout)
  assert.equal(singleJson.ok, true)
  assert.equal(singleJson.result.draft, true)
  assert.equal(singleJson.result.deliveryEligible, false)
  assert.equal(singleJson.result.watermark, 'DRAFT')
  assert.equal(singleJson.result.tweak, true)
  assert.ok(singleJson.result.tweakNodes.includes('title'))
  assert.equal(singleJson.result.images[0].n, 248)

  // Public CLI `--dev --tweak --watch` starts loopback 127.0.0.1 interactive tweak server!
  const watchChild = spawn('python3', [...devArgs, '--watch'], { stdio: ['ignore', 'pipe', 'pipe'] })
  try {
    const firstLine = await new Promise((resolveLine, rejectLine) => {
      let buf = '', errBuf = ''
      const timer = setTimeout(() => rejectLine(Error(`watch tweak startup timeout: ${errBuf}`)), 30000)
      watchChild.stderr.on('data', chunk => { errBuf += chunk })
      watchChild.stdout.on('data', chunk => {
        buf += chunk
        const idx = buf.indexOf('\n')
        if (idx >= 0) { clearTimeout(timer); resolveLine(buf.slice(0, idx)) }
      })
      watchChild.once('exit', code => { clearTimeout(timer); rejectLine(Error(`watch exited ${code}: ${errBuf}`)) })
    })
    const info = JSON.parse(firstLine)
    assert.equal(info.draft, true)
    assert.equal(info.deliveryEligible, false)
    assert.equal(info.watermark, 'DRAFT')
    assert.equal(info.tweak, true)
    assert.equal(info.frame, 248)
    assert.match(info.url, /^http:\/\/127\.0\.0\.1:\d+\/$/)
    assert.equal(info.browserUrl, info.url)
    const watchHtml = await fetch(info.url).then(r => r.text())
    assert.ok(watchHtml.includes('mv-dev-tweak'))
    const watchGet = await fetch(info.url + 'api/overrides').then(r => r.json())
    assert.deepEqual(watchGet, persisted)
  } finally {
    watchChild.kill('SIGINT')
    await new Promise(done => watchChild.once('exit', done))
  }

  // 5. Verify formal worksDir remained completely untouched (zero files created in worksDir).
  assert.deepEqual(readdirSync(worksDir), [])
})
