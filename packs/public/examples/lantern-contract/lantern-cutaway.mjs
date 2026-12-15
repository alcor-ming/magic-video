export function evaluate(localFrame, immutableInputs) {
  const amount = Math.min(1, localFrame / 59)
  const radius = 22 + 104 * amount
  const top = 50 - amount * 6
  return {
    pagePrimitives: [
      { type: 'circle', cx: 960, cy: 512, r: 360, fill: '#edd7b0' },
      { type: 'ellipse', cx: 960, cy: 515, rx: 265, ry: 286, fill: '#bc3e29' },
      { type: 'ellipse', cx: 960, cy: 515, rx: 227, ry: 272, fill: '#ffdc95' },
      ...[310, 370, 430, 490, 550, 610, 670, 730].map(row => ({
        type: 'rect', x: 702, y: row, width: 516, height: 6, rx: 3, fill: '#a24029', opacity: .4
      })),
      { type: 'rect', x: 914, y: 549, width: 92, height: 190, rx: 10, fill: '#f9f3d3' },
      { type: 'rect', x: 953, y: 491, width: 14, height: 80, fill: '#602d2c' },
      { type: 'circle', cx: 960, cy: 486, r: radius, fill: '#ff8e27' },
      { type: 'ellipse', cx: 960, cy: 495 - 36 * amount, rx: 12 + 28 * amount, ry: 23 + 62 * amount, fill: '#fff7cb' },
      ...[209, 762].map(row => ({ type: 'rect', x: 840, y: row, width: 240, height: 54, rx: 16, fill: '#48272b' })),
      { type: 'path', d: `M330 412 H545 L724 480 M1120 556 L1360 ${638 - amount * 65} H1580`, stroke: '#843f2f', 'stroke-width': 5, fill: 'none' }
    ],
    labels: [{ role: 'cutaway', text: '纸灯剖面' }, { role: 'paper', text: '薄纸透光' }, { role: 'wick', text: '烛芯发亮', top }],
    protectedRects: [[25, 5, 50, 72], [10, 29, 19, 10], [70, top, 20, 11], ...immutableInputs.reserved]
  }
}
