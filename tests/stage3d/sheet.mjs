import { writeFileSync } from 'node:fs'

function createSheet(title, columns, rows) {
  const width = 640 * columns, height = 80 + rows * 404
  const sheet = new OffscreenCanvas(width,height)
  const brush = sheet.getContext('2d')
  brush.fillStyle = '#141927'
  brush.fillRect(0,0,width,height)
  brush.fillStyle = '#ffcf86'
  brush.font = 'bold 30px sans-serif'
  brush.fillText(title,20,51)
  brush.imageSmoothingQuality = 'high'
  window.addCell = async (encoded, index, title, subtitle) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.fromBase64(encoded)],{ type:'image/png' }))
    const left = index % columns * 640, top = 80 + Math.floor(index / columns) * 404
    brush.drawImage(bitmap,left + 4,top,632,355.5)
    bitmap.close()
    brush.fillStyle = '#ffe5b4'
    brush.font = 'bold 20px sans-serif'
    brush.textAlign = 'left'
    brush.fillText(title,left + 14,top + 384)
    brush.textAlign = 'right'
    brush.font = '18px sans-serif'
    brush.fillStyle = '#bfd8df'
    brush.fillText(subtitle,left + 624,top + 384)
  }
  window.sheetPNG = async () => {
    const result = await sheet.convertToBlob()
    delete window.addCell
    delete window.sheetPNG
    return new Uint8Array(await result.arrayBuffer()).toBase64()
  }
}

export async function contactSheet(session, path, title, items, columns) {
  await session.evaluate(`(${createSheet})(${JSON.stringify(title)},${columns},${Math.ceil(items.length / columns)})`)
  for (const [index, { png, label, subtitle }] of items.entries()) {
    await session.evaluate(`addCell('${png.toString('base64')}',${index},${JSON.stringify(label)},${JSON.stringify(subtitle)})`)
  }
  writeFileSync(path,Buffer.from(await session.evaluate('sheetPNG()'),'base64'))
}
