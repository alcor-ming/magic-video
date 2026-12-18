import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { before, test } from 'node:test'
import { browserRecipe, checkBrowser } from '../../distribution/runtime/recipe.mjs'
import { bundle, verifyGraph } from '../../web/build/bundle.mjs'
import { withBrowser } from '../../web/host/cdp.mjs'
import { hardwareEvidence } from '../../web/host/gpu.mjs'
import { createContext } from '../../web/stage3d-core/contract/context.mjs'
import { checkOpening, evaluateFrame } from '../../web/stage3d-core/evaluate/frame.mjs'
import { resources } from '../../packs/public/examples/lantern-contract/resources.mjs'
import { example, fixture, frames } from './export.mjs'
import { decodePNG } from './png.mjs'

const plan = fixture()
const variants = JSON.parse(readFileSync(join(example, 'variants.json')))
const diagnostics = { diagnostics: true }
let build
before(async () => { build = await bundle() })

test('J1 offline graph rejects extra core, aliases, external edges and revision impostors', () => {
  const { meta, root } = build
  const core = Object.keys(meta.inputs).find(path => path.endsWith('/build/three.core.js'))
  const gsapIndex = Object.keys(meta.inputs).find(path => path.endsWith('/gsap/index.js'))
  assert.ok(core && gsapIndex)
  for (const path of ['copy/node_modules/three/build/three.core.js', 'three/src/Three.js', core + '?copy',
    'copy/node_modules/gsap/index.js', '../gsap/ScrollTrigger.js', gsapIndex + '?copy']) {
    const graph = structuredClone(meta)
    graph.inputs[path] = { imports: [] }
    assert.throws(() => verifyGraph(graph, root), /duplicate|alias|unexpected/)
  }
  const missingGsap = structuredClone(meta)
  delete missingGsap.inputs[gsapIndex]
  assert.throws(() => verifyGraph(missingGsap, root), /incomplete|external/)
  const graph = structuredClone(meta)
  graph.inputs[core].imports.push({ path: 'https://invalid.example/', external: true })
  assert.throws(() => verifyGraph(graph, root), /external/)
  const gsapExternal = structuredClone(meta)
  gsapExternal.inputs[gsapIndex].imports.push({ path: 'https://cdn.example/gsap.js', external: true })
  assert.throws(() => verifyGraph(gsapExternal, root), /external/)
  const THREE = { REVISION: '187' }
  const { verify } = createContext(THREE)
  assert.throws(() => verify({ THREE: { ...THREE } }), /identity/)
  assert.ok(browserRecipe('win32-x64').flags.includes('--use-angle=d3d11'))
  assert.throws(() => checkBrowser(browserRecipe('darwin-arm64', '/missing')), /darwin-arm64 158\.0\.8127\.88/)
})

