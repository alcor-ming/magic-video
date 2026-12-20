const active = (item, frame) => item.span[0] <= frame && frame < item.span[1]
const mix = (start, end, amount) => start + amount * (end - start)
const blend = (left, right, amount) => left.map((value, index) => mix(value, right[index], amount))
const add = (left, right) => left.map((value, index) => value + right[index])
const smooth = amount => amount * amount * (3 - 2 * amount)

export const actionEvents = action => action?.events ?? (action?.span ? [action] : [])

function scalarEvents(action, frame) {
  let value = 0
  for (const event of actionEvents(action)) {
    const [start, end] = event.span
    if (frame < start) break
    const peak = event.intensity ?? 1
    const enter = event.enterFrames ?? 0
    const exit = event.exitFrames ?? 0
    if (frame >= end) {
      value = event.after === 'hold' ? peak : 0
      continue
    }
    const inFactor = enter > 0 ? smooth(Math.min(1, (frame - start + 1) / enter)) : 1
    const outFactor = event.after === 'reset' && exit > 0 ? smooth(Math.min(1, (end - frame) / exit)) : 1
    value = peak * Math.min(inFactor, outFactor)
    break
  }
  return value
}

export function ease(u, kind) {
  if (kind === 'quintic') return u**3*(10+u*(-15+6*u))
  if (kind === 'hermite') return u*(1+u*(1-u))
  return smooth(u)
}

export function sample(keys, frame, project) {
  const index = keys.findIndex(key => key.frame > frame)
  if (index <= 0) return project(index === 0 ? keys[0] : keys.at(-1))
  const left = keys[index - 1]
  const right = keys[index]
  return blend(project(left), project(right), ease((frame - left.frame) / (right.frame - left.frame),left.ease))
}

const S = u => smooth(Math.min(1,Math.max(0,u)))
const radians = Math.PI/180

export function deformPoint([x,y,z], motion, pose, hand) {
  if (pose) {
    const w = S((y/pose.height-.04)/.6)
    const { roll, sx, sy, talkYRatio } = motion
    const c = Math.cos(roll), s = Math.sin(roll)
    const dx = c*sx*x - s*sy*y, dy = s*sx*x + c*sy*y + talkYRatio*pose.height
    const joint = pose.joint
    let weight = 0
    if (joint && hand) {
      const [l,t,r,b] = joint.bounds, [u,v] = joint.pivot
      const px = joint.scale
      weight = S(Math.min((x-l)/Math.max(px,u-l),(r-x)/Math.max(px,r-u),
        (y-b)/Math.max(px,v-b),(t-y)/Math.max(px,t-v))) * S(y/(.04*pose.height))
    }
    x = mix(x,dx,w)
    y = mix(y,dy,w)
    if (weight) {
      x += hand[0]*weight
      y += hand[1]*weight
      z += hand[2]*weight
    }
  }
  return [x,y,z]
}

// Column-major rigid transforms. A pivot inherits the complete orientation of its owner.
function transform(m, p, w=1) {
  return [0,1,2].map(i=>m[i]*p[0]+m[4+i]*p[1]+m[8+i]*p[2]+m[12+i]*w)
}

function matrix(at, yaw=0, pitch=0, parent) {
  const c=Math.cos(yaw), s=Math.sin(yaw), a=Math.cos(pitch), b=Math.sin(pitch)
  const columns = [[c,0,-s],[s*b,a,c*b],[s*a,-b,c*a],at]
  return columns.flatMap((v,i)=>{
    const w = Number(i===3)
    return [...(parent ? transform(parent,v,w) : v),w]
  })
}

export function stageTime({hold,prefix}, n) {
  if (!hold) return n
  let lo=0, hi=hold.length
  while (lo<hi) {
    const mid = Math.floor((lo+hi)/2)
    if (hold[mid][0]<=n) lo=mid+1
    else hi=mid
  }
  return lo ? n-prefix[lo]+Math.max(0,hold[lo-1][1]-n) : n
}

// At a pause boundary, sample the resumed stage (or the last available frame).
export function globalFrame({hold}, stageFrame, limit) {
  let n = stageFrame
  for (const [left,right] of hold ?? []) {
    if (n < left) break
    n += right-left
  }
  return Math.min(n,limit-1)
}

function transitionAt(plan, n) {
  const i = plan.edit.findIndex(e=>e.via && e.via.kind!=='cut' && active(e.via,n))
  if (i<0) return null
  const {via,span:[swap],primarySurface:next} = plan.edit[i]
  const prev = plan.edit[i-1].primarySurface
  const [a,b] = via.span
  const path = via.motion ?? via.path
  const entering = next.kind==='Page'
  const start = via.kind==='portal' && !entering ? swap : a+(path?.holdFrames ?? 0)
  const end = via.kind==='portal' && entering ? swap : b
  const u = Math.max(0,Math.min(1,(n-start)/(end-start-1)))
  const t = {kind:via.kind,u,swap,path}
  if (via.kind==='portal') {
    const source = entering ? next : prev
    const localFrame = entering ? source.sourceIn-Math.max(0,Math.min(swap-1-n,path.prerollFrames ?? 0)) :
      source.sourceIn+swap-source.inFrame-1+Math.max(0,Math.min(n-swap,via.path.postrollFrames ?? 0))
    Object.assign(t,{carrier:via.carrier,entering,source,localFrame,
      progress:ease(entering ? u : 1-u,path.ease ?? 'quintic')})
  } else if (via.kind==='disc') {
    t.faces = [prev,next].map((source,j)=>({source,frame:swap-1+j,
      localFrame:source.kind==='Page' ? source.sourceIn+swap-1+j-source.inFrame : null}))
  } else t.progress = ease(u,path.ease ?? 'quintic')
  return t
}

