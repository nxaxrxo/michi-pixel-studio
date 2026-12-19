// Continuous-tone art has no underlying pixel grid. Measure the area of
// each cell and its central region independently to retain narrow silhouettes.
const byte=x=>Math.max(0,Math.min(255,Math.round(x)))
const pack=(r,g,b,a)=>((byte(r)<<24)|(byte(g)<<16)|(byte(b)<<8)|a)>>>0
const red=c=>c>>>24,green=c=>c>>>16&255,blue=c=>c>>>8&255
const light=c=>.23*red(c)+.65*green(c)+.12*blue(c)
function sample(p,w,x0,y0,x1,y1){
  let r=0,g=0,b=0,a=0,u=0,v=0,z=0,m=0
  for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
    const c=p[y*w+x],alpha=c&255
    if(!alpha)continue
    r+=red(c)*alpha;g+=green(c)*alpha;b+=blue(c)*alpha;a+=alpha
    const dx=(2*x+1-x1-x0)/(x1-x0),dy=(2*y+1-y1-y0)/(y1-y0)
    const t=(1-dx*dx)*(1-dy*dy),weight=alpha*t*t*t
    u+=red(c)*weight;v+=green(c)*weight;z+=blue(c)*weight;m+=weight
  }
  if(!a)return 0
  const alpha=byte(a/((x1-x0)*(y1-y0)))
  if(alpha<64)return 0
  const k=Math.min(.83,.22+Math.abs((u+2*v+z)/m-(r+2*g+b)/a)/230)
  return pack((1-k)*r/a+k*u/m,(1-k)*g/a+k*v/m,(1-k)*b/a+k*z/m,alpha>191?255:alpha)
}

// Small-scale bilateral smoothing groups texture without blending across
// silhouettes. Wider context restores contrast in low-contrast distant forms.
function stylize(src,w,h){
  const out=new Uint32Array(src.length)
  const radius=Math.max(2,Math.min(8,Math.round(Math.max(w,h)/36)))
  for(let y=0,j=0;y<h;y++)for(let x=0;x<w;x++,j++){
    const c=src[j]
    if(!c)continue
    let r=0,g=0,b=0,total=0,local=0,count=0,wide=0,shadow=0,warm=0
    const l=light(c)
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      if(x+dx<0||x+dx>=w||y+dy<0||y+dy>=h)continue
      const d=src[j+dx+w*dy]
      if(!d)continue
      const diff=(red(c)-red(d))**2+2*(green(c)-green(d))**2+(blue(c)-blue(d))**2
      const weight=1/((1+dx*dx+dy*dy)*(1+(diff/3600)**2))
      r+=weight*red(d);g+=weight*green(d);b+=weight*blue(d);total+=weight
      shadow=Math.max(shadow,light(d)-l)
      local+=light(d)-l;count++
    }
    for(const step of [radius,2*radius]){
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        const xx=Math.max(0,Math.min(w-1,x+step*dx)),yy=Math.max(0,Math.min(h-1,y+step*dy))
        const d=src[yy*w+xx]
        if(d){
          wide+=Math.max(-55,Math.min(55,l-light(d)))
          warm+=Math.max(-28,Math.min(28,red(c)-red(d)-l+light(d)))
        }
      }
    }
    const edge=-local/count
    const accent=Math.max(-27,Math.min(22,wide*.042+edge*.18))
    const tone=(l-128)*.025+accent-Math.min(23,Math.max(0,shadow-35)*.3)*Math.min(1,Math.max(0,-edge/12))
    out[j]=pack(r/total*1.16-l*.16+tone+warm*.046+Math.max(0,120-l)*.11,g/total*1.18-l*.18+tone+warm*.018,b/total*1.12-l*.12+tone+Math.max(0,130-l)*.16-Math.max(0,l-180)*.19,c&255)
  }
  return out
}

