export async function connectUpdates(button, {canReload, prepare, resume, status}) {
  if (!('serviceWorker' in navigator) || window.desktop || location.protocol === 'file:') return
  const workers = navigator.serviceWorker
  const registration = await workers.register('./sw.js', {updateViaCache:'none'})
  let askedToReload = false
  let controller = workers.controller
  const updateButton = () => { button.hidden = !registration.waiting || !workers.controller }
  function check() {
    if (navigator.onLine && document.visibilityState === 'visible') registration.update().catch(() => {})
  }
  workers.addEventListener('controllerchange', () => {
    if (askedToReload && controller) location.reload()
    controller = workers.controller
    updateButton()
  })
  registration.addEventListener('updatefound', () => {
    registration.installing?.addEventListener('statechange', updateButton)
  })
  for (const target of [window, document]) {
    target.addEventListener(target === window ? 'online' : 'visibilitychange', check)
  }
  updateButton()
  check()
  setInterval(check, 5*60*1000)
  button.onclick = () => {
    const waiting = registration.waiting
    if (!waiting) return updateButton()
    if (!canReload()) {
      status('Finish the current edit and wait for autosave, then apply the update.', true)
      return
    }
    const channel = new MessageChannel()
    askedToReload = true
    prepare()
    status('Applying update…')
    const timeout = setTimeout(() => fail('Update timed out. Reopen Michi to try again.'), 7000)
    function fail(message) {
      clearTimeout(timeout)
      askedToReload = false
      channel.port1.close()
      resume()
      status(message, true)
    }
    channel.port1.onmessage = ({data}) => {
      if (data === 'other-window') fail('Close the other Michi tabs or windows, then try again.')
    }
    waiting.postMessage('apply-update', [channel.port2])
  }
}
