// Synthetic alignment page. Pixel marks live in the same top-left lease as authored pages.
export function calibrationPage(spec,inputs,pool) {
  let range
  function evaluate(frame) {
    if (!range || frame<range[0] || frame>=range[1]) throw Error('grid not prepared')
    return {texts:[],protectedRects:[],pagePrimitives:[],labels:[],frame}
  }
  function textureFrame(frame) {
    const lease=pool.borrow(evaluate(frame))
    const {width:w,height:h,texture}=lease
    const ctx=texture.image.getContext('2d')
    try {
      ctx.reset()
      function rect(color,...args) {
        ctx.fillStyle=color
        ctx.fillRect(...args)
      }
      rect(spec.background ?? '#143f4a',0,0,w,h)
      for (let i=0;i<16;i++) rect('#ffffff30',Math.floor(i*w/16),0,1,h)
      for (let i=0;i<9;i++) rect('#ffffff30',0,Math.floor(i*h/9),w,1)
      for (let i=0;i<4;i++) rect(['#ef514b','#ffd047','#35d8b1','#9570ff'][i],
        i===1 || i===2 ? w-w/16 : 0,i>=2 ? h-h/9 : 0,w/16,h/9)
      const x0=Math.floor(w*.46), y0=Math.floor(h*.68)
      for (let i=0;i<w*.08;i++) for (let j=0;j<h*.12;j++)
        rect((i+j)%2 ? '#fff' : '#000',x0+i,y0+j,1,1)
      ctx.textAlign='center'
      ctx.font='bold '+Math.round(h*.31)+'px monospace'
      ctx.fillStyle='#fff7dc'
      ctx.fillText('F R 7',w*.5,h*.58)
      ctx.font='bold '+Math.round(h*.058)+'px monospace'
      ctx.fillStyle='#ffd47a'
      ctx.fillText(inputs.instanceId+'   /   '+String(frame).padStart(4,'0'),w*.5,h*.21)
      for (let i=0;i<12;i++) rect(frame&(1<<i) ? '#fff7dc' : '#132431',w*(.32+i*.03),h*.86,w*.022,h*.045)
      return lease
    } catch (error) { lease.release(); throw error }
  }
  return {inputs,prepare(_,span){range=span},evaluate,textureFrame,dispose(){range=null}}
}
