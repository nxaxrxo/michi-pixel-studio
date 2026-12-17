export function pitch(p,w,h,vertical=false){
  const n=vertical?h:w,edges=new Float64Array(n),stride=vertical?w:1
  let total=0
  for(let i=stride;i<p.length;i++){
    const at=vertical?Math.floor(i/w):i%w
    if(!at)continue
    let diff=0
    for(let shift=0;shift<32;shift+=8)diff+=Math.abs((p[i]>>>shift&255)-(p[i-stride]>>>shift&255))
    if(diff>48){edges[at]+=diff;total+=diff}
  }
  let best={step:1,offset:0,confidence:0},score=.45
  for(let step=2;step<=Math.min(128,n/2);step++){
    const bins=new Float64Array(step)
    edges.forEach((v,i)=>bins[i%step]+=v)
    const peak=Math.max(...bins),confidence=(peak/total-1/step)/(1-1/step)
    const rank=confidence+Math.log2(step)*.025
    if(rank>score){best={step,offset:bins.indexOf(peak),confidence};score=rank}
  }
  return best
}
export function recover(p,w,h,sx,sy,ox,oy){
  if(![sx,sy,ox,oy].every(Number.isInteger)||sx<=0||sy<=0||ox<0||oy<0||ox+sx>w||oy+sy>h)throw Error('Check grid size and offsets')
  const width=Math.floor((w-ox)/sx),height=Math.floor((h-oy)/sy)
  const out=new Uint32Array(width*height)
  for(let j=0;j<out.length;j++){
    const start=(oy+Math.floor(j/width)*sy)*w+ox+j%width*sx
    const counts=new Map()
    let peak=0
    for(let y=0;y<sy;y++)for(let x=0;x<sx;x++){
      const c=p[start+y*w+x],n=(counts.get(c)??0)+1
      counts.set(c,n)
      if(n>peak){peak=n;out[j]=c}
    }
  }
  return {width,height,out}
}
let source
if(typeof self!=='undefined'&&typeof document==='undefined')self.onmessage=({data})=>{
  const {seq,args}=data
  if(data.source)source=data.source
  const [p,w,h]=source
  try{
    const result=args?recover(p,w,h,...args):[pitch(p,w,h),pitch(p,w,h,true)]
    self.postMessage({seq,result})
  }catch(e){self.postMessage({seq,result:{error:e.message}})}
}
