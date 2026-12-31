import {Y, IndexeddbPersistence, importUserIdentity} from '../vendor/belay-vendor.js'
import {h, download} from './dom.js'
import {menu, askName, choose, pickFiles, editInPlace} from './ui.js'
import {openLink, relaysDown} from './link.js'
import {Kernel} from './kernel.js'
import {Workspace} from './workspace.js'
import {Overview} from './overview.js'
import {cellsOf, makeCell, loadIpynb, replaceIpynb, toIpynb, hasError, newId, contentOf} from './notebook.js'
import {relays, turn} from './config.js'

const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`
const byName = new Intl.Collator('fr', {numeric: true}).compare

export async function startTeacher(app, session) {
  session.withdrawn ??= []
  session.folders ??= [] // [{id, name, path, collapsed}] ; path : répertoire d'origine sur le disque
  const save = () => (localStorage['belay:prof:' + session.id] = JSON.stringify(session))
  const workspace = new Workspace()
  const sidebar = h('nav', {className: 'sidebar', ariaLabel: 'Notebooks et apprenants'})
  const notice = h('p', {className: 'notice', hidden: true, role: 'status'})
  const own = new Map() // id -> {doc, store, sent, kernel, share, status, modified}
  const remote = new Map() // `${uid}/${nb}` -> {doc, share, status}
  let overview = null, overviewSource = null
  const online = new Set()
  const waiting = new Map() // uid -> nom
  const presence = new Map() // uid -> {hand, nb, cell}
  const expanded = new Set() // apprenants dont on affiche tous les notebooks

  const identity = await importUserIdentity(session.key)
  const accepted = uid => Object.hasOwn(session.learners, uid)
  const present = () => [...online].filter(accepted)
  const inFolder = id => session.notebooks.filter(n => (n.folder ?? null) === id)
  const folderName = id => session.folders.find(f => f.id === id)?.name ?? null
  /** Notebooks dans l'ordre affiché : répertoire par répertoire, puis ceux qui n'en ont pas. */
  const ordered = () => [...session.folders.map(f => f.id), null].flatMap(inFolder)

  async function openDoc(name) {
    const doc = new Y.Doc()
    const store = new IndexeddbPersistence(`belay/${session.id}/${name}`, doc)
    await store.whenSynced
    return {doc, store}
  }

  // --- liaison ---
  const link = openLink({
    session: session.id, secret: session.secret, identity, passive: false, relays, turn,
    accept: () => true, // filtré message par message ci-dessous
    onJoin() {},
    onLeave(uid) {
      online.delete(uid)
      waiting.delete(uid)
      presence.delete(uid)
      for (const [key, r] of remote) if (key.startsWith(uid + '/')) {
        r.share.forgetCursors()
        r.status = {status: 'off', detail: 'Apprenant déconnecté'}
        workspace.setStatus('u/' + key, r.status)
      }
      draw()
    },
    onControl,
    onError(e) {
      console.warn('belay room', e)
      if (e.code === 'peer-connect-failed') showNotice('La connexion directe avec un apprenant a échoué, Belay réessaie. S’il est derrière la même box que vous, c’est une limite des navigateurs (voir le README). Sinon, son réseau bloque sans doute ce type de connexion.')
      if (e.code === 'relay-failed' && relaysDown()) showNotice('Aucun relais de mise en relation ne répond. Vérifiez votre connexion.')
    }
  })
  const {userId} = await link.room.getSelf()
  const invite = `${location.origin}${location.pathname}#j=${session.id}.${session.secret}.${userId}`

  let noticeTimer
  function showNotice(text, seconds) {
    clearTimeout(noticeTimer)
    notice.textContent = text
    notice.hidden = false
    if (seconds) noticeTimer = setTimeout(() => (notice.hidden = true), seconds * 1000)
  }

  function onControl(m, uid) {
    if (m?.t === 'hello') {
      online.add(uid)
      notice.hidden = true
      if (accepted(uid)) welcome(uid)
      else waiting.set(uid, String(m.name).slice(0, 60) || 'Sans nom')
      return draw()
    }
    if (!accepted(uid)) return
    if (m.t === 'notebooks') return receiveList(uid, m.list)
    if (m.t === 'want') return give(m.source, uid)
    if (m.t === 'status') {
      const key = `${uid}/${m.nb}`
      const r = remote.get(key)
      if (r) workspace.setStatus('u/' + key, (r.status = {status: String(m.status), detail: String(m.detail ?? '')}))
      return
    }
    const p = presence.get(uid) ?? {}
    if (m.t === 'hand') presence.set(uid, {...p, hand: Boolean(m.up)})
    if (m.t === 'where') {
      presence.set(uid, {...p, nb: m.nb, cell: m.cell})
      // On suit d'office le notebook sur lequel il travaille ; les autres s'ouvrent à la demande.
      if (session.learners[uid].notebooks.some(n => n.id === m.nb)) openRemote(uid, m.nb).then(draw)
    }
    draw()
  }

  function welcome(uid) {
    link.sendControl({t: 'welcome', title: session.title}, uid)
    sendManifest(uid)
    sendLive(uid)
  }

  function admit(uid) {
    session.learners[uid] = {name: waiting.get(uid), notebooks: []}
    waiting.delete(uid)
    save()
    welcome(uid)
    draw()
  }

  function refuse(uid) {
    waiting.delete(uid)
    link.sendControl({t: 'refused'}, uid)
    draw()
  }

  const sendLive = target =>
    link.sendControl({t: 'live', list: ordered().filter(n => n.live).map(({id, title}) => ({id, title}))}, target)

  // Le manifeste porte aussi les noms et le rangement ; le contenu n'est envoyé que s'il est réclamé.
  const sendManifest = target => link.sendControl({
    t: 'manifest',
    given: ordered().filter(n => n.version).map(n => ({source: n.id, version: n.version, title: n.title, folder: folderName(n.folder)})),
    withdrawn: session.withdrawn
  }, target)

  // Les apprenants reçoivent la version figée au moment de l'envoi, jamais les retouches en cours.
  function give(source, uid) {
    const n = session.notebooks.find(n => n.id === source)
    if (!n?.version) return
    const {ipynb} = JSON.parse(own.get(n.id).sent.get('snapshot'))
    link.sendControl({t: 'give', source, version: n.version, title: n.title, ipynb}, uid)
  }

  // --- distribution, toujours à la demande du formateur ---
  function push(list) {
    for (const n of list) {
      const nb = own.get(n.id)
      nb.sent.doc.transact(() => {
        nb.sent.set('snapshot', JSON.stringify({ipynb: toIpynb(nb.doc, {keepOutputs: false})}))
        nb.sent.set('content', contentOf(nb.doc))
      })
      // L'horodatage reste croissant même si la clé a été reprise sur un autre ordinateur.
      n.version = Date.now()
      n.reserved = false
      nb.modified = false
      session.withdrawn = session.withdrawn.filter(id => id !== n.id)
    }
    changed()
  }

  /** Enregistre et annonce noms, rangement et versions. */
  function changed() {
    save()
    present().forEach(sendManifest)
    present().forEach(sendLive)
    draw()
  }

  function withdraw(list) {
    for (const n of list.filter(n => n.version)) {
      n.version = null
      session.withdrawn.push(n.id)
    }
  }

  const archiveNote = 'Ce que les apprenants ont modifié restera dans leurs archives.'
  function askWithdraw(list, what) {
    if (!confirm(`Retirer ${what} chez tous les apprenants ? ${archiveNote}`)) return
    withdraw(list)
    changed()
  }

  function remove(list, what) {
    const given = list.some(n => n.version)
    if (list.length && !confirm(`Supprimer ${what} de cette formation ? Les fichiers de votre disque ne sont pas touchés.${given ? ` ${archiveNote}` : ''}`)) return false
    withdraw(list)
    for (const n of list) {
      const nb = own.get(n.id)
      if (workspace.key === 'prof/' + n.id) workspace.empty(h('p', {}, 'Notebook supprimé.'))
      nb.kernel.stop()
      nb.share.close()
      nb.store.clearData()
      nb.sentStore.clearData()
      own.delete(n.id)
    }
    session.notebooks = session.notebooks.filter(n => !list.includes(n))
    changed()
    return true
  }

  const pending = n => !n.reserved && (!n.version || own.get(n.id).modified)

  async function distributeFolder(id) {
    const list = inFolder(id)
    const chosen = await choose('Distribuer aux apprenants', 'Envoyer',
      'Chacun reçoit sa propre copie, sans les sorties. Un notebook décoché reste réservé au formateur, y compris la prochaine fois.',
      list.filter(n => !n.version || own.get(n.id).modified).map(n => ({
        id: n.id, label: n.title, checked: !n.reserved, hint: n.version ? 'modifié depuis l’envoi' : n.reserved ? 'réservé' : 'nouveau'
      })))
    if (!chosen) return
    for (const n of list) if (!n.version) n.reserved = !chosen.has(n.id)
    push(session.notebooks.filter(n => chosen.has(n.id)))
  }

  async function showFolderLive(id) {
    const list = inFolder(id)
    const some = list.some(n => n.live)
    const chosen = await choose('Montrer en direct', 'Appliquer',
      'Les apprenants voient ce que vous tapez dans les notebooks cochés, sans pouvoir les modifier.',
      list.map(n => ({id: n.id, label: n.title, checked: some ? n.live : !n.reserved, hint: n.reserved && 'réservé'})))
    if (!chosen) return
    for (const n of list) n.live = chosen.has(n.id)
    changed()
  }

  // --- notebooks des apprenants ---
  async function receiveList(uid, list) {
    const learner = session.learners[uid]
    learner.notebooks = list.slice(0, 500).map(n => ({id: String(n.id), source: n.source ? String(n.source) : null, title: String(n.title).slice(0, 120)}))
    save()
    for (const {id} of learner.notebooks) if (remote.has(`${uid}/${id}`)) synchronize(uid, id)
    const here = presence.get(uid)?.nb
    if (learner.notebooks.some(n => n.id === here)) await openRemote(uid, here)
    draw()
  }

  function synchronize(uid, id) {
    if (!online.has(uid)) return
    remote.get(`${uid}/${id}`).share.pull(uid)
    link.sendControl({t: 'pull', nb: id}, uid)
  }

  const opening = new Map()
  function openRemote(uid, id) {
    const key = `${uid}/${id}`
    if (!opening.has(key)) opening.set(key, (async () => {
      const {doc} = await openDoc('u/' + key)
      const share = link.share('u/' + key, doc, {peers: () => (online.has(uid) ? [uid] : []), canWrite: from => from === uid})
      share.awareness.setLocalStateField('user', {name: 'Formateur', color: '#b4530a', colorLight: '#b4530a33'})
      const r = {doc, share, status: {status: 'off', detail: online.has(uid) ? '' : 'Apprenant déconnecté'}}
      let timer
      cellsOf(doc).observeDeep(() => (timer ??= setTimeout(() => ((timer = null), draw()), 300)))
      remote.set(key, r)
      synchronize(uid, id)
      return r
    })())
    return opening.get(key)
  }

  // --- notebooks du formateur ---
  async function openOwn(n, fill) {
    const [{doc, store}, sentDoc] = await Promise.all([openDoc('prof/' + n.id), openDoc('sent/' + n.id)])
    const sent = sentDoc.doc.getMap('sent')
    fill?.(doc)
    if (!cellsOf(doc).length) cellsOf(doc).insert(0, [makeCell()])
    const isModified = () => Boolean(n.version) && sent.get('content') !== contentOf(doc)
    const nb = {doc, store, sent, sentStore: sentDoc.store, status: {status: 'off'}, modified: isModified()}
    let timer
    cellsOf(doc).observeDeep(() => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const modified = isModified()
        if (modified !== nb.modified) (nb.modified = modified), draw()
      }, 400)
    })
    nb.kernel = new Kernel(doc, (status, detail) => workspace.setStatus('prof/' + n.id, (nb.status = {status, detail})))
    nb.share = link.share('live/' + n.id, doc, {peers: () => (n.live ? present() : []), canWrite: () => false})
    nb.share.awareness.setLocalStateField('user', {name: 'Formateur', color: '#b4530a', colorLight: '#b4530a33'})
    own.set(n.id, nb)
  }

  async function add(title, folder, fill) {
    const n = {id: newId(), title, folder, live: false, version: null, reserved: false}
    await openOwn(n, fill)
    session.notebooks.push(n)
    return n
  }

  function makeFolder(name, path = null) {
    const f = {id: newId(), name, path, collapsed: false}
    session.folders.push(f)
    session.folders.sort((a, b) => byName(a.name, b.name))
    return f
  }

  /** target : id du répertoire d'accueil, ou undefined pour recréer l'arborescence du répertoire choisi. */
  async function importFiles(files, target) {
    const nameOf = f => f.webkitRelativePath || f.name
    const visible = files.filter(f => !nameOf(f).split('/').some(part => part.startsWith('.')))
    const notebooks = visible.filter(f => /\.ipynb$/i.test(f.name)).sort((a, b) => byName(nameOf(a), nameOf(b)))
    if (!files.length) return
    const added = [], differing = [], failed = []
    let unchanged = 0
    for (const file of notebooks) {
      const content = new Y.Doc()
      let nb
      try {
        nb = JSON.parse(await file.text())
        loadIpynb(content, nb)
      } catch (err) {
        failed.push(`${file.name} (${err.message})`)
        continue
      }
      let folder = target
      if (target === undefined) {
        const path = nameOf(file).split('/').slice(0, -1).join('/')
        // Un répertoire renommé dans Belay reste relié à son répertoire d'origine.
        folder = (session.folders.find(f => f.path === path) ?? session.folders.find(f => f.name === path) ?? makeFolder(path, path)).id
      }
      const title = file.name.replace(/\.ipynb$/i, '')
      const same = inFolder(folder).find(n => (n.file ?? n.title) === title)
      if (!same) {
        const n = await add(title, folder, doc => loadIpynb(doc, nb))
        n.file = title // un notebook renommé dans Belay reste relié à son fichier d'origine
        added.push(n)
      }
      else if (contentOf(own.get(same.id).doc) === contentOf(content)) unchanged++
      else differing.push([same, nb])
    }
    const list = differing.map(([n]) => `- ${n.title}`).join('\n')
    const replace = differing.length > 0 &&
      confirm(`Ces notebooks existent déjà avec un contenu différent :\n${list}\n\nLes remplacer par la version du disque ? Annuler les garde tels quels.`)
    if (replace) for (const [n, nb] of differing) replaceIpynb(own.get(n.id).doc, nb)
    changed()
    const others = visible.length - notebooks.length
    showNotice([
      added.length > 0 && `${plural(added.length, 'notebook')} ajouté${added.length > 1 ? 's' : ''}`,
      replace && `${plural(differing.length, 'notebook')} remplacé${differing.length > 1 ? 's' : ''}`,
      unchanged > 0 && `${plural(unchanged, 'notebook')} déjà à jour`,
      failed.length > 0 && `illisible : ${failed.join(', ')}`,
      others > 0 && `${plural(others, 'fichier')} laissé${others > 1 ? 's' : ''} de côté, car Belay n’importe que les .ipynb`,
      !notebooks.length && !others && 'aucun notebook trouvé'
    ].filter(Boolean).join(' ; ').replace(/^./, c => c.toUpperCase()) + '.', failed.length || others ? 0 : 8)
    if (added.length) show('prof', added[0].id)
  }

  async function newNotebook(folder) {
    const title = await askName('Nom du notebook', `Notebook ${inFolder(folder).length + 1}`, 'Créer')
    if (!title) return
    const n = await add(title, folder)
    save()
    show('prof', n.id)
  }

  async function newFolder() {
    const name = await askName('Nom du répertoire', '', 'Créer')
    if (!name) return
    const f = makeFolder(name)
    changed()
    return f
  }

  // --- menus ---
  const addMenu = e => menu(e.currentTarget, [
    ['Importer un répertoire…', async () => importFiles(await pickFiles({directory: true}))],
    ['Importer des fichiers…', async () => importFiles(await pickFiles(), null)],
    ['Nouveau répertoire…', newFolder],
    ['Nouveau notebook…', () => newNotebook(null)]
  ])

  const folderMenu = (e, f) => {
    const list = inFolder(f.id)
    menu(e.currentTarget, [
      ['Importer des fichiers ici…', async () => importFiles(await pickFiles(), f.id)],
      ['Nouveau notebook ici…', () => newNotebook(f.id)],
      ['Renommer (F2)', () => rename(f.id)],
      list.some(n => n.version) && ['Retirer chez les apprenants', () => askWithdraw(list, `tout le répertoire « ${f.name} »`), true],
      ['Supprimer…', () => {
        if (remove(list, `le répertoire « ${f.name} » et ses ${list.length} notebooks`) === false) return
        session.folders = session.folders.filter(x => x !== f)
        changed()
      }, true]
    ])
  }

  async function move(n) {
    const button = document.querySelector(`[data-more="${n.id}"]`)
    menu(button, [
      ...session.folders.filter(f => f.id !== n.folder).map(f => [f.name, () => ((n.folder = f.id), changed())]),
      (n.folder ?? null) !== null && ['Sans répertoire', () => ((n.folder = null), changed())],
      ['Nouveau répertoire…', async () => {
        const f = await newFolder()
        if (f) (n.folder = f.id), changed()
      }]
    ])
  }

  const notebookMenu = (e, n) => menu(e.currentTarget, [
    n.version && ['Voir chez tous', () => showOverview(n.id)],
    (!n.version || own.get(n.id).modified) && [n.version ? 'Mettre à jour chez les apprenants' : 'Distribuer', () => push([n])],
    [n.live ? 'Ne plus montrer en direct' : 'Montrer en direct', () => ((n.live = !n.live), changed())],
    ['Renommer (F2)', () => rename(n.id)],
    ['Déplacer vers…', () => move(n)],
    n.version && ['Retirer chez les apprenants', () => askWithdraw([n], `« ${n.title} »`), true],
    ['Supprimer…', () => remove([n], `« ${n.title} »`), true]
  ])

  // --- renommage sur place : double-clic, F2 ou menu ---
  let renaming = false
  function rename(id) {
    const folder = session.folders.find(f => f.id === id)
    const n = session.notebooks.find(n => n.id === id)
    const button = sidebar.querySelector(`[data-rename="${id}"]`)
    if (!button || renaming) return
    renaming = true // la barre latérale n'est pas redessinée pendant la saisie
    editInPlace(button, folder?.name ?? n.title, name => {
      renaming = false
      const taken = name && (folder ? session.folders.some(f => f !== folder && f.name === name) : inFolder(n.folder ?? null).some(x => x !== n && x.title === name))
      if (taken) showNotice(`Le nom « ${name} » est déjà pris${folder ? '' : ' dans ce répertoire'}.`, 8)
      if (!name || taken) return draw()
      if (folder) {
        folder.name = name
        session.folders.sort((a, b) => byName(a.name, b.name))
      } else {
        n.title = name
        workspace.rename('prof/' + id, name)
      }
      changed()
    })
  }

  // Le premier clic ouvre et redessine la barre : on reconnaît le double-clic nous-mêmes.
  let lastClick = {}
  const clickOrRename = (id, action, undo) => e => {
    const double = e.detail > 0 && lastClick.id === id && e.timeStamp - lastClick.time < 450
    lastClick = double ? {} : {id, time: e.timeStamp}
    if (double) undo?.(), rename(id)
    else action()
  }
  sidebar.addEventListener('keydown', e => {
    const id = e.key === 'F2' && e.target.closest('[data-rename]')?.dataset.rename
    if (id) e.preventDefault(), rename(id)
  })

  // --- affichage ---
  function showOverview(source) {
    overviewSource = source
    if (!overview) {
      const o = new Overview({
        onSwitch: showOverview,
        onOpen: l => show('learner', l.nb, l.uid),
        onBring: src => present().forEach(uid => link.sendControl({t: 'open', source: src}, uid))
      })
      workspace.custom('overview', {el: o.el, destroy: () => (o.destroy(), (overview = null))})
      overview = o
    }
    draw()
  }

  function drawOverview() {
    if (!overview) return
    const learners = Object.entries(session.learners).map(([uid, l]) => {
      const n = l.notebooks.find(n => n.source === overviewSource)
      const p = presence.get(uid)
      const key = n && `${uid}/${n.id}`
      const r = key && remote.get(key)
      if (n && !r) openRemote(uid, n.id).then(draw)
      return {
        uid, name: l.name, online: online.has(uid), hand: p?.hand, key, r, nb: n?.id,
        cell: p?.nb === n?.id ? p?.cell : null,
        elsewhere: p && p.nb !== n?.id ? (l.notebooks.find(x => x.id === p.nb)?.title ?? 'votre notebook en direct') : null
      }
    })
    learners.sort((a, b) => b.online - a.online || byName(a.name, b.name))
    const groups = [...session.folders, {id: null, name: 'Sans répertoire'}]
      .map(f => ({name: f.name, notebooks: inFolder(f.id).filter(n => n.version)})).filter(g => g.notebooks.length)
    overview.update(overviewSource, groups, learners)
  }

  async function show(kind, id, uid) {
    if (kind === 'prof') {
      const n = session.notebooks.find(n => n.id === id)
      const {doc, kernel, share, status} = own.get(id)
      workspace.open({
        key: 'prof/' + id, title: n.title, context: 'Mon notebook', doc, awareness: share.awareness, status, exportable: true,
        controls: {run: c => kernel.run(c), interrupt: () => kernel.interrupt(), restart: () => kernel.restart('Python redémarré.')}
      })
    } else {
      const learner = session.learners[uid]
      const r = await openRemote(uid, id)
      if (!online.has(uid) && !cellsOf(r.doc).length) {
        workspace.empty(h('p', {}, `Ce notebook de ${learner.name} n’a pas encore été consulté. Il s’affichera à sa prochaine connexion.`))
        return draw()
      }
      const order = t => cell => link.sendControl({t, nb: id, ...(typeof cell === 'string' && {cell})}, uid)
      workspace.open({
        key: `u/${uid}/${id}`, title: learner.notebooks.find(n => n.id === id)?.title ?? id, context: `Notebook de ${learner.name}`,
        doc: r.doc, awareness: r.share.awareness, status: r.status, exportable: true,
        controls: {run: order('run'), interrupt: order('interrupt'), restart: order('restart')}
      })
    }
    draw()
  }

  const item = (key, label, onclick, ...extra) =>
    h('button', {className: 'item', 'data-focus': key, ariaCurrent: workspace.key === key ? 'true' : null, onclick}, h('span', {className: 'label', title: label}, label), ...extra)
  const renamable = (id, button) => {
    button.dataset.rename = id
    button.title = 'Double-cliquer pour renommer'
    return button
  }
  const more = (label, onclick, id) => h('button', {className: 'more', ariaLabel: `Actions : ${label}`, title: 'Actions', onclick, 'data-more': id}, '⋯')

  const drawNotebook = n => h('div', {className: 'own'},
    renamable(n.id, item('prof/' + n.id, n.title, clickOrRename(n.id, () => show('prof', n.id)),
      n.live && h('small', {className: 'live'}, 'en direct'),
      n.version ? h('small', {}, own.get(n.id).modified ? 'modifié' : 'distribué') : n.reserved && h('small', {}, 'réservé'))),
    more(n.title, e => notebookMenu(e, n), n.id))

  function drawActions(id) {
    const list = inFolder(id)
    if (!list.length) return h('p', {className: 'hint'}, 'Répertoire vide.')
    const waitingCount = list.filter(pending).length
    const canSend = list.some(n => !n.version || own.get(n.id).modified)
    const live = list.filter(n => n.live).length
    return h('div', {className: 'folder-actions'},
      h('button', {disabled: !canSend, onclick: () => distributeFolder(id)},
        !canSend ? 'Tout est à jour' : !waitingCount ? 'Distribuer les réservés…' : list.some(n => n.version) ? `Mettre à jour (${waitingCount})…` : `Distribuer (${waitingCount})…`),
      h('button', {onclick: () => showFolderLive(id)}, live ? `En direct (${live})…` : 'En direct…'))
  }

  function drawFolder(f) {
    const toggle = () => ((f.collapsed = !f.collapsed), save(), draw())
    return h('div', {className: 'folder'},
    h('div', {className: 'own'},
      renamable(f.id, h('button', {className: 'item folder-name', 'data-focus': f.id, ariaExpanded: String(!f.collapsed), onclick: clickOrRename(f.id, toggle, toggle)},
        h('span', {className: 'caret'}, f.collapsed ? '▸' : '▾'), h('span', {className: 'label', title: f.name}, f.name), h('small', {}, inFolder(f.id).length))),
      more(f.name, e => folderMenu(e, f), f.id)),
    !f.collapsed && h('div', {className: 'folder-body'}, drawActions(f.id), inFolder(f.id).map(drawNotebook)))
  }

  function drawLearner([uid, l]) {
    const p = presence.get(uid)
    const all = expanded.has(uid)
    const here = online.has(uid) ? p?.nb : null
    const open = n => () => show('learner', n.id, uid)
    return h('div', {className: 'learner', 'data-online': String(online.has(uid))},
      h('button', {className: 'item learner-name', ariaExpanded: String(all), title: 'Afficher tous ses notebooks', onclick: () => (all ? expanded.delete(uid) : expanded.add(uid), draw())},
        h('i', {className: 'dot'}), h('span', {className: 'label'}, l.name),
        p?.hand && h('strong', {className: 'hand'}, 'Demande de l’aide'),
        h('span', {className: 'caret'}, all ? '▾' : '▸')),
      l.notebooks.filter(n => all || n.id === here).map(n => {
        const r = remote.get(`${uid}/${n.id}`)
        return item(`u/${uid}/${n.id}`, n.title, open(n), here === n.id && h('small', {}, 'ici'), r && hasError(r.doc) && h('small', {className: 'bad'}, 'erreur'))
      }))
  }

  function draw() {
    drawOverview()
    if (renaming) return
    const focus = sidebar.contains(document.activeElement) && document.activeElement.dataset.focus
    const learners = Object.entries(session.learners).sort(([a, x], [b, y]) => online.has(b) - online.has(a) || byName(x.name, y.name))
    const loose = inFolder(null)
    const firstGiven = ordered().find(n => n.version)
    sidebar.replaceChildren(...[
      waiting.size > 0 && h('section', {className: 'waiting'},
        h('h3', {}, 'Demandent à entrer'),
        [...waiting].map(([uid, name]) => h('div', {className: 'request'},
          h('span', {className: 'label'}, name),
          h('button', {className: 'primary', onclick: () => admit(uid)}, 'Accepter'),
          h('button', {onclick: () => refuse(uid)}, 'Refuser')))),
      h('section', {},
        h('div', {className: 'section-head'}, h('h3', {}, 'Mes notebooks'), h('button', {onclick: addMenu}, 'Ajouter')),
        session.folders.map(drawFolder),
        loose.length > 0 && h('div', {className: 'folder'},
          session.folders.length > 0 && h('p', {className: 'hint'}, 'Sans répertoire'), drawActions(null), loose.map(drawNotebook))),
      h('section', {},
        h('div', {className: 'section-head'}, h('h3', {}, `Apprenants (${present().length} en ligne)`),
          firstGiven && learners.length > 0 && h('button', {
            onclick: () => showOverview(session.notebooks.some(n => n.id === overviewSource && n.version) ? overviewSource : firstGiven.id)
          }, 'Voir tous')),
        !learners.length && h('p', {className: 'hint'}, 'Envoyez le lien d’invitation, puis acceptez chaque arrivée ici.'),
        learners.map(drawLearner))
    ].filter(Boolean))
    if (focus) sidebar.querySelector(`[data-focus="${focus}"]`)?.focus()
  }

  const copy = async e => {
    await navigator.clipboard.writeText(invite)
    e.target.textContent = 'Lien copié'
    setTimeout(() => (e.target.textContent = 'Copier le lien d’invitation'), 2000)
  }
  await Promise.all(session.notebooks.map(n => openOwn(n)))
  document.title = session.title + ' · Belay'
  app.replaceChildren(h('div', {className: 'layout'},
    h('header', {className: 'top'},
      h('a', {href: '#', className: 'brand'}, 'Belay'),
      h('h1', {}, session.title),
      h('span', {className: 'role'}, 'Formateur'),
      h('button', {onclick: () => download(`cle-${session.title}.json`, JSON.stringify(session))}, 'Sauvegarder la clé'),
      h('button', {className: 'primary', onclick: copy, 'data-invite': invite}, 'Copier le lien d’invitation')),
    notice, sidebar, workspace.el))
  const first = ordered()[0]
  if (first) show('prof', first.id)
  else {
    workspace.empty(h('h2', {}, 'Importez vos notebooks'),
      h('p', {}, 'Ils restent dans votre navigateur tant que vous ne les montrez pas ou ne les distribuez pas.'),
      h('button', {className: 'primary', onclick: async () => importFiles(await pickFiles({directory: true}))}, 'Importer un répertoire'))
    draw()
  }
}
