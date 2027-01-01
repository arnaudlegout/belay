// Système de fichiers vu par Python : répertoires et fichiers de la formation. Ce que Python écrit devient un fichier comme les autres.
import {LARGE, bytesOf, documentFrom, fileName, isFile, isPlain, isScript, isText, fileOf, setContent, textOf, toIpynb, versionOf} from './notebook.js'
import {unique} from './zip.js'
import {Y} from '../vendor/belay-vendor.js'

export const ROOT = '/formation'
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
    this.here = new Set() // empreintes présentes sur cette machine
    this.waiting = new Map() // empreinte -> ceux qui l'attendent
    this.fresh = new Set() // à peine rangées : rien ne les cite peut-être encore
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
  /** Supprime les contenus qui ne servent plus. */
  async keepOnly(hashes) {
    for (const hash of await this.keys()) if (!hashes.has(hash) && !this.fresh.has(hash)) {
      this.here.delete(hash)
      await request('readwrite', s => s.delete(this.scope + hash))
    }
  }

  /** Contenu d'un fichier du disque ou écrit par Python, tel que le décrit app/notebook.js ; range à part ce qui n'est ni notebook ni texte. */
  async contentOf(name, bytes) {
    const content = documentFrom(name, bytes)
    if (content) return content
    // Un texte trop gros pour être chargé d'office : l'éditeur saura quand même l'ouvrir.
    const {file} = await this.keep(bytes), text = file.size > LARGE && typeof documentFrom(name, bytes, Infinity)?.text === 'string'
    return {file: {...file, ...(text && {text})}}
  }
  keep = async bytes => ({file: {hash: await this.put(bytes), size: bytes.byteLength}})
  /** Octets d'un document, sauf notebook ; undefined s'ils ne sont pas encore arrivés. */
  bytesOf = async doc => (isFile(doc) ? fileOf(doc) && this.get(fileOf(doc).hash) : bytesOf(doc))
  /** Les mêmes, dès qu'ils arrivent. */
  whenHere = async doc => {
    const hash = this.awaits(doc) && fileOf(doc).hash
    if (hash) await new Promise(resolve => this.waiting.set(hash, [...(this.waiting.get(hash) ?? []), resolve]))
    return this.bytesOf(doc)
  }
  /** Vrai si le document est là, mais pas encore son contenu. */
  awaits = doc => isFile(doc) && Boolean(fileOf(doc)) && !this.here.has(fileOf(doc).hash)
}

const segments = path => path.split('/').map(s => s.trim()).filter(s => s && s !== '.' && s !== '..')
export const pathIn = (folder, name = '') => [ROOT, ...segments(folder ?? ''), ...segments(name)].join('/')
export const notebookPath = (folder, title, doc) => pathIn(folder, fileName(title, doc))
export const sizeText = n => n < 1e3 ? `${n} o` : n < 1e6 ? `${Math.round(n / 1e3)} ko` : `${(n / 1e6).toFixed(1).replace('.', ',')} Mo`

/** Ordre alphabétique des fichiers, l'extension ne comptant qu'à nom égal : « a.py » avant « a (2).py ». */
const compare = new Intl.Collator('fr', {numeric: true}).compare, stem = name => name.replace(/(?<=.)\.[a-z]\w*$/i, '')
export const byTitle = (a, b) => compare(stem(a), stem(b)) || compare(a, b)

/** Des chemins de répertoires et tous ceux qui les contiennent, chaque parent avant ses enfants. */
export const withParents = paths => [...new Set(paths.flatMap(path => path.split('/').map((_, k, all) => all.slice(0, k + 1).join('/'))))].filter(Boolean)
  .sort(new Intl.Collator('fr', {numeric: true}).compare)

/** Sépare le chemin vu par Python : {folder, name}, folder à null pour la racine. */
export function placeOf(path) {
  const parts = path.slice(ROOT.length + 1).split('/')
  return {name: parts.pop(), folder: parts.join('/') || null}
}

export class FileTree {
  /**
   * @param folders() noms des répertoires ; makeFolder(nom), moveFolder(ancien, nouveau), dropFolder(nom) ; move(fiche, répertoire, titre) : pour le terminal. Les trois derniers rendent un message en cas de refus.
   * @param documents() [{path, doc, file, free}] ; file : sa fiche ; free : Python peut l'effacer
   * @param create(path, content) range un fichier créé par Python
   * @param remove(fiches) efface ceux que Python a supprimés
   */
  constructor(blobs, actions) {
    Object.assign(this, {blobs}, actions)
    this.saving = Promise.resolve()
  }

  paths = () => this.documents().map(n => n.path)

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

  /** Octets d'un fichier tel que Python le voit : un notebook, sans ses sorties. undefined s'ils ne sont pas encore arrivés. */
  contentBytes = async doc => (isPlain(doc) ? this.blobs.bytesOf(doc) : new TextEncoder().encode(JSON.stringify(toIpynb(doc, {keepOutputs: false}), null, 1)).buffer)

  /** Fichiers qu'un noyau n'a pas encore, et chemins de ceux qui n'existent plus ; `synced` (chemin -> version) est mis à jour. */
  async changes(synced) {
    await this.saving // ce qu'un autre noyau vient d'écrire
    const out = [], documents = this.documents(), wanted = new Set(documents.map(n => n.path))
    const removed = [...synced.keys()].filter(path => !wanted.has(path))
    for (const path of removed) synced.delete(path)
    for (const {path, doc} of documents) {
      const plain = isPlain(doc)
      const version = plain ? versionOf(doc) : Y.encodeStateVector(doc).join()
      if (synced.get(path) === version) continue
      const bytes = await this.contentBytes(doc)
      if (!bytes) continue // pas encore reçu
      synced.set(path, version)
      out.push({path, notebook: !plain, bytes})
    }
    return {files: out, removed}
  }

  /** Fichiers .py importables depuis ce répertoire, pour la complétion : {'a.py': texte}. */
  async modules(folder, except) {
    const inside = path => path.startsWith(folder + '/') && path !== except && /\.py$/i.test(path)
    return Object.fromEntries(this.documents().filter(({path, doc}) => inside(path) && (isScript(doc) || isText(doc))).map(({path, doc}) => [path.slice(folder.length + 1), textOf(doc).toString()]))
  }

  /** Enregistre ce que Python vient d'écrire, pour les autres notebooks et la prochaine visite. */
  save(written, synced) {
    return (this.saving = this.saving.then(() => this.keep(written, synced)).catch(e => console.warn('fichiers', e)))
  }

  async keep({files, removed}, synced) {
    const index = () => new Map(this.documents().map(x => [x.path, x]))
    const before = index(), created = []
    for (const {path, bytes} of files) {
      const open = before.get(path)
      if (open && !isPlain(open.doc)) continue // un notebook se modifie dans Belay
      const content = await this.blobs.contentOf(path, bytes)
      if (!open) {
        await this.create(path, content)
        created.push(path)
        continue
      }
      // L'éditeur montre ce que Python y a écrit.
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
      else if (x) synced.delete(path) // il existe toujours dans Belay : Python le retrouvera
    }
    if (gone.length) await this.remove(gone)
    this.onChange()
  }
}

/**
 * Formations plus anciennes : les fichiers autres que les notebooks étaient rangés dans une liste à part (`files`), et ce que Python y avait changé dans une autre.
 * Rend ce qui devient des documents : [{file, path, content, original}] ; file : l'ancienne fiche, absente pour un fichier créé par Python ; original : avant les changements de Python.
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
