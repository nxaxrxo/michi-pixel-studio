import {scalePixels,cleanDab,mask,combine,shape,polygon,region,resizeMask,transformPixels,deleteFrame,removeFlatBackground,cloneLayer,mergeDown} from './editing.js'
import {project,encode,decode,layer,frame,cel,duplicate,pose,bake,fork,prune,line,angle,rgba,hex,id,limit,separate,remap,rigPoint,presets,parsePalette,indexedPNG} from './model.js'
import {gradient,adjustColors} from './effects.js'
import {openLibrary,showShades,savedPalettes} from './library.js'
import {openTutorial} from './tutorial.js'
import {connectUpdates} from './updates.js'
import {gallery} from './gallery.js'
import {openProjects} from './project-store.js'
import {connect, stashInterrupted, interrupted, clearInterrupted} from './storage.js'
const $=s=>document.getElementById(s)
const stage=$('stage'),paper=$('paper'),art=$('art'),overlay=$('overlay')
let doc=project(),i=1,t=0,tool='Pencil',scale=1,x=0,y=0,grid=false,drag,timer,selection
let store,shelf,current,writing,switching=false
let db,dirty=0,saved=0,busy=false,undo=[],redo=[],onion=false
let editId, pendingWrite, checkpointId
const touches=new Map()
let gesture, rigMode, rigDrag
const canvas=(w,h)=>Object.assign(document.createElement('canvas'),{width:w,height:h})
const ctx=c=>c.getContext('2d',{willReadFrequently:true})
function button(parent,text,action,title=text){
  const b=document.createElement('button')
  b.textContent=text;b.title=title;b.setAttribute('aria-label',title);b.onclick=action;parent.append(b);return b
}
const pressed=(b,on)=>b.setAttribute('aria-pressed',String(on))
function status(s,bad=false){$('status').textContent=s;$('status').classList.toggle('warn',bad)}
function error(e){if($('gallery').open&&shelf)shelf.report(e);else status(e.message||String(e),true)}
function unpack(data){return decode(typeof data==='string'?new TextEncoder().encode(data):data)}
function persist(){
  if(!current)return
  if(busy)return writing
  busy=true
  writing=writeChanges()
  return writing
}
async function writeChanges(){
  try{
    while(saved!==dirty){
      const rev=dirty, writeId=editId
      status('Saving…')
      const bytes=encode(doc)
      pendingWrite={writeId,bytes,head:[current.rev+1,writeId]}
      current=await store.put({...current,writeId},bytes,current.rev)
      saved=rev
      clearInterrupted(writeId,undefined,current.id)
      if(saved===dirty&&checkpointId)clearInterrupted(checkpointId,undefined,current.id)
      // Recovery is secondary. Its quota must never block the project file.
      if(db)try{await db.save(bytes,writeId)}catch{db.close();db=null}
    }
    status('Saved locally · '+current.name)
  }catch(e){status(e.message+' · Unsaved, save a copy',true)}
  finally{busy=false;pendingWrite=null}
}
async function flush(){
  if(busy||saved!==dirty)await persist()
  if(saved!==dirty)throw Error('Unsaved edits · Export a project copy before switching')
}
function identify(meta){
  current=meta
  document.title=meta.name+' · Michi Pixel Studio'
  $('document-name').textContent=meta.name
  $('projects').title='Projects · '+meta.name
}
async function activate(meta,d,active,bytes){
  stop()
  db?.close();db=null
  try{
    db=await connect(meta.id==='legacy'?'':meta.id+':')
    const row=await db.read()
    if(!row)await db.save(bytes,id())
  }catch{db?.close();db=null}
  identify(meta)
  undo=[];redo=[];selection=null;poly=[];t=0;i=active;doc=d
  dirty=saved=0;editId=checkpointId=pendingWrite=null
  shelf.hide()
  choose('Pencil');fit();refresh()
  status('Saved locally · '+meta.name)
}
async function switchTo(task){
  if(switching)throw Error('Project change in progress')
  switching=true
  const editor=document.querySelectorAll('body > header,body > section,body > footer')
  editor.forEach(el=>el.inert=true)
  try{await flush();await task()}finally{
    editor.forEach(el=>el.inert=false);switching=false
  }
}
function openProject(row){
  return switchTo(async()=>{
    const data=await store.read(row.id)
    if(!data||data.meta.trashed)throw Error('Project unavailable · Check Trash or reopen the library')
    const {meta,bytes}=data
    if(meta.id===current?.id&&meta.rev===current.rev){
      shelf.hide();identify(meta);return
    }
    const checkpoint=interrupted({revision:meta.rev,writeId:meta.writeId??meta.id},undefined,meta.id)
    const d=decode(bytes)
    await activate(meta,d,d.layers.length-1,bytes)
    if(checkpoint){
      try{
        const recovered=unpack(checkpoint.data)
        checkpointId=checkpoint.writeId
        change(recovered,recovered.layers.length-1,0,true,null)
      }catch{status('Could not read interrupted edit',true)}
    }
  })
}
function createProject(d,name,active=d.layers.length-1){
  return switchTo(async()=>{
    name=name.trim()
    if(!name||name.length>100)throw Error('Use 1–100 characters')
    const bytes=encode(d)
    const parent=$('gallery').open?shelf.parent:current?.parent??''
    const meta=await store.put({id:id(),kind:'project',parent,name},bytes,0)
    await activate(meta,d,active,bytes)
  })
}
function snapshot(){return {doc,i,t,selection}}
function stop(){const playing=!!timer;clearTimeout(timer);timer=null;if(playing)drawGhosts();pressed($('play'),false);frameControls()}
function change(next,ni=i,nt=t,remember=true,nextMask=selection){
  prune(next)
  stop()
  if(remember){undo.push(snapshot());redo=[]}
  let size=0
  const seen=new Set()
  for(let j=undo.length-1;j>=0;j--){
    for(const p of Object.values(undo[j].doc.pixels))if(!seen.has(p)){seen.add(p);size+=p.byteLength}
    const bits=undo[j].selection?.bits
    if(bits&&!seen.has(bits)){seen.add(bits);size+=bits.byteLength}
    if(size>64*1024*1024||undo.length-j>64){undo.splice(0,j+1);break}
  }
  const resize=doc.w!==next.w||doc.h!==next.h
  doc=next;i=ni;t=nt;dirty++;editId=id()
  selection=nextMask;poly=[]
  if(resize)fit()
  persist();refresh()
}
function edit(fn,ni=i,nt=t){
  if(drag||rigDrag)return
  try{const d=fork(doc);fn(d,d.layers[i],d.frames[t]);change(d,ni,nt)}catch(e){error(e)}
}
function history(forward){
  if(drag||rigDrag)return
  const state=(forward?redo:undo).pop()
  if(!state)return
  ;(forward?undo:redo).push(snapshot())
  change(state.doc,state.i,state.t,false,state.selection)
}
function pixels(c,p){
  const g=ctx(c),im=g.createImageData(c.width,c.height)
  for(let j=0;j<p.length;j++){
    const n=p[j],k=j*4
    im.data[k]=n>>>24;im.data[k+1]=n>>>16&255;im.data[k+2]=n>>>8&255;im.data[k+3]=n&255
  }
  g.putImageData(im,0,0)
}
function words(c){
  const b=ctx(c).getImageData(0,0,c.width,c.height).data
  return Uint32Array.from({length:b.length/4},(_,j)=>{
    const k=j*4
    return ((b[k]<<24)|(b[k+1]<<16)|(b[k+2]<<8)|b[k+3])>>>0
  })
}
function render(d,n,c=art){
  const g=ctx(c)
  if(c.width!==d.w)c.width=d.w
  if(c.height!==d.h)c.height=d.h
  g.clearRect(0,0,d.w,d.h)
  const tmp=canvas(d.w,d.h)
  d.layers.forEach((l,k)=>{
    if(!l.visible)return
    const p=pose(d,k,n)
    if(p){pixels(tmp,p);g.globalAlpha=l.opacity;g.drawImage(tmp,0,0)}
  })
  g.globalAlpha=1
  return c
}
function drawOverlay(){
  const g=ctx(overlay)
  overlay.width=doc.w*scale;overlay.height=doc.h*scale
  if(grid&&scale>=6){
    g.fillStyle='#62557655'
    for(let j=0;j<overlay.width;j+=scale)g.fillRect(j,0,1,overlay.height)
    for(let j=0;j<overlay.height;j+=scale)g.fillRect(0,j,overlay.width,1)
  }
  if(guideAxes&&!rigMode){
    const w=overlay.width,h=overlay.height
    g.save()
    g.beginPath()
    if(guideAxes&1){g.moveTo(w/2,0);g.lineTo(w/2,h)}
    if(guideAxes&2){g.moveTo(0,h/2);g.lineTo(w,h/2)}
    g.lineWidth=1.5;g.setLineDash([5,4])
    g.strokeStyle='#e2baffbd';g.stroke()
    g.lineDashOffset=5;g.strokeStyle='#3918637a';g.stroke()
    g.restore()
  }
  if(rigMode)drawRig(g,rigDrag?.preview??doc)
  if(selection){
    const {bits,box:[left,top,w,h]}=selection
    const width=doc.w
    g.fillStyle='rgba(185,142,255,.23)'
    g.beginPath()
    for(let y=top;y<top+h;y++){
      let run=-1
      for(let x=left;x<left+w;x++){
        const j=y*width+x
        if(!bits[j])continue
        if(run<0)run=x
        const a=x*scale,b=y*scale
        if(!bits[j-width]){g.moveTo(a,b);g.lineTo(a+scale,b)}
        if(!bits[j+width]){g.moveTo(a,b+scale);g.lineTo(a+scale,b+scale)}
        if(x===left||!bits[j-1]){g.moveTo(a,b);g.lineTo(a,b+scale)}
        if(x===left+w-1||!bits[j+1]){
          g.moveTo(a+scale,b);g.lineTo(a+scale,b+scale)
          g.fillRect(run*scale,b,(x-run+1)*scale,scale);run=-1
        }
      }
    }
    g.lineWidth=2;g.strokeStyle='#35264f';g.stroke()
    g.lineWidth=1;g.strokeStyle='white';g.stroke()
  }
  if(poly.length){
    g.beginPath()
    for(const [x,y] of poly)g.lineTo((x+.5)*scale,(y+.5)*scale)
    g.lineWidth=2;g.strokeStyle='#eda9ff';g.stroke()
    g.fillStyle='#ffcbeb'
    for(const [x,y] of poly)g.fillRect((x+.5)*scale-3,(y+.5)*scale-3,6,6)
  }
}
function view(){
  hideMirrors()
  const w=doc.w*scale,h=doc.h*scale
  x=Math.round(Math.max(24-w,Math.min(stage.clientWidth-24,x)))
  y=Math.round(Math.max(24-h,Math.min(stage.clientHeight-24,y)))
  Object.assign(paper.style,{width:w+'px',height:h+'px',left:x+'px',top:y+'px'})
  $('zoom').textContent=Math.round(scale*100)+'%'
  drawOverlay()
}
function fit(){
  const w=stage.clientWidth,h=stage.clientHeight
  const uiScale = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16
  const available=Math.min((w-105*uiScale)/doc.w,(h-148*uiScale)/doc.h,64)
  scale=available>=1?Math.floor(available):Math.max(1/32,2**Math.floor(Math.log2(Math.max(.01,available))))
  x=(w-doc.w*scale)/2+18;y=(h-doc.h*scale)/2;view()
}
function zoom(s,a=stage.clientWidth/2,b=stage.clientHeight/2){
  const z=Math.max(1/32,Math.min(64,Math.floor(4096/Math.max(doc.w,doc.h)),s<1?(s<=0?scale/2:2**Math.round(Math.log2(s))):Math.round(s)))
  x=a-(a-x)*z/scale;y=b-(b-y)*z/scale;scale=z;view()
}
function thumb(c){
  const m=canvas(32,32),g=ctx(m),s=32/Math.max(c.width,c.height)
  g.imageSmoothingEnabled=false;g.drawImage(c,Math.floor((32-c.width*s)/2),Math.floor((32-c.height*s)/2),c.width*s,c.height*s)
  return m
}
function ink(value){
  value=value.toLowerCase()
  showShades($('ramp'),value,doc.palette,ink)
  $('ink').value=value;$('color').textContent=value.toUpperCase()
  for(const b of $('colors').children)pressed(b,b.title===value)
}
// Composite neighboring frames separately from art, sampling and exports.
// The display scales this canvas with the paper, so zooming reuses the ghosts.
const ghosts=canvas(1,1)
ghosts.id='onion-preview'
ghosts.hidden=true
ghosts.setAttribute('aria-hidden','true')
overlay.before(ghosts)
const onionKey='michi-onion'
let skins={before:1,after:0,opacity:25,tint:false}
const validCount=n=>Number.isInteger(n)&&n>=0&&n<=3
try{
  const v=JSON.parse(localStorage.getItem(onionKey))
  if(v&&validCount(v.before)&&validCount(v.after)&&v.before+v.after>0&&
     Number.isInteger(v.opacity)&&v.opacity>0&&v.opacity<=100&&typeof v.tint==='boolean')skins=v
}catch{}
let ghostCache
function drawGhosts(){
  ghosts.hidden=!onion||!!timer||doc.frames.length===1
  if(ghosts.hidden){ghostCache=null;return}
  if(ghostCache?.doc===doc&&ghostCache.t===t&&ghostCache.skins===skins)return
  ghosts.width=doc.w;ghosts.height=doc.h
  const g=ctx(ghosts),tmp=canvas(doc.w,doc.h),preview=ctx(tmp)
  // Paint distant frames first and fade them with distance.
  for(let distance=Math.max(skins.before,skins.after);distance>0;distance--){
    for(const dir of [-1,1]){
      const n=t+dir*distance
      if(!doc.frames[n]||distance>(dir<0?skins.before:skins.after))continue
      render(doc,n,tmp)
      if(skins.tint){
        preview.save()
        preview.globalCompositeOperation='source-atop'
        preview.fillStyle=dir<0?'#ff739e':'#55e4bf'
        preview.globalAlpha=.8
        preview.fillRect(0,0,doc.w,doc.h)
        preview.restore()
      }
      g.globalAlpha=skins.opacity/(100*distance)
      g.drawImage(tmp,0,0)
    }
  }
  ghostCache={doc,t,skins}
}
function scene(){
  render(doc,t)
  drawGhosts()
}
function refresh(){
  drawOverlay();scene()
  $('dim').textContent=doc.w+' × '+doc.h+' px'
  $('undo').disabled=!undo.length;$('redo').disabled=!redo.length
  $('list').replaceChildren()
  doc.layers.forEach((l,k)=>{
    const row=document.createElement('div')
    row.className='row'+(i===k?' current':'')
    icon(button(row,'',()=>edit(d=>d.layers[k].visible=!l.visible)),l.visible?'eye':'hidden',l.visible?'Hide layer':'Show layer')
    const p=doc.pixels[doc.frames[t].cels[l.id]]
    if(p){const c=canvas(doc.w,doc.h);pixels(c,p);row.append(thumb(c))}
    else row.append(canvas(32,32))
    button(row,(l.locked?'▣ ':'')+l.name,()=>{i=k;refresh()})
    $('list').prepend(row)
  })
  $('opacity').value=doc.layers[i].opacity*100
  pressed($('lock'),doc.layers[i].locked)
  $('cloneLayer').disabled=doc.layers.length>=64
  $('mergeDown').disabled=i===0
  const colors=$('colors'),signature=doc.palette.join('')
  if(colors.dataset.palette!==signature){
    colors.dataset.palette=signature
    colors.replaceChildren()
    for(const h of doc.palette){
      const swatch=button(colors,'',()=>ink(h),h.toLowerCase())
      swatch.style.background=h
      const [r,g,b]=h.slice(1).match(/../g).map(x=>parseInt(x,16))
      swatch.style.color=.21*r+.72*g+.07*b>145?'#241d37':'#fff'
    }
    ink($('ink').value)
  }
  $('frames').replaceChildren()
  doc.frames.forEach((f,k)=>{
    const b=button($('frames'),String(k+1),()=>{stop();t=k;refresh()},'Frame '+(k+1)+' · '+f.ms+' ms')
    pressed(b,k===t)
    if(doc.frames.length*doc.w*doc.h<4000000)b.append(thumb(render(doc,k,canvas(doc.w,doc.h))))
  })
  $('frames').children[t].scrollIntoView({block:'nearest',inline:'nearest'})
  $('part').disabled=!selection
  frameControls()
  toolOptions()
}
function modal(title,fields,accept,ok='Apply'){
  stop()
  $('heading').textContent=title
  $('fields').replaceChildren()
  const inputs={}
  for(const [name,value] of Object.entries(fields)){
    if(value instanceof Node){$('fields').append(value);continue}
    const label=document.createElement('label')
    label.textContent=name
    const v=document.createElement(Array.isArray(value)?'select':'input')
    v.setAttribute('aria-label',name)
    if(Array.isArray(value))value.forEach(s=>v.add(new Option(s,s)))
    else{v.type=typeof value==='number'?'number':'text';v.value=value}
    inputs[name]=v;label.append(v);$('fields').append(label)
  }
  icon($('ok'),'ok',ok)
  let accepting=false
  $('dialog').oncancel=e=>{if(accepting)e.preventDefault()}
  $('ok').onclick=async()=>{
    if(accepting)return
    accepting=true;$('close').disabled=true
    try{
      const data=Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,v.type==='number'?v.valueAsNumber:v.value]))
      if(await accept(data)!==false)$('dialog').close()
    }catch(e){$('heading').textContent=e.message}
    finally{accepting=false;$('close').disabled=false}
  }
  $('dialog').showModal()
  return inputs
}
$('close').onclick=()=>$('dialog').close()
const icons={
  Pencil:'M4 20l5-1L21 7l-4-4L5 15z M14 6l4 4',
  Eraser:'M9 20L3 14 14 3l7 7-10 10H9Zm-2-10 7 7M10 20h11',
  Gradient:'M3 5v14M6 5v14M9 5v6m0 2v6m4-14v3m0 4v2m0 3v2m4-14v1m0 5v1m0 6v1m4-11v1m0 6v1',
  Fill:'M4 3l11 11M11 5l8 8-8 8-8-8zM4 13h14M21 16q-3 5 0 5t0-5',
  Pick:'M14 5l5 5M15 7l4-4 2 2-4 4M14 7 4 17v3h3L17 10',
  Line:'M4 20 20 4M3 19h2v2H3zM19 3h2v2h-2z',
  Rectangle:'M3 5h18v14H3z',Ellipse:'M21 12a9 7 0 1 1-18 0 9 7 0 1 1 18 0',
  Select:'M4 8V4h4m4 0h2m3 0h3v4m0 4v2m0 3v3h-4m-4 0h-2m-3 0H4v-4m0-4v-2',
  Move:'M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4M18 8l4 4-4 4',
  Pan:'M6 11V6a1.5 1.5 0 013 0v5-8a1.5 1.5 0 013 0v8-7a1.5 1.5 0 013 0v7-4a1.5 1.5 0 013 0v9q-1 6-7 6-3 0-5-3l-4-6q0-3 4 0z',
  undo:'M9 5 3 11l6 6M4 11h10q7 0 7 8',redo:'M15 5l6 6-6 6m5-6H10q-7 0-7 8',
  panels:'M3 4h18v16H3zM14 4v16',
  play:'M6 4v16l14-8z'
}
const actionIcons = {
  projects:['Projects','M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'],
  palettes:['Palette library','M3 4h5v16H3zM11 4v16m3-15 4-1 4 15-4 1z'],
  deleteFrame:['Delete frame','M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7'],
  earlier:['Move frame earlier','M5 5v14m14-7H9m5-5-5 5 5 5'],
  later:['Move frame later','M19 5v14M5 12h10m-5-5 5 5-5 5'],
  removeBg:["Remove flat background from current cel","M3 5v4M3 5h4M17 5h4v4M3 15v4h4M21 15v4h-4M7 16l8-8 2 2-8 8H7zM11 12l2 2M8 7V3M6 5h4"],
  convert:["Precision pixel converter","M3 4h7v7H3zM14 4h3v3h-3zM3 15h4v4H3zM12 16h9m-4-4 4 4-4 4"],
  "apply-update":["Apply app update","M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"],
  "models-button":["3D to pixels","M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10"],
  "leave-rig":["Exit canvas rig mode","M6 6l12 12M18 6 6 18"],
  tutorial:["Studio guide","M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM9 9a3 3 0 1 1 4 3l-1 1v1m0 3h.01"],
  "new": [
    "New canvas",
    "M12 5v14M5 12h14"
  ],
  "open": [
    "Open file",
    "M3 19V6h6l2 3h10v10zM3 19l3-7h15"
  ],
  "backup": [
    "Save a .pixel copy",
    "M4 4h13l3 3v13H4zM8 4v5h8V4M8 20v-6h8v6"
  ],
  "export": [
    "Export PNG",
    "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"
  ],
  "settings": [
    "Settings",
    "M9 3h6l1 3 3 1 2 4-2 2v3l-3 3h-3l-2 2-4-2-1-3-3-1V9l3-1 1-3z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"
  ],
  "minus": [
    "Zoom out",
    "M5 12h14"
  ],
  "plus": [
    "Zoom in",
    "M12 5v14M5 12h14"
  ],
  "fit": [
    "Fit canvas",
    "M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"
  ],
  "grid": [
    "Toggle pixel grid",
    "M4 4h16v16H4zM4 9h16M4 15h16M9 4v16M15 4v16"
  ],
  "map": [
    "Map cel to palette",
    "M3 7h15m-4-4 4 4-4 4M6 17h15m-11-4-4 4 4 4"
  ],
  "up": [
    "Move layer up",
    "M12 20V4m-6 6 6-6 6 6"
  ],
  "down": [
    "Move layer down",
    "M12 4v16m-6-6 6 6 6-6"
  ],
  "add": [
    "Add layer",
    "M12 5v14M5 12h14"
  ],
  "cloneLayer": [
    "Duplicate layer across all frames",
    "M4 14V4h10M9 9h11v11H9zM12 14.5h5M14.5 12v5"
  ],
  "mergeDown": [
    "Merge down across all frames",
    "M4 4h16M12 8v8m-4-4 4 4 4-4M4 20h16"
  ],
  "part": [
    "Cut selection to layer",
    "M3 4h10v10H3zM11 18v2h9v-9h-3M16 5l3 3-3 3"
  ],
  "lock": [
    "Toggle layer lock",
    "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3"
  ],
  "rename": [
    "Rename layer",
    "M4 19l5-1L21 6l-4-4L5 14zM14 5l4 4M12 21h8"
  ],
  "remove": [
    "Delete layer",
    "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"
  ],
  "rig": [
    "Rig and pose",
    "M5 17l7-10 7 11M7 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM14 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM21 19a2 2 0 1 1-4 0 2 2 0 0 1 4 0z"
  ],
  "restore": [
    "Restore previous revision",
    "M3 4v6h6M3 10a9 9 0 1 1 2 8m7-11v6l4 2"
  ],
  "onion": [
    "Onion skin",
    "M12 3c0 5-8 6-8 12a8 7 0 0 0 16 0c0-6-8-7-8-12zm0 5c-1 4-4 5-4 8m4-8c1 4 4 5 4 8"
  ],
  "append": [
    "Add frame",
    "M12 5v14M5 12h14"
  ],
  "copy": [
    "Duplicate frame",
    "M8 8h12v12H8zM16 5V4H4v12h1"
  ],
  "link": [
    "Duplicate linked frame",
    "M10 14l4-4m-6 7-2 2a4 4 0 0 1-5-5l4-4a4 4 0 0 1 5 0m4 4a4 4 0 0 0 5 0l4-4a4 4 0 0 0-5-5l-2 2"
  ],
  "frame": [
    "Frame timing",
    "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM12 6v6l4 2"
  ],
  "close": [
    "Cancel",
    "M6 6l12 12M18 6 6 18"
  ],
  "ok": [
    "Confirm",
    "M4 12l5 5L20 6"
  ],
  "eye": [
    "Hide layer",
    "M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"
  ],
  "hidden": [
    "Show layer",
    "M3 12s4 5 9 5 9-5 9-5M6 15l-2 3m14-3 2 3m-8-1v3"
  ]
}
for (const [key, [, path]] of Object.entries(actionIcons)) icons[key] = path

