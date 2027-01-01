// Saves the documents in IndexedDB, without losing the last keystroke.
// IndexedDB writes later on, and the browser drops the pending writes when the page closes.
// So on leaving we note the last changes in localStorage, which writes at once;
// they are replayed on opening. Yjs ignores those that were already saved.
import {Y, IndexeddbPersistence} from '../vendor/belay-vendor.js'

const PREFIX = 'belay:pending:'
const MAX_NOTED = 300_000 // bytes: larger means an import, already handed over to IndexedDB; noting it would fill localStorage
const WINDOW = 5000 // ms: much more than IndexedDB takes to write
/** Open documents, by name. */
export const opened = new Map()
const watchers = new Set()
/** f(name, erased) is called at each change of a document, and when it is erased. */
export const watch = f => watchers.add(f)
const recent = new Map() // name -> [{at, update}]

const fresh = list => list.filter(u => u.at > Date.now() - WINDOW)

function encode(bytes) {
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(s)
}

function flush() {
  for (const [name, list] of recent) {
    const updates = fresh(list).map(u => u.update).filter(u => u.length < MAX_NOTED)
    if (!updates.length) continue
    try {
      localStorage[PREFIX + name] = encode(Y.mergeUpdates(updates))
    } catch (e) {
      console.warn('last changes not written down', name, e) // too large for localStorage
    }
  }
}
addEventListener('pagehide', flush)
document.addEventListener('visibilitychange', () => document.hidden && flush())

export async function openStore(name) {
  const doc = new Y.Doc()
  const store = new IndexeddbPersistence(name, doc)
  await store.whenSynced
  recent.set(name, [])
  opened.set(name, doc)
  doc.on('update', (update, origin) => {
    if (opened.get(name) === doc) watchers.forEach(f => f(name, false))
    if (origin !== store && recent.has(name)) recent.set(name, [...fresh(recent.get(name)), {at: Date.now(), update}])
  })
  const pending = localStorage[PREFIX + name]
  if (pending) {
    Y.applyUpdate(doc, Uint8Array.from(atob(pending), c => c.charCodeAt(0)))
    localStorage.removeItem(PREFIX + name)
  }
  return {doc, store, erase() {
    recent.delete(name)
    opened.delete(name)
    watchers.forEach(f => f(name, true))
    localStorage.removeItem(PREFIX + name)
    return store.clearData()
  }}
}

/** Forgets the noted changes of the documents whose name starts like this. */
export function forgetPending(prefix) {
  for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX + prefix)) localStorage.removeItem(key)
}
