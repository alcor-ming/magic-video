import { cream, ink, yellow } from '../pages/art.mjs'

export function portraitSources(plan, spec) {
  const sources = new Set()
  for (const { speakerId } of plan.shellRuns ?? []) {
    const speaker = spec.speakers?.[speakerId]
    const actor = spec.actors?.[speaker?.actorRef]
    if (!actor?.uri || !speaker.displayName || actor.speakerId && actor.speakerId !== speakerId) {
      throw Error('missing shell actor ' + speakerId)
    }
    function visit(value) {
      if (typeof value === 'string' && value.startsWith('asset://')) sources.add(value)
      else if (value && typeof value === 'object') Object.values(value).forEach(visit)
    }
    visit(actor)
  }
  return sources
}

function compiledPoseStart(plan, speakerId, base, pose) {
  const actorNode = plan.stage.nodes.find(node => plan.stage.paper?.actors?.[node.id]?.speakerId === speakerId)
  const compiled = actorNode && plan.stage.paper?.actors?.[actorNode.id]?.poses?.[base + 1]?.span
  if (Array.isArray(compiled) && typeof compiled[0] === 'number') return compiled[0]
  return typeof pose.span?.[0] === 'number' ? pose.span[0] : 0
}

function portraitCell(plan, art, member, n) {
  const pose = member.face.base < 0 ? art : art.states[member.face.base]
  const { frames = 1, fps: rate = 1 } = pose.sprite ?? {}
  const spanStart = compiledPoseStart(plan, member.speakerId, member.face.base, pose)
  return Math.floor((n - spanStart) * rate * plan.fps.q / plan.fps.p) % frames
}

function drawPortrait(ctx, art, speaker, member, images, cell) {
  const { face, roll } = member
  const pose = face.base < 0 ? art : art.states[face.base]
  const image = images.get(pose.uri ?? pose.sprite.uri)
  const { cols = 1, rows = 1 } = pose.sprite ?? {}
  const w = image.width / cols, h = image.height / rows
  const [l, t, r, b] = speaker.portraitCrop ?? pose.headBox
  const { foreheadY, chinY, eyeBox } = pose.faceMetrics ?? {
    foreheadY: pose.faceBox[1], chinY: pose.faceBox[3], eyeBox: pose.faceBox
  }
  const cx = (eyeBox[0] + eyeBox[2]) / 2
  const cy = (foreheadY + chinY) / 2
  if (!(l <= cx && cx <= r && t <= foreheadY && chinY <= b)) throw Error('portraitCrop misses face')
  const scale = 121 / ((chinY - foreheadY) * h)
  ctx.translate(120, 113)
  ctx.rotate(roll)
  ctx.scale(art.flipX ? -scale : scale, scale)
  ctx.translate(-cx * w, -cy * h)
  ctx.beginPath()
  ctx.rect(l * w, t * h, (r - l) * w, (b - t) * h)
  ctx.clip()
  ctx.drawImage(image, cell % cols * w, Math.floor(cell / cols) * h, w, h, 0, 0, w, h)
  const rig = pose.faceRig
  if (!rig) return
  const [x, y, right, bottom] = rig.rect
  const alt = face.expression && rig.expressions[face.expression]
  if (alt) {
    const prevAlpha = ctx.globalAlpha
    ctx.globalAlpha = prevAlpha * (face.mixStep / member.mixFrames)
    ctx.drawImage(images.get(alt.uri), x, y, right - x, bottom - y)
    ctx.globalAlpha = prevAlpha
  }
  const parts = alt || rig
  for (const uri of [
    face.blink && (face.blink === 1 ? parts.blink.halfUri : parts.blink.closedUri),
    face.mouth && (face.mouth === 1 ? parts.mouth.halfUri : parts.mouth.openUri)
  ]) {
    if (uri) ctx.drawImage(images.get(uri), x, y, right - x, bottom - y)
  }
}

export function createShellRenderer(plan, bindings, images, family) {
  const width = Math.max(1, Math.round(240 * plan.width / 1920))
  const height = Math.max(1, Math.round(244 * plan.height / 1080))
  const leftX = Math.round(104 * plan.width / 1920)
  const rightX = Math.round(1576 * plan.width / 1920)
  const topY = Math.round(600 * plan.height / 1080)
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const cache = new Map()
  let disposed = false

  function arch(inset, color) {
    ctx.beginPath()
    ctx.roundRect(inset, inset, 240 - 2 * inset, 244 - 2 * inset, [120 - inset, 120 - inset, 21, 21])
    ctx.fillStyle = color
    ctx.fill()
  }

  async function renderCard(member, n) {
    const { speakerId, side, speaking, progress, roll, face, mixFrames } = member
    const speaker = bindings.speakers[speakerId]
    const art = bindings.actors[speaker.actorRef]
    const cell = portraitCell(plan, art, member, n)
    const key = JSON.stringify([side, speakerId, speaking, progress, roll, face, mixFrames ?? 0, cell])
    let img = cache.get(key)
    if (!img) {
      ctx.reset()
      ctx.scale(width / 240, height / 244)
      ctx.globalAlpha = progress
      const scale = .83 + .17 * progress
      ctx.translate(120 * (1 - scale), 244 * (1 - scale))
      ctx.scale(scale, scale)
      arch(0, ink)
      arch(4, '#b27241')
      arch(8, speaking ? yellow : '#edc991')
      arch(15, cream)
      arch(20, speaker.background ?? '#85c0b7')
      ctx.save()
      ctx.clip()
      drawPortrait(ctx, art, speaker, member, images, cell)
      ctx.restore()
      ctx.fillStyle = speaker.accent ?? '#ab423b'
      ctx.beginPath()
      ctx.roundRect(12, 181, 216, 53, 14)
      ctx.fill()
      ctx.font = '700 35px ' + family
      ctx.fillStyle = cream
      ctx.textAlign = 'center'
      const metrics = ctx.measureText(speaker.displayName)
      if (metrics.width > 202) throw Error('shell name overflow')
      ctx.fillText(speaker.displayName, 120, 207 + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2)
      for (const x of [11, 229]) {
        ctx.fillStyle = cream
        ctx.beginPath()
        ctx.arc(x, 158, 4, 0, Math.PI * 2)
        ctx.fill()
      }
      const blob = await canvas.convertToBlob({ type: 'image/png' })
      const bytes = new Uint8Array(await blob.arrayBuffer())
      if (disposed) return null
      img = new Image()
      img.alt = ''
      img.src = `data:image/png;base64,${bytes.toBase64()}`
      await img.decode()
      if (disposed) return null
      if (cache.size >= 16) cache.delete(cache.keys().next().value)
      cache.set(key, img)
    }
    return { side, speakerId, x: side === 'left' ? leftX : rightX, y: topY, width, height, img }
  }

  return {
    async prepare(state) {
      const members = (state.shell ?? []).filter(member => member.progress > 0)
      if (!members.length || disposed) return []
      const cards = []
      for (const member of members) {
        const card = await renderCard(member, state.n)
        if (card) cards.push(card)
      }
      return cards
    },
    dispose() {
      disposed = true
      cache.clear()
    }
  }
}
