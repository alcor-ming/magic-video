const linear = Float32Array.from({ length: 256 }, (_, value) => {
  const srgb = value / 255
  return srgb <= .04045 ? srgb / 12.92 : ((srgb + .055) / 1.055) ** 2.4
})

function luma(bytes, index) {
  return .2126 * linear[bytes[index]] + .7152 * linear[bytes[index + 1]] + .0722 * linear[bytes[index + 2]]
}

function reference({ width, height, mips }) {
  const source = mips[0].data
  const light = new Float32Array(width * height)
  const alpha = new Float32Array(width * height)
  const background = luma([255, 244, 219], 0)
  const edge = []
  for (let index = 0; index < alpha.length; index++) {
    const value = source[index * 4 + 3]
    alpha[index] = value / 255
    light[index] = luma(source, index * 4) * alpha[index] + background * (1 - alpha[index])
    if (index < width || index >= alpha.length - width) continue
    if ((value > 0 && value < 255) || source[4 * (index - 1) + 3] !== value ||
        source[4 * (index + 1) + 3] !== value || source[4 * (index - width) + 3] !== value ||
        source[4 * (index + width) + 3] !== value) edge.push(index)
  }
  return { light, alpha, edge }
}

function percentile(values, count) {
  return count ? values.subarray(0, count).sort()[Math.ceil(.95 * count) - 1] : null
}

export function edgeAnalysis({ width, height, paper }, color, coverage) {
  const { edge, alpha, light } = reference(paper)
  const baseline = paper.feet[0][1]
  const seen = new Uint8Array(width * height)
  const residual = new Float32Array(seen.length)
  const measured = new Float32Array(seen.length)
  const expected = new Float32Array(seen.length)
  const previous = new Float32Array(edge.length).fill(NaN)
  const lastDelta = new Float32Array(edge.length).fill(NaN)
  const deltas = new Float32Array(edge.length)
  const triples = new Float32Array(edge.length)
  const histogram = new Uint32Array(20001)
  const still = new Uint32Array(color.buffer)
  let fixed
  function measure(frame, { scale, originX, originY, renderMs }) {
    if (frame >= 165) {
      if (frame === 165) fixed = still.slice()
      let changedPixels = 0
      for (let index = 0; index < fixed.length; index++) if (fixed[index] !== still[index]) changedPixels++
      return { frame, renderMs, changedPixels }
    }
    const left = originX - paper.width * .5 * scale
    const top = originY - baseline * scale
    function sample(column, row) {
      const index = row * width + column
      if (seen[index] === frame) return index
      seen[index] = frame
      const pixel = ((height - 1 - row) * width + column) * 4
      let area = 0, luminance = 0
      for (let vertical = 0; vertical < 8; vertical++) {
        const line = Math.floor((row + (vertical + .5) / 8 - top) / scale) * paper.width
        for (let horizontal = 0; horizontal < 8; horizontal++) {
          const texel = line + Math.floor((column + (horizontal + .5) / 8 - left) / scale)
          area += alpha[texel]
          luminance += light[texel]
        }
      }
      residual[index] = luma(color, pixel) - luminance / 64
      measured[index] = linear[coverage[pixel]]
      expected[index] = area / 64
      return index
    }
    let count = 0, area = 0, referenceArea = 0, absolute = 0, newPixels = 0, pairs = 0, windows = 0
    for (let index = 0; index < edge.length; index++) {
      const horizontal = left + (edge[index] % paper.width + .5) * scale - .5
      const vertical = top + (Math.floor(edge[index] / paper.width) + .5) * scale - .5
      const column = Math.floor(horizontal), row = Math.floor(vertical)
      if (column < 0 || column + 1 >= width || row < 0 || row + 1 >= height) {
        previous[index] = lastDelta[index] = NaN
        continue
      }
      const fractionX = horizontal - column, fractionY = vertical - row
      const nw = sample(column, row), ne = sample(column + 1, row)
      const sw = sample(column, row + 1), se = sample(column + 1, row + 1)
      const interpolate = grid => (grid[nw] * (1 - fractionX) + grid[ne] * fractionX) * (1 - fractionY) +
        (grid[sw] * (1 - fractionX) + grid[se] * fractionX) * fractionY
      const error = interpolate(residual)
      const actual = interpolate(measured), ideal = interpolate(expected)
      area += actual
      referenceArea += ideal
      absolute += Math.abs(actual - ideal)
      count++
      if (Number.isFinite(previous[index])) {
        const delta = Math.abs(error - previous[index])
        histogram[Math.round(delta * 10000)]++
        deltas[pairs++] = delta
        if (Number.isFinite(lastDelta[index])) triples[windows++] = delta + lastDelta[index]
        lastDelta[index] = delta
      } else if (frame > 90) newPixels++
      previous[index] = error
    }
    return { frame, renderMs, scale, count, newPixels, area, referenceArea, areaError: area / referenceArea - 1,
      coverageMAE: absolute / count, residualP95: percentile(deltas, pairs), threeFrameP95: percentile(triples, windows) }
  }
  return { measure, pooledP95() {
    const rank = Math.ceil(.95 * histogram.reduce((total, value) => total + value, 0))
    let count = 0
    return histogram.findIndex(value => (count += value) >= rank) / 10000
  } }
}
