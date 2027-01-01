// Terminal d'un fichier Python : le petit shell (app/shell.js), et les Python qu'il lance, chacun neuf comme dans un vrai terminal.
// Ce qui s'affiche est dans le document du fichier, à part de son texte : le formateur le voit chez un apprenant, et chacun le voit en direct.
//   terminal : [{id, mode, prompt, input, outputs, state, ask, error}]   shell : {prompt, mode, history}
import {Y} from '../vendor/belay-vendor.js'
import {FLUSH_MS} from './kernel.js'
import {newId} from './notebook.js'
import {installedPackages} from './preload.js'
import {Output, Process} from './process.js'
import {Problem, Shell, help, parse, quoted} from './shell.js'

/** Ce qu'envoie le bouton ▷ : lancer ce fichier. */
export const RUN_FILE = '\0'
const KEPT = 200 // commandes gardées à l'écran et dans l'historique
const PATIENCE_MS = 1500 // un programme qui ignore Ctrl+C est arrêté de force
const ENDING = /^\s*(exit|quit)\s*(\(\s*\))?\s*;?\s*$/

const added = new Set() // « pip install », pour tous les terminaux de la page
let spare = null // un Python prêt d'avance : un programme simple part aussitôt
const failSpare = {onFail: message => console.warn('terminal', message)}
function prewarm(tree) {
  if (spare && !spare.dead) return
  spare = new Process('python', tree, failSpare)
  spare.sync()
}
function takePython(tree) {
  const process = spare && !spare.dead ? spare : new Process('python', tree)
  spare = null
  return process
}

export const entriesOf = doc => doc.getArray('terminal')
export const shellOf = doc => doc.getMap('shell')

export class Terminal {
  /** @param tree FileTree ; cwd() : répertoire du fichier ; path() : son chemin */
  constructor(doc, onStatus, {tree, cwd, path}) {
    Object.assign(this, {doc, onStatus, tree, path, entries: entriesOf(doc), shared: shellOf(doc)})
    this.shell = new Shell({tree, home: cwd, confirm: question => this.question(question)})
    this.shell.self = path
    this.mode = 'shell' // ou python, ipython : l'interpréteur ouvert
    this.running = null // {id, entry, out}
    this.process = null
    // Ce qui tournait avant un rechargement ne tourne plus.
    doc.transact(() => this.entries.forEach(e => {
      if (e.get('state')) e.set('state', null)
      if (e.get('ask')) e.set('ask', null)
    }))
  }

  setStatus(status, detail = '') {
    this.onStatus(status, detail)
  }
  rest = () => this.setStatus(this.mode === 'shell' ? 'off' : 'idle')

  share(key, value) {
    if (JSON.stringify(this.shared.get(key)) !== JSON.stringify(value)) this.shared.set(key, value)
  }
  /** L'invite suivante. */
  showPrompt() {
    this.doc.transact(() => {
      this.share('mode', this.mode)
      this.share('prompt', {shell: () => this.shell.prompt(), python: () => '>>> ', ipython: () => `In [${this.count}]: `}[this.mode]())
    })
  }

  /** Le fichier vient de s'ouvrir à l'écran. */
  prepare() {
    if (!this.running) this.showPrompt()
    prewarm(this.tree)
  }

  // --- une ligne ---
  async run(line) {
    if (this.running) return
    if (line === RUN_FILE) {
      if (this.mode === 'python') this.close()
      const file = quoted(this.shell.relative(this.path()))
      line = this.mode === 'ipython' ? `%run ${file}` : `python ${file}`
    }
    line = String(line).replace(/\r\n?/g, '\n')
    // Plusieurs lignes collées dans le shell : autant de commandes.
    if (this.mode === 'shell' && line.trim().includes('\n')) {
      for (const one of line.split('\n').filter(l => l.trim())) if ((await this.run(one)) === null) break
      return
    }
    return this.submit(line.trimEnd())
  }

  async submit(line) {
    const r = this.begin(line)
    let status = 0
    try {
      if (line.trim()) status = await (this.mode === 'shell' ? this.command(line, r) : this.feed(line))
    } catch (e) {
      if (!(e instanceof Problem)) console.error(e)
      this.print(`${e.message}\n`, 'stderr')
      status = 1
    }
    if (this.running !== r) return null // arrêté de force
    this.finish(status)
    return status
  }

  begin(line) {
    this.showPrompt()
    const entry = new Y.Map(), id = newId()
    this.doc.transact(() => {
      for (const [key, value] of Object.entries({id, mode: this.mode, prompt: this.shared.get('prompt'), input: line, outputs: new Y.Array(), state: 'running', ask: null})) entry.set(key, value)
      this.entries.push([entry])
      if (this.entries.length > KEPT) this.entries.delete(0, this.entries.length - KEPT)
      const history = this.shared.get('history') ?? [], kind = this.mode === 'shell' ? 'shell' : 'python', last = history.findLast(([k]) => k === kind)
      if (line.trim() && last?.[1] !== line) this.shared.set('history', [...history, [kind, line]].slice(-KEPT))
    })
    return (this.running = {id, entry, out: new Output()})
  }

