// Système de fichiers vu par Python : répertoires de la formation, données, notebooks et fichiers créés.
import {isText, textOf, toIpynb} from './notebook.js'
import {Y} from '../vendor/belay-vendor.js'

const ROOT = '/formation'
export const MAX_FILE = 100e6

// --- contenus, rangés par empreinte dans IndexedDB ---
let database
const db = () => (database ??= new Promise((resolve, reject) => {
  const r = indexedDB.open('belay-files', 1)
  r.onupgradeneeded = () => r.result.createObjectStore('blobs')
  r.onsuccess = () => resolve(r.result)
  r.onerror = () => reject(r.error)
}))
const request = async (mode, action) => {
  const store = (await db()).transaction('blobs', mode).objectStore('blobs')
  return new Promise((resolve, reject) => {
    const r = action(store)
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}
export async function hashOf(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('')
}

/** Contenus d'une session. `scope` sépare le formateur et l'apprenant qui partagent un navigateur. */
export class Blobs {
  constructor(scope) {
    this.scope = scope + '/'
  }
  get = hash => request('readonly', s => s.get(this.scope + hash))
  has = async hash => (await request('readonly', s => s.count(this.scope + hash))) > 0
  async put(bytes) {
    const hash = await hashOf(bytes)
    await request('readwrite', s => s.put(bytes, this.scope + hash))
    return hash
  }
  static removeAll = scope => new Blobs(scope).keepOnly(new Set())
  /** Supprime les contenus qui ne servent plus. */
  async keepOnly(hashes) {
    const keys = await request('readonly', s => s.getAllKeys(IDBKeyRange.bound(this.scope, this.scope + '\uffff')))
    for (const key of keys) if (!hashes.has(key.slice(this.scope.length))) await request('readwrite', s => s.delete(key))
  }
}

const segments = path => path.split('/').map(s => s.trim()).filter(s => s && s !== '.' && s !== '..')
export const pathIn = (folder, name = '') => [ROOT, ...segments(folder ?? ''), ...segments(name)].join('/')
export const notebookPath = (folder, title) => pathIn(folder, title.replaceAll('/', '-') + (/\.txt$/i.test(title) ? '' : '.ipynb'))
export const sizeText = n => n < 1e3 ? `${n} o` : n < 1e6 ? `${Math.round(n / 1e3)} ko` : `${(n / 1e6).toFixed(1).replace('.', ',')} Mo`

export class FileTree {
  /**
   * @param course()    [{path, hash}] fichiers de la formation
   * @param notebooks() [{path, doc}]
   */
  constructor(scope, blobs, {course, notebooks, onChange}) {
    Object.assign(this, {blobs, course, notebooks, onChange})
    this.key = 'belay:files:' + scope
    this.local = JSON.parse(localStorage[this.key] ?? '[]') // fichiers créés ou modifiés par Python : {path, hash, size, base}
  }

  /** Une donnée remise à jour par le formateur l'emporte sur la version modifiée localement. */
  current() {
    const files = new Map(this.course().map(f => [f.path, f.hash]))
    const kept = this.local.filter(l => (files.get(l.path) ?? null) === l.base || !files.has(l.path))
    if (kept.length !== this.local.length) (this.local = kept), this.store()
    for (const l of kept) files.set(l.path, l.hash)
    return files
  }

  store() {
    localStorage[this.key] = JSON.stringify(this.local)
  }

  hashes = () => this.local.map(l => l.hash)

  /** Ce qu'un noyau n'a pas encore ; `synced` (chemin -> version) est mis à jour. */
  async changes(synced) {
    const out = []
    for (const [path, hash] of this.current()) {
      if (synced.get(path) === hash) continue
      const bytes = await this.blobs.get(hash)
      if (!bytes) continue // pas encore reçu
      synced.set(path, hash)
      out.push({path, bytes})
    }
    for (const {path, doc} of this.notebooks()) {
      const version = Y.encodeStateVector(doc).join()
      if (synced.get(path) === version) continue
      synced.set(path, version)
      out.push({path, notebook: true, bytes: new TextEncoder().encode(isText(doc) ? textOf(doc).toString() : JSON.stringify(toIpynb(doc, {keepOutputs: false}), null, 1))})
    }
    return out
  }

  /** Enregistre ce que Python vient d'écrire, pour les autres notebooks et la prochaine visite. */
  async save({files, removed}, synced) {
    const course = new Map(this.course().map(f => [f.path, f.hash]))
    for (const {path, bytes} of files) {
      const hash = await this.blobs.put(bytes)
      synced.set(path, hash)
      this.local = this.local.filter(l => l.path !== path)
      if (course.get(path) !== hash) this.local.push({path, hash, size: bytes.byteLength, base: course.get(path) ?? null})
    }
    this.local = this.local.filter(l => !removed.includes(l.path))
    this.store()
    this.onChange()
  }
}
