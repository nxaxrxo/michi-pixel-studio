import {zipSync,unzipSync,strToU8,strFromU8} from './fflate.js'
export const id=()=>crypto.randomUUID()
export const limit=32*1024*1024
export const rgba=hex=>parseInt(hex.slice(1)+'ff',16)
export const hex=n=>'#'+(n>>>8).toString(16).padStart(6,'0')
export const palette=['#44355c','#795e91','#ba93db','#ffb9cf','#e57998','#a34068','#ffaf84','#ffdf9a','#fff6df','#a9dfca','#55ac9d','#366271','#97c8f1','#6974c5','#fdfafe','#212039']
export const layer=name=>({id:id(),name,visible:true,opacity:1,locked:false,parent:null,x:0,y:0,keys:{}})
export const frame=()=>({id:id(),ms:125,cels:{}})
export function project(w=64,h=w){
  return {version:1,w,h,palette:[...palette],layers:[layer('Base'),layer('Detail')],frames:[frame()],pixels:{}}
}
function valid(value){if(!value)throw Error('Damaged or unsupported project')}
const int=(n,max)=>Number.isInteger(n)&&n>0&&n<=max
export function validate(d){
  valid(d && Object.getPrototypeOf(d)===Object.prototype&&Object.getPrototypeOf(d.pixels)===Object.prototype)
  valid(d.version===1&&int(d.w,2048)&&int(d.h,2048))
  valid(Array.isArray(d.layers)&&int(d.layers.length,64)&&Array.isArray(d.frames)&&int(d.frames.length,512))
  valid(Array.isArray(d.palette)&&int(d.palette.length,256)&&d.palette.every(h=>/^#[0-9a-f]{6}$/i.test(h)))
  const names=new Set()
  for(const key of [...d.layers,...d.frames].map(x=>x.id).concat(Object.keys(d.pixels))){
    valid(typeof key==='string'&&/^[a-f0-9-]{36}$/.test(key)&&!names.has(key));names.add(key)
  }
  valid(Object.keys(d.pixels).length<=4096&&Object.keys(d.pixels).length*d.w*d.h*4<=limit)
  for(const p of Object.values(d.pixels))valid(p instanceof Uint32Array&&p.length===d.w*d.h)
  const layers=new Map(d.layers.map(l=>[l.id,l]))
  for(const l of d.layers){
    valid(Object.getPrototypeOf(l.keys)===Object.prototype)
    valid(typeof l.name==='string'&&l.name.length<=100&&typeof l.visible==='boolean'&&typeof l.locked==='boolean')
    valid(Number.isFinite(l.opacity)&&l.opacity>=0&&l.opacity<=1&&Number.isFinite(l.x)&&Number.isFinite(l.y))
    let a=l
    for(let i=0;a.parent!==null;i++){
      a=layers.get(a.parent)
      valid(a&&i<layers.size)
    }
    for(const [k,v] of Object.entries(l.keys))valid(d.frames.some(f=>f.id===k)&&Number.isFinite(v)&&Math.abs(v)<=36000)
  }
  for(const f of d.frames){
    valid(Object.getPrototypeOf(f.cels)===Object.prototype)
    valid(int(f.ms,60000))
    for(const [k,v] of Object.entries(f.cels))valid(layers.has(k)&&typeof v==='string'&&Object.hasOwn(d.pixels,v))
  }
  return d
}
// Stable little-endian words, stored ZIP entries. Canonical encoding also
// detects damaged headers, duplicate names, trailing entries and CRC changes.
export function encode(d){
  validate(d)
  const {pixels,...meta}=d
  const files={'manifest.json':strToU8(JSON.stringify({...meta,ids:Object.keys(pixels)}))}
  for(const [key,p] of Object.entries(pixels)){
    const bytes=new Uint8Array(p.length*4), view=new DataView(bytes.buffer)
    p.forEach((v,i)=>view.setUint32(i*4,v,true))
    files[key+'.rgba']=bytes
  }
  return zipSync(files,{level:0,mtime:new Date(2000,0,1)})
}
export function decode(bytes){
  valid(bytes.byteLength<=limit+2000000)
  if(bytes[0]===123){
    const old=JSON.parse(strFromU8(bytes)),d=project(256)
    valid(old.format==='pixel-studio-probe-1'&&old.side===256&&old.layers.length===2)
    old.layers.forEach((p,i)=>{
      valid(p.length===65536&&p.every(n=>Number.isInteger(n)&&n>=0&&n<=4294967295))
      cel(d,i,0).set(p)
    })
    return d
  }
  let total=0,entries=0
  const files=unzipSync(bytes,{filter:f=>{
    valid(++entries<=4097&&f.compression===0&&f.size===f.originalSize&&(total+=f.size)<=limit+2000000)
    valid(f.name==='manifest.json'||/^[a-f0-9-]{36}\.rgba$/.test(f.name))
    return true
  }})
  const {ids,...d}=JSON.parse(strFromU8(files['manifest.json']))
  valid(Array.isArray(ids)&&ids.length<=4096&&int(d.w,2048)&&int(d.h,2048)&&ids.length*d.w*d.h*4<=limit)
  d.pixels={}
  for(const key of ids){
    valid(/^[a-f0-9-]{36}$/.test(key))
    const b=files[key+'.rgba']
    valid(b.length===d.w*d.h*4)
    const view=new DataView(b.buffer,b.byteOffset,b.length)
    d.pixels[key]=new Uint32Array(d.w*d.h)
    for(let i=0;i<d.w*d.h;i++)d.pixels[key][i]=view.getUint32(i*4,true)
  }
  const canonical=encode(d)
  valid(canonical.length===bytes.length&&bytes.every((v,i)=>canonical[i]===v))
  return d
}
export function fork(d){
  const {pixels,...meta}=d
  return {...structuredClone(meta),pixels:{...pixels}}
}
export function prune(d){
  const used=new Set(d.frames.flatMap(f=>Object.values(f.cels)))
  for(const k of Object.keys(d.pixels))if(!used.has(k))delete d.pixels[k]
  return validate(d)
}
export function cel(d,i,t){
  const key=d.frames[t].cels[d.layers[i].id]??=id()
  if(!d.pixels[key]&&(Object.keys(d.pixels).length>=4096||(Object.keys(d.pixels).length+1)*d.w*d.h*4>limit))throw Error('32 MiB artwork limit. Save a copy first.')
  return d.pixels[key]=d.pixels[key]?.slice()??new Uint32Array(d.w*d.h)
}
export function duplicate(d,t,linked=false){
  const f=structuredClone(d.frames[t])
  f.id=id()
  if(!linked)for(const [k,v] of Object.entries(f.cels)){
    const key=id()
    f.cels[k]=key
    d.pixels[key]=d.pixels[v]
  }
  d.frames.splice(t+1,0,f)
  for(const l of d.layers)if(l.keys[d.frames[t].id]!=null)l.keys[f.id]=l.keys[d.frames[t].id]
}
export function line(x,y,a,b,dab){
  const n=Math.max(Math.abs(x-a),Math.abs(y-b),1)
  for(let i=0;i<=n;i++)dab(Math.round(x+(a-x)*i/n),Math.round(y+(b-y)*i/n))
}
export function fill(p,w,start,ink){
  const old=p[start]
  if(old===ink)return
  const stack=[start]
  p[start]=ink
  function visit(i){if(p[i]===old){p[i]=ink;stack.push(i)}}
  while(stack.length){
    const i=stack.pop()
    if(i%w)visit(i-1)
    if(i%w!==w-1)visit(i+1)
    visit(i-w);visit(i+w)
  }
}
export function angle(d,l,t){
  let a,b,now=0,time=0
  for(const [i,f] of d.frames.entries()){
    if(i===t)now=time
    const v=l.keys[f.id]
    if(v!=null){if(i<=t)a=[time,v];else if(!b)b=[time,v]}
    time+=f.ms
  }
  if(!a||!b)return a?.[1]??b?.[1]??0
  return a[1]+(b[1]-a[1])*(now-a[0])/(b[0]-a[0])
}
// Apply local rotations to the original art, then each ancestor.
export function rigPoint(d, layerIndex, frameIndex, x, y) {
  for (let node=d.layers[layerIndex];node;node=d.layers.find(parent=>parent.id===node.parent)) {
    const radians=angle(d,node,frameIndex)*Math.PI/180
    const u=x-node.x, v=y-node.y
    x=node.x+u*Math.cos(radians)-v*Math.sin(radians)
    y=node.y+u*Math.sin(radians)+v*Math.cos(radians)
  }
  return [x,y]
}
export function pose(d,i,t){
  const l=d.layers[i],p=d.pixels[d.frames[t].cels[l.id]]
  if(!p)return
  const chain=[]
  for(let a=l;a;a=d.layers.find(b=>b.id===a.parent)){
    const rad=angle(d,a,t)*Math.PI/180
    if(rad)chain.unshift([a.x,a.y,Math.cos(rad),Math.sin(rad)])
  }
  if(!chain.length)return p
  const out=new Uint32Array(p.length)
  for(let j=0;j<p.length;j++){
    let x=j%d.w+.5,y=Math.floor(j/d.w)+.5
    for(const [cx,cy,c,s] of chain){
      const u=x-cx,v=y-cy
      x=cx+u*c+v*s;y=cy-u*s+v*c
    }
    if(x>=0&&x<d.w&&y>=0&&y<d.h)out[j]=p[Math.floor(y)*d.w+Math.floor(x)]
  }
  return out
}
export function bake(d){
  if(d.frames.length*d.w*d.h*4>limit)throw Error('Sequence too large')
  const result=fork(d)
  result.pixels={}
  result.layers.forEach(l=>{l.keys={};l.parent=null})
  result.frames.forEach((f,t)=>{
    f.cels={}
    result.layers.forEach((l,i)=>{
      const p=pose(d,i,t)
      if(p)cel(result,i,t).set(p)
    })
  })
  return result
}
// Preserve alpha while comparing colors in OKLab.
function lab(pixel){
  const [r,g,b]=[24,16,8].map(n=>{
    const v=(pixel>>>n&255)/255
    return v<=.04045?v/12.92:((v+.055)/1.055)**2.4
  })
  const l=Math.cbrt(.41222147*r+.53633254*g+.05144599*b)
  const m=Math.cbrt(.2119035*r+.68069955*g+.10739696*b)
  const s=Math.cbrt(.08830246*r+.28171884*g+.6299787*b)
  return [.21045426*l+.79361779*m-.00407205*s,1.9779985*l-2.4285922*m+.4505937*s,.025904*l+.7827718*m-.8086758*s]
}
export function remap(p,palette){
  const options=palette.map(h=>[rgba(h),...lab(rgba(h))])
  const cache=new Map()
  return p.map(v=>{
    if(!(v&255))return v
    const rgb=v>>>8
    if(!cache.has(rgb)){
      const [l,a,b]=lab(v)
      let best=Infinity,match
      for(const [color,x,y,z] of options){
        const dist=(x-l)**2+(y-a)**2+(z-b)**2
        if(dist<best){best=dist;match=color}
      }
      if(cache.size>=65536)cache.clear()
      cache.set(rgb,match&0xffffff00)
    }
    return cache.get(rgb)|(v&255)
  })
}
export function separate(d,i,t,[x,y,w,h]){
  const l=d.layers[i]
  if(l.locked||!l.visible||l.parent||Object.keys(l.keys).length||l.opacity!==1)throw Error('Use an unlocked, unposed layer at full opacity')
  const f=d.frames[t],key=f.cels[l.id]
  if(!key)throw Error('Empty frame')
  const a=layer('Part '+(d.layers.length+1))
  a.x=x+w/2;a.y=y+h/2
  d.layers.splice(i+1,0,a)
  // Unlink this cel before cutting so other frames retain their source.
  const k=id()
  d.pixels[k]=d.pixels[key]
  f.cels[l.id]=k
  if(!d.frames.some(frame=>frame.cels[l.id]===key))delete d.pixels[key]
  const src=cel(d,i,t),dest=cel(d,i+1,t)
  for(let j=y;j<y+h;j++){
    const start=j*d.w+x
    dest.set(src.subarray(start,start+w),start)
    src.fill(0,start,start+w)
  }
}
