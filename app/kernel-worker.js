// Un Python dans un Web Worker. mode : 'notebook' (IPython et les librairies usuelles), 'ipython' (le même, pour le terminal)
// ou 'python' (un Python nu, pour un seul programme ou l'interpréteur « >>> »). Les librairies absentes sont installées quand le code les importe.
import {PYODIDE, PRELOAD, WHEELS} from './config.js'

const PARTS = {notebook: ['base.py', 'kernel.py', 'complete.py'], ipython: ['base.py', 'kernel.py', 'complete.py'], python: ['base.py', 'process.py', 'complete.py']}
const PACKAGES = {notebook: [...PRELOAD, ...Object.values(WHEELS)], ipython: ['ipython', 'micropip', 'pyodide-http'], python: []}

let pyodide, python, interrupts, answers, home, current = null

self.belayEmit = (kind, json) => postMessage({kind, cell: current, ...JSON.parse(json)})

// interrupts : [signal, accusé de réception]
self.belayInterrupted = () => {
  interrupts[0] = 0
  interrupts[1] = 1
}

/** Bloque Python jusqu'à la réponse de la page ; null si le calcul est interrompu. */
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
/** Attend : 'fini', 'arrêt' si l'on demande un arrêt entre-temps, ou null si ce navigateur ne sait pas faire. */
self.belaySleep = seconds => {
  if (!clock || !interrupts) return null
  const end = performance.now() + seconds * 1000
  for (let left; (left = end - performance.now()) > 0; ) {
    Atomics.wait(clock, 0, 0, Math.min(left, 100))
    if (interrupts[0] === 2) {
      self.belayInterrupted()
      return 'arrêt'
    }
  }
  return 'fini'
}

async function boot({mode, interruptBuffer, inputBuffer, cwd}) {
  interrupts = interruptBuffer
  answers = inputBuffer
  const {loadPyodide} = await import(PYODIDE + 'pyodide.mjs')
  pyodide = await loadPyodide({indexURL: PYODIDE})
  if (PACKAGES[mode].length) {
    postMessage({kind: 'loading', message: mode === 'notebook' ? 'Installation des librairies…' : 'Loading packages…'})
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
  await pyodide.loadPackagesFromImports([...names, ...(wheels.length ? ['numpy', 'pandas', 'matplotlib'] : [])].map(n => 'import ' + n).join('\n'), options) // seaborn s'appuie sur elles
  if (wheels.length) await pyodide.loadPackage(wheels.map(n => WHEELS[n]), options)
}

/** Paquets ajoutés par « pip install » dans cette page : chaque nouveau Python les reprend. */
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

/** Remet à la page les fichiers que le code a créés, modifiés ou supprimés. */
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
    console.info('complétion', e)
  }
  postMessage({kind: 'answered', id, result})
}

/** Ce que l'on peut demander ; rend ce qui accompagne « done ». */
const ORDERS = {
  /** Une cellule, ou une entrée d'un interpréteur. Sans cwd, Python reste où il est. */
  async run({code, cwd}) {
    if (cwd && cwd !== home) python('_enter')(home = cwd) // répertoire renommé, ou notebook déplacé
    await prepared(() => loadImports(code))
    return {count: await interruptible(() => python('_run')(code))}
  },
  /** Ouvre l'interpréteur. */
  async open({cwd, packages}) {
    await prepared(() => loadInstalled(packages))
    pyodide.FS.mkdirTree(cwd)
    pyodide.FS.chdir(cwd)
    python('_open')()
  },
  /** python programme.py */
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

/** Actif seulement pendant le code de l'utilisateur : un arrêt demandé pendant la préparation reste dans le tampon et s'applique ici, au lieu de se perdre dans nos propres fonctions. */
async function interruptible(run) {
  postMessage({kind: 'started', cell: current})
  // Un arrêt qui échappe à notre code (Ctrl+C répété) remonte jusqu'ici sans que l'appel se termine : sans cela, le calcul ne finirait jamais.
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
        // Interruption arrivée en dehors du code utilisateur, ou panne du noyau.
        postMessage({kind: 'error', cell: current, ename: e.type || 'KernelError', evalue: '', traceback: [String(e.message || e)]})
        postMessage({kind: 'done', cell: current, count: null, status: 1})
      }
    }
  })
}
