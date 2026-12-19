/**
 * Offline SVG <foreignObject> rasterizer for capturing real HTML/SVG + GSAP DOM pages
 * into SurfaceLease textures for Portal / Disc 3D transitions without a second DOM <canvas>.
 */

export function buildInlineFontCss(fontsSpec = {}, assets = {}) {
  const rules = []
  for (const { uri, family, weight = 400, style = 'normal' } of Object.values(fontsSpec)) {
    const asset = assets?.[uri]
    if (!asset?.base64) continue
    const head = Uint8Array.fromBase64(asset.base64.slice(0, 12))
    let mime = 'font/ttf', format = 'truetype'
    if (head[0] === 0x77 && head[1] === 0x4f && head[2] === 0x46 && head[3] === 0x32) {
      mime = 'font/woff2'
      format = 'woff2'
    } else if (head[0] === 0x4f && head[1] === 0x54 && head[2] === 0x54 && head[3] === 0x4f) {
      mime = 'font/otf'
      format = 'opentype'
    }
    rules.push(
      `@font-face{font-family:${JSON.stringify(family)};font-weight:${weight};font-style:${style};` +
      `src:url(data:${mime};base64,${asset.base64}) format("${format}");}`
    )
  }
  return rules.join('\n')
}

export function safeZoneCssText(zone) {
  if (!zone) return ''
  const entries = [
    ['--mv-safe-top', `${zone.top}%`],
    ['--mv-safe-right', `${zone.right}%`],
    ['--mv-safe-bottom', `${zone.bottom}%`],
    ['--mv-safe-left', `${zone.left}%`],
    ['--mv-safe-width', `${zone.width}%`],
    ['--mv-safe-height', `${zone.height}%`],
    ['--mv-subtitle-top', `${zone.subtitleTop}%`],
    ['--mv-subtitle-height', `${zone.subtitleHeight}%`],
    ['--mv-subtitle-inset', `${zone.subtitleInset}%`],
    ['--mv-brand-bottom', `${zone.brandBottom}%`],
    ['--mv-brand-right', `${zone.brandRight}%`],
    ['--mv-shell-left', `${zone.shellLeft}%`],
    ['--mv-shell-right', `${zone.shellRight}%`],
    ['--mv-shell-top', `${zone.shellTop}%`],
    ['--mv-shell-bottom', `${zone.shellBottom}%`],
  ]
  return entries.map(([k, v]) => `${k}:${v}`).join(';')
}

function escapeStyleForXml(css) {
  return css.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export async function rasterizeDomToBitmap({
  element,
  width,
  height,
  stylesText = '',
  fontCss = '',
  safeZone,
  fontFamily = '"PingFang SC","Microsoft YaHei",sans-serif',
  scale = Math.min(width / 1920, height / 1080),
}) {
  const prevHidden = element.hidden
  if (prevHidden) element.hidden = false
  let xml
  try {
    xml = new XMLSerializer().serializeToString(element)
  } finally {
    if (prevHidden) element.hidden = true
  }
  const safeCss = safeZoneCssText(safeZone)
  const baseCss = [
    '*{box-sizing:border-box}',
    `html,body{margin:0;padding:0;width:${width}px;height:${height}px;overflow:hidden}`,
    '.mv-dom-page{position:absolute;inset:0;width:100%;height:100%;overflow:hidden}',
    fontCss,
    stylesText,
  ].filter(Boolean).join('\n')
  const wrapStyle = [
    'position:relative',
    `width:${width}px`,
    `height:${height}px`,
    'margin:0',
    'padding:0',
    'overflow:hidden',
    `font-family:${fontFamily}`,
    'font-synthesis:none',
    `--mv-scale:${scale}`,
    `--mv-width:${width}px`,
    `--mv-height:${height}px`,
    safeCss,
  ].filter(Boolean).join(';')
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<foreignObject x="0" y="0" width="${width}" height="${height}">` +
    `<div xmlns="http://www.w3.org/1999/xhtml" class="mv-snapshot-root" style="${wrapStyle.replace(/"/g, '&quot;')}">` +
    `<style>${escapeStyleForXml(baseCss)}</style>` +
    xml +
    `</div></foreignObject></svg>`

  const img = new Image()
  img.width = width
  img.height = height
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await img.decode()
  // Draw through an origin-clean OffscreenCanvas first so ImageBitmap stays untainted for WebGL2 texImage2D.
  const scratch = new OffscreenCanvas(width, height)
  const ctx = scratch.getContext('2d', { alpha: false })
  ctx.drawImage(img, 0, 0, width, height)
  const bitmap = await createImageBitmap(scratch)
  scratch.width = scratch.height = 0
  return bitmap
}
