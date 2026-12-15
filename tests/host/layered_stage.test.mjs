import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { bundle } from '../../web/build/bundle.mjs'
import { withBrowser } from '../../web/host/cdp.mjs'
import { intersects, slots, subtitleRect } from '../../web/stage3d-core/evaluate/frame.mjs'
import { fixture } from './export.mjs'
import { decodePNG } from './png.mjs'

async function drawAssets() {
  const assets = {}
  let ctx
  async function draw(name, width, height, paint) {
    const canvas = new OffscreenCanvas(width, height)
    ctx = canvas.getContext('2d')
    paint()
    const data = await canvas.convertToBlob()
    assets['asset://work/' + name] = { kind: 'png', base64: new Uint8Array(await data.arrayBuffer()).toBase64() }
  }
  const ink = '#392636'
  const cream = '#ffedc5'
  const gold = '#ffc066'
  const teal = '#116966'
  function rect(color, x, y, w, h, radius = 0) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, radius)
    ctx.fill()
  }
  function oval(color, x, y, rx, ry = rx, angle = 0) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2)
    ctx.fill()
  }
  function path(color, d) {
    ctx.fillStyle = color
    ctx.fill(new Path2D(d))
  }
  await draw('room', 1600, 900, () => {
    rect('#244846', 0, 0, 1600, 900)
    for (let x = 0; x < 1600; x += 48) rect('#2c5450', x, 0, 4, 900)
    oval('#976344', 635, 445, 482)
    oval(gold, 635, 445, 460)
    oval(ink, 635, 445, 450)
    ctx.save()
    ctx.beginPath()
    ctx.arc(635, 445, 432, 0, Math.PI * 2)
    ctx.clip()
    const sky = ctx.createLinearGradient(0, 0, 0, 750)
    sky.addColorStop(0, '#79bfc0')
    sky.addColorStop(.58, '#ffe3a8')
    sky.addColorStop(1, '#ed9557')
    rect(sky, 0, 0, 1600, 900)
    oval('#fff2ba', 825, 240, 117)
    for (let i = 0; i < 8; i++) rect('#fff1cb96', 110 + i * 97, 134 + (i * 71) % 200, 190, 9, 5)
    for (let i = 0; i < 11; i++) {
      oval('#82aaa0', i * 140, 780, 150, 340 + Math.sin(i * 5) * 90)
      oval('#498984', i * 145, 800, 150, 220 + Math.sin(i * 2) * 90)
    }
    for (const x of [325, 930]) rect('#744338', x, 0, 17, 900)
    rect('#744338', 0, 340, 1600, 18)
    ctx.restore()
    for (let row = 0; row < 4; row++) {
      for (let i = 0; i < 9; i++) {
        const x = 1110 + i * 37
        const y = 190 * row + 195
        const height = 90 + i * 31 % 65
        rect([ink, '#a14035', '#c77b43', teal][(row + i) % 4], x, y - height, 34, height, 6)
        rect(gold, x + 3, y - 24, 28, 4)
      }
      rect('#8b4738', 1080, row * 190 + 195, 400, 22)
    }
  })
  await draw('curtain', 1600, 900, () => {
    for (let side = 0; side < 2; side++) {
      ctx.save()
      if (side) { ctx.translate(1600, 0); ctx.scale(-1, 1) }
      for (let i = 0; i < 4; i++) {
        path(['#6d2335', '#ac3035', '#ce493b', '#822234'][i],
          'M0 0 H330 Q300 230 125 498 Q200 700 195 900 H0Z')
        ctx.translate(-51, 0)
      }
      ctx.restore()
      rect(gold, side ? 1460 : 0, 472, 140, 33, 10)
      oval('#db773d', side ? 1470 : 130, 552, 13, 44)
    }
    for (let x = 0; x <= 1600; x += 320) {
      oval(gold, x, -58, 185, 142)
      oval('#932c37', x, -68, 185, 142)
    }
  })
  await draw('desk', 1600, 900, () => {
    rect('#9c4834', 0, 650, 1600, 250)
    rect('#d58449', 0, 650, 1600, 60)
    rect('#ffa966', 0, 702, 1600, 9)
    rect('#56293a', 0, 724, 1600, 176)
    for (let x = 0; x < 1600; x += 48) oval('#743241', x, 785, 16, 36, .5)
  })
  await draw('sun', 1600, 900, () => {
    path('#fff4a245', 'M880 0 H1070 L480 900 H200Z M1110 0 H1180 L720 900 H540Z')
  })
  function fox(wink) {
    rect(ink, 150, 510, 300, 280, 112)
    oval(ink, 300, 580, 224, 194)
    oval(teal, 300, 580, 210, 183)
    oval('#0b504d', 300, 564, 75, 138)
    rect(gold, 290, 460, 20, 243, 10)
    for (const y of [530, 588, 646]) rect('#ffdb89', 264, y, 72, 12, 5)
    oval(ink, 300, 454, 164, 57)
    oval('#bb3e37', 300, 452, 155, 50)
    const fur = wink ? '#fa712f' : '#d95c2f'
    for (let side = 0; side < 2; side++) {
      ctx.save()
      if (side) { ctx.translate(600, 0); ctx.scale(-1, 1) }
      path(ink, 'M72 260 Q43 -8 86 24 Q250 88 262 193Z')
      path(fur, 'M88 241 Q70 25 95 46 Q243 126 240 200Z')
      path('#89353a', 'M106 204 L105 89 L206 178Z')
      oval(ink, 134, 585, 68, 85, -.6)
      oval(cream, 134, 585, 58, 75, -.6)
      ctx.restore()
    }
    oval(ink, 300, 290, 273, 190)
    oval(fur, 300, 290, 261, 179)
    path(cream, 'M42 288 Q160 241 300 354 Q434 243 558 288 Q550 455 300 469 Q55 455 42 288')
    for (const x of [192, 408]) {
      oval(ink, x, 278, 24, wink && x === 408 ? 5 : 34)
      if (!wink || x !== 408) oval('#fff', x - 7, 264, 8)
      oval('#f99572', x < 300 ? 123 : 477, 345, 33, 13)
      oval(cream, x, 211, 28, 11, x < 300 ? -.3 : .3)
    }
    oval(ink, 300, 342, 34, 20)
    if (wink) oval('#8f3236', 300, 397, 34, 27)
    else path(ink, 'M251 384 Q300 426 349 384 Q300 446 251 384')
  }
  await draw('fox', 600, 800, () => fox(false))
  await draw('icon', 600, 600, () => fox(false))
  await draw('poses', 1200, 800, () => { fox(false); ctx.translate(600, 0); fox(true) })
  await draw('lamp', 400, 500, () => {
    rect(ink, 116, 20, 168, 460, 40)
    oval('#8d2e38', 200, 250, 190, 186)
    oval('#ef5634', 200, 250, 176, 171)
    oval('#ff963b', 200, 250, 118, 171)
    oval('#ffd36a', 200, 250, 54, 171)
    for (const y of [61, 420]) rect(gold, 100, y, 200, 18, 8)
  })
  return assets
}

