import {paintCells,cluster} from './illustration.js'
import {remap} from './model.js'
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
    // Irregular artwork has no reliable evidence for rectangular pixels.
    estimates.fill((estimates[0]+estimates[1])/2)
  }
  const width=Math.max(1,Math.round(w/estimates[0]))
  const height=Math.max(1,Math.round(h/estimates[1]))
  return {x:x.edges,y:y.edges,width,height,strong}
}
function boundaries(edges,count,snap=true){
  const length=edges.length,step=length/count
  const result=new Uint32Array(count+1)
  result[count]=length
  for(let i=1;i<count;i++){
    const center=i*step
    let chosen=Math.round(center),score=0
    // Disjoint windows prevent crossed boundaries or lost cells.
    if(snap)for(let j=Math.ceil(center-.42*step);j<=center+.42*step;j++){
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
function reduceColors(pixels,cap,highlight){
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
    const c=i===1&&highlight&&cap>=8?highlight:chosen.color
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
function luminance(c){
  if((c&255)<128)return 255
  return ((c>>>24)*54+(c>>>16&255)*183+(c>>>8&255)*19)>>8
}
// Measure thin light and dark runs against both flanks. Several
// thresholds capture shaded strokes. Adjacent rows must support them.
function traceLines(p,gray,w,xs,ys,out){
  const width=xs.length-1
  const best=new Float32Array(out.length),ink=new Uint32Array(out.length)
  for(const vertical of [false,true]){
    const along=vertical?ys:xs,across=vertical?xs:ys
    const length=along.at(-1),stride=vertical?w:1,step=length/(along.length-1)
    const index=(x,y)=>vertical?x*width+y:y*width+x
    const votes=new Float32Array(out.length),colors=new Uint32Array(out.length)
    for(const level of [37,72,140,204]){
      votes.fill(0)
      for(let row=0;row<across.length-1;row++){
        const depth=across[row+1]-across[row]
        for(let line=across[row];line<across[row+1];line++){
          const base=vertical?line:line*w
          let start=0,cell=0,light=gray[base]>=level
          for(let end=1;end<length;end++){
            const right=gray[base+end*stride]
            if((right>=level)===light)continue
            const left=start,bright=light,span=end-start
            start=end;light=!light
            if(!left||span<step*.14||span>step*1.35)continue
            const mid=(left+end-1)/2,k=base+Math.floor(mid)*stride
            if((p[k]&255)<160)continue
            const pad=Math.round(step*.12)
            const a=gray[base+(left-1)*stride],b=gray[base+Math.max(0,left-1-pad)*stride]
            const c=gray[base+Math.min(length-1,end+pad)*stride]
            const delta=bright?gray[k]-Math.max(Math.min(a,b),Math.min(right,c)):
              Math.min(Math.max(a,b),Math.max(right,c))-gray[k]
            if(delta<25)continue
            while(along[cell+1]<=mid)cell++
            const j=index(cell,row)
            const weight=Math.min(1,span/(step*.32))*Math.min(1,delta/54)/depth
            votes[j]+=(bright?1:-1)*weight
            if((votes[j]>0)===bright)colors[j]=p[k]
          }
        }
      }
      for(let y=0;y<across.length-1;y++)for(let x=0;x<along.length-1;x++){
        const j=index(x,y),sign=Math.sign(votes[j]),v=Math.abs(votes[j])
        if(v<.25)continue
        let support=0
        for(const row of [y-1,y+1]){
          if(row<0||row>=across.length-1)continue
          let side=0
          for(let u=Math.max(0,x-1);u<=Math.min(x+1,along.length-2);u++)
            side=Math.max(side,sign*votes[index(u,row)]*(x===u?1:.72))
          support+=Math.min(1,side)
        }
        if(support<.48||v+.4*support<.89)continue
        const score=Math.min(v,1)+support*.48+(level===37 ? .15 : 0)
        if(score>best[j]&&sign*(luminance(colors[j])-luminance(out[j]))>22){
          best[j]=score;ink[j]=colors[j]
        }
      }
    }
  }
  for(let i=0;i<out.length;i++)if(best[i])out[i]=ink[i]
  // At a junction the two flanks can disappear. Follow a bright run
  // through its terminal cell only where source samples continue it.
  for(const vertical of [false,true]){
    const across=vertical?xs:ys,along=vertical?ys:xs
    const stride=vertical?width:1
    for(let y=2;y<along.length-3;y++)for(let x=1;x<across.length-2;x++){
      const i=vertical?y*width+x:x*width+y
      if(luminance(out[i])>58)continue
      for(const dir of [-stride,stride]){
        if(luminance(out[i+dir])<80||luminance(out[i+2*dir])<80)continue
        const flank=vertical?1:width
        if(luminance(out[i+dir-flank])>55||luminance(out[i+dir+flank])>55)continue
        let count=0,color=0
        for(let v=along[y];v<along[y+1];v++){
          const mid=(across[x]+across[x+1])/2
          let hit=0
          for(let u=Math.ceil(mid-(across[x+1]-across[x])*.28);u<mid+(across[x+1]-across[x])*.28;u++){
            const k=vertical?v*w+u:u*w+v
            if(gray[k]>80&&(p[k]&255)>160){hit=p[k];break}
          }
          if(hit){count++;color=hit}
        }
        if(count>(along[y+1]-along[y])*.45)out[i]=color
      }
    }
  }
}

// Fit compact, isolated discs at several brightness levels. Reject
// irregular silhouettes, clipped shapes and patches with weak surrounds.
// A tiny disc needs a single sample. Larger ones can afford a rim and glint.
function preserveDiscs(p,gray,w,h,xs,ys,out,seen,queue){
  const width=xs.length-1,height=ys.length-1
  const sx=w/width,sy=h/height,area=sx*sy
  if(sx/sy<.85||sx/sy>1.18)return null
  const cols=new Uint32Array(w),rows=new Uint32Array(h)
  for(let i=0;i<width;i++)cols.fill(i,xs[i],xs[i+1])
  for(let i=0;i<height;i++)rows.fill(i,ys[i],ys[i+1])
  const occupied=new Uint8Array(out.length)
  for(const threshold of [84,198,-60]){
    const sign=Math.sign(threshold)
    seen.fill(0)
    for(let seed=0;seed<p.length;seed++){
      if(seen[seed]||sign*gray[seed]<threshold||(p[seed]&255)<160)continue
      let size=1,l=w,r=0,t=h,b=0,sum=0,peak=seed
      seen[seed]=1;queue[0]=seed
      for(let n=0;n<size;n++){
        const j=queue[n],x=j%w,y=Math.floor(j/w)
        l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)
        sum+=gray[j]
        if(sign*(gray[j]-gray[peak])>0)peak=j
        for(let d=0;d<4;d++){
          const k=d===0?j-w:d===1?j+w:d===2?(x?j-1:-1):(x<w-1?j+1:-1)
          if(k<0||k>=p.length||seen[k]||sign*gray[k]<threshold||(p[k]&255)<160)continue
          seen[k]=1;queue[size++]=k
        }
      }
      if(size<Math.max(7,.15*area)||size>area*150)continue
      const dx=r-l+1,dy=b-t+1,fill=size/(dx*dy)

      const cx=(l+r)/2,cy=(t+b)/2,radius=(dx+dy)/4
      const sample=(x,y)=>Math.round(cy+y*radius)*w+Math.round(cx+x*radius)
      if(cx<radius*1.25||cy<radius*1.25||cx+radius*1.25>=w-1||cy+radius*1.25>=h-1)continue
      // A small dark base with an adjacent glint can express relief
      // (studs, rivets). Keep both tones if they fit in distinct cells.
      if(sign<0&&dx/dy>.55&&dx/dy<2.1&&fill>.48&&size<area*3){
        const j=rows[Math.round(cy)]*width+cols[Math.round(cx)]
        let lit=0,shine=seed
        for(let y=Math.max(0,t-Math.ceil(radius));y<t;y++)for(let x=l;x<=r;x++){
          const k=y*w+x
          if(gray[k]>185&&(p[k]&255)>160){
            lit++
            if(gray[k]>gray[shine])shine=k
          }
        }
        if(lit>=Math.max(4,size*.12)&&j>=width&&luminance(out[j])>70&&!occupied[j]){
          out[j]=p[peak]
          if(dy>=sy*.62&&!occupied[j-width]&&luminance(out[j-width])>70)out[j-width]=p[shine]
        }
      }
      const spot=threshold===198&&sum/size>222&&size<area*10
      const ratio=dx/dy
      if(spot ? ratio<.65||ratio>1.55||fill<.5 : ratio<.78||ratio>1.28||fill<.61||fill>.93)continue
      let matches=0,rim=seed,flat=true
      const background=p[sample(1.22,0)]
      for(let i=0;i<16;i++){
        const x=Math.cos(i*Math.PI/8),y=Math.sin(i*Math.PI/8)
        const inner=sample(.78*x,.78*y),outer=sample(1.22*x,1.22*y)
        for(let shift=0;shift<=24;shift+=8)
          if(Math.abs((p[outer]>>>shift&255)-(background>>>shift&255))>16)flat=false
        if(sign*gray[inner]>=threshold&&sign*(sum/size-gray[outer])>54&&(p[outer]&255)>160)matches++
        if(i===0||sign*(gray[inner]-gray[rim])>0&&gray[inner]<244)rim=inner
      }
      if(matches<(spot?11:14))continue
      const diameter=2*radius/Math.sqrt(area)
      const n=diameter<1.46?1:diameter<2.35?2:Math.round(diameter)
      const x0=n===1?cols[Math.floor(cx)]:Math.round((cx+.5)/sx-n/2)
      const y0=n===1?rows[Math.floor(cy)]:Math.round((cy+.5)/sy-n/2)
      if(x0<0||y0<0||x0+n>width||y0+n>height)continue
      // Erase excess coverage only on verified flat surrounds or compact spots.
      if((flat||spot)&&diameter<12){
        for(let q=0;q<size;q++){
          const k=queue[q],j=rows[Math.floor(k/w)]*width+cols[k%w]
          if(occupied[j]||sign*luminance(out[j])<threshold)continue
          if(flat)out[j]=background
          else{
            const angle=Math.atan2(Math.floor(k/w)-cy,k%w-cx)
            const outside=sample(1.23*Math.cos(angle),1.23*Math.sin(angle))
            if(gray[outside]<threshold&&(p[outside]&255)>160)out[j]=p[outside]
          }
        }
      }
      const center=sample(0,0),ring=sign*(gray[rim]-gray[center])>45
      const px=Math.floor((peak%w-l)*n/dx),py=Math.floor((Math.floor(peak/w)-t)*n/dy)
      for(let y=0;y<n;y++)for(let x=0;x<n;x++){
        const j=(y0+y)*width+x0+x
        const u=(2*x+1-n)/n,v=(2*y+1-n)/n,d=Math.hypot(u,v)
        if(occupied[j])continue
        if(d>(n===3 ? .92 : 1)){
          const outside=sample(u*1.17/d,v*1.17/d)
          if(sign*gray[outside]<threshold&&(p[outside]&255)>160&&sign*luminance(out[j])>=threshold)
            out[j]=p[outside]
          continue
        }
        let k=sample(u*.87,v*.87)
        if(spot)k=peak
        else if(n===1)k=ring?rim:peak
        else if(ring&&d>1-1.6/n)k=rim
        if(n>1&&x===px&&y===py&&sign*(gray[peak]-gray[rim])>18)k=peak
        if((p[k]&255)>160&&sign*gray[k]>=threshold){out[j]=p[k];occupied[j]=1}
      }
    }
  }
  return occupied
}

function protectDetails(p,w,h,xs,ys,out){
  const width=xs.length-1,height=ys.length-1
  const gray=Uint8Array.from(p,luminance)
  const scores=new Float32Array(out.length)
  const replacements=new Uint32Array(out.length)
  // Retain the original dark-ink pass for contours on pale backgrounds.
  function scan(vertical){
    const along=vertical?ys:xs,across=vertical?xs:ys
    const length=along.at(-1),stride=vertical?w:1
    const step=length/(along.length-1)
    const cellIndex=(cell,row)=>vertical?cell*width+row:row*width+cell
    const votes=new Float32Array(along.length)
    const colors=new Uint32Array(along.length)
    for(let row=0;row<across.length-1;row++){
      votes.fill(0)
      for(let line=across[row];line<across[row+1];line++){
        const start=vertical?line:line*w
        let cell=0
        for(let x=1;x<length-1;x++){
          const index=start+x*stride
          if(gray[index]>100||gray[index-stride]<120)continue
          let end=x+1
          while(end<length&&gray[start+end*stride]<120)end++
          const center=(x+end-1)/2
          const color=p[start+Math.floor(center)*stride]
          const span=end-x
          x=end-1
          if(end===length||span<step*.19||span>step*1.65||luminance(color)>90)continue
          while(along[cell+1]<=center)cell++
          const j=cellIndex(cell,row)
          if(luminance(out[j])<105)continue
          // Don't double a stroke already represented on the same scanline.
          const neighbor=center<(along[cell]+along[cell+1])/2?cell-1:cell+1
          if(neighbor>=0&&neighbor<along.length-1&&luminance(out[cellIndex(neighbor,row)])<105)continue
          votes[cell]+=Math.min(1,span/(step*.45))
          colors[cell]=color
        }
      }
      for(let cell=0;cell<along.length-1;cell++){
        const j=cellIndex(cell,row)
        const support=votes[cell]/(across[row+1]-across[row])
        const alongRow=vertical?1:width
        const adjacent=(row>0&&luminance(out[j-alongRow])<106)||
          (row<across.length-2&&luminance(out[j+alongRow])<106)
        if(support>(adjacent ? .37 : .64)&&support>scores[j]){
          scores[j]=support
          replacements[j]=colors[cell]
        }
      }
    }
  }
  scan(false)
  scan(true)
  for(let i=0;i<out.length;i++)if(scores[i])out[i]=replacements[i]

  traceLines(p,gray,w,xs,ys,out)

  // Isolated bright components enclosed by dark pixels deserve one
  // representative, even when they straddle four output cells.
  let highlight=0
  const seen=new Uint8Array(p.length)
  const area=(w/width)*(h/height)
  const queue=new Int32Array(p.length)
  const occupied=preserveDiscs(p,gray,w,h,xs,ys,out,seen,queue)
  seen.fill(0)
  const bright=j=>gray[j]>222&&(p[j]&255)>160
  for(let seed=0;seed<p.length;seed++){
    if(seen[seed]||!bright(seed))continue
    let size=1,xSum=0,ySum=0,peak=seed
    seen[seed]=1
    queue[0]=seed
    for(let n=0;n<size;n++){
      const index=queue[n],x=index%w,y=Math.floor(index/w)
      xSum+=x;ySum+=y
      if(gray[index]>gray[peak])peak=index
      for(const next of [x?index-1:-1,x<w-1?index+1:-1,index-w,index+w]){
        if(next>=0&&next<p.length&&!seen[next]&&bright(next)){
          seen[next]=1
          queue[size++]=next
        }
      }
    }
    if(size<Math.max(4,area*.075)||size>area*1.8)continue
    const cx=xSum/size,cy=ySum/size
    const radius=Math.sqrt(size)*.82+1
    let dark=0
    for(let k=0;k<12;k++){
      const x=Math.round(cx+radius*Math.cos(k*Math.PI/6))
      const y=Math.round(cy+radius*Math.sin(k*Math.PI/6))
      if(x>=0&&x<w&&y>=0&&y<h&&gray[y*w+x]<120)dark++
    }
    if(dark<7)continue
    const col=xs.findIndex(v=>v>cx)-1,row=ys.findIndex(v=>v>cy)-1
    const j=row*width+col
    if(!occupied?.[j]&&luminance(out[j])<160)out[j]=p[peak]
    // A subcell glint loses its contrast if the dark surround is sampled
    // away. Restore at most one backed edge, only for fully enclosed marks.
    if(dark===12&&size<area*.6&&gray[peak]>=245&&luminance(out[j])>215){
      let candidate=-1,confidence=0,ink=0,neighbors=0
      for(const [dx,dy] of [[0,1],[0,-1],[1,0],[-1,0]]){
        const u=col+dx,v=row+dy
        if(u<0||v<0||u>=width||v>=height)continue
        const k=v*width+u
        if((out[k]&255)&&luminance(out[k])<120){neighbors++;continue}
        if(occupied?.[k]||!(out[k]&255)||luminance(out[k])>=250)continue
        let support=0,shade=0
        // Sample three rays toward this side beyond the glint itself.
        for(const d of [.52,.68,.84])for(const offset of [-.17,0,.17]){
          const a=Math.round(cx+(dx*d-dy*offset)*w/width)
          const b=Math.round(cy+(dy*d+dx*offset)*h/height)
          if(a<0||b<0||a>=w||b>=h)continue
          const s=b*w+a
          if(gray[s]<100&&(p[s]&255)>160){
            support++
            if(!shade||gray[s]<luminance(shade))shade=p[s]
          }
        }
        if(support>confidence){confidence=support;candidate=k;ink=shade}
      }
      if(neighbors>=1&&confidence>=5)out[candidate]=ink
    }
    if(!highlight||gray[peak]>luminance(highlight))highlight=p[peak]
  }
  return highlight
}
// Require agreement around the perimeter, not just at the top-left.
// A flat border is evidence for a matte only when a sprite is requested.
function borderColor(p,w,h,tolerance){
  const ring=[]
  for(let x=0;x<w;x++)ring.push(p[x],p[(h-1)*w+x])
  for(let y=1;y<h-1;y++)ring.push(p[y*w],p[y*w+w-1])
  const median=shift=>{
    const values=ring.map(v=>(v>>>shift)&255).sort((a,b)=>a-b)
    return values[Math.floor(values.length/2)]
  }
  const bg=((median(24)<<24)|(median(16)<<16)|(median(8)<<8)|median(0))>>>0
  return ring.filter(c=>near(c,bg,tolerance)).length>=ring.length*.9?bg:null
}
function near(a,b,t){
  if(!(a&255)&&!(b&255))return true
  return Math.abs((a>>>24)-(b>>>24))<=t&&Math.abs((a>>>16&255)-(b>>>16&255))<=t&&
    Math.abs((a>>>8&255)-(b>>>8&255))<=t&&Math.abs((a&255)-(b&255))<=t
}
// Segment in source space to protect enclosed colors. Keep the original
// contrast while tracing strokes, then remove the matte before quantizing.
export function cutout(p,w,h,xs,ys,out,mode){
  const explicit=/^#[0-9a-f]{6}$/i.test(mode)
  if(!explicit&&mode!=='auto')throw Error('Use auto, keep or a six-digit background color')
  const bg=explicit?parseInt(mode.slice(1)+'ff',16):borderColor(p,w,h,16)
  if(bg===null)return 'uncertain'
  if((bg&255)<240)return 'existing alpha'
  const queue=new Int32Array(p.length),seen=new Uint8Array(p.length)
  let count=0
  function visit(j){
    if(!seen[j]&&near(p[j],bg,16)){seen[j]=1;queue[count++]=j}
  }
  for(let x=0;x<w;x++){visit(x);visit((h-1)*w+x)}
  for(let y=0;y<h;y++){visit(y*w);visit(y*w+w-1)}
  for(let i=0;i<count;i++){
    const j=queue[i]
    if(j%w)visit(j-1)
    if(j%w<w-1)visit(j+1)
    if(j>=w)visit(j-w)
    if(j+w<p.length)visit(j+w)
  }
  if(!count||count===p.length)return 'uncertain'
  const clear=[]
  let visible=0
  for(let y=0,j=0;y<ys.length-1;y++)for(let x=0;x<xs.length-1;x++,j++){
    if(!(out[j]&255))continue
    visible++
    if(!near(out[j],bg,16))continue
    let matches=0
    for(let v=ys[y];v<ys[y+1];v++)for(let u=xs[x];u<xs[x+1];u++)matches+=seen[v*w+u]
    if(matches*4>=(ys[y+1]-ys[y])*(xs[x+1]-xs[x]))clear.push(j)
  }
  if(!clear.length||clear.length===visible)return 'uncertain'
  for(const j of clear)out[j]=0
  return 'removed'
}


// Sample a regular subgrid before palette reduction. Components are measured
// in fractions of an output cell so one large source doesn't dominate cost.
function reconstruct(p,w,h,width,height,out){
  const tiny=Math.max(width,height)<=72
  const scale=6,W=width*scale,H=height*scale
  const samples=new Uint32Array(W*H),labels=new Uint8Array(tiny?W*H:0)
  const bucket=c=>{
    if((c&255)<128)return 0
    const r=c>>>24,g=c>>>16&255,b=c>>>8&255
    const hi=Math.max(r,g,b),delta=hi-Math.min(r,g,b)
    if(hi<76||delta<38)return 1
    const hue=hi===r?(g-b)/delta:hi===g?2+(b-r)/delta:4+(r-g)/delta
    return 2+(Math.round(hue)+6)%6
  }
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const c=p[Math.floor((y+.5)*h/H)*w+Math.floor((x+.5)*w/W)]
    samples[y*W+x]=c
    if(tiny)labels[y*W+x]=bucket(c)
  }
  const queue=new Int32Array(tiny?W*H:0),seen=new Uint8Array(tiny?W*H:0)
  function components(visit){
    seen.fill(0)
    for(let i=0;i<samples.length;i++){
      if(seen[i]||!labels[i])continue
      const type=labels[i]
      let l=W,r=0,t=H,b=0,size=1
      seen[i]=1;queue[0]=i
      for(let q=0;q<size;q++){
        const j=queue[q],x=j%W,y=Math.floor(j/W)
        l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)
        for(const k of [j-W,j+W,x?j-1:-1,x<W-1?j+1:-1]){
          if(k<0||k>=samples.length||seen[k]||labels[k]!==type)continue
          queue[size++]=k;seen[k]=1
        }
      }
      visit(type,size,l,r,t,b)
    }
  }
  const forms=[]
  if(tiny)components((type,size,l,r,t,b)=>{
    const a=r-l+1,d=b-t+1
    if(type<2||Math.min(a,d)<10||Math.max(a,d)>scale*11||
       Math.abs(a-d)>.25*Math.max(a,d)||size<a*d*.56||size>a*d*.93)return
    const x=(l+r+1)/2,y=(t+b+1)/2,radius=(a+d)/4
    if(Math.min(x,y,W-x,H-y)<radius*1.48)return
    const at=(u,v)=>samples[Math.floor(y+v*radius)*W+Math.floor(x+u*radius)]
    const fill=at(0,0)
    if(bucket(fill)!==type)return
    let edge=fill,glint=fill,trim=fill,similar=0
    for(let i=0;i<16;i++){
      const u=Math.cos(i*Math.PI/8),v=Math.sin(i*Math.PI/8)
      if(bucket(at(.76*u,.76*v))===type)similar++
      for(const s of [1.01,1.12,1.26,1.38]){
        const c=at(u*s,v*s)
        if((c&255)>160&&luminance(c)<luminance(edge))edge=c
        if((c&255)>160&&bucket(c)!==type&&luminance(c)>luminance(trim)&&luminance(c)<220)trim=c
      }
    }
    if(similar<12||luminance(fill)-luminance(edge)<50) return
    let gx=0,gy=0
    for(let j=t;j<=b;j++)for(let i=l;i<=r;i++){
      const c=samples[j*W+i]
      if((i-x)**2+(j-y)**2<radius**2&&(c&255)>160&&luminance(c)>luminance(glint)){
        glint=c;gx=Math.sign(i-x);gy=Math.sign(j-y)
      }
    }
    forms.push({x,y,radius,type,fill,edge,glint,trim,gx,gy})
  })
  // Track continuous valleys of local brightness in either direction.
  // A line can drift by one cell, but a single speck cannot start a path.
  const strokes=new Float32Array(out.length),ink=new Uint32Array(out.length)
  for(const vertical of [true,false]){
    const across=vertical?width:height,along=vertical?height:width
    const index=(x,y)=>vertical?y*width+x:x*width+y
    const votes=new Float32Array(out.length),tone=new Uint32Array(out.length)
    for(let y=0;y<along*scale;y++){
      const at=x=>samples[vertical?y*W+x:x*W+y]
      let last=-scale
      for(let x=3;x<across*scale-3;x++){
        const c=at(x),v=luminance(c)
        if(v>78||(c&255)<150||x-last<4)continue
        const flank=Math.min(luminance(at(x-3)),luminance(at(x+3)))
        if(flank-v<41||v>luminance(at(x-1))||v>luminance(at(x+1)))continue
        const j=index(Math.floor(x/scale),Math.floor(y/scale))
        votes[j]+=Math.min(1,(flank-v)/80)/scale
        tone[j]=c;last=x
      }
    }
    for(let y=0;y<along;y++)for(let x=0;x<across;x++){
      const j=index(x,y)
      if(votes[j]<.29)continue
      let length=1
      for(const dir of [-1,1]){
        let col=x
        for(let i=1;i<=5;i++){
          const row=y+dir*i
          if(row<0||row>=along)break
          let best=.29,next=-1
          for(let u=Math.max(0,col-1);u<=Math.min(across-1,col+1);u++){
            const weight=votes[index(u,row)]*(col===u?1.2:1)
            if(weight>best){best=weight;next=u}
          }
          if(next<0)break
          col=next;length++
        }
      }
      if(length<5||votes[j]<.66||votes[j]<strokes[j])continue
      strokes[j]=votes[j];ink[j]=tone[j]
    }
  }
  for(let j=0;j<out.length;j++)
    if(strokes[j]&&(!tiny||strokes[j]>.86)&&luminance(out[j])<224&&luminance(out[j])>luminance(ink[j])+35)out[j]=ink[j]
  if(!tiny)return
  // On flat backdrops, separate detached islands from the silhouette.
  // Reserve one coherent mark per island and leave breathing room.
  const bg=borderColor(samples,W,H,25)
  const similar=c=>near(c,bg,25)
  if(bg!==null&&width>5&&height>5){
    const islands=[],detached=new Uint8Array(out.length),mask=new Uint8Array(out.length),detail=new Uint32Array(out.length)
    for(let i=0;i<samples.length;i++)labels[i]=similar(samples[i])?0:1
    components((type,size,l,r,t,b)=>{
      const dx=r-l+1,dy=b-t+1
      if(size<scale*scale*12&&dx<4*scale&&dy<4*scale&&Math.min(dx,dy)>.6*Math.max(dx,dy)&&size>.52*dx*dy){
        const cx=(l+r)/2,cy=(t+b)/2
        let peak=queue[0],mid=queue[0]
        for(let i=0;i<size;i++){
          const k=queue[i]
          detached[Math.floor(k/W/scale)*width+Math.floor(k%W/scale)]=1
          if(luminance(samples[k])>luminance(samples[peak]))peak=k
          if(Math.hypot(k%W-cx,Math.floor(k/W)-cy)<Math.hypot(mid%W-cx,Math.floor(mid/W)-cy))mid=k
        }
        islands.push({size,x:Math.floor(cx/scale),y:Math.floor(cy/scale),peak:samples[peak],rim:samples[Math.round(cy)*W+l],fill:samples[mid]})
        return
      }
      for(let i=0;i<size;i++){
        const k=queue[i],j=Math.floor(k/W/scale)*width+Math.floor(k%W/scale)
        mask[j]++
        const c=samples[k]
        if(!detail[j]||Math.abs(luminance(c)-luminance(bg))>Math.abs(luminance(detail[j])-luminance(bg)))detail[j]=c
      }
    })
    for(let j=0;j<out.length;j++){
      if(!mask[j]&&detached[j])out[j]=bg
      else if(mask[j]>=scale*scale*.34&&similar(out[j]))out[j]=detail[j]
    }
    // Close single-cell gaps only where the source has a connected
    // foreground run through the middle of the cell.
    for(let j=width+1;j<out.length-width-1;j++){
      if(!similar(out[j])||!detail[j]||mask[j]<scale)continue
      for(const stride of [width,1]){
        if(stride===1&&(j%width===0||j%width===width-1))continue
        if(similar(out[j-stride])||similar(out[j+stride]))continue
        const base=Math.floor(j/width)*scale*W+(j%width)*scale
        let hit=0
        for(let a=0;a<scale;a++){
          for(let b=1;b<scale-1;b++){
            if(labels[base+(stride===1?b*W+a:a*W+b)]){hit++;break}
          }
        }
        if(hit===scale)out[j]=detail[j]
      }
    }
    // Do not collapse detached dots into the main silhouette.
    const clear=(x,y)=>x>=0&&y>=0&&x<width&&y<height&&similar(out[y*width+x])
    const arms=[[1,0],[0,1],[-1,0],[0,-1]]
    for(const {x,y,size,fill,peak,rim} of islands.sort((a,b)=>b.size-a.size)){
      if(size<3||!clear(x,y)||arms.some(([u,v])=>x+u>=0&&y+v>=0&&x+u<width&&y+v<height&&!clear(x+u,y+v)))continue
      const j=y*width+x
      const light=luminance(rim)>luminance(fill)+32?rim:peak
      if(size>scale*scale*3.2&&arms.every(([u,v])=>clear(x+2*u,y+2*v)&&clear(x+u-v,y+v+u))){
        out[j]=fill
        for(const [u,v] of arms)out[j+v*width+u]=light
      }else out[j]=luminance(peak)>luminance(bg)?light:fill
    }
    // Bilaterally symmetric, narrow components often occupy only two
    // columns. Mirror their strongest rows to keep both ends and gaps.
    for(let i=0;i<samples.length;i++)labels[i]=Math.abs(luminance(samples[i])-luminance(bg))>46&&!similar(samples[i])?1:0
    components((type,size,l,r,t,b)=>{
      const dx=r-l+1,dy=b-t+1
      if(dy<scale*4||dy>scale*11||dy<dx*1.35||size<dx*dy*.4||l<scale)return
      let overlap=0
      for(let i=0;i<size;i++){
        const j=queue[i]
        overlap+=labels[(t+b-Math.floor(j/W))*W+j%W]
      }
      if(overlap<size*.78||dx<scale*1.35)return
      const mid=Math.floor((b+t)/2/scale),reach=Math.round((dy/scale-1)/2)
      if(mid<reach||mid+reach>=height)return
      const left=Math.min(width-1,Math.round(l/scale)),right=Math.max(left,Math.round((r+1)/scale)-1)
      for(let offset=0;offset<=reach;offset++){
        const row=Math.min(b,Math.round((b+t)/2+(dy*.46)*offset/reach))
        for(let x=left;x<=right;x++){
          const sx=Math.floor(l+dx*(x-left+.5)/(right-left+1))
          const a=row*W+sx,z=(t+b-row)*W+sx
          const upper=labels[z]?samples[z]:labels[a]?samples[a]:bg
          const lower=labels[a]?samples[a]:upper
          const up=(mid-offset)*width+x,down=(mid+offset)*width+x
          if(upper!==bg||mask[up]<scale*scale*.3)out[up]=upper
          if(lower!==bg||mask[down]<scale*scale*.3)out[down]=lower
        }
      }
    })
  }
  // Repeated round insets should share diameter, baseline and shading.
  for(const f of forms){
    const peers=forms.filter(g=>g.type===f.type&&Math.abs(g.radius-f.radius)<f.radius*.22&&
      Math.abs(g.y-f.y)<f.radius*.45&&Math.abs(g.x-f.x)<f.radius*10)
    if(peers.length<2)continue
    const mean=k=>peers.reduce((sum,g)=>sum+g[k],0)/peers.length
    const gap=Math.min(...peers.filter(g=>g!==f).map(g=>Math.abs(g.x-f.x)/scale))
    const n=Math.min(Math.floor(gap),Math.max(4,Math.round(mean('radius')*2/scale+1.95)))
    if(n<4)continue
    const x0=Math.round(f.x/scale-n/2),y0=Math.round(mean('y')/scale-n/2)
    if(x0<0||y0<0||x0+n>width||y0+n>height)continue
    for(let y=0;y<n;y++)for(let x=0;x<n;x++){
      const u=x-(n-1)/2,v=y-(n-1)/2,d=Math.hypot(u,v)
      if(d>n/2)continue
      let c=f.fill
      if(d>n/2-.95)c=v<=0&&luminance(f.trim)>luminance(f.fill)+12?f.trim:f.edge
      else if(x===Math.round((n-1)/2+.14*n*f.gx)&&y===Math.round((n-1)/2+.12*n*f.gy))c=f.glint
      out[(y0+y)*width+x0+x]=c
    }
  }
}


export function precision(p,w,h,analysis,width,height,colors=0,palette=null,background="keep",illustration=false){
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>w||height>h)
    throw Error('Choose a target size within the original image')
  if(!Number.isInteger(colors)||colors<0||colors>256)throw Error('Use 0–256 colors')
  if(illustration){
    const xs=boundaries(analysis.x,width,false),ys=boundaries(analysis.y,height,false)
    const src=paintCells(p,w,xs,ys)
    const matte=background==='keep'?'kept':cutout(p,w,h,xs,ys,src,background)
    const out=palette?remap(src,palette):src.slice()
    if(colors&&!palette)reduceColors(out,colors)
    return {width,height,out:palette||colors?cluster(src,out,width):src,palette,matte}
  }
  // Snapping helps near the inferred grid. With large reductions of
  // irregular art, uniform cells keep small silhouettes from warping.
  const snap=analysis.strong||width>=analysis.width*.74&&height>=analysis.height*.74
  const xs=boundaries(analysis.x,width,snap),ys=boundaries(analysis.y,height,snap)
  const out=new Uint32Array(width*height)
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)
    out[y*width+x]=dominant(p,w,xs[x],ys[y],xs[x+1],ys[y+1])
  const downsampling=width<analysis.width*.95||height<analysis.height*.95
  let highlight
  if((!analysis.strong||downsampling)&&w/width>=2&&h/height>=2){
    highlight=protectDetails(p,w,h,xs,ys,out)
    if((!snap||width<analysis.width*.7&&height<analysis.height*.7)&&Math.max(width,height)<=192&&w/width>=6&&h/height>=6)reconstruct(p,w,h,width,height,out)
  }
  const matte=background==='keep'?'kept':cutout(p,w,h,xs,ys,out,background)
  if(palette)return {width,height,out:remap(out,palette),palette,matte}
  if(colors)reduceColors(out,colors,highlight)
  return {width,height,out,matte}
}
let source,analysis
if(typeof self!=='undefined'&&typeof document==='undefined')self.onmessage=({data})=>{
  const {seq,args,mode}=data
  if(data.source){source=data.source;analysis=null}
  const [p,w,h]=source
  try{
    if(!analysis)analysis=analyze(p,w,h)
    const result=!args?{classic:[pitch(p,w,h),pitch(p,w,h,true)],width:analysis.width,height:analysis.height,strong:analysis.strong}:
      mode==='Illustration or photo'?precision(p,w,h,analysis,args[0],args[1],args[2],args[3],args[4],true):
      mode==='Precision pixels'?precision(p,w,h,analysis,...args):recover(p,w,h,...args)
    self.postMessage({seq,result})
  }catch(e){self.postMessage({seq,result:{error:e.message}})}
}
