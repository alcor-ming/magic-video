import { cream, ink, yellow } from '../pages/art.mjs'

export function portraitSources(plan,spec) {
  const sources = new Set()
  for (const {speakerId} of plan.shellRuns ?? []) {
    const speaker = spec.speakers?.[speakerId]
    const actor = spec.actors?.[speaker?.actorRef]
    if (!actor?.uri || !speaker.displayName || actor.speakerId && actor.speakerId!==speakerId) {
      throw Error('missing shell actor '+speakerId)
    }
    function visit(value) {
      if (typeof value==='string' && value.startsWith('asset://')) sources.add(value)
      else if (value && typeof value==='object') Object.values(value).forEach(visit)
    }
    visit(actor)
  }
  return sources
}

function portrait(ctx,art,speaker,member,images,n,fps) {
  const {face,roll} = member
  const pose = face.base < 0 ? art : art.states[face.base]
  const image = images.get(pose.uri ?? pose.sprite.uri)
  const {cols=1,rows=1,frames=1,fps:rate=1} = pose.sprite ?? {}
  const cell = Math.floor((n-(pose.span?.[0] ?? 0))*rate*fps.q/fps.p)%frames
  const w = image.width/cols, h = image.height/rows
  const [l,t,r,b] = speaker.portraitCrop ?? pose.headBox
  const {foreheadY,chinY,eyeBox} = pose.faceMetrics ?? {
    foreheadY:pose.faceBox[1],chinY:pose.faceBox[3],eyeBox:pose.faceBox}
  const cx = (eyeBox[0]+eyeBox[2])/2
  const cy = (foreheadY+chinY)/2
  if (!(l<=cx && cx<=r && t<=foreheadY && chinY<=b)) throw Error('portraitCrop misses face')
  const scale = 121/((chinY-foreheadY)*h)
  ctx.translate(120,113)
  ctx.rotate(roll)
  ctx.scale(art.flipX ? -scale : scale,scale)
  ctx.translate(-cx*w,-cy*h)
  ctx.beginPath()
  ctx.rect(l*w,t*h,(r-l)*w,(b-t)*h)
  ctx.clip()
  ctx.drawImage(image,cell%cols*w,Math.floor(cell/cols)*h,w,h,0,0,w,h)
  const rig = pose.faceRig
  if (!rig) return
  const [x,y,right,bottom] = rig.rect
  const alt = face.expression && rig.expressions[face.expression]
  if (alt) {
    ctx.globalAlpha = face.mixStep/member.mixFrames
    ctx.drawImage(images.get(alt.uri),x,y,right-x,bottom-y)
    ctx.globalAlpha = 1
  }
  const parts = alt || rig
  for (const uri of [face.blink && (face.blink===1?parts.blink.halfUri:parts.blink.closedUri),
    face.mouth && (face.mouth===1?parts.mouth.halfUri:parts.mouth.openUri)]) {
    if (uri) ctx.drawImage(images.get(uri),x,y,right-x,bottom-y)
  }
}

export function shellAtlas(THREE,plan,bindings,images,family) {
  const canvas = new OffscreenCanvas(480,244)
  const ctx = canvas.getContext('2d',{willReadFrequently:true})
  const texture = new THREE.CanvasTexture(canvas)
  texture.generateMipmaps = texture.flipY = false
  texture.minFilter = THREE.LinearFilter
  function arch(inset,color) {
    ctx.beginPath()
    ctx.roundRect(inset,inset,240-2*inset,244-2*inset,[120-inset,120-inset,21,21])
    ctx.fillStyle = color
    ctx.fill()
  }
  function paint({shell,n}) {
    ctx.reset()
    for (const member of shell) {
      const {speakerId,side,speaking} = member
      const speaker = bindings.speakers[speakerId]
      const accent = speaker.accent ?? '#ab423b'
      ctx.save()
      ctx.globalAlpha=member.progress
      ctx.translate(side==='left'?0:240,0)
      ctx.beginPath()
      ctx.rect(0,0,240,244)
      ctx.clip()
      const scale = .83+.17*member.progress
      ctx.translate(120*(1-scale),244*(1-scale))
      ctx.scale(scale,scale)
      arch(0,ink)
      arch(4,'#b27241')
      arch(8,speaking ? yellow : '#edc991')
      arch(15,cream)
      arch(20,speaker.background ?? '#85c0b7')
      ctx.save()
      ctx.clip()
      portrait(ctx,bindings.actors[speaker.actorRef],speaker,member,images,n,plan.fps)
      ctx.restore()
      ctx.fillStyle = accent
      ctx.beginPath()
      ctx.roundRect(12,181,216,53,14)
      ctx.fill()
      ctx.font = '700 35px '+family
      ctx.fillStyle = cream
      ctx.textAlign = 'center'
      const metrics = ctx.measureText(speaker.displayName)
      if (metrics.width>202) throw Error('shell name overflow')
      ctx.fillText(speaker.displayName,120,207+(metrics.actualBoundingBoxAscent-metrics.actualBoundingBoxDescent)/2)
      for (const x of [11,229]) {
        ctx.fillStyle = cream
        ctx.beginPath()
        ctx.arc(x,158,4,0,Math.PI*2)
        ctx.fill()
      }
      ctx.restore()
    }
    texture.needsUpdate = true
    return texture
  }
  return {paint,dispose:()=>texture.dispose()}
}
