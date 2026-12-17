import {line} from './model.js'

// Temporary masks stay outside the project archive. Null means unrestricted.
export function mask(bits,w){
  let l=w,r=-1,t=bits.length,b=-1
  for(let j=0;j<bits.length;j++)if(bits[j]){
    const x=j%w
    l=Math.min(x,l);r=Math.max(x,r)
    t=Math.min(t,j);b=j
  }
  if(r<0)return null
  const y=Math.floor(t/w)
  return {bits,box:[l,y,r-l+1,Math.floor(b/w)-y+1]}
}

export function combine(prior,bits,w,mode){
  if(prior&&mode!=='Replace')for(let j=0;j<bits.length;j++){
    const a=prior.bits[j]
    bits[j]=mode==='Add'?a|bits[j]:mode==='Subtract'?a&!bits[j]:a&bits[j]
  }
  return mask(bits,w)
}

export function shape(w,h,start,end,oval=false,solid=true){
  const bits=new Uint8Array(w*h)
  const l=Math.min(start[0],end[0]),r=Math.max(start[0],end[0])
  const t=Math.min(start[1],end[1]),b=Math.max(start[1],end[1])
  const inside=(x,y)=>x>=l&&x<=r&&y>=t&&y<=b&&(!oval||
    ((2*x-l-r)/(r-l+1))**2+((2*y-t-b)/(b-t+1))**2<=1)
  for(let y=t;y<=b;y++)for(let x=l;x<=r;x++){
    if(inside(x,y)&&(solid||!inside(x-1,y)||!inside(x+1,y)||!inside(x,y-1)||!inside(x,y+1)))bits[y*w+x]=1
  }
  return bits
}

export function polygon(w,h,points){
  const bits=new Uint8Array(w*h),rows=new Map()
  for(let j=0;j<points.length;j++){
    const [x,y]=points[j],[a,b]=points[(j+1)%points.length]
    line(x,y,a,b,(u,v)=>bits[v*w+u]=1)
    // Half-open edges count a shared vertex once.
    for(let v=Math.min(y,b);v<Math.max(y,b);v++){
      if(!rows.has(v))rows.set(v,[])
      rows.get(v).push(x+(a-x)*(v-y)/(b-y))
    }
  }
  for(const [v,xs] of rows){
    xs.sort((a,b)=>a-b)
    for(let j=1;j<xs.length;j+=2)bits.fill(1,v*w+Math.ceil(xs[j-1]),v*w+Math.floor(xs[j])+1)
  }
  return bits
}

export function region(p,w,seed,connected,tolerance,clip){
  const bits=new Uint8Array(p.length),target=p[seed]
  function matches(j){
    if(clip&&!clip.bits[j])return false
    const c=p[j]
    if(!(c&255)&&!(target&255))return true
    for(let s=0;s<32;s+=8)if(Math.abs((c>>>s&255)-(target>>>s&255))>tolerance)return false
    return true
  }
  if(!connected){
    for(let j=0;j<p.length;j++)if(matches(j))bits[j]=1
  }else{
    const queue=new Int32Array(p.length)
    let size=0
    function visit(j){
      if(j>=0&&j<p.length&&!bits[j]&&matches(j)){queue[size++]=j;bits[j]=1}
    }
    visit(seed)
    for(let n=0;n<size;n++){
      const j=queue[n]
      if(j%w)visit(j-1)
      if(j%w<w-1)visit(j+1)
      visit(j-w);visit(j+w)
    }
  }
  return bits
}

export function resizeMask(sel,w,mode){
  const old=sel.bits,bits=new Uint8Array(old.length)
  for(let j=0;j<bits.length;j++){
    const a=j%w?old[j-1]:0,b=j%w<w-1?old[j+1]:0
    const inner=a&&b&&old[j-w]&&old[j+w]&&old[j]
    if(mode==='Grow')bits[j]=a||b||old[j-w]||old[j+w]||old[j]
    else if(mode==='Border')bits[j]=old[j]&&!inner
    else bits[j]=inner
  }
  return mask(bits,w)
}

export function transformPixels(dest,source,w,sel,dx,dy,mode='Move'){
  const h=source.length/w
  const [l,t,a,b]=sel?.box??[0,0,w,h]
  const bits=sel?new Uint8Array(source.length):null
  dest.set(source)
  for(let y=t;y<t+b;y++)for(let x=l;x<l+a;x++){
    const j=y*w+x
    if(!sel||sel.bits[j])dest[j]=0
  }
  for(let y=t;y<t+b;y++)for(let x=l;x<l+a;x++){
    const j=y*w+x
    if(sel&&!sel.bits[j])continue
    let u=x+dx,v=y+dy
    if(mode==='Flip horizontally')u=2*l+a-1-x
    if(mode==='Flip vertically')v=2*t+b-1-y
    if(mode==='Rotate clockwise'){
      u=l+Math.floor((a-b)/2)+b-1-(y-t)
      v=t+Math.floor((b-a)/2)+x-l
    }
    if(u<0||u>=w||v<0||v>=h)continue
    const k=v*w+u
    if(bits)bits[k]=1
    if(source[j]&255)dest[k]=source[j]
  }
  return bits?mask(bits,w):null
}

export function deleteFrame(d,t){
  if(d.frames.length===1)throw Error('Keep at least one frame')
  const [removed]=d.frames.splice(t,1)
  for(const layer of d.layers)delete layer.keys[removed.id]
}


export function scalePixels(dest,source,w,sel,width,height){
  const [l,t,a,b]=sel.box
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||
    l+width>w||t+height>source.length/w)throw Error('Use whole pixels that fit from the top left of the selection')
  const bits=new Uint8Array(source.length)
  dest.set(source)
  for(let j=0;j<source.length;j++)if(sel.bits[j])dest[j]=0
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const j=(t+Math.floor((y+.5)*b/height))*w+l+Math.floor((x+.5)*a/width)
    if(!sel.bits[j])continue
    const k=(y+t)*w+x+l
    bits[k]=1
    if(source[j]&255)dest[k]=source[j]
  }
  const next=mask(bits,w)
  if(!next)throw Error('Resize would remove the selection')
  return next
}

// Remove only the middle of a one-pixel right angle. Remember the ink
// underneath it so a stroke on an existing drawing never erases that art.
export function cleanDab(trail,p,w,x,y,color){
  const j=y*w+x,mid=trail.at(-1),first=trail.at(-2)
  if(mid?.j===j)return
  if(first&&Math.abs(first.x-x)===1&&Math.abs(first.y-y)===1&&
     Math.abs(first.x-mid.x)+Math.abs(first.y-mid.y)===1&&
     Math.abs(x-mid.x)+Math.abs(y-mid.y)===1){
    p[mid.j]=mid.prior
    trail.pop()
  }
  trail.push({x,y,j,prior:p[j]})
  if(trail.length>2)trail.shift()
  p[j]=color
}
