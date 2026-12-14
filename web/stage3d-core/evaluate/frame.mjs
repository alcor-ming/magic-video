const active = (item, frame) => item.span[0] <= frame && frame < item.span[1]
const mix = (start, end, amount) => start + amount * (end - start)
const blend = (left, right, amount) => left.map((value, index) => mix(value, right[index], amount))
const add = (left, right) => left.map((value, index) => value + right[index])
const smooth = amount => amount * amount * (3 - 2 * amount)

function sample(keys, frame, project) {
  const index = keys.findIndex(key => key.frame > frame)
  if (index <= 0) return project(index === 0 ? keys[0] : keys.at(-1))
  const left = keys[index - 1]
  const right = keys[index]
  return blend(project(left), project(right), smooth((frame - left.frame) / (right.frame - left.frame)))
}

function pose(stage, frame) {
  const anchors = Object.create(null)
  const positions = Object.create(null)
  const actions = Object.create(null)
  for (const [channel, action] of Object.entries(stage.actions)) {
    if (action.keys) {
      actions[channel] = sample(action.keys, frame, key => [key.value])[0]
    } else {
      const [start, end] = action.span
      const amount = frame < start ? 0 : frame >= end ? Number(action.after === 'hold') :
        smooth((frame - start) / (end - start))
      actions[channel] = action.delta.map(value => value * amount)
    }
  }
  for (const node of stage.nodes) {
    const position = node.parent ? add(anchors[node.parent], node.at) : [...node.at]
    positions[node.id] = position
    for (const [name, offset] of Object.entries(node.pivots)) {
      const channel = `${node.id}.${name}`
      anchors[channel] = add(position, actions[channel] ? add(offset, actions[channel]) : offset)
    }
  }
  return { positions, anchors, actions }
}

export function intersects([left, top, width, height], [otherLeft, otherTop, otherWidth, otherHeight]) {
  return left < otherLeft + otherWidth && left + width > otherLeft &&
    top < otherTop + otherHeight && top + height > otherTop
}

export const slots = { right: [78, 6, 16, 19], left: [6, 6, 16, 19] }
export const subtitleRect = [6, 81, 88, 14]

function plateAt(plan, frame) {
  const event = plan.speakerPlates?.find(item => item.on <= frame && frame < item.off)
  if (!event) return null
  let start = event.on
  for (const [from, to] of event.gaps) {
    if (frame < from) break
    if (frame < to) return null
    start = to
  }
  const progress = Math.min(1, (frame - start) * 5 * plan.fps.q / plan.fps.p)
  return { speakerId: event.speakerId, progress, opacity: progress }
}

export function evaluateFrame(plan, frame, cards = {}, brandRect) {
  if (!Number.isSafeInteger(frame) || frame < 0 || frame >= plan.frames) throw RangeError(`invalid frame ${frame}`)
  const entry = plan.edit.find(item => active(item, frame))
  const { primarySurface, portrait } = entry
  const world = pose(plan.stage, frame)
  const view = sample(plan.camera, frame, key => [...key.eye, ...world.anchors[key.aim], key.fovY])
  const camera = { eye: view.slice(0, 3), aim: view.slice(3, 6), fovY: view[6] }
  const lighting = sample(plan.lighting, frame, key => ['day', 'dusk', 'night'].map(name => Number(key.preset === name)))
  const line = plan.captions.find(item => active(item, frame)) ?? null
  const caption = line?.runs ? { ...line, runs: line.runs.map(run =>
    ({ ...run, highlighted: frame >= run.highlightFrame })) } : line
  const plate = plateAt(plan, frame)
  const activeSpeakerId = caption?.speakerId ?? null
  const speakerSide = activeSpeakerId ? plan.speakers[activeSpeakerId] : null
  let localFrame = null
  let page = null
  let overlaySlot = null
  if (primarySurface.kind === 'Page') {
    localFrame = primarySurface.sourceIn + (frame - primarySurface.inFrame)
    const card = cards[primarySurface.cardId]
    if (card) page = card.evaluate(localFrame, card.inputs)
    const blocked = [subtitleRect, ...(page?.protectedRects ?? [])]
    if (brandRect) blocked.push(brandRect)
    const safeSlot = Object.keys(slots).find(slot => blocked.every(rect => !intersects(rect, slots[slot])))
    if (portrait && safeSlot) overlaySlot = { kind: 'Portrait', ...portrait, safeSlot }
  }
  const hideSpeakerPlate = Boolean(overlaySlot?.identifiesSpeaker && overlaySlot.speakerId === (plate?.speakerId ?? activeSpeakerId))
  const labels = primarySurface.kind === 'Stage' ? plan.titles.filter(item => active(item, frame)) : page?.labels ?? []
  return { schema: 'FrameState/v1', n: frame, primarySurface, overlaySlot, localFrame, page, labels, caption,
    speakerPlate: hideSpeakerPlate ? null : plate,
    captionContext: { activeSpeakerId, speakerSide, hideSpeakerPlate }, camera, lighting, ...world }
}

