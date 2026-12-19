import assert from 'node:assert/strict'
import {test} from 'node:test'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {withModules} from '../../distribution/runtime/recipe.mjs'
import {evaluateFrame,globalFrame,stageTime} from '../../web/stage3d-core/evaluate/frame.mjs'
import {sight,rigPose,lensCurve,clipBounds} from '../../web/stage3d-core/camera/space-rig.mjs'
import {frameCamera,paperCamera,projectLens} from '../../web/stage3d-core/camera/optics.mjs'
import {homography,screenProjection} from '../../web/stage3d-core/inspect/screen.mjs'
import {checkEdges,sweep} from '../../web/stage3d-core/inspect/sweep.mjs'
import {parallaxAt} from '../../web/stage3d-core/world/layout.mjs'
import {spatialFixture} from '../host/space_fixture.mjs'
import {flatScreen,flatScreenView} from '../../web/stage3d-core/world/flat-screen.mjs'
import {preparePaperBundle} from '../../web/stage3d-core/compile/node.mjs'
import {unpackPaper} from '../../web/stage3d-core/compile/wire.mjs'

const T=await withModules(dir=>import(pathToFileURL(join(dir,'three/build/three.module.js'))))
const {plan}=spatialFixture()
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,[a,b].join(' vs '))

test('monotone logarithmic dolly zoom, level horizon, sight and dynamic clipping',()=>{
  const knots=[3,4,4,120,5,3].map((fov,i)=>({fov,W:1/fov,frame:[0,3,4,9,90,91][i]}))
  for (const key of ['W','fov']) {
    const sample=lensCurve(knots,key)
    for (let i=1;i<knots.length;i++) {
      const a=knots[i-1], b=knots[i]
      for (let k=0;k<=100;k++) {
        const v=sample(a.frame+(b.frame-a.frame)*k/100)
        assert.ok(v>=Math.min(a[key],b[key]) && v<=Math.max(a[key],b[key]))
      }
    }
  }
  const camera=new T.PerspectiveCamera(32,16/9,.01,100)
  const pose=rigPose({W:8,fov:60,aim:[1,2,3],shift:.4,yaw:27})
  near(pose.D,4/Math.tan(Math.PI/6))
  frameCamera(camera,{camera:{...pose,up:[.4,1,0]}},pose.aim)
  frameCamera(camera,{camera:pose},pose.aim)
  assert.deepEqual(camera.up.toArray(),[0,1,0])
  near(camera.getWorldDirection(new T.Vector3()).y,0)
  for (const z of [2,8,15]) {
    const {position,scale}=sight(pose,.14*1920,.66*1080,z)
    const point=new T.Vector3(...position).project(camera)
    near(point.x,-.72); near(point.y,-.32); near(scale,z/pose.D)
  }
  const scene=new T.Scene(), wall=new T.Mesh(new T.BoxGeometry())
  wall.position.fromArray(sight(pose,960,540,12).position)
  scene.add(wall)
  clipBounds(T,camera,scene)
  assert.ok(camera.far>12 && camera.far<14 && camera.near>0)
  wall.geometry.dispose(); wall.material.dispose()
})

test('camera basis rejects degenerate views before lookAt and paper shot framing',()=>{
  const camera=new T.PerspectiveCamera(32,16/9,.01,100)
  const eye=[0,1.3,3.4], aim=[0,1.3,-1.5]
  const apply=(up,position=eye)=>frameCamera(camera,{camera:{eye:position,aim,up,fovY:32}},aim)
  near(apply([0,.00011,10]),4.9)
  for (const up of [[0,0,0],[0,0,1],[0,0,-1],[0,1e-9,0],[0,.0001,10],[0,Infinity,0]]) {
    assert.throws(()=>apply(up),/invalid camera/)
  }
  for (const position of [aim,[0,1.3,-1.5+1e-10],[NaN,0,0]]) {
    assert.throws(()=>apply(undefined,position),/invalid camera/)
  }
  const shot={frame:0,lead:'a'}
  const p={camera:[{eye,aim:'a.focus',up:[0,0,1]}],stage:{paper:{shots:[shot]}}}
  const state={camera:{eye,aim},paper:{shot},anchors:{'a.focus':aim}}
  assert.throws(()=>paperCamera(T,camera,p,state,new Map()),/invalid camera up/)
})

