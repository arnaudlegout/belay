import {openStore} from './store.js'
import {h, download} from './dom.js'
import {openLink} from './link.js'
import {Kernel} from './kernel.js'
import {Workspace} from './workspace.js'
import {cellsOf, fileName, isPlain, isText, loadIpynb, makeCell, newId, contentOf, digest, readDocument, keepExtension, textOf, toIpynb} from './notebook.js'
import {preload} from './preload.js'
import {Blobs, FileTree, MAX_FILE, hashOf, notebookPath, pathIn, placeOf, sizeText} from './files.js'
import {HIDDEN, addButton, addItems, askFiles, askNew, askWhere, choose, editInPlace, icon, iconButton, lock, logo, menu, pickFiles, renameOnClick, sidebarToggle, sidebarResizer, sideTabs, topBar, whilePressed} from './ui.js'
import {fileSafe, unique, zip} from './zip.js'
import {relays, turn} from './config.js'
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
  me.live ??= [] // copies des notebooks montrés en direct : [{id, title}]
  me.files ??= [] // données reçues, ou importées par l'apprenant (mine) : [{id, name, folder, hash, size, mine}]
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
  const live = new Map() // notebooks du prof : une copie en lecture seule, gardée après la formation
  let following = new Set() // ceux qu'il montre en ce moment
  let connected = false, welcomed = false, refused = false, removed = false, blocked = false
  let returning = false // retiré depuis l'ouverture de la page : il peut redemander l'accès d'un clic
  let hand = null // demande d'aide en cours : {nb} pour un de ses notebooks, {live} pour un notebook du formateur
  let focused = null, catalog = new Map(), environment = ''

  const pathOf = n => notebookPath(n.folder, n.title, own.get(n.id).doc)
  const blobs = new Blobs('learner/' + id)
  const tree = new FileTree('learner/' + id, blobs, {
    course: () => me.files.map(f => ({path: pathIn(f.folder, f.name), hash: f.hash, file: f.mine && f, free: f.mine})),
    notebooks: () => me.notebooks.filter(n => !n.archived && !n.evaluation && own.has(n.id)).map(n => ({path: pathOf(n), doc: own.get(n.id).doc, file: n, free: !n.source && !own.get(n.id).kernel.running})),
    create: createdByPython,
    remove: list => erase(list),
    onChange: () => {
      for (const f of me.files) if (f.mine) received.add(f.hash)
      save()
      sendList()
      draw()
      tidyFiles()
    }
  })
  const tidyFiles = () => blobs.keepOnly(new Set([...me.files.map(f => f.hash), ...tree.hashes()])).catch(e => console.warn('fichiers', e))
  const received = new Set() // empreintes déjà sur cette machine
  let expected = null

  /** Réclame les données manquantes, l'une après l'autre. */
  async function fetchFiles() {
    if (expected || !welcomed) return
    for (const f of me.files) {
      if (f.mine || received.has(f.hash)) continue
      if (await blobs.has(f.hash)) {
        received.add(f.hash)
        continue
      }
      if (expected || !welcomed) return
      expected = f.hash
      toTeacher({t: 'want-file', hash: f.hash})
      break
    }
    draw()
  }

  async function onFile(bytes, hash) {
    if (hash !== expected || (await hashOf(bytes)) !== hash) return
    await blobs.put(bytes)
    received.add(hash)
    expected = null
    fetchFiles()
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
    onControl: (m, uid) => onControl(m, uid).catch(e => console.error(e)),
    onError(e) {
      console.warn('belay room', e)
      if (e.code === 'peer-connect-failed' && !connected) (blocked = true), draw()
    }
  })
  const {userId} = await link.room.getSelf()
  const hello = () => link.sendControl({t: 'hello', name: me.name, admitted: me.admitted}, teacher)
  function askAgain() {
    removed = refused = false
    if (connected) hello()
    draw()
  }
  const toTeacher = m => connected && welcomed && link.sendControl(m, teacher)
  const sendList = () => toTeacher({t: 'notebooks', list: me.notebooks.filter(n => !n.archived).map(({id, source, title, folder}) => ({id, source, title, folder, text: own.has(id) && isText(own.get(id).doc)}))})
  /** Ce que le formateur ne voit pas par les notebooks : les données, dont celles du formateur que Python a modifiées. Il reçoit la liste, et demande le contenu d'un clic. */
  const otherFiles = () => [...new Map([...me.files.filter(f => f.mine && received.has(f.hash)).map(f => ({path: pathIn(f.folder, f.name), hash: f.hash, size: f.size})),
    ...tree.local.map(({path, hash, size}) => ({path, hash, size}))].map(f => [f.path, f])).values()].slice(0, 500)
  let told = '[]' // dernière liste envoyée
  function tellFiles() {
    const list = otherFiles(), text = JSON.stringify(list)
    if (!welcomed || text === told) return
    told = text
    toTeacher({t: 'files', list})
  }
  async function giveFile(hash) {
    const bytes = otherFiles().some(f => f.hash === hash) && await blobs.get(hash)
    if (bytes) link.sendFile(bytes, hash, teacher)
    else toTeacher({t: 'no-file', hash})
  }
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
    if (m.t === 'welcome') {
      welcomed = true
      told = '[]'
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
    }
    if (m.t === 'manifest') {
      catalog = new Map(m.given.map((g, order) => [g.source, {title: g.title, folder: g.folder, order, evaluation: Boolean(g.evaluation)}]))
      followFolders(m)
      const mine = me.files.filter(f => f.mine)
      const updated = new Map([...me.files.filter(f => !f.mine && !m.withdrawn.includes(f.id)), ...m.files].map(f => [pathIn(f.folder, f.name), f]))
      const moved = new Set(m.files.map(f => f.id))
      for (const f of m.files) for (const old of me.files) if (old.id === f.id) tree.move(pathIn(old.folder, old.name), pathIn(f.folder, f.name))
      me.files = [...[...updated.values()].filter(f => !moved.has(f.id) || m.files.includes(f)), ...mine]
      arrange()
      await tree.adopt() // une donnée retirée, mais modifiée ici, reste à l'apprenant
      await tidyFiles()
      fetchFiles()
      for (const source of m.withdrawn) await archive(current(source), 'retiré')
      // On ne demande que ce qui manque ou que le formateur a choisi de remettre à jour.
      for (const g of m.given) if (!(current(g.source)?.version >= g.version)) toTeacher({t: 'want', source: g.source})
      sendList()
    }
    if (m.t === 'give') await receive(m)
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
      if (m.t === 'restart') nb.kernel.restart('Python redémarré par le formateur.')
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
    if (!isText(doc) && !cellsOf(doc).length) fill?.(doc)
    if (!isText(doc) && !cellsOf(doc).length) cellsOf(doc).insert(0, [makeCell()])
    const nb = {doc, erase, status: {status: 'off'}}
    nb.kernel = new Kernel(doc, (status, detail) => {
      nb.status = {status, detail}
      workspace.setStatus('own/' + n.id, nb.status)
      toTeacher({t: 'status', nb: n.id, status, detail})
    }, {tree, cwd: () => pathIn(me.notebooks.find(x => x.id === n.id)?.folder), path: () => pathOf(me.notebooks.find(x => x.id === n.id))})
    nb.share = link.share(`u/${userId}/${n.id}`, doc, {peers: () => (welcomed ? [teacher] : []), canWrite: uid => uid === teacher})
    introduce(nb)
    own.set(n.id, nb)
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
    for (const x of [...me.notebooks.filter(n => !n.source && !n.archived), ...me.files.filter(f => f.mine)]) x.folder = follow(x.folder ?? null)
    me.made = [...new Set(me.made.map(follow).filter(Boolean))]
    for (const [from, to] of closest) tree.move(pathIn(from), pathIn(to))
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
    const given = new Set([...me.notebooks.filter(n => n.source && !n.archived && !n.evaluation && own.has(n.id)).map(pathOf), ...me.files.filter(f => !f.mine).map(f => pathIn(f.folder, f.name))].map(p => p.toLowerCase()))
    for (const n of me.notebooks) if (!n.source && !n.archived && own.has(n.id) && given.has(pathOf(n).toLowerCase())) {
      n.title = tree.freeTitle(n.folder, n.title, own.get(n.id).doc)
      workspace.rename('own/' + n.id, n.title)
    }
    for (const f of me.files) if (f.mine && given.has(pathIn(f.folder, f.name).toLowerCase())) f.name = tree.freeName(f.folder, f.name)
    save()
  }

  /** Met de côté un notebook retiré ou remplacé ; s'il n'a jamais été modifié, il n'y a rien à garder. */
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
      n.title += ` (${reason})`
    }
    save()
  }

  /** Le formateur l'a retiré : la page se ferme, mais rien n'est effacé. Accepté à nouveau, il retrouve tout dans le même état. */
  function leave() {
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
    await archive(old, `version ${old?.version}`)
    receiving.delete(nbId)
    arrange()
    sendList()
    if (!n.evaluation) {
      n.unread = true
      if (tabs.current !== 'own') arrived = true
      save()
    }
    if (wasOpen || (!workspace.key && !n.evaluation)) show('own', nbId)
  }

  async function openLive({id: key}) {
    const {doc, erase} = await openStore(`belay/${id}/live/${key}`)
    live.set(key, {doc, erase, share: link.share('live/' + key, doc, {peers: () => (welcomed ? [teacher] : []), canWrite: uid => uid === teacher})})
  }

  // Une copie n'est effacée que si le formateur la retire ; s'il arrête le direct, elle reste telle quelle.
  let settingLive = Promise.resolve()
  async function setLive({list, withdrawn = []}) {
    for (const key of withdrawn.filter(key => live.has(key))) {
      const nb = live.get(key)
      if (workspace.key === 'live/' + key) workspace.empty(h('p', {}, 'Le formateur a retiré ce notebook.'))
      nb.share.close()
      live.delete(key)
      await nb.erase()
    }
    following = new Set(list.map(n => n.id))
    me.live = [...list.map(({id, title}) => ({id, title})), ...me.live.filter(n => !following.has(n.id) && !withdrawn.includes(n.id))]
    save()
    for (const n of list) {
      if (!live.has(n.id)) await openLive(n)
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

  /** Un fichier écrit par Python se range là où il l'a écrit, comme s'il venait du bouton « Ajouter ». */
  async function createdByPython(path, {content, hash, size}) {
    const {folder, name} = placeOf(path)
    makeFolder(folder)
    if (content) await add(content.cells ? name.replace(/\.ipynb$/i, '') : name, folder, content)
    else me.files.push({id: newId(), name, folder, hash, size, mine: true, made: true})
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
    for (const file of files.filter(f => !nameOf(f).split('/').some(part => HIDDEN.test(part))).sort((a, b) => byName(nameOf(a), nameOf(b)))) {
      if (file.size > MAX_FILE) {
        failed.push(`${file.name} (plus de ${sizeText(MAX_FILE)})`)
        continue
      }
      const place = [into, ...nameOf(file).split('/').slice(0, -1)].filter(Boolean).join('/') || null
      const path = pathIn(place, file.name)
      let nb = null, content
      try {
        if (/\.(ipynb|py)$/i.test(file.name)) nb = await readDocument(file)
        if (nb) loadIpynb(content = new Y.Doc(), nb)
      } catch (err) {
        failed.push(`${file.name} (${err.message})`)
        continue
      }
      makeFolder(place)
      if (nb) {
        const same = tree.notebooks().find(n => n.path === path)
        if (same && contentOf(same.doc) === contentOf(content)) continue
        const free = tree.freeName(place, file.name)
        added.push(await add(isPlain(content) ? free : free.replace(/\.ipynb$/i, ''), place, nb))
      } else {
        const bytes = await file.arrayBuffer(), hash = await hashOf(bytes)
        if (tree.current().get(path) === hash) continue
        me.files.push({id: newId(), name: tree.freeName(place, file.name), folder: place, hash, size: file.size, mine: true})
        save()
        await blobs.put(bytes)
        received.add(hash)
      }
    }
    save()
    sendList()
    draw()
    if (failed.length) alert(`Fichiers non importés : ${failed.join(', ')}.`)
    if (added.length) show('own', added[0].id)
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
  const asFile = doc => (isPlain(doc) ? textOf(doc).toString() : JSON.stringify(toIpynb(doc), null, 1))
  /** Propose des fichiers, tous cochés et rangés par répertoire, puis réunit la sélection dans un zip. files : [{path, hint, load}] */
  async function offer(name, files, note = '') {
    const items = files.map(({path, hint}, k) => {
      const cut = path.lastIndexOf('/')
      return {id: String(k), label: path.slice(cut + 1), group: cut < 0 ? null : path.slice(0, cut), hint, checked: true}
    })
    const chosen = await choose(`Télécharger : ${name.toLowerCase()}`, 'Télécharger', 'Les fichiers cochés seront réunis dans un fichier zip, avec leurs répertoires.' + note, items)
    if (!chosen?.size) return
    const used = new Set(), content = []
    for (const [k, f] of files.entries()) {
      if (chosen.has(String(k))) content.push({name: unique(used, f.path.split('/').map(fileSafe).join('/')), ...(await f.load())})
    }
    download(fileSafe(`${me.title} - ${name}`) + '.zip', zip(content), 'application/zip')
  }

  /** Notebooks avec leurs sorties, autres fichiers, archives. */
  async function downloadMine() {
    const short = path => path.slice(pathIn().length + 1)
    const files = tree.notebooks().map(({path, doc}) => ({path: short(path), load: () => ({text: asFile(doc)})}))
    let missing = 0
    for (const [path, hash] of tree.current()) {
      if (await blobs.has(hash)) files.push({path: short(path), hint: 'données', load: async () => ({bytes: await blobs.get(hash)})})
      else missing++
    }
    const dirOf = path => path.slice(0, path.lastIndexOf('/') + 1)
    files.sort((a, b) => byName(dirOf(a.path), dirOf(b.path)) || byName(a.path, b.path)) // un répertoire avant ses sous-répertoires
    for (const n of me.notebooks.filter(n => n.archived)) {
      const {doc} = own.get(n.id)
      files.push({path: 'Archives/' + fileName(n.title, doc), load: () => ({text: asFile(doc)})})
    }
    await offer('Mes notebooks', files, missing ? ` ${missing > 1 ? `${missing} fichiers de données ne sont pas encore arrivés` : 'Un fichier de données n’est pas encore arrivé'} : recommencez plus tard pour l’avoir.` : '')
  }

  function downloadLive() {
    const arrived = me.live.map(n => ({title: n.title, doc: live.get(n.id)?.doc})).filter(({doc}) => doc && (isText(doc) || cellsOf(doc).length))
    if (!arrived.length) return alert('Les notebooks du formateur ne sont pas encore arrivés.')
    return offer('Notebooks du formateur', arrived.map(({title, doc}) => ({path: fileName(title, doc), load: () => ({text: asFile(doc)})})))
  }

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

  async function show(kind, nbId) {
    focused = null
    if (kind === 'own') {
      const {doc, kernel, share, status} = own.get(nbId)
      const n = me.notebooks.find(n => n.id === nbId)
      if (n.unread) delete n.unread, save()
      workspace.open({
        key: 'own/' + nbId, title: n.title, context: n.evaluation && !n.archived ? evaluationContext() : 'Mon notebook, enregistré dans ce navigateur. Vous et votre formateur pouvez le modifier.',
        doc, awareness: share.awareness, status, exportable: true, onFocus,
        controls: {run: c => kernel.run(c), interrupt: () => kernel.interrupt(), restart: () => kernel.restart('Python redémarré.'), answer: (c, text) => kernel.answer(c, text), ask: q => kernel.ask(q), files: () => tree.modules(pathIn(n.folder), pathOf(n))}
      })
    } else {
      const {doc, share} = live.get(nbId)
      const {title} = me.live.find(n => n.id === nbId)
      if (!isText(doc) && !cellsOf(doc).length) await Promise.race([new Promise(done => doc.once('update', done)), new Promise(done => setTimeout(done, 3000))])
      if (!live.has(nbId)) return
      if (!isText(doc) && !cellsOf(doc).length) return workspace.empty(h('p', {}, 'Ce notebook du formateur n’est pas encore arrivé. Il s’affichera à votre prochaine connexion avec lui.'))
      workspace.open({key: 'live/' + nbId, title, context: liveContext(nbId), doc, awareness: share.awareness, readOnly: true, exportable: true})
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
  const isMine = name => name !== me.space && !me.notebooks.some(n => n.source && !n.archived && !n.evaluation && within(n.folder, name)) && !me.files.some(f => !f.mine && within(f.folder, name))

  /** id : celui d'un document ou d'une donnée, ou « dir/ » et le nom d'un répertoire. */
  function renameOwn(id) {
    const button = [...sidebar.querySelectorAll('[data-rename]')].find(b => b.dataset.rename === id)
    if (!button || renaming) return
    renaming = true // la barre de gauche n'est pas redessinée pendant la saisie
    const folder = id.startsWith('dir/') ? id.slice(4) : null, n = me.notebooks.find(n => n.id === id), x = n ?? me.files.find(f => f.id === id)
    editInPlace(button, folder ?? n?.title ?? x.name, typed => {
      renaming = false
      const problem = typed && (folder !== null ? renameFolder(folder, cleanPath(typed)) : renameFile(x, n && own.get(id).doc, typed.replaceAll('/', '-')))
      if (problem) alert(problem)
      save()
      sendList()
      draw()
    })
  }

  /** doc : le document, absent pour une donnée. Rend un message si le nom est refusé. */
  function renameFile(x, doc, typed) {
    const name = doc && !isPlain(doc) ? typed : keepExtension(typed, x.title ?? x.name) // l'extension reste, même si on l'oublie
    const path = name => (doc ? notebookPath(x.folder, name, doc) : pathIn(x.folder, name))
    const before = path(doc ? x.title : x.name), after = path(name)
    if (tree.paths().some(p => p !== before && p.toLowerCase() === after.toLowerCase())) return `Le nom « ${name} » est déjà pris dans ce répertoire.`
    if (!doc) return void (x.name = name)
    x.title = name
    workspace.rename('own/' + x.id, name)
  }

  function renameFolder(from, to) {
    if (!to || to === from) return
    if (within(to, from)) return 'Un répertoire ne peut pas être rangé dans lui-même.'
    if (folders().some(f => f.toLowerCase() === to.toLowerCase() && f !== from)) return `Le répertoire « ${to} » existe déjà.`
    const follow = folder => (within(folder, from) ? to + folder.slice(from.length) : folder)
    for (const x of [...me.notebooks.filter(n => !n.source && !n.archived), ...me.files.filter(f => f.mine)]) x.folder = follow(x.folder ?? null)
    me.made = [...new Set([...me.made.map(follow), to])]
  }
  const clickOrRename = renameOnClick(sidebar, renameOwn)
  const HINT = 'Double-cliquer pour renommer'

  /** x : un de ses documents ou une de ses données. */
  function moveOwn(x) {
    const doc = own.get(x.id)?.doc
    const put = folder => {
      if (doc) {
        x.title = tree.freeTitle(folder, x.title, doc) // un même nom y est peut-être déjà
        workspace.rename('own/' + x.id, x.title)
      } else x.name = tree.freeName(folder, x.name)
      x.folder = folder
      save()
      sendList()
      draw()
    }
    const here = x.folder ?? null
    menu(sidebar.querySelector(`[data-more="${x.id}"]`), [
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
    const gone = list.filter(x => own.has(x.id)).map(n => [n, own.get(n.id)])
    me.notebooks = me.notebooks.filter(n => !list.includes(n))
    me.files = me.files.filter(f => !list.includes(f))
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
    const list = [...me.notebooks.filter(n => !n.source && !n.archived), ...me.files.filter(f => f.mine)].filter(x => within(x.folder, name))
    if (list.length && !confirm(`Supprimer le répertoire « ${name} » et tout son contenu ? C’est définitif. Les fichiers de votre disque ne sont pas touchés.`)) return
    me.made = me.made.filter(f => !within(f, name))
    return erase(list)
  }

  const fileActions = x => [
    ['Renommer (F2)', () => renameOwn(x.id)],
    ['Déplacer vers…', () => moveOwn(x)],
    ['Supprimer…', () => confirm(`Supprimer « ${x.title ?? x.name} » ? C’est définitif. Les fichiers de votre disque ne sont pas touchés.`) && erase([x]), true]
  ]
  /** Un élément à lui : renommable sur place, avec son menu « ⋯ ». */
  function mineRow(id, name, button, title, items) {
    button.dataset.rename = id
    button.title = title
    return h('div', {className: 'own'}, button, h('button', {className: 'more', ariaLabel: `Actions : ${name}`, title: 'Actions', 'data-more': id, onclick: e => menu(e.currentTarget, items)}, '⋯'))
  }

  const item = (key, label, onclick, ...extra) =>
    h('button', {className: 'item', 'data-focus': key, ariaCurrent: workspace.key === key ? 'true' : null, onclick}, h('span', {className: 'label'}, label), ...extra)

  const panelHead = (text, label, action) => h('div', {className: 'panel-head'}, h('span', {}, text), action && iconButton('download', label, action))
  const collapsed = new Set()
  /** Ceux du formateur dans son ordre, puis ceux de l'apprenant, chacun après son parent et ses frères. */
  function folders() {
    const shown = [...me.notebooks.filter(n => !n.archived && !n.evaluation), ...me.files], named = list => list.map(x => x.folder).filter(Boolean)
    const names = [...new Set([...named(shown.filter(x => x.source || x.size !== undefined && !x.mine)), ...(me.space ? [me.space] : [])])]
    for (const name of [...new Set([...me.made, ...named(shown)])].sort(byName)) if (!names.includes(name)) {
      const parent = name.slice(0, name.lastIndexOf('/') + 1)
      const after = parent ? names.findLastIndex(x => (x + '/').startsWith(parent)) : -1
      names.splice(after < 0 ? names.length : after + 1, 0, name)
    }
    return names
  }
  function drawFolder(name) {
    const list = me.notebooks.filter(n => !n.archived && !n.evaluation && (n.folder ?? null) === name).map(n => n.source ? item('own/' + n.id, n.title, () => show('own', n.id), n.unread && h('i', {className: 'new-dot', title: 'Nouveau, pas encore ouvert'}))
      : mineRow(n.id, n.title, item('own/' + n.id, n.title, clickOrRename(n.id, () => show('own', n.id))), HINT, fileActions(n)))
    list.push(...me.files.filter(f => (f.folder ?? null) === name).map(f => {
      const changed = !f.mine && tree.local.find(l => l.path === pathIn(f.folder, f.name)) // par son Python
      const fetch = async () => download(f.name.split('/').pop(), await blobs.get((changed || f).hash), 'application/octet-stream')
      const row = h('button', {className: 'item file', 'data-focus': 'data/' + f.id, title: 'Télécharger', disabled: !changed && !received.has(f.hash), onclick: fetch},
        h('span', {className: 'label'}, f.name), h('small', {}, changed ? `${sizeText(changed.size)}, modifié` : received.has(f.hash) ? sizeText(f.size) : 'en attente'))
      return f.mine ? mineRow(f.id, f.name, row, 'Télécharger (F2 pour renommer)', [['Télécharger', fetch], ...fileActions(f)]) : row
    }))
    if (name === null) return list.length > 0 && h('div', {className: 'folder'}, list)
    const closed = collapsed.has(name), mine = isMine(name), id = 'dir/' + name
    const fold = () => (collapsed.delete(name) || collapsed.add(name), draw())
    const title = h('button', {className: 'item folder-name', 'data-focus': id, ariaExpanded: String(!closed), onclick: mine ? clickOrRename(id, fold, fold) : fold},
      h('span', {className: 'caret'}), icon('folder'), h('span', {className: 'label', title: name}, name))
    return h('div', {className: 'folder'},
      mine ? mineRow(id, name, title, HINT, [...adding(name), '', ['Renommer (F2)', () => renameOwn(id)], ['Supprimer…', () => removeFolder(name), true]]) : h('div', {className: 'own'}, title,
        h('button', {className: 'more', ariaLabel: `Actions : ${name}`, title: 'Ajouter dans ce répertoire', onclick: e => menu(e.currentTarget, adding(name))}, '⋯')),
      !closed && h('div', {className: 'folder-body'}, list.length ? list : h('p', {className: 'hint'}, 'Répertoire vide.')))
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
      : `Prévient votre formateur que vous avez besoin d’aide${shown ? ` sur le notebook ouvert, « ${shown.title} »` : ''}. Il pourra l’ouvrir directement.`
    help.disabled = !welcomed
    evaluate.hidden = !evaluation()
    tellFiles()
    if (renaming || pressing()) return
    const focus = sidebar.contains(document.activeElement) && document.activeElement.dataset.focus
    const mine = me.notebooks.filter(n => !n.archived && !n.evaluation), archives = me.notebooks.filter(n => n.archived)
    const showing = me.live.some(n => live.has(n.id) && isLive(n.id))
    tabs.mark('own', arrived ? 'nouveau notebook reçu' : '', arrived && h('i', {className: 'new-dot'}))
    tabs.mark('live', showing ? 'un notebook en direct' : '', showing && h('small', {className: 'live'}, 'en direct'))
    tabs.panel('own').replaceChildren(...[
      h('div', {className: 'panel-tools'},
        addButton(e => menu(e.currentTarget, adding()), 'Créer ou importer des notebooks, des fichiers et des répertoires'),
        h('span', {className: 'note'}, mine.length ? `${mine.length} ${mine.some(n => isPlain(own.get(n.id).doc)) ? 'fichier' : 'notebook'}${mine.length > 1 ? 's' : ''}` : 'Aucun notebook'),
        mine.length + archives.length + me.files.length > 0 && iconButton('download', 'Télécharger mes notebooks…', downloadMine)),
      environment && h('p', {className: 'hint'}, environment),
      ...[...folders(), null].map(drawFolder),
      archives.length > 0 && h('section', {className: 'archives'}, h('h3', {}, 'Archives'), archives.map(n => item('own/' + n.id, n.title, () => show('own', n.id))))
    ].filter(Boolean))
    tabs.panel('live').replaceChildren(...live.size
      ? [panelHead('En lecture seule', 'Télécharger les notebooks du formateur…', downloadLive),
        ...me.live.filter(n => live.has(n.id)).map(n => item('live/' + n.id, n.title, () => show('live', n.id),
          isLive(n.id) ? h('small', {className: 'live'}, 'en direct') : h('small', {}, 'copie'), lock()))]
      : [h('p', {className: 'hint'}, 'Les notebooks que votre formateur montre en direct apparaîtront ici.')])
    if (focus) [...sidebar.querySelectorAll('[data-focus]')].find(b => b.dataset.focus === focus)?.focus()
  }

  const help = h('button', {className: 'help', onclick: () => {
    const [kind, nb] = (workspace.key ?? '').split('/')
    hand = hand ? null : {[kind === 'live' ? 'live' : 'nb']: nb}
    tellHand()
    draw()
  }})
  const evaluate = h('button', {hidden: true, onclick: () => show('own', evaluation().id)}, 'Évaluer la formation')
  for (const n of me.notebooks) await openOwn(n)
  for (const n of me.live) await openLive(n)
  const page = h('div', {className: 'layout'},
    topBar('', [sidebarToggle(), brand(), heading], [nameTag, state], [evaluate, help]),
    sidebar, sidebarResizer(sidebar), workspace.el)

  /** Ouvre l'espace de l'apprenant, une fois accepté. */
  function enter() {
    returning = false
    app.replaceChildren(page)
    const first = me.notebooks.find(n => !n.archived && !n.evaluation)
    if (first) show('own', first.id)
    else greet()
    draw()
    preload((done, total, failed) => {
      environment = done < total ? `Téléchargement de Python : ${done} sur ${total}`
        : failed ? 'Python est incomplet. Le reste sera téléchargé au premier usage.' : ''
      draw()
    }).catch(e => console.warn('préchargement', e))
  }

  for (const f of me.files) if (await blobs.has(f.hash)) received.add(f.hash)
  await tree.adopt()
  if (me.admitted) enter(), sendList()
  else app.replaceChildren(waiting), draw()
}
