export function connect(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('pixel-studio-probe',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('work')
    req.onerror=()=>reject(req.error)
    req.onsuccess=()=>{
      const db=req.result
      let revision
      resolve({
        read(){
          return new Promise((ok,fail)=>{
            const get=db.transaction('work').objectStore('work').get('current')
            get.onerror=()=>fail(get.error)
            get.onsuccess=()=>{revision=get.result?.revision??0;ok(get.result)}
          })
        },
        save(data){
          return new Promise((ok,fail)=>{
            const tx=db.transaction('work','readwrite'),store=tx.objectStore('work')
            const get=store.get('current')
            tx.onabort=()=>fail(tx.error??Error('Another tab changed the project'))
            tx.oncomplete=()=>{revision++;ok()}
            get.onsuccess=()=>{
              if((get.result?.revision??0)!==revision)return tx.abort()
              if(get.result)store.put(get.result,'backup'+revision%3)
              store.put({data,revision:revision+1,time:Date.now()},'current')
            }
          })
        },
        backups(){
          return Promise.all([0,1,2].map(i=>new Promise((ok,fail)=>{
            const req=db.transaction('work').objectStore('work').get('backup'+i)
            req.onerror=()=>fail(req.error)
            req.onsuccess=()=>ok(req.result)
          }))).then(rows=>rows.filter(Boolean).sort((a,b)=>b.revision-a.revision))
        }
      })
    }
  })
}
