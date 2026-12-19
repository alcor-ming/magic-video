import { digest } from '../compile/wire.mjs'
import { pngInfo } from '../compile/png.mjs'
import { evidenceFrame } from '../evaluate/frame.mjs'

function decodeImageAsset(uri, asset, bitmaps, sources) {
  if (bitmaps.has(uri) && (!sources || sources.has(uri))) return Promise.resolve(bitmaps.get(uri))
  if (!asset || !/^(?:image|(?:image\/)?(?:png|jpe?g))$/i.test(asset.kind)) {
    throw Error('missing screen image ' + uri)
  }
  const bytes = Uint8Array.fromBase64(asset.base64)
  const type = bytes[0] === 137 ? 'image/png' : 'image/jpeg'
  if (sources && !sources.has(uri)) sources.set(uri, `data:${type};base64,${asset.base64}`)
  if (bitmaps.has(uri)) return Promise.resolve(bitmaps.get(uri))
  return createImageBitmap(new Blob([bytes], { type })).then(bitmap => {
    bitmaps.set(uri, bitmap)
    return bitmap
  })
}

export async function decodeEvidenceClip(uri, assets, bitmaps, clips) {
  if (clips.has(uri)) return clips.get(uri)
  const asset = assets?.[uri]
  if (asset?.kind !== 'json' || asset.base64.length > 90000) throw Error('missing evidence manifest ' + uri)
  const clip = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.fromBase64(asset.base64)))
  const { source, recordedDate, frames, width, height, tiles } = clip
  if (clip.schema !== 'EvidenceClip/v1' || clip.muted !== true || clip.fps !== 30 || !Array.isArray(clip.redactions) ||
      typeof source !== 'string' || source.trim() !== source || source.length > 36 || !/[\p{L}\p{N}]/u.test(source) ||
      !/^\d{4}-\d\d-\d\d$/.test(recordedDate) || recordedDate <= '1970-01-01' ||
      ![frames, width, height].every(n => Number.isSafeInteger(n) && n > 0) || frames > 150 ||
      width * height > 960 * 540 || frames * width * height > 40000000) {
    throw Error('invalid evidence manifest ' + uri)
  }
  let cursor = 0
  for (const tile of tiles) {
    const { uri: tileUri, sha256, first, count, cols, rows } = tile
    const tileAsset = assets?.[tileUri]
    if (first !== cursor || ![count, cols, rows].every(n => Number.isSafeInteger(n) && n > 0) ||
        cols > count || rows !== Math.ceil(count / cols) || cursor + count > frames || tileAsset?.kind !== 'png') {
      throw Error('invalid evidence grid ' + uri)
    }
    const bytes = Uint8Array.fromBase64(tileAsset.base64)
    const info = pngInfo(bytes)
    if (digest(bytes) !== sha256 || info.depth !== 8 || info.type !== 2 ||
        info.width !== width * cols || info.height !== height * rows) {
      throw Error('invalid evidence tile ' + tileUri)
    }
    if (!bitmaps.has(tileUri)) {
      bitmaps.set(tileUri, await createImageBitmap(new Blob([bytes], { type: 'image/png' })))
    }
    cursor += count
  }
  if (cursor !== frames) throw Error('missing evidence frames ' + uri)
  clips.set(uri, clip)
  return clip
}

export async function prepareAssistMedia(plan, assets, bitmaps, sources) {
  const clips = new Map()
  if (!assets) return { bitmaps, clips, sources }
  const uris = new Set()
  for (const board of Object.values(plan.stage.boards ?? {})) {
    for (const surface of Object.values(board.surfaces ?? {})) {
      if (surface.defaultContent?.uri) uris.add(surface.defaultContent.uri)
      for (const feed of surface.feeds ?? []) if (feed.uri) uris.add(feed.uri)
    }
  }
  for (const overlay of plan.stage.overlays ?? []) {
    if (overlay.uri) uris.add(overlay.uri)
  }
  for (const uri of uris) {
    const asset = assets[uri]
    if (!asset) throw Error('missing assist media ' + uri)
    if (asset.kind === 'json') await decodeEvidenceClip(uri, assets, bitmaps, clips)
    else await decodeImageAsset(uri, asset, bitmaps, sources)
  }
  return { bitmaps, clips, sources }
}

function fitText(ctx, text, maxWidth, size, weight, family) {
  let px = size
  ctx.font = `${weight} ${px}px ${family}`
  const measured = ctx.measureText(text).width
  if (measured > maxWidth && measured > 0) {
    px = Math.max(12, Math.floor(px * maxWidth / measured))
    ctx.font = `${weight} ${px}px ${family}`
  }
  return px
}