function hinge(spec, root, motion, id, n) {
  const path = motion?.path
  const t = S((motion?.progress ?? 0)*1.5)
  const yaw = spec.restYawDeg+(path?.baseDeltaDeg ?? (path?.mode==='pivot' ?
    (path.yawDeg ?? 0)-spec.restYawDeg : 0))*t
  const open = mix(spec.openDeg,path?.openDeg ?? spec.openDeg,t)
  const base = matrix([0,0,0],yaw*radians,0,root)
  // Three reverses front-face winding for negative determinants. Restore page handedness once here.
  if (spec.flipX) for (let i=0;i<3;i++) base[i]*=-1
  const lid = matrix(spec.hinge,0,(90-open)*radians,base)
  return {base,lid,yaw,open,surfaces:boardSurfaces(spec,lid,motion,id,n)}
}

function flatBoard(spec, root, motion, id, n) {
  const delta = motion?.path.mode==='pivot' ? motion.path.baseDeltaDeg ?? 0 : 0
  const yaw = (spec.restYawDeg ?? 0)+delta*S((motion?.progress ?? 0)*1.5)
  const at = root.slice(12,15)
  if (spec.receiverY !== undefined) at[1] = spec.receiverY
  const heading = Math.atan2(root[8],root[10])
  const base = matrix(at,heading+yaw*radians)
  if (spec.flipX) for (let i=0;i<3;i++) base[i]*=-1
  return {base,yaw,surfaces:boardSurfaces(spec,base,motion,id,n)}
}

function boardSurfaces(spec, plane, motion, id, n) {
  const surfaces = {}
  for (const [name, surface] of Object.entries(spec.surfaces)) {
    const {center,right,up,size,feeds,defaultContent} = surface
    const R=transform(plane,right,0), U=transform(plane,up,0)
    if (spec.flipX) for (let i=0;i<3;i++) R[i]*=-1
    const N=R.map((_,i)=>R[(i+1)%3]*U[(i+2)%3]-R[(i+2)%3]*U[(i+1)%3])
    const C=transform(plane,center)
    const corners=[[-1,1],[1,1],[1,-1],[-1,-1]].map(([x,y])=>
      C.map((v,i)=>v+(x*size[0]*R[i]+y*size[1]*U[i])/2))
    const entry = {C,R,U,N,corners,size}
    if (feeds?.length || defaultContent) {
      const carrier = `${id}.${name}`
      const portalActive = motion?.kind === 'portal' && motion.carrier === carrier
      if (portalActive) {
        entry.content = { mode: 'portal', feedId: null, kind: 'portal', localFrame: motion.localFrame, progress: motion.progress }
      } else {
        const idx = feeds ? feeds.findIndex(item => active(item, n)) : -1
        if (idx >= 0) {
          const feed = feeds[idx]
          const localFrame = n - feed.span[0]
          const fadeFrames = feed.transitionFrames ?? 0
          const fade = fadeFrames > 0 ? S((localFrame + 1) / fadeFrames) : 1
          const prev = idx > 0 && feeds[idx - 1].span[1] === feed.span[0] ? feeds[idx - 1] : null
          entry.content = {
            mode: 'feed', feedId: feed.id, kind: feed.kind, localFrame, span: feed.span, fade,
            ...(prev && fade < 1 && { prevFeedId: prev.id, prevLocalFrame: prev.span[1] - prev.span[0] - 1 }),
            ...(!prev && defaultContent && fade < 1 && { prevDefault: true })
          }
        } else if (defaultContent) {
          entry.content = { mode: 'default', feedId: null, kind: defaultContent.kind, localFrame: n, fade: 1 }
        } else {
          entry.content = { mode: 'idle', feedId: null, kind: null, localFrame: null, fade: 0 }
        }
      }
    }
    surfaces[name] = entry
  }
  return surfaces
}

export function faceAt(actor,n,mouth,index) {
  const pose = actor.poses[index]
  const beat = actor.beats.find(row => active(row,n))
  const blink = pose.blink && (!beat || pose.expressionBlinks.includes(beat.expression)) ?
    actor.blinks.find(row => active(row,n))?.level ?? 0 : 0
  return { base:index-1, expression:beat?.expression ?? null, blink,
    mouth,
    mixStep:beat ? Math.min(beat.mixFrames,n-beat.span[0]+1,beat.span[1]-n) : 0 }
}

