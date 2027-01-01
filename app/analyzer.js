// Dialogue avec l'analyse du code (app/analyzer-worker.js), une seule pour toute la page.
import {PYODIDE, PYRIGHT, WHEELS, STUBS, TYPED} from './config.js'

const PATIENCE_MS = 10_000 // sans réponse au-delà, on se passe de l'analyse
const URI = 'file:///src/__belay__.py'
const ANALYSIS = {extraPaths: ['/libs'], typeCheckingMode: 'off', diagnosticMode: 'openFilesOnly', autoImportCompletions: false, autoSearchPaths: false, useLibraryCodeForTypes: true}
let worker, ready, count = 0, version = 1, current = ''
const waiting = new Map()

/** Paquets où se trouvent les types des librairies de la formation. */
export async function typedWheels() {
  const lock = await (await fetch(PYODIDE + 'pyodide-lock.json')).json()
  return [...TYPED.map(n => new URL(lock.packages[n].file_name, PYODIDE).href), ...Object.values(WHEELS), ...STUBS]
}

const send = (method, params) => worker.postMessage({jsonrpc: '2.0', method, params})
const request = (method, params) => new Promise(resolve => {
  const id = ++count
  const finish = result => (waiting.delete(id), clearTimeout(timer), resolve(result))
  const timer = setTimeout(finish, PATIENCE_MS, null)
  waiting.set(id, finish)
  worker.postMessage({jsonrpc: '2.0', id, method, params})
})

/** Démarre l'analyse si besoin ; promet false si elle est impossible. */
export function start() {
  return (ready ??= new Promise(resolve => {
    worker = new Worker(new URL('./analyzer-worker.js', import.meta.url))
    worker.onerror = e => {
      console.warn('analyse du code indisponible', e.message)
      resolve(false)
      ready = Promise.resolve(false)
      for (const finish of [...waiting.values()]) finish(null)
    }
    worker.onmessage = ({data: m}) => {
      if (m.type) return // demande d'un second worker, utile seulement pour signaler les erreurs
      if (m.method) {
        if (m.id !== undefined) worker.postMessage({jsonrpc: '2.0', id: m.id, result: m.method === 'workspace/configuration' ? m.params.items.map(i => (/analysis/.test(i.section) ? ANALYSIS : {analysis: ANALYSIS})) : null})
      } else if (m.id === 0) {
        send('initialized', {})
        send('textDocument/didOpen', {textDocument: {uri: URI, languageId: 'python', version, text: ''}})
        resolve(true)
      } else waiting.get(m.id)?.(m.error ? null : m.result)
    }
    typedWheels().catch(() => []).then(wheels => worker.postMessage({wheels, pyright: PYRIGHT, python: '3.14'}))
  }))
}

/** Les commandes % et ! ne sont pas du Python : neutralisées, sans changer le nombre de lignes. */
const clean = code => (/^%%(?!time|timeit|capture)/.test(code) ? '' : code.replace(/^(\s*)[%!].*$/gm, '$1pass').replace(/=[ \t]*[%!].*$/gm, '= None'))

/** Fichiers .py de la formation connus de l'analyse : nom -> {text, version}. Seuls ceux qui changent sont renvoyés. */
const modules = new Map()
function share(files) {
  const uri = name => 'file:///src/' + name.split('/').map(encodeURIComponent).join('/')
  for (const name of [...modules.keys()]) if (!Object.hasOwn(files, name)) {
    send('textDocument/didClose', {textDocument: {uri: uri(name)}})
    send('pyright/deleteFile', {uri: uri(name)})
    modules.delete(name)
  }
  for (const [name, text] of Object.entries(files)) {
    const known = modules.get(name)
    if (known?.text === text) continue
    if (known) send('textDocument/didChange', {textDocument: {uri: uri(name), version: ++known.version}, contentChanges: [{text: (known.text = text)}]})
    else {
      modules.set(name, {text, version: 1})
      send('pyright/createFile', {uri: uri(name)})
      send('textDocument/didOpen', {textDocument: {uri: uri(name), languageId: 'python', version: 1, text}})
    }
  }
}

/** @param before cellules précédentes ; head et tail : cellule en cours, avant et après le curseur ; files : fichiers .py importables */
async function at(method, {before, head, tail, files}, extra) {
  if (!(await start())) return null
  share((await files) ?? {})
  const lines = head.split('\n')
  const earlier = before.map(c => clean(c) + '\n').join('')
  const here = lines.pop()
  const text = earlier + clean(lines.join('\n')) + (lines.length ? '\n' : '') + here + tail
  if (text !== current) send('textDocument/didChange', {textDocument: {uri: URI, version: ++version}, contentChanges: [{text: (current = text)}]})
  return request(method, {textDocument: {uri: URI}, position: {line: earlier.split('\n').length - 1 + lines.length, character: here.length}, ...extra})
}

export async function complete(place) {
  const r = await at('textDocument/completion', place, {context: {triggerKind: 1}})
  return r?.items ?? r ?? null
}
export const signature = place => at('textDocument/signatureHelp', place)
/** Signature et documentation d'une proposition. */
export const describe = item => request('completionItem/resolve', item).then(r => r?.documentation?.value ?? r?.documentation ?? '')
