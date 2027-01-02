import {Y, importUserIdentity} from '../vendor/belay-vendor.js'
import {openStore} from './store.js'
import {h, download, soon} from './dom.js'
import {addButton, addItems, askFiles, askNew, askWhere, logo, sidebarToggle, sidebarResizer, sideTabs, icon, menu, choose, pickFiles, editInPlace, iconButton, renameOnClick, screenMemory, whilePressed, HIDDEN} from './ui.js'
import {openLink, relaysDown} from './link.js'
import {Kernel} from './kernel.js'
import {Terminal} from './terminal.js'
import {Workspace} from './workspace.js'
import {FOLDERS, notebookTemplate} from './template.js'
import {pickEvaluation} from './setup.js'
import {fileSafe, unique, zip} from './zip.js'
import {backupBox, backupItem, backupNotice, backupTime, docNames, follow, touch} from './backup.js'
import {setSized, sized, topBar} from './bar.js'
import {EveryoneBar} from './everyone.js'
import {cellsOf, fileName, fileOf, isEmpty, isPlain, isScript, isText, makeCell, loadIpynb, replaceIpynb, titleOf, toIpynb, trackChanges, hasError, newId, contentOf, keepExtension} from './notebook.js'
import {Blobs, FileTree, MAX_FILE, byTitle, hashOf, notebookPath, oldFiles, pathIn, placeOf, sizeText, withParents} from './files.js'
import {relays, turn} from './config.js'
import {canOpen, opensAlone, save as saveFile, toOpen} from './open.js'
import {both, countEn, countFr, problem, put, t, unpack, wordsOf} from './lang.js'

const byName = new Intl.Collator('fr', {numeric: true}).compare
const NAME_LENGTH = 60 // for a learner
const TRAINER = String(t('Formateur', 'Trainer')) // next to the trainer's cursor