test('J1 physical ANGLE, one context, FBO proof, fail closed on conflicting, masked and software evidence', async () => {
  await withBrowser(async open => {
    await open(build.code, plan, {}, async ({ initial, evidence, evaluate, capture }) => {
      const { host, gl, system } = evidence
      console.log(JSON.stringify({ vendor: gl.vendor, renderer: gl.renderer, device: system.devices[0].deviceString,
        webgl: system.featureStatus.webgl, compositing: system.featureStatus.gpu_compositing,
        inProcessGpu: system.auxAttributes.inProcessGpu, maxSamples: gl.maxSamples, trial: gl.trial }))
      assert.deepEqual(initial.identity, { namespace: true, constructors: true, contexts: 1, renderers: 1, revision: '187' })
      assert.deepEqual([initial.width, initial.height, initial.dpr], [1920, 1080, 1])
      assert.ok(evidence.hardware && gl.maxSamples >= 4 && gl.float && gl.trial.pass)
      assert.match(gl.renderer, host.backend === 'metal' ? /Metal Renderer: Apple/ : /Direct3D11/)
      for (const halfFloat of [false, true]) {
        assert.throws(() => hardwareEvidence(host, { ...gl, float: false, halfFloat }, system), /EXT_color_buffer_float/)
      }
      for (const maxSamples of [0, 3, 4.5, '4', undefined]) {
        assert.throws(() => hardwareEvidence(host, { ...gl, maxSamples }, system), /4x MSAA/)
      }
      for (const invalid of ['SwiftShader', 'WaRp', 'Microsoft Basic Render Driver', 'Software Adapter', 'LLVMPipe', 'softpipe']) {
        assert.throws(() => hardwareEvidence(host, { ...gl, renderer: `${gl.renderer} ${invalid}` }, system), /software/)
        const changed = structuredClone(system)
        changed.devices[0].deviceString = invalid
        assert.throws(() => hardwareEvidence(host, gl, changed), /software/)
      }
      assert.throws(() => hardwareEvidence(host, { ...gl, renderer: 'WebKit WebGL' }, system), /masked/)
      assert.throws(() => hardwareEvidence(host, gl, { ...system, devices: [{ deviceString: 'different' }] }), /conflict/)
      assert.throws(() => hardwareEvidence(host, gl, { ...system, featureStatus: { webgl: 'enabled', gpu_compositing: 'disabled_software' } }), /compositing/)
      await capture(270)
      assert.deepEqual(await evaluate(`[document.querySelectorAll('canvas').length,document.querySelectorAll('[data-code]').length,
        Object.keys(__timelines),__timelines['paper-lantern'].paused]`), [1, 0, ['paper-lantern'], true])
      await assert.rejects(evaluate('mount({}, {})'), /already mounted/)
    })
    const missing = structuredClone(plan)
    missing.assets.unavailable = { id: 'unavailable', kind: 'portrait' }
    await assert.rejects(open(build.code, missing, {}, () => assert.fail()), /missing portrait resource unavailable/)
    await assert.rejects(open(build.code, plan, {}, async ({ evaluate }) => {
      await evaluate(`document.querySelector('canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()`)
      await evaluate('bridge.seek(0)')
    }), /context lost/)
  })
})

function checkCodes(png, frame) {
  const image = decodePNG(png)
  assert.deepEqual([image.width, image.height], [1920, 1080])
  const page = frame >= 210 && frame < 270 || frame >= 300 && frame < 330
  for (let layer = 0; layer < 4; layer++) {
    const left = layer * 340
    const bits = Array.from({ length: 55 }, (_, index) => {
      const pixel = image.pixel(left + index * 6 + 3, 5)
      if (pixel.every(value => value === 255)) return '1'
      return pixel[0] === 0 && pixel[1] === 0 && pixel[2] === 0 && pixel[3] === 255 ? '0' : '?'
    }).join('')
    if (layer === (page ? 0 : 1)) assert.ok(!bits.startsWith('10'), `stale layer ${layer} at ${frame}`)
    else assert.equal(bits, '10' + frame.toString(2).padStart(53, '0'), `layer ${layer} at ${frame}`)
  }
  return image
}

async function inspect({ evaluate, page }) {
  const result = await evaluate(`(() => {
    const caption = document.querySelector('#caption')
    window.firstCaption ??= caption
    return { same: firstCaption === caption, line: document.querySelector('#line')?.textContent ?? null,
      plate: document.querySelector('.plate')?.textContent ?? null, portrait: !document.querySelector('#portrait').hidden,
      page: !document.querySelector('#page').hidden, stage: !document.querySelector('canvas').hidden,
      labels: document.querySelector('#labels').textContent, side: caption.className,
      count: document.querySelectorAll('[role=status]').length }
  })()`)
  const { nodes } = await page('Accessibility.getFullAXTree')
  assert.equal(nodes.filter(node => node.role?.value === 'status' && !node.ignored).length, 1)
  assert.ok(result.same && result.count === 1)
  return result
}

