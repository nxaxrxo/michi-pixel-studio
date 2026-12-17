import {lab,rgba,presets,palette as original,parsePalette} from './model.js'
import {readPalette,writePalette,extractPalette} from './palette-io.js'

const prefix='michi.swatches.'
export function savedPalettes(){
  const result={}
  try{
    for(const key of Object.keys(localStorage).filter(k=>k.startsWith(prefix)).sort()){
      try{
        const list=JSON.parse(localStorage.getItem(key))
        if(Array.isArray(list)&&list.length&&list.length<=256&&list.every(h=>/^#[0-9a-f]{6}$/i.test(h)))
          result['My · '+key.slice(prefix.length)]=list
      }catch{}
    }
  }catch{}
  return result
}

// Target a visible lightness step while allowing some hue shift in the shadows.
export function shades(base,colors){
  const [l,a,b]=lab(rgba(base))
  const candidates=colors.map(h=>[h,...lab(rgba(h))])
  function pick(direction){
    let best=null,score=Infinity
    for(const [h,L,A,B] of candidates){
      const step=direction*(L-l)
      if(step<=0)continue
      const cost=(step-.17)**2+2*((a-A)**2+(b-B)**2)+Math.max(0,.055-step)*1.5
      if(cost<score){score=cost;best=h}
    }
    return best
  }
  return [pick(-1),base,pick(1)]
}

export function showShades(row,base,colors,ink){
  const values=shades(base,colors)
  row.replaceChildren()
  values.forEach((value,i)=>{
    const b=document.createElement('button'),name=['Shadow','Base','Light'][i]
    b.title=value?name+' '+value:'No '+name.toLowerCase()+' available'
    b.setAttribute('aria-label',b.title)
    b.disabled=!value
    if(value){b.style.background=value;b.onclick=()=>ink(value)}
    else b.textContent='–'
    row.append(b)
  })
}

export function openLibrary({palette,ink,apply,download,icon}){
  const dlg=document.createElement('dialog')
  dlg.id='library'
  dlg.setAttribute('aria-label','Palette library')
  dlg.innerHTML=`
    <h3>Palette library<span class="space"></span><button id="empty"></button><button id="importSwatches"></button><button id="dismiss"></button></h3>
    <input type="file" id="swatchFile" hidden accept="image/*,.aseprite,.ase,.act,.aco,.hex,.txt,.pal,.gpl">
    <div class="row"><select id="book" aria-label="Choose palette"></select><button id="forget"></button></div>
    <div class="row"><input id="swatchName" placeholder="Palette name" aria-label="Palette name" maxlength="60"><button id="storePalette"></button></div>
    <div id="imageSettings" hidden>
      <canvas aria-label="Drag to crop palette"></canvas>
      <small>Drag around the swatches. Tap to reset. Leave both grid counts at zero for automatic grouping.</small>
      <div class="row"><label>Columns<input type="number" value="0" min="0" max="256" id="columns"></label>
      <label>Rows<input type="number" value="0" min="0" max="256" id="rows"></label>
      <label>Max colors<input type="number" value="32" min="1" max="256" id="cap"></label></div>
    </div>
    <div id="samples"></div>
    <div class="row"><input type="color" aria-label="Edit swatch" id="paintColor"><input id="hexList" aria-label="Hex colors" placeholder="#ffe6aa, #ceb1ff"><button id="plusColor"></button><button id="replaceColor"></button><button id="minusColor"></button></div>
    <output aria-live="polite"></output>
    <div class="row"><select id="fileFormat" aria-label="Export format"><option>GPL</option><option>HEX</option><option>ACO</option><option>ACT</option><option>ASE</option><option>PAL</option><option>PNG</option></select><button id="saveFile"></button><span class="space"></span><small id="count"></small><button class="primary" id="usePalette"></button></div>`
  document.body.append(dlg)
  const q=id=>dlg.querySelector('#'+id),note=msg=>dlg.querySelector('output').textContent=msg
  const name=q('swatchName'),menu=q('book'),picker=q('paintColor'),hex=q('hexList'),image=q('imageSettings')
  const preview=dlg.querySelector('canvas'),source=document.createElement('canvas'),g=source.getContext('2d',{willReadFrequently:true})
  let list=[],idx=0,books,crop,origin,confirmation='',ticket=0
  function action(id,key,label,fn){
    const btn=q(id)
    icon(btn,key,label)
    btn.onclick=async()=>{try{await fn()}catch(err){note(err.message)}}
  }
  function options(selected){
    books={'Current project':palette,...savedPalettes(),'Michi pastel':original,...presets}
    menu.replaceChildren(...Object.keys(books).map(k=>new Option(k,k)))
    if(!selected)menu.prepend(new Option('Unsaved palette',''))
    menu.value=selected
    q('forget').disabled=!selected.startsWith('My · ')
  }
  function select(index){
    idx=index
    picker.value=list[idx]||ink
    hex.value=picker.value
    for(const [i,b] of [...q('samples').children].entries())b.setAttribute('aria-pressed',String(i===idx))
  }
  function draw(index=0){
    q('samples').replaceChildren(...list.map((h,i)=>{
      const b=document.createElement('button')
      b.style.background=h;b.title=h;b.setAttribute('aria-label',h);b.onclick=()=>select(i)
      return b
    }))
    q('count').textContent=list.length+' / 256'
    for(const key of ['usePalette','saveFile','storePalette','minusColor','replaceColor'])q(key).disabled=!list.length
    q('plusColor').disabled=list.length>=256
    select(index)
  }
  function load(colors,title){
    ticket++;confirmation='';image.hidden=true;name.value=title
    list=[...colors];draw();note('Save to keep a copy on this device. The checkmark applies it to this project.')
  }
  menu.onchange=()=>{
    const k=menu.value
    if(!k)return
    menu.querySelector('option[value=""]')?.remove()
    load(books[k],k==='Current project'?'':k.replace(/^My · /,''))
    q('forget').disabled=!k.startsWith('My · ')
  }
  action('dismiss','close','Close palette library',()=>dlg.close())
  action('empty','new','New palette',()=>{options('');load([],'');note('Choose a color or paste hex codes and tap plus.')})
  action('storePalette','backup','Save palette to library',()=>{
    const title=name.value.trim()
    if(!title){name.focus();throw Error('Name this palette before saving.')}
    const key=prefix+title,content=JSON.stringify(list)
    if(localStorage.getItem(key)!==null&&confirmation!==key+content){
      confirmation=key+content;return note('Tap save again to replace “'+title+'”.')
    }
    localStorage.setItem(key,content);confirmation=''
    options('My · '+title);note('Saved “'+title+'” on this device.')
  })
  action('forget','deleteFrame','Delete saved palette',()=>{
    const k=menu.value
    if(!k.startsWith('My · '))return
    if(confirmation!==k){confirmation=k;return note('Tap trash again to delete “'+k.slice(5)+'” from this device.')}
    localStorage.removeItem(prefix+k.slice(5));options('');confirmation='';note('Removed from library. The project is unchanged.')
  })
  picker.oninput=()=>hex.value=picker.value
  hex.oninput=()=>{if(/^#?[a-f0-9]{6}$/i.test(hex.value))picker.value='#'+hex.value.replace('#','')}
  action('plusColor','add','Add colors',()=>{
    const next=[...new Set([...list,...parsePalette(hex.value)])]
    if(next.length>256)throw Error('Keep at most 256 colors.')
    if(next.length===list.length)return note('That color is already here.')
    list=next;draw(list.length-1);note('Added to this palette.')
  })
  action('replaceColor','rename','Replace selected color',()=>{
    const values=parsePalette(hex.value)
    if(values.length!==1)throw Error('Choose one replacement color.')
    if(list.some((h,i)=>i!==idx&&h===values[0]))throw Error('That color is already here.')
    list[idx]=values[0];draw(idx);note('Swatch updated.')
  })
  action('minusColor','remove','Remove selected color',()=>{list.splice(idx,1);draw(Math.max(0,idx-1));note('Swatch removed.')})
  action('usePalette','ok','Apply palette to project',()=>{apply([...list],list[idx]);dlg.close()})
  action('saveFile','export','Export palette',async()=>{
    const ext=q('fileFormat').value.toLowerCase()
    const title=window.desktop?'Palette':name.value.trim().replace(/[^\p{L}\p{N} _-]/gu,'_')||'Palette'
    let bytes
    if(ext==='png'){
      const c=document.createElement('canvas')
      c.width=list.length;c.height=1
      const ctx=c.getContext('2d')
      list.forEach((h,i)=>{ctx.fillStyle=h;ctx.fillRect(i,0,1,1)})
      const blob=await new Promise(resolve=>c.toBlob(resolve))
      bytes=new Uint8Array(await blob.arrayBuffer())
    }else bytes=writePalette(list,ext)
    await download(bytes,title+'.'+ext)
  })
  function display(rect){
    const c=preview.getContext('2d')
    c.drawImage(source,0,0)
    if(!rect)return
    c.fillStyle='#17133099'
    c.beginPath();c.rect(0,0,source.width,source.height);c.rect(...rect);c.fill('evenodd')
  }
  function extract(){
    try{
      const [columns,rows,limit]=['columns','rows','cap'].map(k=>q(k).valueAsNumber)
      if(![columns,rows,limit].every(n=>Number.isInteger(n)&&n>=0&&n<=256)||!limit||!!columns!==!!rows||columns*rows>256)
        throw Error('Enter both grid counts, up to 256 swatches, or set both to zero.')
      q('cap').disabled=!!columns
      const data=g.getImageData(...(crop||[0,0,source.width,source.height]))
      // Preserve the order of native one-row PNG palette files.
      const strip=!columns&&data.height===1&&data.width<=256
      list=extractPalette(data,strip?{columns:data.width,rows:1,limit:256}:{columns,rows,limit:columns?columns*rows:limit})
      draw();note(columns?'Averaged each swatch. Tap a color to edit it.':'Review the colors before saving. A grid gives one sample per section.')
    }catch(err){list=[];draw();note(err.message)}
  }
  for(const field of image.querySelectorAll('input'))field.onchange=extract
  function point(e){
    const r=preview.getBoundingClientRect()
    return [Math.round(Math.max(0,Math.min(1,(e.clientX-r.left)/r.width))*source.width),
            Math.round(Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))*source.height)]
  }
  function box(e){
    const [x,y]=point(e),[a,b]=origin
    return [Math.min(x,a),Math.min(y,b),Math.abs(x-a),Math.abs(y-b)]
  }
  preview.onpointerdown=e=>{if(e.isPrimary){preview.setPointerCapture(e.pointerId);origin=point(e)}}
  preview.onpointermove=e=>{if(origin&&e.isPrimary)display(box(e))}
  preview.onpointercancel=()=>{origin=null;display(crop)}
  preview.onpointerup=e=>{
    if(!origin||!e.isPrimary)return
    crop=box(e);origin=null
    if(!crop[2]||!crop[3])crop=null
    display(crop);extract()
  }
  action('importSwatches','open','Import image or palette file',()=>q('swatchFile').click())
  q('swatchFile').onchange=async e=>{
    const file=e.target.files[0];e.target.value=''
    if(!file)return
    const seq=++ticket,title=file.name.replace(/\.[^.]*$/,'').slice(0,60)
    try{
      if(file.size>32*1024*1024)throw Error('Choose a file up to 32 MiB.')
      note('Reading colors…')
      if(!/\.(aseprite|ase|act|aco|hex|txt|pal|gpl)$/i.test(file.name)&&(file.type.startsWith('image/')||/\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(file.name))){
        const pic=await createImageBitmap(file)
        try{
          if(seq!==ticket)return
          const factor=Math.min(1,1600/Math.max(pic.width,pic.height))
          source.width=preview.width=Math.max(1,Math.round(pic.width*factor))
          source.height=preview.height=Math.max(1,Math.round(pic.height*factor))
          g.drawImage(pic,0,0,source.width,source.height)
          options('');load([],title);image.hidden=false;crop=null
          q('rows').value=q('columns').value=0
          preview.style.width='min(100%, '+Math.max(1,24*source.width/source.height)+'dvh)'
          display();extract()
        }finally{pic.close()}
      }else{
        const bytes=await file.arrayBuffer()
        if(seq!==ticket)return
        const colors=readPalette(bytes,file.name)
        options('');load(colors,title)
      }
    }catch(err){if(seq===ticket)note(err.message||'Unable to open this palette.')}
  }
  dlg.onclose=()=>{ticket++;dlg.remove()}
  options('Current project');menu.onchange()
  const active=list.findIndex(h=>h.toLowerCase()===ink)
  if(active>=0)select(active)
  else{picker.value=ink;hex.value=ink}
  dlg.showModal()
}