function resources(assets) {
  const uri = name => 'asset://work/' + name
  return { schema: 'StageBundle/v1', assets, resources: {
    schema: 'ShowResources/v1',
    stages: { 'window-theatre': { type: 'layered-stage', layers: [
      { role: 'bg', uri: uri('room'), z: -3, scale: 1.08, parallax: .6 },
      { role: 'gobo', uri: uri('sun'), blend: 'screen', opacity: .55 },
      { role: 'mid', uri: uri('desk'), z: .48, scale: 1.05 },
      { role: 'fg', uri: uri('curtain'), z: 1.4, scale: 1.04, parallax: 1.18 }
    ] } },
    actors: { 'paper-host': { uri: uri('fox'), height: 2.6, speakerId: 'mei', faceBox: [.22, .25, .78, .53],
      paperThickness: .024, paperBorder: .018, states: [{ span: [30, 75], tilt: -.045, bounce: .009,
        sprite: { uri: uri('poses'), cols: 2, rows: 1, frames: 2, fps: 2 } }] } },
    props: { 'red-lantern': { uri: uri('lamp'), height: .83 } },
    speakers: { mei: { name: '小栗', background: '#175d5e', accent: '#f6c777', portrait: uri('icon') } },
    texts: { opening: '一盏灯，\n怎么亮？', lineOne: '猜猜看，一张纸能点亮夜吗？', lineThree: '看，光就这样透过了纸。' },
    pages: { 'lantern-cutaway': { type: 'card-page', background: '#faefd9', badge: '纸艺小剧场',
      title: '一盏灯的三层秘密', subtitle: '从灯芯到灯面，跟着光走一遍',
      cards: [{ title: '灯芯', body: '一点暖光\n照亮灯笼里面', accent: '#b64230' },
        { title: '骨架', body: '细细的竹篾\n撑起圆圆的灯', accent: '#247370' },
        { title: '灯面', body: '薄纸透出\n柔和的橙色光', enterFrame: 14, accent: '#95502b' }] } }
  } }
}