function paperState(stage, n, frame, seconds, actions) {
  const t = frame*seconds
  const { actors, voiced, shots, lightKeys } = stage.paper
  const speech = voiced.find(row => active(row,n))
  const key = lightKeys.findLast(k => k.frame <= n)
  const weights = {}
  if (key) {
    const u = S((n-key.frame)/key.duration)
    for (const id of Object.keys(actors)) {
      const weight = mix(key.from[id] ?? 0,key.to[id] ?? 0,u)
      if (weight) weights[id] = weight
    }
  }
  const result = { speakerId:speech ? actors[speech.node].speakerId : null, weights,
    active:Math.min(1,Object.values(weights).reduce((a,b)=>a+b,0)), actors:{}, props:{},
    shot:shots.findLast(shot => shot.frame <= frame) ?? null }
  for (const { id } of stage.nodes) {
    const flipY = (actions[id+'.flipY']?.[1] ?? 0)*radians
    const popUpAction = actionEvents(stage.actions[id+'.popUp'])[0]
    const popUp = ((actions[id+'.popUp']?.[0] ?? 0) - (popUpAction?.delta[0] ?? 0))*radians
    const actor = actors[id]
    if (!actor) {
      const hasShow = Object.hasOwn(actions, id+'.show')
      const visibility = hasShow ? actions[id+'.show'] : 1
      const hasHighlight = Object.hasOwn(actions, id+'.highlight')
      result.props[id] = {
        flipY, popUp,
        ...(hasShow && { visible: visibility > 0, visibility }),
        ...(hasHighlight && { highlight: actions[id+'.highlight'] })
      }
      continue
    }
    const { phase:[a,b,c,d], fb,ft, poses } = actor
    const index = Math.max(0,poses.findIndex(pose => pose.span && active(pose,n)))
    const face = faceAt(actor,n,speech?.node === id ? speech.mouth : 0,index)
    let T = 0
    if (speech?.node === id) {
      let l = voiced.indexOf(speech), r = l
      while (voiced[l-1]?.node === id && voiced[l-1].span[1] === voiced[l].span[0]) l--
      while (voiced[r+1]?.node === id && voiced[r+1].span[0] === voiced[r].span[1]) r++
      T = S((n-voiced[l].span[0])*seconds/.12)*S((voiced[r].span[1]-n)*seconds/.22)
    }
    const sin = (f,phase) => Math.sin(2*Math.PI*f*t+phase)
    const breath = sin(fb,a)
    result.actors[id] = { T,sx:1-.0025*breath,sy:1+.005*breath,
      roll:radians*(.30*sin(.15,b)+.13*sin(.33,c)),talkYRatio:.0025*T*sin(ft,d),face,flipY,popUp }
  }
  return result
}

function pose(stage, n, frame, fps, transition) {
  const matrices = Object.create(null), boards = Object.create(null)
  const anchors = Object.create(null)
  const positions = Object.create(null)
  const actions = Object.create(null)
  for (const [channel, action] of Object.entries(stage.actions)) {
    if (action.keys) {
      actions[channel] = sample(action.keys, frame, key => [key.value])[0]
    } else if (channel.endsWith('.show') || channel.endsWith('.highlight')) {
      actions[channel] = scalarEvents(action, frame)
    } else {
      const total = [0, 0, 0]
      for (const event of actionEvents(action)) {
        const [start, end] = event.span
        const amount = frame < start ? 0 : frame >= end ? Number(event.after === 'hold') :
          ease((frame - start) / (end - start), event.ease)
        if (amount) for (let i = 0; i < 3; i++) total[i] += event.delta[i] * amount
      }
      actions[channel] = total
    }
  }
  const seconds = fps.q/fps.p
  const paper = stage.type === 'paper-stage' ? paperState(stage,n,frame,seconds,actions) : null
  for (const node of stage.nodes) {
    const parent = node.parent && matrices[node.parent.split('.')[0]]
    const motion = paper?.actors[node.id] ?? paper?.props[node.id]
    const config = paper && stage.paper.actors[node.id]
    const pose = config?.poses[motion.face.base+1]
    const move = actions[node.id+'.move']
    const at = move ? add(node.at,move) : node.at
    const pivot = parent && [...parent.slice(0,12),...anchors[node.parent],1]
    const nodeFlipY = motion ? motion.flipY : (actions[node.id+'.flipY']?.[1] ?? 0)*radians
    const popUpEvent = !motion && actionEvents(stage.actions[node.id+'.popUp'])[0]
    const nodePopUp = motion ? motion.popUp : ((actions[node.id+'.popUp']?.[0] ?? 0) - (popUpEvent?.delta[0] ?? 0))*radians
    const yaw = (stage.rotations?.[node.id] ?? 0)*radians + nodeFlipY
    const local = matrix(at,yaw,nodePopUp,pivot)
    const spec = stage.boards?.[node.id]
    if (spec) {
      const drives = transition?.carrier?.split('.')[0]===node.id
      const board = spec.type==='flat-screen' ? flatBoard : hinge
      boards[node.id] = board(spec,local,drives ? transition : null,node.id,n)
    }
    matrices[node.id] = boards[node.id]?.base ?? local
    positions[node.id] = (spec?.type==='flat-screen' ? matrices[node.id] : local).slice(12,15)
    for (const [name, offset] of Object.entries(node.pivots)) {
      const channel = `${node.id}.${name}`
      const delta = actions[channel]
      let point = offset
      if (paper && ['flipY','popUp','move','glow','show','highlight'].includes(name)) continue
      if (pose && (name === 'eyes' || name === pose.joint?.channel)) {
        const hand = pose.joint && actions[node.id+'.'+pose.joint.channel]
        point = deformPoint(offset,motion,pose,hand)
      } else if (delta) point = add(offset,delta)
      anchors[channel] = transform(matrices[node.id],point)
    }
  }
  return { positions, anchors, actions, matrices, ...(stage.boards && {boards}), ...(paper && { paper }) }
}

