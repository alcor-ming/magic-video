export function createContext(THREE, RoundedBoxGeometry, gl, models) {
  const renderers = new Set()
  const contexts = new Set()
  const constructors = [THREE.Mesh, THREE.BufferGeometry, THREE.WebGLRenderer]
  const context = Object.freeze({
    THREE, models,
    rounded: (...args) => new RoundedBoxGeometry(...args),
    renderer() {
      if (renderers.size) throw Error('second renderer forbidden')
      const renderer = new THREE.WebGLRenderer({ context: gl, canvas: gl.canvas, antialias: true, alpha: false })
      renderers.add(renderer)
      contexts.add(renderer.getContext())
      return renderer
    }
  })
  return { context, verify(stage) {
    if (stage.THREE !== THREE || !constructors.every((item, index) => item === stage.constructors[index]) ||
        !(RoundedBoxGeometry.prototype instanceof THREE.BufferGeometry) ||
        !renderers.has(stage.renderer) || !contexts.has(gl) || contexts.size !== 1 || renderers.size !== 1 ||
        !(gl instanceof WebGL2RenderingContext) || gl.isContextLost()) throw Error('Three identity or context violation')
    return { namespace: true, constructors: true, contexts: contexts.size, renderers: renderers.size, revision: THREE.REVISION }
  } }
}
