import { digest } from '../compile/wire.mjs'
import { pngInfo } from '../compile/png.mjs'
import { evidenceCamera, evidencePlayback, evidenceProject, intersects } from '../evaluate/frame.mjs'
import { ease, percent, ink, cream, mint } from './art.mjs'

const fullBounds = [0, 0, 1920, 1080]
const MAX_CACHED_FRAMES = 24
const MAX_CLIP_FRAMES = 18000
const MAX_FRAME_EDGE = 3840
const MAX_FRAME_PIXELS = 8_000_000
const MAX_CLIP_FPS = 60
const DEFAULT_COLORS = {
  box: '#ffca54',
  circle: '#58c7a9',
  arrow: '#ff7b54',
  callout: '#58c7a9',
  loupe: '#5ab4f8',
  'step-badge': '#ef5b47',
}

function validProvenance(source, recordedDate) {
  return typeof source === 'string' && source.trim() === source && source.length <= 36 &&
    /[\p{L}\p{N}]/u.test(source) &&
    !/^(unknown|unspecified|none|tbd|todo|test|null|n\/a|placeholder|未知|待定|占位|不明|待补充)$/i.test(source) &&
    typeof recordedDate === 'string' && /^\d{4}-\d\d-\d\d$/.test(recordedDate) &&
    recordedDate > '1970-01-01' && Date.parse(recordedDate) <= Date.now() + 14 * 3600e3 &&
    new Date(recordedDate).toISOString().slice(0, 10) === recordedDate
}

function validateRedactions(redactions, width, height) {
  if (!Array.isArray(redactions) || redactions.length > 64) throw Error('invalid evidence redaction')
  for (const rect of redactions) {
    if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isInteger)) {
      throw Error('invalid evidence redaction')
    }
    const [rx, ry, rw, rh] = rect
    if (rx < 0 || ry < 0 || rw <= 0 || rh <= 0 || rx + rw > width || ry + rh > height) {
      throw Error('invalid evidence redaction')
    }
  }
}

function validateSpatialSpecs(spec, width, height, frames) {
  if (spec.keys?.some(k => !Number.isSafeInteger(k.sourceFrame) || k.sourceFrame < 0 || k.sourceFrame >= frames)) {
    throw Error('invalid evidence manifest')
  }
  const inPt = pt => Array.isArray(pt) && pt.length === 2 && pt.every(Number.isFinite) &&
    pt[0] >= 0 && pt[0] <= width && pt[1] >= 0 && pt[1] <= height
  const inRect = r => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite) &&
    r[0] >= 0 && r[1] >= 0 && r[2] > 0 && r[3] > 0 && r[0] + r[2] <= width && r[1] + r[3] <= height
  for (const key of spec.camera ?? []) {
    if (key.roi && !inRect(key.roi)) throw Error('invalid evidence camera')
    if (key.focus && !inPt(key.focus)) throw Error('invalid evidence camera')
  }
  for (const spot of spec.spotlights ?? []) {
    if ((spot.shape ?? 'rect') === 'rect') {
      if (!inRect(spot.rect)) throw Error('invalid evidence spotlight')
    } else if (!inPt(spot.center) || !Number.isFinite(spot.radius) || spot.radius <= 0) {
      throw Error('invalid evidence spotlight')
    }
  }
  for (const ann of spec.annotations ?? []) {
    if (ann.kind === 'box' && !inRect(ann.rect)) throw Error('invalid evidence annotation')
    if (ann.kind === 'circle' && !inPt(ann.center)) throw Error('invalid evidence annotation')
    if (ann.kind === 'arrow' && (!inPt(ann.from) || !inPt(ann.to))) throw Error('invalid evidence annotation')
    if ((ann.kind === 'callout' || ann.kind === 'step-badge') && !inPt(ann.anchor)) throw Error('invalid evidence annotation')
    if (ann.kind === 'loupe' && (!inPt(ann.target) || !Number.isFinite(ann.sourceRadius) || ann.sourceRadius <= 0)) {
      throw Error('invalid evidence annotation')
    }
  }
}

function fadeEnvelope(frame, [start, end], enterFrames = 8, exitFrames = 6) {
  if (frame < start || frame >= end) return null
  const inT = enterFrames > 0 ? ease((frame - start + 1) / enterFrames) : 1
  const outT = exitFrames > 0 ? ease((end - frame) / exitFrames) : 1
  return { enterProgress: inT, opacity: Math.min(inT, outT) }
}

function rectsOverlap([ax, ay, aw, ah], [bx, by, bw, bh], pad = 8) {
  return ax < bx + bw + pad && ax + aw + pad > bx && ay < by + bh + pad && ay + ah + pad > by
}

function clampRect(x, y, w, h, [vx, vy, vw, vh], pad = 20) {
  const minX = vx + pad, maxX = Math.max(minX, vx + vw - w - pad)
  const minY = vy + pad, maxY = Math.max(minY, vy + vh - h - pad)
  return [Math.max(minX, Math.min(maxX, x)), Math.max(minY, Math.min(maxY, y))]
}

function placeInSafeZone(w, h, prefX, prefY, occupied, viewport, anchorX, anchorY) {
  const [vx, vy, vw, vh] = viewport
  const pad = Math.min(20, Math.floor(Math.min(vw, vh) * 0.04))
  const candidates = [[prefX, prefY]]
  const offsets = [
    [anchorX + 36, anchorY - h - 28],
    [anchorX - w - 36, anchorY - h - 28],
    [anchorX + 36, anchorY + 32],
    [anchorX - w - 36, anchorY + 32],
    [anchorX - w / 2, anchorY - h - 42],
    [anchorX - w / 2, anchorY + 42],
    [vx + pad, vy + pad + 88],
    [vx + vw - w - pad, vy + pad + 88],
    [vx + (vw - w) / 2, vy + pad + 88],
  ]
  for (const pt of offsets) candidates.push(pt)
  let best = null
  let bestScore = Infinity
  for (const [cx, cy] of candidates) {
    const [x, y] = clampRect(cx, cy, w, h, viewport, pad)
    const box = [x, y, w, h]
    let penalty = 0
    for (const r of occupied) {
      if (rectsOverlap(box, r, 6)) {
        const ox = Math.min(x + w, r[0] + r[2]) - Math.max(x, r[0])
        const oy = Math.min(y + h, r[1] + r[3]) - Math.max(y, r[1])
        penalty += Math.max(1, ox) * Math.max(1, oy) + 10000
      }
    }
    const dist = Math.hypot((x + w / 2) - (prefX + w / 2), (y + h / 2) - (prefY + h / 2))
    const score = penalty + dist
    if (penalty === 0 && bestScore >= 10000) {
      best = box
      bestScore = score
      if (cx === prefX && cy === prefY) break
    } else if (score < bestScore) {
      best = box
      bestScore = score
    }
  }
  return best
}

