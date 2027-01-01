// Sauvegarde automatique des formations dans un répertoire du disque (Chrome et Edge).
// Un sous-répertoire par formation : docs/ (un fichier par notebook), data/ (données), formation.json (le reste).
// Seul ce qui a changé est réécrit. Le navigateur remplace chaque fichier d'un coup : une coupure n'en laisse pas à moitié écrit.
import {Y} from '../vendor/belay-vendor.js'
import {h} from './dom.js'
import {Blobs, hashOf} from './files.js'
import {opened, watch} from './store.js'
import {iconButton} from './ui.js'

const EVERY = 10_000 // ms entre deux sauvegardes ; davantage si elles sont lentes
const PREFIX = 'belay:prof:'
const PARTS = ['prof/', 'sent/', 'u/']
export const supported = 'showDirectoryPicker' in self
export const browserName = /Firefox\//.test(navigator.userAgent) ? 'Firefox' : 'ce navigateur'

// --- IndexedDB ---
const done = r => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result)
  r.onerror = r.onblocked = () => reject(r.error ?? new Error('base occupée'))
})
function openDb(name, stores) {
  const r = indexedDB.open(name, 1)
  r.onupgradeneeded = () => stores.forEach(([store, options]) => r.result.createObjectStore(store, options))
  return done(r)
}
async function withStore(name, stores, mode, action) {
  const db = await openDb(name, stores)
  try {
    const tx = db.transaction(stores[0][0], mode)
    const end = new Promise((resolve, reject) => ((tx.oncomplete = resolve), (tx.onabort = tx.onerror = () => reject(tx.error))))
    const result = await done(action(tx.objectStore(stores[0][0])))
    await end
    return result
  } finally {
    db.close()
  }
}
const setting = (mode, action) => withStore('belay-backup', [['settings']], mode, action)
const DOC = [['updates', {autoIncrement: true}], ['custom']] // format de y-indexeddb
/** Noms des documents d'une formation gardés par ce navigateur, côté formateur. */
export const docNames = async sid => (await indexedDB.databases()).map(d => d.name)
  .filter(name => PARTS.some(part => name.startsWith(`belay/${sid}/${part}`))).map(name => name.slice(`belay/${sid}/`.length))

/** Efface ce qu'un navigateur garde d'une formation, côté formateur. */
export async function eraseDocs(sid) {
  for (const name of await docNames(sid)) indexedDB.deleteDatabase(`belay/${sid}/${name}`)
}

// Date de la dernière modification, la même dans le navigateur et dans la sauvegarde quand celle-ci est à jour.
const MODIFIED = 'belay:modified:'
export const touch = sid => (localStorage[MODIFIED + sid] = Date.now())
export const modifiedAt = sid => Number(localStorage[MODIFIED + sid]) || null
export const forgetDate = sid => localStorage.removeItem(MODIFIED + sid)

// --- fichiers ---
const missing = e => (e.name === 'NotFoundError' ? null : Promise.reject(e))
async function write(dir, name, data) {
  const out = await (await dir.getFileHandle(name, {create: true})).createWritable()
  try {
    await out.write(data)
    await out.close()
  } catch (e) {
    await out.abort().catch(() => {})
    throw e
  }
}
const read = async (dir, name) => {
  const file = await dir?.getFileHandle(name).catch(missing)
  return file ? (await file.getFile()).arrayBuffer() : null
}
async function readIndex(dir) {
  try {
    const bytes = await read(dir, 'formation.json')
    const index = bytes && JSON.parse(new TextDecoder().decode(bytes))
    return index?.format === 1 && /^[\w-]+$/.test(index.session?.id) ? index : null
  } catch (e) {
    if (e instanceof SyntaxError) return null
    throw e
  }
}
const remove = (dir, name) => dir.removeEntry(name).catch(missing)
const docFile = async name => (await hashOf(new TextEncoder().encode(name))).slice(0, 32) + '.yjs'
const batches = async (list, size, action) => {
  for (let i = 0; i < list.length; i += size) await Promise.all(list.slice(i, i + size).map(action))
}

// --- réglage, commun à toutes les formations ---
export const backup = {
  enabled: false, directory: null, granted: false,
  state: '', // '', 'failed', 'gone'
  savedAt: null
}
const listeners = new Set()
const tell = change => {
  Object.assign(backup, change)
  listeners.forEach(f => f())
}

