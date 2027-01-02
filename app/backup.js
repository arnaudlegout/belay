// Automatic backup of the courses into a folder on disk (Chrome and Edge).
// One subfolder per course: docs/ (one file per notebook), data/ (contents), formation.json (the rest).
// Only what changed is rewritten. The browser replaces each file in one go: a power cut leaves none half written.
import {Y} from '../vendor/belay-vendor.js'
import {h} from './dom.js'
import {Blobs, hashOf} from './files.js'
import {opened, watch} from './store.js'
import {icon, iconButton} from './ui.js'
import {put, t} from './lang.js'

const EVERY = 10_000 // ms between two backups; more if they are slow
const PREFIX = 'belay:prof:'
const PARTS = ['prof/', 'sent/', 'u/']
export const supported = 'showDirectoryPicker' in self
export const browserName = /Firefox\//.test(navigator.userAgent) ? 'Firefox' : t('ce navigateur', 'this browser')

// --- IndexedDB ---
const done = r => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result)
  r.onerror = r.onblocked = () => reject(r.error ?? new Error('database busy'))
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
const DOC = [['updates', {autoIncrement: true}], ['custom']] // y-indexeddb format
/** Names of the documents of a course kept by this browser, trainer side. */
export const docNames = async sid => (await indexedDB.databases()).map(d => d.name)
  .filter(name => PARTS.some(part => name.startsWith(`belay/${sid}/${part}`))).map(name => name.slice(`belay/${sid}/`.length))

/** Erases what a browser keeps of a course, trainer side. */
export async function eraseDocs(sid) {
  for (const name of await docNames(sid)) indexedDB.deleteDatabase(`belay/${sid}/${name}`)
}

// Date of the last change, the same in the browser and in the backup when the latter is up to date.
const MODIFIED = 'belay:modified:'
export const touch = sid => (localStorage[MODIFIED + sid] = Date.now())
export const modifiedAt = sid => Number(localStorage[MODIFIED + sid]) || null
export const forgetDate = sid => localStorage.removeItem(MODIFIED + sid)

// --- files ---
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

// --- setting, shared by all courses ---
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
    // Folder of a single course, remembered by an older version: backing up there would nest the courses inside one another.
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
})().catch(e => console.warn('backup', e))

/** Asks for a folder, remembering nothing; null if the user cancels. Must be called right after a click. */
export const pickBackup = () => showDirectoryPicker({id: 'belay', mode: 'readwrite', startIn: 'documents'}).catch(e => (e.name === 'AbortError' ? null : Promise.reject(e)))

