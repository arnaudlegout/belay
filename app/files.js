// File system as Python sees it: folders and files of the course. What Python writes becomes a file like any other.
import {LARGE, bytesOf, documentFrom, fileName, isFile, isPlain, isScript, isText, fileOf, setContent, textOf, toIpynb, versionOf} from './notebook.js'
import {unique} from './zip.js'
import {t} from './lang.js'
import {Y} from '../vendor/belay-vendor.js'

export const ROOT = '/formation'
export const MAX_FILE = 100e6

// --- contents, stored by hash in IndexedDB ---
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

/** Contents of a session. `scope` separates the trainer and the learner when they share a browser. */
export class Blobs {
  constructor(scope) {
    this.scope = scope + '/'
    this.here = new Set() // hashes present on this machine
    this.waiting = new Map() // hash -> those waiting for it
    this.fresh = new Set() // just stored: maybe nothing refers to them yet
    this.ready = this.keys().then(keys => keys.forEach(hash => this.here.add(hash)))
  }
  keys = async () => (await request('readonly', s => s.getAllKeys(IDBKeyRange.bound(this.scope, this.scope + '\uffff')))).map(key => key.slice(this.scope.length))
  get = hash => request('readonly', s => s.get(this.scope + hash))
  async put(bytes) {
    const hash = await hashOf(bytes)
    this.fresh.add(hash)
    setTimeout(() => this.fresh.delete(hash), 60_000)
    await request('readwrite', s => s.put(bytes, this.scope + hash))
    this.here.add(hash)
    this.waiting.get(hash)?.forEach(resolve => resolve())
    this.waiting.delete(hash)
    return hash
  }
  static removeAll = scope => new Blobs(scope).keepOnly(new Set())
  /** Deletes the contents that are no longer used. */
  async keepOnly(hashes) {
    for (const hash of await this.keys()) if (!hashes.has(hash) && !this.fresh.has(hash)) {
      this.here.delete(hash)
      await request('readwrite', s => s.delete(this.scope + hash))
    }
  }

  /** Content of a file from disk or written by Python, as app/notebook.js describes it; stores apart what is neither notebook nor text. */
  async contentOf(name, bytes) {
    const content = documentFrom(name, bytes)
    if (content) return content
    // A text too big to be loaded unasked: the editor will still be able to open it.
    const {file} = await this.keep(bytes), text = file.size > LARGE && typeof documentFrom(name, bytes, Infinity)?.text === 'string'
    return {file: {...file, ...(text && {text})}}
  }
  keep = async bytes => ({file: {hash: await this.put(bytes), size: bytes.byteLength}})
  /** Bytes of a document, except a notebook; undefined if they have not arrived yet. */
  bytesOf = async doc => (isFile(doc) ? fileOf(doc) && this.get(fileOf(doc).hash) : bytesOf(doc))
  /** The same, as soon as they arrive. */
  whenHere = async doc => {
    const hash = this.awaits(doc) && fileOf(doc).hash
    if (hash) await new Promise(resolve => this.waiting.set(hash, [...(this.waiting.get(hash) ?? []), resolve]))
    return this.bytesOf(doc)
  }
  /** True if the document is here, but not its content yet. */
  awaits = doc => isFile(doc) && Boolean(fileOf(doc)) && !this.here.has(fileOf(doc).hash)
}

const segments = path => path.split('/').map(s => s.trim()).filter(s => s && s !== '.' && s !== '..')
export const pathIn = (folder, name = '') => [ROOT, ...segments(folder ?? ''), ...segments(name)].join('/')
export const notebookPath = (folder, title, doc) => pathIn(folder, fileName(title, doc))
export const sizeText = n => n < 1e3 ? t(`${n} o`, `${n} B`) : n < 1e6 ? t(`${Math.round(n / 1e3)} ko`, `${Math.round(n / 1e3)} kB`)
  : t(`${(n / 1e6).toFixed(1).replace('.', ',')} Mo`, `${(n / 1e6).toFixed(1)} MB`)

/** Alphabetical order of files, the extension only counting for equal names: "a.py" before "a (2).py". */
const compare = new Intl.Collator('fr', {numeric: true}).compare, stem = name => name.replace(/(?<=.)\.[a-z]\w*$/i, '')
export const byTitle = (a, b) => compare(stem(a), stem(b)) || compare(a, b)

/** Folder paths and all those that contain them, each parent before its children. */
export const withParents = paths => [...new Set(paths.flatMap(path => path.split('/').map((_, k, all) => all.slice(0, k + 1).join('/'))))].filter(Boolean)
  .sort(new Intl.Collator('fr', {numeric: true}).compare)

/** Splits the path as seen by Python: {folder, name}, folder being null for the root. */
export function placeOf(path) {
  const parts = path.slice(ROOT.length + 1).split('/')
  return {name: parts.pop(), folder: parts.join('/') || null}
}

