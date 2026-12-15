import { coverageMips } from './coverage.mjs'

function morphology(source, width, radius, select) {
  for (const stride of [1, width]) {
    const filtered = new Uint8Array(source.length)
    for (let index = stride * radius; index < source.length - stride * radius; index++) {
      let value = source[index]
      for (let step = 1; step <= radius; step++) {
        value = select(value, source[index - stride * step], source[index + stride * step])
      }
      filtered[index] = value
    }
    source = filtered
  }
  return source
}

function simplify(points) {
  const result = []
  function segment(start, end) {
    const [left, top] = points[start]
    const [right, bottom] = points[end]
    const deltaX = right - left, deltaY = bottom - top
    const length2 = deltaX ** 2 + deltaY ** 2
    let worst = .16 ** 2, split
    for (let index = start + 1; index < end; index++) {
      const horizontal = points[index][0] - left, vertical = points[index][1] - top
      const mix = length2 ? Math.max(0, Math.min(1, (horizontal * deltaX + vertical * deltaY) / length2)) : 0
      const distance = (horizontal - mix * deltaX) ** 2 + (vertical - mix * deltaY) ** 2
      if (distance > worst) {
        worst = distance
        split = index
      }
    }
    if (split) {
      segment(start, split)
      segment(split, end)
    } else result.push(points[start])
  }
  segment(0, points.length - 1)
  return result.length >= 3 ? result : points.slice(0, -1)
}

function contours(field, width, threshold) {
  const edges = new Map()
  function connect(first, second) {
    for (const [key, neighbour] of [[first, second], [second, first]]) {
      if (!edges.has(key)) edges.set(key, [])
      edges.get(key).push(neighbour)
    }
  }
  for (let index = 0; index < field.length - width - 1; index++) {
    const nw = field[index] > threshold, ne = field[index + 1] > threshold
    const sw = field[index + width] > threshold, se = field[index + width + 1] > threshold
    if (nw === ne && nw === sw && nw === se) continue
    const north = 2 * index, east = north + 3, south = north + 2 * width, west = north + 1
    if (nw === se && ne === sw) {
      connect(north, nw ? west : east)
      connect(south, nw ? east : west)
    } else {
      const crossed = []
      if (nw !== ne) crossed.push(north)
      if (ne !== se) crossed.push(east)
      if (se !== sw) crossed.push(south)
      if (sw !== nw) crossed.push(west)
      connect(...crossed)
    }
  }
  const loops = []
  for (const start of edges.keys()) {
    let current = start, previous
    const points = []
    do {
      const neighbours = edges.get(current)
      if (neighbours?.length !== 2) throw Error('open paper contour')
      const index = current >> 1, vertical = current & 1
      const ratio = (threshold - field[index]) / (field[index + (vertical ? width : 1)] - field[index])
      points.push([index % width + .5 + (vertical ? 0 : ratio), Math.floor(index / width) + .5 + (vertical ? ratio : 0)])
      edges.delete(current)
      const next = neighbours[0] === previous ? neighbours[1] : neighbours[0]
      previous = current
      current = next
    } while (current !== start)
    points.push(points[0])
    loops.push(simplify(points))
  }
  return loops
}

function inside([left, top], loop) {
  let enclosed = false
  let [lastX, lastY] = loop.at(-1)
  for (const [nextX, nextY] of loop) {
    if ((lastY > top) !== (nextY > top) && left < lastX + (nextX - lastX) * (top - lastY) / (nextY - lastY)) {
      enclosed = !enclosed
    }
    lastX = nextX
    lastY = nextY
  }
  return enclosed
}

function triangulate(THREE, loops) {
  const rings = loops.map(points => {
    const vertices = points.map(([left, top]) => new THREE.Vector2(left, -top))
    const area = THREE.ShapeUtils.area(vertices)
    return { points, vertices, area: Math.abs(area), clockwise: area < 0, holes: [], depth: 0 }
  }).sort((first, second) => second.area - first.area)
  for (const [index, ring] of rings.entries()) {
    for (let parent = index - 1; parent >= 0; parent--) {
      if (inside(ring.points[0], rings[parent].points)) {
        ring.depth = rings[parent].depth + 1
        if (ring.depth % 2) rings[parent].holes.push(ring.vertices)
        break
      }
    }
    if (ring.clockwise !== Boolean(ring.depth % 2)) ring.vertices.reverse()
  }
  const vertices = [], indices = [], walls = []
  for (const { vertices: outer, holes, depth } of rings) {
    if (depth % 2) continue
    const base = vertices.length / 2
    const triangles = THREE.ShapeUtils.triangulateShape(outer, holes)
    for (const triangle of triangles) for (const index of triangle) indices.push(base + index)
    for (const boundary of [outer, ...holes]) {
      const start = vertices.length / 2
      for (const vertex of boundary) {
        const index = vertices.length / 2
        vertices.push(vertex.x, -vertex.y)
        walls.push(index, index + 1 === start + boundary.length ? start : index + 1)
      }
    }
  }
  return { vertices, indices, walls, holes: rings.filter(ring => ring.depth % 2).length }
}