async function checkPermission(ask) {
  const {directory} = backup
  if (!directory) return tell({granted: false}), false
  let p = await directory.queryPermission({mode: 'readwrite'})
  if (p !== 'granted' && ask) p = await directory.requestPermission({mode: 'readwrite'}).catch(() => 'prompt')
  if (p === 'granted' && (await readIndex(directory))) {
    // Répertoire d'une seule formation, retenu par une ancienne version : y sauvegarder rangerait les formations les unes dans les autres.
    await setting('readwrite', s => s.put(false, 'enabled'))
    await setting('readwrite', s => s.delete('directory'))
    tell({enabled: false, granted: false, directory: null})
    return false
  }
  tell({granted: p === 'granted'})
  return backup.granted
}

export const ready = (async () => {
  if (!supported) return
  const [enabled, directory] = await Promise.all(['enabled', 'directory'].map(k => setting('readonly', s => s.get(k))))
  tell({enabled: Boolean(enabled && directory), directory: directory ?? null})
  await checkPermission()
})().catch(e => console.warn('sauvegarde', e))

/** Demande un répertoire, sans rien retenir ; null si l'utilisateur annule. À appeler dans la foulée d'un clic. */
export const pickBackup = () => showDirectoryPicker({id: 'belay', mode: 'readwrite', startIn: 'documents'}).catch(e => (e.name === 'AbortError' ? null : Promise.reject(e)))

/** À appeler dans la foulée d'un clic, sauf si `directory` vient d'être choisi. */
export async function enable({change = false, directory = null} = {}) {
  if (directory || change || !backup.directory || backup.state === 'gone') {
    directory ??= await pickBackup()
    if (!directory) return tell({})
    if (await readIndex(directory)) {
      alert(`« ${directory.name} » est la sauvegarde d’une seule formation. Choisissez plutôt le répertoire dans lequel il se trouve, celui qui réunit toutes vos formations.`)
      return tell({})
    }
    await setting('readwrite', s => s.put(directory, 'directory'))
    tell({directory, state: '', savedAt: null})
  }
  if (!(await checkPermission(true))) return
  await setting('readwrite', s => s.put(true, 'enabled'))
  tell({enabled: true})
  following?.tick()
}
export async function disable() {
  await setting('readwrite', s => s.put(false, 'enabled'))
  tell({enabled: false})
}
export const authorize = () => checkPermission(true)

// --- formations sauvegardées ---
/** [{root, name, index}] : name est le sous-répertoire de root, par défaut le répertoire de sauvegarde. */
export async function saved(root = backup.granted ? backup.directory : null) {
  if (!root) return []
  const found = []
  try {
    for await (const dir of root.values()) {
      const index = dir.kind === 'directory' && (await readIndex(dir))
      if (index) found.push({root, name: dir.name, index})
    }
  } catch (e) {
    console.warn('sauvegarde', e)
    if (e.name === 'NotFoundError' && root === backup.directory) tell({state: 'gone'})
  }
  return found.sort((a, b) => b.index.savedAt - a.index.savedAt)
}

/** La formation dont ce répertoire est lui-même la sauvegarde, sinon null. Une page ne peut pas remonter au répertoire qui le contient. */
export async function savedAlone(dir) {
  const index = await readIndex(dir)
  return index && {dir, index}
}

async function restoreDocs(dir, index, names) {
  const sid = index.session.id
  const docs = await dir.getDirectoryHandle('docs').catch(missing)
  const lost = []
  await batches(names, 8, async name => {
    const bytes = await read(docs, await docFile(name))
    if (bytes) await withStore(`belay/${sid}/${name}`, DOC, 'readwrite', s => s.add(new Uint8Array(bytes)))
    else lost.push(name)
  })
  return lost
}

/** Remet une formation sauvegardée dans ce navigateur ; elle n'y apparaît qu'une fois complète. */
export async function restore({root, name, dir, index}, title) {
  dir ??= await root.getDirectoryHandle(name)
  const {session, tree} = index
  const lost = await restoreDocs(dir, index, Object.keys(index.docs))
  const data = await dir.getDirectoryHandle('data').catch(missing)
  const blobs = new Blobs('prof/' + session.id)
  for (const hash of index.files) {
    const bytes = await read(data, hash)
    if (bytes) await blobs.put(bytes)
    else lost.push(hash)
  }
  if (tree) localStorage['belay:files:prof/' + session.id] = tree
  localStorage[MODIFIED + session.id] = index.modified
  localStorage[PREFIX + session.id] = JSON.stringify({...session, title})
  return lost.length
}

