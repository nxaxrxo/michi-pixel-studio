const databaseName = 'michi-projects'
const metadataStore = 'metadata'
const artworkStore = 'artwork'
const validId = /^[a-zA-Z0-9-]+$/

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function transaction(db, stores, mode, action) {
  let tx
  if (mode === 'readwrite') {
    try {
      tx = db.transaction(stores, mode, { durability: 'strict' })
    } catch {
      tx = db.transaction(stores, mode)
    }
  } else {
    tx = db.transaction(stores, mode)
  }

  const complete = new Promise((resolve, reject) => {
    tx.oncomplete = resolve
    tx.onabort = () => reject(tx.error ?? new Error('Project transaction aborted'))
  })
  // Observe transaction failures even when a request rejects before completion.
  try {
    const [result] = await Promise.all([action(tx), complete])
    return result
  } catch (error) {
    try { tx.abort() } catch {}
    throw error
  }
}

function normalizeMeta(meta) {
  return meta?.kind === 'project' ? { ...meta, trashed: meta.trashed === true } : meta
}

async function currentProject(store, id, expectedRev) {
  if (typeof id !== 'string' || !validId.test(id)) throw new Error('Invalid project ID')
  const current = await requestResult(store.get(id))
  if (current?.kind !== 'project') throw new Error('Project not found')
  if (!Number.isSafeInteger(expectedRev) || expectedRev < 1 || current.rev !== expectedRev) {
    throw new Error('Project revision conflict')
  }
  return current
}

export async function openProjects() {
  if (location.protocol==='file:' || 'desktop' in window) {
    if (!window.desktop?.projects) throw new Error('Desktop project storage is unavailable')
    return window.desktop.projects
  }

  const open = indexedDB.open(databaseName, 1)
  open.onupgradeneeded = () => {
    open.result.createObjectStore(metadataStore, { keyPath: 'id' })
    open.result.createObjectStore(artworkStore)
  }
  const db = await requestResult(open)
  db.onversionchange = () => db.close()

  let persistence
  return {
    list() {
      return transaction(db, metadataStore, 'readonly', async tx =>
        (await requestResult(tx.objectStore(metadataStore).getAll())).map(normalizeMeta))
    },

    read(id) {
      return transaction(db, [metadataStore, artworkStore], 'readonly', async tx => {
        const [meta, bytes] = await Promise.all([
          requestResult(tx.objectStore(metadataStore).get(id)),
          requestResult(tx.objectStore(artworkStore).get(id))
        ])
        if (!meta || meta.kind === 'tombstone') return null
        if (meta.kind === 'folder') return { meta, bytes: new Uint8Array() }
        if (!(bytes instanceof Uint8Array)) throw new Error('Project artwork is missing')
        return { meta: normalizeMeta(meta), bytes }
      })
    },

    async trash(id, expectedRev, trashed) {
      if (typeof trashed !== 'boolean' || expectedRev === Number.MAX_SAFE_INTEGER) {
        throw new Error('Invalid trash update')
      }
      return transaction(db, metadataStore, 'readwrite', async tx => {
        const store = tx.objectStore(metadataStore)
        const current = await currentProject(store, id, expectedRev)
        const saved = { ...current, trashed, updated: Date.now(), rev: expectedRev + 1 }
        store.put(saved)
        return saved
      })
    },

    async purge(id, expectedRev) {
      return transaction(db, [metadataStore, artworkStore], 'readwrite', async tx => {
        const store = tx.objectStore(metadataStore)
        const current = await currentProject(store, id, expectedRev)
        if (!current.trashed) throw new Error('Project must be in trash')
        if (id === 'legacy') store.put({ id, kind: 'tombstone' })
        else store.delete(id)
        tx.objectStore(artworkStore).delete(id)
      })
    },

    async put(meta, bytes, expectedRev) {
      const { id, name, parent, kind } = meta
      if (typeof id !== 'string' || !validId.test(id) ||
          typeof parent !== 'string' || (parent !== '' && !validId.test(parent)) ||
          typeof name !== 'string' || !name.trim() ||
          (kind !== 'project' && kind !== 'folder') ||
          !Number.isSafeInteger(expectedRev) || expectedRev < 0 ||
          expectedRev === Number.MAX_SAFE_INTEGER) {
        throw new Error('Invalid project metadata')
      }
      if (bytes !== null && (kind !== 'project' || !(bytes instanceof Uint8Array) || !bytes.length)) {
        throw new Error('Invalid project artwork')
      }
      const artwork = bytes?.slice()
      persistence ??= Promise.resolve().then(() => navigator.storage?.persist?.()).catch(() => false)

      return transaction(db, [metadataStore, artworkStore], 'readwrite', async tx => {
        const store = tx.objectStore(metadataStore)
        const previous = await requestResult(store.get(id))
        if ((previous?.rev ?? 0) !== expectedRev) throw new Error('Project revision conflict')
        if (previous?.trashed) throw new Error('Project is in trash')
        if (previous && previous.kind !== kind) throw new Error('Project kind cannot change')
        if (!previous && kind === 'project' && bytes === null) throw new Error('Project artwork is required')

        const visited = new Set([id])
        let ancestorId = parent
        while (ancestorId) {
          if (visited.has(ancestorId)) throw new Error('Project folder cycle')
          visited.add(ancestorId)
          const ancestor = await requestResult(store.get(ancestorId))
          if (ancestor?.kind !== 'folder') throw new Error('Project parent folder is missing')
          ancestorId = ancestor.parent
        }

        const writeId = artwork ? meta.writeId ?? id : previous?.writeId ?? id
        const saved = { id, name, parent, kind, writeId, updated: Date.now(), rev: expectedRev + 1 }
        if (kind === 'project') saved.trashed = false
        store.put(saved)
        if (artwork) tx.objectStore(artworkStore).put(artwork, id)
        return saved
      })
    }
  }
}