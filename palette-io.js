// Michi stores ordered, unique sRGB swatches, without names or alpha.
// Binary formats follow Adobe's Photoshop file format and Aseprite's
// docs/ase-file-specs.md. Print colors are approximated without ICC profiles.
const utf8=new TextEncoder()
const decode=bytes=>new TextDecoder().decode(bytes)
function check(ok,message='Incomplete or invalid palette file.'){
  if(!ok)throw Error(message)
}
function unique(colors){
  const list=[...new Set(colors)]
  check(list.length,'No visible colors found.')
  check(list.length<=256,'Choose a palette with at most 256 colors.')
  return list
}
function rgb(...channels){
  return '#'+channels.map(n=>{
    check(Number.isFinite(n))
    return Math.max(0,Math.min(255,Math.round(n))).toString(16).padStart(2,'0')
  }).join('')
}
const gray=v=>rgb(255*v,255*v,255*v)
const cmyk=(c,m,y,k)=>rgb(...[c,m,y].map(n=>255*(1-n)*(1-k)))
function hsv(h,s,v){
  return rgb(...[5,3,1].map(n=>{
    const k=(n+6*h)%6
    return 255*v*(1-s*Math.max(0,Math.min(k,4-k,1)))
  }))
}
function lab(l,a,b){
  // D50 Lab to XYZ and chromatically adapted sRGB.
  const f=(l+16)/116
  const inverse=t=>t>6/29?t**3:(116*t-16)/903.2963
  const x=.96422*inverse(f+a/500),y=inverse(f),z=.82521*inverse(f-b/200)
  const gamma=t=>255*(t<=.0031308?12.92*t:1.055*t**(1/2.4)-.055)
  return rgb(gamma(3.133856*x-1.616867*y-.490615*z),
    gamma(-.978768*x+1.916142*y+.033454*z),gamma(.071945*x-.228991*y+1.405243*z))
}

