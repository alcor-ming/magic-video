export function register(context) {
  const { THREE, rounded } = context
  const renderer = context.renderer()
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(32, 16 / 9, .1, 36)
  const amber = 0xe99e51
  const ink = 0x302438
  const skin = 0xffd4a8
  const red = 0xc64232
  const jade = 0x196963
  function mesh(parent, geometry, color, position) {
    const object = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: .9 }))
    object.position.set(...position)
    parent.add(object)
    return object
  }
  function box(parent, size, color, ...position) {
    return mesh(parent, new THREE.BoxGeometry(...size), color, position)
  }
  function oval(parent, size, color, ...position) {
    const object = mesh(parent, new THREE.SphereGeometry(1, 36, 24), color, position)
    object.scale.set(...size)
    return object
  }
  function disk(parent, radius, height, color, ...position) {
    return mesh(parent, new THREE.CylinderGeometry(radius, radius, height, 64), color, position)
  }
  const host = new THREE.Group()
  const lamp = new THREE.Group()
  scene.add(host, lamp)
  const sky = box(scene, [28, 16, .1], 0xfadfa5, 0, 2, -7)
  const sun = oval(scene, [1.32, 1.32, .1], 0xffedb8, -5, 2.6, -6.6)
  for (let index = 0; index < 9; index++) {
    oval(scene, [2.6, 1 + (index % 3) * .36, .12], index % 2 ? 0x5e9e8f : 0x357978,
      index * 2.4 - 11, -.4, -6 + index * .09)
  }
  for (let index = -5; index <= 5; index++) {
    box(scene, [.08, 9, .14], 0x783931, index * 1.65, 1, -4)
    box(scene, [.025, 9, .08], amber, index * 1.65 + .11, 1, -4)
  }
  for (const row of [0, .2, 3.28, 3.46]) box(scene, [22, .08, .1], 0x602932, 0, row, -3.92)
  for (const side of [-1, 1]) {
    for (let fold = 0; fold < 6; fold++) {
      oval(scene, [.55, 5, .24], fold % 2 ? 0x87303b : 0xa23b38,
        side * (3.48 + fold * .44) - .95, 2.6, -1.3 + fold * .09)
    }
  }
  box(scene, [24, .12, 14], 0x452339, 0, -.4, -1)
  disk(scene, 2.22, .32, 0x713636, 0, -.18, 0)
  disk(scene, 2.24, .045, amber, 0, -.06, 0)
  disk(scene, 2.22, .02, 0xbc7349, 0, -.01, 0)
  for (const side of [-1, 1]) {
    oval(host, [.13, .064, .16], ink, side * .14, .065, .04)
    box(host, [.16, .38, .08], ink, side * .14, .28, 0)
  }
  mesh(host, rounded(.66, .82, .17, 4, .08), jade, [0, .75, 0])
  box(host, [.66, .064, .19], amber, 0, .65, .01)
  for (const side of [-1, 1]) {
    box(host, [.078, .39, .045], 0xffe5b2, side * .092, .987, .1).rotation.z = side * -.5
  }
  mesh(host, rounded(.21, .69, .16, 3, .078), jade, [-.378, .798, 0]).rotation.z = -.29
  oval(host, [.085, .104, .076], skin, -.48, .45, .04)
  const arm = mesh(host, rounded(1, .18, .16, 3, .07), jade, [0, 0, 0])
  const hand = oval(scene, [.088, .085, .085], skin, 0, 0, 0)
  oval(host, [.435, .459, .112], ink, 0, 1.5, -.025)
  oval(host, [.214, .21, .118], ink, -.23, 1.89, -.045)
  oval(host, [.085, .078, .06], red, -.346, 1.816, .123)
  oval(host, [.037, .037, .024], amber, -.346, 1.816, .174)
  const face = oval(host, [.353, .332, .093], skin, 0, 1.434, .074)
  for (const side of [-1, 1]) {
    oval(host, [.052, .081, .034], ink, side * .139, 1.445, .166)
    oval(host, [.016, .021, .014], 0xfffaf0, side * .139 + .016, 1.47, .194)
    oval(host, [.062, .031, .018], 0xef8767, side * .232, 1.347, .148)
    oval(host, [.23, .083, .078], ink, side * .17, 1.705, .12).rotation.z = side * -.34
  }
  mesh(host, new THREE.TorusGeometry(.06, .011, 8, 24, Math.PI), 0xa33029, [0, 1.337, .18]).rotation.z = Math.PI
  const shade = oval(lamp, [.34, .292, .245], red, 0, 0, 0)
  for (let index = -3; index <= 3; index++) {
    const rib = mesh(lamp, new THREE.TorusGeometry(1, .019, 8, 54), amber, [0, 0, 0])
    rib.scale.set(.342, .296, .25)
    rib.geometry.rotateY(index * .43)
  }
  for (const side of [-1, 1]) disk(lamp, .134, .062, amber, 0, side * .282, 0)
  disk(lamp, .011, .15, ink, 0, .375, 0)
  disk(lamp, .028, .216, red, 0, -.415, 0)
  const bulb = new THREE.PointLight(0xff9734, 0, 4)
  bulb.position.set(0, 0, .38)
  lamp.add(bulb)
  const ambient = new THREE.HemisphereLight(0xfff6de, 0xf0bed2, 1.5)
  const key = new THREE.DirectionalLight(0xfff1dc, 2)
  key.position.set(-2, 4, 5)
  scene.add(ambient, key)
  const palettes = [0xffde9d, 0xed894e, 0x294777].map(value => new THREE.Color(value))
  const shoulder = new THREE.Vector3(.25, 1.04, .02)
  const axis = new THREE.Vector3(1, 0, 0)
  const sight = new THREE.Raycaster()
  let disposed = false

  function render(state) {
    host.position.set(...state.positions.host)
    lamp.position.set(...state.positions.lamp)
    hand.position.set(...state.anchors['host.handR'])
    const reach = hand.position.clone().sub(host.position).sub(shoulder)
    arm.position.copy(shoulder).addScaledVector(reach, .5)
    arm.scale.x = reach.length()
    arm.quaternion.setFromUnitVectors(axis, reach.normalize())
    const [day, dusk, night] = state.lighting
    sky.material.color.setRGB(0, 0, 0)
    palettes.forEach((color, index) => sky.material.color.add(color.clone().multiplyScalar(state.lighting[index])))
    sun.material.emissive.setHex(0xffdf9b).multiplyScalar(.3 + night)
    key.intensity = day * 2.1 + dusk * 1.45 + night * .65
    ambient.intensity = day * 1.9 + dusk * 1.45 + night
    ambient.color.setHex(0xfff6de).lerp(new THREE.Color(0x99b6ff), night)
    bulb.intensity = state.actions['lamp.glow'] * 2.5
    shade.material.emissive.setHex(0xff6312).multiplyScalar(bulb.intensity)
    camera.position.set(...state.camera.eye)
    camera.lookAt(...state.camera.aim)
    camera.fov = state.camera.fovY
    camera.aspect = renderer.domElement.width / renderer.domElement.height
    camera.updateProjectionMatrix()
    renderer.render(scene, camera)
    const bounds = new THREE.Box3().setFromObject(face).applyMatrix4(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    const { min, max } = bounds
    const center = face.getWorldPosition(new THREE.Vector3())
    sight.set(camera.position, center.sub(camera.position).normalize())
    const first = sight.intersectObjects(scene.children, true)[0]
    return { face: [(1 + min.x) * 50, (1 - max.y) * 50, (max.x - min.x) * 50, (max.y - min.y) * 50],
      visible: first?.object === face && min.z > -1 && max.z < 1 && face.visible && host.visible }
  }
  function dispose() {
    if (disposed) return
    disposed = true
    scene.traverse(item => {
      item.geometry?.dispose()
      item.material?.dispose()
    })
    renderer.dispose()
  }
  return { THREE, constructors: [THREE.Mesh, THREE.BufferGeometry, THREE.WebGLRenderer], renderer, render, dispose }
}
