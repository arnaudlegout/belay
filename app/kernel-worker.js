// Noyau Python : Pyodide + IPython dans un Web Worker, un worker par notebook.
import {PYODIDE, PRELOAD, WHEELS} from './config.js'

let pyodide, run, runScript, ask, prepare, received, changes, interrupts, answers, home, current = null

self.belayEmit = (kind, json) => postMessage({kind, cell: current, ...JSON.parse(json)})

// interrupts : [signal, accusé de réception]
self.belayInterrupted = () => {
  interrupts[0] = 0
  interrupts[1] = 1
}

/** Bloque Python jusqu'à la réponse de la page ; null si le calcul est interrompu. */
self.belayInput = (prompt, hidden) => {
  if (!answers) throw new Error('input() demande un navigateur récent (Chrome, Edge ou Firefox)')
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

async function boot({interruptBuffer, inputBuffer, cwd}) {
  interrupts = interruptBuffer
  answers = inputBuffer
  const {loadPyodide} = await import(PYODIDE + 'pyodide.mjs')
  pyodide = await loadPyodide({indexURL: PYODIDE})
  postMessage({kind: 'loading', message: 'Installation des librairies…'})
  await pyodide.loadPackage([...PRELOAD, ...Object.values(WHEELS)], {messageCallback() {}})
  for (const name of ['kernel.py', 'complete.py']) await pyodide.runPythonAsync(await (await fetch(new URL('./' + name, import.meta.url))).text(), {filename: name})
  pyodide.globals.get('_enter')(home = cwd)
  run = pyodide.globals.get('_run')
  runScript = pyodide.globals.get('_run_script')
  ask = pyodide.globals.get('_question')
  prepare = pyodide.globals.get('_prepare')
  received = pyodide.globals.get('_received')
  changes = pyodide.globals.get('_changes')
  postMessage({kind: 'ready'})
}

async function loadImports(code, script) {
  const proxy = prepare(code, script ?? '')
  const names = proxy.toJs()
  proxy.destroy?.()
  if (!names.length) return
  await pyodide.loadPackagesFromImports(names.map(n => 'import ' + n).join('\n'), {
    messageCallback: message => postMessage({kind: 'loading', cell: current, message}),
    errorCallback() {}
  })
}

function receive({files, removed}) {
  for (const path of removed) if (pyodide.FS.analyzePath(path).exists) pyodide.FS.unlink(path)
  for (const {path, bytes} of files) {
    pyodide.FS.mkdirTree(path.slice(0, path.lastIndexOf('/')))
    pyodide.FS.writeFile(path, new Uint8Array(bytes))
  }
  received(JSON.stringify([files.filter(f => f.notebook).map(f => f.path), [...files.map(f => f.path), ...removed]]))
}

/** Remet à la page les fichiers que la cellule a créés, modifiés ou supprimés. */
function report() {
  const [changed, removed] = JSON.parse(changes())
  if (!changed.length && !removed.length) return
  const files = changed.map(path => ({path, bytes: pyodide.FS.readFile(path).buffer}))
  postMessage({kind: 'saved', files, removed}, files.map(f => f.bytes))
}

function answer({id, question}) {
  let result = null
  try {
    result = JSON.parse(ask(question))
  } catch (e) {
    console.info('complétion', e)
  }
  postMessage({kind: 'answered', id, result})
}

let chain = Promise.resolve()
onmessage = ({data}) => {
  chain = chain.then(async () => {
    try {
      if (data.kind === 'boot') return await boot(data)
      if (data.kind === 'files') return receive(data)
      if (data.kind === 'ask') return answer(data)
      current = data.cell
      if (data.cwd !== home) pyodide.globals.get('_enter')(home = data.cwd) // répertoire renommé, ou notebook déplacé
      try {
        await loadImports(data.code, data.script)
      } catch (e) {
        postMessage({kind: 'stream', cell: current, name: 'stderr', text: `Chargement des librairies : ${e.message}\n`})
      }
      let count
      try {
        // Actif seulement pendant le code de l'utilisateur : un arrêt demandé pendant la préparation
        // reste dans le tampon et s'applique ici, au lieu de se perdre dans nos propres fonctions.
        if (interrupts) pyodide.setInterruptBuffer(interrupts)
        count = await (data.script ? runScript(data.code, data.script) : run(data.code))
      } finally {
        pyodide.setInterruptBuffer(undefined)
      }
      report()
      postMessage({kind: 'done', cell: current, count})
    } catch (e) {
      if (data.kind === 'boot') postMessage({kind: 'fatal', message: String(e.message || e)})
      else {
        // Interruption arrivée en dehors du code utilisateur, ou panne du noyau.
        postMessage({kind: 'error', cell: current, ename: e.type || 'KernelError', evalue: '', traceback: [String(e.message || e)]})
        postMessage({kind: 'done', cell: current, count: null})
      }
    }
  })
}
