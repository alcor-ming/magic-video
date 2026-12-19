import assert from 'node:assert/strict'
import { test } from 'node:test'
import { guard } from '../../core/media/delivery/capture.mjs'
import { bundle } from '../../web/build/bundle.mjs'
import { withBrowser } from '../../web/host/cdp.mjs'
import { fixture } from './export.mjs'

test('CDP mounts 110 MiB of options in Chromium with the delivery guard active', async t => {
  const { code } = await bundle()
  const plan = fixture()
  const bodySize = 5 * 1024 * 1024
  const body = 'a'.repeat(bodySize)
  const suffix = '纸😀 " \\\n'
  const payload = Array.from({ length: 22 }, (_, index) => body + suffix + index)
  const options = { mode: 'final', payload }
  const bytes = Buffer.byteLength(JSON.stringify(options))
  assert.ok(bytes > 100 * 1024 * 1024)
  const checkedMount = `
    {
      const mount = window.mount
      window.mount = (plan, { payload, ...options }) => {
        const body = 'a'.repeat(${bodySize})
        if (payload.length !== ${payload.length} || payload.some((item, index) =>
          !item.startsWith(body) || item.slice(body.length) !== ${JSON.stringify(suffix)} + index)) {
          throw Error('invalid CDP mount payload')
        }
        return mount(plan, options)
      }
    }`

  await withBrowser(open => open(guard + code + '\n' + checkedMount, plan, options, async ({ evaluate, evidence }) => {
    assert.ok(evidence.hardware)
    assert.equal(await evaluate('location.href'), 'about:blank')
    assert.equal(await evaluate('Object.hasOwn(globalThis, "__magicMountChunks")'), false)
    assert.equal(await evaluate('globalThis.__deliveryMediaClean()'), true)
    await assert.rejects(evaluate('document.createElement("video")'), /page media prohibited/)
  }))
  t.diagnostic(`Restored all ${bytes} serialized bytes and removed the temporary page property.`)
})