/** Notebooks de la formation dont ce navigateur a perdu le contenu. */
export async function lostNotebooks(session) {
  const here = new Set(await docNames(session.id))
  return session.notebooks.filter(n => !here.has('prof/' + n.id))
}
/** Reprend dans la sauvegarde ce que le navigateur a perdu, sans toucher au reste. */
export async function repair(session) {
  const entry = (await saved()).find(e => e.index.session.id === session.id)
  if (!entry) return
  const here = new Set(await docNames(session.id))
  await restoreDocs(await backup.directory.getDirectoryHandle(entry.name), entry.index, Object.keys(entry.index.docs).filter(n => !here.has(n)))
}

export async function eraseSaved(sid) {
  for (const {name, index} of await saved()) if (index.session.id === sid) await backup.directory.removeEntry(name, {recursive: true})
}

// --- sauvegarde de la formation ouverte ---
let following = null

/** @param hashes() empreintes des données à garder */
export function follow({session, blobs, hashes}) {
  const base = `belay/${session.id}/`
  const dirty = new Set(), erased = new Set()
  let index = null, folder = null, running = null, timer

  watch((name, gone) => {
    if (!name.startsWith(base)) return
    const doc = name.slice(base.length)
    if (!PARTS.some(p => doc.startsWith(p))) return
    dirty[gone ? 'delete' : 'add'](doc)
    erased[gone ? 'add' : 'delete'](doc)
    touch(session.id)
  })
  if (!modifiedAt(session.id)) touch(session.id)

  async function bytesOf(name) {
    const doc = opened.get(base + name)
    if (doc) return Y.encodeStateAsUpdate(doc)
    const updates = await withStore(base + name, DOC, 'readonly', s => s.getAll())
    return updates.length ? Y.mergeUpdates(updates) : null
  }

  async function findFolder() {
    const suffix = `(${session.id})`
    for await (const name of backup.directory.keys()) if (name.endsWith(suffix)) return backup.directory.getDirectoryHandle(name)
    const title = session.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').slice(0, 80).trim()
    return backup.directory.getDirectoryHandle(`${title} ${suffix}`, {create: true})
  }

  async function save() {
    const modified = modifiedAt(session.id) // relevée avant la lecture : ce qui change ensuite attend le tour suivant
    const root = backup.directory
    if (folder?.root !== root) folder = {root, dir: await findFolder()}
    // Première fois, ou sauvegarde effacée entre-temps : tout est à revoir.
    const there = await folder.dir.getFileHandle('formation.json').catch(missing)
    if (!index || !there) {
      folder.dir = await findFolder()
      index = (await readIndex(folder.dir)) ?? {docs: {}, files: []}
      index.text = null
      for (const name of await docNames(session.id)) dirty.add(name)
    }
    const dir = folder.dir
    const docs = await dir.getDirectoryHandle('docs', {create: true})
    const data = await dir.getDirectoryHandle('data', {create: true})

    for (const name of [...dirty]) {
      dirty.delete(name)
      try {
        const bytes = await bytesOf(name)
        const digest = bytes && (await hashOf(bytes)).slice(0, 24)
        if (!bytes || index.docs[name] === digest) continue
        await write(docs, await docFile(name), bytes)
        index.docs[name] = digest
      } catch (e) {
        dirty.add(name)
        throw e
      }
    }
    const wanted = new Set(hashes())
    for (const hash of wanted) {
      if (index.files.includes(hash)) continue
      const bytes = await blobs.get(hash)
      if (!bytes) continue
      await write(data, hash, bytes)
      index.files.push(hash)
    }
    const goneDocs = [...erased].filter(name => name in index.docs), goneFiles = index.files.filter(hash => !wanted.has(hash))
    goneDocs.forEach(name => delete index.docs[name])
    index.files = index.files.filter(hash => wanted.has(hash))
    const content = {modified, session, tree: localStorage['belay:files:prof/' + session.id] ?? null, docs: index.docs, files: index.files}
    const text = JSON.stringify(content)
    if (text !== index.text) {
      await write(dir, 'formation.json', JSON.stringify({format: 1, savedAt: Date.now(), ...content}))
      index.text = text
    }
    // Le ménage vient après : l'index ne cite jamais un fichier déjà effacé.
    for (const name of goneDocs) await remove(docs, await docFile(name)), erased.delete(name)
    for (const hash of goneFiles) await remove(data, hash)
  }

  function tick() {
    if (running) return running
    clearTimeout(timer)
    const start = performance.now()
    return (running = (async () => {
      if (backup.enabled && backup.granted) {
        try {
          await save()
          tell({state: '', savedAt: Date.now()})
        } catch (e) {
          console.warn('sauvegarde', e)
          index = null
          folder = null
          if (e.name === 'NotAllowedError') await checkPermission()
          tell({state: e.name === 'NotFoundError' ? 'gone' : 'failed'})
        }
      }
      running = null
      timer = setTimeout(tick, Math.max(EVERY, 20 * (performance.now() - start)))
    })())
  }
  following = {tick}
  document.addEventListener('visibilitychange', () => document.hidden && tick())
  tick()
  // Selon son réglage, Chrome redemande l'accès au répertoire à chaque visite, et seulement après un clic.
  if (backup.enabled && !backup.granted) addEventListener('click', () => authorize().then(ok => ok && tick()), {once: true, capture: true})
}

