import {Y, IndexeddbPersistence, importUserIdentity} from '../vendor/belay-vendor.js'
import {h, download} from './dom.js'
import {openLink, relaysDown} from './link.js'
import {Kernel} from './kernel.js'
import {Workspace} from './workspace.js'
import {Overview} from './overview.js'
import {cellsOf, makeCell, loadIpynb, replaceIpynb, toIpynb, hasError, newId, contentOf} from './notebook.js'
import {relays, turn} from './config.js'

export async function startTeacher(app, session) {
  const save = () => (localStorage['belay:prof:' + session.id] = JSON.stringify(session))
  const workspace = new Workspace()
  const sidebar = h('nav', {className: 'sidebar', ariaLabel: 'Notebooks et apprenants'})
  const notice = h('p', {className: 'notice', hidden: true, role: 'status'})
  const own = new Map() // id -> {doc, kernel, share, status}
  const remote = new Map() // `${uid}/${nb}` -> {doc, share, status}
  session.withdrawn ??= []
  let overview = null, overviewSource = null
  const online = new Set()
  const waiting = new Map() // uid -> nom
  const presence = new Map() // uid -> {hand, nb}

  const identity = await importUserIdentity(session.key)
  const accepted = uid => Object.hasOwn(session.learners, uid)
  const present = () => [...online].filter(accepted)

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

  function showNotice(text) {
    notice.textContent = text
    notice.hidden = false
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
    const p = presence.get(uid) ?? {}
    if (m.t === 'want') return give(m.source, uid)
    if (m.t === 'hand') presence.set(uid, {...p, hand: Boolean(m.up)})
    if (m.t === 'where') presence.set(uid, {...p, nb: m.nb, cell: m.cell})
    if (m.t === 'status') {
      const key = `${uid}/${m.nb}`
      const r = remote.get(key)
      if (r) workspace.setStatus('u/' + key, (r.status = {status: String(m.status), detail: String(m.detail ?? '')}))
      return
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
    link.sendControl({t: 'live', list: session.notebooks.filter(n => n.live).map(({id, title}) => ({id, title}))}, target)

  const sendManifest = target => link.sendControl({
    t: 'manifest',
    given: session.notebooks.filter(n => n.version).map(n => ({source: n.id, version: n.version})),
    withdrawn: session.withdrawn
  }, target)

  // Les apprenants reçoivent la version figée au moment de l'envoi, jamais les retouches en cours.
  function give(source, uid) {
    const n = session.notebooks.find(n => n.id === source)
    if (!n?.version) return
    const {title, ipynb} = JSON.parse(own.get(n.id).sent.get('snapshot'))
    link.sendControl({t: 'give', source, version: n.version, title, ipynb}, uid)
  }

  function push(n) {
    const nb = own.get(n.id)
    nb.sent.set('snapshot', JSON.stringify({title: n.title, ipynb: toIpynb(nb.doc, {keepOutputs: false})}))
    nb.sent.set('content', contentOf(nb.doc))
    // L'horodatage reste croissant même si la clé a été reprise sur un autre ordinateur.
    n.version = Date.now()
    nb.modified = false
    session.withdrawn = session.withdrawn.filter(id => id !== n.id)
    save()
    present().forEach(sendManifest)
    draw()
  }

  function withdraw(n) {
    if (!confirm(`Retirer « ${n.title} » chez tous les apprenants ? Ce qu’ils ont modifié restera dans leurs archives.`)) return false
    n.version = null
    session.withdrawn.push(n.id)
    save()
    present().forEach(sendManifest)
    draw()
    return true
  }

  function remove(n) {
    if (n.version ? !withdraw(n) : !confirm(`Supprimer « ${n.title} » de cette formation ?`)) return
    n.live = false
    present().forEach(sendLive)
    const nb = own.get(n.id)
    if (workspace.key === 'prof/' + n.id) workspace.empty(h('p', {}, 'Notebook supprimé.'))
    nb.kernel.stop()
    nb.share.close()
    nb.store.clearData()
    own.delete(n.id)
    session.notebooks.splice(session.notebooks.indexOf(n), 1)
    save()
    draw()
  }

  async function receiveList(uid, list) {
    const learner = session.learners[uid]
    learner.notebooks = list.slice(0, 200).map(n => ({id: String(n.id), source: n.source ? String(n.source) : null, title: String(n.title).slice(0, 120)}))
    save()
    for (const {id} of learner.notebooks) {
      const r = await openRemote(uid, id)
      r.share.pull(uid)
      link.sendControl({t: 'pull', nb: id}, uid)
    }
    draw()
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
      return r
    })())
    return opening.get(key)
  }

  // --- notebooks du prof ---
  async function openOwn(n, fill) {
    const {doc, store} = await openDoc('prof/' + n.id)
    const sent = (await openDoc('sent/' + n.id)).doc.getMap('sent')
    fill?.(doc)
    if (!cellsOf(doc).length) cellsOf(doc).insert(0, [makeCell()])
    const nb = {doc, store, sent, status: {status: 'off'}, modified: false}
    const compare = () => {
      const modified = Boolean(n.version) && sent.get('content') !== contentOf(doc)
      if (modified !== nb.modified) (nb.modified = modified), draw()
    }
    let timer
    cellsOf(doc).observeDeep(() => (clearTimeout(timer), (timer = setTimeout(compare, 400))))
    nb.modified = Boolean(n.version) && sent.get('content') !== contentOf(doc)
    nb.kernel = new Kernel(doc, (status, detail) => workspace.setStatus('prof/' + n.id, (nb.status = {status, detail})))
    nb.share = link.share('live/' + n.id, doc, {peers: () => (n.live ? present() : []), canWrite: () => false})
    nb.share.awareness.setLocalStateField('user', {name: 'Formateur', color: '#b4530a', colorLight: '#b4530a33'})
    own.set(n.id, nb)
  }

  async function add(title, fill) {
    const n = {id: newId(), title, live: false, version: null}
    await openOwn(n, fill)
    session.notebooks.push(n)
    save()
    show('prof', n.id)
  }

  async function importFiles(e) {
    for (const file of e.target.files) {
      try {
        const nb = JSON.parse(await file.text())
        const title = file.name.replace(/\.ipynb$/i, '')
        const same = session.notebooks.find(n => n.title === title)
        if (same && confirm(`« ${title} » existe déjà. Remplacer son contenu par ce fichier ?`)) {
          replaceIpynb(own.get(same.id).doc, nb)
          show('prof', same.id)
        } else await add(title, doc => loadIpynb(doc, nb))
      } catch (err) {
        showNotice(`${file.name} : ${err.message}`)
      }
    }
    e.target.value = ''
  }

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
    learners.sort((a, b) => b.online - a.online)
    overview.update(overviewSource, session.notebooks.filter(n => n.version), learners)
  }

  function show(kind, id, uid) {
    if (kind === 'prof') {
      const n = session.notebooks.find(n => n.id === id)
      const {doc, kernel, share, status} = own.get(id)
      workspace.open({
        key: 'prof/' + id, title: n.title, context: 'Mon notebook', doc, awareness: share.awareness, status, exportable: true,
        controls: {run: c => kernel.run(c), interrupt: () => kernel.interrupt(), restart: () => kernel.restart('Python redémarré.')}
      })
    } else {
      const learner = session.learners[uid]
      const r = remote.get(`${uid}/${id}`)
      if (!r) return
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
    h('button', {className: 'item', ariaCurrent: workspace.key === key ? 'true' : null, onclick}, h('span', {className: 'label'}, label), ...extra)

  function draw() {
    drawOverview()
    const learners = Object.entries(session.learners)
    sidebar.replaceChildren(...[
      h('section', {},
        h('h3', {}, 'Mes notebooks'),
        session.notebooks.map(n => h('div', {className: 'own'},
          item('prof/' + n.id, n.title, () => show('prof', n.id)),
          h('div', {className: 'own-actions'},
            h('label', {}, h('input', {type: 'checkbox', checked: n.live, onchange: e => {
              n.live = e.target.checked
              save()
              present().forEach(sendLive)
              draw()
            }}), 'Montrer en direct'),
            !n.version && h('button', {title: 'Chaque apprenant reçoit sa propre copie, sans les sorties', onclick: () => push(n)}, 'Distribuer')),
          h('div', {className: 'own-actions'},
            n.version && h('button', {onclick: () => showOverview(n.id)}, 'Voir chez tous'),
            n.version && h('button', {
              disabled: !own.get(n.id).modified,
              title: 'Envoie votre version actuelle. Le travail déjà fait par les apprenants va dans leurs archives.',
              onclick: () => push(n)
            }, own.get(n.id).modified ? 'Mettre à jour' : 'À jour'),
            n.version && h('button', {onclick: () => withdraw(n)}, 'Retirer'),
            !n.version && h('button', {onclick: () => remove(n)}, 'Supprimer')))),
        h('div', {className: 'row'},
          h('label', {className: 'file-button'}, 'Ouvrir .ipynb', h('input', {type: 'file', accept: '.ipynb', multiple: true, onchange: importFiles})),
          h('button', {onclick: () => add(`Notebook ${session.notebooks.length + 1}`)}, 'Nouveau'))),
      waiting.size > 0 && h('section', {className: 'waiting'},
        h('h3', {}, 'Demandent à entrer'),
        [...waiting].map(([uid, name]) => h('div', {className: 'request'},
          h('span', {className: 'label'}, name),
          h('button', {className: 'primary', onclick: () => admit(uid)}, 'Accepter'),
          h('button', {onclick: () => refuse(uid)}, 'Refuser')))),
      h('section', {},
        h('h3', {}, `Apprenants (${present().length} en ligne)`),
        !learners.length && h('p', {className: 'hint'}, 'Envoyez le lien d’invitation, puis acceptez chaque arrivée ici.'),
        learners.map(([uid, l]) => {
          const p = presence.get(uid)
          return h('div', {className: 'learner', 'data-online': String(online.has(uid))},
            h('div', {className: 'learner-name'}, h('i', {className: 'dot'}), h('span', {className: 'label'}, l.name),
              p?.hand && h('strong', {className: 'hand'}, 'Demande de l’aide')),
            l.notebooks.map(n => {
              const r = remote.get(`${uid}/${n.id}`)
              return item(`u/${uid}/${n.id}`, n.title, () => openRemote(uid, n.id).then(() => show('learner', n.id, uid)),
                online.has(uid) && p?.nb === n.id && h('small', {}, 'ici'),
                r && hasError(r.doc) && h('small', {className: 'bad'}, 'erreur'))
            }))
        }))].filter(Boolean))
  }

  const copy = async e => {
    await navigator.clipboard.writeText(invite)
    e.target.textContent = 'Lien copié'
    setTimeout(() => (e.target.textContent = 'Copier le lien d’invitation'), 2000)
  }
  for (const n of session.notebooks) await openOwn(n)
  document.title = session.title + ' · Belay'
  app.replaceChildren(h('div', {className: 'layout'},
    h('header', {className: 'top'},
      h('a', {href: '#', className: 'brand'}, 'Belay'),
      h('h1', {}, session.title),
      h('span', {className: 'role'}, 'Formateur'),
      h('button', {onclick: () => download(`cle-${session.title}.json`, JSON.stringify(session))}, 'Sauvegarder la clé'),
      h('button', {className: 'primary', onclick: copy, 'data-invite': invite}, 'Copier le lien d’invitation')),
    notice, sidebar, workspace.el))
  if (session.notebooks.length) show('prof', session.notebooks[0].id)
  else {
    workspace.empty(h('h2', {}, 'Ouvrez votre premier notebook'), h('p', {}, 'Il reste dans votre navigateur tant que vous ne le montrez pas ou ne le distribuez pas.'))
    draw()
  }
}
