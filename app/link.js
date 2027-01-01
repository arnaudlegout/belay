// Peer-to-peer star link: the trainer is active, the learners are passive.
// Two passive peers never discover each other: no network link between learners.
import {Y, joinRoom, getRelaySockets, Awareness, encodeAwarenessUpdate, applyAwarenessUpdate, removeAwarenessStates} from '../vendor/belay-vendor.js'

const APP_ID = 'belay-notebooks/v1'
const REMOTE = Symbol('remote')
const MAX_SENDING = 16

/** The failure of a single relay is normal: all that matters is whether any is left. */
export const relaysDown = () => !Object.values(getRelaySockets()).some(s => s.readyState === WebSocket.OPEN)

/**
 * @param accept(userId)       true if we talk to this user (identity checked by Trystero)
 * @param allowed(userId)      true if anything may be sent to them; checked here, for every message, whoever the caller is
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
  const shared = new Map() // key -> shared document

  const warn = e => console.warn('belay link', e)
  // Trystero drops messages when too many reach a peer at once: few are kept in flight, the others wait for their turn.
  const queue = []
  let sending = 0
  const myTurn = async () => {
    if (sending >= MAX_SENDING) await new Promise(resolve => queue.push(resolve))
    else sending++
  }
  const done = () => (queue.length ? queue.shift()() : sending--)
  /** The only way to the network: those who have not been accepted are left out. */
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
  // Nothing is returned to Trystero: it would wait for the end of the processing, and refuse the next messages.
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
    /** The only possible answer to someone who is not accepted: a refusal, and nothing else. */
    refuse: target => control.send({t: 'refused'}, {target}).catch(warn),
    /** peers(): recipients; canWrite(userId): are their changes accepted? */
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
        /** Asks this peer for what we are missing (both sides call it). */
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
