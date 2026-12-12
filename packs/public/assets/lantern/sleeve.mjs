export function articulate(image, art) {
  const body = { ...image, rgba: image.rgba.slice() }
  const width = 512, height = 512
  const rgba = new Uint8Array(width * height * 4)
  const left = 512, top = 460
  let base = 0, anchor = 0
  for (let row = 493; row < 1010; row++) {
    for (let column = 600; column < image.width; column++) {
      const source = (row * image.width + column) * 4
      if ((column >= 844 && row > 545) || (column >= 801 && row > 897)) {
        body.rgba[source + 3] = 0
        continue
      }
      const seam = row < 600 ? 746 : Math.max(603, 663 - (row - 650) * .24)
      if (column < seam || row > 918) continue
      const offset = ((row - top) * width + column - left) * 4
      rgba.set(image.rgba.subarray(source, source + 4), offset)
      if (rgba[offset + 3] >= 128 && row - top >= base) {
        base = row - top + 1
        anchor = column - left
      }
      if (column >= seam + 12) body.rgba[source + 3] = 0
    }
  }
  return { body, sleeve: { image: { width, height, rgba }, art: { ...art, width, height, feet: [[anchor, base]] },
    origin: [(left + width / 2 - art.width / 2) * art.metresPerPixel,
      (art.feet[0][1] - top - base) * art.metresPerPixel, -.006] } }
}
