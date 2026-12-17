import { digest } from '../compile/wire.mjs'
import { pngInfo } from '../compile/png.mjs'
import { evidenceFrame, intersects } from '../evaluate/frame.mjs'
import { percent, ink, cream, mint } from './art.mjs'

const fullBounds = [0,0,1920,1080]

export async function prepareClip(spec,{assets,bitmaps,measure,decode=Uint8Array.fromBase64},inputs) {
  const {uri,layout='inset'} = spec
  const full = layout==='full'
  const bounds = spec.bounds===undefined && full ? fullBounds : spec.bounds
  if ((layout!=='inset' && !full) || !Array.isArray(bounds) || bounds.length!==4 ||
      !bounds.every(Number.isFinite) || (full && bounds.some((v,i)=>v!==fullBounds[i]))) {
    throw Error('evidence inset collision or bounds')
  }
  const [x,y,w,h] = bounds
  if (!full && (w<480 || w>864 || h<240 || h>480 || x<0 || y<0 ||
      x+w>1920 || y+h>864 || Math.min(x,1920-x-w)>120 || Math.min(y,864-y-h)>120 ||
      [...inputs.reserved,...(spec.protectedRects ?? [])].some(r=>intersects(percent(bounds),r)))) {
    throw Error('evidence inset collision or bounds')
  }
  const asset = assets[uri]
  if (asset?.kind!=='json' || asset.base64.length>90000) throw Error('missing evidence manifest')
  const clip = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(decode(asset.base64)))
  const {source,recordedDate,frames,width,height,tiles} = clip
  if (clip.schema!=='EvidenceClip/v1' || clip.muted!==true || clip.fps!==30 || !Array.isArray(clip.redactions) ||
      typeof source!=='string' || source.trim()!==source || source.length>36 || !/[\p{L}\p{N}]/u.test(source) ||
      /^(unknown|unspecified|none|tbd|todo|test|null|n\/a|placeholder|未知|待定|占位|不明)$/i.test(source) ||
      !/^\d{4}-\d\d-\d\d$/.test(recordedDate) || recordedDate<='1970-01-01' || !(Date.parse(recordedDate)<=Date.now()+14*3600e3) ||
      new Date(recordedDate).toISOString().slice(0,10)!==recordedDate ||
      ![frames,width,height].every(n=>Number.isSafeInteger(n)&&n>0) || frames>150 ||
      width*height>960*540 || frames*width*height>40000000 ||
      spec.keys?.some(k=>!Number.isSafeInteger(k.sourceFrame)||k.sourceFrame<0||k.sourceFrame>=frames)) {
    throw Error('invalid evidence manifest')
  }
  for (const rect of clip.redactions) {
    const [x,y,w,h]=rect
    if (rect.length!==4 || !rect.every(Number.isInteger) || x<0 || y<0 || w<=0 || h<=0 ||
        x+w>width || y+h>height) throw Error('invalid evidence redaction')
  }
  let cursor=0
  for (const {uri,sha256,first,count,cols,rows} of tiles) {
    const asset=assets[uri]
    if (first!==cursor || ![count,cols,rows].every(n=>Number.isSafeInteger(n)&&n>0) ||
        cols>count || rows!==Math.ceil(count/cols) || cursor+count>frames || asset?.kind!=='png') {
      throw Error('invalid evidence grid')
    }
    const bytes=decode(asset.base64)
    const info=pngInfo(bytes)
    if (digest(bytes)!==sha256 || info.depth!==8 || info.type!==2 ||
        info.width!==width*cols || info.height!==height*rows) throw Error('invalid evidence tile')
    if (!bitmaps.has(uri)) bitmaps.set(uri,await createImageBitmap(new Blob([bytes],{type:'image/png'})))
    cursor+=count
  }
  if (cursor!==frames) throw Error('missing evidence frames')
  // Isolate the frame so the smoothing filter cannot sample its atlas neighbors.
  const frameImage = full ? new OffscreenCanvas(width,height) : null
  const frameContext = frameImage?.getContext('2d',{alpha:false})
  if (frameContext) frameContext.imageSmoothingEnabled = false
  function badgeText(a,role,text,x,color,max) {
    measure.font = '700 22px '+inputs.family
    const metrics = measure.measureText(text)
    const width = Math.max(metrics.width,metrics.actualBoundingBoxLeft+metrics.actualBoundingBoxRight)
    const size = 22*Math.min(1,(max-4)/width)
    a.text(role,text,x,61,size,color,role,max,false)
  }
  return {
    draw(a,spec,frame) {
      const n=evidenceFrame(spec.keys,frame,frames,inputs.fps)
      a.state.evidence={uri,source,recordedDate,muted:true,sourceFrame:n,bounds}
      a.state.evidenceRefs.push(uri)
      a.state.assetUses.push(tiles.findLast(t=>t.first<=n).uri)
      if (full) {
        a.rect(1388,36,492,50,'#e1fff54d',14)
        a.rect(1389,37,490,48,'#0d1b22cc',13)
        a.dot(1413,61,5,mint)
        badgeText(a,'source',source,1578,cream,296)
        badgeText(a,'date',recordedDate,1802,mint,128)
        if (spec.title) {
          a.rect(680,36,560,50,'#0d1b22cc',14)
          badgeText(a,'title',spec.title,960,cream,520)
        }
        return
      }
      a.state.protectedRects.push(percent(bounds))
      a.rect(0,0,1920,1080,'#123d42')
      for (let i=0;i<1920;i+=64) a.rect(i,0,2,1080,'#ffffff0e')
      for (let i=0;i<1080;i+=64) a.rect(0,i,1920,2,'#ffffff0e')
      const cx=x<960 ? 1390 : 530
      a.rect(cx-305,382,82,8,mint)
      a.text('title',spec.title,cx,474,66,cream,'title',745)
      a.rect(x,y,w,h,cream,14)
      a.rect(x+5,y+5,w-10,h-10,ink,10)
      a.dot(x+28,y+h-27,7,mint)
      a.text('source',source,x+w*.31,y+h-27,24,cream,'source',w*.45)
      a.text('date',recordedDate,x+w*.79,y+h-27,24,mint,'date',w*.37)
    },
    textureFrame(state,pool) {
      const lease=pool.borrow(full ? {pagePrimitives:[]} : state)
      let overlay
      try {
        const n=state.evidence.sourceFrame, tile=tiles.findLast(t=>t.first<=n), i=n-tile.first
        const ctx=lease.texture.image.getContext('2d')
        const bitmap=bitmaps.get(tile.uri), sx=i%tile.cols*width, sy=Math.floor(i/tile.cols)*height
        if (full) {
          const scale=Math.max(w/width,h/height)
          frameContext.drawImage(bitmap,sx,sy,width,height,0,0,width,height)
          ctx.imageSmoothingEnabled=true
          ctx.imageSmoothingQuality='high'
          ctx.drawImage(frameImage,(w-width*scale)/2,(h-height*scale)/2,width*scale,height*scale)
          overlay=pool.borrow(state,true)
          ctx.imageSmoothingEnabled=false
          ctx.drawImage(overlay.texture.image,0,0,w,h)
        } else {
          const scale=Math.min((w-20)/width,(h-60)/height)
          ctx.imageSmoothingEnabled=false
          ctx.drawImage(bitmap,sx,sy,width,height,
            x+(w-width*scale)/2,y+(h-40-height*scale)/2,width*scale,height*scale)
        }
        return lease
      } catch (error) { lease.release(); throw error }
      finally { overlay?.release() }
    },
    dispose() {
      if (frameImage) frameImage.width=frameImage.height=0
    }
  }
}