export function compilePaper(THREE, image, art) {
  const { width, height, rgba } = image
  const { thickness, feet, metresPerPixel } = art
  if (![width, height].every(size => Number.isInteger(size) && size >= 16) || width !== art.width ||
      height !== art.height || !(rgba instanceof Uint8Array) || rgba.length !== width * height * 4 ||
      !(thickness >= .002 && thickness <= .005) || !(metresPerPixel > 0 && Number.isFinite(metresPerPixel)) ||
      !feet?.length) throw Error('invalid paper dimensions or material')
  const baseline = feet[0][1]
  for (const [column, row] of feet) {
    if (!Number.isInteger(column) || !Number.isInteger(row) || column < 0 || column >= width || row < 1 ||
        row >= height || row !== baseline || rgba[((row - 1) * width + column) * 4 + 3] < 128 ||
        rgba[(row * width + column) * 4 + 3] >= 128) throw Error('expected foot at floor boundary')
  }
  const alpha = new Uint8Array(width * height)
  for (let index = 0; index < alpha.length; index++) {
    const value = rgba[index * 4 + 3]
    if (value && (index % width < 5 || index % width >= width - 5 || index < width * 5 || index >= width * (height - 5))) {
      throw Error('cutout needs five clear texels')
    }
    alpha[index] = value
  }
  const interior = contours(morphology(alpha, width, 1, Math.min), width, 223.5)
  if (!interior.length) throw Error('no solid paper core')
  const exterior = contours(morphology(alpha, width, 3, Math.max), width, 1.5)
  const core = triangulate(THREE, interior)
  const { vertices, indices } = triangulate(THREE, [...exterior, ...interior])
  return { width, height, feet, metresPerPixel, thickness, core, fringe: { vertices, indices }, mips: coverageMips(image) }
}

// Cut both skins and boundary segments on the same weight bands, including registered anchors.
export function subdivide(mesh, bands) {
  const vertices = mesh.vertices
  for (const [axis, cut] of bands) {
    const crossings = new Map()
    const distance = i => vertices[2*i+axis] - cut
    function crossing(i,j) {
      if (i > j) [i,j] = [j,i]
      const key = i + ':' + j
      if (!crossings.has(key)) {
        const a = distance(i), b = distance(j), index = vertices.length/2
        const k = 1-axis, x = vertices[2*i+k], y = vertices[2*j+k]
        const value = x + (y-x)*a/(a-b)
        vertices.push(axis ? value : cut, axis ? cut : value)
        crossings.set(key,index)
      }
      return crossings.get(key)
    }
    const triangles = []
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const tri = mesh.indices.slice(i,i+3)
      if (!tri.some(j => distance(j) > 0) || !tri.some(j => distance(j) < 0)) {
        triangles.push(...tri)
        continue
      }
      for (const sign of [1,-1]) {
        const polygon = []
        for (let j = 0; j < 3; j++) {
          const a = tri[j], b = tri[(j+1)%3]
          if (sign*distance(a) >= 0) polygon.push(a)
          if (distance(a)*distance(b) < 0) polygon.push(crossing(a,b))
        }
        for (let j = 2; j < polygon.length; j++) triangles.push(polygon[0],polygon[j-1],polygon[j])
      }
    }
    mesh.indices = triangles
    if (mesh.walls) {
      const walls = []
      for (let i = 0; i < mesh.walls.length; i += 2) {
        const a = mesh.walls[i], b = mesh.walls[i+1]
        walls.push(a)
        if (distance(a)*distance(b) < 0) walls.push(crossing(a,b),crossing(a,b))
        walls.push(b)
      }
      mesh.walls = walls
    }
  }
  mesh.vertices = Float64Array.from(vertices)
  mesh.indices = Uint32Array.from(mesh.indices)
  if (mesh.walls) mesh.walls = Uint32Array.from(mesh.walls)
}
