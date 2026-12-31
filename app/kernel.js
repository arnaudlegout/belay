// Pilote d'un noyau : file d'attente de cellules, écriture des sorties dans le document Yjs.
import {cellById, cellsOf} from './notebook.js'

const FLUSH_MS = 120
const MAX_STREAM = 200_000 // caractères conservés par sortie texte

export class Kernel {
  constructor(doc, onStatus) {
    this.doc = doc
    this.onStatus = onStatus
    this.status = 'off'
    this.queue = []
    this.running = null
    // Un état « en cours » restauré du disque ne correspond plus à rien.
    doc.transact(() => cellsOf(doc).forEach(c => c.get('state') && c.set('state', null)))
  }

  setStatus(status, detail = '') {
    this.status = status
    this.onStatus(status, detail)
  }

  start() {
    this.setStatus('loading', 'Démarrage de Python…')
    this.ready = false
    this.interruptBuffer = self.crossOriginIsolated ? new Uint8Array(new SharedArrayBuffer(1)) : null
    const worker = (this.worker = new Worker(new URL('./kernel-worker.js', import.meta.url), {type: 'module'}))
    worker.onmessage = e => this.worker === worker && this.onMessage(e.data)
    worker.onerror = e => this.worker === worker && this.fail(e.message || 'le noyau n’a pas pu démarrer')
    worker.postMessage({kind: 'boot', interruptBuffer: this.interruptBuffer})
  }

  run(cellId) {
    const cell = cellById(this.doc, cellId)
    if (!cell || cell.get('type') !== 'code' || cell.get('state')) return
    cell.set('state', 'queued')
    this.queue.push(cellId)
    if (!this.worker) this.start()
    this.next()
  }

  next() {
    if (!this.ready || this.running) return
    const id = this.queue.shift()
    if (!id) return this.setStatus('idle')
    const cell = cellById(this.doc, id)
    if (!cell) return this.next()
    this.running = {id, outputs: [], dirtyFrom: 0, clearNext: false, error: false}
    this.doc.transact(() => {
      cell.set('state', 'running')
      cell.set('count', null)
      const outputs = cell.get('outputs')
      outputs.delete(0, outputs.length)
    })
    if (this.interruptBuffer) this.interruptBuffer[0] = 0
    this.setStatus('busy')
    this.worker.postMessage({kind: 'run', cell: id, code: cell.get('source').toString()})
  }

  onMessage(m) {
    if (m.kind === 'ready') {
      this.ready = true
      return this.next()
    }
    if (m.kind === 'fatal') return this.fail(m.message)
    if (m.kind === 'loading') return this.setStatus(this.status, m.message)
    const r = this.running
    if (!r || r.id !== m.cell) return
    if (m.kind === 'done') {
      this.flush()
      this.running = null
      const cell = cellById(this.doc, r.id)
      cell && this.doc.transact(() => {
        cell.set('state', null)
        cell.set('count', m.count)
      })
      // Comme Jupyter : une erreur annule les cellules en attente.
      if (r.error) this.clearQueue()
      return this.next()
    }
    if (m.kind === 'clear_output') {
      if (m.wait) r.clearNext = true
      else this.reset(r)
    } else {
      if (r.clearNext) this.reset(r)
      this.append(r, m)
    }
    this.flushTimer ??= setTimeout(() => this.flush(), FLUSH_MS)
  }

  reset(r) {
    r.outputs = []
    r.dirtyFrom = 0
    r.clearNext = false
  }

  append(r, {kind, cell, ...rest}) {
    const last = r.outputs.at(-1)
    if (kind === 'stream' && last?.output_type === 'stream' && last.name === rest.name) {
      if (last.truncated) return
      let text = last.text + rest.text
      const truncated = text.length > MAX_STREAM
      if (truncated) text = text.slice(0, MAX_STREAM) + '\n… sortie tronquée'
      r.outputs[r.outputs.length - 1] = {...last, text, ...(truncated && {truncated})}
      r.dirtyFrom = Math.min(r.dirtyFrom, r.outputs.length - 1)
      return
    }
    if (kind === 'error') r.error = true
    r.dirtyFrom = Math.min(r.dirtyFrom, r.outputs.length)
    r.outputs.push({output_type: kind, ...rest})
  }

  flush() {
    clearTimeout(this.flushTimer)
    this.flushTimer = null
    const r = this.running
    const cell = r && cellById(this.doc, r.id)
    if (!cell) return
    const target = cell.get('outputs')
    this.doc.transact(() => {
      const from = Math.min(r.dirtyFrom, target.length)
      target.delete(from, target.length - from)
      target.insert(from, r.outputs.slice(from))
    })
    r.dirtyFrom = r.outputs.length
  }

  clearQueue() {
    for (const id of this.queue.splice(0)) cellById(this.doc, id)?.set('state', null)
  }

  interrupt() {
    this.clearQueue()
    if (!this.running) return
    if (this.interruptBuffer) this.interruptBuffer[0] = 2 // SIGINT
    else this.restart('Exécution arrêtée : ce navigateur impose un redémarrage de Python, les variables sont perdues.')
  }

  // Tue le worker : fonctionne même si le code ne répond plus.
  restart(message) {
    this.stop(message)
    this.start()
  }

  stop(message) {
    if (this.running && message) this.append(this.running, {kind: 'stream', name: 'stderr', text: message + '\n'})
    this.flush()
    const id = this.running?.id
    this.running = null
    if (id) cellById(this.doc, id)?.set('state', null)
    this.clearQueue()
    this.worker?.terminate()
    this.worker = null
    this.ready = false
    this.setStatus('off')
  }

  fail(message) {
    this.stop()
    this.setStatus('off', 'Erreur du noyau : ' + message)
  }
}