test('hold prefix, nested pivot, speech clock, optional pre/post-roll and reverse stage motion',()=>{
  const stage={hold:[[3,10],[14,20]],prefix:[0,7,13]}
  assert.deepEqual([0,3,9,10,11,14,19,20,23].map(n=>stageTime(stage,n)),[0,3,3,3,4,7,7,7,10])
  assert.deepEqual([0,2,3,6,7,10,11].map(s=>globalFrame(stage,s,24)),[0,2,10,13,20,23,23])
  for (let s=0;s<=10;s++) assert.equal(stageTime(stage,globalFrame(stage,s,24)),s)
  assert.equal(globalFrame({},9,10),9)
  assert.equal(globalFrame(stage,7,20),19)
  const p=structuredClone(plan)
  const {nodes,actions,paper}=p.stage
  nodes.find(n=>n.id==='pc').pivots.socket=[.1,0,0]
  nodes.push({id:'tip',asset:'stand',parent:'pc.socket',at:[.2,0,0],pivots:{end:[0,0,.1]}})
  actions['pc.move']={span:[100,140],delta:[1,0,0],after:'hold'}
  paper.voiced=[{node:'a',span:[150,168],mouth:2}]
  paper.lightKeys=[{frame:150,duration:5,from:{},to:{a:1}}]
  paper.actors.a.blinks=[{span:[154,156],level:1}]
  p.edit.at(-1).via.path.postrollFrames=2
  const f=n=>evaluateFrame(p,n)
  assert.deepEqual([120,155,180,299,300,347,348,349].map(n=>f(n).stageFrame),[120,120,120,120,120,120,120,121])
  assert.equal(f(155).paper.actors.a.face.mouth,2)
  assert.equal(f(155).paper.actors.a.face.blink,1)
  assert.equal(f(155).paper.active,1)
  assert.equal(f(179).paper.actors.a.face.mouth,0)
  assert.equal(f(155).paper.actors.a.roll,f(179).paper.actors.a.roll)
  assert.equal(f(155).actions['pc.move'][0],.5)
  assert.ok(f(349).actions['pc.move'][0]>.5)
  assert.deepEqual([166,167,178,179,300,301,309].map(n=>f(n).transition.localFrame),[0,0,11,12,59,60,61])
  const s=f(179), matrix=new T.Matrix4().fromArray(s.boards.pc.base)
  const end=new T.Vector3(.3,0,.1).applyMatrix4(matrix)
  near(end.distanceTo(new T.Vector3(...s.anchors['tip.end'])),0)
  assert.deepEqual(s.boards.pc,f(300).boards.pc)
  p.stage.boards.pc.flipX=true
  const reflected=f(179).boards.pc
  assert.ok(new T.Matrix4().fromArray(reflected.lid).determinant()<0)
  assert.deepEqual(reflected.surfaces.screen.N,s.boards.pc.surfaces.screen.N)
  assert.deepEqual(reflected.surfaces.screen.corners,s.boards.pc.surfaces.screen.corners)
  assert.deepEqual(f(120).boards.pc,f(347).boards.pc)
})

test('projective inverse roundtrip, singular quadrilateral, near clipping and back face',()=>{
  const Q=[[40,70],[300,0],[250,420],[140,300]]
  const H=new T.Matrix3().set(...homography(Q))
  for (const [i,uv] of [[0,0],[1,0],[1,1],[0,1]].entries()) {
    const v=new T.Vector3(...uv,1).applyMatrix3(H)
    near(v.x/v.z,Q[i][0]); near(v.y/v.z,Q[i][1])
    v.applyMatrix3(H.clone().invert())
    near(v.x/v.z,uv[0]); near(v.y/v.z,uv[1])
  }
  assert.equal(homography([[0,0],[0,1],[0,2],[0,3]]),null)
  const camera=new T.PerspectiveCamera(32,16/9,.01,100)
  const s=evaluateFrame(plan,120)
  frameCamera(camera,s,s.camera.aim)
  assert.equal(screenProjection(T,camera,s,plan).H,null)
  camera.near=3.6
  assert.throws(()=>screenProjection(T,camera,s,plan),/clipping/)
})

test('actual parallax UV and alpha holes, swept eye and near corners block passage',()=>{
  const camera=new T.PerspectiveCamera(45,1,.1,100)
  const mesh=new T.Mesh(new T.PlaneGeometry())
  const alpha={width:64,height:64,data:new Uint8Array(4096).fill(255)}
  const bg=[{mesh,layer:{role:'bg'},alpha}]
  const scene=new T.Scene()
  scene.add(mesh)
  mesh.scale.set(5,5,1)
  camera.position.z=4
  camera.updateMatrixWorld()
  scene.updateMatrixWorld()
  const check=()=>checkEdges(T,camera,bg,{width:64,height:64})
  check()
  mesh.position.copy(parallaxAt(new T.Vector3(),[4,0,4],[0,0,4],.3))
  mesh.updateMatrixWorld()
  assert.throws(check,/uncovered/)
  mesh.position.set(0,0,0)
  mesh.updateMatrixWorld()
  alpha.data[32*64+53]=0
  assert.throws(check,/uncovered/)
  alpha.data.fill(255)
  const obstacle=new T.Mesh(new T.BoxGeometry(.02,.03,.01))
  scene.add(obstacle)
  for (const [name,x,z] of [['desk',0,3.95],['wall',0,3.8],['actor',.04,3.9],['prop',-.04,3.9]]) {
    obstacle.name=name
    obstacle.position.set(x,0,z)
    assert.throws(()=>sweep(T,plan,scene,camera,bg,state=>{
      camera.position.z=state.n===75 ? 4 : 3.7
      camera.updateMatrixWorld()
      projectLens(camera)
      scene.updateMatrixWorld()
      for (const m of scene.children) m.geometry.computeBoundingBox()
    }),new RegExp('collision.*'+name))
  }
  for (const m of scene.children) {m.geometry.dispose(); m.material.dispose()}
})

