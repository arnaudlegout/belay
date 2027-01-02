import {openStore} from './store.js'
import {h, download, soon} from './dom.js'
import {openLink} from './link.js'
import {Kernel} from './kernel.js'
import {Terminal} from './terminal.js'
import {Workspace} from './workspace.js'
import {annotate, cellsOf, fileName, fileOf, isEmpty, isPlain, isScript, loadIpynb, makeCell, newId, contentOf, digest, keepExtension, titleOf, toIpynb, trackChanges} from './notebook.js'
import {preload} from './preload.js'
import {Blobs, FileTree, MAX_FILE, byTitle, hashOf, notebookPath, oldFiles, pathIn, placeOf, sizeText, withParents} from './files.js'
import {HIDDEN, addButton, addItems, askFiles, askNew, askWhere, choose, editInPlace, icon, iconButton, lock, logo, menu, pickFiles, renameOnClick, screenMemory, sidebarToggle, sidebarResizer, sideTabs, whilePressed} from './ui.js'
import {setSized, sized, topBar} from './bar.js'
import {fileSafe, unique, zip} from './zip.js'
import {relays, turn} from './config.js'
import {canOpen, opensAlone, save as saveFile, toOpen} from './open.js'
import {pack, problem, put, t, wordsOf} from './lang.js'
import {Y} from '../vendor/belay-vendor.js'

const byName = new Intl.Collator('fr', {numeric: true}).compare

const askName = app => new Promise(resolve => {
  const input = h('input', {id: 'name', required: true, maxLength: 60, autocomplete: 'given-name'})
  app.replaceChildren(h('main', {className: 'home'},
    h('h1', {}, t('Rejoindre la formation', 'Join the course')),
    h('p', {className: 'lead'}, t('Votre formateur verra ce nom, ainsi que vos notebooks pendant la formation.', 'Your trainer will see this name, as well as your notebooks during the course.')),
    h('form', {className: 'row', onsubmit: e => (e.preventDefault(), resolve(input.value.trim()))},
      h('label', {htmlFor: 'name'}, t('Votre prénom', 'Your first name')), input, h('button', {className: 'primary'}, t('Entrer', 'Enter')))))
  input.focus()
})