export function intersects([left, top, width, height], [otherLeft, otherTop, otherWidth, otherHeight]) {
  return left < otherLeft + otherWidth && left + width > otherLeft &&
    top < otherTop + otherHeight && top + height > otherTop
}

export const slots = { right: [78, 6, 16, 19], left: [6, 6, 16, 19] }
export const subtitleRect = [6, 81, 88, 14]

export const shellRects = { left:[104/19.2,600/10.8,240/19.2,244/10.8],
  right:[1576/19.2,600/10.8,240/19.2,244/10.8] }

export function safeZoneFor(state, brandRect = null) {
  const shells = state.shell ?? []
  const leftShell = shells.find(member => member.side === 'left')
  const rightShell = shells.find(member => member.side === 'right')
  const portrait = state.overlaySlot
  const brandBottom = brandRect ? brandRect[1] + brandRect[3] : 0
  const brandRight = brandRect ? brandRect[0] + brandRect[2] : 0
  const shellLeft = leftShell ? leftShell.rect[0] + leftShell.rect[2] : 0
  const shellRight = rightShell ? 100 - rightShell.rect[0] : 0
  const top = Math.max(5, brandBottom)
  const bottom = 100 - subtitleRect[1]
  const left = shellLeft || (portrait?.safeSlot === 'left' ? slots.left[0] + slots.left[2] : 5)
  const right = shellRight || (portrait?.safeSlot === 'right' ? 100 - slots.right[0] : 5)
  const width = Math.max(0, 100 - left - right)
  const height = Math.max(0, 100 - top - bottom)
  return {
    top, right, bottom, left, width, height,
    rect: [left, top, width, height],
    subtitleTop: subtitleRect[1],
    subtitleHeight: subtitleRect[3],
    subtitleInset: bottom,
    brandBottom,
    brandRight,
    shellLeft,
    shellRight,
    shellTop: shells.length ? shells[0].rect[1] : 100,
    shellBottom: shells.length ? 100 - (shells[0].rect[1] + shells[0].rect[3]) : 0
  }
}

function shellAt(plan,frame,world,speaker) {
  return (plan.shellRuns ?? []).filter(run => active(run,frame)).map(run => {
    const {side,speakerId,enter,exit} = run
    const portal = n=>plan.edit.some(e=>e.span[0]===n && e.via?.kind==='portal')
    const delay = Number(portal(enter[0])), early = Number(portal(exit[1]))
    const arrival = enter[0]===0 ? 1 : (frame-enter[0]+1-delay)/Math.max(1,enter[1]-enter[0]-delay)
    const phase = Math.min(arrival,
      (exit[1]-frame-early)/Math.max(1,exit[1]-exit[0]-early))
    const id = plan.stage.nodes.find(node => plan.stage.paper?.actors[node.id]?.speakerId === speakerId)?.id
    const speaking = (world.paper?.speakerId ?? speaker) === speakerId
    const actor = plan.shellCast?.actors[speakerId]
    const voice = plan.shellCast?.voiced.find(row=>row.node===speakerId && active(row,frame))
    const face = world.paper?.actors[id]?.face ?? (actor ? faceAt(actor,frame,voice?.mouth ?? 0,0) :
      {base:-1,expression:null,mixStep:0,mouth:0,blink:0})
    const mixFrames = plan.stage.paper?.actors[id]?.beats.find(beat=>active(beat,frame))?.mixFrames
    return { side,speakerId,face,mixFrames,rect:shellRects[side],progress:S(phase),speaking,
      roll:speaking ? 0 : (side === 'left' ? 1 : -1)*radians }
  })
}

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
  return { speakerId: event.speakerId, side: event.side ?? plan.speakers[event.speakerId], progress, opacity: progress }
}

function overlaysAt(plan, frame, primarySurface, transition) {
  const list = plan.stage.overlays
  if (!list?.length) return null
  if (primarySurface.kind !== 'Stage' || transition?.faces || transition?.kind === 'portal') return []
  const items = []
  for (const item of list) {
    if (!active(item, frame)) continue
    const [start, end] = item.span
    const duration = end - start
    const localFrame = frame - start
    const enterFrames = item.enterFrames ?? (item.kind === 'data-contrast' ? 10 : 8)
    const exitFrames = item.exitFrames ?? 6
    let stepIndex = null
    if (item.kind === 'step-progress') {
      if (item.steps.some(step => step.frame !== undefined)) {
        stepIndex = Math.max(0, item.steps.findLastIndex(step => step.frame <= frame))
      } else {
        stepIndex = item.activeIndex ?? 0
      }
    }
    items.push({
      id: item.id, kind: item.kind, span: item.span, localFrame, duration, enterFrames, exitFrames,
      ...(stepIndex !== null && { stepIndex })
    })
  }
  return items
}

export function layoutOverridesFor(plan, primarySurface) {
  const pages = plan.layoutOverrides?.pages
  if (!pages || primarySurface?.kind !== 'Page') return null
  return pages[primarySurface.instanceId] ?? pages[primarySurface.cardId] ?? null
}