  finish(status) {
    this.flush()
    const {entry, erased, out} = this.running
    this.running = null
    this.doc.transact(() => {
      entry.set('state', null)
      entry.set('ask', null)
      if (status || out.error) entry.set('error', true)
      if (erased) this.entries.delete(0, this.entries.length)
      this.showPrompt()
    })
    this.rest()
  }

  print(text, name = 'stdout') {
    if (!text || !this.running) return
    this.running.out.receive({kind: 'stream', name, text})
    this.flushTimer ??= setTimeout(() => this.flush(), FLUSH_MS)
  }

  flush() {
    clearTimeout(this.flushTimer)
    this.flushTimer = null
    if (this.running) this.running.out.writeTo(this.running.entry.get('outputs'))
  }

  // --- shell ---
  async command(line, r) {
    const words = parse(line)
    if (!words.length) return 0
    const [name, ...rest] = words.map(w => w.text)
    if (/^python(3(\.\d+)?)?$/.test(name)) return this.python(words.slice(1))
    if (name === 'ipython' || name === 'ipython3') return rest.length ? this.refuse('ipython: arguments are not supported here. Once IPython is open, use %run a.py') : this.open('ipython')
    if (name === 'pip' || name === 'pip3') return this.pip(rest)
    if (name === 'clear') return (r.erased = true), 0
    if (name === 'help') return this.print(help()), 0
    if (name === 'history') return this.print((this.shared.get('history') ?? []).filter(([kind]) => kind === 'shell').map(([, text], k) => `${String(k + 1).padStart(4)}  ${text}\n`).join('')), 0
    if (name === 'exit') return this.print('This terminal stays open with its file. Use exit to leave python or ipython.\n'), 0
    return this.shell.execute(words, text => this.print(text), text => this.print(text, 'stderr'))
  }
  refuse(text) {
    this.print(text + '\n', 'stderr')
    return 1
  }

  async python(words) {
    const args = words.flatMap(w => this.shell.expand(w)), option = args[0]?.startsWith('-') ? args.shift() : null
    if (option === '-m' && args[0] === 'pip') return this.pip(args.slice(1))
    if (option === '--version' || option === '-V') return this.launch({kind: 'version'})
    if (option && option !== '-i') return this.refuse(`python: option ${option} is not supported here. Available: python a.py, python -i a.py, python --version, python -m pip`)
    if (!args.length) return this.open('python')
    await this.tree.saving
    const path = this.shell.resolve(args[0]), file = this.shell.files().get(path)
    if (!file) return this.refuse(`python: can't open file '${path}': [Errno 2] No such file or directory`)
    if (/\.ipynb$/i.test(path)) return this.refuse(`python: '${args[0]}' is a notebook: open it in Belay to run it`)
    return this.launch({kind: 'program', path, argv: args, interactive: option === '-i'})
  }

  async pip([command, ...args]) {
    if (command === 'list' && !args.length) return this.print(await installedPackages([...added])), 0
    const names = args.filter(a => !/^(-q|-U|--quiet|--upgrade)$/.test(a))
    if (command !== 'install' || !names.length || names.some(a => a.startsWith('-'))) return this.refuse('pip: only pip list and pip install <package> are supported here')
    const status = await this.launch({kind: 'pip', names})
    if (!status) names.forEach(n => added.add(n))
    return status
  }

  // --- Python ---
  /** Un Python neuf, pour une seule tâche ; il reste ouvert après « python -i ». */
  async launch(order) {
    this.setStatus('loading', 'Starting Python…')
    const process = this.adopt(takePython(this.tree)), {interactive} = order
    const {status, killed} = await this.order({...order, cwd: this.shell.cwd, packages: [...added]})
    if (killed) return status
    if (interactive) this.mode = 'python'
    else this.drop(process)
    return status
  }

  async open(mode) {
    this.setStatus('loading', mode === 'python' ? 'Starting Python…' : 'Starting IPython…')
    this.adopt(mode === 'python' ? takePython(this.tree) : new Process('ipython', this.tree))
    const {status, killed} = await this.order({kind: 'open', cwd: this.shell.cwd, packages: [...added]})
    if (killed) return status
    if (status) return this.close(), status
    this.mode = mode
    this.count = 1
    return 0
  }

  adopt(process) {
    this.process = process
    process.onMessage = m => this.onMessage(m)
    process.onFail = message => {
      this.print(`Python stopped: ${message}\n`, 'stderr')
      this.lost(1)
    }
    return process
  }