function wrapLines(ctx, text, maxWidth, maxLines) {
  const words = text.split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const out = []
  let line = ''
  for (const token of words) {
    const candidate = line ? `${line} ${token}` : token
    if (ctx.measureText(candidate).width <= maxWidth || !line) {
      line = candidate
      continue
    }
    out.push(line)
    line = token
    if (out.length === maxLines - 1) break
  }
  if (line && out.length < maxLines) out.push(line)
  if (out.length === 1 && ctx.measureText(out[0]).width > maxWidth) {
    const chars = [...text]
    out.length = 0
    let cur = ''
    for (const ch of chars) {
      if (ctx.measureText(cur + ch).width > maxWidth && cur) {
        out.push(cur)
        cur = ch
        if (out.length === maxLines - 1) break
      } else cur += ch
    }
    if (cur && out.length < maxLines) out.push(cur)
  }
  return out
}

function drawBitmapBox(ctx, image, sx, sy, sw, sh, dx, dy, dw, dh, fit = 'cover') {
  const scale = fit === 'contain' ? Math.min(dw / sw, dh / sh) : Math.max(dw / sw, dh / sh)
  const w = sw * scale, h = sh * scale
  ctx.save()
  ctx.beginPath()
  ctx.rect(dx, dy, dw, dh)
  ctx.clip()
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, sx, sy, sw, sh, dx + (dw - w) / 2, dy + (dh - h) / 2, w, h)
  ctx.restore()
}