const explanation = '烛芯一点亮，薄薄的纸就透出了暖光。'
async function verifyFrame(session, frame) {
  const { png, state, sync } = await session.capture(frame)
  const image = checkCodes(png, frame)
  const dom = await inspect(session)
  const page = frame >= 210 && frame < 270
  const explaining = frame >= 195 && frame < 285
  assert.equal(sync.n, frame)
  assert.equal(state.primarySurface.kind, page ? 'Page' : 'Stage')
  assert.equal(state.localFrame, page ? frame - 210 : null)
  assert.deepEqual([dom.stage, dom.page, dom.portrait], [!page, page, page])
  assert.equal(dom.line === explanation, explaining)
  assert.equal(state.caption?.id === 'explain', explaining)
  assert.equal(dom.plate, page || frame >= 345 ? null : '阿梅')
  assert.equal(dom.labels, page ? '纸灯剖面薄纸透光烛芯发亮' : frame < 60 ? '一张纸，\n能点亮夜吗？' : '纸灯小戏  ·  窗前')
  if (frame === 270) {
    assert.equal(state.actions['lamp.glow'], 1)
    assert.deepEqual(state.lighting, [0, 0, 1])
  }
  return { image, state, sync }
}

test('J3 six cold compositions, independent localFrame, final pixels, random replay and both cuts', async () => {
  await withBrowser(async open => {
    const cold = new Map()
    for (const frame of frames) {
      await open(build.code, plan, diagnostics, async session => {
        const { image, state, sync } = await verifyFrame(session, frame)
        assert.equal(sync.sequence, 1)
        assert.equal(state.worldSubmissions, Number(state.primarySurface.kind === 'Stage'))
        cold.set(frame, image)
      })
    }
    assert.notDeepEqual(cold.get(210).pixel(1040, 486), cold.get(269).pixel(1040, 486))
    await open(build.code, plan, diagnostics, async session => {
      let previous = 0
      for (const frame of [0, 59, 60, 194, 195, 209, 210, 269, 270, 284, 285, 359, 359, 270, 210, 210]) {
        const { image, state } = await verifyFrame(session, frame)
        if (state.primarySurface.kind === 'Stage') previous++
        assert.equal(state.worldSubmissions, previous)
        if (cold.has(frame)) assert.ok(cold.get(frame).rgba.equals(image.rgba), `cold/replay mismatch at ${frame}`)
      }
      await assert.rejects(session.capture(360), /invalid frame/)
    })
  })
})

test('J3 golden opening checks every actual frame, overflow, occlusion and safety boundaries', async () => {
  await withBrowser(open => open(build.code, plan, {}, async ({ evaluate }) => {
    const results = await evaluate(`(async () => {
      const frames = []
      for (let frame = 0; frame < 60; frame++) {
        const {state} = await bridge.seek(frame)
        frames.push([state.n, state.projection.visible, !!state.layout.hook, state.layout.overflow])
      }
      return frames
    })()`)
    assert.deepEqual(results, Array.from({ length: 60 }, (_, frame) => [frame, true, true, false]))
  }))
  const valid = { face: [25, 30, 10, 20], hook: [55, 10, 35, 20], visible: true, obstacles: [] }
  for (const change of [{ visible: false }, { hook: null }, { overflow: true }, { face: [0, 0, 10, 10] },
    { obstacles: [[22, 25, 8, 10]] }, { hook: [20, 30, 20, 20] }]) {
    assert.throws(() => checkOpening(plan, 59, { ...valid, ...change }), /unreadable/)
    checkOpening(plan, 60, { ...valid, ...change })
  }
})