// --- case à cocher ---
const STATES = {failed: 'échec, nouvel essai en cours', gone: 'répertoire introuvable, cliquez pour le choisir'}

export function backupBox() {
  const box = h('input', {type: 'checkbox', disabled: !supported, onclick: e => {
    e.preventDefault() // la case suit le réglage, pas l'inverse
    const act = backup.enabled && backup.granted && backup.state !== 'gone' ? disable : enable
    act().catch(e => (console.warn('sauvegarde', e), alert(`La sauvegarde automatique n’a pas pu être activée : ${e.message}`)))
  }})
  const status = h('small', {role: 'status'})
  const el = h('label', {className: 'autosave'}, box, 'Sauvegarde automatique', status)
  const refresh = () => {
    const {enabled, granted, state, savedAt, directory} = backup
    const working = enabled && granted
    // Après le clic, le navigateur rétablit l'ancien état de la case : on repasse derrière lui.
    setTimeout(() => (box.checked = working))
    const text = !supported ? 'impossible dans ce navigateur' : !enabled ? '' : !granted ? 'à autoriser' : STATES[state]
      ?? (savedAt ? 'à ' + new Date(savedAt).toLocaleTimeString('fr', {hour: '2-digit', minute: '2-digit'}) : '')
    if (status.textContent !== text) status.textContent = text
    el.dataset.bad = String(Boolean(!working || STATES[state]))
    el.title = !supported ? 'Ce navigateur ne permet pas de garder une copie en dehors de son espace de stockage.'
      : working ? `Copie tenue à jour en dehors du navigateur, dans le répertoire « ${directory.name} »` : 'Garde une copie de la formation en dehors du navigateur, au fur et à mesure'
  }
  listeners.add(refresh)
  refresh()
  return el
}
export const onBackup = f => listeners.add(f)

/**
 * Bandeau affiché tant que la formation ouverte n'est pas sauvegardée.
 * La croix le ferme pour de bon quand la sauvegarde est coupée. Une sauvegarde activée mais en panne reste signalée.
 */
const CLOSED = 'belay:backup-notice'
export function backupNotice() {
  const text = h('span'), button = h('button', {onclick: () => enable().catch(e => alert(e.message))})
  const close = iconButton('close', 'Ne plus afficher ce message', () => ((localStorage[CLOSED] = 'closed'), refresh()))
  const el = h('div', {className: 'backup-notice', role: 'alert'}, text, button, close)
  const refresh = () => {
    const {enabled, granted, state, directory} = backup
    const [why, action] = !supported ? [`Utilisez Chrome pour vos prochaines formations : dans ${browserName}, celle-ci n’est pas sauvegardée. Effacer les données du navigateur la supprimerait.`]
      : !enabled ? ['Cette formation n’existe que dans ce navigateur : effacer ses données, par exemple avec les cookies, la supprimerait entièrement.', 'Activer la sauvegarde']
      : !granted ? [`La sauvegarde est en attente : le navigateur demande votre accord pour écrire dans « ${directory.name} ».`, 'Autoriser']
      : state === 'gone' ? [`La sauvegarde est arrêtée : le répertoire « ${directory.name} » est introuvable.`, 'Choisir un répertoire']
      : state === 'failed' ? ['La dernière sauvegarde a échoué. Belay réessaie toutes les 10 secondes. Vérifiez la place libre sur votre disque.'] : []
    close.hidden = enabled
    el.hidden = !why || (!enabled && localStorage[CLOSED] === 'closed')
    if (el.hidden) return
    if (text.textContent !== why) text.textContent = why
    button.hidden = !action
    button.textContent = action ?? ''
  }
  listeners.add(refresh)
  refresh()
  return el
}
