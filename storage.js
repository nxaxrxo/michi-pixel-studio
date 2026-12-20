import {zlibSync,unzlibSync} from './fflate.js'
export function connect(prefix=''){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('pixel-studio-probe',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('work')
    req.onerror=()=>reject(req.error)
    req.onsuccess=()=>{
      const db=req.result
      let number, writeId
      resolve({
        close:()=>db.close(),head:()=>[number,writeId],
        read(){
          return new Promise((ok,fail)=>{
            const get=db.transaction('work').objectStore('work').get(prefix+'current')
            get.onerror=()=>fail(get.error)
            get.onsuccess=()=>{[number,writeId]=revision(get.result);ok(get.result)}
          })
        },
        save(data, nextId){
          return new Promise((ok,fail)=>{
            let tx
            try { tx=db.transaction('work','readwrite',{durability:'strict'}) }
            catch { tx=db.transaction('work','readwrite') }
            const store=tx.objectStore('work')
            const get=store.get(prefix+'current')
            tx.onabort=()=>fail(tx.error??Error('Another tab changed the project'))
            tx.oncomplete=()=>{number++;writeId=nextId;ok()}
            get.onsuccess=()=>{
              const [storedNumber,storedId]=revision(get.result)
              if(storedNumber!==number || storedId!==writeId)return tx.abort()
              if(get.result)store.put(get.result,prefix+'backup'+number%3)
              store.put({data,revision:number+1,writeId:nextId,time:Date.now()},prefix+'current')
            }
          })
        },
        purge(){
          return new Promise((ok,fail)=>{
            const tx=db.transaction('work','readwrite')
            const store=tx.objectStore('work')
            tx.onabort=()=>fail(tx.error??Error('Could not delete project recovery'))
            tx.oncomplete=()=>ok()
            store.delete(prefix+'current')
            for(let i=0;i<3;i++)store.delete(prefix+'backup'+i)
          })
        },
        backups(){
          return Promise.all([0,1,2].map(i=>new Promise((ok,fail)=>{
            const req=db.transaction('work').objectStore('work').get(prefix+'backup'+i)
            req.onerror=()=>fail(req.error)
            req.onsuccess=()=>ok(req.result)
          }))).then(rows=>rows.filter(Boolean).sort((a,b)=>b.revision-a.revision))
        }
      })
    }
  })
}

// A small synchronous checkpoint can survive a reload while IndexedDB is
// still committing. The recorded parent revisions stop it replacing newer work.
const draftPrefix='michi-interrupted-save'
const draftLimit=4*1024*1024
function revision(row) {
  return [row?.revision??0,row?.writeId??null]
}
export function stashInterrupted(bytes, parents, writeId, storage, projectId='') {
  const draftKey=draftPrefix+(projectId?':'+projectId:'')
  if(bytes.byteLength>draftLimit)return false
  try {
    storage??=localStorage
    let binary=''
    const zipped=zlibSync(bytes,{level:1})
    if(zipped.length>1500000)return false
    for(let i=0;i<zipped.length;i+=8192) binary+=String.fromCharCode(...zipped.subarray(i,i+8192))
    storage.setItem(draftKey, JSON.stringify({parents,writeId,bytes:btoa(binary),size:bytes.length}))
    return true
  } catch { return false }
}
export function interrupted(row, storage, projectId='') {
  const draftKey=draftPrefix+(projectId?':'+projectId:'')
  try {
    storage??=localStorage
    const draft=JSON.parse(storage.getItem(draftKey))
    if(!draft || draft.writeId===row?.writeId || !Number.isInteger(draft.size) ||
        draft.size<1 || draft.size>draftLimit || draft.bytes.length>2000000) return null
    if(!draft.parents.some(parent=>JSON.stringify(parent)===JSON.stringify(revision(row)))) return null
    const input=Uint8Array.from(atob(draft.bytes),char=>char.charCodeAt(0))
    const data=unzlibSync(input,{out:new Uint8Array(draft.size)})
    return {data,writeId:draft.writeId}
  } catch { return null }
}
export function clearInterrupted(writeId, storage, projectId='') {
  const draftKey=draftPrefix+(projectId?':'+projectId:'')
  try {
    storage??=localStorage
    if(JSON.parse(storage.getItem(draftKey))?.writeId===writeId)storage.removeItem(draftKey)
  } catch {}
}

export async function purgeRecovery(projectId){
  if(!projectId)throw new Error('Deleting recovery requires a project ID')
  const legacy=projectId==='legacy'
  const db=await connect(legacy?'':projectId+':')
  try {
    await db.purge()
  } finally {
    db.close()
  }
  localStorage.removeItem(draftPrefix+':'+projectId)
  if(legacy)localStorage.removeItem(draftPrefix)
}