/** @param setup {files, examples, evaluation} chosen when creating from the template, otherwise undefined */
export async function startTeacher(app, session, setup) {
  session.withdrawn ??= []
  session.unshown ??= [] // notebooks shown live then withdrawn: the learners erase their copy
  session.folders ??= [] // [{id, name, path, collapsed}]; path: original folder on disk; space: learners create their notebooks there
  session.removed ??= [] // learners removed from the course: their page closes at their next connection
  const save = () => {
    const text = JSON.stringify(session)
    if (localStorage['belay:prof:' + session.id] === text) return
    localStorage['belay:prof:' + session.id] = text
    touch(session.id)
  }
  const workspace = new Workspace()
  const sidebar = h('nav', {className: 'sidebar', ariaLabel: t('Notebooks et apprenants', 'Notebooks and learners')})
  const tabs = sideTabs(sidebar, t('Barre de gauche', 'Sidebar'), [['notebooks', 'Notebooks'], ['learners', t('Apprenants', 'Learners')]])
  const toggle = sidebarToggle()
  const notice = h('p', {className: 'notice', hidden: true, role: 'status'})
  const own = new Map() // id -> {doc, erase, sent, kernel, share, status, modified}
  const remote = new Map() // `${uid}/${nb}` -> {doc, share, status}
  let everyone = null // one tab per learner: {source, uid, key}, the file shown for all ("See everyone's") or null for the one each has open ("See all"), the learner and the file on screen
  const online = new Set()
  const waiting = new Map() // uid -> name
  const left = new Map() // uid -> time of departure, for the learners who left since the page was opened
  const presence = new Map() // uid -> {hand, about, nb, cell}; about: the file they are asking for help with
  const fetching = new Map() // `${uid}/${hash}` -> {promise, resolve}: contents requested from a learner, on their way
  const expanded = new Set() // learners whose notebooks are all shown

  const identity = await importUserIdentity(session.key)
  const accepted = uid => Object.hasOwn(session.learners, uid)
  const present = () => [...online].filter(accepted)
  /** The evaluation file: distributed like a notebook, but absent from folders and lists. */
  const evaluation = () => session.notebooks.find(n => n.evaluation)
  const inFolder = id => session.notebooks.filter(n => !n.evaluation && (n.folder ?? null) === id).sort((a, b) => byTitle(a.title, b.title))
  const folderName = id => session.folders.find(f => f.id === id)?.name ?? null
  /** Files in the order on screen: folder by folder, then those that have none. */
  const ordered = () => [...session.folders.map(f => f.id), null].flatMap(inFolder)

  /** A folder and its subfolders. */
  const family = id => {
    const name = folderName(id)
    return new Set(name === null ? [id] : session.folders.filter(f => f.id === id || f.name.startsWith(name + '/')).map(f => f.id))
  }
  const filesUnder = id => (ids => ordered().filter(n => ids.has(n.folder ?? null)))(family(id))
  /** Name as shown from the folder id: "advanced/Exo 9". */
  const nameFrom = (id, x, name) => (x.folder ?? null) === id || !folderName(x.folder)?.startsWith(folderName(id) + '/') ? name
    : folderName(x.folder).slice(folderName(id).length + 1) + '/' + name
  const pathOf = n => notebookPath(folderName(n.folder), n.title, own.get(n.id).doc)
  const blobs = new Blobs('prof/' + session.id)
  const tree = new FileTree(blobs, {
    documents: () => session.notebooks.filter(n => own.has(n.id) && !n.evaluation).map(n => ({path: pathOf(n), doc: own.get(n.id).doc, file: n, free: !held(n) && !own.get(n.id).kernel.running})),
    create: (path, content) => {
      const {folder, name} = placeOf(path)
      return add(titleOf(name, content), folder === null ? null : (session.folders.find(f => f.name === folder) ?? makeFolder(folder)).id, doc => loadIpynb(doc, content))
    },
    remove: list => drop(list),
    folders: () => session.folders.map(f => f.name),
    makeFolder(name) {
      for (const path of withParents([name])) session.folders.some(f => f.name === path) || makeFolder(path)
      changed()
    },
    moveFolder(from, to) {
      const folder = session.folders.find(f => f.name === from)
      if (!folder) return 'Permission denied'
      renameFolder(folder, to)
      changed()
    },
    dropFolder(name) {
      session.folders = session.folders.filter(f => !(f.name + '/').startsWith(name + '/'))
      for (const n of session.notebooks) if (n.folder && !folderName(n.folder)) n.folder = null // what it contained is erased right after
      changed()
    },
    move(n, folder, title) {
      workspace.rename('prof/' + n.id, (n.title = title))
      n.folder = folder === null ? null : (session.folders.find(f => f.name === folder) ?? makeFolder(folder)).id
      changed()
    },
    onChange() {
      save()
      tidyFiles()
      draw()
    }
  })
  const hashes = () => [...own.values()].flatMap(nb => [fileOf(nb.doc)?.hash, nb.sent.get('file')]).filter(Boolean)
  const tidyFiles = () => blobs.keepOnly(new Set(hashes())).catch(e => console.warn('files', e))
  const openDoc = name => openStore(`belay/${session.id}/${name}`)

  // --- link ---
  const link = openLink({
    session: session.id, secret: session.secret, identity, passive: false, relays, turn,
    accept: () => true, // filtered message by message below
    allowed: accepted,
    onJoin() {},
    onLeave(uid) {
      if (online.has(uid) && accepted(uid)) left.set(uid, Date.now())
      online.delete(uid)
      waiting.delete(uid)
      presence.delete(uid)
      for (const key of fetching.keys()) if (key.startsWith(uid + '/')) arrive(key)
      for (const [key, r] of remote) if (key.startsWith(uid + '/')) {
        r.share.forgetCursors()
        r.status = {status: 'off', detail: t('Apprenant déconnecté', 'Learner disconnected')}
        workspace.setStatus('u/' + key, r.status)
      }
      draw()
    },
    onControl: (m, uid) => opened.then(() => onControl(m, uid)),
    onFile: (bytes, hash, uid) => receiveFile(bytes, hash, uid).catch(e => console.error(e)),
    onError(e) {
      console.warn('belay room', e)
      if (e.code === 'peer-connect-failed') showNotice(t('La connexion directe avec un apprenant a échoué, Belay réessaie. S’il est derrière la même box que vous, c’est une limite des navigateurs (voir le README). Sinon, son réseau bloque sans doute ce type de connexion.', 'The direct connection with a learner has failed, Belay is trying again. If they are behind the same router as you, this is a limit of the browsers (see the README). Otherwise, their network probably blocks this kind of connection.'))
      if (e.code === 'relay-failed' && relaysDown()) showNotice(t('Aucun relais de mise en relation ne répond. Vérifiez votre connexion.', 'None of the relays that bring browsers together is answering. Check your connection.'))
    }
  })
  let setOpened
  const opened = new Promise(resolve => (setOpened = resolve)) // nothing is processed until all the documents are open
  const {userId} = await link.room.getSelf()
  // The language is in the link: the learner's page is in it from the start, and nothing is sent before "Accept".
  const invite = `${location.origin}${location.pathname}#j=${session.id}.${session.secret}.${userId}${session.language === 'en' ? '.en' : ''}`

  let noticeTimer
  function showNotice(text, seconds) {
    clearTimeout(noticeTimer)
    put(notice, 'textContent', text)
    notice.hidden = false
    if (seconds) noticeTimer = setTimeout(() => (notice.hidden = true), seconds * 1000)
  }

  /** Completion in a learner's notebook: their Python answers, it knows their variables. */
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
      else if (m.admitted && session.removed.includes(uid)) link.refuse(uid) // removed while away: their page does not know yet
      else waiting.set(uid, String(m.name).slice(0, NAME_LENGTH) || String(t('Sans nom', 'No name')))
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
      if (r) workspace.setStatus('u/' + key, (r.status = {status: String(m.status), detail: unpack(m.detail)}))
      return
    }
    const p = presence.get(uid) ?? {}
    if (m.t === 'no-file') return arrive(`${uid}/${m.hash}`)
    if (m.t === 'hand') presence.set(uid, {...p, hand: Boolean(m.up), about: {nb: m.nb, live: m.live}})
    if (m.t === 'where') {
      presence.set(uid, {...p, nb: m.nb, cell: m.cell})
      // Kept with the course: the file on their screen is still known once they are away, or after a reload here.
      const learner = session.learners[uid], at = {nb: m.nb ? String(m.nb) : null, live: m.live ? String(m.live) : null}
      if (learner.at?.nb !== at.nb || learner.at?.live !== at.live) (learner.at = at), save()
      // The notebook they are working on is followed without asking; the others open on demand.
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

  /** Removes an accepted learner: nothing is sent to them any more, and what was kept of theirs is erased here, not on their side. */
  async function expel(uid) {
    const {name} = session.learners[uid]
    if (!confirm(t(`Retirer ${name} de la formation ?\n\nSa page se ferme, tout de suite ou à sa prochaine connexion, et ses notebooks disparaissent de votre écran.\n\nRien n’est effacé de son côté : en rechargeant sa page, ${name} vous enverra une nouvelle demande et, si vous l’acceptez, retrouvera tout dans le même état.`, `Remove ${name} from the course?\n\nTheir page closes, right away or at their next connection, and their notebooks disappear from your screen.\n\nNothing is erased on their side: by reloading their page, ${name} will send you a new request and, if you accept it, will find everything as it was.`))) return
    delete session.learners[uid]
    session.removed.push(uid)
    link.refuse(uid)
    for (const m of [left, presence]) m.delete(uid)
    expanded.delete(uid)
    save()
    if (everyone?.uid === uid) everyone.uid = everyone.key = null
    if (workspace.key?.startsWith(`u/${uid}/`)) workspace.empty(h('p', {}, t(`${name} ne fait plus partie de cette formation.`, `${name} is no longer part of this course.`)))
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

  /** The notebook they asked for help with, even if they have opened another since: theirs, or the trainer's followed live. */
  function helpAbout(uid) {
    const {about, nb} = presence.get(uid) ?? {}, mine = id => session.learners[uid].notebooks.find(n => n.id === id)
    const source = session.notebooks.find(n => n.id === about?.live)
    if (source) return {kind: 'prof', id: source.id, title: source.title}
    const n = mine(about?.nb) ?? mine(nb)
    return n && {kind: 'learner', id: n.id, title: n.title}
  }

  /** Opens this notebook or, failing that, the list of the learner's. */
  function goTo(uid) {
    const about = helpAbout(uid)
    if (about) return show(about.kind, about.id, uid)
    expanded.add(uid)
    tabs.select('learners')
    draw()
  }

  /** Two clicks, with the consequences in writing: a closed request cannot be brought back. */
  const askClose = (e, uid) => menu(e.currentTarget, [
    [t('Clore la demande d’aide', 'Close the request for help'), () => helped(uid), true, t(`Elle disparaît chez vous et chez ${session.learners[uid].name}. À faire une fois l’aide apportée.`, `It disappears on your side and for ${session.learners[uid].name}. To be done once the help has been given.`)]
  ])

  /** The request for help is closed, for the trainer and for the learner. */
  function helped(uid) {
    presence.set(uid, {...presence.get(uid), hand: false})
    link.sendControl({t: 'helped'}, uid)
    draw()
  }

  const sendLive = target =>
    link.sendControl({t: 'live', list: ordered().filter(n => n.live).map(({id, title}) => ({id, title})), withdrawn: session.unshown}, target)

  // The manifest also carries the names and the folders; the content is only sent when asked for.
  const sendManifest = target => link.sendControl({
    t: 'manifest',
    given: [...ordered(), evaluation()].filter(n => n?.version).map(n => ({source: n.id, version: n.version, title: n.title, folder: folderName(n.folder), evaluation: n.evaluation, notebook: !isPlain(own.get(n.id).doc)})),
    space: session.folders.find(f => f.space)?.name ?? null,
    // Only the folders they have something from: the id lets them follow a renaming.
    folders: session.folders.filter(f => f.space || inFolder(f.id).some(n => n.version)).map(({id, name}) => ({id, name})),
    withdrawn: session.withdrawn
  }, target)

  // Learners receive the version frozen when it was sent, never the edits in progress.
  function give(source, uid) {
    const n = session.notebooks.find(n => n.id === source)
    if (!n?.version) return
    const {ipynb} = JSON.parse(own.get(n.id).sent.get('snapshot'))
    link.sendControl({t: 'give', source, version: n.version, title: n.title, ipynb}, uid)
  }

  async function giveFile(hash, uid) {
    // Only what has been distributed or shown live.
    const known = session.notebooks.some(n => n.version && own.get(n.id).sent.get('file') === hash || (n.live || n.shown) && fileOf(own.get(n.id).doc)?.hash === hash)
    const bytes = known && await blobs.get(hash)
    if (bytes) link.sendFile(bytes, hash, uid)
    else link.sendControl({t: 'no-file', hash}, uid)
  }

  // --- distribution, always at the trainer's request ---
  /** Keeps what the learners will receive: the content of doc, without the outputs. */
  function freeze(n, doc) {
    const nb = own.get(n.id)
    nb.sent.doc.transact(() => {
      nb.sent.set('snapshot', JSON.stringify({ipynb: toIpynb(doc, {keepOutputs: false})}))
      nb.sent.set('content', contentOf(doc))
      nb.sent.set('file', fileOf(doc)?.hash ?? null)
    })
    // The timestamp keeps growing even if the course was restored from a backup.
    n.version = Date.now()
    nb.modified = contentOf(doc) !== contentOf(nb.doc)
  }

  function push(list) {
    for (const n of list) {
      freeze(n, own.get(n.id).doc)
      n.reserved = false
      session.withdrawn = session.withdrawn.filter(id => id !== n.id)
    }
    changed()
  }

  /** Saves and announces names, folders and versions. */
  function changed() {
    save()
    present().forEach(sendManifest)
    present().forEach(sendLive)
    tidyFiles()
    draw()
  }

  function withdraw(list) {
    for (const n of list) {
      if (n.version) session.withdrawn.push(n.id)
      if (n.live || n.shown) session.unshown.push(n.id)
      n.version = null
      n.live = n.shown = false
    }
  }

  /** Learners keep a copy of what was shown, even when it is no longer live. */
  function setLive(n, on) {
    n.live = on
    if (!on) return
    n.shown = true
    session.unshown = session.unshown.filter(id => id !== n.id)
  }
  const held = n => n.version || n.live || n.shown // learners have something of it

  /** Tells the trainer who sees this notebook and who can edit it. */
  /** Who sees this file and who can edit it: [short text, full text]. */
  function audience(n) {
    if (n.evaluation) return [t('Rempli par chaque apprenant', 'Filled in by each learner'), t('Le fichier que chaque apprenant remplit. Pour changer les questions, remplacez-le par le menu « ⋯ », à côté de « Voir les évaluations ».', 'The file each learner fills in. To change the questions, replace it from the “⋯” menu, next to “See the evaluations”.')]
    const {modified} = own.get(n.id)
    const copies = n.version && t(`Chaque apprenant a sa propre copie, que lui et vous pouvez modifier${modified ? '. Vos derniers changements ne lui ont pas été envoyés' : ''}.`,
      `Each learner has their own copy, which they and you can edit${modified ? '. Your latest changes have not been sent to them' : ''}.`)
    if (n.live) return [copies ? t(`En direct, et distribué${modified ? ' · derniers changements non envoyés' : ''}`, `Live, and distributed${modified ? ' · latest changes not sent' : ''}`) : t('En direct, modifiable par vous seul', 'Live, editable by you only'),
      t(`En direct : les apprenants le suivent et en gardent une copie, en lecture seule. ${copies ? 'Ils ont aussi une copie modifiable.' : 'Vous seul pouvez le modifier.'}`,
      `Live: the learners follow it and keep a copy, read only. ${copies ? 'They also have a copy they can edit.' : 'Only you can edit it.'}`)]
    if (copies) return [modified ? t('Distribué · derniers changements non envoyés', 'Distributed · latest changes not sent') : t('Distribué, chacun a le sien', 'Distributed, everyone has their own'), t(() => `Votre original. ${copies}`, () => `Your original. ${copies}`)]
    if (n.shown) return [t('Direct arrêté, toujours lisible par les apprenants', 'No longer live, the learners can still read it'), t('Direct arrêté : les apprenants gardent leur copie en lecture seule, sans vos nouveaux changements.', 'No longer live: the learners keep their read-only copy, without your new changes.')]
    return Array(2).fill(t('Visible de vous seul', 'Visible to you only'))
  }

  const consequences = list => [
    list.some(n => n.version) && t('Ce que les apprenants ont modifié restera dans leurs archives.', 'What the learners have changed will stay in their archives.'),
    list.some(n => n.live || n.shown) && t('Leur copie en lecture seule sera effacée.', 'Their read-only copy will be erased.')
  ].filter(Boolean).map(s => ' ' + s).join('')
  function askWithdraw(list, what) {
    if (!confirm(t(() => `Retirer ${what} chez tous les apprenants ?${consequences(list)}`, () => `Withdraw ${what} from all the learners?${consequences(list)}`))) return
    withdraw(list)
    changed()
  }

  function remove(list, what) {
    if (list.length && !confirm(t(() => `Supprimer ${what} de cette formation ? Les fichiers de votre disque ne sont pas touchés.${consequences(list)}`,
      () => `Delete ${what} from this course? The files on your disk are not touched.${consequences(list)}`))) return false
    drop(list)
    return true
  }

  function drop(list) {
    withdraw(list)
    for (const n of list) {
      const nb = own.get(n.id)
      if (workspace.key === 'prof/' + n.id) workspace.empty(h('p', {}, isPlain(nb.doc) ? t('Fichier supprimé.', 'File deleted.') : t('Notebook supprimé.', 'Notebook deleted.')))
      nb.kernel.stop()
      nb.share.close()
      nb.erase()
      own.delete(n.id)
    }
    session.notebooks = session.notebooks.filter(n => !list.includes(n))
    changed()
  }

  const sendable = n => !n.version || own.get(n.id).modified
  const UP_TO_DATE = t('distribué, à jour', 'distributed, up to date')
  /** Folders in the order on screen; what has none comes last, under its own heading. */
  const byFolder = draw => [...session.folders.map(f => f.id), null].flatMap(id => draw(id).map(i => ({...i, group: session.folders.length ? folderName(id) ?? t('Racine', 'Root') : null})))

  /** "Distribute" button: the whole course, nothing ticked beforehand. What is not ticked does not change. What is already distributed and up to date stays visible but locked. */
  async function distributeAny() {
    const items = byFolder(id => [
      ...inFolder(id).map(n => ({id: n.id, label: n.title, locked: !sendable(n), hint: !sendable(n) ? UP_TO_DATE : n.version ? t('modifié depuis l’envoi', 'changed since it was sent') : n.live ? t('montré en direct', 'shown live') : n.reserved ? t('réservé', 'kept back') : t('jamais distribué', 'never distributed')})),
      ...(id !== null && !filesUnder(id).length ? [{empty: t('Répertoire vide', 'Empty folder')}] : [])
    ])
    const chosen = await choose(t('Distribuer aux apprenants', 'Distribute to the learners'), t('Envoyer', 'Send'),
      t('Chacun reçoit sa propre copie, sans les sorties. Seul ce que vous cochez est envoyé. Ce qui est grisé est déjà chez les apprenants, à jour.', 'Each one receives their own copy, without the outputs. Only what you tick is sent. What is greyed out is already with the learners, up to date.'), items, {needed: true})
    if (chosen) push(session.notebooks.filter(n => chosen.has(n.id)))
  }

  /** A whole folder, subfolders included. */
  async function distribute(id) {
    const list = filesUnder(id)
    const chosen = await choose(t('Distribuer aux apprenants', 'Distribute to the learners'), t('Envoyer', 'Send'),
      t('Chacun reçoit sa propre copie, sans les sorties. Ce qui est décoché reste réservé au formateur, y compris la prochaine fois. Ce qui est grisé est déjà chez les apprenants, à jour.', 'Each one receives their own copy, without the outputs. What is unticked is kept back for the trainer, next time too. What is greyed out is already with the learners, up to date.'),
      [...list.map(n => ({
        id: n.id, label: nameFrom(id, n, n.title), checked: !n.reserved, locked: !sendable(n), hint: !sendable(n) ? UP_TO_DATE : n.version ? t('modifié depuis l’envoi', 'changed since it was sent') : n.reserved ? t('réservé', 'kept back') : t('nouveau', 'new')
      }))])
    if (!chosen) return
    for (const n of list) if (!n.version) n.reserved = !chosen.has(n.id)
    push(session.notebooks.filter(n => chosen.has(n.id)))
  }

  /** "Live" button: the whole course, with what is being shown right now already ticked. */
  async function chooseLive() {
    const list = ordered()
    const chosen = await choose(t('Montrer en direct', 'Show live'), t('Appliquer', 'Apply'),
      t('Les apprenants suivent les fichiers cochés et en gardent une copie, sans pouvoir les modifier. Décocher arrête le direct, mais ils gardent leur copie.', 'The learners follow the ticked files and keep a copy of them, without being able to edit them. Unticking stops the live view, but they keep their copy.'),
      byFolder(id => inFolder(id).map(n => ({id: n.id, label: n.title, checked: n.live, hint: n.live ? t('en direct', 'live') : n.reserved && t('réservé', 'kept back')}))))
    if (!chosen) return
    for (const n of list) if (Boolean(n.live) !== chosen.has(n.id)) setLive(n, chosen.has(n.id))
    changed()
  }

  // --- learners' notebooks ---
  async function receiveList(uid, list) {
    const learner = session.learners[uid]
    const before = learner.notebooks
    learner.notebooks = list.map(n => ({id: String(n.id), source: n.source ? String(n.source) : null, title: String(n.title).slice(0, 120), folder: n.folder ? String(n.folder) : null, opens: n.opens !== false}))
    save()
    // What they created and have just deleted does not stay on screen.
    if (!everyone && before.some(n => !n.source && workspace.key === `u/${uid}/${n.id}` && !learner.notebooks.some(x => x.id === n.id))) workspace.empty(h('p', {}, t(`${learner.name} a supprimé ce fichier.`, `${learner.name} has deleted this file.`)))
    for (const {id, title} of learner.notebooks) workspace.rename(`u/${uid}/${id}`, title)
    for (const {id} of learner.notebooks) if (remote.has(`${uid}/${id}`)) synchronize(uid, id)
    // The evaluation is followed at all times, to keep it even if the learner leaves.
    await Promise.all(learner.notebooks.filter(n => n.source && n.source === evaluation()?.id).map(n => openRemote(uid, n.id)))
    if (workspace.key?.startsWith(`u/${uid}/`)) workspace.view.show?.() // an image reopened before it arrived
    const here = presence.get(uid)?.nb
    if (learner.notebooks.some(n => n.id === here)) await openRemote(uid, here)
    draw()
  }

  /** Content of a learner's file: requested when it is clicked. */
  async function loadFrom(uid, doc) {
    const bytes = await blobs.bytesOf(doc), hash = fileOf(doc)?.hash, key = `${uid}/${hash}`
    if (bytes || !online.has(uid)) return bytes
    if (!fetching.has(key)) {
      let resolve
      fetching.set(key, {promise: new Promise(r => (resolve = r)), resolve})
      link.sendControl({t: 'want-file', hash}, uid)
    }
    return fetching.get(key).promise
  }
  /** A learner's file, even if it has not been opened here yet. */
  async function downloadRemote(uid, {id, title}) {
    const {doc} = await openRemote(uid, id)
    if (isEmpty(doc) && online.has(uid)) await Promise.race([new Promise(done => doc.once('update', done)), new Promise(done => setTimeout(done, 10_000))])
    return saveFile(title, doc, doc => loadFrom(uid, doc))
  }
  /** Without bytes: it will not come. */
  function arrive(key, bytes) {
    fetching.get(key)?.resolve(bytes)
    fetching.delete(key)
  }
  async function receiveFile(bytes, hash, uid) {
    if (accepted(uid) && (await hashOf(bytes)) === hash) arrive(`${uid}/${hash}`, bytes)
  }

  function synchronize(uid, id) {
    if (!online.has(uid)) return
    remote.get(`${uid}/${id}`).share.pull(uid)
    link.sendControl({t: 'pull', nb: id}, uid)
  }

  const drawSoon = soon(() => draw(), 300) // one timer for everyone: with one each, sixty learners typing would take the whole page
  const opening = new Map()
  function openRemote(uid, id) {
    const key = `${uid}/${id}`
    if (!opening.has(key)) opening.set(key, (async () => {
      const {doc, erase} = await openDoc('u/' + key)
      const share = link.share('u/' + key, doc, {peers: () => (online.has(uid) ? [uid] : []), canWrite: from => from === uid})
      share.awareness.setLocalStateField('user', {name: TRAINER, color: 'light-dark(#b4530a, #c8661c)', colorLight: 'light-dark(#b4530a33, #c8661c2e)'})
      const r = {doc, erase, share, status: {status: 'off', detail: online.has(uid) ? '' : t('Apprenant déconnecté', 'Learner disconnected')}}
      doc.on('update', drawSoon)
      remote.set(key, r)
      synchronize(uid, id)
      return r
    })())
    return opening.get(key)
  }

  // --- trainer's notebooks ---
  async function openOwn(n, fill) {
    const [{doc, erase}, sentDoc] = await Promise.all([openDoc('prof/' + n.id), openDoc('sent/' + n.id)])
    const sent = sentDoc.doc.getMap('sent')
    fill?.(doc)
    if (isEmpty(doc)) cellsOf(doc).insert(0, [makeCell()])
    trackChanges(doc)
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
    nb.kernel = new (isScript(doc) || /\.py$/i.test(n.title) ? Terminal : Kernel)(doc, (status, detail) => workspace.setStatus('prof/' + n.id, (nb.status = {status, detail})),
      {tree, cwd: () => pathIn(folderName(n.folder)), path: () => pathOf(n)})
    nb.share = link.share('live/' + n.id, doc, {peers: () => (n.live ? present() : []), canWrite: () => false})
    nb.share.awareness.setLocalStateField('user', {name: TRAINER, color: 'light-dark(#b4530a, #c8661c)', colorLight: 'light-dark(#b4530a33, #c8661c2e)'})
    own.set(n.id, nb)
  }

  async function add(title, folder, fill) {
    const n = {id: newId(), title, folder, live: false, version: null, reserved: false}
    await openOwn(n, fill)
    session.notebooks.push(n)
    return n
  }

  /** Older courses: what was neither notebook nor text was kept apart. */
  async function adoptOldFiles() {
    await blobs.ready
    const old = (session.files ?? []).map(f => ({file: f, path: pathIn(folderName(f.folder), f.name)}))
    const {found, forget} = await oldFiles('prof/' + session.id, old, blobs)
    for (const {file, path, content} of found) {
      const {folder: dir, name} = placeOf(path), parent = session.folders.find(f => f.id === file?.folder)
      // "data/sales.csv" was sometimes the name of a file: "data" becomes a real folder, at the same path.
      const home = dir === null ? null : (session.folders.find(f => f.name === dir) ?? makeFolder(dir, parent?.path ? parent.path + dir.slice(parent.name.length) : null)).id
      const n = {id: file?.id ?? newId(), title: titleOf(tree.freeName(dir, name), content), folder: home, live: false, version: null, reserved: Boolean(file?.reserved)}
      await openOwn(n, doc => isEmpty(doc) && loadIpynb(doc, content))
      if (file?.given) {
        const bytes = file.given !== file.hash && await blobs.get(file.given), doc = new Y.Doc()
        loadIpynb(doc, bytes ? await blobs.contentOf(name, bytes) : content)
        freeze(n, doc)
      }
      session.notebooks.push(n)
    }
    delete session.files
    save()
    forget()
  }

  function makeFolder(name, path = null) {
    const f = {id: newId(), name, path, collapsed: false}
    // A subfolder goes after its parent and siblings, anything else at the end.
    const parent = name.slice(0, name.lastIndexOf('/') + 1)
    const after = parent ? session.folders.findLastIndex(x => (x.name + '/').startsWith(parent)) : -1
    session.folders.splice(after < 0 ? session.folders.length : after + 1, 0, f)
    return f
  }

  /**
   * target: id of the destination folder, or undefined to recreate the tree of the chosen folder.
   * into: Belay folder that acts as the root of this tree.
   */
  async function importFiles(files, target, into) {
    const nameOf = f => f.webkitRelativePath || f.name, picked = files.folders ?? []
    const visible = files.filter(f => !nameOf(f).split('/').some(part => HIDDEN.test(part)))
    if (!files.length && !picked.length) return
    const added = [], differing = [], failed = []
    let unchanged = 0
    const dirOf = f => nameOf(f).split('/').slice(0, -1).join('/')
    const top = (picked[0] ?? nameOf(files[0])).split('/')[0]
    const shown = path => (into ? into.name + path.slice(top.length) : path)
    // A folder renamed in Belay stays linked to its original folder.
    const linked = path => into && path === top ? into
      : session.folders.find(f => f.path === path && (!into || f.name === shown(path))) ?? session.folders.find(f => f.name === shown(path))
    if (into) into.path ??= top
    if (target === undefined) {
      // All the folders, even empty; parents first, to keep the order of the tree.
      for (const path of withParents([...picked, ...visible.map(dirOf)])) linked(path) ?? makeFolder(shown(path), path)
    }
    const taken = new Set(tree.paths().map(p => p.toLowerCase()))
    for (const file of visible.sort((a, b) => byName(nameOf(a), nameOf(b)))) {
      try {
        if (file.size > MAX_FILE) throw problem(t(() => `plus de ${sizeText(MAX_FILE)}`, () => `more than ${sizeText(MAX_FILE)}`))
        const content = await blobs.contentOf(file.name, await file.arrayBuffer()), doc = new Y.Doc()
        if (/\.ipynb$/i.test(file.name) && !content.cells) throw problem(t('ce n’est pas un notebook', 'this is not a notebook'))
        loadIpynb(doc, content)
        const folder = target === undefined ? linked(dirOf(file)).id : target, path = name => pathIn(folderName(folder), name).toLowerCase()
        // A file renamed in Belay stays linked to the one on disk.
        const same = inFolder(folder).find(n => fileName(n.file ?? n.title, own.get(n.id).doc) === file.name)
        if (!same) {
          const title = titleOf(taken.has(path(file.name)) ? tree.freeName(folderName(folder), file.name) : file.name, content)
          const n = await add(title, folder, doc => loadIpynb(doc, content))
          n.file = titleOf(file.name, content)
          taken.add(path(fileName(title, doc)))
          added.push(n)
        } else if (contentOf(own.get(same.id).doc) === contentOf(doc)) unchanged++
        else differing.push({label: same.title, apply: () => replaceIpynb(own.get(same.id).doc, content)})
      } catch (err) {
        failed.push(both(() => `${file.name} (${wordsOf(err)})`))
      }
    }
    const list = differing.map(d => `- ${d.label}`).join('\n')
    const replace = differing.length > 0 &&
      confirm(t(`Ces fichiers existent déjà avec un contenu différent :\n${list}\n\nLes remplacer par la version du disque ? Annuler les garde tels quels.`,
        `These files already exist with a different content:\n${list}\n\nReplace them with the version on the disk? Cancel keeps them as they are.`))
    if (replace) for (const d of differing) d.apply()
    changed()
    showNotice(both(() => [
      added.length > 0 && t(`${countFr(added.length, 'fichier')} ajouté${added.length > 1 ? 's' : ''}`, `${countEn(added.length, 'file')} added`),
      replace && t(`${countFr(differing.length, 'fichier')} remplacé${differing.length > 1 ? 's' : ''}`, `${countEn(differing.length, 'file')} replaced`),
      unchanged > 0 && t(`${countFr(unchanged, 'fichier')} déjà à jour`, `${countEn(unchanged, 'file')} already up to date`),
      failed.length > 0 && t(() => `illisible : ${failed.join(', ')}`, () => `could not be read: ${failed.join(', ')}`),
      !visible.length && (picked.length ? t('répertoire ajouté, sans fichier', 'folder added, without any file') : t('aucun fichier trouvé', 'no file found'))
    ].filter(Boolean).join(t(' ; ', '; ')).replace(/^./, c => c.toUpperCase()) + '.'), failed.length ? 0 : 8)
    openFirst(added)
  }

  /** On arrival, the first notebook, or failing that the first file. */
  function openFirst(list) {
    const n = list.find(n => !isPlain(own.get(n.id).doc)) ?? list.find(n => opensAlone(own.get(n.id).doc))
    if (n) show('prof', n.id)
    return Boolean(n)
  }

  /** Where to store an addition, in the order on screen; f: imposed folder. The folder of the open file is offered first. */
  const places = f => (f ? [f] : [...session.folders, {id: null, name: null}]).map(({id, name}) => ({id, name}))
  const placeHere = () => session.notebooks.find(n => workspace.key === 'prof/' + n.id)?.folder ?? null

  /** kind: notebook, script (Python file) or text. */
  async function create(kind, into) {
    const asked = await askNew(kind, tree, places(into), placeHere())
    if (!asked) return
    const n = await add(asked.title, asked.place.id, asked.content && (doc => loadIpynb(doc, asked.content)))
    save()
    show('prof', n.id)
  }

  /** EspaceProf is shown live, EspaceFormation and the evaluation are distributed automatically; the exercises wait for the trainer's choice. */
  async function applyTemplate({files, examples, evaluation}) {
    const [teacher, course, exercises] = [FOLDERS.teacher, FOLDERS.course, FOLDERS.exercises].map(name => makeFolder(name))
    course.space = true
    const mine = await add('notebook_prof', teacher.id, doc => loadIpynb(doc, notebookTemplate))
    setLive(mine, true)
    await add('mon_notebook', course.id, doc => loadIpynb(doc, notebookTemplate))
    if (examples) await importFiles([examples], course.id)
    push(inFolder(course.id))
    if (evaluation) await setEvaluation(evaluation)
    show('prof', session.notebooks[0].id)
    if (!files.length) return showNotice(t(`Le répertoire ${exercises.name} est vide. Pour le remplir : ⋯ puis « Importer un répertoire ici… ».`, `The folder ${exercises.name} is empty. To fill it: ⋯ then “Import a folder here…”.`))
    await importFiles(files, undefined, exercises)
    show('prof', session.notebooks[0].id)
    await distribute(exercises.id)
  }

  // --- evaluation ---
  /** A learner's copy. */
  const theirs = l => (n => n && l.notebooks.find(x => x.source === n.id))(evaluation())
  /** True if the learner has written something. */
  const isAnswered = text => Boolean(text.trim()) && text.trim() !== (own.get(evaluation().id).sent.get('content') ?? '').trim()
  /** Learners who have written in their evaluation. */
  const answers = () => Object.entries(session.learners).filter(([uid, l]) => {
    const copy = theirs(l)
    const doc = copy && remote.get(`${uid}/${copy.id}`)?.doc
    return doc && isText(doc) && isAnswered(contentOf(doc))
  })
  /** Names of the other learners, those who are away included. */
  const unanswered = done => (uids => Object.entries(session.learners).filter(([uid]) => !uids.has(uid)).map(([, l]) => l.name).sort(byName))(new Set(done.map(([uid]) => uid)))

  async function setEvaluation({name, text}) {
    const n = await add(name, null, doc => loadIpynb(doc, {text}))
    n.evaluation = true
    push([n])
  }

  /** Asks for confirmation if answers would no longer be reachable. */
  const giveUpAnswers = () => (n => !n || confirm(t(
    `${n > 1 ? `${n} apprenants ont déjà écrit dans leur évaluation. Vous n’aurez plus accès à leurs réponses` : 'Un apprenant a déjà écrit dans son évaluation. Vous n’aurez plus accès à ses réponses'} : cliquez d’abord sur « Voir les évaluations » si vous voulez les garder.\n\nContinuer quand même ?`,
    `${n > 1 ? `${n} learners have already written in their evaluation` : 'One learner has already written in their evaluation'}. You will no longer have access to their answers: first click “See the evaluations” if you want to keep them.\n\nContinue anyway?`)))(answers().length)

  async function importEvaluation() {
    const file = await pickEvaluation()
    if (!file) return
    const old = evaluation()
    if (old && contentOf(own.get(old.id).doc) === file.text) return showNotice(t('Ce fichier d’évaluation est déjà en place.', 'This evaluation file is already in place.'), 8)
    if (old && !giveUpAnswers()) return
    if (old) drop([old])
    await setEvaluation(file)
    showNotice(t('Fichier d’évaluation en place : chaque apprenant a un bouton « Évaluer la formation ».', 'Evaluation file in place: each learner has an “Evaluate the course” button.'), 8)
  }

  function removeEvaluation() {
    const n = evaluation()
    if (answers().length ? giveUpAnswers() : confirm(t(`Supprimer « ${n.title} » ? Les apprenants n’auront plus le bouton « Évaluer la formation ».`, `Delete “${n.title}”? The learners will no longer have the “Evaluate the course” button.`))) drop([n])
  }

  /** Answers arrive as they are typed: nothing needs to be asked of the learners, even gone. */
  function seeEvaluations() {
    const done = answers().sort(([, a], [, b]) => byName(a.name, b.name))
    if (!done.length) return showNotice(t('Aucun apprenant n’a encore rempli son évaluation.', 'No learner has filled in their evaluation yet.'), 8)
    const used = new Set()
    const files = done.map(([uid, l]) => ({
      name: unique(used, String(t(`${fileSafe(l.name)}_évaluation.txt`, `${fileSafe(l.name)}_evaluation.txt`))),
      text: contentOf(remote.get(`${uid}/${theirs(l).id}`).doc).replace(/\r?\n/g, '\r\n')
    }))
    download(String(t(`${fileSafe(session.title)}_évaluations.zip`, `${fileSafe(session.title)}_evaluations.zip`)), zip(files), 'application/zip')
    const absent = unanswered(done).join(', ')
    showNotice(t(`${countFr(files.length, 'évaluation')} dans l’archive${absent ? ` ; pas encore remplie : ${absent}` : ''}.`, `${countEn(files.length, 'evaluation')} in the archive${absent ? `; not filled in yet: ${absent}` : ''}.`))
  }

  /** Courses created before this button kept the evaluation in a separate folder. */
  function adoptOldEvaluation() {
    const folder = session.folders.find(f => f.name === 'EspaceEvaluation')
    const n = folder && !evaluation() && session.notebooks.find(n => n.folder === folder.id && n.version && /^evaluation\.txt$/i.test(n.title))
    if (!n) return
    Object.assign(n, {evaluation: true, folder: null})
    if (family(folder.id).size === 1 && !inFolder(folder.id).length) session.folders = session.folders.filter(f => f !== folder)
    save()
  }

  async function newFolder(into) {
    const asked = await askWhere(t('Nom du répertoire', 'Name of the folder'), t('Créer', 'Create'), places(into), null, () => '')
    if (!asked) return
    const name = [asked.place.name, asked.name].filter(Boolean).join('/')
    const f = session.folders.find(f => f.name === name) ?? makeFolder(name)
    changed()
    return f
  }

  // --- menus ---
  /** f: destination folder; without it, the whole course. */
  const adding = f => addItems({
    create: kind => create(kind, f),
    folder: () => newFolder(f),
    files: async () => {
      const asked = await askFiles(places(f), placeHere())
      if (asked) importFiles(asked.files, asked.place.id)
    },
    directory: async () => importFiles(await pickFiles({directory: true}), undefined, f)
  }, Boolean(f))
  const addMenu = e => menu(e.currentTarget, adding())

  const folderMenu = (e, f) => {
    const list = filesUnder(f.id)
    menu(e.currentTarget, [
      ...adding(f),
      '',
      list.some(sendable) && [t('Distribuer ce répertoire…', 'Distribute this folder…'), () => distribute(f.id)],
      [t('Renommer (F2)', 'Rename (F2)'), () => rename(f.id)],
      list.some(held) && [t('Retirer chez les apprenants', 'Withdraw from the learners'), () => askWithdraw(list, t(`tout le répertoire « ${f.name} »`, `the whole folder “${f.name}”`)), true],
      [t('Supprimer…', 'Delete…'), () => {
        if (remove(list, t(`le répertoire « ${f.name} » et tout son contenu`, `the folder “${f.name}” and everything in it`)) === false) return
        const gone = family(f.id)
        session.folders = session.folders.filter(x => !gone.has(x.id))
        changed()
      }, true]
    ])
  }

  async function move(n) {
    const button = document.querySelector(`[data-more="${n.id}"]`)
    const put = id => {
      // The same name may already be there.
      workspace.rename('prof/' + n.id, (n.title = tree.freeTitle(folderName(id), n.title, own.get(n.id).doc)))
      n.folder = id
      changed()
    }
    menu(button, [
      ...session.folders.filter(f => f.id !== n.folder).map(f => [f.name, () => put(f.id)]),
      (n.folder ?? null) !== null && [t('Racine', 'Root'), () => put(null)],
      [t('Nouveau répertoire…', 'New folder…'), async () => {
        const f = await newFolder()
        if (f && f.id !== n.folder) put(f.id)
      }]
    ])
  }

  /** At the top of the menu of each file. */
  const openItems = (opens, open, saved) => [opens && [t('Ouvrir', 'Open'), open], [t('Télécharger', 'Download'), saved], '']

  const fileMenu = (e, n) => menu(e.currentTarget, [
    ...openItems(canOpen(n.title, own.get(n.id).doc), () => show('prof', n.id), () => saveFile(n.title, own.get(n.id).doc, blobs.bytesOf)),
    n.version && [t('Voir chez tous', 'See everyone’s'), () => showEveryone(n.id), false, t('Un onglet par apprenant, avec sa copie.', 'One tab per learner, with their copy.')],
    (!n.version || own.get(n.id).modified) && [n.version ? t('Mettre à jour chez les apprenants', 'Update the learners’ copies') : t('Distribuer', 'Distribute'), () => push([n]), false,
      n.version ? t('Leur version modifiée part dans leurs archives.', 'The version they changed goes to their archives.') : t('Chacun reçoit sa copie, que lui et vous pouvez modifier.', 'Each one receives a copy, which they and you can edit.')],
    [n.live ? t('Ne plus montrer en direct', 'Stop showing live') : t('Montrer en direct', 'Show live'), () => (setLive(n, !n.live), changed()), false,
      n.live ? t('Ils gardent leur copie, qui ne suivra plus vos changements.', 'They keep their copy, which will no longer follow your changes.') : t('Ils vous suivent et gardent une copie, en lecture seule.', 'They follow you and keep a copy, read only.')],
    [t('Renommer (F2)', 'Rename (F2)'), () => rename(n.id)],
    [t('Déplacer vers…', 'Move to…'), () => move(n)],
    held(n) && [t('Retirer chez les apprenants', 'Withdraw from the learners'), () => askWithdraw([n], t(`« ${n.title} »`, `“${n.title}”`)), true],
    [t('Supprimer…', 'Delete…'), () => remove([n], t(`« ${n.title} »`, `“${n.title}”`)), true]
  ])

  // --- renaming in place: double-click, F2 or menu ---
  /** Subfolders follow, so that relative paths stay valid. */
  function renameFolder(folder, name) {
    for (const f of session.folders) if (f.name.startsWith(folder.name + '/')) f.name = name + f.name.slice(folder.name.length)
    folder.name = name
  }

  let renaming = false
  const pressing = whilePressed(sidebar, () => draw())
  function rename(id) {
    if (id.startsWith('learner/')) return renameLearner(id.slice(8))
    const folder = session.folders.find(f => f.id === id)
    const n = session.notebooks.find(n => n.id === id)
    const button = sidebar.querySelector(`[data-rename="${id}"]`)
    if (!button || renaming) return
    renaming = true // the sidebar is not redrawn while typing
    editInPlace(button, folder?.name ?? n.title, typed => {
      renaming = false
      // A file keeps its extension, even if forgotten.
      const name = !typed || folder || n && !isPlain(own.get(id).doc) ? typed : keepExtension(typed.replaceAll('/', '-'), n.title)
      if (name === n?.title) return draw()
      const pathWith = name => notebookPath(folderName(n.folder), name, own.get(id).doc)
      const taken = name && (folder ? session.folders.some(f => f !== folder && f.name === name)
        : tree.paths().some(p => p !== pathWith(n.title) && p.toLowerCase() === pathWith(name).toLowerCase()))
      if (taken) showNotice(t(`Le nom « ${name} » est déjà pris${folder ? '' : ' dans ce répertoire'}.`, `The name “${name}” is already taken${folder ? '' : ' in this folder'}.`), 8)
      if (!name || taken) return draw()
      if (folder) {
        renameFolder(folder, name)
      } else {
        n.title = name
        workspace.rename('prof/' + id, name)
      }
      changed()
    })
  }

  /** The name is only changed here: the learner's page shows it, right away or at their next connection. */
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
      if (workspace.key?.startsWith(`u/${uid}/`)) workspace.setContext(workspace.key, belongsTo(learner))
      save()
      draw()
    }, NAME_LENGTH)
  }

  const clickOrRename = renameOnClick(sidebar, rename)

  // --- display ---
  const bar = new EveryoneBar(uid => showEveryone(everyone.source, uid))

  const spots = new Map() // "uid key" -> where the trainer was in this file, in the tab of this learner
  function notePlace() {
    if (everyone?.key && workspace.key === everyone.key) spots.set(`${everyone.uid} ${everyone.key}`, workspace.where())
  }

  /** Opens the copy of this learner or, failing that, of the first who received it; without source, the file each one has open. */
  function showEveryone(source, uid = null) {
    notePlace()
    // from one tab to another, and not on entering this view
    everyone = {source, uid, key: null, between: everyone?.source === source}
    workspace.setBar(bar.el)
    draw()
  }

  function leaveEveryone() {
    notePlace()
    everyone = null
    workspace.setBar(null)
  }

  /** The file on a learner's screen, the last one known if they are away: theirs, or the trainer's that they follow live. */
  function activeOf(uid) {
    const {at, notebooks} = session.learners[uid], followed = session.notebooks.find(n => n.id === at?.live && (n.live || n.shown))
    return followed ? {kind: 'prof', id: followed.id} : {kind: 'learner', id: notebooks.find(n => n.id === at?.nb)?.id}
  }

  /** The trainer is working in the file on screen, and it still exists: it does not change under their hands when the learner opens another. */
  function atWork() {
    const el = document.activeElement, [, uid, id] = everyone.key.split('/')
    return workspace.key === everyone.key && workspace.el.contains(el) && !bar.el.contains(el) &&
      (everyone.key.startsWith('prof/') || session.learners[uid]?.notebooks.some(n => n.id === id))
  }

  /** In the tab of a learner who has no file to show. */
  function nothingOpen(uid) {
    const l = session.learners[uid]
    showing++ // a file still on its way must not replace this text
    workspace.empty(h('p', {}, l.at?.nb && l.at.nb === theirs(l)?.id ? t(`${l.name} remplit son évaluation.`, `${l.name} is filling in their evaluation.`)
      : t(`Aucun fichier à montrer pour ${l.name} en ce moment. Le prochain que cet apprenant ouvrira s’affichera ici.`, `No file to show for ${l.name} right now. The next one this learner opens will show up here.`)))
  }

  function drawEveryone() {
    if (!everyone) return
    const {source} = everyone
    if (source && !session.notebooks.some(n => n.id === source && n.version)) {
      leaveEveryone()
      return workspace.empty(h('p', {}, t('Ce fichier n’est plus distribué.', 'This file is no longer distributed.')))
    }
    // Alphabetical order, fixed: a tab does not move when someone comes or goes.
    const people = Object.entries(session.learners).map(([uid, l]) => {
      const {kind, id} = source ? {kind: 'learner', id: l.notebooks.find(n => n.source === source)?.id} : activeOf(uid)
      const none = !id || !source && id === theirs(l)?.id, copy = !none && kind === 'learner'
      const r = copy && remote.get(`${uid}/${id}`)
      if (copy && !r && !opening.has(`${uid}/${id}`)) openRemote(uid, id).then(draw) // once: each drawing adding one more would double them endlessly
      return {uid, name: l.name, kind, id, none, key: none ? `none/${uid}/${id}` : copy ? `u/${uid}/${id}` : 'prof/' + id, ready: !source || !none, online: online.has(uid), hand: presence.get(uid)?.hand, error: r && hasError(r.doc)}
    }).sort((a, b) => byName(a.name, b.name))
    // After an update, the learner on screen has a new copy: we follow it.
    const ready = people.filter(p => p.ready)
    const target = ready.find(p => p.uid === everyone.uid) ?? (everyone.key ? null : ready.find(p => p.online) ?? ready[0])
    const moved = target && target.key !== everyone.key
    if (moved && (source || !everyone.key || target.uid !== everyone.uid || !atWork())) {
      notePlace()
      Object.assign(everyone, {uid: target.uid, key: target.key})
      // Each tab comes back to the place where it was left. When showing what each one has open, nobody clicked on this file: a large one waits to be asked for.
      const place = spots.get(`${target.uid} ${target.key}`)
      if (workspace.key === target.key) place && everyone.between && workspace.goBack(place) // the same file of the trainer, followed by both
      else if (workspace.resume?.key !== target.key) workspace.resume = {...place, key: target.key, auto: !source}
      if (target.none) nothingOpen(target.uid)
      else show(target.kind, target.id, target.uid, true)
    } else if (!target && !everyone.key && !(workspace.key === null && workspace.el.querySelector('.nobody'))) {
      workspace.empty(h('p', {className: 'nobody'}, source ? t('Aucun apprenant n’a encore reçu ce fichier.', 'No learner has received this file yet.') : t('Aucun apprenant pour l’instant.', 'No learner yet.')))
    }
    bar.update(everyone.uid, people)
  }

  const belongsTo = learner => Array(2).fill(t(`Notebook de ${learner.name}, modifiable par vous deux`, `${learner.name}’s notebook, which you can both edit`))

  let showing = 0
  async function show(kind, id, uid, inEveryone = false) {
    const turn = ++showing // a more recent click wins over a file still on its way
    if (!inEveryone) leaveEveryone()
    if (kind === 'prof') {
      const n = session.notebooks.find(n => n.id === id)
      const {doc, kernel, share, status} = own.get(id)
      const load = blobs.bytesOf
      if (workspace.holds('prof/' + id, n.title, doc, () => show(kind, id, uid, inEveryone))) return draw()
      if (workspace.key !== 'prof/' + id && !(await toOpen(n.title, doc, load)) || turn !== showing || !own.has(id)) return
      kernel.prepare?.()
      workspace.open({
        key: 'prof/' + id, title: n.title, context: audience(n), doc, load, awareness: share.awareness, status, readOnly: n.evaluation, exportable: true,
        controls: {run: c => kernel.run(c), interrupt: () => kernel.interrupt(), restart: () => kernel.restart('Python restarted.'), answer: (c, text) => kernel.answer(c, text), ask: q => kernel.ask(q), files: () => tree.modules(pathIn(folderName(n.folder)), pathOf(n))}
      })
    } else {
      const learner = session.learners[uid]
      const r = await openRemote(uid, id)
      if (turn !== showing) return
      // The type of the file is only known once its content has arrived.
      const key = `u/${uid}/${id}`, title = learner.notebooks.find(n => n.id === id)?.title ?? id, load = doc => loadFrom(uid, doc)
      if (isEmpty(r.doc)) {
        workspace.wait(key, h('p', {}, online.has(uid) ? t('Ce fichier arrive…', 'This file is on its way…') : t(`Ce fichier de ${learner.name} n’a pas encore été consulté. Il s’affichera à sa prochaine connexion.`, `This file from ${learner.name} has not been viewed yet. It will show up at their next connection.`)))
        r.doc.once('update', () => turn === showing && show(kind, id, uid, inEveryone))
        return draw()
      }
      // "See everyone's" goes from one learner to the next: nothing gets downloaded there without a click.
      if (inEveryone && !canOpen(title, r.doc)) {
        workspace.empty(h('p', {}, t('Ce fichier s’ouvre en dehors de Belay.', 'This file opens outside Belay.')), h('button', {className: 'primary', onclick: () => saveFile(title, r.doc, load)}, t('Télécharger', 'Download')))
        return draw()
      }
      if (workspace.holds(key, title, r.doc, () => show(kind, id, uid, inEveryone))) return draw()
      if (workspace.key !== key && !(await toOpen(title, r.doc, load)) || turn !== showing) return
      const order = t => cell => link.sendControl({t, nb: id, ...(typeof cell === 'string' && {cell})}, uid)
      workspace.open({
        key, title, context: belongsTo(learner), doc: r.doc, load, awareness: r.share.awareness, status: r.status, exportable: true,
        controls: {run: order('run'), interrupt: order('interrupt'), restart: order('restart'), answer: (cell, text) => link.sendControl({t: 'answer', nb: id, cell, text}, uid), ask: q => askLearner(uid, id, q)}
      })
    }
    draw()
  }

  const item = (key, label, onclick, ...extra) =>
    h('button', {className: 'item', 'data-focus': key, ariaCurrent: workspace.key === key ? 'true' : null, onclick}, h('span', {className: 'label', title: label}, label), ...extra)
  const renamable = (id, button, title = t('Double-cliquer pour renommer', 'Double-click to rename')) => {
    button.dataset.rename = id
    put(button, 'title', title)
    return button
  }
  const more = (label, onclick, id) => h('button', {className: 'more', ariaLabel: t(`Actions : ${label}`, `Actions: ${label}`), title: 'Actions', onclick, 'data-more': id}, '⋯')

  const drawFile = n => h('div', {className: 'own'},
    renamable(n.id, item('prof/' + n.id, n.title, clickOrRename(n.id, () => show('prof', n.id)),
      n.live ? h('small', {}, h('span', {className: 'live'}, t('en direct', 'live')), t(', lecture seule', ', read only')) : n.shown && h('small', {}, t('direct arrêté', 'no longer live')),
      n.version ? h('small', {}, own.get(n.id).modified ? t('distribué, modifié depuis l’envoi', 'distributed, changed since it was sent') : t('distribué, une copie chacun', 'distributed, one copy each')) : n.reserved && h('small', {}, t('réservé', 'kept back')))),
    more(n.title, e => fileMenu(e, n), n.id))

  function drawFolder(f) {
    const fold = () => ((f.collapsed = !f.collapsed), save(), draw())
    return h('div', {className: 'folder'},
    h('div', {className: 'own'},
      renamable(f.id, h('button', {className: 'item folder-name', 'data-focus': f.id, ariaExpanded: String(!f.collapsed), onclick: clickOrRename(f.id, fold, fold)},
        h('span', {className: 'caret'}), icon('folder'), h('span', {className: 'label', title: f.name}, f.name), h('small', {}, inFolder(f.id).length))),
      more(f.name, e => folderMenu(e, f), f.id)),
    !f.collapsed && h('div', {className: 'folder-body'}, !filesUnder(f.id).length && h('p', {className: 'hint'}, t('Répertoire vide.', 'Empty folder.')), inFolder(f.id).map(drawFile)))
  }

  const leftText = since => {
    const minutes = Math.floor((Date.now() - since) / 60_000)
    const time = minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`
    return minutes < 1 ? t('hors ligne depuis un instant', 'offline since just now') : t(`hors ligne depuis ${time}`, `offline for ${time}`)
  }
  setInterval(() => sidebar.querySelectorAll('[data-left]').forEach(el => put(el, 'textContent', leftText(Number(el.dataset.left)))), 20_000)

  /** All the files of a learner, sorted as on their side: the trainer's folders in their order, each followed by its subfolders, then the learner's own, and the root last. */
  function filesOf(uid, l, drawOne) {
    const groups = new Map(), put = (folder, name, el) => (groups.get(folder) ?? groups.set(folder, []).get(folder)).push({name, el})
    for (const n of l.notebooks) if (n !== theirs(l)) {
      const given = session.notebooks.find(x => x.id === n.source) // for a learner who has not come back since Belay started recording folders
      put(n.folder === undefined ? folderName(given?.folder) : n.folder, n.title, drawOne(n))
    }
    const rank = new Map(session.folders.map((f, k) => [f.name, k]))
    const top = name => (name === null ? Infinity : rank.get(name) ?? rank.get(name.split('/').map((_, k, all) => all.slice(0, -1 - k).join('/')).find(parent => rank.has(parent))) ?? rank.size)
    return [...groups].sort(([a], [b]) => (a === null) - (b === null) || top(a) - top(b) || byName(a, b)).map(([folder, list]) => {
      const rows = list.sort((a, b) => byTitle(a.name, b.name)).map(x => x.el)
      return folder === null ? rows : h('div', {className: 'learner-folder', role: 'group', ariaLabel: folder},
        h('div', {className: 'item folder-name'}, icon('folder'), h('span', {className: 'label', title: folder}, folder), h('small', {}, rows.length)), h('div', {className: 'folder-body'}, rows))
    }).flat()
  }

  function drawLearner([uid, l]) {
    const p = presence.get(uid)
    const all = expanded.has(uid)
    const here = online.has(uid) ? p?.nb : null
    const open = n => () => show('learner', n.id, uid)
    const fold = () => (expanded.delete(uid) || expanded.add(uid), draw())
    const drawOne = n => {
      const r = remote.get(`${uid}/${n.id}`)
      return h('div', {className: 'own'}, item(`u/${uid}/${n.id}`, n.title, open(n), here === n.id && h('small', {className: 'active', title: t(`${l.name} est sur ce fichier en ce moment`, `${l.name} is on this file right now`)}, t('actif', 'active')), r && hasError(r.doc) && h('small', {className: 'bad'}, t('erreur', 'error'))),
        more(t(`${n.title}, de ${l.name}`, `${n.title}, from ${l.name}`), e => menu(e.currentTarget, openItems(n.opens, open(n), () => downloadRemote(uid, n)).slice(0, -1))))
    }
    return h('div', {className: 'learner', 'data-online': String(online.has(uid))},
      h('div', {className: 'learner-row'}, renamable('learner/' + uid, h('button', {className: 'item learner-name', 'data-focus': 'learner/' + uid, ariaExpanded: String(all), onclick: clickOrRename('learner/' + uid, fold, fold)},
        h('i', {className: 'dot'}), h('span', {className: 'label'}, l.name),
        p?.hand && h('strong', {className: 'hand'}, t('Demande de l’aide', 'Asks for help')),
        h('span', {className: 'caret'}),
        left.has(uid) && h('small', {className: 'left', 'data-left': left.get(uid), textContent: leftText(left.get(uid))})),
        t('Cliquer pour afficher tous ses fichiers, double-cliquer (ou F2) pour changer son nom', 'Click to show all their files, double-click (or F2) to change their name')),
        iconButton('trash', t(`Retirer ${l.name} de la formation`, `Remove ${l.name} from the course`), () => expel(uid), 'trash')),
      all ? filesOf(uid, l, drawOne) : l.notebooks.filter(n => n.id === here && n !== theirs(l)).map(drawOne))
  }

  // --- evaluation: everything is in the top bar, gathered in one frame ---
  const answered = h('span', {className: 'count-text'})
  const collectButton = h('button', {onclick: seeEvaluations}, icon('evaluation'), sized(t('Voir les évaluations', 'See the evaluations'), t('Évaluations', 'Evaluations')))
  const evaluationItems = () => [
    [t('Ouvrir le fichier', 'Open the file'), () => show('prof', evaluation().id), false, evaluation().title],
    [t('Remplacer le fichier…', 'Replace the file…'), importEvaluation],
    [t('Supprimer…', 'Delete…'), removeEvaluation, true]
  ]
  const evaluationTools = h('div', {className: 'evaluation', role: 'group', ariaLabel: t('Évaluation', 'Evaluation')}, collectButton, answered,
    more(t('évaluation', 'evaluation'), e => menu(e.currentTarget, evaluationItems())))
  const addEvaluation = h('button', {className: 'add-evaluation', onclick: importEvaluation, title: t('Les apprenants auront alors un bouton « Évaluer la formation ».', 'The learners will then have an “Evaluate the course” button.')}, t('Ajouter une évaluation…', 'Add an evaluation…'))

  function drawEvaluation() {
    evaluationTools.hidden = !evaluation()
    addEvaluation.hidden = Boolean(evaluation())
    const done = answers(), filled = done.map(([, l]) => l.name).sort(byName), missing = unanswered(done), total = filled.length + missing.length
    const list = (heading, names) => names.length && [`${heading} (${names.length})`, ...names.map(name => `• ${name}`)].join('\n')
    put(answered, 'textContent', t(`${filled.length} sur ${total}`, `${filled.length} of ${total}`))
    put(answered, 'title', !total ? t('Aucun apprenant pour l’instant.', 'No learner yet.')
      : both(() => [list(t('Évaluation remplie', 'Evaluation filled in'), filled), list(t('Pas encore remplie', 'Not filled in yet'), missing)].filter(Boolean).join('\n\n')))
    put(collectButton, 'title', t('Voir les évaluations : les réponses arrivent ici toutes seules ; cliquez pour les ouvrir dans un fichier zip.', 'See the evaluations: the answers arrive here on their own; click to open them in a zip file.'))
  }

  /** What calls for an action, visible whatever the tab. */
  function drawAlerts() {
    const calls = present().filter(needsHelp)
    const alert = (name, text, ...buttons) => h('div', {className: 'request'}, h('span', {className: 'who', title: name}, h('strong', {}, name), h('small', {}, text)), h('span', {className: 'answers'}, buttons))
    tabs.setAlerts(new Map([
      ...calls.map(uid => {
        const name = session.learners[uid].name, title = helpAbout(uid)?.title
        return [`help/${uid}/${name}/${title}`, () => {
          const row = alert(name, title ? t(`demande de l’aide sur « ${title} »`, `is asking for help with “${title}”`) : t('demande de l’aide', 'is asking for help'),
            h('button', {className: 'primary', onclick: () => goTo(uid)}, t('Voir', 'See')),
            h('button', {className: 'close-help', title: t(`Clore la demande d’aide, chez vous et chez ${name}`, `Close the request for help, for you and for ${name}`), onclick: e => askClose(e, uid)}, t('Clore l’aide', 'Close request')))
          row.classList.add('help-call')
          return row
        }]
      }),
      ...[...waiting].map(([uid, name]) => ['enter/' + uid, () => alert(name, t('veut entrer', 'wants to come in'),
        h('button', {className: 'primary', onclick: () => admit(uid)}, t('Accepter', 'Accept')), h('button', {onclick: () => refuse(uid)}, t('Refuser', 'Decline')))])
    ]))
    const here = present().length, total = Object.keys(session.learners).length
    tabs.mark('learners', total ? t(`${here} sur ${total} en ligne${calls.length ? `, ${calls.length} ${calls.length > 1 ? 'demandent' : 'demande'} de l’aide` : ''}`, `${here} of ${total} online${calls.length ? `, ${calls.length} ${calls.length > 1 ? 'are' : 'is'} asking for help` : ''}`) : '',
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
    if (renaming || pressing()) return
    const focus = sidebar.contains(document.activeElement) && document.activeElement.dataset.focus
    // First those who are calling, then those who have just left, those who are here and those who are away.
    const rank = uid => (needsHelp(uid) ? 0 : left.has(uid) ? 1 : online.has(uid) ? 2 : 3)
    const learners = Object.entries(session.learners).sort(([a, x], [b, y]) => rank(a) - rank(b) || byName(x.name, y.name))
    const loose = inFolder(null), all = ordered(), canSend = all.some(sendable)
    // What the learners have right now, across the whole course.
    const given = all.filter(n => n.version).length, live = all.filter(n => n.live).length
    const stale = all.filter(n => n.version && sendable(n)).length
    const givenText = !given ? t('rien de distribué', 'nothing distributed') : t(`${countFr(given, 'fichier')} ${given > 1 ? 'distribués' : 'distribué'}${stale ? `, ${stale} à mettre à jour` : ''}`, `${countEn(given, 'file')} distributed${stale ? `, ${stale} to update` : ''}`)
    const liveText = live ? t(`${countFr(live, 'fichier')} en direct`, `${countEn(live, 'file')} live`) : t('rien en direct', 'nothing live')
    tabs.panel('notebooks').replaceChildren(...[
      h('div', {className: 'panel-tools'},
        addButton(addMenu, t('Créer ou importer des notebooks, des fichiers et des répertoires', 'Create or import notebooks, files and folders')),
        h('button', {onclick: distributeAny, disabled: !all.length, ariaLabel: t(() => `Distribuer, ${givenText}`, () => `Distribute, ${givenText}`), title: both(() => `${givenText}.\n${canSend ? t('Cliquez pour choisir quoi donner aux apprenants : chacun a sa copie, modifiable.', 'Click to choose what to give to the learners: each one has their own copy, which they can edit.')
          : all.length ? t('Les apprenants ont déjà tout, à jour. Cliquez pour voir la liste.', 'The learners already have everything, up to date. Click to see the list.') : t('Ajoutez d’abord des fichiers.', 'Add files first.')}`)},
          t('Distribuer', 'Distribute'), h('span', {className: 'tally', 'data-on': String(given > 0)}, String(given))),
        h('button', {onclick: chooseLive, disabled: !all.length, ariaLabel: t(() => `En direct, ${liveText}`, () => `Live, ${liveText}`), title: both(() => `${liveText}.\n${all.length ? t('Cliquez pour choisir ce que les apprenants suivent, en lecture seule.', 'Click to choose what the learners follow, read only.') : t('Ajoutez d’abord des fichiers.', 'Add files first.')}`)},
          t('En direct', 'Live'), h('span', {className: 'tally live', 'data-on': String(live > 0)}, String(live)))),
      ...session.folders.map(drawFolder),
      loose.length > 0 && h('div', {className: 'folder'}, loose.map(drawFile))
    ].filter(Boolean))
    tabs.panel('learners').replaceChildren(...[
      learners.length > 0 && h('div', {className: 'panel-head'}, h('span', {}, t(`${present().length} en ligne sur ${learners.length}`, `${present().length} of ${learners.length} online`)),
        h('button', {
          title: t('Un onglet par apprenant, avec le fichier qu’il a ouvert en ce moment. Pour voir un même fichier chez tous : onglet « Notebooks », menu « ⋯ » du fichier.', 'One tab per learner, with the file they have open right now. To see the same file for everyone: “Notebooks” tab, “⋯” menu of the file.'),
          onclick: () => showEveryone(null)
        }, t('Voir tous', 'See all'))),
      !learners.length && h('p', {className: 'hint'}, t('Envoyez le lien d’invitation. Chaque arrivée s’affichera en haut de cette barre, et vous l’accepterez d’un clic.', 'Send the invitation link. Each arrival will show up at the top of this bar, and you will accept it with a click.')),
      ...learners.map(drawLearner)
    ].filter(Boolean))
    if (focus) sidebar.querySelector(`[data-focus="${focus}"]`)?.focus()
  }
  tabs.select('notebooks')

  // --- reload: the page comes back as it was left ---
  let started = false
  const screen = screenMemory('prof/' + session.id, () => started && {...tabs.where(), file: workspace.where(), everyone: everyone && {source: everyone.source, uid: everyone.uid}, spots: [...spots], expanded: [...expanded]})
  /** Opens the last file again; false if there is none, or if it no longer exists. */
  function reopen({file, everyone}) {
    if (!file && !everyone) return false
    workspace.resume = file && {...file, auto: true}
    if (everyone && (!everyone.source || session.notebooks.some(n => n.id === everyone.source && n.version))) return showEveryone(everyone.source, everyone.uid), true
    const mine = session.notebooks.find(n => file?.key === 'prof/' + n.id)
    if (mine) return show('prof', mine.id), true
    for (const [uid, l] of Object.entries(session.learners)) {
      const n = l.notebooks.find(n => file?.key === `u/${uid}/${n.id}`)
      if (n) return show('learner', n.id, uid), true
    }
    workspace.resume = null
    return false
  }

  const copy = async () => {
    await navigator.clipboard.writeText(invite)
    invitation.style.minWidth = invitation.getBoundingClientRect().width + 'px' // nothing moves around it
    invitation.dataset.done = 'true'
    setSized(inviteText, t('Lien copié', 'Link copied'), t('Lien copié', 'Link copied'))
    setTimeout(() => {
      delete invitation.dataset.done
      invitation.style.minWidth = ''
      setSized(inviteText, ...INVITE)
    }, 2000)
  }
  const INVITE = [t('Copier le lien d’invitation', 'Copy the invitation link'), t('Copier le lien', 'Copy the link')], inviteText = sized(...INVITE)
  const invitation = h('button', {className: 'primary', title: INVITE[0], onclick: copy, 'data-invite': invite}, icon('link'), icon('done'), inviteText)
  adoptOldEvaluation()
  // Courses created before learners could add notebooks to them.
  if (!session.folders.some(f => f.space)) {
    const course = session.folders.find(f => f.name === FOLDERS.course)
    if (course) (course.space = true), save()
  }
  await Promise.all(session.notebooks.map(n => openOwn(n)))
  await adoptOldFiles()
  setOpened()
  // The count of filled evaluations also includes those who are away.
  await Promise.all(Object.entries(session.learners).map(([uid, l]) => theirs(l) && openRemote(uid, theirs(l).id)))
  put(document, 'title', t(`Formateur · ${session.title} · Belay`, `Trainer · ${session.title} · Belay`))
  app.replaceChildren(h('div', {className: 'layout'},
    topBar('teacher',
      [toggle, h('a', {href: '#', className: 'brand'}, logo(), h('span', {}, 'Belay')), h('h1', {title: session.title}, session.title),
        h('span', {className: 'role'}, t('Formateur', 'Trainer'))],
      [evaluationTools, addEvaluation],
      [backupBox(), backupTime(), invitation],
      // The evaluation is what matters at the end of a course: it is never put away in the menu.
      {steps: ['backup', 'invite', 'brand', 'title', 'evaluations', 'link', 'collect', 'unsaved'], items: gone => [
        gone('backup') && backupItem(),
        gone('evaluations') && !evaluation() && [t('Ajouter une évaluation…', 'Add an evaluation…'), importEvaluation],
        ...(evaluation() ? ['', t('Évaluation', 'Evaluation'), ...evaluationItems()] : [])
      ]}),
    h('div', {className: 'notices'}, backupNotice(), notice), sidebar, sidebarResizer(sidebar), workspace.el))
  follow({session, blobs, hashes})
  const last = screen.last()
  last?.spots?.forEach(([tab, place]) => spots.set(tab, place))
  last?.expanded.filter(accepted).forEach(uid => expanded.add(uid))
  if (setup) await applyTemplate(setup)
  else if (!(last && reopen(last)) && !openFirst(ordered())) {
    workspace.empty(h('h2', {}, t('Importez vos notebooks', 'Import your notebooks')),
      h('p', {}, t('Ils restent dans votre navigateur tant que vous ne les montrez pas ou ne les distribuez pas.', 'They stay in your browser until you show or distribute them.')),
      h('button', {className: 'primary', onclick: async () => importFiles(await pickFiles({directory: true}))}, t('Importer un répertoire', 'Import a folder')))
  }
  draw()
  if (last) tabs.goBack(last)
  started = true
}