export function evaluateFrame(plan, frame, cards = {}, brandRect) {
  if (!Number.isSafeInteger(frame) || frame < 0 || frame >= plan.frames) throw RangeError(`invalid frame ${frame}`)
  const entry = plan.edit.find(item => active(item, frame))
  const { primarySurface, portrait } = entry
  const stageFrame = stageTime(plan.stage,frame)
  const transition = transitionAt(plan,frame)
  const world = pose(plan.stage,frame,stageFrame,plan.fps,transition)
  const view = sample(plan.camera, stageFrame, key => [...key.eye, ...world.anchors[key.aim], key.fovY, ...(key.up ?? [0,1,0])])
  const camera = { eye: view.slice(0, 3), aim: view.slice(3, 6), fovY: view[6], ...(plan.camera.some(k=>k.up) && {up:view.slice(7)}) }
  const lighting = sample(plan.lighting, stageFrame, key => ['day', 'dusk', 'night'].map(name => Number(key.preset === name)))
  const line = plan.captions.find(item => active(item, frame)) ?? null
  const caption = line?.runs ? { ...line, runs: line.runs.map(run =>
    ({ ...run, highlighted: frame >= run.highlightFrame })) } : line
  const plate = plateAt(plan, frame)
  const activeSpeakerId = caption?.speakerId ?? null
  const speakerSide = caption?.side ?? plate?.side ?? (activeSpeakerId ? plan.speakers[activeSpeakerId] : null)
  const shell = entry.shell ? shellAt(plan,frame,world,activeSpeakerId) : []
  let localFrame = null
  let page = null
  let overlaySlot = null
  if (primarySurface.kind === 'Page') {
    localFrame = primarySurface.sourceIn + (frame - primarySurface.inFrame)
    if (transition?.faces) localFrame = transition.faces[Number(frame>=transition.swap)].localFrame
    const card = cards.instances?.[primarySurface.instanceId] ?? cards[primarySurface.cardId]
    if (card) page = card.evaluate(localFrame, card.inputs)
    const blocked = [subtitleRect, ...(page?.protectedRects ?? [])]
    if (brandRect) blocked.push(brandRect)
    if (shell.length || page?.texts) {
      const reserved = card?.textureFrame ? card.inputs.reserved : [...(card?.inputs?.reserved ?? []),
        subtitleRect,...shell.map(item=>item.rect),...(brandRect ? [brandRect] : [])]
      const required = page?.texts?.filter(t => t.readIntent === 'required').map(t => t.bounds) ?? []
      for (const rect of [...(page?.protectedRects ?? []),...required]) {
        if (reserved.some(other => intersects(rect,other))) throw Error(`page reserved collision at ${frame}: ${rect}`)
      }
    }
    const safeSlot = Object.keys(slots).find(slot => blocked.every(rect => !intersects(rect, slots[slot])))
    if (portrait && safeSlot) overlaySlot = { kind: 'Portrait', ...portrait, safeSlot }
  }
  const identity = activeSpeakerId ?? plate?.speakerId
  const hideSpeakerPlate = shell.some(item => item.speakerId === identity && item.progress > 0) ||
    Boolean(overlaySlot?.identifiesSpeaker && overlaySlot.speakerId === identity)
  const fallback = shell.length && activeSpeakerId ? {speakerId:activeSpeakerId,side:speakerSide,progress:1,opacity:1} : null
  const labels = primarySurface.kind === 'Stage' ? plan.titles.filter(item => active(item, frame)) :
    [...(page?.labels ?? []),...(early(plan, frame) ? plan.titles.filter(item=>item.role==='hook' && active(item,frame)) : [])]
  const overlays = overlaysAt(plan, frame, primarySurface, transition)
  return { schema: 'FrameState/v1', n: frame, stageFrame, ...(transition && {transition}), primarySurface, overlaySlot, localFrame, page, labels, caption,
    ...(overlays !== null && {overlays}),
    ...(shell.length && {shell}), ...(plan.beats && {beats:plan.beats.filter(b => active(b,frame))}),
    ...(plan.layoutOverrides && {layoutOverrides:plan.layoutOverrides}),
    speakerPlate: hideSpeakerPlate ? null : plate ?? fallback,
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

function validViewportRect(rect) {
  return Boolean(rect && rect.length === 4 && rect.every(Number.isFinite) && rect[2] > 0 && rect[3] > 0 &&
    rect[0] >= 0 && rect[1] >= 0 && rect[0] + rect[2] <= 100 && rect[1] + rect[3] <= 100)
}

function segmentOverlap(seg, rect, padX = 0, padY = 0) {
  if (!seg || seg.length !== 4 || !rect || rect.length !== 4 || rect[2] <= 0 || rect[3] <= 0) return null
  const [x1, y1, x2, y2] = seg
  const minX = rect[0] - padX, maxX = rect[0] + rect[2] + padX
  const minY = rect[1] - padY, maxY = rect[1] + rect[3] + padY
  const dx = x2 - x1, dy = y2 - y1
  let t0 = 0, t1 = 1
  for (const [p, q] of [[-dx, x1 - minX], [dx, maxX - x1], [-dy, y1 - minY], [dy, maxY - y1]]) {
    if (p === 0) {
      if (q < 0) return null
    } else {
      const r = q / p
      if (p < 0) {
        if (r > t1) return null
        if (r > t0) t0 = r
      } else {
        if (r < t0) return null
        if (r < t1) t1 = r
      }
    }
  }
  if (t0 > t1) return null
  const ax = x1 + t0 * dx, ay = y1 + t0 * dy
  const bx = x1 + t1 * dx, by = y1 + t1 * dy
  return [Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay)]
}

function leaderPadding(value) {
  if (value === undefined || value === null) return [0, 0]
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? [value, value] : null
  if (Array.isArray(value) && value.length === 2 && value.every(v => Number.isFinite(v) && v >= 0)) return value
  return null
}

export function checkComposition(plan, frame, data, allowed = [], opening = true) {
  const { actors = [], props = [], hook, overflow, obstacles = [], overlays = [] } = data
  const first = early(plan, frame)
  const checkLead = first && (opening || data.actors !== undefined)
  const shellLead = checkLead && data.shellLead
  const lead = shellLead || actors.find(a => a.isLead)
  const baseDom = [...(data.blockers ?? obstacles.map(rect => ({ id: 'label', rect }))),
    { id: 'subtitle', rect: subtitleRect }]
  if (hook) baseDom.push({ id: 'hook', rect: hook })
  const overlayBoxes = []
  for (const item of overlays) {
    const boxes = item.rects?.length ? item.rects : item.rect ? [item.rect] : []
    for (let i = 0; i < boxes.length; i++) {
      overlayBoxes.push({
        id: item.id, key: boxes.length > 1 ? `${item.id}:${i}` : item.id, kind: item.kind,
        rect: boxes[i], overflow: Boolean(item.overflow),
        targetPoint: i === 0 ? item.targetPoint : null,
        targetRect: i === 0 ? item.targetRect : null,
        leaderSegments: i === 0 ? item.leaderSegments : null,
        leaderHalfWidth: i === 0 ? item.leaderHalfWidth : null
      })
    }
  }
  const dom = [...baseDom, ...overlayBoxes.map(item => ({ id: 'overlay:' + item.id, kind: item.kind, rect: item.rect }))]
  const report = {
    schema: 'ProjectionReport/v1', frame, actors, props, dom, exemptions: [],
    ...(overlayBoxes.length && {
      overlays: overlayBoxes.map(({ id, kind, rect, targetRect, leaderSegments }) => ({
        id, kind, rect, safeZoneCompliant: true,
        ...(targetRect && { targetRect }),
        ...(leaderSegments && { leaderSegments })
      }))
    })
  }

  function conflict(actor, occluder, region, area, reason) {
    const target = actor.id
    const rule = allowed.find(r => r.target === target && r.occluder === occluder && active(r, frame) && r.reason?.trim())
    if (rule && !actor.required && region !== 'eye' && !(first && actor.isLead)) {
      report.exemptions.push({ target, occluder, region, area, reason: rule.reason })
      return
    }
    const prefix = first ? 'opening unreadable' : 'composition unreadable'
    throw Error(`${prefix} at ${frame}: ${target} / ${occluder} ${region} ${reason} overlap=${JSON.stringify(area)}`)
  }

  function checkPointerGeometry(item, hit, label) {
    const { id, key } = item
    for (const blocker of baseDom) {
      const area = hit(blocker.rect)
      if (area) {
        throw Error(`overlay collision at ${frame}: overlay:${id} / ${blocker.id} ${label} overlap=${JSON.stringify(area)}`)
      }
    }
    for (const other of overlayBoxes) {
      if (other.key === key) continue
      const area = hit(other.rect) ?? (other.targetRect ? hit(other.targetRect) : null)
      if (area) {
        throw Error(`overlay collision at ${frame}: overlay:${id} / overlay:${other.id} ${label} overlap=${JSON.stringify(area)}`)
      }
    }
    for (const actor of actors) {
      if (actor.exemption) continue
      for (const [region, box] of [['eye', actor.eyeRect], ['face', actor.faceRect], ['head', actor.headRect]]) {
        const area = hit(box)
        if (area) {
          conflict(actor, 'overlay:' + id, region, area, `${label} occlusion`)
          break
        }
      }
    }
  }

  for (let i = 0; i < overlayBoxes.length; i++) {
    const item = overlayBoxes[i]
    const { id, kind, rect, overflow: ovf, targetPoint, targetRect, leaderSegments, leaderHalfWidth } = item
    if (!validViewportRect(rect) || ovf) {
      throw Error(`overlay unsafe at ${frame}: overlay:${id} (${kind}) viewport overflow or out of bounds rect=${JSON.stringify(rect)}`)
    }
    for (const blocker of baseDom) {
      const area = overlap(rect, blocker.rect)
      if (area) {
        throw Error(`overlay collision at ${frame}: overlay:${id} / ${blocker.id} overlap=${JSON.stringify(area)}`)
      }
    }
    for (let j = i + 1; j < overlayBoxes.length; j++) {
      const other = overlayBoxes[j]
      if (other.key === item.key) continue
      const area = overlap(rect, other.rect)
      if (area) {
        throw Error(`overlay collision at ${frame}: overlay:${id} / overlay:${other.id} overlap=${JSON.stringify(area)}`)
      }
    }
    if (targetRect) {
      if (!validViewportRect(targetRect)) {
        throw Error(`overlay unsafe at ${frame}: overlay:${id} (${kind}) pointer target out of bounds rect=${JSON.stringify(targetRect)}`)
      }
      checkPointerGeometry(item, box => overlap(targetRect, box), 'pointer target')
    } else if (targetPoint) {
      if (!Array.isArray(targetPoint) || targetPoint.length !== 2 || !targetPoint.every(Number.isFinite) ||
          targetPoint[0] < 0 || targetPoint[0] > 100 || targetPoint[1] < 0 || targetPoint[1] > 100) {
        throw Error(`overlay unsafe at ${frame}: overlay:${id} (${kind}) pointer target out of bounds point=${JSON.stringify(targetPoint)}`)
      }
      const pt = [targetPoint[0], targetPoint[1], targetPoint[0], targetPoint[1]]
      checkPointerGeometry(item, box => segmentOverlap(pt, box, 0, 0), 'pointer target')
    }
    if (leaderSegments?.length) {
      const pad = leaderPadding(leaderHalfWidth)
      if (!pad) {
        throw Error(`overlay unsafe at ${frame}: overlay:${id} (${kind}) invalid leader half-width`)
      }
      const [padX, padY] = pad
      for (const seg of leaderSegments) {
        if (!Array.isArray(seg) || seg.length !== 4 || !seg.every(Number.isFinite) ||
            seg[0] - padX < 0 || seg[0] + padX > 100 || seg[1] - padY < 0 || seg[1] + padY > 100 ||
            seg[2] - padX < 0 || seg[2] + padX > 100 || seg[3] - padY < 0 || seg[3] + padY > 100) {
          throw Error(`overlay unsafe at ${frame}: overlay:${id} (${kind}) pointer leader out of bounds seg=${JSON.stringify(seg)}`)
        }
        checkPointerGeometry(item, box => segmentOverlap(seg, box, padX, padY), 'pointer leader')
      }
    }
  }

  for (const actor of actors) {
    if (actor.exemption) {
      report.exemptions.push(actor.exemption)
      continue
    }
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
      conflict(actor, hit.id, hit.region, hit.area, 'stage occlusion ratio=' + hit.ratio)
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
  for (const item of [...props,...(data.gestures ?? [])]) {
    if (!item.required) continue
    const region = item.region ?? 'prop'
    if (item.visibilityRatio < (region === 'prop' ? .95 : .9)) {
      const hit = item.occlusions[0]
      conflict(item,hit?.id ?? 'viewport',region,hit?.area ?? item.bodyRect,'visibility='+item.visibilityRatio)
    }
    for (const { id, rect } of dom) {
      const area = overlap(rect,item.bodyRect)
      if (area) conflict(item,id,region,area,'DOM occlusion')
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
      if ((!shellLead || id !== subject.id) && intersects(face, rect)) {
        conflict(subject, id, 'face', overlap(face, rect), 'occluded')
      }
      if (id !== 'hook' && intersects(hook, rect)) {
        conflict({ id: 'hook', isLead: true }, id, 'title', overlap(hook, rect), 'occluded')
      }
    }
  }
  return report
}

// Pure deterministic schedule helper for Stage3D Side B interactive papercraft cases.
export function resolveStage3dTiming(rows, { beats = [], offset = 0, frames, instanceId, compiledFrames = null, strict = true, defaultAction = null } = {}) {
  const linked = []
  let last = -1
  const resolved = (rows ?? []).map((row, idx) => {
    const beat = row.beatId && beats.find(b => b.beatId === row.beatId)
    if (row.beatId) {
      const expected = defaultAction ?? row.action
      if (!beat || (expected && beat.action !== expected) ||
          (beat.screenIds?.length && !beat.screenIds.includes(instanceId))) {
        throw Error('invalid page beat ' + row.beatId)
      }
      linked.push(beat)
    }
    let frame
    if (compiledFrames && Number.isSafeInteger(compiledFrames[idx])) {
      frame = compiledFrames[idx]
    } else if (beat) {
      frame = beat.anchor + offset
    } else {
      frame = row.frame
    }
    if (!Number.isSafeInteger(frame) || (strict ? frame <= last : frame < last) || frame < 0 || frame >= frames) {
      throw Error('invalid page key')
    }
    last = frame
    return { ...row, frame, duration: row.duration ?? (beat ? beat.span[1] - beat.anchor : 12) }
  })
  return { resolved, linked }
}

function clampEvidenceFrame(n, count) {
  return Math.max(0, Math.min(count - 1, n))
}

// Piecewise linear source time. Equal and decreasing keys hold and rewind, respectively.
export function evidenceFrame(keys, localFrame, count, fps, clipFps = 30) {
  if (!keys?.length) return clampEvidenceFrame(Math.floor(localFrame * clipFps * fps.q / fps.p), count)
  const i = keys.findIndex(k => k.frame > localFrame)
  if (i <= 0) return clampEvidenceFrame(keys[i === 0 ? 0 : keys.length - 1].sourceFrame, count)
  const a = keys[i - 1], b = keys[i]
  if (a.hold) return clampEvidenceFrame(a.sourceFrame, count)
  return clampEvidenceFrame(a.sourceFrame + Math.trunc((b.sourceFrame - a.sourceFrame) * (localFrame - a.frame) / (b.frame - a.frame)), count)
}

export function evidencePlayback(keys, localFrame, count, fps = { p: 30, q: 1 }, clipFps = 30) {
  const sourceFrame = evidenceFrame(keys, localFrame, count, fps, clipFps)
  if (!keys?.length) {
    const raw = Math.floor(localFrame * clipFps * fps.q / fps.p)
    const held = raw >= count - 1 && localFrame > 0
    return { sourceFrame, mode: held ? 'freeze' : 'play', speed: held ? 0 : 1 }
  }
  const i = keys.findIndex(k => k.frame > localFrame)
  if (i <= 0) return { sourceFrame, mode: 'freeze', speed: 0 }
  const a = keys[i - 1], b = keys[i]
  if (a.hold || a.sourceFrame === b.sourceFrame) return { sourceFrame, mode: 'freeze', speed: 0 }
  const slope = (b.sourceFrame - a.sourceFrame) / (b.frame - a.frame)
  const nominal = clipFps * fps.q / fps.p
  const speed = Number((slope / nominal).toFixed(4))
  if (slope < 0) return { sourceFrame, mode: 'reverse', speed }
  if (Math.abs(speed - 1) > 0.02) return { sourceFrame, mode: 'speed', speed }
  return { sourceFrame, mode: 'play', speed: 1 }
}

function evidenceEase(u, kind) {
  const t = Math.max(0, Math.min(1, u))
  if (kind === 'hold') return 0
  if (kind === 'linear') return t
  return ease(t, kind)
}

function normalizeEvidenceCameraKey(key, videoWidth, videoHeight, vpW, vpH, baseScale) {
  let cx = videoWidth / 2, cy = videoHeight / 2, zoom = 1
  if (key.roi) {
    const [rx, ry, rw, rh] = key.roi
    cx = rx + rw / 2
    cy = ry + rh / 2
    zoom = Math.max(1, Math.min(vpW / rw, vpH / rh) / baseScale)
  } else {
    if (key.focus) [cx, cy] = key.focus
    zoom = key.zoom ?? 1
  }
  return {
    frame: key.frame,
    cx, cy, zoom,
    clamp: key.clamp !== false,
    ease: key.ease ?? 'smoothstep',
    dim: key.dim ?? 0,
    dimColor: key.dimColor ?? '#070d14',
    roi: key.roi ?? null,
    radius: key.radius ?? 12
  }
}

export function evidenceCamera(cameraKeys, localFrame, videoWidth, videoHeight, viewport = [0, 0, 1920, 1080], fit = 'cover') {
  const [vpX, vpY, vpW, vpH] = viewport
  const baseScale = fit === 'contain'
    ? Math.min(vpW / videoWidth, vpH / videoHeight)
    : Math.max(vpW / videoWidth, vpH / videoHeight)
  let cx = videoWidth / 2, cy = videoHeight / 2, zoom = 1, clamp = true
  let dim = 0, dimColor = '#070d14', dimRect = null, dimRadius = 12
  if (cameraKeys?.length) {
    const i = cameraKeys.findIndex(k => k.frame > localFrame)
    if (i <= 0) {
      const k = normalizeEvidenceCameraKey(cameraKeys[i === 0 ? 0 : cameraKeys.length - 1], videoWidth, videoHeight, vpW, vpH, baseScale)
      ;({ cx, cy, zoom, clamp, dim, dimColor } = k)
      dimRect = k.roi
      dimRadius = k.radius
    } else {
      const left = normalizeEvidenceCameraKey(cameraKeys[i - 1], videoWidth, videoHeight, vpW, vpH, baseScale)
      const right = normalizeEvidenceCameraKey(cameraKeys[i], videoWidth, videoHeight, vpW, vpH, baseScale)
      const t = evidenceEase((localFrame - left.frame) / (right.frame - left.frame), left.ease)
      cx = mix(left.cx, right.cx, t)
      cy = mix(left.cy, right.cy, t)
      zoom = left.zoom * Math.pow(right.zoom / left.zoom, t)
      clamp = left.clamp && right.clamp
      dim = mix(left.dim, right.dim, t)
      dimColor = t >= 0.5 && right.dim > 0 ? right.dimColor : left.dimColor
      if (left.roi && right.roi) {
        dimRect = blend(left.roi, right.roi, t)
        dimRadius = mix(left.radius, right.radius, t)
      } else if (left.roi && left.dim > 0) {
        dimRect = left.roi
        dimRadius = left.radius
      } else if (right.roi && right.dim > 0) {
        dimRect = right.roi
        dimRadius = right.radius
      }
    }
  }
  const scale = baseScale * zoom
  const visW = vpW / scale, visH = vpH / scale
  if (clamp) {
    if (visW < videoWidth) cx = Math.max(visW / 2, Math.min(videoWidth - visW / 2, cx))
    else cx = videoWidth / 2
    if (visH < videoHeight) cy = Math.max(visH / 2, Math.min(videoHeight - visH / 2, cy))
    else cy = videoHeight / 2
  }
  const tx = vpX + vpW / 2 - cx * scale
  const ty = vpY + vpH / 2 - cy * scale
  return {
    cx, cy, zoom, scale, baseScale, tx, ty, viewport,
    visibleRect: [(vpX - tx) / scale, (vpY - ty) / scale, visW, visH],
    dim, dimColor, dimRect, dimRadius
  }
}

export function evidenceProject(camera, vx, vy) {
  return [camera.tx + vx * camera.scale, camera.ty + vy * camera.scale]
}
