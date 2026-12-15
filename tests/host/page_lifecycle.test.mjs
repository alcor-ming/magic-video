import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createPage} from '../../web/stage3d-core/pages/page.mjs'

const measure = {measureText:source=>({width:source.length*30,actualBoundingBoxLeft:0,
  actualBoundingBoxRight:source.length*30,actualBoundingBoxAscent:60,actualBoundingBoxDescent:20})}
const handles = {measure}
const inputs = {family:'Paper',fonts:['local'],offset:-200,frames:60,instanceId:'demo',reserved:[],beats:[]}
const pool = {borrow:state=>state}

test('prepared range, cancellation, fixed view, per-instance keys and physical card timing',async()=>{
  const actions = ['draw','place','stamp','sweep']
  const beats = actions.map((action,i)=>({action,beatId:action,cardId:'tag',span:[200+i*10,206+i*10],
    anchor:200+i*10,screenIds:['demo'],...(i===2 && {readWindow:[226,230],evidenceRefs:['original']})}))
  const page = createPage({type:'desk-machine',mode:'drawer',strips:[{id:'tag',text:'A'}],
    events:actions.map(action=>({action,beatId:action,target:'tag'}))},{...inputs,beats},pool)
  await assert.rejects(page.prepare(handles,[0,44],AbortSignal.abort()),/abort/i)
  assert.throws(()=>page.textureFrame(12),/not prepared/)
  await page.prepare(handles,[0,44])
  assert.throws(()=>page.textureFrame(44),/not prepared/)
  assert.throws(()=>page.textureFrame(5,'other'),/view/)
  const stamped = page.evaluate(27)
  const text = stamped.texts.find(t=>t.textId==='tag')
  assert.deepEqual(text.span,[26,30])
  assert.equal(text.readIntent,'required')
  assert.deepEqual(stamped.evidenceRefs,['original'])
  assert.equal(page.evaluate(21).texts.at(-1).readIntent,'illustrative')
  assert.notDeepEqual(page.evaluate(35).transforms,page.evaluate(3).transforms)
  assert.deepEqual(page.textureFrame(27),stamped)
  page.dispose()
  page.dispose()
  assert.throws(()=>page.evaluate(3),/not prepared/)
})

test('morph and input events consume compiled beat offsets, never replay prior seeks',async()=>{
  const key = {beatId:'word',screenIds:['demo'],anchor:214,span:[214,215]}
  const spec = {type:'blueprint-board',nodes:[{id:'x',text:'X',keys:[
    {frame:0,bounds:[400,400,300,120]},{beatId:'word',bounds:[1200,400,400,140]}]}]}
  const model = createPage(spec,{...inputs,beats:[{...key,action:'morph'}]},pool)
  await model.prepare(handles,[0,30])
  assert.deepEqual(model.evaluate(14).transforms[0].bounds,[1200,400,400,140])
  assert.deepEqual(model.evaluate(7).transforms[0].bounds,[800,400,350,130])
  const sim = createPage({type:'sim-ui',nodes:[{id:'field',text:'OLD',kind:'input',bounds:[600,400,500,120]}],
    events:[{beatId:'word',action:'input',text:'NEW',target:'field'}]},{...inputs,beats:[{...key,action:'input'}]},pool)
  await sim.prepare(handles,[0,30])
  assert.equal(sim.evaluate(14).texts.at(-1).source,'NEW')
  assert.equal(sim.evaluate(13).texts.at(-1).source,'OLD')
})
