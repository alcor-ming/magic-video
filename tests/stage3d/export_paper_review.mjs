import assert from 'node:assert/strict'
import { mkdirSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { withBrowser } from '../../web/host/cdp.mjs'
import { channels } from '../../web/stage3d-core/inspect/channels.mjs'
import { paperBuild,png } from './paper_fixture.mjs'
import { contactSheet } from './sheet.mjs'
import { decodeFrame } from '../performance/delivery.mjs'
import { lab,delta00,rank,luminance } from './photometry.mjs'

const width=1920,height=1080
const pixels = (data,x,y)=>Array.from(data.subarray(4*(y*width+x),4*(y*width+x)+3))
const roi = ([x,y,w,h])=>[Math.ceil(x*width/100),Math.ceil(y*height/100),
  Math.floor((x+w)*width/100),Math.floor((y+h)*height/100)]

export async function capture(session,n,options={}) {
  const shot = await session.capture(n,options)
  const projection = shot.state.projection
  if (projection?.rgba) {
    const data = Buffer.from(projection.rgba,'base64')
    delete projection.rgba
    assert.equal(data.length,width*height*4)
    shot.png = png(width,height,data)
    shot.rgba = data
  } else shot.rgba=decodeFrame(shot.png)
  return shot
}

export function measure(output,albedo) {
  const {chart,actors} = output.state.projection
  const difference = Buffer.alloc(width*height*4)
  const groups = {}
  function sample(name,[l,t,r,b],reference) {
    const values = groups[name] ??= []
    const count = values.length
    for (let y=t; y<b; y++) for (let x=l; x<r; x++) {
      const expected=reference ?? lab(pixels(albedo.rgba,x,y))
      const delta=delta00(expected,lab(pixels(output.rgba,x,y)))
      values.push(delta)
      difference.set([Math.min(255,Math.round(delta*32)),32,22,255],4*(y*width+x))
    }
    assert.equal(values.length-count,(r-l)*(b-t))
  }
  for (const {x,y,color} of chart) {
    const u=Math.round(x),v=Math.round(y)
    sample('chart',[u-24,v-24,u+24,v+24],lab([color>>16,(color>>8)&255,color&255]))
  }
  for (const actor of actors) sample(actor.id,roi(actor.faceRect))
  assert.equal(groups.chart.length,13824)
  assert.equal(actors.length,2)
  const metrics=Object.fromEntries(Object.entries(groups).map(([key,values])=>[key,{
    pixels:values.length,coverage:1,median:rank(values,.5),p95:rank(values,.95),max:rank(values,1)}]))
  return {metrics,difference}
}

export function fixed(build,preset='day') {
  const plan=structuredClone(build.plan)
  const shot=plan.stage.paper.shots.find(s=>s.preset==='full')
  plan.camera=[plan.camera.find(key=>key.frame===shot.frame)]
  plan.camera[0].frame=0
  plan.stage.paper.shots=[{...shot,frame:0}]
  plan.lighting=[{frame:0,preset}]
  return plan
}

function eyes(shot) {
  return shot.state.projection.actors.map(({id,eyeRect})=>{
    const [l,t,r,b]=roi(eyeRect),values=[]
    for (let y=t;y<b;y++) for (let x=l;x<r;x++) values.push(luminance(pixels(shot.rgba,x,y)))
    return {id,median:rank(values,.5),contrast:(rank(values,.95)+.05)/(rank(values,.1)+.05)}
  })
}

function crop(shot) {
  const w=880,h=560,bytes=Buffer.alloc(w*h*4)
  for (let j=0; j<h; j++) {
    const first=4*((260+j)*width+520)
    bytes.set(shot.rgba.subarray(first,first+4*w),j*w*4)
  }
  return png(w,h,bytes)
}

async function review(out) {
  mkdirSync(out)
  const build = await paperBuild()
  const report={graph:Object.keys(build.meta.inputs),deltaE00:{},moods:{},cuts:{},motion:[],edges:[],humanReview:'pending'}
  const save=(name,data)=>writeFileSync(join(out,name),data)
  const aovs=[],lights=[],edges=[],cuts=[],handoff=[]
  const add = (list,label,subtitle,data)=>{
    save(label+'.png',data)
    list.push({label,subtitle,png:data})
  }
  try {
    await withBrowser(async open=>{
      for (const preset of ['day','dusk','night']) {
        const plan=fixed(build,preset)
        await open(build.code,plan,{bundle:build.pack,inspection:true},async session=>{
          const info=report.moods[preset]={initial:session.initial,gpu:session.evidence}
          for (const name of Object.keys(channels)) {
            const shot=await capture(session,60,{inspect:name})
            add(aovs,preset+'-'+name,'n60 · final · 4× RGBA16F',shot.png)
            if (name==='final') {
              info.projection=shot.state.projection
              info.eyes=eyes(shot)
              assert.deepEqual(shot.rgba,(await capture(session,60)).rgba)
            }
          }
          for (const enabled of [false,true]) {
            const key=enabled?'on':'off'
            const comparison={speakerLight:enabled}
            const shot=await capture(session,60,{comparison})
            info[key]={eyes:eyes(shot),weights:enabled ? shot.state.paper.weights : {}}
            add(lights,preset+'-'+key,'n60 · '+JSON.stringify(info[key].weights),shot.png)
            if (preset==='day') {
              const options={comparison,calibration:true}
              const calibrated=await capture(session,60,options)
              const reference=await capture(session,60,{...options,inspect:'albedo'})
              const {metrics,difference}=measure(calibrated,reference)
              report.deltaE00[key]=metrics
              report.calibration=calibrated.state.projection
              save('chart-'+key+'.png',calibrated.png)
              save('albedo-'+key+'.png',reference.png)
              save('delta-'+key+'.png',png(width,height,difference))
              console.log('J5',key,metrics)
            }
          }
          if (preset==='dusk') {
            const probes={}
            for (const inspect of ['direct','indirect']) {
              const rows=[]
              for (const speakerLight of [false,true]) {
                const shot=await capture(session,60,{inspect,calibration:true,
                  comparison:{speakerLight,linear:true,keyOnly:true}})
                rows.push(shot.state.projection.linear)
              }
              probes[inspect]={rows,ratios:Object.fromEntries(Object.keys(rows[0]).map(id=>
                [id,rows[1][id].rgb[0]/rows[0][id].rgb[0]]))}
            }
            report.probes={preset,...probes}
            assert.ok(Math.abs(probes.direct.ratios.a-1.08)<.002)
            assert.ok(Math.abs(probes.direct.ratios.b-.62)<.002)
            assert.ok(Math.abs(probes.indirect.ratios.background-.85)<.002)
            console.log('linear',JSON.stringify(probes.direct.ratios))
          }
          if (preset==='night') {
            await contactSheet(session,join(out,'aov-27.png'),'PAPER / 9 AOVs · review-only',aovs,3)
            await contactSheet(session,join(out,'speaker.png'),'SPEAKER LIGHT / OFF + ON · review-only',lights,2)
          }
        })
      }
      for (const thickness of [.002,.0035,.005]) {
        const bundle=structuredClone(build.pack), plan=structuredClone(build.plan)
        bundle.resources.props.card.thickness=thickness
        plan.stage.paper.shots=[]
        plan.stage.paper.voiced=[]
        plan.stage.paper.lightKeys=[]
        plan.camera=[{frame:0,eye:[0,1.245,1.55],aim:'sign.center',fovY:28}]
        await open(build.code,plan,{bundle,inspection:true},async session=>{
          for (const n of [120,128,132,144]) {
            const shot=await capture(session,n,{inspect:'albedo'})
            const angle=shot.state.paper.props.sign.flipY*180/Math.PI
            add(edges,'cut-'+thickness*1000+'mm-'+n,angle.toFixed(1)+'° · 880×560 crop',crop(shot))
            report.edges.push({thickness,n,angle,projection:shot.state.projection})
          }
          if (thickness===.005) await contactSheet(session,join(out,'edges.png'),'DUPLEX / review-only',edges,4)
        })
      }
      await build.open(open,{inspection:true},async s=>{
        for (const n of [0,209,210,269,270,359]) {
          const shot=await capture(s,n)
          add(cuts,'cut-'+n,shot.state.primarySurface.kind,shot.png)
          report.cuts[n]=shot.state
        }
        await contactSheet(s,join(out,'cuts.png'),'CUTS / review-only',cuts,3)
        for (const n of [96,99,102]) {
          const shot=await capture(s,n)
          const {weights}=shot.state.paper
          add(handoff,'handoff-'+n,JSON.stringify(weights),shot.png)
        }
        await contactSheet(s,join(out,'handoff.png'),'HANDOFF / review-only',handoff,3)
        for (const contacts of [true,false]) {
          const shot=await capture(s,90,{comparison:{contacts}})
          save('contact-'+contacts+'.png',shot.png)
        }
        for (let n=0;n<360;n++) {
          const state=await s.evaluate(`bridge.seek(${n}).then(({sync,state})=>{bridge.confirm(sync);return state})`)
          report.motion.push({n,paper:state.paper,projection:state.projection,report:state.projectionReport})
        }
      })
    })
    assert.equal(aovs.length,27)
    for (const group of Object.values(report.deltaE00)) for (const item of Object.values(group)) {
      assert.ok(item.median<=3 && item.p95<=6,JSON.stringify(item))
    }
  } finally {
    save('paper-review.json',JSON.stringify(report)+'\n')
  }
}

// Separate comparisons keep the calibration camera and the original review set unchanged.
export async function compareStages(directory) {
  mkdirSync(directory)
  const build=await paperBuild()
  const plan=fixed(build,'dusk'), items=[]
  const report={}
  const put=(name,shot,subtitle)=>{
    const {png,state}=shot
    writeFileSync(join(directory,name+'.png'),png)
    report[name]=state.projection
    items.push({png,label:name,subtitle})
  }
  await withBrowser(async open=>{
    const source=build.pack
    const baked=structuredClone(source)
    const stage=baked.resources.stages.club
    stage.windowLight='baked'
    delete stage.window
    for (const [name,bundle] of [['projected',source],['baked',baked]]) {
      await open(build.code,plan,{bundle,inspection:true},async session=>{
        const shot=await capture(session,60)
        put(name,shot,'n60 · '+name)
        const volume=await capture(session,60,{inspect:'volumetric'})
        put(name+'-beam',volume,'volumetric × 6')
        const count=volume.rgba.reduce((sum,v,i)=>sum+Number(i%4!==3 && v>0),0)
        assert.equal(count>0,name==='projected')
        report[name].scatteredChannels=count
      })
    }
    const legacy=structuredClone(plan)
    const cam=report.projected.camera
    const lead=legacy.stage.nodes.find(node=>node.id==='a')
    lead.pivots.center=cam.aim.map((v,i)=>v-lead.at[i])
    legacy.camera=[{frame:0,eye:cam.eye,aim:'a.center',fovY:cam.fovY}]
    delete legacy.stage.type
    delete legacy.stage.paper
    const layered=structuredClone(baked)
    const config=layered.resources.stages.club
    config.type='layered-stage'
    for (const art of [...Object.values(layered.resources.actors),...Object.values(layered.resources.props)]) {
      art.height*=art.faceBox ? 800/760 : art.uri.endsWith('stand') ? 220/200 : 200/180
      art.paperBorder=art.paperThickness=0
    }
    await open(build.code,legacy,{bundle:layered},async session=>{
      put('layered',await capture(session,60),'same camera · layered-stage')
      await contactSheet(session,join(directory,'windows.png'),'WINDOW / review-only',items,2)
    })
  })
  writeFileSync(join(directory,'comparisons.json'),JSON.stringify(report,null,2)+'\n')
}

export async function riskCases(directory) {
  const build=await paperBuild()
  if (directory) mkdirSync(directory)
  const failures=[]
  await withBrowser(async open=>{
    for (const [frame,pattern] of [[0,/b \/ hook/],[240,/a \/ sign eye/],[420,/a \/ sign wave/],[600,/a \/ brand head/]]) {
      const plan=structuredClone(build.plan),bundle=structuredClone(build.pack)
      plan.frames=601
      plan.edit=[{span:[0,601],primarySurface:{kind:'Stage',stageId:'club'}}]
      plan.stage.paper.shots=[]
      const a=plan.stage.nodes.find(node=>node.id==='a')
      const y = frame===600 ? 1.02 : 1.36
      a.pivots.center=[1.95,y,0]
      plan.camera=[{eye:[0,y,5],frame:0,fovY:frame===600 ? 31 : 34,aim:'a.center'}]
      if (frame===240 || frame===420) {
        const sign=plan.stage.nodes.find(node=>node.id==='sign')
        sign.pivots.move=[0,0,0]
        plan.stage.actions['sign.move']={delta:frame===240 ? [-1.95,.59,.03] : [-1.54,-.18,.03],
          span:[frame-20,frame],after:'hold'}
      }
      if (frame===420) {
        const scale=2.5/760
        const pivot=[124*scale,322*scale,0]
        a.pivots.wave=pivot
        plan.stage.actions['a.wave']={delta:[.02,.01,0],span:[400,420],after:'hold'}
        plan.stage.paper.actors.a.poses[0].joint={channel:'wave',scale,pivot:pivot.slice(0,2),
          bounds:[95*scale,370*scale,136*scale,279*scale]}
        bundle.resources.actors.first.joint={channel:'wave',pivot:[324,458],bounds:[295,410,336,501]}
      }
      if (frame===600) bundle.resources.brand={text:'LIGHT LAB',dots:['#445566','#667788']}
      await assert.rejects(open(build.code,plan,{bundle},async session=>{
        try {
          await session.capture(frame)
        } catch (error) {
          if (directory && pattern.test(error.message)) {
            const {data}=await session.page('Page.captureScreenshot',{format:'png',fromSurface:true})
            const area=JSON.parse(error.message.split('overlap=')[1])
            const image=await session.evaluate(`(async()=>{
              const source=await createImageBitmap(new Blob([Uint8Array.fromBase64('${data}')],{type:'image/png'}))
              const canvas=new OffscreenCanvas(1920,1080),ctx=canvas.getContext('2d')
              ctx.drawImage(source,0,0)
              source.close()
              const [x,y,w,h]=${JSON.stringify(area)}
              ctx.strokeStyle='#ff0060'
              ctx.lineWidth=5
              ctx.strokeRect(x*19.2-3,y*10.8-3,w*19.2+6,h*10.8+6)
              return new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()).toBase64()
            })()`)
            writeFileSync(join(directory,'risk-'+frame+'.png'),Buffer.from(image,'base64'))
            failures.push({frame,message:error.message,area})
          }
          throw error
        }
      }),error=>{
        console.log('paper rejection',frame,error.message)
        return pattern.test(error.message) && error.message.includes('at '+frame)
      })
    }
  })
  if (directory) writeFileSync(join(directory,'failures.json'),JSON.stringify(failures,null,2)+'\n')
}

if (import.meta.main) {
  const out=process.argv[2]
  await review(out)
  await compareStages(join(out,'comparison'))
  await riskCases(join(out,'risks'))
}