function measureTextWidth(measure, text, size, weight, family) {
  measure.font = `${weight} ${size}px ${family}`
  const m = measure.measureText(text)
  return Math.max(m.width, (m.actualBoundingBoxLeft ?? 0) + (m.actualBoundingBoxRight ?? 0))
}

function drawPillTag(ctx, text, x, y, bg, accent, textColor, family, size = 18) {
  ctx.save()
  ctx.font = `700 ${size}px ${family}`
  const tw = ctx.measureText(text).width
  const padX = 12, h = size + 12, w = tw + padX * 2
  ctx.fillStyle = bg
  ctx.strokeStyle = accent
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, 8)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = textColor
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, x + padX, y + h / 2 + 0.5)
  ctx.restore()
  return [x, y, w, h]
}

function traceCutout(ctx, cut, cam) {
  if ((cut.shape ?? 'rect') === 'circle') {
    const [sx, sy] = evidenceProject(cam, cut.center[0], cut.center[1])
    const r = cut.radius * cam.scale
    ctx.moveTo(sx + r, sy)
    ctx.arc(sx, sy, r, 0, Math.PI * 2)
  } else {
    const [rx, ry, rw, rh] = cut.rect
    const [sx, sy] = evidenceProject(cam, rx, ry)
    const rad = Math.min((cut.radius ?? 12) * cam.scale, rw * cam.scale / 2, rh * cam.scale / 2)
    ctx.roundRect(sx, sy, rw * cam.scale, rh * cam.scale, rad)
  }
}

function drawSpotlights(ctx, viewport, cam, activeSpots, pool) {
  const cutouts = []
  let maxDim = 0
  let dimColor = '#070d14'
  if (activeSpots.length) {
    for (const spot of activeSpots) {
      const eff = (spot.dim ?? 0.55) * spot.opacity
      if (eff > maxDim) {
        maxDim = eff
        dimColor = spot.dimColor ?? '#070d14'
      }
      cutouts.push(spot)
    }
  } else if (cam.dim > 0 && cam.dimRect) {
    maxDim = cam.dim
    dimColor = cam.dimColor
    cutouts.push({
      shape: 'rect',
      rect: cam.dimRect,
      radius: cam.dimRadius ?? 12,
      borderColor: null,
      borderWidth: 0,
      opacity: 1,
    })
  }
  if (!cutouts.length || maxDim <= 0) return

  const [vpX, vpY, vpW, vpH] = viewport
  const alpha = Math.min(0.92, maxDim)
  if (cutouts.length === 1) {
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.fillStyle = dimColor
    ctx.beginPath()
    ctx.rect(vpX, vpY, vpW, vpH)
    traceCutout(ctx, cutouts[0], cam)
    ctx.fill('evenodd')
    ctx.restore()
  } else {
    const scrim = pool.borrow({ pagePrimitives: [] }, true)
    try {
      const sctx = scrim.texture.image.getContext('2d')
      sctx.save()
      sctx.globalAlpha = alpha
      sctx.fillStyle = dimColor
      sctx.fillRect(vpX, vpY, vpW, vpH)
      sctx.globalCompositeOperation = 'destination-out'
      sctx.globalAlpha = 1
      sctx.fillStyle = '#000'
      for (const cut of cutouts) {
        sctx.beginPath()
        traceCutout(sctx, cut, cam)
        sctx.fill()
      }
      sctx.restore()
      ctx.save()
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(scrim.texture.image, 0, 0, 1920, 1080)
      ctx.restore()
    } finally {
      scrim.release()
    }
  }

  for (const cut of cutouts) {
    if (!cut.borderColor || !(cut.borderWidth > 0)) continue
    ctx.save()
    ctx.globalAlpha = cut.opacity
    ctx.lineJoin = ctx.lineCap = 'round'
    ctx.beginPath()
    traceCutout(ctx, cut, cam)
    ctx.strokeStyle = '#070d14aa'
    ctx.lineWidth = cut.borderWidth + 4
    ctx.stroke()
    ctx.strokeStyle = cut.borderColor
    ctx.lineWidth = cut.borderWidth
    ctx.stroke()
    ctx.restore()
  }
}

function boxOverlapsViewport(x, y, w, h, [vx, vy, vw, vh]) {
  return x + w >= vx && x <= vx + vw && y + h >= vy && y <= vy + vh
}