function reader(bytes,little=false){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  let pos=0
  function take(n){
    check(n>=0&&pos+n<=bytes.length)
    pos+=n
    return pos-n
  }
  return {
    skip:take,remaining:()=>bytes.length-pos,
    section:n=>reader(bytes.subarray(take(n),pos),little),
    text:n=>decode(bytes.subarray(take(n),pos)),
    byte:()=>bytes[take(1)],word:()=>view.getUint16(take(2),little),
    long:()=>view.getUint32(take(4),little),float:()=>view.getFloat32(take(4),little)
  }
}
function aco(bytes){
  const r=reader(bytes)
  let colors=[]
  while(r.remaining()){
    const version=r.word(),count=r.word()
    check(version===1||version===2)
    colors=[]
    for(let i=0;i<count;i++){
      const space=r.word(),a=r.word(),b=r.word(),c=r.word(),k=r.word()
      if(version===2)r.skip(2*r.long())
      switch(space){
        case 0:colors.push(rgb(a/257,b/257,c/257));break
        case 1:colors.push(hsv(a/65535,b/65535,c/65535));break
        case 2:colors.push(cmyk(...[a,b,c,k].map(n=>1-n/65535)));break
        case 7:colors.push(lab(a/100,(b<<16>>16)/100,(c<<16>>16)/100));break
        case 8:colors.push(gray(a/10000));break
        case 9:colors.push(cmyk(...[a,b,c,k].map(n=>n/10000)));break
        default:throw Error('Unsupported Photoshop ink. Export RGB swatches first.')
      }
    }
  }
  return colors
}
function ase(bytes){
  const r=reader(bytes),colors=[]
  check(r.text(4)==='ASEF'&&r.word()===1)
  r.skip(2)
  const count=r.long()
  for(let i=0;i<count;i++){
    const type=r.word(),block=r.section(r.long())
    if(type!==1)continue
    block.skip(2*block.word())
    const model=block.text(4).toUpperCase()
    const f=block.float
    switch(model){
      case 'RGB ':colors.push(rgb(255*f(),255*f(),255*f()));break
      case 'GRAY':colors.push(gray(f()));break
      case 'CMYK':colors.push(cmyk(f(),f(),f(),f()));break
      case 'LAB ':colors.push(lab(100*f(),f(),f()));break
      default:throw Error('Unsupported ASE color model.')
    }
    block.skip(2)
  }
  return colors
}
function sprite(bytes){
  const r=reader(bytes,true)
  check(r.long()===bytes.length&&r.word()===0xa5e0)
  const frames=r.word()
  r.skip(120)
  // Use the first frame that supplies a palette. Modern chunks take
  // precedence over compatibility copies in the same frame.
  for(let i=0;i<frames;i++){
    const frame=r.section(r.long()-4)
    check(frame.word()===0xf1fa)
    const oldCount=frame.word()
    frame.skip(4)
    const count=frame.long()||oldCount
    const modern=[],legacy=[]
    for(let j=0;j<count;j++){
      const block=frame.section(frame.long()-4),kind=block.word()
      if(kind===0x2019){
        const size=block.long(),first=block.long(),last=block.long()
        check(first<=last&&last<size&&size<=65536)
        block.skip(8)
        for(let index=first;index<=last;index++){
          const flags=block.word(),color=rgb(block.byte(),block.byte(),block.byte())
          modern[index]=block.byte()?color:null
          if(flags&1)block.skip(block.word())
        }
      }else if(kind===4||kind===11){
        let index=0
        const packets=block.word(),scale=kind===11?255/63:1
        for(let packet=0;packet<packets;packet++){
          index+=block.byte()
          const n=block.byte()||256
          check(index+n<=256)
          for(let k=0;k<n;k++)legacy[index++]=rgb(scale*block.byte(),scale*block.byte(),scale*block.byte())
        }
      }
    }
    if(modern.length||legacy.length)return (modern.length?modern:legacy).filter(Boolean)
  }
  return []
}
function textColors(text){
  const lines=text.trim().split(/\r\n?|\n/).map(s=>s.trim()).filter(Boolean)
  const gpl=lines[0]==='GIMP Palette',pal=lines[0]==='JASC-PAL'
  if(gpl||pal){
    if(pal)check(lines[1]==='0100'&&Number(lines[2])===lines.length-3)
    const rows=pal?lines.slice(3):lines.slice(1).filter(s=>!/^#|^(Name|Columns):/i.test(s))
    return rows.map(line=>{
      const match=line.match(/^(\d+)\s+(\d+)\s+(\d+)(?:\s|$)/)
      check(match&&match.slice(1).every(n=>Number(n)<=255))
      return rgb(...match.slice(1).map(Number))
    })
  }
  const tokens=lines.filter(line=>!line.startsWith(';')).join(' ').split(/[\s,;]+/).filter(Boolean)
  return tokens.map(token=>{
    check(/^#?[a-f0-9]{6}$/i.test(token),'Expected six-digit hex colors or a supported palette file.')
    return '#'+token.slice(-6).toLowerCase()
  })
}
export function readPalette(bytes,filename=''){
  if(typeof bytes==='string')return unique(textColors(bytes))
  if(bytes instanceof ArrayBuffer)bytes=new Uint8Array(bytes)
  check(bytes instanceof Uint8Array)
  const ext=filename.toLowerCase().split('.').pop()
  if(decode(bytes.subarray(0,4))==='ASEF')return unique(ase(bytes))
  if(bytes[4]===0xe0&&bytes[5]===0xa5&&['ase','aseprite',''].includes(ext))return unique(sprite(bytes))
  if(ext==='aco')return unique(aco(bytes))
  if(ext==='act'){
    check(bytes.length===768||bytes.length===772)
    const count=(bytes[768]<<8|bytes[769])||256
    check(count<=256)
    return unique(Array.from({length:count},(_,i)=>rgb(...bytes.subarray(i*3,i*3+3))))
  }
  if(decode(bytes.subarray(0,4))==='RIFF'){
    const r=reader(bytes,true)
    r.skip(8)
    check(r.text(4)==='PAL ')
    while(r.remaining()){
      const type=r.text(4),size=r.long(),chunk=r.section(size)
      if(type==='data'){
        check(chunk.word()===0x300)
        return unique(Array.from({length:chunk.word()},()=>{
          const color=rgb(chunk.byte(),chunk.byte(),chunk.byte())
          chunk.skip(1)
          return color
        }))
      }
      r.skip(size%2)
    }
    throw Error('Missing PAL data.')
  }
  return unique(textColors(decode(bytes)))
}

export function writePalette(colors,format){
  const list=unique(colors.map(color=>{
    check(/^#[a-f0-9]{6}$/i.test(color))
    return color.toLowerCase()
  }))
  const rows=list.map(color=>color.slice(1).match(/../g).map(s=>parseInt(s,16)))
  const n=rows.length,lines=rows.map(row=>row.join(' ')).join('\r\n')
  const bytes=[]
  const word=v=>bytes.push(v>>8&255,v&255)
  const long=v=>{word(v>>>16);word(v)}
  const float=new DataView(new ArrayBuffer(4))
  const name=s=>{for(const c of s)word(c.charCodeAt(0));word(0)}
  switch(format.toLowerCase().replace(/^\./,'')){
    case 'hex':case 'txt':return utf8.encode(list.join('\n')+'\n')
    case 'gpl':return utf8.encode('GIMP Palette\nName: Michi\nColumns: 8\n#\n'+lines+'\n')
    case 'pal':return utf8.encode('JASC-PAL\r\n0100\r\n'+n+'\r\n'+lines+'\r\n')
    case 'act':
      bytes.push(...rows.flat())
      while(bytes.length<768)bytes.push(0)
      word(n);word(65535)
      break
    case 'aco':
      for(const version of [1,2]){
        word(version);word(n)
        rows.forEach((row,i)=>{
          word(0)
          row.forEach(c=>word(c*257))
          word(0)
          if(version===2){long(list[i].length+1);name(list[i])}
        })
      }
      break
    case 'ase':
      bytes.push(...utf8.encode('ASEF'))
      word(1);word(0);long(n)
      rows.forEach((row,i)=>{
        const length=list[i].length+1
        word(1);long(20+length*2)
        word(length);name(list[i])
        bytes.push(...utf8.encode('RGB '))
        for(const c of row){
          float.setFloat32(0,c/255)
          long(float.getUint32(0))
        }
        word(2)
      })
      break
    default:throw Error('Unsupported palette export format.')
  }
  return Uint8Array.from(bytes)
}

// Average each cell's interior after rejecting labels and stray pixels
// with a median-centered inlier threshold. Skip transparent cells.
function gridColors({width,height,data},columns,rows){
  const colors=[]
  for(let y=0;y<rows;y++)for(let x=0;x<columns;x++){
    const samples=[]
    const nx=Math.min(19,Math.ceil(width/columns)),ny=Math.min(19,Math.ceil(height/rows))
    for(let i=0;i<ny;i++)for(let j=0;j<nx;j++){
      const u=Math.floor((x+.2+.6*(j+.5)/nx)*width/columns)
      const v=Math.floor((y+.2+.6*(i+.5)/ny)*height/rows)
      const k=4*(u+width*v)
      if(data[k+3]>=128)samples.push([data[k],data[k+1],data[k+2]])
    }
    if(!samples.length)continue
    const median=[0,1,2].map(c=>samples.map(s=>s[c]).sort((a,b)=>a-b)[samples.length>>1])
    const cluster=samples.filter(s=>s.every((v,c)=>Math.abs(v-median[c])<=20))
    if(!cluster.length)colors.push(rgb(...median))
    else colors.push(rgb(...median.map((_,c)=>cluster.reduce((sum,s)=>sum+s[c],0)/cluster.length)))
  }
  return unique(colors)
}

// Weighted median cut. Split the most variable box along its widest
// channel, keeping similarly colored pixels together.
function quantize(points,limit){
  function box(items){
    const lo=[255,255,255],hi=[0,0,0]
    let count=0
    for(const p of items){
      count+=p[3]
      for(let c=0;c<3;c++){
        lo[c]=Math.min(lo[c],p[c])
        hi[c]=Math.max(hi[c],p[c])
      }
    }
    const span=hi.map((v,c)=>v-lo[c]),range=Math.max(...span)
    return {items,count,axis:span.indexOf(range),score:range*Math.sqrt(count)}
  }
  const boxes=[box(points)]
  while(boxes.length<limit){
    const b=boxes.reduce((a,b)=>a.score>=b.score?a:b)
    if(!b.score)break
    b.items.sort((a,c)=>a[b.axis]-c[b.axis])
    let sum=0,k=0
    while(sum<b.count/2&&k<b.items.length-1)sum+=b.items[k++][3]
    boxes.splice(boxes.indexOf(b),1,box(b.items.slice(0,k)),box(b.items.slice(k)))
  }
  return boxes.sort((a,b)=>b.count-a.count).map(({items,count})=>
    rgb(...[0,1,2].map(c=>items.reduce((s,p)=>s+p[c]*p[3],0)/count)))
}

// Detect large flat regions before reducing photographs. Probe local
// neighborhoods rather than all pixels so small type and borders have few
// votes. Only use the clusters when they explain most of the flat area.
function flatColors(width,height,data,limit){
  if(width<8||height<8)return null
  const dx=Math.max(1,Math.floor(width/80)),dy=Math.max(1,Math.floor(height/80))
  const clusters=[]
  let total=0,flat=0
  for(let y=dy;y<height-dy;y+=dy)for(let x=dx;x<width-dx;x+=dx){
    if(data[(y*width+x)*4+3]<128)continue
    total++
    const lo=[255,255,255],hi=[0,0,0],sum=[0,0,0]
    let valid=true
    for(const v of [y-dy,y,y+dy])for(const u of [x-dx,x,x+dx]){
      const k=(v*width+u)*4
      if(data[k+3]<128)valid=false
      for(let c=0;c<3;c++){
        const a=data[k+c]
        lo[c]=Math.min(lo[c],a)
        hi[c]=Math.max(hi[c],a)
        sum[c]+=a
      }
    }
    if(!valid||hi.some((v,c)=>v-lo[c]>16))continue
    flat++
    const match=clusters.find(p=>sum.every((s,c)=>Math.abs(s/9-p[c]/p[3])<=7))
    if(match){
      for(let c=0;c<3;c++)match[c]+=sum[c]/9
      match[3]++
    }else{
      if(clusters.length>=256)return null
      clusters.push([...sum.map(s=>s/9),1])
    }
  }
  if(!total||flat<total*.38)return null
  const stable=clusters.filter(p=>p[3]>=Math.max(3,flat*.004))
  if(stable.length<2||stable.length>limit||stable.reduce((n,p)=>n+p[3],0)<flat*.9)return null
  return stable.map(([r,g,b,n])=>rgb(r/n,g/n,b/n))
}

export function extractPalette({width,height,data},{limit=32,columns=0,rows=0}={}){
  check(Number.isInteger(limit)&&limit>0&&limit<=256,'Choose 1–256 colors.')
  check(width>0&&height>0&&data.length===width*height*4,'Invalid image.')
  if(columns||rows){
    check(Number.isInteger(columns)&&Number.isInteger(rows)&&columns>0&&rows>0&&
      columns<=width&&rows<=height&&columns*rows<=256,'Choose a grid of 1–256 cells within the image.')
    return gridColors({width,height,data},columns,rows)
  }
  const exact=new Map(),bins=new Map()
  // Bound memory for photos. Keep exact RGB for pixel art and swatch strips.
  const step=Math.max(1,Math.ceil(Math.sqrt(width*height/400000)))
  for(let y=0;y<height;y+=step)for(let x=0;x<width;x+=step){
    const i=4*(y*width+x)
    if(data[i+3]<128)continue
    const r=data[i],g=data[i+1],b=data[i+2],color=r<<16|g<<8|b
    if(exact.size<=limit)exact.set(color,true)
    const key=(r>>3)<<10|(g>>3)<<5|b>>3
    let bin=bins.get(key)
    if(!bin){bin=[0,0,0,0];bins.set(key,bin)}
    bin[0]+=r;bin[1]+=g;bin[2]+=b;bin[3]++
  }
  if(exact.size<=limit)return unique([...exact.keys()].map(c=>rgb(c>>16,c>>8&255,c&255)))
  const swatches=flatColors(width,height,data,limit)
  if(swatches)return unique(swatches)
  const points=[...bins.values()].map(([r,g,b,n])=>[r/n,g/n,b/n,n])
  return unique(quantize(points,limit))
}
