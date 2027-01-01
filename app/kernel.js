// Python of a notebook: queue of cells, outputs written into the Yjs document.
import {t} from './lang.js'
import {cellById, cellsOf} from './notebook.js'
import {Output, Process} from './process.js'

export const FLUSH_MS = 120

/** What the worker and Pyodide say, always in English, for the status above the notebook. */
function progress(message) {
  const [, doing, names] = /^(Loading|Loaded) (.+)$/s.exec(message) ?? []
  return message === 'Loading packages…' ? t('Installation des librairies…', 'Loading packages…')
    : message === 'Installing added packages…' ? t('Installation des librairies ajoutées…', 'Installing added packages…')
    : names ? t(`${doing === 'Loading' ? 'Chargement de' : 'Chargé :'} ${names}`, `${doing} ${names}`) : message
}

export class Kernel {
  /** @param tree FileTree; cwd(): folder Python starts in */
  constructor(doc, onStatus, {tree, cwd}) {
    Object.assign(this, {doc, onStatus, tree, cwd})
    this.status = 'off'
    this.queue = []
    this.running = null // {id, out}
    // A "running" state restored from disk no longer means anything.
    doc.transact(() => cellsOf(doc).forEach(c => {
      if (c.get('state')) c.set('state', null)
      if (c.get('prompt')) c.set('prompt', null)
    }))
  }

  setStatus(status, detail = '') {
    this.status = status
    this.onStatus(status, detail)
  }

  start() {
    this.setStatus('loading', t('Démarrage de Python…', 'Starting Python…'))
    this.process = new Process('notebook', this.tree, {cwd: this.cwd(), onMessage: m => this.onMessage(m), onFail: message => this.fail(message)})
  }

  run(cellId) {
    const cell = cellById(this.doc, cellId)
    if (!cell || cell.get('type') !== 'code' || cell.get('state')) return
    cell.set('state', 'queued')
    this.queue.push(cellId)
    if (!this.process) this.start()
    this.next()
  }

  async next() {
    if (!this.process?.ready || this.running) return
    const id = this.queue.shift()
    if (!id) return this.setStatus('idle')
    const cell = cellById(this.doc, id)
    if (!cell) return this.next()
    const r = (this.running = {id, out: new Output()}), {process} = this
    this.doc.transact(() => {
      cell.set('state', 'running')
      cell.set('count', null)
      const outputs = cell.get('outputs')
      outputs.delete(0, outputs.length)
    })
    process.calm()
    this.setStatus('busy')
    const code = cell.get('source').toString()
    await process.sync()
    if (this.process !== process || this.running !== r) return // restarted in the meantime
    process.post({kind: 'run', cell: id, code, cwd: this.cwd()})
  }

  onMessage(m) {
    if (m.kind === 'ready') return this.next()
    if (m.kind === 'loading') return this.setStatus(this.status, progress(m.message))
    const r = this.running
    if (!r || r.id !== m.cell || m.kind === 'started') return
    if (m.kind === 'input') {
      this.flush()
      return cellById(this.doc, r.id)?.set('prompt', {text: m.prompt, hidden: m.hidden})
    }
    if (m.kind === 'done') {
      this.flush()
      this.running = null
      const cell = cellById(this.doc, r.id)
      cell && this.doc.transact(() => {
        cell.set('state', null)
        cell.set('prompt', null)
        cell.set('count', m.count)
      })
      // Like Jupyter: an error cancels the waiting cells.
      if (r.out.error) this.clearQueue()
      return this.next()
    }
    r.out.receive(m)
    this.flushTimer ??= setTimeout(() => this.flush(), FLUSH_MS)
  }

  /** Question from completion about the variables: promises the answer, or null if Python is stopped or busy. */
  ask(question) {
    return !this.process?.ready || this.running || this.queue.length ? Promise.resolve(null) : this.process.ask(question)
  }

  /** Answer to input(), from the owner or the trainer. */
  answer(id, text) {
    const cell = this.running?.id === id && cellById(this.doc, id)
    const prompt = cell && cell.get('prompt')
    if (!prompt) return
    cell.set('prompt', null)
    this.running.out.receive({kind: 'stream', name: 'stdout', text: `${prompt.text}${prompt.hidden ? '••••' : text}\n`})
    this.flush()
    this.process.answer(text)
  }

  flush() {
    clearTimeout(this.flushTimer)
    this.flushTimer = null
    const r = this.running
    const cell = r && cellById(this.doc, r.id)
    if (cell) r.out.writeTo(cell.get('outputs'))
  }

  clearQueue() {
    for (const id of this.queue.splice(0)) cellById(this.doc, id)?.set('state', null)
  }

  interrupt() {
    this.clearQueue()
    const {running} = this
    if (running && !this.process.interrupt(() => this.running === running)) this.restart('Execution stopped: this browser can only do so by restarting Python, its variables are lost.')
  }

  restart(message) {
    this.stop(message)
    this.start()
  }

  stop(message) {
    if (this.running && message) this.running.out.receive({kind: 'stream', name: 'stderr', text: message + '\n'})
    this.flush()
    const id = this.running?.id
    this.running = null
    const cell = id && cellById(this.doc, id)
    cell && this.doc.transact(() => (cell.set('state', null), cell.set('prompt', null)))
    this.clearQueue()
    this.process?.kill()
    this.process = null
    this.setStatus('off')
  }

  fail(message) {
    this.stop()
    this.setStatus('off', t(`Erreur du noyau : ${message}`, `Kernel error: ${message}`))
  }
}