function drawBoxAnnotation(ctx, item, cam, family, occupied, viewport) {
  const { ann, opacity, enterProgress } = item
  const color = ann.color ?? DEFAULT_COLORS.box
  const lw = ann.lineWidth ?? 4
  const [rx, ry, rw, rh] = ann.rect
  const [sx, sy] = evidenceProject(cam, rx, ry)
  const sw = rw * cam.scale, sh = rh * cam.scale
  const rad = Math.min(ann.radius ?? 8, sw / 2, sh / 2)
  const grow = 1 + (1 - enterProgress) * 0.04
  const cx = sx + sw / 2, cy = sy + sh / 2

  ctx.save()
  ctx.globalAlpha = opacity
  ctx.translate(cx, cy)
  ctx.scale(grow, grow)
  ctx.translate(-cx, -cy)
  ctx.lineJoin = ctx.lineCap = 'round'

  const fillAlpha = ann.fillAlpha ?? 0.1
  if (fillAlpha > 0) {
    ctx.save()
    ctx.globalAlpha = opacity * fillAlpha
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.roundRect(sx, sy, sw, sh, rad)
    ctx.fill()
    ctx.restore()
  }

  const style = ann.style ?? 'solid'
  if (style === 'corners') {
    const leg = Math.min(34, sw * 0.28, sh * 0.28)
    ctx.beginPath()
    ctx.moveTo(sx, sy + leg); ctx.lineTo(sx, sy); ctx.lineTo(sx + leg, sy)
    ctx.moveTo(sx + sw - leg, sy); ctx.lineTo(sx + sw, sy); ctx.lineTo(sx + sw, sy + leg)
    ctx.moveTo(sx + sw, sy + sh - leg); ctx.lineTo(sx + sw, sy + sh); ctx.lineTo(sx + sw - leg, sy + sh)
    ctx.moveTo(sx + leg, sy + sh); ctx.lineTo(sx, sy + sh); ctx.lineTo(sx, sy + sh - leg)
    ctx.strokeStyle = '#081018cc'
    ctx.lineWidth = lw + 5
    ctx.stroke()
    ctx.strokeStyle = color
    ctx.lineWidth = lw
    ctx.stroke()
  } else {
    if (style === 'dashed') ctx.setLineDash([12, 8])
    ctx.beginPath()
    ctx.roundRect(sx, sy, sw, sh, rad)
    ctx.strokeStyle = '#081018cc'
    ctx.lineWidth = lw + 4
    ctx.stroke()
    ctx.strokeStyle = color
    ctx.lineWidth = lw
    ctx.stroke()
  }
  ctx.restore()

  if (ann.label && boxOverlapsViewport(sx, sy, sw, sh, viewport)) {
    ctx.save()
    ctx.globalAlpha = opacity
    ctx.font = `700 18px ${family}`
    const tw = ctx.measureText(ann.label).width
    const pw = Math.ceil(tw + 24), ph = 30
    const [px, py] = placeInSafeZone(pw, ph, sx, sy - ph - 10, occupied, viewport, cx, sy)
    occupied.push(drawPillTag(ctx, ann.label, px, py, '#0d1924e8', color, cream, family, 18))
    ctx.restore()
  }
}