function distance(a,b){
  return (red(a)-red(b))**2+1.6*(green(a)-green(b))**2+.85*(blue(a)-blue(b))**2
}

// Reduce isolated palette noise, but leave strong highlights and connected
// one-pixel strokes alone. Read a frozen pass to avoid a directional bias.
function cluster(src,pixels,w){
  const out=pixels.slice()
  for(let j=w+1;j<pixels.length-w-1;j++){
    if(!pixels[j]||j%w===0||j%w===w-1)continue
    let best=pixels[j],score=distance(src[j],best),votes=0
    for(const k of [j-w,j-1,j+1,j+w]){
      const d=pixels[k]
      if(!d)continue
      let n=0
      for(const i of [j-w,j-1,j+1,j+w,j-w-1,j-w+1,j+w-1,j+w+1])
        if((pixels[i]>>>8)===(d>>>8))n++
      if((d>>>8)===(pixels[j]>>>8))votes=n
      const cost=distance(src[j],d)-n*245
      if(n>=3&&cost<score){score=cost;best=d}
    }
    if(votes<2)out[j]=(best&0xffffff00)|(pixels[j]&255)
  }
  return out
}

// Follow narrow ridges through several source cells. A line must keep a
// similar contrast against both flanks along its tangent to earn a pixel.
function strokes(p,w,h,xs,ys,base){
  const W=xs.length-1,H=ys.length-1,s=Math.min(w/W,h/H)
  if(s<3)return
  const gray=Uint8Array.from(p,light)
  const stride=Math.max(1,Math.floor(s/5))
  const strengths=new Float32Array(base.length)
  for(const vertical of [false,true]){
    const across=vertical?1:w,along=vertical?w:1
    const span=vertical?w:h,length=vertical?h:w
    const reach=Math.max(2,Math.round(s*.65)),run=Math.round(s*.55)
    const margin=reach+run*2
    for(let i=2*run;i<length-2*run;i+=stride){
      for(let j=margin;j<span-margin;j+=stride){
        const idx=i*along+j*across,c=gray[idx]
        if((p[idx]&255)<192)continue
        const hi=gray[idx+reach*across],lo=gray[idx-reach*across]
        const sign=c>hi?1:-1
        const peak=Math.min(sign*(c-hi),sign*(c-lo))
        if(peak<19)continue
        if(sign*(gray[idx+stride*across]-c)>0||sign*(gray[idx-stride*across]-c)>0)continue
        let strength=0
        for(let angle=-4;angle<=4;angle++){
          let sum=peak,ok=true
          for(const k of [-1,1,-2,2]){
            const a=idx+run*k*along+Math.round(angle*k*run/4)*across
            const t=sign*gray[a]-Math.max(sign*gray[a+reach*across],sign*gray[a-reach*across])
            if(t<11){ok=false;break}
            sum+=t
          }
          if(ok)strength=Math.max(strength,sum/5)
        }
        if(!strength)continue
        const x=vertical?j:i,y=vertical?i:j
        const k=Math.floor((y+.5)*H/h)*W+Math.floor((x+.5)*W/w)
        if(!base[k]||strength<=strengths[k])continue
        strengths[k]=strength
        const mix=sign>0?.72:.85
        const d=base[k]
        base[k]=pack(red(d)*(1-mix)+red(p[idx])*mix,green(d)*(1-mix)+green(p[idx])*mix,
          blue(d)*(1-mix)+blue(p[idx])*mix,d&255)
      }
    }
  }
}

export function paintCells(p,w,xs,ys){
  const width=xs.length-1,height=ys.length-1
  const base=new Uint32Array(width*height)
  for(let y=0,j=0;y<height;y++)for(let x=0;x<width;x++)
    base[j++]=sample(p,w,xs[x],ys[y],xs[x+1],ys[y+1])
  strokes(p,w,ys[height],xs,ys,base)
  return stylize(base,width,height)
}
export {cluster}