test('J3 interruptions, identity, collision fallback, second entry, caption-off', async () => {
  await withBrowser(async open => {
    for (const [name, variant] of Object.entries(variants)) {
      const copy = structuredClone(plan)
      if (variant.speaker) copy.captions.splice(2, 1, ...[[195, 219, 'mei'], [219, 232, 'lin'], [232, 285, 'mei']]
        .map(([start, end, speakerId]) => ({ ...plan.captions[2], span: [start, end], speakerId })))
      if ('portrait' in variant) copy.edit[1].portrait = variant.portrait
      if (variant.entry) copy.edit.splice(2, 1, { ...plan.edit[2], span: [270, 300] }, variant.entry,
        { ...plan.edit[2], span: [330, 360] })
      await open(build.code, copy, { ...diagnostics, reserved: variant.reserved }, async session => {
        if (variant.speaker) {
          for (const frame of [218, 219, 231, 232, 270]) {
            const { png } = await session.capture(frame)
            checkCodes(png, frame)
            const dom = await inspect(session)
            const interrupt = frame >= 219 && frame < 232
            assert.equal(dom.side, interrupt ? 'right' : 'left')
            assert.equal(dom.plate, interrupt ? '小林' : frame === 270 ? '阿梅' : null)
          }
        } else if (variant.entry) {
          for (const [frame, local] of [[269, 59], [300, 7], [329, 36], [210, 0]]) {
            const { state, png } = await session.capture(frame)
            checkCodes(png, frame)
            assert.equal(state.localFrame, local)
            assert.deepEqual(state.page, resources['lantern-cutaway'].evaluate(local, { reserved: [] }))
          }
        } else {
          const { state, png } = await session.capture(210)
          const image = checkCodes(png, 210)
          const dom = await inspect(session)
          const visible = !['absent', 'blocked'].includes(name)
          assert.equal(dom.portrait, visible)
          assert.equal(dom.plate, name === 'move' ? null : '阿梅')
          assert.equal(state.overlaySlot?.safeSlot, !visible ? undefined : name === 'move' ? 'left' : 'right')
          assert.deepEqual(image.pixel(1520, 115).slice(0, 3), visible && name !== 'move' ?
            name === 'wrong' ? [33, 102, 97] : [153, 65, 49] : [252, 240, 213])
        }
      })
    }
    await open(build.code, { ...plan, captions: [] }, {}, async ({ capture, evaluate }) => {
      await capture(210)
      assert.equal(await evaluate('document.querySelectorAll("#caption").length'), 0)
    })
  })
})

test('J3 synchronous waitUntil, timeout and superseded seek cannot restore obsolete page', async () => {
  await withBrowser(open => open(build.code, plan, diagnostics, async session => {
    const evidence = await session.evaluate(`(async () => {
      const seen = []
      addEventListener('hf-seek', event => {
        seen.push(event.detail.sync.sequence)
        event.detail.waitUntil(Promise.resolve())
      })
      const slow = bridge.seek(210,{delay:80}).catch(error=>error.message)
      const immediate = seen.length
      const fresh = await bridge.seek(270)
      const stale = await slow
      const timeout = await bridge.seek(269,{delay:80,timeout:5}).catch(error=>error.message)
      const final = await bridge.seek(209)
      await new Promise(done=>setTimeout(done,100))
      return [immediate,seen,stale,timeout,bridge.confirm(final.sync),fresh.sync.job===final.sync.job]
    })()`)
    assert.deepEqual(evidence, [1, [1, 2, 3, 4], 'stale seek', 'seek timeout', true, true])
    const { data } = await session.page('Page.captureScreenshot', { format: 'png', fromSurface: true, optimizeForSpeed: true })
    checkCodes(Buffer.from(data, 'base64'), 209)
    assert.equal((await inspect(session)).plate, '阿梅')
    await assert.rejects(session.evaluate('bridge.confirm({n:209, sequence:4, job:"old"})'), /mismatch/)
  }))
})

test('J3 pure evaluator agrees with hand-calculated anchors, safe frames and held action', () => {
  for (const invalid of [360, -1, 1.1, NaN]) assert.throws(() => evaluateFrame(plan, invalid), RangeError)
  const initial = evaluateFrame(plan, 0)
  const end = evaluateFrame(plan, 359)
  assert.deepEqual(initial.anchors['host.eyes'], [-.8, 1.42, .12])
  assert.deepEqual(initial.positions.lamp, [.25, .73, .14])
  assert.ok(Math.abs(end.anchors['lamp.wick'][1] - 1.19) < 1e-10)
  assert.deepEqual(end.actions['host.handR'], [.22, .46, .16])
  assert.deepEqual(evaluateFrame(plan, 0), initial)
})
