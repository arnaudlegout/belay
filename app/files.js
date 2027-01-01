// Système de fichiers vu par Python : répertoires de la formation, données et documents. Ce que Python écrit devient un fichier comme les autres.
import {documentFrom, fileName, isPlain, textOf, toIpynb, writeText} from './notebook.js'
import {unique} from './zip.js'
import {Y} from '../vendor/belay-vendor.js'

const ROOT = '/formation'
export const MAX_FILE = 100e6
const MAX_DOCUMENTS = 20 // fichiers texte écrits d'un coup par Python ; au-delà, un jeu de données par exemple, ils restent des données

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
export const notebookPath = (folder, title, doc) => pathIn(folder, fileName(title, doc))
export const sizeText = n => n < 1e3 ? `${n} o` : n < 1e6 ? `${Math.round(n / 1e3)} ko` : `${(n / 1e6).toFixed(1).replace('.', ',')} Mo`

/** Sépare le chemin vu par Python : {folder, name}, folder à null pour la racine. */
export function placeOf(path) {
  const parts = path.slice(ROOT.length + 1).split('/')
  return {name: parts.pop(), folder: parts.join('/') || null}
}

export class FileTree {
  /**
   * @param course()    [{path, hash, file, free}] données ; file : la fiche à mettre à jour quand Python y écrit, absente si le fichier vient du formateur ; free : Python peut l'effacer
   * @param notebooks() [{path, doc, file, free}] documents
   * @param create(path, {content} ou {hash, size}) range un fichier créé par Python
   * @param remove(fiches) efface ceux que Python a supprimés
   */
  constructor(scope, blobs, {course, notebooks, create, remove, onChange}) {
    Object.assign(this, {blobs, course, notebooks, create, remove, onChange})
    this.key = 'belay:files:' + scope
    this.local = JSON.parse(localStorage[this.key] ?? '[]') // données du formateur modifiées par le Python d'un apprenant : {path, hash, size, base}
    this.saving = Promise.resolve()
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

  /** Une donnée ou un répertoire du formateur change de chemin : la version modifiée ici le suit. */
  move(from, to) {
    const moving = this.local.filter(l => l.path === from || l.path.startsWith(from + '/'))
    const taken = new Set(this.local.filter(l => !moving.includes(l)).map(l => l.path.toLowerCase()))
    for (const l of moving) l.path = unique(taken, to + l.path.slice(from.length))
    if (moving.length) this.store()
  }

  paths = () => [...this.current().keys(), ...this.notebooks().map(n => n.path)]

  /** Ajoute « (2) » au nom d'un fichier s'il est déjà pris dans ce répertoire. */
  freeName(folder, name) {
    const base = pathIn(folder) + '/'
    return unique(new Set(this.paths().filter(p => p.startsWith(base)).map(p => p.slice(base.length).toLowerCase())), name)
  }

  /** Même chose pour le titre d'un document : celui d'un notebook s'écrit sans extension. */
  freeTitle(folder, title, doc) {
    const free = this.freeName(folder, fileName(title, doc))
    return isPlain(doc) ? free : free.replace(/\.ipynb$/i, '')
  }

  /** Fichiers qu'un noyau n'a pas encore, et chemins de ceux qui n'existent plus ; `synced` (chemin -> version) est mis à jour. */
  async changes(synced) {
    await this.saving // ce qu'un autre noyau vient d'écrire
    const out = [], notebooks = this.notebooks(), edited = new Set(notebooks.map(n => n.path)), wanted = new Set(this.paths())
    const removed = [...synced.keys()].filter(path => !wanted.has(path))
    for (const path of removed) synced.delete(path)
    for (const [path, hash] of this.current()) {
      if (synced.get(path) === hash || edited.has(path)) continue // à nom égal, le document ouvert dans Belay l'emporte
      const bytes = await this.blobs.get(hash)
      if (!bytes) continue // pas encore reçu
      synced.set(path, hash)
      out.push({path, bytes})
    }
    for (const {path, doc} of notebooks) {
      const plain = isPlain(doc)
      const version = plain ? textOf(doc).toString() : Y.encodeStateVector(doc).join()
      if (synced.get(path) === version) continue
      synced.set(path, version)
      out.push({path, notebook: !plain, bytes: new TextEncoder().encode(plain ? version : JSON.stringify(toIpynb(doc, {keepOutputs: false}), null, 1))})
    }
    return {files: out, removed}
  }

  /** Fichiers .py importables depuis ce répertoire, pour la complétion : {'a.py': texte}. */
  async modules(folder, except) {
    const found = {}, inside = path => path.startsWith(folder + '/') && path !== except && /\.py$/i.test(path)
    for (const [path, hash] of this.current()) if (inside(path)) found[path.slice(folder.length + 1)] = new TextDecoder().decode(await this.blobs.get(hash) ?? new ArrayBuffer())
    for (const {path, doc} of this.notebooks()) if (isPlain(doc) && inside(path)) found[path.slice(folder.length + 1)] = textOf(doc).toString()
    return found
  }

  /** Enregistre ce que Python vient d'écrire, pour les autres notebooks et la prochaine visite. */
  save(written, synced) {
    return (this.saving = this.saving.then(() => this.keep(written, synced)).catch(e => console.warn('fichiers', e)))
  }

  async keep({files, removed}, synced) {
    let documents, course
    const index = () => ([documents, course] = [this.notebooks(), this.course()].map(list => new Map(list.map(x => [x.path, x]))))
    index()
    const contents = files.map(({path, bytes}) => documentFrom(path, bytes))
    const many = files.filter(({path}, k) => contents[k] && !documents.has(path) && !course.has(path)).length > MAX_DOCUMENTS
    for (const [k, {path, bytes}] of files.entries()) {
      const content = contents[k], open = documents.get(path)
      if (open && !isPlain(open.doc)) continue // un notebook se modifie dans Belay
      if (open && (content || !open.free)) {
        // L'éditeur montre ce que Python y a écrit.
        const text = content?.text ?? new TextDecoder().decode(bytes).replace(/\r\n?/g, '\n')
        synced.set(path, text)
        writeText(open.doc, text)
        continue
      }
      if (open) await this.remove([open.file]), index() // ce n'est plus un texte que l'on sait ouvrir
      let data = course.get(path)
      const editable = content && !many
      if (editable && data?.free && data.file.made) await this.remove([data.file]), index(), (data = null) // c'en est un maintenant
      if (editable && !data) {
        await this.create(path, {content})
        index()
        if (!content.cells) synced.set(path, content.text)
        continue
      }
      const hash = await hashOf(bytes), size = bytes.byteLength
      // La fiche d'abord : un contenu que rien ne cite peut être effacé à tout moment.
      if (!data) await this.create(path, {hash, size})
      else if (data.file) Object.assign(data.file, {hash, size})
      else {
        this.local = this.local.filter(l => l.path !== path)
        if (data.hash !== hash) this.local.push({path, hash, size, base: data.hash})
      }
      await this.blobs.put(bytes)
      synced.set(path, hash)
    }
    const gone = []
    for (const path of removed) {
      const x = documents.get(path) ?? course.get(path)
      if (x?.free) gone.push(x.file)
      else if (x?.doc) synced.delete(path) // il existe toujours dans Belay : Python le retrouvera
    }
    if (gone.length) await this.remove(gone)
    this.local = this.local.filter(l => !removed.includes(l.path))
    this.store()
    this.onChange()
  }

  /** Fait des fichiers ordinaires de ce qui n'a plus d'original : retiré par le formateur, ou créé par une version de Belay qui les rangeait à part. */
  adopt() {
    return (this.saving = this.saving.then(async () => {
      this.current() // oublie les versions périmées
      const given = new Map(this.course().map(f => [f.path, f]))
      const list = this.local.filter(l => !given.has(l.path) || given.get(l.path).file), files = []
      if (!list.length) return
      for (const {path, hash} of list) {
        const bytes = await this.blobs.get(hash), {folder, name} = placeOf(path)
        const taken = this.notebooks().some(n => n.path === path)
        if (bytes) files.push({path: taken ? pathIn(folder, this.freeName(folder, name)) : path, bytes})
      }
      await this.keep({files, removed: []}, new Map())
      this.local = this.local.filter(l => !list.includes(l))
      this.store()
    }).catch(e => console.warn('fichiers', e)))
  }
}
