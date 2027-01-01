// Enregistrement des documents dans IndexedDB, sans perdre la dernière frappe.
// IndexedDB écrit en différé, et le navigateur abandonne les écritures en attente quand la page se ferme.
// On note donc au départ les dernières modifications dans localStorage, qui écrit aussitôt ;
// elles sont rejouées à l'ouverture. Yjs ignore celles qui étaient déjà enregistrées.
import {Y, IndexeddbPersistence} from '../vendor/belay-vendor.js'

const PREFIX = 'belay:pending:'
const MAX_NOTED = 300_000 // octets : plus gros, c'est un import, déjà confié à IndexedDB ; le noter remplirait localStorage
const WINDOW = 5000 // ms : bien plus que le temps d'écriture d'IndexedDB
/** Documents ouverts, par nom. */
export const opened = new Map()
const watchers = new Set()
/** f(nom, effacé) est appelée à chaque modification d'un document, et quand il est effacé. */
export const watch = f => watchers.add(f)
const recent = new Map() // nom -> [{at, update}]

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
      console.warn('dernières modifications non notées', name, e) // trop volumineux pour localStorage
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

/** Oublie les modifications notées des documents dont le nom commence ainsi. */
export function forgetPending(prefix) {
  for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX + prefix)) localStorage.removeItem(key)
}