function drawCircleAnnotation(ctx, item, cam, family, occupied, viewport) {
  const { ann, opacity, enterProgress } = item
  const color = ann.color ?? DEFAULT_COLORS.circle
  const lw = ann.lineWidth ?? 4
  const [sx, sy] = evidenceProject(cam, ann.center[0], ann.center[1])
  const [rx, ry] = Array.isArray(ann.radius) ? ann.radius : [ann.radius, ann.radius]
  const srx = rx * cam.scale, sry = ry * cam.scale
  const sweep = Math.PI * 2 * Math.max(0.05, enterProgress)

  ctx.save()
  ctx.globalAlpha = opacity
  ctx.lineCap = 'round'
  const fillAlpha = ann.fillAlpha ?? 0.08
  if (fillAlpha > 0) {
    ctx.save()
    ctx.globalAlpha = opacity * fillAlpha
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.ellipse(sx, sy, srx, sry, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }
  if (ann.style === 'pulse') {
    ctx.save()
    ctx.globalAlpha = opacity * 0.35
    ctx.beginPath()
    ctx.ellipse(sx, sy, srx + 8, sry + 8, 0, 0, Math.PI * 2)
    ctx.strokeStyle = color
    ctx.lineWidth = 2.5
    ctx.stroke()
    ctx.restore()
  }
  if (ann.style === 'dashed') ctx.setLineDash([10, 7])
  ctx.beginPath()
  ctx.ellipse(sx, sy, srx, sry, 0, -Math.PI / 2, -Math.PI / 2 + sweep)
  ctx.strokeStyle = '#081018cc'
  ctx.lineWidth = lw + 4
  ctx.stroke()
  ctx.strokeStyle = color
  ctx.lineWidth = lw
  ctx.stroke()
  ctx.restore()

  if (ann.label && boxOverlapsViewport(sx - srx, sy - sry, srx * 2, sry * 2, viewport)) {
    ctx.save()
    ctx.globalAlpha = opacity
    ctx.font = `700 18px ${family}`
    const pw = Math.ceil(ctx.measureText(ann.label).width + 24), ph = 30
    const [px, py] = placeInSafeZone(pw, ph, sx - pw / 2, sy - sry - ph - 12, occupied, viewport, sx, sy)
    occupied.push(drawPillTag(ctx, ann.label, px, py, '#0d1924e8', color, cream, family, 18))
    ctx.restore()
  }
}

function drawArrowAnnotation(ctx, item, cam, family, occupied, viewport) {
  const { ann, opacity, enterProgress } = item
  const color = ann.color ?? DEFAULT_COLORS.arrow
  const lw = ann.lineWidth ?? 5
  const head = ann.headSize ?? 18
  const [x1, y1] = evidenceProject(cam, ann.from[0], ann.from[1])
  const [x2, y2] = evidenceProject(cam, ann.to[0], ann.to[1])
  const dx = x2 - x1, dy = y2 - y1
  const len = Math.hypot(dx, dy)
  if (len < 1e-3) return
  const curve = ann.curve ?? 0
  const mx = (x1 + x2) / 2 - (dy / len) * (curve * len * 0.35)
  const my = (y1 + y2) / 2 + (dx / len) * (curve * len * 0.35)
  const t = Math.max(0.05, enterProgress)
  // Sample quadratic curve up to t using de Casteljau subdivision so tip matches exact target at t=1.
  const q1x = x1 + (mx - x1) * t, q1y = y1 + (my - y1) * t
  const q2x = mx + (x2 - mx) * t, q2y = my + (y2 - my) * t
  const tipX = q1x + (q2x - q1x) * t, tipY = q1y + (q2y - q1y) * t
  const tanX = tipX - q1x, tanY = tipY - q1y
  const angle = Math.atan2(tanY || dy, tanX || dx)
  const shaftEndX = tipX - Math.cos(angle) * (head * 0.65)
  const shaftEndY = tipY - Math.sin(angle) * (head * 0.65)

  ctx.save()
  ctx.globalAlpha = opacity
  ctx.lineCap = ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.quadraticCurveTo(q1x, q1y, shaftEndX, shaftEndY)
  ctx.strokeStyle = '#081018cc'
  ctx.lineWidth = lw + 5
  ctx.stroke()
  ctx.strokeStyle = color
  ctx.lineWidth = lw
  ctx.stroke()

  const wing = 0.48
  const lx = tipX - head * Math.cos(angle - wing)
  const ly = tipY - head * Math.sin(angle - wing)
  const rx = tipX - head * Math.cos(angle + wing)
  const ry = tipY - head * Math.sin(angle + wing)
  ctx.beginPath()
  ctx.moveTo(tipX, tipY)
  ctx.lineTo(lx, ly)
  ctx.lineTo(rx, ry)
  ctx.closePath()
  ctx.strokeStyle = '#081018cc'
  ctx.lineWidth = 4
  ctx.stroke()
  ctx.fillStyle = color
  ctx.fill()
  ctx.restore()

  if (ann.label) {
    ctx.save()
    ctx.globalAlpha = opacity
    ctx.font = `700 18px ${family}`
    const pw = ctx.measureText(ann.label).width + 24, ph = 30
    const [px, py] = placeInSafeZone(pw, ph, x1 - pw / 2, y1 - ph - 12, occupied, viewport, x1, y1)
    occupied.push(drawPillTag(ctx, ann.label, px, py, '#0d1924e8', color, cream, family, 18))
    ctx.restore()
  }
}

function drawLoupeAnnotation(ctx, item, cam, sourceBitmap, videoWidth, videoHeight, family, occupied, viewport) {
  const { ann, opacity, enterProgress } = item
  const color = ann.color ?? DEFAULT_COLORS.loupe
  const [vx, vy] = ann.target
  const sr = ann.sourceRadius
  const [sx, sy] = evidenceProject(cam, vx, vy)
  const srcScreenR = Math.max(8, sr * cam.scale)
  const mag = ann.magnification ?? 2.2
  const lensR = ann.displayRadius ?? Math.min(188, Math.max(88, Math.round(sr * cam.scale * mag)))
  const labelH = ann.label ? 36 : 0
  const boxW = lensR * 2 + 20, boxH = lensR * 2 + 20 + labelH
  let prefCX, prefCY
  if (ann.position) {
    [prefCX, prefCY] = ann.position
  } else if (ann.offset) {
    prefCX = sx + ann.offset[0]
    prefCY = sy + ann.offset[1]
  } else {
    const dir = sx < viewport[0] + viewport[2] / 2 ? 1 : -1
    prefCX = sx + dir * (lensR + srcScreenR + 54)
    prefCY = sy - 28
  }
  const placed = placeInSafeZone(boxW, boxH, prefCX - boxW / 2, prefCY - lensR - 10, occupied, viewport, sx, sy)
  occupied.push(placed)
  const lensX = placed[0] + boxW / 2
  const lensY = placed[1] + lensR + 10
  const pop = 0.86 + 0.14 * enterProgress

  ctx.save()
  ctx.globalAlpha = opacity
  const targetVisible = boxOverlapsViewport(sx - srcScreenR, sy - srcScreenR, srcScreenR * 2, srcScreenR * 2, viewport)
  // Source target reticle & tangent connectors when source region is inside the viewport
  if (targetVisible) {
    ctx.beginPath()
    ctx.arc(sx, sy, srcScreenR, 0, Math.PI * 2)
    ctx.strokeStyle = '#081018cc'
    ctx.lineWidth = 6
    ctx.stroke()
    ctx.strokeStyle = color
    ctx.lineWidth = 3
    ctx.stroke()

    const dx = lensX - sx, dy = lensY - sy
    const dist = Math.hypot(dx, dy)
    if (dist > srcScreenR + 6) {
      const ang = Math.atan2(dy, dx)
      const perp = ang + Math.PI / 2
      for (const side of [-1, 1]) {
        const xA = sx + Math.cos(perp) * srcScreenR * side * 0.72 + Math.cos(ang) * srcScreenR * 0.68
        const yA = sy + Math.sin(perp) * srcScreenR * side * 0.72 + Math.sin(ang) * srcScreenR * 0.68
        const xB = lensX + Math.cos(perp) * lensR * pop * side * 0.78 - Math.cos(ang) * lensR * pop * 0.62
        const yB = lensY + Math.sin(perp) * lensR * pop * side * 0.78 - Math.sin(ang) * lensR * pop * 0.62
        ctx.beginPath()
        ctx.moveTo(xA, yA)
        ctx.lineTo(xB, yB)
        ctx.strokeStyle = '#08101899'
        ctx.lineWidth = 4.5
        ctx.stroke()
        ctx.strokeStyle = color
        ctx.lineWidth = 2.2
        ctx.stroke()
      }
    }
  }

  // Magnified circular optical lens sampled directly from full-resolution HD source bitmap
  const curR = lensR * pop
  ctx.save()
  ctx.shadowColor = '#050a10b8'
  ctx.shadowBlur = 24
  ctx.shadowOffsetY = 8
  ctx.beginPath()
  ctx.arc(lensX, lensY, curR, 0, Math.PI * 2)
  ctx.fillStyle = '#0a121a'
  ctx.fill()
  ctx.restore()

  ctx.save()
  ctx.beginPath()
  ctx.arc(lensX, lensY, curR, 0, Math.PI * 2)
  ctx.clip()
  ctx.fillStyle = '#091119'
  ctx.fillRect(lensX - curR, lensY - curR, curR * 2, curR * 2)
  const cropL = Math.max(0, vx - sr), cropT = Math.max(0, vy - sr)
  const cropR = Math.min(videoWidth, vx + sr), cropB = Math.min(videoHeight, vy + sr)
  if (cropR > cropL && cropB > cropT) {
    const lensScale = curR / sr
    const dstX = lensX + (cropL - vx) * lensScale
    const dstY = lensY + (cropT - vy) * lensScale
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(sourceBitmap, cropL, cropT, cropR - cropL, cropB - cropT,
      dstX, dstY, (cropR - cropL) * lensScale, (cropB - cropT) * lensScale)
  }
  if (ann.crosshair) {
    ctx.strokeStyle = color + 'bb'
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.moveTo(lensX - 16, lensY); ctx.lineTo(lensX + 16, lensY)
    ctx.moveTo(lensX, lensY - 16); ctx.lineTo(lensX, lensY + 16)
    ctx.stroke()
  }
  ctx.restore()

  // Refined double rim bezel
  ctx.beginPath()
  ctx.arc(lensX, lensY, curR + 2, 0, Math.PI * 2)
  ctx.strokeStyle = '#070e15e0'
  ctx.lineWidth = 7
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(lensX, lensY, curR, 0, Math.PI * 2)
  ctx.strokeStyle = color
  ctx.lineWidth = 4
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(lensX, lensY, Math.max(2, curR - 3), 0, Math.PI * 2)
  ctx.strokeStyle = '#ffffff40'
  ctx.lineWidth = 1.5
  ctx.stroke()

  if (ann.label) {
    ctx.font = `700 17px ${family}`
    const pw = ctx.measureText(ann.label).width + 24
    drawPillTag(ctx, ann.label, lensX - pw / 2, lensY + curR - 14, '#0c1722f0', color, cream, family, 17)
  }
  ctx.restore()
}

function drawCalloutAnnotation(ctx, item, cam, family, occupied, viewport) {
  const { ann, opacity, enterProgress } = item
  const color = ann.color ?? DEFAULT_COLORS.callout
  const bg = ann.background ?? '#0e1924f0'
  const fg = ann.textColor ?? '#fff6e3'
  const [sx, sy] = evidenceProject(cam, ann.anchor[0], ann.anchor[1])
  const titleSize = 23, detailSize = 18
  const padX = 18, padY = 12, barW = 6
  const titleW = measureTextWidth(ctx, ann.text, titleSize, 700, family)
  const detailW = ann.detail ? measureTextWidth(ctx, ann.detail, detailSize, 600, family) : 0
  const boxW = Math.min(540, Math.max(180, Math.ceil(Math.max(titleW, detailW) + padX * 2 + barW + 8)))
  const boxH = ann.detail ? titleSize + detailSize + padY * 2 + 12 : titleSize + padY * 2 + 6
  let prefX, prefY
  if (ann.position) {
    prefX = ann.position[0] - boxW / 2
    prefY = ann.position[1] - boxH / 2
  } else if (ann.offset) {
    prefX = sx + ann.offset[0]
    prefY = sy + ann.offset[1]
  } else {
    prefX = sx + (sx < viewport[0] + viewport[2] / 2 ? 52 : -boxW - 52)
    prefY = sy - boxH - 36
  }
  const box = placeInSafeZone(boxW, boxH, prefX, prefY, occupied, viewport, sx, sy)
  occupied.push(box)
  const [bx, by, bw, bh] = box
  const attachX = sx < bx ? bx : sx > bx + bw ? bx + bw : Math.max(bx + 18, Math.min(bx + bw - 18, sx))
  const attachY = by + bh / 2
  const elbowX = attachX + (sx < bx ? -26 : sx > bx + bw ? 26 : 0)

  ctx.save()
  ctx.globalAlpha = opacity
  ctx.lineCap = ctx.lineJoin = 'round'
  // Leader line from video pixel anchor to callout box
  ctx.beginPath()
  ctx.moveTo(sx, sy)
  if (elbowX !== attachX) ctx.lineTo(elbowX, attachY)
  ctx.lineTo(attachX, attachY)
  ctx.strokeStyle = '#070e16cc'
  ctx.lineWidth = (ann.lineWidth ?? 3.5) + 4
  ctx.stroke()
  ctx.strokeStyle = color
  ctx.lineWidth = ann.lineWidth ?? 3.5
  ctx.stroke()

  // Anchor dot locked precisely to video pixel
  ctx.beginPath()
  ctx.arc(sx, sy, 12, 0, Math.PI * 2)
  ctx.fillStyle = color + '44'
  ctx.fill()
  ctx.beginPath()
  ctx.arc(sx, sy, 6.5, 0, Math.PI * 2)
  ctx.fillStyle = '#fff9ec'
  ctx.strokeStyle = color
  ctx.lineWidth = 3.5
  ctx.fill()
  ctx.stroke()

  // Callout glass card
  const slideY = (1 - enterProgress) * 10
  ctx.translate(0, slideY)
  ctx.beginPath()
  ctx.roundRect(bx, by, bw, bh, 12)
  ctx.save()
  ctx.shadowColor = '#04090eb8'
  ctx.shadowBlur = 18
  ctx.shadowOffsetY = 6
  ctx.fillStyle = bg
  ctx.fill()
  ctx.restore()

  ctx.save()
  ctx.clip()
  ctx.fillStyle = color
  ctx.fillRect(bx, by, barW, bh)
  ctx.restore()

  ctx.strokeStyle = color + 'bb'
  ctx.lineWidth = 2
  ctx.stroke()

  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillStyle = fg
  ctx.font = `700 ${titleSize}px ${family}`
  ctx.fillText(ann.text, bx + barW + padX, by + padY, bw - barW - padX * 2)
  if (ann.detail) {
    ctx.fillStyle = '#cbe2e0'
    ctx.font = `600 ${detailSize}px ${family}`
    ctx.fillText(ann.detail, bx + barW + padX, by + padY + titleSize + 8, bw - barW - padX * 2)
  }
  ctx.restore()
}

function stepBadgeBounds(ctx, ann, cam, family, viewport) {
  const size = ann.size ?? 38
  const r = size / 2
  const [ax, ay] = evidenceProject(cam, ann.anchor[0], ann.anchor[1])
  const placement = ann.placement ?? 'center'
  const shift = r * 0.85
  const cx = ax + (placement.includes('right') ? shift : placement.includes('left') ? -shift : 0)
  const cy = ay + (placement.includes('bottom') ? shift : placement.includes('top') ? -shift : 0)
  if (!ann.label) return { cx, cy, r, size, box: [cx - r - 4, cy - r - 4, size + 8, size + 8] }
  const labelSize = Math.max(16, Math.round(size * 0.48))
  ctx.font = `700 ${labelSize}px ${family}`
  const tw = ctx.measureText(ann.label).width
  const pillW = Math.ceil(tw + size + 28), pillH = size + 4
  const goLeft = cx - r + pillW + 20 > viewport[0] + viewport[2]
  const px = goLeft ? cx + r - pillW : cx - r
  const py = cy - pillH / 2
  return { cx, cy, r, size, labelSize, pillW, pillH, goLeft, px, py, box: [px, py, pillW, pillH] }
}

function drawStepBadgeAnnotation(ctx, item, cam, family, viewport) {
  const { ann, opacity, enterProgress } = item
  const color = ann.color ?? DEFAULT_COLORS['step-badge']
  const fg = ann.textColor ?? '#fff9ee'
  const geom = stepBadgeBounds(ctx, ann, cam, family, viewport)
  const { cx, cy, r, size } = geom
  const pop = 0.72 + 0.28 * enterProgress

  ctx.save()
  ctx.globalAlpha = opacity
  if (ann.label) {
    const { labelSize, pillW, pillH, goLeft, px, py } = geom
    ctx.beginPath()
    ctx.roundRect(px, py, pillW, pillH, pillH / 2)
    ctx.save()
    ctx.shadowColor = '#050a10a8'
    ctx.shadowBlur = 12
    ctx.shadowOffsetY = 4
    ctx.fillStyle = '#0d1924ec'
    ctx.fill()
    ctx.restore()
    ctx.strokeStyle = color
    ctx.lineWidth = 2.4
    ctx.stroke()
    ctx.fillStyle = cream
    ctx.font = `700 ${labelSize}px ${family}`
    ctx.textAlign = goLeft ? 'right' : 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(ann.label, goLeft ? cx - r - 10 : cx + r + 10, cy + 0.5)
  }

  ctx.translate(cx, cy)
  ctx.scale(pop, pop)
  ctx.save()
  ctx.shadowColor = '#050a10bb'
  ctx.shadowBlur = 12
  ctx.shadowOffsetY = 4
  ctx.beginPath()
  ctx.arc(0, 0, r + 3, 0, Math.PI * 2)
  ctx.fillStyle = '#081018'
  ctx.fill()
  ctx.restore()

  ctx.beginPath()
  ctx.arc(0, 0, r, 0, Math.PI * 2)
  ctx.fillStyle = color
  ctx.fill()
  ctx.strokeStyle = '#fff9ee'
  ctx.lineWidth = 2.5
  ctx.stroke()

  ctx.fillStyle = fg
  ctx.font = `800 ${Math.round(size * 0.54)}px ${family}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(String(ann.step), 0, 1)
  ctx.restore()
}

export async function prepareClip(spec, { assets, bitmaps, measure, loadAsset, decode = Uint8Array.fromBase64 }, inputs) {
  const { uri, layout = 'inset' } = spec
  const full = layout === 'full'
  const bounds = spec.bounds === undefined && full ? fullBounds : spec.bounds
  if ((layout !== 'inset' && !full) || !Array.isArray(bounds) || bounds.length !== 4 ||
      !bounds.every(Number.isFinite) || (full && bounds.some((v, i) => v !== fullBounds[i]))) {
    throw Error('evidence inset collision or bounds')
  }
  const [x, y, w, h] = bounds
  if (!full && (w < 480 || w > 864 || h < 240 || h > 480 || x < 0 || y < 0 ||
      x + w > 1920 || y + h > 864 || Math.min(x, 1920 - x - w) > 120 || Math.min(y, 864 - y - h) > 120 ||
      [...inputs.reserved, ...(spec.protectedRects ?? [])].some(r => intersects(percent(bounds), r)))) {
    throw Error('evidence inset collision or bounds')
  }
  const asset = assets[uri]
  if (asset?.kind !== 'json' || typeof asset.base64 !== 'string' || asset.base64.length > 6_000_000) {
    throw Error('missing evidence manifest')
  }
  const clip = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decode(asset.base64)))
  const isV2 = clip.schema === 'EvidenceClip/v2'
  if (!isV2 && (clip.schema !== 'EvidenceClip/v1' || asset.base64.length > 90000)) {
    throw Error('invalid evidence manifest')
  }
  const { source, recordedDate, frames, width, height, fps } = clip
  if (clip.muted !== true || !validProvenance(source, recordedDate) ||
      ![frames, width, height, fps].every(n => Number.isSafeInteger(n) && n > 0)) {
    throw Error('invalid evidence manifest')
  }
  if (isV2) {
    if (clip.storage !== 'frame-pack' || fps > MAX_CLIP_FPS || frames > MAX_CLIP_FRAMES ||
        Math.max(width, height) > MAX_FRAME_EDGE || width * height > MAX_FRAME_PIXELS) {
      throw Error('invalid evidence manifest')
    }
  } else {
    if (fps !== 30 || frames > 150 || width * height > 960 * 540 || frames * width * height > 40_000_000) {
      throw Error('invalid evidence manifest')
    }
  }
  validateRedactions(clip.redactions, width, height)
  validateSpatialSpecs(spec, width, height, frames)

  const frameCache = new Map()
  const inflight = new Map()
  const renderMeta = new WeakMap()
  let disposed = false

  if (isV2) {
    const { palette, frameRefs } = clip
    if (!Array.isArray(palette) || !palette.length || palette.length > frames ||
        !Array.isArray(frameRefs) || frameRefs.length !== frames) {
      throw Error('invalid evidence frames')
    }
    const seen = new Set()
    for (const entry of palette) {
      if (!entry || typeof entry.uri !== 'string' || typeof entry.sha256 !== 'string' || seen.has(entry.uri)) {
        throw Error('invalid evidence frame')
      }
      const frameAsset = assets[entry.uri]
      if (frameAsset?.kind !== 'png' || (!frameAsset.deferred && typeof frameAsset.base64 !== 'string')) {
        throw Error('missing evidence frame ' + entry.uri)
      }
      seen.add(entry.uri)
    }
    for (const idx of frameRefs) {
      if (!Number.isSafeInteger(idx) || idx < 0 || idx >= palette.length) {
        throw Error('invalid evidence frames')
      }
    }
  } else {
    const { tiles } = clip
    if (!Array.isArray(tiles)) throw Error('invalid evidence grid')
    let cursor = 0
    for (const { uri: tileUri, sha256, first, count, cols, rows } of tiles) {
      const tileAsset = assets[tileUri]
      if (first !== cursor || ![count, cols, rows].every(n => Number.isSafeInteger(n) && n > 0) ||
          cols > count || rows !== Math.ceil(count / cols) || cursor + count > frames || tileAsset?.kind !== 'png') {
        throw Error('invalid evidence grid')
      }
      const bytes = decode(tileAsset.base64)
      const info = pngInfo(bytes)
      if (digest(bytes) !== sha256 || info.depth !== 8 || info.type !== 2 ||
          info.width !== width * cols || info.height !== height * rows) throw Error('invalid evidence tile')
      if (!bitmaps.has(tileUri)) bitmaps.set(tileUri, await createImageBitmap(new Blob([bytes], { type: 'image/png' })))
      cursor += count
    }
    if (cursor !== frames) throw Error('missing evidence frames')
  }

  // Isolate the v1 atlas frame so high-quality smoothing cannot sample neighbor tiles.
  const hasRichEffects = Boolean(spec.camera?.length || spec.spotlights?.length || spec.annotations?.length)
  const frameImage = !isV2 && (full || hasRichEffects) ? new OffscreenCanvas(width, height) : null
  const frameContext = frameImage?.getContext('2d', { alpha: false })
  if (frameContext) frameContext.imageSmoothingEnabled = false

  function touchCache(key, bmp) {
    frameCache.delete(key)
    frameCache.set(key, bmp)
    while (frameCache.size > MAX_CACHED_FRAMES) {
      const oldestKey = frameCache.keys().next().value
      const oldest = frameCache.get(oldestKey)
      frameCache.delete(oldestKey)
      oldest?.close?.()
    }
    return bmp
  }

  async function loadFrameV2(sourceFrame) {
    const entry = clip.palette[clip.frameRefs[sourceFrame]]
    if (frameCache.has(entry.uri)) return touchCache(entry.uri, frameCache.get(entry.uri))
    if (inflight.has(entry.uri)) return inflight.get(entry.uri)
    const promise = (async () => {
      const bytes = loadAsset
        ? await loadAsset(entry.uri)
        : decode(assets[entry.uri].base64)
      const info = pngInfo(bytes)
      if (digest(bytes) !== entry.sha256 || info.depth !== 8 || info.type !== 2 ||
          info.width !== width || info.height !== height) {
        throw Error('invalid evidence frame ' + entry.uri)
      }
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
      if (disposed) {
        bmp.close()
        throw Error('page disposed')
      }
      return touchCache(entry.uri, bmp)
    })()
    inflight.set(entry.uri, promise)
    try {
      return await promise
    } finally {
      inflight.delete(entry.uri)
    }
  }

  function badgeText(a, role, text, cx, color, max) {
    measure.font = '700 22px ' + inputs.family
    const metrics = measure.measureText(text)
    const measured = Math.max(metrics.width, metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight)
    const size = 22 * Math.min(1, (max - 4) / Math.max(1, measured))
    a.text(role, text, cx, 61, size, color, role, max, false)
  }

  function registerOverlayText(a, id, text, size, weight = 700) {
    if (!text) return
    a.state.texts.push({
      textId: id, source: text, role: 'annotation', span: [0, inputs.frames],
      bounds: [0, 0, 0, 0], readIntent: 'illustrative', size, weight
    })
  }

  const viewport = full ? fullBounds : [x + 10, y + 10, w - 20, h - 60]
  const fit = spec.fit ?? (full ? 'cover' : 'contain')

  return {
    draw(a, spec, frame) {
      const playback = evidencePlayback(spec.keys, frame, frames, inputs.fps, fps)
      const n = playback.sourceFrame
      const cam = evidenceCamera(spec.camera, frame, width, height, viewport, fit)
      const activeSpots = []
      for (const spot of spec.spotlights ?? []) {
        const env = fadeEnvelope(frame, spot.span, spot.enterFrames ?? 8, spot.exitFrames ?? 6)
        if (env) activeSpots.push({ ...spot, ...env })
      }
      const activeAnns = []
      for (const ann of spec.annotations ?? []) {
        const env = fadeEnvelope(frame, ann.span, ann.enterFrames ?? 8, ann.exitFrames ?? 6)
        if (!env) continue
        let anchorVideo = null
        let boxVideo = null
        if (ann.kind === 'box') {
          boxVideo = ann.rect
          anchorVideo = [ann.rect[0] + ann.rect[2] / 2, ann.rect[1] + ann.rect[3] / 2]
        } else if (ann.kind === 'circle') {
          anchorVideo = ann.center
        } else if (ann.kind === 'arrow') {
          anchorVideo = ann.to
        } else if (ann.kind === 'callout' || ann.kind === 'step-badge') {
          anchorVideo = ann.anchor
        } else if (ann.kind === 'loupe') {
          anchorVideo = ann.target
        }
        const anchorScreen = anchorVideo ? evidenceProject(cam, anchorVideo[0], anchorVideo[1]) : null
        const boxScreen = boxVideo
          ? [...evidenceProject(cam, boxVideo[0], boxVideo[1]), boxVideo[2] * cam.scale, boxVideo[3] * cam.scale]
          : null
        activeAnns.push({ ann, ...env, anchorScreen, boxScreen })
        if (ann.kind === 'callout') {
          registerOverlayText(a, `${ann.id}.text`, ann.text, 23, 700)
          if (ann.detail) registerOverlayText(a, `${ann.id}.detail`, ann.detail, 18, 600)
        } else if (ann.kind === 'step-badge') {
          registerOverlayText(a, `${ann.id}.step`, String(ann.step), Math.round((ann.size ?? 38) * 0.54), 800)
          if (ann.label) registerOverlayText(a, `${ann.id}.label`, ann.label, 18, 700)
        } else if (ann.label) {
          registerOverlayText(a, `${ann.id}.label`, ann.label, 18, 700)
        }
      }

      const frameUri = isV2
        ? clip.palette[clip.frameRefs[n]].uri
        : clip.tiles.findLast(t => t.first <= n).uri
      renderMeta.set(a.state, { cam, activeSpots, activeAnns })
      a.state.evidence = {
        schema: clip.schema,
        uri, source, recordedDate, muted: true,
        sourceFrame: n, playbackMode: playback.mode, speed: playback.speed,
        bounds, videoSize: [width, height],
        camera: {
          cx: cam.cx, cy: cam.cy, zoom: cam.zoom, scale: cam.scale,
          tx: cam.tx, ty: cam.ty, visibleRect: cam.visibleRect, dim: cam.dim,
        },
        activeSpotlights: activeSpots.map(s => ({ id: s.id, opacity: s.opacity })),
        activeAnnotations: activeAnns.map(({ ann, opacity, anchorScreen, boxScreen }) => ({
          id: ann.id, kind: ann.kind, opacity,
          ...(anchorScreen && { anchorScreen }),
          ...(boxScreen && { boxScreen }),
        })),
      }
      a.state.evidenceRefs.push(uri)
      a.state.assetUses.push(frameUri)
      if (full) {
        if (spec.showBadge !== false) {
          a.rect(1388, 36, 492, 50, '#e1fff54d', 14)
          a.rect(1389, 37, 490, 48, '#0d1b22cc', 13)
          a.dot(1413, 61, 5, mint)
          badgeText(a, 'source', source, 1578, cream, 296)
          badgeText(a, 'date', recordedDate, 1802, mint, 128)
          if (spec.title) {
            a.rect(680, 36, 560, 50, '#0d1b22cc', 14)
            badgeText(a, 'title', spec.title, 960, cream, 520)
          }
        }
        return
      }
      a.state.protectedRects.push(percent(bounds))
      a.rect(0, 0, 1920, 1080, '#123d42')
      for (let i = 0; i < 1920; i += 64) a.rect(i, 0, 2, 1080, '#ffffff0e')
      for (let i = 0; i < 1080; i += 64) a.rect(0, i, 1920, 2, '#ffffff0e')
      const cx = x < 960 ? 1390 : 530
      a.rect(cx - 305, 382, 82, 8, mint)
      a.text('title', spec.title, cx, 474, 66, cream, 'title', 745)
      a.rect(x, y, w, h, cream, 14)
      a.rect(x + 5, y + 5, w - 10, h - 10, ink, 10)
      a.dot(x + 28, y + h - 27, 7, mint)
      a.text('source', source, x + w * .31, y + h - 27, 24, cream, 'source', w * .45)
      a.text('date', recordedDate, x + w * .79, y + h - 27, 24, mint, 'date', w * .37)
    },

    textureFrame(state, pool) {
      const n = state.evidence.sourceFrame
      const renderWithSource = (sourceBitmap, crop = null) => {
        const lease = pool.borrow(full ? { pagePrimitives: [] } : state)
        let overlay
        try {
          const ctx = lease.texture.image.getContext('2d')
          const { cam, activeSpots, activeAnns } = renderMeta.get(state)
          const [vpX, vpY, vpW, vpH] = viewport
          ctx.save()
          ctx.beginPath()
          ctx.rect(vpX, vpY, vpW, vpH)
          ctx.clip()
          if (full && (fit === 'contain' || cam.tx > 0 || cam.ty > 0)) {
            ctx.fillStyle = '#091119'
            ctx.fillRect(vpX, vpY, vpW, vpH)
          }
          if (crop) {
            ctx.imageSmoothingEnabled = false
            ctx.drawImage(sourceBitmap, crop[0], crop[1], width, height, cam.tx, cam.ty, width * cam.scale, height * cam.scale)
          } else {
            ctx.imageSmoothingEnabled = true
            ctx.imageSmoothingQuality = 'high'
            ctx.drawImage(sourceBitmap, cam.tx, cam.ty, width * cam.scale, height * cam.scale)
          }

          drawSpotlights(ctx, viewport, cam, activeSpots, pool)

          if (activeAnns.length) {
            const occupied = inputs.reserved.map(([rx, ry, rw, rh]) => [rx * 19.2, ry * 10.8, rw * 19.2, rh * 10.8])
            if (full && spec.showBadge !== false) {
              occupied.push([1380, 28, 508, 66])
              if (spec.title) occupied.push([672, 28, 576, 66])
            }
            const family = inputs.fonts?.length ? inputs.family : 'system-ui, "PingFang SC", "Helvetica Neue", Arial, sans-serif'
            // Pre-reserve anchored step badges so floating callout/label pills never overlap them
            for (const item of activeAnns) {
              if (item.ann.kind === 'step-badge') occupied.push(stepBadgeBounds(ctx, item.ann, cam, family, viewport).box)
            }
            for (const item of activeAnns) if (item.ann.kind === 'box') drawBoxAnnotation(ctx, item, cam, family, occupied, viewport)
            for (const item of activeAnns) if (item.ann.kind === 'circle') drawCircleAnnotation(ctx, item, cam, family, occupied, viewport)
            for (const item of activeAnns) if (item.ann.kind === 'arrow') drawArrowAnnotation(ctx, item, cam, family, occupied, viewport)
            for (const item of activeAnns) if (item.ann.kind === 'loupe') drawLoupeAnnotation(ctx, item, cam, sourceBitmap, width, height, family, occupied, viewport)
            for (const item of activeAnns) if (item.ann.kind === 'callout') drawCalloutAnnotation(ctx, item, cam, family, occupied, viewport)
            for (const item of activeAnns) if (item.ann.kind === 'step-badge') drawStepBadgeAnnotation(ctx, item, cam, family, viewport)
          }
          ctx.restore()

          if (full && spec.showBadge !== false) {
            overlay = pool.borrow(state, true)
            ctx.imageSmoothingEnabled = false
            ctx.drawImage(overlay.texture.image, 0, 0, w, h)
          }
          return lease
        } catch (error) {
          lease.release()
          throw error
        } finally {
          overlay?.release()
        }
      }

      if (isV2) {
        const entry = clip.palette[clip.frameRefs[n]]
        if (frameCache.has(entry.uri)) {
          return renderWithSource(touchCache(entry.uri, frameCache.get(entry.uri)))
        }
        return loadFrameV2(n).then(renderWithSource)
      }

      const tile = clip.tiles.findLast(t => t.first <= n), i = n - tile.first
      const sx = (i % tile.cols) * width, sy = Math.floor(i / tile.cols) * height
      const bitmap = bitmaps.get(tile.uri)
      if (frameContext) {
        frameContext.drawImage(bitmap, sx, sy, width, height, 0, 0, width, height)
        return renderWithSource(frameImage)
      }
      return renderWithSource(bitmap, [sx, sy])
    },

    dispose() {
      disposed = true
      for (const bmp of frameCache.values()) bmp.close?.()
      frameCache.clear()
      inflight.clear()
      if (frameImage) frameImage.width = frameImage.height = 0
    }
  }
}
