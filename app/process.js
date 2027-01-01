// A Python in its Web Worker, seen from the page: files, stop, input(), questions. Used by notebooks (app/kernel.js) and by the terminal (app/terminal.js).
const MAX_INPUT = 65536 // bytes of an answer to input()
const MAX_STREAM = 200_000 // characters kept per text output

export class Process {
  /**
   * @param mode notebook, ipython or python; cwd: starting folder, optional
   * @param onMessage(m), onFail(message): can be replaced later
   */
  constructor(mode, tree, {cwd, onMessage, onFail} = {}) {
    Object.assign(this, {tree, onMessage, onFail})
    this.synced = new Map() // files it already has
    this.questions = new Map() // waiting for an answer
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

  /** Question about the variables or the code being typed: promises the answer, or null if it stops before. */
  ask(question) {
    const id = ++this.asked
    return new Promise(resolve => {
      this.questions.set(id, result => (this.questions.delete(id), resolve(result)))
      this.post({kind: 'ask', id, question: JSON.stringify(question)})
    })
  }

  /** Answer to input(). */
  answer(text) {
    const bytes = new TextEncoder().encode(text).slice(0, MAX_INPUT)
    new Uint8Array(this.inputBuffer, 8).set(bytes)
    const flag = new Int32Array(this.inputBuffer, 0, 2)
    flag[1] = bytes.length
    Atomics.store(flag, 0, 1)
    Atomics.notify(flag, 0)
  }

  /** Forgets a stop requested earlier. */
  calm() {
    this.signal?.fill(0)
  }

  /** Ctrl+C. Python sometimes loses a signal (2 to 4% of the measured cases): we insist until the acknowledgement, as long as active() is true. False if this browser does not allow it. */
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

  /** Works even if the code no longer responds. */
  kill() {
    this.dead = true
    this.worker.terminate()
    for (const answer of [...this.questions.values()]) answer(null)
  }
}

/** Outputs of a run, copied from time to time into the shared document. */
export class Output {
  list = []
  dirtyFrom = 0
  clearNext = false
  error = false

  /** m: message from the worker. */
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

  /** target: Y.Array of the outputs. */
  writeTo(target) {
    target.doc.transact(() => {
      const from = Math.min(this.dirtyFrom, target.length)
      target.delete(from, target.length - from)
      target.insert(from, this.list.slice(from))
    })
    this.dirtyFrom = this.list.length
  }
}
