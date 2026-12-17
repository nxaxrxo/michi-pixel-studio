import {line,id,limit,prune} from './model.js'
import {cutout} from './grid.js'

export function removeFlatBackground(d,i,t){
  const layer=d.layers[i].id,frame=d.frames[t],key=frame.cels[layer],src=d.pixels[key]
  if(!src||!src.some(c=>c&255))throw Error('Choose a cel with artwork')
  // An identity grid applies the converter's edge flood without resampling.
  const axis=n=>Uint32Array.from({length:n+1},(_,j)=>j)
  const out=src.slice()
  const result=cutout(src,d.w,d.h,axis(d.w),axis(d.h),out,'auto')
  if(result==='existing alpha')throw Error('This cel already has a transparent background')
  if(result!=='removed')throw Error('No distinct flat background found along the edges')
  if(d.frames.some(f=>f!==frame&&f.cels[layer]===key))frame.cels[layer]=id()
  d.pixels[frame.cels[layer]]=out
}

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

function checkCelBudget(d,count){
  if(count>4096||count*d.w*d.h*4>limit)throw Error('Layer operation exceeds the 4096 cel or 32 MiB artwork limit')
}

export function cloneLayer(d,i){
  if(d.layers.length>=64)throw Error('Maximum 64 layers')
  const src=d.layers[i],copies=new Map()
  for(const f of d.frames){
    const key=f.cels[src.id]
    if(key&&!copies.has(key))copies.set(key,id())
  }
  checkCelBudget(d,Object.keys(d.pixels).length+copies.size)
  const copy={...src,id:id(),keys:{...src.keys},name:src.name.slice(0,95)+' copy'}
  d.layers.splice(i+1,0,copy)
  // cel() detaches on write. Preserve links within the copy only.
  for(const [old,key] of copies)d.pixels[key]=d.pixels[old]
  for(const f of d.frames)if(f.cels[src.id])f.cels[copy.id]=copies.get(f.cels[src.id])
}

function over(top,bottom,opacity,baseOpacity){
  const a=(top&255)*opacity,b=(bottom&255)*baseOpacity*(1-a/255)
  const alpha=a+b
  if(alpha<.5)return 0
  if(!b)return (top&0xffffff00)|Math.round(alpha)
  if(!a)return (bottom&0xffffff00)|Math.round(alpha)
  let result=Math.round(alpha)
  for(let shift=8;shift<=24;shift+=8){
    result|=Math.round(((top>>>shift&255)*a+(bottom>>>shift&255)*b)/alpha)<<shift
  }
  return result
}

export function mergeDown(d,i){
  const top=d.layers[i],base=d.layers[i-1]
  if(!base)throw Error('Select a layer above the bottom layer')
  for(const l of [top,base]){
    if(l.locked||!l.visible)throw Error('Show and unlock both layers before merging')
    if(l.parent||Object.keys(l.keys).length||d.layers.some(child=>child.parent===l.id))
      throw Error('Bake the rig before merging these layers')
  }
  // Different combinations of linked cels can produce more cels than the inputs.
  // Count them before allocating, including keys still used by unrelated layers.
  const pairs=new Map(),retained=new Set()
  const plan=d.frames.map(({cels})=>{
    for(const [layer,key] of Object.entries(cels))if(layer!==top.id&&layer!==base.id)retained.add(key)
    const upper=cels[top.id],lower=cels[base.id]
    if(!upper&&!lower)return
    const pair=(upper??'')+':'+(lower??'')
    if(!pairs.has(pair))pairs.set(pair,{key:id(),upper,lower})
    return pairs.get(pair).key
  })
  checkCelBudget(d,retained.size+pairs.size)
  for(const {key,upper,lower} of pairs.values()){
    const src=d.pixels[upper],dst=d.pixels[lower],out=new Uint32Array(d.w*d.h)
    for(let j=0;j<out.length;j++)out[j]=over(src?.[j],dst?.[j],top.opacity,base.opacity)
    d.pixels[key]=out
  }
  d.frames.forEach(({cels},n)=>{
    delete cels[top.id]
    if(plan[n])cels[base.id]=plan[n]
  })
  base.opacity=1
  d.layers.splice(i,1)
  prune(d)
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
