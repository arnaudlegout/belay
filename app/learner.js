import {openStore} from './store.js'
import {h, download, soon} from './dom.js'
import {openLink} from './link.js'
import {Kernel} from './kernel.js'
import {Terminal} from './terminal.js'
import {Workspace} from './workspace.js'
import {annotate, cellsOf, fileName, fileOf, isEmpty, isPlain, isScript, loadIpynb, makeCell, newId, contentOf, digest, keepExtension, titleOf, toIpynb, trackChanges} from './notebook.js'
import {preload} from './preload.js'
import {Blobs, FileTree, MAX_FILE, byTitle, hashOf, notebookPath, oldFiles, pathIn, placeOf, sizeText, withParents} from './files.js'
import {HIDDEN, addButton, addItems, askFiles, askNew, askWhere, choose, editInPlace, icon, iconButton, lock, logo, menu, pickFiles, renameOnClick, screenMemory, sidebarToggle, sidebarResizer, sideTabs, topBar, whilePressed} from './ui.js'
import {fileSafe, unique, zip} from './zip.js'
import {relays, turn} from './config.js'
import {canOpen, opensAlone, save as saveFile, toOpen} from './open.js'
import {Y} from '../vendor/belay-vendor.js'

const byName = new Intl.Collator('fr', {numeric: true}).compare

const askName = app => new Promise(resolve => {
  const input = h('input', {id: 'name', required: true, maxLength: 60, autocomplete: 'given-name'})
  app.replaceChildren(h('main', {className: 'home'},
    h('h1', {}, 'Rejoindre la formation'),
    h('p', {className: 'lead'}, 'Votre formateur verra ce nom, ainsi que vos notebooks pendant la formation.'),
    h('form', {className: 'row', onsubmit: e => (e.preventDefault(), resolve(input.value.trim()))},
      h('label', {htmlFor: 'name'}, 'Votre prénom'), input, h('button', {className: 'primary'}, 'Entrer'))))
  input.focus()
})

