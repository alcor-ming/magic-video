export const swatches = [0x808080, 0xf3efe4, 0xffdeb2, 0x28223b, 0xd53943, 0x168580]
export const chartPoint = index => [-1.48 + index % 3 * .178, 1.01 - Math.floor(index / 3) * .195, .03]

export function theatre(THREE, ink) {
  const root = new THREE.Group(), lamp = new THREE.Group(), chart = new THREE.Group()
  root.add(lamp, chart)
  const jade = 0x225762, gold = 0xf2b759, wine = 0x662338, scarlet = 0xe53928
  const cube = new THREE.BoxGeometry(), circle = new THREE.CircleGeometry(1, 64)
  function piece(geometry, color, point, type = '', parent = root) {
    const mesh = new THREE.Mesh(geometry, ink(color, type))
    mesh.position.fromArray(point)
    mesh.castShadow = !['SKY','MOON','SCENERY','FLOOR'].includes(type)
    parent.add(mesh)
    return mesh
  }
  function box(point, size, color, type, parent) {
    const mesh = piece(cube, color, point, type, parent)
    mesh.scale.fromArray(size)
    return mesh
  }
  function disc(point, width, height, color, type = 'SCENERY', parent) {
    const mesh = piece(circle, color, point, type, parent)
    mesh.scale.set(width, height, 1)
    return mesh
  }
  function cut(points, point, color, type, parent, depth = .018) {
    const outline = new THREE.Shape(points.map(pair => new THREE.Vector2(...pair)))
    const geometry = new THREE.ExtrudeGeometry(outline, { depth, bevelEnabled: false })
    return piece(geometry, color, point, type, parent)
  }
  const sky = new THREE.CylinderGeometry(16, 16, 25, 96, 1, true, Math.PI * .5, Math.PI)
  const backdrop = piece(sky, 0x67b7c8, [0,1,0], 'SKY')
  backdrop.material.side = THREE.BackSide
  disc([2.19, 2.93, -12.1], .91, .91, 0xffef95, 'MOON')
  for (let index = 0; index < 17; index++) {
    const horizontal = Math.sin(index * 53.2) * 10
    const height = 1.5 + (index * .73) % 4.7
    const distance = -11.76 + .024 * index
    const radius = .21 + .13 * Math.cos(index * 3.7)
    disc([horizontal,height,distance], radius * 4, .053, 0xffe7b8)
    disc([horizontal + radius,height + .07,distance + .003], radius * 1.7, .10, 0xffe7b8)
  }
  for (const [layer,color] of [0x97c9bf,0x599fa0,0x276d78].entries()) {
    const ridge = [[-17,-5]]
    for (let index = 0; index <= 80; index++) {
      const horizontal = index * .42 - 16.8
      const peak = Math.abs(Math.sin(index * .198 + layer * 1.8)) ** 4
      ridge.push([horizontal, 1.55 - layer * .57 + peak * (1.24 + .32 * Math.sin(index * .44))
        + .14 * Math.sin(index * 2.4)])
    }
    ridge.push([17,-5])
    cut(ridge, [0,0,-10.8 + layer * 2.23], color, 'SCENERY')
  }
  for (const side of [-1,1]) {
    for (let tier = 0; tier < 3; tier++) {
      const center = side * 2.48, height = 1.08 + tier * .65, depth = -4.6 + side * .26 - tier * .045
      const size = .91 - tier * .17
      box([center,height - .32,depth],[size * 1.56,.67,.18],0xda7b51,'SCENERY')
      for (const post of [-1,0,1]) {
        box([center + post * size * .65,height - .32,depth + .118],[.09,.66,.06],wine,'SCENERY')
      }
      for (const offset of [-.32,.32]) {
        box([center + size * offset,height - .31,depth + .12],[.31 * size,.27,.03],gold,'MOON')
      }
      const roof = cut([[-1.4,.18],[-1.05,.12],[-.53,.28],[0,.55],[.53,.28],[1.05,.12],[1.4,.18],
        [1.16,-.04],[.7,-.11],[-.7,-.11],[-1.16,-.04]], [center,height,depth + .14],jade,'SCENERY')
      roof.scale.x = size
      box([center,height - .094,depth + .17],[size * 1.65,.032,.043],gold,'SCENERY')
    }
    for (let fold = 0; fold < 7; fold++) {
      const slab = box([side * (2.72 + fold * .44),.38,-3.46],[.5,2.1,.04],
        fold % 2 ? 0xc45238 : 0xff9762)
      slab.rotation.y = (fold % 2 ? 1 : -1) * .49
    }
    const outer = side * 3.47
    box([outer,1.45,-2.76],[.19,6.6,.18],wine)
    box([outer - side * .105,1.45,-2.65],[.023,6.6,.023],gold)
    for (let fold = 0; fold < 9; fold++) {
      const edge = side * (.855 + fold * .131)
      const curtain = cut([[0,3.1],[.22,3.1],[.38,-.45],[0,-.47],[.095,.35],[.14,.82],[.13,1.21],
        [.093,1.53],[.022,1.86],[-.11,2.27]], [edge,0,2.64 + .077 * Math.sin(fold * 2.6)],
      [0xc42533,0x86122d,0xf45036][fold % 3], 'SCENERY')
      curtain.scale.x = side
      if (!fold) {
        const trim = cut([[0,3.1],[.022,3.1],[-.088,2.27],[.044,1.86],[.115,1.53],[.152,1.21],
          [.162,.82],[.117,.35],[.022,-.47],[0,-.47],[.095,.35],[.14,.82],[.13,1.21],
          [.093,1.53],[.022,1.86],[-.11,2.27]], [edge,0,2.665],gold,'SCENERY')
        trim.scale.x = side
      }
    }
  }
  for (const top of [.21,.32,2.76,2.87,3.45]) box([0,top,-2.83],[8,.067,.103],wine)
  for (let post = -6; post <= 6; post++) {
    const horizontal = post * .62
    box([horizontal,3.16,-2.76],[.041,.57,.075],jade)
    box([horizontal,.016,-2.76],[.042,.59,.075],jade)
    for (const side of [-1,1]) {
      box([horizontal + .31, 3.16 + side * .107,-2.73],[.345,.032,.03],gold).rotation.z = side * .72
    }
  }
  for (const horizontal of [-1.79,1.92]) {
    box([horizontal,1.53,-2.86],[.052,2.48,.072],wine)
    box([horizontal + .072,1.53,-2.86],[.018,2.48,.072],gold)
  }
  for (const side of [-1,1]) {
    for (let panel = 0; panel < 4; panel++) {
      const center = side * (2.27 + panel * .32)
      box([center,1.17,-2.79],[.026,3.32,.05],jade)
      for (const height of [.55,2.52]) {
        box([center,height,-2.74],[.232,.232,.024],gold).rotation.z = Math.PI / 4
        box([center,height,-2.72],[.187,.187,.02],wine).rotation.z = Math.PI / 4
      }
    }
  }
  const branch = cut([[0,0],[1,.45],[1.55,.81],[2,.91],[1.58,.88],[1.28,.74],[1.42,1.28],
    [1.18,.66],[.66,.41],[.37,1.04],[.55,.35],[0,.19]],[-3.5,1.36,-2.54],wine)
  for (let blossom = 0; blossom < 17; blossom++) {
    const horizontal = blossom * .117, height = horizontal * .49 + .12 + .13 * Math.cos(blossom * 4)
    const size = .043 + .021 * Math.sin(blossom * 3.56)
    for (let petal = 0; petal < 5; petal++) {
      const angle = petal * 2 * Math.PI / 5
      disc([branch.position.x + horizontal + size * Math.sin(angle),1.36 + height + size * Math.cos(angle),
        -2.505 + blossom * .002 + petal * .00036], size * .84, size * .84, blossom % 2 ? 0xff9d89 : 0xf45354)
    }
    disc([branch.position.x + horizontal,1.36 + height,-2.501 + blossom * .002],size * .53,size * .53,gold)
  }
  box([0,-.36,0],[30,.1,24],0x563037)
  for (const [radius, level, height, color] of [[2.22,-.165,.298,wine],[2.224,-.09,.045,gold],
    [2.213,-.011,.022,0xf7b578]]) {
    piece(new THREE.CylinderGeometry(radius,radius,height,120),color,[0,level,0],'FLOOR')
  }
  for (const radius of [1.76,1.81,2.08]) {
    piece(new THREE.RingGeometry(radius,radius + .016,128),0xa64737,[0,.0008,0],'FLOOR').rotation.x = -Math.PI / 2
  }
  for (const [index, color] of swatches.entries()) {
    box(chartPoint(index),[.16,.176,.004],color,'CHART',chart)
  }
  box([-1.302,.912,.015],[.59,.419,.014],0x3d2739,'',chart)
  const shell = Array.from({ length: 64 }, (_, index) => {
    const angle = 2 * Math.PI * index / 64
    return [.192 * Math.cos(angle),.172 * Math.sin(angle)]
  })
  cut(shell,[0,0,-.002],scarlet,'LANTERN',lamp,.004)
  for (const side of [-1,1]) {
    box([side * .044,.221,0],[.007,.15,.004],gold,'',lamp).rotation.z = side * .68
    box([0,side * .154,.006],[.218,.041,.007],jade,'',lamp)
    box([0,side * .152,.011],[.199,.009,.004],gold,'',lamp)
    disc([side * .135,.021,.006],.014,.016,gold,'',lamp)
  }
  box([0,-.201,0],[.012,.062,.004],gold,'',lamp)
  disc([0,-.217,.008],.025,.025,gold,'',lamp)
  cut([[-.019,-.229],[.019,-.229],[.043,-.334],[-.049,-.334]], [0,0,0],scarlet,'',lamp,.004)
  box([0,-.072,.008],[.022,.09,.005],wine,'',lamp)
  cut([[-.047,-.018],[-.045,.015],[-.003,.087],[.024,.024],[.037,.044],[.049,.002],
    [.038,-.031],[0,-.048]], [0,0,.013],0xffc351,'FLAME',lamp,.004)
  return { root, lamp, chart }
}