/** Must be called right after a click, unless `directory` has just been chosen. */
export async function enable({change = false, directory = null} = {}) {
  if (directory || change || !backup.directory || backup.state === 'gone') {
    directory ??= await pickBackup()
    if (!directory) return tell({})
    if (await readIndex(directory)) {
      alert(t(`« ${directory.name} » est la sauvegarde d’une seule formation. Choisissez plutôt le répertoire dans lequel il se trouve, celui qui réunit toutes vos formations.`, `“${directory.name}” is the backup of a single course. Choose instead the folder that contains it, the one that gathers all your courses.`))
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

// --- saved courses ---
/** [{root, name, index}]: name is the subfolder of root, by default the backup folder. */
export async function saved(root = backup.granted ? backup.directory : null) {
  if (!root) return []
  const found = []
  try {
    for await (const dir of root.values()) {
      const index = dir.kind === 'directory' && (await readIndex(dir))
      if (index) found.push({root, name: dir.name, index})
    }
  } catch (e) {
    console.warn('backup', e)
    if (e.name === 'NotFoundError' && root === backup.directory) tell({state: 'gone'})
  }
  return found.sort((a, b) => b.index.savedAt - a.index.savedAt)
}

/** The course this very folder is the backup of, otherwise null. A page cannot go up to the folder that contains it. */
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

/** Puts a saved course back into this browser; it only shows up there once complete. */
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
  if (tree) localStorage['belay:files:prof/' + session.id] = tree // backup made by an older version
  localStorage[MODIFIED + session.id] = index.modified
  localStorage[PREFIX + session.id] = JSON.stringify({...session, title})
  return lost.length
}

/** Notebooks of the course whose content this browser has lost. */
export async function lostNotebooks(session) {
  const here = new Set(await docNames(session.id))
  return session.notebooks.filter(n => !here.has('prof/' + n.id))
}
/** Takes back from the backup what the browser has lost, leaving the rest alone. */
export async function repair(session) {
  const entry = (await saved()).find(e => e.index.session.id === session.id)
  if (!entry) return
  const here = new Set(await docNames(session.id))
  await restoreDocs(await backup.directory.getDirectoryHandle(entry.name), entry.index, Object.keys(entry.index.docs).filter(n => !here.has(n)))
}

export async function eraseSaved(sid) {
  for (const {name, index} of await saved()) if (index.session.id === sid) await backup.directory.removeEntry(name, {recursive: true})
}

// --- backup of the open course ---
let following = null

/** @param hashes() hashes of the contents to keep */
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
    const modified = modifiedAt(session.id) // read before the content: whatever changes afterwards waits for the next round
    const root = backup.directory
    if (folder?.root !== root) folder = {root, dir: await findFolder()}
    // First time, or backup erased in the meantime: everything has to be checked again.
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
    const content = {modified, session, docs: index.docs, files: index.files}
    const text = JSON.stringify(content)
    if (text !== index.text) {
      await write(dir, 'formation.json', JSON.stringify({format: 1, savedAt: Date.now(), ...content}))
      index.text = text
    }
    // Cleaning up comes last: the index never mentions a file that is already erased.
    for (const name of goneDocs) await remove(docs, await docFile(name)), erased.delete(name)
    for (const hash of goneFiles) await remove(data, hash)
  }

  function tick() {
    if (running) return running
    clearTimeout(timer)
    // Left here, not inside the function below: without any await, it would end before `running` is set, and nothing would ever be saved.
    if (!backup.enabled || !backup.granted) return void (timer = setTimeout(tick, EVERY))
    const start = performance.now()
    return (running = (async () => {
      try {
        await save()
        tell({state: '', savedAt: Date.now()})
      } catch (e) {
        console.warn('backup', e)
        index = null
        folder = null
        if (e.name === 'NotAllowedError') await checkPermission()
        tell({state: e.name === 'NotFoundError' ? 'gone' : 'failed'})
      }
      running = null
      timer = setTimeout(tick, Math.max(EVERY, 20 * (performance.now() - start)))
    })())
  }
  following = {tick}
  document.addEventListener('visibilitychange', () => document.hidden && tick())
  tick()
  // Depending on its settings, Chrome asks for access to the folder again at each visit, and only after a click.
  if (backup.enabled && !backup.granted) addEventListener('click', () => authorize().then(ok => ok && tick()), {once: true, capture: true})
}

// --- checkbox ---
const STATES = {failed: t('échec, nouvel essai en cours', 'failed, trying again'), gone: t('répertoire introuvable, cliquez pour le choisir', 'folder not found, click to choose it')}

export function backupBox() {
  const box = h('input', {type: 'checkbox', disabled: !supported, onclick: e => {
    e.preventDefault() // the checkbox follows the setting, not the other way round
    const act = backup.enabled && backup.granted && backup.state !== 'gone' ? disable : enable
    act().catch(e => (console.warn('backup', e), alert(t(`La sauvegarde automatique n’a pas pu être activée : ${e.message}`, `Automatic backup could not be turned on: ${e.message}`))))
  }})
  const status = h('small', {role: 'status'})
  const el = h('label', {className: 'autosave'}, box, t('Sauvegarde automatique', 'Automatic backup'), status)
  const refresh = () => {
    const {enabled, granted, state, savedAt, directory} = backup
    const working = enabled && granted, clock = locale => new Date(savedAt).toLocaleTimeString(locale, {hour: '2-digit', minute: '2-digit'})
    // After the click, the browser restores the previous state of the checkbox: we set it again afterwards.
    setTimeout(() => (box.checked = working))
    const text = !supported ? t('impossible dans ce navigateur', 'not possible in this browser') : !enabled ? '' : !granted ? t('à autoriser', 'to be allowed') : STATES[state]
      ?? (savedAt ? t(`à ${clock('fr')}`, `at ${clock('en-GB')}`) : '')
    put(status, 'textContent', text)
    el.dataset.bad = String(Boolean(!working || STATES[state]))
    put(el, 'title', !supported ? t('Ce navigateur ne permet pas de garder une copie en dehors de son espace de stockage.', 'This browser cannot keep a copy outside its own storage.')
      : working ? t(`Copie tenue à jour en dehors du navigateur, dans le répertoire « ${directory.name} »`, `Copy kept up to date outside the browser, in the folder “${directory.name}”`) : t('Garde une copie de la formation en dehors du navigateur, au fur et à mesure', 'Keeps a copy of the course outside the browser, as you go'))
  }
  listeners.add(refresh)
  refresh()
  return el
}

