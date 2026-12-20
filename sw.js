const prefix = 'pixel-studio-probe-' + self.registration.scope + '-'
const version = prefix + 'd971f17c8bdcf432fac2'
const files = [
  './','index.html','studio.css','app.js','gallery.js','project-store.js','tutorial.js','model-workspace.js',
  'three-raster.js','model.js','editing.js','library.js','palette-io.js','effects.js','storage.js','grid.js','illustration.js','fflate.js','updates.js',
  'app.webmanifest','michi-32.png','michi-180.png','michi-192.png','michi-512.png'
]

self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(version)
  await cache.addAll(files.map(file => new Request(new URL(file, self.registration.scope), {cache:'reload'})))
})()))

self.addEventListener('activate', event => event.waitUntil((async () => {
  const keys = await caches.keys()
  await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== version).map(key => caches.delete(key)))
  await self.clients.claim()
})()))

self.addEventListener('message', event => {
  if (event.data !== 'apply-update' || !event.ports[0]) return
  const port = event.ports[0]
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type:'window', includeUncontrolled:true})
    const otherStudioIsOpen = windows.some(client =>
      client.id !== event.source?.id && client.url.startsWith(self.registration.scope))
    if (otherStudioIsOpen) {
      port.postMessage('other-window')
      return
    }
    port.postMessage('applying')
    await self.skipWaiting()
  })())
})

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !event.request.url.startsWith(self.registration.scope)) return
  event.respondWith((async () => {
    const cache = await caches.open(version)
    if (event.request.mode === 'navigate') return (await cache.match('./')) ?? fetch(event.request)
    return (await cache.match(event.request)) ?? fetch(event.request)
  })())
})