test('layered paper stage, sprite seek, genuine opening visibility and safe card page', async () => {
  const { code } = await bundle()
  const plan = fixture()
  await withBrowser(async open => {
    const assets = await open(code, plan, {}, ({ evaluate }) => evaluate('(' + drawAssets + ')()'))
    const pack = resources(assets)
    plan.stage.nodes[0].pivots.eyes = [.88, 1.42, 0]
    plan.stage.nodes[0].pivots.handR = [1.25, 1.01, .14]
    plan.camera[0].eye = [.08, 1.42, 6.4]
    plan.camera[1].eye = [.54, 1.36, 6]
    await open(code, plan, { bundle: pack }, async ({ capture, evaluate, initial }) => {
      assert.equal(initial.identity.renderers, 1)
      const first = await capture(0)
      const wink = await capture(45)
      const again = await capture(0)
      assert.ok(first.state.projection.visible && wink.state.projection.visible)
      assert.notDeepEqual(first.state.projection.face, wink.state.projection.face)
      const start = decodePNG(first.png)
      assert.ok(start.rgba.equals(decodePNG(again.png).rgba))
      console.log('0 → 45 → 0 RGBA identical:', start.rgba.length, 'bytes')
      const next = decodePNG(wink.png)
      // Mouth opens on the second cell. The desk stays in front of the coat as the camera moves.
      assert.ok(start.pixel(720, 565)[1] > 220 && next.pixel(720, 565)[1] < 110)
      for (const image of [start, next]) {
        const [r, g, b] = image.pixel(700, 815)
        assert.ok(r > 200 && g < 170 && b < 120)
      }
      assert.notDeepEqual(start.pixel(112, 333), next.pixel(112, 333))
      assert.notDeepEqual(start.pixel(1302, 712), next.pixel(1302, 712))
      assert.equal(await evaluate("document.querySelectorAll('canvas').length"), 1)
      assert.equal(await evaluate("document.querySelector('.plate img').naturalWidth"), 600)
      await evaluate('(async () => { for(let n=0;n<60;n++) await bridge.seek(n) })()')
      const early = await capture(210)
      const page = await capture(240)
      assert.ok(early.state.labels.length < page.state.labels.length)
      assert.equal(page.state.localFrame, 30)
      assert.equal(page.state.overlaySlot.safeSlot, 'right')
      assert.equal(await evaluate("document.querySelector('#portrait img').naturalWidth"), 600)
      for (const box of page.state.layout.obstacles.slice(0, -1)) {
        assert.ok(!intersects(box, slots.right) && !intersects(box, subtitleRect))
      }
      const night = await capture(270)
      assert.deepEqual(night.state.lighting, [0, 0, 1])
      assert.equal(night.state.actions['lamp.glow'], 1)
      assert.ok(start.rgba.equals(decodePNG((await capture(0)).png).rgba))
      assert.ok(decodePNG(page.png).rgba.equals(decodePNG((await capture(240)).png).rgba))
      const folder = process.env.STAGE_FRAMES
      if (folder) {
        mkdirSync(folder, { recursive: true })
        for (const { state, png } of [first, wink, page]) {
          const file = join(folder, state.n + '.png')
          writeFileSync(file, png)
          console.log(file)
        }
      }
    })
    pack.resources.stages['window-theatre'].layers.at(-1).uri = 'asset://work/room'
    await assert.rejects(open(code, plan, { bundle: pack }, ({ capture }) => capture(0)), /opening unreadable at 0/)
  })
})