/** The same in a tight title bar: only the time of the last backup or, in red, a button to deal with what prevents it. */
export function backupTime() {
  const text = h('span'), button = h('button', {onclick: () => enable().catch(e => alert(e.message))}, icon('disk'), text)
  const el = h('span', {className: 'saved-at'}, button)
  const refresh = () => {
    const {enabled, granted, state, savedAt, directory} = backup, fine = enabled && granted && !STATES[state]
    const clock = locale => new Date(savedAt).toLocaleTimeString(locale, {hour: '2-digit', minute: '2-digit'})
    put(text, 'textContent', !enabled ? t('Non sauvegardé', 'Not backed up') : !granted ? t('À autoriser', 'To be allowed') : state === 'failed' ? t('Échec', 'Failed') : state === 'gone' ? t('Introuvable', 'Not found')
      : savedAt ? t(clock('fr'), clock('en-GB')) : '--:--')
    button.disabled = fine || !supported
    el.dataset.bad = String(!fine)
    put(el, 'title', fine ? t(`Dernière sauvegarde automatique, dans le répertoire « ${directory.name} »`, `Last automatic backup, in the folder “${directory.name}”`)
      : !supported ? t('Ce navigateur ne permet pas de garder une copie en dehors de son espace de stockage.', 'This browser cannot keep a copy outside its own storage.')
      : !enabled ? t('La formation n’est gardée que dans ce navigateur. Cliquez pour activer la sauvegarde automatique.', 'The course is only kept in this browser. Click to turn on automatic backup.')
      : !granted ? t('Cliquez pour autoriser Belay à écrire dans le répertoire de sauvegarde.', 'Click to allow Belay to write into the backup folder.')
      : state === 'gone' ? t('Répertoire de sauvegarde introuvable. Cliquez pour le choisir.', 'Backup folder not found. Click to choose it.')
      : t('La dernière sauvegarde a échoué. Cliquez pour réessayer.', 'The last backup failed. Click to try again.'))
  }
  listeners.add(refresh)
  refresh()
  return el
}
/** The switch, as a menu item. */
export const backupItem = () => supported && (backup.enabled && backup.granted && backup.state !== 'gone'
  ? [t('Désactiver la sauvegarde automatique', 'Turn off automatic backup'), disable, false, t(`Répertoire « ${backup.directory.name} »`, `Folder “${backup.directory.name}”`)]
  : [t('Activer la sauvegarde automatique', 'Turn on automatic backup'), () => enable().catch(e => alert(e.message))])
export const onBackup = f => listeners.add(f)

/**
 * Banner shown as long as the open course is not backed up.
 * The cross closes it for good when backup is off. A backup that is on but failing is always reported.
 */
const CLOSED = 'belay:backup-notice'
export function backupNotice() {
  const text = h('span'), button = h('button', {onclick: () => enable().catch(e => alert(e.message))})
  const close = iconButton('close', t('Ne plus afficher ce message', 'Do not show this message again'), () => ((localStorage[CLOSED] = 'closed'), refresh()))
  const el = h('div', {className: 'backup-notice', role: 'alert'}, text, button, close)
  const refresh = () => {
    const {enabled, granted, state, directory} = backup
    const [why, action] = !supported ? [t(() => `Utilisez Chrome pour vos prochaines formations : dans ${browserName}, celle-ci n’est pas sauvegardée. Effacer les données du navigateur la supprimerait.`,
        () => `Use Chrome for your next courses: in ${browserName}, this one is not backed up. Clearing the browser’s data would delete it.`)]
      : !enabled ? [t('Cette formation n’existe que dans ce navigateur : effacer ses données, par exemple avec les cookies, la supprimerait entièrement.', 'This course only exists in this browser: clearing its data, for instance along with the cookies, would delete it entirely.'), t('Activer la sauvegarde', 'Turn on backup')]
      : !granted ? [t(`La sauvegarde est en attente : le navigateur demande votre accord pour écrire dans « ${directory.name} ».`, `The backup is waiting: the browser asks for your permission to write into “${directory.name}”.`), t('Autoriser', 'Allow')]
      : state === 'gone' ? [t(`La sauvegarde est arrêtée : le répertoire « ${directory.name} » est introuvable.`, `The backup has stopped: the folder “${directory.name}” cannot be found.`), t('Choisir un répertoire', 'Choose a folder')]
      : state === 'failed' ? [t('La dernière sauvegarde a échoué. Belay réessaie toutes les 10 secondes. Vérifiez la place libre sur votre disque.', 'The last backup failed. Belay tries again every 10 seconds. Check the free space on your disk.')] : []
    close.hidden = enabled
    el.hidden = !why || (!enabled && localStorage[CLOSED] === 'closed')
    if (el.hidden) return
    put(text, 'textContent', why)
    button.hidden = !action
    put(button, 'textContent', action ?? '')
  }
  listeners.add(refresh)
  refresh()
  return el
}