export async function startLearner(app, {id, secret, teacher}) {
  const storageKey = 'belay:learner:' + id
  const me = JSON.parse(localStorage[storageKey] ?? 'null') ?? {name: await askName(app), title: 'Formation', notebooks: []}
  me.live ??= [] // copies des fichiers montrés en direct : [{id, title}]
  me.space ??= null // EspaceFormation, sous son nom actuel : proposé d'abord pour ranger un ajout ; null si la formation n'en a pas
  me.made ??= [] // noms des répertoires créés par l'apprenant
  me.known ??= {} // répertoires du formateur : identifiant -> nom, pour suivre un renommage
  // Tant que le formateur n'a pas accepté : une page d'attente, et rien n'est téléchargé. Ensuite, l'espace s'ouvre même sans lui.
  me.admitted ??= me.notebooks.length > 0 || me.live.length > 0 || me.title !== 'Formation'
  const save = () => (localStorage[storageKey] = JSON.stringify(me))
  save()

  const workspace = new Workspace()
  const sidebar = h('nav', {className: 'sidebar', ariaLabel: 'Notebooks'})
  let arrived = false // un notebook distribué est arrivé pendant que l'autre onglet était ouvert
  const tabs = sideTabs(sidebar, 'Barre de gauche', [['own', 'Mes notebooks'], ['live', 'Formateur']], id => {
    if (id === 'own' && arrived) (arrived = false), draw()
  })
  tabs.select(me.live.length && !me.notebooks.some(n => !n.evaluation) ? 'live' : 'own')
  const heading = h('h1')
  const nameTag = h('span', {className: 'me', title: 'Votre nom pour cette formation. Seul votre formateur peut le changer.'})
  const state = h('span', {className: 'connection', role: 'status'})
  const own = new Map()
  const live = new Map() // fichiers du formateur : une copie en lecture seule, gardée après la formation
  let following = new Set() // ceux qu'il montre en ce moment
  let connected = false, welcomed = false, refused = false, removed = false, blocked = false
  let returning = false // retiré depuis l'ouverture de la page : il peut redemander l'accès d'un clic
  let hand = null // demande d'aide en cours : {nb} pour un de ses notebooks, {live} pour un notebook du formateur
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
    // Ces messages s'affichent dans le terminal, tout en anglais.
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
  const tidyFiles = () => blobs.keepOnly(new Set(documents().map(doc => fileOf(doc)?.hash))).catch(e => console.warn('fichiers', e))
  let expected = null // empreinte du contenu demandé au formateur
  const absent = new Set() // contenus qu'il n'a plus

  /** Réclame les contenus manquants, l'un après l'autre. */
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
    accept: uid => uid === teacher, // tout autre pair est ignoré
    allowed: uid => uid === teacher,
    onJoin() {
      connected = true
      blocked = false
      if (!refused) hello() // refusé ou retiré : il ne redemande que par un geste de sa part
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
  const opened = new Promise(resolve => (setOpened = resolve)) // rien n'est traité avant que tous les documents soient ouverts
  const {userId} = await link.room.getSelf()
  const hello = () => link.sendControl({t: 'hello', name: me.name, admitted: me.admitted}, teacher)
  function askAgain() {
    removed = refused = false
    if (connected) hello()
    draw()
  }
  const toTeacher = m => connected && welcomed && link.sendControl(m, teacher)
  const sendList = () => toTeacher({t: 'notebooks', list: me.notebooks.filter(n => !n.archived).map(({id, source, title, folder}) => ({id, source, title, folder, opens: !own.has(id) || canOpen(title, own.get(id).doc)}))})
  /** Le formateur ouvre un de ses fichiers : le contenu part à ce moment-là. */
  async function giveFile(hash) {
    const bytes = [...own.values()].some(nb => fileOf(nb.doc)?.hash === hash) && await blobs.get(hash)
    if (bytes) link.sendFile(bytes, hash, teacher)
    else toTeacher({t: 'no-file', hash})
  }
  const sendListSoon = soon(sendList), drawSoon = soon(() => draw()) // beaucoup de fichiers arrivent parfois d'un coup
  const evaluation = () => me.notebooks.find(n => n.evaluation && !n.archived) // ouverte par son bouton, absente de la barre de gauche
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
      for (const [nb, o] of own) toTeacher({t: 'status', nb, ...o.status})
      tellWhere()
      fetchFiles()
    }
    if (m.t === 'manifest') {
      catalog = new Map(m.given.map((g, order) => [g.source, {title: g.title, folder: g.folder, order, evaluation: Boolean(g.evaluation)}]))
      firstGiven = (m.given.find(g => g.notebook && !g.evaluation) ?? m.given.find(g => !g.evaluation))?.source
      followFolders(m)
      arrange()
      for (const source of m.withdrawn) await archive(current(source), 'retiré')
      // On ne demande que ce qui manque ou que le formateur a choisi de remettre à jour.
      for (const g of m.given) if (!(current(g.source)?.version >= g.version)) toTeacher({t: 'want', source: g.source})
      tidyFiles()
      sendList()
    }
    if (m.t === 'give') return receive(m).finally(drawSoon)
    if (m.t === 'live') await (settingLive = settingLive.then(() => setLive(m)).catch(e => console.error(e)))
    const nb = own.get(m.nb)
    if (m.t === 'ask') return void nb?.kernel.ask(m.question).then(result => toTeacher({t: 'answered', n: m.n, result})) // sans attendre : la suite des messages compte
    if (nb) {
      if (m.t === 'pull') {
        nb.share.pull(teacher)
        toTeacher({t: 'status', nb: m.nb, ...nb.status})
      }
      if (m.t === 'run') nb.kernel.run(m.cell)
      if (m.t === 'answer') nb.kernel.answer(m.cell, String(m.text))
      if (m.t === 'interrupt') nb.kernel.interrupt()
      if (m.t === 'restart') nb.kernel.restart('Python restarted by the trainer.')
    }
    draw()
  }

  /** Seul le formateur change ce nom : il ne peut pas y avoir deux versions. */
  function rename(name) {
    if (name === me.name) return
    me.name = name
    save()
    for (const nb of own.values()) introduce(nb)
    if (workspace.el.querySelector('.greeting')) greet()
  }
  const introduce = nb => nb.share.awareness.setLocalStateField('user', {name: me.name, color: '#1f6f8b', colorLight: '#1f6f8b33'})
  const greet = () => workspace.empty(h('h2', {className: 'greeting'}, `Bonjour ${me.name}`), h('p', {}, 'Vos notebooks apparaîtront ici dès que le formateur les distribuera.'))

  async function openOwn(n, fill) {
    const {doc, erase} = await openStore(`belay/${id}/own/${n.id}`)
    if (isEmpty(doc)) fill?.(doc)
    if (isEmpty(doc)) cellsOf(doc).insert(0, [makeCell()])
    trackChanges(doc)
    const nb = {doc, erase, status: {status: 'off'}}
    nb.kernel = new (isScript(doc) || /\.py$/i.test(n.title) ? Terminal : Kernel)(doc, (status, detail) => {
      nb.status = {status, detail}
      workspace.setStatus('own/' + n.id, nb.status)
      toTeacher({t: 'status', nb: n.id, status, detail})
    }, {tree, cwd: () => pathIn(me.notebooks.find(x => x.id === n.id)?.folder), path: () => pathOf(me.notebooks.find(x => x.id === n.id))})
    nb.share = link.share(`u/${userId}/${n.id}`, doc, {peers: () => (welcomed ? [teacher] : []), canWrite: uid => uid === teacher})
    introduce(nb)
    own.set(n.id, nb)
  }

  /** Formations plus anciennes : ce qui n'était ni notebook ni texte était rangé à part. La version 0 fait redemander au formateur ce qu'il avait donné ; ce qui a été modifié ira aux archives. */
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

  /** Ce que l'apprenant a rangé dans un répertoire du formateur le suit quand il est renommé ; si EspaceFormation est supprimé, cela passe à la racine. */
  function followFolders({space = null, folders = []}) {
    const renamed = new Map(folders.filter(f => me.known[f.id] && me.known[f.id] !== f.name).map(f => [me.known[f.id], f.name]))
    if (me.space !== null && me.space !== space) renamed.set(me.space, space)
    const closest = [...renamed].sort(([a], [b]) => b.length - a.length) // un sous-répertoire avant celui qui le contient
    const follow = folder => {
      const [from, to] = closest.find(([from]) => ((folder ?? '') + '/').startsWith(from + '/')) ?? []
      return from === undefined ? folder : [to, folder.slice(from.length + 1)].filter(Boolean).join('/') || null
    }
    for (const n of me.notebooks) if (!n.source && !n.archived) n.folder = follow(n.folder ?? null)
    me.made = [...new Set(me.made.map(follow).filter(Boolean))]
    me.space = space
    for (const f of folders) me.known[f.id] = f.name
  }

  /** Reprend les noms, les répertoires et l'ordre du formateur. */
  function arrange() {
    for (const n of me.notebooks) if (!n.archived && catalog.has(n.source)) {
      Object.assign(n, catalog.get(n.source))
      workspace.rename('own/' + n.id, n.title)
    }
    me.notebooks.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || 0)
    // Le formateur distribue un fichier du même nom que l'un des siens : le sien est renommé, les deux restent.
    const given = new Set(me.notebooks.filter(n => n.source && !n.archived && !n.evaluation && own.has(n.id)).map(n => pathOf(n).toLowerCase()))
    for (const n of me.notebooks) if (!n.source && !n.archived && own.has(n.id) && given.has(pathOf(n).toLowerCase())) {
      n.title = tree.freeTitle(n.folder, n.title, own.get(n.id).doc)
      workspace.rename('own/' + n.id, n.title)
    }
    save()
  }

  /** Met de côté un fichier retiré ou remplacé ; s'il n'a jamais été modifié, il n'y a rien à garder. */
  async function archive(n, reason) {
    if (!n) return
    if (workspace.key === 'own/' + n.id) workspace.empty(h('p', {}, 'Le formateur a retiré ce contenu. Si vous l’aviez modifié, votre version est dans les archives.'))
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

  /** Le formateur l'a retiré : la page se ferme, mais rien n'est effacé. Accepté à nouveau, il retrouve tout dans le même état. */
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

  // Une nouvelle version est un nouveau notebook : le travail fait sur l'ancienne part aux archives.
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
    await archive(old, old?.version ? `version ${old.version}` : 'ancienne version')
    receiving.delete(nbId)
    arrange()
    sendListSoon()
    fetchFiles()
    if (!n.evaluation) {
      n.unread = true
      if (tabs.current !== 'own') arrived = true
      save()
    }
    // À l'arrivée, on ouvre le premier notebook dans l'ordre du formateur, pas le premier reçu.
    if (wasOpen || (!workspace.key && source === firstGiven)) show('own', nbId, true)
  }

  async function openLive({id: key}) {
    const {doc, erase} = await openStore(`belay/${id}/live/${key}`)
    live.set(key, {doc, erase, share: link.share('live/' + key, doc, {peers: () => (welcomed ? [teacher] : []), canWrite: uid => uid === teacher})})
    doc.getMap('meta').observe(() => (fetchFiles(), drawSoon())) // une image montrée en direct arrive à part
  }

  // Une copie n'est effacée que si le formateur la retire ; s'il arrête le direct, elle reste telle quelle.
  let settingLive = Promise.resolve()
  async function setLive({list, withdrawn = []}) {
    for (const key of withdrawn.filter(key => live.has(key))) {
      const nb = live.get(key)
      if (workspace.key === 'live/' + key) workspace.empty(h('p', {}, 'Le formateur a retiré ce fichier.'))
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

  // --- ajouts de l'apprenant ; folder : nom du répertoire, null pour la racine ---
  async function add(title, folder, content) {
    const n = {id: newId(), title, folder}
    await openOwn(n, content && (doc => loadIpynb(doc, content)))
    me.notebooks.push(n)
    save()
    return n
  }

  /** Où ranger un ajout, dans l'ordre affiché ; into : répertoire imposé. Le répertoire du fichier ouvert est proposé d'abord. */
  const places = into => (into ? [into] : [...folders(), null]).map(name => ({id: name, name}))
  function placeHere() {
    const n = me.notebooks.find(n => workspace.key === 'own/' + n.id && !n.archived && !n.evaluation)
    return n ? n.folder ?? null : me.space
  }

  /** Crée un notebook, un fichier Python ou un fichier texte à lui ; le formateur le voit comme les autres. */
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
    const asked = await askWhere('Nom du répertoire', 'Créer', places(into), null, () => '')
    const name = cleanPath(asked?.name ?? '')
    if (!name) return
    const folder = [asked.place.id, name].filter(Boolean).join('/')
    makeFolder(folder)
    save()
    draw()
    return folder
  }

  /** Rien n'est remplacé : un fichier du même nom, au contenu différent, arrive à côté avec « (2) ». */
  /** into : nom du répertoire d'accueil, null pour la racine. */
  async function importFiles(files, into) {
    const added = [], failed = []
    const nameOf = f => f.webkitRelativePath || f.name
    const visible = files.filter(f => !nameOf(f).split('/').some(part => HIDDEN.test(part)))
    for (const path of withParents([...files.folders ?? [], ...visible.map(f => nameOf(f).split('/').slice(0, -1).join('/'))])) makeFolder([into, path].filter(Boolean).join('/'))
    const before = new Map(tree.documents().map(n => [n.path, n.doc])), taken = new Set([...before.keys()].map(p => p.toLowerCase()))
    for (const file of visible.sort((a, b) => byName(nameOf(a), nameOf(b)))) {
      const place = [into, ...nameOf(file).split('/').slice(0, -1)].filter(Boolean).join('/') || null, path = pathIn(place, file.name)
      try {
        if (file.size > MAX_FILE) throw new Error(`plus de ${sizeText(MAX_FILE)}`)
        const content = await blobs.contentOf(file.name, await file.arrayBuffer()), doc = new Y.Doc()
        if (/\.ipynb$/i.test(file.name) && !content.cells) throw new Error('ce n’est pas un notebook')
        loadIpynb(doc, content)
        if (before.has(path) && contentOf(before.get(path)) === contentOf(doc)) continue
        const n = await add(titleOf(taken.has(path.toLowerCase()) ? tree.freeName(place, file.name) : file.name, content), place, content)
        taken.add(pathOf(n).toLowerCase())
        added.push(n)
      } catch (err) {
        failed.push(`${file.name} (${err.message})`)
      }
    }
    save()
    sendList()
    draw()
    if (failed.length) alert(`Fichiers non importés : ${failed.join(', ')}.`)
    openFirst(added)
  }

  /** Le premier notebook, ou à défaut le premier fichier. */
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

  // --- téléchargement groupé ---
  const asFile = async doc => (isPlain(doc) ? {bytes: await blobs.bytesOf(doc)} : {text: JSON.stringify(toIpynb(doc), null, 1)})
  /** Propose des fichiers, tous cochés et rangés par répertoire, puis réunit la sélection dans un zip. all : [{path, doc}] */
  async function offer(name, all) {
    const files = all.filter(({doc}) => !isEmpty(doc) && !blobs.awaits(doc)), missing = all.length - files.length
    const note = !missing ? '' : ` ${missing > 1 ? `${missing} fichiers ne sont pas encore arrivés` : 'Un fichier n’est pas encore arrivé'} : recommencez plus tard pour l’avoir.`
    const items = files.map(({path}, k) => {
      const cut = path.lastIndexOf('/')
      return {id: String(k), label: path.slice(cut + 1), group: cut < 0 ? null : path.slice(0, cut), checked: true}
    })
    const chosen = await choose(`Télécharger : ${name.toLowerCase()}`, 'Télécharger', 'Les fichiers cochés seront réunis dans un fichier zip, avec leurs répertoires.' + note, items)
    if (!chosen?.size) return
    const used = new Set(), content = []
    for (const [k, f] of files.entries()) {
      if (chosen.has(String(k))) content.push({name: unique(used, f.path.split('/').map(fileSafe).join('/')), ...(await asFile(f.doc))})
    }
    download(fileSafe(`${me.title} - ${name}`) + '.zip', zip(content), 'application/zip')
  }

  /** Notebooks avec leurs sorties, autres fichiers, archives. */
  function downloadMine() {
    const files = tree.documents().map(({path, doc}) => ({path: path.slice(pathIn().length + 1), doc}))
    const dirOf = path => path.slice(0, path.lastIndexOf('/') + 1)
    files.sort((a, b) => byName(dirOf(a.path), dirOf(b.path)) || byName(a.path, b.path)) // un répertoire avant ses sous-répertoires
    for (const n of me.notebooks) if (n.archived) files.push({path: 'Archives/' + fileName(n.title, own.get(n.id).doc), doc: own.get(n.id).doc})
    return offer('Mes notebooks', files)
  }

  const downloadLive = () => offer('Notebooks du formateur', me.live.filter(n => live.has(n.id)).map(n => ({path: fileName(n.title, live.get(n.id).doc), doc: live.get(n.id).doc})))

  const tellHand = () => toTeacher({t: 'hand', up: Boolean(hand), ...hand})

  function tellWhere() {
    const [kind, nb] = (workspace.key ?? '').split('/')
    toTeacher({t: 'where', nb: kind === 'own' ? nb : null, cell: focused})
  }

  const onFocus = cell => {
    if (cell === focused) return
    focused = cell
    tellWhere()
  }

  /** auto : ouvert par Belay, pas d'un clic ; un gros fichier attend alors qu'on le demande. */
  let showing = 0
  async function show(kind, nbId, auto = false) {
    const turn = ++showing, from = kind === 'own' ? own : live, {doc} = from.get(nbId), key = `${kind}/${nbId}`
    if (isEmpty(doc)) {
      workspace.wait(key, h('p', {}, welcomed ? 'Ce fichier du formateur arrive…' : 'Ce fichier du formateur n’est pas encore arrivé. Il s’affichera à votre prochaine connexion avec lui.'))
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
        key: 'own/' + nbId, title: n.title, context: n.evaluation && !n.archived ? evaluationContext() : 'Mon notebook, enregistré dans ce navigateur. Vous et votre formateur pouvez le modifier.',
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

  const evaluationContext = () => 'Votre évaluation de la formation. ' + (welcomed ? 'Écrivez vos réponses dans le texte : votre formateur les reçoit au fur et à mesure.'
    : 'Le formateur n’est pas connecté : il recevra vos réponses à son retour, si cette page est ouverte.')
  const isLive = key => welcomed && following.has(key)
  const liveContext = key => `Notebook du formateur, lecture seule. ${isLive(key) ? 'Vous le suivez en direct, et votre copie reste dans ce navigateur.' : 'Voici votre copie, enregistrée dans ce navigateur.'}`

  // --- renommer, déplacer, supprimer ce qu'il a créé, jamais de ce que le formateur lui a donné ---
  let renaming = false
  const pressing = whilePressed(sidebar, () => draw())
  const within = (folder, name) => ((folder ?? '') + '/').startsWith(name + '/')
  /** Répertoire à lui : rien du formateur dedans. */
  const isMine = name => name !== me.space && !me.notebooks.some(n => n.source && !n.archived && !n.evaluation && within(n.folder, name))

  /** id : celui d'un fichier, ou « dir/ » et le nom d'un répertoire. */
  function renameOwn(id) {
    const button = [...sidebar.querySelectorAll('[data-rename]')].find(b => b.dataset.rename === id)
    if (!button || renaming) return
    renaming = true // la barre de gauche n'est pas redessinée pendant la saisie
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

  /** Rend un message si le nom est refusé. */
  function renameFile(n, doc, typed) {
    const title = isPlain(doc) ? keepExtension(typed, n.title) : typed // l'extension reste, même si on l'oublie
    const before = pathOf(n), after = notebookPath(n.folder, title, doc)
    if (tree.paths().some(p => p !== before && p.toLowerCase() === after.toLowerCase())) return `Le nom « ${title} » est déjà pris dans ce répertoire.`
    n.title = title
    workspace.rename('own/' + n.id, title)
  }

  function renameFolder(from, to) {
    if (!to || to === from) return
    if (within(to, from)) return 'Un répertoire ne peut pas être rangé dans lui-même.'
    if (folders().some(f => f.toLowerCase() === to.toLowerCase() && f !== from)) return `Le répertoire « ${to} » existe déjà.`
    const follow = folder => (within(folder, from) ? to + folder.slice(from.length) : folder)
    for (const n of me.notebooks) if (!n.source && !n.archived) n.folder = follow(n.folder ?? null)
    me.made = [...new Set([...me.made.map(follow), to])]
  }
  const clickOrRename = renameOnClick(sidebar, renameOwn)
  const HINT = 'Double-cliquer pour renommer'

  function moveOwn(n) {
    const put = folder => {
      n.title = tree.freeTitle(folder, n.title, own.get(n.id).doc) // un même nom y est peut-être déjà
      workspace.rename('own/' + n.id, n.title)
      n.folder = folder
      save()
      sendList()
      draw()
    }
    const here = n.folder ?? null
    menu(sidebar.querySelector(`[data-more="${n.id}"]`), [
      ...folders().filter(name => name !== here).map(name => [name, () => put(name)]),
      here !== null && ['Racine', () => put(null)],
      ['Nouveau répertoire…', async () => {
        const name = await newFolder()
        if (name && name !== here) put(name)
      }]
    ])
  }

  /** Efface pour de bon : il n'y a pas de corbeille, l'appelant a demandé confirmation. */
  async function erase(list) {
    const gone = list.map(n => [n, own.get(n.id)])
    me.notebooks = me.notebooks.filter(n => !list.includes(n))
    for (const [n, nb] of gone) {
      if (workspace.key === 'own/' + n.id) workspace.empty(h('p', {}, isPlain(nb.doc) ? 'Fichier supprimé.' : 'Notebook supprimé.'))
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
    if (list.length && !confirm(`Supprimer le répertoire « ${name} » et tout son contenu ? C’est définitif. Les fichiers de votre disque ne sont pas touchés.`)) return
    me.made = me.made.filter(f => !within(f, name))
    return erase(list)
  }

  /** Menu de tout fichier, le sien ou non ; kind : own ou live. */
  const openItems = (kind, n) => (doc => [canOpen(n.title, doc) && ['Ouvrir', () => show(kind, n.id)], ['Télécharger', () => saveFile(n.title, doc, blobs.bytesOf)]])((kind === 'own' ? own : live).get(n.id).doc)
  const moreButton = (name, items, id) => h('button', {className: 'more', ariaLabel: `Actions : ${name}`, title: 'Actions', 'data-more': id, onclick: e => menu(e.currentTarget, items())}, '⋯')
  const fileActions = n => [
    ...openItems('own', n), '',
    ['Renommer (F2)', () => renameOwn(n.id)],
    ['Déplacer vers…', () => moveOwn(n)],
    ['Supprimer…', () => confirm(`Supprimer « ${n.title} » ? C’est définitif. Les fichiers de votre disque ne sont pas touchés.`) && erase([n]), true]
  ]
  /** Un élément à lui : renommable sur place, avec son menu « ⋯ ». */
  function mineRow(id, name, button, title, items) {
    button.dataset.rename = id
    button.title = title
    return h('div', {className: 'own'}, button, moreButton(name, items, id))
  }

  const item = (key, label, onclick, ...extra) =>
    h('button', {className: 'item', 'data-focus': key, ariaCurrent: workspace.key === key ? 'true' : null, onclick}, h('span', {className: 'label'}, label), ...extra)

  const panelHead = (text, label, action) => h('div', {className: 'panel-head'}, h('span', {}, text), action && iconButton('download', label, action))
  const collapsed = new Set()
  /** Ceux du formateur dans son ordre, puis ceux de l'apprenant, chacun après son parent et ses frères. */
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
      const key = 'own/' + n.id, open = () => show('own', n.id), coming = own.has(n.id) && blobs.awaits(own.get(n.id).doc) && h('small', {}, 'en route…')
      return n.source ? h('div', {className: 'own'}, item(key, n.title, open, coming, n.unread && h('i', {className: 'new-dot', title: 'Nouveau, pas encore ouvert'})), moreButton(n.title, () => openItems('own', n)))
        : mineRow(n.id, n.title, item(key, n.title, clickOrRename(n.id, open)), HINT, () => fileActions(n))
    })
    if (name === null) return list.length > 0 && h('div', {className: 'folder'}, list)
    const closed = collapsed.has(name), mine = isMine(name), id = 'dir/' + name
    const fold = () => (collapsed.delete(name) || collapsed.add(name), draw())
    const title = h('button', {className: 'item folder-name', 'data-focus': id, ariaExpanded: String(!closed), onclick: mine ? clickOrRename(id, fold, fold) : fold},
      h('span', {className: 'caret'}), icon('folder'), h('span', {className: 'label', title: name}, name))
    return h('div', {className: 'folder'},
      mine ? mineRow(id, name, title, HINT, () => [...adding(name), '', ['Renommer (F2)', () => renameOwn(id)], ['Supprimer…', () => removeFolder(name), true]]) : h('div', {className: 'own'}, title,
        h('button', {className: 'more', ariaLabel: `Actions : ${name}`, title: 'Ajouter dans ce répertoire', onclick: e => menu(e.currentTarget, adding(name))}, '⋯')),
      !closed && h('div', {className: 'folder-body'}, list.length ? list : !folders().some(f => f !== name && within(f, name)) && h('p', {className: 'hint'}, 'Répertoire vide.')))
  }

  const waiting = h('main', {className: 'home', role: 'status'})
  const brand = () => h('span', {className: 'brand'}, logo(), 'Belay')
  const access = h('div', {className: 'access'})
  const closedBar = topBar('', [brand()], [access], []) // après un retrait : ni nom de formation, ni contenu
  function drawWaiting() {
    document.title = 'Belay'
    const [title, text] = removed ? ['Accès retiré', 'Le formateur vous a retiré de cette formation. Votre travail est conservé dans ce navigateur. Pour revenir, cliquez sur « Redemander l’accès », en haut de cette page.']
      : refused ? ['Demande refusée', 'Le formateur n’a pas accepté votre demande. Si c’est une erreur, prévenez-le, puis rechargez cette page.']
      : connected ? ['En attente d’acceptation', 'Votre demande est arrivée. La formation s’ouvrira ici dès que le formateur vous aura accepté.']
      : blocked ? ['Connexion impossible pour l’instant', 'Belay réessaie tout seul. Gardez cette page ouverte.']
      : ['En attente du formateur', 'Votre demande lui parviendra dès qu’il sera connecté. Gardez cette page ouverte.']
    waiting.replaceChildren(h('h1', {}, title), h('p', {className: 'lead'}, text), h('p', {className: 'hint'}, `Vous vous présentez sous le nom de ${me.name}.`))
    if (returning) access.replaceChildren(h('span', {className: 'me'}, me.name), refused
      ? h('button', {className: 'ask-again', title: 'Envoie une nouvelle demande à votre formateur', onclick: askAgain}, removed ? 'Accès retiré' : 'Accès refusé', h('strong', {}, 'Redemander l’accès'))
      : h('span', {className: 'connection'}, connected ? 'En attente de l’accord du formateur' : 'Formateur non connecté'))
  }

  function draw() {
    if (!me.admitted) return drawWaiting()
    if (workspace.key?.startsWith('live/')) workspace.setContext(workspace.key, liveContext(workspace.key.slice(5)))
    if (evaluation() && workspace.key === 'own/' + evaluation().id) workspace.setContext(workspace.key, evaluationContext())
    heading.textContent = me.title
    nameTag.textContent = me.name
    document.title = `${me.name} · ${me.title} · Belay`
    state.dataset.on = String(welcomed)
    state.title = welcomed ? '' : 'Votre travail est enregistré dans ce navigateur.'
    state.textContent = welcomed ? 'Relié au formateur'
      : refused ? 'Le formateur a refusé l’accès'
      : connected ? 'En attente de l’accord du formateur'
      : blocked ? 'Connexion impossible, nouvel essai'
      : 'Formateur non connecté'
    help.replaceChildren(...(hand ? [icon('hand'), 'Annuler la demande d’aide'] : ['Demander de l’aide au formateur']))
    help.dataset.on = String(Boolean(hand))
    const [kind, nb] = (workspace.key ?? '').split('/'), shown = (kind === 'live' ? me.live : me.notebooks).find(n => n.id === nb)
    help.title = !welcomed ? 'Possible dès que votre formateur est connecté.'
      : hand ? 'Votre formateur est prévenu. Cliquez pour annuler votre demande.'
      : `Prévient votre formateur que vous avez besoin d’aide${shown ? ` sur le fichier ouvert, « ${shown.title} »` : ''}. Il pourra l’ouvrir directement.`
    help.disabled = !welcomed
    evaluate.hidden = !evaluation()
    if (renaming || pressing()) return
    const focus = sidebar.contains(document.activeElement) && document.activeElement.dataset.focus
    const mine = me.notebooks.filter(n => !n.archived && !n.evaluation), archives = me.notebooks.filter(n => n.archived)
    const showing = me.live.some(n => live.has(n.id) && isLive(n.id))
    tabs.mark('own', arrived ? 'nouveau fichier reçu' : '', arrived && h('i', {className: 'new-dot'}))
    tabs.mark('live', showing ? 'un fichier en direct' : '', showing && h('small', {className: 'live'}, 'en direct'))
    tabs.panel('own').replaceChildren(...[
      h('div', {className: 'panel-tools'},
        addButton(e => menu(e.currentTarget, adding()), 'Créer ou importer des notebooks, des fichiers et des répertoires'),
        h('span', {className: 'note'}, mine.length ? `${mine.length} fichier${mine.length > 1 ? 's' : ''}` : 'Aucun fichier'),
        mine.length + archives.length > 0 && iconButton('download', 'Télécharger mes fichiers…', downloadMine)),
      environment && h('p', {className: 'hint'}, environment),
      ...[...folders(), null].map(drawFolder),
      archives.length > 0 && h('section', {className: 'archives'}, h('h3', {}, 'Archives'), archives.map(n => h('div', {className: 'own'}, item('own/' + n.id, n.title, () => show('own', n.id)), moreButton(n.title, () => openItems('own', n)))))
    ].filter(Boolean))
    tabs.panel('live').replaceChildren(...live.size
      ? [panelHead('En lecture seule', 'Télécharger les fichiers du formateur…', downloadLive),
        ...me.live.filter(n => live.has(n.id)).map(n => h('div', {className: 'own'}, item('live/' + n.id, n.title, () => show('live', n.id),
          isLive(n.id) ? h('small', {className: 'live'}, 'en direct') : h('small', {}, 'copie'), lock()), moreButton(n.title, () => openItems('live', n))))]
      : [h('p', {className: 'hint'}, 'Les fichiers que votre formateur montre en direct apparaîtront ici.')])
    if (focus) [...sidebar.querySelectorAll('[data-focus]')].find(b => b.dataset.focus === focus)?.focus()
  }

  const help = h('button', {className: 'help', onclick: () => {
    const [kind, nb] = (workspace.key ?? '').split('/')
    hand = hand ? null : {[kind === 'live' ? 'live' : 'nb']: nb}
    tellHand()
    draw()
  }})
  const evaluate = h('button', {hidden: true, onclick: () => show('own', evaluation().id)}, 'Évaluer la formation')
  await Promise.all([blobs.ready, ...me.notebooks.map(n => openOwn(n)), ...me.live.map(openLive)])
  await adoptOldFiles()
  setOpened()
  const page = h('div', {className: 'layout'},
    topBar('', [sidebarToggle(), brand(), heading], [nameTag, state], [evaluate, help]),
    sidebar, sidebarResizer(sidebar), workspace.el)

  // Au rechargement, ou accepté à nouveau, il retrouve la page comme il l'a laissée.
  let started = false
  const screen = screenMemory('learner/' + id, () => started && me.admitted && {...tabs.where(), file: workspace.where(), collapsed: [...collapsed]})
  /** Rouvre le dernier fichier ; faux s'il n'y en a pas, ou s'il n'existe plus. */
  function reopen(file) {
    const [kind, nb] = file?.key.split('/') ?? []
    if (!(kind === 'own' ? own : live).has(nb)) return false
    workspace.resume = {...file, auto: true}
    show(kind, nb)
    return true
  }

  /** Ouvre l'espace de l'apprenant, une fois accepté. */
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
      environment = done < total ? `Téléchargement de Python : ${done} sur ${total}`
        : failed ? 'Python est incomplet. Le reste sera téléchargé au premier usage.' : ''
      draw()
    }).catch(e => console.warn('préchargement', e))
  }

  if (me.admitted) enter(), sendList()
  else app.replaceChildren(waiting), draw()
}
