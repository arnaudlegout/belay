import {Y, importUserIdentity} from '../vendor/belay-vendor.js'
import {openStore} from './store.js'
import {h, download} from './dom.js'
import {drawCreated, logo, sidebarToggle, sidebarResizer, sideTabs, icon, menu, askName, choose, pickFiles, editInPlace, iconButton, topBar, HIDDEN} from './ui.js'
import {openLink, relaysDown} from './link.js'
import {Kernel} from './kernel.js'
import {Workspace} from './workspace.js'
import {FOLDERS, notebookTemplate} from './template.js'
import {pickEvaluation} from './setup.js'
import {fileSafe, unique, zip} from './zip.js'
import {backupBox, backupNotice, docNames, follow, touch} from './backup.js'
import {EveryoneBar} from './everyone.js'
import {cellsOf, isText, makeCell, loadIpynb, replaceIpynb, toIpynb, hasError, newId, contentOf} from './notebook.js'
import {Blobs, FileTree, MAX_FILE, notebookPath, pathIn, sizeText} from './files.js'
import {relays, turn} from './config.js'

const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`
const byName = new Intl.Collator('fr', {numeric: true}).compare
const NAME_LENGTH = 60 // d'un apprenant

/** @param setup {files, examples, evaluation} choisis à la création depuis le modèle, sinon undefined */
export async function startTeacher(app, session, setup) {
  session.withdrawn ??= []
  session.unshown ??= [] // notebooks montrés en direct puis retirés : les apprenants effacent leur copie
  session.folders ??= [] // [{id, name, path, collapsed}] ; path : répertoire d'origine sur le disque ; space : les apprenants y créent leurs notebooks
  session.removed ??= [] // apprenants retirés de la formation : leur page se ferme à leur prochaine connexion
  session.files ??= [] // données : [{id, name, folder, hash, size, given, reserved}] ; given : empreinte de la version envoyée
  const save = () => {
    const text = JSON.stringify(session)
    if (localStorage['belay:prof:' + session.id] === text) return
    localStorage['belay:prof:' + session.id] = text
    touch(session.id)
  }
  const workspace = new Workspace()
  const sidebar = h('nav', {className: 'sidebar', ariaLabel: 'Notebooks et apprenants'})
  const tabs = sideTabs(sidebar, 'Barre de gauche', [['notebooks', 'Notebooks'], ['learners', 'Apprenants']])
  const toggle = sidebarToggle()
  const notice = h('p', {className: 'notice', hidden: true, role: 'status'})
  const own = new Map() // id -> {doc, erase, sent, kernel, share, status, modified}
  const remote = new Map() // `${uid}/${nb}` -> {doc, share, status}
  let everyone = null // « Voir chez tous » : {source, uid, nb}, le notebook et l'apprenant affichés
  const online = new Set()
  const waiting = new Map() // uid -> nom
  const left = new Map() // uid -> heure du départ, pour les apprenants partis depuis l'ouverture de la page
  const presence = new Map() // uid -> {hand, about, nb, cell} ; about : le notebook pour lequel il demande de l'aide
  const expanded = new Set() // apprenants dont on affiche tous les notebooks

  const identity = await importUserIdentity(session.key)
  const accepted = uid => Object.hasOwn(session.learners, uid)
  const present = () => [...online].filter(accepted)
  /** Le fichier d'évaluation : distribué comme un notebook, mais absent des répertoires et des listes. */
  const evaluation = () => session.notebooks.find(n => n.evaluation)
  const inFolder = id => session.notebooks.filter(n => !n.evaluation && (n.folder ?? null) === id)
  const folderName = id => session.folders.find(f => f.id === id)?.name ?? null
  /** Notebooks dans l'ordre affiché : répertoire par répertoire, puis ceux qui n'en ont pas. */
  const ordered = () => [...session.folders.map(f => f.id), null].flatMap(inFolder)

  const filesIn = id => session.files.filter(f => (f.folder ?? null) === id)
  /** Un répertoire et ses sous-répertoires. */
  const family = id => {
    const name = folderName(id)
    return new Set(name === null ? [id] : session.folders.filter(f => f.id === id || f.name.startsWith(name + '/')).map(f => f.id))
  }
  const notebooksUnder = id => (ids => ordered().filter(n => ids.has(n.folder ?? null)))(family(id))
  const filesUnder = id => (ids => session.files.filter(f => ids.has(f.folder ?? null)))(family(id))
  /** Nom affiché depuis le répertoire id : « avancé/Exo 9 ». */
  const nameFrom = (id, x, name) => (x.folder ?? null) === id || !folderName(x.folder)?.startsWith(folderName(id) + '/') ? name
    : folderName(x.folder).slice(folderName(id).length + 1) + '/' + name
  const blobs = new Blobs('prof/' + session.id)
  const tree = new FileTree('prof/' + session.id, blobs, {
    course: () => session.files.map(f => ({path: pathIn(folderName(f.folder), f.name), hash: f.hash})),
    notebooks: () => session.notebooks.filter(n => own.has(n.id) && !n.evaluation).map(n => ({path: notebookPath(folderName(n.folder), n.title), doc: own.get(n.id).doc})),
    onChange: () => draw()
  })
  const hashes = () => [...session.files.flatMap(f => [f.hash, f.given]), ...tree.hashes()].filter(Boolean)
  const tidyFiles = () => blobs.keepOnly(new Set(hashes())).catch(e => console.warn('fichiers', e))
  /** Données utiles à un répertoire : celles qu'il contient et celles des répertoires qui le contiennent. */
  const relatedFiles = id => {
    const name = folderName(id), inside = family(id)
    return session.files.filter(f => inside.has(f.folder ?? null) || name !== null && (f.folder == null || name.startsWith(folderName(f.folder) + '/')))
  }

  const openDoc = name => openStore(`belay/${session.id}/${name}`)

  // --- liaison ---
  const link = openLink({
    session: session.id, secret: session.secret, identity, passive: false, relays, turn,
    accept: () => true, // filtré message par message ci-dessous
    allowed: accepted,
    onJoin() {},
    onLeave(uid) {
      if (online.has(uid) && accepted(uid)) left.set(uid, Date.now())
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

  /** Complétion dans le notebook d'un apprenant : son Python répond, il connaît ses variables. */
  const questions = new Map()
  let asked = 0
  const askLearner = (uid, nb, question) => new Promise(resolve => {
    if (!online.has(uid)) return resolve(null)
    const n = ++asked
    const finish = result => (questions.delete(n), clearTimeout(timer), resolve(result ?? null))
    const timer = setTimeout(finish, 2000, null)
    questions.set(n, finish)
    link.sendControl({t: 'ask', nb, n, question}, uid)
  })

  function onControl(m, uid) {
    if (m?.t === 'hello') {
      online.add(uid)
      left.delete(uid)
      notice.hidden = true
      if (accepted(uid)) welcome(uid)
      else if (m.admitted && session.removed.includes(uid)) link.refuse(uid) // retiré en son absence : sa page ne le sait pas encore
      else waiting.set(uid, String(m.name).slice(0, NAME_LENGTH) || 'Sans nom')
      return draw()
    }
    if (!accepted(uid)) return
    if (m.t === 'notebooks') return receiveList(uid, m.list)
    if (m.t === 'answered') return questions.get(m.n)?.(m.result)
    if (m.t === 'want') return give(m.source, uid)
    if (m.t === 'want-file') return giveFile(m.hash, uid)
    if (m.t === 'status') {
      const key = `${uid}/${m.nb}`
      const r = remote.get(key)
      if (r) workspace.setStatus('u/' + key, (r.status = {status: String(m.status), detail: String(m.detail ?? '')}))
      return
    }
    const p = presence.get(uid) ?? {}
    if (m.t === 'hand') presence.set(uid, {...p, hand: Boolean(m.up), about: {nb: m.nb, live: m.live}})
    if (m.t === 'where') {
      presence.set(uid, {...p, nb: m.nb, cell: m.cell})
      // On suit d'office le notebook sur lequel il travaille ; les autres s'ouvrent à la demande.
      if (session.learners[uid].notebooks.some(n => n.id === m.nb)) openRemote(uid, m.nb).then(draw)
    }
    draw()
  }

  function welcome(uid) {
    link.sendControl({t: 'welcome', title: session.title, name: session.learners[uid].name}, uid)
    sendManifest(uid)
    sendLive(uid)
  }

  function admit(uid) {
    session.learners[uid] = {name: waiting.get(uid), notebooks: []}
    session.removed = session.removed.filter(id => id !== uid)
    waiting.delete(uid)
    save()
    welcome(uid)
    draw()
  }

  function refuse(uid) {
    waiting.delete(uid)
    link.refuse(uid)
    draw()
  }

  /** Retire un apprenant accepté : plus rien ne part vers lui, et ce que l'on gardait de lui est effacé ici, pas chez lui. */
  async function expel(uid) {
    const {name} = session.learners[uid]
    if (!confirm(`Retirer ${name} de la formation ?\n\nSa page se ferme, tout de suite ou à sa prochaine connexion, et ses notebooks disparaissent de votre écran.\n\nRien n’est effacé de son côté : en rechargeant sa page, ${name} vous enverra une nouvelle demande et, si vous l’acceptez, retrouvera tout dans le même état.`)) return
    delete session.learners[uid]
    session.removed.push(uid)
    link.refuse(uid)
    for (const m of [left, presence]) m.delete(uid)
    expanded.delete(uid)
    save()
    if (everyone?.uid === uid) everyone.uid = everyone.nb = null
    if (workspace.key?.startsWith(`u/${uid}/`)) workspace.empty(h('p', {}, `${name} ne fait plus partie de cette formation.`))
    draw()
    const own = `u/${uid}/`
    for (const [key, r] of [...opening]) if (key.startsWith(uid + '/')) {
      const {share, erase} = await r
      share.close()
      await erase()
      opening.delete(key)
      remote.delete(key)
    }
    for (const doc of await docNames(session.id)) if (doc.startsWith(own)) await (await openDoc(doc)).erase()
  }

  const needsHelp = uid => Boolean(presence.get(uid)?.hand)

  /** Le notebook pour lequel il a demandé de l'aide, même s'il en a ouvert un autre depuis : le sien, ou celui du formateur suivi en direct. */
  function helpAbout(uid) {
    const {about, nb} = presence.get(uid) ?? {}, mine = id => session.learners[uid].notebooks.find(n => n.id === id)
    const source = session.notebooks.find(n => n.id === about?.live)
    if (source) return {kind: 'prof', id: source.id, title: source.title}
    const n = mine(about?.nb) ?? mine(nb)
    return n && {kind: 'learner', id: n.id, title: n.title}
  }

  /** Ouvre ce notebook ou, à défaut, la liste de ceux de l'apprenant. */
  function goTo(uid) {
    const about = helpAbout(uid)
    if (about) return show(about.kind, about.id, uid)
    expanded.add(uid)
    tabs.select('learners')
    draw()
  }

  /** Deux clics, avec les conséquences écrites : une demande close ne se retrouve pas. */
  const askClose = (e, uid) => menu(e.currentTarget, [
    ['Clore la demande d’aide', () => helped(uid), true, `Elle disparaît chez vous et chez ${session.learners[uid].name}. À faire une fois l’aide apportée.`]
  ])

  /** La demande d'aide est close, chez le formateur et chez l'apprenant. */
  function helped(uid) {
    presence.set(uid, {...presence.get(uid), hand: false})
    link.sendControl({t: 'helped'}, uid)
    draw()
  }

  const sendLive = target =>
    link.sendControl({t: 'live', list: ordered().filter(n => n.live).map(({id, title}) => ({id, title})), withdrawn: session.unshown}, target)

  // Le manifeste porte aussi les noms et le rangement ; le contenu n'est envoyé que s'il est réclamé.
  const sendManifest = target => link.sendControl({
    t: 'manifest',
    given: [...ordered(), evaluation()].filter(n => n?.version).map(n => ({source: n.id, version: n.version, title: n.title, folder: folderName(n.folder), evaluation: n.evaluation})),
    files: session.files.filter(f => f.given).map(f => ({id: f.id, name: f.name, folder: folderName(f.folder), hash: f.given, size: f.size})),
    space: session.folders.find(f => f.space)?.name ?? null,
    withdrawn: session.withdrawn
  }, target)

  // Les apprenants reçoivent la version figée au moment de l'envoi, jamais les retouches en cours.
  function give(source, uid) {
    const n = session.notebooks.find(n => n.id === source)
    if (!n?.version) return
    const {ipynb} = JSON.parse(own.get(n.id).sent.get('snapshot'))
    link.sendControl({t: 'give', source, version: n.version, title: n.title, ipynb}, uid)
  }

  async function giveFile(hash, uid) {
    if (!session.files.some(f => f.given === hash)) return // seulement ce qui a été distribué
    const bytes = await blobs.get(hash)
    if (bytes) link.sendFile(bytes, hash, uid)
  }

  // --- distribution, toujours à la demande du formateur ---
  function push(list, files = []) {
    for (const f of files) {
      f.given = f.hash
      f.reserved = false
      session.withdrawn = session.withdrawn.filter(id => id !== f.id)
    }
    for (const n of list) {
      const nb = own.get(n.id)
      nb.sent.doc.transact(() => {
        nb.sent.set('snapshot', JSON.stringify({ipynb: toIpynb(nb.doc, {keepOutputs: false})}))
        nb.sent.set('content', contentOf(nb.doc))
      })
      // L'horodatage reste croissant même si la formation a été reprise depuis une sauvegarde.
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
    tidyFiles()
    draw()
  }

  function withdraw(list, files = []) {
    for (const f of files.filter(f => f.given)) {
      f.given = null
      session.withdrawn.push(f.id)
    }
    for (const n of list) {
      if (n.version) session.withdrawn.push(n.id)
      if (n.live || n.shown) session.unshown.push(n.id)
      n.version = null
      n.live = n.shown = false
    }
  }

  /** Les apprenants gardent une copie de ce qui a été montré, même quand le direct s'arrête. */
  function setLive(n, on) {
    n.live = on
    if (!on) return
    n.shown = true
    session.unshown = session.unshown.filter(id => id !== n.id)
  }
  const held = n => n.version || n.live || n.shown // les apprenants en ont quelque chose

  /** Dit au formateur qui voit ce notebook et qui peut le modifier. */
  function audience(n) {
    if (n.evaluation) return 'Le fichier que chaque apprenant remplit. Pour changer les questions, remplacez-le par le menu « ⋯ », à côté de « Voir les évaluations ».'
    const copies = n.version && `Chaque apprenant a sa propre copie, que lui et vous pouvez modifier${own.get(n.id).modified ? '. Vos derniers changements ne lui ont pas été envoyés' : ''}.`
    if (n.live) return `En direct : les apprenants le suivent et en gardent une copie, en lecture seule. ${copies ? 'Ils ont aussi un exemplaire modifiable.' : 'Vous seul pouvez le modifier.'}`
    if (copies) return `Votre original. ${copies}`
    return n.shown ? 'Direct arrêté : les apprenants gardent leur copie en lecture seule, sans vos nouveaux changements.' : 'Visible de vous seul.'
  }

  const consequences = list => [
    list.some(n => n.version) && 'Ce que les apprenants ont modifié restera dans leurs archives.',
    list.some(n => n.live || n.shown) && 'Leur copie en lecture seule sera effacée.'
  ].filter(Boolean).map(s => ' ' + s).join('')
  function askWithdraw(list, what, files = []) {
    if (!confirm(`Retirer ${what} chez tous les apprenants ?${consequences(list)}`)) return
    withdraw(list, files)
    changed()
  }

  function remove(list, what, files = []) {
    if (list.length + files.length && !confirm(`Supprimer ${what} de cette formation ? Les fichiers de votre disque ne sont pas touchés.${consequences(list)}`)) return false
    drop(list, files)
    return true
  }

  function drop(list, files = []) {
    withdraw(list, files)
    session.files = session.files.filter(f => !files.includes(f))
    for (const n of list) {
      const nb = own.get(n.id)
      if (workspace.key === 'prof/' + n.id) workspace.empty(h('p', {}, isText(nb.doc) ? 'Fichier supprimé.' : 'Notebook supprimé.'))
      nb.kernel.stop()
      nb.share.close()
      nb.erase()
      own.delete(n.id)
    }
    session.notebooks = session.notebooks.filter(n => !list.includes(n))
    changed()
  }

  const sendable = n => !n.version || own.get(n.id).modified
  const sendableFile = f => f.given !== f.hash
  const UP_TO_DATE = 'distribué, à jour'
  const fileHint = f => !sendableFile(f) ? UP_TO_DATE : `${f.given ? 'données modifiées' : f.reserved ? 'réservé' : 'données'}, ${sizeText(f.size)}`
  /** Répertoires dans l'ordre affiché ; ce qui n'en a pas vient en dernier, sous son propre titre. */
  const byFolder = draw => [...session.folders.map(f => f.id), null].flatMap(id => draw(id).map(i => ({...i, group: session.folders.length ? folderName(id) ?? 'Sans répertoire' : null})))

  /** Bouton « Distribuer » : toute la formation, rien de coché d'avance. Ce qui n'est pas coché ne change pas. Ce qui est déjà distribué, à jour, reste visible mais figé. */
  async function distributeAny() {
    // Un notebook part avec les données qu'il peut lire : celles de son répertoire et des répertoires au-dessus.
    const dataFor = n => session.files.filter(f => sendableFile(f) && !f.reserved && (f.folder == null || (folderName(n.folder) + '/').startsWith(folderName(f.folder) + '/'))).map(f => f.id)
    const items = byFolder(id => [
      ...inFolder(id).map(n => ({id: n.id, label: n.title, brings: dataFor(n), locked: !sendable(n), hint: !sendable(n) ? UP_TO_DATE : n.version ? 'modifié depuis l’envoi' : n.live ? 'montré en direct' : n.reserved ? 'réservé' : 'jamais distribué'})),
      ...filesIn(id).map(f => ({id: f.id, label: f.name, locked: !sendableFile(f), hint: fileHint(f)})),
      ...(id !== null && !notebooksUnder(id).length && !filesUnder(id).length ? [{empty: 'Répertoire vide'}] : [])
    ])
    const chosen = await choose('Distribuer aux apprenants', 'Envoyer',
      'Chacun reçoit sa propre copie, sans les sorties. Cocher un notebook coche aussi les données de son répertoire. Ce qui est grisé est déjà chez les apprenants, à jour.', items, {needed: true})
    if (chosen) push(session.notebooks.filter(n => chosen.has(n.id)), session.files.filter(f => chosen.has(f.id)))
  }

  /** only : un seul notebook, proposé avec les données de son répertoire. */
  async function distribute(id, only) {
    const list = only ? [only] : notebooksUnder(id)
    const related = relatedFiles(id), files = related.filter(sendableFile)
    if (only && !files.length) return push([only])
    const chosen = await choose('Distribuer aux apprenants', 'Envoyer',
      'Chacun reçoit sa propre copie, sans les sorties. Ce qui est décoché reste réservé au formateur, y compris la prochaine fois. Ce qui est grisé est déjà chez les apprenants, à jour.',
      [...list.map(n => ({
        id: n.id, label: nameFrom(id, n, n.title), checked: Boolean(only) || !n.reserved, locked: !sendable(n), hint: !sendable(n) ? UP_TO_DATE : n.version ? 'modifié depuis l’envoi' : n.reserved ? 'réservé' : 'nouveau'
      })), ...(only ? files : related).map(f => ({
        id: f.id, label: nameFrom(id, f, f.name), checked: !f.reserved, locked: !sendableFile(f), hint: fileHint(f)
      }))])
    if (!chosen) return
    for (const n of list) if (!n.version) n.reserved = !chosen.has(n.id)
    for (const f of files) if (!f.given) f.reserved = !chosen.has(f.id)
    push(session.notebooks.filter(n => chosen.has(n.id)), files.filter(f => chosen.has(f.id)))
  }

  /** Bouton « En direct » : toute la formation, avec ce qui est montré en ce moment déjà coché. */
  async function chooseLive() {
    const list = ordered()
    const chosen = await choose('Montrer en direct', 'Appliquer',
      'Les apprenants suivent les notebooks cochés et en gardent une copie, sans pouvoir les modifier. Décocher arrête le direct, mais ils gardent leur copie.',
      byFolder(id => inFolder(id).map(n => ({id: n.id, label: n.title, checked: n.live, hint: n.live ? 'en direct' : n.reserved && 'réservé'}))))
    if (!chosen) return
    for (const n of list) if (Boolean(n.live) !== chosen.has(n.id)) setLive(n, chosen.has(n.id))
    changed()
  }

  // --- notebooks des apprenants ---
  async function receiveList(uid, list) {
    const learner = session.learners[uid]
    learner.notebooks = list.slice(0, 500).map(n => ({id: String(n.id), source: n.source ? String(n.source) : null, title: String(n.title).slice(0, 120), text: Boolean(n.text)}))
    save()
    for (const {id} of learner.notebooks) if (remote.has(`${uid}/${id}`)) synchronize(uid, id)
    // Les fichiers texte (évaluations) sont suivis en permanence, pour les garder même si l'apprenant part.
    await Promise.all(learner.notebooks.filter(n => n.text).map(n => openRemote(uid, n.id)))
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
      const {doc, erase} = await openDoc('u/' + key)
      const share = link.share('u/' + key, doc, {peers: () => (online.has(uid) ? [uid] : []), canWrite: from => from === uid})
      share.awareness.setLocalStateField('user', {name: 'Formateur', color: '#b4530a', colorLight: '#b4530a33'})
      const r = {doc, erase, share, status: {status: 'off', detail: online.has(uid) ? '' : 'Apprenant déconnecté'}}
      let timer
      doc.on('update', () => (timer ??= setTimeout(() => ((timer = null), draw()), 300)))
      remote.set(key, r)
      synchronize(uid, id)
      return r
    })())
    return opening.get(key)
  }

  // --- notebooks du formateur ---
  async function openOwn(n, fill) {
    const [{doc, erase}, sentDoc] = await Promise.all([openDoc('prof/' + n.id), openDoc('sent/' + n.id)])
    const sent = sentDoc.doc.getMap('sent')
    fill?.(doc)
    if (!isText(doc) && !cellsOf(doc).length) cellsOf(doc).insert(0, [makeCell()])
    const isModified = () => Boolean(n.version) && sent.get('content') !== contentOf(doc)
    const nb = {doc, erase: () => Promise.all([erase(), sentDoc.erase()]), sent, status: {status: 'off'}, modified: isModified()}
    let timer
    doc.on('update', () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const modified = isModified()
        if (modified !== nb.modified) (nb.modified = modified), draw()
      }, 400)
    })
    nb.kernel = new Kernel(doc, (status, detail) => workspace.setStatus('prof/' + n.id, (nb.status = {status, detail})),
      {tree, cwd: () => pathIn(folderName(n.folder))})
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
    // Un sous-répertoire se range après son parent et ses frères, le reste à la fin.
    const parent = name.slice(0, name.lastIndexOf('/') + 1)
    const after = parent ? session.folders.findLastIndex(x => (x.name + '/').startsWith(parent)) : -1
    session.folders.splice(after < 0 ? session.folders.length : after + 1, 0, f)
    return f
  }

  /**
   * target : id du répertoire d'accueil, ou undefined pour recréer l'arborescence du répertoire choisi.
   * into   : répertoire de Belay qui tient lieu de racine à cette arborescence.
   */
  async function importFiles(files, target, into) {
    const nameOf = f => f.webkitRelativePath || f.name
    const visible = files.filter(f => !nameOf(f).split('/').some(part => HIDDEN.test(part)))
    const notebooks = visible.filter(f => /\.ipynb$/i.test(f.name)).sort((a, b) => byName(nameOf(a).replace(/\.ipynb$/i, ''), nameOf(b).replace(/\.ipynb$/i, '')))
    if (!files.length) return
    const added = [], differing = [], failed = []
    let unchanged = 0, addedFiles = 0
    const dirOf = f => nameOf(f).split('/').slice(0, -1).join('/')
    const top = nameOf(files[0]).split('/')[0]
    const shown = path => (into ? into.name + path.slice(top.length) : path)
    // Un répertoire renommé dans Belay reste relié à son répertoire d'origine.
    const linked = path => into && path === top ? into
      : session.folders.find(f => f.path === path && (!into || f.name === shown(path))) ?? session.folders.find(f => f.name === shown(path))
    if (into) into.path ??= top
    if (target === undefined) {
      // Les parents d'abord, pour garder l'ordre de l'arborescence.
      for (const path of [...new Set(notebooks.map(dirOf))].sort(byName)) linked(path) ?? makeFolder(shown(path), path)
    }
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
        const path = dirOf(file)
        folder = (linked(path) ?? makeFolder(shown(path), path)).id
      }
      const title = file.name.replace(/\.ipynb$/i, '')
      const same = inFolder(folder).find(n => (n.file ?? n.title) === title)
      if (!same) {
        const n = await add(title, folder, doc => loadIpynb(doc, nb))
        n.file = title // un notebook renommé dans Belay reste relié à son fichier d'origine
        added.push(n)
      }
      else if (contentOf(own.get(same.id).doc) === contentOf(content)) unchanged++
      else differing.push({label: same.title, apply: () => replaceIpynb(own.get(same.id).doc, nb)})
    }
    for (const file of visible.filter(f => !notebooks.includes(f))) {
      if (file.size > MAX_FILE) {
        failed.push(`${file.name} (plus de ${sizeText(MAX_FILE)})`)
        continue
      }
      let folder = target, name = file.name
      if (target === undefined) {
        // « data/ventes.csv » va avec les notebooks du répertoire qui contient « data ».
        let path = dirOf(file)
        while (path.includes('/') && !linked(path)) path = path.slice(0, path.lastIndexOf('/'))
        folder = (linked(path) ?? makeFolder(shown(path), path)).id
        name = nameOf(file).slice(path.length + 1)
      }
      const hash = await blobs.put(await file.arrayBuffer())
      const same = filesIn(folder).find(f => f.name === name)
      if (!same) {
        session.files.push({id: newId(), name, folder, hash, size: file.size, given: null, reserved: false})
        addedFiles++
      } else if (same.hash === hash) unchanged++
      else differing.push({label: name, apply: () => Object.assign(same, {hash, size: file.size})})
    }
    const list = differing.map(d => `- ${d.label}`).join('\n')
    const replace = differing.length > 0 &&
      confirm(`Ces fichiers existent déjà avec un contenu différent :\n${list}\n\nLes remplacer par la version du disque ? Annuler les garde tels quels.`)
    if (replace) for (const d of differing) d.apply()
    changed()
    showNotice([
      added.length > 0 && `${plural(added.length, 'notebook')} ajouté${added.length > 1 ? 's' : ''}`,
      addedFiles > 0 && `${plural(addedFiles, 'fichier')} de données ajouté${addedFiles > 1 ? 's' : ''}`,
      replace && `${plural(differing.length, 'fichier')} remplacé${differing.length > 1 ? 's' : ''}`,
      unchanged > 0 && `${plural(unchanged, 'fichier')} déjà à jour`,
      failed.length > 0 && `illisible : ${failed.join(', ')}`,
      !visible.length && 'aucun fichier trouvé'
    ].filter(Boolean).join(' ; ').replace(/^./, c => c.toUpperCase()) + '.', failed.length ? 0 : 8)
    if (added.length) show('prof', added[0].id)
  }

  async function newNotebook(folder) {
    const title = await askName('Nom du notebook', `Notebook ${inFolder(folder).length + 1}`, 'Créer')
    if (!title) return
    const n = await add(title, folder)
    save()
    show('prof', n.id)
  }

  async function newText(folder) {
    let title = await askName('Nom du fichier texte', 'notes.txt', 'Créer')
    if (!title) return
    if (!/\.txt$/i.test(title)) title += '.txt'
    const n = await add(title, folder, doc => loadIpynb(doc, {text: ''}))
    save()
    show('prof', n.id)
  }

  /** EspaceProf est montré en direct, EspaceFormation et l'évaluation sont distribués d'office ; les exercices attendent votre choix. */
  async function applyTemplate({files, examples, evaluation}) {
    const [teacher, course, exercises] = [FOLDERS.teacher, FOLDERS.course, FOLDERS.exercises].map(name => makeFolder(name))
    course.space = true
    const mine = await add('notebook_prof', teacher.id, doc => loadIpynb(doc, notebookTemplate))
    setLive(mine, true)
    await add('mon_notebook', course.id, doc => loadIpynb(doc, notebookTemplate))
    if (examples) await importFiles([examples], course.id)
    push(inFolder(course.id), filesIn(course.id))
    if (evaluation) await setEvaluation(evaluation)
    show('prof', session.notebooks[0].id)
    if (!files.length) return showNotice(`Le répertoire ${exercises.name} est vide. Pour le remplir : ⋯ puis « Importer un répertoire ici… ».`)
    await importFiles(files, undefined, exercises)
    show('prof', session.notebooks[0].id)
    await distribute(exercises.id)
  }

  // --- évaluation ---
  /** L'exemplaire d'un apprenant. */
  const theirs = l => (n => n && l.notebooks.find(x => x.source === n.id))(evaluation())
  /** Vrai si l'apprenant a écrit quelque chose. */
  const isAnswered = text => Boolean(text.trim()) && text.trim() !== (own.get(evaluation().id).sent.get('content') ?? '').trim()
  /** Apprenants qui ont écrit dans leur évaluation. */
  const answers = () => Object.entries(session.learners).filter(([uid, l]) => {
    const copy = theirs(l)
    const doc = copy && remote.get(`${uid}/${copy.id}`)?.doc
    return doc && isText(doc) && isAnswered(contentOf(doc))
  })

  async function setEvaluation({name, text}) {
    const n = await add(name, null, doc => loadIpynb(doc, {text}))
    n.evaluation = true
    push([n])
  }

  /** Demande confirmation si des réponses ne seraient plus accessibles. */
  const giveUpAnswers = () => (n => !n || confirm(`${n > 1 ? `${n} apprenants ont déjà écrit dans leur évaluation. Vous n’aurez plus accès à leurs réponses` : 'Un apprenant a déjà écrit dans son évaluation. Vous n’aurez plus accès à ses réponses'} : cliquez d’abord sur « Voir les évaluations » si vous voulez les garder.\n\nContinuer quand même ?`))(answers().length)

  async function importEvaluation() {
    const file = await pickEvaluation()
    if (!file) return
    const old = evaluation()
    if (old && contentOf(own.get(old.id).doc) === file.text) return showNotice('Ce fichier d’évaluation est déjà en place.', 8)
    if (old && !giveUpAnswers()) return
    if (old) drop([old])
    await setEvaluation(file)
    showNotice('Fichier d’évaluation en place : chaque apprenant a un bouton « Évaluer la formation ».', 8)
  }

  function removeEvaluation() {
    const n = evaluation()
    if (answers().length ? giveUpAnswers() : confirm(`Supprimer « ${n.title} » ? Les apprenants n’auront plus le bouton « Évaluer la formation ».`)) drop([n])
  }

  /** Les réponses arrivent au fil de la frappe : il n'y a rien à demander aux apprenants, même partis. */
  function seeEvaluations() {
    const done = answers().sort(([, a], [, b]) => byName(a.name, b.name))
    if (!done.length) return showNotice('Aucun apprenant n’a encore rempli son évaluation.', 8)
    const used = new Set()
    const files = done.map(([uid, l]) => ({
      name: unique(used, `${fileSafe(l.name)}_évaluation.txt`),
      text: contentOf(remote.get(`${uid}/${theirs(l).id}`).doc).replace(/\r?\n/g, '\r\n')
    }))
    download(`${fileSafe(session.title)}_évaluations.zip`, zip(files), 'application/zip')
    const uids = new Set(done.map(([uid]) => uid))
    const waitingFor = Object.entries(session.learners).filter(([uid]) => !uids.has(uid)).map(([, l]) => l.name).sort(byName)
    showNotice(`${plural(files.length, 'évaluation')} dans l’archive${waitingFor.length ? ` ; pas encore remplie : ${waitingFor.join(', ')}` : ''}.`)
  }

  /** Les formations créées avant ce bouton rangeaient l'évaluation dans un répertoire à part. */
  function adoptOldEvaluation() {
    const folder = session.folders.find(f => f.name === 'EspaceEvaluation')
    const n = folder && !evaluation() && session.notebooks.find(n => n.folder === folder.id && n.version && /^evaluation\.txt$/i.test(n.title))
    if (!n) return
    Object.assign(n, {evaluation: true, folder: null})
    if (family(folder.id).size === 1 && !inFolder(folder.id).length && !filesIn(folder.id).length) session.folders = session.folders.filter(f => f !== folder)
    save()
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
    ['Nouveau notebook…', () => newNotebook(null)],
    ['Nouveau fichier texte…', () => newText(null)]
  ])

  const folderMenu = (e, f) => {
    const list = notebooksUnder(f.id), files = filesUnder(f.id)
    menu(e.currentTarget, [
      ['Importer des fichiers ici…', async () => importFiles(await pickFiles(), f.id)],
      ['Importer un répertoire ici…', async () => importFiles(await pickFiles({directory: true}), undefined, f)],
      ['Nouveau notebook ici…', () => newNotebook(f.id)],
      ['Nouveau fichier texte ici…', () => newText(f.id)],
      (list.some(sendable) || relatedFiles(f.id).some(sendableFile)) && ['Distribuer ce répertoire…', () => distribute(f.id)],
      ['Renommer (F2)', () => rename(f.id)],
      (list.some(held) || files.some(f => f.given)) && ['Retirer chez les apprenants', () => askWithdraw(list, `tout le répertoire « ${f.name} »`, files), true],
      ['Supprimer…', () => {
        if (remove(list, `le répertoire « ${f.name} » et tout son contenu`, files) === false) return
        const gone = family(f.id)
        session.folders = session.folders.filter(x => !gone.has(x.id))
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
    n.version && ['Voir chez tous', () => showEveryone(n.id), false, 'Un onglet par apprenant, avec son notebook.'],
    (!n.version || own.get(n.id).modified) && [n.version ? 'Mettre à jour chez les apprenants' : 'Distribuer', () => distribute(n.folder ?? null, n), false,
      n.version ? 'Leur version modifiée part dans leurs archives.' : 'Chacun reçoit sa copie, que lui et vous pouvez modifier.'],
    [n.live ? 'Ne plus montrer en direct' : 'Montrer en direct', () => (setLive(n, !n.live), changed()), false,
      n.live ? 'Ils gardent leur copie, qui ne suivra plus vos changements.' : 'Ils vous suivent et gardent une copie, en lecture seule.'],
    ['Renommer (F2)', () => rename(n.id)],
    ['Déplacer vers…', () => move(n)],
    held(n) && ['Retirer chez les apprenants', () => askWithdraw([n], `« ${n.title} »`), true],
    ['Supprimer…', () => remove([n], `« ${n.title} »`), true]
  ])

  // --- renommage sur place : double-clic, F2 ou menu ---
  let renaming = false
  function rename(id) {
    if (id.startsWith('learner/')) return renameLearner(id.slice(8))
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
        // Les sous-répertoires suivent, pour que les chemins relatifs restent valables.
        for (const f of session.folders) if (f.name.startsWith(folder.name + '/')) f.name = name + f.name.slice(folder.name.length)
        folder.name = name
      } else {
        n.title = name
        workspace.rename('prof/' + id, name)
      }
      changed()
    })
  }

  /** Le nom se change ici seulement : la page de l'apprenant l'affiche, tout de suite ou à sa prochaine connexion. */
  function renameLearner(uid) {
    const learner = session.learners[uid]
    const button = sidebar.querySelector(`[data-rename="learner/${uid}"]`)
    if (!button || renaming) return
    renaming = true
    editInPlace(button, learner.name, name => {
      renaming = false
      if (!name) return draw()
      learner.name = name
      if (online.has(uid)) link.sendControl({t: 'name', name}, uid)
      if (workspace.key?.startsWith(`u/${uid}/`)) workspace.setContext(workspace.key, copyOf(learner))
      save()
      draw()
    }, NAME_LENGTH)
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
  const bar = new EveryoneBar(uid => showEveryone(everyone.source, uid))

  /** Ouvre le notebook chez cet apprenant ou, à défaut, chez le premier qui l'a reçu. */
  function showEveryone(source, uid = null) {
    everyone = {source, uid, nb: null}
    workspace.setBar(bar.el)
    draw()
  }

  function leaveEveryone() {
    everyone = null
    workspace.setBar(null)
  }

  function drawEveryone() {
    if (!everyone) return
    const {source} = everyone
    if (!session.notebooks.some(n => n.id === source && n.version)) {
      leaveEveryone()
      return workspace.empty(h('p', {}, 'Ce notebook n’est plus distribué.'))
    }
    // Ordre alphabétique, fixe : un onglet ne bouge pas quand quelqu'un arrive ou part.
    const people = Object.entries(session.learners).map(([uid, l]) => {
      const nb = l.notebooks.find(n => n.source === source)?.id
      const r = nb && remote.get(`${uid}/${nb}`)
      if (nb && !r) openRemote(uid, nb).then(draw)
      return {uid, name: l.name, nb, ready: Boolean(nb), online: online.has(uid), hand: presence.get(uid)?.hand, error: r && hasError(r.doc)}
    }).sort((a, b) => byName(a.name, b.name))
    // Après une mise à jour, l'apprenant affiché a un nouvel exemplaire : on le suit.
    const ready = people.filter(p => p.ready)
    const target = ready.find(p => p.uid === everyone.uid) ?? (everyone.nb ? null : ready.find(p => p.online) ?? ready[0])
    if (target && target.nb !== everyone.nb) {
      Object.assign(everyone, {uid: target.uid, nb: target.nb})
      show('learner', target.nb, target.uid, true)
    } else if (!target && !everyone.nb && !(workspace.key === null && workspace.el.querySelector('.nobody'))) {
      workspace.empty(h('p', {className: 'nobody'}, 'Aucun apprenant n’a encore reçu ce notebook.'))
    }
    bar.update(everyone.uid, people)
  }

  const copyOf = learner => `Copie de ${learner.name}, que vous pouvez modifier tous les deux.`

  let showing = 0
  async function show(kind, id, uid, inEveryone = false) {
    const turn = ++showing // un clic plus récent l'emporte sur un notebook encore en route
    if (!inEveryone) leaveEveryone()
    if (kind === 'prof') {
      const n = session.notebooks.find(n => n.id === id)
      const {doc, kernel, share, status} = own.get(id)
      workspace.open({
        key: 'prof/' + id, title: n.title, context: audience(n), doc, awareness: share.awareness, status, readOnly: n.evaluation, exportable: true,
        controls: {run: c => kernel.run(c), interrupt: () => kernel.interrupt(), restart: () => kernel.restart('Python redémarré.'), answer: (c, text) => kernel.answer(c, text), ask: q => kernel.ask(q)}
      })
    } else {
      const learner = session.learners[uid]
      const r = await openRemote(uid, id)
      if (turn !== showing) return
      if (!online.has(uid) && !isText(r.doc) && !cellsOf(r.doc).length) {
        workspace.empty(h('p', {}, `Ce notebook de ${learner.name} n’a pas encore été consulté. Il s’affichera à sa prochaine connexion.`))
        return draw()
      }
      // Le type du document (notebook ou texte) n'est connu qu'une fois son contenu arrivé.
      if (!isText(r.doc) && !cellsOf(r.doc).length) await Promise.race([new Promise(done => r.doc.once('update', done)), new Promise(done => setTimeout(done, 3000))])
      if (turn !== showing) return
      const order = t => cell => link.sendControl({t, nb: id, ...(typeof cell === 'string' && {cell})}, uid)
      workspace.open({
        key: `u/${uid}/${id}`, title: learner.notebooks.find(n => n.id === id)?.title ?? id, context: copyOf(learner),
        doc: r.doc, awareness: r.share.awareness, status: r.status, exportable: true,
        controls: {run: order('run'), interrupt: order('interrupt'), restart: order('restart'), answer: (cell, text) => link.sendControl({t: 'answer', nb: id, cell, text}, uid), ask: q => askLearner(uid, id, q)}
      })
    }
    draw()
  }

  const item = (key, label, onclick, ...extra) =>
    h('button', {className: 'item', 'data-focus': key, ariaCurrent: workspace.key === key ? 'true' : null, onclick}, h('span', {className: 'label', title: label}, label), ...extra)
  const renamable = (id, button, title = 'Double-cliquer pour renommer') => {
    button.dataset.rename = id
    button.title = title
    return button
  }
  const more = (label, onclick, id) => h('button', {className: 'more', ariaLabel: `Actions : ${label}`, title: 'Actions', onclick, 'data-more': id}, '⋯')

  const drawNotebook = n => h('div', {className: 'own'},
    renamable(n.id, item('prof/' + n.id, n.title, clickOrRename(n.id, () => show('prof', n.id)),
      n.live ? h('small', {}, h('span', {className: 'live'}, 'en direct'), ', lecture seule') : n.shown && h('small', {}, 'direct arrêté'),
      n.version ? h('small', {}, own.get(n.id).modified ? 'distribué, modifié depuis l’envoi' : 'distribué, une copie chacun') : n.reserved && h('small', {}, 'réservé'))),
    more(n.title, e => notebookMenu(e, n), n.id))

  const openData = new Set()
  function drawFiles(id) {
    const list = filesIn(id)
    if (!list.length) return []
    const open = openData.has(id)
    return [
      h('button', {className: 'item', 'data-focus': 'data/' + id, ariaExpanded: String(open), onclick: () => (open ? openData.delete(id) : openData.add(id), draw())},
        h('span', {className: 'caret'}), h('span', {className: 'label'}, 'Données'), h('small', {}, list.length)),
      open && list.map(f => h('div', {className: 'own'},
        h('span', {className: 'item file'}, h('span', {className: 'label', title: f.name}, f.name),
          h('small', {}, `${sizeText(f.size)}${!f.given ? (f.reserved ? ', réservé' : '') : f.given === f.hash ? ', distribué' : ', modifié'}`)),
        more(f.name, e => menu(e.currentTarget, [
          ['Télécharger', async () => download(f.name.split('/').pop(), await blobs.get(f.hash), 'application/octet-stream')],
          f.given !== f.hash && [f.given ? 'Mettre à jour chez les apprenants' : 'Distribuer', () => push([], [f])],
          f.given && ['Retirer chez les apprenants', () => askWithdraw([], `« ${f.name} »`, [f]), true],
          ['Supprimer…', () => remove([], `« ${f.name} »`, [f]), true]
        ]), f.id)))
    ]
  }

  function drawFolder(f) {
    const fold = () => ((f.collapsed = !f.collapsed), save(), draw())
    return h('div', {className: 'folder'},
    h('div', {className: 'own'},
      renamable(f.id, h('button', {className: 'item folder-name', 'data-focus': f.id, ariaExpanded: String(!f.collapsed), onclick: clickOrRename(f.id, fold, fold)},
        h('span', {className: 'caret'}), icon('folder'), h('span', {className: 'label', title: f.name}, f.name), h('small', {}, inFolder(f.id).length + filesIn(f.id).length))),
      more(f.name, e => folderMenu(e, f), f.id)),
    !f.collapsed && h('div', {className: 'folder-body'}, !notebooksUnder(f.id).length && !filesUnder(f.id).length && h('p', {className: 'hint'}, 'Répertoire vide.'), inFolder(f.id).map(drawNotebook), drawFiles(f.id)))
  }

  const leftText = time => {
    const minutes = Math.floor((Date.now() - time) / 60_000)
    return minutes < 1 ? 'hors ligne depuis un instant' : `hors ligne depuis ${minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`}`
  }
  setInterval(() => sidebar.querySelectorAll('[data-left]').forEach(el => (el.textContent = leftText(Number(el.dataset.left)))), 20_000)

  function drawLearner([uid, l]) {
    const p = presence.get(uid)
    const all = expanded.has(uid)
    const here = online.has(uid) ? p?.nb : null
    const open = n => () => show('learner', n.id, uid)
    const fold = () => (expanded.delete(uid) || expanded.add(uid), draw())
    return h('div', {className: 'learner', 'data-online': String(online.has(uid))},
      h('div', {className: 'learner-row'}, renamable('learner/' + uid, h('button', {className: 'item learner-name', 'data-focus': 'learner/' + uid, ariaExpanded: String(all), onclick: clickOrRename('learner/' + uid, fold, fold)},
        h('i', {className: 'dot'}), h('span', {className: 'label'}, l.name),
        p?.hand && h('strong', {className: 'hand'}, 'Demande de l’aide'),
        h('span', {className: 'caret'}),
        left.has(uid) && h('small', {className: 'left', 'data-left': left.get(uid)}, leftText(left.get(uid)))),
        'Cliquer pour afficher tous ses notebooks, double-cliquer (ou F2) pour changer son nom'),
        iconButton('trash', `Retirer ${l.name} de la formation`, () => expel(uid), 'trash')),
      l.notebooks.filter(n => (all || n.id === here) && n !== theirs(l)).map(n => {
        const r = remote.get(`${uid}/${n.id}`)
        return item(`u/${uid}/${n.id}`, n.title, open(n), here === n.id && h('small', {className: 'active', title: `${l.name} est sur ce notebook en ce moment`}, 'actif'), r && hasError(r.doc) && h('small', {className: 'bad'}, 'erreur'))
      }))
  }

  // --- évaluation : tout est dans la barre du haut, réuni dans un cadre ---
  const answered = h('span', {className: 'count-text'})
  const collectButton = h('button', {onclick: seeEvaluations}, 'Voir les évaluations')
  const evaluationTools = h('div', {className: 'evaluation', role: 'group', ariaLabel: 'Évaluation'}, collectButton, answered,
    more('évaluation', e => menu(e.currentTarget, [
      ['Ouvrir le fichier', () => show('prof', evaluation().id), false, evaluation().title],
      ['Remplacer le fichier…', importEvaluation],
      ['Supprimer…', removeEvaluation, true]
    ])))
  const addEvaluation = h('button', {onclick: importEvaluation, title: 'Les apprenants auront alors un bouton « Évaluer la formation ».'}, 'Ajouter une évaluation…')

  function drawEvaluation() {
    evaluationTools.hidden = !evaluation()
    addEvaluation.hidden = Boolean(evaluation())
    const done = answers().length, total = Object.keys(session.learners).length
    answered.textContent = `${done} sur ${total}`
    answered.title = `${plural(done, 'apprenant')} sur ${total} ${done > 1 ? 'ont' : 'a'} rempli l’évaluation`
    collectButton.title = 'Les réponses arrivent ici toutes seules ; cliquez pour les ouvrir dans un fichier zip.'
  }

  /** Ce qui demande une action, visible quel que soit l'onglet. */
  function drawAlerts() {
    const calls = present().filter(needsHelp)
    const alert = (name, text, ...buttons) => h('div', {className: 'request'}, h('span', {className: 'who', title: name}, h('strong', {}, name), h('small', {}, text)), h('span', {className: 'answers'}, buttons))
    tabs.setAlerts(new Map([
      ...calls.map(uid => {
        const name = session.learners[uid].name, title = helpAbout(uid)?.title
        return [`help/${uid}/${name}/${title}`, () => {
          const row = alert(name, title ? `demande de l’aide sur « ${title} »` : 'demande de l’aide',
            h('button', {className: 'primary', onclick: () => goTo(uid)}, 'Voir'),
            h('button', {className: 'close-help', title: `Clore la demande d’aide, chez vous et chez ${name}`, onclick: e => askClose(e, uid)}, 'Clore l’aide'))
          row.classList.add('help-call')
          return row
        }]
      }),
      ...[...waiting].map(([uid, name]) => ['enter/' + uid, () => alert(name, 'veut entrer',
        h('button', {className: 'primary', onclick: () => admit(uid)}, 'Accepter'), h('button', {onclick: () => refuse(uid)}, 'Refuser'))])
    ]))
    const here = present().length, total = Object.keys(session.learners).length
    tabs.mark('learners', total ? [`${here} sur ${total} en ligne`, calls.length && (calls.length > 1 ? `${calls.length} demandent de l’aide` : '1 demande de l’aide')].filter(Boolean).join(', ') : '',
      calls.length > 0 && h('span', {className: 'calls'}, icon('hand'), String(calls.length)),
      total > 0 && h('span', {className: 'present', 'data-on': String(here > 0)}, h('i', {className: 'dot'}), `${here}/${total}`))
    toggle.notify(waiting.size + calls.length)
  }

  function draw() {
    drawEveryone()
    const shown = session.notebooks.find(n => workspace.key === 'prof/' + n.id)
    if (shown) workspace.setContext(workspace.key, audience(shown))
    drawAlerts()
    drawEvaluation()
    if (renaming) return
    const focus = sidebar.contains(document.activeElement) && document.activeElement.dataset.focus
    // D'abord ceux qui appellent, puis ceux qui viennent de partir, ceux qui sont là et les absents.
    const rank = uid => (needsHelp(uid) ? 0 : left.has(uid) ? 1 : online.has(uid) ? 2 : 3)
    const learners = Object.entries(session.learners).sort(([a, x], [b, y]) => rank(a) - rank(b) || byName(x.name, y.name))
    const loose = inFolder(null), all = ordered(), canSend = all.some(sendable) || session.files.some(sendableFile)
    // Ce que les apprenants ont en ce moment, dans toute la formation.
    const notebooks = all.filter(n => n.version).length, data = session.files.filter(f => f.given).length, given = notebooks + data, live = all.filter(n => n.live).length
    const stale = all.filter(n => n.version && sendable(n)).length + session.files.filter(f => f.given && sendableFile(f)).length
    const givenText = !given ? 'rien de distribué' : `${plural(given, 'fichier')} ${given > 1 ? 'distribués' : 'distribué'}${data ? ` dont ${data} de données` : ''}${stale ? `, ${stale} à mettre à jour` : ''}`
    const liveText = live ? `${plural(live, 'notebook')} en direct` : 'rien en direct'
    const firstGiven = all.find(n => n.version)
    tabs.panel('notebooks').replaceChildren(...[
      h('div', {className: 'panel-tools'},
        h('button', {onclick: addMenu, title: 'Importer ou créer des notebooks, des fichiers et des répertoires'}, 'Ajouter'),
        h('button', {onclick: distributeAny, disabled: !all.length && !session.files.length, ariaLabel: `Distribuer, ${givenText}`, title: `${givenText}.\n${canSend ? 'Cliquez pour choisir quoi donner aux apprenants : chacun a son exemplaire, modifiable.' : all.length ? 'Les apprenants ont déjà tout, à jour. Cliquez pour voir la liste.' : 'Ajoutez d’abord des notebooks.'}`},
          'Distribuer', h('span', {className: 'tally', 'data-on': String(given > 0)}, String(given))),
        h('button', {onclick: chooseLive, disabled: !all.length, ariaLabel: `En direct, ${liveText}`, title: `${liveText}.\n${all.length ? 'Cliquez pour choisir ce que les apprenants suivent, en lecture seule.' : 'Ajoutez d’abord des notebooks.'}`},
          'En direct', h('span', {className: 'tally live', 'data-on': String(live > 0)}, String(live)))),
      ...session.folders.map(drawFolder),
      (loose.length > 0 || filesIn(null).length > 0) && h('div', {className: 'folder'},
        session.folders.length > 0 && h('p', {className: 'hint'}, 'Sans répertoire'), loose.map(drawNotebook), drawFiles(null)),
      drawCreated(tree, blobs)
    ].filter(Boolean))
    tabs.panel('learners').replaceChildren(...[
      learners.length > 0 && h('div', {className: 'panel-head'}, h('span', {}, `${present().length} en ligne sur ${learners.length}`),
        firstGiven && h('button', {
          title: 'Un onglet par apprenant, avec son notebook',
          onclick: () => showEveryone((shown?.version && !shown.evaluation ? shown : firstGiven).id)
        }, 'Voir tous')),
      !learners.length && h('p', {className: 'hint'}, 'Envoyez le lien d’invitation. Chaque arrivée s’affichera en haut de cette barre, et vous l’accepterez d’un clic.'),
      ...learners.map(drawLearner)
    ].filter(Boolean))
    if (focus) sidebar.querySelector(`[data-focus="${focus}"]`)?.focus()
  }
  tabs.select('notebooks')

  const copy = async e => {
    await navigator.clipboard.writeText(invite)
    e.target.textContent = 'Lien copié'
    setTimeout(() => (e.target.textContent = 'Copier le lien d’invitation'), 2000)
  }
  adoptOldEvaluation()
  // Formations créées avant que les apprenants puissent y ajouter des notebooks.
  if (!session.folders.some(f => f.space)) {
    const course = session.folders.find(f => f.name === FOLDERS.course)
    if (course) (course.space = true), save()
  }
  await Promise.all(session.notebooks.map(n => openOwn(n)))
  // Le compte des évaluations remplies tient aussi compte des absents.
  await Promise.all(Object.entries(session.learners).map(([uid, l]) => theirs(l) && openRemote(uid, theirs(l).id)))
  document.title = `Formateur · ${session.title} · Belay`
  app.replaceChildren(h('div', {className: 'layout'},
    topBar('teacher',
      [toggle, h('a', {href: '#', className: 'brand'}, logo(), 'Belay'), h('h1', {title: session.title}, session.title), h('span', {className: 'role'}, 'Formateur')],
      [evaluationTools, addEvaluation],
      [backupBox(), h('button', {className: 'primary', onclick: copy, 'data-invite': invite}, 'Copier le lien d’invitation')]),
    h('div', {className: 'notices'}, backupNotice(), notice), sidebar, sidebarResizer(sidebar), workspace.el))
  const first = ordered()[0]
  follow({session, blobs, hashes})
  if (setup) await applyTemplate(setup)
  else if (first) show('prof', first.id)
  else {
    workspace.empty(h('h2', {}, 'Importez vos notebooks'),
      h('p', {}, 'Ils restent dans votre navigateur tant que vous ne les montrez pas ou ne les distribuez pas.'),
      h('button', {className: 'primary', onclick: async () => importFiles(await pickFiles({directory: true}))}, 'Importer un répertoire'))
    draw()
  }
}
