import {zlibSync,zipSync,unzipSync,strToU8,strFromU8} from './fflate.js'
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
export function lab(pixel){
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
export function separate(d,i,t,[x,y,w,h],bits=null,copy=false){
  const l=d.layers[i]
  if(l.locked||!l.visible||l.parent||Object.keys(l.keys).length||l.opacity!==1)throw Error('Use an unlocked, unposed layer at full opacity')
  const f=d.frames[t],key=f.cels[l.id]
  if(!key)throw Error('Empty frame')
  const a=layer('Part '+(d.layers.length+1))
  a.x=x+w/2;a.y=y+h/2
  d.layers.splice(i+1,0,a)
  // Unlink this cel before cutting so other frames retain their source.
  let src=d.pixels[key]
  if(!copy){
    const k=id()
    d.pixels[k]=src
    f.cels[l.id]=k
    if(!d.frames.some(frame=>frame.cels[l.id]===key))delete d.pixels[key]
    src=cel(d,i,t)
  }
  const dest=cel(d,i+1,t)
  for(let j=y;j<y+h;j++){
    const start=j*d.w+x
    for(let n=start;n<start+w;n++)if(!bits||bits[n]){
      dest[n]=src[n]
      if(!copy)src[n]=0
    }
  }
}

// Palette references from lospec.com/palette-list/{pico-8,dawnbringer-16,endesga-32}.
const swatches=s=>s.split(' ').map(value=>'#'+value)
export const presets={
  'PICO-8':swatches('000000 1d2b53 7e2553 008751 ab5236 5f574f c2c3c7 fff1e8 ff004d ffa300 ffec27 00e436 29adff 83769c ff77a8 ffccaa'),
  'DawnBringer 16':swatches('140c1c 442434 30346d 4e4a4e 854c30 346524 d04648 757161 597dce d27d2c 8595a1 6daa2c d2aa99 6dc2ca dad45e deeed6'),
  'ENDESGA 32':swatches('be4a2f d77643 ead4aa e4a672 b86f50 733e39 3e2731 a22633 e43b44 f77622 feae34 fee761 63c74d 3e8948 265c42 193c3e 124e89 0099db 2ce8f5 ffffff c0cbdc 8b9bb4 5a6988 3a4466 262b44 181425 ff0044 68386c b55088 f6757a e8b796 c28569')
}
export function parsePalette(text){
  const values=text.trim().split(/[\s,;]+/).map(s=>s.replace(/^#/,'').toLowerCase())
  if(values.length>256||values.some(v=>!/^[a-f0-9]{6}$/.test(v)))
    throw Error('Enter 1–256 six-digit hex colors separated by spaces or commas.')
  return [...new Set(values.map(v=>'#'+v))]
}

// Preserve project swatch order. If compositing introduced another RGB
// color or we run out of alpha slots, defer to the browser's RGBA encoder.
export function indexedPNG({width,height,data},palette){
  if(!palette.length||palette.length>256||data.length!==width*height*4)return null
  const entries=palette.map(rgba)
  const indices=new Map(entries.map((v,i)=>[v,i]))
  const scan=new Uint8Array((width+1)*height)
  for(let y=0,k=0;y<height;y++)for(let x=0;x<width;x++,k+=4){
    const alpha=data[k+3]
    const value=alpha?((data[k]<<24)|(data[k+1]<<16)|(data[k+2]<<8)|alpha)>>>0:0
    let index=indices.get(value)
    if(index===undefined){
      if(entries.length>=256||alpha&&!indices.has((value|255)>>>0))return null
      index=entries.length
      indices.set(value,index)
      entries.push(value)
    }
    scan[y*(width+1)+x+1]=index
  }
  const chunks=[Uint8Array.of(137,80,78,71,13,10,26,10)]
  function chunk(name,bytes){
    const block=new Uint8Array(bytes.length+12),view=new DataView(block.buffer)
    view.setUint32(0,bytes.length)
    block.set(strToU8(name),4)
    block.set(bytes,8)
    let crc=0xffffffff
    for(let i=4;i<block.length-4;i++){
      crc^=block[i]
      for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)
    }
    view.setUint32(block.length-4,~crc)
    chunks.push(block)
  }
  const header=new Uint8Array(13),view=new DataView(header.buffer)
  view.setUint32(0,width);view.setUint32(4,height)
  header[8]=8;header[9]=3
  chunk('IHDR',header)
  chunk('PLTE',Uint8Array.from(entries.flatMap(v=>[v>>>24,v>>>16&255,v>>>8&255])))
  if(entries.length>palette.length)chunk('tRNS',Uint8Array.from(entries,v=>v&255))
  chunk('IDAT',zlibSync(scan,{level:3}))
  chunk('IEND',new Uint8Array())
  const bytes=new Uint8Array(chunks.reduce((n,c)=>n+c.length,0))
  let offset=0
  for(const block of chunks){bytes.set(block,offset);offset+=block.length}
  return bytes
}
