const linear = Float32Array.from({ length: 256 }, (_, value) => {
  const srgb = value / 255
  return srgb <= .04045 ? srgb / 12.92 : ((srgb + .055) / 1.055) ** 2.4
})

function encode(value) {
  return Math.round(255 * (value <= .0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - .055))
}

function extend(rgb, width, height) {
  const queue = new Uint32Array(width * height)
  const filled = new Uint8Array(queue.length)
  let end = 0
  for (let index = 0; index < queue.length; index++) {
    if (rgb[4 * index + 3] > 0) {
      filled[index] = 1
      queue[end++] = index
    }
  }
  function spread(from, to) {
    if (filled[to]) return
    filled[to] = 1
    queue[end++] = to
    for (let channel = 0; channel < 3; channel++) rgb[4 * to + channel] = rgb[4 * from + channel]
  }
  for (let head = 0; head < end; head++) {
    const index = queue[head]
    if (index % width) spread(index, index - 1)
    if ((index + 1) % width) spread(index, index + 1)
    if (index >= width) spread(index, index - width)
    if (index + width < queue.length) spread(index, index + width)
  }
}

function reduce(source, width, height, cols, rows) {
  const result = new Float32Array(cols * rows * 4)
  for (let row = 0; row < rows; row++) {
    const top = row * height / rows
    const bottom = (row + 1) * height / rows
    for (let col = 0; col < cols; col++) {
      const left = col * width / cols
      const right = (col + 1) * width / cols
      const output = (row * cols + col) * 4
      let weight = 0
      for (let vertical = Math.floor(top); vertical < bottom; vertical++) {
        for (let horizontal = Math.floor(left); horizontal < right; horizontal++) {
          const input = (vertical * width + horizontal) * 4
          const area = (Math.min(right, horizontal + 1) - Math.max(left, horizontal)) *
            (Math.min(bottom, vertical + 1) - Math.max(top, vertical))
          const alpha = source[input + 3] * area
          weight += alpha
          for (let channel = 0; channel < 3; channel++) result[output + channel] += alpha * source[input + channel]
        }
      }
      if (weight) {
        for (let channel = 0; channel < 3; channel++) result[output + channel] /= weight
        result[output + 3] = weight / ((right - left) * (bottom - top))
      }
    }
  }
  return result
}

function calibrate(source, reference) {
  const histogram = new Uint32Array(256)
  for (let offset = 3; offset < source.length; offset += 4) histogram[Math.round(255 * source[offset])]++
  const target = reference * (source.length / 4)
  let count = histogram[255], best = count, cutoff = 255
  for (let level = 254; level >= 1; level--) {
    count += histogram[level]
    const error = Math.abs(count - target)
    if (error < Math.abs(best - target) ||
        (error === Math.abs(best - target) && Math.abs(level - 128) < Math.abs(cutoff - 128))) {
      cutoff = level
      best = count
    }
  }
  const pivot = (cutoff - .5) / 255
  return alpha => alpha < pivot ? .5 * alpha / pivot : .5 + .5 * (alpha - pivot) / (1 - pivot)
}

export function coverageMips({ rgba, width, height }) {
  let source = new Float32Array(rgba.length)
  let covered = 0
  for (let offset = 0; offset < source.length; offset += 4) {
    for (let channel = 0; channel < 3; channel++) source[offset + channel] = linear[rgba[offset + channel]]
    source[offset + 3] = rgba[offset + 3] / 255
    if (rgba[offset + 3] >= 128) covered++
  }
  if (!covered || covered === width * height) throw Error('expected a cutout')
  const reference = covered / (width * height)
  const mips = []
  for (;;) {
    const remap = calibrate(source, reference)
    extend(source, width, height)
    const data = new Uint8Array(source.length)
    for (let offset = 0; offset < source.length; offset += 4) {
      for (let channel = 0; channel < 3; channel++) data[offset + channel] = encode(source[offset + channel])
      data[offset + 3] = Math.round(255 * remap(source[offset + 3]))
    }
    mips.push({ width, height, data })
    if (width === 1 && height === 1) return mips
    const cols = Math.max(1, width >> 1), rows = Math.max(1, height >> 1)
    source = reduce(source, width, height, cols, rows)
    width = cols
    height = rows
  }
}
