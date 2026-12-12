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

export function evaluateFrame(plan, frame, cards = {}) {
  if (!Number.isSafeInteger(frame) || frame < 0 || frame >= plan.frames) throw RangeError(`invalid frame ${frame}`)
  const entry = plan.edit.find(item => active(item, frame))
  const { primarySurface, portrait } = entry
  const world = pose(plan.stage, frame)
  const view = sample(plan.camera, frame, key => [...key.eye, ...world.anchors[key.aim], key.fovY])
  const camera = { eye: view.slice(0, 3), aim: view.slice(3, 6), fovY: view[6] }
  const lighting = sample(plan.lighting, frame, key => ['day', 'dusk', 'night'].map(name => Number(key.preset === name)))
  const caption = plan.captions.find(item => active(item, frame)) ?? null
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
    const safeSlot = Object.keys(slots).find(slot => blocked.every(rect => !intersects(rect, slots[slot])))
    if (portrait && safeSlot) overlaySlot = { kind: 'Portrait', ...portrait, safeSlot }
  }
  const hideSpeakerPlate = Boolean(overlaySlot?.identifiesSpeaker && overlaySlot.speakerId === activeSpeakerId)
  const labels = primarySurface.kind === 'Stage' ? plan.titles.filter(item => active(item, frame)) : page?.labels ?? []
  return { schema: 'FrameState/v1', n: frame, primarySurface, overlaySlot, localFrame, page, labels, caption,
    captionContext: { activeSpeakerId, speakerSide, hideSpeakerPlate }, camera, lighting, ...world }
}

export function checkOpening(plan, frame, { face, hook, visible, overflow, obstacles }) {
  const { p, q } = plan.fps
  if (BigInt(frame) * BigInt(q) >= 2n * BigInt(p)) return
  const safe = ([left, top, width, height]) => left >= 5 && top >= 5 && left + width <= 95 && top + height <= 95
  if (!visible || !face || !hook || !safe(face) || !safe(hook) || face[2] < 6 || face[3] < 10 ||
      hook[2] < 12 || hook[3] < 7 || overflow || intersects(face, hook) ||
      [...obstacles, subtitleRect].some(rect => intersects(face, rect) || intersects(hook, rect))) {
    throw Error(`opening unreadable at ${frame}`)
  }
}