test('flat board uses only planar meshes, receiver height and a normal-axis camera',async()=>{
  const {plan,pack} = spatialFixture({flat:true})
  const spec = pack.resources.props.device
  const packet = await preparePaperBundle(plan,pack)
  const prepared = unpackPaper(packet,packet.key,data=>Buffer.from(data,'base64'))
  assert.equal(prepared.images[spec.uri].width,480)
  assert.equal(plan.stage.boards.pc.receiverY,1)
  assert.equal(plan.stage.boards.pc.uri,undefined)
  const material = new T.MeshBasicMaterial()
  const image = prepared.images[spec.uri]
  const figure = flatScreen(T,'pc',spec,image,()=>material)
  assert.equal(figure.groups.length,1)
  const [group] = figure.groups
  assert.deepEqual(group.children.map(mesh=>mesh.geometry.type),['PlaneGeometry','PlaneGeometry'])
  assert.equal(group.children[0].userData.carrier,'pc.screen')
  assert.equal(group.children[1].position.z,.001)
  assert.equal(group.children[1].customDepthMaterial.alphaTest,.5)
  assert.equal(flatScreenView(evaluateFrame(plan,119).camera,evaluateFrame(plan,119),plan.stage.boards),null)
  const resting = evaluateFrame(plan,119).boards.pc
  assert.equal(resting.lid,undefined)
  let depth = Infinity
  for (const n of [...Array.from({length:60},(_,i)=>i+120),...Array.from({length:48},(_,i)=>i+300)]) {
    const state = evaluateFrame(plan,n)
    assert.deepEqual(state.boards.pc,resting)
    const {C,U,N} = resting.surfaces.screen
    const view = flatScreenView(state.camera,state,plan.stage.boards)
    assert.deepEqual(view.aim,C)
    assert.deepEqual(view.up,U)
    for (let i=0;i<3;i++) near(view.eye[i]-view.aim[i],N[i]*view.D)
    assert.ok(n<=179 ? view.D<=depth : view.D>=depth)
    depth = view.D
    if (n===179 || n===300) near(view.D,.486/(2*Math.tan(view.fovY*Math.PI/360)))
  }
  const state = evaluateFrame(plan,150)
  figure.update(state)
  assert.equal(figure.sheet.anchors[0].clone().applyMatrix4(group.matrixWorld).y,1)
  assert.equal(Math.min(...figure.body.map(p=>p.y)),1)
  assert.equal(Math.max(...figure.body.map(p=>p.y)),1.56)
  figure.dispose()
  delete spec.uri
  const bare = flatScreen(T,'pc',spec,undefined,()=>material)
  assert.equal(bare.groups[0].children.length,2)
  assert.equal(bare.groups[0].children[1].position.z,-.001)
  bare.update(state)
  assert.equal(Math.min(...bare.body.map(p=>p.y)),1)
  bare.dispose()
  const barePacket = await preparePaperBundle(plan,pack)
  assert.equal(Object.keys(barePacket.table.images).length,Object.keys(prepared.images).length-1)
  material.dispose()

  const pc = plan.stage.boards.pc
  pc.restYawDeg = 25
  pc.flipX = true
  pc.surfaces.screen.center[0] = .04
  const mirrored = evaluateFrame(plan,150).boards.pc
  assert.equal(mirrored.yaw,25)
  assert.ok(new T.Matrix4().fromArray(mirrored.base).determinant()<0)
  const {C,R,N} = mirrored.surfaces.screen
  near(N[0],Math.sin(25*Math.PI/180))
  near(R[0],Math.cos(25*Math.PI/180))
  near(C[0],-.04*R[0])
  plan.edit[2].via.path = {mode:'pivot',baseDeltaDeg:-25}
  assert.equal(evaluateFrame(plan,179).boards.pc.yaw,0)
  plan.edit[2].via.path = {mode:'pivot',yawDeg:10}
  assert.equal(evaluateFrame(plan,179).boards.pc.yaw,25)
})
