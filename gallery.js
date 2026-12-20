import {purgeRecovery} from './storage.js'
import {decode,id} from './model.js'

const paths={
  bin:'M4 6h16M9 6V3h6v3M6 9l1 12h10l1-12m-8 1v7m4-7v7',
  restore:'M9 4 3 10l6 6M4 10h10a6 6 0 0 1 6 6v3',
  erase:'M4 6h16M9 6V3h6v3M6 9l1 12h10l1-12m-8 2 4 6m0-6-4 6',
  folder:'M3 19V5h7l2 3h9v11z M9 13h6m-3-3v6',
  move:'M3 19V5h7l2 3h9v11z M8 13h8m-3-3 3 3-3 3',
  rename:'M4 20l5-1L21 7l-4-4L5 15zM14 6l4 4',
  copy:'M9 9h11v12H9zM5 16H3V3h12v2',
  back:'M20 12H4m7-7-7 7 7 7',
  play:'M8 5l11 7-11 7z',pause:'M8 5v14m8-14v14'
}
function node(parent,tag,cls,text){
  const n=document.createElement(tag)
  n.className=cls
  if(text!==undefined)n.textContent=text
  parent.append(n)
  return n
}
function symbol(b,key,title){
  b.title=title
  b.setAttribute('aria-label',title)
  b.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[key]+'"/></svg>'
}
export function gallery({store,modal,render,icon,open,updated}){
  const root=document.getElementById('gallery')
  const $=s=>document.getElementById(s)
  const bar=$('shelf-tools'),crumbs=$('crumbs'),search=$('find-project'),grid=$('project-grid'),notice=$('shelf-note')
  const actions=$('shelf-actions')
  let trash=false,rows=[],parent='',paused=matchMedia('(prefers-reduced-motion: reduce)').matches,frame,locked=false
  const byId=k=>rows.find(r=>r.id===k)
  function action(host,key,title,run){
    const b=node(host,'button','icon')
    if(paths[key])symbol(b,key,title)
    else icon(b,key,title)
    b.onclick=()=>{if(!locked)run()}
    return b
  }
  function report(e){notice.textContent=e.message||String(e)}
  function path(k){
    const list=[]
    while(k&&list.length<rows.length){
      const f=byId(k)
      if(!f)break
      list.unshift(f);k=f.parent
    }
    return list
  }
  async function refresh(){
    rows=(await store.list()).filter(r=>r.kind!=='tombstone').sort((a,b)=>b.updated-a.updated)
    if(!byId(parent))parent=''
    draw()
  }
  function visit(k){trash=false;parent=k;search.value='';root.scrollTop=0;draw()}
  function edit(row,move=false){
    const options=[{id:'',name:'All projects'},...rows.filter(f=>f.kind==='folder'&&!path(f.id).some(p=>p.id===row.id))]
    const labels=options.map((f,i)=>i?i+' · '+path(f.id).map(p=>p.name).join(' / '):f.name)
    const fields=modal(move?'Move '+row.name:row.rev?'Rename':'New folder',move?{Folder:labels}:{Name:row.name},async v=>{
      const next=move?{...row,parent:options[labels.indexOf(v.Folder)].id}:{...row,name:v.Name.trim()}
      if(!next.name||next.name.length>100)throw Error('Use 1–100 characters')
      updated(await store.put(next,null,row.rev))
      search.value=''
      await refresh()
    })
    if(move)fields.Folder.selectedIndex=options.findIndex(f=>f.id===row.parent)
    else fields.Name.select()
  }
  function remove(row,preview){
    const permanent=!!row.trashed
    const title=permanent?'Delete permanently?':'Move to Trash?'
    const note=node(document.createDocumentFragment(),'p','delete-note')
    node(note,'b','',row.name)
    node(note,'span','',permanent?'This removes the project and its recovery copies from this device. This cannot be undone.':'You can restore this project to its original folder from Trash.')
    if(preview?.width){
      const image=document.createElement('canvas')
      image.width=preview.width;image.height=preview.height
      image.getContext('2d').drawImage(preview,0,0)
      note.prepend(image)
    }
    modal(title,{note},async()=>{
      let message
      if(permanent){
        await store.purge(row.id,row.rev)
        try{await purgeRecovery(row.id)}
        catch{message='Project deleted. Some local recovery data could not be cleared.'}
      }else{
        updated(await store.trash(row.id,row.rev,true))
        message='Moved to Trash · '+row.name
      }
      try{await refresh();notice.textContent=message||'Project deleted permanently'}
      catch(e){report(e)}
    },title)
    const ok=$('ok')
    symbol(ok,permanent?'erase':'bin',permanent?'Delete permanently':'Move to Trash')
    $('close').focus()
  }
  async function run(fn){
    if(locked)return
    locked=true;root.setAttribute('aria-busy','true')
    try{await fn()}catch(e){report(e)}
    finally{locked=false;root.removeAttribute('aria-busy')}
  }
  // Scale after compositing to retain layer opacity and rig motion. Keep a
  // bounded set of small frames instead of compositing every loop.
  const scratch=document.createElement('canvas')
  function paint(canvas,d,n,cache){
    const scale=Math.min(1,360/Math.max(d.w,d.h))
    const w=Math.max(1,Math.round(d.w*scale)),h=Math.max(1,Math.round(d.h*scale))
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
    const g=canvas.getContext('2d')
    const cached=cache?.get(n)
    if(cached){g.putImageData(cached,0,0);return}
    render(d,n,scratch)
    g.imageSmoothingEnabled=false
    g.clearRect(0,0,w,h);g.drawImage(scratch,0,0,w,h)
    if(cache&&cache.size*w*h<512*1024)cache.set(n,g.getImageData(0,0,w,h))
  }
  const moving=new Map(),pending=new Set()
  let loading=false
  async function load(){
    if(loading)return
    loading=true
    try{
      while(pending.size){
        const card=pending.values().next().value
        pending.delete(card)
        const {row,canvas,label}=card.preview
        try{
          const data=await store.read(row.id)
          if(!card.visible||!card.isConnected)continue
          const d=decode(data.bytes)
          const cache=new Map()
          paint(canvas,d,0,cache)
          const total=d.frames.reduce((s,f)=>s+f.ms,0)
          label.textContent=d.w+' × '+d.h+(d.frames.length>1?'   ·   '+d.frames.length+' frames':'')
          if(d.frames.length>1){moving.set(card,{d,cache,total,start:performance.now(),index:0});start()}
          else card.completePreview=true
        }catch{label.textContent='Preview unavailable'}
        await new Promise(resolve=>requestAnimationFrame(resolve))
      }
    }finally{loading=false}
  }
  const observer=new IntersectionObserver(entries=>{
    for(const {target:card,isIntersecting} of entries){
      card.visible=isIntersecting
      if(isIntersecting&&card.isConnected&&!card.completePreview&&!moving.has(card))pending.add(card)
      else if(!isIntersecting){moving.delete(card);pending.delete(card)}
    }
    load()
  },{root})
  function animate(now){
    if(!paused&&moving.size){
      for(const [card,state] of moving){
        const {d,total,start}=state
        let ms=(now-start)%total,n=0
        while(n<d.frames.length-1&&ms>=d.frames[n].ms)ms-=d.frames[n++].ms
        if(n!==state.index){paint(card.preview.canvas,d,n,state.cache);state.index=n}
      }
    }
    if(root.open&&!paused&&moving.size)frame=requestAnimationFrame(animate)
    else frame=0
  }
  function start(){if(!frame&&!paused&&moving.size)frame=requestAnimationFrame(animate)}
  function clear(){
    observer.disconnect();scratch.width=1;scratch.height=1;moving.clear();pending.clear();cancelAnimationFrame(frame);frame=0
    grid.replaceChildren();crumbs.replaceChildren()
  }
  function draw(){
    clear();notice.textContent=''
    const all=rows.filter(r=>r.kind==='project'&&!r.trashed)
    const folderCount=rows.filter(r=>r.kind==='folder').length
    const deleted=rows.filter(r=>r.trashed).length
    $('gallery-title').textContent=trash?'Trash':'Projects'
    $('project-count').textContent=trash?'Restore projects or delete them permanently':all.length+' project'+(all.length===1?'':'s')+'  ·  '+folderCount+' folder'+(folderCount===1?'':'s')
    bin.setAttribute('aria-pressed',String(trash))
    bin.title='Trash · '+deleted
    bin.setAttribute('aria-label',bin.title)
    bin.classList.toggle('has-items',deleted>0)
    actions.hidden=trash
    if(trash)action(crumbs,'back','Back to projects',()=>visit(parent))
    if(!trash&&parent)action(crumbs,'back','Up one folder',()=>visit(byId(parent).parent))
    for(const f of trash?[{id:'',name:'All projects'}]:[{id:'',name:'All projects'},...path(parent)]){
      if(f.id)node(crumbs,'span','','›')
      const b=node(crumbs,'button','trail',f.name)
      b.onclick=()=>visit(f.id)
    }
    const term=search.value.trim().toLowerCase()
    const matches=rows.filter(r=>!!r.trashed===trash&&(trash||r.parent===parent||(!parent&&r.kind==='project'))&&r.name.toLowerCase().includes(term))
    const folders=matches.filter(r=>r.kind==='folder'),projects=matches.filter(r=>r.kind==='project')
    if(folders.length)node(grid,'h3','','Folders')
    function card(row,folder){
      const tile=node(grid,'div',folder?'project-tile directory':'project-tile')
      const b=node(tile,trash?'div':'button','project-face')
      b.title=row.name
      if(!trash){
        b.setAttribute('aria-label','Open '+row.name)
        b.onclick=()=>run(()=>folder?visit(row.id):open(row))
      }
      const face=node(b,'span','project-picture')
      if(folder)face.innerHTML='<svg viewBox="0 0 64 50"><path fill="currentColor" d="M2 9Q2 4 7 4h16l8 7h25q6 0 6 6v24q0 5-6 5H8q-6 0-6-6z"/><path fill="#fff" opacity=".32" d="M2 19h60v22q0 5-6 5H8q-6 0-6-6z"/></svg>'
      const name=node(b,'span','tile-title',row.name)
      name.title=row.name
      const count=folder?rows.filter(r=>!r.trashed&&r.parent===row.id).length:0
      const label=node(b,'small','',folder?count+(count===1?' item':' items'):'Loading…')
      if(!folder){
        const canvas=node(face,'canvas','')
        tile.preview={canvas,row,label};observer.observe(tile)
        if((trash||!parent)&&row.parent)node(b,'small','location',path(row.parent).map(f=>f.name).join(' / '))
      }
      const tools=node(tile,'div','row')
      if(trash){
        action(tools,'restore','Restore '+row.name,()=>run(async()=>{
          await store.trash(row.id,row.rev,false)
          await refresh()
          notice.textContent='Restored '+row.name+' · '+(path(row.parent).map(f=>f.name).join(' / ')||'All projects')
        }))
        action(tools,'erase','Delete '+row.name+' permanently',()=>remove(row,tile.preview.canvas)).classList.add('danger')
        return
      }
      action(tools,'rename','Rename',()=>edit(row))
      action(tools,'move','Move to folder',()=>edit(row,true))
      if(!folder)action(tools,'copy','Duplicate',()=>run(async()=>{
        const {meta,bytes}=await store.read(row.id)
        if(meta.trashed)throw Error('Restore this project before duplicating it')
        await store.put({kind:'project',parent:row.parent,id:id(),name:row.name.slice(0,94)+' copy'},bytes,0)
        search.value='';await refresh()
      }))
      if(!folder)action(tools,'bin','Move '+row.name+' to Trash',()=>remove(row,tile.preview.canvas)).classList.add('danger')
    }
    folders.forEach(f=>card(f,true))
    if(projects.length)node(grid,'h3','',trash?'Deleted projects':term?'Search results':parent?'Projects':'Recently updated')
    projects.forEach(r=>card(r,false))
    if(!matches.length){
      const empty=node(grid,'div','shelf-empty')
      node(empty,'img','').src='michi-192.png'
      node(empty,'h2','',term?'No matches':trash?'Trash is empty':parent?'Empty folder':'Your first canvas')
      node(empty,'p','',term?'Try another project name.':trash?'Projects you delete will appear here.':'Use + to create a project or open a file to bring in artwork.')
    }
  }
  for(const key of ['tutorial','settings']){
    action(bar,key,$(key).title,()=>$(key).click())
  }
  const pause=action(bar,'pause','Pause previews',()=>{
    paused=!paused
    symbol(pause,paused?'play':'pause',paused?'Play previews':'Pause previews')
    start()
  })
  if(paused)symbol(pause,'play','Play previews')
  const bin=action(bar,'bin','Trash',()=>{
    trash=!trash;search.value='';root.scrollTop=0;draw()
  })
  action(actions,'folder','New folder',()=>edit({kind:'folder',id:id(),parent,name:'New folder',rev:0}))
  for(const [key,title] of [['open','Import image or project'],['new','New project']]){
    action(actions,key,title,() => $(key).click()).classList.toggle('primary',key==='new')
  }
  search.oninput=draw
  root.oncancel=e=>e.preventDefault()
  return {
    get parent(){return parent},
    report,
    async show(folder=''){
      trash=false;parent=folder;search.value=''
      if(!root.open)root.showModal()
      document.title='Projects · Michi Pixel Studio'
      bar.prepend($('apply-update'))
      root.scrollTop=0
      try{await refresh()}catch(e){report(e)}
    },
    hide(){
      clear();$('models-button').before($('apply-update'))
      root.close()
    }
  }
}
