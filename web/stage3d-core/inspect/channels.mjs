export const channels = {
  albedo: 'sRGB · ink', direct: 'Eref · direct', indirect: 'Eref · fill',
  shadow: '0–1 · key × gobo', contact: '0–1 · occlusion', depth: '0–20 m · axial',
  volumetric: 'linear × 6', coc: '±5 px · near red / far blue', final: 'sRGB · DOM'
}

export function diagnosticIndex(options) {
  if (!options.inspect) return 0
  const index = Object.keys(channels).indexOf(options.inspect)
  if (index < 0) throw Error('unknown AOV')
  return options.inspect === 'final' ? 0 : index + 1
}