export class FileTree {
  /**
   * @param folders() names of the folders; makeFolder(name), moveFolder(old, new), dropFolder(name); move(record, folder, title): for the terminal. The last three return a message if they refuse.
   * @param documents() [{path, doc, file, free}]; file: its record; free: Python may erase it
   * @param create(path, content) stores a file created by Python
   * @param remove(records) erases those Python has deleted
   */
  constructor(blobs, actions) {
    Object.assign(this, {blobs}, actions)
    this.saving = Promise.resolve()
  }

  paths = () => this.documents().map(n => n.path)

  /** Adds "(2)" to the name of a file if it is already taken in this folder. */
  freeName(folder, name) {
    const base = pathIn(folder) + '/'
    return unique(new Set(this.paths().filter(p => p.startsWith(base)).map(p => p.slice(base.length).toLowerCase())), name)
  }

  /** Same thing for the title of a document: a notebook's is written without extension. */
  freeTitle(folder, title, doc) {
    const free = this.freeName(folder, fileName(title, doc))
    return isPlain(doc) ? free : free.replace(/\.ipynb$/i, '')
  }

  /** Bytes of a file as Python sees it: a notebook, without its outputs. undefined if they have not arrived yet. */
  contentBytes = async doc => (isPlain(doc) ? this.blobs.bytesOf(doc) : new TextEncoder().encode(JSON.stringify(toIpynb(doc, {keepOutputs: false}), null, 1)).buffer)

  /** Files a kernel does not have yet, and paths of those that no longer exist; `synced` (path -> version) is updated. */
  async changes(synced) {
    await this.saving // what another kernel has just written
    const out = [], documents = this.documents(), wanted = new Set(documents.map(n => n.path))
    const removed = [...synced.keys()].filter(path => !wanted.has(path))
    for (const path of removed) synced.delete(path)
    for (const {path, doc} of documents) {
      const plain = isPlain(doc)
      const version = plain ? versionOf(doc) : Y.encodeStateVector(doc).join()
      if (synced.get(path) === version) continue
      const bytes = await this.contentBytes(doc)
      if (!bytes) continue // not received yet
      synced.set(path, version)
      out.push({path, notebook: !plain, bytes})
    }
    return {files: out, removed}
  }

  /** .py files that can be imported from this folder, for completion: {'a.py': text}. */
  async modules(folder, except) {
    const inside = path => path.startsWith(folder + '/') && path !== except && /\.py$/i.test(path)
    return Object.fromEntries(this.documents().filter(({path, doc}) => inside(path) && (isScript(doc) || isText(doc))).map(({path, doc}) => [path.slice(folder.length + 1), textOf(doc).toString()]))
  }

  /** Saves what Python has just written, for the other notebooks and the next visit. */
  save(written, synced) {
    return (this.saving = this.saving.then(() => this.keep(written, synced)).catch(e => console.warn('fichiers', e)))
  }

  async keep({files, removed}, synced) {
    const index = () => new Map(this.documents().map(x => [x.path, x]))
    const before = index(), created = []
    for (const {path, bytes} of files) {
      const open = before.get(path)
      if (open && !isPlain(open.doc)) continue // a notebook is edited in Belay
      const content = await this.blobs.contentOf(path, bytes)
      if (!open) {
        await this.create(path, content)
        created.push(path)
        continue
      }
      // The editor shows what Python wrote in it.
      setContent(open.doc, content.cells ? await this.blobs.keep(bytes) : content)
      synced.set(path, versionOf(open.doc))
    }
    const after = created.length ? index() : before
    for (const path of created) {
      const doc = after.get(path)?.doc
      if (doc && isPlain(doc)) synced.set(path, versionOf(doc))
    }
    const gone = []
    for (const path of removed) {
      const x = after.get(path)
      if (x?.free) gone.push(x.file)
      else if (x) synced.delete(path) // it still exists in Belay: Python will find it again
    }
    if (gone.length) await this.remove(gone)
    this.onChange()
  }
}

/**
 * Older courses: files other than notebooks were kept in a separate list (`files`), and what Python had changed in them in yet another.
 * Returns what becomes documents: [{file, path, content, original}]; file: the old record, absent for a file created by Python; original: before Python's changes.
 */
export async function oldFiles(scope, files, blobs) {
  const key = 'belay:files:' + scope, local = JSON.parse(localStorage[key] ?? '[]'), known = new Set(files.map(f => f.path))
  const read = async (path, {hash, size}) => {
    const bytes = await blobs.get(hash)
    return bytes ? blobs.contentOf(path, bytes) : {file: {hash, size}}
  }
  const found = []
  for (const {path, file} of files) {
    const original = await read(path, file), changed = local.find(l => l.path === path && l.base === file.hash)
    found.push({file, path, original, content: changed ? await read(path, changed) : original})
  }
  for (const l of local) if (!known.has(l.path) && blobs.here.has(l.hash)) found.push({path: l.path, content: await read(l.path, l)})
  return {found, forget: () => localStorage.removeItem(key)}
}
