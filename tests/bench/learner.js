// Simulated learners: the real link and the real documents of Belay, without its interface, so that many fit in one computer.
// learner.html?first=0&count=10#j=… opens ten of them, one per iframe: the link library keeps one room per page.
import {Y, createUserIdentity, exportUserIdentity, importUserIdentity} from '../../vendor/belay-vendor.js'
import {openLink} from '../../app/link.js'
import {cellsOf, contentOf, loadIpynb} from '../../app/notebook.js'
import {relays} from '../../app/config.js'

const options = new URLSearchParams(location.search)
const LETTERS = 'abcdefghijklmnopqrstuvwxyz '

async function learner(name) {
  const [session, secret, teacher] = location.hash.slice(3).split('.')
  const identity = await importUserIdentity(exportUserIdentity(await createUserIdentity()))
  const own = new Map(), live = new Map()
  const me = {name, own, live, welcomed: false, typed: [], joined: null}
  const tell = m => link.sendControl(m, teacher)
  const link = openLink({
    session, secret, identity, passive: true, relays, turn: null,
    accept: uid => uid === teacher, allowed: uid => uid === teacher,
    onJoin: () => tell({t: 'hello', name, admitted: me.welcomed}),
    onLeave: () => (me.joined = null),
    onFile() {}, onError: e => console.warn(name, e), onControl
  })
  const {userId} = await link.room.getSelf()
  me.id = userId

  function open(map, id, key, title) {
    const doc = new Y.Doc(), share = link.share(key, doc, {peers: () => (me.joined ? [teacher] : []), canWrite: uid => uid === teacher})
    const n = {doc, share, title, sizes: []}
    map.set(id, n)
    return n
  }
  const sendList = () => tell({t: 'notebooks', list: [...own].map(([id, n]) => ({id, source: n.source, title: n.title, folder: null, opens: true}))})

  function onControl(m) {
    if (m.t === 'welcome') {
      me.welcomed = true
      me.joined = Date.now()
      sendList()
    }
    if (m.t === 'manifest') for (const g of m.given) if (!g.evaluation && !own.has(`${g.source}@${g.version}`)) tell({t: 'want', source: g.source})
    if (m.t === 'give') {
      const id = `${m.source}@${m.version}`
      if (own.has(id)) return
      const n = open(own, id, `u/${userId}/${id}`, m.title)
      n.source = m.source
      n.received = Date.now()
      loadIpynb(n.doc, m.ipynb, {keepOutputs: false})
      sendList()
      tell({t: 'where', nb: id, live: null, cell: null}) // on their screen: the trainer then follows it
    }
    if (m.t === 'live') for (const {id, title} of m.list) {
      if (!live.has(id)) {
        const n = open(live, id, 'live/' + id, title)
        // When each new length of the last cell arrived: compared with when the trainer typed it.
        n.doc.on('update', () => n.sizes.push([lastCell(n.doc)?.length ?? 0, Date.now()]))
      }
      live.get(id).share.pull(teacher)
    }
    if (m.t === 'pull') own.get(m.nb)?.share.pull(teacher)
  }

  const lastCell = doc => cellsOf(doc).get(cellsOf(doc).length - 1)?.get('source')
  /** Types at the end of the last cell, and moves the cursor each time, as the editor does. */
  me.type = (perSecond, seconds) => {
    const {doc, share} = [...own.values()][0], text = lastCell(doc), end = Date.now() + seconds * 1000
    share.awareness.setLocalStateField('user', {name, color: '#3550e0', colorLight: '#3550e033'})
    return new Promise(resolve => {
      const next = () => {
        if (Date.now() > end) return resolve()
        const c = me.typed.length % 60 === 59 ? '\n' : LETTERS[Math.floor(Math.random() * LETTERS.length)]
        text.insert(text.length, c)
        me.typed.push([text.length, Date.now()])
        const at = Y.createRelativePositionFromTypeIndex(text, text.length)
        share.awareness.setLocalStateField('cursor', {anchor: at, head: at})
        setTimeout(next, (0.5 + Math.random()) * 1000 / perSecond)
      }
      setTimeout(next, Math.random() * 1000 / perSecond)
    })
  }
  me.contents = () => Object.fromEntries([...[...own].map(([id, n]) => [`u/${userId}/${id}`, contentOf(n.doc)]), ...[...live].map(([id, n]) => ['live/' + id, contentOf(n.doc)])])
  return me
}

if (options.has('name')) parent.arrived(window, await learner(options.get('name')))
else {
  const first = Number(options.get('first')), count = Number(options.get('count'))
  window.learners = []
  window.arrived = (frame, me) => window.learners.push(me)
  for (let k = first; k < first + count; k++) {
    const frame = document.createElement('iframe')
    frame.src = `learner.html?name=${encodeURIComponent(`Learner ${String(k + 1).padStart(3, '0')}`)}${location.hash}`
    document.body.append(frame)
  }
}