function icon(b,k,title=k){
  b.title=title;b.classList.add('icon');b.setAttribute('aria-label',title)
  b.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[k]+'"/></svg>'
}
let method='Box',operation='Replace',tolerance=0,allLayers=false,globalFill=false
let solid=false,round=false,clean=false,poly=[],clipboard=null
let mirrorX=false,mirrorY=false,guideAxes=0
let gradientEnd='#fff6df'
let ramp={steps:8,radial:false,dither:false,preserve:false}
function gradientOptions(){
  const fields=modal('Gradient settings',{
    Shape:['Linear','Radial'],Steps:ramp.steps,
    Pattern:['Bands','Ordered dither'],Target:['Fill area','Preserve alpha']
  },v=>{
    if(!Number.isInteger(v.Steps)||v.Steps<2||v.Steps>64)throw Error('Use 2–64 whole color steps')
    ramp={steps:v.Steps,radial:v.Shape==='Radial',dither:v.Pattern==='Ordered dither',preserve:v.Target==='Preserve alpha'}
  })
  fields.Shape.selectedIndex=+ramp.radial
  fields.Pattern.selectedIndex=+ramp.dither
  fields.Target.selectedIndex=+ramp.preserve
  fields.Steps.min=2;fields.Steps.max=64
}
function colorEffects(){
  if(!writable())return status('Choose an unlocked, visible, unposed layer',true)
  const src=doc.pixels[doc.frames[t].cels[doc.layers[i].id]]
  if(!src)return status('Choose a cel with artwork',true)
  // Preview only the current cel, cropping to the selection and bounding slider work.
  const [left,top,width,height]=selection?.box??[0,0,doc.w,doc.h]
  const ratio=Math.min(1,320/Math.max(width,height))
  const preview=canvas(Math.max(1,Math.round(width*ratio)),Math.max(1,Math.round(height*ratio)))
  preview.style.imageRendering='pixelated'
  preview.setAttribute('aria-label','Active cel preview')
  const sampled=new Uint32Array(preview.width*preview.height),out=sampled.slice()
  const clip=selection?{bits:new Uint8Array(sampled.length)}:null
  for(let j=0;j<sampled.length;j++){
    const x=left+Math.floor((j%preview.width+.5)*width/preview.width)
    const y=top+Math.floor((Math.floor(j/preview.width)+.5)*height/preview.height)
    sampled[j]=src[y*doc.w+x]
    if(clip)clip.bits[j]=selection.bits[y*doc.w+x]
  }
  const params=()=>Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,k==='Effect'?v.value:v.valueAsNumber]))
  const fields=modal(selection?'Color effects · selection':'Color effects · active cel',{
    preview,Effect:['Adjust','Grayscale','Invert','Sepia','Posterize'],Hue:0,Saturation:0,Brightness:0,Contrast:0
  },()=>{
    const d=fork(doc),p=cel(d,i,t)
    adjustColors(p,src,selection,params())
    if(p.some((v,j)=>v!==src[j]))change(d)
  })
  function update(){
    adjustColors(out,sampled,clip,params())
    pixels(preview,out)
  }
  for(const name of ['Hue','Saturation','Brightness','Contrast']){
    const field=fields[name],amount=document.createElement('span')
    field.type='range'
    field.min=name==='Hue'?-180:-100;field.max=name==='Hue'?180:100
    field.value=0
    field.parentElement.append(amount)
    field.oninput=()=>{amount.textContent=field.value+(name==='Hue'?'°':'%');update()}
    amount.textContent=name==='Hue'?'0°':'0%'
  }
  fields.Effect.onchange=update
  update()
}
const choices={
  Effects:'M10 3c0 6 2 8 8 8-6 0-8 2-8 9 0-7-2-9-8-9 6 0 8-2 8-8M19 2v5m-2.5-2.5h5M19 16v5m-2.5-2.5h5',
  Ramp:'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4',
  MirrorX:'M12 2v20M3 17h6V7zM21 17h-6V7z',
  MirrorY:'M2 12h20M7 3v6h10zM7 21v-6h10z',
  Box:'M4 4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6m0-4V4',
  Oval:'M10 5C6 5 3 8 3 11m0 3c1 3 4 5 7 5m4 0c4 0 7-3 7-6m0-3c-1-3-4-5-7-5',
  Lasso:'M8 16C-1 14 2 4 13 4c11 0 11 13-1 13M8 16c-4 0-3 5 1 4 4-2 2-6-1-4m3 2 4 3',
  Polygon:'M4 8l9-5 8 8-5 10-12-4zM4 8h1m8-5h1m2 18h1',
  Wand:'M3 19 14 8l3 3L6 22zM11 11l3 3M5 4v4M3 6h4m12-4v4m-2-2h4m-1 11v4m-2-2h4',
  Color:'M12 2C10 6 5 11 5 15a7 7 0 1014 0C19 11 14 6 12 2M8 15q0 3 3 3',
  Add:'M5 12h14M12 5v14',Subtract:'M5 12h14',
  Intersect:'M3 4h12v12H3zM9 9h12v12H9zM9 14l5-5m-2 7 3-3',
  Finish:'M4 12l5 5L20 6',Clear:'M6 6l12 12M6 18 18 6',
  Resize:'M4 10V4h6M4 4l6 6m10 4v6h-6m6 0-6-6M4 14v6h6m4-16h6v6',
  Options:'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4',
  Solid:'M3 13 12 4l9 9-9 9zM7 9l8 8m-5-11 8 8M5 12l7 7',
  Clean:'M3 16h5v5H3zM10 10h5v5h-5zM16 3h5v5h-5zM6 3v6M3 6h6M19 15v4M17 17h4',
  Round:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0'
}
const drawingHint=document.createElement('div')
drawingHint.id='drawing-hint'
drawingHint.setAttribute('role','status')
drawingHint.hidden=true
stage.append(drawingHint)
let hintTimer
function hint(message){
  clearTimeout(hintTimer)
  drawingHint.textContent=message
  drawingHint.hidden=false
  hintTimer=setTimeout(()=>drawingHint.hidden=true,3200)
}
const mirrorCursors=Array.from({length:3},()=>{
  const mark=document.createElement('span')
  mark.className='mirror-cursor'
  mark.hidden=true
  paper.append(mark)
  return mark
})
function hideMirrors(){for(const mark of mirrorCursors)mark.hidden=true}
function previewMirrors(e,a,b){
  if(!guideAxes||rigMode||timer||mousePan||touches.size||e.target!==stage||
    a<0||b<0||a>=doc.w||b>=doc.h)return hideMirrors()
  const nx=doc.w-1-a,ny=doc.h-1-b
  const reflected=[mirrorX&&[nx,b],mirrorY&&[a,ny],mirrorX&&mirrorY&&[nx,ny]]
  mirrorCursors.forEach((mark,k)=>{
    const pt=reflected[k]
    mark.hidden=!pt||pt[0]===a&&pt[1]===b||!!(selection&&!selection.bits[pt[1]*doc.w+pt[0]])
    if(mark.hidden)return
    const radius=Math.max(2,scale*.42)
    mark.style.cssText='left:'+((pt[0]+.5)*scale-radius)+'px;top:'+((pt[1]+.5)*scale-radius)+'px;width:'+2*radius+'px;height:'+2*radius+'px'
  })
}
function symmetryHint(){
  hint(mirrorX&&mirrorY?'Symmetry · Draw once to paint all four quadrants':
    mirrorX?'Symmetry · Paint left and right together':
    mirrorY?'Symmetry · Paint top and bottom together':'Symmetry off')
}
function toggleClean(){
  clean=!clean
  if(clean){$('size').value=1;$('size').oninput()}
  hint(clean?'Pixel Perfect · 1 px lines and shapes, automatic freehand corner cleanup':'Pixel Perfect off')
}
function toolOptions(){
  const bar=$('options'),scroll=bar.scrollLeft
  bar.replaceChildren()
  bar.hidden=!!rigMode
  function add(name,label,active,fn){
    icons[name]=choices[name]
    const b=button(bar,'',()=>{if(!drag&&!rigDrag){fn();toolOptions()}},label)
    icon(b,name,label)
    if(active!=null)pressed(b,active)
    return b
  }
  if(tool==='Select'){
    for(const [name,label] of Object.entries({Box:'Rectangle selection',Oval:'Ellipse selection',Lasso:'Freehand lasso',Polygon:'Polygon lasso',Wand:'Magic wand',Color:'Select matching color'}))
      add(name,label,method===name,()=>{poly=[];method=name;drawOverlay()})
    if(method==='Polygon')add('Finish','Finish polygon',null,finishPolygon)
    for(const name of ['Add','Subtract','Intersect'])
      add(name,name+' selection',operation===name,()=>operation=operation===name?'Replace':name)
  }
  if(tool==='Gradient'){
    const end=document.createElement('input')
    end.type='color';end.value=gradientEnd;end.title='Gradient end color'
    end.setAttribute('aria-label',end.title)
    end.style.cssText='width:2.75rem;height:2.75rem;flex:none;cursor:pointer;padding:.3rem'
    end.oninput=()=>gradientEnd=end.value
    bar.append(end)
    add('Ramp','Gradient settings',null,gradientOptions)
  }
  const canMirror=['Pencil','Line','Eraser','Ellipse','Rectangle'].includes(tool)
  if(canMirror){
    const perfect=add('Clean','Pixel-perfect corners (1 px)',clean,toggleClean)
    perfect.id='pixelPerfect'
    perfect.setAttribute('aria-keyshortcuts','P')
    perfect.setAttribute('aria-label','Pixel Perfect · 1 px and freehand corner cleanup (P)')
    if(['Rectangle','Ellipse'].includes(tool))add('Solid','Filled shape',solid,()=>solid=!solid)
    add('Round','Round brush',round,()=>round=!round)
    add('MirrorX','Mirror left and right',mirrorX,()=>{mirrorX=!mirrorX;symmetryHint()})
    add('MirrorY','Mirror top and bottom',mirrorY,()=>{mirrorY=!mirrorY;symmetryHint()})
  }
  const axes=canMirror?Number(mirrorX)+2*Number(mirrorY):0
  if(guideAxes!==axes){
    hideMirrors()
    guideAxes=axes
    drawOverlay()
    if(onion)scene()
  }
  if(selection)add('Resize','Resize selection',null,()=>{
    const [,,Width,Height]=selection.box
    modal('Resize selection',{Width,Height},v=>{
      if(!writable())throw Error('Choose an unlocked, visible, unposed layer')
      const d=fork(doc),p=cel(d,i,t)
      const next=scalePixels(p,p.slice(),doc.w,selection,v.Width,v.Height)
      change(d,i,t,true,next)
    })
  })
  if(tool==='Select'||selection||clipboard||tool==='Fill')add('Options','Selection and fill options',null,optionsMenu)
  if(selection||tool==='Select')add('Clear','Deselect',null,deselect)
  add('Effects','Color effects',null,colorEffects)
  bar.hidden=!!rigMode||!bar.children.length
  bar.scrollLeft=scroll
}
function deselect(){
  selection=null;poly=[];operation='Replace';refresh()
}
function finishPolygon(){
  if(poly.length<3)return status('Place at least three points',true)
  selection=combine(selection,polygon(doc.w,doc.h,poly),doc.w,operation)
  poly=[];refresh()
}
function sampleLayer(){
  return allLayers?words(art):doc.pixels[doc.frames[t].cels[doc.layers[i].id]]??new Uint32Array(doc.w*doc.h)
}
function writable(){
  const l=doc.layers[i]
  return !l.locked&&l.visible&&!l.parent&&!Object.keys(l.keys).length
}
function selectionAction(action){
  if(action==='Adjust settings')return
  const {w,h}=doc
  if(action==='Select all'||action==='Select opaque pixels'||action==='Invert'){
    const bits=new Uint8Array(w*h)
    if(action==='Select all')bits.fill(1)
    else if(action==='Select opaque pixels'){
      const p=sampleLayer()
      for(let j=0;j<bits.length;j++)bits[j]=(p[j]&255)>0
    }else for(let j=0;j<bits.length;j++)bits[j]=!selection?.bits[j]
    selection=mask(bits,w);refresh();return
  }
  if(!selection&&action!=='Paste in place')throw Error('Select pixels first')
  if(['Grow','Shrink','Border'].includes(action)){
    selection=resizeMask(selection,w,action);refresh();return
  }
  if(action==='Cut to layer'||action==='Copy to layer'){
    const d=fork(doc)
    separate(d,i,t,selection.box,selection.bits,action==='Copy to layer')
    change(d,i+1);return
  }
  if(!writable())throw Error('Choose a visible, unlocked, unposed layer')
  const d=fork(doc),p=cel(d,i,t)
  if(action==='Copy'||action==='Cut'){
    clipboard={w,h,selection,p:p.slice()}
    if(action==='Copy'){toolOptions();status('Copied selection');return}
  }
  let next=selection
  if(action==='Paste in place'){
    if(!clipboard||clipboard.w!==w||clipboard.h!==h)throw Error('Copy pixels from a canvas of this size first')
    next=clipboard.selection
    for(let j=0;j<p.length;j++)if(next.bits[j]&&(clipboard.p[j]&255))p[j]=clipboard.p[j]
  }else if(action==='Cut'||action==='Delete pixels'){
    for(let j=0;j<p.length;j++)if(selection.bits[j])p[j]=0
  }else next=transformPixels(p,p.slice(),w,selection,0,0,action)
  change(d,i,t,true,next)
  if(action==='Paste in place')choose('Move')
}
function optionsMenu(){
  const actions=['Adjust settings','Select all','Select opaque pixels','Invert']
  if(selection)actions.push('Grow','Shrink','Border','Flip horizontally','Flip vertically','Rotate clockwise','Copy','Cut','Delete pixels','Copy to layer','Cut to layer')
  if(clipboard)actions.push('Paste in place')
  const fields=modal('Selection & fill',{Action:actions,'Color tolerance':tolerance,Sample:['Active layer','Visible layers'],Fill:['Connected pixels','All matching pixels']},v=>{
    if(!Number.isInteger(v['Color tolerance'])||v['Color tolerance']<0||v['Color tolerance']>255)throw Error('Use a tolerance from 0 to 255')
    tolerance=v['Color tolerance'];allLayers=v.Sample==='Visible layers';globalFill=v.Fill==='All matching pixels'
    selectionAction(v.Action)
  })
  fields.Sample.selectedIndex=+allLayers;fields.Fill.selectedIndex=+globalFill
}
function choose(k){
  if(drag||rigDrag)return
  if(rigMode)setRigMode(null)
  if(k!==tool&&poly.length){poly=[];drawOverlay()}
  if(tool!==k)$('options').scrollLeft=0
  tool=k;toolOptions()
  for(const b of $('tools').children)pressed(b,b.title===k)
  stage.style.cursor=k==='Pan'?'grab':'crosshair'
}
for(const k of Object.keys(icons))if($(k))icon($(k),k,actionIcons[k]?.[0]??(k[0].toUpperCase()+k.slice(1)))
else if(!actionIcons[k])icon(button($('tools'),'',()=>choose(k)),k)
choose(tool)
const root = document.documentElement
const systemTheme = matchMedia('(prefers-color-scheme: dark)')
let preferences = {'One finger':'Pan',Theme:'Dark', 'Interface size':'100%'}
try {
  const priorTheme = localStorage.getItem('theme')
  if (priorTheme === 'light') preferences.Theme = 'Light'
  const savedPreferences = JSON.parse(localStorage.getItem('michi-appearance'))
  if(savedPreferences?.['One finger']==='Draw')preferences['One finger']='Draw'
  if (['System','Light','Dark'].includes(savedPreferences?.Theme)) preferences.Theme = savedPreferences.Theme
  if (['80%','90%','100%','110%','125%','150%'].includes(savedPreferences?.['Interface size'])) {
    preferences['Interface size'] = savedPreferences['Interface size']
  }
} catch {}
function applyAppearance() {
  const dark = preferences.Theme === 'System' ? systemTheme.matches : preferences.Theme === 'Dark'
  root.dataset.theme = dark ? 'dark' : 'light'
  root.style.fontSize = (16 * parseFloat(preferences['Interface size']) / 100) + 'px'
  document.querySelector('meta[name=theme-color]').content = dark ? '#242139' : '#f6f4fd'
}
systemTheme.addEventListener('change', applyAppearance)
applyAppearance()
$('models-button').onclick = async () => {
  const button = $('models-button')
  button.disabled = true
  stop()
  try {
    const {openModels}=await import('./model-workspace.js')
    openModels($('models'),{
      width:doc.w,height:doc.h,palette:doc.palette,icon,
      async capture({width,height,frames,duration,mode}) {
        if(mode==='layer'){
          const next=fork(doc)
          next.layers.push(layer('3D capture'))
          cel(next,next.layers.length-1,t).set(frames[0])
          change(next,next.layers.length-1)
        }else{
          const next=project(width,height)
          next.palette=[...doc.palette]
          next.layers[1].name='3D capture'
          next.frames=frames.map(()=>({...frame(),ms:duration}))
          frames.forEach((pixels,n)=>cel(next,1,n).set(pixels))
          await createProject(next,'3D capture')
        }
      }
    })
  }catch(e){error(e)}
  finally{button.disabled=false}
}
$('tutorial').onclick = () => { stop(); openTutorial($('guide'), icon) }
$('settings').onclick = () => {
  const fields = modal('Settings', {
    'One finger':['Pan','Draw'],
    Theme: ['System','Light','Dark'],
    'Interface size': ['80%','90%','100%','110%','125%','150%']
  }, values => {
    preferences = values
    applyAppearance()
    try { localStorage.setItem('michi-appearance', JSON.stringify(preferences)) } catch {}
  }, 'Save settings')
  for (const [name, field] of Object.entries(fields)) field.value = preferences[name]
}
$('panels').onclick=()=>document.body.classList.toggle(innerWidth<=850?'show':'focus')
$('palettes').onclick=()=>{
  stop()
  openLibrary({palette:doc.palette,ink:$('ink').value,download,icon,apply(colors,base){
    const d=fork(doc)
    d.palette=colors
    change(d)
    ink(base)
  }})
}
$('ink').oninput=e=>ink(e.target.value)
$('size').oninput=()=>{
  $('width').textContent=$('size').value+' px'
  if(+$('size').value!==1&&clean){clean=false;toolOptions();hint('Pixel Perfect off · Press P for a 1 px brush')}
}
$('undo').onclick=()=>history(false)
$('redo').onclick=()=>history(true)
$('grid').onclick=()=>{grid=!grid;pressed($('grid'),grid);drawOverlay()}
$('fit').onclick=fit
$('plus').onclick=()=>zoom(scale<1?scale*2:scale+1)
$('minus').onclick=()=>zoom(scale-1)
$('lock').onclick=()=>edit((d,l)=>l.locked=!l.locked)
$('opacity').onchange=e=>edit((d,l)=>l.opacity=e.target.value/100)
$('cloneLayer').onclick=()=>edit(d=>cloneLayer(d,i),i+1)
$('mergeDown').onclick=()=>edit(d=>mergeDown(d,i),i-1)
$('add').onclick=()=>edit(d=>d.layers.push(layer('Layer '+(d.layers.length+1))),doc.layers.length)
$('remove').onclick=()=>{if(doc.layers.length>1)edit((d,l)=>{
  d.layers.splice(i,1)
  for(const f of d.frames)delete f.cels[l.id]
  for(const a of d.layers)if(a.parent===l.id)a.parent=null
},Math.max(i-1,0))}
$('rename').onclick=()=>modal('Layer',{Name:doc.layers[i].name},v=>edit((d,l)=>l.name=v.Name.slice(0,100)))
for(const [name,by] of [['up',1],['down',-1]])$(name).onclick=()=>{
  if(doc.layers[i+by])edit((d,l)=>{d.layers.splice(i,1);d.layers.splice(i+by,0,l)},i+by)
}
function frameControls(){
  $('deleteFrame').disabled=!!timer||doc.frames.length===1
  $('earlier').disabled=!!timer||t===0
  $('later').disabled=!!timer||t===doc.frames.length-1
}
function reorder(by){
  const to=t+by
  if(doc.frames[to])edit(d=>d.frames.splice(to,0,...d.frames.splice(t,1)),i,to)
}
$('earlier').onclick=()=>reorder(-1)
$('later').onclick=()=>reorder(1)
$('deleteFrame').onclick=()=>edit(d=>deleteFrame(d,t),i,Math.min(t,doc.frames.length-2))
$('append').onclick=()=>edit(d=>d.frames.splice(t+1,0,frame()),i,t+1)
$('copy').onclick=()=>edit(d=>duplicate(d,t),i,t+1)
$('link').onclick=()=>edit(d=>duplicate(d,t,true),i,t+1)
$('frame').onclick=()=>{
  const counts=['0','1','2','3']
  const values=modal('Frame '+(t+1),{
    Milliseconds:doc.frames[t].ms,Action:['Set duration','Unlink cel','Delete frame'],
    heading:Object.assign(document.createElement('h4'),{textContent:'Onion skin'}),
    'Previous frames':counts,'Next frames':counts,'Opacity (%)':skins.opacity,
    'Onion colors':['Original','Rose before, mint after']
  },v=>{
    const del=v.Action==='Delete frame'
    if(del&&doc.frames.length===1)throw Error('Keep at least one frame')
    if(v.Action==='Set duration'&&(!Number.isInteger(v.Milliseconds)||v.Milliseconds<1||v.Milliseconds>60000))
      throw Error('Use 1–60000 milliseconds')
    const before=+v['Previous frames'],after=+v['Next frames']
    const opacity=+v['Opacity (%)'],tint=v['Onion colors']!=='Original'
    if(!before&&!after)throw Error('Choose a previous or next frame, or toggle the onion off')
    if(before!==skins.before||after!==skins.after||opacity!==skins.opacity||tint!==skins.tint){
      skins={before,after,opacity,tint}
      try{localStorage.setItem(onionKey,JSON.stringify(skins))}catch{}
      onion=true
      pressed($('onion'),true)
      drawGhosts()
    }
    if(v.Action==='Set duration'&&v.Milliseconds===doc.frames[t].ms)return
    edit((d,l,f)=>{
      if(del)deleteFrame(d,t)
      else if(v.Action==='Unlink cel'){
        if(f.cels[l.id]){const k=id();d.pixels[k]=d.pixels[f.cels[l.id]];f.cels[l.id]=k}
      }else f.ms=v.Milliseconds
    },i,del?Math.min(t,doc.frames.length-2):t)
  })
  values['Previous frames'].value=skins.before
  values['Next frames'].value=skins.after
  values['Onion colors'].selectedIndex=Number(skins.tint)
  const opacity=values['Opacity (%)']
  opacity.type='range';opacity.min=1;opacity.max=100
  const percent=document.createElement('span')
  opacity.parentElement.append(percent)
  opacity.oninput=()=>{percent.textContent=opacity.value+'%'}
  opacity.oninput()
}
$('play').onclick=()=>{
  if(timer){stop();refresh();return}
  ghosts.hidden=true;ghostCache=null
  pressed($('play'),true);drawOverlay()
  function tick(){
    timer=setTimeout(()=>{
      pressed($('frames').children[t],false)
      t=(t+1)%doc.frames.length;render(doc,t)
      pressed($('frames').children[t],true);tick()
    },doc.frames[t].ms)
  }
  tick();frameControls()
}
$('rig').onclick=()=>{
  const l=doc.layers[i],parents=['None',...doc.layers.map((a,j)=>(j+1)+' · '+a.name)]
  const fields=modal('Pose · '+l.name,{
    Parent:parents,X:l.x,Y:l.y,Degrees:angle(doc,l,t),
    Action:['Set rotation key','Edit pivot on canvas','Pose on canvas','Remove key','Bake editable copy','Bake all frames']
  },async v=>{
    if(v.Action==='Bake editable copy'){await download(encode(bake(doc)),'Drawing.pixel');return}
    if(v.Action==='Bake all frames'){change(bake(doc));return}
    const d=fork(doc),a=d.layers[i]
    a.parent=d.layers[parents.indexOf(v.Parent)-1]?.id??null
    a.x=v.X;a.y=v.Y
    if(v.Action==='Remove key')delete a.keys[d.frames[t].id]
    if(v.Action==='Set rotation key')a.keys[d.frames[t].id]=v.Degrees
    change(d)
    if(v.Action==='Edit pivot on canvas')setRigMode('pivot')
    if(v.Action==='Pose on canvas')setRigMode('pose')
  })
  fields.Parent.selectedIndex=doc.layers.findIndex(a=>a.id===l.parent)+1
}
function setRigMode(mode) {
  rigMode=mode;poly=[];toolOptions()
  const hud=$('rig-hud')
  hud.hidden=!mode
  hud.firstElementChild.textContent=mode==='pivot'?'Drag to place the pivot':'Drag around the joint to rotate'
  stage.style.cursor=mode?'crosshair':tool==='Pan'?'grab':'crosshair'
  drawOverlay()
}
$('leave-rig').onclick=()=>setRigMode(null)
function rigRadius(d){return Math.max(2,Math.min(d.w,d.h)/8)}
function drawRig(graphics,d) {
  const rest=rigMode==='pivot'
  const joint=(node,index)=>rest?[node.x,node.y]:rigPoint(d,index,t,node.x,node.y)
  graphics.lineWidth=2
  for(const [index,node] of d.layers.entries()){
    if(index!==i&&node.parent===null&&!d.layers.some(child=>child.parent===node.id))continue
    const origin=joint(node,index)
    const parentIndex=d.layers.findIndex(parent=>parent.id===node.parent)
    const handle=rest?[node.x+rigRadius(d),node.y]:rigPoint(d,index,t,node.x+rigRadius(d),node.y)
    const segment=(from,to)=>{
      graphics.beginPath();graphics.moveTo(from[0]*scale,from[1]*scale)
      graphics.lineTo(to[0]*scale,to[1]*scale);graphics.stroke()
    }
    graphics.strokeStyle=index===i?'#fbbedf':'#a99bea'
    graphics.fillStyle=graphics.strokeStyle
    if(parentIndex>=0)segment(joint(d.layers[parentIndex],parentIndex),origin)
    if(index===i)segment(origin,handle)
    for(const location of index===i?[origin,handle]:[origin]){
      graphics.beginPath();graphics.arc(location[0]*scale,location[1]*scale,location===origin?5:3,0,Math.PI*2);graphics.fill()
    }
  }
}
function rigPosition(e) {
  const [left,top]=pos(e)
  return [(left-x)/scale,(top-y)/scale]
}
function startRig(e) {
  if(doc.layers[i].locked)return status('Unlock the layer to edit its rig',true)
  const [u,v]=rigPosition(e)
  const node=doc.layers[i]
  const [cx,cy]=rigPoint(doc,i,t,node.x,node.y)
  if(rigMode==='pose'&&Math.hypot(u-cx,v-cy)<.25)return
  stage.setPointerCapture(e.pointerId)
  rigDrag={id:e.pointerId,preview:fork(doc),cx,cy,last:Math.atan2(v-cy,u-cx),degrees:angle(doc,node,t)}
  if(rigMode==='pivot')updateRig(e)
}
function updateRig(e) {
  const [u,v]=rigPosition(e)
  const node=rigDrag.preview.layers[i]
  if(rigMode==='pivot'){
    node.x=Math.max(0,Math.min(doc.w,Math.round(u*2)/2))
    node.y=Math.max(0,Math.min(doc.h,Math.round(v*2)/2))
  }else{
    const next=Math.atan2(v-rigDrag.cy,u-rigDrag.cx)
    const diff=next-rigDrag.last
    rigDrag.degrees+=Math.atan2(Math.sin(diff),Math.cos(diff))*180/Math.PI
    rigDrag.last=next
    node.keys[doc.frames[t].id]=Math.round(rigDrag.degrees*10)/10
    render(rigDrag.preview,t)
  }
  drawOverlay()
}
function finishRig(commit) {
  if(!rigDrag)return
  const {preview}=rigDrag
  rigDrag=null
  if(commit) {
    try{change(preview)}catch(e){refresh();error(e)}
  }else refresh()
}
function pos(e){
  const r=stage.getBoundingClientRect()
  return [e.clientX-r.left,e.clientY-r.top]
}
function point(e){
  const [a,b]=pos(e)
  return [Math.floor((a-x)/scale),Math.floor((b-y)/scale)]
}
const clamp=(v,n)=>Math.max(0,Math.min(v,n-1))
function anchor(){
  const [[a,b],[c,d]=[a,b]]=touches.values()
  return {a:(a+c)/2,b:(b+d)/2,distance:Math.hypot(a-c,b-d)}
}
function anchorStart(){gesture=touches.size?{...anchor(),x,y,scale}:null}
function paint(e){
  const [u,v]=point(e),{p,start,prev,color,source}=drag
  const {w,h}=doc
  const a=clamp(u,w),b=clamp(v,h)
  if(tool==='Select'){
    if(method==='Polygon')return
    let bits
    if(method==='Wand'||method==='Color'){
      bits=region(sampleLayer(),w,b*w+a,method==='Wand',tolerance)
    }else if(method==='Lasso'){
      if(a!==prev[0]||b!==prev[1])drag.points.push([a,b])
      drag.prev=[a,b]
      bits=polygon(w,h,drag.points)
    }else bits=shape(w,h,start,[a,b],method==='Oval')
    selection=combine(drag.selection,bits,w,drag.operation)
    drawOverlay();return
  }
  if(tool==='Move'){
    selection=transformPixels(p,source,w,drag.selection,u-start[0],v-start[1])
    drawOverlay()
  }else if(tool==='Gradient'){
    drag.hasRamp=gradient(p,source,w,drag.selection,start,[a,b],color,rgba(gradientEnd),ramp)
  }else if(tool==='Fill'){
    const bits=region(allLayers?words(art):p,w,b*w+a,!globalFill,tolerance,selection)
    for(let j=0;j<bits.length;j++)if(bits[j])p[j]=color
  }else{
    if(source)p.set(source)
    const cleanup=clean&&(tool==='Pencil'||tool==='Eraser')
    let size=Number($('size').value)
    if($('pressure').checked&&e.pointerType==='pen'&&e.pressure)size=Math.max(1,Math.round(size*e.pressure))
    // Reflect the footprint, including even brush sizes. Clip each copy
    // independently so an asymmetric selection stays protected.
    function put(x,y){
      const nx=w-1-x,ny=h-1-y
      if(cleanup&&size===1&&(mirrorX||mirrorY)){
        // Coincident copies on odd-size axes must remember the same
        // pre-stroke color when corner cleanup rolls a point back.
        const trails=drag.mirrors??=[[],[],[],[]]
        const points=[[x,y],mirrorX&&[nx,y],mirrorY&&[x,ny],mirrorX&&mirrorY&&[nx,ny]]
        const prior=points.map(pt=>pt&&p[pt[1]*w+pt[0]])
        points.forEach((pt,k)=>{
          if(!pt)return
          const j=pt[1]*w+pt[0],trail=trails[k]
          if(selection&&!selection.bits[j]){trail.length=0;return}
          if(trail.at(-1)?.j===j)return
          cleanDab(trail,p,w,pt[0],pt[1],color)
          trail.at(-1).prior=prior[k]
        })
        return
      }
      const j=y*w+x
      if(!selection||selection.bits[j]){
        if(cleanup&&size===1)cleanDab(drag.trail,p,w,x,y,color)
        else p[j]=color
      }else if(cleanup)drag.trail.length=0
      if(mirrorX&&(!selection||selection.bits[y*w+nx]))p[y*w+nx]=color
      if(mirrorY&&(!selection||selection.bits[ny*w+x]))p[ny*w+x]=color
      if(mirrorX&&mirrorY&&(!selection||selection.bits[ny*w+nx]))p[ny*w+nx]=color
    }
    function dab(cx,cy){
      for(let j=0;j<size;j++)for(let k=0;k<size;k++){
        if(round&&(2*k+1-size)**2+(2*j+1-size)**2>size*size)continue
        const xx=cx+k-Math.floor(size/2),yy=cy+j-Math.floor(size/2)
        if(xx>=0&&xx<w&&yy>=0&&yy<h)put(xx,yy)
      }
    }
    if(tool==='Rectangle'||tool==='Ellipse'){
      const bits=shape(w,h,start,[a,b],tool==='Ellipse',solid)
      for(let j=0;j<bits.length;j++)if(bits[j]){
        if(!solid)dab(j%w,Math.floor(j/w))
        else put(j%w,Math.floor(j/w))
      }
    }else line(...(tool==='Line'?start:prev),a,b,dab)
  }
  drag.prev=[a,b]
}
function end(commit){
  if(!drag)return
  const s=drag;drag=null
  if(s.hasRamp===false)commit=false
  if(!commit)selection=s.selection
  if(commit&&s.d){
    const next=selection
    selection=s.selection
    if(selection&&tool!=='Move'){
      const source=doc.pixels[doc.frames[t].cels[doc.layers[i].id]]
      if(!s.p.some((value,j)=>value!==(source?.[j]??0))){
        hint('Selection active · Tap Deselect (×) or press Esc to draw anywhere')
        return
      }
    }
    change(s.d,i,t,true,next)
  }else {drawOverlay();scene();toolOptions()}
  $('part').disabled=!selection
}
function pickVisibleColor(a,b) {
  if(a<0||b<0||a>=doc.w||b>=doc.h)return
  const [red,green,blue,alpha]=ctx(art).getImageData(a,b,1,1).data
  // Sample the visible composite, excluding the checkerboard and onion skin.
  if(alpha<255){choose('Eraser');return}
  ink(hex(((red<<24)|(green<<16)|(blue<<8)|alpha)>>>0))
  if(tool==='Pick'||tool==='Eraser')choose('Pencil')
}
stage.oncontextmenu=e=>{if(e.target===stage)e.preventDefault()}
stage.onauxclick=e=>{if(e.target===stage&&e.button===1)e.preventDefault()}
let mousePan
function releaseMousePan() {
  if(!mousePan)return
  const {id}=mousePan
  mousePan=null
  stage.style.cursor=tool==='Pan'?'grab':'crosshair'
  if(stage.hasPointerCapture(id))stage.releasePointerCapture(id)
}
// A missed release must never leave the next primary contact locked out.
function finishInterruptedStroke(){
  if(!drag)return
  const freehand=tool==='Pencil'||tool==='Eraser'
  // An unconfirmed finger tap may be the first contact of a pinch.
  end(freehand&&(drag.pointer!=='touch'||drag.moved))
}
document.addEventListener('pointerdown',e=>{
  const stale=id=>id===e.pointerId||!stage.hasPointerCapture(id)
  if(mousePan&&stale(mousePan.id))releaseMousePan()
  if(rigDrag&&stale(rigDrag.id))finishRig(false)
  if(drag){
    if(drag.pointer==='touch'&&e.pointerType==='pen')end(false)
    else if(stale(drag.id)||e.isPrimary&&drag.pointer===e.pointerType)finishInterruptedStroke()
  }
  for(const id of touches.keys()){
    if(stale(id)||e.isPrimary&&e.pointerType==='touch'||e.pointerType==='pen')touches.delete(id)
  }
  anchorStart()
},true)
stage.onpointerdown=e=>{
  if(switching||e.target!==stage||mousePan||rigDrag)return
  hideMirrors()
  drawingHint.hidden=true
  if(drag){
    if(e.pointerType!=='touch'||drag.pointer!=='touch')return
    const finger=drag
    end(false)
    touches.set(finger.id,finger.pos)
  }
  if(e.pointerType==='mouse'&&e.button===1){
    e.preventDefault()
    if(touches.size)return
    const [left,top]=pos(e)
    stage.setPointerCapture(e.pointerId)
    mousePan={id:e.pointerId,left,top,x,y}
    stage.style.cursor='grabbing'
    return
  }
  if(e.pointerType==='mouse'&&e.button===2){
    e.preventDefault()
    pickVisibleColor(...point(e))
    return
  }
  if(e.button!==0)return
  if(timer){stop();refresh()}
  if((e.pointerType==='touch'&&(preferences['One finger']==='Pan'||touches.size))||tool==='Pan'){
    stage.setPointerCapture(e.pointerId)
    touches.set(e.pointerId,pos(e));anchorStart();return
  }
  const [a,b]=point(e)
  if(a<0||b<0||a>=doc.w||b>=doc.h)return
  if(rigMode){startRig(e);return}
  if(tool==='Select'&&method==='Polygon'){
    if(poly.length>=3&&poly[0][0]===a&&poly[0][1]===b)finishPolygon()
    else{poly.push([a,b]);drawOverlay()}
    return
  }
  if(tool==='Pick'){pickVisibleColor(a,b);return}
  const l=doc.layers[i]
  if(tool!=='Select'){
    if(l.locked)return hint('Layer locked · Unlock it in Layers to draw')
    if(!l.visible)return hint('Layer hidden · Tap the eye in Layers to draw')
    if(!l.opacity)return hint('Layer invisible · Increase opacity in Layers')
    if(l.parent||Object.keys(l.keys).length)return hint('Posed layer · Choose an unposed layer or bake the pose')
  }
  touches.clear()
  stage.setPointerCapture(e.pointerId)
  try{
    const d=tool==='Select'?null:fork(doc),p=d?cel(d,i,t):null
    drag={id:e.pointerId,d,p,selection,pointer:e.pointerType,pos:pos(e),points:[[a,b]],trail:[],operation:e.altKey?'Subtract':e.shiftKey?'Add':operation,source:['Line','Move','Rectangle','Ellipse','Gradient'].includes(tool)?p.slice():null,start:[a,b],prev:[a,b],color:tool==='Eraser'?0:rgba($('ink').value)}
    paint(e)
    if((tool==='Fill'||tool==='Select'&&['Wand','Color'].includes(method))&&e.pointerType!=='touch')end(true)
    else if(d)render(d,t)
  }catch(err){end(false);error(err)}
}
stage.onpointermove=e=>{
  if(rigDrag?.id===e.pointerId){updateRig(e);return}
  if(mousePan?.id===e.pointerId){
    if(!(e.buttons&4)){releaseMousePan();return}
    const [left,top]=pos(e)
    x=mousePan.x+left-mousePan.left
    y=mousePan.y+top-mousePan.top
    view()
    return
  }
  const at=point(e)
  $('coords').textContent=at.join(', ')
  if(guideAxes&&(!drag||drag.id===e.pointerId))previewMirrors(e,...at)
  if(drag?.id===e.pointerId){
    if(e.pointerType!=='touch'&&!e.buttons){finishInterruptedStroke();return}
    if(drag.pointer==='touch'){
      drag.pos=pos(e)
      if(at[0]!==drag.start[0]||at[1]!==drag.start[1])drag.moved=true
    }
    if(tool==='Pencil'||tool==='Eraser')for(const sample of e.getCoalescedEvents?.()??[])paint(sample)
    if(tool==='Select'&&method==='Lasso')for(const sample of e.getCoalescedEvents?.()??[]){
      const [x,y]=point(sample),a=clamp(x,doc.w),b=clamp(y,doc.h)
      if(a!==drag.prev[0]||b!==drag.prev[1])drag.points.push(drag.prev=[a,b])
    }
    if(tool!=='Fill'&&!(tool==='Select'&&['Wand','Color'].includes(method)))paint(e)
    if(drag.d)render(drag.d,t)
  }else if(touches.has(e.pointerId)){
    touches.set(e.pointerId,pos(e))
    const now=anchor()
    x=gesture.x+now.a-gesture.a;y=gesture.y+now.b-gesture.b;scale=gesture.scale
    zoom(gesture.distance?scale*now.distance/gesture.distance:scale,now.a,now.b)
  }
}
stage.onpointerleave=hideMirrors
function finishPointer(e){
  if(e.type==='lostpointercapture'&&e.target!==stage)return
  hideMirrors()
  if(rigDrag?.id===e.pointerId){finishRig(e.type==='pointerup');return}
  if(mousePan?.id===e.pointerId){releaseMousePan();return}
  if(touches.delete(e.pointerId))anchorStart()
  if(drag?.id!==e.pointerId)return
  if(e.type!=='pointerup'){finishInterruptedStroke();return}
  if(tool!=='Fill'&&!(tool==='Select'&&['Wand','Color'].includes(method))&&(e.pointerType!=='pen'||tool==='Select'||drag.source))paint(e)
  end(true)
}
// Catch releases outside the stage even when capture was interrupted.
window.addEventListener('pointerup',finishPointer,true)
window.addEventListener('pointercancel',finishPointer,true)
stage.onlostpointercapture=finishPointer
stage.onwheel=e=>{e.preventDefault();if(!drag&&!mousePan)zoom(scale<1?scale*(e.deltaY>0?.5:2):scale-Math.sign(e.deltaY),...pos(e))}
function interrupt(){
  hideMirrors()
  finishRig(false);releaseMousePan();touches.clear();anchorStart()
  finishInterruptedStroke()
  if(timer){stop();refresh()}
}
window.onblur=interrupt
function preserveOnExit(){
  if(!current||!editId||editId===checkpointId||saved===dirty)return
  try {
    const pending=pendingWrite
    const bytes=pending?.writeId===editId?pending.bytes:encode(doc)
    const parents=[[current.rev,current.writeId??current.id]]
    if(pending)parents.push(pending.head)
    if(stashInterrupted(bytes,parents,editId,undefined,current.id))checkpointId=editId
  } catch {}
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){interrupt();preserveOnExit()}
  else if(saved!==dirty)persist()
})
window.addEventListener('pagehide',()=>{interrupt();preserveOnExit()})
window.addEventListener('beforeunload',preserveOnExit)
window.onbeforeunload=e=>{if(switching||drag||saved!==dirty){e.preventDefault();e.returnValue=true}}

