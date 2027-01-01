// Talks to the code analysis (app/analyzer-worker.js), a single one for the whole page.
import {PYODIDE, PYRIGHT, WHEELS, STUBS, TYPED} from './config.js'

const PATIENCE_MS = 10_000 // with no answer after this, we do without the analysis
const URI = 'file:///src/__belay__.py'
const ANALYSIS = {extraPaths: ['/libs'], typeCheckingMode: 'off', diagnosticMode: 'openFilesOnly', autoImportCompletions: false, autoSearchPaths: false, useLibraryCodeForTypes: true}
let worker, ready, count = 0, version = 1, current = ''
const waiting = new Map()

/** Packages that hold the types of the libraries used in courses. */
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

/** Starts the analysis if needed; promises false if it is impossible. */
export function start() {
  return (ready ??= new Promise(resolve => {
    worker = new Worker(new URL('./analyzer-worker.js', import.meta.url))
    worker.onerror = e => {
      console.warn('code analysis unavailable', e.message)
      resolve(false)
      ready = Promise.resolve(false)
      for (const finish of [...waiting.values()]) finish(null)
    }
    worker.onmessage = ({data: m}) => {
      if (m.type) return // asks for a second worker, only useful to report errors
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

/** % and ! commands are not Python: neutralised, without changing the number of lines. */
const clean = code => (/^%%(?!time|timeit|capture)/.test(code) ? '' : code.replace(/^(\s*)[%!].*$/gm, '$1pass').replace(/=[ \t]*[%!].*$/gm, '= None'))

/** Course .py files known to the analysis: name -> {text, version}. Only those that change are sent again. */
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

/** @param before previous cells; head and tail: current cell, before and after the cursor; files: importable .py files */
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
/** Signature and documentation of a suggestion. */
export const describe = item => request('completionItem/resolve', item).then(r => r?.documentation?.value ?? r?.documentation ?? '')
