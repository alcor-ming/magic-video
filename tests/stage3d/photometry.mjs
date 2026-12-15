import { swatches } from '../../packs/public/assets/lantern/theatre.mjs'

const linear = Float64Array.from({ length: 256 }, (_, value) => {
  const channel = value / 255
  return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4
})
export const luminance = ([red, green, blue]) => .2126729 * linear[red] + .7151522 * linear[green] + .072175 * linear[blue]

export function lab(pixel) {
  const [red, green, blue] = pixel.map(value => linear[value])
  const convert = value => value > 216 / 24389 ? Math.cbrt(value) : (24389 / 27 * value + 16) / 116
  const horizontal = convert((.4124564 * red + .3575761 * green + .1804375 * blue) / .95047)
  const vertical = convert(luminance(pixel))
  const depth = convert((.0193339 * red + .119192 * green + .9503041 * blue) / 1.08883)
  return [116 * vertical - 16,500 * (horizontal - vertical),200 * (vertical - depth)]
}

export function delta00([light1, a1, b1], [light2, a2, b2]) {
  const rad = Math.PI / 180
  const symmetry = value => Math.sqrt(value ** 7 / (value ** 7 + 25 ** 7))
  const scale = 1 + .5 * (1 - symmetry((Math.hypot(a1,b1) + Math.hypot(a2,b2)) / 2))
  const chroma1 = Math.hypot(scale * a1,b1), chroma2 = Math.hypot(scale * a2,b2)
  const meanChroma = (chroma1 + chroma2) / 2
  const hue1 = (Math.atan2(b1,scale * a1) / rad + 360) % 360
  const hue2 = (Math.atan2(b2,scale * a2) / rad + 360) % 360
  const sum = hue1 + hue2, difference = hue2 - hue1
  const grey = chroma1 * chroma2 === 0
  const delta = grey ? 0 : Math.abs(difference) <= 180 ? difference : difference - 360 * Math.sign(difference)
  const hue = grey ? sum : (sum + (Math.abs(difference) <= 180 ? 0 : sum < 360 ? 360 : -360)) / 2
  const weight = 1 - .17 * Math.cos(rad * (hue - 30)) + .24 * Math.cos(rad * 2 * hue) +
    .32 * Math.cos(rad * (3 * hue + 6)) - .20 * Math.cos(rad * (4 * hue - 63))
  const midpoint = ((light1 + light2) / 2 - 50) ** 2
  const light = (light2 - light1) / (1 + .015 * midpoint / Math.sqrt(20 + midpoint))
  const chroma = (chroma2 - chroma1) / (1 + .045 * meanChroma)
  const angle = 2 * Math.sqrt(chroma1 * chroma2) * Math.sin(rad * delta / 2) / (1 + .015 * meanChroma * weight)
  const rotation = -2 * symmetry(meanChroma) * Math.sin(rad * 60 * Math.exp(-(((hue - 275) / 25) ** 2)))
  return Math.sqrt(light ** 2 + chroma ** 2 + angle ** 2 + rotation * chroma * angle)
}

export function rank(values, fraction) {
  return values.toSorted((left,right) => left - right)[Math.ceil(values.length * fraction) - 1]
}

function stats(values, expected) {
  return { median: rank(values,.5), p95: rank(values,.95), coverage: values.length / expected, pixels: values.length }
}

export function faceBounds(projection) {
  const [[left,top],[right,bottom]] = projection.roi
  return [Math.ceil(left), Math.ceil(top), Math.floor(right), Math.floor(bottom)]
}

export function colorSample(projection, output, unlit) {
  const chart = [], face = []
  const cells = swatches.map((color,index) => {
    const [center, height] = projection.chart[index].map(Math.round)
    const expected = lab([color >> 16, (color >> 8) & 255, color & 255])
    const values = []
    for (let row = height - 24; row < height + 24; row++) {
      for (let column = center - 24; column < center + 24; column++) {
        values.push(delta00(expected,lab(output.pixel(column,row))))
      }
    }
    chart.push(...values)
    return { color: color.toString(16), center: [center,height], ...stats(values,48 * 48) }
  })
  const [left,top,right,bottom] = faceBounds(projection)
  for (let row = top; row < bottom; row++) {
    for (let column = left; column < right; column++) {
      face.push(delta00(lab(unlit.pixel(column,row)),lab(output.pixel(column,row))))
    }
  }
  return { frame:60, method:'D65 sRGB CIEDE2000, chart 48x48 each vs source, face vs registered unlit albedo',
    chart: { ...stats(chart,48 * 48 * 6), cells }, face: { ...stats(face,(right-left)*(bottom-top)), bounds:[left,top,right,bottom] } }
}

export function sweepSample(projection, output, clear) {
  const [left,top,right,bottom] = faceBounds(projection)
  const ratios = []
  for (let column = left; column < right; column++) {
    let observed = 0, reference = 0
    for (let row = top; row < bottom; row++) {
      observed += luminance(output.pixel(column,row))
      reference += luminance(clear.pixel(column,row))
    }
    ratios.push(observed / reference)
  }
  const eyes = projection.eyes.map(([horizontal, vertical]) => {
    const pixels = []
    for (let row = -16; row < 16; row++) {
      for (let column = -15; column < 15; column++) {
        pixels.push(luminance(output.pixel(Math.round(horizontal) + column,Math.round(vertical) + row)))
      }
    }
    const dark = rank(pixels,.1), bright = rank(pixels,.95)
    return { dark, bright, contrast: (bright + .05) / (dark + .05) }
  })
  return { bounds:[left,top,right,bottom], pixels:(right-left)*(bottom-top), eyes,
    darkestColumn:left + ratios.indexOf(Math.min(...ratios)), p10:rank(ratios,.1), p90:rank(ratios,.9),
    columnYRatio:ratios.map(value => +value.toFixed(4)) }
}

export function layerMotion(early,late) {
  const regions = { fold:[1500,450,1700,550], platform:[1200,710,1550,825] }
  return Object.fromEntries(Object.entries(regions).map(([layer,bounds]) => {
    const [left,top,right,bottom] = bounds
    let changed = 0, peak = 0
    for (let row = top; row < bottom; row++) {
      for (let column = left; column < right; column++) {
        const delta = Math.abs(luminance(early.pixel(column,row)) - luminance(late.pixel(column,row)))
        peak = Math.max(peak,delta)
        if (delta > .015) changed++
      }
    }
    return [layer,{ frames:[60,89],bounds,changed,peak,pixels:(right-left)*(bottom-top) }]
  }))
}