function early({ fps: { p, q } }, frame) {
  return BigInt(frame) * BigInt(q) < 2n * BigInt(p)
}

export function overlap(a, b) {
  if (!a || !b || !intersects(a, b)) return null
  const x = Math.max(a[0], b[0]), y = Math.max(a[1], b[1])
  return [x, y, Math.min(a[0] + a[2], b[0] + b[2]) - x, Math.min(a[1] + a[3], b[1] + b[3]) - y]
}

export function checkOpening(plan, frame, data) {
  if (early(plan, frame)) checkComposition(plan, frame, data)
}

export function checkComposition(plan, frame, data, allowed = [], opening = true) {
  const { actors = [], props = [], hook, overflow, obstacles = [] } = data
  const lead = actors.find(a => a.isLead)
  const first = early(plan, frame)
  const checkLead = first && (opening || data.actors !== undefined)
  const dom = [...(data.blockers ?? obstacles.map(rect => ({ id: 'label', rect }))),
    { id: 'subtitle', rect: subtitleRect }]
  if (hook) dom.push({ id: 'hook', rect: hook })
  const report = { schema: 'ProjectionReport/v1', frame, actors, props, dom, exemptions: [] }

  function conflict(actor, occluder, region, area, reason) {
    const target = actor.id
    const rule = allowed.find(r => r.target === target && r.occluder === occluder && active(r, frame) && r.reason?.trim())
    if (rule && region !== 'eye' && !(first && actor.isLead)) {
      report.exemptions.push({ target, occluder, region, area, reason: rule.reason })
      return
    }
    const prefix = first ? 'opening unreadable' : 'composition unreadable'
    throw Error(`${prefix} at ${frame}: ${target} / ${occluder} ${region} ${reason} overlap=${JSON.stringify(area)}`)
  }

  for (const actor of actors) {
    for (const { id, rect } of dom) {
      for (const [region, box] of [['eye', actor.eyeRect], ['face', actor.faceRect], ['head', actor.headRect]]) {
        const area = overlap(box, rect)
        if (area) {
          conflict(actor, id, region, area, 'DOM occlusion')
          break
        }
      }
    }
    // Rendered projections carry alpha-tested hits. Rectangle-only providers use conservative coverage.
    if (!actor.occlusions) {
      for (const obj of [...props, ...actors]) {
        if (actor === obj || obj.order < actor.order) continue
        const eye = overlap(actor.eyeRect, obj.bodyRect)
        const area = eye ?? overlap(actor.faceRect, obj.bodyRect)
        if (area) conflict(actor, obj.id, eye ? 'eye' : 'face', area, 'stage occlusion')
      }
    }
    for (const hit of actor.occlusions ?? []) {
      conflict(actor, hit.id, hit.region, hit.area, 'stage occlusion')
    }
    if (!actor.visible && !actor.occlusions?.length) {
      conflict(actor, 'viewport', 'face', actor.faceRect, 'clipped or transparent')
    }
  }
  for (let i = 0; i < actors.length; i++) {
    for (const other of actors.slice(i + 1)) {
      const a = actors[i]
      const area = overlap(a.bodyRect, other.bodyRect)
      if (!area || area[2] < .1 * Math.min(a.bodyRect[2], other.bodyRect[2]) ||
          area[3] < .2 * Math.min(a.bodyRect[3], other.bodyRect[3])) continue
      const [back, front] = a.order > other.order ? [other, a] : [a, other]
      conflict(back, front.id, 'body', area, 'significant horizontal overlap')
    }
  }
  if (checkLead) {
    const face = lead?.faceRect ?? data.face
    const safe = ([x, y, w, h]) => x >= 5 && y >= 5 && x + w <= 95 && y + h <= 95
    const min = lead?.calibrated ? 14 : 10
    const subject = lead ?? { id: 'lead', isLead: true }
    if ((data.actors && !lead) || !(lead?.visible ?? data.visible) || !face || !safe(face) ||
        (lead?.calibrated && lead.headRect && !safe(lead.headRect)) ||
        face[2] < 6 || (lead?.faceHeightPct ?? face[3]) < min) {
      conflict(subject, 'viewport', 'face', face, `unsafe or F < ${min}%`)
    }
    if (!hook || !safe(hook) || hook[2] < 12 || hook[3] < 7 || overflow) {
      conflict(subject, 'hook', 'title', hook, 'missing, unsafe or overflow')
    }
    for (const { id, rect } of dom) {
      if (intersects(face, rect)) conflict(subject, id, 'face', overlap(face, rect), 'occluded')
      if (id !== 'hook' && intersects(hook, rect)) {
        conflict({ id: 'hook', isLead: true }, id, 'title', overlap(hook, rect), 'occluded')
      }
    }
  }
  return report
}
