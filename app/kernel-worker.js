// A Python in a Web Worker. mode: 'notebook' (IPython and the usual libraries), 'ipython' (the same, for the terminal)
// or 'python' (a bare Python, for a single program or the ">>>" interpreter). Missing libraries are installed when the code imports them.
import {PYODIDE, PRELOAD, WHEELS} from './config.js'

const PARTS = {notebook: ['base.py', 'kernel.py', 'complete.py'], ipython: ['base.py', 'kernel.py', 'complete.py'], python: ['base.py', 'process.py', 'complete.py']}
const PACKAGES = {notebook: [...PRELOAD, ...Object.values(WHEELS)], ipython: ['ipython', 'micropip', 'pyodide-http'], python: []}

let pyodide, python, interrupts, answers, home, current = null

self.belayEmit = (kind, json) => postMessage({kind, cell: current, ...JSON.parse(json)})

// interrupts: [signal, acknowledgement]
self.belayInterrupted = () => {
  interrupts[0] = 0
  interrupts[1] = 1
}

/** Blocks Python until the page answers; null if the computation is interrupted. */
self.belayInput = (prompt, hidden) => {
  if (!answers) throw new Error('input() needs a recent browser (Chrome, Edge or Firefox)')
  const flag = new Int32Array(answers, 0, 2)
  Atomics.store(flag, 0, 0)
  postMessage({kind: 'input', cell: current, prompt, hidden})
  while (Atomics.wait(flag, 0, 0, 200) === 'timed-out') {
    if (interrupts[0] === 2) {
      self.belayInterrupted()
      return null
    }
  }
  return new TextDecoder().decode(new Uint8Array(answers, 8, flag[1]).slice())
}

const clock = self.crossOriginIsolated ? new Int32Array(new SharedArrayBuffer(4)) : null
/** Waits: 'done', 'stopped' if a stop is requested meanwhile, or null if this browser cannot do it. */
self.belaySleep = seconds => {
  if (!clock || !interrupts) return null
  const end = performance.now() + seconds * 1000
  for (let left; (left = end - performance.now()) > 0; ) {
    Atomics.wait(clock, 0, 0, Math.min(left, 100))
    if (interrupts[0] === 2) {
      self.belayInterrupted()
      return 'stopped'
    }
  }
  return 'done'
}

async function boot({mode, interruptBuffer, inputBuffer, cwd}) {
  interrupts = interruptBuffer
  answers = inputBuffer
  const {loadPyodide} = await import(PYODIDE + 'pyodide.mjs')
  pyodide = await loadPyodide({indexURL: PYODIDE})
  if (PACKAGES[mode].length) {
    postMessage({kind: 'loading', message: 'Loading packages…'})
    await pyodide.loadPackage(PACKAGES[mode], {messageCallback() {}})
  }
  for (const name of PARTS[mode]) await pyodide.runPythonAsync(await (await fetch(new URL('./' + name, import.meta.url))).text(), {filename: name})
  python = name => pyodide.globals.get(name)
  if (cwd) python('_enter')(home = cwd)
  postMessage({kind: 'ready'})
}

const say = message => postMessage({kind: 'loading', cell: current, message})
const options = {messageCallback: say, errorCallback() {}}

async function loadImports(code, script) {
  const proxy = python('_prepare')(code, script ?? '')
  const names = proxy.toJs()
  proxy.destroy?.()
  if (!names.length) return
  const wheels = names.filter(n => WHEELS[n] && !pyodide.loadedPackages[n])
  await pyodide.loadPackagesFromImports([...names, ...(wheels.length ? ['numpy', 'pandas', 'matplotlib'] : [])].map(n => 'import ' + n).join('\n'), options) // seaborn relies on them
  if (wheels.length) await pyodide.loadPackage(wheels.map(n => WHEELS[n]), options)
}

/** Packages added by "pip install" in this page: each new Python gets them too. */
async function loadInstalled(names) {
  if (!names?.length) return
  say('Installing added packages…')
  await pyodide.loadPackage('micropip', options)
  await pyodide.pyimport('micropip').install(names)
}

