// Liaison pair-à-pair en étoile : le prof est actif, les apprenants sont passifs.
// Deux pairs passifs ne se découvrent jamais : aucun lien réseau entre apprenants.
import {Y, joinRoom, getRelaySockets, Awareness, encodeAwarenessUpdate, applyAwarenessUpdate, removeAwarenessStates} from '../vendor/belay-vendor.js'

const APP_ID = 'belay-notebooks/v1'
const REMOTE = Symbol('remote')
const MAX_SENDING = 16

/** L'échec d'un relais isolé est normal : seul compte le fait qu'il n'en reste aucun. */
export const relaysDown = () => !Object.values(getRelaySockets()).some(s => s.readyState === WebSocket.OPEN)

/**
 * @param accept(userId)       vrai si l'on dialogue avec cet utilisateur (identité vérifiée par Trystero)
 * @param allowed(userId)      vrai si l'on peut lui envoyer quoi que ce soit ; vérifié ici, à chaque envoi, quel que soit l'appelant
 * @param onControl(msg, userId)
 */
export function openLink({session, secret, identity, passive, relays, turn, accept, allowed, onControl, onFile, onJoin, onLeave, onError}) {
  const room = joinRoom({
    appId: APP_ID,
    password: secret,
    passive,
    ...(identity && {identity}),
    ...(turn && {turnConfig: turn}),
    ...(relays && {relayConfig: {urls: relays}})
  }, session)
  const control = room.makeAction('ctl')
  const sync = room.makeAction('sync')
  const file = room.makeAction('file')
  const shared = new Map() // clé -> document partagé

  const warn = e => console.warn('belay link', e)
  // Trystero abandonne des messages quand trop arrivent à la fois chez un pair : on en garde peu en route, les autres attendent leur tour.
  const queue = []
  let sending = 0
  const myTurn = async () => {
    if (sending >= MAX_SENDING) await new Promise(resolve => queue.push(resolve))
    else sending++
  }
  const done = () => (queue.length ? queue.shift()() : sending--)
  /** Seul passage vers le réseau : ceux qui n'ont pas été acceptés sont écartés. */
  async function send(action, data, target, options) {
    if (![target].flat().some(allowed)) return
    if (action !== file) await myTurn()
    const to = [target].flat().filter(allowed)
    if (to.length) await action.send(data, {...options, target: to}).catch(warn)
    if (action !== file) done()
  }
  const sendControl = (msg, target) => send(control, msg, target)
  const sendSync = (key, kind, bytes, target) => send(sync, bytes, target, {metadata: {key, kind}})

  room.onUserJoin(({userId}) => accept(userId) && onJoin(userId), {replay: true})
  room.onUserLeave(({userId}) => accept(userId) && onLeave(userId))
  room.onError(onError)
  // Rien n'est rendu à Trystero : il attendrait la fin du traitement, et refuserait les messages suivants.
  control.onMessage((msg, {userId}) => {
    if (accept(userId)) onControl(msg, userId)
  })
  file.onMessage((data, {userId, metadata}) => {
    if (accept(userId)) onFile?.(data instanceof ArrayBuffer ? data : new Uint8Array(data).slice().buffer, metadata?.hash, userId)
  })
  sync.onMessage((data, {userId, metadata}) => {
    const s = shared.get(metadata?.key)
    if (!s || !s.peers().includes(userId)) return
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
    if (metadata.kind === 'state') {
      sendSync(s.key, 'update', Y.encodeStateAsUpdate(s.doc, bytes), userId)
    } else if (metadata.kind === 'update' && s.canWrite(userId)) {
      Y.applyUpdate(s.doc, bytes, REMOTE)
    } else if (metadata.kind === 'cursor' && s.canWrite(userId)) {
      applyAwarenessUpdate(s.awareness, bytes, REMOTE)
    }
  })

  return {
    room,
    sendControl,
    sendFile: (bytes, hash, target) => send(file, bytes, target, {metadata: {hash}}),
    /** Seule réponse possible à quelqu'un qui n'est pas accepté : un refus, sans rien d'autre. */
    refuse: target => control.send({t: 'refused'}, {target}).catch(warn),
    /** peers() : destinataires ; canWrite(userId) : ses modifications sont-elles acceptées ? */
    share(key, doc, {peers, canWrite}) {
      const awareness = new Awareness(doc)
      const s = {key, doc, awareness, peers, canWrite}
      const send = (kind, bytes) => {
        const to = peers()
        if (to.length) sendSync(key, kind, bytes, to)
      }
      const onUpdate = (update, origin) => origin !== REMOTE && send('update', update)
      const onAwareness = ({added, updated, removed}, origin) =>
        origin !== REMOTE && send('cursor', encodeAwarenessUpdate(awareness, [...added, ...updated, ...removed]))
      doc.on('update', onUpdate)
      awareness.on('update', onAwareness)
      shared.set(key, s)
      return {
        awareness,
        /** Demande à ce pair ce qui nous manque (les deux côtés l'appellent). */
        pull: userId => {
          sendSync(key, 'state', Y.encodeStateVector(doc), userId)
          sendSync(key, 'cursor', encodeAwarenessUpdate(awareness, [doc.clientID]), userId)
        },
        forgetCursors: () => removeAwarenessStates(awareness, [...awareness.getStates().keys()].filter(id => id !== doc.clientID), REMOTE),
        close() {
          doc.off('update', onUpdate)
          awareness.off('update', onAwareness)
          awareness.destroy()
          shared.delete(key)
        }
      }
    }
  }
}
