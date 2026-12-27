import { parseTrace, validateTrace, type Trace } from '../sdk/index.js'

export interface Snapshot {
  id: string
  name: string
  saved: number
  count: number
}

// Only the explicitly opened device library touches IndexedDB. The index lets
// the picker list metadata without reading potentially large trace payloads.
function connect() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('synctape-recordings', 1)
    let blocked = false
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore('snapshots', { keyPath: 'id' })
      store.createIndex('recent', ['saved', 'id', 'name', 'count'])
    }
    req.onsuccess = () => {
      if (blocked) {
        req.result.close()
        return
      }
      req.result.onversionchange = () => req.result.close()
      resolve(req.result)
    }
    req.onerror = () => reject(req.error)
    req.onblocked = () => {
      blocked = true
      reject(new Error('Storage busy'))
    }
  })
}

async function transact<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore, set: (v: T) => void) => void
): Promise<T> {
  const db = await connect()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('snapshots', mode)
      let value: T
      tx.oncomplete = () => resolve(value)
      tx.onabort = () => reject(tx.error)
      try {
        action(tx.objectStore('snapshots'), (v) => {
          value = v
        })
      } catch (err) {
        tx.abort()
        reject(err)
      }
    })
  } finally {
    db.close()
  }
}

export function listSnapshots() {
  return transact<Snapshot[]>('readonly', (store, set) => {
    const entries: Snapshot[] = []
    const cursor = store.index('recent').openKeyCursor(null, 'prev')
    cursor.onsuccess = () => {
      const row = cursor.result
      if (!row) {
        set(entries)
        return
      }
      const [saved, id, name, count] = row.key as IDBValidKey[]
      if (
        typeof saved === 'number' &&
        typeof name === 'string' &&
        typeof id === 'string' &&
        typeof count === 'number'
      )
        entries.push({ saved, id, name, count })
      row.continue()
    }
  })
}
export async function saveSnapshot(trace: Trace) {
  validateTrace(trace)
  const meta = { id: crypto.randomUUID(), name: trace.name, count: trace.events.length, saved: Date.now() }
  const json = JSON.stringify(trace)
  await transact<void>('readwrite', (store) => {
    store.add({ ...meta, json })
  })
  return meta
}
export async function loadSnapshot(id: string) {
  const raw = await transact<unknown>('readonly', (store, set) => {
    const req = store.get(id)
    req.onsuccess = () => set(req.result?.json)
  })
  if (typeof raw !== 'string') throw Error('No saved copy')
  return parseTrace(raw)
}
export async function removeSnapshot(id: string) {
  await transact<void>('readwrite', (store) => {
    store.delete(id)
  })
}
