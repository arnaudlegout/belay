import {Y, IndexeddbPersistence} from '../vendor/belay-vendor.js'
import {h} from './dom.js'
import {openLink} from './link.js'
import {Kernel} from './kernel.js'
import {Workspace} from './workspace.js'
import {cellsOf, loadIpynb, makeCell, newId, contentOf, digest} from './notebook.js'
import {preload} from './preload.js'
import {relays, turn} from './config.js'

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
  const save = () => (localStorage[storageKey] = JSON.stringify(me))
  save()

  const workspace = new Workspace()
  const sidebar = h('nav', {className: 'sidebar', ariaLabel: 'Notebooks'})
  const heading = h('h1')
  const state = h('span', {className: 'connection', role: 'status'})
  const own = new Map()
  const live = new Map() // notebooks du prof, jamais enregistrés sur le disque
  let connected = false, welcomed = false, refused = false, blocked = false, hand = false
  let focused = null, pendingOpen = null, catalog = new Map(), environment = ''

  const link = openLink({
    session: id, secret, passive: true, relays, turn,
    accept: uid => uid === teacher, // tout autre pair est ignoré
    onJoin() {
      connected = true
      blocked = false
      link.sendControl({t: 'hello', name: me.name}, teacher)
      draw()
    },
    onLeave() {
      connected = welcomed = false
      for (const nb of [...own.values(), ...live.values()]) nb.share.forgetCursors()
      draw()
    },
    onControl: (m, uid) => onControl(m, uid).catch(e => console.error(e)),
    onError(e) {
      console.warn('belay room', e)
      if (e.code === 'peer-connect-failed' && !connected) (blocked = true), draw()
    }
  })
  const {userId} = await link.room.getSelf()
  const toTeacher = m => connected && welcomed && link.sendControl(m, teacher)
  const sendList = () => toTeacher({t: 'notebooks', list: me.notebooks.filter(n => !n.archived).map(({id, source, title}) => ({id, source, title}))})
  const current = source => me.notebooks.find(n => n.source === source && !n.archived)

  async function onControl(m) {
    if (m.t === 'refused') refused = true
    if (m.t === 'welcome') {
      welcomed = true
      refused = false
      me.title = m.title
      save()
      sendList()
      toTeacher({t: 'hand', up: hand})
      for (const [nb, o] of own) toTeacher({t: 'status', nb, ...o.status})
      tellWhere()
    }
    if (m.t === 'manifest') {
      catalog = new Map(m.given.map((g, order) => [g.source, {title: g.title, folder: g.folder, order}]))
      arrange()
      for (const source of m.withdrawn) await archive(current(source), 'retiré')
      // On ne demande que ce qui manque ou que le formateur a choisi de remettre à jour.
      for (const g of m.given) if (!(current(g.source)?.version >= g.version)) toTeacher({t: 'want', source: g.source})
      sendList()
    }
    if (m.t === 'give') await receive(m)
    if (m.t === 'open') {
      const n = current(m.source)
      if (n) show('own', n.id)
      else pendingOpen = m.source
    }
    if (m.t === 'live') setLive(m.list)
    const nb = own.get(m.nb)
    if (nb) {
      if (m.t === 'pull') {
        nb.share.pull(teacher)
        toTeacher({t: 'status', nb: m.nb, ...nb.status})
      }
      if (m.t === 'run') nb.kernel.run(m.cell)
      if (m.t === 'interrupt') nb.kernel.interrupt()
      if (m.t === 'restart') nb.kernel.restart('Python redémarré par le formateur.')
    }
    draw()
  }

  async function openOwn(n, fill) {
    const doc = new Y.Doc()
    const store = new IndexeddbPersistence(`belay/${id}/own/${n.id}`, doc)
    await store.whenSynced
    if (!cellsOf(doc).length) fill?.(doc)
    if (!cellsOf(doc).length) cellsOf(doc).insert(0, [makeCell()])
    const nb = {doc, store, status: {status: 'off'}}
    nb.kernel = new Kernel(doc, (status, detail) => {
      nb.status = {status, detail}
      workspace.setStatus('own/' + n.id, nb.status)
      toTeacher({t: 'status', nb: n.id, status, detail})
    })
    nb.share = link.share(`u/${userId}/${n.id}`, doc, {peers: () => (welcomed ? [teacher] : []), canWrite: uid => uid === teacher})
    nb.share.awareness.setLocalStateField('user', {name: me.name, color: '#1f6f8b', colorLight: '#1f6f8b33'})
    own.set(n.id, nb)
  }

  /** Reprend les noms, les répertoires et l'ordre du formateur. */
  function arrange() {
    for (const n of me.notebooks) if (!n.archived && catalog.has(n.source)) {
      Object.assign(n, catalog.get(n.source))
      workspace.rename('own/' + n.id, n.title)
    }
    me.notebooks.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || 0)
    save()
  }

  /** Met de côté un notebook retiré ou remplacé ; s'il n'a jamais été modifié, il n'y a rien à garder. */
  async function archive(n, reason) {
    if (!n) return
    const {doc} = own.get(n.id)
    if (workspace.key === 'own/' + n.id) workspace.empty(h('p', {}, 'Le formateur a retiré ce notebook. Si vous l’aviez modifié, votre version est dans les archives.'))
    if ((await digest(contentOf(doc))) === n.digest) {
      const nb = own.get(n.id)
      nb.kernel.stop()
      nb.share.close()
      own.delete(n.id)
      me.notebooks.splice(me.notebooks.indexOf(n), 1)
      await nb.store.clearData()
    } else {
      n.archived = true
      n.title += ` (${reason})`
    }
    save()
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
    if (wasOpen || !workspace.key || pendingOpen === source) show('own', nbId)
    if (pendingOpen === source) pendingOpen = null
  }

  function setLive(list) {
    for (const [key, nb] of live) if (!list.some(n => n.id === key)) {
      if (workspace.key === 'live/' + key) workspace.empty(h('p', {}, 'Le formateur ne montre plus ce notebook.'))
      nb.share.close()
      nb.doc.destroy()
      live.delete(key)
    }
    for (const {id: key, title} of list) {
      if (!live.has(key)) {
        const doc = new Y.Doc()
        live.set(key, {title, doc, share: link.share('live/' + key, doc, {peers: () => [teacher], canWrite: uid => uid === teacher})})
      }
      live.get(key).share.pull(teacher)
    }
  }

  function tellWhere() {
    const [kind, nb] = (workspace.key ?? '').split('/')
    toTeacher({t: 'where', nb: kind === 'own' ? nb : null, cell: focused})
  }

  const onFocus = cell => {
    if (cell === focused) return
    focused = cell
    tellWhere()
  }

  function show(kind, nbId) {
    focused = null
    if (kind === 'own') {
      const {doc, kernel, share, status} = own.get(nbId)
      workspace.open({
        key: 'own/' + nbId, title: me.notebooks.find(n => n.id === nbId).title, context: 'Mon notebook, enregistré dans ce navigateur',
        doc, awareness: share.awareness, status, exportable: true, onFocus,
        controls: {run: c => kernel.run(c), interrupt: () => kernel.interrupt(), restart: () => kernel.restart('Python redémarré.')}
      })
    } else {
      const {title, doc, share} = live.get(nbId)
      workspace.open({key: 'live/' + nbId, title, context: 'Notebook du formateur, en direct', doc, awareness: share.awareness, readOnly: true})
    }
    tellWhere()
    draw()
  }

  const item = (key, label, onclick) =>
    h('button', {className: 'item', ariaCurrent: workspace.key === key ? 'true' : null, onclick}, h('span', {className: 'label'}, label))

  const collapsed = new Set()
  const folders = () => [...new Set(me.notebooks.filter(n => !n.archived).map(n => n.folder ?? null))].sort((a, b) => (a === null) - (b === null))
  function drawFolder(name) {
    const list = me.notebooks.filter(n => !n.archived && (n.folder ?? null) === name).map(n => item('own/' + n.id, n.title, () => show('own', n.id)))
    if (name === null) return h('div', {className: 'folder'}, list)
    const closed = collapsed.has(name)
    return h('div', {className: 'folder'},
      h('button', {className: 'item folder-name', ariaExpanded: String(!closed), onclick: () => (closed ? collapsed.delete(name) : collapsed.add(name), draw())},
        h('span', {className: 'caret'}, closed ? '▸' : '▾'), h('span', {className: 'label', title: name}, name)),
      !closed && h('div', {className: 'folder-body'}, list))
  }

  function draw() {
    heading.textContent = me.title
    document.title = me.title + ' · Belay'
    state.dataset.on = String(welcomed)
    state.textContent = welcomed ? 'Relié au formateur'
      : refused ? 'Le formateur a refusé l’accès'
      : connected ? 'En attente de l’accord du formateur'
      : blocked ? 'Connexion au formateur impossible pour l’instant, nouvel essai en cours'
      : 'Formateur non connecté, travail enregistré ici'
    help.textContent = hand ? 'Annuler la demande d’aide' : 'Demander de l’aide'
    help.disabled = !welcomed
    sidebar.replaceChildren(...[
      h('section', {}, h('h3', {}, 'Formateur en direct'),
        live.size ? [...live].map(([key, n]) => item('live/' + key, n.title, () => show('live', key)))
          : h('p', {className: 'hint'}, 'Rien à suivre pour l’instant.')),
      h('section', {}, h('h3', {}, 'Mes notebooks'),
        environment && h('p', {className: 'hint'}, environment),
        folders().map(drawFolder),
        h('button', {onclick: async () => {
          const n = {id: newId(), title: `Brouillon ${me.notebooks.length + 1}`}
          await openOwn(n)
          me.notebooks.push(n)
          save()
          sendList()
          show('own', n.id)
        }}, 'Nouveau brouillon')),
      me.notebooks.some(n => n.archived) && h('section', {}, h('h3', {}, 'Archives'),
        me.notebooks.filter(n => n.archived).map(n => item('own/' + n.id, n.title, () => show('own', n.id))))].filter(Boolean))
  }

  const help = h('button', {className: 'help', onclick: () => {
    hand = !hand
    toTeacher({t: 'hand', up: hand})
    draw()
  }})
  for (const n of me.notebooks) await openOwn(n)
  app.replaceChildren(h('div', {className: 'layout'},
    h('header', {className: 'top'}, h('span', {className: 'brand'}, 'Belay'), heading, state, help),
    sidebar, workspace.el))
  const first = me.notebooks.find(n => !n.archived)
  if (first) show('own', first.id)
  else workspace.empty(h('h2', {}, `Bonjour ${me.name}`), h('p', {}, 'Vos notebooks apparaîtront ici dès que le formateur les distribuera.'))
  sendList()
  draw()
  preload((done, total, failed) => {
    environment = done < total ? `Téléchargement de Python : ${done} sur ${total}`
      : failed ? 'Python est incomplet. Le reste sera téléchargé au premier usage.' : ''
    draw()
  }).catch(e => console.warn('préchargement', e))
}