function drawPill(ctx, text, x, y, bg, fg, family, { size = 18, dot = null, align = 'left' } = {}) {
  ctx.font = `800 ${size}px ${family}`
  const padX = 16, dotSpace = dot ? 18 : 0
  const textW = ctx.measureText(text).width
  const w = textW + padX * 2 + dotSpace
  const h = size + 16
  const left = align === 'right' ? x - w : x
  ctx.fillStyle = bg
  ctx.beginPath()
  ctx.roundRect(left, y, w, h, h / 2)
  ctx.fill()
  if (dot) {
    ctx.fillStyle = dot
    ctx.beginPath()
    ctx.arc(left + padX + 4, y + h / 2, 5, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = fg
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, left + padX + dotSpace, y + h / 2 + 1)
  return w
}

function drawScreenItem(ctx, W, H, spec, srcFrame, media, family) {
  const bg = spec.background ?? (spec.kind === 'card' ? '#172b34' : '#121c25')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)

  if (spec.kind === 'image') {
    const img = media.bitmaps.get(spec.uri)
    if (!img) throw Error('missing board image ' + spec.uri)
    drawBitmapBox(ctx, img, 0, 0, img.width, img.height, 0, 0, W, H, spec.fit ?? 'cover')
    if (spec.badge) drawPill(ctx, spec.badge, 28, 24, '#111b24d9', '#ffe8b6', family, { size: 20, dot: '#f0a64b' })
    if (spec.caption) {
      ctx.fillStyle = '#0e1720d4'
      ctx.fillRect(0, H - 72, W, 72)
      ctx.fillStyle = '#f2b866'
      ctx.fillRect(0, H - 72, W, 3)
      fitText(ctx, spec.caption, W - 64, 28, 800, family)
      ctx.fillStyle = '#fff5df'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText(spec.caption, 32, H - 35)
    }
    return
  }

  if (spec.kind === 'card') {
    const accent = spec.accent ?? '#e89d45'
    const fg = spec.textColor ?? '#fff5dc'
    const grad = ctx.createLinearGradient(0, 0, W, H)
    grad.addColorStop(0, bg)
    grad.addColorStop(1, '#0e1b22')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, W, H)

    // Subtle editorial paper frame and top accent bar.
    ctx.strokeStyle = '#fff3d628'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.roundRect(22, 22, W - 44, H - 44, 18)
    ctx.stroke()
    ctx.fillStyle = accent
    ctx.fillRect(22, 22, 10, H - 44)

    const hasAside = Boolean(spec.metric || spec.uri)
    const leftX = 64
    const contentW = hasAside ? Math.round(W * 0.56) : W - 128
    let cursorY = 72
    if (spec.kicker) {
      drawPill(ctx, spec.kicker, leftX, cursorY - 6, accent, '#191418', family, { size: 24 })
      cursorY += 66
    }
    if (spec.badge) {
      drawPill(ctx, spec.badge, W - 48, 54, '#ffffff1f', fg, family, { size: 22, align: 'right' })
    }
    const titleSize = fitText(ctx, spec.title, contentW, hasAside ? 62 : 76, 900, family)
    ctx.fillStyle = fg
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    ctx.fillText(spec.title, leftX, cursorY)
    cursorY += titleSize + 26

    ctx.fillStyle = accent
    ctx.fillRect(leftX, cursorY, 120, 6)
    cursorY += 32

    if (spec.body) {
      ctx.font = `700 32px ${family}`
      ctx.fillStyle = '#e7dcc5'
      for (const line of wrapLines(ctx, spec.body, contentW, 3)) {
        ctx.fillText(line, leftX, cursorY)
        cursorY += 44
      }
      cursorY += 10
    }
    if (spec.lines?.length) {
      for (const line of spec.lines) {
        ctx.fillStyle = accent
        ctx.beginPath()
        ctx.roundRect(leftX, cursorY + 11, 14, 14, 3)
        ctx.fill()
        fitText(ctx, line, contentW - 36, 32, 700, family)
        ctx.fillStyle = fg
        ctx.fillText(line, leftX + 30, cursorY)
        cursorY += 50
      }
    }
    if (hasAside) {
      const boxX = Math.round(W * 0.65), boxY = 104, boxW = W - boxX - 52, boxH = H - 156
      ctx.fillStyle = '#0c161d99'
      ctx.strokeStyle = accent
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.roundRect(boxX, boxY, boxW, boxH, 16)
      ctx.fill()
      ctx.stroke()
      if (spec.uri) {
        const img = media.bitmaps.get(spec.uri)
        if (!img) throw Error('missing board card image ' + spec.uri)
        const pad = 16
        const imgH = spec.metric ? Math.round(boxH * 0.56) : boxH - pad * 2
        drawBitmapBox(ctx, img, 0, 0, img.width, img.height, boxX + pad, boxY + pad, boxW - pad * 2, imgH, 'cover')
      }
      if (spec.metric) {
        const cy = spec.uri ? boxY + Math.round(boxH * 0.74) : boxY + Math.round(boxH * 0.44)
        fitText(ctx, spec.metric, boxW - 32, 64, 900, family)
        ctx.fillStyle = accent
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(spec.metric, boxX + boxW / 2, cy)
        if (spec.metricLabel) {
          fitText(ctx, spec.metricLabel, boxW - 32, 22, 700, family)
          ctx.fillStyle = fg
          ctx.fillText(spec.metricLabel, boxX + boxW / 2, cy + 48)
        }
      }
    }
    return
  }

  // Recorded thumbnail or EvidenceClip live frame
  const accent = spec.accent ?? '#58c7a9'
  const clip = media.clips.get(spec.uri)
  const pad = 18
  const frameX = pad, frameY = pad, frameW = W - pad * 2, frameH = H - pad * 2
  ctx.fillStyle = '#091117'
  ctx.fillRect(frameX, frameY, frameW, frameH)
  if (clip) {
    const tile = clip.tiles.findLast(t => t.first <= srcFrame)
    const i = srcFrame - tile.first
    const bitmap = media.bitmaps.get(tile.uri)
    const sx = (i % tile.cols) * clip.width
    const sy = Math.floor(i / tile.cols) * clip.height
    const isolated = new OffscreenCanvas(clip.width, clip.height)
    const isoCtx = isolated.getContext('2d', { alpha: false })
    isoCtx.imageSmoothingEnabled = false
    isoCtx.drawImage(bitmap, sx, sy, clip.width, clip.height, 0, 0, clip.width, clip.height)
    drawBitmapBox(ctx, isolated, 0, 0, clip.width, clip.height, frameX, frameY, frameW, frameH, 'cover')
    isolated.width = isolated.height = 0
  } else {
    const img = media.bitmaps.get(spec.uri)
    if (!img) throw Error('missing board thumbnail ' + spec.uri)
    drawBitmapBox(ctx, img, 0, 0, img.width, img.height, frameX, frameY, frameW, frameH, 'cover')
  }
  // Subtle viewfinder border
  ctx.strokeStyle = '#ffffff38'
  ctx.lineWidth = 2
  ctx.strokeRect(frameX, frameY, frameW, frameH)

  if (spec.showBadge !== false) {
    const tag = spec.badge ?? (clip ? 'REC' : 'CLIP')
    drawPill(ctx, tag, frameX + 18, frameY + 18, '#0c151dd9', '#fff4dc', family, { size: 18, dot: '#e24c3b' })
    const meta = [spec.label ?? clip?.source, spec.timestamp ?? clip?.recordedDate].filter(Boolean).join('  ')
    if (meta) {
      ctx.fillStyle = '#0b141cd9'
      ctx.fillRect(frameX, frameY + frameH - 54, frameW, 54)
      ctx.fillStyle = accent
      ctx.fillRect(frameX, frameY + frameH - 54, frameW, 3)
      fitText(ctx, meta, frameW - 40, 22, 800, family)
      ctx.fillStyle = '#fff5dc'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText(meta, frameX + 20, frameY + frameH - 26)
    }
  }
}