$('part').onclick=()=>{
  if(!selection||drag||rigDrag)return
  const d=fork(doc)
  try{separate(d,i,t,selection.box,selection.bits);change(d,i+1,t,true,null)}catch(e){error(e)}
}
pressed($('onion'),false)
$('onion').onclick=()=>{
  onion=!onion
  pressed($('onion'),onion)
  if(timer){stop();refresh()}else drawGhosts()
}
$('map').onclick=()=>{
  const d=fork(doc),l=d.layers[i]
  if(l.locked||!d.frames[t].cels[l.id])return status('Choose an unlocked cel with artwork',true)
  const p=cel(d,i,t),preview=canvas(d.w,d.h)
  p.set(remap(p,d.palette));pixels(preview,p)
  modal('Map cel to palette',{preview},()=>change(d))
}
document.addEventListener('click',e=>{if(drag||rigDrag){e.preventDefault();e.stopPropagation()}},true)
function replace(d,active=d.layers.length-1){
  change(d,active,0,true,null);fit()
}
$('new').onclick=()=>{
  const sizes=['Custom','16 × 16','32 × 32','64 × 64','128 × 128','256 × 256']
  const fields=modal('New project',{Name:'Untitled',Preset:sizes,Width:64,Height:64},v=>createProject(project(v.Width,v.Height),v.Name),'Create')
  fields.Name.select()
  fields.Preset.value='64 × 64'
  fields.Preset.onchange=()=>{
    if(fields.Preset.value==='Custom')return
    const n=parseInt(fields.Preset.value,10)
    fields.Width.value=fields.Height.value=n
  }
  for(const name of ['Width','Height'])fields[name].oninput=()=>{
    const match=fields.Width.value+' × '+fields.Height.value
    fields.Preset.value=sizes.includes(match)?match:'Custom'
  }
}
$('restore').onclick=async()=>{
  try{
    if(!db)throw Error('Recovery unavailable')
    const rows=await db.backups()
    if(!rows.length)throw Error('No previous revisions available')
    const choices=rows.map(r=>'#'+r.revision+' · '+new Date(r.time).toLocaleTimeString())
    modal('Restore previous revision',{Revision:choices},v=>replace(unpack(rows[choices.indexOf(v.Revision)].data)),'Restore')
  }catch(e){error(e)}
}
$('removeBg').onclick=()=>{
  if(!writable())return status('Choose an unlocked, visible, unposed layer',true)
  edit(d=>removeFlatBackground(d,i,t))
}
// Preserve straight RGB from 8-bit RGBA PNGs. Canvas premultiplies alpha,
// which can change the winning color bin even for nearly opaque samples.
// Browser decoding has already validated the image and bounded its dimensions.
async function straightPNG(file,w,h){
  if(file.type!=='image/png'||typeof DecompressionStream==='undefined')return
  const bytes=new Uint8Array(await file.arrayBuffer()),v=new DataView(bytes.buffer)
  if(bytes.length<33||v.getUint32(0)!==0x89504e47||v.getUint32(16)!==w||v.getUint32(20)!==h||
     bytes[24]!==8||bytes[25]!==6||bytes[28]!==0)return
  const chunks=[]
  for(let i=8;i+12<=bytes.length;){
    const len=v.getUint32(i),type=v.getUint32(i+4)
    if(i+12+len>bytes.length||chunks.length>4096)return
    if(type===0x49444154)chunks.push(bytes.subarray(i+8,i+8+len))
    else if(![0x49484452,0x49454e44,0x63614258].includes(type))return // Honor color profiles, orientation and animation in browser.
    i+=12+len
  }
  const stride=w*4+1,rows=new Uint8Array(h*stride)
  const reader=new Blob(chunks).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
  let offset=0
  while(true){
    const {value,done}=await reader.read()
    if(done)break
    if(offset+value.length>rows.length){await reader.cancel();return}
    rows.set(value,offset);offset+=value.length
  }
  if(offset!==rows.length)return
  const pixels=new Uint32Array(w*h),view=new DataView(rows.buffer)
  for(let y=0;y<h;y++){
    const start=y*stride+1,filter=rows[start-1]
    if(filter>4)return
    for(let i=start;filter&&i<start+stride-1;i++){
      const left=i>=start+4?rows[i-4]:0,up=y?rows[i-stride]:0,diag=y&&i>=start+4?rows[i-stride-4]:0
      const a=Math.abs(up-diag),b=Math.abs(left-diag),c=Math.abs(left+up-2*diag)
      rows[i]+=filter===1?left:filter===2?up:filter===3?(left+up)>>1:
        a<=b&&a<=c?left:b<=c?up:diag
    }
    for(let x=0;x<w;x++)pixels[y*w+x]=view.getUint32(start+4*x)
  }
  return pixels
}
function openImage(p,w,h,automatic=false,name='Imported image'){
  const worker=new Worker('./grid.js',{type:'module'})
  const preview=canvas(w,h)
  pixels(preview,p)
  const note=document.createElement('small')
  let ready,analysis,seq=0
  const palettes={'Current project':doc.palette,...savedPalettes(),...presets}
  // Widths and palette limits used in the Michi game art comparisons.
  const atlas=[
    ['Arcade',8,12,16,20],['Potion',16,16,24,32],['Item',16,24,32,40],
    ['Platform / FX',24,32,48,64],['Portrait',32,48,64,80],['Airship',32,64,80,96],
    ['Boss / building',32,72,96,120],['Parallax',64,120,160,192],
    ['Landscape',64,144,192,240],['City',64,192,240,288]
  ].flatMap(([name,cap,...sizes])=>sizes.map(width=>({
    label:name+' · '+width+' px · '+cap+' colors',width,height:Math.round(width*h/w),cap
  }))).filter(p=>p.width<=w&&p.height>=1&&p.height<=h)
  const fields={preview,note,Mode:['Original','Precision pixels','Illustration or photo','Recover grid'],
    'Atlas preset':['Manual / grid scale',...atlas.map(p=>p.label)],'Grid scale':100,'Output width':1,'Output height':1,Background:['Keep','Remove flat background','Sample from preview'],'Background color':hex(p[0]),Palette:['Automatic',...Object.keys(palettes),'Custom'],'Hex colors':'','Color limit':24,Width:1,Height:1,X:0,Y:0}
  const controls=modal(automatic?'Precision pixels':'Import image',fields,async v=>{
    if(v.Mode==='Original'){
      const d=project(w,h);cel(d,0,0).set(p);return createProject(d,name,0)
    }
    if(!ready)throw Error('Wait for a valid preview')
    const d=project(ready.width,ready.height)
    if(ready.palette)d.palette=ready.palette
    cel(d,0,0).set(ready.out)
    await createProject(d,name,0)
    if(d.palette.length)ink(d.palette[0])
  },'Import')
  $('dialog').addEventListener('close',()=>worker.terminate(),{once:true})
  const adaptive=['Output width','Output height','Color limit'],classic=['Width','Height','X','Y']
  const sample=controls['Background color']
  sample.type='color'
  preview.onclick=e=>{
    if(controls.Background.value!=='Sample from preview'||!['Precision pixels','Illustration or photo'].includes(controls.Mode.value))return
    const r=preview.getBoundingClientRect()
    const fit=Math.min(r.width/preview.width,r.height/preview.height)
    const u=.5+(e.clientX-r.left-r.width/2)/(fit*preview.width)
    const v=.5+(e.clientY-r.top-r.height/2)/(fit*preview.height)
    if(u<0||u>=1||v<0||v>=1)return
    sample.value=hex(p[Math.floor(v*h)*w+Math.floor(u*w)])
    request()
  }
  controls['Hex colors'].placeholder='#181425, #ffffff'
  if(automatic)controls.Mode.value='Precision pixels'
  const preset=controls['Atlas preset']
  preset.disabled=true
  const slider=controls['Grid scale']
  slider.type='range'
  slider.min=1;slider.max=200;slider.step=1
  const readout=document.createElement('span')
  slider.parentElement.append(readout)
  const button=$('ok')
  let pending=null,running=false,measured
  function resetGrid(){
    if(!measured)return
    const ratio=Math.min(1,320/Math.max(w,h))
    const photo=controls.Mode.value==='Illustration or photo'
    analysis=photo?{width:Math.max(1,Math.round(w*ratio)),height:Math.max(1,Math.round(h*ratio))}:measured
    preset.selectedIndex=0
    slider.max=Math.max(100,Math.min(200,Math.floor(100*Math.min(w/analysis.width,h/analysis.height))))
    slider.value=100
    controls['Output width'].value=analysis.width;controls['Output height'].value=analysis.height
    controls['Color limit'].value=photo?48:analysis.strong?0:24
    request()
  }
  function sendLatest(){
    if(running||!pending)return
    running=true
    worker.postMessage(pending)
    pending=null
  }
  function request(){
    const mode=controls.Mode.value
    const names=mode==='Original'?[]:mode==='Recover grid'?classic:adaptive
    for(const key of [...adaptive,...classic])controls[key].parentElement.style.display=names.includes(key)?'flex':'none'
    const choice=controls.Palette.value
    const sampling=names===adaptive&&controls.Background.value==='Sample from preview'
    sample.parentElement.style.display=sampling?'flex':'none'
    preview.style.cursor=sampling?'crosshair':''
    controls.Background.parentElement.style.display=names===adaptive?'flex':'none'
    controls.Palette.parentElement.style.display=names===adaptive?'flex':'none'
    controls['Hex colors'].parentElement.style.display=names===adaptive&&choice==='Custom'?'flex':'none'
    controls['Color limit'].parentElement.style.display=names===adaptive&&choice==='Automatic'?'flex':'none'
    slider.parentElement.style.display=names===adaptive?'flex':'none'
    preset.parentElement.style.display=names===adaptive?'flex':'none'
    const selected=atlas[preset.selectedIndex-1]
    if(selected&&(selected.width!==controls['Output width'].valueAsNumber||
      selected.height!==controls['Output height'].valueAsNumber||
      selected.cap!==controls['Color limit'].valueAsNumber||choice!=='Automatic'))preset.selectedIndex=0
    readout.textContent=analysis&&(controls['Output width'].valueAsNumber!==Math.round(analysis.width*slider.value/100)||
      controls['Output height'].valueAsNumber!==Math.round(analysis.height*slider.value/100))?'Custom':slider.value+'%'
    pending=null
    ready=null
    button.disabled=names.length>0
    seq++
    if(!names.length){
      preview.width=w;preview.height=h;pixels(preview,p)
      note.textContent='Original · '+w+' × '+h
      return
    }
    note.textContent=analysis?'Building preview…':'Measuring pixel spacing…'
    if(analysis){
      pending={seq,mode,args:names.map(key=>controls[key].valueAsNumber)}
      if(names===adaptive&&choice!=='Automatic'){
        try{
          const palette=choice==='Custom'?parsePalette(controls['Hex colors'].value):palettes[choice]
          pending.args[2]=0
          pending.args.push(palette)
        }catch(e){pending=null;note.textContent=e.message;return}
      }
      if(names===adaptive&&controls.Background.value!=='Keep'){
        pending.args[3]??=null
        pending.args.push(sampling?sample.value:'auto')
      }
      sendLatest()
    }
  }
  $('dialog').addEventListener('close',()=>{button.disabled=false},{once:true})
  for(const field of Object.values(controls))field.oninput=request
  for(const name of ['Output width','Output height'])controls[name].oninput=()=>{
    request()
    readout.textContent='Custom'
  }
  controls.Mode.oninput=()=>{if(measured)resetGrid();else request()}
  preset.oninput=()=>{
    const p=atlas[preset.selectedIndex-1]
    if(!p)return
    controls['Output width'].value=p.width
    controls['Output height'].value=p.height
    controls.Palette.value='Automatic'
    controls['Color limit'].value=p.cap
    slider.value=Math.round(100*p.width/analysis.width)
    request()
  }
  slider.oninput=()=>{
    preset.selectedIndex=0
    if(!analysis)return
    const ratio=slider.valueAsNumber/100
    controls['Output width'].value=Math.max(1,Math.min(w,Math.round(analysis.width*ratio)))
    controls['Output height'].value=Math.max(1,Math.min(h,Math.round(analysis.height*ratio)))
    request()
  }
  worker.onerror=()=>{note.textContent='Analysis failed. Original import still available.'}
  worker.onmessage=({data})=>{
    running=false
    sendLatest()
    if(data.seq!==0&&data.seq!==seq)return
    const result=data.result
    if(result.error){note.textContent=result.error;return}
    if(result.out){
      ready=result
      button.disabled=false
      preview.width=result.width;preview.height=result.height;pixels(preview,result.out)
      const explanation=controls.Mode.value==='Recover grid'?'partial cells trimmed':
        controls.Mode.value==='Illustration or photo'?'illustration · grouped tones':
        analysis.strong?'repeated grid detected':'irregular edges · check output size'
      note.textContent='Recovered · '+result.width+' × '+result.height+' · '+explanation+(result.matte==='uncertain'?' · no clear background found':result.matte==='removed'?' · background removed':'')
      return
    }
    measured=result
    preset.disabled=!atlas.length
    const [a,b]=measured.classic
    controls.Width.value=a.step;controls.Height.value=b.step;controls.X.value=a.offset;controls.Y.value=b.offset
    resetGrid()
    if(controls.Mode.value==='Original')note.textContent='Estimated cell '+a.step+' × '+b.step+' · Precision suggestion '+analysis.width+' × '+analysis.height
  }
  request()
  worker.postMessage({seq:0,source:[p,w,h]})
}
$('open').onclick=()=>$('file').click()
$('convert').onclick=()=>$('convert-file').click()
$('convert-file').onchange=$('file').onchange=async e=>{
  const file=e.target.files[0];e.target.value=''
  if(!file)return
  try{
    const name=file.name.replace(/\.[^.]+$/,'').slice(0,100).trim()||'Imported project'
    if(file.size>limit+2000000)throw Error('File too large')
    if(/^image\/(png|jpeg|webp)$/.test(file.type)){
      const img=await createImageBitmap(file)
      const w=img.width,h=img.height
      if(w>2048||h>2048){img.close();throw Error('Image limit is 2048 × 2048')}
      const c=canvas(w,h);ctx(c).drawImage(img,0,0);img.close()
      const raw=await straightPNG(file,w,h).catch(()=>null)
      openImage(raw??words(c),w,h,e.target.id==='convert-file',name)
    }else{
      const d=decode(new Uint8Array(await file.arrayBuffer()))
      modal('Import project',{Name:name},v=>createProject(d,v.Name),'Import')
    }
  }catch(err){error(err)}
}
async function download(bytes,name){
  if(window.desktop){
    if(await window.desktop.save(bytes,name))status('Copy written')
    return
  }
  const projectFile=new File([bytes],name,{type:name.endsWith('png')?'image/png':'application/octet-stream'})
  const touchAppleDevice=/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1)
  if(!name.endsWith('.png')&&touchAppleDevice&&navigator.canShare?.({files:[projectFile]})) {
    try { await navigator.share({files:[projectFile]});return }
    catch(e){if(e.name==='AbortError')return}
  }
  const link=document.createElement('a')
  link.download=name
  link.href=URL.createObjectURL(projectFile)
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),60000)
}
$('backup').onclick=()=>{try{download(encode(doc),'Drawing.pixel').catch(error)}catch(e){error(e)}}
$('export').onclick=()=>modal('Export PNG',{Format:['Current frame','Sprite sheet'],Scale:1},async v=>{
  const count=v.Format==='Current frame'?1:doc.frames.length
  const w=doc.w*v.Scale,h=doc.h*v.Scale
  if(!Number.isInteger(v.Scale)||v.Scale<1||w*count>8192||h>8192||w*h*count>16000000)throw Error('Choose a smaller export')
  const out=canvas(w*count,h),g=ctx(out)
  g.imageSmoothingEnabled=false
  for(let n=0;n<count;n++)g.drawImage(render(doc,count===1?t:n,canvas(doc.w,doc.h)),w*n,0,w,h)
  const indexed=indexedPNG(g.getImageData(0,0,out.width,out.height),doc.palette)
  if(indexed){await download(indexed,'Drawing.png');return}
  const blob=await new Promise(ok=>out.toBlob(ok))
  if(!blob)throw Error('Export failed')
  await download(new Uint8Array(await blob.arrayBuffer()),'Drawing.png')
},'Export')
window.onkeydown=e=>{
  if(switching||document.querySelector('dialog[open]')||drag||rigDrag)return
  const k=e.key.toLowerCase()
  if(k==='p'&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!rigMode&&$('pixelPerfect')&&
    (e.target===$('size')||!e.target.matches('input,select'))){
    if(!e.repeat)$('pixelPerfect').click()
    return
  }
  if(e.target.matches('input,select'))return
  if(e.ctrlKey||e.metaKey){
    const action={a:'Select all',x:'Cut',c:'Copy',v:'Paste in place',i:'Invert',d:'Deselect'}[k]
    if(action){
      if((k==='c'||k==='x')&&!selection||k==='v'&&!clipboard)return
      e.preventDefault()
      try{if(k==='d')deselect();else selectionAction(action)}catch(err){error(err)}
      return
    }
    if(!['s','z','y','o'].includes(k))return
    e.preventDefault()
    if(k==='s')$('backup').click()
    else if(k==='o')$('open').click()
    else history(k==='y'||e.shiftKey)
  }else if(k==='escape'){if(rigMode)setRigMode(null);else deselect()}
  else if(selection&&['arrowleft','arrowright','arrowup','arrowdown'].includes(k)){
    e.preventDefault()
    if(!writable())return status('Choose an unlocked, visible, unposed layer',true)
    const [dx,dy]={arrowleft:[-1,0],arrowright:[1,0],arrowup:[0,-1],arrowdown:[0,1]}[k]
    const [l,top,w,h]=selection.box
    if(l+dx<0||top+dy<0||l+w+dx>doc.w||top+h+dy>doc.h)return
    try{
      const d=fork(doc),p=cel(d,i,t)
      const next=transformPixels(p,p.slice(),doc.w,selection,dx,dy)
      change(d,i,t,true,next)
    }catch(err){error(err)}
  }
  else if(k==='enter'&&poly.length){e.preventDefault();finishPolygon()}
  else if(k==='delete'||k==='backspace'){
    e.preventDefault()
    if(e.repeat)return
    if(e.shiftKey)$('deleteFrame').click()
    else if(selection)try{selectionAction('Delete pixels')}catch(err){error(err)}
  }else if(k===','||k==='.'){
    const by=k===','?-1:1
    if(doc.frames[t+by]){stop();t+=by;refresh()}
  }
  else if(k===' '&&e.target===document.body){e.preventDefault();$('play').click()}
  else if(!e.altKey){
    if(k==='w'||k==='q'){method=k==='w'?'Wand':'Lasso';poly=[];choose('Select');drawOverlay();return}
    const match={b:'Pencil',e:'Eraser',g:'Fill',i:'Pick',m:'Select',v:'Move',h:'Pan',l:'Line',r:'Rectangle',o:'Ellipse'}[k]
    if(match)choose(match)
  }
}
async function importLegacy(){
  if((await store.list()).some(r=>r.id==='legacy'))return
  const old=await connect()
  try{
    const row=await old.read(),checkpoint=interrupted(row)
    if(!row&&!checkpoint)return
    let bytes
    for(const entry of [checkpoint,row,...await old.backups()]){
      if(!entry)continue
      try{bytes=encode(unpack(entry.data));break}catch{}
    }
    if(!bytes)throw Error('Unable to recover the previous drawing')
    await store.put({id:'legacy',kind:'project',parent:'',name:'Previous drawing'},bytes,0)
    if(checkpoint)clearInterrupted(checkpoint.writeId)
  }finally{old.close()}
}
$('projects').onclick=async()=>{
  if(switching||drag||rigDrag)return
  stop()
  try{
    await switchTo(async()=>{await shelf.show(current.parent)})
  }catch(e){error(e)}
}
$('gallery').showModal()
try{
  store=await openProjects()
  shelf=gallery({store,modal,render,icon,open:openProject,updated(meta){
    if(meta.id!==current?.id)return
    if(meta.trashed){
      db?.close();db=null;current=null;undo=[];redo=[];clipboard=null
      doc=project();t=0;i=1;selection=null;poly=[];rigMode=null
      editId=checkpointId=pendingWrite=null
      $('document-name').textContent='Michi Pixel Studio'
      $('rig-hud').hidden=true
      fit();refresh()
    }else if(meta.rev===current.rev+1)identify(meta)
  }})
  let warning
  try{await importLegacy()}catch(e){warning=e}
  await shelf.show()
  if(warning)shelf.report(warning)
}catch(e){$('shelf-note').textContent='Could not open projects · '+e.message}
refresh();fit()
new ResizeObserver(fit).observe(stage)
document.body.inert=false
connectUpdates($('apply-update'), {
  canReload:()=>!switching&&!drag&&!rigDrag&&!mousePan&&!touches.size&&!busy&&saved===dirty&&!document.querySelector('dialog[open]:not(#gallery)'),
  prepare:()=>{stop();document.body.inert=true},
  resume:()=>{document.body.inert=false},
  status
}).catch(()=>status('Offline setup failed',true))
