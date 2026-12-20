import {createRasterizer} from './three-raster.js'
import {remap} from './model.js'

export function openModels(dialog, {width, height, palette, capture, icon}) {
  const panel = id => dialog.querySelector('#'+id)
  const canvas = panel('model-preview')
  const note = panel('model-status')
  let rasterizer, clips=[], yaw=.65, pitch=.28, drag, ready=false, closed=false, generation=0
  for (const [id,key,label] of [
    ['model-close','close','Close 3D workspace'],
    ['model-open','open','Open GLB model'],
    ['model-capture','ok','Capture editable pixels']
  ]) icon(panel(id),key,label)
  panel('model-close').onclick=()=>dialog.close()
  panel('model-open').onclick=()=>panel('model-file').click()
  panel('model-width').value=Math.min(width,256)
  panel('model-height').value=Math.min(height,256)
  panel('model-zoom').value=100
  panel('model-light').value=2
  panel('model-time').value=0
  panel('model-time').disabled=true
  panel('model-clip').replaceChildren(new Option('Rest pose','-1'))
  panel('model-capture').disabled=true
  panel('model-destination').value='layer'
  canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height)
  note.textContent='Open a self-contained .glb model. Drag the preview to orbit.'
  dialog.showModal()

  function size(id) {
    const n=panel(id).valueAsNumber
    if(!Number.isInteger(n)||n<8||n>256)throw Error('Use whole dimensions from 8 to 256 px')
    return n
  }
  function options() {
    return {
      width:size('model-width'), height:size('model-height'), yaw,pitch,
      zoom:panel('model-zoom').valueAsNumber/100,
      clip:Number(panel('model-clip').value),
      time:panel('model-time').valueAsNumber,
      lighting:panel('model-light').valueAsNumber
    }
  }
  function words(context,w,h) {
    const image=context.getImageData(0,0,w,h)
    const p=new Uint32Array(w*h)
    for(let i=0;i<p.length;i++){
      const index=i*4, bytes=image.data
      p[i]=((bytes[index]<<24)|(bytes[index+1]<<16)|(bytes[index+2]<<8)|bytes[index+3])>>>0
    }
    return {image,p}
  }
  function render(options, preview=true) {
    rasterizer.render(options,canvas)
    const context=canvas.getContext('2d',{willReadFrequently:true})
    const {image,p}=words(context,options.width,options.height)
    if(!panel('model-palette').checked)return p
    const mapped=remap(p,palette)
    if(preview){
      for(let i=0;i<mapped.length;i++){
        const color=mapped[i],index=i*4
        image.data[index]=color>>>24
        image.data[index+1]=color>>>16&255
        image.data[index+2]=color>>>8&255
      }
      context.putImageData(image,0,0)
    }
    return mapped
  }
  function update() {
    if(!ready)return
    try {
      const current=options()
      render(current)
      note.textContent=current.width+' × '+current.height+' px · Transparent'
      panel('model-capture').disabled=false
    } catch(e) { note.textContent=e.message;panel('model-capture').disabled=true }
  }
  function updateClip() {
    const clip=clips[Number(panel('model-clip').value)]
    panel('model-time').disabled=!clip?.seconds
    panel('model-time').max=clip?.seconds??0
    panel('model-time').value=0
    update()
  }
  for(const name of ['width','height','time','zoom','light','palette'])panel('model-'+name).oninput=update
  panel('model-clip').onchange=updateClip
  panel('model-file').onchange=async e=>{
    const file=e.target.files[0]
    e.target.value=''
    if(!file||!file.name.toLowerCase().endsWith('.glb'))return
    const attempt=++generation
    ready=false
    panel('model-open').disabled=true
    panel('model-capture').disabled=true
    try {
      if(file.size>24*1024*1024)throw Error('Use a GLB up to 24 MiB')
      note.textContent='Opening model…'
      const bytes=await file.arrayBuffer()
      if(closed||attempt!==generation)return
      rasterizer??=createRasterizer()
      clips=await rasterizer.load(bytes)
      if(closed||attempt!==generation)return
      panel('model-clip').replaceChildren(new Option('Rest pose','-1'),...clips.map((clip,i)=>new Option(clip.name,i)))
      ready=true
      updateClip()
    } catch(e) { if(!closed)note.textContent=e.message }
    finally { if(!closed)panel('model-open').disabled=false }
  }
  canvas.onpointerdown=e=>{
    if(!ready||e.button!==0)return
    canvas.setPointerCapture(e.pointerId)
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,yaw,pitch}
  }
  canvas.onpointermove=e=>{
    if(e.pointerId!==drag?.id)return
    yaw=drag.yaw+(drag.x-e.clientX)*.013
    pitch=Math.max(-1.5,Math.min(1.5,drag.pitch+(e.clientY-drag.y)*.013))
    update()
  }
  canvas.onlostpointercapture=canvas.onpointerup=canvas.onpointercancel=()=>{drag=null}
  panel('model-capture').onclick=async()=>{
    try {
      if(!ready)return
      const current=options()
      const mode=panel('model-destination').value
      if(mode==='layer'&&(width!==current.width||height!==current.height)) {
        throw Error('Match the canvas dimensions or capture to a new canvas')
      }
      const frames=[]
      let duration=125
      if(mode==='clip'){
        const clip=clips[current.clip]
        if(!clip?.seconds)throw Error('Choose an animation clip for a frame sequence')
        const count=Math.max(2,Math.min(32,Math.ceil(clip.seconds*12)))
        duration=Math.max(1,Math.min(60000,Math.round(1000*clip.seconds/count)))
        for(let i=0;i<count;i++)frames.push(render({...current,time:clip.seconds*i/count},false))
      }else frames.push(render(current,false))
      await capture({width:current.width,height:current.height,frames,duration,mode})
      dialog.close()
    }catch(e){note.textContent=e.message;updateAfterFailure()}
  }
  function updateAfterFailure() {
    try { if(ready)render(options()) } catch {}
  }
  dialog.addEventListener('close',()=>{
    closed=true
    rasterizer?.dispose()
  },{once:true})
}