export async function startLearner(app, {id, secret, teacher}) {
  const storageKey = 'belay:learner:' + id
  const me = JSON.parse(localStorage[storageKey] ?? 'null') ?? {name: await askName(app), title: 'Formation', notebooks: []}
  me.live ??= [] // copies of the files shown live: [{id, title}]
  me.space ??= null // EspaceFormation, under its current name: offered first to store an addition; null if the course has none
  me.made ??= [] // names of the folders created by the learner
  me.known ??= {} // trainer's folders: id -> name, to follow a renaming
  // Until the trainer accepts: a waiting page, and nothing is downloaded. Afterwards, the space opens even without them.
  me.admitted ??= me.notebooks.length > 0 || me.live.length > 0 || me.title !== 'Formation'
  const save = () => (localStorage[storageKey] = JSON.stringify(me))
  save()

  const workspace = new Workspace()
  const sidebar = h('nav', {className: 'sidebar', ariaLabel: 'Notebooks'})
  let arrived = false // a distributed notebook arrived while the other tab was open
  const tabs = sideTabs(sidebar, t('Barre de gauche', 'Sidebar'), [['own', t('Mes notebooks', 'My notebooks')], ['live', t('Formateur', 'Trainer')]], id => {
    if (id === 'own' && arrived) (arrived = false), draw()
  })
  tabs.select(me.live.length && !me.notebooks.some(n => !n.evaluation) ? 'live' : 'own')
  const heading = h('h1')
  const nameTag = h('span', {className: 'me'})
  const stateText = sized(''), state = h('span', {className: 'connection', role: 'status'}, stateText)
  const own = new Map()
  const live = new Map() // trainer's files: a read-only copy, kept after the course
  let following = new Set() // those being shown right now
  let connected = false, welcomed = false, refused = false, removed = false, blocked = false
  let returning = false // removed since the page was opened: one click asks for access again
  let hand = null // ongoing request for help: {nb} for one of their notebooks, {live} for one of the trainer's
  let focused = null, catalog = new Map(), firstGiven = null, environment = ''

  const pathOf = n => notebookPath(n.folder, n.title, own.get(n.id).doc)
  const blobs = new Blobs('learner/' + id)
  const tree = new FileTree(blobs, {
    documents: () => me.notebooks.filter(n => !n.archived && !n.evaluation && own.has(n.id)).map(n => ({path: pathOf(n), doc: own.get(n.id).doc, file: n, free: !n.source && !own.get(n.id).kernel.running})),
    create(path, content) {
      const {folder, name} = placeOf(path)
      makeFolder(folder)
      return add(titleOf(name, content), folder, content)
    },
    remove: list => erase(list),
    folders: () => folders(),
    makeFolder(name) {
      withParents([name]).forEach(makeFolder)
      tree.onChange()
    },
    // These messages show up in the terminal, which is all in English.
    moveFolder: (from, to) => (isMine(from) ? renameFolder(from, to) && 'File exists' : 'it comes from your trainer') || tree.onChange(),
    dropFolder(name) {
      if (!isMine(name)) return 'it comes from your trainer'
      me.made = me.made.filter(f => !within(f, name))
      tree.onChange()
    },
    move(n, folder, title) {
      if (n.source) return 'it comes from your trainer. You can make your own copy with cp'
      workspace.rename('own/' + n.id, (n.title = title))
      n.folder = folder
      tree.onChange()
    },
    onChange() {
      save()
      sendList()
      draw()
      tidyFiles()
    }
  })
  const documents = () => [...own.values(), ...live.values()].map(nb => nb.doc)
  const tidyFiles = () => blobs.keepOnly(new Set(documents().map(doc => fileOf(doc)?.hash))).catch(e => console.warn('files', e))
  let expected = null // hash of the content requested from the trainer
  const absent = new Set() // contents the trainer no longer has

  /** Requests the missing contents, one after the other. */
  function fetchFiles() {
    if (expected || !welcomed) return
    const missing = documents().find(doc => blobs.awaits(doc) && !absent.has(fileOf(doc).hash))
    if (!missing) return
    expected = fileOf(missing).hash
    toTeacher({t: 'want-file', hash: expected})
  }

  async function onFile(bytes, hash) {
    if (hash !== expected || (await hashOf(bytes)) !== hash) return
    await blobs.put(bytes)
    expected = null
    fetchFiles()
    drawSoon()
  }

  const link = openLink({
    session: id, secret, passive: true, relays, turn,
    accept: uid => uid === teacher, // any other peer is ignored
    allowed: uid => uid === teacher,
    onJoin() {
      connected = true
      blocked = false
      if (!refused) hello() // refused or removed: asking again takes an action of theirs
      draw()
    },
    onLeave() {
      connected = welcomed = false
      expected = null
      for (const nb of [...own.values(), ...live.values()]) nb.share.forgetCursors()
      draw()
    },
    onFile: (bytes, hash) => onFile(bytes, hash).catch(e => console.error(e)),
    onControl: (m, uid) => opened.then(() => onControl(m, uid)).catch(e => console.error(e)),
    onError(e) {
      console.warn('belay room', e)
      if (e.code === 'peer-connect-failed' && !connected) (blocked = true), draw()
    }
  })
  let setOpened
  const opened = new Promise(resolve => (setOpened = resolve)) // nothing is processed until all the documents are open
  const {userId} = await link.room.getSelf()
  const hello = () => link.sendControl({t: 'hello', name: me.name, admitted: me.admitted}, teacher)
  function askAgain() {
    removed = refused = false
    if (connected) hello()
    draw()
  }
  const toTeacher = m => connected && welcomed && link.sendControl(m, teacher)
  const sendList = () => toTeacher({t: 'notebooks', list: me.notebooks.filter(n => !n.archived).map(({id, source, title, folder}) => ({id, source, title, folder, opens: !own.has(id) || canOpen(title, own.get(id).doc)}))})
  /** The trainer opens one of their files: the content leaves at that moment. */
  async function giveFile(hash) {
    const bytes = [...own.values()].some(nb => fileOf(nb.doc)?.hash === hash) && await blobs.get(hash)
    if (bytes) link.sendFile(bytes, hash, teacher)
    else toTeacher({t: 'no-file', hash})
  }
  const sendListSoon = soon(sendList), drawSoon = soon(() => draw()) // sometimes many files arrive at once
  const evaluation = () => me.notebooks.find(n => n.evaluation && !n.archived) // opened by its own button, absent from the sidebar
  const current = source => me.notebooks.find(n => n.source === source && !n.archived)

  async function onControl(m) {
    if (m.t === 'refused') {
      refused = true
      if (me.admitted) leave()
    }
    if (m.t === 'helped') hand = null
    if (m.t === 'name') rename(m.name)
    if (m.t === 'want-file') await giveFile(m.hash)
    if (m.t === 'no-file' && m.hash === expected) {
      absent.add(expected)
      expected = null
      fetchFiles()
    }
    if (m.t === 'welcome') {
      welcomed = true
      absent.clear()
      refused = removed = false
      me.title = m.title
      if (m.name) rename(m.name)
      const first = !me.admitted
      me.admitted = true
      save()
      if (first) enter()
      sendList()
      tellHand()
      for (const [nb, o] of own) toTeacher({t: 'status', nb, ...o.status, detail: pack(o.status.detail)})
      tellWhere()
      fetchFiles()
    }
    if (m.t === 'manifest') {
      catalog = new Map(m.given.map((g, order) => [g.source, {title: g.title, folder: g.folder, order, evaluation: Boolean(g.evaluation)}]))
      firstGiven = (m.given.find(g => g.notebook && !g.evaluation) ?? m.given.find(g => !g.evaluation))?.source
      followFolders(m)
      arrange()
      for (const source of m.withdrawn) await archive(current(source), t('retiré', 'withdrawn'))
      // Only ask for what is missing or what the trainer has chosen to update.
      for (const g of m.given) if (!(current(g.source)?.version >= g.version)) toTeacher({t: 'want', source: g.source})
      tidyFiles()
      sendList()
    }
    if (m.t === 'give') return receive(m).finally(drawSoon)
    if (m.t === 'live') await (settingLive = settingLive.then(() => setLive(m)).catch(e => console.error(e)))
    const nb = own.get(m.nb)
    if (m.t === 'ask') return void nb?.kernel.ask(m.question).then(result => toTeacher({t: 'answered', n: m.n, result})) // no waiting: the next messages matter
    if (nb) {
      if (m.t === 'pull') {
        nb.share.pull(teacher)
        toTeacher({t: 'status', nb: m.nb, ...nb.status, detail: pack(nb.status.detail)})
      }
      if (m.t === 'run') nb.kernel.run(m.cell)
      if (m.t === 'answer') nb.kernel.answer(m.cell, String(m.text))
      if (m.t === 'interrupt') nb.kernel.interrupt()
      if (m.t === 'restart') nb.kernel.restart('Python restarted by the trainer.')
    }
    draw()
  }

  /** Only the trainer changes this name: there cannot be two versions of it. */
  function rename(name) {
    if (name === me.name) return
    me.name = name
    save()
    for (const nb of own.values()) introduce(nb)
    if (workspace.el.querySelector('.greeting')) greet()
  }
  const introduce = nb => nb.share.awareness.setLocalStateField('user', {name: me.name, color: 'light-dark(#1f6f8b, #2a85a5)', colorLight: 'light-dark(#1f6f8b33, #2a85a533)'})
  const greet = () => workspace.empty(h('h2', {className: 'greeting'}, t(`Bonjour ${me.name}`, `Hello ${me.name}`)), h('p', {}, t('Vos notebooks apparaîtront ici dès que le formateur les distribuera.', 'Your notebooks will appear here as soon as the trainer distributes them.')))

  async function openOwn(n, fill) {
    const {doc, erase} = await openStore(`belay/${id}/own/${n.id}`)
    if (isEmpty(doc)) fill?.(doc)
    if (isEmpty(doc)) cellsOf(doc).insert(0, [makeCell()])
    trackChanges(doc)
    const nb = {doc, erase, status: {status: 'off'}}
    nb.kernel = new (isScript(doc) || /\.py$/i.test(n.title) ? Terminal : Kernel)(doc, (status, detail) => {
      nb.status = {status, detail}
      workspace.setStatus('own/' + n.id, nb.status)
      toTeacher({t: 'status', nb: n.id, status, detail: pack(detail)})
    }, {tree, cwd: () => pathIn(me.notebooks.find(x => x.id === n.id)?.folder), path: () => pathOf(me.notebooks.find(x => x.id === n.id))})
    nb.share = link.share(`u/${userId}/${n.id}`, doc, {peers: () => (welcomed ? [teacher] : []), canWrite: uid => uid === teacher})
    introduce(nb)
    own.set(n.id, nb)
  }

  /** Older courses: what was neither notebook nor text was kept apart. Version 0 makes us ask the trainer again for what they had given; what was changed will go to the archives. */
  async function adoptOldFiles() {
    const old = (me.files ?? []).map(f => ({file: f, path: pathIn(f.folder, f.name)})), {found, forget} = await oldFiles('learner/' + id, old, blobs)
    for (const {file, path, content, original} of found) {
      const {folder, name} = placeOf(path), given = file && !file.mine, doc = new Y.Doc()
      if (given) loadIpynb(doc, original)
      else makeFolder(folder)
      const n = {id: given ? file.id + '@0' : file?.id ?? newId(), title: titleOf(tree.freeName(folder, name), content), folder, ...(given && {source: file.id, version: 0, digest: await digest(contentOf(doc))})}
      await openOwn(n, doc => loadIpynb(doc, content))
      me.notebooks.push(n)
    }
    delete me.files
    save()
    forget()
  }

  /** What the learner stored in one of the trainer's folders follows it when it is renamed; if EspaceFormation is deleted, it goes to the root. */
  function followFolders({space = null, folders = []}) {
    const renamed = new Map(folders.filter(f => me.known[f.id] && me.known[f.id] !== f.name).map(f => [me.known[f.id], f.name]))
    if (me.space !== null && me.space !== space) renamed.set(me.space, space)
    const closest = [...renamed].sort(([a], [b]) => b.length - a.length) // a subfolder before the one that contains it
    const follow = folder => {
      const [from, to] = closest.find(([from]) => ((folder ?? '') + '/').startsWith(from + '/')) ?? []
      return from === undefined ? folder : [to, folder.slice(from.length + 1)].filter(Boolean).join('/') || null
    }
    for (const n of me.notebooks) if (!n.source && !n.archived) n.folder = follow(n.folder ?? null)
    me.made = [...new Set(me.made.map(follow).filter(Boolean))]
    me.space = space
    for (const f of folders) me.known[f.id] = f.name
  }

  /** Takes over the trainer's names, folders and order. */
  function arrange() {
    for (const n of me.notebooks) if (!n.archived && catalog.has(n.source)) {
      Object.assign(n, catalog.get(n.source))
      workspace.rename('own/' + n.id, n.title)
    }
    me.notebooks.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || 0)
    // The trainer distributes a file with the same name as one of theirs: theirs is renamed, both stay.
    const given = new Set(me.notebooks.filter(n => n.source && !n.archived && !n.evaluation && own.has(n.id)).map(n => pathOf(n).toLowerCase()))
    for (const n of me.notebooks) if (!n.source && !n.archived && own.has(n.id) && given.has(pathOf(n).toLowerCase())) {
      n.title = tree.freeTitle(n.folder, n.title, own.get(n.id).doc)
      workspace.rename('own/' + n.id, n.title)
    }
    save()
  }

  /** Puts aside a file that was withdrawn or replaced; if it was never changed, there is nothing to keep. */
  async function archive(n, reason) {
    if (!n) return
    if (workspace.key === 'own/' + n.id) workspace.empty(h('p', {}, t('Le formateur a retiré ce contenu. Si vous l’aviez modifié, votre version est dans les archives.', 'The trainer has withdrawn this content. If you had changed it, your version is in the archives.')))
    if ((await digest(contentOf(own.get(n.id).doc))) === n.digest) {
      const nb = own.get(n.id)
      nb.kernel.stop()
      nb.share.close()
      own.delete(n.id)
      me.notebooks.splice(me.notebooks.indexOf(n), 1)
      await nb.erase()
    } else {
      n.archived = true
      n.title = annotate(n.title, own.get(n.id).doc, reason)
    }
    save()
  }

  /** Removed by the trainer: the page closes, but nothing is erased. Once accepted again, everything is back in the same state. */
  function leave() {
    screen.keep()
    removed = returning = true
    welcomed = me.admitted = false
    hand = expected = null
    save()
    app.replaceChildren(closedBar, waiting)
    workspace.empty()
    for (const nb of own.values()) nb.kernel.stop()
  }

  // A new version is a new notebook: the work done on the old one goes to the archives.
  const receiving = new Set()
  async function receive({source, version, title, ipynb}) {
    const old = current(source)
    const nbId = `${source}@${version}`
    if (old?.version >= version || receiving.has(nbId)) return
    receiving.add(nbId)
    const wasOpen = old && workspace.key === 'own/' + old.id
    await openOwn({id: nbId}, doc => loadIpynb(doc, ipynb, {keepOutputs: false}))
    const n = {id: nbId, source, version, title, digest: await digest(contentOf(own.get(nbId).doc))}
    const at = old ? me.notebooks.indexOf(old) : me.notebooks.length
    me.notebooks.splice(at, 0, n)
    await archive(old, old?.version ? `version ${old.version}` : t('ancienne version', 'old version'))
    receiving.delete(nbId)
    arrange()
    sendListSoon()
    fetchFiles()
    if (!n.evaluation) {
      n.unread = true
      if (tabs.current !== 'own') arrived = true
      save()
    }
    // On arrival, we open the first notebook in the trainer's order, not the first one received.
    if (wasOpen || (!workspace.key && source === firstGiven)) show('own', nbId, true)
  }

  async function openLive({id: key}) {
    const {doc, erase} = await openStore(`belay/${id}/live/${key}`)
    live.set(key, {doc, erase, share: link.share('live/' + key, doc, {peers: () => (welcomed ? [teacher] : []), canWrite: uid => uid === teacher})})
    doc.getMap('meta').observe(() => (fetchFiles(), drawSoon())) // an image shown live arrives separately
  }

  // A copy is only erased if the trainer withdraws it; if they stop showing it live, it stays as it is.
  let settingLive = Promise.resolve()
  async function setLive({list, withdrawn = []}) {
    for (const key of withdrawn.filter(key => live.has(key))) {
      const nb = live.get(key)
      if (workspace.key === 'live/' + key) workspace.empty(h('p', {}, t('Le formateur a retiré ce fichier.', 'The trainer has withdrawn this file.')))
      nb.share.close()
      live.delete(key)
      await nb.erase()
    }
    following = new Set(list.map(n => n.id))
    me.live = [...list.map(({id, title}) => ({id, title})), ...me.live.filter(n => !following.has(n.id) && !withdrawn.includes(n.id))]
    save()
    await Promise.all(list.filter(n => !live.has(n.id)).map(openLive))
    for (const n of list) {
      workspace.rename('live/' + n.id, n.title)
      live.get(n.id).share.pull(teacher)
    }
  }

  // --- the learner's additions; folder: name of the folder, null for the root ---
  async function add(title, folder, content) {
    const n = {id: newId(), title, folder}
    await openOwn(n, content && (doc => loadIpynb(doc, content)))
    me.notebooks.push(n)
    save()
    return n
  }

  /** Where to store an addition, in the order on screen; into: imposed folder. The folder of the open file is offered first. */
  const places = into => (into ? [into] : [...folders(), null]).map(name => ({id: name, name}))
  function placeHere() {
    const n = me.notebooks.find(n => workspace.key === 'own/' + n.id && !n.archived && !n.evaluation)
    return n ? n.folder ?? null : me.space
  }

  /** Creates a notebook, a Python file or a text file of their own; the trainer sees it like the others. */
  async function create(kind, into) {
    const asked = await askNew(kind, tree, places(into), placeHere())
    if (!asked) return
    const n = await add(asked.title, asked.place.id, asked.content)
    sendList()
    show('own', n.id)
  }

  const cleanPath = path => path.split('/').map(s => s.trim()).filter(s => s && s !== '.' && s !== '..').join('/')
  function makeFolder(name) {
    if (name && !folders().includes(name)) me.made.push(name)
  }
  async function newFolder(into) {
    const asked = await askWhere(t('Nom du répertoire', 'Name of the folder'), t('Créer', 'Create'), places(into), null, () => '')
    const name = cleanPath(asked?.name ?? '')
    if (!name) return
    const folder = [asked.place.id, name].filter(Boolean).join('/')
    makeFolder(folder)
    save()
    draw()
    return folder
  }

  /** Nothing is replaced: a file with the same name but different content is added alongside with "(2)". */
  /** into: name of the destination folder, null for the root. */
  async function importFiles(files, into) {
    const added = [], failed = []
    const nameOf = f => f.webkitRelativePath || f.name
    const visible = files.filter(f => !nameOf(f).split('/').some(part => HIDDEN.test(part)))
    for (const path of withParents([...files.folders ?? [], ...visible.map(f => nameOf(f).split('/').slice(0, -1).join('/'))])) makeFolder([into, path].filter(Boolean).join('/'))
    const before = new Map(tree.documents().map(n => [n.path, n.doc])), taken = new Set([...before.keys()].map(p => p.toLowerCase()))
    for (const file of visible.sort((a, b) => byName(nameOf(a), nameOf(b)))) {
      const place = [into, ...nameOf(file).split('/').slice(0, -1)].filter(Boolean).join('/') || null, path = pathIn(place, file.name)
      try {
        if (file.size > MAX_FILE) throw problem(t(() => `plus de ${sizeText(MAX_FILE)}`, () => `more than ${sizeText(MAX_FILE)}`))
        const content = await blobs.contentOf(file.name, await file.arrayBuffer()), doc = new Y.Doc()
        if (/\.ipynb$/i.test(file.name) && !content.cells) throw problem(t('ce n’est pas un notebook', 'this is not a notebook'))
        loadIpynb(doc, content)
        if (before.has(path) && contentOf(before.get(path)) === contentOf(doc)) continue
        const n = await add(titleOf(taken.has(path.toLowerCase()) ? tree.freeName(place, file.name) : file.name, content), place, content)
        taken.add(pathOf(n).toLowerCase())
        added.push(n)
      } catch (err) {
        failed.push(`${file.name} (${wordsOf(err)})`)
      }
    }
    save()
    sendList()
    draw()
    if (failed.length) alert(t(`Fichiers non importés : ${failed.join(', ')}.`, `Files not imported: ${failed.join(', ')}.`))
    openFirst(added)
  }

  /** The first notebook, or failing that the first file. */
  function openFirst(list) {
    const n = list.find(n => !isPlain(own.get(n.id).doc)) ?? list.find(n => opensAlone(own.get(n.id).doc))
    if (n) show('own', n.id, true)
    return Boolean(n)
  }

  const adding = into => addItems({
    create: kind => create(kind, into),
    folder: () => newFolder(into),
    files: async () => {
      const asked = await askFiles(places(into), placeHere())
      if (asked) importFiles(asked.files, asked.place.id)
    },
    directory: async () => importFiles(await pickFiles({directory: true}), into ?? null)
  }, Boolean(into))

  // --- grouped download ---
  const asFile = async doc => (isPlain(doc) ? {bytes: await blobs.bytesOf(doc)} : {text: JSON.stringify(toIpynb(doc), null, 1)})
  /** Offers files, all ticked and sorted by folder, then gathers the selection into a zip. all: [{path, doc}] */
  async function offer(name, all) {
    const files = all.filter(({doc}) => !isEmpty(doc) && !blobs.awaits(doc)), missing = all.length - files.length
    const note = !missing ? '' : t(` ${missing > 1 ? `${missing} fichiers ne sont pas encore arrivés : recommencez plus tard pour les avoir` : 'Un fichier n’est pas encore arrivé : recommencez plus tard pour l’avoir'}.`,
      ` ${missing > 1 ? `${missing} files have not arrived yet: try again later to get them` : 'One file has not arrived yet: try again later to get it'}.`)
    const items = files.map(({path}, k) => {
      const cut = path.lastIndexOf('/')
      return {id: String(k), label: path.slice(cut + 1), group: cut < 0 ? null : path.slice(0, cut), checked: true}
    })
    const chosen = await choose(t(() => `Télécharger : ${String(name).toLowerCase()}`, () => `Download: ${String(name).toLowerCase()}`), t('Télécharger', 'Download'),
      t(() => `Les fichiers cochés seront réunis dans un fichier zip, avec leurs répertoires.${note}`, () => `The ticked files will be gathered in a zip file, with their folders.${note}`), items)
    if (!chosen?.size) return
    const used = new Set(), content = []
    for (const [k, f] of files.entries()) {
      if (chosen.has(String(k))) content.push({name: unique(used, f.path.split('/').map(fileSafe).join('/')), ...(await asFile(f.doc))})
    }
    download(fileSafe(`${me.title} - ${name}`) + '.zip', zip(content), 'application/zip')
  }

  /** Notebooks with their outputs, other files, archives. */
  function downloadMine() {
    const files = tree.documents().map(({path, doc}) => ({path: path.slice(pathIn().length + 1), doc}))
    const dirOf = path => path.slice(0, path.lastIndexOf('/') + 1)
    files.sort((a, b) => byName(dirOf(a.path), dirOf(b.path)) || byName(a.path, b.path)) // a folder before its subfolders
    for (const n of me.notebooks) if (n.archived) files.push({path: 'Archives/' + fileName(n.title, own.get(n.id).doc), doc: own.get(n.id).doc})
    return offer(t('Mes notebooks', 'My notebooks'), files)
  }

  const downloadLive = () => offer(t('Notebooks du formateur', 'The trainer’s notebooks'), me.live.filter(n => live.has(n.id)).map(n => ({path: fileName(n.title, live.get(n.id).doc), doc: live.get(n.id).doc})))

  const tellHand = () => toTeacher({t: 'hand', up: Boolean(hand), ...hand})

  function tellWhere() {
    const [kind, nb] = (workspace.key ?? '').split('/')
    toTeacher({t: 'where', nb: kind === 'own' ? nb : null, live: kind === 'live' ? nb : null, cell: focused})
  }

  const onFocus = cell => {
    if (cell === focused) return
    focused = cell
    tellWhere()
  }

  /** auto: opened by Belay, not by a click; a large file then waits to be asked for. */
  let showing = 0
  async function show(kind, nbId, auto = false) {
    const turn = ++showing, from = kind === 'own' ? own : live, {doc} = from.get(nbId), key = `${kind}/${nbId}`
    if (isEmpty(doc)) {
      workspace.wait(key, h('p', {}, welcomed ? t('Ce fichier du formateur arrive…', 'This file from the trainer is on its way…') : t('Ce fichier du formateur n’est pas encore arrivé. Il s’affichera à votre prochaine connexion avec lui.', 'This file from the trainer has not arrived yet. It will show up the next time you are connected to them.')))
      doc.once('update', () => turn === showing && from.has(nbId) && show(kind, nbId))
      return draw()
    }
    const entry = (kind === 'own' ? me.notebooks : me.live).find(n => n.id === nbId), {title} = entry
    if (auto && !opensAlone(doc)) return
    if (entry.unread) delete entry.unread, save(), draw()
    if (workspace.holds(key, title, doc, () => show(kind, nbId))) return draw()
    const shown = workspace.key === key ? {doc} : await toOpen(title, doc, blobs.bytesOf, kind === 'live')
    if (!shown || turn !== showing || !from.has(nbId)) return
    focused = null
    if (kind === 'own') {
      const {doc, kernel, share, status} = own.get(nbId)
      const n = me.notebooks.find(n => n.id === nbId)
      kernel.prepare?.()
      workspace.open({
        key: 'own/' + nbId, title: n.title, context: n.evaluation && !n.archived ? evaluationContext() : [t('Mon notebook, modifiable aussi par le formateur', 'My notebook, which the trainer can also edit'),
          t('Mon notebook, modifiable aussi par le formateur. Il est enregistré dans ce navigateur.', 'My notebook, which the trainer can also edit. It is saved in this browser.')],
        doc, load: blobs.whenHere, awareness: share.awareness, status, exportable: true, onFocus,
        controls: {run: c => kernel.run(c), interrupt: () => kernel.interrupt(), restart: () => kernel.restart('Python restarted.'), answer: (c, text) => kernel.answer(c, text), ask: q => kernel.ask(q), files: () => tree.modules(pathIn(n.folder), pathOf(n))}
      })
    } else {
      const {doc, share} = live.get(nbId)
      workspace.open({key: 'live/' + nbId, title, context: liveContext(nbId), ...shown, load: blobs.whenHere, awareness: share.awareness, readOnly: true, exportable: true})
    }
    tellWhere()
    draw()
  }

  // [short text, full text], next to the title of the file.
  const evaluationContext = () => (welcomed ? [t('Votre formateur reçoit vos réponses au fur et à mesure', 'Your trainer receives your answers as you go'), t('Votre évaluation de la formation. Écrivez vos réponses dans le texte : votre formateur les reçoit au fur et à mesure.', 'Your evaluation of the course. Write your answers in the text: your trainer receives them as you go.')]
    : [t('Le formateur n’est pas connecté : il recevra vos réponses à son retour', 'The trainer is not connected: they will receive your answers when they come back'), t('Votre évaluation de la formation. Le formateur n’est pas connecté : il recevra vos réponses à son retour, si cette page est ouverte.', 'Your evaluation of the course. The trainer is not connected: they will receive your answers when they come back, if this page is open.')])
  const isLive = key => welcomed && following.has(key)
  const liveContext = key => (isLive(key) ? [t('Notebook du formateur, en direct, lecture seule', 'The trainer’s notebook, live, read only'), t('Notebook du formateur, en direct, lecture seule. Il est enregistré dans ce navigateur : vous pourrez le relire sans le formateur.', 'The trainer’s notebook, live, read only. It is saved in this browser: you will be able to read it again without the trainer.')]
    : [t('Notebook du formateur, lecture seule', 'The trainer’s notebook, read only'), t('Notebook du formateur, lecture seule. Il est enregistré dans ce navigateur : vous pouvez le relire sans le formateur.', 'The trainer’s notebook, read only. It is saved in this browser: you can read it again without the trainer.')])

  // --- rename, move, delete what they created, never what the trainer gave them ---
  let renaming = false
  const pressing = whilePressed(sidebar, () => draw())
  const within = (folder, name) => ((folder ?? '') + '/').startsWith(name + '/')
  /** A folder of their own: nothing from the trainer in it. */
  const isMine = name => name !== me.space && !me.notebooks.some(n => n.source && !n.archived && !n.evaluation && within(n.folder, name))

  /** id: that of a file, or "dir/" and the name of a folder. */
  function renameOwn(id) {
    const button = [...sidebar.querySelectorAll('[data-rename]')].find(b => b.dataset.rename === id)
    if (!button || renaming) return
    renaming = true // the sidebar is not redrawn while typing
    const folder = id.startsWith('dir/') ? id.slice(4) : null, n = me.notebooks.find(n => n.id === id)
    editInPlace(button, folder ?? n.title, typed => {
      renaming = false
      const problem = typed && (folder !== null ? renameFolder(folder, cleanPath(typed)) : renameFile(n, own.get(id).doc, typed.replaceAll('/', '-')))
      if (problem) alert(problem)
      save()
      sendList()
      draw()
    })
  }

  /** Returns a message if the name is refused. */
  function renameFile(n, doc, typed) {
    const title = isPlain(doc) ? keepExtension(typed, n.title) : typed // the extension stays, even if forgotten
    const before = pathOf(n), after = notebookPath(n.folder, title, doc)
    if (tree.paths().some(p => p !== before && p.toLowerCase() === after.toLowerCase())) return t(`Le nom « ${title} » est déjà pris dans ce répertoire.`, `The name “${title}” is already taken in this folder.`)
    n.title = title
    workspace.rename('own/' + n.id, title)
  }

  function renameFolder(from, to) {
    if (!to || to === from) return
    if (within(to, from)) return t('Un répertoire ne peut pas être rangé dans lui-même.', 'A folder cannot be put inside itself.')
    if (folders().some(f => f.toLowerCase() === to.toLowerCase() && f !== from)) return t(`Le répertoire « ${to} » existe déjà.`, `The folder “${to}” already exists.`)
    const follow = folder => (within(folder, from) ? to + folder.slice(from.length) : folder)
    for (const n of me.notebooks) if (!n.source && !n.archived) n.folder = follow(n.folder ?? null)
    me.made = [...new Set([...me.made.map(follow), to])]
  }
  const clickOrRename = renameOnClick(sidebar, renameOwn)
  const HINT = t('Double-cliquer pour renommer', 'Double-click to rename')

  function moveOwn(n) {
    const put = folder => {
      n.title = tree.freeTitle(folder, n.title, own.get(n.id).doc) // the same name may already be there
      workspace.rename('own/' + n.id, n.title)
      n.folder = folder
      save()
      sendList()
      draw()
    }
    const here = n.folder ?? null
    menu(sidebar.querySelector(`[data-more="${n.id}"]`), [
      ...folders().filter(name => name !== here).map(name => [name, () => put(name)]),
      here !== null && [t('Racine', 'Root'), () => put(null)],
      [t('Nouveau répertoire…', 'New folder…'), async () => {
        const name = await newFolder()
        if (name && name !== here) put(name)
      }]
    ])
  }

  /** Erases for good: there is no bin, the caller has asked for confirmation. */
  async function erase(list) {
    const gone = list.map(n => [n, own.get(n.id)])
    me.notebooks = me.notebooks.filter(n => !list.includes(n))
    for (const [n, nb] of gone) {
      if (workspace.key === 'own/' + n.id) workspace.empty(h('p', {}, isPlain(nb.doc) ? t('Fichier supprimé.', 'File deleted.') : t('Notebook supprimé.', 'Notebook deleted.')))
      nb.kernel.stop()
      nb.share.close()
      own.delete(n.id)
    }
    save()
    sendList()
    draw()
    await Promise.all(gone.map(([, nb]) => nb.erase()))
    await tidyFiles()
  }

  function removeFolder(name) {
    const list = me.notebooks.filter(n => !n.source && !n.archived && within(n.folder, name))
    if (list.length && !confirm(t(`Supprimer le répertoire « ${name} » et tout son contenu ? C’est définitif. Les fichiers de votre disque ne sont pas touchés.`, `Delete the folder “${name}” and everything in it? This cannot be undone. The files on your disk are not touched.`))) return
    me.made = me.made.filter(f => !within(f, name))
    return erase(list)
  }

  /** Menu of any file, theirs or not; kind: own or live. */
  const openItems = (kind, n) => (doc => [canOpen(n.title, doc) && [t('Ouvrir', 'Open'), () => show(kind, n.id)], [t('Télécharger', 'Download'), () => saveFile(n.title, doc, blobs.bytesOf)]])((kind === 'own' ? own : live).get(n.id).doc)
  const moreButton = (name, items, id) => h('button', {className: 'more', ariaLabel: t(`Actions : ${name}`, `Actions: ${name}`), title: 'Actions', 'data-more': id, onclick: e => menu(e.currentTarget, items())}, '⋯')
  const fileActions = n => [
    ...openItems('own', n), '',
    [t('Renommer (F2)', 'Rename (F2)'), () => renameOwn(n.id)],
    [t('Déplacer vers…', 'Move to…'), () => moveOwn(n)],
    [t('Supprimer…', 'Delete…'), () => confirm(t(`Supprimer « ${n.title} » ? C’est définitif. Les fichiers de votre disque ne sont pas touchés.`, `Delete “${n.title}”? This cannot be undone. The files on your disk are not touched.`)) && erase([n]), true]
  ]
  /** An item of their own: can be renamed in place, with its "⋯" menu. */
  function mineRow(id, name, button, title, items) {
    button.dataset.rename = id
    put(button, 'title', title)
    return h('div', {className: 'own'}, button, moreButton(name, items, id))
  }

  const item = (key, label, onclick, ...extra) =>
    h('button', {className: 'item', 'data-focus': key, ariaCurrent: workspace.key === key ? 'true' : null, onclick}, h('span', {className: 'label'}, label), ...extra)

  const panelHead = (text, label, action) => h('div', {className: 'panel-head'}, h('span', {}, text), action && iconButton('download', label, action))
  const collapsed = new Set()
  /** The trainer's in their order, then the learner's, each after its parent and siblings. */
  function folders() {
    const shown = me.notebooks.filter(n => !n.archived && !n.evaluation), named = list => list.map(x => x.folder).filter(Boolean)
    const names = [...new Set([...named(shown.filter(n => n.source)), ...(me.space ? [me.space] : [])])]
    for (const name of [...new Set([...me.made, ...named(shown)])].sort(byName)) if (!names.includes(name)) {
      const parent = name.slice(0, name.lastIndexOf('/') + 1)
      const after = parent ? names.findLastIndex(x => (x + '/').startsWith(parent)) : -1
      names.splice(after < 0 ? names.length : after + 1, 0, name)
    }
    return names
  }
  function drawFolder(name) {
    const list = me.notebooks.filter(n => !n.archived && !n.evaluation && (n.folder ?? null) === name).sort((a, b) => byTitle(a.title, b.title)).map(n => {
      const key = 'own/' + n.id, open = () => show('own', n.id), coming = own.has(n.id) && blobs.awaits(own.get(n.id).doc) && h('small', {}, t('en route…', 'on its way…'))
      return n.source ? h('div', {className: 'own'}, item(key, n.title, open, coming, n.unread && h('i', {className: 'new-dot', title: t('Nouveau, pas encore ouvert', 'New, not opened yet')})), moreButton(n.title, () => openItems('own', n)))
        : mineRow(n.id, n.title, item(key, n.title, clickOrRename(n.id, open)), HINT, () => fileActions(n))
    })
    if (name === null) return list.length > 0 && h('div', {className: 'folder'}, list)
    const closed = collapsed.has(name), mine = isMine(name), id = 'dir/' + name
    const fold = () => (collapsed.delete(name) || collapsed.add(name), draw())
    const title = h('button', {className: 'item folder-name', 'data-focus': id, ariaExpanded: String(!closed), onclick: mine ? clickOrRename(id, fold, fold) : fold},
      h('span', {className: 'caret'}), icon('folder'), h('span', {className: 'label', title: name}, name))
    return h('div', {className: 'folder'},
      mine ? mineRow(id, name, title, HINT, () => [...adding(name), '', [t('Renommer (F2)', 'Rename (F2)'), () => renameOwn(id)], [t('Supprimer…', 'Delete…'), () => removeFolder(name), true]]) : h('div', {className: 'own'}, title,
        h('button', {className: 'more', ariaLabel: t(`Actions : ${name}`, `Actions: ${name}`), title: t('Ajouter dans ce répertoire', 'Add to this folder'), onclick: e => menu(e.currentTarget, adding(name))}, '⋯')),
      !closed && h('div', {className: 'folder-body'}, list.length ? list : !folders().some(f => f !== name && within(f, name)) && h('p', {className: 'hint'}, t('Répertoire vide.', 'Empty folder.'))))
  }

  const waiting = h('main', {className: 'home', role: 'status'})
  const brand = () => h('span', {className: 'brand'}, logo(), h('span', {}, 'Belay'))
  const access = h('div', {className: 'access'})
  const closedBar = topBar('', [brand()], [access], [], {steps: ['state', 'brand', 'title']}) // after a removal: neither course name nor content
  function drawWaiting() {
    document.title = 'Belay'
    const [title, text] = removed ? [t('Accès retiré', 'Access withdrawn'), t('Le formateur vous a retiré de cette formation. Votre travail est conservé dans ce navigateur. Pour revenir, cliquez sur « Redemander l’accès », en haut de cette page.', 'The trainer has removed you from this course. Your work is kept in this browser. To come back, click “Ask for access again”, at the top of this page.')]
      : refused ? [t('Demande refusée', 'Request declined'), t('Le formateur n’a pas accepté votre demande. Si c’est une erreur, prévenez-le, puis rechargez cette page.', 'The trainer has not accepted your request. If this is a mistake, let them know, then reload this page.')]
      : connected ? [t('En attente d’acceptation', 'Waiting to be accepted'), t('Votre demande est arrivée. La formation s’ouvrira ici dès que le formateur vous aura accepté.', 'Your request has arrived. The course will open here as soon as the trainer has accepted you.')]
      : blocked ? [t('Connexion impossible pour l’instant', 'Connection impossible for now'), t('Belay réessaie tout seul. Gardez cette page ouverte.', 'Belay keeps trying on its own. Leave this page open.')]
      : [t('En attente du formateur', 'Waiting for the trainer'), t('Votre demande lui parviendra dès qu’il sera connecté. Gardez cette page ouverte.', 'Your request will reach them as soon as they are connected. Leave this page open.')]
    waiting.replaceChildren(h('h1', {}, title), h('p', {className: 'lead'}, text), h('p', {className: 'hint'}, t(`Vous vous présentez sous le nom de ${me.name}.`, `You are introducing yourself as ${me.name}.`)))
    if (returning) access.replaceChildren(h('span', {className: 'me'}, me.name), refused
      ? h('button', {className: 'ask-again', title: t('Envoie une nouvelle demande à votre formateur', 'Sends a new request to your trainer'), onclick: askAgain}, sized(removed ? t('Accès retiré', 'Access withdrawn') : t('Accès refusé', 'Access declined')), h('strong', {}, t('Redemander l’accès', 'Ask for access again')))
      : h('span', {className: 'connection'}, connected ? sized(t('En attente de l’accord du formateur', 'Waiting for the trainer’s approval'), t('En attente', 'Waiting')) : sized(t('Formateur non connecté', 'Trainer not connected'), t('Non relié', 'Not connected'))))
  }

  function draw() {
    if (!me.admitted) return drawWaiting()
    if (workspace.key?.startsWith('live/')) workspace.setContext(workspace.key, liveContext(workspace.key.slice(5)))
    if (evaluation() && workspace.key === 'own/' + evaluation().id) workspace.setContext(workspace.key, evaluationContext())
    put(heading, 'textContent', me.title)
    put(heading, 'title', me.title)
    put(nameTag, 'textContent', me.name)
    put(nameTag, 'title', t(`${me.name} : votre nom pour cette formation. Seul votre formateur peut le changer.`, `${me.name}: your name for this course. Only your trainer can change it.`))
    document.title = `${me.name} · ${me.title} · Belay`
    state.dataset.on = String(welcomed)
    const [link, brief] = welcomed ? [t('Relié au formateur', 'Connected to the trainer'), t('Relié', 'Connected')]
      : refused ? [t('Le formateur a refusé l’accès', 'The trainer has declined access'), t('Refusé', 'Declined')]
      : connected ? [t('En attente de l’accord du formateur', 'Waiting for the trainer’s approval'), t('En attente', 'Waiting')]
      : blocked ? [t('Connexion impossible, nouvel essai', 'Connection impossible, trying again'), t('Nouvel essai', 'Trying again')]
      : [t('Formateur non connecté', 'Trainer not connected'), t('Non relié', 'Not connected')]
    setSized(stateText, link, brief)
    put(state, 'title', welcomed ? link : t(() => `${link}. Votre travail est enregistré dans ce navigateur.`, () => `${link}. Your work is saved in this browser.`))
    setSized(helpText, ...(hand ? [t('Annuler la demande d’aide', 'Cancel the request for help'), t('Annuler', 'Cancel')] : [t('Demander de l’aide au formateur', 'Ask the trainer for help'), t('Formateur', 'Trainer')]))
    help.dataset.on = String(Boolean(hand))
    const [kind, nb] = (workspace.key ?? '').split('/'), shown = (kind === 'live' ? me.live : me.notebooks).find(n => n.id === nb)
    put(help, 'title', !welcomed ? t('Possible dès que votre formateur est connecté.', 'Available as soon as your trainer is connected.')
      : hand ? t('Votre formateur est prévenu. Cliquez pour annuler votre demande.', 'Your trainer has been told. Click to cancel your request.')
      : t(`Prévient votre formateur que vous avez besoin d’aide${shown ? ` sur le fichier ouvert, « ${shown.title} ». Il pourra l’ouvrir directement` : ''}.`, `Tells your trainer that you need help${shown ? ` with the open file, “${shown.title}”. They will be able to open it directly` : ''}.`))
    help.disabled = !welcomed
    evaluate.hidden = !evaluation()
    if (renaming || pressing()) return
    const focus = sidebar.contains(document.activeElement) && document.activeElement.dataset.focus
    const mine = me.notebooks.filter(n => !n.archived && !n.evaluation), archives = me.notebooks.filter(n => n.archived)
    const showing = me.live.some(n => live.has(n.id) && isLive(n.id))
    tabs.mark('own', arrived ? t('nouveau fichier reçu', 'new file received') : '', arrived && h('i', {className: 'new-dot'}))
    tabs.mark('live', showing ? t('un fichier en direct', 'a file is live') : '', showing && h('small', {className: 'live'}, t('en direct', 'live')))
    tabs.panel('own').replaceChildren(...[
      h('div', {className: 'panel-tools'},
        addButton(e => menu(e.currentTarget, adding()), t('Créer ou importer des notebooks, des fichiers et des répertoires', 'Create or import notebooks, files and folders')),
        h('span', {className: 'note'}, mine.length ? t(`${mine.length} fichier${mine.length > 1 ? 's' : ''}`, `${mine.length} file${mine.length > 1 ? 's' : ''}`) : t('Aucun fichier', 'No file')),
        mine.length + archives.length > 0 && iconButton('download', t('Télécharger mes fichiers…', 'Download my files…'), downloadMine)),
      environment && h('p', {className: 'hint'}, environment),
      ...[...folders(), null].map(drawFolder),
      archives.length > 0 && h('section', {className: 'archives'}, h('h3', {}, 'Archives'), archives.map(n => h('div', {className: 'own'}, item('own/' + n.id, n.title, () => show('own', n.id)), moreButton(n.title, () => openItems('own', n)))))
    ].filter(Boolean))
    tabs.panel('live').replaceChildren(...live.size
      ? [panelHead(t('En lecture seule', 'Read only'), t('Télécharger les fichiers du formateur…', 'Download the trainer’s files…'), downloadLive),
        ...me.live.filter(n => live.has(n.id)).map(n => h('div', {className: 'own'}, item('live/' + n.id, n.title, () => show('live', n.id),
          isLive(n.id) ? h('small', {className: 'live'}, t('en direct', 'live')) : h('small', {}, t('lecture seule', 'read only')), lock()), moreButton(n.title, () => openItems('live', n))))]
      : [h('p', {className: 'hint'}, t('Les fichiers que votre formateur montre en direct apparaîtront ici.', 'The files your trainer shows live will appear here.'))])
    if (focus) [...sidebar.querySelectorAll('[data-focus]')].find(b => b.dataset.focus === focus)?.focus()
  }

  const helpText = sized(''), help = h('button', {className: 'help', onclick: () => {
    const [kind, nb] = (workspace.key ?? '').split('/')
    hand = hand ? null : {[kind === 'live' ? 'live' : 'nb']: nb}
    tellHand()
    draw()
  }}, icon('hand'), helpText)
  const EVALUATE = t('Évaluer la formation', 'Evaluate the course')
  const evaluate = h('button', {className: 'evaluate', hidden: true, title: EVALUATE, onclick: () => show('own', evaluation().id)}, icon('evaluation'), sized(EVALUATE, t('Évaluer', 'Evaluate')))
  await Promise.all([blobs.ready, ...me.notebooks.map(n => openOwn(n)), ...me.live.map(openLive)])
  await adoptOldFiles()
  setOpened()
  const page = h('div', {className: 'layout'},
    topBar('', [sidebarToggle(), brand(), heading], [nameTag, state], [evaluate, help],
      {steps: ['state', 'help', 'brand', 'title', 'evaluate', 'dot', 'form']}),
    sidebar, sidebarResizer(sidebar), workspace.el)

  // On reload, or once accepted again, the page is back as it was left.
  let started = false
  const screen = screenMemory('learner/' + id, () => started && me.admitted && {...tabs.where(), file: workspace.where(), collapsed: [...collapsed]})
  /** Opens the last file again; false if there is none, or if it no longer exists. */
  function reopen(file) {
    const [kind, nb] = file?.key.split('/') ?? []
    if (!(kind === 'own' ? own : live).has(nb)) return false
    workspace.resume = {...file, auto: true}
    show(kind, nb)
    return true
  }

  /** Opens the learner's space, once accepted. */
  function enter() {
    returning = false
    app.replaceChildren(page)
    const last = screen.last()
    last?.collapsed.forEach(name => collapsed.add(name))
    if (!reopen(last?.file) && !openFirst(me.notebooks.filter(n => !n.archived && !n.evaluation))) greet()
    draw()
    if (last) tabs.goBack(last)
    started = true
    preload((done, total, failed) => {
      environment = done < total ? t(`Téléchargement de Python : ${done} sur ${total}`, `Downloading Python: ${done} of ${total}`)
        : failed ? t('Python est incomplet. Le reste sera téléchargé au premier usage.', 'Python is incomplete. The rest will be downloaded when first used.') : ''
      draw()
    }).catch(e => console.warn('preload', e))
  }

  if (me.admitted) enter(), sendList()
  else app.replaceChildren(waiting), draw()
}
