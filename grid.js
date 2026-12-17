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

// Project strong color transitions onto each axis. A periodic grid produces
// coherent phases even when adjacent cells differ by one source pixel.
function profile(p,w,h,vertical){
  const n=vertical?h:w
  const lines=vertical?w:h
  const stride=vertical?w:1
  const edges=new Float64Array(n)
  const runs=new Float64Array(n+1)
  for(let line=0;line<lines;line++){
    let last=-1
    let index=vertical?line:line*w
    for(let j=1;j<n;j++){
      index+=stride
      const a=p[index], b=p[index-stride]
      const delta=Math.max(Math.abs((a>>>24)-(b>>>24)),
        Math.abs((a>>>16&255)-(b>>>16&255)),Math.abs((a>>>8&255)-(b>>>8&255)),
        Math.abs((a&255)-(b&255)))
      if(delta<22)continue
      edges[j]+=Math.sqrt(delta)
      if(last>=0&&j-last>=3)runs[j-last]++
      last=j
    }
  }
  let best=0, periods=0
  const sum=edges.reduce((a,b)=>a+b,0)
  if(sum){
    for(let count=5;count<=n/2;count+=.125){
      let re=0,im=0
      const phase=2*Math.PI*count/n
      for(let j=1;j<n;j++){
        if(!edges[j])continue
        re+=edges[j]*Math.cos(phase*j)
        im+=edges[j]*Math.sin(phase*j)
      }
      const strength=Math.hypot(re,im)/sum
      const score=strength/(1+.08*count/n)
      if(score>best){best=score;periods=count}
    }
  }
  // With hand-placed steps, global phase can disappear. Use the most
  // frequent short gap between transitions as a fallback scale estimate.
  let mode=0,peak=0
  for(let j=3;j<=Math.min(128,n/5);j++){
    const support=runs[j]+.5*(runs[j-1]+runs[j+1])
    if(support>peak){peak=support;mode=j}
  }
  return {edges,step:periods?n/periods:0,strength:best,mode}
}
export function analyze(p,w,h){
  const x=profile(p,w,h,false),y=profile(p,w,h,true)
  const strong=x.strength>.40&&y.strength>.40
  const fallback=Math.max(1,Math.max(w,h)/64)
  const estimates=[x,y].map(axis=>axis.strength>.4?axis.step:axis.mode||fallback)
  if(!strong){
    const shared=estimates[0]/estimates[1]
    if(shared>.75&&shared<1.33)estimates.fill((estimates[0]+estimates[1])/2)
  }
  const width=Math.max(1,Math.round(w/estimates[0]))
  const height=Math.max(1,Math.round(h/estimates[1]))
  return {x:x.edges,y:y.edges,width,height,strong}
}
function boundaries(edges,count){
  const length=edges.length,step=length/count
  const result=new Uint32Array(count+1)
  result[count]=length
  for(let i=1;i<count;i++){
    const center=i*step
    let chosen=Math.round(center),score=0
    // Disjoint windows prevent crossed boundaries or lost cells.
    for(let j=Math.ceil(center-.42*step);j<=center+.42*step;j++){
      const weight=edges[j]*(1-Math.abs(center-j)/step)
      if(weight>score){chosen=j;score=weight}
    }
    result[i]=chosen
  }
  return result
}
function dominant(p,w,left,top,right,bottom){
  if(right-left===1&&bottom-top===1)return p[top*w+left]
  const bins=new Map()
  const cx=(right+left-1)/2,cy=(bottom+top-1)/2
  let best,score=0
  for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){
    const value=p[y*w+x]
    const key=value&0xf0f0f0f0
    const weight=1+(1-Math.abs(x-cx)*2/(right-left))*(1-Math.abs(y-cy)*2/(bottom-top))*3
    let bin=bins.get(key)
    if(!bin){bin={weight:0,red:0,green:0,blue:0,alpha:0};bins.set(key,bin)}
    bin.weight+=weight
    bin.red+=(value>>>24)*weight
    bin.green+=(value>>>16&255)*weight
    bin.blue+=(value>>>8&255)*weight
    bin.alpha+=(value&255)*weight
    if(bin.weight>score){score=bin.weight;best=bin}
  }
  const avg=v=>Math.round(v/best.weight)
  return ((avg(best.red)<<24)|(avg(best.green)<<16)|(avg(best.blue)<<8)|avg(best.alpha))>>>0
}
// Weighted farthest-point palette selection gives small high-contrast
// details a chance to survive while collapsing near-identical shades.
function reduceColors(pixels,cap){
  const bins=new Map()
  for(const color of pixels){
    if(!(color&255))continue
    const key=color&0xf8f8f800
    const bin=bins.get(key)
    if(bin)bin.count++
    else bins.set(key,{color,count:1,distance:Infinity})
  }
  const colors=[...bins.values()]
  if(!colors.length)return
  let chosen=colors.reduce((a,b)=>a.count>b.count?a:b)
  for(let i=0;i<cap;i++){
    const c=chosen.color
    let top=0
    for(const bin of colors){
      const r=(c>>>24)-(bin.color>>>24),g=(c>>>16&255)-(bin.color>>>16&255),b=(c>>>8&255)-(bin.color>>>8&255)
      const dist=r*r+g*g+b*b
      if(dist<bin.distance){bin.distance=dist;bin.match=c}
      const priority=bin.distance*Math.sqrt(bin.count)
      if(priority>top){top=priority;chosen=bin}
    }
    if(!top)break
  }
  for(let i=0;i<pixels.length;i++){
    const c=pixels[i]
    if(c&255)pixels[i]=(bins.get(c&0xf8f8f800).match&0xffffff00)|(c&255)
  }
}
export function precision(p,w,h,analysis,width,height,colors=0){
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>w||height>h)
    throw Error('Choose a target size within the original image')
  if(!Number.isInteger(colors)||colors<0||colors>256)throw Error('Use 0–256 colors')
  const xs=boundaries(analysis.x,width),ys=boundaries(analysis.y,height)
  const out=new Uint32Array(width*height)
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)
    out[y*width+x]=dominant(p,w,xs[x],ys[y],xs[x+1],ys[y+1])
  if(colors)reduceColors(out,colors)
  return {width,height,out}
}
let source,analysis
if(typeof self!=='undefined'&&typeof document==='undefined')self.onmessage=({data})=>{
  const {seq,args,mode}=data
  if(data.source){source=data.source;analysis=null}
  const [p,w,h]=source
  try{
    if(!analysis)analysis=analyze(p,w,h)
    const result=!args?{classic:[pitch(p,w,h),pitch(p,w,h,true)],width:analysis.width,height:analysis.height,strong:analysis.strong}:
      mode==='Precision pixels'?precision(p,w,h,analysis,...args):recover(p,w,h,...args)
    self.postMessage({seq,result})
  }catch(e){self.postMessage({seq,result:{error:e.message}})}
}
