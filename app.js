import {project,encode,decode,layer,frame,cel,duplicate,pose,bake,fork,prune,fill,line,angle,rgba,hex,id,limit,separate,remap,rigPoint,presets,parsePalette,indexedPNG} from './model.js'
import {openTutorial} from './tutorial.js'
import {connectUpdates} from './updates.js'
import {connect, stashInterrupted, interrupted, clearInterrupted} from './storage.js'
const $=s=>document.getElementById(s)
const stage=$('stage'),paper=$('paper'),art=$('art'),overlay=$('overlay')
let doc=project(),i=1,t=0,tool='Pencil',scale=1,x=0,y=0,grid=false,drag,timer,selection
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
function error(e){status(e.message||String(e),true)}
function unpack(data){return decode(typeof data==='string'?new TextEncoder().encode(data):data)}
async function persist(){
  if(!db)return status('Local storage unavailable · Save a copy',true)
  if(busy)return
  busy=true
  try{
    while(saved!==dirty){
      const rev=dirty, writeId=editId
      status('Saving…')
      const bytes=encode(doc)
      pendingWrite={writeId,bytes,head:[db.head()[0]+1,writeId]}
      await db.save(bytes,writeId)
      saved=rev
      clearInterrupted(writeId)
      if(saved===dirty&&checkpointId)clearInterrupted(checkpointId)
    }
    status('Saved locally')
  }catch(e){status(e.message+' · Unsaved, save a copy',true)}
  finally{busy=false;pendingWrite=null}
}
function snapshot(){return {doc,i,t}}
function stop(){clearTimeout(timer);timer=null;pressed($('play'),false)}
function change(next,ni=i,nt=t,remember=true){
  prune(next)
  stop()
  if(remember){undo.push(snapshot());redo=[]}
  let size=0
  const seen=new Set()
  for(let j=undo.length-1;j>=0;j--){
    for(const p of Object.values(undo[j].doc.pixels))if(!seen.has(p)){seen.add(p);size+=p.byteLength}
    if(size>64*1024*1024||undo.length-j>64){undo.splice(0,j+1);break}
  }
  const resize=doc.w!==next.w||doc.h!==next.h
  doc=next;i=ni;t=nt;dirty++;editId=id()
  if(resize){selection=null;fit()}
  persist();refresh()
}
function edit(fn,ni=i,nt=t){
  if(drag)return
  try{const d=fork(doc);fn(d,d.layers[i],d.frames[t]);change(d,ni,nt)}catch(e){error(e)}
}
function history(forward){
  if(drag)return
  const state=(forward?redo:undo).pop()
  if(!state)return
  ;(forward?undo:redo).push(snapshot())
  change(state.doc,state.i,state.t,false)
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
  if(rigMode)drawRig(g,rigDrag?.preview??doc)
  if(selection){
    const rect=selection.map(n=>n*scale)
    g.lineWidth=2;g.strokeStyle='white';g.strokeRect(...rect)
    g.setLineDash([4,4]);g.strokeStyle='#503870';g.strokeRect(...rect)
  }
}
function view(){
  const w=doc.w*scale,h=doc.h*scale
  x=Math.round(Math.max(24-w,Math.min(stage.clientWidth-24,x)))
  y=Math.round(Math.max(24-h,Math.min(stage.clientHeight-24,y)))
  Object.assign(paper.style,{width:w+'px',height:h+'px',left:x+'px',top:y+'px'})
  $('zoom').textContent=Math.round(scale*100)+'%'
  drawOverlay();if(onion)scene()
}
function fit(){
  const w=stage.clientWidth,h=stage.clientHeight
  const uiScale = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16
  const available=Math.min((w-105*uiScale)/doc.w,(h-100*uiScale)/doc.h,64)
  scale=available>=1?Math.floor(available):Math.max(1/32,2**Math.floor(Math.log2(Math.max(.01,available))))
  x=(w-doc.w*scale)/2+18;y=(h-doc.h*scale)/2;view()
}
function zoom(s,a=stage.clientWidth/2,b=stage.clientHeight/2){
  const z=Math.max(1/32,Math.min(64,Math.floor(4096/Math.max(doc.w,doc.h)),s<1?(s<=0?scale/2:2**Math.round(Math.log2(s))):Math.round(s)))
  x=a-(a-x)*z/scale;y=b-(b-y)*z/scale;scale=z;view()
}
function thumb(c){
  const m=canvas(32,32),g=ctx(m),s=32/Math.max(c.width,c.height)
  g.imageSmoothingEnabled=false;g.drawImage(c,0,0,c.width*s,c.height*s)
  return m
}
function ink(value){
  $('ink').value=value;$('color').textContent=value.toUpperCase()
  for(const b of $('colors').children)pressed(b,b.title===value)
}
function scene(){
  render(doc,t)
  if(onion&&t>0&&!timer){
    const g=ctx(overlay)
    g.imageSmoothingEnabled=false
    g.globalAlpha=.25
    g.drawImage(render(doc,t-1,canvas(doc.w,doc.h)),0,0,overlay.width,overlay.height)
    g.globalAlpha=1
  }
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
    button(row,(l.locked?'▣ ':'')+l.name,()=>{i=k;refresh()})
    $('list').prepend(row)
  })
  $('opacity').value=doc.layers[i].opacity*100
  pressed($('lock'),doc.layers[i].locked)
  $('colors').replaceChildren()
  for(const h of doc.palette)button($('colors'),'',()=>ink(h),h).style.background=h
  ink($('ink').value)
  $('frames').replaceChildren()
  doc.frames.forEach((f,k)=>{
    const b=button($('frames'),String(k+1),()=>{stop();t=k;refresh()},'Frame '+(k+1)+' · '+f.ms+' ms')
    pressed(b,k===t)
    if(doc.frames.length*doc.w*doc.h<4000000)b.append(thumb(render(doc,k,canvas(doc.w,doc.h))))
  })
  $('frames').children[t].scrollIntoView({block:'nearest',inline:'nearest'})
  $('part').disabled=!selection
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
  $('ok').onclick=async()=>{
    try{
      const data=Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,v.type==='number'?v.valueAsNumber:v.value]))
      if(await accept(data)!==false)$('dialog').close()
    }catch(e){$('heading').textContent=e.message}
  }
  $('dialog').showModal()
  return inputs
}
$('close').onclick=()=>$('dialog').close()
const icons={
  Pencil:'M4 20l5-1L21 7l-4-4L5 15z M14 6l4 4',
  Eraser:'M9 20L3 14 14 3l7 7-10 10H9Zm-2-10 7 7M10 20h11',
  Fill:'M4 3l11 11M11 5l8 8-8 8-8-8zM4 13h14M21 16q-3 5 0 5t0-5',
  Pick:'M14 5l5 5M15 7l4-4 2 2-4 4M14 7 4 17v3h3L17 10',
  Line:'M4 20 20 4M3 19h2v2H3zM19 3h2v2h-2z',
  Select:'M4 8V4h4m4 0h2m3 0h3v4m0 4v2m0 3v3h-4m-4 0h-2m-3 0H4v-4m0-4v-2',
  Move:'M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4M18 8l4 4-4 4',
  Pan:'M6 11V6a1.5 1.5 0 013 0v5-8a1.5 1.5 0 013 0v8-7a1.5 1.5 0 013 0v7-4a1.5 1.5 0 013 0v9q-1 6-7 6-3 0-5-3l-4-6q0-3 4 0z',
  undo:'M9 5 3 11l6 6M4 11h10q7 0 7 8',redo:'M15 5l6 6-6 6m5-6H10q-7 0-7 8',
  panels:'M3 4h18v16H3zM14 4v16',
  play:'M6 4v16l14-8z'
}
const actionIcons = {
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
    "Save project",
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
function choose(k){
  if(drag||rigDrag)return
  if(rigMode)setRigMode(null)
  if(k==='Select'&&tool===k){selection=null;refresh()}
  tool=k
  for(const b of $('tools').children)pressed(b,b.title===k)
  stage.style.cursor=k==='Pan'?'grab':'crosshair'
}
for(const k of Object.keys(icons))if($(k))icon($(k),k,actionIcons[k]?.[0]??(k[0].toUpperCase()+k.slice(1)))
else if(!actionIcons[k])icon(button($('tools'),'',()=>choose(k)),k)
choose(tool)
const root = document.documentElement
const systemTheme = matchMedia('(prefers-color-scheme: dark)')
let preferences = {Theme:'Dark', 'Interface size':'100%'}
try {
  const priorTheme = localStorage.getItem('theme')
  if (priorTheme === 'light') preferences.Theme = 'Light'
  const savedPreferences = JSON.parse(localStorage.getItem('michi-appearance'))
  if (['System','Light','Dark'].includes(savedPreferences?.Theme)) preferences.Theme = savedPreferences.Theme
  if (['80%','90%','100%','110%','125%','150%'].includes(savedPreferences?.['Interface size'])) {
    preferences['Interface size'] = savedPreferences['Interface size']
  }
} catch {}
function applyAppearance() {
  const dark = preferences.Theme === 'System' ? systemTheme.matches : preferences.Theme === 'Dark'
  root.dataset.theme = dark ? 'dark' : 'light'
  root.style.fontSize = (16 * parseFloat(preferences['Interface size']) / 100) + 'px'
  document.querySelector('meta[name=theme-color]').content = dark ? '#29243e' : '#f7f4ff'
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
      capture({width,height,frames,duration,mode}) {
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
          replace(next)
        }
      }
    })
  }catch(e){error(e)}
  finally{button.disabled=false}
}
$('tutorial').onclick = () => { stop(); openTutorial($('guide'), icon) }
$('settings').onclick = () => {
  const fields = modal('Settings', {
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
$('ink').oninput=e=>ink(e.target.value)
$('size').oninput=e=>$('width').textContent=e.target.value+' px'
$('undo').onclick=()=>history(false)
$('redo').onclick=()=>history(true)
$('grid').onclick=()=>{grid=!grid;pressed($('grid'),grid);drawOverlay()}
$('fit').onclick=fit
$('plus').onclick=()=>zoom(scale<1?scale*2:scale+1)
$('minus').onclick=()=>zoom(scale-1)
$('lock').onclick=()=>edit((d,l)=>l.locked=!l.locked)
$('opacity').onchange=e=>edit((d,l)=>l.opacity=e.target.value/100)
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
$('append').onclick=()=>edit(d=>d.frames.splice(t+1,0,frame()),i,t+1)
$('copy').onclick=()=>edit(d=>duplicate(d,t),i,t+1)
$('link').onclick=()=>edit(d=>duplicate(d,t,true),i,t+1)
$('frame').onclick=()=>modal('Frame '+(t+1),{Milliseconds:doc.frames[t].ms,Action:['Set duration','Unlink cel','Delete frame']},v=>{
  const del=v.Action==='Delete frame'
  if(del&&doc.frames.length===1)throw Error('Keep at least one frame')
  edit((d,l,f)=>{
    if(del){d.frames.splice(t,1);for(const a of d.layers)delete a.keys[f.id]}
    else if(v.Action==='Unlink cel'){
      if(f.cels[l.id]){const k=id();d.pixels[k]=d.pixels[f.cels[l.id]];f.cels[l.id]=k}
    }else f.ms=v.Milliseconds
  },i,del?Math.max(0,t-1):t)
})
$('play').onclick=()=>{
  if(timer){stop();refresh();return}
  pressed($('play'),true);drawOverlay()
  function tick(){
    timer=setTimeout(()=>{
      pressed($('frames').children[t],false)
      t=(t+1)%doc.frames.length;render(doc,t)
      pressed($('frames').children[t],true);tick()
    },doc.frames[t].ms)
  }
  tick()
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
  rigMode=mode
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
    selection=[Math.min(start[0],a),Math.min(start[1],b),Math.abs(start[0]-a)+1,Math.abs(start[1]-b)+1]
    drawOverlay();return
  }
  const [left,top,width,height]=selection??[0,0,w,h]
  if(tool==='Move'){
    p.set(source)
    for(let j=top;j<top+height;j++)p.fill(0,j*w+left,j*w+left+width)
    for(let j=top;j<top+height;j++)for(let k=left;k<left+width;k++){
      const tx=k+u-start[0],ty=j+v-start[1]
      if(tx>=0&&tx<w&&ty>=0&&ty<h&&source[j*w+k]&255)p[ty*w+tx]=source[j*w+k]
    }
    drag.delta=[u-start[0],v-start[1]]
  }else if(tool==='Fill'){
    if(selection)throw Error('Clear selection with Escape or tap Select again before filling')
    fill(p,w,b*w+a,color)
  }else{
    if(tool==='Line')p.set(source)
    let size=Number($('size').value)
    if($('pressure').checked&&e.pointerType==='pen'&&e.pressure)size=Math.max(1,Math.round(size*e.pressure))
    line(...(tool==='Line'?start:prev),a,b,(cx,cy)=>{
      for(let j=0;j<size;j++)for(let k=0;k<size;k++){
        const xx=cx+k-Math.floor(size/2),yy=cy+j-Math.floor(size/2)
        if(xx>=left&&xx<left+width&&yy>=top&&yy<top+height)p[yy*w+xx]=color
      }
    })
  }
  drag.prev=[a,b]
}
function end(commit){
  if(!drag)return
  const s=drag;drag=null
  if(!commit)selection=s.selection
  if(commit&&s.delta)selection=null
  if(commit&&s.d)change(s.d)
  else {drawOverlay();scene()}
  $('part').disabled=!selection
}
function pickVisibleColor(a,b) {
  if(a<0||b<0||a>=doc.w||b>=doc.h)return false
  const [red,green,blue,alpha]=ctx(art).getImageData(a,b,1,1).data
  if(!alpha)return false
  ink(hex(((red<<24)|(green<<16)|(blue<<8)|alpha)>>>0))
  return true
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
stage.onpointerdown=e=>{
  if(e.target!==stage||drag||mousePan||rigDrag)return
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
  if(e.pointerType==='touch'||tool==='Pan'){
    stage.setPointerCapture(e.pointerId)
    touches.set(e.pointerId,pos(e));anchorStart();return
  }
  const [a,b]=point(e)
  if(a<0||b<0||a>=doc.w||b>=doc.h)return
  if(rigMode){startRig(e);return}
  if(tool==='Pick'){if(pickVisibleColor(a,b))choose('Pencil');return}
  const l=doc.layers[i]
  if(tool!=='Select'&&(l.locked||!l.visible||l.parent||Object.keys(l.keys).length))
    return status('Choose an unlocked, visible layer without a rig or bake first',true)
  touches.clear()
  stage.setPointerCapture(e.pointerId)
  try{
    const d=tool==='Select'?null:fork(doc),p=d?cel(d,i,t):null
    drag={id:e.pointerId,d,p,selection,source:['Line','Move'].includes(tool)?p.slice():null,start:[a,b],prev:[a,b],color:tool==='Eraser'?0:rgba($('ink').value)}
    paint(e)
    if(tool==='Fill')end(true)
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
  $('coords').textContent=point(e).join(', ')
  if(drag?.id===e.pointerId){
    for(const sample of e.getCoalescedEvents?.()??[])paint(sample)
    paint(e)
    if(drag.d)render(drag.d,t)
  }else if(touches.has(e.pointerId)){
    touches.set(e.pointerId,pos(e))
    const now=anchor()
    x=gesture.x+now.a-gesture.a;y=gesture.y+now.b-gesture.b;scale=gesture.scale
    zoom(gesture.distance?scale*now.distance/gesture.distance:scale,now.a,now.b)
  }
}
stage.onpointerup=stage.onpointercancel=stage.onlostpointercapture=e=>{
  if(rigDrag?.id===e.pointerId){finishRig(e.type==='pointerup');return}
  if(mousePan?.id===e.pointerId){releaseMousePan();return}
  if(touches.delete(e.pointerId))anchorStart()
  if(drag?.id!==e.pointerId)return
  if(e.type==='pointerup'&&e.pointerType!=='pen')paint(e)
  end(e.type==='pointerup')
}
stage.onwheel=e=>{e.preventDefault();if(!drag&&!mousePan)zoom(scale<1?scale*(e.deltaY>0?.5:2):scale-Math.sign(e.deltaY),...pos(e))}
function interrupt(){finishRig(false);releaseMousePan();touches.clear();end(false);if(timer){stop();refresh()}}
window.onblur=interrupt
function preserveOnExit(){
  if(!db||!editId||editId===checkpointId||saved===dirty)return
  try {
    const pending=pendingWrite
    const bytes=pending?.writeId===editId?pending.bytes:encode(doc)
    const parents=[db.head()]
    if(pending)parents.push(pending.head)
    if(stashInterrupted(bytes,parents,editId))checkpointId=editId
  } catch {}
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){preserveOnExit();interrupt()}
  else if(saved!==dirty)persist()
})
window.addEventListener('pagehide',preserveOnExit)
window.addEventListener('beforeunload',preserveOnExit)
window.onbeforeunload=e=>{if(drag||saved!==dirty){e.preventDefault();e.returnValue=true}}

$('part').onclick=()=>{
  if(!selection)return
  const d=fork(doc)
  try{separate(d,i,t,selection);selection=null;change(d,i+1)}catch(e){error(e)}
}
$('onion').onclick=()=>{onion=!onion;pressed($('onion'),onion);refresh()}
$('map').onclick=()=>{
  const d=fork(doc),l=d.layers[i]
  if(l.locked||!d.frames[t].cels[l.id])return status('Choose an unlocked cel with artwork',true)
  const p=cel(d,i,t),preview=canvas(d.w,d.h)
  p.set(remap(p,d.palette));pixels(preview,p)
  modal('Map cel to palette',{preview},()=>change(d))
}
document.addEventListener('click',e=>{if(drag||rigDrag){e.preventDefault();e.stopPropagation()}},true)
function replace(d){
  selection=null;change(d,d.layers.length-1,0);fit()
}
$('new').onclick=()=>{
  const sizes=['Custom','16 × 16','32 × 32','64 × 64','128 × 128','256 × 256']
  const fields=modal('New canvas',{Preset:sizes,Width:64,Height:64},v=>replace(project(v.Width,v.Height)),'Create')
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
    const rows=await db.backups()
    if(!rows.length)throw Error('No previous revisions available')
    const choices=rows.map(r=>'#'+r.revision+' · '+new Date(r.time).toLocaleTimeString())
    modal('Restore previous revision',{Revision:choices},v=>replace(unpack(rows[choices.indexOf(v.Revision)].data)),'Restore')
  }catch(e){error(e)}
}
function openImage(p,w,h,automatic=false){
  const worker=new Worker('./grid.js',{type:'module'})
  const preview=canvas(w,h)
  pixels(preview,p)
  const note=document.createElement('small')
  let ready,analysis,seq=0
  const palettes={'Current project':doc.palette,...presets}
  const fields={preview,note,Mode:['Original','Precision pixels','Recover grid'],
    'Grid scale':100,'Output width':1,'Output height':1,Background:['Keep','Remove flat background'],Palette:['Automatic',...Object.keys(palettes),'Custom'],'Hex colors':'','Color limit':24,Width:1,Height:1,X:0,Y:0}
  const controls=modal(automatic?'Precision pixels':'Import image',fields,v=>{
    if(v.Mode==='Original'){
      const d=project(w,h);cel(d,0,0).set(p);replace(d);return
    }
    if(!ready)throw Error('Wait for a valid preview')
    const d=project(ready.width,ready.height)
    if(ready.palette)d.palette=ready.palette
    cel(d,0,0).set(ready.out)
    replace(d)
    if(ready.palette)ink(ready.palette[0])
  },'Import')
  $('dialog').addEventListener('close',()=>worker.terminate(),{once:true})
  const adaptive=['Output width','Output height','Color limit'],classic=['Width','Height','X','Y']
  controls['Hex colors'].placeholder='#181425, #ffffff'
  if(automatic)controls.Mode.value='Precision pixels'
  const slider=controls['Grid scale']
  slider.type='range'
  slider.min=1;slider.max=200;slider.step=1
  const readout=document.createElement('span')
  slider.parentElement.append(readout)
  const button=$('ok')
  let pending=null,running=false
  function sendLatest(){
    if(running||!pending)return
    running=true
    worker.postMessage(pending)
    pending=null
  }
  function request(){
    const mode=controls.Mode.value
    const names=mode==='Original'?[]:mode==='Precision pixels'?adaptive:classic
    for(const key of [...adaptive,...classic])controls[key].parentElement.style.display=names.includes(key)?'flex':'none'
    const choice=controls.Palette.value
    controls.Background.parentElement.style.display=names===adaptive?'flex':'none'
    controls.Palette.parentElement.style.display=names===adaptive?'flex':'none'
    controls['Hex colors'].parentElement.style.display=names===adaptive&&choice==='Custom'?'flex':'none'
    controls['Color limit'].parentElement.style.display=names===adaptive&&choice==='Automatic'?'flex':'none'
    slider.parentElement.style.display=names===adaptive?'flex':'none'
    readout.textContent=slider.value+'%'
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
        pending.args.push('auto')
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
  slider.oninput=()=>{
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
        analysis.strong?'repeated grid detected':'irregular edges · check output size'
      note.textContent='Recovered · '+result.width+' × '+result.height+' · '+explanation+(result.matte==='uncertain'?' · no clear background found':result.matte==='removed'?' · background removed':'')
      return
    }
    analysis=result
    slider.max=Math.max(100,Math.min(200,Math.floor(100*Math.min(w/analysis.width,h/analysis.height))))
    slider.value=100
    const [a,b]=analysis.classic
    controls.Width.value=a.step;controls.Height.value=b.step;controls.X.value=a.offset;controls.Y.value=b.offset
    controls['Output width'].value=analysis.width;controls['Output height'].value=analysis.height
    controls['Color limit'].value=analysis.strong?0:24
    request()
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
    if(file.size>limit+2000000)throw Error('File too large')
    if(/^image\/(png|jpeg|webp)$/.test(file.type)){
      const img=await createImageBitmap(file)
      const w=img.width,h=img.height
      if(w>2048||h>2048){img.close();throw Error('Image limit is 2048 × 2048')}
      const c=canvas(w,h);ctx(c).drawImage(img,0,0);img.close()
      openImage(words(c),w,h,e.target.id==='convert-file')
    }else{
      const d=decode(new Uint8Array(await file.arrayBuffer()))
      modal('Open project?',{note:document.createTextNode('Replaces the current canvas. Save a copy first to keep it separately.')},()=>replace(d),'Open')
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
  if(name.endsWith('.pixel')&&touchAppleDevice&&navigator.canShare?.({files:[projectFile]})) {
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
  if(document.querySelector('dialog[open]')||drag||rigDrag||e.target.matches('input,select'))return
  const k=e.key.toLowerCase()
  if(e.ctrlKey||e.metaKey){
    if(!['s','z','y','o'].includes(k))return
    e.preventDefault()
    if(k==='s')$('backup').click()
    else if(k==='o')$('open').click()
    else history(k==='y'||e.shiftKey)
  }else if(k==='escape'){if(rigMode)setRigMode(null);else{selection=null;refresh()}}
  else if(k===' '&&e.target===document.body){e.preventDefault();$('play').click()}
  else if(!e.altKey){
    const match={b:'Pencil',e:'Eraser',g:'Fill',i:'Pick',m:'Select',v:'Move',h:'Pan',l:'Line'}[k]
    if(match)choose(match)
  }
}
try{
  db=await connect()
  const row=await db.read()
  let restored=false
  if(row?.writeId)clearInterrupted(row.writeId)
  const checkpoint=interrupted(row)
  if(checkpoint) {
    try {
      doc=unpack(checkpoint.data)
      editId=checkpoint.writeId
      checkpointId=editId
      dirty++
      restored=true
    } catch { clearInterrupted(checkpoint.writeId) }
  }
  if(!restored&&row) {
    try { doc=unpack(row.data) }
    catch {
      for(const revision of await db.backups()){
        try {doc=unpack(revision.data);restored=true;editId=id();dirty++;break} catch {}
      }
      if(!restored)throw Error('No usable local revision')
    }
  }
  i=doc.layers.length-1
  status(restored?'Recovered the last local drawing':row?'Local drawing restored':'Ready')
  if(restored)persist()
}catch(e){status('Could not restore · Check Recovery before drawing',true)}
refresh();fit()
new ResizeObserver(fit).observe(stage)
document.body.inert=false
connectUpdates($('apply-update'), {
  canReload:()=>!drag&&!rigDrag&&!mousePan&&!touches.size&&!busy&&saved===dirty&&!document.querySelector('dialog[open]'),
  prepare:()=>{stop();document.body.inert=true},
  resume:()=>{document.body.inert=false},
  status
}).catch(()=>status('Offline setup failed',true))
