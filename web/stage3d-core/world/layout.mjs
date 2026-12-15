export function frustumAt(THREE,camera,z) {
  const corners = new THREE.Box3()
  for (const x of [-1,1]) for (const y of [-1,1]) {
    const ray = new THREE.Vector3(x,y,0).unproject(camera).sub(camera.position)
    const distance = (z-camera.position.z)/ray.z
    if (!Number.isFinite(distance) || distance <= 0) throw Error('layer behind camera z='+z)
    corners.expandByPoint(ray.multiplyScalar(distance).add(camera.position))
  }
  return corners
}

export function coverAt(THREE,camera,z,ratio,scale,offset,corners = frustumAt(THREE,camera,z)) {
  const size = corners.getSize(new THREE.Vector3())
  const height = Math.max(size.y,size.x/ratio)
  const center = corners.getCenter(new THREE.Vector3())
  center.x += offset[0]
  center.y += offset[1]
  center.z = z
  return { center, size:[height*ratio*(scale[0] ?? scale),height*(scale[1] ?? scale),1] }
}

export function parallaxAt(center,eye,origin,k = 1) {
  const position = center.clone()
  position.x += (eye[0]-origin[0])*(1-k)
  position.y += (eye[1]-origin[1])*(1-k)
  return position
}