test('typed cast, measured faces, shared brand and all-actor gates', async () => {
  const { code } = await bundle()
  const plan = fixture()
  await withBrowser(async open => {
    const pack = resources(await open(code, plan, {}, ({ evaluate }) => evaluate('(' + drawAssets + ')()')))
    const spec = pack.resources
    const [host, lamp] = plan.stage.nodes
    host.at[0] = -1.95
    host.pivots.eyes = [1.95, 1.42, 0]
    plan.camera = [{ ...plan.camera[0], eye: [0, 1.42, 6.4] }]
    spec.props[lamp.asset].height = .45
    const fox = spec.actors[host.asset]
    fox.height = 2
    fox.faceMetrics = { foreheadY: .19, chinY: .5, eyeBox: [.27, .3, .73, .39] }
    const guest = { id: 'guest', asset: 'lin', at: [-.28, 0, 0], pivots: {} }
    plan.stage.nodes.push(guest)
    plan.assets.lin = { id: 'lin', kind: 'actor' }
    spec.actors.lin = { ...fox, speakerId: 'lin', flipX: true }
    spec.texts.mei = '纸艺 · 01'
    spec.brand = { textRef: 'mei', dots: ['#bc4e36', '#196359'] }
    const speaker = spec.speakers.mei
    speaker.displayName = '小小'
    speaker.voiceProfile = 'test-profile-a'
    const brand = `(() => {
      const b = document.querySelector('.brand'), style = getComputedStyle(b)
      return [b.textContent, style.backgroundColor, style.boxShadow, b.offsetLeft, b.offsetTop,
        ...[...b.children].map(dot => getComputedStyle(dot).backgroundColor)]
    })()`
    let rgba
    await open(code, plan, { bundle: pack }, async ({ capture, evaluate }) => {
      const first = await capture(0)
      const report = first.state.projectionReport
      assert.equal(report.actors.length, 2)
      assert.equal(report.props[0].id, 'lamp')
      assert.ok(report.actors.every(a => a.faceHeightPct >= 14 && a.calibrated && a.visibilityRatio === 1))
      assert.equal(report.actors[1].speakerId, 'lin')
      const a = await evaluate(brand)
      assert.deepEqual(a.slice(0, 2), ['纸艺 · 01', 'rgb(255, 244, 220)'])
      assert.deepEqual(a.slice(3), [40, 36, 'rgb(188, 78, 54)', 'rgb(25, 99, 89)'])
      assert.notEqual(a[2], 'none')
      assert.equal(await evaluate("document.querySelector('.plate').textContent"), '小小')
      assert.ok(await evaluate("parseFloat(getComputedStyle(document.querySelector('.hook')).fontSize)/innerHeight >= .1"))
      rgba = decodePNG(first.png).rgba
      await capture(45)
      const again = await capture(0)
      assert.deepEqual(again.state.projectionReport, report)
      assert.ok(rgba.equals(decodePNG(again.png).rgba))
      const page = await capture(240)
      assert.deepEqual(await evaluate(brand), a)
      assert.equal(await evaluate("document.querySelector('#portrait span').textContent"), '小小')
      assert.ok(!page.state.labels.some(l => l.text === spec.pages['lantern-cutaway'].badge))
      assert.ok(page.state.projectionReport.dom.some(b => b.id === 'brand'))
    })
    speaker.voiceProfile = 'test-profile-b'
    await open(code, plan, { bundle: pack }, async ({ capture, evaluate }) => {
      const result = await capture(0)
      assert.ok(rgba.equals(decodePNG(result.png).rgba))
      assert.doesNotMatch(JSON.stringify(result.state) + await evaluate('document.body.innerText'), /test-profile/)
    })
    const third = { ...guest, id: 'third', at: [1.46, .28, 0] }
    plan.stage.nodes.push(third)
    await open(code, plan, { bundle: pack }, async ({ capture }) => {
      assert.equal((await capture(90)).state.projectionReport.actors.length, 3)
      await assert.rejects(capture(0), /at 0: third \/ hook .*overlap=/)
    })
    plan.stage.nodes.pop()
    const reject = pattern => assert.rejects(open(code, plan, { bundle: pack }, ({ capture }) => capture(0)), pattern)
    guest.at = [-1.87, 0, 0]
    await reject(/at 0: host \/ guest eye .*overlap=/)
    guest.at = [-.28, 0, 0]
    host.at[1] = .99
    host.pivots.eyes[1] -= .99
    await reject(/at 0: host \/ brand head .*overlap=/)
    host.at[1] = 0
    host.pivots.eyes[1] = 1.42
    lamp.at = [.62, -.08, 0]
    await reject(/at 0: guest \/ lamp eye .*overlap=/)
    spec.texts.constructor = 'blocked'
    await reject(/invalid handle .*texts.constructor/)
  })
})
