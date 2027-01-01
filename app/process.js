// Un Python dans son Web Worker, vu de la page : fichiers, arrêt, input(), questions. Sert aux notebooks (app/kernel.js) et au terminal (app/terminal.js).
const MAX_INPUT = 65536 // octets d'une réponse à input()
const MAX_STREAM = 200_000 // caractères conservés par sortie texte

export class Process {
  /**
   * @param mode notebook, ipython ou python ; cwd : répertoire de départ, facultatif
   * @param onMessage(m), onFail(message) : peuvent être remplacés ensuite
   */
  constructor(mode, tree, {cwd, onMessage, onFail} = {}) {
    Object.assign(this, {tree, onMessage, onFail})
    this.synced = new Map() // fichiers qu'il a déjà
    this.questions = new Map() // en attente de réponse
    this.asked = 0
    this.signal = self.crossOriginIsolated ? new Uint8Array(new SharedArrayBuffer(2)) : null
    this.inputBuffer = self.crossOriginIsolated ? new SharedArrayBuffer(8 + MAX_INPUT) : null
    const worker = (this.worker = new Worker(new URL('./kernel-worker.js', import.meta.url), {type: 'module'}))
    worker.onmessage = ({data: m}) => {
      if (this.dead) return
      if (m.kind === 'answered') return this.questions.get(m.id)?.(m.result)
      if (m.kind === 'saved') return this.tree.save(m, this.synced)
      if (m.kind === 'fatal') return this.fail(m.message)
      if (m.kind === 'ready') this.ready = true
      this.onMessage?.(m)
    }
    worker.onerror = e => this.dead || this.fail(e.message || 'Python could not start')
    worker.postMessage({kind: 'boot', mode, interruptBuffer: this.signal, inputBuffer: this.inputBuffer, cwd})
  }

  post(message) {
    this.worker.postMessage(message)
  }

  /** Gives it the course files that have changed. One at a time: two overlapping calls could deliver an old version after the new one, or let the program start before its files. */
  sync() {
    return (this.syncing = (this.syncing ?? Promise.resolve()).then(async () => {
      const {files, removed} = await this.tree.changes(this.synced).catch(e => (console.warn('fichiers', e), {files: [], removed: []}))
      if (!this.dead && files.length + removed.length) this.post({kind: 'files', files, removed})
    }))
  }

  /** Question sur les variables ou sur le code tapé : promet la réponse, ou null s'il s'arrête avant. */
  ask(question) {
    const id = ++this.asked
    return new Promise(resolve => {
      this.questions.set(id, result => (this.questions.delete(id), resolve(result)))
      this.post({kind: 'ask', id, question: JSON.stringify(question)})
    })
  }

  /** Réponse à input(). */
  answer(text) {
    const bytes = new TextEncoder().encode(text).slice(0, MAX_INPUT)
    new Uint8Array(this.inputBuffer, 8).set(bytes)
    const flag = new Int32Array(this.inputBuffer, 0, 2)
    flag[1] = bytes.length
    Atomics.store(flag, 0, 1)
    Atomics.notify(flag, 0)
  }

  /** Oublie un arrêt demandé plus tôt. */
  calm() {
    this.signal?.fill(0)
  }

  /** Ctrl+C. Python perd parfois un signal (2 à 4 % des cas mesurés) : on insiste jusqu'à l'accusé de réception, tant que active() est vrai. Faux si ce navigateur ne le permet pas. */
  interrupt(active) {
    if (!this.signal) return false
    this.signal[1] = 0
    const send = () => {
      if (this.dead || !active() || this.signal[1]) return
      this.signal[0] = 2 // SIGINT
      setTimeout(send, 200)
    }
    send()
    return true
  }
  get interrupted() {
    return Boolean(this.signal?.[1])
  }

  fail(message) {
    const {onFail} = this
    this.kill()
    onFail?.(message)
  }

  /** Fonctionne même si le code ne répond plus. */
  kill() {
    this.dead = true
    this.worker.terminate()
    for (const answer of [...this.questions.values()]) answer(null)
  }
}

/** Sorties d'une exécution, recopiées de temps en temps dans le document partagé. */
export class Output {
  list = []
  dirtyFrom = 0
  clearNext = false
  error = false

  /** m : message du worker. */
  receive({kind, cell, wait, ...rest}) {
    if (kind === 'clear_output') return wait ? void (this.clearNext = true) : this.reset()
    if (this.clearNext) this.reset()
    const {list} = this, last = list.at(-1)
    if (kind === 'stream' && last?.output_type === 'stream' && last.name === rest.name) {
      if (last.truncated) return
      let text = last.text + rest.text
      const truncated = text.length > MAX_STREAM
      if (truncated) text = text.slice(0, MAX_STREAM) + '\n… output truncated'
      list[list.length - 1] = {...last, text, ...(truncated && {truncated})}
      this.dirtyFrom = Math.min(this.dirtyFrom, list.length - 1)
      return
    }
    if (kind === 'error') this.error = true
    this.dirtyFrom = Math.min(this.dirtyFrom, list.length)
    list.push({output_type: kind, ...rest})
  }

  reset() {
    this.list = []
    this.dirtyFrom = 0
    this.clearNext = false
  }

  /** target : Y.Array des sorties. */
  writeTo(target) {
    target.doc.transact(() => {
      const from = Math.min(this.dirtyFrom, target.length)
      target.delete(from, target.length - from)
      target.insert(from, this.list.slice(from))
    })
    this.dirtyFrom = this.list.length
  }
}