function resolvedSourceFrame(spec, localFrame, media, fps) {
  if (!spec || !['thumbnail', 'evidence'].includes(spec.kind)) return null
  const clip = media.clips.get(spec.uri)
  if (!clip) return null
  return spec.sourceFrame ?? evidenceFrame(spec.keys, localFrame ?? 0, clip.frames, fps)
}

export function createSurfaceScreen(THREE, boardId, surfaceName, surfaceSpec, screenContext) {
  const { defaultContent, feeds = [], size } = surfaceSpec
  if (!defaultContent && !feeds.length) return null
  if (!screenContext?.media) throw Error(`missing board screen media for ${boardId}.${surfaceName}`)
  const { media, fps, family = 'sans-serif', paper = false, lights = null } = screenContext
  const aspect = size[0] / size[1]
  const H = 540
  const W = Math.max(64, Math.round(H * aspect))
  const canvas = new OffscreenCanvas(W, H)
  const ctx = canvas.getContext('2d', { alpha: false })
  let prevCanvas = null, prevCtx = null
  const texture = new THREE.CanvasTexture(canvas)
  texture.flipY = false
  texture.generateMipmaps = false
  texture.minFilter = texture.magFilter = THREE.LinearFilter
  texture.colorSpace = THREE.SRGBColorSpace
  const feedById = new Map(feeds.map(f => [f.id, f]))

  const material = paper
    ? new THREE.ShaderMaterial({
        uniforms: {
          screenMap: { value: texture },
          lightScale: lights.uniforms.lightScale,
          diagnostic: lights.uniforms.diagnostic
        },
        vertexShader: `varying vec2 screenUV;
          void main(){ screenUV = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
        fragmentShader: `varying vec2 screenUV;
          uniform sampler2D screenMap;
          uniform float lightScale;
          uniform int diagnostic;
          void main() {
            vec3 color = texture(screenMap, screenUV).rgb;
            vec3 lit = color * 0.94 * lightScale;
            if (diagnostic == 1) lit = color;
            else if (diagnostic == 2 || diagnostic == 3 || diagnostic == 4 || diagnostic == 5) lit = vec3(0.);
            gl_FragColor = vec4(lit, 1.);
          }`,
        blending: THREE.NoBlending,
        toneMapped: false
      })
    : new THREE.MeshBasicMaterial({ map: texture, toneMapped: false })

  let lastKey = null

  function update(state) {
    const content = state.boards?.[boardId]?.surfaces?.[surfaceName]?.content
    if (!content || content.mode === 'portal' || content.mode === 'idle') return false
    const activeSpec = content.mode === 'feed' ? feedById.get(content.feedId) : defaultContent
    if (!activeSpec) return false
    const srcFrame = resolvedSourceFrame(activeSpec, content.localFrame, media, fps)
    const prevSpec = content.prevFeedId ? feedById.get(content.prevFeedId) : content.prevDefault ? defaultContent : null
    const prevSrcFrame = prevSpec ? resolvedSourceFrame(prevSpec, content.prevLocalFrame ?? 0, media, fps) : null
    const fade = content.fade ?? 1
    const key = `${content.mode}|${content.feedId ?? ''}|${srcFrame ?? ''}|${fade}|${content.prevFeedId ?? (content.prevDefault ? 'def' : '')}|${prevSrcFrame ?? ''}`
    if (key !== lastKey) {
      if (fade < 1) {
        if (!prevCanvas) {
          prevCanvas = new OffscreenCanvas(W, H)
          prevCtx = prevCanvas.getContext('2d', { alpha: false })
        }
        if (prevSpec) drawScreenItem(ctx, W, H, prevSpec, prevSrcFrame, media, family)
        else {
          ctx.fillStyle = '#333944'
          ctx.fillRect(0, 0, W, H)
        }
        drawScreenItem(prevCtx, W, H, activeSpec, srcFrame, media, family)
        ctx.save()
        ctx.globalAlpha = fade
        ctx.drawImage(prevCanvas, 0, 0)
        ctx.restore()
      } else {
        drawScreenItem(ctx, W, H, activeSpec, srcFrame, media, family)
      }
      texture.needsUpdate = true
      lastKey = key
    }
    return true
  }

  function dispose() {
    texture.dispose()
    material.dispose()
    canvas.width = canvas.height = 0
    if (prevCanvas) prevCanvas.width = prevCanvas.height = 0
  }

  return { material, update, dispose }
}