function receive({files, removed}) {
  for (const path of removed) if (pyodide.FS.analyzePath(path).exists) pyodide.FS.unlink(path)
  for (const {path, bytes} of files) {
    pyodide.FS.mkdirTree(path.slice(0, path.lastIndexOf('/')))
    pyodide.FS.writeFile(path, new Uint8Array(bytes))
  }
  python('_received')(JSON.stringify([files.filter(f => f.notebook).map(f => f.path), [...files.map(f => f.path), ...removed]]))
}

/** Hands the page the files that the code has created, changed or deleted. */
function report() {
  const [changed, removed] = JSON.parse(python('_changes')())
  if (!changed.length && !removed.length) return
  const files = changed.map(path => ({path, bytes: pyodide.FS.readFile(path).buffer}))
  postMessage({kind: 'saved', files, removed}, files.map(f => f.bytes))
}

function answer({id, question}) {
  let result = null
  try {
    const {check} = JSON.parse(question)
    result = check === undefined ? JSON.parse(python('_question')(question)) : python('_check')(check).toJs()
  } catch (e) {
    console.info('completion', e)
  }
  postMessage({kind: 'answered', id, result})
}

/** What can be asked; returns what goes along with "done". */
const ORDERS = {
  /** A cell, or an entry of an interpreter. Without cwd, Python stays where it is. */
  async run({code, cwd}) {
    if (cwd && cwd !== home) python('_enter')(home = cwd) // renamed folder, or moved notebook
    await prepared(() => loadImports(code))
    return {count: await interruptible(() => python('_run')(code))}
  },
  /** Opens the interpreter. */
  async open({cwd, packages}) {
    await prepared(() => loadInstalled(packages))
    pyodide.FS.mkdirTree(cwd)
    pyodide.FS.chdir(cwd)
    python('_open')()
  },
  /** python program.py */
  async program({path, argv, cwd, interactive, packages}) {
    await prepared(() => loadInstalled(packages))
    await prepared(() => loadImports(pyodide.FS.readFile(path, {encoding: 'utf8'}), path))
    return {status: await interruptible(() => python('_program')(path, JSON.stringify(argv), cwd, interactive))}
  },
  version() {
    python('print')(python('_version'))
    python('_flush')()
    return {status: 0}
  },
  async pip({names}) {
    await pyodide.loadPackage('micropip', options)
    return {status: await python('_pip_install')(names)}
  }
}

async function prepared(load) {
  try {
    await load()
  } catch (e) {
    postMessage({kind: 'stream', cell: current, name: 'stderr', text: `Loading packages: ${e.message}\n`})
  }
}

/** Active only during the user's code: a stop requested during the preparation stays in the buffer and applies here, instead of getting lost in our own functions. */
async function interruptible(run) {
  postMessage({kind: 'started', cell: current})
  // A stop that escapes our code (repeated Ctrl+C) gets here without the call ever ending: otherwise, the computation would never finish.
  let escape
  const escaped = new Promise((_, reject) => {
    escape = e => e.reason?.type === 'KeyboardInterrupt' && (e.preventDefault(), reject(e.reason))
  })
  self.addEventListener('unhandledrejection', escape)
  try {
    if (interrupts) pyodide.setInterruptBuffer(interrupts)
    return await Promise.race([run(), escaped])
  } finally {
    self.removeEventListener('unhandledrejection', escape)
    pyodide.setInterruptBuffer(undefined)
  }
}

let chain = Promise.resolve()
onmessage = ({data}) => {
  chain = chain.then(async () => {
    try {
      if (data.kind === 'boot') return await boot(data)
      if (data.kind === 'files') return receive(data)
      if (data.kind === 'ask') return answer(data)
      current = data.cell
      const result = await ORDERS[data.kind](data)
      report()
      postMessage({kind: 'done', cell: current, ...result})
    } catch (e) {
      if (data.kind === 'boot') postMessage({kind: 'fatal', message: String(e.message || e)})
      else {
        // Interruption outside of the user's code, or kernel failure.
        postMessage({kind: 'error', cell: current, ename: e.type || 'KernelError', evalue: '', traceback: [String(e.message || e)]})
        postMessage({kind: 'done', cell: current, count: null, status: 1})
      }
    }
  })
}