  /** Promet la fin de ce qu'on lui demande : {status, count}, avec killed s'il a fallu l'arrêter. */
  async order(message) {
    const {process, running} = this
    process.calm()
    await process.sync()
    if (process.dead) return {status: 1, killed: true}
    return new Promise(resolve => {
      running.resolve = resolve
      process.post({...message, cell: running.id})
    })
  }

  /** Une entrée de l'interpréteur ouvert. */
  async feed(line) {
    if (ENDING.test(line)) return this.close(), 0
    if (/^\s*clear\s*$/.test(line)) return (this.running.erased = true), 0 // aussi Ctrl+L
    this.setStatus('busy')
    const {count, status, killed} = await this.order({kind: 'run', code: line})
    if (killed) return status
    if (this.mode === 'ipython') this.count = (count ?? this.count) + 1
    else if (count >= 0) return this.close(), count // sys.exit()
    return status ?? (count < 0 ? 1 : 0)
  }

  /** Referme l'interpréteur : ses variables sont perdues. */
  close() {
    this.drop(this.process)
    this.mode = 'shell'
    if (!this.running) this.showPrompt(), this.rest()
  }
  drop(process) {
    process?.kill()
    if (this.process === process) this.process = null
    prewarm(this.tree)
  }
  lost(status) {
    const resolve = this.running?.resolve
    this.drop(this.process)
    this.mode = 'shell'
    resolve ? resolve({status, killed: true}) : this.running || (this.showPrompt(), this.rest())
  }

  onMessage(m) {
    const r = this.running
    if (!r || m.cell !== undefined && m.cell !== r.id) return
    if (m.kind === 'ready') return
    if (m.kind === 'loading') return this.setStatus('loading', m.message)
    if (m.kind === 'started') return this.setStatus('busy')
    if (m.kind === 'done') return r.resolve(m)
    if (m.kind === 'input') {
      // Seule la dernière ligne de la question reste devant la réponse.
      const cut = m.prompt.lastIndexOf('\n') + 1
      this.print(m.prompt.slice(0, cut))
      this.flush()
      return r.entry.set('ask', {text: m.prompt.slice(cut), hidden: m.hidden})
    }
    r.out.receive(m)
    this.flushTimer ??= setTimeout(() => this.flush(), FLUSH_MS)
  }

  /** Question du shell lui-même : promet la réponse, ou null si Ctrl+C. */
  question(text) {
    this.flush()
    this.running.entry.set('ask', {text, hidden: false})
    return new Promise(resolve => (this.running.reply = resolve))
  }

  /** Réponse à input() ou à une question du shell, venue du propriétaire ou du formateur. */
  answer(id, text) {
    const r = this.running, ask = r?.id === id && r.entry.get('ask')
    if (!ask) return
    r.entry.set('ask', null)
    this.print(`${ask.text}${ask.hidden ? '' : text}\n`)
    this.flush()
    if (!r.reply) return this.process.answer(text)
    const {reply} = r
    r.reply = null
    reply(text)
  }

  /** Ctrl+C */
  interrupt() {
    const r = this.running
    if (!r) return
    const asked = r.entry.get('ask')
    r.entry.set('ask', null)
    this.print(`${asked?.text ?? ''}^C\n`)
    if (r.reply) return r.reply(null)
    const {process} = this, interpreter = this.mode !== 'shell'
    if (!process) return
    const kill = text => {
      if (this.running !== r || this.process !== process || process.interrupted) return
      if (text) this.print(text + '\n', 'stderr')
      this.lost(130)
    }
    // Dans un interpréteur, on n'arrête jamais de force : ses variables seraient perdues. « Repartir à neuf » le fait.
    if (!process.interrupt(() => this.running === r)) kill(interpreter ? 'This browser can only stop the program by closing the interpreter: its variables are lost.' : '')
    else if (!interpreter) setTimeout(kill, PATIENCE_MS)
  }

  clear() {
    this.doc.transact(() => this.entries.delete(0, this.entries.length - (this.running ? 1 : 0)))
  }

  /** « Repartir à neuf » : tout s'arrête et s'efface ; l'historique des commandes reste. */
  restart() {
    this.stop()
    this.shell.place = null
    this.clear()
    this.prepare()
  }

  /** Le fichier s'en va, ou l'on repart à neuf. */
  stop() {
    this.flush()
    const r = this.running
    this.running = null
    r?.entry.set('state', null)
    r?.entry.set('ask', null)
    r?.reply?.(null)
    this.process?.kill()
    this.process = null
    r?.resolve?.({status: 1, killed: true})
    this.mode = 'shell'
    this.rest()
  }

  /** {shell: ligne} : ce que propose Tab ; {check: code} : le code tapé est-il complet ? Sinon, question de la complétion. */
  ask(question) {
    if (this.running) return Promise.resolve(null)
    if (this.mode === 'shell') return Promise.resolve('shell' in question ? this.shell.complete(question.shell) : null)
    return 'shell' in question ? Promise.resolve(null) : this.process.ask(question)
  }
}
